import { requirePerm } from "@/lib/auth/dal";
import { all } from "@/lib/db";
import { activePeople } from "@/lib/notify";
import { listShipments } from "@/lib/inventory/shipments";
import { createReturn } from "@/lib/actions/returns";
import { Card, Field, Flash, PageHeader, Select, btnPrimary, fmtDate, type SP } from "@/components/ui";
import { NoticeFields } from "../notice-fields";

export const metadata = { title: "New return notice" };

/** OPS-010 5.1–5.2: the site or client tells us before returning anything, with its return form (FRM/OPS/023). */
export default async function NewReturn({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePerm("erp.receive");
  const sp = await searchParams;
  const warehouses = all<{ id: string; code: string; name: string }>("SELECT id, code, name FROM erp_warehouses WHERE active = 1 ORDER BY code");
  const accounts = all<{ id: string; name: string }>("SELECT id, name FROM accounts WHERE deactivated_at IS NULL ORDER BY name LIMIT 1000");
  const shipped = listShipments(["Shipped"], 300);
  return (
    <div>
      <PageHeader title="New return notice" back={{ href: "/returns", label: "Returns" }}
        sub="Enter what the site or client told us (their return form, sections 1 and 2). The goods are counted against it when they arrive." />
      <Flash sp={sp} />
      <form action={createReturn}>
        <Card title="Where from">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Warehouse receiving it *"><Select name="warehouse_id" required options={warehouses.map((w) => ({ v: w.id, l: `${w.code} · ${w.name}` }))} value={warehouses.length === 1 ? warehouses[0].id : ""} placeholder="Choose…" /></Field>
            <Field label="Client (CRM account)"><Select name="account_id" options={accounts.map((a) => ({ v: a.id, l: a.name }))} placeholder="Not in the CRM" /></Field>
            <Field label="Original shipment" hint="Links the return to what we shipped (traceability; lots not on it are flagged).">
              <Select name="shipment_id" options={shipped.map((s) => ({ v: s.id, l: `${s.number} · ${s.customer ?? ""} · ${fmtDate(s.shipped_at)}` }))} placeholder="Not known" />
            </Field>
          </div>
        </Card>
        <Card title="Study and site (return form section 1)">
          <NoticeFields people={activePeople()} />
        </Card>
        <button className={btnPrimary}>Save the return notice</button>
      </form>
    </div>
  );
}
