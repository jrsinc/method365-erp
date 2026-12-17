import "server-only";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import fs from "node:fs";
import crypto from "node:crypto";
import { EXPECTED_CRM_SCHEMA_VERSION, ERP_SCHEMA_VERSION, SchemaMismatchError } from "./schema";

/**
 * Shared database (copied from the CRM's src/lib/db.ts, trimmed).
 *
 * Differences from the CRM, on purpose:
 *  - The ERP never creates the database and never runs the CRM's schema, seed or migrations.
 *  - It checks the CRM schema version on open and again every minute, and stops if it changes.
 *  - It creates and migrates only its own erp_* tables.
 */

const g = globalThis as unknown as { __erpDb?: DatabaseSync; __erpSchemaCheckedAt?: number };

export function databasePath() {
  const p = process.env.DATABASE_PATH;
  if (!p) throw new Error("DATABASE_PATH is not set. Point it at the CRM's database file (see .env.example).");
  return p;
}

function crmSchemaVersion(db: DatabaseSync) {
  return Number((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
}

/** Throws SchemaMismatchError when the CRM's version is not the one this build expects. */
export function checkCrmSchema(db: DatabaseSync = getDb()) {
  const v = crmSchemaVersion(db);
  if (v !== EXPECTED_CRM_SCHEMA_VERSION) throw new SchemaMismatchError(v);
  g.__erpSchemaCheckedAt = Date.now();
}

export function getDb(): DatabaseSync {
  const cached = g.__erpDb;
  if (cached) {
    // The CRM may be updated while the ERP keeps running: re-check the version at most once a minute.
    if (!g.__erpSchemaCheckedAt || Date.now() - g.__erpSchemaCheckedAt > 60_000) checkCrmSchema(cached);
    return cached;
  }
  const file = databasePath();
  if (!fs.existsSync(file)) throw new Error(`The database file was not found at DATABASE_PATH (${file}). The ERP never creates it: start the CRM first.`);
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY;");
  try {
    checkCrmSchema(db);
    migrateErp(db);
  } catch (e) {
    db.close();
    throw e;
  }
  g.__erpDb = db;
  return db;
}

/** The ERP's own tables. Only erp_* names here: shared tables belong to the CRM. */
function migrateErp(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS erp_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const row = db.prepare("SELECT value FROM erp_meta WHERE key = 'schema_version'").get() as { value: string } | undefined;
  const current = row ? Number(row.value) : 0;
  if (current > ERP_SCHEMA_VERSION) {
    throw new Error(`The ERP tables are at version ${current}, newer than this ERP build (${ERP_SCHEMA_VERSION}). Deploy the newer ERP release.`);
  }
  if (current < 1) {
    db.exec(`
      -- ERP sign-in sessions. Each one is tied to the CRM session that handed it over, so signing out of the CRM
      -- (or the CRM revoking a user's sessions) also ends the ERP session.
      CREATE TABLE IF NOT EXISTS erp_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        crm_session_hash TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        ip TEXT,
        user_agent TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        last_seen_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_erp_sessions_user ON erp_sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_erp_sessions_crm ON erp_sessions(crm_session_hash);
    `);
  }
  if (current < 2) {
    db.exec(`
      -- ERP settings (approval limit, default shelf life...). Key/value like the CRM's settings table.
      CREATE TABLE IF NOT EXISTS erp_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

      -- Document numbers (GRN-2026-00001, ADJ-2026-00001...).
      CREATE TABLE IF NOT EXISTS erp_numbering (entity TEXT PRIMARY KEY, prefix TEXT NOT NULL, next_number INTEGER NOT NULL DEFAULT 1, padding INTEGER NOT NULL DEFAULT 5);

      CREATE TABLE IF NOT EXISTS erp_warehouses (
        id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, address TEXT,
        active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Bins / locations. kind = what may be stored there (status colour), zone = temperature zone (OPS-004).
      CREATE TABLE IF NOT EXISTS erp_locations (
        id TEXT PRIMARY KEY, warehouse_id TEXT NOT NULL REFERENCES erp_warehouses(id),
        code TEXT NOT NULL, kind TEXT NOT NULL, zone TEXT NOT NULL, hazmat INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1, notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (warehouse_id, code)
      );

      -- Warehouse data for a CRM product (the product itself stays in the CRM).
      CREATE TABLE IF NOT EXISTS erp_items (
        product_id TEXT PRIMARY KEY REFERENCES products(id),
        gtin TEXT UNIQUE, zone TEXT, lot_controlled INTEGER NOT NULL DEFAULT 1, serial_controlled INTEGER NOT NULL DEFAULT 0,
        min_shelf_life_days INTEGER, reorder_point REAL, reorder_qty REAL, preferred_supplier_id TEXT,
        country_of_origin TEXT, hazmat INTEGER NOT NULL DEFAULT 0, units_per_case REAL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')), updated_by TEXT
      );

      CREATE TABLE IF NOT EXISTS erp_lots (
        id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id), lot TEXT NOT NULL,
        expiry TEXT, mfg_date TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (product_id, lot)
      );

      -- Goods receipts (FRM/OPS/007 Goods Receipt Report).
      CREATE TABLE IF NOT EXISTS erp_receipts (
        id TEXT PRIMARY KEY, number TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'Draft',
        warehouse_id TEXT NOT NULL REFERENCES erp_warehouses(id), po_id TEXT, supplier_id TEXT,
        receipt_date TEXT NOT NULL DEFAULT (date('now')),
        shipper TEXT, carrier TEXT, awb TEXT, seal_no TEXT,
        logger TEXT, logger_result TEXT, vehicle_ok TEXT, vehicle_note TEXT, stock_type TEXT NOT NULL DEFAULT 'New',
        address_ok INTEGER, asl_ok INTEGER, coa_attached INTEGER, t3_attached INTEGER, po_on_dn INTEGER, damage INTEGER,
        kit_range TEXT, seq_range TEXT, remarks TEXT,
        created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')),
        received_by TEXT, received_at TEXT, qa_by TEXT, qa_at TEXT, qa_note TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_erp_receipts_po ON erp_receipts(po_id);

      CREATE TABLE IF NOT EXISTS erp_receipt_lines (
        id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL REFERENCES erp_receipts(id) ON DELETE CASCADE,
        po_item_id TEXT, product_id TEXT NOT NULL, lot_id TEXT REFERENCES erp_lots(id),
        qty REAL NOT NULL, unit_cost REAL, currency TEXT, expiry_ok INTEGER, location_id TEXT REFERENCES erp_locations(id),
        serials TEXT, decision TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_erp_receipt_lines_receipt ON erp_receipt_lines(receipt_id);
      CREATE INDEX IF NOT EXISTS idx_erp_receipt_lines_po_item ON erp_receipt_lines(po_item_id);

      -- Stock on hand. One row per product + lot + location + status + receipt (cost layer, for FIFO value).
      CREATE TABLE IF NOT EXISTS erp_stock (
        id TEXT PRIMARY KEY, product_id TEXT NOT NULL, lot_id TEXT REFERENCES erp_lots(id),
        location_id TEXT NOT NULL REFERENCES erp_locations(id), status TEXT NOT NULL,
        qty REAL NOT NULL, unit_cost REAL, currency TEXT, received_at TEXT NOT NULL, receipt_line_id TEXT,
        CHECK (qty >= 0)
      );
      CREATE INDEX IF NOT EXISTS idx_erp_stock_product ON erp_stock(product_id, status);
      CREATE INDEX IF NOT EXISTS idx_erp_stock_location ON erp_stock(location_id);

      -- Every stock movement (the inventory ledger). Never updated or deleted.
      CREATE TABLE IF NOT EXISTS erp_movements (
        id TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT (datetime('now')), user_id TEXT NOT NULL,
        type TEXT NOT NULL, product_id TEXT NOT NULL, lot_id TEXT,
        from_location_id TEXT, to_location_id TEXT, from_status TEXT, to_status TEXT,
        qty REAL NOT NULL, unit_cost REAL, ref_type TEXT, ref_id TEXT, ref_number TEXT, reason TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_erp_movements_product ON erp_movements(product_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_erp_movements_ref ON erp_movements(ref_type, ref_id);
      CREATE TRIGGER IF NOT EXISTS erp_movements_no_update BEFORE UPDATE ON erp_movements
        BEGIN SELECT RAISE(ABORT, 'Stock movements cannot be changed.'); END;
      CREATE TRIGGER IF NOT EXISTS erp_movements_no_delete BEFORE DELETE ON erp_movements
        BEGIN SELECT RAISE(ABORT, 'Stock movements cannot be deleted.'); END;

      -- Stock adjustments with reason, reference and approval above the set value.
      CREATE TABLE IF NOT EXISTS erp_adjustments (
        id TEXT PRIMARY KEY, number TEXT UNIQUE, stock_id TEXT NOT NULL,
        product_id TEXT NOT NULL, lot_id TEXT, location_id TEXT NOT NULL,
        qty_before REAL NOT NULL, qty_after REAL NOT NULL, value REAL, reason TEXT NOT NULL, reference TEXT,
        status TEXT NOT NULL, requested_by TEXT NOT NULL, requested_at TEXT NOT NULL DEFAULT (datetime('now')),
        decided_by TEXT, decided_at TEXT, decision_note TEXT
      );

      -- Electronic signatures (OPS-023): who, meaning, when, and a hash of what was signed.
      CREATE TABLE IF NOT EXISTS erp_signatures (
        id TEXT PRIMARY KEY, entity TEXT NOT NULL, entity_id TEXT NOT NULL, user_id TEXT NOT NULL,
        user_name TEXT NOT NULL, meaning TEXT NOT NULL, signed_at TEXT NOT NULL DEFAULT (datetime('now')),
        record_hash TEXT NOT NULL, note TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_erp_signatures_entity ON erp_signatures(entity, entity_id);
      CREATE TRIGGER IF NOT EXISTS erp_signatures_no_update BEFORE UPDATE ON erp_signatures
        BEGIN SELECT RAISE(ABORT, 'Signatures cannot be changed.'); END;
      CREATE TRIGGER IF NOT EXISTS erp_signatures_no_delete BEFORE DELETE ON erp_signatures
        BEGIN SELECT RAISE(ABORT, 'Signatures cannot be deleted.'); END;

      -- Files (CoA, photos, logger data, T3, signed scans). Stored on disk under ERP_FILES_DIR.
      CREATE TABLE IF NOT EXISTS erp_files (
        id TEXT PRIMARY KEY, entity TEXT NOT NULL, entity_id TEXT NOT NULL, kind TEXT NOT NULL,
        filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, path TEXT NOT NULL,
        uploaded_by TEXT NOT NULL, uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_erp_files_entity ON erp_files(entity, entity_id);

      INSERT OR IGNORE INTO erp_numbering(entity, prefix) VALUES ('receipt', 'GRN-'), ('adjustment', 'ADJ-');
      INSERT OR IGNORE INTO erp_settings(key, value) VALUES ('adjust_approval_limit', '500'), ('default_min_shelf_life_days', '180');
    `);
  }
  if (current < 3) {
    db.exec(`
      -- Customer GDP qualification, kept by QA in the ERP until the CRM has its own field (CRM-CHANGES.md).
      CREATE TABLE IF NOT EXISTS erp_customers (
        account_id TEXT PRIMARY KEY, qa_status TEXT NOT NULL DEFAULT 'Not qualified', note TEXT,
        updated_by TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      -- Shipments (FRM/OPS/019 Distribution Checklist): one per hand-over, against a CRM sales order.
      CREATE TABLE IF NOT EXISTS erp_shipments (
        id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, so_id TEXT NOT NULL, warehouse_id TEXT NOT NULL REFERENCES erp_warehouses(id),
        status TEXT NOT NULL DEFAULT 'Picking',
        temp_class TEXT, requestor TEXT, request_date TEXT, client_docs TEXT, trd_required INTEGER NOT NULL DEFAULT 0, trd_qty INTEGER,
        s2 TEXT, s3 TEXT, s4 TEXT,
        trd_serial TEXT, trd_on_at TEXT, carrier TEXT, waybill TEXT, invoice_no TEXT, notes TEXT, qa_note TEXT,
        created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')),
        picked_by TEXT, picked_at TEXT, checked_by TEXT, checked_at TEXT, packed_by TEXT, packed_at TEXT, shipped_by TEXT, shipped_at TEXT,
        cancelled_by TEXT, cancelled_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_erp_shipments_so ON erp_shipments(so_id);

      -- What to pick: a reservation on one stock row (lot + bin), FEFO. Reserved stock can't be moved or adjusted.
      CREATE TABLE IF NOT EXISTS erp_picks (
        id TEXT PRIMARY KEY, shipment_id TEXT NOT NULL REFERENCES erp_shipments(id), so_item_id TEXT NOT NULL,
        product_id TEXT NOT NULL, stock_id TEXT, lot_id TEXT, location_id TEXT NOT NULL, qty REAL NOT NULL CHECK (qty > 0),
        scanned_qty REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'Reserved'
      );
      CREATE INDEX IF NOT EXISTS idx_erp_picks_stock ON erp_picks(stock_id, status);
      CREATE INDEX IF NOT EXISTS idx_erp_picks_shipment ON erp_picks(shipment_id);

      INSERT OR IGNORE INTO erp_numbering(entity, prefix) VALUES ('shipment', 'SHP-');
    `);
  }
  if (current < 4) {
    // Stock rows are split, merged and used up, so an adjustment must not hold a foreign key to one (it keeps
    // product, lot and bin itself). Rebuild erp_adjustments without it, keeping the data.
    const fk = db.prepare("SELECT 1 FROM pragma_foreign_key_list('erp_adjustments') WHERE \"table\" = 'erp_stock'").get();
    if (fk) {
      db.exec(`
        BEGIN;
        CREATE TABLE erp_adjustments_new (
          id TEXT PRIMARY KEY, number TEXT UNIQUE, stock_id TEXT NOT NULL,
          product_id TEXT NOT NULL, lot_id TEXT, location_id TEXT NOT NULL,
          qty_before REAL NOT NULL, qty_after REAL NOT NULL, value REAL, reason TEXT NOT NULL, reference TEXT,
          status TEXT NOT NULL, requested_by TEXT NOT NULL, requested_at TEXT NOT NULL DEFAULT (datetime('now')),
          decided_by TEXT, decided_at TEXT, decision_note TEXT
        );
        INSERT INTO erp_adjustments_new SELECT id, number, stock_id, product_id, lot_id, location_id, qty_before, qty_after, value, reason, reference,
          status, requested_by, requested_at, decided_by, decided_at, decision_note FROM erp_adjustments;
        DROP TABLE erp_adjustments;
        ALTER TABLE erp_adjustments_new RENAME TO erp_adjustments;
        COMMIT;
      `);
    }
  }
  if (current < 5) {
    // Receiving: box check first (outside of the shipment), data-logger number, DSCSA / EPCIS received, and the
    // serials an EPCIS file says were shipped (to match against what is scanned).
    const cols = new Set((db.prepare("SELECT name FROM pragma_table_info('erp_receipts')").all() as { name: string }[]).map((c) => c.name));
    const add = (c: string, t: string) => { if (!cols.has(c)) db.exec(`ALTER TABLE erp_receipts ADD COLUMN ${c} ${t}`); };
    add("logger_no", "TEXT"); add("epcis_received", "INTEGER"); add("box_count", "INTEGER"); add("box_note", "TEXT");
    add("box_checked_by", "TEXT"); add("box_checked_at", "TEXT");
    db.exec(`
      CREATE TABLE IF NOT EXISTS erp_epcis_items (
        id TEXT PRIMARY KEY, receipt_id TEXT NOT NULL REFERENCES erp_receipts(id) ON DELETE CASCADE, file_id TEXT,
        gtin TEXT NOT NULL, serial TEXT NOT NULL, lot TEXT, expiry TEXT, parent TEXT, event_time TEXT,
        UNIQUE (receipt_id, gtin, serial)
      );
      CREATE INDEX IF NOT EXISTS idx_erp_epcis_items_receipt ON erp_epcis_items(receipt_id);
    `);
  }
  if (current < 6) {
    // Extra barcodes per item: comparator / foreign-market GTINs and EANs, PZN, national numbers (GS1 AI 710–715)…
    // Linked by a person at receiving ("this code is this product") and audited.
    db.exec(`
      CREATE TABLE IF NOT EXISTS erp_item_codes (
        code TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id), kind TEXT NOT NULL,
        created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_erp_item_codes_product ON erp_item_codes(product_id);
    `);
    // Receiving without a PO: the person to tell (the PO is linked later).
    const cols = db.prepare("PRAGMA table_info(erp_receipts)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "notify_to")) db.exec("ALTER TABLE erp_receipts ADD COLUMN notify_to TEXT");
  }
  if (current < 7) {
    db.exec(`
      -- Temperature monitoring (SOP OPS-004 5.10, Annexures 1-2; FRM/OPS/017).
      CREATE TABLE IF NOT EXISTS erp_temp_points (
        id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, warehouse_id TEXT NOT NULL REFERENCES erp_warehouses(id),
        area TEXT, profile TEXT NOT NULL, rh INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS erp_temp_readings (
        point_id TEXT NOT NULL REFERENCES erp_temp_points(id), reading_at TEXT NOT NULL, temp REAL, rh REAL,
        source TEXT NOT NULL, file_id TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (point_id, reading_at)
      );
      CREATE TABLE IF NOT EXISTS erp_temp_daily (
        id TEXT PRIMARY KEY, point_id TEXT NOT NULL REFERENCES erp_temp_points(id), day TEXT NOT NULL,
        tmin REAL, tmax REAL, tavg REAL, rhmin REAL, rhmax REAL, rhavg REAL, source TEXT NOT NULL,
        performed_by TEXT, performed_at TEXT, remarks TEXT, UNIQUE (point_id, day)
      );
      CREATE TABLE IF NOT EXISTS erp_temp_alarms (
        id TEXT PRIMARY KEY, point_id TEXT NOT NULL REFERENCES erp_temp_points(id), kind TEXT NOT NULL,
        started_at TEXT NOT NULL, ended_at TEXT, level TEXT NOT NULL, min_value REAL, max_value REAL, minutes INTEGER NOT NULL DEFAULT 0,
        excursion INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL,
        ops_by TEXT, ops_at TEXT, ops_note TEXT, qa_by TEXT, qa_at TEXT, qa_note TEXT,
        deviation_no TEXT, hold_applied INTEGER NOT NULL DEFAULT 0, hold_released INTEGER NOT NULL DEFAULT 0, held_ids TEXT, status TEXT NOT NULL DEFAULT 'Open',
        UNIQUE (point_id, kind, started_at)
      );
      CREATE INDEX IF NOT EXISTS idx_erp_temp_alarms_status ON erp_temp_alarms(status);
      CREATE TABLE IF NOT EXISTS erp_temp_reviews (
        id TEXT PRIMARY KEY, warehouse_id TEXT NOT NULL REFERENCES erp_warehouses(id), month TEXT NOT NULL,
        om_by TEXT, om_at TEXT, qa_by TEXT, qa_at TEXT, UNIQUE (warehouse_id, month)
      );

      -- Reusable validated shippers (SOP OPS-034; FRM/OPS/050).
      CREATE TABLE IF NOT EXISTS erp_shippers (
        id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, model TEXT, status TEXT NOT NULL DEFAULT 'Ready', uses INTEGER NOT NULL DEFAULT 0,
        notes TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS erp_shipper_cycles (
        id TEXT PRIMARY KEY, shipper_id TEXT NOT NULL REFERENCES erp_shippers(id),
        out_date TEXT NOT NULL, out_ok INTEGER NOT NULL, shipment_ref TEXT, shipment_id TEXT, out_by TEXT NOT NULL, out_at TEXT NOT NULL,
        in_date TEXT, in_ok INTEGER, in_by TEXT, in_at TEXT,
        cleaned INTEGER, inspected INTEGER, defects INTEGER, decision TEXT, remarks TEXT, done_by TEXT, done_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_erp_shipper_cycles_shipper ON erp_shipper_cycles(shipper_id);
    `);
  }
  if (current < 8) {
    // SOP OPS-003 v3.0 receiving checks: dedusting, damage noted on the AWB, delivery note vs PO, logger excursion,
    // and which QA notices were already sent for a receipt (each once).
    for (const col of ["dedusted INTEGER", "damage_on_awb INTEGER", "dn_matches INTEGER", "logger_excursion INTEGER", "discrepancy_note TEXT", "qa_told TEXT"]) {
      if (!(db.prepare("SELECT 1 FROM pragma_table_info('erp_receipts') WHERE name = ?").get(col.split(" ")[0]))) db.exec(`ALTER TABLE erp_receipts ADD COLUMN ${col}`);
    }
  }
  if (current < 9) {
    db.exec(`
      -- Returns from sites and clients (SOP OPS-010 / OPS-011; FRM/OPS/023 Clinical Supplies Return Form and
      -- FRM/OPS/020 Return Reconciliation Log). The number (RET-…) is the return GRN.
      CREATE TABLE IF NOT EXISTS erp_returns (
        id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'Notified',
        warehouse_id TEXT NOT NULL REFERENCES erp_warehouses(id), account_id TEXT, shipment_id TEXT,
        client_name TEXT, protocol TEXT, sponsor TEXT, site_id TEXT, site_name TEXT, pi_name TEXT, pharmacist TEXT,
        site_address TEXT, contact_person TEXT, contact_details TEXT, email TEXT, phone TEXT,
        purpose TEXT, purpose_other TEXT, material_type TEXT, storage_temp TEXT, shippers INTEGER, handling TEXT,
        ship_date TEXT, waybill TEXT, carrier TEXT, notify_to TEXT,
        delivery_date TEXT, shippers_received INTEGER, logger TEXT, logger_no TEXT, logger_temp TEXT,
        excursion INTEGER, excursion_details TEXT, condition_ok INTEGER, spillage INTEGER, client_approval TEXT,
        arrived_by TEXT, arrived_at TEXT, recon_due TEXT, recon_remarks TEXT, client_informed INTEGER,
        received_by TEXT, received_at TEXT, qa_by TEXT, qa_at TEXT, qa_note TEXT,
        disposition_asked_by TEXT, disposition_asked_at TEXT, disposition_ref TEXT, qa_told TEXT,
        created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')), cancelled_by TEXT, cancelled_at TEXT, cancel_reason TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_erp_returns_status ON erp_returns(status);

      -- kind 'expected' = what the site says it sent (FRM/OPS/023 section 2);
      -- kind 'received' = what was counted on arrival (section 4), each put away in a red returns bin.
      CREATE TABLE IF NOT EXISTS erp_return_lines (
        id TEXT PRIMARY KEY, return_id TEXT NOT NULL REFERENCES erp_returns(id) ON DELETE CASCADE, kind TEXT NOT NULL,
        product_id TEXT NOT NULL, lot TEXT, expiry TEXT, kit TEXT, qty REAL NOT NULL CHECK (qty > 0), use_state TEXT,
        sealed INTEGER, damaged INTEGER, contaminated INTEGER, remark TEXT, location_id TEXT REFERENCES erp_locations(id), lot_id TEXT,
        created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_erp_return_lines_return ON erp_return_lines(return_id, kind);

      INSERT OR IGNORE INTO erp_numbering(entity, prefix) VALUES ('return', 'RET-');
    `);
    // Returned stock remembers the return line it came back with (like receipt_line_id for receipts).
    if (!db.prepare("SELECT 1 FROM pragma_table_info('erp_stock') WHERE name = 'return_line_id'").get()) db.exec("ALTER TABLE erp_stock ADD COLUMN return_line_id TEXT");
  }
  if (current < 10) {
    db.exec(`
      -- Disposition and destruction (SOP OPS-012; FRM/OPS/047 Customer Product Disposition Record and
      -- FRM/OPS/009 Certificate of Destruction). One record per customer request; each line is one stock row.
      CREATE TABLE IF NOT EXISTS erp_dispositions (
        id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'Draft',
        warehouse_id TEXT NOT NULL REFERENCES erp_warehouses(id), account_id TEXT, return_id TEXT REFERENCES erp_returns(id),
        client_name TEXT, protocol TEXT, notes TEXT,
        customer_rep TEXT, approval_date TEXT, approval_ref TEXT,
        prepared_by TEXT, prepared_at TEXT, verified_by TEXT, verified_at TEXT,
        picked_by TEXT, picked_at TEXT, ops_checked_by TEXT, ops_checked_at TEXT, qa_by TEXT, qa_at TEXT,
        vendor_id TEXT, legal_ref TEXT, dispatch_date TEXT, dispatch_ref TEXT, dispatched_by TEXT, dispatched_at TEXT,
        cert_no TEXT, cert_date TEXT, remarks TEXT, cert_reviewed_by TEXT, cert_reviewed_at TEXT, cert_qa_by TEXT, cert_qa_at TEXT,
        cod_sent_date TEXT, cod_sent_ref TEXT,
        returned_date TEXT, returned_carrier TEXT, returned_waybill TEXT, returned_by TEXT, returned_at TEXT,
        created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')),
        closed_at TEXT, cancelled_by TEXT, cancelled_at TEXT, cancel_reason TEXT
      );
      CREATE TABLE IF NOT EXISTS erp_disposition_lines (
        id TEXT PRIMARY KEY, disposition_id TEXT NOT NULL REFERENCES erp_dispositions(id) ON DELETE CASCADE,
        stock_id TEXT NOT NULL, product_id TEXT NOT NULL, lot_id TEXT, location_id TEXT NOT NULL, status_from TEXT NOT NULL,
        qty REAL NOT NULL CHECK (qty > 0), return_line_id TEXT, decision TEXT, done_at TEXT,
        created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_erp_disposition_lines_disp ON erp_disposition_lines(disposition_id);
      CREATE INDEX IF NOT EXISTS idx_erp_disposition_lines_stock ON erp_disposition_lines(stock_id);

      INSERT OR IGNORE INTO erp_numbering(entity, prefix) VALUES ('disposition', 'DSP-');
    `);
  }
  if (current < 11) {
    // Receiving step by step (one question per screen): which steps are answered or skipped, and how many different
    // products the person said are in the box.
    for (const col of ["wizard_done TEXT", "product_types INTEGER"]) {
      if (!(db.prepare("SELECT 1 FROM pragma_table_info('erp_receipts') WHERE name = ?").get(col.split(" ")[0]))) db.exec(`ALTER TABLE erp_receipts ADD COLUMN ${col}`);
    }
  }
  if (current < 12) {
    // Shipper's Letter of Instructions per shipment: the boxes as saved (JSON); without a row it is filled automatically.
    db.exec(`CREATE TABLE IF NOT EXISTS erp_slis (
      shipment_id TEXT PRIMARY KEY REFERENCES erp_shipments(id) ON DELETE CASCADE,
      data TEXT NOT NULL,
      updated_by TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`);
  }
  if (current < 13) {
    // QA reject at receipt: what happens to the goods (back to the supplier, or kept in the reject area until the
    // supplier decides), whether a replacement is coming (the PO line stays open for it), and the return shipment.
    for (const col of ["reject_action TEXT", "replacement INTEGER", "returned_by TEXT", "returned_at TEXT", "return_ref TEXT"]) {
      if (!(db.prepare("SELECT 1 FROM pragma_table_info('erp_receipt_lines') WHERE name = ?").get(col.split(" ")[0]))) db.exec(`ALTER TABLE erp_receipt_lines ADD COLUMN ${col}`);
    }
  }
  if (current < 14) {
    // Packs found damaged at receiving go straight to a red bin (not to QA) and back to the supplier.
    for (const col of ["damaged INTEGER", "damage_note TEXT", "supplier_return_id TEXT"]) {
      if (!(db.prepare("SELECT 1 FROM pragma_table_info('erp_receipt_lines') WHERE name = ?").get(col.split(" ")[0]))) db.exec(`ALTER TABLE erp_receipt_lines ADD COLUMN ${col}`);
    }
    db.exec(`
      -- Return to supplier (RTS): rejected or damaged goods of a receipt going back, under the supplier's RA.
      CREATE TABLE IF NOT EXISTS erp_supplier_returns (
        id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'Awaiting RA',
        receipt_id TEXT REFERENCES erp_receipts(id), po_id TEXT, supplier_id TEXT, warehouse_id TEXT NOT NULL REFERENCES erp_warehouses(id),
        reason TEXT, supplier_told_by TEXT, supplier_told_at TEXT, supplier_contact TEXT,
        ra_number TEXT, ra_date TEXT, ra_by TEXT, ra_at TEXT, ship_to TEXT,
        checklist TEXT, checked_by TEXT, checked_at TEXT,
        carrier TEXT, waybill TEXT, shipped_by TEXT, shipped_at TEXT, notes TEXT,
        created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_erp_supplier_returns_status ON erp_supplier_returns(status);
      -- Customer credit notes (after a customer rejects / returns a shipment).
      CREATE TABLE IF NOT EXISTS erp_credit_notes (
        id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'Draft',
        return_id TEXT REFERENCES erp_returns(id), shipment_id TEXT, so_id TEXT, account_id TEXT,
        bill_to TEXT, currency TEXT, reason TEXT, lines TEXT NOT NULL DEFAULT '[]', total REAL NOT NULL DEFAULT 0,
        issued_by TEXT, issued_at TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT OR IGNORE INTO erp_numbering(entity, prefix) VALUES ('supplier_return', 'RTS-'), ('credit_note', 'CN-');
    `);
  }
  if (current < 15) {
    // ERP access roles live in the ERP (not the CRM). Every CRM user can open the ERP; the ERP role decides the modules.
    db.exec(`
      CREATE TABLE IF NOT EXISTS erp_roles (
        key TEXT PRIMARY KEY, label TEXT NOT NULL, description TEXT, permissions TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT
      );
      CREATE TABLE IF NOT EXISTS erp_user_roles (
        user_id TEXT PRIMARY KEY, role_key TEXT NOT NULL REFERENCES erp_roles(key), set_by TEXT, set_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT OR IGNORE INTO erp_roles(key, label, description, permissions) VALUES
        ('BASIC', 'Basic (view only)', 'Every user without another ERP role: can open the ERP and look up stock, items and reports.', '["erp.view"]');
    `);
    // One-time copy of today's ERP permissions from the CRM roles, so nobody loses access on the switch-over.
    const crmRoles = db.prepare("SELECT key, label, permissions FROM roles").all() as { key: string; label: string; permissions: string }[];
    const addRole = db.prepare("INSERT OR IGNORE INTO erp_roles(key, label, permissions) VALUES (?,?,?)");
    const kept = new Set<string>();
    for (const r of crmRoles) {
      if (r.key === "SUPER_ADMIN") continue;
      let perms: string[] = [];
      try { const v = JSON.parse(r.permissions); perms = v === "*" ? ["*"] : Array.isArray(v) ? v.filter((x: unknown) => typeof x === "string" && x.startsWith("erp.")) : []; } catch { /* none */ }
      if (perms.includes("*")) perms = ["*"];
      if (!perms.length || (perms.length === 1 && perms[0] === "erp.view")) continue;
      addRole.run(r.key, r.label, JSON.stringify(perms));
      kept.add(r.key);
    }
    const setUser = db.prepare("INSERT OR IGNORE INTO erp_user_roles(user_id, role_key, set_by) VALUES (?,?,'migration')");
    for (const u of db.prepare("SELECT id, role FROM users").all() as { id: string; role: string }[]) if (kept.has(u.role)) setUser.run(u.id, u.role);
  }
  db.prepare("INSERT INTO erp_meta(key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(String(ERP_SCHEMA_VERSION));
}

export type Row = Record<string, unknown>;
export type Params = SQLInputValue[];

// node:sqlite returns null-prototype rows; copy them into plain objects so they can be passed to Client Components.
const stmts = new WeakMap<DatabaseSync, Map<string, ReturnType<DatabaseSync["prepare"]>>>();
function prep(sql: string) {
  const db = getDb();
  let m = stmts.get(db);
  if (!m) { m = new Map(); stmts.set(db, m); }
  let st = m.get(sql);
  if (!st) {
    if (m.size >= 500) m.clear();
    st = db.prepare(sql);
    m.set(sql, st);
  }
  return st;
}

export function all<T = Row>(sql: string, ...params: Params): T[] {
  return prep(sql).all(...params).map((r) => ({ ...r })) as T[];
}
export function get<T = Row>(sql: string, ...params: Params): T | undefined {
  const r = prep(sql).get(...params);
  return r ? ({ ...r } as T) : undefined;
}
export function run(sql: string, ...params: Params) {
  return prep(sql).run(...params);
}

let depth = 0;
/** BEGIN IMMEDIATE so a write never deadlocks against the CRM writing at the same time (busy_timeout waits). */
export function tx<T>(fn: () => T): T {
  const db = getDb();
  if (depth > 0) return fn();
  db.exec("BEGIN IMMEDIATE");
  depth++;
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  } finally {
    depth--;
  }
}

export const newId = () => crypto.randomUUID();
/** SQLite datetime text in UTC, like the CRM ("YYYY-MM-DD HH:MM:SS"). */
export const sqlDate = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
