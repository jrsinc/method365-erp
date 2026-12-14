"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePerm } from "../auth/dal";
import { get, newId, run, tx } from "../db";
import { audit } from "../audit";
import { done, fail, num, opt, text } from "../flash";
import { CARRIERS, RETURN_MATERIAL_TYPES, RETURN_PURPOSES, RETURN_USE_STATES, YES_NO_NA } from "../inventory/constants";
import { StockError, getLocation, lotId, putawayProblem, returnStock } from "../inventory/stock";
import { getReturn, getReturnLines, reconcile, type Return } from "../inventory/returns";
import { nextNumber } from "../erp-settings";
import { sign, verifySigner } from "../esign";
import { addWorkingDays } from "../dates";
import { notifyPeople, qaPeople, receivingWatchers, watchers } from "../notify";

/**
 * Returns from sites and clients (SOP OPS-010 Return of Clinical Trial Material; OPS-011 Storage of Returned CTM).
 * Notice before anything is sent back → arrival (logger stopped and read, QA told) → count every unit against the
 * site's return form → post into a red returns bin (status Returned, never pickable) → QA inspection → the client is
 * asked for the disposition (destroy / store / return), which the disposition module (M7) carries out.
 */

const page = (id: string) => `/returns/${id}`;
const yn = (v: FormDataEntryValue | null) => (v === "yes" ? 1 : v === "no" ? 0 : null);
const pick = <T extends readonly string[]>(v: FormDataEntryValue | null, list: T) => {
  const s = text(v);
  return (list as readonly string[]).includes(s) ? s : null;
};
const isDate = (s: string | null) => !s || /^\d{4}-\d{2}-\d{2}$/.test(s);
const activeUser = (v: FormDataEntryValue | null) => { const s = text(v); return s && get("SELECT 1 FROM users WHERE id = ? AND active = 1", s) ? s : null; };

function openOr(id: string, statuses: string[]): Return {
  const r = getReturn(id);
  if (!r) fail("/returns", "Return not found.");
  if (!statuses.includes(r.status)) fail(page(id), `This return is ${r.status}: that step is closed.`);
  return r;
}

/** FRM/OPS/023 section 1 (study information, from the site) and the return notice details. */
const NOTICE: Record<string, (v: FormDataEntryValue | null) => string | number | null> = {
  client_name: (v) => opt(v, 160), protocol: (v) => opt(v, 80), sponsor: (v) => opt(v, 160), site_id: (v) => opt(v, 40), site_name: (v) => opt(v, 160),
  pi_name: (v) => opt(v, 120), pharmacist: (v) => opt(v, 120), site_address: (v) => opt(v, 500), contact_person: (v) => opt(v, 120),
  contact_details: (v) => opt(v, 200), email: (v) => opt(v, 160), phone: (v) => opt(v, 60),
  purpose: (v) => pick(v, RETURN_PURPOSES), purpose_other: (v) => opt(v, 200), material_type: (v) => pick(v, RETURN_MATERIAL_TYPES),
  storage_temp: (v) => opt(v, 120), shippers: (v) => (Number.isInteger(num(v)) && num(v) > 0 ? num(v) : null), handling: (v) => opt(v, 500),
  ship_date: (v) => opt(v, 10), waybill: (v) => opt(v, 60), carrier: (v) => opt(v, 60), notify_to: activeUser,
};

function readNotice(fd: FormData) {
  const v: Record<string, string | number | null> = {};
  for (const k of Object.keys(NOTICE)) if (fd.has(k)) v[k] = NOTICE[k](fd.get(k));
  return v;
}
function noticeProblem(v: Record<string, string | number | null>) {
  const missing = [!v.client_name && "client", !v.protocol && "protocol no.", !v.site_id && "site ID"].filter(Boolean);
  if (missing.length) return `Fill in: ${missing.join(", ")}.`;
  if (!isDate(v.ship_date as string | null)) return "Date of return shipment must be a date.";
  if (v.purpose === "Other" && !v.purpose_other) return "Say what the other purpose is.";
  return null;
}

