// GS1 barcode parsing (DataMatrix, GS1-128, plain GTIN / UPC / EAN / NDC). Safe on server and client.

export type Gs1 = {
  raw: string;
  gtin?: string;
  lot?: string;
  expiry?: string; // YYYY-MM-DD
  mfgDate?: string; // YYYY-MM-DD
  serial?: string;
  sscc?: string;
  count?: number;
  /** National product number from a GS1 code (AI 710–715: Germany PZN, France CIP, Spain CN, Brazil, Portugal, US NDC/HRI). */
  nhrn?: string;
  /** Plain code that isn't GS1 (UPC/EAN/NDC or a bin/PO code). */
  plain?: string;
  /** The separator after a variable field (lot, serial) was missing, so where it ends was worked out: check it. */
  guessed?: boolean;
  /** A linear UPC/EAN/GTIN barcode: it carries no lot, expiry or serial. */
  linear?: boolean;
};

const GS = "\u001d";
// Fixed-length AIs (length of the data after the AI). Everything else is variable-length up to a GS separator.
const FIXED: Record<string, number> = { "00": 18, "01": 14, "02": 14, "11": 6, "12": 6, "13": 6, "15": 6, "16": 6, "17": 6, "20": 2 };
const VARIABLE = ["710", "711", "712", "713", "714", "715", "10", "21", "22", "30", "37", "240", "241", "250", "400", "90", "91", "92", "93", "94", "95", "96", "97", "98", "99"];

