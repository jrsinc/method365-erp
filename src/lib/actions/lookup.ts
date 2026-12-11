"use server";
import { requireUser } from "../auth/dal";
import { parseGs1 } from "../gs1";
import { fdaLine, fdaLookup } from "../fda";

/** What the FDA NDC Directory says about a scanned code (US packs only), as one line of text. */
export async function lookupCode(code: string): Promise<string | null> {
  await requireUser();
  const g = parseGs1(String(code).slice(0, 100));
  const f = await fdaLookup(g.gtin ? g : { plain: g.plain ?? g.nhrn ?? code });
  return f ? fdaLine(f) : null;
}
