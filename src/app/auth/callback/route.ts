import { NextResponse, type NextRequest } from "next/server";
import { cookies, headers } from "next/headers";
import { get } from "@/lib/db";
import { sha256, safeEqual } from "@/lib/crypto";
import { clearCookie, erpUrl, safeNext, stateCookieName } from "@/lib/auth/config";
import { createSession } from "@/lib/auth/session";
import { roleHas } from "@/lib/roles";
import { audit } from "@/lib/audit";

/**
 * Step 2 of sign-in: exchange the one-time code from the CRM for an ERP session.
 *  - The state must match the cookie set by /auth/start in this same browser (stops a code being planted on someone).
 *  - The code is used up in one atomic UPDATE: it works once, within 60 seconds, and is stored only as a hash.
 *  - The ERP session is tied to the CRM session that issued the code and expires with it.
 */
export async function GET(req: NextRequest) {
  const base = erpUrl(req.nextUrl.origin);
  const fail = async (reason: string, userId: string | null = null) => {
    await audit(userId ? { id: userId, email: get<{ email: string }>("SELECT email FROM users WHERE id = ?", userId)?.email ?? "" } : null,
      "erp.login.failed", "erp_sessions", null, { reason });
    const res = NextResponse.redirect(`${base}/signed-out?reason=${encodeURIComponent(reason)}`, 303);
    res.cookies.set(stateCookieName(), "", clearCookie());
    return res;
  };

  const code = req.nextUrl.searchParams.get("code") ?? "";
  const state = req.nextUrl.searchParams.get("state") ?? "";
  const jar = await cookies();
  let saved: { state?: string; next?: string } = {};
  try { saved = JSON.parse(Buffer.from(jar.get(stateCookieName())?.value ?? "", "base64url").toString("utf8")); } catch { /* missing or bad */ }

  if (!code || !state || !saved.state) return fail("missing-state");
  if (!safeEqual(state, saved.state)) return fail("state-mismatch");

  // Use the code up whatever happens next, so it can never be tried twice.
  const row = get<{ user_id: string; crm_session_hash: string; state: string }>(
    `UPDATE erp_handoff_codes SET used_at = datetime('now')
      WHERE code_hash = ? AND used_at IS NULL AND expires_at > datetime('now')
      RETURNING user_id, crm_session_hash, state`,
    sha256(code),
  );
  if (!row) return fail("code-invalid");
  if (!safeEqual(row.state, state)) return fail("state-mismatch", row.user_id);

  const crm = get<{ expires_at: string; role: string; active: number; must_change_password: number }>(
    `SELECT s.expires_at, u.role, u.active, u.must_change_password FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.user_id = ? AND s.expires_at > datetime('now')`,
    row.crm_session_hash, row.user_id,
  );
  if (!crm || !crm.active) return fail("crm-session-ended", row.user_id);
  if (!roleHas(crm.role, "erp.view")) {
    await audit({ id: row.user_id, email: "" }, "erp.login.denied", "erp_sessions", null, { reason: "no erp.view permission" });
    const res = NextResponse.redirect(`${base}/no-access`, 303);
    res.cookies.set(stateCookieName(), "", clearCookie());
    return res;
  }

  const h = await headers();
  const ip = h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  await createSession(row.user_id, row.crm_session_hash, crm.expires_at, ip, h.get("user-agent")?.slice(0, 300) ?? null);
  const email = get<{ email: string }>("SELECT email FROM users WHERE id = ?", row.user_id)?.email ?? "";
  await audit({ id: row.user_id, email }, "erp.login", "erp_sessions", null, null);

  const res = NextResponse.redirect(`${base}${safeNext(saved.next)}`, 303);
  res.cookies.set(stateCookieName(), "", clearCookie());
  res.headers.set("Cache-Control", "no-store");
  return res;
}
