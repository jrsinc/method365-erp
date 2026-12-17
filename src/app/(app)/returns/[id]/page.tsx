import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePerm, can } from "@/lib/auth/dal";
import { createCreditNote } from "@/lib/actions/customer-returns";
import { creditNotesOfReturn, money } from "@/lib/credit-notes";
import { all } from "@/lib/db";
import { listFiles } from "@/lib/files";
import { userName } from "@/lib/crm";
import { activePeople } from "@/lib/notify";
import { getReturn, getReturnLines, reconcile } from "@/lib/inventory/returns";
import { getSignatures } from "@/lib/inventory/receipts";
import { dispositionsOfReturn } from "@/lib/inventory/dispositions";
import { suggestLocations } from "@/lib/inventory/stock";
import { CARRIERS, YES_NO_NA } from "@/lib/inventory/constants";
import { MEANINGS } from "@/lib/esign";
import { addExpectedLines, addReturnedLines, cancelReturn, postReturn, qaInspectReturn, recordArrival, recordDispositionAsked, removeReturnLine, saveReturnNotice } from "@/lib/actions/returns";
import { Card, ESign, Empty, Field, Flash, PageHeader, Select, StatusBadge, btnDanger, btnPrimary, btnSecondary, daysUntil, fmtDate, fmtQty, input, type SP } from "@/components/ui";
import { Attachments } from "@/components/attachments";
import { BoxPhotos } from "@/components/box-photos";
import { NoticeFields } from "../notice-fields";
import { ReturnScan, type ReturnProduct } from "./return-scan";

export const metadata = { title: "Return" };

const DOC_KINDS = ["Site return form (FRM/OPS/023)", "Logger data", "Client e-mail", "Inspection / impact assessment report", "Other document", "Other photo"];
const ynText = (v: number | null) => (v == null ? "—" : v ? "Yes" : "No");

function YesNo({ name, value, label }: { name: string; value: number | null; label: string }) {
  return (
    <fieldset className="rounded-xl border border-line p-2">
      <legend className="px-1 text-sm font-semibold text-ink-2">{label}</legend>
      <div className="flex gap-4">
        {([["yes", "Yes", 1], ["no", "No", 0]] as const).map(([v, l, n]) => (
          <label key={v} className="flex min-h-10 items-center gap-2"><input type="radio" name={name} value={v} defaultChecked={value === n} className="size-5" /> {l}</label>
        ))}
      </div>
    </fieldset>
  );
}

