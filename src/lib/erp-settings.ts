import "server-only";
import { all, get, run } from "./db";

export type ErpSettings = { adjust_approval_limit: number; default_min_shelf_life_days: number };
const DEFAULTS: ErpSettings = { adjust_approval_limit: 500, default_min_shelf_life_days: 180 };

export function getErpSettings(): ErpSettings {
  const s = { ...DEFAULTS };
  for (const r of all<{ key: string; value: string }>("SELECT key, value FROM erp_settings")) {
    if (r.key in s) {
      const n = Number(r.value);
      if (Number.isFinite(n)) (s as Record<string, number>)[r.key] = n;
    }
  }
  return s;
}

export function setErpSetting(key: keyof ErpSettings, value: number) {
  run("INSERT INTO erp_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, String(value));
}

/** Next document number, e.g. GRN-2026-00001. Call inside tx(). */
export function nextNumber(entity: "receipt" | "adjustment" | "shipment" | "return" | "disposition" | "supplier_return" | "credit_note"): string {
  const r = get<{ prefix: string; next_number: number; padding: number }>("SELECT prefix, next_number, padding FROM erp_numbering WHERE entity = ?", entity);
  if (!r) throw new Error(`No numbering for ${entity}`);
  run("UPDATE erp_numbering SET next_number = next_number + 1 WHERE entity = ?", entity);
  return `${r.prefix}${new Date().getUTCFullYear()}-${String(r.next_number).padStart(r.padding, "0")}`;
}
