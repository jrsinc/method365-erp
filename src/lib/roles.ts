import "server-only";
import { all, get } from "./db";
import { ERP_PERMISSION_KEYS, type ErpPermission } from "./permissions";

/**
 * ERP access roles: kept in the ERP (erp_roles, erp_user_roles) and edited on the ERP's Access page. They do not
 * follow the CRM's roles. Every active user can open the ERP; a user with no ERP role gets BASIC (view only).
 * The CRM's SUPER_ADMIN has everything.
 */
export const DEFAULT_ROLE = "BASIC";
export type ErpRole = { key: string; label: string; description: string | null; permissions: string[] };

const g = globalThis as unknown as { __erpRoles?: { at: number; rows: ErpRole[] } };

export function getErpRoles(fresh = false): ErpRole[] {
  if (!fresh && g.__erpRoles && Date.now() - g.__erpRoles.at < 30_000) return g.__erpRoles.rows;
  const rows = all<{ key: string; label: string; description: string | null; permissions: string }>(
    "SELECT key, label, description, permissions FROM erp_roles ORDER BY CASE key WHEN 'BASIC' THEN 0 ELSE 1 END, label").map((r) => {
    let permissions: string[] = [];
    try { const v = JSON.parse(r.permissions); if (Array.isArray(v)) permissions = v.filter((x) => typeof x === "string"); } catch { /* none */ }
    return { key: r.key, label: r.label, description: r.description, permissions };
  });
  g.__erpRoles = { at: Date.now(), rows };
  return rows;
}
export const forgetRoles = () => { delete g.__erpRoles; };

/** The user's ERP role key (BASIC when none is set). */
export function userRoleKey(userId: string): string {
  return get<{ role_key: string }>("SELECT role_key FROM erp_user_roles WHERE user_id = ?", userId)?.role_key ?? DEFAULT_ROLE;
}

export function rolePerms(key: string): Set<string> {
  const p = getErpRoles().find((r) => r.key === key)?.permissions ?? [];
  return new Set(p.includes("*") ? ERP_PERMISSION_KEYS : p);
}

/** Does this user (CRM role + ERP role) have the ERP permission? */
export function userHas(u: { id: string; role: string }, perm: ErpPermission): boolean {
  if (u.role === "SUPER_ADMIN" || perm === "erp.view") return true;
  return rolePerms(userRoleKey(u.id)).has(perm);
}

export function userRoleLabel(u: { id: string; role: string }): string {
  if (u.role === "SUPER_ADMIN") return "Super Admin";
  const k = userRoleKey(u.id);
  return getErpRoles().find((r) => r.key === k)?.label ?? k;
}

/** CRM roles (read only), for the few CRM permissions the ERP checks, e.g. editing the shared product master. */
type CrmRole = { key: string; permissions: string[] | "*" };
export function getCrmRoles(): CrmRole[] {
  return all<{ key: string; permissions: string }>("SELECT key, permissions FROM roles").map((r) => {
    let permissions: string[] | "*" = [];
    try { permissions = JSON.parse(r.permissions); } catch { /* none */ }
    return { key: r.key, permissions };
  });
}
