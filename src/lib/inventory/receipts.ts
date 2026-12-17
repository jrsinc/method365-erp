import "server-only";
import { all, get } from "../db";
import type { Signature } from "../esign";

export type Receipt = {
  id: string; number: string | null; status: string; warehouse_id: string; po_id: string | null; supplier_id: string | null;
  receipt_date: string; shipper: string | null; carrier: string | null; awb: string | null; seal_no: string | null;
  logger: string | null; logger_result: string | null; vehicle_ok: string | null; vehicle_note: string | null; stock_type: string;
  address_ok: number | null; asl_ok: number | null; coa_attached: number | null; t3_attached: number | null; po_on_dn: number | null; damage: number | null;
  kit_range: string | null; seq_range: string | null; remarks: string | null;
  logger_no: string | null; epcis_received: number | null; box_count: number | null; box_note: string | null; box_checked_by: string | null; box_checked_at: string | null; notify_to: string | null;
  dedusted: number | null; damage_on_awb: number | null; dn_matches: number | null; logger_excursion: number | null; discrepancy_note: string | null; qa_told: string | null;
  wizard_done: string | null; product_types: number | null;
  created_by: string; created_at: string; received_by: string | null; received_at: string | null; qa_by: string | null; qa_at: string | null; qa_note: string | null;
  warehouse_code: string; warehouse_name: string; warehouse_address: string | null;
  po_number: string | null; supplier_ref: string | null; supplier_name: string | null; supplier_status: string | null;
  supplier_city: string | null; supplier_country: string | null;
};

export type ReceiptLine = {
  id: string; receipt_id: string; po_item_id: string | null; product_id: string; lot_id: string | null; qty: number; unit_cost: number | null;
  currency: string | null; location_id: string | null; serials: string | null; decision: string | null; reject_action: string | null; replacement: number | null; returned_by: string | null; returned_at: string | null; return_ref: string | null; damaged: number | null; damage_note: string | null; supplier_return_id: string | null;
  product_name: string; material_id_type: string | null; material_id: string | null; manufacturer: string | null; uom: string | null;
  weight_g: number | null; length_cm: number | null; width_cm: number | null; height_cm: number | null; temp_requirement: string | null;
  lot: string | null; expiry: string | null; mfg_date: string | null; location_code: string | null; zone: string | null; country_of_origin: string | null;
  gtin: string | null;
};

export function getReceipt(id: string): Receipt | null {
  return get<Receipt>(
    `SELECT r.*, w.code AS warehouse_code, w.name AS warehouse_name, w.address AS warehouse_address,
            po.number AS po_number, po.supplier_ref, s.name AS supplier_name, s.status AS supplier_status, s.city AS supplier_city, s.country AS supplier_country
       FROM erp_receipts r JOIN erp_warehouses w ON w.id = r.warehouse_id
       LEFT JOIN purchase_orders po ON po.id = r.po_id LEFT JOIN suppliers s ON s.id = r.supplier_id
      WHERE r.id = ?`,
    id,
  ) ?? null;
}

export function getReceiptLines(receiptId: string): ReceiptLine[] {
  return all<ReceiptLine>(
    `SELECT rl.*, p.name AS product_name, p.material_id_type, p.material_id, p.manufacturer, p.uom, p.weight_g, p.length_cm, p.width_cm, p.height_cm,
            p.temp_requirement, lt.lot, lt.expiry, lt.mfg_date, l.code AS location_code, COALESCE(i.zone, '') AS zone, i.country_of_origin, i.gtin
       FROM erp_receipt_lines rl JOIN products p ON p.id = rl.product_id
       LEFT JOIN erp_lots lt ON lt.id = rl.lot_id LEFT JOIN erp_locations l ON l.id = rl.location_id
       LEFT JOIN erp_items i ON i.product_id = rl.product_id
      WHERE rl.receipt_id = ? ORDER BY rl.created_at, rl.rowid`,
    receiptId,
  );
}

export const getSignatures = (entity: string, id: string) =>
  all<Signature>("SELECT user_id, user_name, meaning, signed_at, note FROM erp_signatures WHERE entity = ? AND entity_id = ? ORDER BY signed_at, rowid", entity, id);

export function listReceipts(statuses: string[], limit = 100) {
  return all<{ id: string; number: string | null; status: string; receipt_date: string; po_number: string | null; supplier_name: string | null; lines: number; qty: number; created_by_name: string | null }>(
    `SELECT r.id, r.number, r.status, r.receipt_date, po.number AS po_number, s.name AS supplier_name,
            (SELECT COUNT(*) FROM erp_receipt_lines rl WHERE rl.receipt_id = r.id) AS lines,
            (SELECT COALESCE(SUM(qty),0) FROM erp_receipt_lines rl WHERE rl.receipt_id = r.id) AS qty,
            u.name AS created_by_name
       FROM erp_receipts r LEFT JOIN purchase_orders po ON po.id = r.po_id LEFT JOIN suppliers s ON s.id = r.supplier_id
       LEFT JOIN users u ON u.id = r.created_by
      WHERE r.status IN (${statuses.map(() => "?").join(",")}) ORDER BY r.created_at DESC LIMIT ?`,
    ...statuses, limit,
  );
}
