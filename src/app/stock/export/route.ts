import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { roleHas } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { STOCK_COLUMNS, stockFilter, stockRows, stockTable } from "@/lib/inventory/queries";
import { toXlsx } from "@/lib/xlsx";
import { toCsv } from "@/lib/inventory/reports";

/** Stock table as Excel (.xlsx) or CSV, with the same filters and sort as the Stock page. */
export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user || !roleHas(user.role, "erp.view")) return new NextResponse("Not signed in", { status: 401 });
  const f = stockFilter(Object.fromEntries(req.nextUrl.searchParams));
  const rows = stockRows(stockTable(f));
  const total = rows.reduce((t, r) => t + (r[10] as number), 0);
  const value = rows.reduce((t, r) => t + ((r[13] as number | null) ?? 0), 0);
  const totals = ["Total", null, null, null, null, null, null, null, null, null, total, null, null, Math.round(value * 100) / 100];
  const csv = req.nextUrl.searchParams.get("format") === "csv";
  await audit(user, "erp.stock.export", "erp_stock", null, { format: csv ? "csv" : "xlsx", rows: rows.length, filter: f });
  const name = `erp-stock-${new Date().toISOString().slice(0, 10)}`;
  if (csv) {
    return new NextResponse("﻿" + toCsv({ title: "Stock", hint: "", columns: STOCK_COLUMNS, rows, totals }), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"`, "Cache-Control": "no-store" },
    });
  }
  return new NextResponse(new Uint8Array(toXlsx("Stock", STOCK_COLUMNS, rows, totals)), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}.xlsx"`, "Cache-Control": "no-store",
    },
  });
}