/** OPS-010 5.1: the site or client tells the warehouse before returning anything. The notice is the return authorisation. */
export async function createReturn(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const warehouseId = text(fd.get("warehouse_id"));
  if (!get("SELECT 1 FROM erp_warehouses WHERE id = ? AND active = 1", warehouseId)) fail("/returns/new", "Choose the warehouse.");
  const accountId = text(fd.get("account_id")) || null;
  if (accountId && !get("SELECT 1 FROM accounts WHERE id = ?", accountId)) fail("/returns/new", "Client not found.");
  const shipmentId = text(fd.get("shipment_id")) || null;
  if (shipmentId && !get("SELECT 1 FROM erp_shipments WHERE id = ? AND status = 'Shipped'", shipmentId)) fail("/returns/new", "Original shipment not found.");
  const v = readNotice(fd);
  if (!v.client_name && accountId) v.client_name = get<{ name: string }>("SELECT name FROM accounts WHERE id = ?", accountId)?.name ?? null;
  const problem = noticeProblem(v);
  if (problem) fail("/returns/new", problem);
  const id = newId();
  let number = "";
  tx(() => {
    number = nextNumber("return");
    const keys = Object.keys(v);
    run(`INSERT INTO erp_returns(id, number, warehouse_id, account_id, shipment_id, created_by${keys.map((k) => `, ${k}`).join("")}) VALUES (?,?,?,?,?,?${keys.map(() => ",?").join("")})`,
      id, number, warehouseId, accountId, shipmentId, user.id, ...keys.map((k) => v[k]));
  });
  const told = notifyPeople([v.notify_to as string | null, ...receivingWatchers()],
    `Return notice ${number}: ${v.client_name}, protocol ${v.protocol}, site ${v.site_id}${v.ship_date ? `, shipping ${v.ship_date}` : ""}. Keep a returns bin free.`, page(id), user.id);
  await audit(user, "erp.return.notice", "erp_returns", id, { number, ...v, account: accountId, shipment: shipmentId, notified: told });
  redirect(page(id));
}

export async function saveReturnNotice(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("id"));
  openOr(id, ["Notified", "Receiving"]);
  const v = readNotice(fd);
  const problem = noticeProblem(v);
  if (problem) fail(page(id), problem);
  const keys = Object.keys(v);
  run(`UPDATE erp_returns SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`, ...keys.map((k) => v[k]), id);
  await audit(user, "erp.return.update", "erp_returns", id, v);
  revalidatePath(page(id));
  done(page(id), "Saved.");
}

type LineIn = Record<string, unknown>;
class LineProblem extends Error {}
function bad(msg: string): never { throw new LineProblem(msg); }
const s = (v: unknown, max = 80) => String(v ?? "").trim().slice(0, max);

