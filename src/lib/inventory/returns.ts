import "server-only";
import { all, get } from "../db";

/** Returns from sites and clients (SOP OPS-010 / OPS-011). */

export type Return = {
  id: string; number: string; status: string; warehouse_id: string; account_id: string | null; shipment_id: string | null;
  client_name: string | null; protocol: string | null; sponsor: string | null; site_id: string | null; site_name: string | null;
  pi_name: string | null; pharmacist: string | null; site_address: string | null; contact_person: string | null; contact_details: string | null;
  email: string | null; phone: string | null; purpose: string | null; purpose_other: string | null; material_type: string | null;
  storage_temp: string | null; shippers: number | null; handling: string | null; ship_date: string | null; waybill: string | null;
  carrier: string | null; notify_to: string | null;
  delivery_date: string | null; shippers_received: number | null; logger: string | null; logger_no: string | null; logger_temp: string | null;
  excursion: number | null; excursion_details: string | null; condition_ok: number | null; spillage: number | null; client_approval: string | null;
  arrived_by: string | null; arrived_at: string | null; recon_due: string | null; recon_remarks: string | null; client_informed: number | null;
  received_by: string | null; received_at: string | null; qa_by: string | null; qa_at: string | null; qa_note: string | null;
  disposition_asked_by: string | null; disposition_asked_at: string | null; disposition_ref: string | null; qa_told: string | null;
  created_by: string; created_at: string; cancelled_by: string | null; cancelled_at: string | null; cancel_reason: string | null;
  warehouse_code: string; warehouse_name: string; warehouse_address: string | null;
  account_name: string | null; shipment_number: string | null;
};

export type ReturnLine = {
  id: string; return_id: string; kind: "expected" | "received"; product_id: string; lot: string | null; expiry: string | null; kit: string | null;
  qty: number; use_state: string | null; sealed: number | null; damaged: number | null; contaminated: number | null; remark: string | null;
  location_id: string | null; lot_id: string | null; created_at: string;
  product_name: string; material_id_type: string | null; material_id: string | null; location_code: string | null;
};

/** Returns that are still being worked on, and the 7-working-day reconciliation clock (OPS-011 5.5). */
export const RETURN_OPEN = ["Notified", "Receiving", "Awaiting QA", "Awaiting disposition"] as const;

export function getReturn(id: string): Return | null {
  return get<Return>(
    `SELECT r.*, w.code AS warehouse_code, w.name AS warehouse_name, w.address AS warehouse_address, a.name AS account_name, sh.number AS shipment_number
       FROM erp_returns r JOIN erp_warehouses w ON w.id = r.warehouse_id
       LEFT JOIN accounts a ON a.id = r.account_id LEFT JOIN erp_shipments sh ON sh.id = r.shipment_id
      WHERE r.id = ?`, id) ?? null;
}

export function getReturnLines(id: string): ReturnLine[] {
  return all<ReturnLine>(
    `SELECT rl.*, p.name AS product_name, p.material_id_type, p.material_id, l.code AS location_code
       FROM erp_return_lines rl JOIN products p ON p.id = rl.product_id LEFT JOIN erp_locations l ON l.id = rl.location_id
      WHERE rl.return_id = ? ORDER BY rl.kind, rl.created_at, rl.rowid`, id);
}

export function listReturns(statuses: readonly string[], limit = 200) {
  return all<{ id: string; number: string; status: string; client_name: string | null; protocol: string | null; site_id: string | null; site_name: string | null;
               ship_date: string | null; delivery_date: string | null; recon_due: string | null; received_at: string | null; expected: number; received: number }>(
    `SELECT r.id, r.number, r.status, r.client_name, r.protocol, r.site_id, r.site_name, r.ship_date, r.delivery_date, r.recon_due, r.received_at,
            (SELECT COALESCE(SUM(qty),0) FROM erp_return_lines x WHERE x.return_id = r.id AND x.kind = 'expected') AS expected,
            (SELECT COALESCE(SUM(qty),0) FROM erp_return_lines x WHERE x.return_id = r.id AND x.kind = 'received') AS received
       FROM erp_returns r WHERE r.status IN (${statuses.map(() => "?").join(",")}) ORDER BY r.created_at DESC LIMIT ?`,
    ...statuses, limit);
}

