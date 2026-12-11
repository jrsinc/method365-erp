// Reusable validated shippers (SOP OPS-034, register FRM/OPS/050).
import "server-only";
import { all, get } from "./db";

export const SHIPPER_STATUSES = ["Ready", "Dispatched", "Quarantine", "Rejected"] as const;
export const SHIPPER_CSS: Record<string, string> = {
  Ready: "bg-accent-soft text-accent", Dispatched: "bg-surface-2 text-ink-2", Quarantine: "bg-warn-soft text-warn", Rejected: "bg-danger-soft text-danger",
};
export const SHIPPER_LABEL: Record<string, string> = {
  Ready: "Ready to use", Dispatched: "Out with a shipment", Quarantine: "Back: clean and inspect", Rejected: "Rejected (not reusable)",
};

export type Shipper = { id: string; code: string; model: string | null; status: string; uses: number; notes: string | null };
export type Cycle = {
  id: string; shipper_id: string; code: string; out_date: string; out_ok: number; shipment_ref: string | null; shipment_id: string | null;
  out_by: string; out_at: string; in_date: string | null; in_ok: number | null; in_by: string | null; cleaned: number | null; inspected: number | null;
  defects: number | null; decision: string | null; remarks: string | null; done_by: string | null; done_at: string | null;
};

export const listShippers = () => all<Shipper>("SELECT id, code, model, status, uses, notes FROM erp_shippers ORDER BY code");
export const getShipper = (id: string) => get<Shipper>("SELECT id, code, model, status, uses, notes FROM erp_shippers WHERE id = ?", id) ?? null;
/** The cycle a dispatched or quarantined shipper is in. */
export const openCycle = (shipperId: string) =>
  get<Cycle>("SELECT c.*, s.code FROM erp_shipper_cycles c JOIN erp_shippers s ON s.id = c.shipper_id WHERE c.shipper_id = ? AND c.decision IS NULL ORDER BY c.out_at DESC LIMIT 1", shipperId) ?? null;
export const listCycles = (from: string, to: string) =>
  all<Cycle>(`SELECT c.*, s.code FROM erp_shipper_cycles c JOIN erp_shippers s ON s.id = c.shipper_id
               WHERE c.out_date BETWEEN ? AND ? ORDER BY c.out_date, s.code`, from, to);

/** Date n days ago, YYYY-MM-DD (UTC). */
export const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
