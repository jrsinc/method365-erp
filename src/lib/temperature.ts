// Temperature and humidity monitoring (SOP OPS-004 5.10, Annexures 1 and 2; form FRM/OPS/017).
import "server-only";
import { all, get, newId, run } from "./db";
import { ZONES } from "./inventory/constants";

type Range = readonly [number, number];

/**
 * Monitoring profiles, from SOP OPS-004 Annexure 1 (alarm bands) and Annexure 2 (when a deviation is required).
 * healthy: inside is Healthy. alert: inside (but outside healthy) is Alert; outside is Action.
 * dev15: outside for 15 minutes or more → deviation. devNow: outside at any moment → deviation at once.
 */
export const PROFILES = {
  ambient: {
    label: "Warehouse / secondary packing (15–25 °C)", zones: [ZONES[0], ZONES[1]] as string[],
    healthy: [16, 24] as Range, alert: [15, 25] as Range, dev15: [14.5, 25.4] as Range, devNow: [11.5, 27.4] as Range, rh: true,
  },
  coldroom: {
    label: "Walk-in cold room (2–8 °C)", zones: [ZONES[3]] as string[],
    healthy: [3, 7] as Range, alert: [2, 8] as Range, dev15: [1.5, 8.4] as Range, devNow: [0.5, 11.4] as Range, rh: false,
  },
  fridge: {
    label: "Refrigerator (2–8 °C)", zones: [ZONES[3]] as string[],
    healthy: [3, 7] as Range, alert: [2, 8] as Range, dev15: [1.5, 8.4] as Range, devNow: [0.5, 11.4] as Range, rh: false,
  },
  freezer: {
    // Annexure 2 prints "≥ 9.5" for the immediate freezer limit; read as ≥ −9.5 °C (reported to QA as a typo).
    label: "Freezer (−25 to −15 °C)", zones: [ZONES[4]] as string[],
    healthy: [-23, -17] as Range, alert: [-25, -15] as Range, dev15: [-25, -15] as Range, devNow: [-Infinity, -9.5] as Range, rh: false,
  },
} as const;
export type ProfileKey = keyof typeof PROFILES;
export const PROFILE_KEYS = Object.keys(PROFILES) as ProfileKey[];

/** Warehouse RH (Annexure 1): Healthy below 60 %, Alert 60–65 %, Action above 65 %. No deviation rule for RH. */
const RH = { healthy: 60, alert: 65 };

export type Band = "Healthy" | "Alert" | "Action";
export const BAND_CSS: Record<Band, string> = {
  Healthy: "bg-good-soft text-good", Alert: "bg-warn-soft text-warn", Action: "bg-danger-soft text-danger",
};

export function tempBand(p: ProfileKey, t: number): Band {
  const f = PROFILES[p];
  if (t >= f.healthy[0] && t <= f.healthy[1]) return "Healthy";
  if (t >= f.alert[0] && t <= f.alert[1]) return "Alert";
  return "Action";
}
export const rhBand = (rh: number): Band => (rh < RH.healthy ? "Healthy" : rh <= RH.alert ? "Alert" : "Action");
const worse = (a: Band, b: Band): Band => (a === "Action" || b === "Action" ? "Action" : a === "Alert" || b === "Alert" ? "Alert" : "Healthy");
const out = (r: Range, t: number) => t < r[0] || t > r[1];
/** Annexure 2 immediate limit. Ambient high is "≥ 27.4". */
const outNow = (p: ProfileKey, t: number) => (p === "ambient" ? t < 11.5 || t >= 27.4 : out(PROFILES[p].devNow, t));

export type Point = {
  id: string; code: string; name: string; warehouse_id: string; warehouse_code: string; area: string | null;
  profile: ProfileKey; rh: number; active: number;
};

export const listPoints = (activeOnly = true) =>
  all<Point>(
    `SELECT p.*, w.code AS warehouse_code FROM erp_temp_points p JOIN erp_warehouses w ON w.id = p.warehouse_id
      ${activeOnly ? "WHERE p.active = 1" : ""} ORDER BY w.code, p.code`);
export const getPoint = (id: string) =>
  get<Point>("SELECT p.*, w.code AS warehouse_code FROM erp_temp_points p JOIN erp_warehouses w ON w.id = p.warehouse_id WHERE p.id = ?", id) ?? null;

