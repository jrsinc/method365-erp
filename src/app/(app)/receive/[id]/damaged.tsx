import { suggestLocations } from "@/lib/inventory/stock";
import { markDamaged } from "@/lib/actions/receiving";
import type { ReceiptLine } from "@/lib/inventory/receipts";

const field = "min-h-12 w-full rounded-xl border border-line bg-surface px-3 text-base";

/** "Some packs are damaged": split them off to a red bin and a return to the supplier (draft receipts). */
export function DamagedForm({ l, receiptId, warehouseId, hasPo, back }: { l: ReceiptLine; receiptId: string; warehouseId: string; hasPo: boolean; back?: "wizard" }) {
  if (l.damaged) return <p className="mt-1 text-sm font-semibold text-danger">Damaged: {l.damage_note} · goes back to the supplier{l.replacement ? " · replacement expected" : ""}</p>;
  const bins = suggestLocations(l.product_id, "Damaged", warehouseId, receiptId);
  const serials: string[] = l.serials ? JSON.parse(l.serials) : [];
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-sm font-semibold text-danger">Some packs damaged?</summary>
      <form action={markDamaged} className="mt-2 grid gap-2 rounded-xl border border-danger/40 p-3">
        <input type="hidden" name="receipt_id" value={receiptId} /><input type="hidden" name="line_id" value={l.id} />
        {back && <input type="hidden" name="back" value={back} />}
        {serials.length > 0 ? (
          <fieldset><legend className="mb-1 text-sm font-semibold">Tick the damaged packs (serial numbers)</legend>
            <div className="flex flex-wrap gap-3">{serials.map((sn) => <label key={sn} className="flex min-h-10 items-center gap-2 font-mono text-sm"><input type="checkbox" name="serial" value={sn} className="size-5" />{sn}</label>)}</div>
          </fieldset>
        ) : (
          <label className="block"><span className="text-sm font-semibold">How many packs are damaged? (of {l.qty})</span>
            <input name="qty" type="number" min={1} max={l.qty} step="any" inputMode="decimal" required className={field} /></label>
        )}
        <label className="block"><span className="text-sm font-semibold">What is damaged?</span>
          <input name="note" required placeholder="e.g. crushed carton, broken seal, leaking vial" className={field} /></label>
        <label className="block"><span className="text-sm font-semibold">Red bin for damaged goods</span>
          <select name="location_id" required className={field}>
            {!bins.length && <option value="">No red bin for this temperature (Settings)</option>}
            {bins.map((b) => <option key={b.id} value={b.id}>{b.warehouse_code} / {b.code} · {b.zone}</option>)}
          </select></label>
        {hasPo && l.po_item_id && (
          <label className="block"><span className="text-sm font-semibold">Replacement</span>
            <select name="replacement" className={field}>
              <option value="yes">The supplier sends a replacement: keep the PO open for it</option>
              <option value="no">No replacement (credit from the supplier)</option>
            </select></label>
        )}
        <p className="text-sm text-ink-3">These packs skip QA: after posting they go on a Return to Supplier record. Tell the supplier and get their RA there.</p>
        <button className="min-h-12 rounded-xl bg-danger px-4 font-semibold text-white">Set aside as damaged</button>
      </form>
    </details>
  );
}
