// What a receipt's scan list can pick from: PO lines, or (receipt without PO) products from the CRM product master.
import "server-only";
import { all, get } from "../db";
import { getErpSettings } from "../erp-settings";
import { suggestLocations, itemZone } from "./stock";
import type { LineOption } from "@/app/(app)/receive/[id]/add-line";

export type SourceLine = { id: string; product_id: string | null; product_name: string | null; description: string | null; material_id: string | null; quantity: number; received: number; lot_number: string | null };

/** One pickable line, with the ERP item data (GTIN, linked codes, shelf life) and the suggested quarantine bins. */
export function lineOption(l: SourceLine & { product_id: string }, r: { id: string; po_id: string | null; warehouse_id: string }, inDraft = 0): LineOption {
  const settings = getErpSettings();
  const item = get<{ gtin: string | null; units_per_case: number | null; lot_controlled: number; serial_controlled: number; min_shelf_life_days: number | null }>(
    "SELECT gtin, units_per_case, lot_controlled, serial_controlled, min_shelf_life_days FROM erp_items WHERE product_id = ?", l.product_id);
  const zone = itemZone(l.product_id);
  const master = get<LineOption["master"]>(`SELECT p.manufacturer, i.country_of_origin AS country, p.weight_g, p.length_cm, p.width_cm, p.height_cm
    FROM products p LEFT JOIN erp_items i ON i.product_id = p.id WHERE p.id = ?`, l.product_id) ?? { manufacturer: null, country: null, weight_g: null, length_cm: null, width_cm: null, height_cm: null };
  return {
    id: l.id, product_id: l.product_id, name: l.product_name ?? l.description ?? "Product", material: l.material_id, gtin: item?.gtin ?? null,
    codes: all<{ code: string }>("SELECT code FROM erp_item_codes WHERE product_id = ?", l.product_id).map((c) => c.code),
    ndc: l.material_id, ordered: l.quantity, remaining: l.quantity - l.received - inDraft,
    units_per_case: item?.units_per_case ?? null, lot_controlled: item ? !!item.lot_controlled : true, serial_controlled: !!item?.serial_controlled,
    master: { ...master },
    min_shelf_life_days: item?.min_shelf_life_days ?? settings.default_min_shelf_life_days, po_lot: l.lot_number,
    ready: !zone ? "Set the storage zone on this item first (Items)." : !item ? "New item: the first scan sets its GTIN." : null,
    bins: suggestLocations(l.product_id, "Quarantine", r.warehouse_id, r.id).map((b) => ({ id: b.id, label: `${b.warehouse_code} / ${b.code} · ${b.zone}` })),
  };
}

/** A product from the master as a line of a receipt without PO ("p:<product id>", no quantity limit). */
export function productOption(productId: string, r: { id: string; po_id: string | null; warehouse_id: string }): LineOption | null {
  const p = get<{ id: string; name: string; material_id: string | null }>("SELECT id, name, material_id FROM products WHERE id = ? AND status IN ('Active', 'Pending Approval') AND deactivated_at IS NULL", productId);
  if (!p) return null;
  return lineOption({ id: `p:${p.id}`, product_id: p.id, product_name: p.name, description: null, material_id: p.material_id, quantity: 1e9, received: 0, lot_number: null }, r);
}
