"use client";
import { useRef, useState, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); };
import { ScanInput } from "@/components/scanner";
import { parseGs1 } from "@/lib/gs1";

/**
 * Scan a pack: posts the code to the scanPick action (server checks product, lot, expiry and bin against the pick list).
 * When bins are given (picking), scan the bin label first: packs are then accepted only for picks in that bin.
 */
export function PickScan({ id, action, bins }: { id: string; action: (fd: FormData) => Promise<void>; bins?: { code: string; todo: string }[] }) {
  const form = useRef<HTMLFormElement>(null);
  const code = useRef<HTMLInputElement>(null);
  const key = `erp-pick-bin-${id}`;
  // The bin stays chosen across scans (each scan reloads the page): kept in sessionStorage for this shipment.
  const bin = useSyncExternalStore(subscribe, () => sessionStorage.getItem(key), () => null);
  const [msg, setMsg] = useState<string | null>(null);
  const choose = (b: string | null) => { if (b) sessionStorage.setItem(key, b); else sessionStorage.removeItem(key); listeners.forEach((l) => l()); };
  const current = bins?.find((b) => b.code === bin);

  const onScan = (c: string) => {
    setMsg(null);
    if (bins) {
      const g = parseGs1(c);
      const asBin = (g.plain ?? c).trim().toUpperCase();
      const hit = !g.gtin && bins.find((b) => b.code.toUpperCase() === asBin);
      if (hit) { choose(hit.code); return; }
      if (!g.gtin && !g.lot) { setMsg(`“${c}” is not a bin on this pick list (${bins.map((b) => b.code).join(", ")}).`); return; }
      if (!bin) { setMsg("Scan the bin label first, then the packs from that bin."); return; }
    }
    if (code.current && form.current) { code.current.value = c; form.current.requestSubmit(); }
  };

  return (
    <form ref={form} action={action} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="code" ref={code} />
      {bins && <input type="hidden" name="bin" value={bin ?? ""} />}
      {bins && (
        <div className={`rounded-xl border-2 px-4 py-3 ${current ? "border-accent/40 bg-accent-soft/40" : "border-dashed border-line"}`}>
          {current ? (
            <p className="text-lg">Bin <b className="font-mono">{current.code}</b>: {current.todo}
              <button type="button" onClick={() => choose(null)} className="ml-3 text-sm font-medium text-accent">Change bin</button></p>
          ) : (
            <p className="text-lg font-semibold">1. Scan the bin label <span className="font-normal text-ink-3">· bins to visit: {bins.map((b) => b.code).join(", ")}</span></p>
          )}
        </div>
      )}
      {msg && <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 font-medium text-danger">{msg}</p>}
      <ScanInput twoD placeholder={bins ? (current ? "2. Scan each pack from this bin" : "Scan the bin label") : "Scan each pack (GS1 DataMatrix / GS1-128)"} onScan={onScan} />
    </form>
  );
}
