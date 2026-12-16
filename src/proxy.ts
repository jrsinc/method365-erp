import { NextResponse, type NextRequest } from "next/server";
import { sessionCookieName } from "./lib/auth/config";

/**
 * Optimistic check only: every page and action checks the session and permissions on the server again.
 * No ERP cookie → sign in through the CRM (/auth/start sends the browser there).
 */
const PUBLIC = [
  /^\/auth\//, /^\/signed-out$/, /^\/no-access$/, /^\/offline$/,
  /^\/manifest\.webmanifest$/, /^\/sw\.js$/, /^\/icons\//, /^\/(icon|apple-icon)(\.\w+)?$/, /^\/favicon/, /^\/zxing\//,
];

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  // Let pages know where the user was going, for the return trip after sign-in.
  const headers = new Headers(req.headers);
  headers.set("x-erp-path", pathname + search);
  if (PUBLIC.some((r) => r.test(pathname))) return NextResponse.next({ request: { headers } });
  if (!req.cookies.has(sessionCookieName())) {
    const url = req.nextUrl.clone();
    url.pathname = "/auth/start";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
