import { CARRIERS, RETURN_MATERIAL_TYPES, RETURN_PURPOSES } from "@/lib/inventory/constants";
import { Field, Select, input } from "@/components/ui";

type V = Partial<Record<string, string | number | null>>;

/** FRM/OPS/023 section 1 (filled from the site's return form) plus the return notice details. */
export function NoticeFields({ v = {}, people }: { v?: V; people: { id: string; name: string }[] }) {
  const t = (k: string) => (v[k] == null ? "" : String(v[k]));
  const f = (k: string, label: string, opts: { required?: boolean; type?: string; hint?: string; wide?: boolean } = {}) => (
    <Field key={k} label={label + (opts.required ? " *" : "")} hint={opts.hint} className={opts.wide ? "sm:col-span-2" : ""}>
      <input name={k} type={opts.type ?? "text"} defaultValue={t(k)} required={opts.required} className={input} />
    </Field>
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {f("client_name", "Name of client (organisation) *", { hint: "Filled from the client chosen above when left empty." })}
      {f("sponsor", "Sponsor name")}
      {f("protocol", "Study protocol no.", { required: true })}
      {f("site_id", "Site ID / number (code)", { required: true })}
      {f("site_name", "Site name")}
      {f("pi_name", "PI / investigator name")}
      {f("pharmacist", "Pharmacist name")}
      {f("contact_person", "Site contact person")}
      {f("contact_details", "Contact details")}
      {f("email", "E-mail", { type: "email" })}
      {f("phone", "Phone / mobile")}
      <Field label="Site address" className="sm:col-span-2"><textarea name="site_address" defaultValue={t("site_address")} rows={2} className={`${input} py-2`} /></Field>
      <Field label="Purpose of the return"><Select name="purpose" options={RETURN_PURPOSES} value={t("purpose")} placeholder="Choose…" /></Field>
      {f("purpose_other", "Other purpose (if Other)")}
      <Field label="Material type"><Select name="material_type" options={RETURN_MATERIAL_TYPES} value={t("material_type")} placeholder="Choose…" /></Field>
      {f("storage_temp", "Storage temperature required", { hint: "e.g. 2–8 °C" })}
      {f("shippers", "No. of shippers / containers", { type: "number" })}
      {f("handling", "Handling instructions")}
      {f("ship_date", "Date of return shipment", { type: "date" })}
      {f("waybill", "Waybill number")}
      <Field label="Carrier"><Select name="carrier" options={CARRIERS} value={t("carrier")} placeholder="Not known yet" /></Field>
      <Field label="Who to tell (project manager)" hint="Gets a notice at each step, with the receiving team set in Settings.">
        <Select name="notify_to" options={people.map((p) => ({ v: p.id, l: p.name }))} value={t("notify_to")} placeholder="Nobody else" />
      </Field>
    </div>
  );
}
