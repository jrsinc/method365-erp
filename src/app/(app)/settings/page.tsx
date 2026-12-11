import { requirePerm } from "@/lib/auth/dal";
import { all } from "@/lib/db";
import { getErpSettings } from "@/lib/erp-settings";
import { activePeople, receivingWatchers } from "@/lib/notify";
import { listLocations } from "@/lib/inventory/stock";
import { LOCATION_KIND_NAMES, LOCATION_KINDS, ZONES } from "@/lib/inventory/constants";
import { addLocations, saveErpSettings, saveReceivingWatchers, saveWarehouse, updateLocation } from "@/lib/actions/settings";
import { Card, Empty, Field, Flash, KindBadge, PageHeader, Select, btnPrimary, btnSecondary, input, type SP } from "@/components/ui";

export const metadata = { title: "Settings" };

export default async function Settings({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePerm("erp.settings");
  const people = activePeople();
  const watchers = receivingWatchers();
  const sp = await searchParams;
  const warehouses = all<{ id: string; code: string; name: string; address: string | null; active: number }>("SELECT * FROM erp_warehouses ORDER BY code");
  const locations = listLocations();
  const used = new Map(all<{ location_id: string; n: number }>("SELECT location_id, COUNT(*) n FROM erp_stock GROUP BY location_id").map((r) => [r.location_id, r.n]));
  const s = getErpSettings();

  return (
    <div>
      <PageHeader title="Settings" sub="Warehouses, bins and ERP rules. Users and roles are managed in the CRM." />
      <Flash sp={sp} />

      <Card title="Warehouses">
        {warehouses.length === 0 && <p className="mb-3 text-ink-3">No warehouse yet. Add your first one.</p>}
        <div className="space-y-2">
          {warehouses.map((w) => (
            <form key={w.id} action={saveWarehouse} className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[8rem_1fr_1fr_auto_auto] sm:items-end">
              <input type="hidden" name="id" value={w.id} />
              <Field label="Code"><input name="code" defaultValue={w.code} className={input} required /></Field>
              <Field label="Name"><input name="name" defaultValue={w.name} className={input} required /></Field>
              <Field label="Address"><input name="address" defaultValue={w.address ?? ""} className={input} /></Field>
              <label className="flex min-h-12 items-center gap-2"><input type="checkbox" name="active" defaultChecked={!!w.active} className="size-5" /> In use</label>
              <button className={btnSecondary}>Save</button>
            </form>
          ))}
          <form action={saveWarehouse} className="grid gap-2 rounded-xl border border-dashed border-line p-3 sm:grid-cols-[8rem_1fr_1fr_auto] sm:items-end">
            <Field label="Code"><input name="code" placeholder="MAIN" className={input} required /></Field>
            <Field label="Name"><input name="name" placeholder="Main warehouse" className={input} required /></Field>
            <Field label="Address"><input name="address" className={input} /></Field>
            <button className={btnPrimary}>Add warehouse</button>
          </form>
        </div>
      </Card>

      <Card title="Bins and locations">
        <p className="mb-3 text-sm text-ink-2">
          Each bin has a <b>kind</b> (colour) that decides which stock it may hold, and a <b>temperature zone</b>. Stock can only be put
          where both match: {LOCATION_KIND_NAMES.map((k) => `${LOCATION_KINDS[k].colour} = ${LOCATION_KINDS[k].label} (${LOCATION_KINDS[k].holds.join(", ")})`).join("; ")}. New bins are named BIN-zone-type-number, e.g. BIN-AMB-001, BIN-COLD-QRN-001, BIN-AMB-REJ-001.
        </p>
        {warehouses.length > 0 && (
          <form action={addLocations} className="mb-4 grid gap-2 rounded-xl border border-dashed border-line p-3 sm:grid-cols-3 lg:grid-cols-[1fr_1.4fr_1.4fr_6rem_1.2fr_auto_auto] lg:items-end">
            <Field label="Warehouse"><Select name="warehouse_id" options={warehouses.map((w) => ({ v: w.id, l: w.code }))} required /></Field>
            <Field label="Type (colour)"><Select name="kind" options={LOCATION_KIND_NAMES.map((k) => ({ v: k, l: `${LOCATION_KINDS[k].colour}: ${LOCATION_KINDS[k].label}` }))} required /></Field>
            <Field label="Zone"><Select name="zone" options={ZONES} required /></Field>
            <Field label="How many"><input name="count" type="number" min={1} max={200} defaultValue={1} className={input} /></Field>
            <Field label="Prefix (optional)" hint="Empty = automatic, e.g. BIN-AMB-, BIN-COLD-QRN-"><input name="prefix" placeholder="automatic" className={input} /></Field>
            <label className="flex min-h-12 items-center gap-2"><input type="checkbox" name="hazmat" className="size-5" /> Hazmat</label>
            <button className={btnPrimary}>Add bins</button>
          </form>
        )}
        {locations.length === 0 ? (
          <Empty>No bins yet.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-ink-3">
                <tr><th className="p-2">Bin</th><th className="p-2">Kind</th><th className="p-2">Zone</th><th className="p-2">Hazmat</th><th className="p-2">In use</th><th className="p-2">Notes</th><th className="p-2">Stock rows</th><th /></tr>
              </thead>
              <tbody>
                {locations.map((l) => (
                  <tr key={l.id} className="border-t border-line">
                    <td className="p-2 font-mono font-semibold">{l.warehouse_code} / {l.code}<div className="mt-1"><KindBadge kind={l.kind} /></div></td>
                    <td className="p-2" colSpan={6}>
                      <form id={`loc-${l.id}`} action={updateLocation} className="grid gap-2 sm:grid-cols-[9rem_1fr_5rem_5rem_1fr_4rem] sm:items-center">
                        <input type="hidden" name="id" value={l.id} />
                        <Select name="kind" options={LOCATION_KIND_NAMES} value={l.kind} />
                        <Select name="zone" options={ZONES} value={l.zone} />
                        <input type="checkbox" name="hazmat" defaultChecked={!!l.hazmat} className="size-5" aria-label="Hazmat" />
                        <input type="checkbox" name="active" defaultChecked={!!l.active} className="size-5" aria-label="In use" />
                        <input name="notes" defaultValue={l.notes ?? ""} className={input} aria-label="Notes" />
                        <span className="text-center">{used.get(l.id) ?? 0}</span>
                      </form>
                    </td>
                    <td className="p-2"><button form={`loc-${l.id}`} className={btnSecondary}>Save</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Rules">
        <form action={saveErpSettings} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field label="Adjustment approval limit (value)" hint="Stock adjustments worth more than this need a second person with “Approve adjustments”. Adjustments of stock with no cost always need approval.">
            <input name="adjust_approval_limit" type="number" min={0} step="0.01" defaultValue={s.adjust_approval_limit} className={input} />
          </Field>
          <Field label="Default minimum shelf life at receipt (days)" hint="Used when the item has no own minimum. Goods with less are refused at receipt.">
            <input name="default_min_shelf_life_days" type="number" min={0} defaultValue={s.default_min_shelf_life_days} className={input} />
          </Field>
          <button className={btnPrimary}>Save rules</button>
        </form>
      </Card>
      <Card title="Receiving notifications">
        <form action={saveReceivingWatchers} className="space-y-3">
          <p className="text-ink-2">These people are told in their CRM bell when goods arrive without a PO, when a PO is linked, and when any receipt is posted. The receiver can also pick one person per receipt.</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {people.map((p) => (
              <label key={p.id} className="flex min-h-11 items-center gap-2"><input type="checkbox" name="user" value={p.id} defaultChecked={watchers.includes(p.id)} className="size-5" /> {p.name}</label>
            ))}
          </div>
          <button className={btnPrimary}>Save</button>
        </form>
      </Card>
    </div>
  );
}
