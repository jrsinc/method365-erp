"use server";
import { revalidatePath } from "next/cache";
import { requirePerm } from "../auth/dal";
import { get, run } from "../db";
import { audit } from "../audit";
import { done, fail, num, opt, text } from "../flash";
import { ZONES } from "../inventory/constants";
import { validGtin } from "../gs1";

const n = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const x = num(s);
  return Number.isFinite(x) && x >= 0 ? x : NaN;
};

export async function saveItem(fd: FormData) {
  const user = await requirePerm("erp.settings");
  const productId = text(fd.get("product_id"));
  const back = `/items/${encodeURIComponent(productId)}`;
  if (!get("SELECT 1 FROM products WHERE id = ?", productId)) fail("/items", "Product not found in the CRM.");

  let gtin = text(fd.get("gtin"), 20).replace(/\D/g, "") || null;
  if (gtin) {
    gtin = gtin.padStart(14, "0");
    if (!validGtin(gtin)) fail(back, `GTIN ${gtin} has a wrong check digit. Scan it from the pack, or check the number.`);
    const clash = get<{ name: string }>("SELECT p.name FROM erp_items i JOIN products p ON p.id = i.product_id WHERE i.gtin = ? AND i.product_id <> ?", gtin, productId);
    if (clash) fail(back, `GTIN ${gtin} already belongs to ${clash.name}.`);
  }
  const zone = opt(fd.get("zone"));
  if (zone && !(ZONES as readonly string[]).includes(zone)) fail(back, "Choose a zone from the list.");
  const vals = {
    gtin, zone,
    lot_controlled: fd.get("lot_controlled") === "on" ? 1 : 0,
    serial_controlled: fd.get("serial_controlled") === "on" ? 1 : 0,
    hazmat: fd.get("hazmat") === "on" ? 1 : 0,
    min_shelf_life_days: n(fd.get("min_shelf_life_days")),
    reorder_point: n(fd.get("reorder_point")),
    reorder_qty: n(fd.get("reorder_qty")),
    units_per_case: n(fd.get("units_per_case")),
    country_of_origin: opt(fd.get("country_of_origin"), 60),
    preferred_supplier_id: opt(fd.get("preferred_supplier_id")),
  };
  if (Object.values(vals).some((v) => typeof v === "number" && Number.isNaN(v))) fail(back, "Numbers must be 0 or more.");
  if (vals.hazmat) {
    const inNonHaz = get("SELECT 1 FROM erp_stock s JOIN erp_locations l ON l.id = s.location_id WHERE s.product_id = ? AND l.hazmat = 0", productId);
    if (inNonHaz) fail(back, "This item has stock in non-hazmat bins. Move it to a hazmat bin first.");
  }
  const before = get<Record<string, unknown>>("SELECT * FROM erp_items WHERE product_id = ?", productId) ?? null;
  run(
    `INSERT INTO erp_items(product_id, gtin, zone, lot_controlled, serial_controlled, hazmat, min_shelf_life_days, reorder_point, reorder_qty, units_per_case, country_of_origin, preferred_supplier_id, updated_at, updated_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?, datetime('now'), ?)
     ON CONFLICT(product_id) DO UPDATE SET gtin = excluded.gtin, zone = excluded.zone, lot_controlled = excluded.lot_controlled,
       serial_controlled = excluded.serial_controlled, hazmat = excluded.hazmat, min_shelf_life_days = excluded.min_shelf_life_days,
       reorder_point = excluded.reorder_point, reorder_qty = excluded.reorder_qty, units_per_case = excluded.units_per_case,
       country_of_origin = excluded.country_of_origin, preferred_supplier_id = excluded.preferred_supplier_id,
       updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    productId, vals.gtin, vals.zone, vals.lot_controlled, vals.serial_controlled, vals.hazmat, vals.min_shelf_life_days, vals.reorder_point,
    vals.reorder_qty, vals.units_per_case, vals.country_of_origin, vals.preferred_supplier_id, user.id,
  );
  await audit(user, before ? "erp.item.update" : "erp.item.create", "erp_items", productId, { before, after: vals });
  revalidatePath("/items");
  done(back, "Item saved.");
}
