"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { can, requirePerm, requireUser } from "../auth/dal";
import { all, get, newId, run, tx } from "../db";
import { audit } from "../audit";
import { done, fail, num, opt, text } from "../flash";
import { StockError, issueStock } from "../inventory/stock";
import {
  ANSWERS, CUSTOMER_QA, S2, S3, S4, SO_SHIPPABLE, TEMP_CLASSES, fefoStock, getPicks, getShipment, getSo, getSoLines, tempClassFor,
} from "../inventory/shipments";
import { nextNumber } from "../erp-settings";
import { sign, verifySigner } from "../esign";
import { parseGs1 } from "../gs1";
import type { SessionUser } from "../auth/session";

const page = (id: string) => `/ship/${id}`;

function wrap(back: string, fn: () => void) {
  try {
    tx(fn);
  } catch (e) {
    if (e instanceof StockError) fail(back, e.message);
    throw e;
  }
}

/** Picks whose stock is no longer Released (e.g. put on hold after a temperature excursion): they must not go out. */
function heldPicks(id: string) {
  return all<{ product: string; lot: string | null; status: string }>(
    `SELECT p2.name AS product, lt.lot, st.status FROM erp_picks pk JOIN erp_stock st ON st.id = pk.stock_id
       JOIN products p2 ON p2.id = st.product_id LEFT JOIN erp_lots lt ON lt.id = st.lot_id
      WHERE pk.shipment_id = ? AND pk.status IN ('Reserved','Picked') AND st.status <> 'Released'`, id);
}
function refuseHeld(id: string) {
  const h = heldPicks(id);
  if (h.length) fail(page(id), `Stock on this shipment is no longer released: ${h.map((x) => `${x.product}${x.lot ? ` lot ${x.lot}` : ""} (${x.status})`).join("; ")}. Wait for QA, or remove the pick.`);
}

function shipmentIn(id: string, status: string) {
  const s = getShipment(id);
  if (!s) fail("/ship", "Shipment not found.");
  if (s.status !== status) fail(page(id), `This shipment is ${s.status}; this step needs it to be ${status}.`);
  return s;
}

/** Read a section's YES / N/A / No answers from the form. Every question must be answered. */
function answers(fd: FormData, qs: readonly { k: string; q: string }[], back: string) {
  const out: Record<string, string> = {};
  for (const { k, q } of qs) {
    const v = text(fd.get(`a_${k}`), 10);
    if (!(ANSWERS as readonly string[]).includes(v)) fail(back, `Answer every question (missing: “${q}”).`);
    out[k] = v;
  }
  return out;
}
const noes = (a: Record<string, string>, qs: readonly { k: string; q: string }[]) => qs.filter(({ k }) => a[k] === "No").map(({ q }) => q);

async function signed(user: SessionUser, fd: FormData, entity: string, id: string, back: string) {
  if (!(await verifySigner(user, fd.get("password"), entity, id))) fail(back, "Wrong password: nothing was signed.");
}

