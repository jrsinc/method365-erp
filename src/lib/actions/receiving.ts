"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePerm } from "../auth/dal";
import { all, get, newId, run, tx } from "../db";
import { audit } from "../audit";
import { done, fail, num, opt, text } from "../flash";
import { getPo, getPoLines, getSupplier } from "../crm";
import { PO_OPEN, REJECT_ACTIONS, STOCK_TYPES, SUPPLIER_OK, VEHICLE_OK, YES_NO_NA } from "../inventory/constants";
import { StockError, getLocation, lotId, moveStock, putawayProblem, receiveStock } from "../inventory/stock";
import { getReceipt, getReceiptLines } from "../inventory/receipts";
import { getErpSettings, nextNumber } from "../erp-settings";
import { sign, verifySigner } from "../esign";
import { daysUntil } from "../dates";
import { saveFile } from "../files";
import { parseEpcis } from "../epcis";
import { gtinFromNdc, validGtin } from "../gs1";
import { zoneFromTempRequirement } from "../inventory/constants";
import { notifyPeople, qaPeople, receivingWatchers, watchers } from "../notify";
import { receiveSteps, stepDone } from "../inventory/receive-steps";
import { supplierReturnFor } from "../inventory/supplier-returns";

/**
 * Items on a PO that the ERP doesn't know yet get an erp_items row, with the GTIN worked out from the NDC
 * (US: 003 + NDC + check digit) and the storage zone from the CRM product's temperature text. Items that exist
 * without a GTIN get one the same way. Anything uncertain is left for the first scan or the Items page.
 */
async function ensureItems(user: { id: string; email: string }, poId: string) {
  const made: string[] = [];
  for (const l of getPoLines(poId)) {
    if (!l.product_id) continue;
    const p = get<{ name: string; material_id: string | null; temp_requirement: string | null }>("SELECT name, material_id, temp_requirement FROM products WHERE id = ?", l.product_id);
    const gtin = gtinFromNdc(p?.material_id ?? l.material_id);
    const free = gtin && !get("SELECT 1 FROM erp_items WHERE gtin = ?", gtin) ? gtin : null;
    const item = get<{ gtin: string | null }>("SELECT gtin FROM erp_items WHERE product_id = ?", l.product_id);
    if (!item) {
      run("INSERT INTO erp_items(product_id, gtin, zone, updated_by) VALUES (?,?,?,?)", l.product_id, free, zoneFromTempRequirement(p?.temp_requirement), user.id);
      made.push(`${p?.name}: new item${free ? `, GTIN ${free}` : ""}`);
    } else if (!item.gtin && free) {
      run("UPDATE erp_items SET gtin = ?, updated_by = ?, updated_at = datetime('now') WHERE product_id = ?", free, user.id, l.product_id);
      made.push(`${p?.name}: GTIN ${free}`);
    }
  }
  if (made.length) await audit(user, "erp.item.auto", "purchase_orders", poId, { items: made });
}

const page = (id: string) => `/receive/${id}`;

function draftOr(id: string) {
  const r = getReceipt(id);
  if (!r) fail("/receive", "Receipt not found.");
  if (r.status !== "Draft") fail(page(id), "This receipt is already posted and can't be changed.");
  return r;
}

export async function startReceipt(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const po = getPo(text(fd.get("po_id")));
  if (!po) fail("/receive", "Purchase order not found.");
  if (!PO_OPEN.includes(po.status)) fail("/receive", `PO ${po.number} is ${po.status}: only Sent, Confirmed or Partially received POs can be received.`);
  const supplier = getSupplier(po.supplier_id);
  // Rule R7: receive only from approved suppliers.
  if (!supplier || !SUPPLIER_OK.includes(supplier.status ?? "")) {
    await audit(user, "erp.receipt.denied", "purchase_orders", po.id, { reason: `supplier status ${supplier?.status ?? "missing"}` });
    fail("/receive", `${supplier?.name ?? "The supplier"} is ${supplier?.status ?? "not set"} in the CRM. Only Approved or Active suppliers can deliver: tell QA and the HOD Warehouse.`);
  }
  const warehouseId = text(fd.get("warehouse_id"));
  if (!get("SELECT 1 FROM erp_warehouses WHERE id = ? AND active = 1", warehouseId)) fail("/receive", "Choose a warehouse (Settings).");
  await ensureItems(user, po.id);
  // A product scanned on the Receive page comes along, so the first pack is filled in once the box is checked.
  const code = text(fd.get("code"), 300);
  const withCode = (rid: string) => page(rid) + (code ? `?code=${encodeURIComponent(code)}` : "");
  const existing = get<{ id: string }>("SELECT id FROM erp_receipts WHERE po_id = ? AND status = 'Draft'", po.id);
  if (existing) redirect(withCode(existing.id));
  const id = newId();
  run("INSERT INTO erp_receipts(id, warehouse_id, po_id, supplier_id, created_by) VALUES (?,?,?,?,?)", id, warehouseId, po.id, po.supplier_id, user.id);
  await audit(user, "erp.receipt.start", "erp_receipts", id, { po: po.number });
  redirect(withCode(id));
}

const yn = (v: FormDataEntryValue | null) => (v === "yes" ? 1 : v === "no" ? 0 : null);
const pick = <T extends readonly string[]>(v: FormDataEntryValue | null, list: T) => {
  const s = text(v);
  return (list as readonly string[]).includes(s) ? s : null;
};

/** Field readers: only fields present in the submitted form are saved (the outside and inside cards are separate forms). */
const FIELDS: Record<string, (v: FormDataEntryValue | null) => string | number | null> = {
  shipper: (v) => opt(v, 120), carrier: (v) => opt(v, 60), awb: (v) => opt(v, 60), seal_no: (v) => opt(v, 60),
  logger: (v) => pick(v, YES_NO_NA), logger_no: (v) => opt(v, 80), logger_result: (v) => opt(v, 200),
  vehicle_ok: (v) => pick(v, VEHICLE_OK), vehicle_note: (v) => opt(v, 300), stock_type: (v) => pick(v, STOCK_TYPES) ?? "New",
  address_ok: yn, asl_ok: yn, coa_attached: yn, t3_attached: yn, po_on_dn: yn, damage: yn, epcis_received: yn,
  kit_range: (v) => opt(v, 120), seq_range: (v) => opt(v, 120), remarks: (v) => opt(v, 1000), box_note: (v) => opt(v, 500),
  dedusted: yn, damage_on_awb: yn, dn_matches: yn, logger_excursion: yn, discrepancy_note: (v) => opt(v, 500),
  box_count: (v) => (Number.isInteger(num(v)) && num(v) > 0 ? num(v) : null),
  notify_to: (v) => { const s = text(v); return s && get("SELECT 1 FROM users WHERE id = ? AND active = 1", s) ? s : null; },
};

