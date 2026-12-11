import Link from "next/link";
import { requirePerm, can } from "@/lib/auth/dal";
import { all } from "@/lib/db";
import { CUSTOMER_QA, listShipments, openSos } from "@/lib/inventory/shipments";
import { startShipment, setCustomerQa } from "@/lib/actions/shipping";
import { MEANINGS } from "@/lib/esign";
import { Card, ESign, Empty, Flash, PageHeader, Select, StatusBadge, btnPrimary, btnSecondary, fmtDate, fmtQty, input, type SP } from "@/components/ui";

export const metadata = { title: "Ship" };

export default async function Ship({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.view");
  const sp = await searchParams;
  const canShip = can(user, "erp.ship");
  const canQa = can(user, "erp.qa");
  if (!canShip && !canQa) await requirePerm("erp.ship");
  const sos = openSos();
  const warehouses = all<{ id: string; code: string }>("SELECT id, code FROM erp_warehouses WHERE active = 1 ORDER BY code");
  const active = listShipments(["Picking", "Picked", "Checked", "Packed"]);
  const recent = listShipments(["Shipped", "Cancelled"], 15);
  const customers = [...new Map(sos.filter((s) => s.account_id).map((s) => [s.account_id!, { id: s.account_id!, name: s.account_name, qa: s.qa_status }])).values()];

  return (
    <div>
      <PageHeader title="Ship" sub="Pick by FEFO against CRM sales orders, QA second check, pack and hand over (SOP OPS-004, FRM/OPS/019)."
        actions={<Link href="/ship/shippers" className={btnSecondary}>Reusable shippers</Link>} />
      <Flash sp={sp} />

      {active.length > 0 && (
        <Card title="Shipments in progress">
          <ul className="grid gap-2">
            {active.map((s) => (
              <li key={s.id}>
                <Link href={`/ship/${s.id}`} className="flex min-h-16 items-center gap-3 rounded-xl border-2 border-accent/40 bg-accent-soft/40 px-4 py-3">
                  <span className="w-36 font-mono font-semibold">{s.number}</span>
                  <span className="flex-1">{s.so_number} · {s.customer} · {fmtQty(s.qty)} units</span>
                  <StatusBadge status={s.status} />
                  <span className="font-semibold text-accent">Open →</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Sales orders to ship">
        {warehouses.length === 0 ? <Empty>Set up a warehouse in Settings first.</Empty> : sos.length === 0 ? (
          <Empty>No sales orders with status Confirmed or Partially shipped in the CRM.</Empty>
        ) : (
          <ul className="grid gap-2">
            {sos.map((so) => {
              const blocked = so.qa_status !== "Qualified";
              return (
                <li key={so.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-semibold">{so.number} <span className="text-base font-normal text-ink-2">· {so.account_name ?? "No customer"}</span></p>
                    <p className="text-sm text-ink-3">{so.status} · {so.lines} line(s) · ship by {fmtDate(so.expected_ship_date)}{so.customer_po ? ` · customer PO ${so.customer_po}` : ""}</p>
                    {blocked && <p className="mt-1 text-sm font-semibold text-danger">Customer is {so.qa_status ?? "Not qualified"}: QA must qualify it before shipping.</p>}
                  </div>
                  {canShip && (
                    <form action={startShipment} className="flex items-center gap-2">
                      <input type="hidden" name="so_id" value={so.id} />
                      {warehouses.length > 1 ? <Select name="warehouse_id" options={warehouses.map((w) => ({ v: w.id, l: w.code }))} required />
                        : <input type="hidden" name="warehouse_id" value={warehouses[0].id} />}
                      <button className={btnPrimary} disabled={blocked}>Pick</button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {canQa && customers.length > 0 && (
        <Card title="Customer qualification (QA)">
          <p className="mb-3 text-sm text-ink-3">GDP: ship only to qualified customers. Kept here until the CRM has its own field.</p>
          <ul className="grid gap-3">
            {customers.map((c) => (
              <li key={c.id}>
                <form action={setCustomerQa} className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[1fr_12rem_1fr_auto] sm:items-end">
                  <input type="hidden" name="account_id" value={c.id} />
                  <div><b>{c.name}</b><div><StatusBadge status={c.qa ?? "Not qualified"} /></div></div>
                  <Select name="qa_status" options={CUSTOMER_QA} value={c.qa ?? "Not qualified"} />
                  <input name="note" placeholder="Evidence, e.g. licence no., audit ref" className={input} />
                  <details className="sm:col-span-4"><summary className="cursor-pointer text-sm font-semibold text-accent">Sign the change</summary>
                    <div className="mt-2 space-y-2"><ESign meaning={MEANINGS.customer_qualified} name={user.name} /><button className={btnSecondary}>Sign and save</button></div>
                  </details>
                </form>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Recent shipments">
        {recent.length === 0 ? <Empty>None yet.</Empty> : (
          <ul className="divide-y divide-line">
            {recent.map((s) => (
              <li key={s.id}><Link href={`/ship/${s.id}`} className="flex min-h-14 items-center gap-3 py-2">
                <span className="w-36 font-mono font-semibold">{s.number}</span>
                <span className="flex-1 text-ink-2">{s.so_number} · {s.customer} · {fmtQty(s.qty)} units · {fmtDate(s.shipped_at ?? s.created_at)}</span>
                <StatusBadge status={s.status} /></Link></li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
