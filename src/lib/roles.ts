import "server-only";
import { all } from "./db";
import type { ErpPermission } from "./permissions";

/**
 * Role lookup (copied from the CRM's src/lib/roles.ts, read-only part). Roles live in the CRM's `roles` table and
 * are edited on the CRM's Access roles page. SUPER_ADMIN always has everything.
 */
type RoleRow = { key: string; label: string; permissions: string[] | "*" };

const g = globalThis as unknown as { __erpRoles?: { at: number; rows: RoleRow[] } };

export function getRoles(fresh = false): RoleRow[] {
  if (!fresh && g.__erpRoles && Date.now() - g.__erpRoles.at < 30_000) return g.__erpRoles.rows;
  const rows = all<{ key: string; label: string; permissions: string }>("SELECT key, label, permissions FROM roles").map((r) => {
    let permissions: string[] | "*" = [];
    try { permissions = JSON.parse(r.permissions); } catch { /* bad JSON = no permissions */ }
    return { key: r.key, label: r.label, permissions };
  });
  g.__erpRoles = { at: Date.now(), rows };
  return rows;
}

export const roleLabel = (key: string) => getRoles().find((r) => r.key === key)?.label ?? key;

export function roleHas(roleKey: string, perm: ErpPermission) {
  if (roleKey === "SUPER_ADMIN") return true;
  const p = getRoles().find((r) => r.key === roleKey)?.permissions ?? [];
  return p === "*" || (Array.isArray(p) && p.includes(perm));
}