export async function saveReceiptHeader(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("id"));
  const r = draftOr(id);
  const v: Record<string, string | number | null> = {};
  // Radio groups send nothing when unanswered: the form lists its fields in "fields".
  const listed = text(fd.get("fields"), 1000).split(",").filter((k) => k in FIELDS);
  for (const k of listed) v[k] = FIELDS[k](fd.get(k));
  const code = text(fd.get("code"), 300);
  const back = page(id) + (code ? `?code=${encodeURIComponent(code)}` : "");
  const boxCheck = text(fd.get("intent")) === "box";
  // Outside of the box: only what can be seen before opening it.
  if (boxCheck) {
    const missing = [!v.carrier && "carrier", v.damage == null && "box damaged? (yes / no)",
      v.damage === 1 && v.damage_on_awb == null && "damage written on the airway bill / delivery note? (yes / no)"].filter(Boolean);
    if (missing.length) { saveHeader(id, v); fail(back, `Fill in: ${missing.join(", ")}.`); }
    // SOP OPS-003 5.3: the box is dedusted in the dedusting area before it is inspected and opened.
    if (v.dedusted !== 1) { saveHeader(id, v); fail(back, "Dedust the box in the dedusting area (clean, dry mop) and tick it, then check the box."); }
    if (v.damage === 1 && v.damage_on_awb === 0 && !v.box_note) { saveHeader(id, v); fail(back, "The damage isn't on the airway bill: say why in Notes on the box (e.g. driver left)."); }
  }
  if (v.logger_excursion === 1 && !v.logger_result && listed.includes("logger_result")) { saveHeader(id, v); fail(back, "The logger shows an excursion: write what it shows in Logger reading (highest / lowest, how long)."); }
  if (v.logger === "Yes" && !v.logger_no && listed.includes("logger_no")) { saveHeader(id, v); fail(back, "Enter the data logger number (it's printed on the logger)."); }
  saveHeader(id, v);
  if (boxCheck) {
    run("UPDATE erp_receipts SET box_checked_by = ?, box_checked_at = datetime('now') WHERE id = ? AND box_checked_at IS NULL", user.id, id);
    // Supplier from the PO: checked against the CRM's approved list when the receipt started. Without a PO it stays
    // open until the PO is linked, and QA can't release the goods before that.
    if (r.asl_ok == null && r.supplier_id) run("UPDATE erp_receipts SET asl_ok = 1 WHERE id = ?", id);
  }
  const told = tellQa(id, user.id);
  await audit(user, boxCheck ? "erp.receipt.box_checked" : "erp.receipt.update", "erp_receipts", id, { ...v, ...(told.length ? { qa_told: told } : {}) });
  revalidatePath(page(id));
  const toldMsg = told.length ? ` QA told about: ${told.join(", ")}.` : "";
  done(back, (boxCheck ? (v.damage ? "Damage recorded: take photos. QA and the receiving team are told." : "Box OK. Open it: check the logger and documents, then scan each pack.") : "Saved.") + toldMsg);
}

function markStep(id: string, key: string) {
  const r = getReceipt(id);
  const set = new Set((r?.wizard_done ?? "").split(",").filter(Boolean));
  set.add(key);
  run("UPDATE erp_receipts SET wizard_done = ? WHERE id = ?", [...set].join(","), id);
}
const lineCount = (id: string) => (get<{ n: number }>("SELECT COUNT(*) AS n FROM erp_receipt_lines WHERE receipt_id = ?", id)?.n ?? 0);

/**
 * Receiving step by step: saves the answer to one question (or skips an optional one) and goes on to the next
 * question that applies. The same checks as the full form (SOP OPS-003): dedusting, damage on the airway bill, logger
 * number and reading, photos of a damaged box; QA is told about damage, discrepancies and excursions at once.
 */
export async function answerReceiptStep(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("id"));
  const r = draftOr(id);
  const key = text(fd.get("step"), 40);
  const step = receiveSteps(r, lineCount(id)).find((x) => x.key === key);
  if (!step) redirect(page(id));
  const here = `${page(id)}?step=${key}`;
  const next = () => { revalidatePath(page(id)); redirect(page(id)); };
  if (step.part > 0 && !r.box_checked_at) fail(page(id), "Check the shipping box first.");

  if (text(fd.get("intent")) === "skip") {
    if (!step.optional) fail(here, "This one is needed.");
    markStep(id, key);
    await audit(user, "erp.receipt.update", "erp_receipts", id, { step: key, skipped: true });
    next();
  }

  const v: Record<string, string | number | null> = {};
  const raw = fd.get("value");
  switch (step.kind) {
    case "choice": case "yesno": case "text": case "number": {
      v[step.field!] = FIELDS[step.field!](raw);
      if (v[step.field!] == null && !step.optional) fail(here, step.kind === "text" ? "Write the answer, then Next." : "Choose an answer.");
      if (key === "carrier_name" && /^other$/i.test(String(v.carrier))) fail(here, "Write the courier's name.");
      break;
    }
    case "confirm": v[step.field!] = 1; break;
    case "types": {
      const n = num(raw);
      if (!Number.isInteger(n) || n < 1 || n > 50) fail(here, "Enter how many different products (1 to 50).");
      run("UPDATE erp_receipts SET product_types = ? WHERE id = ?", n, id);
      break;
    }
    case "scan": {
      // "No more products": fewer kinds than first said.
      if (text(fd.get("intent")) !== "fewer") fail(here, "Scan the packs, then add them.");
      const scanned = receiveSteps(r, lineCount(id)).filter((x) => x.kind === "scan" && stepDone(r, x)).length;
      if (!lineCount(id)) fail(here, "Nothing is added yet: scan at least one product.");
      run("UPDATE erp_receipts SET product_types = ? WHERE id = ?", Math.max(1, scanned), id);
      await audit(user, "erp.receipt.update", "erp_receipts", id, { step: key, product_types: Math.max(1, scanned) });
      next();
      break;
    }
    case "photos": {
      const photos = get<{ n: number }>("SELECT COUNT(*) AS n FROM erp_files WHERE entity = 'erp_receipts' AND entity_id = ? AND kind LIKE 'Box%'", id)?.n ?? 0;
      if (r.damage === 1 && !photos) fail(here, "The box is damaged: take at least one photo of the damage.");
      break;
    }
    case "notify": v.notify_to = FIELDS.notify_to(raw); break;
    case "remarks":
      v.remarks = FIELDS.remarks(fd.get("remarks"));
      break;
    default: break; // docs, epcis, review, link_po: the work is done on the screen itself
  }
  // An answer that makes later questions not apply clears what they had.
  if (step.field === "logger" && v.logger !== "Yes") Object.assign(v, { logger_no: null, logger_excursion: null, logger_result: null });
  if (step.field === "logger_excursion" && v.logger_excursion === 0) v.logger_result = null;
  if (step.field === "damage" && v.damage === 0) Object.assign(v, { damage_on_awb: null });
  if (step.field === "vehicle_ok" && v.vehicle_ok !== "No") v.vehicle_note = null;
  saveHeader(id, v);
  markStep(id, key);
  if (step.kind === "photos") {
    run("UPDATE erp_receipts SET box_checked_by = ?, box_checked_at = datetime('now') WHERE id = ? AND box_checked_at IS NULL", user.id, id);
    if (r.asl_ok == null && r.supplier_id) run("UPDATE erp_receipts SET asl_ok = 1 WHERE id = ?", id);
  }
  const told = tellQa(id, user.id);
  await audit(user, step.kind === "photos" ? "erp.receipt.box_checked" : "erp.receipt.update", "erp_receipts", id, { step: key, ...v, ...(told.length ? { qa_told: told } : {}) });
  if (told.length) { revalidatePath(page(id)); done(page(id), `QA is told: ${told.join(", ")}.`); }
  next();
}

