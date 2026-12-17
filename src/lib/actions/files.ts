"use server";
import { revalidatePath } from "next/cache";
import { requireUser, can } from "../auth/dal";
import { audit } from "../audit";
import { done, fail, text } from "../flash";
import { saveFile } from "../files";
import { safeNext } from "../auth/config";

/** Which entities accept uploads, and who may upload. Files can't be deleted (GxP record); upload a corrected one. */
const ENTITIES: Record<string, (u: Parameters<typeof can>[0]) => boolean> = {
  erp_receipts: (u) => can(u, "erp.receive") || can(u, "erp.qa"),
  erp_shipments: (u) => can(u, "erp.ship") || can(u, "erp.qa"),
  erp_returns: (u) => can(u, "erp.receive") || can(u, "erp.qa"),
  erp_dispositions: (u) => can(u, "erp.store") || can(u, "erp.qa"),
  erp_supplier_returns: (u) => can(u, "erp.store") || can(u, "erp.receive") || can(u, "erp.qa"),
  erp_credit_notes: (u) => can(u, "erp.ship") || can(u, "erp.approve"),
};

export async function uploadFile(fd: FormData) {
  const user = await requireUser();
  const entity = text(fd.get("entity"));
  const entityId = text(fd.get("entity_id"));
  const back = safeNext(text(fd.get("back")));
  const kind = text(fd.get("kind"), 40) || "Other";
  if (!ENTITIES[entity]?.(user)) fail(back, "You can't upload files here.");
  // Several files at once (all the documents that came with a delivery).
  const files = fd.getAll("file").filter((f): f is File => f instanceof File && f.size > 0).slice(0, 20);
  if (!files.length) fail(back, "Choose a file.");
  const names: string[] = [];
  for (const file of files) {
    const saved = await saveFile(file, entity, entityId, kind, user.id);
    if (typeof saved === "string") fail(back, names.length ? `Uploaded ${names.join(", ")}; ${file.name}: ${saved}` : saved);
    await audit(user, "erp.file.upload", entity, entityId, { file: saved.filename, kind, size: saved.size, sha256: saved.sha256 });
    names.push(saved.filename);
  }
  revalidatePath(back);
  done(back, `Uploaded ${names.length === 1 ? names[0] : `${names.length} files`}.`);
}

/**
 * Several photos at once from the phone (already turned into JPEG by the browser). Returns a result instead of
 * redirecting, so the page can upload in batches and then refresh.
 */
export async function uploadPhotos(fd: FormData): Promise<{ ok: number; error?: string }> {
  const user = await requireUser();
  const entity = text(fd.get("entity"));
  const entityId = text(fd.get("entity_id"));
  const kind = text(fd.get("kind"), 40) || "Box photo";
  if (!ENTITIES[entity]?.(user)) return { ok: 0, error: "You can't upload files here." };
  const files = fd.getAll("file").filter((f): f is File => f instanceof File && f.size > 0).slice(0, 10);
  let ok = 0;
  for (const file of files) {
    const saved = await saveFile(file, entity, entityId, kind, user.id);
    if (typeof saved === "string") return { ok, error: `${file.name}: ${saved}` };
    await audit(user, "erp.file.upload", entity, entityId, { file: saved.filename, kind, size: saved.size, sha256: saved.sha256 });
    ok++;
  }
  return { ok };
}
