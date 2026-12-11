"use server";
import { revalidatePath } from "next/cache";
import { requirePerm, requireUser, can } from "../auth/dal";
import { all, get, newId, run, tx } from "../db";
import { audit } from "../audit";
import { done, fail, num, opt, text } from "../flash";
import { sign, verifySigner } from "../esign";
import { saveFile } from "../files";
import { StockError, setStatusInPlace } from "../inventory/stock";
import { notifyPeople, setWatchers, activePeople, watchers } from "../notify";
import {
  PROFILE_KEYS, dayBand, dayExcursion, getPoint, parseReadingsCsv, recomputeAlarms, rollupDays, stockInArea,
  heldBy, type Alarm, type ProfileKey,
} from "../temperature";
import type { SessionUser } from "../auth/session";

const HOME = "/temperature";
const alarmPage = (id: string) => `/temperature/alarm/${id}`;

/** Operations work on temperature records: facility or store permission. */
async function requireOps() {
  const user = await requireUser();
  if (!can(user, "erp.facility") && !can(user, "erp.store") && !can(user, "erp.qa")) fail(HOME, "You need the Facility, Store or QA permission.");
  return user;
}

function tellAbout(user: SessionUser, alarms: Alarm[]) {
  for (const a of alarms) {
    const pt = getPoint(a.point_id);
    if (!pt) continue;
    const what = a.kind === "rh" ? "humidity" : "temperature";
    notifyPeople(watchers("temperature_notify"),
      `${a.excursion ? "EXCURSION" : `${a.level} alarm`}: ${pt.code} ${pt.name} (${pt.warehouse_code}) ${what} ${a.min_value?.toFixed(1)}–${a.max_value?.toFixed(1)} since ${a.started_at}. Acknowledge in the ERP.`,
      alarmPage(a.id), user.id);
  }
}

// ---------- Monitoring points (Settings) ----------

export async function savePoint(fd: FormData) {
  const user = await requirePerm("erp.settings");
  const back = "/settings";
  const id = text(fd.get("id"));
  const code = text(fd.get("code"), 60).toUpperCase();
  const name = text(fd.get("name"), 120);
  const warehouseId = text(fd.get("warehouse_id"));
  const profile = text(fd.get("profile")) as ProfileKey;
  if (!code || !name) fail(back, "Give the node / equipment ID and a name.");
  if (!PROFILE_KEYS.includes(profile)) fail(back, "Choose what it monitors.");
  if (!get("SELECT 1 FROM erp_warehouses WHERE id = ?", warehouseId)) fail(back, "Choose the warehouse.");
  const dup = get<{ id: string }>("SELECT id FROM erp_temp_points WHERE code = ?", code);
  if (dup && dup.id !== id) fail(back, `Node ${code} already exists.`);
  const v = { code, name, area: opt(fd.get("area"), 120), profile, rh: fd.get("rh") === "on" ? 1 : 0, active: fd.get("active") === "off" ? 0 : 1 };
  if (id) run("UPDATE erp_temp_points SET code=?, name=?, warehouse_id=?, area=?, profile=?, rh=?, active=? WHERE id = ?", v.code, v.name, warehouseId, v.area, v.profile, v.rh, v.active, id);
  else run("INSERT INTO erp_temp_points(id, code, name, warehouse_id, area, profile, rh, created_by) VALUES (?,?,?,?,?,?,?,?)", newId(), v.code, v.name, warehouseId, v.area, v.profile, v.rh, user.id);
  await audit(user, id ? "erp.temp.point.update" : "erp.temp.point.add", "erp_temp_points", id || code, v);
  revalidatePath(back);
  done(back, `Monitoring point ${code} saved.`);
}

export async function saveTemperatureWatchers(fd: FormData) {
  const user = await requirePerm("erp.settings");
  const ok = new Set(activePeople().map((p) => p.id));
  const ids = fd.getAll("user").map(String).filter((x) => ok.has(x)).slice(0, 20);
  setWatchers("temperature_notify", ids);
  await audit(user, "erp.settings.update", "erp_settings", "temperature_notify", { users: ids.length });
  revalidatePath("/settings");
  done("/settings", "Saved: who is told about temperature alarms.");
}

// ---------- Readings ----------

