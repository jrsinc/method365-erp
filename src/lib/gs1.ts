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
  /** Plain code that isn't GS1 (UPC/EAN/NDC or a bin/PO code). */
  plain?: string;
};

const GS = "\u001d";
// Fixed-length AIs (length of the data after the AI). Everything else is variable-length up to a GS separator.
const FIXED: Record<string, number> = { "00": 18, "01": 14, "02": 14, "11": 6, "12": 6, "13": 6, "15": 6, "16": 6, "17": 6, "20": 2 };
const VARIABLE = ["10", "21", "22", "30", "37", "240", "241", "250", "400", "90", "91", "92", "93", "94", "95", "96", "97", "98", "99"];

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

  // Human-readable form: (01)09506000134352(17)201225(10)ABC
  if (s.startsWith("(")) {
    const re = /\((\d{2,4})\)([^(]*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) apply(out, m[1], m[2].replace(GS, "").trim());
    return out;
  }

  // Plain digits: GTIN-14/13/12 (EAN/UPC) or an NDC typed with dashes.
  if (/^\d{8}$|^\d{12,14}$/.test(s) && !s.includes(GS)) {
    if (s.length === 14 || s.length === 13 || s.length === 12) {
      // A 16+ digit string starting with 01 would be GS1; 12–14 digits is a plain GTIN/UPC/EAN.
      out.gtin = s.padStart(14, "0");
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

  out.plain = s;
  return out;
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

/** US: NDC as digits inside a GTIN-14 ("0" + "3" + 10-digit NDC + check). Returns the 10 digits, or null. */
export function ndcDigitsFromGtin(gtin: string): string | null {
  if (!/^\d{14}$/.test(gtin) || !gtin.startsWith("003")) return null;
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
