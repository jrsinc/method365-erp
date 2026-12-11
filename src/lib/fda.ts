// Look up a US drug by NDC in the FDA's public NDC Directory (openFDA). Only the NDC is sent; nothing about the
// user or the company. Used to tell staff what an unknown pack is. Results are cached for a day.
import "server-only";
import { ndcDigitsFromGtin } from "./gs1";

export type FdaProduct = {
  ndc: string; brand: string | null; generic: string | null; labeler: string | null; form: string | null;
  strength: string | null; route: string | null; packaging: string | null; marketing: string | null;
};

const g = globalThis as unknown as { __fda?: Map<string, { at: number; v: FdaProduct | null }> };
const cache = (g.__fda ??= new Map());

/** The three dashed forms a 10-digit NDC can have (4-4-2, 5-3-2, 5-4-1). */
const dashed = (t: string) => [`${t.slice(0, 4)}-${t.slice(4, 8)}-${t.slice(8)}`, `${t.slice(0, 5)}-${t.slice(5, 8)}-${t.slice(8)}`, `${t.slice(0, 5)}-${t.slice(5, 9)}-${t.slice(9)}`];

/** Finds the package by a US GTIN or a 10-digit NDC. Returns null when unknown, offline or turned off. */
export async function fdaLookup(code: { gtin?: string | null; plain?: string | null }): Promise<FdaProduct | null> {
  if (process.env.ERP_FDA_LOOKUP === "0") return null;
  const ten = code.gtin ? ndcDigitsFromGtin(code.gtin) : (code.plain ?? "").replace(/\D/g, "");
  if (!ten || ten.length !== 10) return null;
  const hit = cache.get(ten);
  if (hit && Date.now() - hit.at < 864e5) return hit.v;
  const forms = dashed(ten);
  const q = forms.map((n) => `packaging.package_ndc:"${n}"`).join("+");
  let v: FdaProduct | null = null;
  try {
    const res = await fetch(`https://api.fda.gov/drug/ndc.json?search=${q}&limit=1`, { signal: AbortSignal.timeout(4000), cache: "no-store" });
    if (res.ok) {
      const j = (await res.json()) as { results?: Record<string, unknown>[] };
      const r = j.results?.[0];
      if (r) {
        const pk = (r.packaging as { package_ndc: string; description: string }[] | undefined)?.find((p) => forms.includes(p.package_ndc));
        const ai = r.active_ingredients as { name: string; strength: string }[] | undefined;
        v = {
          ndc: pk?.package_ndc ?? forms[0], brand: (r.brand_name as string) ?? null, generic: (r.generic_name as string) ?? null,
          labeler: (r.labeler_name as string) ?? null, form: (r.dosage_form as string) ?? null,
          strength: ai?.map((a) => `${a.name} ${a.strength}`).join(", ") ?? null, route: (r.route as string[] | undefined)?.join(", ") ?? null,
          packaging: pk?.description ?? null, marketing: (r.marketing_category as string) ?? null,
        };
      }
    }
  } catch {
    return null; // offline or slow: don't cache, try again next time
  }
  cache.set(ten, { at: Date.now(), v });
  return v;
}

export const fdaLine = (f: FdaProduct) =>
  `FDA NDC Directory: ${[f.brand, f.strength].filter(Boolean).join(" · ")}${f.form ? `, ${f.form.toLowerCase()}` : ""}${f.labeler ? ` (${f.labeler})` : ""} · NDC ${f.ndc}${f.packaging ? ` · ${f.packaging}` : ""}`;
