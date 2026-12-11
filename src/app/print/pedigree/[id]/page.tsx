import { notFound } from "next/navigation";
import { requirePerm } from "@/lib/auth/dal";
import { get } from "@/lib/db";
import { userName } from "@/lib/crm";
import { getPicks, getShipment, getSo } from "@/lib/inventory/shipments";
import { FORMS } from "@/lib/forms";
import { barcodeSvg } from "@/lib/barcode";
import { erpUrl } from "@/lib/auth/config";
import { audit } from "@/lib/audit";
import { PrintButton } from "../../print-button";
import { Box, FormHeader, PageFooter, dmy } from "../../form-header";

export const metadata = { title: "Certificate of Pedigree" };

/**
 * FRM/OPS/015 Certificate of Pedigree: one per product lot on the shipment. "Procured directly / through a wholesaler"
 * is ticked from the supplier's CRM category when it says so; otherwise QA ticks it by hand.
 */
export default async function PrintPedigree({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const s = getShipment(id);
  if (!s || !["Checked", "Packed", "Shipped"].includes(s.status)) notFound();
  const so = getSo(s.so_id);
  const f = FORMS["FRM/OPS/015"];
  const qr = barcodeSvg("qrcode", `${erpUrl()}/ship/${id}`, { scale: 2 });
  // One certificate per product + lot, quantities added up.
  const groups = new Map<string, ReturnType<typeof getPicks>[number] & { total: number }>();
  for (const p of getPicks(id).filter((p) => p.status !== "Cancelled")) {
    const k = `${p.product_id}|${p.lot}`;
    const g = groups.get(k);
    if (g) g.total += p.qty; else groups.set(k, { ...p, total: p.qty });
  }
  const supplierCategory = (productId: string, lot: string | null) =>
    get<{ category: string | null; name: string }>(
      `SELECT sp.category, sp.name FROM erp_receipt_lines rl JOIN erp_lots lt ON lt.id = rl.lot_id JOIN erp_receipts r ON r.id = rl.receipt_id
         JOIN purchase_orders po ON po.id = r.po_id JOIN suppliers sp ON sp.id = po.supplier_id
        WHERE rl.product_id = ? AND lt.lot IS ? ORDER BY r.received_at LIMIT 1`, productId, lot);
  const date = s.shipped_at ?? s.packed_at ?? s.checked_at;
  await audit(user, "erp.print", "erp_shipments", id, { form: f.number, number: s.number });

  return (
    <>
      <PageFooter f={f} record={s.number} />
      <PrintButton />
      {[...groups.values()].map((p, i, arr) => {
        const sup = supplierCategory(p.product_id, p.lot);
        const cat = (sup?.category ?? "").toLowerCase();
        const direct = /manufactur|mah|marketing auth/.test(cat);
        const wda = /wholesal|distribut/.test(cat);
        return (
          <div key={`${p.product_id}${p.lot}`} className="sheet" style={{ breakAfter: i < arr.length - 1 ? "page" : "auto" }}>
            <FormHeader f={f} qr={qr} record={s.number} />
            <h2 style={{ textAlign: "center", fontWeight: 700, margin: "6px 0" }}>CERTIFICATE OF PEDIGREE</h2>
            <p style={{ textAlign: "right" }}><b>DATE:</b> {dmy(date)}</p>
            <table className="form mb-2">
              <tbody>
                <tr><td className="lbl">Shipment from (shipper)</td><td colSpan={3}>{s.warehouse_name}{s.warehouse_address ? `, ${s.warehouse_address}` : ""}</td></tr>
                <tr><td className="lbl">Customer name (sold to)</td><td colSpan={3}>{so?.account_name}{so?.bill_to ? `, ${so.bill_to}` : ""}</td></tr>
                <tr><td className="lbl">Destination of product (shipped to)</td><td colSpan={3} style={{ whiteSpace: "pre-line" }}>{so?.ship_to}</td></tr>
                <tr><td className="lbl">Purchase reference</td><td>{so?.customer_po ?? so?.number}</td><td className="lbl">Shipping reference</td><td>{s.number}{s.waybill ? ` / ${s.waybill}` : ""}</td></tr>
                <tr><td className="lbl">Product name</td><td><b>{p.product_name}</b></td><td className="lbl">Pack size</td><td>{p.pack_size}</td></tr>
                <tr><td className="lbl">Manufacturer name / Marketing Authorization Holder</td><td>{p.manufacturer}</td><td className="lbl">NDC# / MA# / Unique ID</td><td>{p.material_id_type ? `${p.material_id_type} ` : ""}{p.material_id}</td></tr>
                <tr><td className="lbl">Lot number</td><td><b>{p.lot}</b></td><td className="lbl">Quantity</td><td><b>{p.total} {p.uom ?? ""}</b></td></tr>
                <tr><td className="lbl">Manufacturing date</td><td>{dmy(p.mfg_date)}</td><td className="lbl">Expiry date</td><td><b>{dmy(p.expiry)}</b></td></tr>
              </tbody>
            </table>
            <div style={{ fontSize: "9.5pt", lineHeight: 1.45 }}>
              <p><b>I hereby confirm that the above-mentioned product(s):</b></p>
              <ul style={{ listStyle: "disc", paddingLeft: 20 }}>
                <li>Has been procured: <br /><Box on={direct} />Directly from the manufacturer or the Marketing Authorization Holder.<br /><Box on={wda && !direct} />Through an approved Wholesale Distribution Authorization Holder.</li>
                <li>Has full pedigree/traceability back to the manufacturer of the product. Evidence for this traceability is documented and held on file (e.g., invoices, delivery notes), and available upon request should any product recall/falsification issues be identified in the supply chain.</li>
                <li>Is legally available &lsquo;on the market&rsquo;.</li>
                <li>Is obtained from a supplier that holds the relevant licenses and authorizations to confirm the supplier is legally entitled to supply medicinal products. Evidence of Licenses and FDA/DOH status has been obtained for all suppliers, where certification is available.</li>
                <li>The required storage conditions for the medicinal product(s) have been maintained during storage and transportation within the defined limits as described by the manufacturer or on the outer packaging.</li>
              </ul>
              <p style={{ marginTop: 6 }}><b>Additionally, I also confirm that:</b></p>
              <ul style={{ listStyle: "disc", paddingLeft: 20 }}>
                <li>A robust supplier/vendor management system is in place.</li>
                <li>Customer will be notified of any recalls involving the above-mentioned products, within one (1) business day.</li>
                <li>Customer will be notified of any suspected falsification issues involving the above-mentioned products, within one (1) business day.</li>
                <li>The supplied product complies with Good Distribution Practice (GDP) requirements set by relevant regulatory authorities, including the US FDA, EMA, WHO, and applicable local regulations of the sourcing country.</li>
              </ul>
              <p style={{ marginTop: 6 }}>By signing this document, I certify that the requirements stated above for pedigree and associated documentation have been reviewed and found satisfactory.</p>
            </div>
            <table className="form" style={{ marginTop: 8 }}>
              <thead><tr><th colSpan={4}>APPROVED BY</th></tr></thead>
              <tbody><tr><td className="lbl">Name</td><td>{userName(s.checked_by)}</td><td className="lbl">Signature</td><td style={{ height: 40 }} /></tr>
                <tr><td className="lbl">Title</td><td>Quality Assurance</td><td className="lbl">Date</td><td /></tr></tbody>
            </table>
            <p style={{ fontSize: "7pt", marginTop: 6 }}>Supplier on file: {sup?.name ?? "—"}{sup?.category ? ` (${sup.category})` : ""}. Printed from Method365 ERP by {user.name}.</p>
          </div>
        );
      })}
    </>
  );
}