export type ReconRow = {
  key: string; product_id: string; product_name: string; material_id: string | null; lot: string | null; expiry: string | null;
  kits: string[]; expected: number; received: number; missingKits: string[]; extraKits: string[]; notShipped: boolean; problems: string[];
};

const norm = (s: string | null) => (s ?? "").trim().toUpperCase();

/**
 * FRM/OPS/020: what the site said it returned (expected) against what was counted (received), per product + lot,
 * and per kit / ID where the site listed kits. With the original shipment linked, lots that weren't on it are flagged.
 */
export function reconcile(r: Pick<Return, "shipment_id">, lines: ReturnLine[]): { rows: ReconRow[]; discrepancies: string[]; damaged: string[] } {
  const map = new Map<string, ReconRow>();
  for (const l of lines) {
    const key = `${l.product_id}|${norm(l.lot)}`;
    const row = map.get(key) ?? {
      key, product_id: l.product_id, product_name: l.product_name, material_id: l.material_id, lot: l.lot, expiry: l.expiry,
      kits: [], expected: 0, received: 0, missingKits: [], extraKits: [], notShipped: false, problems: [],
    };
    if (l.kind === "expected") row.expected += l.qty; else row.received += l.qty;
    row.expiry ??= l.expiry;
    map.set(key, row);
  }
  const shipped = r.shipment_id ? new Set(all<{ product_id: string; lot: string | null }>(
    "SELECT p.product_id, lt.lot FROM erp_picks p LEFT JOIN erp_lots lt ON lt.id = p.lot_id WHERE p.shipment_id = ?", r.shipment_id)
    .map((x) => `${x.product_id}|${norm(x.lot)}`)) : null;
  const kitsOf = (row: ReconRow, kind: string) => lines.filter((l) => l.kind === kind && `${l.product_id}|${norm(l.lot)}` === row.key && l.kit).map((l) => norm(l.kit));
  for (const row of map.values()) {
    const exp = kitsOf(row, "expected"), got = kitsOf(row, "received");
    row.kits = [...new Set([...exp, ...got])];
    if (exp.length) {
      row.missingKits = exp.filter((k) => !got.includes(k));
      row.extraKits = got.filter((k) => !exp.includes(k));
    }
    row.notShipped = !!shipped && !shipped.has(row.key);
    if (row.expected !== row.received) row.problems.push(row.expected === 0 ? `not on the site's return form (${row.received} received)` : `site says ${row.expected}, counted ${row.received}`);
    if (row.missingKits.length) row.problems.push(`kit(s) missing: ${row.missingKits.join(", ")}`);
    if (row.extraKits.length) row.problems.push(`kit(s) not on the form: ${row.extraKits.join(", ")}`);
    if (row.notShipped) row.problems.push("this lot was not on the original shipment");
  }
  const rows = [...map.values()].sort((a, b) => a.product_name.localeCompare(b.product_name) || norm(a.lot).localeCompare(norm(b.lot)));
  const discrepancies = rows.flatMap((x) => x.problems.map((p) => `${x.product_name}${x.lot ? ` lot ${x.lot}` : ""}: ${p}`));
  const damaged = lines.filter((l) => l.kind === "received" && (l.damaged === 1 || l.contaminated === 1))
    .map((l) => `${l.product_name}${l.lot ? ` lot ${l.lot}` : ""}${l.kit ? ` kit ${l.kit}` : ""}: ${l.contaminated ? "contaminated" : "damaged / broken"}`);
  return { rows, discrepancies, damaged };
}
