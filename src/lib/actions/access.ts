"use server";
import { revalidatePath } from "next/cache";
import { requirePerm } from "../auth/dal";
import { all, get, run } from "../db";
import { audit } from "../audit";
import { done, fail, text } from "../flash";
import { ERP_PERMISSION_KEYS } from "../permissions";
import { DEFAULT_ROLE, forgetRoles, getErpRoles } from "../roles";

const PAGE = "/access";

export async function createRole(fd: FormData) {
  const user = await requirePerm("erp.access");
  const label = text(fd.get("label"), 60).trim();
  if (!label) fail(PAGE, "Give the role a name.");
  const key = label.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
  if (!key || key === "SUPER_ADMIN") fail(PAGE, "Choose another name.");
  if (get("SELECT 1 FROM erp_roles WHERE key = ?", key)) fail(PAGE, `A role called ${label} already exists.`);
  run("INSERT INTO erp_roles(key, label, description, permissions) VALUES (?,?,?,?)", key, label, text(fd.get("description"), 300).trim() || null, JSON.stringify(["erp.view"]));
  forgetRoles();
  await audit(user, "erp.access.role.create", "erp_roles", key, { label });
  revalidatePath(PAGE);
  done(PAGE, `Role ${label} added. Tick what it may do, then save.`);
}

export async function saveRole(fd: FormData) {
  const user = await requirePerm("erp.access");
  const key = text(fd.get("key"), 60);
  const old = getErpRoles(true).find((r) => r.key === key);
  if (!old) fail(PAGE, "Role not found.");
  const label = text(fd.get("label"), 60).trim() || old!.label;
  const perms = ["erp.view", ...ERP_PERMISSION_KEYS.filter((p) => p !== "erp.view" && fd.get(`perm_${p}`) === "on")];
  run("UPDATE erp_roles SET label = ?, description = ?, permissions = ?, updated_at = datetime('now') WHERE key = ?",
    label, text(fd.get("description"), 300).trim() || null, JSON.stringify(perms), key);
  forgetRoles();
  const had = new Set(old!.permissions.includes("*") ? ERP_PERMISSION_KEYS : old!.permissions);
  await audit(user, "erp.access.role.save", "erp_roles", key, {
    label, added: perms.filter((p) => !had.has(p as never)), removed: [...had].filter((p) => !perms.includes(p)),
  });
  revalidatePath(PAGE);
  done(PAGE, `Role ${label} saved.`);
}

export async function deleteRole(fd: FormData) {
  const user = await requirePerm("erp.access");
  const key = text(fd.get("key"), 60);
  if (key === DEFAULT_ROLE) fail(PAGE, "The Basic role can't be deleted: it is the role of everyone without another one.");
  const n = get<{ n: number }>("SELECT COUNT(*) AS n FROM erp_user_roles WHERE role_key = ?", key)?.n ?? 0;
  if (n) fail(PAGE, `${n} user(s) still have this role. Give them another role first.`);
  run("DELETE FROM erp_roles WHERE key = ?", key);
  forgetRoles();
  await audit(user, "erp.access.role.delete", "erp_roles", key, null);
  revalidatePath(PAGE);
  done(PAGE, "Role deleted.");
}

export async function setUserRole(fd: FormData) {
  const user = await requirePerm("erp.access");
  const userId = text(fd.get("user_id"), 60);
  const role = text(fd.get("role"), 60);
  const target = get<{ name: string; role: string }>("SELECT name, role FROM users WHERE id = ?", userId);
  if (!target) fail(PAGE, "User not found.");
  if (target!.role === "SUPER_ADMIN") fail(PAGE, "Super Admins always have full ERP access.");
  if (!getErpRoles(true).some((r) => r.key === role)) fail(PAGE, "Choose a role.");
  const before = get<{ role_key: string }>("SELECT role_key FROM erp_user_roles WHERE user_id = ?", userId)?.role_key ?? DEFAULT_ROLE;
  if (role === DEFAULT_ROLE) run("DELETE FROM erp_user_roles WHERE user_id = ?", userId);
  else run("INSERT INTO erp_user_roles(user_id, role_key, set_by) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET role_key = excluded.role_key, set_by = excluded.set_by, set_at = datetime('now')", userId, role, user.id);
  await audit(user, "erp.access.user.role", "users", userId, { user: target!.name, from: before, to: role });
  revalidatePath(PAGE);
  done(PAGE, `${target!.name}: ERP role set.`);
}

/** Users with their ERP role, for the page. */
export async function accessUsers() {
  await requirePerm("erp.access");
  return all<{ id: string; name: string; email: string; role: string; active: number; erp_role: string | null }>(
    `SELECT u.id, u.name, u.email, u.role, u.active, ur.role_key AS erp_role FROM users u LEFT JOIN erp_user_roles ur ON ur.user_id = u.id
      ORDER BY u.active DESC, u.name`);
}
