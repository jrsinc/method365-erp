/** Days from today (UTC) until a YYYY-MM-DD date; negative when past. Safe on server and client. */
export function daysUntil(d: string | null | undefined) {
  if (!d) return null;
  const t = Date.parse(d.slice(0, 10) + "T00:00:00Z");
  if (Number.isNaN(t)) return null;
  const today = Date.parse(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  return Math.round((t - today) / 86_400_000);
}
