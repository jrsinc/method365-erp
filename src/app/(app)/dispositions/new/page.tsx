import { requirePerm } from "@/lib/auth/dal";
import { all } from "@/lib/db";
import { createDisposition } from "@/lib/actions/dispositions";
import { Card, Field, Flash, PageHeader, Select, btnPrimary, input, sp1, type SP } from "@/components/ui";

export const metadata = { title: "New disposition record" };

/** SOP OPS-012 5.1: JRS prepares FRM/OPS/047 and shares it with the customer for the final disposition. */
export default async function NewDisposition({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePerm("erp.store");
  const sp = await searchParams;
  const warehouses = all<{ id: string; code: string; name: string }>("SELECT id, code, name FROM erp_warehouses WHERE active = 1 ORDER BY code");
  const accounts = all<{ id: string; name: string }>("SELECT id, name FROM accounts WHERE deactivated_at IS NULL ORDER BY name LIMIT 1000");
  const returns = all<{ id: string; number: string; client_name: string | null; protocol: string | null; warehouse_id: string; account_id: string | null }>(
    "SELECT id, number, client_name, protocol, warehouse_id, account_id FROM erp_returns WHERE status = 'Awaiting disposition' ORDER BY created_at DESC LIMIT 300");
  const fromReturn = returns.find((r) => r.id === sp1(sp, "return"));
  return (
    <div>
      <PageHeader title="New disposition record" back={{ href: "/dispositions", label: "Disposition" }}
        sub="FRM/OPS/047 Customer Product Disposition Record. Choose a return to list everything it brought back, or add stock from the red bins on the next page." />
      <Flash sp={sp} />
      <form action={createDisposition}>
        <Card title="Customer and study">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Warehouse *"><Select name="warehouse_id" required options={warehouses.map((w) => ({ v: w.id, l: `${w.code} · ${w.name}` }))}
              value={fromReturn?.warehouse_id ?? (warehouses.length === 1 ? warehouses[0].id : "")} placeholder="Choose…" /></Field>
            <Field label="From a return (optional)" hint="Returns whose client has been asked for the disposition.">
              <Select name="return_id" options={returns.map((r) => ({ v: r.id, l: `${r.number} · ${r.client_name ?? ""} · ${r.protocol ?? ""}` }))} value={fromReturn?.id} placeholder="Not from a return" />
            </Field>
            <Field label="Customer (CRM account)"><Select name="account_id" options={accounts.map((a) => ({ v: a.id, l: a.name }))} value={fromReturn?.account_id} placeholder="Not in the CRM / from the return" /></Field>
            <Field label="Customer name" hint="Filled from the account or the return when empty."><input name="client_name" defaultValue={fromReturn?.client_name ?? ""} className={input} /></Field>
            <Field label="Study / protocol # *"><input name="protocol" defaultValue={fromReturn?.protocol ?? ""} className={input} /></Field>
            <Field label="Notes"><input name="notes" className={input} /></Field>
          </div>
        </Card>
        <button className={btnPrimary}>Create the record</button>
      </form>
    </div>
  );
}
