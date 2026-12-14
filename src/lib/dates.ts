/** Days from today (UTC) until a YYYY-MM-DD date; negative when past. Safe on server and client. */
export function daysUntil(d: string | null | undefined) {
  if (!d) return null;
  const t = Date.parse(d.slice(0, 10) + "T00:00:00Z");
  if (Number.isNaN(t)) return null;
  const today = Date.parse(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  return Math.round((t - today) / 86_400_000);
}

/** YYYY-MM-DD plus n working days (Monday to Friday; public holidays are not known to the ERP). */
export function addWorkingDays(d: string, n: number) {
  const t = new Date(d.slice(0, 10) + "T00:00:00Z");
  if (Number.isNaN(t.getTime())) return null;
  let left = n;
  while (left > 0) {
    t.setUTCDate(t.getUTCDate() + 1);
    const wd = t.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return t.toISOString().slice(0, 10);
}
