"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScanInput } from "@/components/scanner";
import { parseGs1, ndcMatches } from "@/lib/gs1";
import { daysUntil } from "@/lib/dates";
import { findReceiptProduct, lookupCode, setReceiveZone } from "@/lib/actions/lookup";
import { ZONES } from "@/lib/inventory/constants";
import type { LookupChoice } from "@/lib/product-register";
import { FindProduct, RegisterChoices } from "./find-product";

export type LineOption = {
  id: string; product_id: string; name: string; material: string | null; gtin: string | null; codes: string[]; ndc: string | null;
  ordered: number; remaining: number; units_per_case: number | null; lot_controlled: boolean; serial_controlled: boolean;
  min_shelf_life_days: number; po_lot: string | null; ready: string | null;
  bins: { id: string; label: string }[];
  /** What the Product Master already has for the Goods Receipt Report; a missing value is asked on the line. */
  master: { manufacturer: string | null; country: string | null; weight_g: number | null; length_cm: number | null; width_cm: number | null; height_cm: number | null };
};
type Det = { manufacturer: string; country: string; weight_g: string; length_cm: string; width_cm: string; height_cm: string };
const NO_DET: Det = { manufacturer: "", country: "", weight_g: "", length_cm: "", width_cm: "", height_cm: "" };
/** Detail fields the master is missing for this product. */
const missingDet = (l: LineOption | null) => (l ? (Object.keys(NO_DET) as (keyof Det)[]).filter((k) => l.master[k] == null || l.master[k] === "") : []);

const IN = 2.54;
const DIMS = ["length_cm", "width_cm", "height_cm"] as const;
/** Dimensions are typed in inches; the Product Master keeps centimetres. */
const toCm = (v: string | undefined) => (v && Number(v) > 0 ? String(Math.round(Number(v) * IN * 100) / 100) : v ?? "");
const inch = (cm: number) => Math.round((cm / IN) * 100) / 100;
const NEEDS_ZONE = "Set the storage zone on this item first (Items).";

const field = "min-h-12 w-full rounded-xl border border-line bg-surface px-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30";

type Group = {
  key: string; lineId: string; linkCode: string; gtin: string; lot: string; expiry: string; mfg: string; qty: string;
  serials: string[]; bin: string; warn: string | null; det?: Det;
};

/**
 * Open the box and scan every pack, as fast as you like (camera stays on; a handheld scanner works too). Each scan
 * lands in a list grouped by product + lot: the count goes up and the serial is kept. Check the list, then add all
 * the lines with one tap. The server checks everything again (PO quantity, shelf life, serials, EPCIS, bins).
 * epcis: "gtin|serial" → lot from the supplier's EPCIS file, for an instant check.
 */
