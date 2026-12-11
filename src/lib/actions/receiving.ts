"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePerm } from "../auth/dal";
import { all, get, newId, run, tx } from "../db";
import { audit } from "../audit";
import { done, fail, num, opt, text } from "../flash";
import { getPo, getPoLines, getSupplier } from "../crm";
import { PO_OPEN, STOCK_TYPES, SUPPLIER_OK, VEHICLE_OK, YES_NO_NA } from "../inventory/constants";
import { StockError, getLocation, lotId, moveStock, putawayProblem, receiveStock } from "../inventory/stock";
import { getReceipt, getReceiptLines } from "../inventory/receipts";
import { getErpSettings, nextNumber } from "../erp-settings";
import { sign, verifySigner } from "../esign";
import { daysUntil } from "../dates";
import { saveFile } from "../files";
import { parseEpcis } from "../epcis";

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

export async function saveReceiptHeader(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("id"));
  draftOr(id);
  const carrier = text(fd.get("carrier"), 60);
  const v = {
    shipper: opt(fd.get("shipper"), 120), carrier: carrier || null, awb: opt(fd.get("awb"), 60), seal_no: opt(fd.get("seal_no"), 60),
    logger: pick(fd.get("logger"), YES_NO_NA), logger_result: opt(fd.get("logger_result"), 200),
    vehicle_ok: pick(fd.get("vehicle_ok"), VEHICLE_OK), vehicle_note: opt(fd.get("vehicle_note"), 300),
    stock_type: pick(fd.get("stock_type"), STOCK_TYPES) ?? "New",
    address_ok: yn(fd.get("address_ok")), asl_ok: yn(fd.get("asl_ok")), coa_attached: yn(fd.get("coa_attached")),
    t3_attached: yn(fd.get("t3_attached")), po_on_dn: yn(fd.get("po_on_dn")), damage: yn(fd.get("damage")),
    kit_range: opt(fd.get("kit_range"), 120), seq_range: opt(fd.get("seq_range"), 120), remarks: opt(fd.get("remarks"), 1000),
    logger_no: opt(fd.get("logger_no"), 80), epcis_received: yn(fd.get("epcis_received")),
    box_count: Number.isInteger(num(fd.get("box_count"))) && num(fd.get("box_count")) > 0 ? num(fd.get("box_count")) : null, box_note: opt(fd.get("box_note"), 500),
  };
  const code = text(fd.get("code"), 300);
  const back = page(id) + (code ? `?code=${encodeURIComponent(code)}` : "");
  const boxCheck = text(fd.get("intent")) === "box";
  if (boxCheck) {
    const missing = [
      !v.carrier && "carrier", !v.vehicle_ok && "delivery vehicle acceptable", !v.logger && "data logger",
      v.logger === "Yes" && !v.logger_no && "data logger number", v.address_ok == null && "delivery address correct",
      v.damage == null && "damage or spillage", v.t3_attached == null && "DSCSA transaction data received",
      v.epcis_received == null && "EPCIS file received",
    ].filter(Boolean);
    if (missing.length) {
      saveHeader(id, v);
      fail(back, `Before opening the box, fill in: ${missing.join(", ")}.`);
    }
  }
  saveHeader(id, v);
  if (boxCheck) run("UPDATE erp_receipts SET box_checked_by = ?, box_checked_at = datetime('now') WHERE id = ? AND box_checked_at IS NULL", user.id, id);
  await audit(user, boxCheck ? "erp.receipt.box_checked" : "erp.receipt.update", "erp_receipts", id, v);
  revalidatePath(page(id));
  done(back, boxCheck ? (v.damage ? "Box checked: damage recorded. Take photos and tell QA before opening." : "Box checked. Open it and scan each product.") : "Receipt details saved.");
}

