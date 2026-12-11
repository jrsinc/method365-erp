import { notFound } from "next/navigation";
import { requirePerm } from "@/lib/auth/dal";
import { get } from "@/lib/db";
import { FORMS } from "@/lib/forms";
import { Barcode, barcodeSvg } from "@/lib/barcode";
import { gs1Bracketed } from "@/lib/gs1";
import { audit } from "@/lib/audit";
import { PrintButton } from "../../print-button";

export const metadata = { title: "Product Identification Label" };

/** WH/LBL/001-02 Product Identification Label for a bin (100 × 60 mm, Zebra or any label printer). */
export default async function PrintLabel({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const s = get<{
    id: string; qty: number; status: string; product_name: string; material_id_type: string | null; material_id: string | null; product_number: string | null;
    lot: string | null; expiry: string | null; gtin: string | null; location_code: string; warehouse_code: string;
    receipt_number: string | null; po_number: string | null; received_by: string | null; received_at: string | null; qa_by: string | null; qa_at: string | null;
  }>(
    `SELECT s.id, s.qty, s.status, p.name AS product_name, p.material_id_type, p.material_id, p.number AS product_number, lt.lot, lt.expiry, i.gtin,
            l.code AS location_code, w.code AS warehouse_code, r.number AS receipt_number, po.number AS po_number,
            ur.name AS received_by, r.received_at, uq.name AS qa_by, r.qa_at
       FROM erp_stock s JOIN products p ON p.id = s.product_id LEFT JOIN erp_lots lt ON lt.id = s.lot_id LEFT JOIN erp_items i ON i.product_id = s.product_id
       JOIN erp_locations l ON l.id = s.location_id JOIN erp_warehouses w ON w.id = l.warehouse_id
       LEFT JOIN erp_receipt_lines rl ON rl.id = s.receipt_line_id LEFT JOIN erp_receipts r ON r.id = rl.receipt_id
       LEFT JOIN purchase_orders po ON po.id = r.po_id LEFT JOIN users ur ON ur.id = r.received_by LEFT JOIN users uq ON uq.id = r.qa_by
      WHERE s.id = ?`, id);
  if (!s) notFound();
  const f = FORMS["WH/LBL/001"];
  const dm = s.gtin ? barcodeSvg("gs1datamatrix", gs1Bracketed({ gtin: s.gtin, expiry: s.expiry, lot: s.lot }), { scale: 2 }) : "";
  const bin = barcodeSvg("code128", s.location_code, { scale: 1, height: 8, includetext: true });
  await audit(user, "erp.print", "erp_stock", id, { form: f.number, location: s.location_code, lot: s.lot });
  const row = "flex border-b border-black text-[8pt] leading-tight";
  return (
    <>
      <PrintButton />
      <div className="label-page mx-auto my-4 box-border flex h-[54mm] w-[94mm] flex-col border-2 border-black bg-white p-1 text-black">
        <div className="flex items-center justify-between border-b-2 border-black pb-0.5 text-[7pt] font-bold">
          <span>{f.title}</span><span>{f.number}</span>
        </div>
        <div className="flex flex-1 gap-1">
          <div className="flex-1">
            <div className={row}><b className="w-20 shrink-0">Ref SO/PO/Study</b>{s.po_number ?? ""} {s.receipt_number ? `· ${s.receipt_number}` : ""}</div>
            <div className={row}><b className="w-20 shrink-0">Material ID#</b>{s.product_number ?? ""}</div>
            <div className={row}><b className="w-20 shrink-0">Product</b><span className="font-bold">{s.product_name}</span></div>
            <div className={row}><b className="w-20 shrink-0">{s.material_id_type ?? "NDC/MA"}#</b>{s.material_id ?? ""}</div>
            <div className={row}><b className="w-20 shrink-0">Lot#</b><span className="font-bold">{s.lot ?? ""}</span></div>
            <div className={row}><b className="w-20 shrink-0">Expiry</b><span className="font-bold">{s.expiry ?? ""}</span></div>
            <div className={row}><b className="w-20 shrink-0">Received (Ops)</b>{s.received_by ?? ""} {s.received_at?.slice(0, 10) ?? ""} ______</div>
            <div className={row}><b className="w-20 shrink-0">Approved (QA)</b>{s.qa_by ?? ""} {s.qa_at?.slice(0, 10) ?? ""} ______</div>
          </div>
          <div className="flex w-[24mm] flex-col items-center justify-between">
            <Barcode svg={dm} className="h-[20mm] w-[20mm]" />
            <span className="text-[7pt] font-bold">{s.status.toUpperCase()}</span>
          </div>
        </div>
        <Barcode svg={bin} className="mx-auto h-[9mm] w-[60mm]" />
      </div>
    </>
  );
}
