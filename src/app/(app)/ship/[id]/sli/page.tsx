import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePerm, can } from "@/lib/auth/dal";
import { userName } from "@/lib/crm";
import { getShipment } from "@/lib/inventory/shipments";
import { CONSIGNEE_TYPES, EMPTY_LINE, RELATED, SLI_ROWS, YES_NO, getSli } from "@/lib/sli";
import { resetSli, saveSli } from "@/lib/actions/sli";
import { Card, Field, Flash, PageHeader, Select, btnPrimary, btnSecondary, input, type SP } from "@/components/ui";

export const metadata = { title: "Shipper's Letter of Instructions" };

const area = `${input} min-h-24 py-2`;
const cell = "min-h-10 w-full rounded-lg border border-line bg-surface px-2 text-sm";

/** SLI of a shipment: filled in automatically, every box can be changed, then downloaded as the forwarder's Excel form. */
export default async function SliPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const sp = await searchParams;
  const s = getShipment(id);
  if (!s) notFound();
  const sli = getSli(id)!;
  const d = sli.data;
  const edit = can(user, "erp.ship");
  const lines = [...d.lines, ...Array.from({ length: Math.max(0, SLI_ROWS - d.lines.length) }, () => EMPTY_LINE)].slice(0, SLI_ROWS);
  const missing = [
    !d.usppi_name && "USPPI name (ERP Settings → SLI company details)", !d.ein && "USPPI EIN", !d.country_dest && "country of ultimate destination",
    d.lines.some((l) => !l.hts) && "Schedule B / HTS number on a line", d.lines.some((l) => !l.weight_kg) && "shipping weight on a line",
    d.lines.some((l) => !l.value_usd) && "value on a line",
  ].filter(Boolean) as string[];

  return (
    <div>
      <PageHeader
        title="Shipper's Letter of Instructions"
        back={{ href: `/ship/${id}`, label: s.number }}
        sub={sli.saved ? <>Saved by {userName(sli.saved.by) ?? "—"}, {sli.saved.at} UTC</> : <>Filled in automatically from the shipment, its sales order and the Product Master. Not saved yet.</>}
        actions={<a href={`/ship-sli/${id}`} className={btnPrimary}>Download SLI (Excel)</a>}
      />
      <Flash sp={sp} />
      {missing.length > 0 && (
        <p className="mb-4 rounded-xl border border-warn/40 bg-warn/10 p-3 text-sm">Still empty: {missing.join(", ")}. Fill them in below, or in the Product Master (HTS, weight) so the next SLI has them.</p>
      )}
      <form action={saveSli}>
        <input type="hidden" name="shipment_id" value={id} />
        <fieldset disabled={!edit}>
          <Card title="Exporter (USPPI), freight and forwarder">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="1. USPPI name"><input name="usppi_name" defaultValue={d.usppi_name} className={input} /></Field>
              <Field label="3. Freight location company name"><input name="freight_name" defaultValue={d.freight_name} className={input} /></Field>
              <Field label="2. USPPI address including ZIP"><textarea name="usppi_address" defaultValue={d.usppi_address} className={area} /></Field>
              <Field label="4. Freight location address (if not box 2)"><textarea name="freight_address" defaultValue={d.freight_address} className={area} /></Field>
              <Field label="5. Forwarding agent (name and address)"><textarea name="forwarder" defaultValue={d.forwarder} className={area} /></Field>
              <div className="grid gap-3">
                <Field label="6. USPPI EIN (IRS) no."><input name="ein" defaultValue={d.ein} className={input} /></Field>
                <Field label="8. USPPI reference no."><input name="usppi_ref" defaultValue={d.usppi_ref} className={input} /></Field>
              </div>
              <Field label="7. Related party indicator"><Select name="related" options={RELATED} value={d.related} placeholder="—" /></Field>
              <Field label="9. Routed export transaction"><Select name="routed" options={YES_NO} value={d.routed} placeholder="—" /></Field>
            </div>
          </Card>
          <Card title="Consignee and destination">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="10. Ultimate consignee name and address"><textarea name="consignee" defaultValue={d.consignee} className={area} /></Field>
              <Field label="12. Intermediate consignee name and address"><textarea name="intermediate" defaultValue={d.intermediate} className={area} /></Field>
              <Field label="11. Ultimate consignee type"><Select name="consignee_type" options={CONSIGNEE_TYPES} value={d.consignee_type} placeholder="—" /></Field>
              <Field label="13. State of origin"><input name="state_origin" defaultValue={d.state_origin} className={input} /></Field>
              <Field label="14. Country of ultimate destination"><input name="country_dest" defaultValue={d.country_dest} className={input} /></Field>
              <Field label="15. Hazardous material"><Select name="hazmat" options={YES_NO} value={d.hazmat} placeholder="—" /></Field>
              <Field label="16. In-bond code" hint="70 = not in bond"><input name="in_bond" defaultValue={d.in_bond} className={input} /></Field>
              <Field label="17. Entry number"><input name="entry_no" defaultValue={d.entry_no} className={input} /></Field>
              <Field label="18. FTZ identifier"><input name="ftz" defaultValue={d.ftz} className={input} /></Field>
              <Field label="19. TIB / Carnet?"><Select name="tib" options={YES_NO} value={d.tib} placeholder="—" /></Field>
            </div>
            <Field label="Instructions to forwarder" className="mt-3"><textarea name="instructions" defaultValue={d.instructions} className={area} /></Field>
          </Card>
          <Card title="Goods (boxes 20–29)">
            <p className="mb-2 text-sm text-ink-2">D/F: D = made in the US, F = foreign. Weight in kg, values in US dollars. Several products with the same HTS number share one row.</p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[64rem] text-sm">
                <thead className="text-left text-ink-2"><tr>
                  <th className="p-1">20 D/F</th><th className="p-1">21 HTS no.</th><th className="p-1">21 Description</th><th className="p-1">22 Qty</th><th className="p-1">Unit</th>
                  <th className="p-1">23 DDTC</th><th className="p-1">24 Kg</th><th className="p-1">25 ECCN</th><th className="p-1">26 SME</th><th className="p-1">27 License</th>
                  <th className="p-1">28 Value $</th><th className="p-1">29 Lic. value $</th>
                </tr></thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={i} className="align-top">
                      <td className="w-14 p-1"><input name={`l${i}_df`} defaultValue={l.df} maxLength={1} className={cell} /></td>
                      <td className="w-28 p-1"><input name={`l${i}_hts`} defaultValue={l.hts} className={cell} /></td>
                      <td className="p-1"><input name={`l${i}_description`} defaultValue={l.description} className={cell} /></td>
                      <td className="w-20 p-1"><input name={`l${i}_qty`} defaultValue={l.qty} className={cell} /></td>
                      <td className="w-16 p-1"><input name={`l${i}_uom`} defaultValue={l.uom} className={cell} /></td>
                      <td className="w-20 p-1"><input name={`l${i}_ddtc`} defaultValue={l.ddtc} className={cell} /></td>
                      <td className="w-20 p-1"><input name={`l${i}_weight_kg`} defaultValue={l.weight_kg} className={cell} /></td>
                      <td className="w-20 p-1"><input name={`l${i}_eccn`} defaultValue={l.eccn} className={cell} /></td>
                      <td className="w-14 p-1"><input name={`l${i}_sme`} defaultValue={l.sme} maxLength={1} className={cell} /></td>
                      <td className="w-24 p-1"><input name={`l${i}_license`} defaultValue={l.license} className={cell} /></td>
                      <td className="w-24 p-1"><input name={`l${i}_value_usd`} defaultValue={l.value_usd} className={cell} /></td>
                      <td className="w-24 p-1"><input name={`l${i}_license_value`} defaultValue={l.license_value} className={cell} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {d.lines.length > SLI_ROWS && <p className="mt-2 text-sm text-danger">More than {SLI_ROWS} rows: only the first {SLI_ROWS} fit on the form.</p>}
          </Card>
          <Card title="Certification and signature">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="30. DDTC applicant registration no."><input name="ddtc_reg" defaultValue={d.ddtc_reg} className={input} /></Field>
              <Field label="31. Eligible party certification"><Select name="eligible" options={YES_NO} value={d.eligible} placeholder="—" /></Field>
            </div>
            <label className="mt-3 flex gap-3"><input type="checkbox" name="box32" defaultChecked={d.box32} className="mt-1 size-5" /><span>32. Remaining non-licensable Schedule B / HTS numbers valued $2,500 or less that need no AES filing.</span></label>
            <label className="mt-2 flex gap-3"><input type="checkbox" name="box33" defaultChecked={d.box33} className="mt-1 size-5" /><span>33. The USPPI authorizes the forwarder named above to prepare and file the EEI as its agent.</span></label>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="35. USPPI e-mail"><input name="email" type="email" defaultValue={d.email} className={input} /></Field>
              <Field label="36. USPPI telephone"><input name="phone" defaultValue={d.phone} className={input} /></Field>
              <Field label="37. Printed name of authorized officer or employee"><input name="officer" defaultValue={d.officer} className={input} /></Field>
              <Field label="39. Title"><input name="title" defaultValue={d.title} className={input} /></Field>
              <Field label="38. Signature" hint="Leave empty to sign the printed form by hand. For an electronic signature type the name in CAPITALS and tick 41."><input name="signature" defaultValue={d.signature} className={input} /></Field>
              <Field label="40. Date"><input name="date" type="date" defaultValue={d.date} className={input} /></Field>
            </div>
            <label className="mt-3 flex gap-3"><input type="checkbox" name="esign" defaultChecked={d.esign} className="mt-1 size-5" /><span>41. Validate the electronic signature (box 38 in capital letters).</span></label>
          </Card>
          {edit && <div className="flex flex-wrap gap-3"><button className={btnPrimary}>Save SLI</button></div>}
        </fieldset>
      </form>
      {edit && sli.saved && (
        <form action={resetSli} className="mt-3">
          <input type="hidden" name="shipment_id" value={id} />
          <button className={btnSecondary}>Fill in again from the shipment</button>
        </form>
      )}
      <p className="mt-4 text-sm text-ink-3">Company details used for every SLI are in <Link href="/settings" className="underline">ERP Settings</Link>.</p>
    </div>
  );
}