// ---------- Import ----------

export type Reading = { node: string; at: string; temp: number | null; rh: number | null };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Parses the usual date-time forms of monitoring exports into "YYYY-MM-DD HH:MM:SS" (site time, as exported). */
export function parseWhen(s: string): string | null {
  const t = s.trim().replace(/\s+/g, " ").replace(/^"|"$/g, "");
  let m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(t);
  let y: number, mo: number, d: number, h: number, mi: number, se: number;
  if (m) [y, mo, d, h, mi, se] = [+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] ?? 0)];
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4}) (\d{1,2}):(\d{2})(?::(\d{2}))?(?: ?([AP]M))?$/i.exec(t))) {
    [mo, d, y, h, mi, se] = [+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] ?? 0)];
    if (y < 100) y += 2000;
    if (m[7]) h = (h % 12) + (/p/i.test(m[7]) ? 12 : 0);
  } else if ((m = /^(\d{1,2})[- ]([A-Za-z]{3})[- ](\d{4}) (\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t))) {
    mo = MONTHS.indexOf(m[2].toLowerCase()) + 1;
    [d, y, h, mi, se] = [+m[1], +m[3], +m[4], +m[5], +(m[6] ?? 0)];
  } else return null;
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h < 24 && mi < 60 && se < 60)) return null;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${y}-${p(mo)}-${p(d)} ${p(h)}:${p(mi)}:${p(se)}`;
}

function splitCsv(line: string, sep: string) {
  const cells: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (c === sep && !q) { cells.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * Reads a CSV export from the monitoring system. Columns are found by their header: node / sensor / device / probe
 * (or one node for the whole file), date and time (together or apart), temperature, humidity / RH.
 */
export function parseReadingsCsv(text: string, fallbackNode: string | null): { rows: Reading[]; problems: string[] } {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const problems: string[] = [];
  if (lines.length < 2) return { rows: [], problems: ["The file has no data rows."] };
  const sep = [",", ";", "\t"].sort((a, b) => lines[0].split(b).length - lines[0].split(a).length)[0];
  const head = splitCsv(lines[0], sep).map((h) => h.toLowerCase());
  const find = (re: RegExp) => head.findIndex((h) => re.test(h));
  const iNode = find(/node|sensor|device|probe|channel|logger|serial|equipment/);
  const iWhen = find(/date.?time|timestamp|^time ?stamp|recorded|^datetime/);
  const iDate = iWhen < 0 ? find(/date/) : -1;
  const iTime = iWhen < 0 ? find(/^time|time$/) : -1;
  const iTemp = find(/temp|°c|deg/);
  const iRh = find(/humid|rh|%/);
  if ((iWhen < 0 && iDate < 0) || (iTemp < 0 && iRh < 0)) {
    return { rows: [], problems: ["Couldn't find the date/time and temperature columns. The first row must be the column names (e.g. Node, Timestamp, Temperature, Humidity)."] };
  }
  if (iNode < 0 && !fallbackNode) return { rows: [], problems: ["The file has no node / sensor column: choose the monitoring point it belongs to."] };
  const rows: Reading[] = [];
  const numOf = (v: string | undefined) => {
    if (v == null || v === "") return null;
    const n = Number(v.replace(",", ".").replace(/[^\d.+-]/g, ""));
    return Number.isFinite(n) ? n : null;
  };
  lines.slice(1).forEach((l, k) => {
    const c = splitCsv(l, sep);
    const at = parseWhen(iWhen >= 0 ? c[iWhen] ?? "" : `${c[iDate] ?? ""} ${iTime >= 0 ? c[iTime] ?? "" : "00:00"}`);
    const temp = iTemp >= 0 ? numOf(c[iTemp]) : null;
    const rh = iRh >= 0 ? numOf(c[iRh]) : null;
    const node = (iNode >= 0 ? c[iNode] : fallbackNode) ?? "";
    if (!at || (temp == null && rh == null) || !node) { if (problems.length < 5) problems.push(`Row ${k + 2} skipped (date, value or node missing).`); return; }
    rows.push({ node: node.trim(), at, temp, rh });
  });
  return { rows, problems };
}

// ---------- Alarms ----------

export type Alarm = {
  id: string; point_id: string; kind: "temp" | "rh"; started_at: string; ended_at: string | null; level: Band;
  min_value: number | null; max_value: number | null; minutes: number; excursion: number; source: string;
  ops_by: string | null; ops_at: string | null; ops_note: string | null; qa_by: string | null; qa_at: string | null; qa_note: string | null;
  deviation_no: string | null; hold_applied: number; hold_released: number; held_ids: string | null; status: string;
};

const minutesBetween = (a: string, b: string) => Math.round((Date.parse(b.replace(" ", "T") + "Z") - Date.parse(a.replace(" ", "T") + "Z")) / 60000);

/**
 * Re-reads a point's readings from `from` onwards and keeps one alarm per run of non-Healthy readings (temperature
 * and RH separately). A run that reaches the newest reading stays open. Acknowledgements are kept.
 * Returns the alarms that are new or became worse (to notify people).
 */
export function recomputeAlarms(pointId: string, from: string): Alarm[] {
  const pt = getPoint(pointId);
  if (!pt) return [];
  const since = get<{ s: string }>("SELECT datetime(?, '-1 day') s", from)!.s;
  const rs = all<{ at: string; temp: number | null; rh: number | null }>(
    "SELECT reading_at AS at, temp, rh FROM erp_temp_readings WHERE point_id = ? AND reading_at >= ? ORDER BY reading_at", pointId, since);
  const changed: Alarm[] = [];
  for (const kind of ["temp", "rh"] as const) {
    if (kind === "rh" && !pt.rh) continue;
    const vals = rs.filter((r) => r[kind] != null).map((r) => ({ at: r.at, v: r[kind] as number }));
    let seq: typeof vals = [];
    const flush = (open: boolean) => {
      if (!seq.length) return;
      const bands = seq.map((r) => (kind === "temp" ? tempBand(pt.profile, r.v) : rhBand(r.v)));
      const level = bands.reduce(worse, "Healthy" as Band);
      let excursion = 0;
      if (kind === "temp") {
        if (seq.some((r) => outNow(pt.profile, r.v))) excursion = 1;
        // Longest stretch outside the 15-minute limit within the run.
        let start: string | null = null;
        for (const r of seq) {
          if (out(PROFILES[pt.profile].dev15, r.v)) { start ??= r.at; if (minutesBetween(start, r.at) >= 15) excursion = 1; } else start = null;
        }
      }
      const startedAt = seq[0].at;
      const endedAt = open ? null : seq[seq.length - 1].at;
      const minV = Math.min(...seq.map((r) => r.v)), maxV = Math.max(...seq.map((r) => r.v));
      const minutes = minutesBetween(startedAt, seq[seq.length - 1].at);
      const prev = get<Alarm>("SELECT * FROM erp_temp_alarms WHERE point_id = ? AND kind = ? AND started_at = ?", pointId, kind, startedAt);
      if (prev) {
        const worseNow = (level === "Action" && prev.level !== "Action") || (excursion && !prev.excursion);
        run(`UPDATE erp_temp_alarms SET ended_at = ?, level = ?, min_value = ?, max_value = ?, minutes = ?, excursion = MAX(excursion, ?) WHERE id = ?`,
          endedAt, worse(level, prev.level), minV, maxV, minutes, excursion, prev.id);
        if (worseNow) changed.push(get<Alarm>("SELECT * FROM erp_temp_alarms WHERE id = ?", prev.id)!);
      } else {
        const id = newId();
        run(`INSERT INTO erp_temp_alarms(id, point_id, kind, started_at, ended_at, level, min_value, max_value, minutes, excursion, source, status)
              VALUES (?,?,?,?,?,?,?,?,?,?,'system','Open')`, id, pointId, kind, startedAt, endedAt, level, minV, maxV, minutes, excursion);
        changed.push(get<Alarm>("SELECT * FROM erp_temp_alarms WHERE id = ?", id)!);
      }
      seq = [];
    };
    for (const r of vals) {
      const b = kind === "temp" ? tempBand(pt.profile, r.v) : rhBand(r.v);
      if (b === "Healthy") flush(false);
      else seq.push(r);
    }
    flush(true);
  }
  return changed;
}

/** Daily min / max / average per point (FRM/OPS/017 rows) from the system readings; manual rows are never replaced. */
export function rollupDays(pointId: string, from: string, to: string) {
  const days = all<{ day: string; tmin: number | null; tmax: number | null; tavg: number | null; rmin: number | null; rmax: number | null; ravg: number | null }>(
    `SELECT date(reading_at) AS day, MIN(temp) tmin, MAX(temp) tmax, ROUND(AVG(temp), 1) tavg, MIN(rh) rmin, MAX(rh) rmax, ROUND(AVG(rh), 1) ravg
       FROM erp_temp_readings WHERE point_id = ? AND date(reading_at) BETWEEN date(?) AND date(?) GROUP BY date(reading_at)`, pointId, from, to);
  for (const d of days) {
    run(`INSERT INTO erp_temp_daily(id, point_id, day, tmin, tmax, tavg, rhmin, rhmax, rhavg, source) VALUES (?,?,?,?,?,?,?,?,?,'system')
         ON CONFLICT(point_id, day) DO UPDATE SET tmin = excluded.tmin, tmax = excluded.tmax, tavg = excluded.tavg,
           rhmin = excluded.rhmin, rhmax = excluded.rhmax, rhavg = excluded.rhavg WHERE erp_temp_daily.source = 'system'`,
      newId(), pointId, d.day, d.tmin, d.tmax, d.tavg, d.rmin, d.rmax, d.ravg);
  }
}

/** Band of a daily row (worst of min and max), for the log and the manual entry check. */
export function dayBand(p: ProfileKey, tmin: number | null, tmax: number | null, rmax: number | null, rh: boolean): Band {
  let b: Band = "Healthy";
  if (tmin != null) b = worse(b, tempBand(p, tmin));
  if (tmax != null) b = worse(b, tempBand(p, tmax));
  if (rh && rmax != null) b = worse(b, rhBand(rmax));
  return b;
}

/** For a manual daily row: is the deviation limit crossed? (The duration isn't known from a daily log, so QA decides.) */
export const dayExcursion = (p: ProfileKey, tmin: number | null, tmax: number | null) =>
  [tmin, tmax].some((t) => t != null && (out(PROFILES[p].dev15, t) || outNow(p, t)));

/** Stock in the area a point monitors: same warehouse, zones of the profile. */
export function stockInArea(pt: Point, statuses: string[]) {
  const zones = PROFILES[pt.profile].zones;
  return all<{ id: string; product: string; lot: string | null; location: string; status: string; qty: number }>(
    `SELECT s.id, p.name AS product, lt.lot, l.code AS location, s.status, s.qty FROM erp_stock s
       JOIN erp_locations l ON l.id = s.location_id JOIN products p ON p.id = s.product_id LEFT JOIN erp_lots lt ON lt.id = s.lot_id
      WHERE l.warehouse_id = ? AND l.zone IN (${zones.map(() => "?").join(",")}) AND s.status IN (${statuses.map(() => "?").join(",")}) AND s.qty > 0
      ORDER BY l.code, p.name`, pt.warehouse_id, ...zones, ...statuses);
}

export const fmtT = (v: number | null | undefined, unit = "°C") => (v == null ? "—" : `${v.toFixed(1)} ${unit}`);

/** Stock rows an alarm put on hold that are still on hold. */
export function heldBy(alarmId: string) {
  const ids = JSON.parse(get<{ held_ids: string | null }>("SELECT held_ids FROM erp_temp_alarms WHERE id = ?", alarmId)?.held_ids ?? "[]") as string[];
  if (!ids.length) return [];
  return all<{ id: string; product: string; lot: string | null; location: string; status: string; qty: number }>(
    `SELECT s.id, p.name AS product, lt.lot, l.code AS location, s.status, s.qty FROM erp_stock s
       JOIN products p ON p.id = s.product_id LEFT JOIN erp_lots lt ON lt.id = s.lot_id JOIN erp_locations l ON l.id = s.location_id
      WHERE s.status = 'Hold' AND s.id IN (${ids.map(() => "?").join(",")}) ORDER BY l.code`, ...ids);
}
