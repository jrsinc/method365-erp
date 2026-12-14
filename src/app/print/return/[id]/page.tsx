import { notFound } from "next/navigation";
import { requirePerm } from "@/lib/auth/dal";
import { get } from "@/lib/db";
import { getReturn, getReturnLines, reconcile } from "@/lib/inventory/returns";
import { getSignatures } from "@/lib/inventory/receipts";
import { FORMS } from "@/lib/forms";
import { barcodeSvg } from "@/lib/barcode";
import { erpUrl } from "@/lib/auth/config";
import { audit } from "@/lib/audit";
import { PrintButton } from "../../print-button";
import { Box, FormHeader, dmy } from "../../form-header";

export const metadata = { title: "Clinical Supplies Return Form" };

const sigText = (s?: { user_name: string; signed_at: string }) => (s ? `${s.user_name} (e-signed) ${dmy(s.signed_at)} ${s.signed_at.slice(11, 16)} UTC` : "");
const YN = ({ v }: { v: number | null }) => <>Yes<Box on={v === 1} /> &nbsp; No<Box on={v === 0} /></>;
const pad = <T,>(rows: T[], n: number) => [...rows, ...Array<null>(Math.max(0, n - rows.length)).fill(null)];

/** JRS/FRM/OPS/023 v2.0 (sections 1–4) followed by JRS/FRM/OPS/020 v1.0, as printed on the controlled forms. */
export default async function PrintReturn({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const r = getReturn(id);
  if (!r) notFound();
  const lines = getReturnLines(id);
  const expected = lines.filter((l) => l.kind === "expected");
  const received = lines.filter((l) => l.kind === "received");
  const rec = reconcile(r, lines);
  const sigs = getSignatures("erp_returns", id);
  const recvSig = sigs.find((s) => s.meaning === "Reconciliation receiving done by");
  const qaSig = sigs.find((s) => s.meaning.includes("QA"));
  const arrivedBy = r.arrived_by ? get<{ name: string; email: string; job_title: string | null }>("SELECT name, email, job_title FROM users WHERE id = ?", r.arrived_by) : undefined;
  const f23 = FORMS["FRM/OPS/023"], f20 = FORMS["FRM/OPS/020"];
  const qr = barcodeSvg("qrcode", `${erpUrl()}/returns/${id}`, { scale: 2 });
  await audit(user, "erp.print", "erp_returns", id, { form: [f23.number, f20.number], number: r.number });
  const p = r.purpose;
  // FRM/OPS/020 lines: one per kit / ID where kits are known (returned 1 / reconciled 0 shows a missing kit), else per lot.
  const up = (x: string | null) => (x ?? "").trim().toUpperCase();
  const sumQ = (kind: string, pid: string, lot: string | null, kit: string | null) => lines
    .filter((l) => l.kind === kind && l.product_id === pid && up(l.lot) === up(lot) && up(l.kit) === up(kit)).reduce((a, l) => a + l.qty, 0);
  const logRows = rec.rows.flatMap((x) => {
    const loose = { ...x, kit: "", expected: sumQ("expected", x.product_id, x.lot, null), received: sumQ("received", x.product_id, x.lot, null) };
    if (!x.kits.length) return [{ ...x, kit: "" }];
    return [...x.kits.map((k) => ({ ...x, key: `${x.key}|${k}`, kit: k, expected: sumQ("expected", x.product_id, x.lot, k), received: sumQ("received", x.product_id, x.lot, k) })),
      ...(loose.expected || loose.received ? [loose] : [])];
  });
  const row = (label: string, value: React.ReactNode) => <tr><td className="lbl">{label}</td><td colSpan={3}>{value}</td></tr>;

  return (
    <>
      <style>{`@page { @bottom-left { content: "${r.number}   ·   printed from the ERP"; font: 8pt Arial, sans-serif; } } .pb { break-before: page; }`}</style>
      <PrintButton />

      <div className="sheet">
        <FormHeader f={f23} qr={qr} record={r.number} />
        <table className="form mb-2">
          <tbody>
            <tr><th colSpan={4}>1. Study Information (to be filled by site person)</th></tr>
            {row("Name of client (Organization)", r.client_name)}
            {row("Study Protocol No.", r.protocol)}
            {row("Site ID/Number (Code)", r.site_id)}
            {row("Site Name", r.site_name)}
            {row("PI Name", r.pi_name)}
            {row("Address", r.site_address)}
            {row("Contact person name", r.contact_person)}
            {row("Contact details", r.contact_details)}
            {row("E-Mail Address", r.email)}
            {row("Mobile No", r.phone)}
            {row("Purpose of returned at Jupiter Research Services", <>
              <Box on={p === "Return retention storage"} />Return Retention Storage <Box on={p === "Specification of storage"} />Specification of storage
              <Box on={p === "Packaging, relabeling"} />Packaging, Relabeling <Box on={p === "Destruction"} />Destruction
              <Box on={false} />Return Retention Storage <Box on={p === "Other"} />Other{p === "Other" && r.purpose_other ? `: ${r.purpose_other}` : ""}
            </>)}
            {row("Material Type", <><Box on={r.material_type === "Retention product return"} />Retention Product return <Box on={r.material_type === "Study / investigational product"} />Study/ Investigational Product</>)}
            {row("Specific Storage Temperature requirement", r.storage_temp)}
            {row("No. of Shippers/Container", r.shippers)}
            {row("Instruction for specification of handling", r.handling)}
          </tbody>
        </table>

        <table className="form mb-2">
          <thead>
            <tr><th colSpan={8}>2. Product Information (To be filled by site person)</th></tr>
            <tr><th>Sr. No.</th><th>NDC/ Identity Code</th><th>Material Description</th><th>Batch No.</th><th>Expiry Date</th><th>Total Qty.</th><th>Kit No./ID if Applicable</th><th>Used/Unused</th></tr>
          </thead>
          <tbody>
            {pad(expected, 3).map((l, i) => l ? (
              <tr key={l.id}><td>{i + 1}</td><td>{l.material_id}</td><td>{l.product_name}</td><td>{l.lot}</td><td>{dmy(l.expiry)}</td><td>{l.qty}</td><td>{l.kit}</td><td>{l.use_state}</td></tr>
            ) : <tr key={`e${i}`} style={{ height: "8mm" }}>{Array.from({ length: 8 }, (_, k) => <td key={k} />)}</tr>)}
            <tr><td colSpan={4} className="lbl">Product Checked &amp; Returned by (Name and Sign/Date)</td><td colSpan={4} style={{ height: "10mm" }} /></tr>
            <tr><td colSpan={4} className="lbl">Site person Name and Sign/Date</td><td colSpan={4} style={{ height: "10mm" }} /></tr>
          </tbody>
        </table>

        <table className="form mb-2">
          <tbody>
            <tr><th colSpan={4}>3. Acknowledgement of receipt (To be filled by JRS Personnel Only) At a time of receiving</th></tr>
            {row("Condition of received material is as good as described", <YN v={r.condition_ok} />)}
            {row("Temperature of data logger at the time of receiving", `${r.logger_temp ?? ""}${r.logger_no ? ` (logger ${r.logger_no})` : ""}${r.logger && r.logger !== "Yes" ? ` Logger: ${r.logger}` : ""}`)}
            {row("Temperature Excursion; if yes, details", <><YN v={r.excursion} /> {r.excursion_details}</>)}
            {row("Spillage of material if any", <YN v={r.spillage} />)}
            {row("Reconciliation remarks (if any)", r.recon_remarks)}
            {row("Received By (JRS Personnel): Name / Email ID / Contact information", arrivedBy ? `${arrivedBy.name}${arrivedBy.job_title ? ` (${arrivedBy.job_title})` : ""} / ${arrivedBy.email} · ${dmy(r.delivery_date)}` : "")}
            {row("Client Approval (Name, Sign/Date) if required", r.client_approval)}
          </tbody>
        </table>

        <table className="form">
          <thead>
            <tr><th colSpan={5}>4. Product Information (To be filled by Operational personnel of JRS at receiving time) — Kit Condition/ Material Condition at a time of receiving (site)</th></tr>
            <tr><th>Sr. No.</th><th>NDC/Identity Code</th><th>Sealed</th><th>Damaged</th><th>Remark/ Any Instruction</th></tr>
          </thead>
          <tbody>
            {pad(received, 3).map((l, i) => l ? (
              <tr key={l.id}>
                <td>{i + 1}</td>
                <td>{l.material_id} · {l.product_name}{l.lot ? ` · lot ${l.lot}` : ""}{l.kit ? ` · kit ${l.kit}` : ""} · qty {l.qty}</td>
                <td><YN v={l.sealed} /></td><td><YN v={l.damaged} /></td>
                <td>{[l.use_state, l.contaminated ? "CONTAMINATED" : null, l.remark, l.location_code ? `bin ${l.location_code}` : null].filter(Boolean).join(" · ")}</td>
              </tr>
            ) : <tr key={`r${i}`} style={{ height: "8mm" }}>{Array.from({ length: 5 }, (_, k) => <td key={k} />)}</tr>)}
            <tr><td colSpan={2} className="lbl">Reconciliation Receiving Done by (Name &amp; Sign/Date)</td><td colSpan={3} style={{ height: "10mm" }}>{sigText(recvSig)}</td></tr>
            <tr><td colSpan={2} className="lbl">Checked by</td><td colSpan={3} style={{ height: "10mm" }}>{sigText(qaSig)}</td></tr>
            <tr><td colSpan={2} className="lbl">Approved by</td><td colSpan={3} style={{ height: "10mm" }}>{sigText(qaSig)}</td></tr>
          </tbody>
        </table>
      </div>

      <div className="sheet pb">
        <FormHeader f={f20} qr={qr} record={r.number} />
        <table className="form mb-2">
          <tbody>
            <tr><td className="lbl">Protocol ID</td><td>{r.protocol}</td><td className="lbl">Sponsor name</td><td>{r.sponsor ?? r.client_name}</td></tr>
            <tr><td className="lbl">Investigator name</td><td>{r.pi_name}</td><td className="lbl">Pharmacist name</td><td>{r.pharmacist}</td></tr>
            <tr><td className="lbl">Site ID</td><td>{r.site_id}</td><td className="lbl">Site contact</td><td>{r.contact_person}</td></tr>
            <tr><td className="lbl" rowSpan={2}>Site address</td><td rowSpan={2}>{r.site_address}</td><td className="lbl">Phone #</td><td>{r.phone}</td></tr>
            <tr><td className="lbl">Email ID</td><td>{r.email}</td></tr>
            <tr><td className="lbl">Date of return shipment</td><td>{dmy(r.ship_date)}</td><td className="lbl">Date of delivery</td><td>{dmy(r.delivery_date)}</td></tr>
            <tr><td className="lbl">Waybill number</td><td colSpan={3}>{r.waybill}</td></tr>
            <tr><td className="lbl">Return reconciliation start date</td><td colSpan={3}>{dmy(r.arrived_at)}</td></tr>
            <tr><td className="lbl">Return reconciliation end date</td><td colSpan={3}>{dmy(r.received_at)}</td></tr>
          </tbody>
        </table>
        <table className="form mb-2">
          <thead><tr><th>Name of product</th><th>Kit# / ID#</th><th>Lot#</th><th>Expiry date</th><th>Returned quantity</th><th>Reconciled quantity</th></tr></thead>
          <tbody>
            {pad(logRows, 7).map((x, i) => x ? (
              <tr key={x.key}><td>{x.product_name}</td><td>{x.kit}</td><td>{x.lot}</td><td>{dmy(x.expiry)}</td><td>{x.expected}</td><td>{x.received}</td></tr>
            ) : <tr key={`b${i}`} style={{ height: "8mm" }}>{Array.from({ length: 6 }, (_, k) => <td key={k} />)}</tr>)}
          </tbody>
        </table>
        {rec.discrepancies.length > 0 && <p className="mb-2"><b>Discrepancies:</b> {rec.discrepancies.join("; ")}. Client informed: {r.client_informed ? "Yes" : "No"}.</p>}
        <table className="form">
          <tbody>
            <tr><td className="lbl">Prepared by (Name, Sign/Date)</td><td style={{ height: "10mm" }}>{sigText(recvSig)}</td></tr>
            <tr><td className="lbl">Approved by (Name, Sign/Date)</td><td style={{ height: "10mm" }}>{sigText(qaSig)}</td></tr>
          </tbody>
        </table>
        <p className="mt-1" style={{ fontSize: "8pt" }}>Form No.: {f20.number} Version {f20.version}. Names marked e-signed were signed in the ERP (SOP OPS-023); sign in ink where the field is empty.</p>
      </div>
    </>
  );
}
