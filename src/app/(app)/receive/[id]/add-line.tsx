"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ScanInput } from "@/components/scanner";
import { parseGs1, ndcMatches } from "@/lib/gs1";
import { daysUntil } from "@/lib/dates";
import { lookupCode } from "@/lib/actions/lookup";

export type LineOption = {
  id: string; product_id: string; name: string; material: string | null; gtin: string | null; codes: string[]; ndc: string | null;
  ordered: number; remaining: number; units_per_case: number | null; lot_controlled: boolean; serial_controlled: boolean;
  min_shelf_life_days: number; po_lot: string | null; ready: string | null;
  bins: { id: string; label: string }[];
};

const field = "min-h-12 w-full rounded-xl border border-line bg-surface px-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30";

/**
 * Open the box and scan the packs one by one: the first scan fills in the PO line, lot and expiry; each further scan of
 * the same lot counts one more pack (or adds its serial number). Then pick the bin and add the line.
 * epcis: "gtin|serial" → lot from the supplier's EPCIS file, for an instant check (the server checks again).
 */
export function AddLine({ receiptId, lines, action, initialCode, epcis = {}, noPo = false }: {
  noPo?: boolean;
  receiptId: string; lines: LineOption[]; action: (fd: FormData) => void; initialCode?: string; epcis?: Record<string, string>;
}) {
  const [lineId, setLineId] = useState(lines.length === 1 ? lines[0].id : "");
  const [lot, setLot] = useState("");
  const [expiry, setExpiry] = useState("");
  const [mfg, setMfg] = useState("");
  const [qty, setQty] = useState<string>("");
  const [serials, setSerials] = useState<string[]>([]);
  const [gtin, setGtin] = useState("");
  const [note, setNote] = useState<string | null>(null);
  // A code not known for any line yet (comparator or foreign pack): the person picks the line, and the code is
  // linked to that product when the line is added.
  const [linkCode, setLinkCode] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const line = useMemo(() => lines.find((l) => l.id === lineId) ?? null, [lines, lineId]);

  const onScan = useCallback((code: string) => {
    const g = parseGs1(code);
    let match: LineOption | undefined;
    const known = (code?: string) => !!code && lines.find((l) => l.gtin === code || l.codes.includes(code));
    if (g.gtin || g.nhrn) {
      match = known(g.gtin) || known(g.nhrn) || lines.find((l) => (!l.gtin || l.gtin === g.gtin) && (ndcMatches(g, l.ndc) || (!!g.nhrn && ndcMatches({ plain: g.nhrn }, l.ndc)) || (!!g.nhrn && l.material === g.nhrn))) || undefined;
      if (!match) {
        // Unknown code: keep what was read (lot, expiry, serial), ask which PO line it is, and say what FDA knows.
        const code = g.gtin ?? g.nhrn!;
        setLinkCode(code);
        setGtin(g.gtin ?? "");
        if (g.lot) setLot(g.lot);
        if (g.expiry) setExpiry(g.expiry);
        if (g.serial) setSerials((s0) => (s0.includes(g.serial!) ? s0 : [...s0, g.serial!]));
        setQty((q) => q || "1");
        setNote(null);
        setMsg({ kind: "err", text: noPo ? `Code ${code} isn't linked to a product yet. Choose the product below (check the name on the pack): the code is linked when you add it.` : `Code ${code} isn't linked to a product on this PO yet. If this pack IS one of the PO lines (check the name on the pack), choose the line below: the code is linked when you add it. Otherwise set it aside and tell QA.` });
        lookupCode(code).then((info) => { if (info) setNote(info); }).catch(() => {});
        return;
      }
    } else if (g.plain) {
      const digits = g.plain.replace(/\D/g, "");
      match = known(g.plain) || lines.find((l) => (digits && ndcMatches({ plain: g.plain }, l.ndc)) || (l.material && l.material === g.plain)) || undefined;
      if (!match) {
        // A second scan of only a serial for the current line (serialised items).
        if (line) { setSerials((s) => (s.includes(g.plain!) ? s : [...s, g.plain!])); return; }
        setMsg({ kind: "err", text: noPo ? `"${g.plain}" doesn't match any product.` : `"${g.plain}" doesn't match any line on this PO.` });
        return;
      }
    }
    if (!match) return;
    setLinkCode("");
    setGtin(g.gtin ?? "");
    setNote(g.linear ? "This is the long (UPC) barcode: it has no lot, expiry or serial. Scan the square 2D code on the pack, or type the lot and expiry."
      : g.guessed ? "The scanner didn't send the separator between fields: check the lot and serial below are right." : null);
    // A different product or lot starts a new line: one line per product + lot.
    const sameBatch = match.id === lineId && (!g.lot || g.lot === lot);
    if (!sameBatch) { setSerials([]); setQty(""); }
    const hasEpcis = Object.keys(epcis).length > 0;
    if (hasEpcis && g.serial && g.gtin) {
      const k = `${g.gtin}|${g.serial}`;
      if (!(k in epcis)) {
        setMsg({ kind: "err", text: `Serial ${g.serial} is NOT in the EPCIS file. Possible suspect product (DSCSA): set this pack aside and tell QA.` });
        return;
      }
      if (epcis[k] && g.lot && epcis[k] !== g.lot) {
        setMsg({ kind: "err", text: `EPCIS says lot ${epcis[k]} for serial ${g.serial}, the pack says ${g.lot}. Set it aside and tell QA.` });
        return;
      }
    }
    setLineId(match.id);
    if (g.lot) setLot(g.lot);
    if (g.expiry) setExpiry(g.expiry);
    if (g.mfgDate) setMfg(g.mfgDate);
    // Every pack scan counts one more pack; its serial (if the code has one) is recorded too. Scanning serials is
    // optional: the quantity can also be typed.
    let dupSerial = false;
    if (g.serial) {
      const base = sameBatch ? serials : [];
      dupSerial = base.includes(g.serial);
      if (!dupSerial) {
        setSerials([...base, g.serial]);
        setQty((q) => (sameBatch && q ? String(Number(q) + 1) : "1"));
      }
    } else if (g.count) setQty(String(g.count));
    else if (g.sscc && match.units_per_case) setQty(String(match.units_per_case));
    else setQty((q) => (sameBatch && q ? String(Number(q) + 1) : "1"));
    if (dupSerial) { setMsg({ kind: "err", text: `Serial ${g.serial} is already scanned. Same pack twice?` }); return; }
    const left = daysUntil(g.expiry);
    if (left != null && left < match.min_shelf_life_days) {
      setMsg({ kind: "err", text: `Short expiry: ${left} days left, minimum ${match.min_shelf_life_days}. Set aside and tell QA.` });
    } else {
      setMsg({ kind: "ok", text: `✓ ${match.name}${g.lot ? ` · lot ${g.lot}` : ""}${g.expiry ? ` · exp ${g.expiry}` : ""}${g.serial ? ` · serial ${g.serial}` : ""}${hasEpcis && g.serial ? " · in EPCIS ✓" : ""}` });
    }
  }, [lines, lineId, line, lot, serials, epcis, noPo]);

  // A product scanned on the Receive page (to find its PO) counts as the first pack.
  const first = useRef(false);
  useEffect(() => {
    if (initialCode && !first.current) { first.current = true; onScan(initialCode); }
  }, [initialCode, onScan]);

  return (
    <div className="space-y-3">
      <ScanInput twoD onScan={onScan} placeholder="Scan the square 2D code on each pack" />
      {line && Number(qty) > 0 && (
        <p className="rounded-xl border-2 border-accent/40 bg-accent-soft/40 px-4 py-3 text-lg">
          <b className="text-2xl">{qty}</b> pack(s) of <b>{line.name}</b>{lot ? <> · lot <b>{lot}</b></> : null} {line.ordered < 1e8 ? <> · {line.remaining} left on the PO.</> : null}
          <span className="block text-sm text-ink-3">Keep scanning packs of this lot, then press “Add to receipt”. A different lot starts a new line.</span>
        </p>
      )}
      {note && <p role="note" className="rounded-xl bg-warn-soft px-4 py-3 font-medium text-warn">{note}</p>}
      {msg && (
        <p role="status" className={`rounded-xl px-4 py-3 font-medium ${msg.kind === "ok" ? "bg-good-soft text-good" : "bg-danger-soft text-danger"}`}>{msg.text}</p>
      )}
      <form action={action} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <input type="hidden" name="receipt_id" value={receiptId} />
        <input type="hidden" name="gtin" value={gtin} />
        <input type="hidden" name="link_code" value={linkCode} />
        {linkCode && <p className="rounded-xl border-2 border-warn/50 px-4 py-3 sm:col-span-2 lg:col-span-3">Code <b className="font-mono">{linkCode}</b> will be linked to <b>{line?.name ?? "the line you choose"}</b> when you add this line.</p>}
        <label className="block sm:col-span-2 lg:col-span-3">
          <span className="mb-1 block text-sm font-semibold text-ink-2">{noPo ? "Product" : "PO line"}</span>
          <select name="po_item_id" value={lineId} onChange={(e) => { setLineId(e.target.value); if (!linkCode) setSerials([]); }} required className={field}>
            <option value="">Scan, or choose…</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id} disabled={l.remaining <= 0}>
                {l.name}{l.material ? ` (${l.material})` : ""} {l.ordered < 1e8 ? ` — ${l.remaining} of ${l.ordered} left` : ""}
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
          <input name="qty" type="number" min={1} step="any" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} required className={field} />
        </label>
        <label className="block sm:col-span-1 lg:col-span-2">
          <span className="mb-1 block text-sm font-semibold text-ink-2">Quarantine bin (yellow, right zone)</span>
          <select name="location_id" required className={field} key={line?.id ?? "none"} defaultValue={line?.bins[0]?.id ?? ""}>
            {!line?.bins.length && <option value="">{line ? "No matching quarantine bin: add one in Settings" : noPo ? "Choose the product first" : "Choose the PO line first"}</option>}
            {line?.bins.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </select>
        </label>
        {(line?.serial_controlled || serials.length > 0) && (
          <div className="sm:col-span-2 lg:col-span-3">
            <span className="mb-1 block text-sm font-semibold text-ink-2">Serial numbers scanned: {serials.length}{Number(qty) > 0 ? ` of ${qty}` : ""} <span className="font-normal text-ink-3">(optional: scan each pack to record all serials)</span></span>
            <input type="hidden" name="serials" value={serials.join(" ")} />
            <p className="min-h-12 rounded-xl border border-line bg-surface-2 p-3 font-mono text-sm">{serials.join(", ") || "Scan each pack."}</p>
            {serials.length > 0 && <button type="button" onClick={() => setSerials([])} className="mt-2 text-sm font-medium text-accent">Clear serials</button>}
          </div>
        )}
        <div className="sm:col-span-2 lg:col-span-3">
          <button className="inline-flex min-h-14 w-full items-center justify-center rounded-xl bg-accent px-6 text-lg font-semibold text-accent-ink sm:w-auto">Add to receipt</button>
        </div>
      </form>
    </div>
  );
}