export function AddLine({ receiptId, lines: given, action, initialCode, epcis = {}, noPo = false, step, submitLabel }: {
  noPo?: boolean;
  /** Step-by-step receiving: which "scan product n" step this list belongs to. */
  step?: string; submitLabel?: string;
  receiptId: string; lines: LineOption[]; action: (fd: FormData) => void; initialCode?: string; epcis?: Record<string, string>;
}) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Receipt without PO: products found in the CRM product master by the scanned code (beyond the list loaded with the page).
  const [extra, setExtra] = useState<LineOption[]>([]);
  const extraRef = useRef<LineOption[]>([]);
  // A scanned code that isn't in the master: the FDA package, to add to the master with one tap.
  const [addFor, setAddFor] = useState<{ key: string; code: string; choices: LookupChoice[] } | null>(null);
  const addOptions = (opts: LineOption[]) => {
    extraRef.current = [...extraRef.current, ...opts.filter((o) => !extraRef.current.some((x) => x.id === o.id))];
    setExtra(extraRef.current);
  };
  // A storage zone set on the line: new bins for that product.
  const [zoned, setZoned] = useState<Record<string, { bins: LineOption["bins"]; ready: string | null }>>({});
  const all = extra.length ? [...given, ...extra.filter((x) => !given.some((y) => y.id === x.id))] : given;
  const lines = all.map((l) => (zoned[l.product_id] ? { ...l, ...zoned[l.product_id] } : l));
  const byId = (id: string) => lines.find((l) => l.id === id) ?? null;
  const zoneSet = (productId: string, bins: LineOption["bins"], ready: string | null) => {
    setZoned((z) => ({ ...z, [productId]: { bins, ready } }));
    publish(ref.current.map((g) => (byId(g.lineId)?.product_id === productId && !g.bin ? { ...g, bin: bins[0]?.id ?? "" } : g)));
  };
  // Scans arrive faster than React re-renders: work on a ref, then publish.
  const ref = useRef<Group[]>([]);
  // The list is kept in this tab while adding: if the server refuses it (err=…), it comes back to be fixed.
  const store = `m365-scan-${receiptId}`;
  const publish = (g: Group[]) => {
    ref.current = g;
    setGroups(g);
    try { if (g.length) sessionStorage.setItem(store, JSON.stringify(g)); else sessionStorage.removeItem(store); } catch { /* private mode */ }
  };
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(store);
      if (saved && new URLSearchParams(location.search).has("err")) {
        const g = JSON.parse(saved) as Group[];
        ref.current = g;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setGroups(g);
      } else sessionStorage.removeItem(store);
    } catch { /* ignore */ }
  }, [store]);
  const update = (key: string, patch: Partial<Group>) => publish(ref.current.map((g) => (g.key === key ? { ...g, ...patch } : g)));
  // A product detail typed once counts for every line of the same product.
  const setDet = (productId: string, k: keyof Det, v: string) =>
    publish(ref.current.map((g) => (byId(g.lineId)?.product_id === productId ? { ...g, det: { ...(g.det ?? NO_DET), [k]: v } } : g)));

  const onScan = useCallback((code: string) => {
    const g = parseGs1(code);
    const cur = ref.current;
    const lines = [...given, ...extraRef.current];
    const known = (c?: string) => (c ? lines.find((l) => l.gtin === c || l.codes.includes(c)) : undefined);
    let match: LineOption | undefined;
    if (g.gtin || g.nhrn) {
      match = known(g.gtin) || known(g.nhrn) || lines.find((l) => (!l.gtin || l.gtin === g.gtin) && (ndcMatches(g, l.ndc) || (!!g.nhrn && ndcMatches({ plain: g.nhrn }, l.ndc)) || (!!g.nhrn && l.material === g.nhrn)));
    } else if (g.plain) {
      const digits = g.plain.replace(/\D/g, "");
      match = known(g.plain) || lines.find((l) => (digits && ndcMatches({ plain: g.plain }, l.ndc)) || (l.material && l.material === g.plain));
      if (!match) {
        // Only a serial (second label on serialised packs): goes with the last group scanned.
        const last = cur[cur.length - 1];
        if (last && !last.serials.includes(g.plain)) { update(last.key, { serials: [...last.serials, g.plain] }); return; }
        setMsg({ kind: "err", text: noPo ? `"${g.plain}" doesn't match any product.` : `"${g.plain}" doesn't match any line on this PO.` });
        return;
      }
    } else return;

    const hasEpcis = Object.keys(epcis).length > 0;
    if (hasEpcis && g.serial && g.gtin) {
      const k = `${g.gtin}|${g.serial}`;
      if (!(k in epcis)) { setMsg({ kind: "err", text: `Serial ${g.serial} is NOT in the EPCIS file. Possible suspect product (DSCSA): set this pack aside and tell QA.` }); return; }
      if (epcis[k] && g.lot && epcis[k] !== g.lot) { setMsg({ kind: "err", text: `EPCIS says lot ${epcis[k]} for serial ${g.serial}, the pack says ${g.lot}. Set it aside and tell QA.` }); return; }
    }
    if (g.serial && cur.some((x) => x.serials.includes(g.serial!))) { setMsg({ kind: "err", text: `Serial ${g.serial} is already scanned. Same pack twice?` }); return; }

    const unknownCode = match ? "" : (g.gtin ?? g.nhrn ?? "");
    const key = `${match?.id ?? `code:${unknownCode}`}|${g.lot ?? ""}|${g.expiry ?? ""}`;
    const add = g.serial ? 1 : g.count ? g.count : g.sscc && match?.units_per_case ? match.units_per_case : 1;
    const ex = cur.find((x) => x.key === key);
    const left = daysUntil(g.expiry);
    const warn = match && left != null && left < match.min_shelf_life_days ? `Short expiry: ${left} days left, minimum ${match.min_shelf_life_days}. Set these aside and tell QA.` : null;
    if (ex) {
      update(key, { qty: String(Number(ex.qty || 0) + add), serials: g.serial ? [...ex.serials, g.serial] : ex.serials });
    } else {
      publish([...cur, {
        key, lineId: match?.id ?? "", linkCode: unknownCode, gtin: g.gtin ?? "", lot: g.lot ?? "", expiry: g.expiry ?? "", mfg: g.mfgDate ?? "",
        qty: String(add), serials: g.serial ? [g.serial] : [], bin: match?.bins[0]?.id ?? "", warn,
      }]);
      if (!match && noPo) {
        // Pull the product from the CRM product master by the code: nothing to type or search.
        findReceiptProduct(receiptId, code).then(({ options, fda, choices }) => {
          if (options.length) {
            addOptions(options);
            if (options.length === 1) {
              const o = options[0];
              update(key, { lineId: o.id, linkCode: "", bin: o.bins[0]?.id ?? "" });
              setMsg({ kind: "ok", text: `✓ ${o.name}${g.lot ? ` · lot ${g.lot}` : ""}${g.serial ? ` · serial ${g.serial}` : ""} (from the product master)` });
            } else setMsg({ kind: "err", text: `Code ${unknownCode} fits ${options.length} products in the master: choose the right one in the list.` });
          } else {
            setMsg({ kind: "err", text: choices.length
              ? `Code ${unknownCode} isn't in the Product Master yet. The FDA knows it: check it is the same pack, then add it below.`
              : `Code ${unknownCode} isn't in the Product Master. Use “Find the product” below to search by name.` });
            if (fda) setNote(`${unknownCode}: ${fda}`);
            if (choices.length) setAddFor({ key, code: unknownCode, choices });
          }
        }).catch(() => {});
      } else if (!match) lookupCode(unknownCode).then((info) => { if (info) setNote(`${unknownCode}: ${info}`); }).catch(() => {});
    }
    setNote(g.linear ? "That was the long (UPC) barcode: it has no lot, expiry or serial. Scan the square 2D code, or type lot and expiry in the list."
      : g.guessed ? "The scanner didn't send the separator between fields: check lot and serial in the list." : null);
    setMsg(match
      ? { kind: warn ? "err" : "ok", text: warn ?? `✓ ${match.name}${g.lot ? ` · lot ${g.lot}` : ""}${g.serial ? ` · serial ${g.serial}` : ""}${hasEpcis && g.serial ? " · in EPCIS ✓" : ""}` }
      : noPo ? { kind: "ok", text: `Looking up ${unknownCode} in the product master…` }
      : { kind: "err", text: `Code ${unknownCode} isn't linked to a line on this PO yet: choose it in the list (check the name on the pack). The code is linked when you add.` });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [given, epcis, noPo, receiptId]);

  // A product scanned on the Receive page (to find its PO) counts as the first pack. Step by step, it was kept in
  // this tab while the box questions were answered (RememberScan) and comes back at "Product 1".
  const first = useRef(false);
  useEffect(() => {
    if (first.current) return;
    let c = initialCode;
    if (!c && step === "scan_1") { try { c = sessionStorage.getItem(`m365-first-${receiptId}`) ?? undefined; } catch { /* private mode */ } }
    if (!c) return;
    first.current = true;
    try { sessionStorage.removeItem(`m365-first-${receiptId}`); } catch { /* ignore */ }
    onScan(c);
  }, [initialCode, onScan, step, receiptId]);

  const totalPacks = groups.reduce((a, g) => a + (Number(g.qty) || 0), 0);
  const batch = groups.map((g) => ({
    po_item_id: g.lineId, link_code: g.linkCode, gtin: g.gtin, qty: g.qty, lot: g.lot, expiry: g.expiry, mfg_date: g.mfg, serials: g.serials.join(" "), location_id: g.bin, ...(g.det ?? {}),
    ...(g.det ? Object.fromEntries(DIMS.map((k) => [k, toCm(g.det![k])])) : {}),
  }));
  const lineReady = (g: Group) => {
    const l = byId(g.lineId);
    if (!l || !(Number(g.qty) > 0) || !g.bin) return false;
    if (l.lot_controlled && (!g.lot || !g.expiry)) return false;
    return missingDet(l).every((k) => (k === "manufacturer" || k === "country" ? !!g.det?.[k]?.trim() : Number(g.det?.[k]) > 0));
  };
  const ready = groups.length > 0 && groups.every(lineReady);

  return (
    <div className="space-y-3">
      <ScanInput twoD continuous onScan={onScan} placeholder="Scan the square 2D code on each pack" />
      <p className="text-sm text-ink-3">Camera: it stays on. Hold the packs in view one after another (or several at once on Android) and press Stop when done. A handheld scanner works too: just keep scanning.</p>
      {note && <p role="note" className="rounded-xl bg-warn-soft px-4 py-3 font-medium text-warn">{note}</p>}
      {addFor && (
        <RegisterChoices receiptId={receiptId} choices={addFor.choices} onAdded={(o, text) => {
          addOptions([o]);
          if (ref.current.some((g) => g.key === addFor.key)) update(addFor.key, { lineId: o.id, linkCode: "", bin: o.bins[0]?.id ?? "" });
          setAddFor(null); setNote(null);
          setMsg({ kind: "ok", text: `✓ ${text}` });
        }} />
      )}
      {msg && <p role="status" className={`rounded-xl px-4 py-3 font-medium ${msg.kind === "ok" ? "bg-good-soft text-good" : "bg-danger-soft text-danger"}`}>{msg.text}</p>}

      {groups.length > 0 && (
        <form action={action} onSubmit={() => setBusy(true)} className="space-y-3">
          <input type="hidden" name="receipt_id" value={receiptId} />
          <input type="hidden" name="batch" value={JSON.stringify(batch)} />
          {step && <input type="hidden" name="step" value={step} />}
          <p className="text-lg"><b className="text-2xl">{totalPacks}</b> pack(s) scanned in <b>{groups.length}</b> line(s) (one per product and lot).</p>
          <ul className="space-y-3">
            {groups.map((g, i) => {
              const l = byId(g.lineId);
              const over = l && l.ordered < 1e8 && Number(g.qty) > l.remaining;
              return (
                <li key={g.key} className={`rounded-xl border-2 p-3 ${g.warn || over || !g.lineId ? "border-danger/50" : "border-line"}`}>
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <b>{i + 1}.</b>
                    {l ? <b className="flex-1">{l.name}</b> : (
                      <select value={g.lineId} onChange={(e) => { const nl = byId(e.target.value); update(g.key, { lineId: e.target.value, bin: nl?.bins[0]?.id ?? "" }); }} className={`${field} flex-1`} aria-label="Product">
                        <option value="">{g.linkCode ? `Code ${g.linkCode}: which ${noPo ? "product" : "PO line"} is it?` : `Choose the ${noPo ? "product" : "PO line"}…`}</option>
                        {lines.map((x) => <option key={x.id} value={x.id} disabled={x.remaining <= 0}>{x.name}{x.material ? ` (${x.material})` : ""}</option>)}
                      </select>
                    )}
                    <button type="button" onClick={() => publish(ref.current.filter((x) => x.key !== g.key))} className="min-h-10 rounded-lg px-3 text-sm font-medium text-danger hover:bg-danger-soft">Remove</button>
                  </div>
                  {g.warn && <p className="mb-2 text-sm font-medium text-danger">{g.warn}</p>}
                  {over && <p className="mb-2 text-sm font-medium text-danger">Only {l!.remaining} left on the PO line: extra packs are a discrepancy, tell QA.</p>}
                  {l?.ready === NEEDS_ZONE ? <ZonePicker receiptId={receiptId} productId={l.product_id} onSet={(bins, ready) => zoneSet(l.product_id, bins, ready)} />
                    : l?.ready && <p className="mb-2 text-sm text-warn">{l.ready}</p>}
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                    <label className="block"><span className="text-xs font-semibold text-ink-2">Lot{l?.po_lot ? ` (PO: ${l.po_lot})` : ""}</span>
                      <input value={g.lot} onChange={(e) => update(g.key, { lot: e.target.value })} className={field} autoComplete="off" /></label>
                    <label className="block"><span className="text-xs font-semibold text-ink-2">Expiry</span>
                      <input type="date" value={g.expiry} onChange={(e) => update(g.key, { expiry: e.target.value })} className={field} /></label>
                    <label className="block"><span className="text-xs font-semibold text-ink-2">Mfg. date{!g.mfg ? " (if on the pack; empty = N/A)" : ""}</span>
                      <input type="date" value={g.mfg} onChange={(e) => update(g.key, { mfg: e.target.value })} className={field} /></label>
                    <label className="block"><span className="text-xs font-semibold text-ink-2">Quantity</span>
                      <input type="number" min={1} step="any" inputMode="decimal" value={g.qty} onChange={(e) => update(g.key, { qty: e.target.value })} className={field} /></label>
                    <label className="block"><span className="text-xs font-semibold text-ink-2">Quarantine bin</span>
                      <select value={g.bin} onChange={(e) => update(g.key, { bin: e.target.value })} className={field}>
                        {!l?.bins.length && <option value="">{l ? "No matching bin (Settings)" : "Choose the product first"}</option>}
                        {l?.bins.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                      </select></label>
                  </div>
                  {l && <DetailFields l={l} det={g.det ?? NO_DET} onChange={(k, v) => setDet(l.product_id, k, v)} />}
                  {g.serials.length > 0 && (
                    <details className="mt-2 text-sm"><summary className="cursor-pointer text-ink-2">{g.serials.length} serial number(s)</summary>
                      <p className="mt-1 font-mono">{g.serials.join(", ")}</p></details>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button disabled={!ready || busy} className="inline-flex min-h-14 items-center justify-center rounded-xl bg-accent px-6 text-lg font-semibold text-accent-ink disabled:opacity-50">
              {busy ? "Adding…" : submitLabel ? `${submitLabel} (${totalPacks} pack(s))` : `Add all ${totalPacks} pack(s) to the receipt`}
            </button>
            <button type="button" onClick={() => { publish([]); setMsg(null); setNote(null); }} className="min-h-14 rounded-xl border border-line px-4 font-semibold hover:bg-surface-2">Clear list</button>
          </div>
          {!ready && <p className="text-sm text-ink-3">Each line needs a product, lot, expiry, quantity, bin and any product details marked *.</p>}
        </form>
      )}

      <details className="rounded-xl border border-line p-3">
        <summary className="cursor-pointer font-medium text-accent">No barcode? Find the product</summary>
        <div className="mt-3">
          <FindProduct receiptId={receiptId} noPo={noPo} lines={lines} onPick={(o, text) => {
            addOptions([o]);
            publish([...ref.current, { key: `hand:${o.id}:${Date.now()}`, lineId: o.id, linkCode: "", gtin: "", lot: "", expiry: "", mfg: "", qty: "", serials: [], bin: o.bins[0]?.id ?? "", warn: null }]);
            setMsg({ kind: "ok", text: `✓ ${text ?? o.name} Type the lot, expiry and quantity in the list.` });
          }} />
        </div>
      </details>
    </div>
  );
}

/** No storage zone on the item yet: choose it here (it picks the quarantine bin). */
function ZonePicker({ receiptId, productId, onSet }: { receiptId: string; productId: string; onSet: (bins: LineOption["bins"], ready: string | null) => void }) {
  const [zone, setZone] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setErr(null);
    const r = await setReceiveZone(receiptId, productId, zone).catch(() => ({ ok: false as const, error: "Couldn't reach the server. Try again." }));
    setBusy(false);
    if (r.ok) onSet(r.bins, r.ready); else setErr(r.error);
  };
  return (
    <div className="mb-2 rounded-lg bg-warn-soft p-2 text-sm">
      <p className="mb-2 font-medium text-warn">No storage zone on this item yet. How must it be stored? (see the pack)</p>
      <div className="flex flex-wrap gap-2">
        <select value={zone} onChange={(e) => setZone(e.target.value)} className={`${field} flex-1`} aria-label="Storage zone">
          <option value="">Choose the temperature…</option>
          {ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
        </select>
        <button type="button" disabled={!zone || busy} onClick={save} className="min-h-12 rounded-xl bg-accent px-4 font-semibold text-accent-ink disabled:opacity-50">{busy ? "Saving…" : "Set zone"}</button>
      </div>
      {err && <p className="mt-1 font-medium text-danger">{err}</p>}
    </div>
  );
}

/** The Goods Receipt Report details of one product: what the master has, and inputs for what it is missing. */
function DetailFields({ l, det, onChange }: { l: LineOption; det: Det; onChange: (k: keyof Det, v: string) => void }) {
  const miss = missingDet(l);
  const m = l.master;
  const known = [m.manufacturer, m.country && `made in ${m.country}`, m.weight_g != null && `${m.weight_g} g`,
    m.length_cm != null && m.width_cm != null && m.height_cm != null && `${inch(m.length_cm)} × ${inch(m.width_cm)} × ${inch(m.height_cm)} in`].filter(Boolean);
  const labels: Record<keyof Det, string> = { manufacturer: "Manufacturer", country: "Country of origin", weight_g: "Weight of one pack (g)", length_cm: "Length (in)", width_cm: "Width (in)", height_cm: "Height (in)" };
  return (
    <div className="mt-2 text-sm">
      {known.length > 0 && <p className="text-ink-2">From the product master: {known.join(" · ")}</p>}
      {miss.length > 0 && (
        <div className="mt-2 rounded-lg bg-warn-soft p-2">
          <p className="mb-2 font-medium text-warn">Not in the product master yet: measure / read it from the pack once (it is saved for next time).</p>
          <div className="grid grid-cols-2 gap-2">
            {miss.map((k) => (
              <label key={k} className={`block ${k === "manufacturer" || k === "country" ? "col-span-2" : ""}`}><span className="text-xs font-semibold text-ink-2">{labels[k]} *</span>
                <input value={det[k]} onChange={(e) => onChange(k, e.target.value)} required autoComplete="off"
                  type={k === "manufacturer" || k === "country" ? "text" : "number"} step="any" min={0} inputMode={k === "manufacturer" || k === "country" ? "text" : "decimal"} className={field} /></label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Keeps the pack scanned on the Receive page in this tab until the "Product 1" step (receiving step by step). */
export function RememberScan({ receiptId, code }: { receiptId: string; code: string }) {
  useEffect(() => { try { sessionStorage.setItem(`m365-first-${receiptId}`, code); } catch { /* private mode */ } }, [receiptId, code]);
  return null;
}
