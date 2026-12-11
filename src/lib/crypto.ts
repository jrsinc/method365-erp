import "server-only";
import crypto from "node:crypto";

// Same as the CRM's src/lib/auth/crypto.ts (only what the ERP needs).
export const randomToken = () => crypto.randomBytes(32).toString("base64url");
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/** Constant-time string compare (for the sign-in state check). */
export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
