// Shipper's Letter of Instructions (SLI): the instructions to the forwarder for filing the US export declaration
// (EEI / AES). Filled in automatically from the shipment, its sales order, the Product Master and the company
// details in ERP Settings; every box can be changed before it is downloaded. The download is the forwarder's own
// Excel form (templates/sli-marken.xlsx) with the values written into its cells and tick boxes, so it looks and
// prints exactly like the form they sent.
import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import { all, get, run } from "./db";
import { readZip, writeZip } from "./zip";

export const RELATED = ["Related", "Non-Related"] as const;
export const YES_NO = ["Yes", "No"] as const;
export const CONSIGNEE_TYPES = ["Direct Consumer", "Government Entity", "Reseller", "Other/Unknown"] as const;
/** Rows for goods on the form (boxes 20-29). */
export const SLI_ROWS = 5;

export type SliLine = {
  df: string; hts: string; description: string; qty: string; uom: string; ddtc: string; weight_kg: string;
  eccn: string; sme: string; license: string; value_usd: string; license_value: string;
};
export type SliData = {
  usppi_name: string; usppi_address: string; freight_name: string; freight_address: string; forwarder: string;
  ein: string; related: string; usppi_ref: string; routed: string;
  consignee: string; consignee_type: string; intermediate: string;
  state_origin: string; country_dest: string; hazmat: string; in_bond: string; entry_no: string; ftz: string; tib: string;
  instructions: string; lines: SliLine[];
  ddtc_reg: string; eligible: string; box32: boolean; box33: boolean;
  email: string; phone: string; officer: string; signature: string; title: string; date: string; esign: boolean;
};
export const EMPTY_LINE: SliLine = { df: "", hts: "", description: "", qty: "", uom: "", ddtc: "", weight_kg: "", eccn: "", sme: "", license: "", value_usd: "", license_value: "" };

/** Company (USPPI) details and defaults, kept in ERP Settings. */
export const SLI_SETTINGS = [
  ["usppi_name", "USPPI name (our company)"], ["usppi_address", "USPPI address incl. ZIP"], ["ein", "USPPI EIN (IRS) no."],
  ["email", "USPPI e-mail"], ["phone", "USPPI telephone"], ["officer", "Authorized officer (printed name)"], ["title", "Officer's title"],
  ["state_origin", "State of origin (2 letters)"], ["forwarder", "Usual forwarding agent (name and address)"],
  ["instructions", "Usual instructions to the forwarder"],
] as const;
export type SliSettingKey = (typeof SLI_SETTINGS)[number][0];

/** JRS details as on the SLIs already sent to Marken (e.g. order 914, Alkem Inlyta); ERP Settings can change them. */
const SLI_DEFAULTS: Record<SliSettingKey, string> = {
  usppi_name: "JUPITER RESEARCH SERVICES", usppi_address: "3 KELLOGG CT, STE# 10, EDISON, NJ 08817", ein: "320719122",
  email: "projects@jrsllc.com", phone: "8482481611", officer: "Pratik Shah", title: "Director",
  state_origin: "NJ", forwarder: "Marken", instructions: "",
};

export function getSliSettings(): Record<SliSettingKey, string> {
  const out = { ...SLI_DEFAULTS };
  for (const r of all<{ key: string; value: string }>("SELECT key, value FROM erp_settings WHERE key LIKE 'sli.%'")) {
    const k = r.key.slice(4) as SliSettingKey;
    if (k in out) out[k] = r.value;
  }
  return out;
}
export function setSliSetting(key: SliSettingKey, value: string) {
  run("INSERT INTO erp_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", `sli.${key}`, value);
}

const US = /^(us|usa|u\.s\.a?\.?|united states( of america)?)$/i;
const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const kg = (n: number) => String(Math.round(n * 1000) / 1000);

