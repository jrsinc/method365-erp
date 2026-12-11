import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePerm, can } from "@/lib/auth/dal";
import { get } from "@/lib/db";
import { getPo, getPoLines } from "@/lib/crm";
import { getReceipt, getReceiptLines, getSignatures } from "@/lib/inventory/receipts";
import { suggestLocations, itemZone } from "@/lib/inventory/stock";
import { CARRIERS, STOCK_TYPES, VEHICLE_OK, YES_NO_NA } from "@/lib/inventory/constants";
import { getErpSettings } from "@/lib/erp-settings";
import { ndcDigits } from "@/lib/gs1";
import { MEANINGS } from "@/lib/esign";
import { addReceiptLine, deleteDraftReceipt, postReceipt, qaDecideReceipt, removeReceiptLine, saveReceiptHeader } from "@/lib/actions/receiving";
import { Card, ESign, Empty, Field, Flash, PageHeader, Select, StatusBadge, btnDanger, btnPrimary, btnSecondary, fmtDate, fmtQty, input, type SP } from "@/components/ui";
import { Attachments } from "@/components/attachments";
import { AddLine, type LineOption } from "./add-line";

export const metadata = { title: "Receipt" };

function YesNo({ name, value, label }: { name: string; value: number | null; label: string }) {
  return (
    <fieldset className="rounded-xl border border-line p-2">
      <legend className="px-1 text-sm font-semibold text-ink-2">{label}</legend>
      <div className="flex gap-4">
        {[["yes", "Yes", 1], ["no", "No", 0]].map(([v, l, n]) => (
          <label key={v as string} className="flex min-h-10 items-center gap-2"><input type="radio" name={name} value={v as string} defaultChecked={value === n} className="size-5" /> {l}</label>
        ))}
      </div>
    </fieldset>
  );
}

