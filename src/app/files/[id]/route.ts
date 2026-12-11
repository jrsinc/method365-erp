import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { roleHas } from "@/lib/roles";
import { readFile } from "@/lib/files";

/** Download / view an attached file. Anyone who can open the ERP can view its records' files. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user || !roleHas(user.role, "erp.view")) return new NextResponse("Not signed in", { status: 401 });
  const { id } = await params;
  const f = readFile(id);
  if (!f) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(f.data), {
    headers: {
      "Content-Type": f.row.mime,
      "Content-Disposition": `inline; filename="${f.row.filename.replace(/"/g, "")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