/** QA sets a customer's GDP qualification (rule R7: ship only to qualified customers). */
export async function setCustomerQa(fd: FormData) {
  const user = await requirePerm("erp.qa");
  const accountId = text(fd.get("account_id"));
  const back = text(fd.get("back")) === "settings" ? "/settings" : "/ship";
  const status = text(fd.get("qa_status"), 20);
  if (!(CUSTOMER_QA as readonly string[]).includes(status)) fail(back, "Choose a status.");
  const acc = get<{ name: string }>("SELECT name FROM accounts WHERE id = ?", accountId);
  if (!acc) fail(back, "Customer not found.");
  const note = opt(fd.get("note"), 300);
  await signed(user, fd, "accounts", accountId, back);
  const before = get<{ qa_status: string }>("SELECT qa_status FROM erp_customers WHERE account_id = ?", accountId)?.qa_status ?? "Not qualified";
  tx(() => {
    run(`INSERT INTO erp_customers(account_id, qa_status, note, updated_by, updated_at) VALUES (?,?,?,?,datetime('now'))
         ON CONFLICT(account_id) DO UPDATE SET qa_status = excluded.qa_status, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      accountId, status, note, user.id);
    sign(user, "accounts", accountId, "customer_qualified", { accountId, status }, note);
  });
  await audit(user, "erp.customer.qa", "accounts", accountId, { customer: acc.name, from: before, to: status, note });
  revalidatePath(back);
  done(back, `${acc.name}: ${status}.`);
}

/** Start a shipment for a sales order and reserve Released stock by FEFO (rule R9). */
export async function startShipment(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const so = getSo(text(fd.get("so_id")));
  if (!so) fail("/ship", "Sales order not found.");
  if (!(SO_SHIPPABLE as readonly string[]).includes(so.status)) fail("/ship", `SO ${so.number} is ${so.status}: only Confirmed or Partially shipped orders can be shipped.`);
  if (so.qa_status !== "Qualified") {
    await audit(user, "erp.shipment.denied", "sales_orders", so.id, { reason: `customer ${so.qa_status ?? "Not qualified"}` });
    fail("/ship", `${so.account_name ?? "The customer"} is not QA-qualified (${so.qa_status ?? "Not qualified"}). QA must qualify the customer before anything ships (GDP).`);
  }
  const open = get<{ id: string }>("SELECT id FROM erp_shipments WHERE so_id = ? AND status IN ('Picking','Picked','Checked','Packed')", so.id);
  if (open) redirect(page(open.id));
  const warehouseId = text(fd.get("warehouse_id"));
  if (!get("SELECT 1 FROM erp_warehouses WHERE id = ? AND active = 1", warehouseId)) fail("/ship", "Choose a warehouse.");

  const plan: { so_item_id: string; product_id: string; stock_id: string; lot_id: string | null; location_id: string; qty: number }[] = [];
  const short: string[] = [];
  for (const l of getSoLines(so.id)) {
    if (!l.product_id) continue;
    let need = l.quantity - l.shipped - l.in_progress;
    if (need <= 0) continue;
    for (const s of fefoStock(l.product_id, warehouseId, l.lot_number)) {
      if (need <= 0) break;
      const take = Math.min(need, s.free);
      plan.push({ so_item_id: l.id, product_id: l.product_id, stock_id: s.id, lot_id: s.lot_id, location_id: s.location_id, qty: take });
      need -= take;
    }
    if (need > 0) short.push(`${l.product_name ?? l.description}: ${need} short${l.lot_number ? ` (lot ${l.lot_number} required)` : ""}`);
  }
  if (!plan.length) fail("/ship", `Nothing to pick for ${so.number}: no Released, in-date stock in this warehouse.${short.length ? ` ${short.join("; ")}.` : ""}`);

  const id = newId();
  let number = "";
  const zones = all<{ zone: string | null }>(`SELECT zone FROM erp_items WHERE product_id IN (${plan.map(() => "?").join(",")})`, ...plan.map((p) => p.product_id)).map((z) => z.zone);
  tx(() => {
    number = nextNumber("shipment");
    run(`INSERT INTO erp_shipments(id, number, so_id, warehouse_id, temp_class, requestor, request_date, created_by) VALUES (?,?,?,?,?,?,?,?)`,
      id, number, so.id, warehouseId, tempClassFor(zones), so.contact_name || null, so.order_date, user.id);
    for (const p of plan)
      run("INSERT INTO erp_picks(id, shipment_id, so_item_id, product_id, stock_id, lot_id, location_id, qty) VALUES (?,?,?,?,?,?,?,?)",
        newId(), id, p.so_item_id, p.product_id, p.stock_id, p.lot_id, p.location_id, p.qty);
  });
  await audit(user, "erp.shipment.start", "erp_shipments", id, { number, so: so.number, picks: plan.length, short });
  revalidatePath("/ship");
  if (short.length) redirect(`${page(id)}?err=${encodeURIComponent(`Started ${number}, but stock is short: ${short.join("; ")}. Ship what is here, or cancel and wait.`)}`);
  done(page(id), `Started ${number}. Pick the lots shown, scanning each pack.`);
}

/** Section 1, order processing. */
export async function saveOrderProcessing(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const id = text(fd.get("id"));
  shipmentIn(id, "Picking");
  const temp = text(fd.get("temp_class"), 10);
  if (!(TEMP_CLASSES as readonly string[]).includes(temp)) fail(page(id), "Choose the temperature class.");
  const trd = text(fd.get("trd_required")) === "1";
  const trdQty = trd ? num(fd.get("trd_qty")) : null;
  if (trd && !(trdQty! > 0)) fail(page(id), "State how many temperature recording devices (TRD) are needed.");
  const docs = text(fd.get("client_docs"), 10);
  if (docs && !(ANSWERS as readonly string[]).includes(docs)) fail(page(id), "Answer “Refer to client specific documents”.");
  const v = { temp_class: temp, requestor: opt(fd.get("requestor"), 120), request_date: opt(fd.get("request_date"), 10), client_docs: docs || null, trd_required: trd ? 1 : 0, trd_qty: trdQty, notes: opt(fd.get("notes"), 1000) };
  run("UPDATE erp_shipments SET temp_class = ?, requestor = ?, request_date = ?, client_docs = ?, trd_required = ?, trd_qty = ?, notes = ? WHERE id = ?",
    v.temp_class, v.requestor, v.request_date, v.client_docs, v.trd_required, v.trd_qty, v.notes, id);
  await audit(user, "erp.shipment.update", "erp_shipments", id, v);
  done(page(id), "Order processing saved.");
}

/** Remove a pick (ship less, or pick another lot after cancelling). */
export async function removePick(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const id = text(fd.get("id"));
  shipmentIn(id, "Picking");
  const pickId = text(fd.get("pick_id"));
  const p = get<{ qty: number; lot: string | null; product: string }>(
    "SELECT pk.qty, lt.lot, pr.name AS product FROM erp_picks pk JOIN products pr ON pr.id = pk.product_id LEFT JOIN erp_lots lt ON lt.id = pk.lot_id WHERE pk.id = ? AND pk.shipment_id = ?", pickId, id);
  if (!p) fail(page(id), "Pick not found.");
  run("UPDATE erp_picks SET status = 'Cancelled' WHERE id = ?", pickId);
  if (!get("SELECT 1 FROM erp_picks WHERE shipment_id = ? AND status IN ('Reserved','Picked')", id)) {
    run("UPDATE erp_shipments SET status = 'Cancelled', cancelled_by = ?, cancelled_at = datetime('now'), notes = COALESCE(notes, 'All picks removed') WHERE id = ?", user.id, id);
  }
  await audit(user, "erp.shipment.pick.remove", "erp_shipments", id, p);
  done(page(id), `Removed ${p.qty} × ${p.product}${p.lot ? ` lot ${p.lot}` : ""} from the pick list; the stock is free again.`);
}

/**
 * Scan a pack (GS1) or confirm by hand: it must match a pick's product (GTIN), lot and expiry. A wrong lot is refused,
 * which is the point of scan-picking.
 */
export async function scanPick(fd: FormData) {
  const user = await requireUser();
  const id = text(fd.get("id"));
  const s = getShipment(id);
  if (!s) fail("/ship", "Shipment not found.");
  const stage = s.status === "Picking" ? "pick" : s.status === "Picked" ? "check" : null;
  if (!stage) fail(page(id), "Scanning is for picking or the QA check.");
  if (stage === "pick" && !can(user, "erp.ship")) fail(page(id), "You don't have the Ship permission.");
  if (stage === "check" && (!can(user, "erp.qa") || s.picked_by === user.id)) fail(page(id), "Only a QA person who didn't pick it can scan for the inspection.");
  const picks = getPicks(id).filter((p) => p.status === (stage === "pick" ? "Reserved" : "Picked"));
  const code = text(fd.get("code"), 300);
  const qty = Math.max(1, num(fd.get("qty")) || 1);
  const pickId = text(fd.get("pick_id"));
  let lot: string | null, gtin: string | null = null, expiry: string | null = null;
  if (code) {
    const g = parseGs1(code);
    gtin = g.gtin ?? null;
    lot = g.lot ?? null;
    expiry = g.expiry ?? null;
    if (!gtin && !lot) lot = g.plain ?? code;
  } else lot = text(fd.get("lot"), 60) || null;
  // Picking by scan: the bin label is scanned first and packs must come from that bin.
  const bin = text(fd.get("bin"), 40);
  if (stage === "pick" && code && !bin) fail(page(id), "Scan the bin label first, then the packs from that bin.");
  const inBin = (p: { location_code: string }) => !bin || p.location_code.toUpperCase() === bin.toUpperCase();
  const anyBin = picks.filter((p) => (pickId ? p.id === pickId : true) && (!gtin || p.gtin === gtin));
  const candidates = anyBin.filter(inBin);
  if (!candidates.length && anyBin.length && bin) {
    await audit(user, "erp.shipment.scan.wrong", "erp_shipments", id, { code, bin, reason: "pack is not picked from this bin" });
    fail(page(id), `Wrong bin: ${anyBin[0].product_name} on this pick list comes from ${[...new Set(anyBin.map((p) => p.location_code))].join(" or ")}, not ${bin}. Put it back.`);
  }
  if (!candidates.length) {
    await audit(user, "erp.shipment.scan.wrong", "erp_shipments", id, { code, reason: "product not on this pick list" });
    fail(page(id), gtin ? `Wrong product: GTIN ${gtin} is not on this pick list.` : "Not on this pick list.");
  }
  const fits = candidates.filter((p) => (p.lot ?? "") === (lot ?? "") && (!expiry || !p.expiry || p.expiry === expiry));
  // The same lot can sit in several bins (several picks): fill the first one that still needs packs.
  const match = fits.find((p) => p.scanned_qty < p.qty) ?? fits[0];
  if (!match) {
    await audit(user, "erp.shipment.scan.wrong", "erp_shipments", id, { code, lot, expiry, reason: "lot or expiry does not match the pick" });
    fail(page(id), `Wrong lot: scanned ${lot ?? "no lot"}${expiry ? ` exp ${expiry}` : ""}; the pick list says ${[...new Set(candidates.map((p) => `${p.lot} exp ${p.expiry}`))].join(" or ")}. Put it back and take the lot shown.`);
  }
  // In the pick stage scanned_qty counts picked packs. In the QA check it is reset and counts again.
  const left = match.qty - match.scanned_qty;
  if (left <= 0) fail(page(id), `${match.product_name} lot ${match.lot}: all ${fits.reduce((t, p) => t + p.qty, 0)} packs of this lot are already scanned. Is this an extra pack?`);
  const add = Math.min(qty, left);
  run("UPDATE erp_picks SET scanned_qty = scanned_qty + ? WHERE id = ?", add, match.id);
  done(page(id), `✓ ${match.product_name} lot ${match.lot}: ${match.scanned_qty + add} of ${match.qty}${qty > left ? ` (only ${left} were still needed)` : ""}.`);
}

/** Section 2 done: Picked by (Operations). */
export async function confirmPicked(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const id = text(fd.get("id"));
  const s = shipmentIn(id, "Picking");
  refuseHeld(id);
  if (!s.temp_class) fail(page(id), "Fill in Section 1 (order processing) first.");
  const picks = getPicks(id).filter((p) => p.status === "Reserved");
  const missing = picks.filter((p) => p.scanned_qty < p.qty);
  if (missing.length) fail(page(id), `Scan every pack first: ${missing.map((p) => `${p.product_name} lot ${p.lot} ${p.scanned_qty}/${p.qty}`).join("; ")}.`);
  const a = answers(fd, S2, page(id));
  const no = noes(a, S2);
  if (no.length) fail(page(id), `Can't complete picking with a “No”: ${no.join(" ")} Stop, inform the HOD Warehouse and QA, and raise a deviation.`);
  await signed(user, fd, "erp_shipments", id, page(id));
  const total = picks.reduce((t, p) => t + p.qty, 0);
  tx(() => {
    run("UPDATE erp_picks SET status = 'Picked', scanned_qty = 0 WHERE shipment_id = ? AND status = 'Reserved'", id);
    run("UPDATE erp_shipments SET status = 'Picked', s2 = ?, picked_by = ?, picked_at = datetime('now') WHERE id = ?", JSON.stringify({ ...a, total }), user.id, id);
    sign(user, "erp_shipments", id, "picked", { number: s.number, picks: picks.map((p) => [p.id, p.lot, p.qty]), a });
  });
  await audit(user, "erp.shipment.picked", "erp_shipments", id, { number: s.number, total, answers: a });
  done(page(id), `${s.number} picked (${total} units). QA must now inspect it (a different person).`);
}

/** Section 3: QA inspection (second check, rule R3). Pass → Checked; fail → back to picking. */
export async function qaInspect(fd: FormData) {
  const user = await requirePerm("erp.qa");
  const id = text(fd.get("id"));
  const s = shipmentIn(id, "Picked");
  refuseHeld(id);
  if (s.picked_by === user.id) {
    await audit(user, "erp.shipment.qa.denied", "erp_shipments", id, { reason: "four-eyes: same person picked" });
    fail(page(id), "You picked this shipment, so another QA person must inspect it (four-eyes rule).");
  }
  const picks = getPicks(id).filter((p) => p.status === "Picked");
  const total = picks.reduce((t, p) => t + p.qty, 0);
  const result = text(fd.get("result"));
  const note = opt(fd.get("qa_note"), 1000);
  if (result === "fail") {
    if (!note) fail(page(id), "Say what was wrong.");
    await signed(user, fd, "erp_shipments", id, page(id));
    tx(() => {
      run("UPDATE erp_picks SET status = 'Reserved', scanned_qty = 0 WHERE shipment_id = ? AND status = 'Picked'", id);
      run("UPDATE erp_shipments SET status = 'Picking', s2 = NULL, picked_by = NULL, picked_at = NULL, qa_note = ? WHERE id = ?", note, id);
      sign(user, "erp_shipments", id, "qa_check_failed", { number: s.number }, note);
    });
    await audit(user, "erp.shipment.qa.fail", "erp_shipments", id, { number: s.number, note });
    done(page(id), `${s.number} sent back to picking: ${note}`);
  }
  if (result !== "pass") fail(page(id), "Choose pass or fail.");
  const a = answers(fd, S3, page(id));
  const no = noes(a, S3);
  if (no.length) fail(page(id), `A “No” means the check fails: ${no.join(" ")} Choose “Fail” and say why.`);
  if (num(fd.get("total")) !== total) fail(page(id), `Count again: the total packed must be ${total}.`);
  const unscanned = picks.filter((p) => p.scanned_qty < p.qty);
  if (unscanned.length) fail(page(id), `Scan every pack in the QA check too: ${unscanned.map((p) => `${p.product_name} lot ${p.lot} ${p.scanned_qty}/${p.qty}`).join("; ")}.`);
  await signed(user, fd, "erp_shipments", id, page(id));
  tx(() => {
    run("UPDATE erp_shipments SET status = 'Checked', s3 = ?, checked_by = ?, checked_at = datetime('now'), qa_note = ? WHERE id = ?", JSON.stringify({ ...a, total }), user.id, note, id);
    sign(user, "erp_shipments", id, "qa_checked", { number: s.number, a, total }, note);
  });
  await audit(user, "erp.shipment.qa.pass", "erp_shipments", id, { number: s.number, total, answers: a });
  done(page(id), `${s.number} passed QA inspection. Pack it.`);
}

/** Section 4: packing (Performed by). */
export async function packShipment(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const id = text(fd.get("id"));
  const s = shipmentIn(id, "Checked");
  refuseHeld(id);
  const a = answers(fd, S4, page(id));
  const no = noes(a, S4);
  if (no.length) fail(page(id), `Can't pack with a “No”: ${no.join(" ")} Fix it first, or get the customer's pre-approval.`);
  const trdSerial = opt(fd.get("trd_serial"), 60);
  const trdOn = opt(fd.get("trd_on_at"), 20);
  if (s.trd_required && (!trdSerial || !trdOn)) fail(page(id), "Enter the TRD serial number and when it was switched on.");
  const carrier = opt(fd.get("carrier"), 60);
  const waybill = opt(fd.get("waybill"), 60);
  if (!carrier || !waybill) fail(page(id), "Enter the carrier and the waybill number.");
  const invoice = opt(fd.get("invoice_no"), 60);
  await signed(user, fd, "erp_shipments", id, page(id));
  tx(() => {
    run("UPDATE erp_shipments SET status = 'Packed', s4 = ?, trd_serial = ?, trd_on_at = ?, carrier = ?, waybill = ?, invoice_no = ?, packed_by = ?, packed_at = datetime('now') WHERE id = ?",
      JSON.stringify(a), trdSerial, trdOn, carrier, waybill, invoice, user.id, id);
    sign(user, "erp_shipments", id, "packed", { number: s.number, a, trdSerial, waybill });
  });
  await audit(user, "erp.shipment.packed", "erp_shipments", id, { number: s.number, carrier, waybill, trd: trdSerial, answers: a });
  done(page(id), `${s.number} packed. Hand it to the carrier, then sign “Shipped”.`);
}

/** Hand-over: stock leaves the warehouse; the CRM sales order is marked shipped (agreed write). */
export async function shipShipment(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const id = text(fd.get("id"));
  const s = shipmentIn(id, "Packed");
  refuseHeld(id);
  const so = getSo(s.so_id);
  if (!so) fail(page(id), "The sales order is gone from the CRM.");
  if (so.qa_status !== "Qualified") fail(page(id), `${so.account_name} is no longer QA-qualified (${so.qa_status ?? "Not qualified"}). Don't hand over: tell QA.`);
  await signed(user, fd, "erp_shipments", id, page(id));
  const picks = getPicks(id).filter((p) => p.status === "Picked");
  let soStatus = so.status;
  wrap(page(id), () => {
    for (const p of picks) {
      if (!p.stock_id) throw new StockError(`${p.product_name}: the picked stock is missing.`);
      issueStock(user.id, p.stock_id, p.qty, { ref_type: "shipment", ref_id: id, ref_number: s.number, reason: `SO ${so.number}` });
    }
    run("UPDATE erp_picks SET status = 'Issued' WHERE shipment_id = ? AND status = 'Picked'", id);
    run("UPDATE erp_shipments SET status = 'Shipped', shipped_by = ?, shipped_at = datetime('now') WHERE id = ?", user.id, id);
    sign(user, "erp_shipments", id, "shipped", { number: s.number, picks: picks.map((p) => [p.id, p.lot, p.qty]) });
    const lines = getSoLines(so.id).filter((l) => l.product_id);
    soStatus = lines.every((l) => l.shipped >= l.quantity) ? "Shipped" : "Partially shipped";
    if (soStatus !== so.status && (SO_SHIPPABLE as readonly string[]).includes(so.status))
      run("UPDATE sales_orders SET status = ?, updated_at = datetime('now') WHERE id = ?", soStatus, so.id);
  });
  await audit(user, "erp.shipment.shipped", "erp_shipments", id, { number: s.number, so: so.number, waybill: s.waybill, units: picks.reduce((t, p) => t + p.qty, 0) });
  if (soStatus !== so.status) await audit(user, "erp.so.status", "sales_orders", so.id, { number: so.number, from: so.status, to: soStatus, shipment: s.number });
  revalidatePath("/ship");
  done(page(id), `${s.number} shipped. SO ${so.number} is now ${soStatus}. Print the Certificate of Pedigree and send the document pack.`);
}

/** Cancel before hand-over: reservations are freed. */
export async function cancelShipment(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const id = text(fd.get("id"));
  const s = getShipment(id);
  if (!s) fail("/ship", "Shipment not found.");
  if (s.status === "Shipped" || s.status === "Cancelled") fail(page(id), `This shipment is already ${s.status}.`);
  const reason = text(fd.get("reason"), 300);
  if (!reason) fail(page(id), "Give the reason for cancelling.");
  tx(() => {
    run("UPDATE erp_picks SET status = 'Cancelled' WHERE shipment_id = ? AND status IN ('Reserved','Picked')", id);
    run("UPDATE erp_shipments SET status = 'Cancelled', cancelled_by = ?, cancelled_at = datetime('now'), notes = TRIM(COALESCE(notes, '') || ' Cancelled: ' || ?) WHERE id = ?", user.id, reason, id);
  });
  await audit(user, "erp.shipment.cancel", "erp_shipments", id, { number: s.number, from: s.status, reason });
  revalidatePath("/ship");
  done(page(id), `${s.number} cancelled; the reserved stock is free again.`);
}

