// In-app notifications for the ERP. They go into the CRM's own bell menu (table `notifications`, an agreed CRM
// write: see CRM-CHANGES.md) with a link back to the ERP. The ERP never sends email.
import "server-only";
import { all, get, run } from "./db";

export type Person = { id: string; name: string };

/** Active users, for "who to tell" pickers. */
export const activePeople = () => all<Person>("SELECT id, name FROM users WHERE active = 1 ORDER BY name");

/** People an admin chose in Settings to hear about every receipt. */
export function receivingWatchers(): string[] {
  const v = get<{ value: string }>("SELECT value FROM erp_settings WHERE key = 'receiving_notify'")?.value ?? "";
  return v.split(",").filter(Boolean);
}

export function setReceivingWatchers(ids: string[]) {
  run("INSERT INTO erp_settings(key, value) VALUES ('receiving_notify', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", ids.join(","));
}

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
