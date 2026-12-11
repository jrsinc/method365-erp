import "server-only";
import { all, get } from "../db";

/** Checklist answers on FRM/OPS/019. The paper form has YES / N/A; "No" exists only in the ERP and blocks the step. */
export const ANSWERS = ["Yes", "N/A", "No"] as const;
export const TEMP_CLASSES = ["Ambient", "Cold", "Frozen"] as const;
export const SO_SHIPPABLE = ["Confirmed", "Partially shipped"] as const;
export const SHIPMENT_STATUSES = ["Picking", "Picked", "Checked", "Packed", "Shipped", "Cancelled"] as const;
export const CUSTOMER_QA = ["Qualified", "Not qualified", "Suspended"] as const;

/** FRM/OPS/019 questions (wording as printed), per section. Keys are stored with the answers. */
export const S1 = [
  { k: "order", q: "Client order/Shipment request available?" },
  { k: "docs", q: "Refer to client specific documents." },
  { k: "trd", q: "Temperature recording device (TRD) required, State Qty. Required:" },
] as const;
export const S2 = [
  { k: "protocol", q: "Verify protocol number against pick list." },
  { k: "lot", q: "Verify Component /Received lot number against pick list." },
  { k: "seal", q: "Verify Tamper seal/Tags present/Intact pack." },
  { k: "kit", q: "Verify Kit number and expiry against client order/picklist" },
] as const;
export const S3 = [
  { k: "instructions", q: "Client-specific instructions followed?" },
  { k: "lot_expiry", q: "Does the lot and expiry date meet the client's requirements?" },
  { k: "kit_ref", q: "Does the Kit number or Reference number meet the client's requirements?" },
  { k: "seal", q: "Verify tamper seals/tags are present/intact on the pack." },
  { k: "description", q: "Verify description of item against client order." },
] as const;
export const S4 = [
  { k: "packing_list", q: "Verify description and Quantity of items as per packing list" },
  { k: "gel", q: "Verify Cool pack/Gel pack conditioning" },
  { k: "material", q: "Sufficient packing material filled up during packing" },
  { k: "trd", q: "TRD Details (if applicable): TRD Sr. number" },
  { k: "trd_on", q: "Is TRD switched on?" },
  { k: "labels", q: "Applied label for Address, Storage condition and other relevant stickers matches with customer order/requirement." },
  { k: "waybill", q: "Is the waybill number matching with the pre-alert for pick up? Check email communication. If not, obtain pre-approval from customer (bill to)" },
  { k: "dscsa", q: "DSCSA / EPCIS data transfer completed (Applicable for shipment within United States)" },
] as const;

export type SalesOrder = {
  id: string; number: string | null; status: string; order_date: string | null; customer_po: string | null; currency: string | null;
  bill_to: string | null; ship_to: string | null; expected_ship_date: string | null; notes: string | null; erp_number: string | null;
  account_id: string | null; account_name: string | null; contact_name: string | null; qa_status: string | null;
};
const SO_SELECT = `SELECT so.id, so.number, so.status, so.order_date, so.customer_po, so.currency, so.bill_to, so.ship_to, so.expected_ship_date, so.notes,
    so.erp_number, so.account_id, a.name AS account_name, TRIM(COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'')) AS contact_name, ec.qa_status
  FROM sales_orders so LEFT JOIN accounts a ON a.id = so.account_id LEFT JOIN contacts c ON c.id = so.contact_id
  LEFT JOIN erp_customers ec ON ec.account_id = so.account_id`;

export const getSo = (id: string) => get<SalesOrder>(`${SO_SELECT} WHERE so.id = ?`, id) ?? null;

export function openSos() {
  return all<SalesOrder & { lines: number }>(
    `${SO_SELECT.replace("SELECT ", "SELECT (SELECT COUNT(*) FROM sales_order_items i WHERE i.sales_order_id = so.id) AS lines, ")}
      WHERE so.deactivated_at IS NULL AND so.status IN (${SO_SHIPPABLE.map(() => "?").join(",")})
      ORDER BY so.expected_ship_date IS NULL, so.expected_ship_date, so.number`, ...SO_SHIPPABLE);
}

export type SoLine = {
  id: string; product_id: string | null; description: string | null; product_name: string | null; material_id_type: string | null; material_id: string | null;
  uom: string | null; pack_size: string | null; lot_number: string | null; quantity: number; shipped: number; in_progress: number;
};
/** SO lines with quantity already shipped and quantity in open shipments (ERP picks). */
export function getSoLines(soId: string): SoLine[] {
  return all<SoLine>(
    `SELECT l.id, l.product_id, l.description, p.name AS product_name, l.material_id_type, l.material_id, l.uom, l.pack_size, l.lot_number, l.quantity,
            COALESCE((SELECT SUM(qty) FROM erp_picks WHERE so_item_id = l.id AND status = 'Issued'), 0) AS shipped,
            COALESCE((SELECT SUM(qty) FROM erp_picks WHERE so_item_id = l.id AND status IN ('Reserved','Picked')), 0) AS in_progress
       FROM sales_order_items l LEFT JOIN products p ON p.id = l.product_id
      WHERE l.sales_order_id = ? ORDER BY l.position, l.rowid`, soId);
}