/** The SLI as the ERP would fill it in for this shipment (nothing saved). */
export function autoSli(shipmentId: string): SliData | null {
  const sh = get<{ id: string; number: string; so_id: string; carrier: string | null; waybill: string | null }>(
    "SELECT id, number, so_id, carrier, waybill FROM erp_shipments WHERE id = ?", shipmentId);
  if (!sh) return null;
  const so = get<{ number: string | null; customer_po: string | null; ship_to: string | null; currency: string | null; account_name: string | null; country: string | null }>(
    `SELECT so.number, so.customer_po, so.ship_to, so.currency, a.name AS account_name, a.country
       FROM sales_orders so LEFT JOIN accounts a ON a.id = so.account_id WHERE so.id = ?`, sh.so_id);
  const set = getSliSettings();
  // Rate of the order's currency against the base currency (USD in the CRM): value in US dollars.
  const rate = get<{ rate: number }>("SELECT rate FROM currencies WHERE code = ?", so?.currency ?? "USD")?.rate || 1;

  // What is in the shipment: its picks; before picking, what is left on the order.
  type Row = { product_id: string | null; name: string; qty: number; unit_price: number | null; uom: string | null; hts: string | null;
    weight_g: number | null; weight_kg: number | null; country: string | null; hazmat: number | null };
  const cols = `p.name, p.uom, p.hts_code AS hts, p.weight_g, p.weight_kg, i.country_of_origin AS country, i.hazmat`;
  let rows = all<Row>(
    `SELECT pk.product_id, ${cols}, SUM(pk.qty) AS qty, MAX(l.unit_price) AS unit_price
       FROM erp_picks pk JOIN products p ON p.id = pk.product_id LEFT JOIN erp_items i ON i.product_id = pk.product_id
       LEFT JOIN sales_order_items l ON l.id = pk.so_item_id
      WHERE pk.shipment_id = ? AND pk.status <> 'Cancelled' GROUP BY pk.product_id ORDER BY p.name`, sh.id);
  if (!rows.length) {
    rows = all<Row>(
      `SELECT l.product_id, COALESCE(p.name, l.description, 'Product') AS name, p.uom, p.hts_code AS hts, p.weight_g, p.weight_kg,
              i.country_of_origin AS country, i.hazmat, l.quantity AS qty, l.unit_price
         FROM sales_order_items l LEFT JOIN products p ON p.id = l.product_id LEFT JOIN erp_items i ON i.product_id = l.product_id
        WHERE l.sales_order_id = ? ORDER BY l.position, l.rowid`, sh.so_id);
  }
  let lines: SliLine[] = rows.map((r) => {
    const w = r.weight_g != null ? (r.weight_g * r.qty) / 1000 : r.weight_kg != null ? r.weight_kg * r.qty : null;
    return {
      df: r.country ? (US.test(r.country.trim()) ? "D" : "F") : "",
      hts: r.hts ?? "", description: r.name, qty: String(r.qty), uom: r.uom ?? "", ddtc: "",
      weight_kg: w != null ? kg(w) : "", eccn: "EAR99", sme: "", license: "NLR",
      value_usd: r.unit_price != null ? money((r.unit_price * r.qty) / rate) : "", license_value: "NA",
    };
  });
  // More kinds than rows on the form: one row per Schedule B / HTS number and D/F, as AES reports them.
  if (lines.length > SLI_ROWS) {
    const groups = new Map<string, SliLine>();
    for (const l of lines) {
      const k = `${l.df}|${l.hts}`;
      const g = groups.get(k);
      if (!g) { groups.set(k, { ...l }); continue; }
      g.description = `${g.description}; ${l.description}`;
      g.qty = String(Number(g.qty || 0) + Number(l.qty || 0));
      g.weight_kg = g.weight_kg && l.weight_kg ? kg(Number(g.weight_kg) + Number(l.weight_kg)) : "";
      g.value_usd = g.value_usd && l.value_usd ? money(Number(g.value_usd) + Number(l.value_usd)) : "";
      if (g.uom !== l.uom) g.uom = "";
    }
    lines = [...groups.values()];
  }
  const shipTo = (so?.ship_to ?? "").trim();
  return {
    usppi_name: set.usppi_name, usppi_address: set.usppi_address, freight_name: set.usppi_name, freight_address: "",
    forwarder: set.forwarder || sh.carrier || "",
    ein: set.ein, related: "Non-Related", usppi_ref: sh.waybill || sh.number, routed: "No",
    consignee: so?.account_name && !shipTo.toLowerCase().startsWith(so.account_name.toLowerCase()) ? [so.account_name, shipTo].filter(Boolean).join("\n") : shipTo || (so?.account_name ?? ""), consignee_type: "Other/Unknown", intermediate: "",
    state_origin: set.state_origin, country_dest: so?.country ?? "",
    hazmat: rows.some((r) => r.hazmat) ? "Yes" : "No", in_bond: "", entry_no: "", ftz: "", tib: "",
    instructions: [set.instructions, so?.number && `Sales order ${so.number}`, so?.customer_po && `Customer PO ${so.customer_po}`, sh.waybill && `AWB ${sh.waybill}`].filter(Boolean).join("\n"),
    lines,
    ddtc_reg: "", eligible: "No", box32: false, box33: true,
    email: set.email, phone: set.phone, officer: set.officer, signature: set.officer.toUpperCase(), title: set.title,
    date: new Date().toISOString().slice(0, 10), esign: !!set.officer,
  };
}

