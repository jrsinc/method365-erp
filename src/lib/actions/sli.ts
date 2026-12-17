"use server";
import { revalidatePath } from "next/cache";
import { requirePerm } from "../auth/dal";
import { get, run } from "../db";
import { audit } from "../audit";
import { done, fail, text } from "../flash";
import { CONSIGNEE_TYPES, EMPTY_LINE, RELATED, SLI_ROWS, SLI_SETTINGS, YES_NO, setSliSetting, type SliData, type SliLine } from "../sli";

const page = (id: string) => `/ship/${id}/sli`;
const pick = <T extends readonly string[]>(v: string, list: T) => ((list as readonly string[]).includes(v) ? v : "");

/** Saves the SLI boxes of a shipment as typed (the automatic values are only a starting point). */
export async function saveSli(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const id = text(fd.get("shipment_id"));
  const sh = get<{ number: string }>("SELECT number FROM erp_shipments WHERE id = ?", id);
  if (!sh) fail("/ship", "Shipment not found.");
  const t = (k: string, max = 300) => text(fd.get(k), max).trim();
  const lines: SliLine[] = Array.from({ length: SLI_ROWS }, (_, i) => {
    const l = { ...EMPTY_LINE };
    for (const k of Object.keys(EMPTY_LINE) as (keyof SliLine)[]) l[k] = t(`l${i}_${k}`, k === "description" ? 400 : 60);
    l.df = pick(l.df.toUpperCase(), ["D", "F"] as const);
    l.sme = pick(l.sme.toUpperCase(), ["Y", "N"] as const);
    return l;
  }).filter((l) => Object.values(l).some(Boolean));
  for (const [i, l] of lines.entries()) {
    for (const k of ["qty", "weight_kg", "value_usd", "license_value"] as const) {
      if (l[k] && !(Number(l[k].replace(/[, ]/g, "").split(" ")[0]) >= 0)) fail(page(id), `Row ${i + 1}: ${k.replace("_", " ")} must be a number.`);
    }
  }
  const d: SliData = {
    usppi_name: t("usppi_name"), usppi_address: t("usppi_address", 600), freight_name: t("freight_name"), freight_address: t("freight_address", 600),
    forwarder: t("forwarder", 800), ein: t("ein", 40), related: pick(t("related"), RELATED), usppi_ref: t("usppi_ref"), routed: pick(t("routed"), YES_NO),
    consignee: t("consignee", 800), consignee_type: pick(t("consignee_type"), CONSIGNEE_TYPES), intermediate: t("intermediate", 800),
    state_origin: t("state_origin", 40), country_dest: t("country_dest", 80), hazmat: pick(t("hazmat"), YES_NO),
    in_bond: t("in_bond", 20), entry_no: t("entry_no", 40), ftz: t("ftz", 40), tib: pick(t("tib"), YES_NO),
    instructions: t("instructions", 1000), lines,
    ddtc_reg: t("ddtc_reg", 40), eligible: pick(t("eligible"), YES_NO), box32: fd.get("box32") === "on", box33: fd.get("box33") === "on",
    email: t("email", 120), phone: t("phone", 40), officer: t("officer", 120), signature: t("signature", 120), title: t("title", 120),
    date: t("date", 10), esign: fd.get("esign") === "on",
  };
  // Saved either way, so nothing typed is lost; what the form still needs is shown after saving.
  const todo = [
    d.esign && d.signature !== d.signature.toUpperCase() && "box 41 is ticked: type the signature in box 38 in CAPITAL letters",
    d.esign && !d.signature && "box 41 is ticked: type the signature in box 38",
    d.box33 && !d.officer && "box 33 is ticked: box 37 (printed name) is required",
    d.box33 && !d.title && "box 33 is ticked: box 39 (title) is required",
  ].filter(Boolean);
  run(`INSERT INTO erp_slis(shipment_id, data, updated_by, updated_at) VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(shipment_id) DO UPDATE SET data = excluded.data, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    id, JSON.stringify(d), user.id);
  await audit(user, "erp.sli.save", "erp_shipments", id, { shipment: sh!.number, lines: lines.length, consignee_type: d.consignee_type, hazmat: d.hazmat });
  revalidatePath(page(id));
  if (todo.length) fail(page(id), `SLI saved, but still needed: ${todo.join("; ")}.`);
  done(page(id), "SLI saved.");
}

/** Back to the automatic SLI (drops what was typed). */
export async function resetSli(fd: FormData) {
  const user = await requirePerm("erp.ship");
  const id = text(fd.get("shipment_id"));
  run("DELETE FROM erp_slis WHERE shipment_id = ?", id);
  await audit(user, "erp.sli.reset", "erp_shipments", id, null);
  revalidatePath(page(id));
  done(page(id), "SLI filled in again from the shipment.");
}

/** Company (USPPI) details used to fill every SLI. */
export async function saveSliSettings(fd: FormData) {
  const user = await requirePerm("erp.settings");
  const changed: string[] = [];
  for (const [k] of SLI_SETTINGS) {
    const v = text(fd.get(k), 800).trim();
    setSliSetting(k, v);
    changed.push(k);
  }
  await audit(user, "erp.settings.sli", "erp_settings", null, { keys: changed });
  revalidatePath("/settings");
  done("/settings", "SLI company details saved.");
}
