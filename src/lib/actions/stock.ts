"use server";
import { revalidatePath } from "next/cache";
import { requirePerm } from "../auth/dal";
import { get, newId, run, tx } from "../db";
import { audit } from "../audit";
import { done, fail, num, opt, text } from "../flash";
import { ADJUST_REASONS, type StockStatus } from "../inventory/constants";
import { StockError, getStock, moveStock, setStockQty } from "../inventory/stock";
import { getErpSettings, nextNumber } from "../erp-settings";
import { sign, verifySigner } from "../esign";
import type { SessionUser } from "../auth/session";

const page = (id: string) => `/stock/${id}`;

function wrap(back: string, fn: () => void) {
  try {
    tx(fn);
  } catch (e) {
    if (e instanceof StockError) fail(back, e.message);
    throw e;
  }
}

const stockInfo = (id: string) =>
  get<{ product: string; lot: string | null; location: string; status: string; qty: number }>(
    `SELECT p.name AS product, lt.lot, l.code AS location, s.status, s.qty FROM erp_stock s JOIN products p ON p.id = s.product_id
       LEFT JOIN erp_lots lt ON lt.id = s.lot_id JOIN erp_locations l ON l.id = s.location_id WHERE s.id = ?`, id);

/** Move stock to another bin, same status (putaway / transfer between bins or warehouses). */
export async function moveStockAction(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("stock_id"));
  const s = getStock(id);
  if (!s) fail("/stock", "That stock no longer exists (moved or used up).");
  const qty = num(fd.get("qty"));
  const to = text(fd.get("to_location_id"));
  const before = stockInfo(id);
  wrap(page(id), () => moveStock(user.id, id, qty, to, s.status, "move", { ref_type: "move", ref_id: id, reason: opt(fd.get("reason"), 300) }));
  const toCode = get<{ code: string }>("SELECT code FROM erp_locations WHERE id = ?", to)?.code;
  await audit(user, "erp.stock.move", "erp_stock", id, { ...before, moved: qty, to: toCode });
  revalidatePath("/stock");
  done(get("SELECT 1 FROM erp_stock WHERE id = ?", id) ? page(id) : "/stock", `Moved ${qty} to ${toCode}.`);
}

/** QA: put stock on hold, or release it from hold back to its previous use (status change; bin must fit). */
export async function holdStockAction(fd: FormData) {
  const user = await requirePerm("erp.qa");
  const id = text(fd.get("stock_id"));
  const s = getStock(id);
  if (!s) fail("/stock", "That stock no longer exists.");
  const action = text(fd.get("action"));
  const reason = text(fd.get("reason"), 500);
  if (!reason) fail(page(id), "Give the reason.");
  const to = text(fd.get("to_location_id")) || s.location_id;
  let toStatus: StockStatus;
  if (action === "hold") {
    if (s.status === "Hold") fail(page(id), "Already on hold.");
    toStatus = "Hold";
  } else if (action === "release") {
    // Quarantine stock from a receipt is released through the receipt's QA review (GRN), not here.
    if (s.status !== "Hold") fail(page(id), "Only stock on hold can be released here. Quarantine stock is released from its goods receipt (QA review).");
    toStatus = "Released";
  } else if (action === "reject") {
    toStatus = "Rejected";
  } else fail(page(id), "Choose an action.");
  if (!(await verifySigner(user, fd.get("password"), "erp_stock", id))) fail(page(id), "Wrong password: nothing changed.");
  const before = stockInfo(id);
  wrap(page(id), () => {
    moveStock(user.id, id, s.qty, to, toStatus, `qa_${action}`, { ref_type: "stock", ref_id: id, reason });
    sign(user, "erp_stock", id, action === "hold" ? "hold" : action === "release" ? "release_hold" : "qa_rejected", { before, toStatus, to }, reason);
  });
  await audit(user, `erp.stock.${action}`, "erp_stock", id, { ...before, to_status: toStatus, reason });
  revalidatePath("/stock");
  done(get("SELECT 1 FROM erp_stock WHERE id = ?", id) ? page(id) : "/stock", `Stock is now ${toStatus}.`);
}

function postAdjustment(user: SessionUser, adjId: string) {
  const a = get<{ stock_id: string; qty_after: number; number: string; reason: string; reference: string | null }>("SELECT * FROM erp_adjustments WHERE id = ?", adjId)!;
  setStockQty(user.id, a.stock_id, a.qty_after, { ref_type: "adjustment", ref_id: adjId, ref_number: a.number, reason: `${a.reason}${a.reference ? ` (${a.reference})` : ""}` });
}

