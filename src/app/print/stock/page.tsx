import { requirePerm } from "@/lib/auth/dal";
import { audit } from "@/lib/audit";
import { get } from "@/lib/db";
import { STOCK_EXP, stockFilter, stockRows, stockTable } from "@/lib/inventory/queries";
import { PrintButton } from "../print-button";

export const metadata = { title: "Stock report" };

const n = (v: unknown, d = 0) => (typeof v === "number" ? v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "");

/** Stock table for printing or "Save as PDF", with the filters and sort chosen on the Stock page. */
export default async function PrintStock({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePerm("erp.view");
  const f = stockFilter(await searchParams);
  const rows = stockRows(stockTable(f));
  const total = rows.reduce((t, r) => t + (r[10] as number), 0);
  const value = rows.reduce((t, r) => t + ((r[13] as number | null) ?? 0), 0);
  await audit(user, "erp.stock.export", "erp_stock", null, { format: "pdf", rows: rows.length, filter: f });
  const wh = f.warehouse ? get<{ code: string }>("SELECT code FROM erp_warehouses WHERE id = ?", f.warehouse)?.code : null;
  const filters = [f.q && `search “${f.q}”`, f.status && `status ${f.status}`, wh && `warehouse ${wh}`, f.zone && `zone ${f.zone}`, f.kind && `${f.kind} bins`,
    f.exp && STOCK_EXP[f.exp as keyof typeof STOCK_EXP]].filter(Boolean).join(" · ") || "all stock";
  return (
    <>
      <PrintButton />
      <p className="no-print bg-[#fff8e1] p-2 text-center text-sm">To save a PDF: press Print and choose “Save as PDF” as the printer.</p>
      <div className="sheet landscape-page text-[9pt]">
        <div className="mb-2 flex items-end justify-between border-b-2 border-black pb-1">
          <div><h1 className="text-[14pt] font-bold">Stock report</h1><p>{filters} · sorted by {f.sort} ({f.dir === "desc" ? "high → low" : "low → high"})</p></div>
          <p className="text-right">Printed {new Date().toISOString().slice(0, 16).replace("T", " ")} UTC<br />by {user.name}</p>
        </div>
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-black text-left">
              {["Product", "NDC / ID", "Lot", "Expiry", "Days", "Bin", "Zone", "Status", "Qty", "UoM", "Unit cost", "Value", "Received", "GRN"].map((h) => <th key={h} className="px-1 py-0.5">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-b border-[#ccc] align-top" style={{ breakInside: "avoid" }}>
                <td className="px-1 py-0.5">{r[0]}</td><td className="px-1">{r[1]}</td><td className="px-1 font-mono">{r[3]}</td><td className="px-1">{r[4]}</td>
                <td className="px-1 text-right">{r[5] ?? ""}</td><td className="px-1 font-mono">{r[6]} / {r[7]}</td><td className="px-1">{r[8]}</td><td className="px-1">{r[9]}</td>
                <td className="px-1 text-right font-semibold">{n(r[10])}</td><td className="px-1">{r[11]}</td><td className="px-1 text-right">{n(r[12], 2)}</td>
                <td className="px-1 text-right">{n(r[13], 2)}</td><td className="px-1">{r[15]}</td><td className="px-1">{r[16]}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-black font-bold"><td className="px-1 py-0.5" colSpan={8}>{rows.length} row(s)</td><td className="px-1 text-right">{n(total)}</td><td /><td /><td className="px-1 text-right">{n(value, 2)}</td><td colSpan={2} /></tr>
          </tfoot>
        </table>
        {rows.length >= 5000 && <p className="mt-2">Only the first 5,000 rows are shown: narrow the filters.</p>}
      </div>
    </>
  );
}
