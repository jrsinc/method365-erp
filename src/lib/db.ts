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
