"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { uploadPhotos } from "@/lib/actions/files";

export type Photo = { id: string; name: string };

/** Turns any photo the browser can show (JPEG, PNG, HEIC on iPhone…) into a JPEG of at most 2000 px. */
async function toJpeg(file: File): Promise<File> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!bmp) return file;
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.82));
  return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
}

/**
 * One button: take or choose any number of photos (all six sides, label, logger, damage…). They are saved at once,
 * and all of them are merged into one PDF headed with the product name and NDC.
 */
export function BoxPhotos({ entity, entityId, photos, pdfHref, canUpload }: { entity: string; entityId: string; photos: Photo[]; pdfHref: string; canUpload: boolean }) {
  const router = useRouter();
  const pick = useRef<HTMLInputElement>(null);
  const cam = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const send = async (list: FileList | null) => {
    if (!list?.length) return;
    setErr(null);
    const files = [...list];
    let done = 0;
    try {
      for (let i = 0; i < files.length; i += 4) {
        setBusy(`Saving ${Math.min(i + 4, files.length)} of ${files.length}…`);
        const fd = new FormData();
        fd.set("entity", entity);
        fd.set("entity_id", entityId);
        fd.set("kind", "Box photo");
        for (const f of files.slice(i, i + 4)) fd.append("file", await toJpeg(f));
        const r = await uploadPhotos(fd);
        done += r.ok;
        if (r.error) { setErr(r.error); break; }
      }
    } catch {
      setErr("Upload failed. Check the connection and try again.");
    }
    setBusy(done ? `✓ ${done} photo(s) saved` : null);
    if (pick.current) pick.current.value = "";
    if (cam.current) cam.current.value = "";
    router.refresh();
  };

  return (
    <div className="space-y-3">
      {canUpload && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => pick.current?.click()} disabled={!!busy && busy.startsWith("Saving")}
            className="inline-flex min-h-14 items-center gap-2 rounded-xl bg-accent px-5 text-lg font-semibold text-accent-ink disabled:opacity-60">📷 Add photos</button>
          <button type="button" onClick={() => cam.current?.click()} disabled={!!busy && busy.startsWith("Saving")}
            className="inline-flex min-h-14 items-center rounded-xl border border-line px-4 font-semibold hover:bg-surface-2">Take one now</button>
          <input ref={pick} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => send(e.currentTarget.files)} />
          <input ref={cam} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => send(e.currentTarget.files)} />
          {busy && <span role="status" className="font-medium text-ink-2">{busy}</span>}
        </div>
      )}
      {err && <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 font-medium text-danger">{err}</p>}
      <p className="text-sm text-ink-3">Take all six sides (top, bottom, front, back, left, right), plus the label, seal, logger and any damage. Choose as many as you like: they save by themselves.</p>
      {photos.length > 0 && (
        <>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {photos.map((p) => (
              <li key={p.id}>
                <a href={`/files/${p.id}`} target="_blank">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/files/${p.id}`} alt={p.name} loading="lazy" className="aspect-square w-full rounded-lg border border-line object-cover" />
                </a>
              </li>
            ))}
          </ul>
          <a href={pdfHref} target="_blank" className="inline-flex min-h-12 items-center rounded-xl border border-line px-4 font-semibold text-accent hover:bg-surface-2">
            Open all {photos.length} photo(s) as one PDF
          </a>
        </>
      )}
    </div>
  );
}
