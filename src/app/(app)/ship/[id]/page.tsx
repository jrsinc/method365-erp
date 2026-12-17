import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePerm, can } from "@/lib/auth/dal";
import { get } from "@/lib/db";
import { issueCustomerRa } from "@/lib/actions/customer-returns";
import { userName } from "@/lib/crm";
import { getSignatures } from "@/lib/inventory/receipts";
import { ANSWERS, S2, S3, S4, TEMP_CLASSES, getPicks, getShipment, getSo, parseAnswers } from "@/lib/inventory/shipments";
import { CARRIERS } from "@/lib/inventory/constants";
import { MEANINGS } from "@/lib/esign";
import {
  cancelShipment, confirmPicked, packShipment, qaInspect, removePick, saveOrderProcessing, scanPick, shipShipment,
} from "@/lib/actions/shipping";
import { Card, ESign, Empty, Field, Flash, PageHeader, Select, StatusBadge, btnDanger, btnPrimary, btnSecondary, fmtDate, fmtQty, input, type SP } from "@/components/ui";
import { Attachments } from "@/components/attachments";
import { PickScan } from "./pick-scan";

export const metadata = { title: "Shipment" };

const STEPS = ["Picking", "Picked", "Checked", "Packed", "Shipped"] as const;
const STEP_LABEL: Record<string, string> = { Picking: "1–2 Order and pick", Picked: "3 QA inspection", Checked: "4 Pack", Packed: "Hand over", Shipped: "Shipped" };

