import Link from "next/link";
import { requirePerm } from "@/lib/auth/dal";
import { REPORTS, runReport, type ReportKey } from "@/lib/inventory/reports";
import { audit } from "@/lib/audit";
import { Card, Empty, PageHeader, btnSecondary, input, sp1, type SP } from "@/components/ui";

export const metadata = { title: "Reports" };

export default async function Reports({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.view");
  const sp = await searchParams;
  const key = (sp1(sp, "r") in REPORTS ? sp1(sp, "r") : "onhand") as ReportKey;
  const days = [30, 60, 90].includes(Number(sp1(sp, "days"))) ? Number(sp1(sp, "days")) : 90;
  const from = sp1(sp, "from"), to = sp1(sp, "to");
  const rep = runReport(key, { days, from, to });
  const qs = new URLSearchParams({ r: key, ...(key === "expiry" ? { days: String(days) } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) });
  await audit(user, "erp.report.view", "reports", key, null);

  return (
    <div>
      <PageHeader title="Reports" actions={<a href={`/reports/export?${qs}`} className={btnSecondary}>Download CSV</a>} />
      <nav className="mb-4 flex flex-wrap gap-2">
        {(Object.keys(REPORTS) as ReportKey[]).map((k) => (
          <Link key={k} href={`/reports?r=${k}`} aria-current={k === key ? "page" : undefined}
            className="inline-flex min-h-11 items-center rounded-full border border-line px-4 font-medium aria-[current=page]:border-accent aria-[current=page]:bg-accent aria-[current=page]:text-accent-ink">{REPORTS[k]}</Link>
        ))}
      </nav>
      {key === "expiry" && (
        <div className="mb-3 flex gap-2">{[30, 60, 90].map((d) => (
          <Link key={d} href={`/reports?r=expiry&days=${d}`} aria-current={d === days ? "page" : undefined} className="inline-flex min-h-11 items-center rounded-xl border border-line px-4 aria-[current=page]:bg-warn-soft aria-[current=page]:font-semibold">{d} days</Link>
        ))}</div>
      )}
      {key === "moves" && (
        <form className="mb-3 flex flex-wrap items-end gap-2">
          <input type="hidden" name="r" value="moves" />
          <label>From <input type="date" name="from" defaultValue={from} className={input} /></label>
          <label>To <input type="date" name="to" defaultValue={to} className={input} /></label>
          <button className={btnSecondary}>Show</button>
        </form>
      )}
      <Card title={rep.title} pad={false}>
        <p className="px-4 pt-3 text-sm text-ink-3">{rep.hint}</p>
        {rep.rows.length === 0 ? <div className="p-4"><Empty>Nothing to show.</Empty></div> : (
          <div className="overflow-x-auto p-2">
            <table className="w-full text-sm">
              <thead className="text-left text-ink-3"><tr>{rep.columns.map((c) => <th key={c} className="p-2">{c}</th>)}</tr></thead>
              <tbody>
                {rep.rows.map((row, i) => <tr key={i} className="border-t border-line">{row.map((v, j) => <td key={j} className={`p-2 ${typeof v === "number" ? "text-right tabular-nums" : ""}`}>{v ?? ""}</td>)}</tr>)}
                {rep.totals && <tr className="border-t-2 border-ink font-semibold">{rep.totals.map((v, j) => <td key={j} className="p-2">{v ?? ""}</td>)}</tr>}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