/** Import a CSV export from the monitoring system: readings, daily rows (FRM/OPS/017) and alarms (Annexures 1–2). */
export async function importReadings(fd: FormData) {
  const user = await requireOps();
  const file = fd.get("file");
  if (!(file instanceof File) || !file.size) fail(HOME, "Choose the CSV file exported from the monitoring system.");
  if (file.size > 20 * 1024 * 1024) fail(HOME, "The file is larger than 20 MB: export a shorter period.");
  const fallback = text(fd.get("point_id")) ? getPoint(text(fd.get("point_id")))?.code ?? null : null;
  const { rows, problems } = parseReadingsCsv(await file.text(), fallback);
  if (!rows.length) fail(HOME, problems[0] ?? "No readings found in the file.");
  const points = new Map(all<{ id: string; code: string }>("SELECT id, code FROM erp_temp_points WHERE active = 1").map((p) => [p.code.toUpperCase(), p.id]));
  const unknown = [...new Set(rows.filter((r) => !points.has(r.node.toUpperCase())).map((r) => r.node))];
  const saved = await saveFile(file, "erp_temp_points", "import", "Temperature export", user.id);
  if (typeof saved === "string") fail(HOME, saved);
  const span = new Map<string, { from: string; to: string }>();
  let added = 0;
  tx(() => {
    for (const r of rows) {
      const pid = points.get(r.node.toUpperCase());
      if (!pid) continue;
      const ch = run(`INSERT INTO erp_temp_readings(point_id, reading_at, temp, rh, source, file_id, created_by) VALUES (?,?,?,?,'import',?,?)
                      ON CONFLICT(point_id, reading_at) DO NOTHING`, pid, r.at, r.temp, r.rh, saved.id, user.id);
      if (ch.changes) added++;
      const s = span.get(pid);
      span.set(pid, { from: !s || r.at < s.from ? r.at : s.from, to: !s || r.at > s.to ? r.at : s.to });
    }
  });
  const alarms: Alarm[] = [];
  tx(() => {
    for (const [pid, s] of span) {
      rollupDays(pid, s.from, s.to);
      alarms.push(...recomputeAlarms(pid, s.from));
    }
  });
  tellAbout(user, alarms);
  await audit(user, "erp.temp.import", "erp_temp_points", null, { file: saved.filename, sha256: saved.sha256, rows: rows.length, added, points: span.size, unknown_nodes: unknown, alarms: alarms.length });
  revalidatePath(HOME);
  const parts = [`${added} new reading(s) for ${span.size} point(s)`, alarms.length ? `${alarms.length} alarm(s) need acknowledging` : "no new alarms"];
  if (unknown.length) parts.push(`unknown node(s) skipped: ${unknown.slice(0, 5).join(", ")} (add them in Settings)`);
  if (problems.length) parts.push(problems[0]);
  done(HOME, parts.join(" · ") + ".");
}

/** Manual daily row on FRM/OPS/017 when the monitoring system is down (SOP OPS-004 5.10.1.3, calibrated loggers). */
export async function addDailyLog(fd: FormData) {
  const user = await requireOps();
  const pt = getPoint(text(fd.get("point_id")));
  if (!pt) fail(HOME, "Choose the storage area / node.");
  const day = text(fd.get("day"), 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > new Date().toISOString().slice(0, 10)) fail(HOME, "Choose the date (not in the future).");
  const n = (k: string) => (text(fd.get(k)) === "" ? null : num(fd.get(k)));
  const v = { tmin: n("tmin"), tmax: n("tmax"), tavg: n("tavg"), rhmin: n("rhmin"), rhmax: n("rhmax"), rhavg: n("rhavg") };
  if (v.tmin == null || v.tmax == null) fail(HOME, "Enter at least the minimum and maximum temperature.");
  if (Object.values(v).some((x) => x != null && !Number.isFinite(x))) fail(HOME, "Enter numbers only.");
  if (v.tmin > v.tmax || (v.tavg != null && (v.tavg < v.tmin || v.tavg > v.tmax))) fail(HOME, "Minimum ≤ average ≤ maximum.");
  const remarks = opt(fd.get("remarks"), 300);
  const exists = get<{ source: string }>("SELECT source FROM erp_temp_daily WHERE point_id = ? AND day = ?", pt.id, day);
  if (exists?.source === "manual") fail(HOME, `${pt.code} already has a manual row for ${day}.`);
  const band = dayBand(pt.profile, v.tmin, v.tmax, v.rhmax, !!pt.rh);
  let alarmId: string | null = null;
  tx(() => {
    run(`INSERT INTO erp_temp_daily(id, point_id, day, tmin, tmax, tavg, rhmin, rhmax, rhavg, source, performed_by, performed_at, remarks)
         VALUES (?,?,?,?,?,?,?,?,?,'manual',?,datetime('now'),?)
         ON CONFLICT(point_id, day) DO UPDATE SET tmin=excluded.tmin, tmax=excluded.tmax, tavg=excluded.tavg, rhmin=excluded.rhmin, rhmax=excluded.rhmax,
           rhavg=excluded.rhavg, source='manual', performed_by=excluded.performed_by, performed_at=excluded.performed_at, remarks=excluded.remarks`,
      newId(), pt.id, day, v.tmin, v.tmax, v.tavg, v.rhmin, v.rhmax, v.rhavg, user.id, remarks);
    if (band !== "Healthy") {
      alarmId = newId();
      run(`INSERT INTO erp_temp_alarms(id, point_id, kind, started_at, ended_at, level, min_value, max_value, minutes, excursion, source, status)
           VALUES (?,?,'temp',?,?,?,?,?,0,?,'manual','Open') ON CONFLICT(point_id, kind, started_at) DO NOTHING`,
        alarmId, pt.id, `${day} 00:00:00`, `${day} 23:59:59`, band, v.tmin, v.tmax, dayExcursion(pt.profile, v.tmin, v.tmax) ? 1 : 0);
    }
  });
  const a = alarmId ? get<Alarm>("SELECT * FROM erp_temp_alarms WHERE id = ?", alarmId) : null;
  if (a) tellAbout(user, [a]);
  await audit(user, "erp.temp.daily", "erp_temp_points", pt.id, { point: pt.code, day, ...v, band, remarks });
  revalidatePath(HOME);
  done(a ? alarmPage(a.id) : HOME, band === "Healthy" ? `Recorded ${pt.code} for ${day}.` : `Recorded ${pt.code} for ${day}: ${band}. Acknowledge the alarm below.`);
}

