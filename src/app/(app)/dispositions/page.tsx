import Link from "next/link";
import { requirePerm } from "@/lib/auth/dal";
import { listDispositions, DISPOSITION_OPEN } from "@/lib/inventory/dispositions";
import { Card, Empty, Flash, PageHeader, StatusBadge, btnPrimary, fmtDate, fmtQty, type SP } from "@/components/ui";

export const metadata = { title: "Disposition and destruction" };

/** Customer disposition records (FRM/OPS/047) and destructions (FRM/OPS/009), SOP OPS-012. */
export default async function Dispositions({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePerm("erp.store");
  const sp = await searchParams;
  const open = listDispositions(DISPOSITION_OPEN);
  const closed = listDispositions(["Closed", "Cancelled"], 30);
  const step = (d: (typeof open)[number]) => {
    if (d.status === "Draft") return "Customer's decision";
    if (d.status === "Prepared") return "Warehouse verification";
    if (d.status !== "Approved") return "";
    if (d.destroy) {
      if (!d.picked_at) return "Pick for destruction";
      if (!d.ops_checked_at) return "Second Operation check";
      if (!d.qa_at) return "QA approval";
      if (!d.dispatched_at) return "Hand to the vendor";
      if (!d.cert_reviewed_at) return "Waiting for the certificate";
      if (!d.cert_qa_at) return "QA approves the certificate";
      return d.ret ? "Return to the customer" : "";
    }
    return d.ret ? "Return to the customer" : "";
  };
  const row = (d: (typeof open)[number]) => (
    <li key={d.id}>
      <Link href={`/dispositions/${d.id}`} className="flex min-h-16 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line px-4 py-3 hover:border-accent">
        <span className="w-36 font-mono font-semibold">{d.number}</span>
        <span className="min-w-0 flex-1">
          {d.client_name} · protocol {d.protocol}{d.return_number ? ` · from return ${d.return_number}` : ""}
          <span className="block text-sm text-ink-3">
            {d.lines} line(s), {fmtQty(d.qty)} unit(s){d.destroy ? ` · destroy ${d.destroy}` : ""}{d.store ? ` · store ${d.store}` : ""}{d.ret ? ` · return ${d.ret}` : ""} · {fmtDate(d.created_at)}
          </span>
        </span>
        <span className="text-sm text-ink-2">{step(d)}</span>
        <StatusBadge status={d.status} />
      </Link>
    </li>
  );
  return (
    <div>
      <PageHeader title="Disposition and destruction" sub="What the customer wants done with returned, expired, rejected or damaged stock: destroy, store or return (SOP OPS-012)."
        actions={<Link href="/dispositions/new" className={btnPrimary}>New disposition record</Link>} />
      <Flash sp={sp} />
      <Card title={`Open (${open.length})`}>
        {open.length === 0 ? <Empty>Nothing open. Start a disposition record for stock in the red bins, or from a return that is waiting for the client&apos;s disposition.</Empty> : <ul className="grid gap-2">{open.map(row)}</ul>}
      </Card>
      {closed.length > 0 && <Card title="Closed / cancelled"><ul className="grid gap-2">{closed.map(row)}</ul></Card>}
    </div>
  );
}
