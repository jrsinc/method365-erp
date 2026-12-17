import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePerm, can } from "@/lib/auth/dal";
import { userName } from "@/lib/crm";
import { cnLines, getCreditNote, money } from "@/lib/credit-notes";
import { cancelCreditNote, issueCreditNote, saveCreditNote } from "@/lib/actions/customer-returns";
import { MEANINGS } from "@/lib/esign";
import { Card, ESign, Field, Flash, PageHeader, StatusBadge, btnDanger, btnPrimary, btnSecondary, fmtDate, input, type SP } from "@/components/ui";

export const metadata = { title: "Credit note" };
const cell = "min-h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm";

export default async function CreditNotePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const sp = await searchParams;
  const c = getCreditNote(id);
  if (!c) notFound();
  const lines = cnLines(c);
  const draft = c.status === "Draft";
  const edit = draft && can(user, "erp.ship");
  return (
    <div>
      <PageHeader title={`Credit note ${c.number}`} back={{ href: "/credit-notes", label: "Credit notes" }}
        sub={<>{c.account_name ?? "—"}{c.return_id ? <> · <Link href={`/returns/${c.return_id}`} className="underline">RA {c.return_number}</Link></> : null}{c.shipment_number ? ` · ${c.shipment_number}` : ""}{c.so_number ? ` · SO ${c.so_number}` : ""} · <StatusBadge status={c.status} /></>}
        actions={<Link href={`/print/credit-note/${id}`} target="_blank" className={btnSecondary}>Print credit note</Link>} />
      <Flash sp={sp} />
      {c.issued_at && <p className="mb-4 rounded-xl bg-good-soft px-4 py-3 font-medium text-good">✓ Issued {fmtDate(c.issued_at)} by {userName(c.issued_by) ?? "—"}</p>}
      <form action={saveCreditNote}>
        <input type="hidden" name="id" value={id} />
        <fieldset disabled={!edit}>
          <Card title="Lines">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <thead className="text-left text-ink-2"><tr><th className="p-1">Product</th><th className="p-1">Lot</th><th className="p-1 w-24">Qty</th><th className="p-1 w-32">Unit price ({c.currency})</th><th className="p-1 w-28 text-right">Amount</th></tr></thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={i}><td className="p-1">{l.description}</td><td className="p-1 font-mono">{l.lot ?? "—"}</td>
                      <td className="p-1"><input name={`qty_${i}`} defaultValue={l.qty} inputMode="decimal" className={cell} /></td>
                      <td className="p-1"><input name={`price_${i}`} defaultValue={l.unit_price} inputMode="decimal" className={cell} /></td>
                      <td className="p-1 text-right">{money(l.qty * l.unit_price)}</td></tr>
                  ))}
                  <tr className="border-t border-line font-bold"><td className="p-1" colSpan={4}>Total credit</td><td className="p-1 text-right">{c.currency} {money(c.total)}</td></tr>
                </tbody>
              </table>
            </div>
          </Card>
          <Card title="Details">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Bill to"><textarea name="bill_to" defaultValue={c.bill_to ?? ""} className={`${input} min-h-24 py-2`} /></Field>
              <Field label="Reason"><textarea name="reason" defaultValue={c.reason ?? ""} className={`${input} min-h-24 py-2`} /></Field>
            </div>
            {edit && <button className={`${btnPrimary} mt-3`}>Save</button>}
          </Card>
        </fieldset>
      </form>
      {draft && can(user, "erp.approve") && (
        <Card title="Issue">
          <form action={issueCreditNote} className="space-y-3">
            <input type="hidden" name="id" value={id} />
            <ESign meaning={MEANINGS.credit_issued} name={user.name} />
            <button className={btnPrimary}>Sign and issue {c.currency} {money(c.total)}</button>
          </form>
        </Card>
      )}
      {draft && !can(user, "erp.approve") && <p className="mb-4 text-sm text-ink-3">A manager with “Approve adjustments” issues it.</p>}
      {edit && (
        <form action={cancelCreditNote}><input type="hidden" name="id" value={id} /><button className={btnDanger}>Cancel draft</button></form>
      )}
    </div>
  );
}
