import { notFound } from "next/navigation";
import { requirePerm } from "@/lib/auth/dal";
import { getReceipt, getReceiptLines, getSignatures } from "@/lib/inventory/receipts";
import { zoneFromTempRequirement } from "@/lib/inventory/constants";
import { userName } from "@/lib/crm";
import { FORMS } from "@/lib/forms";
import { Barcode, barcodeSvg } from "@/lib/barcode";
import { erpUrl } from "@/lib/auth/config";
import { audit } from "@/lib/audit";
import { PrintButton } from "../../print-button";

export const metadata = { title: "Goods Receipt Report" };

const Box = ({ on }: { on: boolean }) => <span className="box">{on ? "✓" : ""}</span>;
const dmy = (d: string | null | undefined) => {
  if (!d) return "";
  const t = new Date(d.slice(0, 10) + "T00:00:00Z");
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).toUpperCase().replace(/ /g, "-");
};

/** FRM/OPS/007 Goods Receipt Report, one sheet per product line (the form has a single product block). */
export default async function PrintReceipt({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const r = getReceipt(id);
  if (!r || r.status === "Draft") notFound();
  const lines = getReceiptLines(id);
  const sigs = getSignatures("erp_receipts", id);
  const recSig = sigs.find((s) => s.meaning.startsWith("Received"));
  const qaSig = [...sigs].reverse().find((s) => s.meaning.includes("QA"));
  const f = FORMS["FRM/OPS/007"];
  const qr = barcodeSvg("qrcode", `${erpUrl()}/receive/${id}`, { scale: 2 });
  const printedAt = new Date().toISOString().slice(0, 16).replace("T", " ");
  await audit(user, "erp.print", "erp_receipts", id, { form: f.number, number: r.number });

  return (
    <>
      <style>{`@page { @bottom-left { content: "Form No.: ${f.number}  Version ${f.version}   ·   ${r.number}"; font: 8pt Arial, sans-serif; } }`}</style>
      <PrintButton />
      {lines.map((l, i) => (
        <div key={l.id} className="sheet" style={{ breakAfter: i < lines.length - 1 ? "page" : "auto" }}>
          <table className="form mb-2">
            <tbody>
              <tr>
                <td rowSpan={3} style={{ width: "22%", textAlign: "center", verticalAlign: "middle", fontWeight: 700 }}>JRS</td>
                <td className="lbl">Form number</td><td>{f.number}</td>
                <td rowSpan={3} style={{ width: "18%", textAlign: "center" }}><Barcode svg={qr} className="h-20 w-20" /><div style={{ fontSize: "7pt" }}>{r.number}</div></td>
              </tr>
              <tr><td className="lbl">Form version / effective date</td><td>{f.version} / {f.effective}</td></tr>
              <tr><td className="lbl">Form title / related SOP</td><td><b>{f.title}</b> / {f.sop}</td></tr>
            </tbody>
          </table>

          <table className="form mb-2">
            <tbody>
              <tr><td className="lbl">Delivered address</td><td colSpan={3}>{r.warehouse_name}{r.warehouse_address ? `, ${r.warehouse_address}` : ""}</td></tr>
              <tr><td className="lbl">GRN#</td><td>{r.number}</td><td className="lbl">Receipt date</td><td>{dmy(r.receipt_date)}</td></tr>
            </tbody>
          </table>

          <table className="form mb-2">
            <thead><tr><th colSpan={4}>INCOMING SHIPMENT DETAILS</th></tr></thead>
            <tbody>
              <tr><td className="lbl">Supplier name / details</td><td colSpan={3}>{r.supplier_name}{r.supplier_city || r.supplier_country ? `, ${[r.supplier_city, r.supplier_country].filter(Boolean).join(", ")}` : ""}</td></tr>
              <tr><td className="lbl">Shipper name / details</td><td colSpan={3}>{r.shipper}</td></tr>
              <tr><td className="lbl">Carrier name</td><td>{r.carrier}</td><td className="lbl">Vendor PO#</td><td>{r.po_number ?? "No PO (to be linked)"}{r.supplier_ref ? ` (${r.supplier_ref})` : ""}</td></tr>
              <tr><td className="lbl">AWB / waybill #</td><td>{r.awb}</td><td className="lbl">Data logger / TempTale</td>
                <td><Box on={r.logger === "Yes"} />YES<Box on={r.logger === "No"} />NO<Box on={r.logger === "N/A"} />N/A{r.logger_result ? <div style={{ fontSize: "8pt" }}>{r.logger_result}</div> : null}</td></tr>
              <tr><td className="lbl">Storage condition</td><td>{l.zone || zoneFromTempRequirement(l.temp_requirement) || l.temp_requirement}</td><td className="lbl">Security seal (number if available)</td><td>{r.seal_no}</td></tr>
              <tr><td className="lbl">Stock type</td><td colSpan={3}>{["New", "Recalled", "Returned", "Damaged"].map((t) => <span key={t}><Box on={r.stock_type === t} />{t.toUpperCase()}</span>)}</td></tr>
              <tr><td className="lbl">Delivery vehicle acceptable?</td><td colSpan={3}>
                <Box on={r.vehicle_ok === "Yes"} />YES<Box on={r.vehicle_ok === "No"} />NO<Box on={r.vehicle_ok === "Not able to confirm"} />NOT ABLE TO CONFIRM (HAND DELIVERED BY DRIVER)
                <div style={{ marginTop: 4 }}><b style={{ fontSize: "8pt" }}>IF NO, DETAILS AND/OR DEVIATION NUMBER:</b> {r.vehicle_note}</div>
              </td></tr>
            </tbody>
          </table>

          <table className="form mb-2">
            <thead><tr><th colSpan={4}>INCOMING STOCK DETAILS {lines.length > 1 ? `(product ${i + 1} of ${lines.length})` : ""}</th></tr></thead>
            <tbody>
              <tr><td className="lbl">Product name</td><td colSpan={3}><b>{l.product_name}</b></td></tr>
              <tr><td className="lbl">NDC# / MA#</td><td>{l.material_id ? `${l.material_id_type ?? ""} ${l.material_id}` : ""}</td><td className="lbl">Manufacturer</td><td>{l.manufacturer}</td></tr>
              <tr><td className="lbl">Country of origin</td><td>{l.country_of_origin}</td><td className="lbl">Lot # / batch #</td><td><b>{l.lot}</b></td></tr>
              <tr><td className="lbl">Storage location</td><td>{l.location_code}</td><td className="lbl">Exp. date</td><td><b>{dmy(l.expiry)}</b></td></tr>
              <tr><td className="lbl">Weight (gms)</td><td>{l.weight_g ?? ""}</td><td className="lbl">Quantity</td><td><b>{l.qty} {l.uom ?? ""}</b></td></tr>
              <tr><td className="lbl">Mfg. date (if on pack / CoA)</td><td>{l.mfg_date ? dmy(l.mfg_date) : "N/A"}</td><td className="lbl">Material status (QA)</td>
                <td><Box on={l.decision === "Released"} />APPROVED<Box on={l.decision === "Rejected"} />REJECTED{!l.decision ? <span style={{ fontSize: "8pt" }}> (in quarantine, QA pending)</span> : null}</td></tr>
              <tr><td className="lbl">Dimensions (cms)</td><td colSpan={3}>{l.length_cm ? `${l.length_cm} × ${l.width_cm ?? ""} × ${l.height_cm ?? ""} (${[l.length_cm, l.width_cm, l.height_cm].map((c) => (c == null ? "" : Math.round((c / 2.54) * 100) / 100)).join(" × ")} in)` : ""}</td></tr>
              <tr><td colSpan={4} style={{ fontSize: "8pt" }}>FOR CLINICAL TRIAL (IMP) / LABELED KITS SUPPLY ATTACH THE MEDICATION LIST / KIT LIST AND/OR PACKING SLIP TO CONFIRM TOTAL NUMBER OF KITS.</td></tr>
              <tr><td className="lbl">Kit range</td><td>{r.kit_range}</td><td className="lbl">Seq. range</td><td>{r.seq_range}</td></tr>
              <tr><td className="lbl">Remarks</td><td colSpan={3} style={{ height: 48 }}>
                {r.remarks}
                {l.serials ? <div style={{ fontSize: "7.5pt" }}>Serial numbers: {(JSON.parse(l.serials) as string[]).join(", ")}</div> : null}
                <div style={{ fontSize: "7.5pt" }}>
                  Checks: address {r.address_ok ? "OK" : r.address_ok === 0 ? "NOT OK" : "—"}; approved supplier {r.asl_ok ? "yes" : r.asl_ok === 0 ? "NO" : "—"}; PO# on delivery note {r.po_on_dn ? "yes" : r.po_on_dn === 0 ? "no" : "—"}; CoA {r.coa_attached ? "received" : r.coa_attached === 0 ? "not received" : "—"}; T3/EPCIS {r.t3_attached ? "received" : r.t3_attached === 0 ? "not received" : "—"}; dedusted {r.dedusted ? "yes" : "—"}; damage {r.damage ? `YES${r.damage_on_awb ? " (noted on AWB, driver signed)" : r.damage_on_awb === 0 ? " (NOT noted on AWB)" : ""}` : r.damage === 0 ? "none" : "—"}; delivery note vs PO {r.dn_matches ? "matches" : r.dn_matches === 0 ? "DOES NOT MATCH" : "—"}; logger excursion {r.logger_excursion ? "YES" : r.logger_excursion === 0 ? "no" : "—"}.
                  {r.discrepancy_note ? <> Discrepancy action: {r.discrepancy_note}.</> : null}{r.qa_note ? <> QA note: {r.qa_note}</> : null}
                </div>
              </td></tr>
              <tr><td className="lbl">Electronic receipt complete</td><td>{r.received_at ? `${r.received_at} UTC` : ""}</td><td className="lbl">Record #</td><td>{r.number}</td></tr>
            </tbody>
          </table>

          <table className="form">
            <thead><tr><th style={{ width: "50%" }}>RECEIVED AND CHECKED BY</th><th>APPROVED BY (QA)</th></tr></thead>
            <tbody>
              <tr>
                <td style={{ height: 70 }}>
                  {recSig && <div style={{ fontSize: "8pt" }}>e-signed: <b>{recSig.user_name}</b>, {recSig.signed_at} UTC</div>}
                  <div style={{ marginTop: 18 }}>Sign: ____________________ Date: ___________</div>
                  <div style={{ fontSize: "8pt" }}>Name: {userName(r.received_by)}</div>
                </td>
                <td>
                  {qaSig && <div style={{ fontSize: "8pt" }}>e-signed: <b>{qaSig.user_name}</b> ({qaSig.meaning}), {qaSig.signed_at} UTC</div>}
                  <div style={{ marginTop: 18 }}>Sign: ____________________ Date: ___________</div>
                  <div style={{ fontSize: "8pt" }}>Name: {userName(r.qa_by)}</div>
                </td>
              </tr>
            </tbody>
          </table>
          <p style={{ fontSize: "7pt", marginTop: 6 }}>Printed from Method365 ERP by {user.name}, {printedAt} UTC. Scan the QR code to open the record and attach the signed copy.</p>
        </div>
      ))}
    </>
  );
}
