import "server-only";
import { cookies } from "next/headers";
import { get, run, sqlDate } from "../db";
import { randomToken, sha256 } from "../crypto";
import { clearCookie, secureCookies, sessionCookieName } from "./config";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  avatar_color: string;
  must_change_password: number;
};

/**
 * The ERP session is only valid while the CRM session that handed it over is still valid: same user, not expired,
 * user still active. Signing out of the CRM, the CRM revoking a user's sessions (password change, deactivation,
 * restore) or the CRM session expiring all end the ERP session too.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get(sessionCookieName())?.value;
  if (!token) return null;
  const u = get<SessionUser>(
    `SELECT u.id, u.name, u.email, u.role, u.avatar_color, u.must_change_password
       FROM erp_sessions e
       JOIN users u ON u.id = e.user_id
       JOIN sessions s ON s.token_hash = e.crm_session_hash AND s.user_id = e.user_id
      WHERE e.token_hash = ? AND e.expires_at > datetime('now') AND s.expires_at > datetime('now') AND u.active = 1`,
    sha256(token),
  );
  return u ?? null;
}

/** Creates the ERP session after a handoff code was exchanged. Only callable from a Route Handler. */
export async function createSession(userId: string, crmSessionHash: string, expiresAt: string, ip: string | null, ua: string | null) {
  const token = randomToken();
  run(
    "INSERT INTO erp_sessions(token_hash, user_id, crm_session_hash, expires_at, ip, user_agent) VALUES (?,?,?,?,?,?)",
    sha256(token), userId, crmSessionHash, expiresAt, ip, ua,
  );
  // Housekeeping: drop expired ERP sessions.
  run("DELETE FROM erp_sessions WHERE expires_at <= datetime('now')");
  (await cookies()).set(sessionCookieName(), token, {
    httpOnly: true,
    secure: secureCookies(),
    sameSite: "lax",
    path: "/",
    // No `domain`: host-only cookie for the ERP's own host.
    expires: new Date(expiresAt.replace(" ", "T") + "Z"),
  });
}

/**
 * Ends this device's ERP session and the CRM session it came from, so a shared warehouse tablet is fully signed out.
 * Deleting the CRM `sessions` row is one of the agreed ERP writes to a CRM table (see CRM-CHANGES.md).
 */
export async function destroySession(): Promise<string | null> {
  const jar = await cookies();
  const token = jar.get(sessionCookieName())?.value;
  let userId: string | null = null;
  if (token) {
    const row = get<{ user_id: string; crm_session_hash: string }>("SELECT user_id, crm_session_hash FROM erp_sessions WHERE token_hash = ?", sha256(token));
    if (row) {
      userId = row.user_id;
      run("DELETE FROM erp_sessions WHERE crm_session_hash = ?", row.crm_session_hash);
      run("DELETE FROM sessions WHERE token_hash = ? AND user_id = ?", row.crm_session_hash, row.user_id);
    }
  }
  jar.set(sessionCookieName(), "", clearCookie());
  return userId;
}

export { sqlDate };
