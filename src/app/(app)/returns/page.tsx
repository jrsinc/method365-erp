import Link from "next/link";
import { requirePerm } from "@/lib/auth/dal";
import { listReturns, RETURN_OPEN } from "@/lib/inventory/returns";
import { Card, Empty, Flash, PageHeader, StatusBadge, btnPrimary, daysUntil, fmtDate, fmtQty, type SP } from "@/components/ui";

export const metadata = { title: "Returns" };

/** Returns from sites and clients (SOP OPS-010 / OPS-011). */
export default async function Returns({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePerm("erp.receive");
  const sp = await searchParams;
  const open = listReturns(RETURN_OPEN);
  const closed = listReturns(["Cancelled", "Closed"], 30);
  const step: Record<string, string> = {
    Notified: "Waiting for the shipment", Receiving: "Count against the site's form", "Awaiting QA": "QA inspection", "Awaiting disposition": "Client's disposition",
  };
  const row = (r: (typeof open)[number]) => {
    const left = r.status === "Receiving" ? daysUntil(r.recon_due) : null;
    return (
      <li key={r.id}>
        <Link href={`/returns/${r.id}`} className="flex min-h-16 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line px-4 py-3 hover:border-accent">
          <span className="w-36 font-mono font-semibold">{r.number}</span>
          <span className="min-w-0 flex-1">
            {r.client_name} · protocol {r.protocol} · site {r.site_id}{r.site_name ? ` (${r.site_name})` : ""}
            <span className="block text-sm text-ink-3">
              {r.delivery_date ? `arrived ${fmtDate(r.delivery_date)}` : r.ship_date ? `shipping ${fmtDate(r.ship_date)}` : "date not known"}
              {" · "}site&apos;s list {fmtQty(r.expected)} · counted {fmtQty(r.received)}
            </span>
          </span>
          {left != null && (
            <span className={`rounded-full px-2.5 py-0.5 text-sm font-semibold ${left < 0 ? "bg-danger text-white" : left <= 2 ? "bg-warn-soft text-warn" : "bg-surface-2 text-ink-2"}`}>
              {left < 0 ? `Reconciliation ${-left} day(s) overdue` : `Reconcile by ${fmtDate(r.recon_due)}`}
            </span>
          )}
          <span className="text-sm text-ink-2">{step[r.status] ?? ""}</span>
          <StatusBadge status={r.status} />
        </Link>
      </li>
    );
  };
  return (
    <div>
      <PageHeader title="Returns" sub="Returned clinical trial material from sites and clients: notice, arrival, count, QA inspection, disposition."
        actions={<Link href="/returns/new" className={btnPrimary}>New return notice</Link>} />
      <Flash sp={sp} />
      <Card title={`Open returns (${open.length})`}>
        {open.length === 0 ? <Empty>No returns open. A site or client must tell us before returning anything: start with a return notice.</Empty> : <ul className="grid gap-2">{open.map(row)}</ul>}
      </Card>
      {closed.length > 0 && (
        <Card title="Cancelled / closed">
          <ul className="grid gap-2">{closed.map(row)}</ul>
        </Card>
      )}
    </div>
  );
}
