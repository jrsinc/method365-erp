import { redirect } from "next/navigation";

/** Redirect back with a message shown at the top of the page (?ok=… or ?err=…). */
export function done(path: string, msg: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}ok=${encodeURIComponent(msg)}`);
}
export function fail(path: string, msg: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}err=${encodeURIComponent(msg)}`);
}

export const num = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? "").trim());
  return Number.isFinite(n) ? n : NaN;
};
export const text = (v: FormDataEntryValue | null, max = 500) => String(v ?? "").trim().slice(0, max);
export const opt = (v: FormDataEntryValue | null, max = 500) => text(v, max) || null;
