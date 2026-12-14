"use client";
import { useEffect, useRef, useState } from "react";
import { ScanInput } from "@/components/scanner";
import { parseGs1, ndcMatches } from "@/lib/gs1";

export type ReturnProduct = {
  id: string; name: string; material: string | null; gtin: string | null; codes: string[]; lot_controlled: boolean;
  bins: { id: string; label: string }[];
};

type Row = {
  key: string; product_id: string; lot: string; expiry: string; kit: string; qty: string;
  use_state: string; sealed: string; damaged: string; contaminated: string; remark: string; location_id: string;
};

const field = "min-h-11 w-full rounded-lg border border-line bg-surface px-2 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30";
const STATES = ["Unused", "Used", "Opened", "Partly used"];

/**
 * Scan every returned unit (camera stays on, or a handheld scanner). A unit with a serial / kit number gets its own
 * row; units without one are counted per product + lot. The answers in "For every new scan" (state, sealed, damaged,
 * bin) are filled in for each new row, so only the odd one needs changing. Check the list, then add all at once.
 * mode "expected" is the site's list (FRM/OPS/023 section 2): no condition or bin.
 */
export function ReturnScan({ returnId, mode, products, action }: {
  returnId: string; mode: "expected" | "received"; products: ReturnProduct[]; action: (fd: FormData) => void;
}) {
  const recv = mode === "received";
  const [rows, setRows] = useState<Row[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dflt, setDflt] = useState({ use_state: recv ? "Unused" : "", sealed: recv ? "yes" : "", damaged: recv ? "no" : "", location_id: "" });
  const ref = useRef<Row[]>([]);
  // Row keys: a counter (restored rows keep theirs, new ones count on from the highest).
  const seq = useRef(0);
  const newKey = () => `k${++seq.current}`;
  const store = `m365-return-${mode}-${returnId}`;
  const publish = (r: Row[]) => {
    ref.current = r;
    setRows(r);
    try { if (r.length) sessionStorage.setItem(store, JSON.stringify(r)); else sessionStorage.removeItem(store); } catch { /* private mode */ }
  };
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(store);
      if (saved && new URLSearchParams(location.search).has("err")) {
        const r = JSON.parse(saved) as Row[];
        ref.current = r;
        seq.current = Math.max(0, ...r.map((x) => Number(x.key.slice(1)) || 0));
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setRows(r);
      }
      else sessionStorage.removeItem(store);
    } catch { /* ignore */ }
  }, [store]);

  const product = (id: string) => products.find((p) => p.id === id);
  const binFor = (pid: string, want: string) => {
    const bins = product(pid)?.bins ?? [];
    return bins.some((b) => b.id === want) ? want : bins.length === 1 ? bins[0].id : "";
  };

  function onScan(code: string) {
    const g = parseGs1(code);
    const codes = [g.gtin, g.plain, g.nhrn].filter(Boolean) as string[];
    const hits = products.filter((p) => (p.gtin && codes.includes(p.gtin)) || p.codes.some((c) => codes.includes(c)) || ndcMatches({ gtin: g.gtin, plain: g.plain }, p.material));
    const pid = hits.length === 1 ? hits[0].id : "";
    const lot = g.lot ?? "", expiry = g.expiry ?? "", kit = g.serial ?? "";
    const cur = ref.current;
    if (kit && cur.some((r) => r.kit.toUpperCase() === kit.toUpperCase() && (!pid || r.product_id === pid))) {
      setMsg(`Kit / serial ${kit} is already in the list.`);
      return;
    }
    const same = !kit && pid ? cur.find((r) => !r.kit && r.product_id === pid && r.lot === lot) : undefined;
    if (same) {
      publish(cur.map((r) => (r === same ? { ...r, qty: String((Number(r.qty) || 0) + 1) } : r)));
    } else {
      publish([...cur, {
        key: newKey(), product_id: pid, lot, expiry, kit, qty: "1",
        use_state: dflt.use_state, sealed: dflt.sealed, damaged: dflt.damaged, contaminated: "no", remark: "",
        location_id: recv && pid ? binFor(pid, dflt.location_id) : "",
      }]);
    }
    setMsg(pid ? null : hits.length > 1 ? "That code fits more than one product: choose it in the new row." : `Code not known: choose the product in the new row (${g.gtin ?? g.plain ?? code}).`);
  }

  const set = (key: string, patch: Partial<Row>) => publish(ref.current.map((r) => (r.key === key ? { ...r, ...patch, ...(patch.product_id ? { location_id: binFor(patch.product_id, r.location_id || dflt.location_id) } : {}) } : r)));
  const ready = rows.length > 0 && rows.every((r) => r.product_id && Number(r.qty) > 0 && (!recv || (r.use_state && r.sealed && r.damaged && r.location_id)));
  const units = rows.reduce((a, r) => a + (Number(r.qty) || 0), 0);
  const allBins = [...new Map(products.flatMap((p) => p.bins).map((b) => [b.id, b])).values()];

  return (
    <div className="space-y-3">
      <ScanInput onScan={onScan} continuous twoD={false} autoFocus={false} placeholder="Scan each returned pack / kit (or type the code, then Enter)" />
      {msg && <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm font-medium text-warn">{msg}</p>}

      {recv && (
        <fieldset className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-4">
          <legend className="px-1 text-sm font-semibold text-ink-2">For every new scan</legend>
          <label className="text-sm">State<select className={field} value={dflt.use_state} onChange={(e) => setDflt({ ...dflt, use_state: e.target.value })}>{STATES.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label className="text-sm">Sealed<select className={field} value={dflt.sealed} onChange={(e) => setDflt({ ...dflt, sealed: e.target.value })}><option value="yes">Yes</option><option value="no">No</option></select></label>
          <label className="text-sm">Damaged<select className={field} value={dflt.damaged} onChange={(e) => setDflt({ ...dflt, damaged: e.target.value })}><option value="no">No</option><option value="yes">Yes</option></select></label>
          <label className="text-sm">Returns bin<select className={field} value={dflt.location_id} onChange={(e) => setDflt({ ...dflt, location_id: e.target.value })}><option value="">Choose…</option>{allBins.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select></label>
        </fieldset>
      )}

      {rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((r, i) => {
            const p = product(r.product_id);
            return (
              <li key={r.key} className={`rounded-xl border p-3 ${r.damaged === "yes" || r.contaminated === "yes" ? "border-danger/50 bg-danger-soft/40" : "border-line"}`}>
                <div className="mb-2 flex items-center gap-2">
                  <b className="w-6 text-ink-3">{i + 1}</b>
                  <select className={`${field} flex-1`} value={r.product_id} onChange={(e) => set(r.key, { product_id: e.target.value })}>
                    <option value="">Choose the product…</option>
                    {products.map((x) => <option key={x.id} value={x.id}>{x.name}{x.material ? ` · ${x.material}` : ""}</option>)}
                  </select>
                  <button type="button" className="min-h-11 rounded-lg px-3 text-sm font-semibold text-danger" onClick={() => publish(ref.current.filter((x) => x.key !== r.key))}>Remove</button>
                </div>
                <div className="grid gap-2 sm:grid-cols-4">
                  <label className="text-sm">Lot / batch<input className={field} value={r.lot} onChange={(e) => set(r.key, { lot: e.target.value })} /></label>
                  <label className="text-sm">Expiry<input type="date" className={field} value={r.expiry} onChange={(e) => set(r.key, { expiry: e.target.value })} /></label>
                  <label className="text-sm">Kit no. / ID<input className={field} value={r.kit} onChange={(e) => set(r.key, { kit: e.target.value })} /></label>
                  <label className="text-sm">Quantity<input inputMode="decimal" className={field} value={r.qty} onChange={(e) => set(r.key, { qty: e.target.value })} /></label>
                  <label className="text-sm">{recv ? "State" : "Used / unused"}<select className={field} value={r.use_state} onChange={(e) => set(r.key, { use_state: e.target.value })}>{!recv && <option value="">—</option>}{STATES.map((x) => <option key={x}>{x}</option>)}</select></label>
                  {recv && <>
                    <label className="text-sm">Sealed<select className={field} value={r.sealed} onChange={(e) => set(r.key, { sealed: e.target.value })}><option value="yes">Yes</option><option value="no">No</option></select></label>
                    <label className="text-sm">Damaged / broken<select className={field} value={r.damaged} onChange={(e) => set(r.key, { damaged: e.target.value })}><option value="no">No</option><option value="yes">Yes</option></select></label>
                    <label className="text-sm">Contaminated<select className={field} value={r.contaminated} onChange={(e) => set(r.key, { contaminated: e.target.value })}><option value="no">No</option><option value="yes">Yes</option></select></label>
                    <label className="text-sm sm:col-span-2">Returns bin<select className={field} value={r.location_id} onChange={(e) => set(r.key, { location_id: e.target.value })}>
                      <option value="">{p && !p.bins.length ? "No free returns bin in this zone" : "Choose…"}</option>
                      {(p?.bins ?? []).map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select></label>
                  </>}
                  <label className={`text-sm ${recv ? "sm:col-span-2" : "sm:col-span-3"}`}>Remark{r.damaged === "yes" || r.contaminated === "yes" ? " (required)" : ""}<input className={field} value={r.remark} onChange={(e) => set(r.key, { remark: e.target.value })} /></label>
                </div>
                {p && recv && p.lot_controlled && !r.lot && <p className="mt-1 text-sm text-warn">Lot / batch needed.</p>}
              </li>
            );
          })}
        </ul>
      )}

      <form action={action} onSubmit={() => setBusy(true)} className="flex flex-wrap gap-2">
        <input type="hidden" name="return_id" value={returnId} />
        <input type="hidden" name="batch" value={JSON.stringify(rows.map((r) => ({ ...r, key: undefined })))} />
        <button disabled={!ready || busy} className="inline-flex min-h-12 items-center rounded-xl bg-accent px-5 font-semibold text-accent-ink disabled:opacity-50">
          {busy ? "Adding…" : `Add all ${rows.length ? `${units} unit(s)` : ""} to the ${recv ? "count" : "site's list"}`}
        </button>
        {rows.length > 0 && <button type="button" onClick={() => publish([])} className="inline-flex min-h-12 items-center rounded-xl border border-line px-4 font-semibold">Clear list</button>}
        <button type="button" onClick={() => publish([...ref.current, { key: newKey(), product_id: "", lot: "", expiry: "", kit: "", qty: "1", use_state: dflt.use_state, sealed: dflt.sealed, damaged: dflt.damaged, contaminated: "no", remark: "", location_id: "" }])}
          className="inline-flex min-h-12 items-center rounded-xl border border-line px-4 font-semibold">No barcode? Add a row by hand</button>
      </form>
    </div>
  );
}
