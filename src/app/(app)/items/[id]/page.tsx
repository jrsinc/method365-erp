import { notFound } from "next/navigation";
import { requirePerm, can } from "@/lib/auth/dal";
import { getProduct } from "@/lib/crm";
import { all } from "@/lib/db";
import { ZONES, zoneFromTempRequirement } from "@/lib/inventory/constants";
import { saveItem } from "@/lib/actions/items";
import { Card, Field, Flash, PageHeader, Select, btnPrimary, fmtQty, input, type SP } from "@/components/ui";

export const metadata = { title: "Item" };

export default async function ItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const sp = await searchParams;
  const p = getProduct(id);
  if (!p) notFound();
  const i = p.item;
  const guessed = zoneFromTempRequirement(p.temp_requirement);
  const suppliers = all<{ id: string; name: string }>("SELECT id, name FROM suppliers WHERE deactivated_at IS NULL ORDER BY name");
  const editable = can(user, "erp.settings");
  const stock = all<{ status: string; qty: number }>("SELECT status, SUM(qty) qty FROM erp_stock WHERE product_id = ? GROUP BY status", id);

  return (
    <div>
      <PageHeader title={p.name} back={{ href: "/items", label: "Items" }} sub={`${p.number ?? ""} ${p.material_id ? `· ${p.material_id_type ?? "ID"}# ${p.material_id}` : ""}`} />
      <Flash sp={sp} />
      <Card title="From the CRM (edit there)">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          {[
            ["Manufacturer", p.manufacturer], ["Status", p.status], ["Unit", p.uom], ["Pack size", p.pack_size], ["Dosage form", p.dosage_form],
            ["Temp. requirement", p.temp_requirement], ["Weight", p.weight_g ? `${p.weight_g} g` : p.weight_kg ? `${p.weight_kg} kg` : null],
            ["Dimensions (cm)", p.length_cm ? `${p.length_cm} × ${p.width_cm ?? "?"} × ${p.height_cm ?? "?"}` : null],
            ["Unit cost", p.unit_cost != null ? `${p.currency ?? ""} ${p.unit_cost}` : null],
          ].map(([k, v]) => (
            <div key={k}><dt className="text-ink-3">{k}</dt><dd className="font-medium">{v || "—"}</dd></div>
          ))}
        </dl>
        <p className="mt-3 text-sm text-ink-2">On hand: {stock.length ? stock.map((s) => `${fmtQty(s.qty)} ${s.status}`).join(", ") : "none"}</p>
      </Card>

      <Card title="Warehouse data">
        <form action={saveItem} className="grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="product_id" value={p.id} />
          <fieldset disabled={!editable} className="contents">
            <Field label="GTIN (from the barcode)" hint="14 digits. Scan the pack's barcode into this box, or type it. Needed to receive by scanning.">
              <input name="gtin" defaultValue={i?.gtin ?? ""} inputMode="numeric" className={input} />
            </Field>
            <Field label="Storage zone" hint={guessed && !i?.zone ? `From the CRM's temp. requirement: ${guessed}` : "Bins must be in this zone."}>
              <Select name="zone" options={ZONES} value={i?.zone ?? guessed} placeholder="Choose…" />
            </Field>
            <Field label="Minimum shelf life at receipt (days)" hint="Empty = the default in Settings.">
              <input name="min_shelf_life_days" type="number" min={0} defaultValue={i?.min_shelf_life_days ?? ""} className={input} />
            </Field>
            <Field label="Country of origin"><input name="country_of_origin" defaultValue={i?.country_of_origin ?? ""} className={input} /></Field>
            <Field label="Reorder point" hint="Shown in Low stock when released stock falls to this."><input name="reorder_point" type="number" min={0} step="any" defaultValue={i?.reorder_point ?? ""} className={input} /></Field>
            <Field label="Reorder quantity"><input name="reorder_qty" type="number" min={0} step="any" defaultValue={i?.reorder_qty ?? ""} className={input} /></Field>
            <Field label="Units per case" hint="Scanning a case adds this many."><input name="units_per_case" type="number" min={0} step="any" defaultValue={i?.units_per_case ?? ""} className={input} /></Field>
            <Field label="Preferred supplier">
              <Select name="preferred_supplier_id" options={suppliers.map((s) => ({ v: s.id, l: s.name }))} value={i?.preferred_supplier_id} placeholder="—" />
            </Field>
            <div className="flex flex-wrap gap-5 sm:col-span-2">
              <label className="flex min-h-12 items-center gap-2"><input type="checkbox" name="lot_controlled" defaultChecked={i ? !!i.lot_controlled : true} className="size-5" /> Lot / batch controlled</label>
              <label className="flex min-h-12 items-center gap-2"><input type="checkbox" name="serial_controlled" defaultChecked={!!i?.serial_controlled} className="size-5" /> Serialised (DSCSA)</label>
              <label className="flex min-h-12 items-center gap-2"><input type="checkbox" name="hazmat" defaultChecked={!!i?.hazmat} className="size-5" /> Hazardous material</label>
            </div>
            {editable && <div className="sm:col-span-2"><button className={btnPrimary}>Save item</button></div>}
          </fieldset>
        </form>
        {!editable && <p className="mt-2 text-sm text-ink-3">Only people with “ERP settings” can change items.</p>}
      </Card>
    </div>
  );
}
