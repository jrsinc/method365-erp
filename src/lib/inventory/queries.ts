import "server-only";
import { all, get } from "../db";

export type StockView = {
  id: string; product_id: string; product_name: string; material_id_type: string | null; material_id: string | null; uom: string | null;
  lot_id: string | null; lot: string | null; expiry: string | null; location_id: string; location_code: string; location_kind: string; zone: string;
  warehouse_id: string; warehouse_code: string; status: string; qty: number; unit_cost: number | null; currency: string | null; received_at: string;
  receipt_id: string | null; receipt_number: string | null; gtin: string | null;
};

const BASE = `SELECT s.id, s.product_id, p.name AS product_name, p.material_id_type, p.material_id, p.uom, s.lot_id, lt.lot, lt.expiry,
    s.location_id, l.code AS location_code, l.kind AS location_kind, l.zone, w.id AS warehouse_id, w.code AS warehouse_code,
    s.status, s.qty, s.unit_cost, s.currency, s.received_at, r.id AS receipt_id, r.number AS receipt_number, i.gtin
  FROM erp_stock s JOIN products p ON p.id = s.product_id LEFT JOIN erp_lots lt ON lt.id = s.lot_id
  JOIN erp_locations l ON l.id = s.location_id JOIN erp_warehouses w ON w.id = l.warehouse_id
  LEFT JOIN erp_items i ON i.product_id = s.product_id
  LEFT JOIN erp_receipt_lines rl ON rl.id = s.receipt_line_id LEFT JOIN erp_receipts r ON r.id = rl.receipt_id`;

export function searchStock(f: { q?: string; status?: string; warehouse?: string; productId?: string }) {
  const q = (f.q ?? "").trim();
  const like = `%${q}%`;
  return all<StockView>(
    `${BASE} WHERE (? = '' OR p.name LIKE ? OR lt.lot = ? OR l.code = ? OR i.gtin = ? OR p.material_id LIKE ? OR r.number = ?)
       AND (? = '' OR s.status = ?) AND (? = '' OR w.id = ?) AND (? = '' OR s.product_id = ?)
     ORDER BY p.name, lt.expiry IS NULL, lt.expiry, l.code LIMIT 1000`,
    q, like, q, q.toUpperCase(), q, like, q.toUpperCase(), f.status ?? "", f.status ?? "", f.warehouse ?? "", f.warehouse ?? "", f.productId ?? "", f.productId ?? "",
  );
}

export const getStockView = (id: string) => get<StockView>(`${BASE} WHERE s.id = ?`, id) ?? null;

export type MovementView = {
  id: string; created_at: string; type: string; qty: number; from_status: string | null; to_status: string | null; from_code: string | null; to_code: string | null;
  ref_type: string | null; ref_id: string | null; ref_number: string | null; reason: string | null; user_name: string | null; product_name: string; lot: string | null; unit_cost: number | null;
};
export function movements(f: { productId?: string; lotId?: string | null; from?: string; to?: string; limit?: number }) {
  return all<MovementView>(
    `SELECT m.id, m.created_at, m.type, m.qty, m.from_status, m.to_status, lf.code AS from_code, lt2.code AS to_code, m.ref_type, m.ref_id, m.ref_number, m.reason,
            u.name AS user_name, p.name AS product_name, lt.lot, m.unit_cost
       FROM erp_movements m JOIN products p ON p.id = m.product_id LEFT JOIN erp_lots lt ON lt.id = m.lot_id
       LEFT JOIN erp_locations lf ON lf.id = m.from_location_id LEFT JOIN erp_locations lt2 ON lt2.id = m.to_location_id
       LEFT JOIN users u ON u.id = m.user_id
      WHERE (? = '' OR m.product_id = ?) AND (? IS NULL OR m.lot_id = ?) AND (? = '' OR m.created_at >= ?) AND (? = '' OR m.created_at < date(?, '+1 day'))
      ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`,
    f.productId ?? "", f.productId ?? "", f.lotId ?? null, f.lotId ?? null, f.from ?? "", f.from ?? "", f.to ?? "", f.to ?? "", f.limit ?? 500,
  );
}

export const MOVE_LABEL: Record<string, string> = {
  receive: "Received", move: "Moved", adjust: "Adjusted", qa_release: "QA released", qa_reject: "QA rejected", qa_hold: "Put on hold", ship: "Shipped",
};
