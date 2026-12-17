import "server-only";
import { all, get } from "./db";
import { PO_OPEN } from "./inventory/constants";
import { ndcMatches } from "./gs1";

/** Read-only views of CRM records the ERP needs. The CRM owns these tables. */

export type Product = {
  id: string; number: string | null; sku: string | null; name: string; manufacturer: string | null; status: string | null;
  material_id_type: string | null; material_id: string | null; uom: string | null; pack_size: string | null;
  temp_requirement: string | null; dosage_form: string | null; unit_cost: number | null; currency: string | null;
  weight_g: number | null; weight_kg: number | null; length_cm: number | null; width_cm: number | null; height_cm: number | null;
  active: number | null;
};
export type Item = {
  product_id: string; gtin: string | null; zone: string | null; lot_controlled: number; serial_controlled: number;
  min_shelf_life_days: number | null; reorder_point: number | null; reorder_qty: number | null; preferred_supplier_id: string | null;
  country_of_origin: string | null; hazmat: number; units_per_case: number | null; updated_at: string; updated_by: string | null;
};
export type ProductWithItem = Product & { item: Item | null };

const PRODUCT_COLS = `p.id, p.number, p.sku, p.name, p.manufacturer, p.status, p.material_id_type, p.material_id, p.uom, p.pack_size,
  p.temp_requirement, p.dosage_form, p.unit_cost, p.currency, p.weight_g, p.weight_kg, p.length_cm, p.width_cm, p.height_cm, p.active`;

export function getProduct(id: string): ProductWithItem | null {
  const p = get<Product>(`SELECT ${PRODUCT_COLS} FROM products p WHERE p.id = ?`, id);
  if (!p) return null;
  return { ...p, item: get<Item>("SELECT * FROM erp_items WHERE product_id = ?", id) ?? null };
}

export function listProducts(q = ""): (Product & { gtin: string | null; zone: string | null; reorder_point: number | null })[] {
  const like = `%${q.trim()}%`;
  return all(
    `SELECT ${PRODUCT_COLS}, i.gtin, i.zone, i.reorder_point FROM products p LEFT JOIN erp_items i ON i.product_id = p.id
      WHERE p.deactivated_at IS NULL AND (? = '%%' OR p.name LIKE ? OR p.material_id LIKE ? OR p.number LIKE ? OR p.sku LIKE ? OR i.gtin LIKE ?)
      ORDER BY p.name LIMIT 500`,
    like, like, like, like, like, like,
  );
}

export const productLabel = (p: Pick<Product, "name" | "material_id_type" | "material_id">) =>
  p.material_id ? `${p.name} · ${p.material_id_type ?? "ID"}# ${p.material_id}` : p.name;

export type Supplier = { id: string; number: string | null; name: string; status: string | null; city: string | null; state: string | null; country: string | null; email: string | null; phone: string | null };
export const getSupplier = (id: string | null) =>
  id ? get<Supplier>("SELECT id, number, name, status, city, state, country, email, phone FROM suppliers WHERE id = ?", id) ?? null : null;

export type PurchaseOrder = {
  id: string; number: string | null; supplier_id: string | null; status: string; order_date: string | null; expected_date: string | null;
  supplier_ref: string | null; currency: string | null; ship_to: string | null; notes: string | null;
};
export type PoLine = {
  id: string; product_id: string | null; description: string | null; material_id_type: string | null; material_id: string | null;
  manufacturer: string | null; uom: string | null; pack_size: string | null; lot_number: string | null; expiry: string | null;
  quantity: number; unit_price: number | null; position: number | null;
  received: number; product_name: string | null;
};

export const getPo = (id: string | null) =>
  id ? get<PurchaseOrder>("SELECT id, number, supplier_id, status, order_date, expected_date, supplier_ref, currency, ship_to, notes FROM purchase_orders WHERE id = ? AND deactivated_at IS NULL", id) ?? null : null;

/** PO lines with the quantity already received in the ERP (posted receipts only). */
export function getPoLines(poId: string): PoLine[] {
  return all<PoLine>(
    `SELECT l.id, l.product_id, l.description, l.material_id_type, l.material_id, l.manufacturer, l.uom, l.pack_size, l.lot_number, l.expiry,
            l.quantity, l.unit_price, l.position, p.name AS product_name,
            COALESCE((SELECT SUM(rl.qty) FROM erp_receipt_lines rl JOIN erp_receipts r ON r.id = rl.receipt_id
                       WHERE rl.po_item_id = l.id AND r.status <> 'Draft' AND COALESCE(rl.replacement, 0) = 0), 0) AS received
       FROM purchase_order_items l LEFT JOIN products p ON p.id = l.product_id
      WHERE l.purchase_order_id = ? ORDER BY l.position, l.rowid`,
    poId,
  );
}