/** Problems SOP OPS-003 says must go to QA (and the HOD Warehouse / management), from what is saved on the receipt. */
function receiptIssues(r: NonNullable<ReturnType<typeof getReceipt>>) {
  const disc = ([["address", r.address_ok === 0, "our address not on the label"], ["po", r.po_on_dn === 0, "no PO # on the delivery note"],
    ["dn", r.dn_matches === 0, "delivery note doesn't match the PO (product, NDC or quantity)"]] as const)
    .filter(([, on]) => on).map(([key, , text]) => ({ key: `discrepancy:${key}`, text }));
  return { damage: r.damage === 1, discrepancy: disc, logger: r.logger_excursion === 1 };
}

/** Sends each kind of QA notice once per receipt (5.4 damage, 5.7 discrepancies, 5.8 logger excursion). */
function tellQa(id: string, by: string): string[] {
  const r = getReceipt(id);
  if (!r) return [];
  const sent = new Set((r.qa_told ?? "").split(",").filter(Boolean));
  const is = receiptIssues(r);
  const what = `${r.number ?? "Receipt (draft)"}${r.supplier_name ? ` from ${r.supplier_name}` : ""}${r.po_number ? ` (PO ${r.po_number})` : ""}`;
  const told: string[] = [];
  const tell = (key: string, ids: (string | null)[], title: string) => {
    if (sent.has(key)) return;
    notifyPeople(ids, title, page(id), by);
    sent.add(key);
    told.push(key.replace("discrepancy:", "discrepancy "));
  };
  if (is.damage) tell("damage", [...qaPeople(), ...receivingWatchers(), r.notify_to], `DAMAGED shipment at receiving: ${what}. Photos in the ERP. Tell the customer and the supplier.`);
  for (const d of is.discrepancy) tell(d.key, [...qaPeople(), ...receivingWatchers()], `Receiving discrepancy, ${what}: ${d.text}.`);
  if (is.logger) tell("logger", [...qaPeople(), ...watchers("temperature_notify")], `Data logger EXCURSION on arrival: ${what}, logger ${r.logger_no ?? "?"}: ${r.logger_result ?? ""}. Goods stay in quarantine.`);
  if (told.length) run("UPDATE erp_receipts SET qa_told = ? WHERE id = ?", [...sent].join(","), id);
  return told;
}

function saveHeader(id: string, v: Record<string, string | number | null>) {
  const keys = Object.keys(v).filter((k) => k in FIELDS);
  if (!keys.length) return;
  run(`UPDATE erp_receipts SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`, ...keys.map((k) => v[k]), id);
}

/** Reads the supplier's EPCIS file (DSCSA): keeps the file and the serials it lists, to match against the scans. */
export async function importEpcis(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("id"));
  draftOr(id);
  const back = page(id);
  const file = fd.get("file");
  if (!(file instanceof File) || !file.size) fail(back, "Choose the EPCIS file (XML or JSON) from the supplier or your track-and-trace system.");
  let parsed;
  try {
    parsed = parseEpcis(await file.text());
  } catch (e) {
    fail(back, e instanceof Error ? e.message : "Couldn't read the EPCIS file.");
  }
  if (!parsed.items.length) fail(back, "No product serial numbers (SGTINs) found in this file. Is it the EPCIS for this shipment?");
  const typed = file.type === "application/json" || file.name.toLowerCase().endsWith(".json") ? new File([file], file.name, { type: "text/plain" })
    : ["application/xml", "text/xml"].includes(file.type) ? file : new File([file], file.name, { type: "application/xml" });
  const saved = await saveFile(typed, "erp_receipts", id, "EPCIS", user.id);
  if (typeof saved === "string") fail(back, saved);
  let added = 0;
  tx(() => {
    for (const it of parsed.items) {
      const r = run("INSERT OR IGNORE INTO erp_epcis_items(id, receipt_id, file_id, gtin, serial, lot, expiry, parent, event_time) VALUES (?,?,?,?,?,?,?,?,?)",
        newId(), id, saved.id, it.gtin, it.serial, it.lot, it.expiry, it.parent, it.event_time);
      added += Number(r.changes);
    }
    run("UPDATE erp_receipts SET epcis_received = 1 WHERE id = ?", id);
  });
  await audit(user, "erp.receipt.epcis", "erp_receipts", id, { file: saved.filename, sha256: saved.sha256, serials: parsed.items.length, new: added, cases: parsed.cases.length, events: parsed.events });
  revalidatePath(back);
  done(back, `EPCIS read: ${parsed.items.length} serial number(s)${parsed.cases.length ? ` in ${parsed.cases.length} case(s)` : ""}${added < parsed.items.length ? ` (${parsed.items.length - added} were already loaded)` : ""}. Scan each pack to match them.`);
}

/**
 * Receiving without a PO (the operations team doesn't always know it): the goods are received into Quarantine as
 * usual, and the PO is linked later. The person chosen (and the people set in Settings) are told at once.
 */
export async function startReceiptNoPo(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const warehouseId = text(fd.get("warehouse_id"));
  if (!get("SELECT 1 FROM erp_warehouses WHERE id = ? AND active = 1", warehouseId)) fail("/receive", "Choose a warehouse (Settings).");
  const supplierId = text(fd.get("supplier_id")) || null;
  if (supplierId) {
    const sup = getSupplier(supplierId);
    if (!sup) fail("/receive", "Supplier not found.");
    if (!SUPPLIER_OK.includes(sup.status ?? "")) {
      await audit(user, "erp.receipt.denied", "suppliers", sup.id, { reason: `supplier status ${sup.status ?? "missing"}`, no_po: true });
      fail("/receive", `${sup.name} is ${sup.status ?? "not set"} in the CRM. Only Approved or Active suppliers can deliver: tell QA and the HOD Warehouse.`);
    }
  }
  const notifyTo = text(fd.get("notify_to")) || null;
  if (notifyTo && !get("SELECT 1 FROM users WHERE id = ? AND active = 1", notifyTo)) fail("/receive", "Choose who to tell from the list.");
  const id = newId();
  run("INSERT INTO erp_receipts(id, warehouse_id, po_id, supplier_id, created_by, notify_to) VALUES (?,?,NULL,?,?,?)", id, warehouseId, supplierId, user.id, notifyTo);
  const who = getSupplier(supplierId)?.name;
  const told = notifyPeople([notifyTo, ...receivingWatchers()], `Goods arriving without a PO${who ? ` from ${who}` : ""}: ${user.name} is receiving them. Link the PO in the ERP.`, page(id), user.id);
  await audit(user, "erp.receipt.start", "erp_receipts", id, { po: null, no_po: true, supplier: who ?? null, notified: told });
  const code = text(fd.get("code"), 300);
  redirect(page(id) + (code ? `?code=${encodeURIComponent(code)}` : ""));
}

type RecvLine = { id: string | null; product_id: string | null; product_name: string | null; quantity: number; received: number; unit_price: number | null };

/** A product chosen on a receipt without PO ("p:<product id>"). */
function productLine(pick: string): RecvLine | undefined {
  if (!pick.startsWith("p:")) return undefined;
  const p = get<{ id: string; name: string }>("SELECT id, name FROM products WHERE id = ?", pick.slice(2));
  return p ? { id: null, product_id: p.id, product_name: p.name, quantity: Number.POSITIVE_INFINITY, received: 0, unit_price: null } : undefined;
}

/**
 * Links a receipt that came in without a PO to its PO: each line is matched to a PO line with the same product and
 * enough quantity left. Works on a draft or a posted receipt; a posted one updates the PO status (agreed CRM write).
 */
