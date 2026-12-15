import { notFound } from "next/navigation";
import { requirePerm } from "@/lib/auth/dal";
import { get } from "@/lib/db";
import { getDisposition, getDispositionLines } from "@/lib/inventory/dispositions";
import { getSignatures } from "@/lib/inventory/receipts";
import { MEANINGS } from "@/lib/esign";
import { FORMS } from "@/lib/forms";
import { barcodeSvg } from "@/lib/barcode";
import { erpUrl } from "@/lib/auth/config";
import { audit } from "@/lib/audit";
import { PrintButton } from "../../print-button";
import { Box, FormHeader, dmy } from "../../form-header";

export const metadata = { title: "Customer Product Disposition Record" };

type Sig = { user_id?: string; user_name: string; signed_at: string; meaning: string };
const sigText = (s?: Sig) => (s ? `${s.user_name} (e-signed) ${dmy(s.signed_at)} ${s.signed_at.slice(11, 16)} UTC` : "");
const pad = <T,>(rows: T[], n: number) => [...rows, ...Array<null>(Math.max(0, n - rows.length)).fill(null)];
const title = (id: string | null) => (id ? get<{ name: string; job_title: string | null }>("SELECT name, job_title FROM users WHERE id = ?", id) : undefined);

/** JRS/FRM/OPS/047 v2.0, then JRS/FRM/OPS/009 v3.0 (landscape) for the lines to destroy, as on the controlled forms. */
export default async function PrintDisposition({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const d = getDisposition(id);
  if (!d) notFound();
  const lines = getDispositionLines(id);
  const destroy = lines.filter((l) => l.decision === "Destroy");
  const sigs = getSignatures("erp_dispositions", id) as Sig[];
  // The latest signature of each meaning (a record sent back and signed again shows the new one; all stay in the ERP).
  const sig = (m: string) => [...sigs].reverse().find((s) => s.meaning === m);
  const f47 = FORMS["FRM/OPS/047"], f9 = FORMS["FRM/OPS/009"];
  const qr = barcodeSvg("qrcode", `${erpUrl()}/dispositions/${id}`, { scale: 2 });
  await audit(user, "erp.print", "erp_dispositions", id, { form: destroy.length ? [f47.number, f9.number] : [f47.number], number: d.number });
  const addr = [d.warehouse_name, d.warehouse_address].filter(Boolean).join(", ");
  const reviewer = title(d.cert_reviewed_by), approver = title(d.cert_qa_by);

  return (
    <>
      <style>{`@page { @bottom-left { content: "${d.number}   ·   printed from the ERP"; font: 8pt Arial, sans-serif; } } .pb { break-before: page; }`}</style>
      <PrintButton />

      <div className="sheet">
        <FormHeader f={f47} qr={qr} record={d.number} />
        <p className="mb-1"><b>Applicable Site (s):</b> JRS INC</p>
        <table className="form mb-2">
          <tbody>
            <tr><th colSpan={4}>CUSTOMER PRODUCT DISPOSITION RECORD</th></tr>
            <tr><td className="lbl">WAREHOUSE ADDRESS:</td><td colSpan={3}>{addr}</td></tr>
            <tr><td className="lbl">CUSTOMER NAME:</td><td>{d.client_name}</td><td className="lbl">STUDY/PROTOCOL#</td><td>{d.protocol}</td></tr>
          </tbody>
        </table>
        <table className="form mb-1">
          <thead>
            <tr><th colSpan={7} style={{ textAlign: "left" }}>MATERIAL DETAILS</th></tr>
            <tr><th>Sr. No.</th><th>MATERIAL ID#</th><th>PRODUCT DESCRIPTION</th><th>LOT / BATCH NUMBER</th><th>EXPIRY DATE</th><th>QTY</th><th>* CUSTOMER PRODUCT DISPOSITION</th></tr>
          </thead>
          <tbody>
            {pad(lines, 3).map((l, i) => l ? (
              <tr key={l.id}>
                <td>{i + 1}</td><td>{l.material_id}</td><td>{l.product_name}{l.kit ? ` · kit ${l.kit}` : ""}</td><td>{l.lot}</td><td>{dmy(l.expiry)}</td><td>{l.qty}</td>
                <td style={{ whiteSpace: "nowrap" }}><Box on={l.decision === "Destroy"} />DESTROY <Box on={l.decision === "Store"} />STORE <Box on={l.decision === "Return"} />RETURN</td>
              </tr>
            ) : (
              <tr key={`b${i}`} style={{ height: "8mm" }}><td /><td /><td /><td /><td /><td /><td style={{ whiteSpace: "nowrap" }}><Box on={false} />DESTROY <Box on={false} />STORE <Box on={false} />RETURN</td></tr>
            ))}
          </tbody>
        </table>
        <p className="mb-2"><b>*Put X over applicable disposition requirements.</b></p>
        <table className="form">
          <thead><tr><th /><th>Prepared by Project Manager</th><th>Verified by Warehouse Member</th><th>Approved by Customer Representative</th></tr></thead>
          <tbody>
            <tr><td className="lbl">Name</td><td>{sig(MEANINGS.disp_prepared)?.user_name}</td><td>{sig(MEANINGS.disp_verified)?.user_name}</td><td>{d.customer_rep}</td></tr>
            <tr>
              <td className="lbl">Signature and Date</td>
              <td style={{ height: "14mm" }}>{sigText(sig(MEANINGS.disp_prepared))}</td>
              <td>{sigText(sig(MEANINGS.disp_verified))}</td>
              <td>{d.approval_ref ? `Approval by e-mail / signed form (attached): ${d.approval_ref}, ${dmy(d.approval_date)}` : ""}</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-1" style={{ fontSize: "8pt" }}>Form No.: {f47.number} Version {f47.version}. Names marked e-signed were signed in the ERP (SOP OPS-023); sign in ink where the field is empty.</p>
      </div>

      {destroy.length > 0 && (
        <div className="sheet landscape-page pb">
          <FormHeader f={f9} qr={qr} record={d.number} />
          <table className="form mb-2">
            <tbody>
              <tr><th colSpan={6}>CERTIFICATE OF DESTRUCTION</th></tr>
              <tr><td className="lbl">WAREHOUSE ADDRESS:</td><td colSpan={5}>{addr}</td></tr>
              <tr><td className="lbl">CUSTOME NAME:</td><td colSpan={2}>{d.client_name}</td><td className="lbl">STUDY/PROTOCOL#</td><td colSpan={2}>{d.protocol}</td></tr>
              <tr><th colSpan={6} style={{ textAlign: "left" }}>MATERIAL DETAILS</th></tr>
              <tr><th>MATERIAL ID #</th><th colSpan={2}>PRODUCT DESCRIPTION</th><th>LOT #</th><th>EXPIRY DATE</th><th>QTY</th></tr>
              {pad(destroy, 5).map((l, i) => l ? (
                <tr key={l.id}><td>{l.material_id}</td><td colSpan={2}>{l.product_name}{l.kit ? ` · kit ${l.kit}` : ""}</td><td>{l.lot}</td><td>{dmy(l.expiry)}</td><td>{l.qty}</td></tr>
              ) : <tr key={`d${i}`} style={{ height: "7mm" }}><td /><td colSpan={2} /><td /><td /><td /></tr>)}
              <tr>
                <td className="lbl">REMARKS:</td>
                <td colSpan={5} style={{ height: "12mm" }}>
                  {[d.remarks, d.cert_no ? `Vendor certificate ${d.cert_no} (${dmy(d.cert_date)}) attached` : null, d.vendor_name ? `Destruction vendor: ${d.vendor_name}` : null,
                    d.legal_ref ? `Statutory / legal documents: ${d.legal_ref}` : null, d.dispatch_date ? `Collected ${dmy(d.dispatch_date)}${d.dispatch_ref ? `, ${d.dispatch_ref}` : ""}` : null].filter(Boolean).join(" · ")}
                </td>
              </tr>
              <tr>
                <td className="lbl">MATERIAL PICKED BY OPERATION (SIGN/DATE):</td><td style={{ height: "14mm" }}>{sigText(sig(MEANINGS.destr_picked))}</td>
                <td className="lbl">MATERIAL VERIFIED BY OPERATION (SIGN/DATE):</td><td>{sigText(sig(MEANINGS.destr_verified))}</td>
                <td className="lbl">VERIFIED AND APPROVED BY QA (SIGN/DATE):</td><td>{sigText(sig(MEANINGS.destr_qa))}</td>
              </tr>
              <tr><th colSpan={6}>THIS IS TO CERTIFY THAT THE MATERIAL RECEIVED FROM THE ABOVE LISTED CUSTOMER FOR DESTRUCTION WERE DESTROYED AS PER THE APPLICABLE STATE REGULATION.</th></tr>
              <tr><th /><th colSpan={2}>REVIEWED BY OPERATIONS</th><th colSpan={3}>APPROVED BY QUALITY ASSURANCE</th></tr>
              <tr><td className="lbl">NAME</td><td colSpan={2}>{reviewer?.name}</td><td colSpan={3}>{approver?.name}</td></tr>
              <tr><td className="lbl">TITLE</td><td colSpan={2}>{reviewer?.job_title}</td><td colSpan={3}>{approver?.job_title}</td></tr>
              <tr><td className="lbl">SIGNATURE AND DATE</td><td colSpan={2} style={{ height: "14mm" }}>{sigText(sig(MEANINGS.cod_reviewed))}</td><td colSpan={3}>{sigText(sig(MEANINGS.cod_approved))}</td></tr>
            </tbody>
          </table>
          <p style={{ fontSize: "8pt" }}>Form No.: {f9.number} Version {f9.version}. Names marked e-signed were signed in the ERP (SOP OPS-023); sign in ink where the field is empty.</p>
        </div>
      )}
    </>
  );
}
