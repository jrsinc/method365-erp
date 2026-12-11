import { requirePerm } from "@/lib/auth/dal";
import { userName } from "@/lib/crm";
import { FORMS } from "@/lib/forms";
import { barcodeSvg } from "@/lib/barcode";
import { erpUrl } from "@/lib/auth/config";
import { audit } from "@/lib/audit";
import { listCycles } from "@/lib/shippers";
import { PrintButton } from "../print-button";
import { FormHeader, PageFooter, dmy } from "../form-header";

export const metadata = { title: "Reusable Shipper Tracking Register" };

const yn = (v: number | null) => (v == null ? "" : v ? "YES" : "NO");
const ck = (v: number | null) => (v == null ? "" : v ? "√" : "X");
const who = (id: string | null, at: string | null) => (id ? `${userName(id)} ${at?.slice(0, 16) ?? ""}` : "");

/** JRS/FRM/OPS/050 v1.0, one row per shipper cycle, landscape. */
export default async function PrintShippers({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePerm("erp.ship");
  const sp = await searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from ?? "") ? sp.from! : `${today.slice(0, 8)}01`;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.to ?? "") ? sp.to! : today;
  const rows = listCycles(from, to);
  const f = FORMS["FRM/OPS/050"];
  const record = `${dmy(from)} to ${dmy(to)}`;
  await audit(user, "erp.print", "erp_shipper_cycles", null, { form: f.number, from, to, rows: rows.length });
  const lines = rows.length ? rows : Array(4).fill(null);
  return (
    <>
      <PageFooter f={f} record={record} />
      <PrintButton />
      <div className="sheet landscape-page text-[8pt]">
        <FormHeader f={f} qr={barcodeSvg("qrcode", `${erpUrl()}/ship/shippers`, { scale: 2 })} record={record} />
        <table className="form">
          <thead>
            <tr>
              <th rowSpan={2}>DATE (DD/MMM/YYYY)</th><th rowSpan={2}>Shipper ID</th>
              <th colSpan={3}>OUTGOING SHIPPER</th><th colSpan={6}>INCOMING SHIPPER</th>
              <th rowSpan={2}>Remarks</th><th rowSpan={2}>Performed by Operation Sign / Date</th>
            </tr>
            <tr>
              <th>*Condition while Dispatch</th><th>Shipment Ref# (SO/DO/INVOICE / if any)</th><th>Handled By Operation Sign/Date</th>
              <th>Date (DD/MMM/YYYY)</th><th>*Condition while receiving</th><th>Cleaning performed (YES/NO)</th><th>Inspection Performed (YES/NO)</th><th>Defects Observed (YES/NO)</th><th>Decision (Use / Reject)</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((c, i) => c ? (
              <tr key={c.id}>
                <td>{dmy(c.out_date)}</td><td>{c.code}</td>
                <td>{c.shipment_ref?.startsWith("Inspection") ? "" : ck(c.out_ok)}</td><td>{c.shipment_ref}</td><td>{c.shipment_ref?.startsWith("Inspection") ? "" : who(c.out_by, c.out_at)}</td>
                <td>{c.in_date ? dmy(c.in_date) : ""}</td><td>{ck(c.in_ok)}</td><td>{yn(c.cleaned)}</td><td>{yn(c.inspected)}</td><td>{yn(c.defects)}</td><td>{c.decision ?? ""}</td>
                <td>{c.remarks ?? ""}</td><td>{who(c.done_by ?? c.in_by, c.done_at ?? null)}</td>
              </tr>
            ) : <tr key={i} style={{ height: "11mm" }}>{Array.from({ length: 13 }, (_, k) => <td key={k} />)}</tr>)}
          </tbody>
        </table>
        <p className="mt-1">*Satisfactory - √ &nbsp; Unsatisfactory – X. &nbsp; Names are the signed-in users who recorded each step, with date and time (UTC).</p>
      </div>
    </>
  );
}
