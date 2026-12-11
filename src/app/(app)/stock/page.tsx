import Link from "next/link";
import { requirePerm } from "@/lib/auth/dal";
import { all } from "@/lib/db";
import { STOCK_EXP, stockFilter, stockTable, type StockFilter } from "@/lib/inventory/queries";
import { LOCATION_KIND_NAMES, LOCATION_KINDS, STOCK_STATUSES } from "@/lib/inventory/constants";
import { Empty, Flash, PageHeader, Select, StatusBadge, btnSecondary, daysUntil, fmtDate, fmtQty, type SP } from "@/components/ui";
import { StockScan } from "./stock-scan";

export const metadata = { title: "Stock" };

const qs = (f: StockFilter, over: Partial<StockFilter> = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...over })) if (v && !(k === "sort" && v === "product") && !(k === "dir" && v === "asc")) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
const money = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Th({ f, k, label, right }: { f: StockFilter; k: string; label: string; right?: boolean }) {
  const on = f.sort === k;
  const next = on && f.dir === "asc" ? "desc" : "asc";
  return (
    <th className={`whitespace-nowrap p-2 ${right ? "text-right" : ""}`} aria-sort={on ? (f.dir === "asc" ? "ascending" : "descending") : undefined}>
      <Link href={`/stock${qs(f, { sort: k, dir: next })}`} className={`inline-flex min-h-10 items-center gap-1 hover:text-accent ${on ? "text-ink" : ""}`}>
        {label}<span aria-hidden className="text-xs">{on ? (f.dir === "asc" ? "▲" : "▼") : "↕"}</span>
      </Link>
    </th>
  );
}

export default async function Stock({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePerm("erp.view");
  const sp = await searchParams;
  const f = stockFilter(sp);
  const rows = stockTable(f);
  const warehouses = all<{ id: string; code: string }>("SELECT id, code FROM erp_warehouses ORDER BY code");
  const zones = all<{ zone: string }>("SELECT DISTINCT zone FROM erp_locations WHERE zone <> '' ORDER BY zone").map((z) => z.zone);
  const total = rows.reduce((a, r) => a + r.qty, 0);
  const value = rows.reduce((a, r) => a + r.qty * (r.unit_cost ?? 0), 0);
  const filtered = !!(f.q || f.status || f.warehouse || f.zone || f.kind || f.exp);

  return (
    <div>
      <PageHeader title="Stock" sub="Stock by product, lot, bin and status. Click a column to sort; tap a row to move, hold, adjust or print its label."
        actions={
          <div className="flex flex-wrap gap-2">
            <a href={`/stock/export${qs(f)}`} className={btnSecondary}>Excel</a>
            <a href={`/stock/export${qs(f, {})}${qs(f) ? "&" : "?"}format=csv`} className={btnSecondary}>CSV</a>
            <a href={`/print/stock${qs(f)}`} target="_blank" className={btnSecondary}>PDF</a>
          </div>
        } />
      <Flash sp={sp} />
      <div className="mb-3"><StockScan /></div>
      <form className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_10rem_9rem_12rem_9rem_11rem_auto]">
        <input name="q" defaultValue={f.q} placeholder="Product, NDC, lot, bin, GTIN, GRN" className="min-h-12 rounded-xl border border-line bg-surface px-3" />
        <Select name="status" options={STOCK_STATUSES} value={f.status} placeholder="All statuses" />
        <Select name="warehouse" options={warehouses.map((w) => ({ v: w.id, l: w.code }))} value={f.warehouse} placeholder="All warehouses" />
        <Select name="zone" options={zones} value={f.zone} placeholder="All zones" />
        <Select name="kind" options={LOCATION_KIND_NAMES.map((k) => ({ v: k, l: `${LOCATION_KINDS[k].colour}: ${LOCATION_KINDS[k].label}` }))} value={f.kind} placeholder="All bin types" />
        <Select name="exp" options={Object.entries(STOCK_EXP).map(([v, l]) => ({ v, l }))} value={f.exp} placeholder="Any expiry" />
        <input type="hidden" name="sort" value={f.sort} /><input type="hidden" name="dir" value={f.dir} />
        <div className="flex gap-2">
          <button className={btnSecondary}>Filter</button>
          {filtered && <Link href="/stock" className="inline-flex min-h-12 items-center px-2 font-medium text-accent">Clear</Link>}
        </div>
      </form>
      {rows.length === 0 ? <Empty>No stock found.</Empty> : (
        <>
          <p className="mb-2 text-sm text-ink-3">{rows.length} row(s) · {fmtQty(total)} units · value {money(value)}{rows.length >= 5000 ? " · first 5,000 rows: narrow the filters" : ""}</p>
          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-left text-ink-3">
                <tr>
                  <Th f={f} k="product" label="Product" /><Th f={f} k="ndc" label="NDC / ID" /><Th f={f} k="lot" label="Lot" /><Th f={f} k="expiry" label="Expiry" />
                  <Th f={f} k="bin" label="Bin" /><Th f={f} k="zone" label="Zone" /><Th f={f} k="status" label="Status" /><Th f={f} k="qty" label="Qty" right />
                  <Th f={f} k="value" label="Value" right /><Th f={f} k="received" label="Received" /><Th f={f} k="grn" label="GRN" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const left = daysUntil(r.expiry);
                  const href = `/stock/${r.id}`;
                  const cell = "block px-2 py-2";
                  return (
                    <tr key={r.id} className="border-t border-line hover:bg-accent-soft/30">
                      <td><Link href={href} className={`${cell} font-semibold`}>{r.product_name}</Link></td>
                      <td><Link href={href} className={`${cell} whitespace-nowrap text-ink-2`}>{r.material_id ?? "—"}</Link></td>
                      <td><Link href={href} className={`${cell} font-mono`}>{r.lot ?? "—"}</Link></td>
                      <td><Link href={href} className={`${cell} whitespace-nowrap ${left != null && left <= 90 ? "font-semibold text-danger" : ""}`}>{fmtDate(r.expiry)}{left != null && left <= 90 ? ` (${left} d)` : ""}</Link></td>
                      <td><Link href={href} className={`${cell} whitespace-nowrap font-mono`}>{r.warehouse_code} / {r.location_code}</Link></td>
                      <td><Link href={href} className={`${cell} text-ink-2`}>{r.zone}</Link></td>
                      <td><Link href={href} className={`${cell} space-y-1`}><StatusBadge status={r.status} />{r.reserved > 0 && <span className="block"><StatusBadge status="Ready to ship" /> <span className="text-xs text-ink-3">{fmtQty(r.reserved)}</span></span>}</Link></td>
                      <td><Link href={href} className={`${cell} text-right text-base font-semibold`}>{fmtQty(r.qty)} <span className="text-xs font-normal text-ink-3">{r.uom}</span></Link></td>
                      <td><Link href={href} className={`${cell} text-right`}>{r.unit_cost != null ? money(r.qty * r.unit_cost) : "—"}</Link></td>
                      <td><Link href={href} className={`${cell} whitespace-nowrap text-ink-2`}>{fmtDate(r.received_at)}</Link></td>
                      <td><Link href={href} className={`${cell} whitespace-nowrap font-mono text-ink-2`}>{r.receipt_number ?? "—"}</Link></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
