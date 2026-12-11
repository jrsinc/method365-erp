// Seed a TEST copy of the shared database with data for trying the ERP (receiving, QA, stock, reports).
//   node --env-file=.env.local scripts/seed-test-data.mjs
// Refuses to run unless DATABASE_PATH's file name contains "test". Safe to run twice (it skips what exists).
// Also writes test-barcodes.html next to the database: open it and scan the codes from the screen or a printout.
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import bwipjs from "bwip-js/node";

const dbPath = process.env.DATABASE_PATH;
if (!dbPath || !/test/i.test(path.basename(dbPath))) {
  console.error("Refusing: DATABASE_PATH must point at a TEST copy whose file name contains 'test'.");
  process.exit(1);
}
const db = new DatabaseSync(dbPath);
const one = (sql, ...a) => db.prepare(sql).get(...a);
const run = (sql, ...a) => db.prepare(sql).run(...a);
if (!one("SELECT 1 FROM sqlite_master WHERE name = 'erp_items'")) {
  console.error("Start the ERP once first (npm run dev) so it creates its erp_ tables, then run this again.");
  process.exit(1);
}

const check = (d) => { let s = 0; [...d].reverse().forEach((c, i) => (s += +c * (i % 2 ? 1 : 3))); return String((10 - (s % 10)) % 10); };
const gtin = (body13) => body13 + check(body13);
const nextCrm = (entity) => {
  const n = one("SELECT prefix, next_number, padding FROM numbering WHERE entity = ?", entity);
  run("UPDATE numbering SET next_number = next_number + 1 WHERE entity = ?", entity);
  return n.prefix + String(n.next_number).padStart(n.padding, "0");
};
const iso = (days) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);

db.exec("BEGIN");
// Supplier (Approved, so receiving is allowed) and one that is blocked (receiving refused).
let sup = one("SELECT id FROM suppliers WHERE name = 'TEST Pharma Supplies'");
if (!sup) {
  sup = { id: randomUUID() };
  run("INSERT INTO suppliers(id, number, name, status, city, country, created_at, updated_at) VALUES (?,?,?,?,?,?,datetime('now'),datetime('now'))",
    sup.id, nextCrm("suppliers"), "TEST Pharma Supplies", "Approved", "Newark", "United States");
}
if (!one("SELECT 1 FROM suppliers WHERE name = 'TEST Blocked Supplier'")) {
  const id = randomUUID();
  run("INSERT INTO suppliers(id, number, name, status, created_at, updated_at) VALUES (?,?,?,?,datetime('now'),datetime('now'))", id, nextCrm("suppliers"), "TEST Blocked Supplier", "Blocked");
  const po = randomUUID();
  run("INSERT INTO purchase_orders(id, number, supplier_id, status, order_date, currency, created_at, updated_at) VALUES (?,?,?,?,date('now'),'USD',datetime('now'),datetime('now'))", po, nextCrm("purchase_orders"), id, "Sent");
}

const PRODUCTS = [
  { name: "TEST Insulin pen 100 U/mL", ndc: "0002-8215-01", temp: "Refrigerated (2–8 °C)", cost: 42.5, qty: 40, lot: "INS24A", exp: iso(400), case: 10 },
  { name: "TEST Paracetamol 500 mg tablets", ndc: "0045-0496-60", temp: "Room temperature (15–25 °C)", cost: 3.2, qty: 200, lot: "PCM778", exp: iso(700), case: 50 },
  { name: "TEST Vaccine vial (short expiry)", ndc: "0006-4999-00", temp: "Refrigerated (2–8 °C)", cost: 18, qty: 20, lot: "VAC-SHORT", exp: iso(60), case: 10 },
];
const made = [];
for (const p of PRODUCTS) {
  let row = one("SELECT id FROM products WHERE name = ?", p.name);
  if (!row) {
    row = { id: randomUUID() };
    run(`INSERT INTO products(id, number, name, manufacturer, status, material_id_type, material_id, uom, temp_requirement, unit_cost, currency, weight_g, length_cm, width_cm, height_cm, active, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,datetime('now'),datetime('now'))`,
      row.id, nextCrm("products"), p.name, "TEST Manufacturer", "Active", "NDC", p.ndc, "EA", p.temp, p.cost, "USD", 120, 10, 5, 5);
  }
  const g = gtin("003" + p.ndc.replace(/\D/g, ""));
  if (!one("SELECT 1 FROM erp_items WHERE product_id = ?", row.id))
    run("INSERT INTO erp_items(product_id, gtin, zone, lot_controlled, min_shelf_life_days, reorder_point, reorder_qty, preferred_supplier_id, country_of_origin, units_per_case) VALUES (?,?,?,?,?,?,?,?,?,?)",
      row.id, g, p.temp, 1, 90, p.qty, p.qty, sup.id, "United States", p.case);
  made.push({ ...p, id: row.id, gtin: g });
}