export async function linkReceiptPo(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("id"));
  const back = page(id);
  const r = getReceipt(id);
  if (!r) fail("/receive", "Receipt not found.");
  if (r.po_id) fail(back, `This receipt is already linked to PO ${r.po_number}.`);
  const po = getPo(text(fd.get("po_id")));
  if (!po) fail(back, "Choose the purchase order.");
  if (!PO_OPEN.includes(po.status)) fail(back, `PO ${po.number} is ${po.status}: only Sent, Confirmed or Partially received POs can be linked.`);
  if (r.supplier_id && po.supplier_id !== r.supplier_id) fail(back, `PO ${po.number} is from another supplier than this receipt.`);
  const sup = getSupplier(po.supplier_id);
  if (!sup || !SUPPLIER_OK.includes(sup.status ?? "")) fail(back, `${sup?.name ?? "The supplier"} is ${sup?.status ?? "not set"} in the CRM: tell QA.`);
  const poLines = getPoLines(po.id);
  const lines = getReceiptLines(id);
  const left = new Map(poLines.map((l) => [l.id, l.quantity - l.received - all<{ q: number }>(
    "SELECT COALESCE(SUM(rl.qty),0) q FROM erp_receipt_lines rl JOIN erp_receipts x ON x.id = rl.receipt_id WHERE rl.po_item_id = ? AND x.status = 'Draft'", l.id)[0].q]));
  const plan: { line: string; poItem: string; price: number | null }[] = [];
  const missing: string[] = [];
  for (const l of lines) {
    const pl = poLines.find((x) => x.product_id === l.product_id && (left.get(x.id) ?? 0) >= l.qty);
    if (!pl) { missing.push(`${l.product_name ?? "product"} × ${l.qty}`); continue; }
    left.set(pl.id, (left.get(pl.id) ?? 0) - l.qty);
    plan.push({ line: l.id, poItem: pl.id, price: pl.unit_price });
  }
  if (missing.length) fail(back, `Not on PO ${po.number} (or more than is left on it): ${missing.join(", ")}. Choose another PO, or tell QA (discrepancy).`);
  tx(() => {
    for (const p of plan) {
      run("UPDATE erp_receipt_lines SET po_item_id = ?, unit_cost = COALESCE(unit_cost, ?), currency = COALESCE(currency, ?) WHERE id = ?", p.poItem, p.price, po.currency ?? null, p.line);
      run("UPDATE erp_stock SET unit_cost = ?, currency = ? WHERE receipt_line_id = ? AND unit_cost IS NULL", p.price, po.currency ?? null, p.line);
    }
    run("UPDATE erp_receipts SET po_id = ?, supplier_id = ?, asl_ok = 1 WHERE id = ?", po.id, po.supplier_id, id);
    if (r.status !== "Draft") {
      const after = getPoLines(po.id);
      const status = after.length > 0 && after.every((pl) => pl.received >= pl.quantity) ? "Received" : "Partially received";
      if (po.status !== status) run("UPDATE purchase_orders SET status = ?, updated_at = datetime('now') WHERE id = ?", status, po.id);
    }
  });
  await ensureItems(user, po.id);
  const told = notifyPeople([r.notify_to, r.created_by, ...receivingWatchers()], `${r.number ?? "Receipt"} linked to PO ${po.number} by ${user.name}.`, back, user.id);
  await audit(user, "erp.receipt.po_linked", "erp_receipts", id, { po: po.number, lines: plan.length, notified: told });
  if (r.status !== "Draft") await audit(user, "erp.po.status", "purchase_orders", po.id, { po: po.number, by_receipt: r.number, status: getPo(po.id)?.status });
  revalidatePath(back);
  done(back, `Linked to PO ${po.number}.`);
}

type LineInput = { po_item_id?: unknown; link_code?: unknown; gtin?: unknown; qty?: unknown; lot?: unknown; expiry?: unknown; mfg_date?: unknown; serials?: unknown; location_id?: unknown;
  manufacturer?: unknown; country?: unknown; weight_g?: unknown; length_cm?: unknown; width_cm?: unknown; height_cm?: unknown };
/** Product details the Goods Receipt Report (FRM/OPS/007) prints, kept in the Product Master (CRM) and the ERP item. */
type Details = { manufacturer: string | null; country: string | null; weight_g: number | null; length_cm: number | null; width_cm: number | null; height_cm: number | null };
function productDetails(productId: string): Details {
  return get<Details>(`SELECT p.manufacturer, i.country_of_origin AS country, p.weight_g, p.length_cm, p.width_cm, p.height_cm
    FROM products p LEFT JOIN erp_items i ON i.product_id = p.id WHERE p.id = ?`, productId) ?? { manufacturer: null, country: null, weight_g: null, length_cm: null, width_cm: null, height_cm: null };
}
class LineProblem extends Error {}
function bad(msg: string): never { throw new LineProblem(msg); }
const asEntry = (v: unknown) => (v == null ? null : String(v)) as FormDataEntryValue | null;

