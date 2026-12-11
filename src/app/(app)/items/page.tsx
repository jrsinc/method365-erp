import Link from "next/link";
import { requirePerm } from "@/lib/auth/dal";
import { listProducts } from "@/lib/crm";
import { zoneFromTempRequirement } from "@/lib/inventory/constants";
import { all } from "@/lib/db";
import { Empty, Flash, PageHeader, btnSecondary, fmtQty, input, sp1, type SP } from "@/components/ui";

export const metadata = { title: "Items" };

export default async function Items({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePerm("erp.view");
  const sp = await searchParams;
  const q = sp1(sp, "q");
  const rows = listProducts(q);
  const onHand = new Map(all<{ product_id: string; qty: number }>("SELECT product_id, SUM(qty) qty FROM erp_stock GROUP BY product_id").map((r) => [r.product_id, r.qty]));
  const crm = process.env.CRM_URL?.replace(/\/+$/, "");
  return (
    <div>
      <PageHeader title="Items" sub="Products come from the CRM product master. Here you add the warehouse data: GTIN, storage zone, shelf life, reorder point." />
      <Flash sp={sp} />
      <form className="mb-4 flex gap-2">
        <input name="q" defaultValue={q} placeholder="Search name, NDC, GTIN, material #" className={input} />
        <button className={btnSecondary}>Search</button>
      </form>
      {rows.length === 0 ? (
        <Empty>No products found. Products are added in the CRM{crm ? <> (<a className="text-accent underline" href={`${crm}/products`}>open CRM products</a>)</> : null}.</Empty>
      ) : (
        <ul className="grid gap-2">
          {rows.map((p) => {
            const zone = p.zone ?? zoneFromTempRequirement(p.temp_requirement);
            const ready = !!p.gtin && !!zone;
            return (
              <li key={p.id}>
                <Link href={`/items/${p.id}`} className="flex min-h-16 flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 hover:border-accent">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{p.name}</p>
                    <p className="text-sm text-ink-3">
                      {p.material_id ? `${p.material_id_type ?? "ID"}# ${p.material_id} · ` : ""}{p.manufacturer ?? "—"} · GTIN {p.gtin ?? "not set"} · {zone ?? "zone not set"}
                    </p>
                  </div>
                  <span className="text-sm text-ink-2">On hand <b>{fmtQty(onHand.get(p.id) ?? 0)}</b></span>
                  {!ready && <span className="rounded-full bg-warn-soft px-2.5 py-0.5 text-xs font-semibold text-warn">Needs set-up</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