// An open PO (Sent) for all three products.
if (!one("SELECT 1 FROM purchase_orders WHERE supplier_id = ? AND notes = 'ERP test PO'", sup.id)) {
  const po = randomUUID();
  run("INSERT INTO purchase_orders(id, number, supplier_id, status, order_date, expected_date, currency, notes, created_at, updated_at) VALUES (?,?,?,?,date('now'),date('now','+7 days'),'USD','ERP test PO',datetime('now'),datetime('now'))",
    po, nextCrm("purchase_orders"), sup.id, "Sent");
  made.forEach((p, i) => run("INSERT INTO purchase_order_items(id, purchase_order_id, product_id, description, material_id_type, material_id, manufacturer, uom, quantity, unit_price, position) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    randomUUID(), po, p.id, p.name, "NDC", p.ndc, "TEST Manufacturer", "EA", p.qty, p.cost, i));
}

// A customer (not yet QA-qualified: QA qualifies it in Ship) with a Confirmed sales order.
let acc = one("SELECT id FROM accounts WHERE name = 'TEST City Hospital Pharmacy'");
if (!acc) {
  acc = { id: randomUUID() };
  run("INSERT INTO accounts(id, number, name, type, city, country, created_at, updated_at) VALUES (?,?,?,?,?,?,datetime('now'),datetime('now'))",
    acc.id, nextCrm("accounts"), "TEST City Hospital Pharmacy", "Customer", "Boston", "United States");
}
if (!one("SELECT 1 FROM sales_orders WHERE account_id = ? AND notes = 'ERP test SO'", acc.id)) {
  const so = randomUUID();
  run(`INSERT INTO sales_orders(id, number, account_id, status, order_date, customer_po, currency, bill_to, ship_to, expected_ship_date, notes, created_at, updated_at)
       VALUES (?,?,?,?,date('now'),?,'USD',?,?,date('now','+3 days'),'ERP test SO',datetime('now'),datetime('now'))`,
    so, nextCrm("sales_orders"), acc.id, "Confirmed", "HOSP-PO-778", "TEST City Hospital, Accounts Payable\n10 Main St, Boston MA 02110, United States",
    "TEST City Hospital Pharmacy, Receiving Dock B\n10 Main St, Boston MA 02110, United States");
  [[made[0], 12], [made[1], 50]].forEach(([p, q], i) => run(
    "INSERT INTO sales_order_items(id, sales_order_id, product_id, description, material_id_type, material_id, manufacturer, uom, quantity, unit_price, position) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    randomUUID(), so, p.id, p.name, "NDC", p.ndc, "TEST Manufacturer", "EA", q, p.cost * 1.3, i));
}

// Warehouse MAIN with colour-coded bins in two temperature zones.
let wh = one("SELECT id FROM erp_warehouses WHERE code = 'MAIN'");
if (!wh) { wh = { id: randomUUID() }; run("INSERT INTO erp_warehouses(id, code, name, address) VALUES (?,?,?,?)", wh.id, "MAIN", "Main warehouse (TEST)", "1 Test Street, Newark NJ"); }
const BINS = [
  ["Q-RT-0", "Quarantine", "Room temperature (15–25 °C)"], ["A-RT-0", "Released", "Room temperature (15–25 °C)"], ["X-RT-0", "Expired", "Room temperature (15–25 °C)"],
  ["Q-FR-0", "Quarantine", "Refrigerated (2–8 °C)"], ["A-FR-0", "Released", "Refrigerated (2–8 °C)"], ["X-FR-0", "Expired", "Refrigerated (2–8 °C)"],
];
for (const [prefix, kind, zone] of BINS)
  for (let n = 1; n <= 3; n++)
    if (!one("SELECT 1 FROM erp_locations WHERE warehouse_id = ? AND code = ?", wh.id, prefix + n))
      run("INSERT INTO erp_locations(id, warehouse_id, code, kind, zone) VALUES (?,?,?,?,?)", randomUUID(), wh.id, prefix + n, kind, zone);
db.exec("COMMIT");

// Test barcodes page.
const svg = (bcid, text) => bwipjs.toSVG({ bcid, text, scale: 3, includetext: bcid === "code128", textxalign: "center" });
const yymmdd = (d) => d.slice(2).replace(/-/g, "");
const cards = made.map((p) => `
  <div class="c"><h3>${p.name}</h3><p>GTIN ${p.gtin} · lot ${p.lot} · exp ${p.exp} · order ${p.qty}</p>
  <div class="dm">${svg("gs1datamatrix", `(01)${p.gtin}(17)${yymmdd(p.exp)}(10)${p.lot}`)}</div>
  <p>Pack with serial: </p><div class="dm">${svg("gs1datamatrix", `(01)${p.gtin}(17)${yymmdd(p.exp)}(10)${p.lot}(21)SN${Math.floor(Math.random() * 1e6)}`)}</div>
  <p>Typed form for a keyboard test: <code>(01)${p.gtin}(17)${yymmdd(p.exp)}(10)${p.lot}</code></p></div>`).join("");
const bins = BINS.map(([p]) => `<div class="b">${svg("code128", p + "1")}</div>`).join("");
const out = path.join(path.dirname(dbPath), "test-barcodes.html");
fs.writeFileSync(out, `<!doctype html><meta charset="utf-8"><title>ERP test barcodes</title>
<style>body{font-family:Arial;margin:20px}.c{border:1px solid #ccc;padding:12px;margin:10px 0;break-inside:avoid}.dm svg{width:140px;height:140px}.b{display:inline-block;margin:10px}.b svg{height:70px}</style>
<h1>ERP test barcodes (test data only)</h1><p>Scan with the camera button on Receive, or type the bracketed text.</p>${cards}<h2>Bin labels</h2>${bins}`);
console.log(`Seeded ${dbPath}\n  supplier: TEST Pharma Supplies (Approved) + TEST Blocked Supplier\n  customer: TEST City Hospital Pharmacy with a Confirmed SO (QA must qualify the customer in Ship)\n  products: ${made.length}, PO with ${made.length} lines, warehouse MAIN with ${BINS.length * 3} bins\n  barcodes: ${out}`);
