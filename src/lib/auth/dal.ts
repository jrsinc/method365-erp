import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser, type SessionUser } from "./session";
import { roleHas } from "../roles";
import type { ErpPermission } from "../permissions";

/** Current user for this request (memoised per request). */
export const currentUser = cache(getSessionUser);

/** Signed in, still allowed to use the ERP. Anyone else is sent to sign in through the CRM, or to "no access". */
export async function requireUser(): Promise<SessionUser> {
  const u = await currentUser();
  if (!u) {
    const path = (await headers()).get("x-erp-path") ?? "/";
    redirect(`/auth/start?next=${encodeURIComponent(path)}`);
  }
  if (u.must_change_password) redirect("/no-access?reason=password");
  if (!can(u, "erp.view")) redirect("/no-access");
  return u;
}

export function can(user: SessionUser, perm: ErpPermission) {
  return roleHas(user.role, perm);
}

export async function requirePerm(perm: ErpPermission): Promise<SessionUser> {
  const u = await requireUser();
  if (!can(u, perm)) redirect(`/no-access?perm=${encodeURIComponent(perm)}`);
  return u;
}