/** One line of the site's list (section 2) or of what was counted (section 4). */
function prepareLine(r: Return, raw: LineIn, kind: "expected" | "received", seenKits: Set<string>) {
  const productId = s(raw.product_id, 60);
  const p = get<{ name: string }>("SELECT name FROM products WHERE id = ?", productId);
  if (!p) bad("Choose the product.");
  const item = get<{ lot_controlled: number; zone: string | null }>("SELECT lot_controlled, zone FROM erp_items WHERE product_id = ?", productId);
  const qty = Number(s(raw.qty, 12));
  if (!(qty > 0)) bad(`${p.name}: enter the quantity.`);
  const lot = s(raw.lot, 40) || null;
  const expiry = s(raw.expiry, 10) || null;
  if (!isDate(expiry)) bad(`${p.name}: expiry must be a date.`);
  const kit = s(raw.kit, 60) || null;
  const useState = pick(s(raw.use_state, 20), RETURN_USE_STATES);
  if (kit) {
    const k = `${productId}|${kit.toUpperCase()}`;
    if (seenKits.has(k) || get(`SELECT 1 FROM erp_return_lines WHERE return_id = ? AND kind = ? AND product_id = ? AND UPPER(kit) = ?`, r.id, kind, productId, kit.toUpperCase()))
      bad(`${p.name}: kit / ID ${kit} is already on this return.`);
    seenKits.add(k);
  }
  if (lot && expiry) {
    const known = get<{ expiry: string | null }>("SELECT expiry FROM erp_lots WHERE product_id = ? AND lot = ?", productId, lot);
    if (known?.expiry && known.expiry !== expiry) bad(`${p.name} lot ${lot}: our records say expiry ${known.expiry}, not ${expiry}. Check the label; a mismatch goes to QA.`);
  }
  if (kind === "expected") return { productId, name: p.name, qty, lot, expiry, kit, useState, sealed: null, damaged: null, contaminated: null, remark: s(raw.remark, 300) || null, locationId: null };

  if (!item) bad(`${p.name} isn't set up as an ERP item yet (Items): give it a storage zone first.`);
  if (item.lot_controlled && !lot) bad(`${p.name}: enter or scan the lot / batch.`);
  if (!useState) bad(`${p.name}${kit ? ` kit ${kit}` : ""}: choose unused / used / opened / partly used.`);
  const sealed = raw.sealed === "yes" ? 1 : raw.sealed === "no" ? 0 : null;
  const damaged = raw.damaged === "yes" ? 1 : raw.damaged === "no" ? 0 : null;
  if (sealed == null || damaged == null) bad(`${p.name}${kit ? ` kit ${kit}` : ""}: answer sealed and damaged (yes / no).`);
  const contaminated = raw.contaminated === "yes" ? 1 : 0;
  const remark = s(raw.remark, 300) || null;
  if ((damaged || contaminated) && !remark) bad(`${p.name}${kit ? ` kit ${kit}` : ""}: describe the damage or contamination in the remark.`);
  const locationId = s(raw.location_id, 60);
  const problem = putawayProblem(productId, getLocation(locationId), "Returned", null, r.id);
  if (problem) bad(`${p.name}: ${problem}`);
  return { productId, name: p.name, qty, lot, expiry, kit, useState, sealed, damaged, contaminated, remark, locationId };
}