/** Released stock free to pick for a product, in FEFO order (earliest expiry first, then oldest receipt). Expired lots never. */
export function fefoStock(productId: string, warehouseId: string, lot?: string | null) {
  return all<{ id: string; lot_id: string | null; lot: string | null; expiry: string | null; location_id: string; location_code: string; free: number }>(
    `SELECT s.id, s.lot_id, lt.lot, lt.expiry, s.location_id, l.code AS location_code,
            s.qty - COALESCE((SELECT SUM(qty) FROM erp_picks p WHERE p.stock_id = s.id AND p.status IN ('Reserved','Picked')), 0) AS free
       FROM erp_stock s JOIN erp_locations l ON l.id = s.location_id LEFT JOIN erp_lots lt ON lt.id = s.lot_id
      WHERE s.product_id = ? AND s.status = 'Released' AND l.warehouse_id = ?
        AND (lt.expiry IS NULL OR lt.expiry > date('now')) AND (? IS NULL OR lt.lot = ?)
      ORDER BY lt.expiry IS NULL, lt.expiry, s.received_at, l.code`, productId, warehouseId, lot ?? null, lot ?? null,
  ).filter((r) => r.free > 0);
}

export type Shipment = {
  id: string; number: string; so_id: string; warehouse_id: string; status: string; temp_class: string | null; requestor: string | null; request_date: string | null;
  client_docs: string | null; trd_required: number; trd_qty: number | null; s2: string | null; s3: string | null; s4: string | null;
  trd_serial: string | null; trd_on_at: string | null; carrier: string | null; waybill: string | null; invoice_no: string | null; notes: string | null; qa_note: string | null;
  created_by: string; created_at: string; picked_by: string | null; picked_at: string | null; checked_by: string | null; checked_at: string | null;
  packed_by: string | null; packed_at: string | null; shipped_by: string | null; shipped_at: string | null;
  warehouse_code: string; warehouse_name: string; warehouse_address: string | null;
};
export const getShipment = (id: string) =>
  get<Shipment>(`SELECT sh.*, w.code AS warehouse_code, w.name AS warehouse_name, w.address AS warehouse_address
                   FROM erp_shipments sh JOIN erp_warehouses w ON w.id = sh.warehouse_id WHERE sh.id = ?`, id) ?? null;

export type PickView = {
  id: string; so_item_id: string; product_id: string; product_name: string; material_id_type: string | null; material_id: string | null; uom: string | null;
  pack_size: string | null; manufacturer: string | null; gtin: string | null; serial_controlled: number; stock_id: string | null;
  lot: string | null; expiry: string | null; mfg_date: string | null; location_code: string; qty: number; scanned_qty: number; status: string;
};
export const getPicks = (shipmentId: string) =>
  all<PickView>(
    `SELECT pk.id, pk.so_item_id, pk.product_id, p.name AS product_name, p.material_id_type, p.material_id, p.uom, p.pack_size, p.manufacturer,
            i.gtin, COALESCE(i.serial_controlled, 0) AS serial_controlled, pk.stock_id, lt.lot, lt.expiry, lt.mfg_date, l.code AS location_code,
            pk.qty, pk.scanned_qty, pk.status
       FROM erp_picks pk JOIN products p ON p.id = pk.product_id LEFT JOIN erp_items i ON i.product_id = pk.product_id
       LEFT JOIN erp_lots lt ON lt.id = pk.lot_id JOIN erp_locations l ON l.id = pk.location_id
      WHERE pk.shipment_id = ? ORDER BY l.code, p.name`, shipmentId);

export function listShipments(statuses: readonly string[], limit = 100) {
  return all<{ id: string; number: string; status: string; created_at: string; shipped_at: string | null; so_number: string | null; customer: string | null; qty: number }>(
    `SELECT sh.id, sh.number, sh.status, sh.created_at, sh.shipped_at, so.number AS so_number, a.name AS customer,
            COALESCE((SELECT SUM(qty) FROM erp_picks p WHERE p.shipment_id = sh.id), 0) AS qty
       FROM erp_shipments sh LEFT JOIN sales_orders so ON so.id = sh.so_id LEFT JOIN accounts a ON a.id = so.account_id
      WHERE sh.status IN (${statuses.map(() => "?").join(",")}) ORDER BY sh.created_at DESC LIMIT ?`, ...statuses, limit);
}

export const parseAnswers = (s: string | null): Record<string, string> => { try { return s ? JSON.parse(s) : {}; } catch { return {}; } };

/** FRM/OPS/019 temperature class from the item zones on the shipment. */
export function tempClassFor(zones: (string | null)[]): (typeof TEMP_CLASSES)[number] {
  if (zones.some((z) => z && /frozen/i.test(z))) return "Frozen";
  if (zones.some((z) => z && /2–8|refrig|cool/i.test(z))) return "Cold";
  return "Ambient";
}