/** Adjustment with reason and reference. Above the approval limit (or with no cost known) it waits for a second person. */
export async function requestAdjustment(fd: FormData) {
  const user = await requirePerm("erp.adjust");
  const id = text(fd.get("stock_id"));
  const s = getStock(id);
  if (!s) fail("/stock", "That stock no longer exists.");
  const newQty = num(fd.get("new_qty"));
  if (!(newQty >= 0)) fail(page(id), "Enter the counted / correct quantity (0 or more).");
  if (newQty === s.qty) fail(page(id), "The quantity is unchanged.");
  const reason = text(fd.get("reason"), 60);
  if (!(ADJUST_REASONS as readonly string[]).includes(reason)) fail(page(id), "Choose a reason.");
  const reference = opt(fd.get("reference"), 200);
  const note = opt(fd.get("note"), 500);
  if (reason === "Other" && !note) fail(page(id), "Explain the reason in the note.");
  const pending = get("SELECT 1 FROM erp_adjustments WHERE stock_id = ? AND status = 'Pending approval'", id);
  if (pending) fail(page(id), "An adjustment for this stock is already waiting for approval.");
  if (!(await verifySigner(user, fd.get("password"), "erp_stock", id))) fail(page(id), "Wrong password: no adjustment made.");

  const value = s.unit_cost != null ? Math.abs(newQty - s.qty) * s.unit_cost : null;
  const limit = getErpSettings().adjust_approval_limit;
  const needsApproval = value == null || value > limit;
  const adjId = newId();
  let number = "";
  wrap(page(id), () => {
    number = nextNumber("adjustment");
    run(
      `INSERT INTO erp_adjustments(id, number, stock_id, product_id, lot_id, location_id, qty_before, qty_after, value, reason, reference, status, requested_by, decision_note)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      adjId, number, id, s.product_id, s.lot_id, s.location_id, s.qty, newQty, value, reason, reference, needsApproval ? "Pending approval" : "Posted", user.id, note,
    );
    sign(user, "erp_adjustments", adjId, "adjust_requested", { number, stock: id, from: s.qty, to: newQty, reason, reference }, note);
    if (!needsApproval) postAdjustment(user, adjId);
  });
  await audit(user, needsApproval ? "erp.adjust.request" : "erp.adjust.post", "erp_adjustments", adjId,
    { number, ...stockInfo(id), from: s.qty, to: newQty, value, reason, reference, note });
  revalidatePath("/stock");
  if (needsApproval) done(page(id), `${number} is waiting for approval (value ${value == null ? "unknown" : value.toFixed(2)} is over the limit ${limit}).`);
  done(get("SELECT 1 FROM erp_stock WHERE id = ?", id) ? page(id) : "/stock", `${number} posted: quantity ${s.qty} → ${newQty}.`);
}

/** Approve or reject a pending adjustment. Four-eyes: not the person who asked for it. */
export async function decideAdjustment(fd: FormData) {
  const user = await requirePerm("erp.approve");
  const adjId = text(fd.get("id"));
  const back = "/quality";
  const a = get<{ number: string; status: string; requested_by: string; stock_id: string; qty_before: number; qty_after: number }>("SELECT * FROM erp_adjustments WHERE id = ?", adjId);
  if (!a || a.status !== "Pending approval") fail(back, "This adjustment is not waiting for approval.");
  if (a.requested_by === user.id) fail(back, "You asked for this adjustment, so someone else must approve it (four-eyes rule).");
  const decision = text(fd.get("decision"));
  if (decision !== "approve" && decision !== "reject") fail(back, "Choose approve or reject.");
  const note = opt(fd.get("note"), 500);
  if (decision === "reject" && !note) fail(back, "Give the reason for rejecting.");
  if (!(await verifySigner(user, fd.get("password"), "erp_adjustments", adjId))) fail(back, "Wrong password: nothing changed.");
  wrap(back, () => {
    const s = getStock(a.stock_id);
    if (decision === "approve") {
      if (!s || s.qty !== a.qty_before) throw new StockError(`${a.number}: the stock changed since the request (now ${s?.qty ?? 0}, was ${a.qty_before}). Reject it and ask for a new count.`);
      postAdjustment(user, adjId);
    }
    run("UPDATE erp_adjustments SET status = ?, decided_by = ?, decided_at = datetime('now'), decision_note = COALESCE(?, decision_note) WHERE id = ?",
      decision === "approve" ? "Posted" : "Rejected", user.id, note, adjId);
    sign(user, "erp_adjustments", adjId, decision === "approve" ? "adjust_approved" : "adjust_rejected", { number: a.number, decision }, note);
  });
  await audit(user, decision === "approve" ? "erp.adjust.approve" : "erp.adjust.reject", "erp_adjustments", adjId, { number: a.number, from: a.qty_before, to: a.qty_after, note });
  revalidatePath(back);
  done(back, `${a.number} ${decision === "approve" ? "approved and posted" : "rejected"}.`);
}
