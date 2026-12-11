import { NextResponse, type NextRequest } from "next/server";
import { randomToken } from "@/lib/crypto";
import { crmUrl, safeNext, secureCookies, stateCookieName } from "@/lib/auth/config";
import { getSessionUser } from "@/lib/auth/session";

/**
 * Step 1 of sign-in: remember where the user was going and a random "state", then send the browser to the CRM.
 * The CRM signs the user in if needed, then sends them back to /auth/callback with a one-time code and the same state.
 */
export async function GET(req: NextRequest) {
  const next = safeNext(req.nextUrl.searchParams.get("next"));
  // Already signed in (e.g. a stale link): go straight there.
  if (await getSessionUser()) return NextResponse.redirect(new URL(next, req.nextUrl.origin), 303);

  const state = randomToken();
  const res = NextResponse.redirect(`${crmUrl()}/erp/handoff?state=${encodeURIComponent(state)}`, 303);
  res.cookies.set(stateCookieName(), Buffer.from(JSON.stringify({ state, next })).toString("base64url"), {
    httpOnly: true,
    secure: secureCookies(),
    // Lax: the cookie must come back on the top-level redirect from the CRM to /auth/callback.
    sameSite: "lax",
    path: "/",
    maxAge: 600,
  });
  res.headers.set("Cache-Control", "no-store");
  return res;
}
