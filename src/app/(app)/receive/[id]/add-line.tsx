"use client";
import { useCallback, useMemo, useState } from "react";
import { ScanInput } from "@/components/scanner";
import { parseGs1, ndcDigitsFromGtin } from "@/lib/gs1";
import { daysUntil } from "@/lib/dates";

export type LineOption = {
  id: string; product_id: string; name: string; material: string | null; gtin: string | null; ndc: string | null;
  ordered: number; remaining: number; units_per_case: number | null; lot_controlled: boolean; serial_controlled: boolean;
  min_shelf_life_days: number; po_lot: string | null; ready: string | null;
  bins: { id: string; label: string }[];
};

const field = "min-h-12 w-full rounded-xl border border-line bg-surface px-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30";

/** Scan → the PO line, lot, expiry and quantity are filled in; the person checks, picks the bin and adds the line. */
export function AddLine({ receiptId, lines, action }: { receiptId: string; lines: LineOption[]; action: (fd: FormData) => void }) {
  const [lineId, setLineId] = useState(lines.length === 1 ? lines[0].id : "");
  const [lot, setLot] = useState("");
  const [expiry, setExpiry] = useState("");
  const [mfg, setMfg] = useState("");
  const [qty, setQty] = useState<string>("");
  const [serials, setSerials] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const line = useMemo(() => lines.find((l) => l.id === lineId) ?? null, [lines, lineId]);

  const onScan = useCallback((code: string) => {
    const g = parseGs1(code);
    let match: LineOption | undefined;
    if (g.gtin) {
      match = lines.find((l) => l.gtin === g.gtin) ?? lines.find((l) => l.ndc && l.ndc === ndcDigitsFromGtin(g.gtin!));
      if (!match) {
        setMsg({ kind: "err", text: `GTIN ${g.gtin} is not on this PO (or the item has no GTIN set). Don't receive it: set it aside and tell QA.` });
        return;
      }
    } else if (g.plain) {
      const digits = g.plain.replace(/\D/g, "");
      match = lines.find((l) => (l.ndc && digits && l.ndc === digits) || (l.material && l.material === g.plain));
      if (!match) {
        // A second scan of only a serial for the current line (serialised items).
        if (line?.serial_controlled) { setSerials((s) => (s.includes(g.plain!) ? s : [...s, g.plain!])); return; }
        setMsg({ kind: "err", text: `"${g.plain}" doesn't match any line on this PO.` });
        return;
      }
    }
    if (!match) return;
    if (match.id !== lineId) { setSerials([]); }
    setLineId(match.id);
    if (g.lot) setLot(g.lot);
    if (g.expiry) setExpiry(g.expiry);
    if (g.mfgDate) setMfg(g.mfgDate);
    if (match.serial_controlled && g.serial) {
      setSerials((s) => {
        const next = s.includes(g.serial!) ? s : [...s, g.serial!];
        setQty(String(next.length));
        return next;
      });
    } else if (g.count) setQty(String(g.count));
    else if (g.sscc && match.units_per_case) setQty(String(match.units_per_case));
    else setQty((q) => q || "1");
    const left = daysUntil(g.expiry);
    if (left != null && left < match.min_shelf_life_days) {
      setMsg({ kind: "err", text: `Short expiry: ${left} days left, minimum ${match.min_shelf_life_days}. Set aside and tell QA.` });
    } else {
      setMsg({ kind: "ok", text: `${match.name}${g.lot ? ` · lot ${g.lot}` : ""}${g.expiry ? ` · exp ${g.expiry}` : ""}${g.serial ? ` · serial ${g.serial}` : ""}` });
    }
  }, [lines, lineId, line]);

  return (
    <div className="space-y-3">
      <ScanInput onScan={onScan} placeholder="Scan the product barcode (GS1 DataMatrix / GS1-128 / NDC)" />
      {msg && (
        <p role="status" className={`rounded-xl px-4 py-3 font-medium ${msg.kind === "ok" ? "bg-good-soft text-good" : "bg-danger-soft text-danger"}`}>{msg.text}</p>
      )}
      <form action={action} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <input type="hidden" name="receipt_id" value={receiptId} />
        <label className="block sm:col-span-2 lg:col-span-3">
          <span className="mb-1 block text-sm font-semibold text-ink-2">PO line</span>
          <select name="po_item_id" value={lineId} onChange={(e) => { setLineId(e.target.value); setSerials([]); }} required className={field}>
            <option value="">Scan, or choose…</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id} disabled={l.remaining <= 0}>
                {l.name}{l.material ? ` (${l.material})` : ""} — {l.remaining} of {l.ordered} left
              </option>
            ))}
          </select>
        </label>
        {line?.ready && <p className="rounded-xl bg-warn-soft px-4 py-3 text-warn sm:col-span-2 lg:col-span-3">{line.ready}</p>}
        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-ink-2">Lot / batch {line?.po_lot ? <span className="font-normal text-ink-3">(PO says {line.po_lot})</span> : null}</span>
          <input name="lot" value={lot} onChange={(e) => setLot(e.target.value)} required={line?.lot_controlled ?? true} className={field} autoComplete="off" />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-ink-2">Expiry date</span>
          <input name="expiry" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} required={line?.lot_controlled ?? true} className={field} />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-ink-2">Manufacturing date</span>
          <input name="mfg_date" type="date" value={mfg} onChange={(e) => setMfg(e.target.value)} className={field} />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-semibold text-ink-2">Quantity</span>
          <input name="qty" type="number" min={1} step="any" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} required readOnly={line?.serial_controlled} className={field} />
        </label>
        <label className="block sm:col-span-1 lg:col-span-2">
          <span className="mb-1 block text-sm font-semibold text-ink-2">Quarantine bin (yellow, right zone)</span>
          <select name="location_id" required className={field} key={line?.id ?? "none"} defaultValue={line?.bins[0]?.id ?? ""}>
            {!line?.bins.length && <option value="">{line ? "No matching quarantine bin: add one in Settings" : "Choose the PO line first"}</option>}
            {line?.bins.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </select>
        </label>
        {line?.serial_controlled && (
          <div className="sm:col-span-2 lg:col-span-3">
            <span className="mb-1 block text-sm font-semibold text-ink-2">Serial numbers scanned: {serials.length}</span>
            <input type="hidden" name="serials" value={serials.join(" ")} />
            <p className="min-h-12 rounded-xl border border-line bg-surface-2 p-3 font-mono text-sm">{serials.join(", ") || "Scan each pack."}</p>
            {serials.length > 0 && <button type="button" onClick={() => { setSerials([]); setQty(""); }} className="mt-2 text-sm font-medium text-accent">Clear serials</button>}
          </div>
        )}
        <div className="sm:col-span-2 lg:col-span-3">
          <button className="inline-flex min-h-14 w-full items-center justify-center rounded-xl bg-accent px-6 text-lg font-semibold text-accent-ink sm:w-auto">Add to receipt</button>
        </div>
      </form>
    </div>
  );
}