export default async function ReceiptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const sp = await searchParams;
  const r = getReceipt(id);
  if (!r) notFound();
  const lines = getReceiptLines(id);
  const sigs = getSignatures("erp_receipts", id);
  const draft = r.status === "Draft";
  const canReceive = can(user, "erp.receive");
  const canQa = can(user, "erp.qa") && r.status === "Awaiting QA";
  const po = getPo(r.po_id);
  const settings = getErpSettings();

  let options: LineOption[] = [];
  if (draft && r.po_id) {
    options = getPoLines(r.po_id).filter((l) => l.product_id).map((l) => {
      const item = get<{ gtin: string | null; units_per_case: number | null; lot_controlled: number; serial_controlled: number; min_shelf_life_days: number | null }>(
        "SELECT gtin, units_per_case, lot_controlled, serial_controlled, min_shelf_life_days FROM erp_items WHERE product_id = ?", l.product_id!);
      const inDraft = lines.filter((x) => x.po_item_id === l.id).reduce((a, x) => a + x.qty, 0);
      const zone = itemZone(l.product_id!);
      return {
        id: l.id, product_id: l.product_id!, name: l.product_name ?? l.description ?? "Product", material: l.material_id, gtin: item?.gtin ?? null,
        ndc: l.material_id_type === "NDC" ? ndcDigits(l.material_id) : null, ordered: l.quantity, remaining: l.quantity - l.received - inDraft,
        units_per_case: item?.units_per_case ?? null, lot_controlled: item ? !!item.lot_controlled : true, serial_controlled: !!item?.serial_controlled,
        min_shelf_life_days: item?.min_shelf_life_days ?? settings.default_min_shelf_life_days, po_lot: l.lot_number,
        ready: !item ? "This item isn't set up yet: ask someone with ERP settings to add its GTIN and storage zone (Items)." : !zone ? "Set the storage zone on this item first (Items)." : null,
        bins: suggestLocations(l.product_id!, "Quarantine", r.warehouse_id, id).map((b) => ({ id: b.id, label: `${b.warehouse_code} / ${b.code} · ${b.zone}` })),
      };
    });
  }

  return (
    <div>
      <PageHeader
        title={r.number ?? "New receipt (draft)"}
        back={{ href: "/receive", label: "Receive" }}
        sub={<>PO <b>{r.po_number}</b> · {r.supplier_name} · {r.warehouse_code} · <StatusBadge status={r.status} /></>}
        actions={!draft && <Link href={`/print/receipt/${id}`} target="_blank" className={btnSecondary}>Print Goods Receipt Report</Link>}
      />
      <Flash sp={sp} />

      {draft && canReceive && (
        <>
          <Card title="1. Scan and add products">
            {options.length === 0 ? <Empty>This PO has no product lines.</Empty> : <AddLine receiptId={id} lines={options} action={addReceiptLine} />}
          </Card>
        </>
      )}

      <Card title={draft ? "2. Lines on this receipt" : "Lines"} pad={false}>
        {lines.length === 0 ? <div className="p-4"><Empty>Nothing added yet.</Empty></div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-left text-ink-3">
                <tr><th className="p-3">Product</th><th className="p-3">Lot</th><th className="p-3">Expiry</th><th className="p-3">Qty</th><th className="p-3">Bin</th><th className="p-3">QA</th><th /></tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id} className="border-t border-line align-top">
                    <td className="p-3"><b>{l.product_name}</b><div className="text-ink-3">{l.material_id ? `${l.material_id_type}# ${l.material_id}` : ""}</div>
                      {l.serials && <div className="mt-1 font-mono text-xs text-ink-3">SN: {(JSON.parse(l.serials) as string[]).join(", ")}</div>}</td>
                    <td className="p-3 font-mono">{l.lot ?? "—"}</td>
                    <td className="p-3">{fmtDate(l.expiry)}</td>
                    <td className="p-3 font-semibold">{fmtQty(l.qty)} {l.uom ?? ""}</td>
                    <td className="p-3 font-mono">{l.location_code}</td>
                    <td className="p-3">{l.decision ? <StatusBadge status={l.decision} /> : draft ? "—" : <StatusBadge status="Quarantine" />}</td>
                    <td className="p-3">
                      {draft && canReceive && (
                        <form action={removeReceiptLine}><input type="hidden" name="receipt_id" value={id} /><input type="hidden" name="line_id" value={l.id} />
                          <button className="min-h-10 rounded-lg px-3 text-sm font-medium text-danger hover:bg-danger-soft">Remove</button></form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title={draft ? "3. Receipt details (Goods Receipt Report)" : "Receipt details"}>
        <form action={saveReceiptHeader} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <input type="hidden" name="id" value={id} />
          <fieldset disabled={!draft || !canReceive} className="contents">
            <Field label="Carrier"><Select name="carrier" options={CARRIERS} value={r.carrier} placeholder="Choose…" /></Field>
            <Field label="AWB / waybill #"><input name="awb" defaultValue={r.awb ?? ""} className={input} /></Field>
            <Field label="Shipper name / details"><input name="shipper" defaultValue={r.shipper ?? ""} className={input} /></Field>
            <Field label="Security seal number"><input name="seal_no" defaultValue={r.seal_no ?? ""} className={input} /></Field>
            <Field label="Stock type"><Select name="stock_type" options={STOCK_TYPES} value={r.stock_type} /></Field>
            <Field label="Data logger / TempTale"><Select name="logger" options={YES_NO_NA} value={r.logger} placeholder="Choose…" /></Field>
            <Field label="Logger result" hint="e.g. “Stopped, no excursion”. Upload the logger file below."><input name="logger_result" defaultValue={r.logger_result ?? ""} className={input} /></Field>
            <Field label="Delivery vehicle acceptable"><Select name="vehicle_ok" options={VEHICLE_OK} value={r.vehicle_ok} placeholder="Choose…" /></Field>
            <Field label="If not: details / deviation no."><input name="vehicle_note" defaultValue={r.vehicle_note ?? ""} className={input} /></Field>
            <YesNo name="address_ok" value={r.address_ok} label="Delivery address correct" />
            <YesNo name="asl_ok" value={r.asl_ok} label="Supplier on approved list" />
            <YesNo name="po_on_dn" value={r.po_on_dn} label="PO # on delivery note" />
            <YesNo name="coa_attached" value={r.coa_attached} label="CoA received" />
            <YesNo name="t3_attached" value={r.t3_attached} label="T3 / EPCIS received (US)" />
            <YesNo name="damage" value={r.damage} label="Damage or spillage" />
            <Field label="Kit range"><input name="kit_range" defaultValue={r.kit_range ?? ""} className={input} /></Field>
            <Field label="Sequence range"><input name="seq_range" defaultValue={r.seq_range ?? ""} className={input} /></Field>
            <Field label="Remarks" className="sm:col-span-2 lg:col-span-3"><textarea name="remarks" defaultValue={r.remarks ?? ""} rows={2} className={`${input} py-2`} /></Field>
            {draft && canReceive && <div><button className={btnSecondary}>Save details</button></div>}
          </fieldset>
        </form>
      </Card>

      <Card title="Documents and photos">
        <Attachments entity="erp_receipts" entityId={id} canUpload={canReceive || can(user, "erp.qa")} kinds={["CoA", "Photo", "Logger data", "T3 / EPCIS", "Delivery note", "Signed GRN", "Other"]} />
      </Card>

      {draft && canReceive && (
        <Card title="4. Post the receipt">
          <form action={postReceipt} className="space-y-3">
            <input type="hidden" name="id" value={id} />
            <p className="text-ink-2">Posting puts the goods into Quarantine, gives the GRN number and updates the PO in the CRM. Save the details first.</p>
            <ESign meaning={MEANINGS.received} name={user.name} />
            <button className={btnPrimary} disabled={!lines.length}>Sign and post receipt</button>
          </form>
          <form action={deleteDraftReceipt} className="mt-4 border-t border-line pt-4">
            <input type="hidden" name="id" value={id} />
            <button className={btnDanger}>Discard this draft</button>
          </form>
        </Card>
      )}

      {canQa && (
        <Card title="QA review">
          {r.received_by === user.id ? (
            <p className="text-danger">You received these goods. Another QA person must approve them (four-eyes rule).</p>
          ) : (
            <form action={qaDecideReceipt} className="space-y-3">
              <input type="hidden" name="id" value={id} />
              {lines.map((l) => {
                const rel = suggestLocations(l.product_id, "Released", r.warehouse_id, id);
                const rej = suggestLocations(l.product_id, "Rejected", r.warehouse_id, id);
                return (
                  <fieldset key={l.id} className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
                    <legend className="px-1 font-semibold">{l.product_name} · lot {l.lot ?? "—"} · exp {fmtDate(l.expiry)} · {fmtQty(l.qty)}</legend>
                    <div className="flex gap-4">
                      <label className="flex min-h-12 items-center gap-2 font-semibold text-good"><input type="radio" name={`decision_${l.id}`} value="release" required className="size-5" /> Release</label>
                      <label className="flex min-h-12 items-center gap-2 font-semibold text-danger"><input type="radio" name={`decision_${l.id}`} value="reject" className="size-5" /> Reject</label>
                    </div>
                    <span className="text-sm text-ink-3">move to</span>
                    <select name={`to_${l.id}`} required className={input}>
                      <optgroup label="If released (blue bins)">{rel.map((b) => <option key={b.id} value={b.id}>{b.warehouse_code} / {b.code} · {b.zone}</option>)}</optgroup>
                      <optgroup label="If rejected (yellow quarantine bins)">{rej.map((b) => <option key={b.id} value={b.id}>{b.warehouse_code} / {b.code} · {b.zone}</option>)}</optgroup>
                    </select>
                  </fieldset>
                );
              })}
              <Field label="QA note" hint="Required when rejecting."><textarea name="qa_note" rows={2} className={`${input} py-2`} /></Field>
              <ESign meaning={`${MEANINGS.qa_approved} / ${MEANINGS.qa_rejected}`} name={user.name} />
              <button className={btnPrimary}>Sign QA decision</button>
            </form>
          )}
        </Card>
      )}

      {sigs.length > 0 && (
        <Card title="Signatures">
          <ul className="space-y-1 text-sm">
            {sigs.map((s, i) => <li key={i}><b>{s.meaning}</b>: {s.user_name}, {s.signed_at} UTC{s.note ? ` — ${s.note}` : ""}</li>)}
          </ul>
        </Card>
      )}
      {po && <p className="text-sm text-ink-3">PO status in the CRM: {po.status}</p>}
    </div>
  );
}