/** Checks one line to add (PO line or product, codes, quantity left, lot, shelf life, serials, EPCIS, bin) and returns what to insert. */
async function prepareLine(user: { id: string; email: string; name: string }, r: NonNullable<ReturnType<typeof getReceipt>>, raw: LineInput,
  batch: { qty: Map<string, number>; serials: Set<string> }) {
  const id = r.id;
  const inp = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, asEntry(v)])) as Record<keyof LineInput, FormDataEntryValue | null>;
  const pickId = text(inp.po_item_id);
  const line: RecvLine | undefined = r.po_id ? getPoLines(r.po_id).find((l) => l.id === pickId) : productLine(pickId);
  if (!line) bad(r.po_id ? "Choose the PO line this product belongs to. A product that is not on the PO is a discrepancy: tell QA." : "Choose the product.");
  if (!line.product_id) bad("That PO line has no product from the product master. Fix the PO in the CRM first.");
  // A code the person linked to this line (comparator / foreign pack): stored as the item's GTIN if it has none,
  // otherwise as an extra code. A code that belongs to another product is refused.
  const linkCode = text(inp.link_code, 40);
  if (linkCode) {
    const other = get<{ product_id: string }>("SELECT product_id FROM erp_items WHERE gtin = ? UNION SELECT product_id FROM erp_item_codes WHERE code = ?", linkCode, linkCode);
    if (other && other.product_id !== line.product_id) bad(`Code ${linkCode} already belongs to another product. This pack isn't ${line.product_name}: set it aside and tell QA.`);
    if (!other) {
      const cur = get<{ gtin: string | null }>("SELECT gtin FROM erp_items WHERE product_id = ?", line.product_id);
      if (validGtin(linkCode) && !cur?.gtin) {
        if (cur) run("UPDATE erp_items SET gtin = ?, updated_by = ?, updated_at = datetime('now') WHERE product_id = ?", linkCode, user.id, line.product_id);
        else run("INSERT INTO erp_items(product_id, gtin, updated_by) VALUES (?,?,?)", line.product_id, linkCode, user.id);
      } else {
        run("INSERT INTO erp_item_codes(code, product_id, kind, created_by) VALUES (?,?,?,?)", linkCode, line.product_id, validGtin(linkCode) ? "GTIN" : "National / other", user.id);
      }
      await audit(user, "erp.item.code_linked", "erp_items", line.product_id, { code: linkCode, product: line.product_name, receipt: id });
    }
  }
  // The first scan teaches the item its GTIN (matched to the PO line by NDC).
  const scannedGtin = linkCode ? "" : text(inp.gtin, 14);
  if (validGtin(scannedGtin)) {
    const cur = get<{ gtin: string | null }>("SELECT gtin FROM erp_items WHERE product_id = ?", line.product_id);
    const owner = get<{ product_id: string }>("SELECT product_id FROM erp_items WHERE gtin = ?", scannedGtin);
    if (owner && owner.product_id !== line.product_id) bad(`GTIN ${scannedGtin} belongs to another item. This pack isn't ${line.product_name}: set it aside and tell QA.`);
    if (cur?.gtin && cur.gtin !== scannedGtin) bad(`This pack's GTIN ${scannedGtin} isn't the item's GTIN ${cur.gtin}. Check the product, or correct the item (Items).`);
    if (!cur) run("INSERT INTO erp_items(product_id, gtin, updated_by) VALUES (?,?,?)", line.product_id, scannedGtin, user.id);
    else if (!cur.gtin) run("UPDATE erp_items SET gtin = ?, updated_by = ?, updated_at = datetime('now') WHERE product_id = ?", scannedGtin, user.id, line.product_id);
    if (!cur?.gtin) await audit(user, "erp.item.gtin_learned", "erp_items", line.product_id, { gtin: scannedGtin, receipt: id });
  }
  const item = get<{ lot_controlled: number; serial_controlled: number; min_shelf_life_days: number | null }>("SELECT lot_controlled, serial_controlled, min_shelf_life_days FROM erp_items WHERE product_id = ?", line.product_id);
  if (!item) bad(`Set up the item first (Items → ${line.product_name ?? "product"}): storage zone and GTIN.`);

  const qty = num(inp.qty);
  if (!(qty > 0)) bad("Enter the quantity received.");
  const inDraft = line.id ? get<{ q: number }>("SELECT COALESCE(SUM(qty),0) q FROM erp_receipt_lines WHERE receipt_id = ? AND po_item_id = ?", id, line.id)!.q + (batch.qty.get(line.id) ?? 0) : 0;
  const remaining = line.quantity - line.received - inDraft;
  if (qty > remaining) bad(`Only ${remaining} left to receive on this PO line (ordered ${line.quantity}). Extra quantity is a discrepancy: tell QA.`);

  const lot = text(inp.lot, 40);
  const expiry = text(inp.expiry, 10) || null;
  const mfg = text(inp.mfg_date, 10) || null;
  if (item.lot_controlled && !lot) bad("Enter or scan the lot / batch number.");
  if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) bad("Expiry must be a date.");
  if (item.lot_controlled && !expiry) bad("Enter or scan the expiry date.");
  if (mfg && !/^\d{4}-\d{2}-\d{2}$/.test(mfg)) bad("Manufacturing date must be a date.");
  if (mfg && expiry && mfg >= expiry) bad("The manufacturing date must be before the expiry date.");
  // FRM/OPS/007 prints manufacturer, country of origin, weight and dimensions: whatever the master doesn't have yet is
  // asked once and saved there (only empty fields are filled).
  const have = productDetails(line.product_id);
  const fill: Partial<Details> = {};
  const words: [keyof Details, string][] = [["manufacturer", "the manufacturer"], ["country", "the country of origin"]];
  for (const [k, label] of words) if (!have[k]) { const v = text(inp[k], 120); if (!v) bad(`Enter ${label} of ${line.product_name}.`); (fill as Record<string, unknown>)[k] = v; }
  const nums: [keyof Details, string][] = [["weight_g", "the weight of one pack (g)"], ["length_cm", "the length (cm)"], ["width_cm", "the width (cm)"], ["height_cm", "the height (cm)"]];
  for (const [k, label] of nums) if (have[k] == null) { const v = num(inp[k]); if (!(v > 0) || v > 1e6) bad(`Enter ${label} of ${line.product_name}.`); (fill as Record<string, unknown>)[k] = v; }
  const minDays = item.min_shelf_life_days ?? getErpSettings().default_min_shelf_life_days;
  const left = daysUntil(expiry);
  if (left != null && left < minDays) {
    await audit(user, "erp.receipt.line.denied", "erp_receipts", id, { reason: `short shelf life ${left} days < ${minDays}`, lot, expiry });
    bad(`Lot ${lot} expires in ${left} days; the minimum at receipt is ${minDays} days. Keep the goods apart and tell QA.`);
  }

  const serials = text(inp.serials, 20000).split(/[\s,]+/).filter(Boolean);
  // Serial numbers are recorded when scanned (optional): never more than the quantity, never twice.
  if (serials.length) {
    if (serials.length > qty) bad(`${serials.length} serial numbers scanned but the quantity is ${qty}. Correct the quantity or clear the extra serials.`);
    if (new Set(serials).size !== serials.length) bad("The same serial number was scanned twice.");
    const used = all<{ serials: string }>("SELECT serials FROM erp_receipt_lines WHERE product_id = ? AND serials IS NOT NULL", line.product_id)
      .flatMap((x) => JSON.parse(x.serials) as string[]);
    const dup = serials.find((s) => used.includes(s) || batch.serials.has(s));
    if (dup) bad(`Serial ${dup} has already been received. Tell QA (possible duplicate or falsified pack).`);
  }

  // DSCSA: when the EPCIS file is loaded, every scanned serial must be in it, with the same lot.
  const gtin = (validGtin(text(inp.gtin, 14)) ? text(inp.gtin, 14) : null) ?? get<{ gtin: string | null }>("SELECT gtin FROM erp_items WHERE product_id = ?", line.product_id)?.gtin ?? null;
  const epcisCount = get<{ n: number }>("SELECT COUNT(*) n FROM erp_epcis_items WHERE receipt_id = ?", id)!.n;
  if (epcisCount && serials.length) {
    const known = new Map(all<{ serial: string; lot: string | null }>("SELECT serial, lot FROM erp_epcis_items WHERE receipt_id = ? AND gtin = ?", id, gtin ?? "").map((x) => [x.serial, x.lot]));
    const notIn = serials.filter((x) => !known.has(x));
    const wrongLot = serials.filter((x) => known.has(x) && known.get(x) && lot && known.get(x) !== lot);
    if (notIn.length || wrongLot.length) {
      await audit(user, "erp.receipt.epcis.mismatch", "erp_receipts", id, { product: line.product_name, lot, not_in_epcis: notIn, wrong_lot: wrongLot });
      bad(notIn.length
        ? `Serial ${notIn.join(", ")} is not in the EPCIS file for this shipment. Possible suspect product (DSCSA): set it aside in quarantine and tell QA.`
        : `Serial ${wrongLot.join(", ")}: the EPCIS file says lot ${known.get(wrongLot[0])}, the pack says ${lot}. Set it aside and tell QA.`);
    }
  }

  const locationId = text(inp.location_id);
  const problem = putawayProblem(line.product_id, getLocation(locationId), "Quarantine", id);
  if (problem) bad(problem);


  return { line, lot, expiry, mfg, qty, serials, locationId, fill };
}

