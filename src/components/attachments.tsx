import { headers } from "next/headers";
import { listFiles } from "@/lib/files";
import { uploadFile } from "@/lib/actions/files";

/** Files attached to a record, with an upload form (camera on phones). */
export async function Attachments({ entity, entityId, canUpload, kinds, exclude }: { entity: string; entityId: string; canUpload: boolean; kinds: string[]; exclude?: (kind: string) => boolean }) {
  const files = listFiles(entity, entityId).filter((f) => !exclude?.(f.kind));
  const back = ((await headers()).get("x-erp-path") ?? "/").split("?")[0];
  return (
    <div className="space-y-3">
      {files.length === 0 ? <p className="text-ink-3">No files yet.</p> : (
        <ul className="divide-y divide-line">
          {files.map((f) => (
            <li key={f.id} className="flex min-h-12 flex-wrap items-center gap-2 py-2">
              <span className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-semibold">{f.kind}</span>
              <a href={`/files/${f.id}`} target="_blank" className="flex-1 font-medium text-accent underline">{f.filename}</a>
              <span className="text-xs text-ink-3">{Math.ceil(f.size / 1024)} KB · {f.uploader} · {f.uploaded_at}</span>
            </li>
          ))}
        </ul>
      )}
      {canUpload && (
        <form action={uploadFile} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="entity" value={entity} />
          <input type="hidden" name="entity_id" value={entityId} />
          <input type="hidden" name="back" value={back} />
          <select name="kind" className="min-h-12 rounded-xl border border-line bg-surface px-3">{kinds.map((k) => <option key={k}>{k}</option>)}</select>
          <input type="file" name="file" required multiple accept="application/pdf,image/*,.csv,.txt,.xml,.xls,.xlsx" className="min-h-12 max-w-full rounded-xl border border-line bg-surface p-2" />
          <button className="inline-flex min-h-12 items-center rounded-xl border border-line px-4 font-semibold hover:bg-surface-2">Upload</button>
        </form>
      )}
    </div>
  );
}
