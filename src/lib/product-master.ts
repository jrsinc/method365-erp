import "server-only";
import { all, get, newId, run, tx } from "./db";
import { getCrmRoles } from "./roles";
import type { SessionUser } from "./auth/session";
import type { LookupFields } from "./product-register";

/**
 * The Product Master is the CRM's `products` table: the ERP and the CRM read and write the same rows, so there is
 * one list. Adding a product here does exactly what the CRM's createProduct (src/lib/product-create.ts) does:
 * same columns (plus the storage temperature, asked when receiving), the CRM's product numbering, Active for people who manage products, otherwise Pending Approval
 * with a bell notice to the product managers. An existing product with the same NDC is used instead of a copy.
 * Agreed in CRM-CHANGES.md.
 */
export type MasterProduct = { id: string; name: string; number: string | null; status: string; material_id: string | null; manufacturer: string | null; pack_size: string | null };

const bare = (s: string) => s.toLowerCase().replace(/[\s\-./]/g, "");
const COLS = "p.id, p.name, p.number, p.status, p.material_id, p.manufacturer, p.pack_size";

/** Products in use (Active or awaiting approval) whose name, NDC, product number, SKU or GTIN contains the text. */
export function searchMaster(q: string, limit = 15): MasterProduct[] {
  const t = q.trim().slice(0, 80);
  if (t.length < 2) return [];
  const like = `%${t}%`;
  const digits = bare(t);
  return all<MasterProduct>(
    `SELECT DISTINCT ${COLS} FROM products p LEFT JOIN erp_items i ON i.product_id = p.id
      WHERE p.deactivated_at IS NULL AND p.status IN ('Active', 'Pending Approval')
        AND (p.name LIKE ? OR p.number LIKE ? OR p.sku LIKE ? OR p.material_id LIKE ? OR i.gtin LIKE ?
             OR (? <> '' AND lower(replace(replace(replace(replace(p.material_id, '-', ''), ' ', ''), '.', ''), '/', '')) LIKE ?))
      ORDER BY p.status = 'Active' DESC, p.name LIMIT ?`,
    like, like, like, like, like, digits, `%${digits}%`, limit,
  );
}

/** The product that already has this NDC (ignoring dashes, spaces, dots and slashes), if any. */
export function productWithMaterialId(materialId: string | null | undefined): MasterProduct | null {
  const b = bare(String(materialId ?? ""));
  if (!b) return null;
  return get<MasterProduct>(
    `SELECT ${COLS} FROM products p
      WHERE lower(replace(replace(replace(replace(replace(p.material_id, '-', ''), ' ', ''), '.', ''), '/', ''), char(9), '')) = ? LIMIT 1`, b) ?? null;
}

/** The CRM role check for a CRM permission (the CRM's roles table; SUPER_ADMIN has everything). */
function crmCan(role: string, perm: string) {
  if (role === "SUPER_ADMIN") return true;
  const p = getCrmRoles().find((r) => r.key === role)?.permissions ?? [];
  return p === "*" || (Array.isArray(p) && p.includes(perm));
}

function nextProductNumber(): string | null {
  const n = get<{ prefix: string; next_number: number; padding: number }>("SELECT prefix, next_number, padding FROM numbering WHERE entity = 'products'");
  if (!n) return null;
  run("UPDATE numbering SET next_number = next_number + 1 WHERE entity = 'products'");
  return `${n.prefix}${String(n.next_number).padStart(n.padding, "0")}`;
}

export function createMasterProduct(user: SessionUser, f: LookupFields, origin: string, tempRequirement: string | null = null): { product: MasterProduct; existing: boolean } {
  const same = productWithMaterialId(f.material_id);
  if (same) return { product: same, existing: true };
  const manager = crmCan(user.role, "products.manage");
  const status = manager ? "Active" : "Pending Approval";
  const t = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max) || null;
  const id = newId();
  const name = t(f.name, 200) ?? "New product";
  tx(() => {
    run(
      `INSERT INTO products (id, number, name, type, manufacturer, status, unit_price, currency, active, description,
         material_id_type, material_id, dosage_form, pack_size, uom, lot_number, expiry, hts_code, temp_requirement, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, datetime('now'), datetime('now'))`,
      id, nextProductNumber(), name, "Product", t(f.manufacturer, 120), status, 0, "USD", manager ? 1 : 0,
      [t(f.description, 4000), origin].filter(Boolean).join("\n"),
      t(f.material_id_type, 20) ?? "NDC", t(f.material_id, 60), t(f.dosage_form, 80), t(f.pack_size, 100), t(f.uom, 30), null, null, null, t(tempRequirement, 60),
    );
    if (!manager) {
      // Same notice as the CRM (a CRM link, so it opens in the CRM).
      for (const u of all<{ id: string }>("SELECT id FROM users WHERE role IN ('SALES_MANAGER','SUPER_ADMIN') AND active = 1"))
        run("INSERT INTO notifications (user_id, title, href) VALUES (?, ?, ?)", u.id, `New product awaiting approval: ${name}`.slice(0, 200), `/catalogue/${id}`);
    }
  });
  return { product: get<MasterProduct>(`SELECT ${COLS} FROM products p WHERE p.id = ?`, id)!, existing: false };
}