// ---------- Alarms ----------

function getAlarm(id: string) {
  const a = get<Alarm>("SELECT * FROM erp_temp_alarms WHERE id = ?", id);
  if (!a) fail(HOME, "Alarm not found.");
  return a;
}

/** SOP OPS-004 5.10.5: Operations and QA acknowledge, print and review every alert and action alarm. */
export async function ackAlarm(fd: FormData) {
  const id = text(fd.get("id"));
  const role = text(fd.get("role"));
  const user = role === "qa" ? await requirePerm("erp.qa") : await requireOps();
  const back = alarmPage(id);
  const a = getAlarm(id);
  const note = text(fd.get("note"), 1000);
  if (!note) fail(back, "Write the review: cause, impact on stock, actions.");
  if (role === "qa") {
    if (!a.ops_by) fail(back, "Operations acknowledges first.");
    if (a.ops_by === user.id) fail(back, "QA review must be done by another person than the Operations acknowledgement (four-eyes).");
    if (a.qa_by) fail(back, "QA has already reviewed this alarm.");
    const dev = opt(fd.get("deviation_no"), 40);
    const noDev = fd.get("no_deviation") === "on";
    if (a.excursion && !dev && !noDev) fail(back, "The Annexure 2 limit was crossed: enter the deviation number (FRM/QAS/014), or tick that no deviation is needed and say why.");
    if (a.hold_applied && !a.hold_released && !dev) fail(back, "Stock in this area is on hold: enter the deviation number first.");
    if (!(await verifySigner(user, fd.get("password"), "erp_temp_alarms", id))) fail(back, "Wrong password: nothing was signed.");
    const closed = !a.hold_applied || !!a.hold_released;
    tx(() => {
      run("UPDATE erp_temp_alarms SET qa_by = ?, qa_at = datetime('now'), qa_note = ?, deviation_no = ?, status = ? WHERE id = ?",
        user.id, note, dev, closed ? "Closed" : "QA reviewed", id);
      sign(user, "erp_temp_alarms", id, "temp_ack_qa", { level: a.level, excursion: a.excursion, deviation_no: dev }, note);
    });
    await audit(user, "erp.temp.alarm.qa", "erp_temp_alarms", id, { deviation_no: dev, no_deviation: noDev, closed });
    revalidatePath(back);
    done(back, closed ? "QA review signed: alarm closed." : "QA review signed. Release or reject the held stock to close it.");
  }
  if (a.ops_by) fail(back, "Operations has already acknowledged this alarm.");
  if (!(await verifySigner(user, fd.get("password"), "erp_temp_alarms", id))) fail(back, "Wrong password: nothing was signed.");
  tx(() => {
    run("UPDATE erp_temp_alarms SET ops_by = ?, ops_at = datetime('now'), ops_note = ?, status = 'Acknowledged' WHERE id = ?", user.id, note, id);
    sign(user, "erp_temp_alarms", id, "temp_ack_ops", { level: a.level, excursion: a.excursion }, note);
  });
  await audit(user, "erp.temp.alarm.ops", "erp_temp_alarms", id, { level: a.level });
  revalidatePath(back);
  done(back, "Acknowledged. QA reviews next.");
}

