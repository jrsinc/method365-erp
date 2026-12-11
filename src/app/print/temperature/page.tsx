import { requirePerm } from "@/lib/auth/dal";
import { all, get } from "@/lib/db";
import { userName } from "@/lib/crm";
import { FORMS } from "@/lib/forms";
import { barcodeSvg } from "@/lib/barcode";
import { erpUrl } from "@/lib/auth/config";
import { audit } from "@/lib/audit";
import { PrintButton } from "../print-button";
import { FormHeader, PageFooter, dmy } from "../form-header";

export const metadata = { title: "Temperature Monitoring Record" };

type Row = { day: string; area: string | null; name: string; code: string; tmin: number | null; tmax: number | null; tavg: number | null; rhmin: number | null; rhmax: number | null; rhavg: number | null; source: string; performed_by: string | null; performed_at: string | null; remarks: string | null };
const v = (n: number | null) => (n == null ? "" : n.toFixed(1));

/** JRS/FRM/OPS/017 v4.0: monthly record (system and outage rows) with the review block, or a blank outage sheet. */
export default async function PrintTemperature({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePerm("erp.view");
  const sp = await searchParams;
  const f = FORMS["FRM/OPS/017"];
  const blank = sp.blank === "1";
  const wh = get<{ id: string; code: string; name: string }>("SELECT id, code, name FROM erp_warehouses WHERE id = ?", sp.wh ?? "");
  const month = /^\d{4}-\d{2}$/.test(sp.month ?? "") ? sp.month! : new Date().toISOString().slice(0, 7);
  const rows = blank || !wh ? [] : all<Row>(
    `SELECT d.day, p.area, p.name, p.code, d.tmin, d.tmax, d.tavg, d.rhmin, d.rhmax, d.rhavg, d.source, d.performed_by, d.performed_at, d.remarks
       FROM erp_temp_daily d JOIN erp_temp_points p ON p.id = d.point_id WHERE p.warehouse_id = ? AND substr(d.day, 1, 7) = ? ORDER BY d.day, p.code`, wh.id, month);
  const review = wh ? get<{ om_by: string | null; om_at: string | null; qa_by: string | null; qa_at: string | null }>(
    "SELECT om_by, om_at, qa_by, qa_at FROM erp_temp_reviews WHERE warehouse_id = ? AND month = ?", wh.id, month) : null;
  const record = blank ? "Blank sheet" : `${wh?.code ?? ""} ${month}`;
  const qr = barcodeSvg("qrcode", `${erpUrl()}/temperature?wh=${wh?.id ?? ""}&month=${month}`, { scale: 2 });
  await audit(user, "erp.print", "erp_temp_daily", wh?.id ?? null, { form: f.number, month: blank ? null : month, blank });
  const lines: (Row | null)[] = blank ? Array(5).fill(null) : rows.length ? rows : Array(5).fill(null);

  return (
    <>
      <PageFooter f={f} record={record} />
      <PrintButton />
      <div className="sheet landscape-page text-[8.5pt]">
        <FormHeader f={f} qr={qr} record={record} />
        {!blank && <p className="mb-1"><b>Warehouse:</b> {wh ? `${wh.code} · ${wh.name}` : "—"} &nbsp; <b>Month:</b> {month} &nbsp; Rows from the monitoring system are marked “System”; rows recorded during an outage show who recorded them and when (signed-in user).</p>}
        <table className="form">
          <thead>
            <tr>
              <th rowSpan={2}>DATE (DD-MMM-YYYY)</th><th rowSpan={2}>STORAGE AREA</th><th rowSpan={2}>EQUIPMENT ID (NODE ID)</th>
              <th colSpan={3}>TEMPERATURE (°C)</th><th colSpan={3}>HUMIDITY (RH) %</th>
              <th rowSpan={2}>PERFORMED BY (OPERATION) SIGN/DATE</th><th rowSpan={2}>REMARKS</th>
            </tr>
            <tr><th>MINIMUM</th><th>MAXIMUM</th><th>AVERAGE</th><th>MINIMUM</th><th>MAXIMUM</th><th>AVERAGE</th></tr>
          </thead>
          <tbody>
            {lines.map((r, i) => r ? (
              <tr key={i}>
                <td>{dmy(r.day)}</td><td>{r.area ?? r.name}</td><td>{r.code}</td>
                <td>{v(r.tmin)}</td><td>{v(r.tmax)}</td><td>{v(r.tavg)}</td><td>{v(r.rhmin)}</td><td>{v(r.rhmax)}</td><td>{v(r.rhavg)}</td>
                <td>{r.source === "manual" ? <>recorded by {userName(r.performed_by)}, {r.performed_at} UTC</> : "System"}</td><td>{r.remarks ?? ""}</td>
              </tr>
            ) : <tr key={i} style={{ height: "11mm" }}>{Array.from({ length: 11 }, (_, k) => <td key={k} />)}</tr>)}
          </tbody>
        </table>
        <table className="form mt-3" style={{ width: "70%" }}>
          <thead><tr><th /><th>REVIEWED BY OPERATION MANAGER</th><th>REVIEW AND APPROVED BY QA</th></tr></thead>
          <tbody>
            <tr style={{ height: "14mm" }}>
              <td className="lbl">SIGNATURE AND DATE</td>
              <td>{review?.om_by ? <>e-signed <b>{userName(review.om_by)}</b>, {review.om_at} UTC</> : null}</td>
              <td>{review?.qa_by ? <>e-signed <b>{userName(review.qa_by)}</b>, {review.qa_at} UTC</> : null}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