function Questions({ qs, values, disabled }: { qs: readonly { k: string; q: string }[]; values?: Record<string, string>; disabled?: boolean }) {
  return (
    <ol className="space-y-2">
      {qs.map(({ k, q }, i) => (
        <li key={k} className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[1fr_auto] sm:items-center">
          <span>{i + 1}. {q}</span>
          <span className="flex gap-4">
            {ANSWERS.map((a) => (
              <label key={a} className={`flex min-h-11 items-center gap-2 font-semibold ${a === "No" ? "text-danger" : ""}`}>
                <input type="radio" name={`a_${k}`} value={a} required disabled={disabled} defaultChecked={values?.[k] === a} className="size-5" /> {a}
              </label>
            ))}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Answered({ qs, values }: { qs: readonly { k: string; q: string }[]; values: Record<string, string> }) {
  return (
    <ol className="space-y-1 text-sm">
      {qs.map(({ k, q }, i) => <li key={k}>{i + 1}. {q} <b>{values[k] ?? "—"}</b></li>)}
    </ol>
  );
}

export default async function ShipmentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const sp = await searchParams;
  const s = getShipment(id);
  if (!s) notFound();
  const so = getSo(s.so_id);
  const picks = getPicks(id).filter((p) => p.status !== "Cancelled");
  const sigs = getSignatures("erp_shipments", id);
  const canShip = can(user, "erp.ship");
  const canQa = can(user, "erp.qa");
  const total = picks.reduce((t, p) => t + p.qty, 0);
  const allScanned = picks.length > 0 && picks.every((p) => p.scanned_qty >= p.qty);
  const open = s.status !== "Shipped" && s.status !== "Cancelled";
  const stepIx = STEPS.indexOf(s.status as (typeof STEPS)[number]);

  return (
    <div>
      <PageHeader
        title={s.number}
        back={{ href: "/ship", label: "Ship" }}
        sub={<>SO <b>{so?.number}</b> · {so?.account_name} · {s.warehouse_code} · <StatusBadge status={s.status} /></>}
        actions={<>
          <Link href={`/print/shipment/${id}`} target="_blank" className={btnSecondary}>Print Distribution Checklist</Link>
          <Link href={`/ship/${id}/sli`} className={btnSecondary}>SLI (export)</Link>
          {(s.status === "Checked" || s.status === "Packed" || s.status === "Shipped") && <Link href={`/print/pedigree/${id}`} target="_blank" className={btnSecondary}>Certificate of Pedigree</Link>}
        </>}
      />
      <Flash sp={sp} />
      {s.status === "Shipped" && (canShip || can(user, "erp.receive")) && (() => {
        const ra = get<{ id: string; number: string; status: string }>("SELECT id, number, status FROM erp_returns WHERE shipment_id = ? AND status NOT IN ('Cancelled', 'Closed') ORDER BY created_at DESC LIMIT 1", id);
        return ra ? <p className="mb-4 rounded-xl bg-warn-soft px-4 py-3 text-warn">Customer return: <Link href={`/returns/${ra.id}`} className="font-semibold underline">RA {ra.number}</Link> · {ra.status}</p> : (
          <details className="mb-4 rounded-xl border border-line p-3">
            <summary className="cursor-pointer font-semibold text-danger">Customer rejected this shipment? Issue an RA</summary>
            <form action={issueCustomerRa} className="mt-3 flex flex-wrap gap-2">
              <input type="hidden" name="shipment_id" value={id} />
              <input name="reason" required placeholder="Why (e.g. temperature excursion in transit, wrong product, damaged)" className={`${input} flex-1`} />
              <button className={btnDanger}>Issue RA</button>
            </form>
          </details>
        );
      })()}

      {s.status !== "Cancelled" && (
        <ol className="mb-4 grid grid-cols-5 gap-1 text-center text-xs font-semibold sm:text-sm">
          {STEPS.map((st, i) => (
            <li key={st} className={`rounded-lg px-1 py-2 ${i < stepIx ? "bg-good-soft text-good" : i === stepIx ? "bg-accent text-accent-ink" : "bg-surface-2 text-ink-3"}`}>{STEP_LABEL[st]}</li>
          ))}
        </ol>
      )}

      <Card title="Customer and order">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-ink-3">Customer</dt><dd className="font-semibold">{so?.account_name} <StatusBadge status={so?.qa_status ?? "Not qualified"} /></dd></div>
          <div><dt className="text-ink-3">Customer PO</dt><dd>{so?.customer_po ?? "—"}</dd></div>
          <div><dt className="text-ink-3">Bill to</dt><dd className="whitespace-pre-line">{so?.bill_to ?? "—"}</dd></div>
          <div><dt className="text-ink-3">Ship to</dt><dd className="whitespace-pre-line">{so?.ship_to ?? "—"}</dd></div>
        </dl>
      </Card>

      <Card title="Section 1 · Order processing">
        <form action={saveOrderProcessing} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <input type="hidden" name="id" value={id} />
          <fieldset disabled={s.status !== "Picking" || !canShip} className="contents">
            <Field label="Temperature" hint="Suggested from the items' storage zones."><Select name="temp_class" options={TEMP_CLASSES} value={s.temp_class} required /></Field>
            <Field label="Name of the requestor"><input name="requestor" defaultValue={s.requestor ?? ""} className={input} /></Field>
            <Field label="Date of shipment request"><input type="date" name="request_date" defaultValue={s.request_date?.slice(0, 10) ?? ""} className={input} /></Field>
            <Field label="Refer to client specific documents"><Select name="client_docs" options={ANSWERS} value={s.client_docs} placeholder="Choose…" /></Field>
            <Field label="TRD required?"><Select name="trd_required" options={[{ v: "0", l: "N/A" }, { v: "1", l: "Yes" }]} value={String(s.trd_required)} /></Field>
            <Field label="TRD quantity"><input type="number" min={0} name="trd_qty" defaultValue={s.trd_qty ?? ""} className={input} /></Field>
            <Field label="Notes / client instructions" className="sm:col-span-2 lg:col-span-3"><textarea name="notes" rows={2} defaultValue={s.notes ?? ""} className={`${input} py-2`} /></Field>
            {s.status === "Picking" && canShip && <div><button className={btnSecondary}>Save</button></div>}
          </fieldset>
        </form>
        <p className="mt-2 text-sm text-ink-3">Client order available: <b>Yes</b> (CRM {so?.number}).</p>
      </Card>

      <Card title={`Pick list · ${fmtQty(total)} units (earliest expiry first)`} pad={false}>
        {s.qa_note && s.status === "Picking" && <p className="m-4 rounded-xl bg-danger-soft p-3 text-danger">QA sent this back: {s.qa_note}</p>}
        {picks.length === 0 ? <div className="p-4"><Empty>No picks.</Empty></div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-left text-ink-3"><tr><th className="p-3">Bin</th><th className="p-3">Product</th><th className="p-3">Lot</th><th className="p-3">Expiry</th><th className="p-3">Qty</th><th className="p-3">Scanned</th><th /></tr></thead>
              <tbody>
                {picks.map((p) => {
                  const scanning = s.status === "Picking" || s.status === "Picked";
                  const ok = p.scanned_qty >= p.qty;
                  return (
                    <tr key={p.id} className={`border-t border-line align-top ${scanning && ok ? "bg-good-soft/50" : ""}`}>
                      <td className="p-3 font-mono text-base font-semibold">{p.location_code}</td>
                      <td className="p-3"><b>{p.product_name}</b><div className="text-ink-3">{p.material_id ? `${p.material_id_type}# ${p.material_id}` : ""}</div></td>
                      <td className="p-3 font-mono text-base font-semibold">{p.lot ?? "—"}</td>
                      <td className="p-3">{fmtDate(p.expiry)}</td>
                      <td className="p-3 text-base font-semibold">{fmtQty(p.qty)} {p.uom ?? ""}</td>
                      <td className="p-3">{scanning ? <span className={ok ? "font-semibold text-good" : ""}>{ok ? "✓ " : ""}{fmtQty(p.scanned_qty)} / {fmtQty(p.qty)}</span> : p.status}</td>
                      <td className="p-3">
                        {s.status === "Picking" && canShip && (
                          <div className="flex flex-col gap-2">
                            {!ok && (
                              <details>
                                <summary className="cursor-pointer text-sm font-semibold text-accent">Barcode won&apos;t scan?</summary>
                                <form action={scanPick} className="mt-2 flex flex-wrap gap-2">
                                  <input type="hidden" name="id" value={id} /><input type="hidden" name="pick_id" value={p.id} />
                                  <input name="lot" required placeholder="Lot on the pack" className={`${input} w-36`} />
                                  <input name="qty" type="number" min={1} max={p.qty - p.scanned_qty} defaultValue={p.qty - p.scanned_qty} className={`${input} w-24`} />
                                  <button className={btnSecondary}>Confirm</button>
                                </form>
                              </details>
                            )}
                            <form action={removePick}><input type="hidden" name="id" value={id} /><input type="hidden" name="pick_id" value={p.id} />
                              <button className="min-h-10 rounded-lg px-3 text-sm font-medium text-danger hover:bg-danger-soft">Remove</button></form>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {s.status === "Picking" && canShip && (
          <div className="p-4"><PickScan id={id} action={scanPick} bins={[...new Set(picks.filter((p) => p.status === "Reserved").map((p) => p.location_code))].map((code) => {
            const here = picks.filter((p) => p.status === "Reserved" && p.location_code === code);
            return { code, todo: here.map((p) => `${p.product_name} lot ${p.lot ?? "—"}: ${p.scanned_qty} of ${p.qty} scanned`).join("; ") };
          })} /></div>
        )}
      </Card>

      {s.status === "Picking" && canShip && (
        <Card title="Section 2 · Picking">
          {!allScanned ? <p className="text-ink-3">Scan every pack on the pick list first.</p> : (
            <form action={confirmPicked} className="space-y-3">
              <input type="hidden" name="id" value={id} />
              <Questions qs={S2} />
              <p>5. Total quantity picked as per client order: <b>{fmtQty(total)}</b></p>
              <ESign meaning={MEANINGS.picked} name={user.name} />
              <button className={btnPrimary}>Sign: picked</button>
            </form>
          )}
        </Card>
      )}
      {s.s2 && <Card title="Section 2 · Picking (done)"><Answered qs={S2} values={parseAnswers(s.s2)} /><p className="mt-2 text-sm">Total picked: <b>{parseAnswers(s.s2).total}</b> · Picked by {userName(s.picked_by)}, {s.picked_at} UTC</p></Card>}

      {s.status === "Picked" && (
        <Card title="Section 3 · Inspection (QA second check)">
          {!canQa ? <p className="text-ink-3">Waiting for QA. A QA person (not the picker) inspects the picked goods.</p>
            : s.picked_by === user.id ? <p className="text-danger">You picked this shipment. Another QA person must inspect it (four-eyes rule).</p>
            : (
              <div className="space-y-3">
                <p className="text-ink-2">Scan each pack again to confirm product, lot and expiry, then answer the questions.</p>
                <PickScan id={id} action={scanPick} />
                <form action={qaInspect} className="space-y-3">
                  <input type="hidden" name="id" value={id} />
                  <Questions qs={S3} />
                  <Field label={`6. Total quantity packed as per client order (should be ${fmtQty(total)})`}><input type="number" name="total" min={0} step="any" className={`${input} max-w-40`} /></Field>
                  <Field label="QA note" hint="Required if it fails."><textarea name="qa_note" rows={2} className={`${input} py-2`} /></Field>
                  <div className="flex gap-5">
                    <label className="flex min-h-12 items-center gap-2 font-semibold text-good"><input type="radio" name="result" value="pass" required className="size-5" /> Pass</label>
                    <label className="flex min-h-12 items-center gap-2 font-semibold text-danger"><input type="radio" name="result" value="fail" className="size-5" /> Fail: back to picking</label>
                  </div>
                  <ESign meaning={`${MEANINGS.qa_checked} / ${MEANINGS.qa_check_failed}`} name={user.name} />
                  <button className={btnPrimary}>Sign inspection</button>
                </form>
              </div>
            )}
        </Card>
      )}
      {s.s3 && <Card title="Section 3 · Inspection (done)"><Answered qs={S3} values={parseAnswers(s.s3)} /><p className="mt-2 text-sm">Total packed: <b>{parseAnswers(s.s3).total}</b> · Inspected by QA {userName(s.checked_by)}, {s.checked_at} UTC{s.qa_note ? ` · ${s.qa_note}` : ""}</p></Card>}

      {s.status === "Checked" && canShip && (
        <Card title="Section 4 · Packing">
          <form action={packShipment} className="space-y-3">
            <input type="hidden" name="id" value={id} />
            <Questions qs={S4} />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="TRD serial number" hint={s.trd_required ? `Required: ${s.trd_qty ?? 1} TRD(s).` : "If used."}><input name="trd_serial" className={input} required={!!s.trd_required} /></Field>
              <Field label="TRD switched on at"><input type="datetime-local" name="trd_on_at" className={input} required={!!s.trd_required} /></Field>
              <Field label="Carrier"><Select name="carrier" options={CARRIERS} required placeholder="Choose…" /></Field>
              <Field label="Waybill number"><input name="waybill" required className={input} /></Field>
              <Field label="Invoice number"><input name="invoice_no" className={input} /></Field>
            </div>
            <ESign meaning={MEANINGS.packed} name={user.name} />
            <button className={btnPrimary}>Sign: packed</button>
          </form>
        </Card>
      )}
      {s.s4 && <Card title="Section 4 · Packing (done)"><Answered qs={S4} values={parseAnswers(s.s4)} />
        <p className="mt-2 text-sm">TRD {s.trd_serial ?? "—"} on {s.trd_on_at ?? "—"} · {s.carrier} waybill <b>{s.waybill}</b> · invoice {s.invoice_no ?? "—"} · Performed by {userName(s.packed_by)}, {s.packed_at} UTC</p></Card>}

      {s.status === "Packed" && canShip && (
        <Card title="Hand over to the carrier">
          <form action={shipShipment} className="space-y-3">
            <input type="hidden" name="id" value={id} />
            <p className="text-ink-2">Hand over one shipment at a time. Signing takes the stock out of the warehouse and marks the sales order shipped in the CRM.</p>
            <ESign meaning={MEANINGS.shipped} name={user.name} />
            <button className={btnPrimary}>Sign: shipped</button>
          </form>
        </Card>
      )}

      <Card title="Documents and photos">
        <Attachments entity="erp_shipments" entityId={id} canUpload={canShip || canQa}
          kinds={["Photo of material", "Photo of logger", "Packing slip", "Invoice", "Waybill", "Pre-alert / approval e-mail", "Temperature data", "DSCSA / EPCIS", "Signed checklist", "Other"]} />
      </Card>

      {open && canShip && (
        <Card title="Cancel this shipment">
          <form action={cancelShipment} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="id" value={id} />
            <Field label="Reason"><input name="reason" required className={`${input} min-w-72`} /></Field>
            <button className={btnDanger}>Cancel shipment</button>
          </form>
        </Card>
      )}

      {sigs.length > 0 && (
        <Card title="Signatures">
          <ul className="space-y-1 text-sm">{sigs.map((g, i) => <li key={i}><b>{g.meaning}</b>: {g.user_name}, {g.signed_at} UTC{g.note ? ` — ${g.note}` : ""}</li>)}</ul>
        </Card>
      )}
    </div>
  );
}