export default async function ReturnPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const sp = await searchParams;
  const r = getReturn(id);
  if (!r) notFound();
  const lines = getReturnLines(id);
  const expected = lines.filter((l) => l.kind === "expected");
  const received = lines.filter((l) => l.kind === "received");
  const rec = reconcile(r, lines);
  const sigs = getSignatures("erp_returns", id);
  const canReceive = can(user, "erp.receive");
  const editable = canReceive && (r.status === "Notified" || r.status === "Receiving");
  const counting = canReceive && r.status === "Receiving";
  const canQa = can(user, "erp.qa") && r.status === "Awaiting QA";
  const files = listFiles("erp_returns", id);
  const photos = files.filter((x) => x.kind.startsWith("Box") && x.mime.startsWith("image/")).map((x) => ({ id: x.id, name: x.filename }));
  const canFiles = (canReceive && r.status !== "Cancelled") || can(user, "erp.qa");
  const left = r.status === "Receiving" ? daysUntil(r.recon_due) : null;
  const disps = dispositionsOfReturn(id);

  // Products the ERP knows, with the free returns bins for each storage zone (worked out once per zone).
  const prods = all<{ id: string; name: string; material_id: string | null; gtin: string | null; lot_controlled: number; zone: string | null; hazmat: number }>(
    `SELECT p.id, p.name, p.material_id, i.gtin, i.lot_controlled, i.zone, i.hazmat FROM products p JOIN erp_items i ON i.product_id = p.id
      WHERE p.deactivated_at IS NULL ORDER BY p.name LIMIT 1000`);
  const codes = all<{ product_id: string; code: string }>("SELECT product_id, code FROM erp_item_codes");
  const binsByZone = new Map<string, { id: string; label: string }[]>();
  const products: ReturnProduct[] = prods.map((p) => {
    const zk = `${p.zone}|${p.hazmat}`;
    if (counting && !binsByZone.has(zk))
      binsByZone.set(zk, suggestLocations(p.id, "Returned", r.warehouse_id, null, id).map((b) => ({ id: b.id, label: `${b.warehouse_code} / ${b.code} · ${b.zone}` })));
    return { id: p.id, name: p.name, material: p.material_id, gtin: p.gtin, codes: codes.filter((c) => c.product_id === p.id).map((c) => c.code), lot_controlled: !!p.lot_controlled, bins: binsByZone.get(zk) ?? [] };
  });

  const steps = [["Notice", true], ["Arrived", !!r.arrived_at], ["Counted", !!r.received_at], ["QA inspected", !!r.qa_at], ["Client asked", !!r.disposition_asked_at]] as const;

  return (
    <div>
      <PageHeader
        title={`Return ${r.number}`}
        back={{ href: "/returns", label: "Returns" }}
        sub={<span className="flex flex-wrap items-center gap-2"><StatusBadge status={r.status} /> {r.client_name} · protocol {r.protocol} · site {r.site_id}{r.site_name ? ` (${r.site_name})` : ""}</span>}
        actions={<Link href={`/print/return/${id}`} target="_blank" className={btnSecondary}>Print FRM/OPS/023 + 020</Link>}
      />
      <Flash sp={sp} />

      <ol className="mb-4 flex flex-wrap gap-2">
        {steps.map(([label, on], i) => (
          <li key={label} className={`rounded-full px-3 py-1 text-sm font-semibold ${on ? "bg-good-soft text-good" : "bg-surface-2 text-ink-3"}`}>{i + 1}. {label}{on ? " ✓" : ""}</li>
        ))}
      </ol>

      {r.status === "Cancelled" && <p className="mb-4 rounded-xl bg-danger-soft px-4 py-3 font-medium text-danger">Cancelled by {userName(r.cancelled_by)} on {r.cancelled_at} UTC: {r.cancel_reason}</p>}
      {left != null && (
        <p className={`mb-4 rounded-xl px-4 py-3 font-medium ${left < 0 ? "bg-danger-soft text-danger" : "bg-warn-soft text-warn"}`}>
          {left < 0 ? `Reconciliation is ${-left} day(s) overdue` : `Reconcile by ${fmtDate(r.recon_due)}`} (7 working days from receipt, SOP OPS-011).
        </p>
      )}

      <Card title="1. Return notice (form section 1)">
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {([["Client", r.client_name], ["Sponsor", r.sponsor], ["Protocol", r.protocol], ["Site", `${r.site_id ?? ""} ${r.site_name ?? ""}`], ["PI", r.pi_name], ["Pharmacist", r.pharmacist],
            ["Contact", [r.contact_person, r.contact_details, r.email, r.phone].filter(Boolean).join(" · ")], ["Address", r.site_address],
            ["Purpose", r.purpose === "Other" ? `Other: ${r.purpose_other ?? ""}` : r.purpose], ["Material", r.material_type], ["Storage", r.storage_temp],
            ["Shippers", r.shippers], ["Handling", r.handling], ["Shipping date", fmtDate(r.ship_date)], ["Waybill", r.waybill], ["Carrier", r.carrier],
            ["Original shipment", r.shipment_number], ["Told", userName(r.notify_to)], ["Notice by", `${userName(r.created_by)}, ${r.created_at} UTC`]] as const)
            .map(([k, v]) => <div key={k} className="flex gap-2 border-b border-line/60 py-1"><dt className="w-32 shrink-0 font-semibold text-ink-2">{k}</dt><dd>{v || "—"}</dd></div>)}
        </dl>
        {editable && (
          <details className="mt-3">
            <summary className="cursor-pointer font-semibold text-accent">Change the notice</summary>
            <form action={saveReturnNotice} className="mt-3 space-y-3">
              <input type="hidden" name="id" value={id} />
              <NoticeFields v={r} people={activePeople()} />
              <button className={btnPrimary}>Save</button>
            </form>
          </details>
        )}
      </Card>

      <Card title={`2. What the site says it returned (form section 2) · ${fmtQty(expected.reduce((a, l) => a + l.qty, 0))} unit(s)`}>
        {expected.length === 0 ? <Empty>Not entered yet. Copy the site&apos;s list from their return form, or scan the packs from it.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-ink-3"><tr><th className="py-1">Product</th><th>NDC / code</th><th>Batch</th><th>Expiry</th><th>Kit / ID</th><th>Qty</th><th>Used / unused</th><th /></tr></thead>
              <tbody className="divide-y divide-line">
                {expected.map((l) => (
                  <tr key={l.id}><td className="py-2">{l.product_name}</td><td>{l.material_id}</td><td className="font-mono">{l.lot}</td><td>{fmtDate(l.expiry)}</td><td className="font-mono">{l.kit}</td><td>{fmtQty(l.qty)}</td><td>{l.use_state}</td>
                    <td>{editable && <form action={removeReturnLine}><input type="hidden" name="return_id" value={id} /><input type="hidden" name="line_id" value={l.id} /><button className="min-h-10 px-2 font-semibold text-danger">Remove</button></form>}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {editable && <div className="mt-3"><ReturnScan returnId={id} mode="expected" products={products} action={addExpectedLines} /></div>}
      </Card>

      <Card title="3. Arrival (form section 3)">
        {r.arrived_at && (
          <p className="mb-3 text-sm text-ink-2">Arrived {fmtDate(r.delivery_date)} · recorded by {userName(r.arrived_by)}, {r.arrived_at} UTC · shippers {r.shippers_received ?? "—"} ·
            logger {r.logger ?? "—"} {r.logger_no ?? ""} {r.logger_temp ? `(${r.logger_temp})` : ""} · excursion {ynText(r.excursion)}{r.excursion ? `: ${r.excursion_details}` : ""} ·
            condition as described {ynText(r.condition_ok)} · spillage {ynText(r.spillage)}</p>
        )}
        {editable && (
          <form action={recordArrival} className="space-y-3">
            <input type="hidden" name="id" value={id} />
            <p className="text-sm text-ink-2">Stop the temperature logger and download it (upload the file below). QA is told as soon as you save (SOP OPS-010 5.6, OPS-011 5.1).</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Date of delivery *"><input type="date" name="delivery_date" defaultValue={r.delivery_date ?? new Date().toISOString().slice(0, 10)} required className={input} /></Field>
              <Field label="Shippers received"><input type="number" name="shippers_received" min={1} defaultValue={r.shippers_received ?? r.shippers ?? ""} className={input} /></Field>
              <Field label="Carrier"><Select name="carrier" options={CARRIERS} value={r.carrier} placeholder="Choose…" /></Field>
              <Field label="Waybill number"><input name="waybill" defaultValue={r.waybill ?? ""} className={input} /></Field>
              <Field label="Temperature logger with the goods *"><Select name="logger" options={YES_NO_NA} value={r.logger} placeholder="Choose…" /></Field>
              <Field label="Logger number"><input name="logger_no" defaultValue={r.logger_no ?? ""} className={input} /></Field>
              <Field label="Logger temperature at receipt" hint="e.g. 5.2 °C, min 3.1 / max 7.0"><input name="logger_temp" defaultValue={r.logger_temp ?? ""} className={input} /></Field>
              <YesNo name="excursion" value={r.excursion} label="Temperature excursion?" />
              <Field label="Excursion details (if yes)"><input name="excursion_details" defaultValue={r.excursion_details ?? ""} className={input} /></Field>
              <YesNo name="condition_ok" value={r.condition_ok} label="Condition as described? *" />
              <YesNo name="spillage" value={r.spillage} label="Spillage? *" />
              <Field label="Client approval (name), if required"><input name="client_approval" defaultValue={r.client_approval ?? ""} className={input} /></Field>
            </div>
            <button className={btnPrimary}>{r.arrived_at ? "Save arrival" : "Return has arrived: tell QA"}</button>
          </form>
        )}
        {r.status !== "Notified" && (
          <div className="mt-4 space-y-4">
            <BoxPhotos entity="erp_returns" entityId={id} photos={photos} pdfHref={`/files/return-photos/${id}`} canUpload={canFiles} />
            <Attachments entity="erp_returns" entityId={id} canUpload={canFiles} kinds={DOC_KINDS} exclude={(k) => k.startsWith("Box")} />
          </div>
        )}
      </Card>

      {r.status !== "Notified" && r.status !== "Cancelled" && (
        <Card title={`4. Count what came back (form section 4) · ${fmtQty(received.reduce((a, l) => a + l.qty, 0))} unit(s)`}>
          {received.length === 0 ? <Empty>Nothing counted yet. Scan every unit; keep used, opened, partly used and unused apart.</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-ink-3"><tr><th className="py-1">Product</th><th>Batch</th><th>Expiry</th><th>Kit / ID</th><th>Qty</th><th>State</th><th>Sealed</th><th>Damaged</th><th>Bin</th><th>Remark</th><th /></tr></thead>
                <tbody className="divide-y divide-line">
                  {received.map((l) => (
                    <tr key={l.id} className={l.damaged || l.contaminated ? "bg-danger-soft/40" : ""}>
                      <td className="py-2">{l.product_name}</td><td className="font-mono">{l.lot}</td><td>{fmtDate(l.expiry)}</td><td className="font-mono">{l.kit}</td><td>{fmtQty(l.qty)}</td>
                      <td>{l.use_state}</td><td>{ynText(l.sealed)}</td><td>{l.contaminated ? "Contaminated" : ynText(l.damaged)}</td><td className="font-mono">{l.location_code}</td><td>{l.remark}</td>
                      <td>{counting && <form action={removeReturnLine}><input type="hidden" name="return_id" value={id} /><input type="hidden" name="line_id" value={l.id} /><button className="min-h-10 px-2 font-semibold text-danger">Remove</button></form>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {counting && <div className="mt-3"><ReturnScan returnId={id} mode="received" products={products} action={addReturnedLines} /></div>}
        </Card>
      )}

      {r.status !== "Notified" && r.status !== "Cancelled" && (
        <Card title="5. Reconciliation (FRM/OPS/020 Return Reconciliation Log)">
          {rec.rows.length === 0 ? <Empty>Nothing to reconcile yet.</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-ink-3"><tr><th className="py-1">Product</th><th>Lot</th><th>Expiry</th><th>Kits / IDs</th><th>Returned (site)</th><th>Reconciled (counted)</th><th>Check</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {rec.rows.map((x) => (
                    <tr key={x.key} className={x.problems.length ? "bg-warn-soft/50" : ""}>
                      <td className="py-2">{x.product_name}</td><td className="font-mono">{x.lot}</td><td>{fmtDate(x.expiry)}</td><td className="font-mono text-xs">{x.kits.join(", ")}</td>
                      <td>{fmtQty(x.expected)}</td><td>{fmtQty(x.received)}</td>
                      <td className={x.problems.length ? "font-semibold text-warn" : "text-good"}>{x.problems.length ? x.problems.join("; ") : "OK"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rec.damaged.length > 0 && <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm font-medium text-danger">Kept apart, client to be told: {rec.damaged.join("; ")}.</p>}
          {r.recon_remarks && !counting && <p className="mt-3 text-sm"><b>Remarks:</b> {r.recon_remarks} · client informed: {ynText(r.client_informed)}</p>}
          {counting && (
            <form action={postReturn} className="mt-4 space-y-3">
              <input type="hidden" name="id" value={id} />
              <Field label={`Reconciliation remarks${rec.discrepancies.length || rec.damaged.length ? " * (discrepancies / damage found)" : ""}`}>
                <textarea name="recon_remarks" rows={2} defaultValue={r.recon_remarks ?? ""} className={`${input} py-2`} />
              </Field>
              <label className="flex min-h-12 items-center gap-3"><input type="checkbox" name="client_informed" value="yes" defaultChecked={r.client_informed === 1} className="size-5" />
                The client was informed of the discrepancy / damage (required when there is one)</label>
              <ESign meaning={MEANINGS.return_received} name={user.name} />
              <button className={btnPrimary} disabled={!received.length}>Sign and post: put the goods in the returns area</button>
            </form>
          )}
        </Card>
      )}

      {(r.status === "Awaiting QA" || r.qa_at) && (
        <Card title="6. QA inspection / impact assessment">
          {r.qa_at ? <p><b>{userName(r.qa_by)}</b>, {r.qa_at} UTC: {r.qa_note}</p> : canQa ? (
            r.received_by === user.id ? <p className="text-warn">You counted this return: another QA person must inspect it.</p> : (
              <form action={qaInspectReturn} className="space-y-3">
                <input type="hidden" name="id" value={id} />
                <Field label="Inspection / impact assessment *" hint="Condition, temperature history, discrepancies, contamination; what you recommend to the client.">
                  <textarea name="qa_note" rows={3} required className={`${input} py-2`} />
                </Field>
                <ESign meaning={MEANINGS.return_qa} name={user.name} />
                <button className={btnPrimary}>Sign the inspection</button>
              </form>
            )
          ) : <p className="text-ink-3">Waiting for QA.</p>}
        </Card>
      )}

      {(r.status === "Awaiting disposition" || disps.length > 0) && (
        <Card title="7. Client's disposition">
          <p className="mb-3 text-sm text-ink-2">The goods stay in the returns area (status Returned, can&apos;t be picked) until the client says: destroy, store or return. Record and carry out their answer on a disposition record (FRM/OPS/047, FRM/OPS/009).</p>
          {disps.length > 0 && (
            <ul className="mb-3 flex flex-wrap gap-2">
              {disps.map((x) => <li key={x.id}><Link href={`/dispositions/${x.id}`} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-line px-3 font-semibold hover:border-accent">{x.number} <StatusBadge status={x.status} /></Link></li>)}
            </ul>
          )}
          {r.status === "Awaiting disposition" && can(user, "erp.store") && !disps.some((x) => x.status !== "Closed" && x.status !== "Cancelled") && (
            <Link href={`/dispositions/new?return=${id}`} className={`${btnPrimary} mb-3`}>Start the disposition record</Link>
          )}
          {r.disposition_asked_at && <p className="mb-3"><b>Client asked</b> on {fmtDate(r.disposition_asked_at)} by {userName(r.disposition_asked_by)}: {r.disposition_ref}</p>}
          {canReceive && r.status === "Awaiting disposition" && (
            <form action={recordDispositionAsked} className="grid gap-3 sm:grid-cols-3">
              <input type="hidden" name="id" value={id} />
              <Field label="Date the client was asked *"><input type="date" name="asked_date" defaultValue={r.disposition_asked_at ?? new Date().toISOString().slice(0, 10)} className={input} /></Field>
              <Field label="Reference *" hint="e.g. e-mail subject" className="sm:col-span-2"><input name="asked_ref" defaultValue={r.disposition_ref ?? ""} className={input} /></Field>
              <button className={`${btnSecondary} sm:col-span-3 sm:justify-self-start`}>Record the request</button>
            </form>
          )}
        </Card>
      )}

      {(r.shipment_id || r.account_id) && (() => {
        const cns = creditNotesOfReturn(id);
        return (
          <Card title="Credit note to the customer">
            {cns.length > 0 && <ul className="mb-3 space-y-1">{cns.map((c) => <li key={c.id}><Link href={`/credit-notes/${c.id}`} className="font-semibold text-accent underline">{c.number}</Link> · {c.currency} {money(c.total)} · <StatusBadge status={c.status} /></li>)}</ul>}
            {can(user, "erp.ship") && cns.length === 0 && (
              <form action={createCreditNote}><input type="hidden" name="return_id" value={id} />
                <p className="mb-2 text-sm text-ink-2">Drafted from what came back (or, before it arrives, what was shipped) at the sales order price; check it, then a manager issues it.</p>
                <button className={btnSecondary}>Draft credit note</button></form>
            )}
          </Card>
        );
      })()}

      {sigs.length > 0 && (
        <Card title="Signatures">
          <ul className="space-y-1 text-sm">{sigs.map((s, i) => <li key={i}><b>{s.meaning}</b>: {s.user_name}, {s.signed_at} UTC{s.note ? ` · “${s.note}”` : ""}</li>)}</ul>
        </Card>
      )}

      {editable && (
        <details className="mb-6">
          <summary className="cursor-pointer font-semibold text-danger">Cancel this return</summary>
          <form action={cancelReturn} className="mt-3 flex flex-wrap items-end gap-2">
            <input type="hidden" name="id" value={id} />
            <Field label="Reason" className="min-w-64 flex-1"><input name="reason" required className={input} /></Field>
            <button className={btnDanger}>Cancel return</button>
          </form>
        </details>
      )}
    </div>
  );
}
