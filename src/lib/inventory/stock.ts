import "server-only";
import { all, get, newId, run } from "../db";
import { LOCATION_KINDS, zonesFor, zoneFromTempRequirement, type LocationKind, type StockStatus } from "./constants";

/** Stock operations. Every change writes a row to erp_movements (the ledger). Call inside tx(). */

export class StockError extends Error {}

export type Location = {
  id: string; warehouse_id: string; code: string; kind: LocationKind; zone: string; hazmat: number; active: number; notes: string | null;
  warehouse_code?: string; warehouse_name?: string;
};
export type StockRow = {
  id: string; product_id: string; lot_id: string | null; location_id: string; status: StockStatus; qty: number;
  unit_cost: number | null; currency: string | null; received_at: string; receipt_line_id: string | null; return_line_id: string | null;
};

export const getLocation = (id: string) =>
  get<Location>(
    `SELECT l.*, w.code AS warehouse_code, w.name AS warehouse_name FROM erp_locations l JOIN erp_warehouses w ON w.id = l.warehouse_id WHERE l.id = ?`,
    id,
  ) ?? null;

export function listLocations(opts: { warehouseId?: string; activeOnly?: boolean } = {}) {
  return all<Location>(
    `SELECT l.*, w.code AS warehouse_code, w.name AS warehouse_name FROM erp_locations l JOIN erp_warehouses w ON w.id = l.warehouse_id
      WHERE (? IS NULL OR l.warehouse_id = ?) AND (? = 0 OR (l.active = 1 AND w.active = 1))
      ORDER BY w.code, l.code`,
    opts.warehouseId ?? null, opts.warehouseId ?? null, opts.activeOnly ? 1 : 0,
  );
}

/** The item's storage zone: set on the ERP item, else guessed from the CRM product's temperature requirement. */
export function itemZone(productId: string): string | null {
  const r = get<{ zone: string | null; temp: string | null }>(
    "SELECT i.zone, p.temp_requirement AS temp FROM products p LEFT JOIN erp_items i ON i.product_id = p.id WHERE p.id = ?",
    productId,
  );
  return r?.zone ?? zoneFromTempRequirement(r?.temp) ?? null;
}
const itemHazmat = (productId: string) => !!get<{ hazmat: number }>("SELECT hazmat FROM erp_items WHERE product_id = ?", productId)?.hazmat;

/**
 * Putaway rules (R8, OPS-004 5.9.8): bin colour vs status, temperature zone, hazmat, and two shipments never share a bin.
 * `receiptId` is the shipment the stock came in with. Returns the reason it's not allowed, or null.
 */
export function putawayProblem(productId: string, loc: Location | null, status: StockStatus, receiptId?: string | null, returnId?: string | null): string | null {
  if (!loc) return "Choose a location.";
  if (!loc.active) return `Location ${loc.code} is not in use.`;
  const holds = LOCATION_KINDS[loc.kind]?.holds as readonly string[] | undefined;
  if (!holds?.includes(status)) return `${loc.code} is a ${loc.kind} (${LOCATION_KINDS[loc.kind]?.colour}) location: it can't hold ${status} stock.`;
  const zone = itemZone(productId);
  if (!zone) return "This item has no storage zone yet. Set it on the item (Items) before putting it away.";
  if (!zonesFor(zone).includes(loc.zone)) return `Wrong temperature zone: the item needs ${zone}, ${loc.code} is ${loc.zone}.`;
  if (itemHazmat(productId) && !loc.hazmat) return `This item is hazardous: use a hazmat location.`;
  if (!itemHazmat(productId) && loc.hazmat) return `${loc.code} is a hazmat location: only hazardous items go there.`;
  if (receiptId) {
    const other = get<{ number: string | null }>(
      `SELECT r.number FROM erp_stock s JOIN erp_receipt_lines rl ON rl.id = s.receipt_line_id JOIN erp_receipts r ON r.id = rl.receipt_id
        WHERE s.location_id = ? AND rl.receipt_id <> ? LIMIT 1`, loc.id, receiptId);
    if (other) return `${loc.code} already holds another shipment (${other.number ?? "another receipt"}). Two shipments must not share a bin.`;
  }
  // SOP OPS-011 5.7–5.9: returned goods are kept physically apart from all other stock, one return per bin.
  const ret = get<{ number: string; return_id: string }>(
    `SELECT r.number, rl.return_id FROM erp_stock s JOIN erp_return_lines rl ON rl.id = s.return_line_id JOIN erp_returns r ON r.id = rl.return_id
      WHERE s.location_id = ? AND (? IS NULL OR rl.return_id <> ?) LIMIT 1`, loc.id, returnId ?? null, returnId ?? null);
  if (status === "Returned" || returnId) {
    if (get("SELECT 1 FROM erp_stock WHERE location_id = ? AND return_line_id IS NULL LIMIT 1", loc.id))
      return `${loc.code} holds other stock. Returned goods go in an empty returns bin, apart from everything else (SOP OPS-011).`;
    if (ret) return `${loc.code} already holds another return (${ret.number}). Use a bin of its own.`;
  } else if (ret) {
    return `${loc.code} holds returned goods (${ret.number}). Returns are kept apart from other stock (SOP OPS-011).`;
  }
  return null;
}

