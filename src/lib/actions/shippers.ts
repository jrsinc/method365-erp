"use server";
import { revalidatePath } from "next/cache";
import { requirePerm } from "../auth/dal";
import { get, newId, run, tx } from "../db";
import { audit } from "../audit";
import { done, fail, opt, text } from "../flash";
import { getShipper, openCycle } from "../shippers";

const BACK = "/ship/shippers";
const yn = (v: FormDataEntryValue | null) => (v === "yes" ? 1 : v === "no" ? 0 : null);
const dateOr = (v: FormDataEntryValue | null) => {
  const d = text(v, 10) || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > new Date().toISOString().slice(0, 10)) fail(BACK, "Choose a date (not in the future).");
  return d;
};

export async function addShipper(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const code = text(fd.get("code"), 40).toUpperCase();
  if (!code) fail(BACK, "Give the shipper ID (as written on the shipper).");
  if (get("SELECT 1 FROM erp_shippers WHERE code = ?", code)) fail(BACK, `Shipper ${code} already exists.`);
  const model = opt(fd.get("model"), 80);
  run("INSERT INTO erp_shippers(id, code, model, notes, created_by) VALUES (?,?,?,?,?)", newId(), code, model, opt(fd.get("notes"), 300), user.id);
  await audit(user, "erp.shipper.add", "erp_shippers", code, { code, model });
  revalidatePath(BACK);
  done(BACK, `Shipper ${code} added (ready to use).`);
}

/** Outgoing: only a Ready shipper in satisfactory condition goes out (FRM/OPS/050 "Outgoing shipper"). */
export async function dispatchShipper(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const s = getShipper(text(fd.get("shipper_id")));
  if (!s) fail(BACK, "Shipper not found.");
  if (s.status !== "Ready") fail(BACK, `${s.code} is not ready to use (${s.status}). A returned shipper must be cleaned and inspected first.`);
  const ok = yn(fd.get("out_ok"));
  if (ok == null) fail(BACK, `Tick the condition of ${s.code} (satisfactory or not).`);
  if (!ok) fail(BACK, `${s.code} is not in satisfactory condition: don't send it. Use “Pull back for inspection” instead.`);
  const shipmentId = text(fd.get("shipment_id")) || null;
  const shp = shipmentId ? get<{ number: string }>("SELECT number FROM erp_shipments WHERE id = ?", shipmentId) : null;
  const ref = opt(fd.get("shipment_ref"), 80) ?? shp?.number ?? null;
  if (!ref) fail(BACK, "Give the shipment reference (SO / DO / invoice) or choose the shipment.");
  const day = dateOr(fd.get("out_date"));
  tx(() => {
    run(`INSERT INTO erp_shipper_cycles(id, shipper_id, out_date, out_ok, shipment_ref, shipment_id, out_by, out_at) VALUES (?,?,?,?,?,?,?,datetime('now'))`,
      newId(), s.id, day, 1, ref, shipmentId, user.id);
    run("UPDATE erp_shippers SET status = 'Dispatched', uses = uses + 1 WHERE id = ?", s.id);
  });
  await audit(user, "erp.shipper.dispatch", "erp_shippers", s.id, { shipper: s.code, ref });
  revalidatePath(BACK);
  done(BACK, `${s.code} dispatched with ${ref}.`);
}

/** Incoming: a returned shipper goes to quarantine until it is cleaned and inspected (SOP OPS-034 5.1). */
export async function receiveShipper(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const s = getShipper(text(fd.get("shipper_id")));
  if (!s) fail(BACK, "Shipper not found.");
  const ok = yn(fd.get("in_ok"));
  if (ok == null) fail(BACK, `Tick the condition of ${s.code} as received.`);
  const day = dateOr(fd.get("in_date"));
  const c = openCycle(s.id);
  if (s.status === "Dispatched" && c) {
    if (day < c.out_date) fail(BACK, "The return date is before the dispatch date.");
    run("UPDATE erp_shipper_cycles SET in_date = ?, in_ok = ?, in_by = ?, in_at = datetime('now') WHERE id = ?", day, ok, user.id, c.id);
  } else if (s.status === "Ready") {
    // Pulled back for inspection without a dispatch (damage found on the shelf).
    run(`INSERT INTO erp_shipper_cycles(id, shipper_id, out_date, out_ok, shipment_ref, out_by, out_at, in_date, in_ok, in_by, in_at)
         VALUES (?,?,?,0,'Inspection (not dispatched)',?,datetime('now'),?,?,?,datetime('now'))`, newId(), s.id, day, user.id, day, ok, user.id);
  } else fail(BACK, `${s.code} is ${s.status}: nothing to receive.`);
  run("UPDATE erp_shippers SET status = 'Quarantine' WHERE id = ?", s.id);
  await audit(user, "erp.shipper.receive", "erp_shippers", s.id, { shipper: s.code, condition_ok: !!ok });
  revalidatePath(BACK);
  done(BACK, `${s.code} received into quarantine. Clean and inspect it before reuse.`);
}

/** Cleaning, inspection and decision Use / Reject (SOP OPS-034 5.2–5.6). */
export async function inspectShipper(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const s = getShipper(text(fd.get("shipper_id")));
  if (!s) fail(BACK, "Shipper not found.");
  if (s.status !== "Quarantine") fail(BACK, `${s.code} is not waiting for inspection.`);
  const c = openCycle(s.id);
  if (!c) fail(BACK, "No open record for this shipper.");
  const cleaned = yn(fd.get("cleaned")), inspected = yn(fd.get("inspected")), defects = yn(fd.get("defects"));
  const decision = text(fd.get("decision"));
  const remarks = opt(fd.get("remarks"), 500);
  if (cleaned == null || inspected == null || defects == null) fail(BACK, "Answer cleaning, inspection and defects (yes / no).");
  if (!["Use", "Reject"].includes(decision)) fail(BACK, "Choose the decision: Use or Reject.");
  if (decision === "Use" && (!cleaned || !inspected)) fail(BACK, `${s.code} can only be reused after cleaning and inspection.`);
  if (decision === "Use" && defects && !remarks) fail(BACK, "Defects were found: describe the refurbishment (parts replaced, post-repair check) in Remarks, or reject it.");
  if (decision === "Reject" && !remarks) fail(BACK, "Give the reason for rejecting it.");
  tx(() => {
    run("UPDATE erp_shipper_cycles SET cleaned = ?, inspected = ?, defects = ?, decision = ?, remarks = ?, done_by = ?, done_at = datetime('now') WHERE id = ?",
      cleaned, inspected, defects, decision, remarks, user.id, c.id);
    run("UPDATE erp_shippers SET status = ? WHERE id = ?", decision === "Use" ? "Ready" : "Rejected", s.id);
  });
  await audit(user, "erp.shipper.inspect", "erp_shippers", s.id, { shipper: s.code, cleaned, inspected, defects, decision, remarks });
  revalidatePath(BACK);
  done(BACK, decision === "Use" ? `${s.code} is ready to use: move it to the Ready-to-use location.` : `${s.code} rejected: it can't be used again.`);
}
