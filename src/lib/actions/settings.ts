"use server";
import { revalidatePath } from "next/cache";
import { requirePerm } from "../auth/dal";
import { all, get, newId, run, tx } from "../db";
import { audit } from "../audit";
import { done, fail, num, opt, text } from "../flash";
import { LOCATION_KIND_NAMES, ZONES, type LocationKind } from "../inventory/constants";
import { setErpSetting } from "../erp-settings";

const BACK = "/settings";

export async function saveWarehouse(fd: FormData) {
  const user = await requirePerm("erp.settings");
  const id = opt(fd.get("id"));
  const code = text(fd.get("code"), 20).toUpperCase().replace(/[^A-Z0-9-]/g, "");
  const name = text(fd.get("name"), 100);
  const address = opt(fd.get("address"), 500);
  const active = fd.get("active") === "on" || !id ? 1 : 0;
  if (!code || !name) fail(BACK, "Give the warehouse a code and a name.");
  const clash = get<{ id: string }>("SELECT id FROM erp_warehouses WHERE code = ? AND id IS NOT ?", code, id);
  if (clash) fail(BACK, `Warehouse code ${code} is already used.`);
  const wid = id ?? newId();
  if (id) run("UPDATE erp_warehouses SET code = ?, name = ?, address = ?, active = ? WHERE id = ?", code, name, address, active, id);
  else run("INSERT INTO erp_warehouses(id, code, name, address) VALUES (?,?,?,?)", wid, code, name, address);
  await audit(user, id ? "erp.warehouse.update" : "erp.warehouse.create", "erp_warehouses", wid, { code, name, active });
  revalidatePath(BACK);
  done(BACK, `Saved warehouse ${code}.`);
}

/**
 * Adds bins in bulk: prefix + numbers, e.g. prefix "Q-FR-" from 1 to 5 → Q-FR-01 … Q-FR-05.
 * Or a single code when "to" is empty.
 */
export async function addLocations(fd: FormData) {
  const user = await requirePerm("erp.settings");
  const warehouseId = text(fd.get("warehouse_id"));
  const kind = text(fd.get("kind")) as LocationKind;
  const zone = text(fd.get("zone"));
  const hazmat = fd.get("hazmat") === "on" ? 1 : 0;
  const prefix = text(fd.get("prefix"), 30).toUpperCase().replace(/\s+/g, "");
  const from = num(fd.get("from")), to = num(fd.get("to"));
  if (!get("SELECT 1 FROM erp_warehouses WHERE id = ?", warehouseId)) fail(BACK, "Choose a warehouse.");
  if (!LOCATION_KIND_NAMES.includes(kind)) fail(BACK, "Choose what the bins are for.");
  if (!(ZONES as readonly string[]).includes(zone)) fail(BACK, "Choose a temperature zone.");
  if (!prefix) fail(BACK, "Enter a bin code or prefix.");
  let codes: string[];
  if (Number.isFinite(from) && Number.isFinite(to) && fd.get("to") !== "") {
    if (from < 0 || to < from || to - from > 199) fail(BACK, "Use a range of up to 200 bins, e.g. 1 to 20.");
    const width = Math.max(2, String(to).length);
    codes = Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${String(from + i).padStart(width, "0")}`);
  } else codes = [prefix];
  const existing = new Set(all<{ code: string }>("SELECT code FROM erp_locations WHERE warehouse_id = ?", warehouseId).map((r) => r.code));
  const add = codes.filter((c) => !existing.has(c));
  tx(() => {
    for (const c of add) run("INSERT INTO erp_locations(id, warehouse_id, code, kind, zone, hazmat) VALUES (?,?,?,?,?,?)", newId(), warehouseId, c, kind, zone, hazmat);
  });
  await audit(user, "erp.location.create", "erp_locations", warehouseId, { codes: add, kind, zone, hazmat });
  revalidatePath(BACK);
  done(BACK, add.length ? `Added ${add.length} bin(s): ${add[0]}${add.length > 1 ? ` … ${add[add.length - 1]}` : ""}.` : "Those bins already exist.");
}

export async function updateLocation(fd: FormData) {
  const user = await requirePerm("erp.settings");
  const id = text(fd.get("id"));
  const loc = get<{ code: string; kind: string; zone: string; active: number }>("SELECT code, kind, zone, active FROM erp_locations WHERE id = ?", id);
  if (!loc) fail(BACK, "Bin not found.");
  const kind = text(fd.get("kind")) as LocationKind;
  const zone = text(fd.get("zone"));
  const active = fd.get("active") === "on" ? 1 : 0;
  const hazmat = fd.get("hazmat") === "on" ? 1 : 0;
  if (!LOCATION_KIND_NAMES.includes(kind) || !(ZONES as readonly string[]).includes(zone)) fail(BACK, "Choose a kind and a zone.");
  const holding = get<{ n: number }>("SELECT COUNT(*) n FROM erp_stock WHERE location_id = ?", id)!.n;
  if (holding && (kind !== loc.kind || zone !== loc.zone || !active)) {
    fail(BACK, `${loc.code} holds stock: move it out before changing its kind, zone or taking it out of use.`);
  }
  run("UPDATE erp_locations SET kind = ?, zone = ?, active = ?, hazmat = ?, notes = ? WHERE id = ?", kind, zone, active, hazmat, opt(fd.get("notes")), id);
  await audit(user, "erp.location.update", "erp_locations", id, { code: loc.code, from: loc, to: { kind, zone, active, hazmat } });
  revalidatePath(BACK);
  done(BACK, `Saved bin ${loc.code}.`);
}

export async function saveErpSettings(fd: FormData) {
  const user = await requirePerm("erp.settings");
  const limit = num(fd.get("adjust_approval_limit"));
  const shelf = num(fd.get("default_min_shelf_life_days"));
  if (!(limit >= 0) || !(shelf >= 0)) fail(BACK, "Enter numbers of 0 or more.");
  setErpSetting("adjust_approval_limit", limit);
  setErpSetting("default_min_shelf_life_days", Math.round(shelf));
  await audit(user, "erp.settings.update", "erp_settings", null, { adjust_approval_limit: limit, default_min_shelf_life_days: shelf });
  revalidatePath(BACK);
  done(BACK, "Settings saved.");
}