/** GS1 date YYMMDD → YYYY-MM-DD. Day "00" means the last day of that month. Years 51–99 are 19xx (GS1 rule, simplified). */
export function gs1Date(v: string): string | undefined {
  if (!/^\d{6}$/.test(v)) return undefined;
  const yy = Number(v.slice(0, 2)), mm = Number(v.slice(2, 4));
  let dd = Number(v.slice(4, 6));
  if (mm < 1 || mm > 12) return undefined;
  const year = yy >= 51 ? 1900 + yy : 2000 + yy;
  if (dd === 0) dd = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  return `${year}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

function apply(out: Gs1, ai: string, v: string) {
  switch (ai) {
    case "01": case "02": out.gtin = v; break;
    case "00": out.sscc = v; break;
    case "10": out.lot = v; break;
    case "21": out.serial = v; break;
    case "17": out.expiry = gs1Date(v); break;
    case "11": out.mfgDate = gs1Date(v); break;
    case "710": case "711": case "712": case "713": case "714": case "715": out.nhrn = v; break;
    case "30": case "37": { const n = Number(v); if (Number.isFinite(n)) out.count = n; break; }
  }
}

export function parseGs1(input: string): Gs1 {
  let s = input.trim().replace(/\r|\n/g, "");
  const out: Gs1 = { raw: s };
  if (!s) return out;
  // Symbology identifiers some scanners add (]d2 DataMatrix, ]C1 GS1-128, ]Q3 QR, ]e0 DataBar).
  s = s.replace(/^\][A-Za-z]\d/, "");
  // Scanners configured to send the separator as text.
  s = s.replace(/<GS>|\{GS\}|\\x1d|\^\]/gi, GS);
  // A leading separator (FNC1 sent as GS by some readers) carries nothing.
  while (s.startsWith(GS)) s = s.slice(1);

  // Human-readable form: (01)09506000134352(17)201225(10)ABC
  if (s.startsWith("(")) {
    const re = /\((\d{2,4})\)([^(]*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) apply(out, m[1], m[2].replace(GS, "").trim());
    return out;
  }

  // Plain digits: GTIN-14/13/12 (EAN/UPC). A US drug UPC-A is "3" + 10-digit NDC + check → GTIN 003…
  if (/^\d{12,14}$/.test(s)) {
    out.gtin = s.padStart(14, "0");
    out.linear = true;
    return out;
  }

  // Raw GS1 element string with no separators at all (USB scanners often drop them): work out where each
  // variable field (lot, serial) ends from the fields that can follow it.
  if (!s.includes(GS) && /^(01|02)\d{14}/.test(s)) {
    const parts = splitNoGs(s, 0);
    if (parts) {
      for (const [ai, v] of parts) apply(out, ai, v);
      out.guessed = parts.some(([ai], i) => VARIABLE.includes(ai) && i < parts.length - 1);
      return out;
    }
  }

  // Raw GS1 element string: starts with a known AI.
  if (/^(00|01|02|10|11|17|21|30|37)/.test(s) && s.length > 14) {
    let i = 0;
    while (i < s.length) {
      if (s[i] === GS) { i++; continue; }
      const ai2 = s.slice(i, i + 2), ai3 = s.slice(i, i + 3);
      if (FIXED[ai2] !== undefined) {
        apply(out, ai2, s.slice(i + 2, i + 2 + FIXED[ai2]));
        i += 2 + FIXED[ai2];
        continue;
      }
      const ai = VARIABLE.includes(ai3) ? ai3 : VARIABLE.includes(ai2) ? ai2 : null;
      if (!ai) { out.plain = s; break; }
      const start = i + ai.length;
      let end = s.indexOf(GS, start);
      if (end < 0) end = s.length;
      apply(out, ai, s.slice(start, Math.min(end, start + 20)));
      i = end;
    }
    return out;
  }

  // German PZN in Code 39: "-" + 8 digits (or "PZN-…" typed).
  const pzn = /^(?:PZN)?-?(\d{8})$/i.exec(s);
  if (pzn && /^(?:PZN|-)/i.test(s)) { out.plain = pzn[1]; out.nhrn = pzn[1]; return out; }
  out.plain = s;
  return out;
}

const DATE_AIS = ["11", "13", "15", "16", "17"];
const okFixed = (ai: string, v: string) => /^\d+$/.test(v) && (!DATE_AIS.includes(ai) || !!gs1Date(v));
/**
 * Splits a GS1 string that has lost its group separators, e.g. 01…17…10LOT21SERIAL or 01…21SERIAL17…10LOT.
 * Tries the shortest variable field first whose remainder parses completely (dates must be real dates).
 */
function splitNoGs(s: string, i: number): [string, string][] | null {
  if (i === s.length) return [];
  const ai2 = s.slice(i, i + 2);
  if (FIXED[ai2] !== undefined) {
    const v = s.slice(i + 2, i + 2 + FIXED[ai2]);
    if (v.length !== FIXED[ai2] || !okFixed(ai2, v)) return null;
    const rest = splitNoGs(s, i + 2 + FIXED[ai2]);
    return rest ? [[ai2, v], ...rest] : null;
  }
  if (!["10", "21"].includes(ai2)) return null;
  const start = i + 2;
  for (let end = start + 1; end <= Math.min(s.length, start + 20); end++) {
    if (end === s.length) return [[ai2, s.slice(start)]];
    const next = s.slice(end, end + 2);
    if (!["10", "21", "11", "17"].includes(next) || next === ai2) continue;
    const rest = splitNoGs(s, end);
    if (rest) return [[ai2, s.slice(start, end)], ...rest];
  }
  return null;
}

/**
 * Does a GTIN (or plain NDC text) match a product's NDC? NDCs are stored 10-digit (4-4-2, 5-3-2, 5-4-1, with or
 * without dashes) or 11-digit (5-4-2, billing form). A US GTIN carries the 10-digit NDC at positions 4–13.
 */
export function ndcMatches(code: { gtin?: string | null; plain?: string | null }, productNdc: string | null | undefined): boolean {
  const stored = (productNdc ?? "").trim();
  const sd = stored.replace(/\D/g, "");
  if (sd.length !== 10 && sd.length !== 11) return false;
  const ten = code.gtin ? ndcDigitsFromGtin(code.gtin) : code.plain ? code.plain.replace(/\D/g, "") : null;
  if (!ten) return false;
  if (ten.length === 11) return elevens(stored).includes(ten) || sd === ten;
  if (ten.length !== 10) return false;
  if (sd.length === 10) return sd === ten;
  // 11-digit stored: it is one of the three ways to pad a 10-digit NDC.
  return [`0${ten}`, `${ten.slice(0, 5)}0${ten.slice(5)}`, `${ten.slice(0, 9)}0${ten.slice(9)}`].includes(sd);
}
/** 11-digit forms of a stored NDC (the dashed form says which segment to pad). */
function elevens(ndc: string): string[] {
  const m = /^(\d{4,5})-(\d{3,4})-(\d{1,2})$/.exec(ndc.trim());
  if (!m) return [];
  return [m[1].padStart(5, "0") + m[2].padStart(4, "0") + m[3].padStart(2, "0")];
}

/** US GTIN-14 for a drug from its NDC ("003" + 10-digit NDC + check), or null if the 10-digit form isn't certain. */
export function gtinFromNdc(ndc: string | null | undefined): string | null {
  const t = (ndc ?? "").trim();
  const d = t.replace(/\D/g, "");
  let ten: string | null = null;
  if (d.length === 10) ten = d;
  else if (d.length === 11) {
    const m = /^(\d{5})-(\d{4})-(\d{2})$/.exec(t);
    if (m) {
      const c = [m[1][0] === "0" && m[1].slice(1) + m[2] + m[3], m[2][0] === "0" && m[1] + m[2].slice(1) + m[3], m[3][0] === "0" && m[1] + m[2] + m[3].slice(1)].filter(Boolean) as string[];
      if (c.length === 1) ten = c[0];
    }
  }
  if (!ten) return null;
  const body = "003" + ten;
  return body + gtinCheckDigit(body);
}

/** GTIN check digit (mod 10). */
export function gtinCheckDigit(body: string) {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const d = Number(body[body.length - 1 - i]);
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10;
}
export const validGtin = (g: string) => /^\d{14}$/.test(g) && gtinCheckDigit(g.slice(0, 13)) === Number(g[13]);

/**
 * US: NDC as digits inside a GTIN-14 (packaging indicator + "03" + 10-digit NDC + check). The indicator is 0 for the
 * unit and 1–8 for packaging levels (many cartons and cases are printed with "1"), so any of 0–8 is accepted; 9 is
 * variable measure and never a drug. Returns the 10 digits, or null.
 */
export function ndcDigitsFromGtin(gtin: string): string | null {
  if (!/^[0-8]03\d{11}$/.test(gtin)) return null;
  return gtin.slice(3, 13);
}
export const ndcDigits = (ndc: string | null | undefined) => (ndc ?? "").replace(/\D/g, "");

/** Build a GS1 element string (with GS separators) for printing a DataMatrix. */
export function gs1ElementString(p: { gtin: string; expiry?: string | null; lot?: string | null; serial?: string | null }) {
  let s = `01${p.gtin}`;
  if (p.expiry) s += `17${p.expiry.slice(2, 4)}${p.expiry.slice(5, 7)}${p.expiry.slice(8, 10)}`;
  if (p.lot) s += `10${p.lot}` + (p.serial ? GS : "");
  if (p.serial) s += `21${p.serial}`;
  return s;
}
/** Same, in human-readable bracket form (what bwip-js expects for gs1datamatrix). */
export function gs1Bracketed(p: { gtin: string; expiry?: string | null; lot?: string | null; serial?: string | null }) {
  let s = `(01)${p.gtin}`;
  if (p.expiry) s += `(17)${p.expiry.slice(2, 4)}${p.expiry.slice(5, 7)}${p.expiry.slice(8, 10)}`;
  if (p.lot) s += `(10)${p.lot}`;
  if (p.serial) s += `(21)${p.serial}`;
  return s;
}
