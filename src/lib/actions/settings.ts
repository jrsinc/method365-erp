"use server";
import { revalidatePath } from "next/cache";
import { requirePerm } from "../auth/dal";
import { all, get, newId, run, tx } from "../db";
import { audit } from "../audit";
import { done, fail, num, opt, text } from "../flash";
import { LOCATION_KIND_NAMES, binPrefix, ZONES, type LocationKind } from "../inventory/constants";
import { setErpSetting } from "../erp-settings";
import { activePeople, setReceivingWatchers } from "../notify";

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
 * Adds bins in bulk, numbered on from the last one: BIN-AMB-001, BIN-AMB-002 …
 * Or a single typed code when "How many" is empty.
 */
export async function addLocations(fd: FormData) {
  const user = await requirePerm("erp.settings");
  const warehouseId = text(fd.get("warehouse_id"));
  const kind = text(fd.get("kind")) as LocationKind;
  const zone = text(fd.get("zone"));
  const hazmat = fd.get("hazmat") === "on" ? 1 : 0;
  if (!get("SELECT 1 FROM erp_warehouses WHERE id = ?", warehouseId)) fail(BACK, "Choose a warehouse.");
  if (!LOCATION_KIND_NAMES.includes(kind)) fail(BACK, "Choose what the bins are for.");
  if (!(ZONES as readonly string[]).includes(zone)) fail(BACK, "Choose a temperature zone.");
  // Bin names: BIN-<zone>-<type>-001, e.g. BIN-AMB-001 (store), BIN-COLD-QRN-001 (quarantine), BIN-AMB-REJ-001 (red).
  // The admin may type another prefix, or one full code (with "How many" empty).
  const typed = text(fd.get("prefix"), 30).toUpperCase().replace(/\s+/g, "").replace(/[^A-Z0-9-]/g, "");
  const prefix = typed || binPrefix(zone, kind);
  const count = num(fd.get("count"));
  const taken = all<{ code: string }>("SELECT code FROM erp_locations WHERE warehouse_id = ?", warehouseId).map((r) => r.code);
  let codes: string[];
  if (typed && fd.get("count") === "") codes = [typed];
  else {
    const n = Number.isInteger(count) && count > 0 ? count : 1;
    if (n > 200) fail(BACK, "Add up to 200 bins at a time.");
    const last = Math.max(0, ...taken.filter((c) => c.startsWith(prefix) && /^\d+$/.test(c.slice(prefix.length))).map((c) => Number(c.slice(prefix.length))));
    const start = Number.isInteger(num(fd.get("from"))) && num(fd.get("from")) > 0 ? num(fd.get("from")) : last + 1;
    codes = Array.from({ length: n }, (_, i) => `${prefix}${String(start + i).padStart(3, "0")}`);
  }
  const existing = new Set(taken);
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

/** People told about every goods receipt (in the CRM bell): new receipts without a PO, and every posted receipt. */
export async function saveReceivingWatchers(fd: FormData) {
  const user = await requirePerm("erp.settings");
  const ok = new Set(activePeople().map((p) => p.id));
  const ids = fd.getAll("user").map(String).filter((x) => ok.has(x)).slice(0, 20);
  setReceivingWatchers(ids);
  await audit(user, "erp.settings.update", "erp_settings", "receiving_notify", { users: ids.length });
  revalidatePath(BACK);
  done(BACK, "Saved: who is told about receipts.");
}
