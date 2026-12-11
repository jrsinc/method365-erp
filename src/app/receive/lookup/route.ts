import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { roleHas } from "@/lib/roles";
import { all } from "@/lib/db";
import { searchOpenPos } from "@/lib/crm";

/** Type-ahead for the Receive page: open POs matching the text (PO #, supplier, vendor ref, product, NDC). */
export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user || !roleHas(user.role, "erp.receive")) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);
  if (q.length < 2) return NextResponse.json({ results: [] });
  const pos = searchOpenPos(q).slice(0, 8).map((po) => ({
    id: po.id, number: po.number, supplier: po.supplier_name, status: po.status, ref: po.supplier_ref, expected: po.expected_date,
    supplierStatus: po.supplier_status,
    products: all<{ name: string | null; ndc: string | null; qty: number }>(
      "SELECT COALESCE(p.name, i.description) AS name, i.material_id AS ndc, i.quantity AS qty FROM purchase_order_items i LEFT JOIN products p ON p.id = i.product_id WHERE i.purchase_order_id = ? ORDER BY i.position LIMIT 3", po.id),
  }));
  return NextResponse.json({ results: pos }, { headers: { "Cache-Control": "no-store" } });
}
