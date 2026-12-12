"use client";
import { useEffect, useRef, useState } from "react";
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
 * In-page camera: tap the shutter as many times as needed (six sides, label, logger, damage…), then save them all
 * at once. The phone's own camera app (file input with capture) only returns one photo per opening.
 */
function BurstCamera({ onDone, onClose }: { onDone: (files: File[]) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [shots, setShots] = useState<{ file: File; url: string }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let off = false;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 2560 }, height: { ideal: 1440 } }, audio: false })
      .then(async (st) => {
        if (off) { st.getTracks().forEach((t) => t.stop()); return; }
        stream = st;
        video.current!.srcObject = st;
        await video.current!.play().catch(() => {});
      })
      .catch((e) => setErr(/Permission|NotAllowed/i.test(String(e?.name) + String(e?.message)) ? "Camera permission was refused. Allow the camera for this site, or use “Choose photos”." : "The camera could not be started on this device: use “Choose photos”."));
    return () => { off = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  // Free the previews when the camera closes.
  const urls = useRef<string[]>([]);
  useEffect(() => { urls.current = shots.map((x) => x.url); }, [shots]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const snap = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const scale = Math.min(1, 2000 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
    c.toBlob((b) => {
      if (!b) return;
      const file = new File([b], `box-photo-${Date.now()}.jpg`, { type: "image/jpeg" });
      setShots((s0) => [...s0, { file, url: URL.createObjectURL(b) }]);
    }, "image/jpeg", 0.85);
    setFlash(true);
    navigator.vibrate?.(40);
    setTimeout(() => setFlash(false), 120);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <div className="relative flex-1 overflow-hidden">
        <video ref={video} className="h-full w-full object-contain" muted playsInline />
        {flash && <div className="absolute inset-0 bg-white/60" />}
        {err && <p className="absolute inset-x-4 top-4 rounded-xl bg-danger p-3 font-medium">{err}</p>}
        <p className="absolute inset-x-0 top-3 text-center text-sm">Tap the white button for each photo: top, bottom, 4 sides, label, seal, logger, damage.</p>
      </div>
      {shots.length > 0 && (
        <div className="flex gap-2 overflow-x-auto bg-black/80 p-2">
          {shots.map((x, i) => (
            <button key={x.url} type="button" onClick={() => setShots((s0) => s0.filter((_, k) => k !== i))} className="relative shrink-0" aria-label={`Remove photo ${i + 1}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={x.url} alt="" className="h-16 w-16 rounded object-cover" />
              <span className="absolute -top-1 -right-1 rounded-full bg-danger px-1.5 text-xs">✕</span>
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-3 p-4 pb-8">
        <button type="button" onClick={onClose} className="min-h-12 rounded-xl border border-white/40 px-4 font-semibold">Cancel</button>
        <button type="button" onClick={snap} disabled={!!err} aria-label="Take photo" className="size-20 rounded-full border-4 border-white bg-white/90 active:scale-95 disabled:opacity-40" />
        <button type="button" onClick={() => onDone(shots.map((x) => x.file))} disabled={!shots.length} className="min-h-12 rounded-xl bg-accent px-4 font-semibold text-accent-ink disabled:opacity-40">
          Save {shots.length || ""}
        </button>
      </div>
    </div>
  );
}

/**
 * One button: take or choose any number of photos (all six sides, label, logger, damage…). They are saved at once,
 * and all of them are merged into one PDF headed with the product name and NDC.
 */
export function BoxPhotos({ entity, entityId, photos, pdfHref, canUpload }: { entity: string; entityId: string; photos: Photo[]; pdfHref: string; canUpload: boolean }) {
  const router = useRouter();
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [burst, setBurst] = useState(false);

  const send = async (list: FileList | File[] | null) => {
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
    router.refresh();
  };

  return (
    <div className="space-y-3">
      {canUpload && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setBurst(true)} disabled={!!busy && busy.startsWith("Saving")}
            className="inline-flex min-h-14 items-center gap-2 rounded-xl bg-accent px-5 text-lg font-semibold text-accent-ink disabled:opacity-60">📷 Take photos</button>
          <button type="button" onClick={() => pick.current?.click()} disabled={!!busy && busy.startsWith("Saving")}
            className="inline-flex min-h-14 items-center rounded-xl border border-line px-4 font-semibold hover:bg-surface-2">Choose photos</button>
          <input ref={pick} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => send(e.currentTarget.files)} />
          {busy && <span role="status" className="font-medium text-ink-2">{busy}</span>}
        </div>
      )}
      {burst && <BurstCamera onClose={() => setBurst(false)} onDone={(files) => { setBurst(false); send(files); }} />}
      {err && <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 font-medium text-danger">{err}</p>}
      <p className="text-sm text-ink-3">Take all six sides (top, bottom, front, back, left, right), plus the label, seal, logger and any damage. “Take photos” keeps the camera open: tap for each photo, then Save. “Choose photos” picks several from the gallery.</p>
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
