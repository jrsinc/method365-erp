import { notFound } from "next/navigation";
import { requirePerm } from "@/lib/auth/dal";
import { userName } from "@/lib/crm";
import { cnLines, getCreditNote, money } from "@/lib/credit-notes";
import { getSliSettings } from "@/lib/sli";
import { audit } from "@/lib/audit";
import { PrintButton } from "../../print-button";
import { dmy } from "../../form-header";

export const metadata = { title: "Credit note" };

export default async function PrintCreditNote({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const c = getCreditNote(id);
  if (!c) notFound();
  const co = getSliSettings();
  const lines = cnLines(c);
  await audit(user, "erp.print", "erp_credit_notes", id, { form: "Credit note", number: c.number });
  return (
    <>
      <PrintButton />
      <div className="sheet">
        <table className="form mb-2">
          <tbody>
            <tr>
              <td style={{ width: "55%", verticalAlign: "top" }}><b style={{ fontSize: "13pt" }}>{co.usppi_name}</b><br />{co.usppi_address}<br />{co.phone}{co.email ? ` · ${co.email}` : ""}</td>
              <td style={{ verticalAlign: "top" }}><b style={{ fontSize: "16pt" }}>CREDIT NOTE{c.status === "Draft" ? " (DRAFT)" : c.status === "Cancelled" ? " (CANCELLED)" : ""}</b><br />
                No. <b>{c.number}</b><br />Date: {dmy(c.issued_at ?? c.created_at)}</td>
            </tr>
          </tbody>
        </table>
        <table className="form mb-2">
          <tbody>
            <tr><td className="lbl">Customer</td><td><b>{c.account_name}</b></td><td className="lbl">Bill to</td><td style={{ whiteSpace: "pre-line" }}>{c.bill_to}</td></tr>
            <tr><td className="lbl">Return authorisation (RA)</td><td>{c.return_number ?? "—"}</td><td className="lbl">Original shipment / invoice</td><td>{c.shipment_number ?? "—"}{c.invoice_no ? ` / ${c.invoice_no}` : ""}</td></tr>
            <tr><td className="lbl">Sales order / customer PO</td><td>{c.so_number ?? "—"}{c.customer_po ? ` / ${c.customer_po}` : ""}</td><td className="lbl">Reason</td><td>{c.reason}</td></tr>
          </tbody>
        </table>
        <table className="form mb-2">
          <thead><tr><th>#</th><th>Product</th><th>Lot</th><th>Qty</th><th>Unit price ({c.currency})</th><th>Amount ({c.currency})</th></tr></thead>
          <tbody>
            {lines.map((l, i) => <tr key={i}><td>{i + 1}</td><td>{l.description}</td><td>{l.lot ?? ""}</td><td>{l.qty}</td><td style={{ textAlign: "right" }}>{money(l.unit_price)}</td><td style={{ textAlign: "right" }}>{money(l.qty * l.unit_price)}</td></tr>)}
            <tr><td colSpan={5} style={{ textAlign: "right" }}><b>Total credit</b></td><td style={{ textAlign: "right" }}><b>{c.currency} {money(c.total)}</b></td></tr>
          </tbody>
        </table>
        <p style={{ fontSize: "9pt" }}>This amount is credited to your account and may be set against future invoices or refunded on request.</p>
        <table className="form mt-4">
          <tbody><tr><td className="lbl" style={{ width: "30%" }}>Authorised by</td><td>{c.issued_by ? <>e-signed <b>{userName(c.issued_by)}</b>, {c.issued_at} UTC</> : null}<span style={{ float: "right" }}>Sign: ______________ Date: __________</span></td></tr></tbody>
        </table>
      </div>
    </>
  );
}
