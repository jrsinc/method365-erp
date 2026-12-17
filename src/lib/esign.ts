import "server-only";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { get, newId, run } from "./db";
import { audit } from "./audit";
import type { SessionUser } from "./auth/session";

/**
 * Electronic signature (OPS-023 / Part 11): the signer types their own password at the moment of signing, and the
 * signature records the meaning, full name, date-time and a hash of the record as signed.
 * Signatures can't be changed or deleted (database triggers).
 */
export const MEANINGS = {
  received: "Received and checked by",
  qa_approved: "Approved by (QA)",
  qa_rejected: "Rejected by (QA)",
  returned_supplier: "Rejected goods returned to the supplier by",
  rts_checked: "Return to supplier checked (distribution checklist) by",
  rts_shipped: "Shipped back to the supplier by",
  damaged_split: "Damaged packs set aside at receipt by",
  credit_issued: "Credit note issued by",
  adjust_requested: "Adjustment performed by",
  adjust_approved: "Adjustment approved by",
  adjust_rejected: "Adjustment rejected by",
  hold: "Placed on hold by (QA)",
  release_hold: "Released from hold by (QA)",
  picked: "Picked by (Operations)",
  qa_checked: "Inspected by (QA)",
  qa_check_failed: "Inspection failed (QA)",
  packed: "Packing performed by",
  shipped: "Shipped by (Operations)",
  customer_qualified: "Customer qualification set by (QA)",
  temp_ack_ops: "Alarm acknowledged and reviewed by (Operations)",
  temp_ack_qa: "Alarm reviewed and approved by (QA)",
  temp_hold: "Area stock placed on hold after excursion by (QA)",
  temp_release: "Area stock released after excursion by (QA)",
  temp_review_om: "Reviewed by Operation Manager",
  temp_review_qa: "Reviewed and approved by QA",
  return_received: "Reconciliation receiving done by",
  return_qa: "Checked and approved by (QA)",
  disp_prepared: "Prepared by (Project Manager)",
  disp_verified: "Verified by (Warehouse member)",
  destr_picked: "Material picked by (Operation)",
  destr_verified: "Material verified by (Operation)",
  destr_qa: "Verified and approved by (QA)",
  destr_dispatched: "Handed to the destruction vendor by",
  cod_reviewed: "Reviewed by (Operations)",
  cod_approved: "Approved by (Quality Assurance)",
  disp_returned: "Returned to the customer by (Operations)",
} as const;
export type Meaning = keyof typeof MEANINGS;

export async function passwordOk(user: SessionUser, pw: unknown) {
  const s = typeof pw === "string" ? pw : "";
  if (!s) return false;
  const hash = get<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ? AND active = 1", user.id)?.password_hash;
  return !!hash && (await bcrypt.compare(s, hash));
}

export const recordHash = (data: unknown) => crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex");

/** Checks the password; on failure audits and returns false. On success the caller signs with sign() inside its tx. */
export async function verifySigner(user: SessionUser, pw: unknown, entity: string, entityId: string) {
  if (await passwordOk(user, pw)) return true;
  await audit(user, "erp.esign.failed", entity, entityId, { reason: "password check failed" });
  return false;
}

export function sign(user: SessionUser, entity: string, entityId: string, meaning: Meaning, data: unknown, note?: string | null) {
  run(
    "INSERT INTO erp_signatures(id, entity, entity_id, user_id, user_name, meaning, record_hash, note) VALUES (?,?,?,?,?,?,?,?)",
    newId(), entity, entityId, user.id, user.name, MEANINGS[meaning], recordHash(data), note ?? null,
  );
}

export type Signature = { user_id: string; user_name: string; meaning: string; signed_at: string; note: string | null };
