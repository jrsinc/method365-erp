import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { roleHas } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { get } from "@/lib/db";
import { getSli, sliXlsx } from "@/lib/sli";

/** The shipment's SLI as the forwarder's Excel form, filled in. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user || !roleHas(user.role, "erp.view")) return new NextResponse("Not signed in", { status: 401 });
  const { id } = await params;
  const sh = get<{ number: string }>("SELECT number FROM erp_shipments WHERE id = ?", id);
  const sli = sh ? getSli(id) : null;
  if (!sh || !sli) return new NextResponse("Shipment not found", { status: 404 });
  const file = sliXlsx(sli.data);
  await audit(user, "erp.sli.download", "erp_shipments", id, { shipment: sh.number, saved: !!sli.saved });
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="SLI-${sh.number}.xlsx"`, "Cache-Control": "no-store",
    },
  });
}
