import Link from "next/link";
import { requirePerm } from "@/lib/auth/dal";
import { listCreditNotes, money } from "@/lib/credit-notes";
import { Card, Empty, PageHeader, StatusBadge, fmtDate } from "@/components/ui";

export const metadata = { title: "Credit notes" };

export default async function CreditNotesPage() {
  await requirePerm("erp.view");
  const rows = listCreditNotes();
  return (
    <div>
      <PageHeader title="Credit notes" sub="Credits to customers for returned or rejected shipments. Start one from the return (RA)." />
      <Card pad={false}>
        {rows.length === 0 ? <div className="p-4"><Empty>No credit notes yet.</Empty></div> : (
          <ul className="divide-y divide-line">
            {rows.map((c) => (
              <li key={c.id}>
                <Link href={`/credit-notes/${c.id}`} className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface-2">
                  <b className="font-mono">{c.number}</b>
                  <span className="flex-1">{c.account_name ?? "—"}{c.return_number ? ` · RA ${c.return_number}` : ""}{c.shipment_number ? ` · ${c.shipment_number}` : ""}</span>
                  <b>{c.currency} {money(c.total)}</b>
                  <span className="text-sm text-ink-3">{fmtDate(c.created_at)}</span>
                  <StatusBadge status={c.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
