"use client";
import { useEffect, useRef, useState } from "react";
import { startReceipt } from "@/lib/actions/receiving";

type Hit = { id: string; number: string; supplier: string | null; status: string; ref: string | null; expected: string | null; supplierStatus: string | null; products: { name: string | null; ndc: string | null; qty: number }[] };

/** Search box: matching POs drop down while typing; Enter / Search shows the full list below. */
export function PoSearch({ initial, warehouseId, okStatuses }: { initial: string; warehouseId: string | null; okStatuses: string[] }) {
  const [q, setQ] = useState(initial);
  const [hits, setHits] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await fetch(`/receive/lookup?q=${encodeURIComponent(q.trim())}`, { signal: ctl.signal });
        const j = await r.json();
        setHits(j.results ?? []);
      } catch { /* aborted */ }
      setBusy(false);
    }, 200);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const show = open && q.trim().length >= 2;
  return (
    <div ref={box} className="relative">
      <form className="flex gap-2" role="search">
        <input name="q" value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} autoComplete="off"
          onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
          placeholder="Search: PO #, supplier, vendor ref, product, NDC" aria-label="Search purchase orders" role="combobox" aria-expanded={show} aria-controls="po-search-list"
          className="min-h-12 flex-1 rounded-xl border border-line bg-surface px-3" />
        <button className="inline-flex min-h-12 items-center rounded-xl bg-accent px-5 font-semibold text-accent-ink">Search</button>
      </form>
      {show && (
        <div id="po-search-list" className="absolute inset-x-0 top-full z-30 mt-1 max-h-[60vh] overflow-y-auto rounded-xl border border-line bg-surface shadow-lg">
          {busy && hits.length === 0 ? <p className="p-3 text-ink-3">Searching…</p> : hits.length === 0 ? <p className="p-3 text-ink-3">No open PO matches “{q.trim()}”.</p> : (
            <ul className="divide-y divide-line">
              {hits.map((h) => {
                const blocked = !okStatuses.includes(h.supplierStatus ?? "");
                return (
                  <li key={h.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{h.number} <span className="font-normal text-ink-2">· {h.supplier ?? "No supplier"}</span>{h.ref ? <span className="text-sm font-normal text-ink-3"> · ref {h.ref}</span> : null}</p>
                      <p className="truncate text-sm text-ink-3">{h.products.map((p) => `${p.name ?? "Product"}${p.ndc ? ` (${p.ndc})` : ""} × ${p.qty}`).join("; ")}</p>
                      {blocked && <p className="text-sm font-semibold text-danger">Supplier is {h.supplierStatus ?? "not set"}</p>}
                    </div>
                    {warehouseId ? (
                      <form action={startReceipt}>
                        <input type="hidden" name="po_id" value={h.id} />
                        <input type="hidden" name="warehouse_id" value={warehouseId} />
                        <button disabled={blocked} className="inline-flex min-h-11 items-center rounded-lg bg-accent px-4 font-semibold text-accent-ink disabled:opacity-50">Receive</button>
                      </form>
                    ) : (
                      <a href={`/receive?q=${encodeURIComponent(h.number)}`} className="font-semibold text-accent">Open →</a>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
