"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requirePerm, requireUser, can } from "../auth/dal";
import { all, get, newId, run, tx } from "../db";
import { audit } from "../audit";
import { done, fail, text } from "../flash";
import { nextNumber } from "../erp-settings";
import { sign, verifySigner } from "../esign";
import { notifyPeople, receivingWatchers } from "../notify";
import { getReturn, getReturnLines } from "../inventory/returns";
import { getCreditNote, cnLines, type CnLine } from "../credit-notes";

/**
 * The customer rejected a shipment: issue a return authorisation (RA). It is a return record (Returns) for the
 * customer and the original shipment, with what was shipped as the expected lines; receiving, QA and disposition
 * then follow the returns process.
 */
export async function issueCustomerRa(fd: FormData) {
  const user = await requireUser();
  if (!can(user, "erp.ship") && !can(user, "erp.receive")) fail("/ship", "You can't issue return authorisations.");
  const shipmentId = text(fd.get("shipment_id"));
  const back = `/ship/${shipmentId}`;
  const sh = get<{ id: string; number: string; so_id: string; warehouse_id: string; status: string; carrier: string | null; waybill: string | null }>(
    "SELECT id, number, so_id, warehouse_id, status, carrier, waybill FROM erp_shipments WHERE id = ?", shipmentId);
  if (!sh || sh.status !== "Shipped") fail(back, "Only a shipped shipment can be returned.");
  const reason = text(fd.get("reason"), 500).trim();
  if (!reason) fail(back, "Why did the customer reject it?");
  const open = get<{ id: string; number: string }>("SELECT id, number FROM erp_returns WHERE shipment_id = ? AND status NOT IN ('Cancelled','Closed')", shipmentId);
  if (open) redirect(`/returns/${open.id}`);
  const so = get<{ number: string | null; customer_po: string | null; ship_to: string | null; account_id: string | null; account_name: string | null }>(
    "SELECT so.number, so.customer_po, so.ship_to, so.account_id, a.name AS account_name FROM sales_orders so LEFT JOIN accounts a ON a.id = so.account_id WHERE so.id = ?", sh!.so_id);
  const picks = all<{ product_id: string; lot: string | null; expiry: string | null; qty: number }>(
    `SELECT p.product_id, lt.lot, lt.expiry, SUM(p.qty) AS qty FROM erp_picks p LEFT JOIN erp_lots lt ON lt.id = p.lot_id
      WHERE p.shipment_id = ? AND p.status = 'Issued' GROUP BY p.product_id, p.lot_id`, shipmentId);
  const id = newId();
  let number = "";
  tx(() => {
    number = nextNumber("return");
    run(`INSERT INTO erp_returns(id, number, warehouse_id, account_id, shipment_id, client_name, protocol, site_id, site_name, site_address, purpose, purpose_other, carrier, notify_to, created_by)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, number, sh!.warehouse_id, so?.account_id ?? null, shipmentId, so?.account_name ?? "Customer", so?.customer_po || so?.number || sh!.number, "Customer",
      so?.account_name ?? null, so?.ship_to ?? null, "Other", `Customer rejected shipment ${sh!.number}: ${reason}`, sh!.carrier, null, user.id);
    for (const p of picks) {
      run(`INSERT INTO erp_return_lines(id, return_id, kind, product_id, lot, expiry, qty, remark, created_by) VALUES (?,?,?,?,?,?,?,?,?)`,
        newId(), id, "expected", p.product_id, p.lot, p.expiry, p.qty, "Shipped; rejected by the customer", user.id);
    }
  });
  await audit(user, "erp.return.ra", "erp_returns", id, { number, shipment: sh!.number, reason, lines: picks.length });
  notifyPeople(receivingWatchers(), `RA ${number}: ${so?.account_name ?? "customer"} rejected ${sh!.number} (${reason}). Expect it back; keep a returns bin free.`, `/returns/${id}`, user.id);
  redirect(`/returns/${id}?ok=${encodeURIComponent(`RA ${number} issued. Send the RA number to the customer; receive the goods here when they arrive.`)}`);
}

/** Draft a credit note for a customer return: what came back (or, before arrival, what was shipped) at the SO price. */
export async function createCreditNote(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const returnId = text(fd.get("return_id"));
  const back = `/returns/${returnId}`;
  const r = getReturn(returnId);
  if (!r) fail("/returns", "Return not found.");
  const sh = r!.shipment_id ? get<{ id: string; so_id: string }>("SELECT id, so_id FROM erp_shipments WHERE id = ?", r!.shipment_id) : null;
  const so = sh ? get<{ id: string; currency: string | null; bill_to: string | null; account_id: string | null }>("SELECT id, currency, bill_to, account_id FROM sales_orders WHERE id = ?", sh.so_id) : null;
  const rl = getReturnLines(returnId);
  const src = rl.some((l) => l.kind === "received") ? rl.filter((l) => l.kind === "received") : rl.filter((l) => l.kind === "expected");
  if (!src.length) fail(back, "The return has no lines yet.");
  const price = (productId: string) => so ? get<{ p: number | null }>("SELECT MAX(unit_price) AS p FROM sales_order_items WHERE sales_order_id = ? AND product_id = ?", so.id, productId)?.p ?? 0 : 0;
  const lines: CnLine[] = src.map((l) => ({ product_id: l.product_id, description: l.product_name, lot: l.lot, qty: l.qty, unit_price: price(l.product_id) ?? 0 }));
  const total = lines.reduce((a, l) => a + l.qty * l.unit_price, 0);
  const id = newId();
  let number = "";
  tx(() => {
    number = nextNumber("credit_note");
    run(`INSERT INTO erp_credit_notes(id, number, return_id, shipment_id, so_id, account_id, bill_to, currency, reason, lines, total, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, number, returnId, sh?.id ?? null, so?.id ?? null, so?.account_id ?? r!.account_id, so?.bill_to ?? r!.site_address, so?.currency ?? "USD",
      r!.purpose_other ?? "Customer return", JSON.stringify(lines), total, user.id);
  });
  await audit(user, "erp.credit_note.create", "erp_credit_notes", id, { number, return: r!.number, total });
  redirect(`/credit-notes/${id}`);
}

export async function saveCreditNote(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const id = text(fd.get("id"));
  const back = `/credit-notes/${id}`;
  const c = getCreditNote(id);
  if (!c || c.status !== "Draft") fail(back, "Only a draft credit note can be changed.");
  const lines = cnLines(c!).map((l, i) => {
    const qty = Number(text(fd.get(`qty_${i}`)));
    const price = Number(text(fd.get(`price_${i}`)));
    if (!(qty >= 0) || !(price >= 0)) fail(back, `Line ${i + 1}: quantity and price must be numbers.`);
    return { ...l, qty, unit_price: price };
  }).filter((l) => l.qty > 0);
  if (!lines.length) fail(back, "Keep at least one line.");
  const reason = text(fd.get("reason"), 500).trim();
  const billTo = text(fd.get("bill_to"), 600).trim();
  const total = lines.reduce((a, l) => a + l.qty * l.unit_price, 0);
  run("UPDATE erp_credit_notes SET lines = ?, total = ?, reason = ?, bill_to = ? WHERE id = ?", JSON.stringify(lines), total, reason, billTo, id);
  await audit(user, "erp.credit_note.save", "erp_credit_notes", id, { number: c!.number, total });
  revalidatePath(back);
  done(back, "Saved.");
}

/** Issue (sign) the credit note: a manager with "Approve adjustments" signs it; then it is final. */
export async function issueCreditNote(fd: FormData) {
  const user = await requirePerm("erp.approve");
  const id = text(fd.get("id"));
  const back = `/credit-notes/${id}`;
  const c = getCreditNote(id);
  if (!c || c.status !== "Draft") fail(back, "Only a draft credit note can be issued.");
  if (!(c!.total > 0)) fail(back, "The credit note is for 0.");
  if (!(await verifySigner(user, fd.get("password"), "erp_credit_notes", id))) fail(back, "Wrong password: not issued.");
  tx(() => {
    run("UPDATE erp_credit_notes SET status = 'Issued', issued_by = ?, issued_at = datetime('now') WHERE id = ?", user.id, id);
    sign(user, "erp_credit_notes", id, "credit_issued", { number: c!.number, total: c!.total, currency: c!.currency, lines: cnLines(c!) });
  });
  await audit(user, "erp.credit_note.issue", "erp_credit_notes", id, { number: c!.number, total: c!.total, currency: c!.currency, account: c!.account_name });
  revalidatePath(back);
  done(back, `Credit note ${c!.number} issued. Print it and send it to the customer.`);
}

export async function cancelCreditNote(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const id = text(fd.get("id"));
  const c = getCreditNote(id);
  if (!c || c.status !== "Draft") fail(`/credit-notes/${id}`, "Only a draft can be cancelled.");
  run("UPDATE erp_credit_notes SET status = 'Cancelled' WHERE id = ?", id);
  await audit(user, "erp.credit_note.cancel", "erp_credit_notes", id, { number: c!.number });
  done("/credit-notes", `${c!.number} cancelled.`);
}
