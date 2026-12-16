import "server-only";

/**
 * Product details from the FDA NDC Directory (openFDA), to add a product to the shared Product Master.
 * Copied from the CRM's src/lib/product-lookup.ts (USA part), so a product added from the ERP is filled in exactly
 * like one added in the CRM. Keep the two in step. Only the NDC or the typed name is sent, nothing about the user.
 */
export type LookupFields = Partial<Record<
  "name" | "material_id_type" | "material_id" | "manufacturer" | "dosage_form" | "pack_size" | "uom" | "description", string>>;
export type LookupChoice = { label: string; detail: string; fields: LookupFields };
export type LookupResult = { ok: true; source: string; sourceUrl: string; choices: LookupChoice[] } | { ok: false; error: string };

const TIMEOUT = 15_000;
const title = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase());

async function getJson<T>(url: string): Promise<{ status: number; data: T | null }> {
  const r = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT), headers: { Accept: "application/json", "User-Agent": "ERP product lookup" }, cache: "no-store" });
  if (!r.ok) return { status: r.status, data: null };
  return { status: r.status, data: (await r.json()) as T };
}


/** openFDA dosage form wording → the CRM's dosage forms (others are title-cased and kept as typed). */
function dosageForm(fda: string) {
  const f = fda.toUpperCase().trim();
  const map: Record<string, string> = {
    "TABLET": "Tablet", "TABLET, FILM COATED": "Film-coated tablet", "CAPSULE": "Capsule", "SOLUTION": "Oral solution",
    "SUSPENSION": "Oral suspension", "SYRUP": "Syrup", "POWDER": "Powder", "GRANULE": "Granules", "INJECTION": "Injection",
    "INJECTION, SOLUTION": "Solution for injection", "INJECTION, POWDER, LYOPHILIZED, FOR SOLUTION": "Powder for injection",
    "INJECTION, POWDER, FOR SOLUTION": "Powder for injection", "CREAM": "Cream", "OINTMENT": "Ointment", "GEL": "Gel",
    "SOLUTION/ DROPS": "Eye drops", "SPRAY": "Nasal spray", "PATCH": "Patch", "SUPPOSITORY": "Suppository",
    "AEROSOL, METERED": "Inhaler", "POWDER, METERED": "Inhaler",
  };
  return map[f] ?? title(f.split(",")[0]);
}

/* ---------------- USA: openFDA NDC ---------------- */

/** An NDC as typed (with or without dashes, 10 or 11 digits) → the dashed forms openFDA stores. */
export function ndcCandidates(input: string): { packages: string[]; products: string[] } {
  const raw = input.trim();
  if (/^\d+-\d+-\d+$/.test(raw)) return { packages: [raw], products: [] };
  if (/^\d+-\d+$/.test(raw)) return { packages: [], products: [raw] };
  const d = raw.replace(/\D/g, "");
  const cut = (s: string, a: number, b: number) => [s.slice(0, a), s.slice(a, a + b), s.slice(a + b)].filter(Boolean).join("-");
  if (d.length === 10) return { packages: [cut(d, 4, 4), cut(d, 5, 3), cut(d, 5, 4)], products: [] };
  if (d.length === 11) {
    // 11-digit billing format (5-4-2): one segment carries a padding zero.
    const out: string[] = [];
    if (d[0] === "0") out.push(`${d.slice(1, 5)}-${d.slice(5, 9)}-${d.slice(9)}`);
    if (d[5] === "0") out.push(`${d.slice(0, 5)}-${d.slice(6, 9)}-${d.slice(9)}`);
    if (d[9] === "0") out.push(`${d.slice(0, 5)}-${d.slice(5, 9)}-${d.slice(10)}`);
    return { packages: out, products: [] };
  }
  if (d.length === 8) return { packages: [], products: [cut(d, 4, 4), `${d.slice(0, 5)}-${d.slice(5)}`] };
  if (d.length === 9) return { packages: [], products: [`${d.slice(0, 5)}-${d.slice(5)}`, `${d.slice(0, 4)}-${d.slice(4)}`] };
  return { packages: [], products: [] };
}

type FdaNdcProduct = {
  product_ndc: string; brand_name?: string; generic_name?: string; labeler_name?: string; dosage_form?: string; route?: string[];
  product_type?: string; marketing_category?: string; application_number?: string;
  active_ingredients?: { name: string; strength: string }[];
  packaging?: FdaPackage[];
};

/** "1 BLISTER PACK in 1 CARTON (…) / 28 TABLET in 1 BLISTER PACK (…)" → "28 tablets" (units in one outer pack). */
export function packFromDescription(desc: string): string {
  const parts = desc.split("/").map((p) => p.trim()).filter(Boolean);
  let total = 1;
  let unit = "";
  for (const p of parts) {
    const m = p.match(/^([\d.]+)\s+([A-Z ,]+?)\s+in\s+/i);
    if (!m) continue;
    total *= Number(m[1]) || 1;
    unit = m[2].trim().toLowerCase();
  }
  if (!unit) return desc.replace(/\s*\([\d-]+\)/g, "").slice(0, 100);
  const n = Math.round(total * 1000) / 1000;
  // Plural on the noun, not the qualifier: "60 tablet, film coated" → "60 tablets, film coated".
  const [head, ...rest] = unit.split(",");
  const plural = n === 1 || /s$/.test(head) || /\b(ml|mg|g|l|kg|mcg)$/.test(head) ? head : `${head}s`;
  return `${n} ${[plural, ...rest].join(",")}`;
}

