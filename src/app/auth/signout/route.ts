import { NextResponse, type NextRequest } from "next/server";
import { get } from "@/lib/db";
import { destroySession } from "@/lib/auth/session";
import { erpUrl } from "@/lib/auth/config";
import { audit } from "@/lib/audit";

/** Sign out (POST from the menu). Ends the ERP session and the CRM session it came from on this device. */
export async function POST(req: NextRequest) {
  const base = erpUrl(req.nextUrl.origin);
  // Only accept the form from the ERP's own pages.
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(base).origin && origin !== req.nextUrl.origin) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const userId = await destroySession();
  if (userId) {
    const email = get<{ email: string }>("SELECT email FROM users WHERE id = ?", userId)?.email ?? "";
    await audit({ id: userId, email }, "erp.logout", "erp_sessions", null, null);
  }
  return NextResponse.redirect(`${base}/signed-out`, 303);
}