async function addLines(fd: FormData, kind: "expected" | "received") {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("return_id"));
  const r = openOr(id, kind === "expected" ? ["Notified", "Receiving"] : ["Receiving"]);
  let rows: LineIn[];
  try { rows = JSON.parse(text(fd.get("batch"), 500000) || "[]"); } catch { rows = []; }
  if (!Array.isArray(rows) || !rows.length) {
    // A single line from the plain form.
    rows = [Object.fromEntries(["product_id", "qty", "lot", "expiry", "kit", "use_state", "sealed", "damaged", "contaminated", "remark", "location_id"].map((k) => [k, fd.get(k)]))];
  }
  if (rows.length > 300) fail(page(id), "Too many lines at once: add them in parts of 300.");
  const kits = new Set<string>();
  const plans: ReturnType<typeof prepareLine>[] = [];
  for (const [i, raw] of rows.entries()) {
    try { plans.push(prepareLine(r, raw, kind, kits)); } catch (e) {
      if (e instanceof LineProblem) fail(page(id), rows.length > 1 ? `Line ${i + 1}: ${e.message} Nothing was added: fix it in the list and add again.` : e.message);
      throw e;
    }
  }
  tx(() => {
    for (const p of plans) {
      run(`INSERT INTO erp_return_lines(id, return_id, kind, product_id, lot, expiry, kit, qty, use_state, sealed, damaged, contaminated, remark, location_id, created_by)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        newId(), id, kind, p.productId, p.lot, p.expiry, p.kit, p.qty, p.useState, p.sealed, p.damaged, p.contaminated, p.remark, p.locationId, user.id);
    }
  });
  await audit(user, kind === "expected" ? "erp.return.expected.add" : "erp.return.line.add", "erp_returns", id,
    { lines: plans.map((p) => ({ product: p.name, lot: p.lot, kit: p.kit, qty: p.qty, state: p.useState, sealed: p.sealed, damaged: p.damaged, contaminated: p.contaminated, location: p.locationId })) });
  // Broken or contaminated goods: the client is told (OPS-011 5.6, OPS-010 5.10).
  const hurt = plans.filter((p) => p.damaged || p.contaminated);
  if (hurt.length) tellQa(id, user.id, [["damaged", `DAMAGED / CONTAMINATED returned goods on ${r.number}: ${hurt.map((p) => `${p.name}${p.kit ? ` kit ${p.kit}` : ""}`).join(", ")}. Kept apart; tell the client.`, [...qaPeople(), r.notify_to]]]);
  revalidatePath(page(id));
  const units = plans.reduce((a, p) => a + p.qty, 0);
  done(page(id), `Added ${plans.length} line(s), ${units} unit(s).`);
}

export async function addExpectedLines(fd: FormData) { return addLines(fd, "expected"); }
export async function addReturnedLines(fd: FormData) { return addLines(fd, "received"); }

export async function removeReturnLine(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("return_id"));
  openOr(id, ["Notified", "Receiving"]);
  const lineId = text(fd.get("line_id"));
  const l = get<{ kind: string; qty: number; lot: string | null; kit: string | null }>("SELECT kind, qty, lot, kit FROM erp_return_lines WHERE id = ? AND return_id = ?", lineId, id);
  if (!l) fail(page(id), "Line not found.");
  run("DELETE FROM erp_return_lines WHERE id = ?", lineId);
  await audit(user, "erp.return.line.remove", "erp_returns", id, { line: lineId, ...l });
  revalidatePath(page(id));
  done(page(id), "Line removed.");
}

/** Sends each kind of notice once per return; keys are kept in qa_told. */
function tellQa(id: string, by: string, items: [string, string, (string | null)[]][]) {
  const r = getReturn(id);
  if (!r) return [];
  const sent = new Set((r.qa_told ?? "").split(",").filter(Boolean));
  const told: string[] = [];
  for (const [key, title, ids] of items) {
    if (sent.has(key)) continue;
    notifyPeople(ids, title, page(id), by);
    sent.add(key);
    told.push(key);
  }
  if (told.length) run("UPDATE erp_returns SET qa_told = ? WHERE id = ?", [...sent].join(","), id);
  return told;
}

/**
 * The return shipment is here (FRM/OPS/023 section 3). OPS-010 5.6: stop and read the logger, tell QA and everyone
 * concerned. OPS-011 5.5: reconciliation within 7 working days from receipt.
 */
export async function recordArrival(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("id"));
  const r = openOr(id, ["Notified", "Receiving"]);
  const v = {
    delivery_date: opt(fd.get("delivery_date"), 10), shippers_received: Number.isInteger(num(fd.get("shippers_received"))) && num(fd.get("shippers_received")) > 0 ? num(fd.get("shippers_received")) : null,
    carrier: pick(fd.get("carrier"), CARRIERS) ?? r.carrier, waybill: opt(fd.get("waybill"), 60) ?? r.waybill,
    logger: pick(fd.get("logger"), YES_NO_NA), logger_no: opt(fd.get("logger_no"), 80), logger_temp: opt(fd.get("logger_temp"), 120),
    excursion: yn(fd.get("excursion")), excursion_details: opt(fd.get("excursion_details"), 500),
    condition_ok: yn(fd.get("condition_ok")), spillage: yn(fd.get("spillage")), client_approval: opt(fd.get("client_approval"), 160),
  };
  const missing = [!v.delivery_date && "date of delivery", !v.logger && "temperature logger with the goods (yes / no / N/A)",
    v.logger === "Yes" && !v.logger_temp && "logger temperature at receipt", v.logger === "Yes" && v.excursion == null && "temperature excursion? (yes / no)",
    v.excursion === 1 && !v.excursion_details && "excursion details", v.condition_ok == null && "condition as described? (yes / no)",
    v.spillage == null && "spillage? (yes / no)"].filter(Boolean);
  const keys = Object.keys(v) as (keyof typeof v)[];
  run(`UPDATE erp_returns SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`, ...keys.map((k) => v[k]), id);
  if (!isDate(v.delivery_date)) fail(page(id), "Date of delivery must be a date.");
  if (missing.length) fail(page(id), `Fill in: ${missing.join(", ")}.`);
  const first = r.status === "Notified";
  run("UPDATE erp_returns SET status = 'Receiving', arrived_by = COALESCE(arrived_by, ?), arrived_at = COALESCE(arrived_at, datetime('now')), recon_due = ? WHERE id = ?",
    user.id, addWorkingDays(v.delivery_date!, 7), id);
  const what = `${r.number} (${r.client_name ?? ""}, protocol ${r.protocol ?? ""}, site ${r.site_id ?? ""})`;
  const qa = qaPeople();
  const told = tellQa(id, user.id, [
    ["arrival", `Return ${what} has arrived. QA inspection needed once it is counted.`, [...qa, r.notify_to]],
    ...(v.excursion === 1 ? [["excursion", `TEMPERATURE EXCURSION on return ${what}: ${v.excursion_details}. Goods kept in the returns area.`, [...qa, ...watchers("temperature_notify")]] as [string, string, string[]]] : []),
    ...(v.condition_ok === 0 ? [["condition", `Return ${what} did NOT arrive as described. Photos in the ERP; tell the client.`, [...qa, r.notify_to]] as [string, string, (string | null)[]]] : []),
    ...(v.spillage === 1 ? [["spillage", `SPILLAGE in return ${what}. Follow the spill procedure (OPS-020).`, [...qa, r.notify_to]] as [string, string, (string | null)[]]] : []),
  ]);
  await audit(user, first ? "erp.return.arrived" : "erp.return.update", "erp_returns", id, { ...v, recon_due: addWorkingDays(v.delivery_date!, 7), ...(told.length ? { told } : {}) });
  revalidatePath(page(id));
  done(page(id), first ? `Arrival recorded. QA is told. Count every unit against the site's form by ${addWorkingDays(v.delivery_date!, 7)} (7 working days).` : "Saved.");
}

/** Counting done: returned goods go into their red returns bin as Returned stock, and the return goes to QA. */
export async function postReturn(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("id"));
  const r = openOr(id, ["Receiving"]);
  const lines = getReturnLines(id);
  const received = lines.filter((l) => l.kind === "received");
  if (!received.length) fail(page(id), "Count and add what came back before posting.");
  if (!lines.some((l) => l.kind === "expected")) fail(page(id), "Enter the site's list (return form section 2) first, so it can be reconciled.");
  const remarks = opt(fd.get("recon_remarks"), 1000);
  const informed = fd.get("client_informed") === "yes" ? 1 : 0;
  run("UPDATE erp_returns SET recon_remarks = ?, client_informed = ? WHERE id = ?", remarks, informed, id);
  const rec = reconcile(r, lines);
  if ((rec.discrepancies.length || rec.damaged.length) && !remarks) fail(page(id), "There are discrepancies or damaged goods: write the reconciliation remarks (what was found and done).");
  if ((rec.discrepancies.length || rec.damaged.length) && !informed) fail(page(id), "Tell the client about the discrepancy / damage (OPS-011 5.3, 5.6), then tick that the client was informed.");
  if (!(await verifySigner(user, fd.get("password"), "erp_returns", id))) fail(page(id), "Wrong password: the return was not signed or posted.");
  try {
    tx(() => {
      if (get<{ status: string }>("SELECT status FROM erp_returns WHERE id = ?", id)?.status !== "Receiving") throw new StockError("This return was already posted.");
      for (const l of received) {
        const lid = l.lot ? lotId(l.product_id, l.lot, l.expiry, null) : null;
        run("UPDATE erp_return_lines SET lot_id = ? WHERE id = ?", lid, l.id);
        returnStock(user.id, { product_id: l.product_id, lot_id: lid, location_id: l.location_id!, qty: l.qty, return_line_id: l.id, return_id: id },
          { ref_type: "return", ref_id: id, ref_number: r.number, reason: l.use_state });
      }
      run("UPDATE erp_returns SET status = 'Awaiting QA', received_by = ?, received_at = datetime('now') WHERE id = ?", user.id, id);
      sign(user, "erp_returns", id, "return_received", { number: r.number, lines: received.map((l) => [l.product_id, l.lot, l.kit, l.qty, l.use_state, l.sealed, l.damaged, l.location_id]), discrepancies: rec.discrepancies });
    });
  } catch (e) {
    if (e instanceof StockError) fail(page(id), e.message);
    throw e;
  }
  const units = received.reduce((a, l) => a + l.qty, 0);
  notifyPeople([...qaPeople()], `Return ${r.number} counted (${units} unit(s)${rec.discrepancies.length ? `, ${rec.discrepancies.length} discrepanc${rec.discrepancies.length === 1 ? "y" : "ies"}` : ""}): ready for QA inspection.`, page(id), user.id);
  await audit(user, "erp.return.post", "erp_returns", id, { number: r.number, lines: received.length, units, discrepancies: rec.discrepancies, damaged: rec.damaged, client_informed: informed });
  revalidatePath("/returns");
  done(page(id), `Posted ${r.number}: ${units} unit(s) in the returns area as Returned. QA is told to inspect.`);
}

/** OPS-010 4.2 / OPS-011 5.1: QA inspects the returned goods and records the inspection / impact assessment. */
export async function qaInspectReturn(fd: FormData) {
  const user = await requirePerm("erp.qa");
  const id = text(fd.get("id"));
  const r = openOr(id, ["Awaiting QA"]);
  if (r.received_by === user.id) {
    await audit(user, "erp.qa.denied", "erp_returns", id, { reason: "four-eyes: same person counted the return" });
    fail(page(id), "You counted this return, so another QA person must inspect it (four-eyes rule).");
  }
  const note = opt(fd.get("qa_note"), 2000);
  if (!note) fail(page(id), "Write the inspection / impact assessment (condition, temperature, discrepancies, what you recommend).");
  if (!(await verifySigner(user, fd.get("password"), "erp_returns", id))) fail(page(id), "Wrong password: nothing was signed.");
  tx(() => {
    run("UPDATE erp_returns SET status = 'Awaiting disposition', qa_by = ?, qa_at = datetime('now'), qa_note = ? WHERE id = ?", user.id, note, id);
    sign(user, "erp_returns", id, "return_qa", { number: r.number, note }, note);
  });
  notifyPeople([r.notify_to, r.created_by, r.received_by], `Return ${r.number} inspected by QA. Ask ${r.client_name ?? "the client"} for the disposition (destroy / store / return).`, page(id), user.id);
  await audit(user, "erp.return.qa", "erp_returns", id, { number: r.number, note });
  revalidatePath("/quality");
  done(page(id), `${r.number} inspected. Ask the client for the disposition and record when you did.`);
}

/** OPS-010 5.11: after verification the client is asked what to do with the goods. */
export async function recordDispositionAsked(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("id"));
  const r = openOr(id, ["Awaiting disposition"]);
  const date = opt(fd.get("asked_date"), 10);
  const ref = opt(fd.get("asked_ref"), 200);
  if (!date || !isDate(date) || !ref) fail(page(id), "Enter the date and the reference (e.g. the e-mail subject) of the request to the client.");
  run("UPDATE erp_returns SET disposition_asked_by = ?, disposition_asked_at = ?, disposition_ref = ? WHERE id = ?", user.id, date, ref, id);
  await audit(user, "erp.return.disposition_asked", "erp_returns", id, { number: r.number, date, ref });
  revalidatePath(page(id));
  done(page(id), "Recorded. The goods stay in the returns area until the client's disposition is carried out.");
}

/** A notice that won't come (site cancelled), or one entered by mistake. Only before anything is posted. */
export async function cancelReturn(fd: FormData) {
  const user = await requirePerm("erp.receive");
  const id = text(fd.get("id"));
  const r = openOr(id, ["Notified", "Receiving"]);
  const reason = opt(fd.get("reason"), 300);
  if (!reason) fail(page(id), "Give the reason for cancelling.");
  run("UPDATE erp_returns SET status = 'Cancelled', cancelled_by = ?, cancelled_at = datetime('now'), cancel_reason = ? WHERE id = ?", user.id, reason, id);
  await audit(user, "erp.return.cancel", "erp_returns", id, { number: r.number, reason });
  revalidatePath("/returns");
  done(page(id), `${r.number} cancelled.`);
}