type Header = Record<string, string | number | null>;
function saveHeader(id: string, v: Header) {
  run(
    `UPDATE erp_receipts SET shipper=?, carrier=?, awb=?, seal_no=?, logger=?, logger_result=?, vehicle_ok=?, vehicle_note=?, stock_type=?,
       address_ok=?, asl_ok=?, coa_attached=?, t3_attached=?, po_on_dn=?, damage=?, kit_range=?, seq_range=?, remarks=?,
       logger_no=?, epcis_received=?, box_count=?, box_note=? WHERE id = ?`,
    v.shipper, v.carrier, v.awb, v.seal_no, v.logger, v.logger_result, v.vehicle_ok, v.vehicle_note, v.stock_type,
    v.address_ok, v.asl_ok, v.coa_attached, v.t3_attached, v.po_on_dn, v.damage, v.kit_range, v.seq_range, v.remarks,
    v.logger_no, v.epcis_received, v.box_count, v.box_note, id,
  );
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

export async function addReceiptLine(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("receipt_id"));
  const r = draftOr(id);
  const back = page(id);
  if (!r.box_checked_at) fail(back, "Check the shipment box first (step 1), then open it and scan the products.");
  const line = getPoLines(r.po_id!).find((l) => l.id === text(fd.get("po_item_id")));
  if (!line) fail(back, "Choose the PO line this product belongs to. A product that is not on the PO is a discrepancy: tell QA.");
  if (!line.product_id) fail(back, "That PO line has no product from the product master. Fix the PO in the CRM first.");
  const item = get<{ lot_controlled: number; serial_controlled: number; min_shelf_life_days: number | null }>("SELECT lot_controlled, serial_controlled, min_shelf_life_days FROM erp_items WHERE product_id = ?", line.product_id);
  if (!item) fail(back, `Set up the item first (Items → ${line.product_name ?? "product"}): storage zone and GTIN.`);

  const qty = num(fd.get("qty"));
  if (!(qty > 0)) fail(back, "Enter the quantity received.");
  const inDraft = get<{ q: number }>("SELECT COALESCE(SUM(qty),0) q FROM erp_receipt_lines WHERE receipt_id = ? AND po_item_id = ?", id, line.id)!.q;
  const remaining = line.quantity - line.received - inDraft;
  if (qty > remaining) fail(back, `Only ${remaining} left to receive on this PO line (ordered ${line.quantity}). Extra quantity is a discrepancy: tell QA.`);

  const lot = text(fd.get("lot"), 40);
  const expiry = text(fd.get("expiry"), 10) || null;
  const mfg = text(fd.get("mfg_date"), 10) || null;
  if (item.lot_controlled && !lot) fail(back, "Enter or scan the lot / batch number.");
  if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) fail(back, "Expiry must be a date.");
  if (item.lot_controlled && !expiry) fail(back, "Enter or scan the expiry date.");
  const minDays = item.min_shelf_life_days ?? getErpSettings().default_min_shelf_life_days;
  const left = daysUntil(expiry);
  if (left != null && left < minDays) {
    await audit(user, "erp.receipt.line.denied", "erp_receipts", id, { reason: `short shelf life ${left} days < ${minDays}`, lot, expiry });
    fail(back, `Lot ${lot} expires in ${left} days; the minimum at receipt is ${minDays} days. Keep the goods apart and tell QA.`);
  }

  const serials = text(fd.get("serials"), 20000).split(/[\s,]+/).filter(Boolean);
  if (item.serial_controlled) {
    if (serials.length !== qty) fail(back, `This item is serialised: scan ${qty} serial numbers (got ${serials.length}).`);
    if (new Set(serials).size !== serials.length) fail(back, "The same serial number was scanned twice.");
    const used = all<{ serials: string }>("SELECT serials FROM erp_receipt_lines WHERE product_id = ? AND serials IS NOT NULL", line.product_id)
      .flatMap((x) => JSON.parse(x.serials) as string[]);
    const dup = serials.find((s) => used.includes(s));
    if (dup) fail(back, `Serial ${dup} has already been received. Tell QA (possible duplicate or falsified pack).`);
  }

  // DSCSA: when the EPCIS file is loaded, every scanned serial must be in it, with the same lot.
  const gtin = get<{ gtin: string | null }>("SELECT gtin FROM erp_items WHERE product_id = ?", line.product_id)?.gtin ?? null;
  const epcisCount = get<{ n: number }>("SELECT COUNT(*) n FROM erp_epcis_items WHERE receipt_id = ?", id)!.n;
  if (epcisCount && serials.length) {
    const known = new Map(all<{ serial: string; lot: string | null }>("SELECT serial, lot FROM erp_epcis_items WHERE receipt_id = ? AND gtin = ?", id, gtin ?? "").map((x) => [x.serial, x.lot]));
    const notIn = serials.filter((x) => !known.has(x));
    const wrongLot = serials.filter((x) => known.has(x) && known.get(x) && lot && known.get(x) !== lot);
    if (notIn.length || wrongLot.length) {
      await audit(user, "erp.receipt.epcis.mismatch", "erp_receipts", id, { product: line.product_name, lot, not_in_epcis: notIn, wrong_lot: wrongLot });
      fail(back, notIn.length
        ? `Serial ${notIn.join(", ")} is not in the EPCIS file for this shipment. Possible suspect product (DSCSA): set it aside in quarantine and tell QA.`
        : `Serial ${wrongLot.join(", ")}: the EPCIS file says lot ${known.get(wrongLot[0])}, the pack says ${lot}. Set it aside and tell QA.`);
    }
  }

  const locationId = text(fd.get("location_id"));
  const problem = putawayProblem(line.product_id, getLocation(locationId), "Quarantine", id);
  if (problem) fail(back, problem);

  const po = getPo(r.po_id);
  try {
    tx(() => {
      const lid = lot ? lotId(line.product_id!, lot, expiry, mfg) : null;
      run(
        "INSERT INTO erp_receipt_lines(id, receipt_id, po_item_id, product_id, lot_id, qty, unit_cost, currency, location_id, serials) VALUES (?,?,?,?,?,?,?,?,?,?)",
        newId(), id, line.id, line.product_id, lid, qty, line.unit_price, po?.currency ?? null, locationId, serials.length ? JSON.stringify(serials) : null,
      );
    });
  } catch (e) {
    if (e instanceof StockError) fail(back, e.message);
    throw e;
  }
  await audit(user, "erp.receipt.line.add", "erp_receipts", id, { product: line.product_name, lot, expiry, qty, location: locationId });
  revalidatePath(back);
  done(back, `Added ${qty} × ${line.product_name}${lot ? `, lot ${lot}` : ""}.`);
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
  const missing = [
    !r.carrier && "carrier", !r.vehicle_ok && "delivery vehicle acceptable", !r.logger && "data logger", r.address_ok == null && "address checked",
  ].filter(Boolean);
  if (missing.length) fail(back, `Fill in: ${missing.join(", ")} (Receipt details), then post.`);
  if (!(await verifySigner(user, fd.get("password"), "erp_receipts", id))) fail(back, "Wrong password: the receipt was not signed or posted.");

  let number = "";
  try {
    tx(() => {
      // Still a draft? (two people posting at once)
      if (get<{ status: string }>("SELECT status FROM erp_receipts WHERE id = ?", id)?.status !== "Draft") throw new StockError("This receipt was already posted.");
      number = nextNumber("receipt");
      for (const l of lines) {
        receiveStock(user.id, {
          product_id: l.product_id, lot_id: l.lot_id, location_id: l.location_id!, qty: l.qty, unit_cost: l.unit_cost, currency: l.currency, receipt_line_id: l.id,
        }, { ref_type: "receipt", ref_id: id, ref_number: number });
      }
      run("UPDATE erp_receipts SET status = 'Awaiting QA', number = ?, received_by = ?, received_at = datetime('now') WHERE id = ?", number, user.id, id);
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
  revalidatePath("/receive");
  done(back, `Posted ${number}. The goods are in Quarantine until QA approves. Print the Goods Receipt Report for signing.`);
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
  const lines = getReceiptLines(id);
  const decisions = lines.map((l) => ({
    line: l,
    decision: text(fd.get(`decision_${l.id}`)),
    to: text(fd.get(`to_${l.id}`)),
  }));
  if (decisions.some((d) => d.decision !== "release" && d.decision !== "reject")) fail(back, "Choose Release or Reject for every line.");
  for (const d of decisions) {
    const problem = putawayProblem(d.line.product_id, getLocation(d.to), d.decision === "release" ? "Released" : "Rejected", id);
    if (problem) fail(back, `${d.line.product_name}, lot ${d.line.lot ?? "—"}: ${problem}`);
  }
  const note = opt(fd.get("qa_note"), 1000);
  const anyReject = decisions.some((d) => d.decision === "reject");
  if (anyReject && !note) fail(back, "Give the reason for rejecting in the QA note.");
  if (!(await verifySigner(user, fd.get("password"), "erp_receipts", id))) fail(back, "Wrong password: nothing was approved.");

  const allRelease = decisions.every((d) => d.decision === "release");
  const status = allRelease ? "QA approved" : decisions.every((d) => d.decision === "reject") ? "QA rejected" : "Partly approved";
  try {
    tx(() => {
      for (const d of decisions) {
        const rows = all<{ id: string; qty: number }>("SELECT id, qty FROM erp_stock WHERE receipt_line_id = ? AND status IN ('Quarantine','Hold')", d.line.id);
        for (const s of rows) {
          moveStock(user.id, s.id, s.qty, d.to, d.decision === "release" ? "Released" : "Rejected", d.decision === "release" ? "qa_release" : "qa_reject",
            { ref_type: "receipt", ref_id: id, ref_number: r.number, reason: d.decision === "reject" ? note : null });
        }
        run("UPDATE erp_receipt_lines SET decision = ? WHERE id = ?", d.decision === "release" ? "Released" : "Rejected", d.line.id);
      }
      run("UPDATE erp_receipts SET status = ?, qa_by = ?, qa_at = datetime('now'), qa_note = ? WHERE id = ?", status, user.id, note, id);
      sign(user, "erp_receipts", id, allRelease ? "qa_approved" : "qa_rejected", { number: r.number, decisions: decisions.map((d) => [d.line.id, d.decision, d.to]) }, note);
    });
  } catch (e) {
    if (e instanceof StockError) fail(back, e.message);
    throw e;
  }
  await audit(user, "erp.receipt.qa", "erp_receipts", id, { number: r.number, status, note, lines: decisions.map((d) => ({ product: d.line.product_name, lot: d.line.lot, decision: d.decision })) });
  revalidatePath("/quality");
  done(back, `${r.number}: ${status}.`);
}