/** Inserts prepared lines (one transaction). */
function insertLines(r: NonNullable<ReturnType<typeof getReceipt>>, plans: Awaited<ReturnType<typeof prepareLine>>[]) {
  const po = getPo(r.po_id);
  tx(() => {
    for (const p of plans) {
      const f = p.fill;
      if (Object.keys(f).length) {
        run(`UPDATE products SET manufacturer = COALESCE(manufacturer, ?), weight_g = COALESCE(weight_g, ?), length_cm = COALESCE(length_cm, ?),
               width_cm = COALESCE(width_cm, ?), height_cm = COALESCE(height_cm, ?), updated_at = datetime('now') WHERE id = ?`,
          f.manufacturer ?? null, f.weight_g ?? null, f.length_cm ?? null, f.width_cm ?? null, f.height_cm ?? null, p.line.product_id);
        if (f.country) run("UPDATE erp_items SET country_of_origin = COALESCE(country_of_origin, ?), updated_at = datetime('now') WHERE product_id = ?", f.country, p.line.product_id);
      }
      const lid = p.lot ? lotId(p.line.product_id!, p.lot, p.expiry, p.mfg) : null;
      run(
        "INSERT INTO erp_receipt_lines(id, receipt_id, po_item_id, product_id, lot_id, qty, unit_cost, currency, location_id, serials) VALUES (?,?,?,?,?,?,?,?,?,?)",
        newId(), r.id, p.line.id, p.line.product_id, lid, p.qty, p.line.unit_price, po?.currency ?? null, p.locationId, p.serials.length ? JSON.stringify(p.serials) : null,
      );
    }
  });
}

export async function addReceiptLine(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("receipt_id"));
  const r = draftOr(id);
  const back = page(id);
  if (!r.box_checked_at) fail(back, "Check the shipment box first (step 1), then open it and scan the products.");
  let plan: Awaited<ReturnType<typeof prepareLine>>;
  try {
    plan = await prepareLine(user, r, Object.fromEntries(["po_item_id", "link_code", "gtin", "qty", "lot", "expiry", "mfg_date", "serials", "location_id", "manufacturer", "country", "weight_g", "length_cm", "width_cm", "height_cm"].map((k) => [k, fd.get(k)])),
      { qty: new Map(), serials: new Set() });
    insertLines(r, [plan]);
  } catch (e) {
    if (e instanceof LineProblem || e instanceof StockError) fail(back, e.message);
    throw e;
  }
  const { line, lot, expiry, qty, locationId } = plan;
  await audit(user, "erp.receipt.line.add", "erp_receipts", id, { product: line.product_name, lot, expiry, qty, location: locationId });
  revalidatePath(back);
  done(back, `Added ${qty} × ${line.product_name}${lot ? `, lot ${lot}` : ""}.`);
}

/** Adds every scanned group (product + lot) at once. All are checked first: if one is wrong, none is added. */
export async function addReceiptLines(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("receipt_id"));
  const r = draftOr(id);
  const back = page(id);
  if (!r.box_checked_at) fail(back, "Check the shipment box first (step 1), then open it and scan the products.");
  let groups: LineInput[];
  try { groups = JSON.parse(text(fd.get("batch"), 500000) || "[]"); } catch { groups = []; }
  if (!Array.isArray(groups) || !groups.length) fail(back, "Nothing scanned yet.");
  if (groups.length > 200) fail(back, "Too many lines at once: add them in parts of 200.");
  const batch = { qty: new Map<string, number>(), serials: new Set<string>() };
  const plans: Awaited<ReturnType<typeof prepareLine>>[] = [];
  for (const [i, g] of groups.entries()) {
    try {
      const p = await prepareLine(user, r, g, batch);
      plans.push(p);
      if (p.line.id) batch.qty.set(p.line.id, (batch.qty.get(p.line.id) ?? 0) + p.qty);
      for (const sn of p.serials) batch.serials.add(sn);
    } catch (e) {
      if (e instanceof LineProblem) fail(back, `Line ${i + 1}: ${e.message} Nothing was added: fix it in the list and add again.`);
      throw e;
    }
  }
  try { insertLines(r, plans); } catch (e) {
    if (e instanceof StockError) fail(back, e.message);
    throw e;
  }
  const units = plans.reduce((a, p) => a + p.qty, 0);
  const stepKey = text(fd.get("step"), 40);
  if (/^scan_\d+$/.test(stepKey)) markStep(id, stepKey);
  await audit(user, "erp.receipt.line.add", "erp_receipts", id, { batch: plans.map((p) => ({ product: p.line.product_name, lot: p.lot, expiry: p.expiry, mfg_date: p.mfg, qty: p.qty, serials: p.serials.length, location: p.locationId })) });
  for (const p of plans) if (Object.keys(p.fill).length) await audit(user, "erp.item.details_set", "products", p.line.product_id!, { ...p.fill, receipt: id });
  revalidatePath(back);
  done(back, `Added ${plans.length} line(s), ${units} pack(s): ${plans.map((p) => `${p.qty} × ${p.line.product_name}${p.lot ? ` lot ${p.lot}` : ""}`).join("; ")}.`);
}

export async function removeReceiptLine(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("receipt_id"));
  draftOr(id);
  const lineId = text(fd.get("line_id"));
  const l = get<{ qty: number }>("SELECT qty FROM erp_receipt_lines WHERE id = ? AND receipt_id = ?", lineId, id);
  if (!l) fail(page(id), "Line not found.");
  run("DELETE FROM erp_receipt_lines WHERE id = ?", lineId);
  await audit(user, "erp.receipt.line.remove", "erp_receipts", id, { line: lineId, qty: l.qty });
  revalidatePath(page(id));
  done(page(id), "Line removed.");
}

export async function deleteDraftReceipt(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("id"));
  draftOr(id);
  run("DELETE FROM erp_receipts WHERE id = ? AND status = 'Draft'", id);
  await audit(user, "erp.receipt.discard", "erp_receipts", id, null);
  done("/receive", "Draft receipt discarded.");
}