/** The saved SLI of a shipment, or the automatic one. */
export function getSli(shipmentId: string): { data: SliData; saved: { by: string | null; at: string } | null } | null {
  const row = get<{ data: string; updated_by: string | null; updated_at: string }>("SELECT data, updated_by, updated_at FROM erp_slis WHERE shipment_id = ?", shipmentId);
  if (row) {
    try {
      const auto = autoSli(shipmentId);
      return { data: { ...(auto ?? {}), ...JSON.parse(row.data) } as SliData, saved: { by: row.updated_by, at: row.updated_at } };
    } catch { /* fall back to automatic */ }
  }
  const data = autoSli(shipmentId);
  return data ? { data, saved: null } : null;
}

/* ---------------- The Excel form ---------------- */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const colNum = (ref: string) => ref.match(/^[A-Z]+/)![0].split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

/** Writes text into a cell of the sheet XML, keeping the cell's style (creates the cell in its row if missing). */
function setCell(xml: string, ref: string, text: string): string {
  const cell = (s: string | undefined) => `<c r="${ref}"${s ?? ""} t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
  const re = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`);
  if (re.test(xml)) return xml.replace(re, (_m, attrs: string) => cell(attrs.replace(/ t="[^"]*"/, "")));
  const row = ref.match(/\d+$/)![0];
  const rowRe = new RegExp(`(<row r="${row}"[^>]*?)(/>|>([\\s\\S]*?)</row>)`);
  const m = xml.match(rowRe);
  if (!m) return xml; // row not in the sheet: nothing to write into
  const cells = m[3] ?? "";
  const parts = [...cells.matchAll(/<c r="([A-Z]+)\d+"[\s\S]*?(?:\/>|<\/c>)/g)];
  const after = parts.find((p) => colNum(p[1]) > colNum(ref));
  const body = after ? cells.replace(after[0], cell(undefined) + after[0]) : cells + cell(undefined);
  return xml.replace(rowRe, `${m[1]}>${body}</row>`);
}

/** Tick boxes of the form: shape id in the drawing → what ticks it. */
function ticks(d: SliData): number[] {
  const on: number[] = [];
  if (d.box32) on.push(3122);
  if (d.box33) on.push(3124);
  if (d.esign) on.push(3125);
  if (d.eligible === "Yes") on.push(3179); else if (d.eligible === "No") on.push(3180);
  if (d.tib === "Yes") on.push(3206); else if (d.tib === "No") on.push(3203);
  on.push(...({ "Direct Consumer": [3212], "Government Entity": [3216], "Reseller": [3220], "Other/Unknown": [3222] }[d.consignee_type] ?? []));
  if (d.related === "Related") on.push(3228); else if (d.related === "Non-Related") on.push(3229);
  if (d.routed === "Yes") on.push(3230); else if (d.routed === "No") on.push(3231);
  if (d.hazmat === "Yes") on.push(3242); else if (d.hazmat === "No") on.push(3243);
  return on;
}

const linesOf = (s: string, n: number) => {
  const l = s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  return l.length > n ? [...l.slice(0, n - 1), l.slice(n - 1).join(", ")] : l;
};

export function sliXlsx(d: SliData): Buffer {
  const files = readZip(readFileSync(path.join(process.cwd(), "templates", "sli-marken.xlsx")));
  const file = (name: string) => files.find((f) => f.name === name)!;
  let sheet = file("xl/worksheets/sheet1.xml").data.toString("utf8");
  const put = (ref: string, v: string | null | undefined) => { if (v != null && v !== "") sheet = setCell(sheet, ref, v); };
  const block = (col: string, firstRow: number, n: number, text: string) => linesOf(text, n).forEach((v, i) => put(`${col}${firstRow + i}`, v));

  put("A3", d.usppi_name); block("A", 5, 3, d.usppi_address);
  put("E3", d.freight_name); block("E", 5, 3, d.freight_address);
  block("J", 3, 5, d.forwarder);
  put("C8", d.ein); put("C9", d.usppi_ref);
  block("A", 11, 4, d.consignee); block("J", 11, 4, d.intermediate);
  put("D15", d.state_origin); put("D16", d.country_dest);
  put("J15", d.in_bond); put("J16", d.entry_no); put("J17", d.ftz);
  if (d.instructions.trim()) put("A18", `INSTRUCTIONS TO FORWARDER: ${d.instructions.replace(/\s*\n\s*/g, " · ")}`);
  d.lines.slice(0, SLI_ROWS).forEach((l, i) => {
    const r = 20 + i;
    put(`A${r}`, l.df);
    put(`B${r}`, [l.hts, l.description].filter(Boolean).join(" · "));
    put(`D${r}`, [l.qty, l.uom].filter(Boolean).join(" "));
    put(`E${r}`, l.ddtc); put(`F${r}`, l.weight_kg); put(`G${r}`, l.eccn); put(`H${r}`, l.sme);
    put(`I${r}`, l.license); put(`L${r}`, l.value_usd); put(`M${r}`, l.license_value);
  });
  put("E25", d.ddtc_reg);
  put("D29", d.email); put("K29", d.phone);
  put("G30", d.officer); put("C31", d.signature); put("H31", d.title); put("M31", /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? `${d.date.slice(5, 7)}/${d.date.slice(8, 10)}/${d.date.slice(0, 4)}` : d.date);
  file("xl/worksheets/sheet1.xml").data = Buffer.from(sheet, "utf8");

  // Tick boxes: checked in the control's properties and in its drawing.
  const on = ticks(d);
  const rels = file("xl/worksheets/_rels/sheet1.xml.rels").data.toString("utf8");
  const relTarget = Object.fromEntries([...rels.matchAll(/Id="(\w+)"[^>]*Target="([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const ctrlOf = Object.fromEntries([...sheet.matchAll(/<control shapeId="(\d+)" r:id="(\w+)"/g)].map((m) => [Number(m[1]), relTarget[m[2]]]));
  const vml = file("xl/drawings/vmlDrawing1.vml");
  let v = vml.data.toString("utf8");
  for (const id of on) {
    const target = ctrlOf[id];
    if (target) {
      const f = file(`xl/${target.replace(/^\.\.\//, "")}`);
      if (f) f.data = Buffer.from(f.data.toString("utf8").replace(/ checked="\w+"/, "").replace("<formControlPr ", '<formControlPr checked="Checked" '), "utf8");
    }
    v = v.replace(new RegExp(`(<v:shape id="_x0000_s${id}"[\\s\\S]*?)(</x:ClientData>)`), (_m, a: string, b: string) => (/x:Checked/.test(a) ? a : `${a}<x:Checked>1</x:Checked>`) + b);
  }
  vml.data = Buffer.from(v, "utf8");
  return writeZip(files);
}
