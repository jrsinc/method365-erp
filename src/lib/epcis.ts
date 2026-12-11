// EPCIS file reading for DSCSA receiving. Reads the serials (SGTINs) a supplier says it shipped, with lot and expiry
// from the commissioning event (ILMD) and the case (SSCC) they were packed in. Handles EPCIS 1.2 / 2.0 XML and
// EPCIS 2.0 JSON(-LD), with EPCs as URNs (urn:epc:id:sgtin:…) or GS1 Digital Link URIs (https://…/01/…/21/…).
// Safe on server and client (no Node APIs).
import { gtinCheckDigit } from "./gs1";

export type EpcisItem = { gtin: string; serial: string; lot: string | null; expiry: string | null; parent: string | null; event_time: string | null };
export type EpcisResult = { items: EpcisItem[]; events: number; cases: string[] };

const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
const xmlText = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();

/** urn:epc:id:sgtin:0300780.012345.SERIAL  or  https://id.gs1.org/01/00300781028846/21/SERIAL → GTIN-14 + serial. */
export function parseSgtin(epc: string): { gtin: string; serial: string } | null {
  const e = epc.trim();
  let m = /^urn:epc:id:sgtin:(\d+)\.(\d+)\.(.+)$/i.exec(e);
  if (m) {
    const [, prefix, ref, serial] = m;
    if (prefix.length + ref.length !== 13) return null;
    const body = ref[0] + prefix + ref.slice(1);
    return { gtin: body + gtinCheckDigit(body), serial: decode(serial) };
  }
  m = /\/01\/(\d{14})\/21\/([^/?#]+)/.exec(e);
  if (m) return { gtin: m[1], serial: decode(m[2]) };
  return null;
}

/** urn:epc:id:sscc:0300780.1234567890  or  …/00/{18 digits} → SSCC-18. */
export function parseSscc(epc: string): string | null {
  const e = epc.trim();
  let m = /^urn:epc:id:sscc:(\d+)\.(\d+)$/i.exec(e);
  if (m) {
    const [, prefix, ref] = m;
    if (prefix.length + ref.length !== 17) return null;
    const body = ref[0] + prefix + ref.slice(1);
    return body + gtinCheckDigit(body);
  }
  m = /\/00\/(\d{18})(?:$|[/?#])/.exec(e);
  return m ? m[1] : null;
}

type Ev = { kind: string; epcs: string[]; parent: string | null; lot: string | null; expiry: string | null; time: string | null; bizStep: string | null };

function fromXml(xml: string): Ev[] {
  const out: Ev[] = [];
  const re = /<((?:\w+:)?(ObjectEvent|AggregationEvent|TransformationEvent|TransactionEvent))\b[^>]*>([\s\S]*?)<\/\1>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const body = m[3];
    const tag = (name: string) => { const t = new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(body); return t ? xmlText(t[1]) : null; };
    const epcs = [...body.matchAll(/<(?:\w+:)?epc\b[^>]*>([\s\S]*?)<\/(?:\w+:)?epc>/g)].map((x) => xmlText(x[1]));
    out.push({ kind: m[2], epcs, parent: tag("parentID"), lot: tag("lotNumber"), expiry: tag("itemExpirationDate"), time: tag("eventTime"), bizStep: tag("bizStep") });
  }
  return out;
}

function fromJson(doc: unknown): Ev[] {
  const out: Ev[] = [];
  const list = (doc as { epcisBody?: { eventList?: unknown[] }; eventList?: unknown[] })?.epcisBody?.eventList ?? (doc as { eventList?: unknown[] })?.eventList ?? [];
  const find = (o: unknown, key: string): string | null => {
    if (!o || typeof o !== "object") return null;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (k === key || k.endsWith(`:${key}`)) return typeof v === "string" ? v : null;
      const deep = find(v, key);
      if (deep) return deep;
    }
    return null;
  };
  for (const e of list as Record<string, unknown>[]) {
    const epcs = [...((e.epcList as string[]) ?? []), ...((e.childEPCs as string[]) ?? []), ...((e.inputEPCList as string[]) ?? []), ...((e.outputEPCList as string[]) ?? [])];
    out.push({
      kind: String(e.type ?? e.isA ?? "Event"), epcs, parent: (e.parentID as string) ?? null,
      lot: find(e.ilmd, "lotNumber"), expiry: find(e.ilmd, "itemExpirationDate"), time: (e.eventTime as string) ?? null, bizStep: (e.bizStep as string) ?? null,
    });
  }
  return out;
}

/** Reads an EPCIS document. Returns every SGTIN in it with lot, expiry and case (SSCC) when the file gives them. */
export function parseEpcis(text: string): EpcisResult {
  const t = text.replace(/^﻿/, "").trim();
  let events: Ev[];
  if (t.startsWith("{")) {
    try { events = fromJson(JSON.parse(t)); } catch { throw new Error("This JSON file isn't valid EPCIS."); }
  } else if (t.startsWith("<")) events = fromXml(t);
  else throw new Error("This isn't an EPCIS file (XML or JSON expected).");

  const items = new Map<string, EpcisItem>();
  const cases = new Set<string>();
  const touch = (epc: string, ev: Ev, parent: string | null) => {
    const s = parseSgtin(epc);
    if (!s) return;
    const key = `${s.gtin}|${s.serial}`;
    const cur = items.get(key) ?? { ...s, lot: null, expiry: null, parent: null, event_time: null };
    if (ev.lot) cur.lot = ev.lot;
    if (ev.expiry) cur.expiry = /^\d{4}-\d{2}-\d{2}/.test(ev.expiry) ? ev.expiry.slice(0, 10) : cur.expiry;
    if (parent) cur.parent = parent;
    cur.event_time = cur.event_time ?? ev.time;
    items.set(key, cur);
  };
  for (const ev of events) {
    const parent = ev.parent ? parseSscc(ev.parent) ?? ev.parent : null;
    if (parent && /AggregationEvent/i.test(ev.kind)) cases.add(parent);
    for (const epc of ev.epcs) {
      const sscc = parseSscc(epc);
      if (sscc) { cases.add(sscc); continue; }
      touch(epc, ev, /AggregationEvent/i.test(ev.kind) ? parent : null);
    }
  }
  return { items: [...items.values()], events: events.length, cases: [...cases] };
}
