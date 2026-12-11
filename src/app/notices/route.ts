import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { erpNotices } from "@/lib/notify";

/** The signed-in user's ERP notices, for the bell (polled every minute). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const list = erpNotices(user.id).map(({ id, title, path, read, created_at }) => ({ id, title, path, read: !!read, at: created_at }));
  return NextResponse.json({ notices: list }, { headers: { "Cache-Control": "no-store" } });
}
