import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePerm, can } from "@/lib/auth/dal";
import { all } from "@/lib/db";
import { userName } from "@/lib/crm";
import { getSignatures } from "@/lib/inventory/receipts";
import { disposableStock, getDisposition, getDispositionLines } from "@/lib/inventory/dispositions";
import { CARRIERS, DISP_DOC, DISPOSITIONS, SUPPLIER_OK } from "@/lib/inventory/constants";
import { MEANINGS } from "@/lib/esign";
import {
  addDispositionLines, approveCertificate, cancelDisposition, destructionOpsCheck, destructionPicked, destructionQa, dispatchDestruction,
  prepareDisposition, recordCodSent, removeDispositionLine, returnToCustomer, reviewCertificate, saveDecisions, verifyDisposition,
} from "@/lib/actions/dispositions";
import { Card, ESign, Empty, Field, Flash, PageHeader, Select, StatusBadge, btnDanger, btnPrimary, btnSecondary, fmtDate, fmtQty, input, type SP } from "@/components/ui";
import { Attachments } from "@/components/attachments";

export const metadata = { title: "Disposition record" };

const KINDS = [DISP_DOC.approval, DISP_DOC.legal, DISP_DOC.cert, "Pickup receipt / manifest", "Photo", "Other document"];
const today = () => new Date().toISOString().slice(0, 10);
const DEC_CSS: Record<string, string> = { Destroy: "bg-danger-soft text-danger", Store: "bg-surface-2 text-ink-2", Return: "bg-accent-soft text-accent" };

function Done({ who, at, children }: { who: string | null; at: string | null; children: React.ReactNode }) {
  return <p className="text-sm"><span className="font-semibold text-good">✓ {children}</span>: {userName(who)}, {at} UTC</p>;
}