/** Posts the receipt: stock goes into Quarantine, the GRN gets its number, and the CRM PO status follows. */
export async function postReceipt(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("id"));
  const r = draftOr(id);
  const back = page(id);
  const lines = getReceiptLines(id);
  if (!lines.length) fail(back, "Add at least one line before posting.");
  if (!r.box_checked_at) fail(back, "Check the shipment box first (step 1).");
  const is = receiptIssues(r);
  // Each missing answer with the question that asks it: posting goes straight to that question.
  const missing = ([
    [!r.carrier, "carrier", "carrier"], [!r.logger, "data logger in the box (yes / no)", "logger"],
    [r.vehicle_ok === "No" && !r.vehicle_note, "what was wrong with the vehicle", "vehicle_note"],
    [r.logger === "Yes" && !r.logger_no, "data logger number", "logger_no"],
    [r.logger === "Yes" && r.logger_excursion == null, "logger shows an excursion? (yes / no)", "logger_excursion"],
    [!!r.po_id && r.dn_matches == null, "delivery note matches the PO? (yes / no)", "dn_matches"],
    [is.discrepancy.length > 0 && !r.discrepancy_note, "what was done about the discrepancy", "discrepancy_note"],
  ] as const).filter(([on]) => on);
  if (missing.length) fail(`${back}?step=${missing[0][2]}`, `Answer this first: ${missing.map((m) => m[1]).join(", ")}. Then sign and post.`);
  if (!(await verifySigner(user, fd.get("password"), "erp_receipts", id))) fail(back, "Wrong password: the receipt was not signed or posted.");

  let number = "";
  let rts = null as { id: string; number: string; created: boolean } | null;
  try {
    tx(() => {
      // Still a draft? (two people posting at once)
      if (get<{ status: string }>("SELECT status FROM erp_receipts WHERE id = ?", id)?.status !== "Draft") throw new StockError("This receipt was already posted.");
      number = nextNumber("receipt");
      for (const l of lines) {
        receiveStock(user.id, {
          product_id: l.product_id, lot_id: l.lot_id, location_id: l.location_id!, qty: l.qty, unit_cost: l.unit_cost, currency: l.currency, receipt_line_id: l.id,
        }, { ref_type: "receipt", ref_id: id, ref_number: number, reason: l.damaged ? `Damaged at receipt: ${l.damage_note ?? ""}` : null }, l.damaged ? "Damaged" : "Quarantine");
      }
      // Damaged packs skip QA: straight onto a return to the supplier (PO stays open for the replacement).
      const dmg = lines.filter((l) => l.damaged);
      if (dmg.length) {
        rts = supplierReturnFor(user.id, r, "Damaged at receipt");
        for (const l of dmg) run("UPDATE erp_receipt_lines SET supplier_return_id = ? WHERE id = ?", rts.id, l.id);
      }
      run("UPDATE erp_receipts SET status = ?, number = ?, received_by = ?, received_at = datetime('now') WHERE id = ?",
        dmg.length === lines.length ? "Damaged on arrival" : "Awaiting QA", number, user.id, id);
      sign(user, "erp_receipts", id, "received", { number, lines: lines.map((l) => [l.product_id, l.lot, l.expiry, l.qty, l.location_id]) });

      // Agreed CRM write: purchase order status follows what has been received.
      if (r.po_id) {
        const po = getPo(r.po_id);
        const poLines = getPoLines(r.po_id);
        const full = poLines.length > 0 && poLines.every((pl) => pl.received >= pl.quantity);
        const status = full ? "Received" : "Partially received";
        if (po && PO_OPEN.includes(po.status) && po.status !== status) {
          run("UPDATE purchase_orders SET status = ?, updated_at = datetime('now') WHERE id = ?", status, r.po_id);
        }
      }
    });
  } catch (e) {
    if (e instanceof StockError) fail(back, e.message);
    throw e;
  }
  await audit(user, "erp.receipt.post", "erp_receipts", id, { number, po: r.po_number, lines: lines.length, qty: lines.reduce((a, l) => a + l.qty, 0) });
  if (r.po_id) await audit(user, "erp.po.status", "purchase_orders", r.po_id, { po: r.po_number, by_receipt: number, status: getPo(r.po_id)?.status });
  const qtyAll = lines.reduce((a, l) => a + l.qty, 0);
  notifyPeople([r.notify_to, ...receivingWatchers()], `${number} received by ${user.name}: ${qtyAll} unit(s)${r.supplier_name ? ` from ${r.supplier_name}` : ""}${r.po_number ? `, PO ${r.po_number}` : ", NO PO yet: link it"}. In quarantine for QA.`, back, user.id);
  if (rts) {
    const dmg = lines.filter((l) => l.damaged);
    await audit(user, "erp.rts.create", "erp_supplier_returns", rts.id, { number: rts.number, receipt: number, reason: "Damaged at receipt", lines: dmg.map((l) => ({ product: l.product_name, lot: l.lot, qty: l.qty })) });
    notifyPeople([r.notify_to, ...receivingWatchers(), ...qaPeople()], `${number}: ${dmg.reduce((a, l) => a + l.qty, 0)} pack(s) damaged on arrival${r.supplier_name ? ` from ${r.supplier_name}` : ""}. Return ${rts.number}: tell the supplier and get the RA${r.po_number ? `; PO ${r.po_number} stays open for the replacement` : ""}.`, `/supplier-returns/${rts.id}`, user.id);
  }
  revalidatePath("/receive");
  done(back, `Posted ${number}. ${lines.some((l) => !l.damaged) ? "The good packs are in Quarantine until QA approves. " : ""}${rts ? `Damaged packs: return ${rts.number}. ` : ""}Print the Goods Receipt Report for signing.`);
}

/** QA decision per line (release / reject), four-eyes: QA can't approve a receipt they received. */
export async function qaDecideReceipt(fd: FormData) {
  const user = await requirePerm("erp.qa");
  const id = text(fd.get("id"));
  const back = page(id);
  const r = getReceipt(id);
  if (!r || r.status !== "Awaiting QA") fail(back, "This receipt is not waiting for QA.");
  if (r.received_by === user.id) {
    await audit(user, "erp.qa.denied", "erp_receipts", id, { reason: "four-eyes: same person received the goods" });
    fail(back, "You received these goods, so you can't approve them. Another QA person must review (four-eyes rule).");
  }
  const lines = getReceiptLines(id).filter((l) => !l.decision);
  const decisions = lines.map((l) => ({
    line: l,
    decision: text(fd.get(`decision_${l.id}`)),
    to: text(fd.get(`to_${l.id}`)),
    action: text(fd.get(`reject_action_${l.id}`)),
    replacement: fd.get(`replacement_${l.id}`) === "on",
  }));
  if (decisions.some((d) => d.decision !== "release" && d.decision !== "reject")) fail(back, "Choose Release or Reject for every line.");
  for (const d of decisions) {
    const problem = putawayProblem(d.line.product_id, getLocation(d.to), d.decision === "release" ? "Released" : "Rejected", id);
    if (problem) fail(back, `${d.line.product_name}, lot ${d.line.lot ?? "—"}: ${problem}`);
  }
  for (const d of decisions) {
    if (d.decision === "reject" && !(REJECT_ACTIONS as readonly string[]).includes(d.action)) fail(back, `${d.line.product_name}: choose what happens to the rejected goods (return to the supplier or keep in the reject area).`);
  }
  const note = opt(fd.get("qa_note"), 1000);
  const anyReject = decisions.some((d) => d.decision === "reject");
  const anyRelease = decisions.some((d) => d.decision === "release");
  if (anyReject && !note) fail(back, "Give the reason for rejecting in the QA note.");
  // SOP OPS-001 / OPS-003: only goods from a supplier on the approved list are released.
  if (anyRelease && r.asl_ok !== 1) fail(back, "The supplier isn't confirmed on the approved supplier list (no PO linked yet). Link the PO first, or reject.");
  const is = receiptIssues(r);
  if (anyRelease && (is.logger || is.damage || is.discrepancy.length) && !note)
    fail(back, `This receipt had ${[is.damage && "damage", is.discrepancy.length && "a discrepancy", is.logger && "a logger excursion"].filter(Boolean).join(" and ")}: give your assessment (and the deviation number, if any) in the QA note before releasing.`);
  if (!(await verifySigner(user, fd.get("password"), "erp_receipts", id))) fail(back, "Wrong password: nothing was approved.");

  const allRelease = decisions.every((d) => d.decision === "release");
  let rts = null as { id: string; number: string; created: boolean } | null;
  const status = allRelease ? "QA approved" : decisions.every((d) => d.decision === "reject") ? "QA rejected" : "Partly approved";
  try {
    tx(() => {
      for (const d of decisions) {
        const rows = all<{ id: string; qty: number }>("SELECT id, qty FROM erp_stock WHERE receipt_line_id = ? AND status IN ('Quarantine','Hold')", d.line.id);
        for (const s of rows) {
          moveStock(user.id, s.id, s.qty, d.to, d.decision === "release" ? "Released" : "Rejected", d.decision === "release" ? "qa_release" : "qa_reject",
            { ref_type: "receipt", ref_id: id, ref_number: r.number, reason: d.decision === "reject" ? note : null });
        }
        const rej = d.decision === "reject";
        run("UPDATE erp_receipt_lines SET decision = ?, reject_action = ?, replacement = ? WHERE id = ?",
          rej ? "Rejected" : "Released", rej ? d.action : null, rej && d.replacement && d.line.po_item_id ? 1 : null, d.line.id);
      }
      run("UPDATE erp_receipts SET status = ?, qa_by = ?, qa_at = datetime('now'), qa_note = ? WHERE id = ?", status, user.id, note, id);
      const back2 = decisions.filter((d) => d.decision === "reject" && d.action === "Return to supplier");
      if (back2.length) {
        rts = supplierReturnFor(user.id, r, `Rejected by QA: ${note}`);
        for (const d of back2) run("UPDATE erp_receipt_lines SET supplier_return_id = ? WHERE id = ?", rts.id, d.line.id);
      }
      // A replacement is coming: the rejected quantity is open again on the PO (agreed CRM write: PO status).
      if (r.po_id && decisions.some((d) => d.decision === "reject" && d.replacement && d.line.po_item_id)) {
        const po = getPo(r.po_id);
        const full = getPoLines(r.po_id).every((pl) => pl.received >= pl.quantity);
        if (po && po.status === "Received" && !full) run("UPDATE purchase_orders SET status = 'Partially received', updated_at = datetime('now') WHERE id = ?", r.po_id);
      }
      sign(user, "erp_receipts", id, allRelease ? "qa_approved" : "qa_rejected", { number: r.number, decisions: decisions.map((d) => [d.line.id, d.decision, d.to]) }, note);
    });
  } catch (e) {
    if (e instanceof StockError) fail(back, e.message);
    throw e;
  }
  await audit(user, "erp.receipt.qa", "erp_receipts", id, { number: r.number, status, note, lines: decisions.map((d) => ({ product: d.line.product_name, lot: d.line.lot, decision: d.decision, ...(d.decision === "reject" ? { action: d.action, replacement: d.replacement } : {}) })) });
  if (rts) {
    await audit(user, "erp.rts.create", "erp_supplier_returns", rts.id, { number: rts.number, receipt: r.number, reason: "Rejected by QA" });
    notifyPeople([r.notify_to, ...receivingWatchers()], `${r.number}: QA rejected goods to go back to ${r.supplier_name ?? "the supplier"}. Return ${rts.number}: tell the supplier and get the RA.`, `/supplier-returns/${rts.id}`, user.id);
  }
  const reps = decisions.filter((d) => d.decision === "reject" && d.replacement && d.line.po_item_id);
  if (reps.length) notifyPeople([r.notify_to, ...receivingWatchers()], `${r.number}: QA rejected ${reps.map((d) => d.line.product_name).join(", ")}. A replacement is expected from ${r.supplier_name ?? "the supplier"}; PO ${r.po_number} stays open for it.`, back, user.id);
  revalidatePath("/quality");
  done(back, `${r.number}: ${status}.`);
}