/** The return a stock row came back with. */
export const returnOfStock = (stockId: string) =>
  get<{ return_id: string }>("SELECT rl.return_id FROM erp_stock s JOIN erp_return_lines rl ON rl.id = s.return_line_id WHERE s.id = ?", stockId)?.return_id ?? null;

/** Returned goods into a red returns bin (status Returned: never available to pick until a disposition says so). */
export function returnStock(userId: string, p: { product_id: string; lot_id: string | null; location_id: string; qty: number; return_line_id: string; return_id: string }, ref: Ref) {
  if (!(p.qty > 0)) throw new StockError("Quantity must be more than 0.");
  const problem = putawayProblem(p.product_id, getLocation(p.location_id), "Returned", null, p.return_id);
  if (problem) throw new StockError(problem);
  run(
    "INSERT INTO erp_stock(id, product_id, lot_id, location_id, status, qty, unit_cost, currency, received_at, receipt_line_id, return_line_id) VALUES (?,?,?,?,?,?,NULL,NULL,datetime('now'),NULL,?)",
    newId(), p.product_id, p.lot_id, p.location_id, "Returned", p.qty, p.return_line_id,
  );
  movement(userId, "return", { product_id: p.product_id, lot_id: p.lot_id, unit_cost: null }, { loc: null, status: null }, { loc: p.location_id, status: "Returned" }, p.qty, ref);
}

/** The receipt (shipment) a stock row came in with. */
export const receiptOfStock = (stockId: string) =>
  get<{ receipt_id: string }>("SELECT rl.receipt_id FROM erp_stock s JOIN erp_receipt_lines rl ON rl.id = s.receipt_line_id WHERE s.id = ?", stockId)?.receipt_id ?? null;

/** Locations an item may go to with that status, best first (same warehouse first). */
export function suggestLocations(productId: string, status: StockStatus, warehouseId?: string | null, receiptId?: string | null, returnId?: string | null) {
  return listLocations({ activeOnly: true })
    .filter((l) => !putawayProblem(productId, l, status, receiptId, returnId))
    .sort((a, b) => Number(b.warehouse_id === warehouseId) - Number(a.warehouse_id === warehouseId) || a.code.localeCompare(b.code));
}

type Ref = { ref_type: string; ref_id: string; ref_number?: string | null; reason?: string | null };

/** Quantity of a stock row reserved by open shipments. */
export const reservedQty = (stockId: string) =>
  get<{ q: number | null }>("SELECT SUM(qty) q FROM erp_picks WHERE stock_id = ? AND status IN ('Reserved','Picked')", stockId)?.q ?? 0;