/** Excursion (Annexure 2): QA puts the released stock of that area on hold, or later releases it. */
export async function areaHold(fd: FormData) {
  const user = await requirePerm("erp.qa");
  const id = text(fd.get("id"));
  const back = alarmPage(id);
  const a = getAlarm(id);
  const pt = getPoint(a.point_id)!;
  const action = text(fd.get("action"));
  const reason = text(fd.get("reason"), 500);
  if (!reason) fail(back, "Give the reason (impact assessment).");
  if (action === "hold" && a.hold_applied) fail(back, "The area is already on hold for this alarm.");
  if (action === "release" && (!a.hold_applied || a.hold_released)) fail(back, "Nothing on hold for this alarm.");
  if (!(await verifySigner(user, fd.get("password"), "erp_temp_alarms", id))) fail(back, "Wrong password: nothing changed.");
  const list = action === "hold" ? stockInArea(pt, ["Released"]) : heldBy(id);
  let n = 0;
  try {
    tx(() => {
      for (const s of list) {
        setStatusInPlace(user.id, s.id, action === "hold" ? "Hold" : "Released", action === "hold" ? "temp_hold" : "temp_release",
          { ref_type: "temp_alarm", ref_id: id, reason });
        n++;
      }
      if (action === "hold") run("UPDATE erp_temp_alarms SET hold_applied = 1, held_ids = ?, status = CASE WHEN status = 'Closed' THEN 'QA reviewed' ELSE status END WHERE id = ?", JSON.stringify(list.map((x) => x.id)), id);
      else run("UPDATE erp_temp_alarms SET hold_released = 1, status = CASE WHEN qa_by IS NOT NULL THEN 'Closed' ELSE status END WHERE id = ?", id);
      sign(user, "erp_temp_alarms", id, action === "hold" ? "temp_hold" : "temp_release", { stock: list.map((s) => [s.product, s.lot, s.location, s.qty]) }, reason);
    });
  } catch (e) {
    if (e instanceof StockError) fail(back, e.message);
    throw e;
  }
  await audit(user, action === "hold" ? "erp.temp.hold" : "erp.temp.release", "erp_temp_alarms", id, { point: pt.code, stock_rows: n, reason });
  revalidatePath(back);
  done(back, action === "hold" ? `${n} stock row(s) in ${pt.code} put on hold.` : `${n} stock row(s) released. To reject some instead, use Stock → the row → Reject.`);
}

// ---------- Monthly review (FRM/OPS/017 review block) ----------

export async function signMonthlyReview(fd: FormData) {
  const role = text(fd.get("role"));
  const user = role === "qa" ? await requirePerm("erp.qa") : await requireOps();
  const wh = text(fd.get("warehouse_id"));
  const month = text(fd.get("month"), 7);
  const back = `${HOME}?wh=${wh}&month=${month}`;
  if (!/^\d{4}-\d{2}$/.test(month) || !get("SELECT 1 FROM erp_warehouses WHERE id = ?", wh)) fail(HOME, "Choose the warehouse and month.");
  if (month >= new Date().toISOString().slice(0, 7)) fail(back, "Review a month after it has ended.");
  const open = get<{ n: number }>(
    `SELECT COUNT(*) n FROM erp_temp_alarms a JOIN erp_temp_points p ON p.id = a.point_id
      WHERE p.warehouse_id = ? AND substr(a.started_at, 1, 7) = ? AND a.status <> 'Closed'`, wh, month)!.n;
  if (open) fail(back, `${open} alarm(s) in ${month} are not closed yet: acknowledge and review them first.`);
  const r = get<{ id: string; om_by: string | null; qa_by: string | null }>("SELECT id, om_by, qa_by FROM erp_temp_reviews WHERE warehouse_id = ? AND month = ?", wh, month);
  if (role === "qa") {
    if (!r?.om_by) fail(back, "The Operation Manager signs first.");
    if (r.qa_by) fail(back, "QA has already signed this month.");
    if (r.om_by === user.id) fail(back, "QA approval must be another person than the Operation Manager.");
  } else if (r?.om_by) fail(back, "The Operation Manager has already signed this month.");
  if (!(await verifySigner(user, fd.get("password"), "erp_temp_reviews", `${wh}:${month}`))) fail(back, "Wrong password: nothing was signed.");
  const rid = r?.id ?? newId();
  tx(() => {
    if (!r) run("INSERT INTO erp_temp_reviews(id, warehouse_id, month) VALUES (?,?,?)", rid, wh, month);
    if (role === "qa") run("UPDATE erp_temp_reviews SET qa_by = ?, qa_at = datetime('now') WHERE id = ?", user.id, rid);
    else run("UPDATE erp_temp_reviews SET om_by = ?, om_at = datetime('now') WHERE id = ?", user.id, rid);
    sign(user, "erp_temp_reviews", rid, role === "qa" ? "temp_review_qa" : "temp_review_om", { warehouse: wh, month });
  });
  await audit(user, "erp.temp.review", "erp_temp_reviews", rid, { month, role });
  revalidatePath(HOME);
  done(back, role === "qa" ? `QA approved the ${month} record.` : `Signed the ${month} review. QA approves next.`);
}
