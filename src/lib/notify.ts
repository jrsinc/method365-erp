// In-app notifications for the ERP. They go into the CRM's own bell menu (table `notifications`, an agreed CRM
// write: see CRM-CHANGES.md) with a link back to the ERP. The ERP never sends email.
import "server-only";
import { all, get, run } from "./db";
import { roleHas } from "./roles";

export type Person = { id: string; name: string };

/** Active users, for "who to tell" pickers. */
export const activePeople = () => all<Person>("SELECT id, name FROM users WHERE active = 1 ORDER BY name");

/** People an admin chose in Settings to be told about an area of work. */
export type WatchKey = "receiving_notify" | "temperature_notify";
export function watchers(key: WatchKey): string[] {
  const v = get<{ value: string }>("SELECT value FROM erp_settings WHERE key = ?", key)?.value ?? "";
  return v.split(",").filter(Boolean);
}
export function setWatchers(key: WatchKey, ids: string[]) {
  run("INSERT INTO erp_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, ids.join(","));
}
export const receivingWatchers = () => watchers("receiving_notify");

/** Active users whose role grants QA (erp.qa); super admins only when no role does. */
export function qaPeople(): string[] {
  const users = all<{ id: string; role: string }>("SELECT id, role FROM users WHERE active = 1");
  const qa = users.filter((u) => u.role !== "SUPER_ADMIN" && roleHas(u.role, "erp.qa")).map((u) => u.id);
  return qa.length ? qa : users.filter((u) => u.role === "SUPER_ADMIN").map((u) => u.id);
}
export const setReceivingWatchers = (ids: string[]) => setWatchers("receiving_notify", ids);

const erpUrl = (path: string) => `${(process.env.ERP_PUBLIC_URL ?? "").replace(/\/+$/, "")}${path}`;

/** One bell notice per person (active users only, each once, never the person who did it). Returns how many. */
export function notifyPeople(ids: (string | null | undefined)[], title: string, path: string, except?: string): number {
  const unique = [...new Set(ids.filter((x): x is string => !!x && x !== except))];
  let n = 0;
  for (const id of unique) {
    if (!get("SELECT 1 FROM users WHERE id = ? AND active = 1", id)) continue;
    run("INSERT INTO notifications (user_id, title, href) VALUES (?, ?, ?)", id, title.slice(0, 200), erpUrl(path));
    n++;
  }
  return n;
}

export type Notice = { id: number; title: string; href: string | null; read: number; created_at: string };

/** Turns a stored ERP link back into a path on this site (null when it isn't an ERP link). */
export function erpPath(href: string | null): string | null {
  if (!href) return null;
  const base = (process.env.ERP_PUBLIC_URL ?? "").replace(/\/+$/, "");
  if (base && href.startsWith(base + "/")) return href.slice(base.length);
  try {
    const u = new URL(href);
    return /^\/(receive|returns|dispositions|ship|stock|quality|items|temperature)\b/.test(u.pathname) ? u.pathname + u.search : null;
  } catch {
    return null;
  }
}

/** The user's ERP notices (the ones the ERP put in the shared bell), newest first. */
export function erpNotices(userId: string, limit = 20): (Notice & { path: string })[] {
  return all<Notice>("SELECT id, title, href, read, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 200", userId)
    .map((n) => ({ ...n, path: erpPath(n.href) }))
    .filter((n): n is Notice & { path: string } => !!n.path)
    .slice(0, limit);
}

/** Marks the user's ERP notices read (also in the CRM bell, as they are the same rows). */
export function markErpNoticesRead(userId: string) {
  const ids = erpNotices(userId, 200).filter((n) => !n.read).map((n) => n.id);
  if (ids.length) run(`UPDATE notifications SET read = 1 WHERE user_id = ? AND id IN (${ids.map(() => "?").join(",")})`, userId, ...ids);
  return ids.length;
}