export function openPos() {
  return all<PurchaseOrder & { supplier_name: string | null; supplier_status: string | null; lines: number }>(
    `SELECT po.id, po.number, po.supplier_id, po.status, po.order_date, po.expected_date, po.supplier_ref, po.currency, po.ship_to, po.notes,
            s.name AS supplier_name, s.status AS supplier_status,
            (SELECT COUNT(*) FROM purchase_order_items i WHERE i.purchase_order_id = po.id) AS lines
       FROM purchase_orders po LEFT JOIN suppliers s ON s.id = po.supplier_id
      WHERE po.deactivated_at IS NULL AND po.status IN (${PO_OPEN.map(() => "?").join(",")})
      ORDER BY po.expected_date IS NULL, po.expected_date, po.number`,
    ...PO_OPEN,
  );
}

export const userName = (id: string | null) => (id ? get<{ name: string }>("SELECT name FROM users WHERE id = ?", id)?.name ?? null : null);

/** Open POs whose number, supplier, vendor ref or a line's product / NDC contains q. */
export function searchOpenPos(q: string) {
  const like = `%${q.trim()}%`;
  const ids = new Set(all<{ id: string }>(
    `SELECT DISTINCT po.id FROM purchase_orders po LEFT JOIN suppliers s ON s.id = po.supplier_id
       LEFT JOIN purchase_order_items i ON i.purchase_order_id = po.id LEFT JOIN products p ON p.id = i.product_id
      WHERE po.number LIKE ? OR s.name LIKE ? OR po.supplier_ref LIKE ? OR i.description LIKE ? OR p.name LIKE ? OR i.material_id LIKE ? OR p.material_id LIKE ?`,
    like, like, like, like, like, like, like,
  ).map((r) => r.id));
  return openPos().filter((po) => ids.has(po.id));
}

/** Products a scanned code points at: by GTIN (ERP item), by the NDC inside a US GTIN (10- or 11-digit NDC), or by a plain NDC / material id. */
export function productsForCode(gtin: string | null, plain: string | null, nhrn: string | null = null) {
  const codes = [gtin, plain, nhrn].filter(Boolean) as string[];
  const byCode = codes.length ? all<{ id: string; name: string; material_id: string | null }>(
    `SELECT DISTINCT p.id, p.name, p.material_id FROM products p LEFT JOIN erp_items i ON i.product_id = p.id LEFT JOIN erp_item_codes c ON c.product_id = p.id
      WHERE i.gtin IN (${codes.map(() => "?").join(",")}) OR c.code IN (${codes.map(() => "?").join(",")})`, ...codes, ...codes) : [];
  if (byCode.length) return byCode;
  if (nhrn) plain = plain ?? nhrn;
  return all<{ id: string; name: string; material_id: string | null }>("SELECT id, name, material_id FROM products WHERE material_id IS NOT NULL AND deactivated_at IS NULL")
    .filter((p) => ndcMatches({ gtin, plain }, p.material_id) || (!!plain && p.material_id === plain));
}

/** Open PO lines for these products that still have quantity to receive. */
export function openPoLinesFor(productIds: string[]) {
  if (!productIds.length) return [];
  return all<{ po_id: string; number: string; status: string; expected_date: string | null; supplier_ref: string | null; supplier_name: string | null; supplier_status: string | null;
               product_id: string; product_name: string | null; quantity: number; received: number; lot_number: string | null }>(
    `SELECT po.id AS po_id, po.number, po.status, po.expected_date, po.supplier_ref, s.name AS supplier_name, s.status AS supplier_status,
            i.product_id, p.name AS product_name, i.quantity, i.lot_number,
            COALESCE((SELECT SUM(rl.qty) FROM erp_receipt_lines rl JOIN erp_receipts r ON r.id = rl.receipt_id WHERE rl.po_item_id = i.id AND r.status <> 'Draft' AND COALESCE(rl.replacement, 0) = 0), 0) AS received
       FROM purchase_order_items i JOIN purchase_orders po ON po.id = i.purchase_order_id
       LEFT JOIN suppliers s ON s.id = po.supplier_id LEFT JOIN products p ON p.id = i.product_id
      WHERE po.deactivated_at IS NULL AND po.status IN (${PO_OPEN.map(() => "?").join(",")})
        AND i.product_id IN (${productIds.map(() => "?").join(",")})
      ORDER BY po.expected_date IS NULL, po.expected_date, po.number`,
    ...PO_OPEN, ...productIds,
  ).filter((l) => l.quantity - l.received > 0);
}
