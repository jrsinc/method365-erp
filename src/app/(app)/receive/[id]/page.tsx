import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePerm, can } from "@/lib/auth/dal";
import { all, get } from "@/lib/db";
import { listFiles } from "@/lib/files";
import { BoxPhotos } from "@/components/box-photos";
import { getPo, getPoLines, openPos, productsForCode } from "@/lib/crm";
import { parseGs1 } from "@/lib/gs1";
import { lineOption, productOption, type SourceLine } from "@/lib/inventory/receipt-options";
import { activePeople } from "@/lib/notify";
import { getReceipt, getReceiptLines, getSignatures } from "@/lib/inventory/receipts";
import { suggestLocations } from "@/lib/inventory/stock";
import { CARRIERS, REJECT_ACTIONS, STOCK_TYPES, VEHICLE_OK, YES_NO_NA } from "@/lib/inventory/constants";
import { MEANINGS } from "@/lib/esign";
import { addReceiptLines, keptToSupplierReturn, linkReceiptPo, deleteDraftReceipt, importEpcis, postReceipt, qaDecideReceipt, removeReceiptLine, saveReceiptHeader } from "@/lib/actions/receiving";
import { Card, ESign, Empty, Field, Flash, PageHeader, Select, StatusBadge, btnDanger, btnPrimary, btnSecondary, fmtDate, fmtQty, input, type SP } from "@/components/ui";
import { Attachments } from "@/components/attachments";
import { AddLine, type LineOption } from "./add-line";
import { ReceiveWizard } from "./wizard";
import { DamagedForm } from "./damaged";
import { currentStep, receiveSteps } from "@/lib/inventory/receive-steps";

export const metadata = { title: "Receipt" };

