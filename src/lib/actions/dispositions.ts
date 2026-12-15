"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePerm } from "../auth/dal";
import { all, get, newId, run, tx } from "../db";
import { audit } from "../audit";
import { done, fail, opt, text } from "../flash";
import { CARRIERS, DISP_DOC, DISPOSITIONS, SUPPLIER_OK } from "../inventory/constants";
import { StockError, disposeStock, markPendingDestruction } from "../inventory/stock";
import { disposableStock, getDisposition, getDispositionLines, type DispositionLine, type DispositionRec } from "../inventory/dispositions";
import { nextNumber } from "../erp-settings";
import { sign, verifySigner } from "../esign";
import { notifyPeople, qaPeople } from "../notify";
import type { SessionUser } from "../auth/session";

/**
 * Disposition and destruction (SOP OPS-012 v3.0).
 * FRM/OPS/047: JRS lists the material, the customer says Destroy / Store / Return per line (signature or e-mail),
 * the Project Manager completes it with the e-mail reference (5.1–5.2) and a warehouse member verifies it.
 * FRM/OPS/009: Operation picks the material and a second Operation person verifies it against the request
 * (5.5–5.6), QA verifies and approves (5.7), nothing leaves without the statutory / legal documents and an approved
 * destruction vendor (5.4, 5.10), the vendor's certificate is reviewed by Operations and the stock written off
 * (5.13–5.14), QA approves the certificate, and it is sent to the client and sponsor (5.15).
 */

