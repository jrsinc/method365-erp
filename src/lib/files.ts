import "server-only";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { all, get, newId, run } from "./db";

/** Uploaded files live on disk under ERP_FILES_DIR (default ./data/files, never committed); the database keeps a record. */
export const filesDir = () => path.resolve(/*turbopackIgnore: true*/ process.env.ERP_FILES_DIR || path.join(process.cwd(), "data", "files"));
export const MAX_FILE = 15 * 1024 * 1024;
const TYPES: Record<string, string> = {
  "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic",
  "text/csv": "csv", "text/plain": "txt", "application/xml": "xml", "text/xml": "xml",
  "application/vnd.ms-excel": "xls", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};

export type FileRow = { id: string; entity: string; entity_id: string; kind: string; filename: string; mime: string; size: number; sha256: string; path: string; uploaded_by: string; uploaded_at: string; uploader?: string };

export async function saveFile(file: File, entity: string, entityId: string, kind: string, userId: string): Promise<FileRow | string> {
  if (!file || !file.size) return "Choose a file.";
  if (file.size > MAX_FILE) return "Files can be up to 15 MB.";
  const ext = TYPES[file.type];
  if (!ext) return "Allowed: PDF, photos (JPG, PNG, WEBP, HEIC), CSV, TXT, XML, Excel.";
  const buf = Buffer.from(await file.arrayBuffer());
  const id = newId();
  const sub = new Date().toISOString().slice(0, 7);
  const rel = path.join(/*turbopackIgnore: true*/ sub, `${id}.${ext}`);
  const abs = path.join(/*turbopackIgnore: true*/ filesDir(), rel);
  fs.mkdirSync(/*turbopackIgnore: true*/ path.dirname(abs), { recursive: true });
  fs.writeFileSync(/*turbopackIgnore: true*/ abs, buf, { flag: "wx" });
  const sha = crypto.createHash("sha256").update(buf).digest("hex");
  const name = path.basename(file.name).replace(/[^\w.\- ()]/g, "_").slice(0, 150) || `file.${ext}`;
  run("INSERT INTO erp_files(id, entity, entity_id, kind, filename, mime, size, sha256, path, uploaded_by) VALUES (?,?,?,?,?,?,?,?,?,?)",
    id, entity, entityId, kind, name, file.type, file.size, sha, rel, userId);
  return get<FileRow>("SELECT * FROM erp_files WHERE id = ?", id)!;
}

export const listFiles = (entity: string, entityId: string) =>
  all<FileRow>("SELECT f.*, u.name AS uploader FROM erp_files f LEFT JOIN users u ON u.id = f.uploaded_by WHERE entity = ? AND entity_id = ? ORDER BY uploaded_at", entity, entityId);

export function readFile(id: string): { row: FileRow; data: Buffer } | null {
  const row = get<FileRow>("SELECT * FROM erp_files WHERE id = ?", id);
  if (!row) return null;
  const abs = path.join(/*turbopackIgnore: true*/ filesDir(), row.path);
  if (!abs.startsWith(filesDir() + path.sep) || !fs.existsSync(/*turbopackIgnore: true*/ abs)) return null;
  return { row, data: fs.readFileSync(/*turbopackIgnore: true*/ abs) };
}