type FdaPackage = { package_ndc: string; description: string; sample?: boolean };

function fdaChoice(p: FdaNdcProduct, pkg: FdaPackage | undefined): LookupChoice {
  const strength = (p.active_ingredients ?? []).map((a) => a.strength.replace(/\/1$/, "").toLowerCase()).join(" / ");
  const brand = title(p.brand_name ?? p.generic_name ?? "");
  const generic = (p.generic_name ?? "").toLowerCase();
  const form = dosageForm(p.dosage_form ?? "");
  const name = [brand, strength, generic && generic !== brand.toLowerCase() ? `(${generic})` : "", form.toLowerCase()].filter(Boolean).join(" ");
  const pack = pkg ? packFromDescription(pkg.description) : "";
  const description = [
    `Generic name: ${p.generic_name ?? "—"}`,
    `Active ingredients: ${(p.active_ingredients ?? []).map((a) => `${a.name} ${a.strength}`).join("; ") || "—"}`,
    p.route?.length ? `Route: ${p.route.join(", ")}` : "",
    p.product_type ? `Product type: ${p.product_type}` : "",
    p.marketing_category ? `Marketing category: ${p.marketing_category}${p.application_number ? ` (${p.application_number})` : ""}` : "",
    pkg ? `Package: ${pkg.description}` : "",
  ].filter(Boolean).join("\n");
  return {
    label: `${name}${pkg ? ` · NDC ${pkg.package_ndc}` : ""}`,
    detail: [p.labeler_name, pack, pkg?.sample ? "sample pack" : ""].filter(Boolean).join(" · "),
    fields: {
      name, material_id_type: "NDC", ...(pkg ? { material_id: pkg.package_ndc } : {}), manufacturer: p.labeler_name ?? "",
      dosage_form: form, pack_size: pack, description,
    },
  };
}

/** Letters in what was typed: a product name rather than a number. */
const isName = (s: string) => /[a-z]/i.test(s);

export async function lookupNdc(input: string): Promise<LookupResult> {
  const byName = isName(input);
  const { packages, products } = byName ? { packages: [] as string[], products: [] as string[] } : ndcCandidates(input);
  let q: string;
  if (byName) {
    // Brand or generic name (whole words); a single word also matches as a word start, e.g. "vijo" finds Vijoice.
    const t = input.trim().replace(/["\\]/g, "").replace(/\s+/g, " ").slice(0, 80);
    if (t.length < 3) return { ok: false, error: "Type at least 3 letters of the product name." };
    const parts = [`brand_name:"${t}"`, `generic_name:"${t}"`];
    if (/^[a-z0-9-]+$/i.test(t)) parts.push(`brand_name:${t.toLowerCase()}*`, `generic_name:${t.toLowerCase()}*`);
    q = parts.map(encodeURIComponent).join("+");
  } else {
    if (!packages.length && !products.length) return { ok: false, error: "Enter an NDC (10 digits with or without dashes, e.g. 0078-1021-84, or 11 digits) or the product name." };
    q = [...packages.map((n) => `packaging.package_ndc:"${n}"`), ...products.map((n) => `product_ndc:"${n}"`)].join("+");
  }
  const key = process.env.OPENFDA_API_KEY?.trim();
  const url = `https://api.fda.gov/drug/ndc.json?search=${q}&limit=${byName ? 100 : 10}${key ? `&api_key=${encodeURIComponent(key)}` : ""}`;
  let res: Awaited<ReturnType<typeof getJson<{ results?: FdaNdcProduct[] }>>>;
  try { res = await getJson<{ results?: FdaNdcProduct[] }>(url); } catch { return { ok: false, error: "openFDA couldn't be reached just now. Try again in a minute." }; }
  if (res.status === 404 || !res.data?.results?.length) {
    return { ok: false, error: byName
      ? `No product named "${input.trim()}" in the FDA NDC Directory. Try the brand or generic name, or the NDC.`
      : `No product with NDC ${input.trim()} in the FDA NDC Directory. Check the number, or fill the details in by hand.` };
  }
  if (res.status === 429) return { ok: false, error: "openFDA's daily limit was reached. Add an OPENFDA_API_KEY on the server, or try again later." };
  const choices: LookupChoice[] = [];
  // By name: finished products only (bulk ingredients are raw material), brand names first.
  const found = byName
    ? res.data.results.filter((p) => !/BULK/i.test(p.product_type ?? "")).sort((a, b) => Number(!!b.brand_name) - Number(!!a.brand_name))
    : res.data.results;
  for (const p of found) {
    const pkgs = (p.packaging ?? []).filter((k) => !packages.length || packages.includes(k.package_ndc));
    if (!pkgs.length) choices.push(fdaChoice(p, undefined));
    for (const k of pkgs) choices.push(fdaChoice(p, k));
  }
  if (!choices.length) return { ok: false, error: `Only bulk ingredients match "${input.trim()}" in the FDA NDC Directory, no finished products.` };
  return { ok: true, source: "openFDA NDC Directory (USA)", sourceUrl: "https://open.fda.gov/apis/drug/ndc/", choices: choices.slice(0, byName ? 60 : 20) };
}