export default async function DispositionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const sp = await searchParams;
  const d = getDisposition(id);
  if (!d) notFound();
  const lines = getDispositionLines(id);
  const sigs = getSignatures("erp_dispositions", id);
  const store = can(user, "erp.store");
  const draft = store && d.status === "Draft";
  const approved = d.status === "Approved";
  const destroy = lines.filter((l) => l.decision === "Destroy");
  const back = lines.filter((l) => l.decision === "Return");
  const backOpen = back.filter((l) => !l.done_at);
  const free = draft ? disposableStock(d.warehouse_id) : [];
  const vendors = approved && d.qa_at && !d.dispatched_at
    ? all<{ id: string; name: string; category: string | null }>(`SELECT id, name, category FROM suppliers WHERE status IN (${SUPPLIER_OK.map(() => "?").join(",")}) AND deactivated_at IS NULL ORDER BY name`, ...SUPPLIER_OK)
    : [];
  const canFiles = (store || can(user, "erp.qa")) && d.status !== "Cancelled";
  const units = (ls: typeof lines) => fmtQty(ls.reduce((a, l) => a + l.qty, 0));

  const steps: [string, boolean][] = [["Customer decided", !!d.prepared_at], ["Verified", !!d.verified_at]];
  if (destroy.length) steps.push(["Picked", !!d.picked_at], ["Ops verified", !!d.ops_checked_at], ["QA approved", !!d.qa_at], ["To vendor", !!d.dispatched_at], ["Certificate reviewed", !!d.cert_reviewed_at], ["QA approved CoD", !!d.cert_qa_at]);
  if (back.length) steps.push(["Returned to customer", !!d.returned_at]);

  return (
    <div>
      <PageHeader
        title={`Disposition ${d.number}`}
        back={{ href: "/dispositions", label: "Disposition" }}
        sub={<span className="flex flex-wrap items-center gap-2"><StatusBadge status={d.status} /> {d.client_name} · protocol {d.protocol} · {d.warehouse_code}
          {d.return_id && <Link href={`/returns/${d.return_id}`} className="font-semibold text-accent underline">return {d.return_number}</Link>}</span>}
        actions={<Link href={`/print/disposition/${id}`} target="_blank" className={btnSecondary}>Print FRM/OPS/047{destroy.length ? " + 009" : ""}</Link>}
      />
      <Flash sp={sp} />

      <ol className="mb-4 flex flex-wrap gap-2">
        {steps.map(([label, on], i) => (
          <li key={label} className={`rounded-full px-3 py-1 text-sm font-semibold ${on ? "bg-good-soft text-good" : "bg-surface-2 text-ink-3"}`}>{i + 1}. {label}{on ? " ✓" : ""}</li>
        ))}
      </ol>
      {d.status === "Cancelled" && <p className="mb-4 rounded-xl bg-danger-soft px-4 py-3 font-medium text-danger">Cancelled by {userName(d.cancelled_by)} on {d.cancelled_at} UTC: {d.cancel_reason}</p>}
      {d.status === "Closed" && <p className="mb-4 rounded-xl bg-good-soft px-4 py-3 font-medium text-good">Closed {d.closed_at} UTC: every line has been carried out.</p>}

      <Card title={`1. Material and the customer's disposition (FRM/OPS/047) · ${lines.length} line(s), ${units(lines)} unit(s)`}>
        {lines.length === 0 ? <Empty>No material yet. Tick the stock to add below.</Empty> : (
          <form action={saveDecisions}>
            <input type="hidden" name="id" value={id} />
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-ink-3"><tr><th className="py-1">Product</th><th>Material ID</th><th>Lot</th><th>Expiry</th><th>Kit / ID</th><th>Bin</th><th>Status</th><th>Qty</th><th>Disposition</th><th /></tr></thead>
                <tbody className="divide-y divide-line">
                  {lines.map((l) => {
                    const changed = !l.done_at && (l.stock_qty == null || l.stock_qty !== l.qty);
                    return (
                      <tr key={l.id} className={changed ? "bg-warn-soft/50" : ""}>
                        <td className="py-2">{l.product_name}</td><td>{l.material_id}</td><td className="font-mono">{l.lot}</td><td>{fmtDate(l.expiry)}</td><td className="font-mono">{l.kit}</td>
                        <td className="font-mono">{l.location_code}</td>
                        <td><StatusBadge status={l.done_at ? (l.decision === "Destroy" ? "Destroyed" : l.decision === "Return" ? "Returned to customer" : l.stock_status ?? l.status_from) : l.stock_status ?? "gone"} /></td>
                        <td>{fmtQty(l.qty)}{changed && <span className="block text-xs font-semibold text-warn">bin now {fmtQty(l.stock_qty)}</span>}</td>
                        <td>{draft ? (
                          <select name={`decision_${l.id}`} defaultValue={l.decision ?? ""} className="min-h-10 rounded-lg border border-line bg-surface px-2">
                            <option value="">Choose…</option>{DISPOSITIONS.map((x) => <option key={x}>{x}</option>)}
                          </select>
                        ) : l.decision && <span className={`rounded-full px-2.5 py-0.5 font-semibold ${DEC_CSS[l.decision]}`}>{l.decision}</span>}</td>
                        <td>{draft && <button formAction={removeDispositionLine.bind(null, l.id)} className="min-h-10 px-2 font-semibold text-danger">Remove</button>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {draft ? (
              <div className="mt-4 space-y-3">
                <Field label="Same disposition for every line (optional)" className="max-w-xs"><Select name="all" options={DISPOSITIONS} placeholder="Line by line" /></Field>
                <p className="text-sm text-ink-2">Send the printed form (or an e-mail with the list) to the customer. Record their answer here (SOP OPS-012 5.1–5.2).</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Customer representative *"><input name="customer_rep" defaultValue={d.customer_rep ?? ""} className={input} /></Field>
                  <Field label="Date of the customer's approval *"><input type="date" name="approval_date" defaultValue={d.approval_date ?? ""} className={input} /></Field>
                  <Field label="Reference *" hint="e.g. the e-mail subject and date"><input name="approval_ref" defaultValue={d.approval_ref ?? ""} className={input} /></Field>
                  <Field label="Notes" className="sm:col-span-3"><input name="notes" defaultValue={d.notes ?? ""} className={input} /></Field>
                </div>
                <button className={btnSecondary}>Save the decisions</button>
              </div>
            ) : d.customer_rep && (
              <p className="mt-3 text-sm"><b>Approved by the customer:</b> {d.customer_rep}, {fmtDate(d.approval_date)} · {d.approval_ref}{d.notes ? ` · ${d.notes}` : ""}</p>
            )}
          </form>
        )}
      </Card>

      {draft && (
        <Card title={`Add stock from the red bins (${free.length})`}>
          {free.length === 0 ? <Empty>No returned, expired, rejected or damaged stock in {d.warehouse_code} that isn&apos;t already on a record.</Empty> : (
            <form action={addDispositionLines}>
              <input type="hidden" name="id" value={id} />
              <div className="max-h-96 overflow-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-ink-3"><tr><th className="py-1" /><th>Product</th><th>Lot</th><th>Expiry</th><th>Kit / ID</th><th>Bin</th><th>Status</th><th>Qty</th><th>Return</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {free.map((s) => (
                      <tr key={s.id}>
                        <td className="py-1"><input type="checkbox" name="stock_id" value={s.id} className="size-5" aria-label={`Add ${s.product_name} ${s.lot ?? ""}`} /></td>
                        <td>{s.product_name}</td><td className="font-mono">{s.lot}</td><td>{fmtDate(s.expiry)}</td><td className="font-mono">{s.kit}</td><td className="font-mono">{s.location_code}</td>
                        <td><StatusBadge status={s.status} /></td><td>{fmtQty(s.qty)}</td><td className="font-mono">{s.return_number}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button className={`${btnSecondary} mt-3`}>Add the ticked stock</button>
            </form>
          )}
        </Card>
      )}

      <Card title="Documents">
        <p className="mb-2 text-sm text-ink-2">Attach the customer&apos;s approval, the statutory / legal documents for the destruction, and the vendor&apos;s certificate of destruction.</p>
        <Attachments entity="erp_dispositions" entityId={id} canUpload={canFiles} kinds={KINDS} />
      </Card>

      <Card title="2. Prepared and verified (FRM/OPS/047 signatures)">
        <div className="space-y-2">
          {d.prepared_at && <Done who={d.prepared_by} at={d.prepared_at}>Prepared by (Project Manager)</Done>}
          {d.verified_at && <Done who={d.verified_by} at={d.verified_at}>Verified by (Warehouse member)</Done>}
        </div>
        {draft && lines.length > 0 && (
          <form action={prepareDisposition} className="mt-3 space-y-3">
            <input type="hidden" name="id" value={id} />
            <p className="text-sm text-ink-2">Every line needs a disposition, the customer&apos;s approval must be saved above and attached as &quot;{DISP_DOC.approval}&quot;.</p>
            <ESign meaning={MEANINGS.disp_prepared} name={user.name} />
            <button className={btnPrimary}>Sign as prepared</button>
          </form>
        )}
        {store && d.status === "Prepared" && (d.prepared_by === user.id ? <p className="mt-3 text-warn">You prepared this record: another warehouse member must verify it.</p> : (
          <div className="mt-3 grid gap-4 lg:grid-cols-2">
            <form action={verifyDisposition} className="space-y-3">
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="decision" value="verify" />
              <p className="text-sm text-ink-2">Check the stock in the bins against the list and the customer&apos;s approval. Signing carries out the decisions: Destroy lines become Pending destruction.</p>
              <ESign meaning={MEANINGS.disp_verified} name={user.name} />
              <button className={btnPrimary}>Sign as verified</button>
            </form>
            <form action={verifyDisposition} className="space-y-3">
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="decision" value="reopen" />
              <Field label="Something is wrong: send it back"><textarea name="reason" rows={2} required className={`${input} py-2`} /></Field>
              <button className={btnSecondary}>Send back</button>
            </form>
          </div>
        ))}
        {!d.prepared_at && !draft && d.status !== "Cancelled" && <p className="text-ink-3">Not prepared yet.</p>}
      </Card>

      {destroy.length > 0 && (d.verified_at || d.status === "Closed") && (
        <Card title={`3. Destruction (FRM/OPS/009) · ${destroy.length} line(s), ${units(destroy)} unit(s)`}>
          <div className="space-y-2">
            {d.picked_at && <Done who={d.picked_by} at={d.picked_at}>Material picked by Operation</Done>}
            {d.ops_checked_at && <Done who={d.ops_checked_by} at={d.ops_checked_at}>Material verified by Operation</Done>}
            {d.qa_at && <Done who={d.qa_by} at={d.qa_at}>Verified and approved by QA</Done>}
            {d.dispatched_at && <p className="text-sm"><span className="font-semibold text-good">✓ Handed to {d.vendor_name}</span> on {fmtDate(d.dispatch_date)} by {userName(d.dispatched_by)} · legal documents: {d.legal_ref}{d.dispatch_ref ? ` · ${d.dispatch_ref}` : ""}</p>}
            {d.cert_reviewed_at && <Done who={d.cert_reviewed_by} at={d.cert_reviewed_at}>Certificate {d.cert_no} ({fmtDate(d.cert_date)}) reviewed by Operations, stock written off</Done>}
            {d.cert_qa_at && <Done who={d.cert_qa_by} at={d.cert_qa_at}>Certificate approved by Quality Assurance</Done>}
            {d.cod_sent_date && <p className="text-sm"><span className="font-semibold text-good">✓ Sent to the client and sponsor</span> {fmtDate(d.cod_sent_date)}: {d.cod_sent_ref}</p>}
          </div>

          {approved && !d.picked_at && store && (
            <form action={destructionPicked} className="mt-3 space-y-3">
              <input type="hidden" name="id" value={id} />
              <p className="text-sm text-ink-2">Pick every Destroy line from its bin (SOP OPS-012 5.5) to the destruction area.</p>
              <ESign meaning={MEANINGS.destr_picked} name={user.name} />
              <button className={btnPrimary}>Sign: material picked</button>
            </form>
          )}
          {approved && d.picked_at && !d.ops_checked_at && store && (d.picked_by === user.id ? <p className="mt-3 text-warn">You picked it: another Operation person verifies it.</p> : (
            <form action={destructionOpsCheck} className="mt-3 space-y-3">
              <input type="hidden" name="id" value={id} />
              <p className="text-sm text-ink-2">Check the picked material against the customer&apos;s request: product, lot, kit and quantity (5.6).</p>
              <ESign meaning={MEANINGS.destr_verified} name={user.name} />
              <button className={btnPrimary}>Sign: material verified</button>
            </form>
          ))}
          {approved && d.ops_checked_at && !d.qa_at && can(user, "erp.qa") && (d.picked_by === user.id || d.ops_checked_by === user.id ? <p className="mt-3 text-warn">You picked or verified it: another QA person approves it.</p> : (
            <form action={destructionQa} className="mt-3 space-y-3">
              <input type="hidden" name="id" value={id} />
              <Field label="QA note (required to send back)"><textarea name="note" rows={2} className={`${input} py-2`} /></Field>
              <ESign meaning={MEANINGS.destr_qa} name={user.name} />
              <div className="flex flex-wrap gap-2">
                <button name="decision" value="approve" className={btnPrimary}>Verify and approve the destruction</button>
                <button name="decision" value="reject" className={btnSecondary}>Send back to be picked again</button>
              </div>
            </form>
          ))}
          {approved && d.qa_at && !d.dispatched_at && store && (
            <form action={dispatchDestruction} className="mt-3 space-y-3">
              <input type="hidden" name="id" value={id} />
              <p className="text-sm text-ink-2">Pack it in a suitable or vendor-supplied container as the state rules require (5.8). It can&apos;t leave without the statutory / legal documents (5.10) and an approved vendor (5.4).</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Destruction vendor *" hint="Approved suppliers in the CRM only."><Select name="vendor_id" options={vendors.map((v) => ({ v: v.id, l: `${v.name}${v.category ? ` · ${v.category}` : ""}` }))} value={d.vendor_id} placeholder="Choose…" /></Field>
                <Field label="Statutory / legal documents: reference *" hint={`Attach them above as "${DISP_DOC.legal}".`}><input name="legal_ref" defaultValue={d.legal_ref ?? ""} className={input} /></Field>
                <Field label="Date the vendor collected it *"><input type="date" name="dispatch_date" defaultValue={d.dispatch_date ?? today()} className={input} /></Field>
                <Field label="Manifest / pickup receipt no."><input name="dispatch_ref" defaultValue={d.dispatch_ref ?? ""} className={input} /></Field>
              </div>
              <ESign meaning={MEANINGS.destr_dispatched} name={user.name} />
              <button className={btnPrimary}>Sign: handed to the vendor</button>
            </form>
          )}
          {approved && d.dispatched_at && !d.cert_reviewed_at && (can(user, "erp.adjust") ? (
            <form action={reviewCertificate} className="mt-3 space-y-3">
              <input type="hidden" name="id" value={id} />
              <p className="text-sm text-ink-2">Attach the vendor&apos;s certificate above as &quot;{DISP_DOC.cert}&quot;, check it against the list (5.13). Signing writes the stock off as destroyed (5.14).</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Certificate number *"><input name="cert_no" defaultValue={d.cert_no ?? ""} className={input} /></Field>
                <Field label="Certificate date *"><input type="date" name="cert_date" defaultValue={d.cert_date ?? ""} className={input} /></Field>
                <Field label="Remarks (FRM/OPS/009)" className="sm:col-span-2"><textarea name="remarks" rows={2} defaultValue={d.remarks ?? ""} className={`${input} py-2`} /></Field>
              </div>
              <label className="flex min-h-12 items-center gap-3"><input type="checkbox" name="matches" value="yes" className="size-5" /> The certificate matches the list: products, lots and quantities</label>
              <ESign meaning={MEANINGS.cod_reviewed} name={user.name} />
              <button className={btnPrimary}>Sign: certificate reviewed, write the stock off</button>
            </form>
          ) : <p className="mt-3 text-ink-3">Waiting for the vendor&apos;s certificate; the Operations manager reviews it.</p>)}
          {approved && d.cert_reviewed_at && !d.cert_qa_at && can(user, "erp.qa") && (d.cert_reviewed_by === user.id ? <p className="mt-3 text-warn">You reviewed the certificate: another person approves it for QA.</p> : (
            <form action={approveCertificate} className="mt-3 space-y-3">
              <input type="hidden" name="id" value={id} />
              <ESign meaning={MEANINGS.cod_approved} name={user.name} />
              <button className={btnPrimary}>Approve the certificate of destruction</button>
            </form>
          ))}
          {d.cert_qa_at && store && (
            <form action={recordCodSent} className="mt-3 grid gap-3 sm:grid-cols-3">
              <input type="hidden" name="id" value={id} />
              <Field label="Sent to client and sponsor on *"><input type="date" name="cod_sent_date" defaultValue={d.cod_sent_date ?? today()} className={input} /></Field>
              <Field label="Reference *" hint="e.g. e-mail subject" className="sm:col-span-2"><input name="cod_sent_ref" defaultValue={d.cod_sent_ref ?? ""} className={input} /></Field>
              <button className={`${btnSecondary} sm:col-span-3 sm:justify-self-start`}>{d.cod_sent_date ? "Update" : "Record that it was sent"}</button>
            </form>
          )}
        </Card>
      )}

      {back.length > 0 && (d.verified_at || d.status === "Closed") && (
        <Card title={`4. Return to the customer · ${back.length} line(s), ${units(back)} unit(s)`}>
          {d.returned_at && <p className="text-sm"><span className="font-semibold text-good">✓ Shipped</span> {fmtDate(d.returned_date)} by {d.returned_carrier}, waybill {d.returned_waybill} · {userName(d.returned_by)}, {d.returned_at} UTC</p>}
          {approved && backOpen.length > 0 && (can(user, "erp.ship") ? (
            <form action={returnToCustomer} className="mt-3 space-y-3">
              <input type="hidden" name="id" value={id} />
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Ship date *"><input type="date" name="returned_date" defaultValue={today()} className={input} /></Field>
                <Field label="Carrier *"><Select name="returned_carrier" options={CARRIERS} placeholder="Choose…" /></Field>
                <Field label="Waybill number *"><input name="returned_waybill" className={input} /></Field>
              </div>
              <ESign meaning={MEANINGS.disp_returned} name={user.name} />
              <button className={btnPrimary}>Sign: returned to the customer, take it off stock</button>
            </form>
          ) : <p className="mt-3 text-ink-3">Waiting for shipping.</p>)}
        </Card>
      )}

      {sigs.length > 0 && (
        <Card title="Signatures">
          <ul className="space-y-1 text-sm">{sigs.map((s, i) => <li key={i}><b>{s.meaning}</b>: {s.user_name}, {s.signed_at} UTC{s.note ? ` · “${s.note}”` : ""}</li>)}</ul>
        </Card>
      )}

      {store && (d.status === "Draft" || d.status === "Prepared") && (
        <details className="mb-6">
          <summary className="cursor-pointer font-semibold text-danger">Cancel this record</summary>
          <form action={cancelDisposition} className="mt-3 flex flex-wrap items-end gap-2">
            <input type="hidden" name="id" value={id} />
            <Field label="Reason" className="min-w-64 flex-1"><input name="reason" required className={input} /></Field>
            <button className={btnDanger}>Cancel record</button>
          </form>
        </details>
      )}
    </div>
  );
}
