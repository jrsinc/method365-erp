import "server-only";
import { all, get } from "../db";
import { DISPOSABLE_STATUSES } from "./constants";

/** Disposition and destruction (SOP OPS-012; FRM/OPS/047, FRM/OPS/009). */

export type DispositionRec = {
  id: string; number: string; status: string; warehouse_id: string; account_id: string | null; return_id: string | null;
  client_name: string | null; protocol: string | null; notes: string | null;
  customer_rep: string | null; approval_date: string | null; approval_ref: string | null;
  prepared_by: string | null; prepared_at: string | null; verified_by: string | null; verified_at: string | null;
  picked_by: string | null; picked_at: string | null; ops_checked_by: string | null; ops_checked_at: string | null; qa_by: string | null; qa_at: string | null;
  vendor_id: string | null; legal_ref: string | null; dispatch_date: string | null; dispatch_ref: string | null; dispatched_by: string | null; dispatched_at: string | null;
  cert_no: string | null; cert_date: string | null; remarks: string | null; cert_reviewed_by: string | null; cert_reviewed_at: string | null;
  cert_qa_by: string | null; cert_qa_at: string | null; cod_sent_date: string | null; cod_sent_ref: string | null;
  returned_date: string | null; returned_carrier: string | null; returned_waybill: string | null; returned_by: string | null; returned_at: string | null;
  created_by: string; created_at: string; closed_at: string | null; cancelled_by: string | null; cancelled_at: string | null; cancel_reason: string | null;
  warehouse_code: string; warehouse_name: string; warehouse_address: string | null;
  return_number: string | null; vendor_name: string | null; vendor_status: string | null;
};

export type DispositionLine = {
  id: string; disposition_id: string; stock_id: string; product_id: string; lot_id: string | null; location_id: string; status_from: string;
  qty: number; return_line_id: string | null; decision: string | null; done_at: string | null;
  product_name: string; material_id: string | null; lot: string | null; expiry: string | null; kit: string | null; location_code: string;
  stock_qty: number | null; stock_status: string | null;
};

export const DISPOSITION_OPEN = ["Draft", "Prepared", "Approved"] as const;

export function getDisposition(id: string): DispositionRec | null {
  return get<DispositionRec>(
    `SELECT d.*, w.code AS warehouse_code, w.name AS warehouse_name, w.address AS warehouse_address, r.number AS return_number,
            s.name AS vendor_name, s.status AS vendor_status
       FROM erp_dispositions d JOIN erp_warehouses w ON w.id = d.warehouse_id
       LEFT JOIN erp_returns r ON r.id = d.return_id LEFT JOIN suppliers s ON s.id = d.vendor_id
      WHERE d.id = ?`, id) ?? null;
}

export function getDispositionLines(id: string): DispositionLine[] {
  return all<DispositionLine>(
    `SELECT l.*, p.name AS product_name, p.material_id, lt.lot, lt.expiry, rl.kit, loc.code AS location_code, s.qty AS stock_qty, s.status AS stock_status
       FROM erp_disposition_lines l JOIN products p ON p.id = l.product_id LEFT JOIN erp_lots lt ON lt.id = l.lot_id
       LEFT JOIN erp_return_lines rl ON rl.id = l.return_line_id JOIN erp_locations loc ON loc.id = l.location_id
       LEFT JOIN erp_stock s ON s.id = l.stock_id
      WHERE l.disposition_id = ? ORDER BY p.name, lt.lot, rl.kit, l.created_at`, id);
}

export function listDispositions(statuses: readonly string[], limit = 200) {
  return all<{ id: string; number: string; status: string; client_name: string | null; protocol: string | null; created_at: string; return_number: string | null;
    lines: number; qty: number; destroy: number; store: number; ret: number; picked_at: string | null; ops_checked_at: string | null; qa_at: string | null; cert_qa_at: string | null; dispatched_at: string | null; cert_reviewed_at: string | null }>(
    `SELECT d.id, d.number, d.status, d.client_name, d.protocol, d.created_at, r.number AS return_number, d.picked_at, d.ops_checked_at, d.qa_at, d.dispatched_at, d.cert_reviewed_at, d.cert_qa_at,
            COUNT(l.id) AS lines, COALESCE(SUM(l.qty), 0) AS qty,
            SUM(l.decision = 'Destroy') AS destroy, SUM(l.decision = 'Store') AS store, SUM(l.decision = 'Return') AS ret
       FROM erp_dispositions d LEFT JOIN erp_returns r ON r.id = d.return_id LEFT JOIN erp_disposition_lines l ON l.disposition_id = d.id
      WHERE d.status IN (${statuses.map(() => "?").join(",")})
      GROUP BY d.id ORDER BY d.created_at DESC LIMIT ?`, ...statuses, limit);
}

/** Stock that can go on a disposition: in a red bin, not reserved, not already on an open disposition. */
export function disposableStock(warehouseId: string, returnId?: string | null) {
  return all<{ id: string; product_id: string; product_name: string; material_id: string | null; lot_id: string | null; lot: string | null; expiry: string | null;
    kit: string | null; status: string; qty: number; location_id: string; location_code: string; return_line_id: string | null; return_number: string | null }>(
    `SELECT s.id, s.product_id, p.name AS product_name, p.material_id, s.lot_id, lt.lot, lt.expiry, rl.kit, s.status, s.qty, s.location_id, loc.code AS location_code,
            s.return_line_id, r.number AS return_number
       FROM erp_stock s JOIN products p ON p.id = s.product_id LEFT JOIN erp_lots lt ON lt.id = s.lot_id
       JOIN erp_locations loc ON loc.id = s.location_id
       LEFT JOIN erp_return_lines rl ON rl.id = s.return_line_id LEFT JOIN erp_returns r ON r.id = rl.return_id
      WHERE loc.warehouse_id = ? AND s.status IN (${DISPOSABLE_STATUSES.map(() => "?").join(",")})
        AND (? IS NULL OR rl.return_id = ?)
        AND NOT EXISTS (SELECT 1 FROM erp_picks pk WHERE pk.stock_id = s.id AND pk.status IN ('Reserved','Picked'))
        AND NOT EXISTS (SELECT 1 FROM erp_disposition_lines dl JOIN erp_dispositions d ON d.id = dl.disposition_id
                         WHERE dl.stock_id = s.id AND d.status NOT IN ('Closed','Cancelled'))
      ORDER BY p.name, lt.lot, rl.kit, loc.code`, warehouseId, ...DISPOSABLE_STATUSES, returnId ?? null, returnId ?? null);
}

/** Dispositions made from a return (shown on the return). */
export const dispositionsOfReturn = (returnId: string) =>
  all<{ id: string; number: string; status: string }>("SELECT id, number, status FROM erp_dispositions WHERE return_id = ? ORDER BY created_at", returnId);
