import { notFound } from "next/navigation";
import { requirePerm } from "@/lib/auth/dal";
import { userName } from "@/lib/crm";
import { getSignatures } from "@/lib/inventory/receipts";
import { S1, S2, S3, S4, getPicks, getShipment, getSo, parseAnswers } from "@/lib/inventory/shipments";
import { FORMS } from "@/lib/forms";
import { barcodeSvg } from "@/lib/barcode";
import { erpUrl } from "@/lib/auth/config";
import { audit } from "@/lib/audit";
import { PrintButton } from "../../print-button";
import { Box, FormHeader, PageFooter, dmy } from "../../form-header";

export const metadata = { title: "Distribution Checklist" };

/** FRM/OPS/019 Distribution Checklist. The paper form has YES / N/A; a "No" (ERP only) prints as NO. */
function Rows({ qs, a, extra }: { qs: readonly { k: string; q: string }[]; a: Record<string, string>; extra?: Record<string, React.ReactNode> }) {
  return (
    <>
      {qs.map(({ k, q }, i) => (
        <tr key={k}>
          <td style={{ width: 24 }}>{i + 1}</td>
          <td>{q} {extra?.[k]}</td>
          <td style={{ width: "22%", whiteSpace: "nowrap" }}><Box on={a[k] === "Yes"} />YES<Box on={a[k] === "N/A"} />N/A{a[k] === "No" ? <b> NO</b> : null}</td>
        </tr>
      ))}
    </>
  );
}
const SignRow = ({ label, name, at }: { label: string; name: string | null; at: string | null }) => (
  <tr><td colSpan={3}><b style={{ fontSize: "8.5pt" }}>{label}:</b> {name ? <>e-signed <b>{name}</b>, {at} UTC</> : null}<span style={{ float: "right" }}>Sign: ________________ Date: __________</span></td></tr>
);

export default async function PrintShipment({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const s = getShipment(id);
  if (!s) notFound();
  const so = getSo(s.so_id);
  const picks = getPicks(id).filter((p) => p.status !== "Cancelled");
  const sigs = getSignatures("erp_shipments", id);
  const f = FORMS["FRM/OPS/019"];
  const qr = barcodeSvg("qrcode", `${erpUrl()}/ship/${id}`, { scale: 2 });
  const s2 = parseAnswers(s.s2), s3 = parseAnswers(s.s3), s4 = parseAnswers(s.s4);
  const s1 = { order: "Yes", docs: s.client_docs ?? "", trd: s.trd_required ? "Yes" : "N/A" };
  const total = picks.reduce((t, p) => t + p.qty, 0);
  const trdOnSig = s.packed_by ? `${userName(s.packed_by)} ${s.trd_on_at?.replace("T", " ") ?? ""}` : "";
  await audit(user, "erp.print", "erp_shipments", id, { form: f.number, number: s.number });

  return (
    <>
      <PageFooter f={f} record={s.number} />
      <PrintButton />
      <div className="sheet">
        <FormHeader f={f} qr={qr} record={s.number} />
        <table className="form mb-2">
          <tbody>
            <tr><td className="lbl">Name of the customer</td><td>{so?.account_name}</td><td className="lbl">Bill to address</td><td style={{ whiteSpace: "pre-line" }}>{so?.bill_to}</td></tr>
            <tr><td className="lbl">Name of the requestor</td><td>{s.requestor}</td><td className="lbl">Ship to address</td><td style={{ whiteSpace: "pre-line" }}>{so?.ship_to}</td></tr>
            <tr><td className="lbl">Date of shipment request</td><td>{dmy(s.request_date)}</td><td className="lbl">Waybill number</td><td>{s.carrier ? `${s.carrier} ` : ""}{s.waybill}</td></tr>
            <tr><td className="lbl">Invoice number</td><td colSpan={3}>{s.invoice_no}</td></tr>
          </tbody>
        </table>
        <p style={{ fontSize: "8pt", margin: "2px 0 4px" }}>√ whichever is applicable</p>

        <table className="form mb-2">
          <thead><tr><th colSpan={2}>SECTION 1: ORDER PROCESSING &nbsp; Temperature: <Box on={s.temp_class === "Ambient"} />AMBIENT<Box on={s.temp_class === "Cold"} />COLD<Box on={s.temp_class === "Frozen"} />FROZEN &nbsp; SO/DO#: {so?.number}</th><th>COMPLETED BY (OPERATIONS)</th></tr></thead>
          <tbody><Rows qs={S1} a={s1} extra={{ trd: <b>{s.trd_qty ?? ""}</b> }} /></tbody>
        </table>

        <table className="form mb-2">
          <thead><tr><th colSpan={2}>SECTION 2: PICKING</th><th>COMPLETED BY (OPERATIONS)</th></tr></thead>
          <tbody>
            <Rows qs={S2} a={s2} />
            <tr><td>5</td><td colSpan={2}>Total quantity of kits/template/ancillary items picked as per client order. Total Quantity: <b>{s2.total ?? ""}</b></td></tr>
            <SignRow label="Picked by Operation (Sign/Date)" name={userName(s.picked_by)} at={s.picked_at} />
          </tbody>
        </table>

        <table className="form mb-2">
          <thead><tr><th colSpan={2}>SECTION 3: INSPECTION</th><th>COMPLETED BY QA</th></tr></thead>
          <tbody>
            <Rows qs={S3} a={s3} />
            <tr><td>6</td><td colSpan={2}>Verify total quantity of kits/templates/ancillary items packed as per client order. Total Quantity: <b>{s3.total ?? ""}</b></td></tr>
            <SignRow label="Inspected by QA (Sign/Date)" name={userName(s.checked_by)} at={s.checked_at} />
          </tbody>
        </table>

        <table className="form mb-2">
          <thead><tr><th colSpan={2}>SECTION 4: PACKING</th><th>COMPLETED BY (OPERATIONS)</th></tr></thead>
          <tbody>
            <Rows qs={S4} a={s4} extra={{ trd: <b>{s.trd_serial ?? ""}</b>, trd_on: <span>Switched on by (Sign/Date): <b>{trdOnSig}</b></span> }} />
            <SignRow label="Performed by (Sign/Date)" name={userName(s.packed_by)} at={s.packed_at} />
            <SignRow label="Shipped by Operation (Sign/Date)" name={userName(s.shipped_by)} at={s.shipped_at} />
          </tbody>
        </table>

        <table className="form">
          <thead><tr><th colSpan={6}>PICK LIST ({s.number}, {total} units)</th></tr><tr><th>Bin</th><th>Product</th><th>NDC / MA #</th><th>Lot</th><th>Expiry</th><th>Qty</th></tr></thead>
          <tbody>{picks.map((p) => <tr key={p.id}><td>{p.location_code}</td><td>{p.product_name}</td><td>{p.material_id}</td><td><b>{p.lot}</b></td><td>{dmy(p.expiry)}</td><td><b>{p.qty} {p.uom ?? ""}</b></td></tr>)}</tbody>
        </table>
        {sigs.length > 0 && <p style={{ fontSize: "7pt", marginTop: 6 }}>Electronic signatures: {sigs.map((g) => `${g.meaning}: ${g.user_name} ${g.signed_at} UTC`).join(" · ")}</p>}
        <p style={{ fontSize: "7pt", marginTop: 4 }}>Printed from Method365 ERP by {user.name}, {new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. Status: {s.status}.</p>
      </div>
    </>
  );
}
