import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { roleHas } from "@/lib/roles";
import { REPORTS, runReport, toCsv, type ReportKey } from "@/lib/inventory/reports";
import { audit } from "@/lib/audit";

export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user || !roleHas(user.role, "erp.view")) return new NextResponse("Not signed in", { status: 401 });
  const sp = req.nextUrl.searchParams;
  const key = (sp.get("r") ?? "") as ReportKey;
  if (!(key in REPORTS)) return new NextResponse("Unknown report", { status: 400 });
  const days = [30, 60, 90].includes(Number(sp.get("days"))) ? Number(sp.get("days")) : 90;
  const rep = runReport(key, { days, from: sp.get("from") ?? "", to: sp.get("to") ?? "" });
  await audit(user, "erp.report.export", "reports", key, { rows: rep.rows.length });
  return new NextResponse("﻿" + toCsv(rep), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="erp-${key}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
