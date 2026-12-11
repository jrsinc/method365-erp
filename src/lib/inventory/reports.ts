import "server-only";
import { all } from "../db";

import { MOVE_LABEL, movements } from "./queries";

export type Report = { title: string; hint: string; columns: string[]; rows: (string | number | null)[][]; totals?: (string | number | null)[] };
export const REPORTS = {
  onhand: "Stock on hand",
  low: "Low stock / reorder",
  expiry: "Expiring",
  value: "Stock value (FIFO)",
  moves: "Movement history",
} as const;
export type ReportKey = keyof typeof REPORTS;

const r2 = (n: number | null) => (n == null ? null : Math.round(n * 100) / 100);

export function runReport(key: ReportKey, p: { days?: number; from?: string; to?: string }): Report {
  switch (key) {
    case "onhand": {
      const rows = all<{ name: string; material: string | null; released: number; quarantine: number; hold: number; rejected: number; total: number }>(
        `SELECT p.name, p.material_id AS material,
                SUM(CASE WHEN s.status = 'Released' THEN s.qty ELSE 0 END) released,
                SUM(CASE WHEN s.status = 'Quarantine' THEN s.qty ELSE 0 END) quarantine,
                SUM(CASE WHEN s.status = 'Hold' THEN s.qty ELSE 0 END) hold,
                SUM(CASE WHEN s.status IN ('Rejected','Damaged','Expired','Returned') THEN s.qty ELSE 0 END) rejected,
                SUM(s.qty) total
           FROM erp_stock s JOIN products p ON p.id = s.product_id GROUP BY s.product_id ORDER BY p.name`);
      return {
        title: REPORTS.onhand, hint: "All warehouses. Only Released stock can be shipped.",
        columns: ["Product", "NDC / MA #", "Released", "Quarantine", "Hold", "Rejected / damaged / expired / returned", "Total"],
        rows: rows.map((r) => [r.name, r.material, r.released, r.quarantine, r.hold, r.rejected, r.total]),
      };
    }
    case "low": {
      const rows = all<{ name: string; released: number; reorder_point: number; reorder_qty: number | null; supplier: string | null }>(
        `SELECT p.name, COALESCE((SELECT SUM(qty) FROM erp_stock s WHERE s.product_id = i.product_id AND s.status = 'Released'), 0) released,
                i.reorder_point, i.reorder_qty, sp.name AS supplier
           FROM erp_items i JOIN products p ON p.id = i.product_id LEFT JOIN suppliers sp ON sp.id = i.preferred_supplier_id
          WHERE i.reorder_point IS NOT NULL ORDER BY p.name`).filter((r) => r.released <= r.reorder_point);
      return {
        title: REPORTS.low, hint: "Items whose released stock is at or below their reorder point (set on Items).",
        columns: ["Product", "Released", "Reorder point", "Suggested order", "Preferred supplier"],
        rows: rows.map((r) => [r.name, r.released, r.reorder_point, r.reorder_qty ?? Math.max(r.reorder_point * 2 - r.released, 0), r.supplier]),
      };
    }
    case "expiry": {
      const days = p.days ?? 90;
      const rows = all<{ name: string; lot: string | null; expiry: string; days_left: number; wh: string; bin: string; status: string; qty: number }>(
        `SELECT p.name, lt.lot, lt.expiry, CAST(julianday(lt.expiry) - julianday(date('now')) AS INTEGER) days_left, w.code wh, l.code bin, s.status, s.qty
           FROM erp_stock s JOIN products p ON p.id = s.product_id JOIN erp_lots lt ON lt.id = s.lot_id
           JOIN erp_locations l ON l.id = s.location_id JOIN erp_warehouses w ON w.id = l.warehouse_id
          WHERE lt.expiry IS NOT NULL AND lt.expiry <= date('now', '+' || ? || ' days') ORDER BY lt.expiry, p.name`, days);
      return {
        title: `${REPORTS.expiry} within ${days} days`, hint: "Includes stock already expired (negative days). SOP: tell the client one month before expiry.",
        columns: ["Product", "Lot", "Expiry", "Days left", "Warehouse", "Bin", "Status", "Qty"],
        rows: rows.map((r) => [r.name, r.lot, r.expiry, r.days_left, r.wh, r.bin, r.status, r.qty]),
      };
    }
    case "value": {
      // Each stock row is a cost layer from one receipt, so the value is the FIFO value.
      const rows = all<{ name: string; currency: string | null; qty: number; value: number | null; no_cost: number; oldest: string }>(
        `SELECT p.name, s.currency, SUM(s.qty) qty, SUM(s.qty * s.unit_cost) value, SUM(CASE WHEN s.unit_cost IS NULL THEN s.qty ELSE 0 END) no_cost, MIN(s.received_at) oldest
           FROM erp_stock s JOIN products p ON p.id = s.product_id WHERE s.status NOT IN ('Rejected','Damaged','Expired','Returned')
          GROUP BY s.product_id, s.currency ORDER BY p.name`);
      const byCur = new Map<string, number>();
      for (const r of rows) byCur.set(r.currency ?? "—", (byCur.get(r.currency ?? "—") ?? 0) + (r.value ?? 0));
      return {
        title: REPORTS.value, hint: "Released, quarantine and hold stock at the cost of each receipt (PO price). Rejected, damaged and expired stock is excluded.",
        columns: ["Product", "Currency", "Qty", "Value", "Qty with no cost", "Oldest receipt"],
        rows: rows.map((r) => [r.name, r.currency, r.qty, r2(r.value), r.no_cost, r.oldest.slice(0, 10)]),
        totals: ["Total", [...byCur].map(([c, v]) => `${c} ${r2(v)}`).join(" · "), null, null, null, null],
      };
    }
    case "moves": {
      const rows = movements({ from: p.from, to: p.to, limit: 5000 });
      return {
        title: REPORTS.moves, hint: "Every stock movement (ledger). Filter by date.",
        columns: ["When (UTC)", "What", "Product", "Lot", "Qty", "From", "To", "Reference", "Reason", "By"],
        rows: rows.map((m) => [m.created_at, MOVE_LABEL[m.type] ?? m.type, m.product_name, m.lot, m.qty, [m.from_code, m.from_status].filter(Boolean).join(" "), [m.to_code, m.to_status].filter(Boolean).join(" "), m.ref_number, m.reason, m.user_name]),
      };
    }
  }
}

export function toCsv(r: Report) {
  const esc = (v: unknown) => {
    const s = v == null ? "" : String(v);
    // Guard against spreadsheet formula injection.
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [r.columns, ...r.rows, ...(r.totals ? [r.totals] : [])].map((row) => row.map(esc).join(",")).join("\r\n");
}

