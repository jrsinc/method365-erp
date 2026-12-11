import Link from "next/link";
import { requirePerm } from "@/lib/auth/dal";
import { all } from "@/lib/db";
import { openPos } from "@/lib/crm";
import { listReceipts } from "@/lib/inventory/receipts";
import { SUPPLIER_OK } from "@/lib/inventory/constants";
import { startReceipt } from "@/lib/actions/receiving";
import { Card, Empty, Flash, PageHeader, Select, btnPrimary, fmtDate, fmtQty, type SP } from "@/components/ui";

export const metadata = { title: "Receive" };

export default async function Receive({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePerm("erp.receive");
  const sp = await searchParams;
  const pos = openPos();
  const warehouses = all<{ id: string; code: string; name: string }>("SELECT id, code, name FROM erp_warehouses WHERE active = 1 ORDER BY code");
  const drafts = listReceipts(["Draft"]);
  const recent = listReceipts(["Awaiting QA", "QA approved", "QA rejected", "Partly approved"], 15);

  return (
    <div>
      <PageHeader title="Receive goods" sub="Receive against a purchase order from the CRM. Goods go into Quarantine until QA approves (SOP OPS-003)." />
      <Flash sp={sp} />

      {drafts.length > 0 && (
        <Card title="Receipts in progress">
          <ul className="grid gap-2">
            {drafts.map((r) => (
              <li key={r.id}>
                <Link href={`/receive/${r.id}`} className="flex min-h-16 items-center gap-3 rounded-xl border-2 border-accent/40 bg-accent-soft/40 px-4 py-3">
                  <span className="flex-1"><b>{r.po_number}</b> · {r.supplier_name} <span className="block text-sm text-ink-3">{r.lines} line(s), {fmtQty(r.qty)} units · started by {r.created_by_name}</span></span>
                  <span className="font-semibold text-accent">Continue →</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Purchase orders waiting for goods">
        {warehouses.length === 0 ? (
          <Empty>Set up a warehouse and bins in Settings first.</Empty>
        ) : pos.length === 0 ? (
          <Empty>No open purchase orders (status Sent, Confirmed or Partially received) in the CRM.</Empty>
        ) : (
          <ul className="grid gap-2">
            {pos.map((po) => {
              const blocked = !SUPPLIER_OK.includes(po.supplier_status ?? "");
              return (
                <li key={po.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-semibold">{po.number} <span className="text-base font-normal text-ink-2">· {po.supplier_name ?? "No supplier"}</span></p>
                    <p className="text-sm text-ink-3">{po.status} · {po.lines} line(s) · expected {fmtDate(po.expected_date)}{po.supplier_ref ? ` · vendor ref ${po.supplier_ref}` : ""}</p>
                    {blocked && <p className="mt-1 text-sm font-semibold text-danger">Supplier is {po.supplier_status ?? "not set"}: not on the approved list.</p>}
                  </div>
                  <form action={startReceipt} className="flex items-center gap-2">
                    <input type="hidden" name="po_id" value={po.id} />
                    {warehouses.length > 1 ? (
                      <Select name="warehouse_id" options={warehouses.map((w) => ({ v: w.id, l: w.code }))} required />
                    ) : (
                      <input type="hidden" name="warehouse_id" value={warehouses[0].id} />
                    )}
                    <button className={btnPrimary} disabled={blocked}>Receive</button>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="Recent receipts">
        {recent.length === 0 ? <Empty>None yet.</Empty> : (
          <ul className="divide-y divide-line">
            {recent.map((r) => (
              <li key={r.id}>
                <Link href={`/receive/${r.id}`} className="flex min-h-14 items-center gap-3 py-2">
                  <span className="w-36 font-mono font-semibold">{r.number}</span>
                  <span className="flex-1 text-ink-2">{r.po_number} · {r.supplier_name} · {fmtDate(r.receipt_date)}</span>
                  <span className="text-sm font-semibold">{r.status}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
