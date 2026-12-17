import { notFound } from "next/navigation";
import { requirePerm } from "@/lib/auth/dal";
import { userName } from "@/lib/crm";
import { getSignatures } from "@/lib/inventory/receipts";
import { RTS_CHECKLIST, getSupplierReturn, rtsLines } from "@/lib/inventory/supplier-returns";
import { barcodeSvg } from "@/lib/barcode";
import { erpUrl } from "@/lib/auth/config";
import { audit } from "@/lib/audit";
import { PrintButton } from "../../print-button";
import { Box, FormHeader, PageFooter, dmy } from "../../form-header";

export const metadata = { title: "Return to Supplier note" };

/** No SOP form exists yet for returns to suppliers: an ERP record with the FRM/OPS/019 checklist layout. */
const F = { number: "JRS/ERP/RTS", version: "1.0", title: "RETURN TO SUPPLIER NOTE AND DISTRIBUTION CHECKLIST", sop: "JRS/SOP/OPS/004", effective: "17-DEC-2026" };

export default async function PrintSupplierReturn({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const t = getSupplierReturn(id);
  if (!t) notFound();
  const lines = rtsLines(id);
  const sigs = getSignatures("erp_supplier_returns", id);
  const a: Record<string, string> = t.checklist ? JSON.parse(t.checklist) : {};
  const qr = barcodeSvg("qrcode", `${erpUrl()}/supplier-returns/${id}`, { scale: 2 });
  await audit(user, "erp.print", "erp_supplier_returns", id, { form: F.number, number: t.number });
  const total = lines.reduce((s, l) => s + l.qty, 0);
  const sig = (label: string, by: string | null, at: string | null) => (
    <tr><td className="lbl" style={{ width: "30%" }}>{label}</td><td>{by ? <>e-signed <b>{userName(by)}</b>, {at} UTC</> : null}<span style={{ float: "right" }}>Sign: ______________ Date: __________</span></td></tr>
  );
  return (
    <>
      <PageFooter f={F} record={t.number} />
      <PrintButton />
      <div className="sheet">
        <FormHeader f={F} qr={qr} record={t.number} />
        <table className="form mb-2">
          <tbody>
            <tr><td className="lbl">Return no.</td><td><b>{t.number}</b></td><td className="lbl">Supplier RA no. / date</td><td><b>{t.ra_number ?? ""}</b> {dmy(t.ra_date)}</td></tr>
            <tr><td className="lbl">Supplier</td><td>{t.supplier_name}</td><td className="lbl">Ship to</td><td style={{ whiteSpace: "pre-line" }}>{t.ship_to}</td></tr>
            <tr><td className="lbl">Our receipt (GRN) / PO</td><td>{t.receipt_number} / {t.po_number ?? "—"}</td><td className="lbl">Ship from</td><td style={{ whiteSpace: "pre-line" }}>{t.warehouse_name}{t.warehouse_address ? `\n${t.warehouse_address}` : ""}</td></tr>
            <tr><td className="lbl">Reason for return</td><td colSpan={3}>{t.reason}</td></tr>
            <tr><td className="lbl">Supplier told</td><td colSpan={3}>{t.supplier_told_at ? `${dmy(t.supplier_told_at)}: ${t.supplier_contact ?? ""}` : ""}</td></tr>
          </tbody>
        </table>
        <table className="form mb-2">
          <thead><tr><th>#</th><th>Product / NDC</th><th>Lot</th><th>Expiry</th><th>Serial numbers</th><th>Qty</th><th>Condition</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.id}><td>{i + 1}</td><td>{l.product_name}{l.material_id ? <><br />NDC {l.material_id}</> : null}</td><td>{l.lot}</td><td>{dmy(l.expiry)}</td>
                <td style={{ fontSize: "7.5pt" }}>{l.serials ? (JSON.parse(l.serials) as string[]).join(", ") : ""}</td><td>{l.qty}</td><td>{l.damaged ? `Damaged: ${l.damage_note}` : "Rejected by QA"}{l.replacement ? " · replacement due" : ""}</td></tr>
            ))}
            <tr><td colSpan={5} style={{ textAlign: "right" }}><b>Total</b></td><td><b>{total}</b></td><td /></tr>
          </tbody>
        </table>
        <table className="form mb-2">
          <thead><tr><th colSpan={2}>DISTRIBUTION CHECKLIST (RETURN TO SUPPLIER)</th><th>COMPLETED BY (OPERATIONS)</th></tr></thead>
          <tbody>
            {RTS_CHECKLIST.map(({ k, q }, i) => (
              <tr key={k}><td style={{ width: 24 }}>{i + 1}</td><td>{q}</td><td style={{ width: "18%", whiteSpace: "nowrap" }}><Box on={a[k] === "Yes"} />YES<Box on={a[k] === "N/A"} />N/A</td></tr>
            ))}
          </tbody>
        </table>
        <table className="form mb-2">
          <tbody>
            <tr><td className="lbl">Courier / waybill</td><td>{t.carrier ?? ""} {t.waybill ?? ""}{t.shipped_at ? ` · shipped ${dmy(t.shipped_at)}` : ""}</td></tr>
            {sig("Checked by (Operations)", t.checked_by, t.checked_at)}
            {sig("Shipped by (Operations)", t.shipped_by, t.shipped_at)}
            <tr><td className="lbl">Reviewed by (QA)</td><td><span style={{ float: "right" }}>Sign: ______________ Date: __________</span></td></tr>
          </tbody>
        </table>
        {sigs.length > 0 && <p style={{ fontSize: "7.5pt" }}>Electronic signatures: {sigs.map((s) => `${s.meaning}: ${s.user_name} ${s.signed_at} UTC`).join(" · ")}</p>}
      </div>
    </>
  );
}
