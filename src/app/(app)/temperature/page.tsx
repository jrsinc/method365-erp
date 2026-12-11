import Link from "next/link";
import { requirePerm, can } from "@/lib/auth/dal";
import { all, get } from "@/lib/db";
import { userName } from "@/lib/crm";
import { MEANINGS } from "@/lib/esign";
import { PROFILES, dayBand, fmtT, listPoints, type Alarm, type Band } from "@/lib/temperature";
import { addDailyLog, importReadings, signMonthlyReview } from "@/lib/actions/temperature";
import { BandBadge } from "@/components/band-badge";
import { Card, ESign, Empty, Field, Flash, PageHeader, Select, btnPrimary, btnSecondary, input, sp1, type SP } from "@/components/ui";

export const metadata = { title: "Temperature" };

type AlarmRow = Alarm & { code: string; name: string; warehouse_code: string };

export default async function Temperature({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.view");
  const sp = await searchParams;
  const ops = can(user, "erp.facility") || can(user, "erp.store") || can(user, "erp.qa");
  const points = listPoints();
  const warehouses = all<{ id: string; code: string }>("SELECT id, code FROM erp_warehouses WHERE active = 1 ORDER BY code");
  const wh = sp1(sp, "wh") || warehouses[0]?.id || "";
  const lastMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const month = /^\d{4}-\d{2}$/.test(sp1(sp, "month")) ? sp1(sp, "month") : new Date().toISOString().slice(0, 7);

  const latest = new Map(all<{ point_id: string; reading_at: string; temp: number | null; rh: number | null }>(
    `SELECT r.point_id, r.reading_at, r.temp, r.rh FROM erp_temp_readings r
      JOIN (SELECT point_id, MAX(reading_at) m FROM erp_temp_readings GROUP BY point_id) x ON x.point_id = r.point_id AND x.m = r.reading_at`).map((r) => [r.point_id, r]));
  const open = all<AlarmRow>(
    `SELECT a.*, p.code, p.name, w.code AS warehouse_code FROM erp_temp_alarms a JOIN erp_temp_points p ON p.id = a.point_id JOIN erp_warehouses w ON w.id = p.warehouse_id
      WHERE a.status <> 'Closed' ORDER BY a.excursion DESC, a.level = 'Action' DESC, a.started_at DESC LIMIT 100`);
  const days = all<{ day: string; code: string; name: string; area: string | null; profile: keyof typeof PROFILES; rh: number; tmin: number | null; tmax: number | null; tavg: number | null; rhmin: number | null; rhmax: number | null; rhavg: number | null; source: string; performed_by: string | null; remarks: string | null }>(
    `SELECT d.day, p.code, p.name, p.area, p.profile, p.rh, d.tmin, d.tmax, d.tavg, d.rhmin, d.rhmax, d.rhavg, d.source, d.performed_by, d.remarks
       FROM erp_temp_daily d JOIN erp_temp_points p ON p.id = d.point_id WHERE p.warehouse_id = ? AND substr(d.day, 1, 7) = ? ORDER BY d.day, p.code`, wh, month);
  const review = get<{ om_by: string | null; om_at: string | null; qa_by: string | null; qa_at: string | null }>("SELECT om_by, om_at, qa_by, qa_at FROM erp_temp_reviews WHERE warehouse_id = ? AND month = ?", wh, month);
  const pointOpts = points.map((p) => ({ v: p.id, l: `${p.code} · ${p.name} (${p.warehouse_code})` }));
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div>
      <PageHeader title="Temperature" sub="Monitoring points, alarms (SOP OPS-004 Annexure 1), excursions (Annexure 2) and the Temperature Monitoring Record FRM/OPS/017."
        actions={<Link href={`/print/temperature?blank=1`} target="_blank" className={btnSecondary}>Blank outage sheet</Link>} />
      <Flash sp={sp} />

      <Card title={`Alarms to act on (${open.length})`} pad={false}>
        {open.length === 0 ? <div className="p-4"><Empty>No open alarms.</Empty></div> : (
          <ul className="divide-y divide-line">
            {open.map((a) => (
              <li key={a.id}>
                <Link href={`/temperature/alarm/${a.id}`} className="flex min-h-14 flex-wrap items-center gap-3 px-4 py-2 hover:bg-surface-2">
                  <BandBadge band={a.level as Band} />
                  {a.excursion ? <span className="rounded-full bg-danger px-2 py-0.5 text-xs font-bold text-white">EXCURSION</span> : null}
                  <span className="flex-1"><b>{a.code}</b> {a.name} · {a.warehouse_code} · {a.kind === "rh" ? "RH" : "temp"} {fmtT(a.min_value, a.kind === "rh" ? "%" : "°C")} to {fmtT(a.max_value, a.kind === "rh" ? "%" : "°C")}
                    <span className="block text-sm text-ink-3">from {a.started_at}{a.ended_at ? ` to ${a.ended_at}` : " (still going)"} · {a.source === "manual" ? "daily log" : `${a.minutes} min`}</span></span>
                  <span className="text-sm font-semibold">{a.status === "Open" ? "Ops to acknowledge" : a.status === "Acknowledged" ? "QA to review" : a.status} →</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Monitoring points" pad={false}>
        {points.length === 0 ? <div className="p-4"><Empty>No monitoring points yet. An admin adds them in Settings (node ID as in the monitoring system).</Empty></div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-left text-ink-3"><tr><th className="p-2">Node</th><th className="p-2">Name / area</th><th className="p-2">Monitors</th><th className="p-2">Last reading</th><th className="p-2">Status</th></tr></thead>
              <tbody>
                {points.map((p) => {
                  const r = latest.get(p.id);
                  const band = r ? dayBand(p.profile, r.temp, r.temp, r.rh, !!p.rh) : null;
                  return (
                    <tr key={p.id} className="border-t border-line">
                      <td className="p-2 font-mono font-semibold">{p.code}</td>
                      <td className="p-2">{p.name}<span className="block text-ink-3">{p.warehouse_code}{p.area ? ` · ${p.area}` : ""}</span></td>
                      <td className="p-2">{PROFILES[p.profile].label}</td>
                      <td className="p-2">{r ? <>{fmtT(r.temp)}{p.rh && r.rh != null ? ` · ${fmtT(r.rh, "% RH")}` : ""}<span className="block text-ink-3">{r.reading_at}</span></> : "—"}</td>
                      <td className="p-2">{band ? <BandBadge band={band} /> : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {ops && points.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Import readings from the monitoring system">
            <form action={importReadings} className="space-y-3">
              <p className="text-sm text-ink-2">CSV export with columns for node, date/time, temperature and (optional) humidity. Alarms and excursions are found automatically.</p>
              <input type="file" name="file" required accept=".csv,text/csv,text/plain" className="min-h-12 w-full rounded-xl border border-line bg-surface p-2" />
              <Field label="Node (only if the file has no node column)"><Select name="point_id" options={pointOpts} placeholder="From the file" /></Field>
              <button className={btnPrimary}>Import</button>
            </form>
          </Card>
          <Card title="Daily record when the system is down">
            <form action={addDailyLog} className="grid gap-3 sm:grid-cols-3">
              <p className="text-sm text-ink-2 sm:col-span-3">Read the calibrated logger once a day per area (SOP OPS-004 5.10.1.3). Goes on FRM/OPS/017 with your name.</p>
              <Field label="Storage area / node" className="sm:col-span-2"><Select name="point_id" options={pointOpts} required placeholder="Choose…" /></Field>
              <Field label="Date"><input type="date" name="day" defaultValue={today} max={today} required className={input} /></Field>
              <Field label="Temp min °C"><input name="tmin" inputMode="decimal" required className={input} /></Field>
              <Field label="Temp max °C"><input name="tmax" inputMode="decimal" required className={input} /></Field>
              <Field label="Temp average °C"><input name="tavg" inputMode="decimal" className={input} /></Field>
              <Field label="RH min %"><input name="rhmin" inputMode="decimal" className={input} /></Field>
              <Field label="RH max %"><input name="rhmax" inputMode="decimal" className={input} /></Field>
              <Field label="RH average %"><input name="rhavg" inputMode="decimal" className={input} /></Field>
              <Field label="Remarks" className="sm:col-span-3"><input name="remarks" className={input} placeholder="Logger ID, reason the system is down…" /></Field>
              <div className="sm:col-span-3"><button className={btnPrimary}>Record</button></div>
            </form>
          </Card>
        </div>
      )}

      <Card title="Temperature Monitoring Record (FRM/OPS/017)"
        actions={<Link href={`/print/temperature?wh=${wh}&month=${month}`} target="_blank" className="font-semibold text-accent">Print / PDF</Link>}>
        <form className="mb-3 flex flex-wrap items-end gap-2">
          <Field label="Warehouse"><Select name="wh" options={warehouses.map((w) => ({ v: w.id, l: w.code }))} value={wh} /></Field>
          <Field label="Month"><input type="month" name="month" defaultValue={month} className={input} /></Field>
          <button className={btnSecondary}>Show</button>
        </form>
        {days.length === 0 ? <Empty>No daily rows for {month}.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-left text-ink-3">
                <tr><th className="p-2">Date</th><th className="p-2">Area</th><th className="p-2">Node</th><th className="p-2 text-right">T min</th><th className="p-2 text-right">T max</th><th className="p-2 text-right">T avg</th><th className="p-2 text-right">RH min</th><th className="p-2 text-right">RH max</th><th className="p-2 text-right">RH avg</th><th className="p-2">By</th><th className="p-2">Status</th><th className="p-2">Remarks</th></tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr key={`${d.day}${d.code}`} className="border-t border-line">
                    <td className="p-2 whitespace-nowrap">{d.day}</td><td className="p-2">{d.area ?? d.name}</td><td className="p-2 font-mono">{d.code}</td>
                    <td className="p-2 text-right">{d.tmin ?? "—"}</td><td className="p-2 text-right">{d.tmax ?? "—"}</td><td className="p-2 text-right">{d.tavg ?? "—"}</td>
                    <td className="p-2 text-right">{d.rhmin ?? "—"}</td><td className="p-2 text-right">{d.rhmax ?? "—"}</td><td className="p-2 text-right">{d.rhavg ?? "—"}</td>
                    <td className="p-2">{d.source === "manual" ? userName(d.performed_by) : "System"}</td>
                    <td className="p-2"><BandBadge band={dayBand(d.profile, d.tmin, d.tmax, d.rhmax, !!d.rh)} /></td>
                    <td className="p-2">{d.remarks ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-line p-3">
            <p className="font-semibold">Reviewed by Operation Manager</p>
            {review?.om_by ? <p className="text-good">✓ {userName(review.om_by)}, {review.om_at} UTC</p> : ops && month <= lastMonth ? (
              <form action={signMonthlyReview} className="mt-2 space-y-2">
                <input type="hidden" name="role" value="om" /><input type="hidden" name="warehouse_id" value={wh} /><input type="hidden" name="month" value={month} />
                <ESign meaning={MEANINGS.temp_review_om} name={user.name} />
                <button className={btnPrimary}>Sign month review</button>
              </form>
            ) : <p className="text-ink-3">{month > lastMonth ? "After the month ends." : "—"}</p>}
          </div>
          <div className="rounded-xl border border-line p-3">
            <p className="font-semibold">Reviewed and approved by QA</p>
            {review?.qa_by ? <p className="text-good">✓ {userName(review.qa_by)}, {review.qa_at} UTC</p> : review?.om_by && can(user, "erp.qa") ? (
              <form action={signMonthlyReview} className="mt-2 space-y-2">
                <input type="hidden" name="role" value="qa" /><input type="hidden" name="warehouse_id" value={wh} /><input type="hidden" name="month" value={month} />
                <ESign meaning={MEANINGS.temp_review_qa} name={user.name} />
                <button className={btnPrimary}>Approve</button>
              </form>
            ) : <p className="text-ink-3">After the Operation Manager.</p>}
          </div>
        </div>
      </Card>
    </div>
  );
}
