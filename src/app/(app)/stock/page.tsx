import Link from "next/link";
import { requirePerm } from "@/lib/auth/dal";
import { all } from "@/lib/db";
import { searchStock } from "@/lib/inventory/queries";
import { STOCK_STATUSES } from "@/lib/inventory/constants";
import { Empty, Flash, PageHeader, Select, StatusBadge, btnSecondary, daysUntil, fmtDate, fmtQty, sp1, type SP } from "@/components/ui";
import { StockScan } from "./stock-scan";

export const metadata = { title: "Stock" };

export default async function Stock({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePerm("erp.view");
  const sp = await searchParams;
  const q = sp1(sp, "q"), status = sp1(sp, "status"), warehouse = sp1(sp, "warehouse");
  const rows = searchStock({ q, status, warehouse });
  const warehouses = all<{ id: string; code: string }>("SELECT id, code FROM erp_warehouses ORDER BY code");
  const total = rows.reduce((a, r) => a + r.qty, 0);

  return (
    <div>
      <PageHeader title="Stock" sub="Stock by product, lot, bin and status. Tap a row to move, hold, adjust or print its label." />
      <Flash sp={sp} />
      <div className="mb-3"><StockScan /></div>
      <form className="mb-4 grid gap-2 sm:grid-cols-[1fr_12rem_10rem_auto]">
        <input name="q" defaultValue={q} placeholder="Name, lot, bin, GTIN, GRN" className="min-h-12 rounded-xl border border-line bg-surface px-3" />
        <Select name="status" options={STOCK_STATUSES} value={status} placeholder="All statuses" />
        <Select name="warehouse" options={warehouses.map((w) => ({ v: w.id, l: w.code }))} value={warehouse} placeholder="All warehouses" />
        <button className={btnSecondary}>Filter</button>
      </form>
      {rows.length === 0 ? <Empty>No stock found.</Empty> : (
        <>
          <p className="mb-2 text-sm text-ink-3">{rows.length} row(s), {fmtQty(total)} units</p>
          <ul className="grid gap-2">
            {rows.map((r) => {
              const left = daysUntil(r.expiry);
              return (
                <li key={r.id}>
                  <Link href={`/stock/${r.id}`} className="grid min-h-16 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 rounded-xl border border-line bg-surface px-4 py-3 hover:border-accent sm:grid-cols-[2fr_1fr_1fr_6rem_8rem]">
                    <div className="min-w-0"><p className="truncate font-semibold">{r.product_name}</p><p className="text-sm text-ink-3">Lot <span className="font-mono">{r.lot ?? "—"}</span>{r.receipt_number ? ` · ${r.receipt_number}` : ""}</p></div>
                    <div className="text-sm"><span className="font-mono font-semibold">{r.warehouse_code} / {r.location_code}</span></div>
                    <div className={`text-sm ${left != null && left <= 90 ? "font-semibold text-danger" : ""}`}>Exp {fmtDate(r.expiry)}{left != null && left <= 90 ? ` (${left} d)` : ""}</div>
                    <div className="text-lg font-semibold sm:text-right">{fmtQty(r.qty)}</div>
                    <div className="sm:text-right"><StatusBadge status={r.status} /></div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
