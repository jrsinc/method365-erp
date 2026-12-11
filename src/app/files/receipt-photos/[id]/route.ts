import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { roleHas } from "@/lib/roles";
import { all } from "@/lib/db";
import { listFiles, readFile } from "@/lib/files";
import { getReceipt } from "@/lib/inventory/receipts";
import { getPoLines } from "@/lib/crm";
import { photoPdf } from "@/lib/pdf";
import { audit } from "@/lib/audit";

/** All box photos of a receipt merged into one PDF, each page headed with the product name and NDC. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user || !roleHas(user.role, "erp.view")) return new NextResponse("Not signed in", { status: 401 });
  const { id } = await params;
  const r = getReceipt(id);
  if (!r) return new NextResponse("Not found", { status: 404 });
  const products = r.po_id
    ? [...new Map(getPoLines(r.po_id).map((l) => [l.product_id ?? l.description, `${l.product_name ?? l.description ?? "Product"}${l.material_id ? ` - ${l.material_id_type ?? "NDC"} ${l.material_id}` : ""}`])).values()]
    : [];
  const lots = all<{ lot: string }>("SELECT DISTINCT lt.lot FROM erp_receipt_lines rl JOIN erp_lots lt ON lt.id = rl.lot_id WHERE rl.receipt_id = ?", id).map((x) => x.lot);
  const header = [
    "Six-side photos of the shipment",
    ...products.slice(0, 4).map((p) => `Product: ${p}`),
    `PO ${r.po_number ?? "-"}${r.supplier_ref ? ` (vendor ref ${r.supplier_ref})` : ""} - ${r.supplier_name ?? ""} - ${r.number ?? "draft receipt"} - received ${r.receipt_date}${lots.length ? ` - lot ${lots.join(", ")}` : ""}`,
  ];
  const photos = listFiles("erp_receipts", id)
    .filter((f) => f.kind.startsWith("Box") && f.mime === "image/jpeg")
    .map((f) => ({ f, data: readFile(f.id)?.data }))
    .filter((x): x is { f: typeof x.f; data: Buffer } => !!x.data)
    .map(({ f, data }) => ({ jpeg: data, caption: `${f.kind.replace(/^Box (side|photo): ?/, "") || "Photo"} - ${f.filename} - ${f.uploader ?? ""} ${f.uploaded_at} UTC` }));
  await audit(user, "erp.receipt.photos_pdf", "erp_receipts", id, { photos: photos.length });
  const name = `six-side-${(r.supplier_ref ?? r.po_number ?? "receipt").replace(/[^\w-]/g, "")}.pdf`;
  return new NextResponse(new Uint8Array(photoPdf(header, photos)), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
