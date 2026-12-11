"use client";
import { useRef, useState } from "react";
import { uploadFile } from "@/lib/actions/files";

export type Slot = { kind: string; label: string; fileId: string | null; count: number };

/** One tile per photo to take (e.g. the six sides of a box). Tapping opens the camera on phones; the photo uploads at once. */
export function PhotoSlots({ entity, entityId, back, slots, canUpload }: { entity: string; entityId: string; back: string; slots: Slot[]; canUpload: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {slots.map((s) => <SlotTile key={s.kind} slot={s} entity={entity} entityId={entityId} back={back} canUpload={canUpload} />)}
    </div>
  );
}

function SlotTile({ slot, entity, entityId, back, canUpload }: { slot: Slot; entity: string; entityId: string; back: string; canUpload: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const inner = (
    <>
      {slot.fileId ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/files/${slot.fileId}`} alt={slot.label} className="h-28 w-full rounded-lg object-cover" />
      ) : (
        <span className="flex h-28 w-full items-center justify-center rounded-lg bg-surface-2 text-3xl text-ink-3" aria-hidden>📷</span>
      )}
      <span className="mt-1 block text-sm font-semibold">{slot.label}</span>
      <span className={`block text-xs ${slot.fileId ? "text-good" : "text-ink-3"}`}>
        {busy ? "Uploading…" : slot.fileId ? `✓ ${slot.count > 1 ? `${slot.count} photos` : "Photo taken"}${canUpload ? " · tap to add" : ""}` : canUpload ? "Tap to take photo" : "No photo"}
      </span>
    </>
  );
  if (!canUpload) return <div className="rounded-xl border border-line p-2">{inner}</div>;
  return (
    <form ref={form} action={uploadFile} onSubmit={() => setBusy(true)}>
      <input type="hidden" name="entity" value={entity} />
      <input type="hidden" name="entity_id" value={entityId} />
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="kind" value={slot.kind} />
      <label className={`block cursor-pointer rounded-xl border-2 p-2 ${slot.fileId ? "border-good/40" : "border-dashed border-line hover:border-accent"}`}>
        {inner}
        <input type="file" name="file" accept="image/*" className="sr-only"
          onChange={(e) => { if (e.currentTarget.files?.length) { setBusy(true); form.current?.requestSubmit(); } }} />
      </label>
    </form>
  );
}
