import Link from "next/link";
import { requirePerm, can } from "@/lib/auth/dal";
import { all } from "@/lib/db";
import { listReceipts } from "@/lib/inventory/receipts";
import { searchStock } from "@/lib/inventory/queries";
import { listShipments } from "@/lib/inventory/shipments";
import { listReturns } from "@/lib/inventory/returns";
import { listDispositions } from "@/lib/inventory/dispositions";
import { MEANINGS } from "@/lib/esign";
import { decideAdjustment } from "@/lib/actions/stock";
import { Card, ESign, Empty, Field, Flash, PageHeader, StatusBadge, btnPrimary, fmtDate, fmtMoney, fmtQty, input, type SP } from "@/components/ui";

export const metadata = { title: "Quality" };

export default async function Quality({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.qa");
  const sp = await searchParams;
  const awaiting = listReceipts(["Awaiting QA"]);
  const toInspect = listShipments(["Picked"]);
  const returns = listReturns(["Awaiting QA"]);
  const destructions = listDispositions(["Approved"]).filter((d) => d.destroy && ((d.ops_checked_at && !d.qa_at) || (d.cert_reviewed_at && !d.cert_qa_at)));
  const onHold = searchStock({ status: "Hold" });
  const quarantine = searchStock({ status: "Quarantine" });
  const adjustments = all<{ id: string; number: string; product: string; lot: string | null; location: string; qty_before: number; qty_after: number; value: number | null; currency: string | null; reason: string; reference: string | null; decision_note: string | null; requested_by: string; requester: string; requested_at: string }>(
    `SELECT a.id, a.number, p.name AS product, lt.lot, l.code AS location, a.qty_before, a.qty_after, a.value, s.currency, a.reason, a.reference, a.decision_note,
            a.requested_by, u.name AS requester, a.requested_at
       FROM erp_adjustments a JOIN products p ON p.id = a.product_id LEFT JOIN erp_lots lt ON lt.id = a.lot_id JOIN erp_locations l ON l.id = a.location_id
       LEFT JOIN erp_stock s ON s.id = a.stock_id LEFT JOIN users u ON u.id = a.requested_by
      WHERE a.status = 'Pending approval' ORDER BY a.requested_at`);
  const canApprove = can(user, "erp.approve");

  return (
    <div>
      <PageHeader title="Quality" sub="Goods waiting for QA release, returns to inspect, stock on hold and adjustments waiting for approval." />
      <Flash sp={sp} />

      <Card title={`Receipts waiting for QA (${awaiting.length})`}>
        {awaiting.length === 0 ? <Empty>Nothing waiting.</Empty> : (
          <ul className="grid gap-2">
            {awaiting.map((r) => (
              <li key={r.id}>
                <Link href={`/receive/${r.id}`} className="flex min-h-16 items-center gap-3 rounded-xl border border-line px-4 py-3 hover:border-accent">
                  <span className="w-40 font-mono font-semibold">{r.number}</span>
                  <span className="flex-1">{r.po_number} · {r.supplier_name} · {r.lines} line(s), {fmtQty(r.qty)} units · {fmtDate(r.receipt_date)}</span>
                  <span className="font-semibold text-accent">Review →</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={`Shipments waiting for QA inspection (${toInspect.length})`}>
        {toInspect.length === 0 ? <Empty>Nothing waiting.</Empty> : (
          <ul className="grid gap-2">
            {toInspect.map((s) => (
              <li key={s.id}>
                <Link href={`/ship/${s.id}`} className="flex min-h-16 items-center gap-3 rounded-xl border border-line px-4 py-3 hover:border-accent">
                  <span className="w-40 font-mono font-semibold">{s.number}</span>
                  <span className="flex-1">{s.so_number} · {s.customer} · {fmtQty(s.qty)} units</span>
                  <span className="font-semibold text-accent">Inspect →</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={`Returns waiting for QA inspection (${returns.length})`}>
        {returns.length === 0 ? <Empty>Nothing waiting.</Empty> : (
          <ul className="grid gap-2">
            {returns.map((r) => (
              <li key={r.id}>
                <Link href={`/returns/${r.id}`} className="flex min-h-16 items-center gap-3 rounded-xl border border-line px-4 py-3 hover:border-accent">
                  <span className="w-40 font-mono font-semibold">{r.number}</span>
                  <span className="flex-1">{r.client_name} · protocol {r.protocol} · site {r.site_id} · {fmtQty(r.received)} unit(s) counted</span>
                  <span className="font-semibold text-accent">Inspect →</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={`Destructions waiting for QA (${destructions.length})`}>
        {destructions.length === 0 ? <Empty>Nothing waiting.</Empty> : (
          <ul className="grid gap-2">
            {destructions.map((d) => (
              <li key={d.id}>
                <Link href={`/dispositions/${d.id}`} className="flex min-h-16 items-center gap-3 rounded-xl border border-line px-4 py-3 hover:border-accent">
                  <span className="w-40 font-mono font-semibold">{d.number}</span>
                  <span className="flex-1">{d.client_name} · protocol {d.protocol} · {d.destroy} line(s) to destroy · {d.cert_reviewed_at ? "approve the certificate" : "verify and approve the destruction"}</span>
                  <span className="font-semibold text-accent">Open →</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={`Adjustments waiting for approval (${adjustments.length})`}>
        {adjustments.length === 0 ? <Empty>Nothing waiting.</Empty> : adjustments.map((a) => (
          <form key={a.id} action={decideAdjustment} className="mb-3 space-y-3 rounded-xl border border-line p-3">
            <input type="hidden" name="id" value={a.id} />
            <p><b>{a.number}</b> · {a.product} · lot {a.lot ?? "—"} · bin {a.location}</p>
            <p className="text-lg">Quantity <b>{fmtQty(a.qty_before)} → {fmtQty(a.qty_after)}</b> · value {a.value == null ? "unknown (no cost)" : fmtMoney(a.value, a.currency)}</p>
            <p className="text-sm text-ink-2">{a.reason}{a.reference ? ` · ref ${a.reference}` : ""}{a.decision_note ? ` · “${a.decision_note}”` : ""} · asked by {a.requester}, {a.requested_at} UTC</p>
            {!canApprove ? <p className="text-sm text-ink-3">Needs someone with “Approve adjustments”.</p> : a.requested_by === user.id ? <p className="text-sm text-warn">You asked for this one: someone else must approve it.</p> : (
              <>
                <div className="flex gap-5">
                  <label className="flex min-h-12 items-center gap-2 font-semibold text-good"><input type="radio" name="decision" value="approve" required className="size-5" /> Approve and post</label>
                  <label className="flex min-h-12 items-center gap-2 font-semibold text-danger"><input type="radio" name="decision" value="reject" className="size-5" /> Reject</label>
                </div>
                <Field label="Note (required to reject)"><input name="note" className={input} /></Field>
                <ESign meaning={`${MEANINGS.adjust_approved} / ${MEANINGS.adjust_rejected}`} name={user.name} />
                <button className={btnPrimary}>Sign decision</button>
              </>
            )}
          </form>
        ))}
      </Card>

      {[["On hold", onHold], ["In quarantine", quarantine]].map(([title, rows]) => (
        <Card key={title as string} title={`${title} (${(rows as typeof onHold).length})`}>
          {(rows as typeof onHold).length === 0 ? <Empty>None.</Empty> : (
            <ul className="divide-y divide-line">
              {(rows as typeof onHold).map((r) => (
                <li key={r.id}><Link href={`/stock/${r.id}`} className="flex min-h-12 items-center gap-3 py-2">
                  <span className="flex-1">{r.product_name} · lot <span className="font-mono">{r.lot ?? "—"}</span> · {r.warehouse_code}/{r.location_code}{r.receipt_number ? ` · ${r.receipt_number}` : ""}</span>
                  <b>{fmtQty(r.qty)}</b><StatusBadge status={r.status} /></Link></li>
              ))}
            </ul>
          )}
        </Card>
      ))}
    </div>
  );
}
