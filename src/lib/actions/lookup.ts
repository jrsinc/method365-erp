"use server";
import { requirePerm, requireUser } from "../auth/dal";
import { parseGs1 } from "../gs1";
import { fdaLine, fdaLookup } from "../fda";
import { productsForCode } from "../crm";
import { getReceipt } from "../inventory/receipts";
import { productOption } from "../inventory/receipt-options";
import type { LineOption } from "@/app/(app)/receive/[id]/add-line";

/**
 * Receipt without PO: finds the scanned pack's product in the whole CRM product master (by GTIN, linked code or the
 * NDC inside the GTIN), so nobody types or searches a name. Returns the matching lines, or the FDA line if none.
 */
export async function findReceiptProduct(receiptId: string, code: string): Promise<{ options: LineOption[]; fda: string | null }> {
  await requirePerm("erp.receive");
  const r = getReceipt(String(receiptId));
  if (!r || r.po_id || r.status !== "Draft") return { options: [], fda: null };
  const g = parseGs1(String(code).slice(0, 300));
  const options = productsForCode(g.gtin ?? null, g.gtin ? null : g.plain ?? null, g.nhrn ?? null)
    .map((p) => productOption(p.id, r)).filter((o): o is LineOption => !!o);
  if (options.length) return { options, fda: null };
  const f = await fdaLookup(g.gtin ? g : { plain: g.plain ?? g.nhrn ?? code });
  return { options, fda: f ? fdaLine(f) : null };
}

/** What the FDA NDC Directory says about a scanned code (US packs only), as one line of text. */
export async function lookupCode(code: string): Promise<string | null> {
  await requireUser();
  const g = parseGs1(String(code).slice(0, 100));
  const f = await fdaLookup(g.gtin ? g : { plain: g.plain ?? g.nhrn ?? code });
  return f ? fdaLine(f) : null;
}
