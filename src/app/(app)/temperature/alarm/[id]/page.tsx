import { notFound } from "next/navigation";
import { requirePerm, can } from "@/lib/auth/dal";
import { all, get } from "@/lib/db";
import { userName } from "@/lib/crm";
import { MEANINGS } from "@/lib/esign";
import { getSignatures } from "@/lib/inventory/receipts";
import { PROFILES, fmtT, getPoint, heldBy, stockInArea, tempBand, rhBand, type Alarm, type Band } from "@/lib/temperature";
import { ackAlarm, areaHold } from "@/lib/actions/temperature";
import { BandBadge } from "@/components/band-badge";
import { PrintNow } from "@/components/print-now";
import { Card, ESign, Empty, Field, Flash, PageHeader, StatusBadge, btnDanger, btnPrimary, btnSecondary, fmtQty, input, type SP } from "@/components/ui";

export const metadata = { title: "Temperature alarm" };

export default async function AlarmPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const sp = await searchParams;
  const a = get<Alarm>("SELECT * FROM erp_temp_alarms WHERE id = ?", id);
  if (!a) notFound();
  const pt = getPoint(a.point_id)!;
  const prof = PROFILES[pt.profile];
  const unit = a.kind === "rh" ? "% RH" : "°C";
  const readings = all<{ reading_at: string; temp: number | null; rh: number | null }>(
    `SELECT reading_at, temp, rh FROM erp_temp_readings WHERE point_id = ? AND reading_at BETWEEN datetime(?, '-1 hour') AND datetime(COALESCE(?, datetime('now')), '+1 hour')
      ORDER BY reading_at LIMIT 300`, a.point_id, a.started_at, a.ended_at);
  const ops = can(user, "erp.facility") || can(user, "erp.store") || can(user, "erp.qa");
  const qa = can(user, "erp.qa");
  const inArea = stockInArea(pt, ["Released"]);
  const held = heldBy(id);
  const sigs = getSignatures("erp_temp_alarms", id);

  return (
    <div>
      <PageHeader title={`${a.level} alarm · ${pt.code}`} back={{ href: "/temperature", label: "Temperature" }}
        sub={<>{pt.name} · {pt.warehouse_code} · {prof.label} · <StatusBadge status={a.status} /></>}
        actions={<PrintNow className={btnSecondary} />} />
      <Flash sp={sp} />

      <Card title="What happened">
        <div className="flex flex-wrap items-center gap-3 text-lg">
          <BandBadge band={a.level as Band} />
          {a.excursion ? <span className="rounded-full bg-danger px-3 py-1 text-sm font-bold text-white">EXCURSION: deviation required (Annexure 2)</span> : <span className="text-ink-2">Annexure 2 deviation limit not crossed.</span>}
        </div>
        <dl className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div><dt className="text-sm text-ink-3">{a.kind === "rh" ? "Humidity" : "Temperature"}</dt><dd className="font-semibold">{fmtT(a.min_value, unit)} to {fmtT(a.max_value, unit)}</dd></div>
          <div><dt className="text-sm text-ink-3">From</dt><dd className="font-semibold">{a.started_at}</dd></div>
          <div><dt className="text-sm text-ink-3">To</dt><dd className="font-semibold">{a.ended_at ?? "still going"}</dd></div>
          <div><dt className="text-sm text-ink-3">Source</dt><dd className="font-semibold">{a.source === "manual" ? "Daily log (system down): duration unknown" : `Monitoring system, ${a.minutes} min`}</dd></div>
        </dl>
        {a.kind === "temp" && (
          <p className="mt-3 text-sm text-ink-2">Limits for this area: Healthy {prof.healthy[0]} to {prof.healthy[1]} °C · Alert up to {prof.alert[0]} / {prof.alert[1]} °C · Action beyond.
            Deviation: outside {prof.dev15[0]} to {prof.dev15[1]} °C for 15 min or more, or {pt.profile === "ambient" ? "below 11.5 or 27.4 °C and above" : pt.profile === "freezer" ? "−9.5 °C or warmer" : `below ${prof.devNow[0]} or above ${prof.devNow[1]} °C`} at any time.</p>
        )}
      </Card>

      {readings.length > 0 && (
        <Card title={`Readings (${readings.length})`}>
          <details>
            <summary className="cursor-pointer font-medium text-accent">Show readings around the alarm</summary>
            <div className="mt-2 max-h-80 overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-ink-3"><tr><th className="p-1">Time</th><th className="p-1 text-right">Temp</th>{pt.rh ? <th className="p-1 text-right">RH</th> : null}<th className="p-1">Status</th></tr></thead>
                <tbody>
                  {readings.map((r) => {
                    const b: Band = a.kind === "rh" ? (r.rh != null ? rhBand(r.rh) : "Healthy") : r.temp != null ? tempBand(pt.profile, r.temp) : "Healthy";
                    return <tr key={r.reading_at} className="border-t border-line"><td className="p-1">{r.reading_at}</td><td className="p-1 text-right">{fmtT(r.temp)}</td>{pt.rh ? <td className="p-1 text-right">{fmtT(r.rh, "%")}</td> : null}<td className="p-1"><BandBadge band={b} /></td></tr>;
                  })}
                </tbody>
              </table>
            </div>
          </details>
        </Card>
      )}

      <Card title="1. Operations: acknowledge and review">
        {a.ops_by ? <p><span className="text-good">✓</span> {userName(a.ops_by)}, {a.ops_at} UTC: {a.ops_note}</p> : ops ? (
          <form action={ackAlarm} className="space-y-3">
            <input type="hidden" name="id" value={id} /><input type="hidden" name="role" value="ops" />
            <Field label="Review" hint="Cause (door open, defrost, power…), what was checked, impact on the stock"><textarea name="note" required rows={3} className={`${input} py-2`} /></Field>
            <ESign meaning={MEANINGS.temp_ack_ops} name={user.name} />
            <button className={btnPrimary}>Acknowledge</button>
          </form>
        ) : <Empty>Waiting for Operations.</Empty>}
      </Card>

      <Card title="2. QA: review and approve">
        {a.qa_by ? (
          <p><span className="text-good">✓</span> {userName(a.qa_by)}, {a.qa_at} UTC{a.deviation_no ? <> · deviation <b>{a.deviation_no}</b></> : " · no deviation"}: {a.qa_note}</p>
        ) : !a.ops_by ? <Empty>After Operations.</Empty> : qa && a.ops_by !== user.id ? (
          <form action={ackAlarm} className="space-y-3">
            <input type="hidden" name="id" value={id} /><input type="hidden" name="role" value="qa" />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Deviation number (FRM/QAS/014)" hint={a.excursion ? "Required: the Annexure 2 limit was crossed" : "If you raise one"}><input name="deviation_no" className={input} /></Field>
              {a.excursion ? <label className="flex items-center gap-2 self-end pb-3"><input type="checkbox" name="no_deviation" className="size-5" /> No deviation needed (explain in the review)</label> : null}
            </div>
            <Field label="QA review" hint="Impact assessment, customer informed (QTA), decision on the stock"><textarea name="note" required rows={3} className={`${input} py-2`} /></Field>
            <ESign meaning={MEANINGS.temp_ack_qa} name={user.name} />
            <button className={btnPrimary}>Sign QA review</button>
          </form>
        ) : <Empty>{qa ? "Another QA person must review (you acknowledged it)." : "Waiting for QA."}</Empty>}
      </Card>

      <Card title="Stock in this area">
        {held.length > 0 && (
          <div className="mb-4">
            <p className="mb-2 font-semibold text-warn">On hold because of this alarm ({held.length})</p>
            <StockList rows={held} />
            {qa && (
              <form action={areaHold} className="mt-3 space-y-2">
                <input type="hidden" name="id" value={id} /><input type="hidden" name="action" value="release" />
                <Field label="Reason for release" hint="Impact assessment: product stable per stability data / customer agreement"><input name="reason" required className={input} /></Field>
                <ESign meaning={MEANINGS.temp_release} name={user.name} />
                <button className={btnPrimary}>Release all back to store</button>
                <p className="text-sm text-ink-3">To reject some packs instead, open them in Stock and choose Reject.</p>
              </form>
            )}
          </div>
        )}
        {!a.hold_applied ? (
          <>
            <p className="mb-2 text-ink-2">{inArea.length} released stock row(s) in {pt.warehouse_code}, {prof.zones.join(" / ")}.</p>
            {inArea.length > 0 && <StockList rows={inArea} />}
            {qa && inArea.length > 0 && (
              <form action={areaHold} className="mt-3 space-y-2">
                <input type="hidden" name="id" value={id} /><input type="hidden" name="action" value="hold" />
                <Field label="Reason"><input name="reason" required className={input} defaultValue={a.excursion ? "Temperature excursion: hold pending impact assessment" : ""} /></Field>
                <ESign meaning={MEANINGS.temp_hold} name={user.name} />
                <button className={btnDanger}>Put all on hold</button>
                <p className="text-sm text-ink-3">The stock stays in place; it can&apos;t be picked or shipped until QA releases it.</p>
              </form>
            )}
          </>
        ) : held.length === 0 ? <p className="text-ink-2">The hold has been released.</p> : null}
      </Card>

      {sigs.length > 0 && (
        <Card title="Signatures">
          <ul className="space-y-1 text-sm">{sigs.map((s, i) => <li key={i}><b>{s.meaning}</b>: {s.user_name}, {s.signed_at} UTC{s.note ? ` — ${s.note}` : ""}</li>)}</ul>
        </Card>
      )}
    </div>
  );
}

function StockList({ rows }: { rows: { id: string; product: string; lot: string | null; location: string; status: string; qty: number }[] }) {
  return (
    <ul className="divide-y divide-line rounded-xl border border-line text-sm">
      {rows.slice(0, 50).map((s) => (
        <li key={s.id} className="flex gap-3 px-3 py-2"><a href={`/stock/${s.id}`} className="flex-1 text-accent">{s.product}{s.lot ? ` · lot ${s.lot}` : ""}</a><span className="font-mono">{s.location}</span><span>{fmtQty(s.qty)}</span><StatusBadge status={s.status} /></li>
      ))}
    </ul>
  );
}