function reservedGuard(stockId: string, keep: number) {
  const r = reservedQty(stockId);
  if (r > keep) {
    const shp = get<{ number: string }>(
      "SELECT s.number FROM erp_picks p JOIN erp_shipments s ON s.id = p.shipment_id WHERE p.stock_id = ? AND p.status IN ('Reserved','Picked') LIMIT 1", stockId);
    throw new StockError(`${r} of this stock is reserved for shipment ${shp?.number ?? ""}. Cancel or change that pick first.`);
  }
}

function movement(userId: string, type: string, s: { product_id: string; lot_id: string | null; unit_cost: number | null },
  from: { loc: string | null; status: string | null }, to: { loc: string | null; status: string | null }, qty: number, ref: Ref) {
  run(
    `INSERT INTO erp_movements(id, user_id, type, product_id, lot_id, from_location_id, to_location_id, from_status, to_status, qty, unit_cost, ref_type, ref_id, ref_number, reason)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    newId(), userId, type, s.product_id, s.lot_id, from.loc, to.loc, from.status, to.status, qty, s.unit_cost, ref.ref_type, ref.ref_id, ref.ref_number ?? null, ref.reason ?? null,
  );
}

/** New stock from a receipt (always Quarantine, rule R2). */
export function receiveStock(userId: string, p: {
  product_id: string; lot_id: string | null; location_id: string; qty: number; unit_cost: number | null; currency: string | null; receipt_line_id: string;
}, ref: Ref, status: StockStatus = "Quarantine") {
  if (!(p.qty > 0)) throw new StockError("Quantity must be more than 0.");
  const receiptId = get<{ receipt_id: string }>("SELECT receipt_id FROM erp_receipt_lines WHERE id = ?", p.receipt_line_id)?.receipt_id ?? null;
  const problem = putawayProblem(p.product_id, getLocation(p.location_id), status, receiptId);
  if (problem) throw new StockError(problem);
  const id = newId();
  run(
    "INSERT INTO erp_stock(id, product_id, lot_id, location_id, status, qty, unit_cost, currency, received_at, receipt_line_id) VALUES (?,?,?,?,?,?,?,?,datetime('now'),?)",
    id, p.product_id, p.lot_id, p.location_id, status, p.qty, p.unit_cost, p.currency, p.receipt_line_id,
  );
  movement(userId, "receive", p, { loc: null, status: null }, { loc: p.location_id, status }, p.qty, ref);
  return id;
}

export const getStock = (id: string) => get<StockRow>("SELECT * FROM erp_stock WHERE id = ?", id) ?? null;

/**
 * Move some or all of a stock row to another location and/or status. Splits the row when moving part of it and
 * merges into an identical row (same product, lot, location, status and receipt) at the target.
 */
export function moveStock(userId: string, stockId: string, qty: number, toLocationId: string, toStatus: StockStatus, type: string, ref: Ref) {
  const s = getStock(stockId);
  if (!s) throw new StockError("That stock no longer exists.");
  if (!(qty > 0) || qty > s.qty) throw new StockError(`Quantity must be between 1 and ${s.qty}.`);
  if (toLocationId === s.location_id && toStatus === s.status) throw new StockError("Nothing to change: same location and status.");
  // OPS-011 5.8: returned goods stay Returned, in the returns area, until the client's disposition is carried out.
  dispositionGuard(s.id);
  if (s.status === "Returned" && toStatus !== "Returned") throw new StockError("Returned goods keep the status Returned until the client's disposition (destroy / store / return) is carried out.");
  if (reservedQty(s.id) > 0) reservedGuard(s.id, 0);
  const problem = putawayProblem(s.product_id, getLocation(toLocationId), toStatus, receiptOfStock(s.id), returnOfStock(s.id));
  if (problem) throw new StockError(problem);

  const target = get<{ id: string }>(
    `SELECT id FROM erp_stock WHERE product_id = ? AND lot_id IS ? AND location_id = ? AND status = ? AND receipt_line_id IS ? AND return_line_id IS ? AND unit_cost IS ? AND id <> ?`,
    s.product_id, s.lot_id, toLocationId, toStatus, s.receipt_line_id, s.return_line_id, s.unit_cost, s.id,
  );
  if (qty === s.qty && !target) {
    run("UPDATE erp_stock SET location_id = ?, status = ? WHERE id = ?", toLocationId, toStatus, s.id);
  } else {
    run("UPDATE erp_stock SET qty = qty - ? WHERE id = ?", qty, s.id);
    if (target) run("UPDATE erp_stock SET qty = qty + ? WHERE id = ?", qty, target.id);
    else run(
      "INSERT INTO erp_stock(id, product_id, lot_id, location_id, status, qty, unit_cost, currency, received_at, receipt_line_id, return_line_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      newId(), s.product_id, s.lot_id, toLocationId, toStatus, qty, s.unit_cost, s.currency, s.received_at, s.receipt_line_id, s.return_line_id,
    );
    run("DELETE FROM erp_stock WHERE id = ? AND qty = 0", s.id);
  }
  movement(userId, type, s, { loc: s.location_id, status: s.status }, { loc: toLocationId, status: toStatus }, qty, ref);
}

/** Set a stock row to a new quantity (adjustment). */
export function setStockQty(userId: string, stockId: string, newQty: number, ref: Ref) {
  const s = getStock(stockId);
  if (!s) throw new StockError("That stock no longer exists.");
  if (!(newQty >= 0)) throw new StockError("Quantity can't be negative.");
  const delta = newQty - s.qty;
  if (delta === 0) throw new StockError("The quantity is unchanged.");
  dispositionGuard(s.id);
  reservedGuard(s.id, newQty);
  if (newQty === 0) run("DELETE FROM erp_stock WHERE id = ?", s.id);
  else run("UPDATE erp_stock SET qty = ? WHERE id = ?", newQty, s.id);
  movement(userId, "adjust", s, { loc: s.location_id, status: s.status }, { loc: s.location_id, status: s.status }, delta, ref);
}

/** Stock leaves the warehouse with a shipment (Released stock only). */
export function issueStock(userId: string, stockId: string, qty: number, ref: Ref) {
  const s = getStock(stockId);
  if (!s) throw new StockError("Picked stock no longer exists.");
  if (s.status !== "Released") throw new StockError(`Picked stock is now ${s.status}, not Released: it can't be shipped.`);
  if (!(qty > 0) || qty > s.qty) throw new StockError(`Only ${s.qty} left in the bin, ${qty} to ship.`);
  if (s.qty === qty) run("DELETE FROM erp_stock WHERE id = ?", s.id);
  else run("UPDATE erp_stock SET qty = qty - ? WHERE id = ?", qty, s.id);
  movement(userId, "ship", s, { loc: s.location_id, status: s.status }, { loc: null, status: null }, qty, ref);
}

/** Rejected goods leave the warehouse (sent back to the supplier). Only rejected / damaged / returned stock. */
export function returnToSupplierStock(userId: string, stockId: string, qty: number, ref: Ref) {
  const s = getStock(stockId);
  if (!s) throw new StockError("That stock no longer exists.");
  if (!["Rejected", "Damaged", "Returned"].includes(s.status)) throw new StockError(`Stock is ${s.status}: only rejected goods go back to the supplier.`);
  if (!(qty > 0) || qty > s.qty) throw new StockError(`Only ${s.qty} left in the bin.`);
  dispositionGuard(s.id);
  if (s.qty === qty) run("DELETE FROM erp_stock WHERE id = ?", s.id);
  else run("UPDATE erp_stock SET qty = qty - ? WHERE id = ?", qty, s.id);
  movement(userId, "return_supplier", s, { loc: s.location_id, status: s.status }, { loc: null, status: null }, qty, ref);
}

/** Find or create the lot record for a product. */
export function lotId(productId: string, lot: string, expiry: string | null, mfgDate: string | null): string {
  const existing = get<{ id: string; expiry: string | null }>("SELECT id, expiry FROM erp_lots WHERE product_id = ? AND lot = ?", productId, lot);
  if (existing) {
    if (existing.expiry && expiry && existing.expiry !== expiry) {
      throw new StockError(`Lot ${lot} is already recorded with expiry ${existing.expiry}, not ${expiry}. Check the label; QA must review a mismatch.`);
    }
    if (!existing.expiry && expiry) run("UPDATE erp_lots SET expiry = ? WHERE id = ?", expiry, existing.id);
    return existing.id;
  }
  const id = newId();
  run("INSERT INTO erp_lots(id, product_id, lot, expiry, mfg_date) VALUES (?,?,?,?,?)", id, productId, lot, expiry, mfgDate);
  return id;
}

/**
 * Area hold after a temperature excursion (SOP OPS-004 Annexure 2): the stock stays where it is (the whole room or
 * unit is affected) and only its status changes, Released ↔ Hold. The row keeps its id, so a reserved pick stays
 * linked, and shipping refuses stock that isn't Released. Other status changes go through moveStock.
 */
export function setStatusInPlace(userId: string, stockId: string, toStatus: "Hold" | "Released", type: string, ref: Ref) {
  const s = getStock(stockId);
  if (!s) throw new StockError("That stock no longer exists.");
  const from = toStatus === "Hold" ? "Released" : "Hold";
  if (s.status !== from) throw new StockError(`Stock is ${s.status}, not ${from}.`);
  dispositionGuard(s.id);
  run("UPDATE erp_stock SET status = ? WHERE id = ?", toStatus, s.id);
  movement(userId, type, s, { loc: s.location_id, status: s.status }, { loc: s.location_id, status: toStatus }, s.qty, ref);
}

/**
 * Stock on a disposition record (SOP OPS-012) is locked: nothing may move, adjust or re-status it except the
 * disposition itself. Lines decided "Store" are free again once the record is approved.
 */
export function dispositionOf(stockId: string) {
  return get<{ id: string; number: string }>(
    `SELECT d.id, d.number FROM erp_disposition_lines l JOIN erp_dispositions d ON d.id = l.disposition_id
      WHERE l.stock_id = ? AND l.done_at IS NULL
        AND (d.status IN ('Draft','Prepared') OR (d.status = 'Approved' AND l.decision IN ('Destroy','Return'))) LIMIT 1`, stockId) ?? null;
}
function dispositionGuard(stockId: string) {
  const d = dispositionOf(stockId);
  if (d) throw new StockError(`This stock is on disposition record ${d.number}: it can only be handled there.`);
}

/** Disposition approved "Destroy": the stock stays in its red bin and becomes Pending destruction (never pickable). */
export function markPendingDestruction(userId: string, stockId: string, ref: Ref) {
  const s = getStock(stockId);
  if (!s) throw new StockError("Stock on the disposition no longer exists.");
  if (s.status === "Pending destruction") return;
  if (reservedQty(s.id) > 0) reservedGuard(s.id, 0);
  run("UPDATE erp_stock SET status = 'Pending destruction' WHERE id = ?", s.id);
  movement(userId, "disposition", s, { loc: s.location_id, status: s.status }, { loc: s.location_id, status: "Pending destruction" }, s.qty, ref);
}

/**
 * Stock leaves the books after a disposition: destroyed (certificate of destruction reviewed, SOP OPS-012 5.14) or
 * sent back to the customer. The ledger keeps the movement; the stock row goes.
 */
export function disposeStock(userId: string, stockId: string, qty: number, how: "destroy" | "return_to_customer", ref: Ref) {
  const s = getStock(stockId);
  if (!s) throw new StockError("Stock on the disposition no longer exists.");
  if (how === "destroy" && s.status !== "Pending destruction") throw new StockError(`Stock is ${s.status}, not Pending destruction.`);
  if (s.qty !== qty) throw new StockError(`The stock changed since it was put on the disposition (now ${s.qty}, was ${qty}).`);
  run("DELETE FROM erp_stock WHERE id = ?", s.id);
  movement(userId, how, s, { loc: s.location_id, status: s.status }, { loc: null, status: how === "destroy" ? "Destroyed" : null }, qty, ref);
}
