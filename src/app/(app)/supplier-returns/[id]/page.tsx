import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePerm, can } from "@/lib/auth/dal";
import { userName } from "@/lib/crm";
import { getSignatures } from "@/lib/inventory/receipts";
import { RTS_CHECKLIST, getSupplierReturn, replacementOpen, rtsLines } from "@/lib/inventory/supplier-returns";
import { cancelSupplierReturn, checkSupplierReturn, recordRa, recordSupplierTold, shipSupplierReturn } from "@/lib/actions/supplier-returns";
import { MEANINGS } from "@/lib/esign";
import { CARRIERS } from "@/lib/inventory/constants";
import { Attachments } from "@/components/attachments";
import { Card, ESign, Field, Flash, PageHeader, Select, StatusBadge, btnDanger, btnPrimary, btnSecondary, fmtDate, fmtQty, input, type SP } from "@/components/ui";

export const metadata = { title: "Return to supplier" };

const Done = ({ children }: { children: React.ReactNode }) => <p className="rounded-xl bg-good-soft px-4 py-3 font-medium text-good">✓ {children}</p>;

export default async function SupplierReturnPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const sp = await searchParams;
  const t = getSupplierReturn(id);
  if (!t) notFound();
  const lines = rtsLines(id);
  const reps = replacementOpen(lines);
  const sigs = getSignatures("erp_supplier_returns", id);
  const edit = can(user, "erp.store");
  const open = t.status !== "Shipped" && t.status !== "Cancelled";
  const answers: Record<string, string> = t.checklist ? JSON.parse(t.checklist) : {};
  const units = lines.reduce((a, l) => a + l.qty, 0);

  return (
    <div>
      <PageHeader title={`Return to supplier ${t.number}`} back={{ href: "/supplier-returns", label: "Supplier returns" }}
        sub={<>{t.supplier_name ?? "Supplier not set"} · from <Link href={`/receive/${t.receipt_id}`} className="underline">{t.receipt_number ?? "receipt"}</Link>{t.po_number ? ` · PO ${t.po_number}` : ""} · <StatusBadge status={t.status} /></>}
        actions={<Link href={`/print/supplier-return/${id}`} target="_blank" className={btnSecondary}>Print Return to Supplier note</Link>} />
      <Flash sp={sp} />
      {t.status === "Cancelled" && <p className="mb-4 rounded-xl bg-danger-soft px-4 py-3 font-medium text-danger">Cancelled: {t.notes}</p>}

      <Card title={`Goods going back · ${fmtQty(units)} unit(s)`}>
        <p className="mb-2 text-sm text-ink-2">Reason: {t.reason}</p>
        <ul className="space-y-2">
          {lines.map((l) => (
            <li key={l.id} className="rounded-xl border border-line p-3 text-sm">
              <b className="text-base">{l.product_name}</b>{l.material_id ? ` · NDC ${l.material_id}` : ""}<br />
              Lot {l.lot ?? "—"} · exp {fmtDate(l.expiry)} · <b>{fmtQty(l.qty)}</b> · {l.damaged ? `damaged: ${l.damage_note}` : "rejected by QA"}
              {l.serials && <div className="font-mono text-xs text-ink-3">SN: {(JSON.parse(l.serials) as string[]).join(", ")}</div>}
              <div className="text-ink-3">{l.returned_at ? `Left the warehouse ${fmtDate(l.returned_at)}` : `In red bin ${l.location_codes ?? "—"} (${fmtQty(l.in_stock)} in stock)`}</div>
            </li>
          ))}
        </ul>
        {reps.length > 0 && (
          <div className="mt-3 rounded-xl bg-warn-soft p-3 text-sm text-warn">
            <b>Replacement from the supplier:</b> {reps.map((x) => `${x.line.product_name}: ${x.left > 0 ? `${fmtQty(x.left)} still open on PO ${t.po_number}` : "received"}`).join(" · ")}.
            {reps.some((x) => x.left > 0) && <> Receive it on the same PO (Receive → scan) when it comes.</>}
          </div>
        )}
      </Card>

      <Card title="1. Tell the supplier and ask for an RA">
        {t.supplier_told_at ? <Done>Told {fmtDate(t.supplier_told_at)} by {userName(t.supplier_told_by) ?? "—"}: {t.supplier_contact}</Done>
          : edit && open && (
          <form action={recordSupplierTold} className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <input type="hidden" name="id" value={id} />
            <Field label="Who was told and how" hint="e.g. Jane at Alkem QA, e-mail 17-Dec, sent photos and lot details."><input name="contact" required className={input} /></Field>
            <button className={btnPrimary}>Supplier told</button>
          </form>
        )}
      </Card>

      <Card title="2. Supplier's return authorisation (RA)">
        {t.ra_number && <Done>RA <b>{t.ra_number}</b> of {fmtDate(t.ra_date)} · send to: <span className="whitespace-pre-line">{t.ship_to}</span></Done>}
        {edit && (t.status === "Awaiting RA" || t.status === "RA received") && (
          <form action={recordRa} className="mt-3 grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="id" value={id} />
            <Field label="RA number"><input name="ra_number" defaultValue={t.ra_number ?? ""} required className={input} /></Field>
            <Field label="RA date"><input name="ra_date" type="date" defaultValue={t.ra_date ?? ""} required className={input} /></Field>
            <Field label="Ship to (address on the RA)" className="sm:col-span-2"><textarea name="ship_to" defaultValue={t.ship_to ?? t.supplier_address ?? ""} required className={`${input} min-h-24 py-2`} /></Field>
            <div><button className={btnPrimary}>{t.ra_number ? "Update RA" : "Save RA"}</button></div>
          </form>
        )}
        <div className="mt-4"><Attachments entity="erp_supplier_returns" entityId={id} canUpload={edit} kinds={["RA", "E-mail with supplier", "Damage photo", "Packing list", "Waybill", "Other"]} /></div>
      </Card>

      <Card title="3. Distribution checklist (before it leaves)">
        {t.checked_at && <Done>Checked {fmtDate(t.checked_at)} by {userName(t.checked_by) ?? "—"}</Done>}
        {(t.status === "RA received" || t.status === "Checked") && edit ? (
          <form action={checkSupplierReturn} className="mt-3 space-y-3">
            <input type="hidden" name="id" value={id} />
            {RTS_CHECKLIST.map(({ k, q }, i) => (
              <fieldset key={k} className="rounded-xl border border-line p-3">
                <legend className="px-1 text-sm font-semibold">{i + 1}. {q}</legend>
                <div className="flex gap-6">
                  {["Yes", "N/A"].map((v) => <label key={v} className="flex min-h-10 items-center gap-2"><input type="radio" name={k} value={v} required defaultChecked={answers[k] === v} className="size-5" /> {v}</label>)}
                </div>
              </fieldset>
            ))}
            <ESign meaning={MEANINGS.rts_checked} name={user.name} />
            <button className={btnPrimary}>Sign checklist</button>
          </form>
        ) : !t.checked_at && <p className="text-ink-3">After the RA is in.</p>}
      </Card>

      <Card title="4. Ship it back">
        {t.shipped_at ? <Done>Shipped {fmtDate(t.shipped_at)} by {userName(t.shipped_by) ?? "—"} · {t.carrier} {t.waybill}</Done>
          : t.status === "Checked" && edit ? (
          <form action={shipSupplierReturn} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="id" value={id} />
            <Field label="Courier"><Select name="carrier" options={CARRIERS} required placeholder="Choose…" /></Field>
            <Field label="Waybill number"><input name="waybill" required className={input} /></Field>
            <div className="sm:col-span-2"><ESign meaning={MEANINGS.rts_shipped} name={user.name} /></div>
            <div><button className={btnPrimary}>Sign: shipped to the supplier</button></div>
          </form>
        ) : <p className="text-ink-3">After the checklist.</p>}
      </Card>

      {edit && open && (
        <details className="mb-4">
          <summary className="cursor-pointer text-sm text-danger">Cancel this return (goods stay in the reject area)</summary>
          <form action={cancelSupplierReturn} className="mt-2 flex flex-wrap gap-2">
            <input type="hidden" name="id" value={id} />
            <input name="reason" required placeholder="Reason (e.g. supplier says destroy locally)" className={`${input} flex-1`} />
            <button className={btnDanger}>Cancel return</button>
          </form>
        </details>
      )}

      {sigs.length > 0 && (
        <Card title="Signatures">
          <ul className="space-y-1 text-sm">{sigs.map((s, i) => <li key={i}><b>{s.meaning}</b>: {s.user_name}, {s.signed_at} UTC</li>)}</ul>
        </Card>
      )}
    </div>
  );
}
