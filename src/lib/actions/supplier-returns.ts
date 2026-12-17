"use server";
import { revalidatePath } from "next/cache";
import { requirePerm } from "../auth/dal";
import { run, tx, all } from "../db";
import { audit } from "../audit";
import { done, fail, text } from "../flash";
import { sign, verifySigner } from "../esign";
import { StockError, returnToSupplierStock } from "../inventory/stock";
import { RTS_CHECKLIST, getSupplierReturn, rtsLines } from "../inventory/supplier-returns";
import { notifyPeople, receivingWatchers } from "../notify";

const page = (id: string) => `/supplier-returns/${id}`;
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

function openOr(id: string, statuses: string[]) {
  const t = getSupplierReturn(id);
  if (!t) fail("/supplier-returns", "Return not found.");
  if (!statuses.includes(t!.status)) fail(page(id), `This return is ${t!.status}.`);
  return t!;
}

/** Step 1: the supplier was told (who, how) and asked for an RA. */
export async function recordSupplierTold(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const t = openOr(id, ["Awaiting RA"]);
  const contact = text(fd.get("contact"), 300).trim();
  if (!contact) fail(page(id), "Who at the supplier was told, and how (e-mail / phone)?");
  run("UPDATE erp_supplier_returns SET supplier_told_by = ?, supplier_told_at = datetime('now'), supplier_contact = ? WHERE id = ?", user.id, contact, id);
  await audit(user, "erp.rts.supplier_told", "erp_supplier_returns", id, { number: t.number, contact });
  revalidatePath(page(id));
  done(page(id), "Saved: supplier told. Add their RA when it comes.");
}

/** Step 2: the supplier's return authorisation (RA number, date, where to send it). The RA document is attached. */
export async function recordRa(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const t = openOr(id, ["Awaiting RA", "RA received"]);
  const ra = text(fd.get("ra_number"), 80).trim();
  const date = text(fd.get("ra_date"), 10);
  const shipTo = text(fd.get("ship_to"), 600).trim();
  if (!ra) fail(page(id), "Type the supplier's RA number.");
  if (!isDate(date)) fail(page(id), "RA date must be a date.");
  if (!shipTo) fail(page(id), "Where must it be sent? (address from the RA)");
  run("UPDATE erp_supplier_returns SET ra_number = ?, ra_date = ?, ship_to = ?, ra_by = ?, ra_at = datetime('now'), status = 'RA received', supplier_told_at = COALESCE(supplier_told_at, datetime('now')), supplier_told_by = COALESCE(supplier_told_by, ?) WHERE id = ?",
    ra, date, shipTo, user.id, user.id, id);
  await audit(user, "erp.rts.ra", "erp_supplier_returns", id, { number: t.number, ra, date });
  revalidatePath(page(id));
  done(page(id), `RA ${ra} saved. Attach the RA document, then do the checklist.`);
}

/** Step 3: distribution checklist before the goods leave (FRM/OPS/019 style), signed. */
export async function checkSupplierReturn(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const t = openOr(id, ["RA received", "Checked"]);
  const a: Record<string, string> = {};
  for (const { k } of RTS_CHECKLIST) {
    const v = text(fd.get(k));
    if (v !== "Yes" && v !== "N/A") fail(page(id), "Answer every checklist question (Yes or N/A).");
    a[k] = v;
  }
  if (a.ra !== "Yes" || a.pick !== "Yes") fail(page(id), "The RA and the picked goods must be checked (Yes) before shipping.");
  if (!rtsLines(id).some((l) => l.in_stock > 0)) fail(page(id), "No goods of this return are left in the warehouse.");
  if (!(await verifySigner(user, fd.get("password"), "erp_supplier_returns", id))) fail(page(id), "Wrong password: the checklist was not signed.");
  tx(() => {
    run("UPDATE erp_supplier_returns SET checklist = ?, checked_by = ?, checked_at = datetime('now'), status = 'Checked' WHERE id = ?", JSON.stringify(a), user.id, id);
    sign(user, "erp_supplier_returns", id, "rts_checked", { number: t.number, answers: a });
  });
  await audit(user, "erp.rts.checked", "erp_supplier_returns", id, { number: t.number, answers: a });
  revalidatePath(page(id));
  done(page(id), "Checklist signed. Ship it and record the waybill.");
}

/** Step 4: shipped back. The goods leave the stock (movement "Returned to supplier"). */
export async function shipSupplierReturn(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const t = openOr(id, ["Checked"]);
  const carrier = text(fd.get("carrier"), 80).trim();
  const waybill = text(fd.get("waybill"), 120).trim();
  if (!carrier || !waybill) fail(page(id), "Give the courier and the waybill number.");
  if (!(await verifySigner(user, fd.get("password"), "erp_supplier_returns", id))) fail(page(id), "Wrong password: nothing was shipped.");
  const lines = rtsLines(id);
  let units = 0;
  try {
    tx(() => {
      for (const l of lines) {
        const rows = all<{ id: string; qty: number }>("SELECT id, qty FROM erp_stock WHERE receipt_line_id = ? AND status IN ('Rejected','Damaged','Returned')", l.id);
        for (const x of rows) {
          returnToSupplierStock(user.id, x.id, x.qty, { ref_type: "supplier_return", ref_id: id, ref_number: t.number, reason: `RA ${t.ra_number}, ${carrier} ${waybill}` });
          units += x.qty;
        }
        run("UPDATE erp_receipt_lines SET returned_by = ?, returned_at = datetime('now'), return_ref = ? WHERE id = ?", user.id, `${t.number} / RA ${t.ra_number} / ${carrier} ${waybill}`, l.id);
      }
      run("UPDATE erp_supplier_returns SET carrier = ?, waybill = ?, shipped_by = ?, shipped_at = datetime('now'), status = 'Shipped' WHERE id = ?", carrier, waybill, user.id, id);
      sign(user, "erp_supplier_returns", id, "rts_shipped", { number: t.number, carrier, waybill, units });
    });
  } catch (e) {
    if (e instanceof StockError) fail(page(id), e.message);
    throw e;
  }
  await audit(user, "erp.rts.shipped", "erp_supplier_returns", id, { number: t.number, ra: t.ra_number, carrier, waybill, units });
  notifyPeople(receivingWatchers(), `${t.number} shipped back to ${t.supplier_name ?? "the supplier"} (RA ${t.ra_number}, ${carrier} ${waybill}).`, page(id), user.id);
  revalidatePath(page(id));
  done(page(id), `${units} unit(s) shipped back to the supplier. Print the Return to Supplier note for the file.`);
}

export async function cancelSupplierReturn(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const t = openOr(id, ["Awaiting RA", "RA received", "Checked"]);
  const reason = text(fd.get("reason"), 300).trim();
  if (!reason) fail(page(id), "Give the reason for cancelling.");
  tx(() => {
    run("UPDATE erp_receipt_lines SET supplier_return_id = NULL, reject_action = 'Keep in reject area until the supplier decides' WHERE supplier_return_id = ?", id);
    run("UPDATE erp_supplier_returns SET status = 'Cancelled', notes = ? WHERE id = ?", reason, id);
  });
  await audit(user, "erp.rts.cancel", "erp_supplier_returns", id, { number: t.number, reason });
  done(page(id), "Cancelled. The goods stay in the reject area.");
}
