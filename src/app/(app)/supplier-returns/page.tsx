import Link from "next/link";
import { requirePerm } from "@/lib/auth/dal";
import { listSupplierReturns } from "@/lib/inventory/supplier-returns";
import { Card, Empty, PageHeader, StatusBadge, fmtDate, fmtQty, sp1, type SP } from "@/components/ui";

export const metadata = { title: "Supplier returns" };

/** Returns to supplier: rejected or damaged goods going back under the supplier's RA. */
export default async function SupplierReturnsPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePerm("erp.view");
  const all = sp1(await searchParams, "all") === "1";
  const rows = listSupplierReturns(!all);
  return (
    <div>
      <PageHeader title="Supplier returns" sub="Damaged or rejected goods going back to the supplier: tell the supplier, get the RA, check, ship."
        actions={<Link href={all ? "/supplier-returns" : "/supplier-returns?all=1"} className="text-accent underline">{all ? "Open only" : "Show all"}</Link>} />
      <Card pad={false}>
        {rows.length === 0 ? <div className="p-4"><Empty>No {all ? "" : "open "}returns to suppliers.</Empty></div> : (
          <ul className="divide-y divide-line">
            {rows.map((t) => (
              <li key={t.id}>
                <Link href={`/supplier-returns/${t.id}`} className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface-2">
                  <b className="font-mono">{t.number}</b>
                  <span className="flex-1">{t.supplier_name ?? "Supplier not set"} · {t.receipt_number ?? "—"}{t.po_number ? ` · PO ${t.po_number}` : ""} · {fmtQty(t.units)} unit(s){t.ra_number ? ` · RA ${t.ra_number}` : ""}</span>
                  <span className="text-sm text-ink-3">{fmtDate(t.created_at)}</span>
                  <StatusBadge status={t.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
