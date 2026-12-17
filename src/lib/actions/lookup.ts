"use server";
import { requirePerm, requireUser } from "../auth/dal";
import { ndcDigitsFromGtin, parseGs1 } from "../gs1";
import { fdaLine, fdaLookup } from "../fda";
import { productsForCode } from "../crm";
import { getReceipt } from "../inventory/receipts";
import { productOption } from "../inventory/receipt-options";
import { searchMaster, createMasterProduct } from "../product-master";
import { lookupNdc, type LookupChoice, type LookupFields, type LookupResult } from "../product-register";
import { verifySigner } from "../esign";
import { audit } from "../audit";
import { get, run } from "../db";
import { itemZone, suggestLocations } from "../inventory/stock";
import { ZONES } from "../inventory/constants";
import type { LineOption } from "@/app/(app)/receive/[id]/add-line";

/**
 * Receipt without PO: finds the scanned pack's product in the whole CRM product master (by GTIN, linked code or the
 * NDC inside the GTIN), so nobody types or searches a name. Returns the matching lines, or the FDA line if none.
 */
export async function findReceiptProduct(receiptId: string, code: string): Promise<{ options: LineOption[]; fda: string | null; choices: LookupChoice[] }> {
  await requirePerm("erp.receive");
  const r = getReceipt(String(receiptId));
  if (!r || r.po_id || r.status !== "Draft") return { options: [], fda: null, choices: [] };
  const g = parseGs1(String(code).slice(0, 300));
  const options = productsForCode(g.gtin ?? null, g.gtin ? null : g.plain ?? null, g.nhrn ?? null)
    .map((p) => productOption(p.id, r)).filter((o): o is LineOption => !!o);
  if (options.length) return { options, fda: null, choices: [] };
  // Not in the master: the FDA package for the NDC in the code, ready to add to the master with one tap.
  const ten = g.gtin ? ndcDigitsFromGtin(g.gtin) : (g.plain ?? g.nhrn ?? "").replace(/\D/g, "");
  const [f, reg] = await Promise.all([fdaLookup(g.gtin ? g : { plain: g.plain ?? g.nhrn ?? code }), ten && ten.length >= 10 ? lookupNdc(ten).catch(() => null) : null]);
  return { options, fda: f ? fdaLine(f) : null, choices: reg?.ok ? reg.choices.slice(0, 5) : [] };
}

/** What the FDA NDC Directory says about a scanned code (US packs only), as one line of text. */
export async function lookupCode(code: string): Promise<string | null> {
  await requireUser();
  const g = parseGs1(String(code).slice(0, 100));
  const f = await fdaLookup(g.gtin ? g : { plain: g.plain ?? g.nhrn ?? code });
  return f ? fdaLine(f) : null;
}

const draftNoPo = (receiptId: string) => {
  const r = getReceipt(String(receiptId));
  return r && !r.po_id && r.status === "Draft" ? r : null;
};

/** No barcode (receipt without PO): products in the shared Product Master by name, NDC, product number or GTIN. */
export async function searchReceiptProducts(receiptId: string, q: string): Promise<LineOption[]> {
  await requirePerm("erp.receive");
  const r = draftNoPo(receiptId);
  if (!r) return [];
  return searchMaster(String(q ?? "")).map((p) => productOption(p.id, r)).filter((o): o is LineOption => !!o);
}

/** Not in the Product Master: the FDA NDC Directory, by NDC or name (the same lookup as the CRM's). */
export async function searchRegister(q: string): Promise<LookupResult> {
  await requirePerm("erp.receive");
  const t = String(q ?? "").trim().slice(0, 120);
  if (!t) return { ok: false, error: "Type the NDC or the product name." };
  const r = await lookupNdc(t);
  return r.ok ? { ...r, choices: r.choices.slice(0, 20) } : r;
}

/**
 * Adds an FDA product to the shared Product Master (so the CRM has it too) and returns it as a receipt line option.
 * Asks for the password, like the CRM. Product managers add it Active, others Pending Approval (the CRM's managers
 * are told). An existing product with the same NDC is used instead.
 */
export async function addMasterProduct(receiptId: string, fields: LookupFields, password: string, zone: string):
  Promise<{ ok: true; option: LineOption; existing: boolean; status: string } | { ok: false; error: string }> {
  const user = await requirePerm("erp.receive");
  const r = draftNoPo(receiptId);
  if (!r) return { ok: false, error: "Products can be added here only on a draft receipt without PO." };
  if (!(ZONES as readonly string[]).includes(zone)) return { ok: false, error: "Choose how it must be stored." };
  if (!(await verifySigner(user, password, "erp_receipts", r.id))) return { ok: false, error: "That password isn't right. Nothing was added." };
  const f: LookupFields = {};
  for (const k of ["name", "material_id_type", "material_id", "manufacturer", "dosage_form", "pack_size", "uom", "description"] as const)
    if (typeof fields?.[k] === "string") f[k] = fields[k];
  if (!f.name?.trim()) return { ok: false, error: "The product needs a name." };
  const { product, existing } = createMasterProduct(user, { ...f, name: f.name.trim() }, "Added from the ERP while receiving (FDA NDC Directory).", zone);
  // The ERP item: its storage zone picks the quarantine bin (the first scan sets the GTIN).
  run("INSERT INTO erp_items(product_id, zone, updated_by) VALUES (?,?,?) ON CONFLICT(product_id) DO UPDATE SET zone = COALESCE(erp_items.zone, excluded.zone)", product.id, zone, user.id);
  if (!existing) await audit(user, "erp.product.create", "products", product.id, { name: product.name, ndc: product.material_id, status: product.status, zone, receipt: r.id });
  const option = productOption(product.id, r);
  if (!option) return { ok: false, error: `${product.name} is in the Product Master but not in use (status ${product.status}).` };
  return { ok: true, option, existing, status: product.status };
}

/**
 * Receiving: a product whose ERP item has no storage zone yet gets it right on the scan line (only when it has none:
 * changing a zone stays on the Items page). Returns the quarantine bins that zone now offers.
 */
export async function setReceiveZone(receiptId: string, productId: string, zone: string):
  Promise<{ ok: true; bins: LineOption["bins"]; ready: string | null } | { ok: false; error: string }> {
  const user = await requirePerm("erp.receive");
  const r = getReceipt(receiptId);
  if (!r || r.status !== "Draft") return { ok: false, error: "This receipt is no longer a draft." };
  if (!(ZONES as readonly string[]).includes(zone)) return { ok: false, error: "Choose how it must be stored." };
  const p = get<{ name: string }>("SELECT name FROM products WHERE id = ?", productId);
  if (!p) return { ok: false, error: "Product not found." };
  if (itemZone(productId)) return { ok: false, error: "This item already has a storage zone. Change it on the Items page." };
  run("INSERT INTO erp_items(product_id, zone, updated_by) VALUES (?,?,?) ON CONFLICT(product_id) DO UPDATE SET zone = COALESCE(erp_items.zone, excluded.zone), updated_by = excluded.updated_by",
    productId, zone, user.id);
  await audit(user, "erp.item.zone_set", "erp_items", productId, { product: p.name, zone, receipt: r.id });
  const bins = suggestLocations(productId, "Quarantine", r.warehouse_id, r.id).map((b) => ({ id: b.id, label: `${b.warehouse_code} / ${b.code} · ${b.zone}` }));
  const item = get<{ gtin: string | null }>("SELECT gtin FROM erp_items WHERE product_id = ?", productId);
  return { ok: true, bins, ready: !item?.gtin ? "New item: the first scan sets its GTIN." : null };
}
