import "server-only";
import { headers } from "next/headers";
import { get, run } from "./db";

/**
 * Writes to the CRM's shared audit trail (copied from the CRM's src/lib/audit.ts, trimmed). The table is
 * append-only: the database refuses edits and deletes. ERP actions start with "erp." so they can be filtered.
 * Never pass passwords, tokens or file contents in `detail`.
 */
const FAILED_ACTION = /(\.failed|\.denied|mismatch|\.locked)$/;

async function requestInfo() {
  try {
    const h = await headers();
    const ip = h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? null;
    return { ip, ua: h.get("user-agent")?.slice(0, 300) ?? null };
  } catch {
    return { ip: null, ua: null };
  }
}

export async function audit(
  user: { id: string; email: string } | null,
  action: string,
  entity?: string | null,
  entityId?: string | null,
  detail?: string | Record<string, unknown> | null,
) {
  const d = detail && typeof detail === "object" ? detail : null;
  const role = user?.id ? get<{ role: string }>("SELECT role FROM users WHERE id = ?", user.id)?.role ?? null : null;
  const failed = FAILED_ACTION.test(action);
  const error = failed ? String(d?.reason ?? d?.error ?? (typeof detail === "string" ? detail : "")).slice(0, 300) || null : null;
  const { ip, ua } = await requestInfo();
  run(
    "INSERT INTO audit_log(user_id, user_email, action, entity, entity_id, detail, ip, role, subject_id, result, error, user_agent) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
    user?.id ?? null,
    user?.email ?? null,
    action,
    entity ?? null,
    entityId ?? null,
    detail == null ? null : typeof detail === "string" ? detail : JSON.stringify(detail),
    ip,
    role,
    user?.id ?? null,
    failed ? "failed" : "ok",
    error,
    ua,
  );
}
