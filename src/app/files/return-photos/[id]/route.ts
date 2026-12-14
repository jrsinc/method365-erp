import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { roleHas } from "@/lib/roles";
import { listFiles, readFile } from "@/lib/files";
import { getReturn } from "@/lib/inventory/returns";
import { photoPdf } from "@/lib/pdf";
import { audit } from "@/lib/audit";

/** All photos of a returned shipment in one PDF, headed with the return, client, protocol and site. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user || !roleHas(user.role, "erp.view")) return new NextResponse("Not signed in", { status: 401 });
  const { id } = await params;
  const r = getReturn(id);
  if (!r) return new NextResponse("Not found", { status: 404 });
  const header = [
    "Photos of the returned shipment",
    `Return ${r.number} - ${r.client_name ?? ""} - protocol ${r.protocol ?? "-"} - site ${r.site_id ?? "-"}${r.site_name ? ` (${r.site_name})` : ""}`,
    `Waybill ${r.waybill ?? "-"} - delivered ${r.delivery_date ?? "-"}`,
  ];
  const photos = listFiles("erp_returns", id)
    .filter((f) => f.kind.startsWith("Box") && f.mime === "image/jpeg")
    .map((f) => ({ f, data: readFile(f.id)?.data }))
    .filter((x): x is { f: typeof x.f; data: Buffer } => !!x.data)
    .map(({ f, data }) => ({ jpeg: data, caption: `${f.filename} - ${f.uploader ?? ""} ${f.uploaded_at} UTC` }));
  await audit(user, "erp.return.photos_pdf", "erp_returns", id, { photos: photos.length });
  return new NextResponse(new Uint8Array(photoPdf(header, photos)), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="return-${r.number}.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