/** Goods kept in the reject area: the supplier now wants them back, so they go onto a return to supplier. */
export async function keptToSupplierReturn(fd: FormData) {
  const user = await requirePerm("erp.store");
  const id = text(fd.get("id"));
  const back = page(id);
  const r = getReceipt(id);
  const line = getReceiptLines(id).find((l) => l.id === text(fd.get("line_id")));
  if (!r || !line || line.decision !== "Rejected" || line.supplier_return_id) fail(back, "That line isn't waiting in the reject area.");
  let rts = null as { id: string; number: string; created: boolean } | null;
  tx(() => {
    rts = supplierReturnFor(user.id, r!, "Supplier asked for the rejected goods back");
    run("UPDATE erp_receipt_lines SET supplier_return_id = ?, reject_action = 'Return to supplier' WHERE id = ?", rts.id, line!.id);
  });
  const t = rts as unknown as { id: string; number: string; created: boolean };
  await audit(user, "erp.rts.add_line", "erp_supplier_returns", t.id, { number: t.number, receipt: r!.number, product: line!.product_name, lot: line!.lot, qty: line!.qty });
  redirect(`/supplier-returns/${t.id}`);
}

/**
 * Some packs of a draft line are damaged: they are split off onto their own line, go to a red bin when the receipt
 * is posted (status Damaged, no QA release possible) and onto a return to the supplier. With a PO the damaged
 * quantity stays open on the PO for the supplier's replacement.
 */
export async function markDamaged(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("receipt_id"));
  const r = draftOr(id);
  const back = text(fd.get("back")) === "wizard" ? `${page(id)}?step=review` : page(id);
  const line = getReceiptLines(id).find((l) => l.id === text(fd.get("line_id")));
  if (!line || line.damaged) fail(back, "Line not found.");
  const serials: string[] = line!.serials ? JSON.parse(line!.serials) : [];
  const picked = fd.getAll("serial").map(String).filter((x) => serials.includes(x));
  const qty = serials.length ? picked.length : num(fd.get("qty"));
  if (!(qty > 0) || qty > line!.qty) fail(back, serials.length ? "Tick the serial numbers of the damaged packs." : `Damaged quantity must be between 1 and ${line!.qty}.`);
  const note = text(fd.get("note"), 300).trim();
  if (!note) fail(back, "Say what is damaged (e.g. crushed carton, broken seal, leaking).");
  const loc = text(fd.get("location_id"));
  const problem = putawayProblem(line!.product_id, getLocation(loc), "Damaged", id);
  if (problem) fail(back, problem);
  const replacement = line!.po_item_id && fd.get("replacement") !== "no" ? 1 : null;
  tx(() => {
    if (qty === line!.qty) {
      run("UPDATE erp_receipt_lines SET damaged = 1, damage_note = ?, location_id = ?, decision = 'Damaged', reject_action = 'Return to supplier', replacement = ? WHERE id = ?",
        note, loc, replacement, line!.id);
    } else {
      const row = get<Record<string, unknown>>("SELECT * FROM erp_receipt_lines WHERE id = ?", line!.id)!;
      const keep = serials.filter((x) => !picked.includes(x));
      run("UPDATE erp_receipt_lines SET qty = ?, serials = ? WHERE id = ?", line!.qty - qty, serials.length ? JSON.stringify(keep) : (row.serials as string | null), line!.id);
      const copy: Record<string, unknown> = { ...row, id: newId(), qty, serials: serials.length ? JSON.stringify(picked) : row.serials,
        damaged: 1, damage_note: note, location_id: loc, decision: "Damaged", reject_action: "Return to supplier", replacement };
      const keys = Object.keys(copy);
      run(`INSERT INTO erp_receipt_lines(${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`, ...keys.map((k) => copy[k] as string | number | null));
    }
    sign(user, "erp_receipts", id, "damaged_split", { line: line!.id, qty, serials: picked, note, location: loc });
  });
  await audit(user, "erp.receipt.line.damaged", "erp_receipts", id, { product: line!.product_name, lot: line!.lot, qty, note, replacement: !!replacement, po: r.po_number });
  revalidatePath(page(id));
  done(back, `${qty} pack(s) of ${line!.product_name} set aside as damaged (red bin). They go back to the supplier after posting${replacement ? "; the PO stays open for the replacement" : ""}.`);
}