const page = (id: string) => `/dispositions/${id}`;
const isDate = (s: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const hasFile = (id: string, kind: string) => !!get("SELECT 1 FROM erp_files WHERE entity = 'erp_dispositions' AND entity_id = ? AND kind = ?", id, kind);

function openOr(id: string, statuses: string[]): DispositionRec {
  const d = getDisposition(id);
  if (!d) fail("/dispositions", "Disposition record not found.");
  if (!statuses.includes(d.status)) fail(page(id), `This record is ${d.status}: that step is closed.`);
  return d;
}

function run2(back: string, fn: () => void) {
  try { tx(fn); } catch (e) {
    if (e instanceof StockError) fail(back, e.message);
    throw e;
  }
}

/** The stock on each line must still be what was listed (same quantity and status), else the record is out of date. */
function stockUnchanged(lines: DispositionLine[], which = (l: DispositionLine) => !l.done_at) {
  for (const l of lines.filter(which)) {
    if (l.stock_qty == null) throw new StockError(`${l.product_name}${l.lot ? ` lot ${l.lot}` : ""}: that stock is gone (moved or used). Remove the line.`);
    if (l.stock_qty !== l.qty) throw new StockError(`${l.product_name}${l.lot ? ` lot ${l.lot}` : ""}: the bin now holds ${l.stock_qty}, the record says ${l.qty}. Remove the line and add it again.`);
  }
}

function addStockLines(user: SessionUser, d: { id: string; warehouse_id: string }, stockIds: string[], returnId?: string | null) {
  const ok = new Map(disposableStock(d.warehouse_id, returnId).map((s) => [s.id, s]));
  let n = 0;
  for (const sid of stockIds) {
    const s = ok.get(sid);
    if (!s) throw new StockError("Some of the chosen stock can't go on a disposition any more (moved, reserved or already on another record). Reload and choose again.");
    run(`INSERT INTO erp_disposition_lines(id, disposition_id, stock_id, product_id, lot_id, location_id, status_from, qty, return_line_id, created_by)
         VALUES (?,?,?,?,?,?,?,?,?,?)`, newId(), d.id, s.id, s.product_id, s.lot_id, s.location_id, s.status, s.qty, s.return_line_id, user.id);
    n++;
  }
  return n;
}

/** New FRM/OPS/047, optionally for everything still held from one return. */
export async function createDisposition(fd: FormData) {
  const user = await requirePerm("erp.store");
  const back = "/dispositions/new";
  const warehouseId = text(fd.get("warehouse_id"));
  if (!get("SELECT 1 FROM erp_warehouses WHERE id = ? AND active = 1", warehouseId)) fail(back, "Choose the warehouse.");
  const accountId = text(fd.get("account_id")) || null;
  const account = accountId ? get<{ name: string }>("SELECT name FROM accounts WHERE id = ?", accountId) : null;
  if (accountId && !account) fail(back, "Customer not found.");
  const returnId = text(fd.get("return_id")) || null;
  const ret = returnId ? get<{ number: string; warehouse_id: string; client_name: string | null; protocol: string | null; account_id: string | null; status: string }>(
    "SELECT number, warehouse_id, client_name, protocol, account_id, status FROM erp_returns WHERE id = ?", returnId) : null;
  if (returnId && !ret) fail(back, "Return not found.");
  if (ret && ret.warehouse_id !== warehouseId) fail(back, `Return ${ret.number} is in another warehouse.`);
  const clientName = opt(fd.get("client_name"), 160) ?? account?.name ?? ret?.client_name ?? null;
  const protocol = opt(fd.get("protocol"), 80) ?? ret?.protocol ?? null;
  if (!clientName) fail(back, "Choose the customer (or type the name).");
  if (!protocol) fail(back, "Enter the study / protocol number.");
  const id = newId();
  let number = "";
  let lines = 0;
  run2(back, () => {
    number = nextNumber("disposition");
    run(`INSERT INTO erp_dispositions(id, number, warehouse_id, account_id, return_id, client_name, protocol, notes, created_by) VALUES (?,?,?,?,?,?,?,?,?)`,
      id, number, warehouseId, accountId ?? ret?.account_id ?? null, returnId, clientName, protocol, opt(fd.get("notes"), 1000), user.id);
    if (returnId) lines = addStockLines(user, { id, warehouse_id: warehouseId }, disposableStock(warehouseId, returnId).map((s) => s.id), returnId);
  });
  await audit(user, "erp.disposition.create", "erp_dispositions", id, { number, client: clientName, protocol, return: ret?.number ?? null, lines });
  redirect(page(id));
}

export async function addDispositionLines(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const d = openOr(id, ["Draft"]);
  const ids = fd.getAll("stock_id").map((v) => text(v, 60)).filter(Boolean).slice(0, 500);
  if (!ids.length) fail(page(id), "Tick the stock to add.");
  let n = 0;
  run2(page(id), () => { n = addStockLines(user, d, ids); });
  await audit(user, "erp.disposition.line.add", "erp_dispositions", id, { number: d.number, stock: ids });
  revalidatePath(page(id));
  done(page(id), `Added ${n} line(s).`);
}

/** Bound to the line (a button inside the decisions form, so it can't carry its own form fields). */
export async function removeDispositionLine(lineId: string, fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const d = openOr(id, ["Draft"]);
  const l = get<{ stock_id: string; qty: number }>("SELECT stock_id, qty FROM erp_disposition_lines WHERE id = ? AND disposition_id = ?", lineId, id);
  if (!l) fail(page(id), "Line not found.");
  run("DELETE FROM erp_disposition_lines WHERE id = ?", lineId);
  await audit(user, "erp.disposition.line.remove", "erp_dispositions", id, { number: d.number, ...l });
  revalidatePath(page(id));
  done(page(id), "Line removed.");
}

/** The customer's answer, line by line (5.2: completed with reference to the e-mail). */
export async function saveDecisions(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const d = openOr(id, ["Draft"]);
  const lines = getDispositionLines(id);
  const all3 = text(fd.get("all"));
  const changes: Record<string, string | null> = {};
  for (const l of lines) {
    const v = (DISPOSITIONS as readonly string[]).includes(all3) ? all3 : text(fd.get(`decision_${l.id}`));
    const dec = (DISPOSITIONS as readonly string[]).includes(v) ? v : null;
    if (dec !== l.decision) { run("UPDATE erp_disposition_lines SET decision = ? WHERE id = ?", dec, l.id); changes[l.id] = dec; }
  }
  const approvalDate = opt(fd.get("approval_date"), 10);
  if (approvalDate && !isDate(approvalDate)) fail(page(id), "The approval date must be a date.");
  const v = { customer_rep: opt(fd.get("customer_rep"), 160), approval_date: approvalDate, approval_ref: opt(fd.get("approval_ref"), 300), notes: opt(fd.get("notes"), 1000) };
  run("UPDATE erp_dispositions SET customer_rep = ?, approval_date = ?, approval_ref = ?, notes = ? WHERE id = ?", v.customer_rep, v.approval_date, v.approval_ref, v.notes, id);
  await audit(user, "erp.disposition.decisions", "erp_dispositions", id, { number: d.number, ...v, decisions: changes });
  revalidatePath(page(id));
  done(page(id), "Saved.");
}

/** Prepared by the Project Manager: every line decided, the customer's approval recorded and attached. */
export async function prepareDisposition(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const d = openOr(id, ["Draft"]);
  const lines = getDispositionLines(id);
  if (!lines.length) fail(page(id), "Add the material first.");
  const open = lines.filter((l) => !l.decision);
  if (open.length) fail(page(id), `Choose Destroy, Store or Return for every line (${open.length} without a decision).`);
  if (!d.customer_rep || !d.approval_date || !d.approval_ref) fail(page(id), "Record the customer's approval: representative, date and reference (e.g. the e-mail subject), and save.");
  if (!hasFile(id, DISP_DOC.approval)) fail(page(id), `Attach the customer's approval (signed form or e-mail) as "${DISP_DOC.approval}".`);
  if (!(await verifySigner(user, fd.get("password"), "erp_dispositions", id))) fail(page(id), "Wrong password: nothing was signed.");
  run2(page(id), () => {
    stockUnchanged(lines);
    run("UPDATE erp_dispositions SET status = 'Prepared', prepared_by = ?, prepared_at = datetime('now') WHERE id = ?", user.id, id);
    sign(user, "erp_dispositions", id, "disp_prepared", { number: d.number, rep: d.customer_rep, ref: d.approval_ref, lines: lines.map((l) => [l.stock_id, l.qty, l.decision]) });
  });
  await audit(user, "erp.disposition.prepare", "erp_dispositions", id, { number: d.number });
  revalidatePath("/dispositions");
  done(page(id), `${d.number} prepared. A warehouse member (someone else) verifies it against the stock.`);
}

/**
 * Verified by a warehouse member (four-eyes with the preparer). The decisions take effect: Destroy → Pending
 * destruction (stays in its red bin, locked); Store → stays where it is; Return → waits for dispatch to the customer.
 */
export async function verifyDisposition(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const d = openOr(id, ["Prepared"]);
  const decision = text(fd.get("decision"));
  if (d.prepared_by === user.id) {
    await audit(user, "erp.qa.denied", "erp_dispositions", id, { reason: "four-eyes: same person prepared the disposition" });
    fail(page(id), "You prepared this record, so another warehouse member must verify it (four-eyes rule).");
  }
  if (decision === "reopen") {
    const reason = opt(fd.get("reason"), 500);
    if (!reason) fail(page(id), "Say what is wrong, so the preparer can fix it.");
    run("UPDATE erp_dispositions SET status = 'Draft', prepared_by = NULL, prepared_at = NULL WHERE id = ?", id);
    notifyPeople([d.prepared_by], `Disposition ${d.number} sent back: ${reason}`, page(id), user.id);
    await audit(user, "erp.disposition.reopen", "erp_dispositions", id, { number: d.number, reason });
    revalidatePath(page(id));
    done(page(id), "Sent back to the preparer. The previous signature stays on record.");
  }
  const lines = getDispositionLines(id);
  if (!(await verifySigner(user, fd.get("password"), "erp_dispositions", id))) fail(page(id), "Wrong password: nothing was signed.");
  run2(page(id), () => {
    stockUnchanged(lines);
    const ref = { ref_type: "disposition", ref_id: id, ref_number: d.number };
    for (const l of lines) {
      if (l.decision === "Destroy") markPendingDestruction(user.id, l.stock_id, { ...ref, reason: "Customer disposition: destroy" });
      if (l.decision === "Store") run("UPDATE erp_disposition_lines SET done_at = datetime('now') WHERE id = ?", l.id);
    }
    run("UPDATE erp_dispositions SET status = 'Approved', verified_by = ?, verified_at = datetime('now') WHERE id = ?", user.id, id);
    sign(user, "erp_dispositions", id, "disp_verified", { number: d.number, lines: lines.map((l) => [l.stock_id, l.qty, l.decision]) });
  });
  const destroy = lines.filter((l) => l.decision === "Destroy").length;
  const back = lines.filter((l) => l.decision === "Return").length;
  if (destroy) notifyPeople([...qaPeople(), d.prepared_by], `Disposition ${d.number} approved: ${destroy} line(s) to destroy (${d.client_name}, ${d.protocol}). Pick, verify, then QA approves.`, page(id), user.id);
  await audit(user, "erp.disposition.verify", "erp_dispositions", id, { number: d.number, destroy, store: lines.length - destroy - back, return: back });
  closeIfDone(id);
  revalidatePath("/dispositions");
  done(page(id), destroy ? `Verified. ${destroy} line(s) are now Pending destruction.` : "Verified.");
}

/** 5.5: Operation picks all the material to destroy. */
export async function destructionPicked(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const d = openOr(id, ["Approved"]);
  const lines = getDispositionLines(id).filter((l) => l.decision === "Destroy");
  if (!lines.length) fail(page(id), "Nothing on this record is to be destroyed.");
  if (d.picked_at) fail(page(id), "Already picked.");
  if (!(await verifySigner(user, fd.get("password"), "erp_dispositions", id))) fail(page(id), "Wrong password: nothing was signed.");
  run2(page(id), () => {
    stockUnchanged(lines);
    run("UPDATE erp_dispositions SET picked_by = ?, picked_at = datetime('now') WHERE id = ?", user.id, id);
    sign(user, "erp_dispositions", id, "destr_picked", { number: d.number, lines: lines.map((l) => [l.stock_id, l.qty]) });
  });
  await audit(user, "erp.destruction.picked", "erp_dispositions", id, { number: d.number, lines: lines.length });
  revalidatePath(page(id));
  done(page(id), "Picked. A second Operation person verifies it against the customer's request.");
}

/** 5.6: a second Operation person verifies the picked material against the customer's request. */
export async function destructionOpsCheck(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const d = openOr(id, ["Approved"]);
  if (!d.picked_at || d.ops_checked_at) fail(page(id), "Not waiting for the Operation check.");
  if (d.picked_by === user.id) fail(page(id), "You picked this material, so another Operation person must verify it (four-eyes rule).");
  if (!(await verifySigner(user, fd.get("password"), "erp_dispositions", id))) fail(page(id), "Wrong password: nothing was signed.");
  run2(page(id), () => {
    stockUnchanged(getDispositionLines(id).filter((l) => l.decision === "Destroy"));
    run("UPDATE erp_dispositions SET ops_checked_by = ?, ops_checked_at = datetime('now') WHERE id = ?", user.id, id);
    sign(user, "erp_dispositions", id, "destr_verified", { number: d.number });
  });
  notifyPeople(qaPeople(), `Destruction ${d.number}: material picked and verified. QA to verify and approve.`, page(id), user.id);
  await audit(user, "erp.destruction.ops_check", "erp_dispositions", id, { number: d.number });
  revalidatePath(page(id));
  done(page(id), "Verified. QA is told to verify and approve.");
}

/** 5.7: QA verifies and approves against the customer's request, or sends it back to be picked again. */
export async function destructionQa(fd: FormData) {
  const user = await requirePerm("erp.qa");
  const id = text(fd.get("id"));
  const d = openOr(id, ["Approved"]);
  if (!d.ops_checked_at || d.qa_at) fail(page(id), "Not waiting for QA.");
  if (d.picked_by === user.id || d.ops_checked_by === user.id) {
    await audit(user, "erp.qa.denied", "erp_dispositions", id, { reason: "four-eyes: QA picked or verified the material" });
    fail(page(id), "You picked or verified this material, so another QA person must approve it (four-eyes rule).");
  }
  const decision = text(fd.get("decision"));
  const note = opt(fd.get("note"), 1000);
  if (decision === "reject" && !note) fail(page(id), "Say what is wrong.");
  if (!(await verifySigner(user, fd.get("password"), "erp_dispositions", id))) fail(page(id), "Wrong password: nothing was signed.");
  if (decision === "reject") {
    run("UPDATE erp_dispositions SET picked_by = NULL, picked_at = NULL, ops_checked_by = NULL, ops_checked_at = NULL WHERE id = ?", id);
    notifyPeople([d.picked_by, d.ops_checked_by], `Destruction ${d.number} not approved by QA: ${note}. Pick and verify again.`, page(id), user.id);
    await audit(user, "erp.destruction.qa_reject", "erp_dispositions", id, { number: d.number, note });
    revalidatePath(page(id));
    done(page(id), "Sent back: Operation picks and verifies again. The earlier signatures stay on record.");
  }
  run2(page(id), () => {
    run("UPDATE erp_dispositions SET qa_by = ?, qa_at = datetime('now') WHERE id = ?", user.id, id);
    sign(user, "erp_dispositions", id, "destr_qa", { number: d.number, note }, note);
  });
  notifyPeople([d.picked_by, d.ops_checked_by, d.prepared_by], `Destruction ${d.number} approved by QA. Pack it, attach the legal documents and hand it to the vendor.`, page(id), user.id);
  await audit(user, "erp.destruction.qa", "erp_dispositions", id, { number: d.number, note });
  revalidatePath("/quality");
  done(page(id), "Approved. Operation packs the material and hands it to the destruction vendor.");
}

/** 5.8–5.11: packed, legal documents attached, approved destruction vendor collects. */
export async function dispatchDestruction(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const d = openOr(id, ["Approved"]);
  if (!d.qa_at || d.dispatched_at) fail(page(id), "Not waiting for dispatch to the vendor.");
  const vendorId = text(fd.get("vendor_id"));
  const v = get<{ name: string; status: string | null }>("SELECT name, status FROM suppliers WHERE id = ?", vendorId);
  const legal = opt(fd.get("legal_ref"), 300);
  const date = opt(fd.get("dispatch_date"), 10);
  const ref = opt(fd.get("dispatch_ref"), 200);
  run("UPDATE erp_dispositions SET vendor_id = ?, legal_ref = ?, dispatch_date = ?, dispatch_ref = ? WHERE id = ?", v ? vendorId : null, legal, date, ref, id);
  if (!v) fail(page(id), "Choose the destruction vendor.");
  if (!SUPPLIER_OK.includes(v.status ?? "")) fail(page(id), `${v.name} is ${v.status ?? "not approved"} in the CRM: only an approved destruction vendor may be used (SOP OPS-012 5.4).`);
  if (!legal || !hasFile(id, DISP_DOC.legal)) fail(page(id), `Dispatch is blocked without the statutory / legal documents (SOP OPS-012 5.10): give their reference and attach them as "${DISP_DOC.legal}".`);
  if (!isDate(date)) fail(page(id), "Enter the date the vendor collected the material.");
  if (!(await verifySigner(user, fd.get("password"), "erp_dispositions", id))) fail(page(id), "Wrong password: nothing was signed.");
  run2(page(id), () => {
    run("UPDATE erp_dispositions SET dispatched_by = ?, dispatched_at = datetime('now') WHERE id = ?", user.id, id);
    sign(user, "erp_dispositions", id, "destr_dispatched", { number: d.number, vendor: vendorId, legal, date, ref });
  });
  await audit(user, "erp.destruction.dispatch", "erp_dispositions", id, { number: d.number, vendor: v.name, legal, date, ref });
  revalidatePath(page(id));
  done(page(id), "Handed to the vendor. When their certificate of destruction comes, attach it and review it.");
}

/** 5.13–5.14: Operations reviews the vendor's certificate and the destroyed stock is written off. */
export async function reviewCertificate(fd: FormData) {
  const user = await requirePerm("erp.adjust");
  const id = text(fd.get("id"));
  const d = openOr(id, ["Approved"]);
  if (!d.dispatched_at || d.cert_reviewed_at) fail(page(id), "Not waiting for the certificate.");
  const certNo = opt(fd.get("cert_no"), 100);
  const certDate = opt(fd.get("cert_date"), 10);
  const remarks = opt(fd.get("remarks"), 1000);
  run("UPDATE erp_dispositions SET cert_no = ?, cert_date = ?, remarks = ? WHERE id = ?", certNo, certDate, remarks, id);
  if (!certNo || !isDate(certDate)) fail(page(id), "Enter the vendor's certificate number and date.");
  if (!hasFile(id, DISP_DOC.cert)) fail(page(id), `Attach the vendor's certificate as "${DISP_DOC.cert}".`);
  if (fd.get("matches") !== "yes") fail(page(id), "Check the certificate against the list (products, lots, quantities) and tick that it matches. If it doesn't, write it in the remarks and contact the vendor.");
  const lines = getDispositionLines(id).filter((l) => l.decision === "Destroy" && !l.done_at);
  if (!(await verifySigner(user, fd.get("password"), "erp_dispositions", id))) fail(page(id), "Wrong password: nothing was signed.");
  run2(page(id), () => {
    for (const l of lines) {
      disposeStock(user.id, l.stock_id, l.qty, "destroy", { ref_type: "disposition", ref_id: id, ref_number: d.number, reason: `Destroyed, certificate ${certNo}` });
      run("UPDATE erp_disposition_lines SET done_at = datetime('now') WHERE id = ?", l.id);
    }
    run("UPDATE erp_dispositions SET cert_reviewed_by = ?, cert_reviewed_at = datetime('now') WHERE id = ?", user.id, id);
    sign(user, "erp_dispositions", id, "cod_reviewed", { number: d.number, certNo, certDate, remarks, lines: lines.map((l) => [l.stock_id, l.qty]) }, remarks);
  });
  notifyPeople(qaPeople(), `Certificate of destruction for ${d.number} reviewed; stock written off. QA to approve the certificate.`, page(id), user.id);
  const units = lines.reduce((a, l) => a + l.qty, 0);
  await audit(user, "erp.destruction.writeoff", "erp_dispositions", id, { number: d.number, cert_no: certNo, cert_date: certDate, lines: lines.length, units });
  revalidatePath("/stock");
  done(page(id), `Certificate reviewed: ${units} unit(s) written off as destroyed. QA approves the certificate next.`);
}

/** Approved by Quality Assurance (FRM/OPS/009 signature block). */
export async function approveCertificate(fd: FormData) {
  const user = await requirePerm("erp.qa");
  const id = text(fd.get("id"));
  const d = openOr(id, ["Approved"]);
  if (!d.cert_reviewed_at || d.cert_qa_at) fail(page(id), "Not waiting for QA approval of the certificate.");
  if (d.cert_reviewed_by === user.id) fail(page(id), "You reviewed this certificate, so another person must approve it for QA (four-eyes rule).");
  if (!(await verifySigner(user, fd.get("password"), "erp_dispositions", id))) fail(page(id), "Wrong password: nothing was signed.");
  run2(page(id), () => {
    run("UPDATE erp_dispositions SET cert_qa_by = ?, cert_qa_at = datetime('now') WHERE id = ?", user.id, id);
    sign(user, "erp_dispositions", id, "cod_approved", { number: d.number, cert: d.cert_no });
  });
  notifyPeople([d.prepared_by, d.cert_reviewed_by], `Certificate of destruction ${d.number} approved by QA. Send it to the client and sponsor (SOP OPS-012 5.15).`, page(id), user.id);
  await audit(user, "erp.destruction.cert_qa", "erp_dispositions", id, { number: d.number });
  closeIfDone(id);
  revalidatePath("/dispositions");
  done(page(id), "Certificate approved. Send it to the client and sponsor and record it.");
}

/** 5.15 / 5.23: the certificate goes to the client and sponsor; a copy stays in the project file. */
export async function recordCodSent(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const d = getDisposition(id);
  if (!d || !d.cert_qa_at) fail(page(id), "The certificate isn't approved yet.");
  const date = opt(fd.get("cod_sent_date"), 10);
  const ref = opt(fd.get("cod_sent_ref"), 300);
  if (!isDate(date) || !ref) fail(page(id), "Enter the date and the reference (e.g. the e-mail subject).");
  run("UPDATE erp_dispositions SET cod_sent_date = ?, cod_sent_ref = ? WHERE id = ?", date, ref, id);
  await audit(user, "erp.destruction.cod_sent", "erp_dispositions", id, { number: d.number, date, ref });
  revalidatePath(page(id));
  done(page(id), "Recorded.");
}

/** Lines decided "Return": sent back to the customer and taken off the books. */
export async function returnToCustomer(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const id = text(fd.get("id"));
  const d = openOr(id, ["Approved"]);
  const lines = getDispositionLines(id).filter((l) => l.decision === "Return" && !l.done_at);
  if (!lines.length) fail(page(id), "Nothing left to return to the customer.");
  const date = opt(fd.get("returned_date"), 10);
  const carrier = text(fd.get("returned_carrier"), 60);
  const waybill = opt(fd.get("returned_waybill"), 60);
  if (!isDate(date) || !(CARRIERS as readonly string[]).includes(carrier) || !waybill) fail(page(id), "Enter the ship date, carrier and waybill number.");
  if (!(await verifySigner(user, fd.get("password"), "erp_dispositions", id))) fail(page(id), "Wrong password: nothing was signed.");
  run2(page(id), () => {
    for (const l of lines) {
      disposeStock(user.id, l.stock_id, l.qty, "return_to_customer", { ref_type: "disposition", ref_id: id, ref_number: d.number, reason: `Returned to ${d.client_name}, waybill ${waybill}` });
      run("UPDATE erp_disposition_lines SET done_at = datetime('now') WHERE id = ?", l.id);
    }
    run("UPDATE erp_dispositions SET returned_date = ?, returned_carrier = ?, returned_waybill = ?, returned_by = ?, returned_at = datetime('now') WHERE id = ?", date, carrier, waybill, user.id, id);
    sign(user, "erp_dispositions", id, "disp_returned", { number: d.number, date, carrier, waybill, lines: lines.map((l) => [l.stock_id, l.qty]) });
  });
  const units = lines.reduce((a, l) => a + l.qty, 0);
  await audit(user, "erp.disposition.return", "erp_dispositions", id, { number: d.number, date, carrier, waybill, lines: lines.length, units });
  closeIfDone(id);
  revalidatePath("/stock");
  done(page(id), `${units} unit(s) returned to the customer and taken off stock.`);
}

export async function cancelDisposition(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const d = openOr(id, ["Draft", "Prepared"]);
  const reason = opt(fd.get("reason"), 300);
  if (!reason) fail(page(id), "Give the reason for cancelling.");
  run("UPDATE erp_dispositions SET status = 'Cancelled', cancelled_by = ?, cancelled_at = datetime('now'), cancel_reason = ? WHERE id = ?", user.id, reason, id);
  await audit(user, "erp.disposition.cancel", "erp_dispositions", id, { number: d.number, reason });
  revalidatePath("/dispositions");
  done(page(id), `${d.number} cancelled. Its stock is free again.`);
}

/**
 * Closes the record when every line is carried out (and a destruction certificate is QA-approved), and closes the
 * return it came from when nothing of that return is still waiting for a disposition.
 */
function closeIfDone(id: string) {
  const d = getDisposition(id);
  if (!d || d.status !== "Approved") return;
  const lines = getDispositionLines(id);
  if (lines.some((l) => !l.done_at)) return;
  if (lines.some((l) => l.decision === "Destroy") && !d.cert_qa_at) return;
  run("UPDATE erp_dispositions SET status = 'Closed', closed_at = datetime('now') WHERE id = ?", id);
  if (d.return_id) {
    const waiting = all(
      `SELECT 1 FROM erp_stock s JOIN erp_return_lines rl ON rl.id = s.return_line_id WHERE rl.return_id = ?
         AND NOT EXISTS (SELECT 1 FROM erp_disposition_lines dl JOIN erp_dispositions dd ON dd.id = dl.disposition_id
                          WHERE dl.stock_id = s.id AND dd.status = 'Closed' AND dl.decision = 'Store') LIMIT 1`, d.return_id);
    if (!waiting.length) run("UPDATE erp_returns SET status = 'Closed' WHERE id = ? AND status = 'Awaiting disposition'", d.return_id);
  }
}
