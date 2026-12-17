// Return to supplier (RTS): goods rejected by QA or found damaged at receipt go back to the supplier under the
// supplier's return authorisation (RA). Supplier told → RA received → checked (distribution checklist) → shipped.
import "server-only";
import { all, get, newId, run } from "../db";
import { nextNumber } from "../erp-settings";

export const RTS_STATUSES = ["Awaiting RA", "RA received", "Checked", "Shipped", "Cancelled"] as const;
export const RTS_OPEN = ["Awaiting RA", "RA received", "Checked"] as const;

/** Distribution checklist for a return shipment (as FRM/OPS/019, for goods going back to the supplier). */
export const RTS_CHECKLIST = [
  { k: "ra", q: "Supplier's return authorisation (RA) received and attached; RA number written on the paperwork." },
  { k: "pick", q: "Product, NDC, lot, expiry, serial numbers and quantity picked match the RA and this record." },
  { k: "label", q: "Goods labelled “Return to supplier – not for use” and kept apart from saleable stock." },
  { k: "temp", q: "Packed for the right temperature as the supplier instructs (shipper, coolant, data logger started)." },
  { k: "pack", q: "Outer box sealed; damage photographed before packing." },
  { k: "address", q: "Ship-to address on the label matches the RA." },
  { k: "docs", q: "Documents in the box: RA copy, packing list, this Return to Supplier note (and logger, if any)." },
] as const;

export type SupplierReturn = {
  id: string; number: string; status: string; receipt_id: string | null; po_id: string | null; supplier_id: string | null; warehouse_id: string;
  reason: string | null; supplier_told_by: string | null; supplier_told_at: string | null; supplier_contact: string | null;
  ra_number: string | null; ra_date: string | null; ra_by: string | null; ra_at: string | null; ship_to: string | null;
  checklist: string | null; checked_by: string | null; checked_at: string | null;
  carrier: string | null; waybill: string | null; shipped_by: string | null; shipped_at: string | null; notes: string | null;
  created_by: string; created_at: string;
  receipt_number: string | null; po_number: string | null; supplier_name: string | null; supplier_address: string | null; warehouse_code: string; warehouse_name: string; warehouse_address: string | null;
};
const SELECT = `SELECT t.*, r.number AS receipt_number, po.number AS po_number, s.name AS supplier_name,
    TRIM(COALESCE(s.city,'') || COALESCE(', ' || s.state,'') || COALESCE(' ' || s.zip,'') || COALESCE(', ' || s.country,''), ', ') AS supplier_address,
    w.code AS warehouse_code, w.name AS warehouse_name, w.address AS warehouse_address
  FROM erp_supplier_returns t JOIN erp_warehouses w ON w.id = t.warehouse_id
  LEFT JOIN erp_receipts r ON r.id = t.receipt_id LEFT JOIN purchase_orders po ON po.id = t.po_id LEFT JOIN suppliers s ON s.id = t.supplier_id`;

export const getSupplierReturn = (id: string) => get<SupplierReturn>(`${SELECT} WHERE t.id = ?`, id) ?? null;
export const listSupplierReturns = (open: boolean) =>
  all<SupplierReturn & { units: number }>(`${SELECT.replace("SELECT t.*,", "SELECT t.*, (SELECT COALESCE(SUM(qty),0) FROM erp_receipt_lines x WHERE x.supplier_return_id = t.id) AS units,")}
    ${open ? `WHERE t.status IN (${RTS_OPEN.map(() => "?").join(",")})` : ""} ORDER BY t.created_at DESC LIMIT 300`, ...(open ? RTS_OPEN : []));

export type RtsLine = {
  id: string; product_id: string; product_name: string; material_id: string | null; lot: string | null; expiry: string | null; qty: number; serials: string | null;
  decision: string | null; damaged: number | null; damage_note: string | null; replacement: number | null; po_item_id: string | null;
  in_stock: number; location_codes: string | null; returned_at: string | null;
};
export const rtsLines = (id: string) => all<RtsLine>(
  `SELECT rl.id, rl.product_id, p.name AS product_name, p.material_id, lt.lot, lt.expiry, rl.qty, rl.serials, rl.decision, rl.damaged, rl.damage_note,
          rl.replacement, rl.po_item_id, rl.returned_at,
          COALESCE((SELECT SUM(s.qty) FROM erp_stock s WHERE s.receipt_line_id = rl.id AND s.status IN ('Rejected','Damaged','Returned')), 0) AS in_stock,
          (SELECT GROUP_CONCAT(DISTINCT l.code) FROM erp_stock s JOIN erp_locations l ON l.id = s.location_id WHERE s.receipt_line_id = rl.id) AS location_codes
     FROM erp_receipt_lines rl JOIN products p ON p.id = rl.product_id LEFT JOIN erp_lots lt ON lt.id = rl.lot_id
    WHERE rl.supplier_return_id = ? ORDER BY p.name`, id);

/** The open RTS of a receipt (one per receipt while it hasn't shipped), created if there is none. Call inside tx(). */
export function supplierReturnFor(userId: string, r: { id: string; po_id: string | null; supplier_id: string | null; warehouse_id: string }, reason: string): { id: string; number: string; created: boolean } {
  const open = get<{ id: string; number: string }>(
    `SELECT id, number FROM erp_supplier_returns WHERE receipt_id = ? AND status IN (${RTS_OPEN.map(() => "?").join(",")}) ORDER BY created_at LIMIT 1`, r.id, ...RTS_OPEN);
  if (open) return { ...open, created: false };
  const id = newId();
  const number = nextNumber("supplier_return");
  run("INSERT INTO erp_supplier_returns(id, number, receipt_id, po_id, supplier_id, warehouse_id, reason, created_by) VALUES (?,?,?,?,?,?,?,?)",
    id, number, r.id, r.po_id, r.supplier_id, r.warehouse_id, reason, userId);
  return { id, number, created: true };
}

/** Replacement still expected on the PO for this RTS: ordered − received (rejected lines with a replacement don't count). */
export function replacementOpen(lines: RtsLine[]) {
  return lines.filter((l) => l.replacement && l.po_item_id).map((l) => {
    const left = get<{ left: number }>(
      `SELECT i.quantity - COALESCE((SELECT SUM(x.qty) FROM erp_receipt_lines x JOIN erp_receipts r ON r.id = x.receipt_id
                                     WHERE x.po_item_id = i.id AND r.status <> 'Draft' AND COALESCE(x.replacement, 0) = 0), 0) AS left
         FROM purchase_order_items i WHERE i.id = ?`, l.po_item_id)?.left ?? 0;
    return { line: l, left: Math.max(0, left) };
  });
}