const DOC_KINDS = ["Delivery note / packing list", "Invoice", "CoA", "DSCSA TI/TS (T3)", "Logger data", "Other document", "Other photo"];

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
  const rejected = lines.filter((l) => l.decision === "Rejected" || l.decision === "Damaged");
  const toDecide = lines.filter((l) => !l.decision);
  const sigs = getSignatures("erp_receipts", id);
  const draft = r.status === "Draft";
  const canReceive = can(user, "erp.receive");
  const canQa = can(user, "erp.qa") && r.status === "Awaiting QA";
  const canStore = can(user, "erp.store");
  const po = getPo(r.po_id);
  const people = activePeople();
  const linkable = r.po_id ? [] : openPos().filter((p) => !r.supplier_id || p.supplier_id === r.supplier_id);
  const boxChecked = !!r.box_checked_at;
  const files = listFiles("erp_receipts", id);
  const photos = files.filter((x) => x.kind.startsWith("Box") && x.mime.startsWith("image/")).map((x) => ({ id: x.id, name: x.filename }));
  const canFiles = (draft && canReceive) || can(user, "erp.qa");

  // EPCIS (DSCSA): serials the supplier says it shipped vs. serials scanned.
  const epcis = all<{ gtin: string; serial: string; lot: string | null; expiry: string | null; parent: string | null }>("SELECT gtin, serial, lot, expiry, parent FROM erp_epcis_items WHERE receipt_id = ? ORDER BY parent, gtin, serial", id);
  const scanned = new Set(lines.flatMap((l) => (l.serials ? (JSON.parse(l.serials) as string[]).map((sn) => `${l.gtin}|${sn}`) : [])));
  const epcisKeys = new Set(epcis.map((e) => `${e.gtin}|${e.serial}`));
  const matched = epcis.filter((e) => scanned.has(`${e.gtin}|${e.serial}`));
  const notScanned = epcis.filter((e) => !scanned.has(`${e.gtin}|${e.serial}`));
  const notInEpcis = epcis.length ? [...scanned].filter((k) => !epcisKeys.has(k)) : [];

  // A receipt without PO picks from the product master; the PO is linked later.
  const source = !draft ? [] : r.po_id ? getPoLines(r.po_id) : all<{ id: string; product_id: string; product_name: string; description: null; material_id: string | null; quantity: number; received: number; lot_number: null }>(
    "SELECT 'p:' || id AS id, id AS product_id, name AS product_name, NULL AS description, material_id, 1e9 AS quantity, 0 AS received, NULL AS lot_number FROM products WHERE status = 'Active' ORDER BY name LIMIT 500");
  let options: LineOption[] = [];
  if (draft) {
    options = source.filter((l) => l.product_id).map((l) =>
      lineOption(l as SourceLine & { product_id: string }, r, r.po_id ? lines.filter((x) => x.po_item_id === l.id).reduce((a, x) => a + x.qty, 0) : 0));
    if (!r.po_id && sp.code) {
      // The pack scanned on the Receive page: its product comes from the whole master, even past the first 500.
      const g = parseGs1(String(sp.code));
      for (const p of productsForCode(g.gtin ?? null, g.gtin ? null : g.plain ?? null, g.nhrn ?? null)) {
        if (options.some((o) => o.product_id === p.id)) continue;
        const o = productOption(p.id, r);
        if (o) options.push(o);
      }
    }
  }

  const dscsa = (
    <div className="mb-6 rounded-xl border border-line p-4">
      <h3 className="mb-2 font-semibold">DSCSA data for this shipment</h3>
      <form action={saveReceiptHeader} className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="fields" value="t3_attached,epcis_received" />
        <fieldset disabled={!draft || !canReceive} className="contents">
          <YesNo name="t3_attached" value={r.t3_attached} label="DSCSA data (TI/TS/T3) received" />
          <YesNo name="epcis_received" value={r.epcis_received} label="EPCIS file received" />
          {draft && canReceive && <button className={btnSecondary}>Save</button>}
        </fieldset>
      </form>
            <h3 className="mt-4 mb-2 font-semibold">EPCIS file (if the supplier sent it)</h3>
            {epcis.length === 0 ? (
              <p className="text-ink-2">Not loaded. Load the supplier&apos;s EPCIS file and each scanned serial is checked against it.</p>
            ) : (
              <div className="space-y-2">
                <p className="text-lg"><b>{epcis.length}</b> serial(s) in the file · <b className="text-good">{matched.length}</b> matched · <b className={notScanned.length ? "text-warn" : ""}>{notScanned.length}</b> not scanned yet{notInEpcis.length ? <> · <b className="text-danger">{notInEpcis.length}</b> scanned but not in the file</> : null}</p>
                <details>
                  <summary className="cursor-pointer font-medium text-accent">Show serials</summary>
                  <div className="overflow-x-auto">
                    <table className="mt-2 w-full text-sm">
                      <thead className="text-left text-ink-3"><tr><th className="p-2">GTIN</th><th className="p-2">Serial</th><th className="p-2">Lot</th><th className="p-2">Expiry</th><th className="p-2">Case (SSCC)</th><th className="p-2">Scanned</th></tr></thead>
                      <tbody>
                        {epcis.map((e) => (
                          <tr key={`${e.gtin}|${e.serial}`} className="border-t border-line font-mono">
                            <td className="p-2">{e.gtin}</td><td className="p-2">{e.serial}</td><td className="p-2">{e.lot ?? "—"}</td><td className="p-2">{fmtDate(e.expiry)}</td><td className="p-2">{e.parent ?? "—"}</td>
                            <td className="p-2 font-sans">{scanned.has(`${e.gtin}|${e.serial}`) ? <span className="text-good">✓</span> : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </div>
            )}
            {draft && canReceive && (
              <form action={importEpcis} className="mt-3 flex flex-wrap items-end gap-2">
                <input type="hidden" name="id" value={id} />
                <input type="file" name="file" required accept=".xml,.json,application/xml,text/xml,application/json" className="min-h-12 max-w-full rounded-xl border border-line bg-surface p-2" />
                <button className={btnSecondary}>Load EPCIS file</button>
              </form>
            )}
      </div>
  );

  // Receiving step by step: one question per screen ("Show the whole form" gives the old one-page form).
  if (draft && canReceive && sp.view !== "all") {
    const steps = receiveSteps(r, lines.length);
    const { index } = currentStep(steps, r, typeof sp.step === "string" ? sp.step : undefined);
    return (
      <div>
        <PageHeader title={r.number ?? "Receiving"} back={{ href: "/receive", label: "Receive" }}
          sub={<>{r.po_id ? <>PO <b>{r.po_number}</b></> : <b className="text-warn">No PO yet</b>}{r.supplier_name ? ` · ${r.supplier_name}` : ""}</>} />
        <Flash sp={sp} />
        <ReceiveWizard r={r} user={user} steps={steps} index={index} lines={lines} options={options} photos={photos} people={people} linkable={linkable}
          canFiles={canFiles} code={sp.code ? String(sp.code) : undefined} epcisLoaded={epcis.length}
          epcis={Object.fromEntries(epcis.map((e) => [`${e.gtin}|${e.serial}`, e.lot ?? ""]))} />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={r.number ?? "New receipt (draft)"}
        back={{ href: "/receive", label: "Receive" }}
        sub={<>{r.po_id ? <>PO <b>{r.po_number}</b></> : <b className="text-warn">No PO yet</b>} · {r.supplier_name ?? "supplier not set"} · {r.warehouse_code} · <StatusBadge status={r.status} /></>}
        actions={!draft && <Link href={`/print/receipt/${id}`} target="_blank" className={btnSecondary}>Print Goods Receipt Report</Link>}
      />
      <Flash sp={sp} />

      {!r.po_id && canReceive && r.status !== "Rejected" && (
        <Card title="Link the purchase order">
          <p className="mb-3 text-ink-2">Received without a PO. Link it now or later (also after posting): each line is matched to the PO line with the same product.</p>
          {linkable.length === 0 ? <Empty>No open PO{r.supplier_name ? ` from ${r.supplier_name}` : ""} in the CRM yet.</Empty> : (
            <form action={linkReceiptPo} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="id" value={id} />
              <Field label="Purchase order"><Select name="po_id" required placeholder="Choose…" options={linkable.map((p) => ({ v: p.id, l: `${p.number} · ${p.supplier_name ?? ""}${p.supplier_ref ? ` · ref ${p.supplier_ref}` : ""} · ${p.status}` }))} /></Field>
              <button className={btnPrimary}>Link PO</button>
            </form>
          )}
        </Card>
      )}

      <Card title={draft ? "1. Outside of the box: label and photos" : "Outside of the box"}>
        <form action={saveReceiptHeader} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="fields" value="notify_to,carrier,awb,box_count,shipper,address_ok,damage,damage_on_awb,dedusted,vehicle_ok,box_note" />
          {sp.code && <input type="hidden" name="code" value={String(sp.code)} />}
          <fieldset disabled={!draft || !canReceive} className="contents">
            <Field label="Carrier"><Select name="carrier" options={r.carrier && !(CARRIERS as readonly string[]).includes(r.carrier) ? [...CARRIERS, r.carrier] : CARRIERS} value={r.carrier} placeholder="Choose…" /></Field>
            <Field label="Tracking / AWB #"><input name="awb" defaultValue={r.awb ?? ""} className={input} autoComplete="off" /></Field>
            <Field label="Number of boxes"><input name="box_count" type="number" min={1} inputMode="numeric" defaultValue={r.box_count ?? ""} className={input} /></Field>
            <Field label="Shipper (from the label)"><input name="shipper" defaultValue={r.shipper ?? r.supplier_name ?? ""} className={input} /></Field>
            <YesNo name="dedusted" value={r.dedusted} label="Box dedusted (dedusting area)" />
            <YesNo name="damage" value={r.damage} label="Box damaged, wet or opened?" />
            <YesNo name="damage_on_awb" value={r.damage_on_awb} label="If damaged: “Material found in damaged condition” on the AWB, signed by the driver" />
            <YesNo name="address_ok" value={r.address_ok} label="Our address on the label" />
            <Field label="Delivery vehicle OK"><Select name="vehicle_ok" options={VEHICLE_OK} value={r.vehicle_ok} placeholder="Choose…" /></Field>
            <Field label="Notes on the box"><input name="box_note" defaultValue={r.box_note ?? ""} className={input} /></Field>
            <Field label="Tell this person when received" hint="Shows in their CRM bell"><Select name="notify_to" options={people.map((p) => ({ v: p.id, l: p.name }))} value={r.notify_to} placeholder="Nobody extra" /></Field>
            {draft && canReceive && (
              <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
                {!boxChecked && <button name="intent" value="box" className={btnPrimary}>Box OK: open it →</button>}
                <button name="intent" value="save" className={btnSecondary}>Save</button>
              </div>
            )}
          </fieldset>
        </form>
        {boxChecked && <p className="mt-3 text-sm text-good">✓ Box checked {r.box_checked_at} UTC.</p>}
        <h3 className="mt-6 mb-2 font-semibold">Photos <span className="font-normal text-ink-3">({photos.length})</span></h3>
        <BoxPhotos entity="erp_receipts" entityId={id} photos={photos} pdfHref={`/files/receipt-photos/${id}`} canUpload={canFiles} />
      </Card>

      {(boxChecked || !draft) && (
        <Card title={draft ? "2. Inside the box: logger and documents (if applicable)" : "Inside the box"}>
          <form action={saveReceiptHeader} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="fields" value="logger,logger_no,logger_result,logger_excursion,seal_no,coa_attached,po_on_dn,dn_matches,discrepancy_note,vehicle_note,stock_type,kit_range,seq_range,remarks" />
            <fieldset disabled={!draft || !canReceive} className="contents">
              <Field label="Data logger in the box"><Select name="logger" options={YES_NO_NA} value={r.logger} placeholder="Choose…" /></Field>
              <Field label="Logger number" hint="Printed on the logger"><input name="logger_no" defaultValue={r.logger_no ?? ""} className={input} autoComplete="off" /></Field>
              <Field label="Logger reading" hint="e.g. no alarm"><input name="logger_result" defaultValue={r.logger_result ?? ""} className={input} /></Field>
              <YesNo name="logger_excursion" value={r.logger_excursion} label="If a logger: does it show an excursion?" />
              <Field label="Seal number (if any)"><input name="seal_no" defaultValue={r.seal_no ?? ""} className={input} /></Field>
              <YesNo name="coa_attached" value={r.coa_attached} label="CoA in the box" />
              <YesNo name="po_on_dn" value={r.po_on_dn} label="PO # on delivery note" />
              <YesNo name="dn_matches" value={r.dn_matches} label="Delivery note matches the PO (product, NDC, quantity)" />
              <Field label="If anything doesn't match: what was done" hint="QA and the HOD Warehouse are told automatically" className="sm:col-span-2"><input name="discrepancy_note" defaultValue={r.discrepancy_note ?? ""} className={input} /></Field>
              <details className="sm:col-span-2 lg:col-span-4">
                <summary className="cursor-pointer font-medium text-accent">More (stock type, kit / sequence range, remarks)</summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="Stock type"><Select name="stock_type" options={STOCK_TYPES} value={r.stock_type} /></Field>
                  <Field label="Kit range"><input name="kit_range" defaultValue={r.kit_range ?? ""} className={input} /></Field>
                  <Field label="Sequence range"><input name="seq_range" defaultValue={r.seq_range ?? ""} className={input} /></Field>
                  <Field label="Deviation no. (if any)"><input name="vehicle_note" defaultValue={r.vehicle_note ?? ""} className={input} /></Field>
                  <Field label="Remarks" className="sm:col-span-2 lg:col-span-4"><textarea name="remarks" defaultValue={r.remarks ?? ""} rows={2} className={`${input} py-2`} /></Field>
                </div>
              </details>
              {draft && canReceive && <div className="sm:col-span-2 lg:col-span-4"><button className={btnSecondary}>Save</button></div>}
            </fieldset>
          </form>

          <h3 className="mt-6 mb-2 font-semibold">Documents in the box</h3>
          <p className="mb-2 text-sm text-ink-3">Delivery note, invoice, CoA, logger file… choose several at once.</p>
          <Attachments entity="erp_receipts" entityId={id} canUpload={canFiles} kinds={DOC_KINDS} exclude={(k) => k.startsWith("Box") || k === "EPCIS"} />

        </Card>
      )}

      {draft && canReceive && (
        <Card title="3. Scan each pack (DSCSA / EPCIS)">
          {!boxChecked ? <Empty>Check the outside of the box first (step 1), then open it and scan the packs one by one.</Empty>
            : <>{dscsa}{options.length === 0 ? <Empty>This PO has no product lines.</Empty>
            : <AddLine key={lines.length} receiptId={id} lines={options} action={addReceiptLines} noPo={!r.po_id} initialCode={sp.code ? String(sp.code) : undefined}
                epcis={Object.fromEntries(epcis.map((e) => [`${e.gtin}|${e.serial}`, e.lot ?? ""]))} />}</>}
        </Card>
      )}
      {!draft && <Card title="DSCSA / EPCIS">{dscsa}</Card>}

      <Card title={draft ? "4. Lines on this receipt" : "Lines"} pad={false}>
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
                      {l.serials && <div className="mt-1 font-mono text-xs text-ink-3">SN: {(JSON.parse(l.serials) as string[]).join(", ")}</div>}
                      {draft && canReceive ? <DamagedForm l={l} receiptId={id} warehouseId={r.warehouse_id} hasPo={!!r.po_id} /> : l.damaged ? <div className="mt-1 text-sm text-danger">Damaged: {l.damage_note}</div> : null}</td>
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

      {draft && canReceive && (
        <Card title="5. Post the receipt">
          <form action={postReceipt} className="space-y-3">
            <input type="hidden" name="id" value={id} />
            <p className="text-ink-2">Posting puts the goods into Quarantine, gives the GRN number and updates the PO in the CRM.</p>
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
              {r.asl_ok !== 1 && <p className="rounded-xl bg-warn-soft p-3 text-warn">Supplier not confirmed on the approved list (no PO linked): you can only reject until the PO is linked.</p>}
              {(r.damage === 1 || r.logger_excursion === 1 || r.address_ok === 0 || r.po_on_dn === 0 || r.dn_matches === 0) && (
                <p className="rounded-xl bg-danger-soft p-3 text-danger">Check before deciding: {[r.damage === 1 && "box damaged", r.logger_excursion === 1 && `logger excursion (${r.logger_result ?? ""})`, r.address_ok === 0 && "address not on label", r.po_on_dn === 0 && "no PO # on delivery note", r.dn_matches === 0 && "delivery note doesn't match the PO"].filter(Boolean).join(" · ")}{r.discrepancy_note ? `. Receiving: ${r.discrepancy_note}` : ""}. The QA note is required to release.</p>
              )}
              {toDecide.map((l) => {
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
                      <optgroup label="If rejected (red reject bins)">{rej.map((b) => <option key={b.id} value={b.id}>{b.warehouse_code} / {b.code} · {b.zone}</option>)}</optgroup>
                    </select>
                    <details className="sm:col-span-3">
                      <summary className="cursor-pointer text-sm font-semibold text-danger">If rejected: what happens to the goods?</summary>
                      <div className="mt-2 grid gap-2">
                        {REJECT_ACTIONS.map((a, i) => (
                          <label key={a} className="flex min-h-10 items-center gap-2"><input type="radio" name={`reject_action_${l.id}`} value={a} defaultChecked={i === 0} className="size-5" /> {a}</label>
                        ))}
                        {l.po_item_id && <label className="flex min-h-10 items-center gap-2"><input type="checkbox" name={`replacement_${l.id}`} defaultChecked className="size-5" /> The supplier sends a replacement (PO {po?.number} stays open for it)</label>}
                      </div>
                    </details>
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

      {rejected.length > 0 && (
        <Card title="Rejected and damaged goods">
          <ul className="space-y-3">
            {rejected.map((l) => {
              const rts = l.supplier_return_id ? get<{ number: string; status: string }>("SELECT number, status FROM erp_supplier_returns WHERE id = ?", l.supplier_return_id) : null;
              return (
                <li key={l.id} className="rounded-xl border border-danger/40 p-3">
                  <p className="font-semibold">{l.product_name} · lot {l.lot ?? "—"} · {fmtQty(l.qty)} · <StatusBadge status={l.decision!} /></p>
                  <p className="text-sm">{l.damaged ? <>Damaged at receipt: {l.damage_note}</> : <>QA: <b>{l.reject_action ?? "—"}</b></>}
                    {l.replacement ? <> · <b>replacement expected</b> on PO {po?.number}</> : null}</p>
                  {rts ? <Link href={`/supplier-returns/${l.supplier_return_id}`} className="mt-1 inline-block font-semibold text-accent underline">Return to supplier {rts.number} · {rts.status}</Link>
                    : canStore && (
                    <form action={keptToSupplierReturn} className="mt-2"><input type="hidden" name="id" value={id} /><input type="hidden" name="line_id" value={l.id} />
                      <button className={btnSecondary}>Supplier wants it back: start a return</button></form>
                  )}
                </li>
              );
            })}
          </ul>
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
