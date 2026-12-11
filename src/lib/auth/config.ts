// Plain module (no "server-only"): src/proxy.ts uses the cookie names too.

/** Cookies are Secure in production unless INSECURE_COOKIES=1 (local `next start` over http). */
export const secureCookies = () => process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "1";

/**
 * The "__Host-" prefix makes the browser refuse the cookie unless it is Secure, has Path=/ and has NO Domain:
 * so the ERP session can only ever belong to erp.method365sign.com, never to .method365sign.com.
 * Plain http (local testing) can't use the prefix.
 */
export const sessionCookieName = () => (secureCookies() ? "__Host-m365_erp_session" : "m365_erp_session");
export const stateCookieName = () => (secureCookies() ? "__Host-m365_erp_state" : "m365_erp_state");

export function crmUrl() {
  const u = process.env.CRM_URL;
  if (!u) throw new Error("CRM_URL is not set (see .env.example).");
  return u.replace(/\/+$/, "");
}

/** The ERP's own public address (behind Cloudflare the request host is localhost, so it can't be trusted for redirects). */
export function erpUrl(fallbackOrigin?: string) {
  const u = process.env.ERP_PUBLIC_URL || fallbackOrigin;
  if (!u) throw new Error("ERP_PUBLIC_URL is not set (see .env.example).");
  return u.replace(/\/+$/, "");
}

/** Only same-site paths are allowed as a return address after sign-in (no "//host" or "/\host" tricks). */
export function safeNext(p: string | null | undefined) {
  if (!p || !p.startsWith("/") || p.startsWith("//") || p.startsWith("/\\") || p.startsWith("/auth/")) return "/";
  return p.slice(0, 500);
}

/** Options that clear a cookie. "__Host-" cookies are only replaced if the clearing cookie is also Secure with Path=/. */
export const clearCookie = () => ({ httpOnly: true, secure: secureCookies(), sameSite: "lax" as const, path: "/", maxAge: 0 });
