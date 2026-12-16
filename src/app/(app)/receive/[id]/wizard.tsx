import Link from "next/link";
import { BoxPhotos, type Photo } from "@/components/box-photos";
import { Attachments } from "@/components/attachments";
import { ESign, Select, btnDanger, btnPrimary, btnSecondary, fmtDate, fmtQty, input } from "@/components/ui";
import { MEANINGS } from "@/lib/esign";
import { STOCK_TYPES } from "@/lib/inventory/constants";
import { RECEIVE_PARTS, type ReceiveStep } from "@/lib/inventory/receive-steps";
import type { Receipt, ReceiptLine } from "@/lib/inventory/receipts";
import { addReceiptLines, answerReceiptStep, deleteDraftReceipt, importEpcis, linkReceiptPo, postReceipt, removeReceiptLine } from "@/lib/actions/receiving";
import { AddLine, RememberScan, type LineOption } from "./add-line";

const DOC_KINDS = ["Delivery note / packing list", "Invoice", "CoA", "DSCSA TI/TS (T3)", "Logger data", "Other document", "Other photo"];
const big = "flex min-h-16 w-full items-center justify-center rounded-2xl border-2 px-5 text-xl font-semibold";

/**
 * Receiving one question at a time (SOP OPS-003). Only the current question is on the screen; the next one depends
 * on the answer. Back goes to the previous question to change it.
 */
export function ReceiveWizard({ r, user, steps, index, lines, options, epcis, epcisLoaded, photos, people, linkable, canFiles, code }: {
  r: Receipt; user: { name: string }; steps: ReceiveStep[]; index: number; lines: ReceiptLine[]; options: LineOption[];
  epcis: Record<string, string>; epcisLoaded: number; photos: Photo[]; people: { id: string; name: string }[];
  linkable: { id: string; number: string | null; supplier_name: string | null; supplier_ref: string | null; status: string }[]; canFiles: boolean; code?: string;
}) {
  const step = steps[index];
  const inPart = steps.filter((x) => x.part === step.part);
  const nInPart = inPart.findIndex((x) => x.key === step.key) + 1;
  const prev = index > 0 ? steps[index - 1] : null;
  const pct = Math.round((index / Math.max(1, steps.length - 1)) * 100);
  const answer = (step.field ? (r as unknown as Record<string, string | number | null>)[step.field] : null) ?? null;
  const hidden = <><input type="hidden" name="id" value={r.id} /><input type="hidden" name="step" value={step.key} /></>;
  const skip = step.optional && <button name="intent" value="skip" formNoValidate className={`${btnSecondary} min-h-14 flex-1 text-lg`}>Skip</button>;
  const nextBtn = (label = "Next →") => <button className={`${btnPrimary} min-h-14 flex-[2] text-lg`}>{label}</button>;
  const productsDone = new Set(lines.map((l) => l.product_id)).size;

  let body: React.ReactNode;
  switch (step.kind) {
    case "choice": case "yesno": {
      const opts = step.kind === "yesno" ? [["yes", "Yes", 1], ["no", "No", 0]] as const : (step.options ?? []).map((o) => [o, o, o] as const);
      body = (
        <form action={answerReceiptStep} className="grid gap-3">
          {hidden}
          {opts.map(([v, l, saved]) => (
            <button key={v} name="value" value={v} className={`${big} ${answer === saved ? "border-accent bg-accent text-accent-ink" : "border-line bg-surface hover:border-accent"}`}>{l}</button>
          ))}
        </form>
      );
      break;
    }
    case "confirm":
      body = <form action={answerReceiptStep}>{hidden}<button className={`${big} border-accent bg-accent text-accent-ink`}>✓ Done</button></form>;
      break;
    case "text": case "number": case "types":
      body = (
        <form action={answerReceiptStep} className="space-y-4">
          {hidden}
          <input name="value" autoFocus required={!step.optional} autoComplete="off"
            type={step.kind === "text" ? "text" : "number"} min={1} max={step.kind === "types" ? 50 : undefined} inputMode={step.kind === "text" ? "text" : "numeric"}
            defaultValue={String(step.kind === "types" ? r.product_types ?? "" : (step.key === "carrier_name" && answer === "Other" ? "" : answer) ?? (step.key === "shipper" ? r.supplier_name ?? "" : step.key === "box_count" ? 1 : ""))}
            className={`${input} min-h-16 text-2xl`} />
          <div className="flex gap-3">{skip}{nextBtn()}</div>
        </form>
      );
      break;
    case "photos":
      body = (
        <div className="space-y-4">
          <BoxPhotos entity="erp_receipts" entityId={r.id} photos={photos} pdfHref={`/files/receipt-photos/${r.id}`} canUpload={canFiles} />
          <form action={answerReceiptStep} className="flex gap-3">{hidden}{nextBtn(`Box checked: open it →`)}</form>
        </div>
      );
      break;
    case "docs":
      body = (
        <div className="space-y-4">
          <Attachments entity="erp_receipts" entityId={r.id} canUpload={canFiles} kinds={DOC_KINDS} exclude={(k) => k.startsWith("Box") || k === "EPCIS"} />
          <form action={answerReceiptStep} className="flex gap-3">{hidden}{skip}{nextBtn()}</form>
        </div>
      );
      break;
    case "epcis":
      body = (
        <div className="space-y-4">
          {epcisLoaded > 0 ? <p className="rounded-xl bg-good-soft px-4 py-3 font-medium text-good">✓ Loaded: {epcisLoaded} serial number(s).</p> : (
            <form action={importEpcis} className="space-y-3">
              <input type="hidden" name="id" value={r.id} />
              <input type="file" name="file" required accept=".xml,.json,application/xml,text/xml,application/json" className="min-h-14 w-full rounded-xl border border-line bg-surface p-3" />
              <button className={`${btnSecondary} min-h-14 w-full text-lg`}>Load the file</button>
            </form>
          )}
          <form action={answerReceiptStep} className="flex gap-3">{hidden}{epcisLoaded > 0 ? nextBtn() : <>{skip}</>}</form>
        </div>
      );
      break;
    case "scan":
      body = (
        <div className="space-y-4">
          {productsDone > 0 && <p className="text-ink-2">Already added: {[...new Map(lines.map((l) => [l.product_id, l.product_name])).values()].join(", ")}.</p>}
          {options.length === 0 ? <p className="text-ink-3">This PO has no product lines.</p>
            : <AddLine key={`${step.key}-${lines.length}`} receiptId={r.id} lines={options} action={addReceiptLines} noPo={!r.po_id} step={step.key}
                submitLabel={step.n === step.of ? "Add, then check" : `Add, then product ${(step.n ?? 0) + 1}`}
                initialCode={step.n === 1 && !lines.length ? code : undefined} epcis={epcis} />}
          {lines.length > 0 && (
            <form action={answerReceiptStep} className="border-t border-line pt-4">{hidden}
              <button name="intent" value="fewer" className="text-base font-medium text-accent underline">There are no more products in the box</button>
            </form>
          )}
        </div>
      );
      break;
    case "review":
      body = (
        <div className="space-y-4">
          <ul className="space-y-2">
            {lines.map((l) => (
              <li key={l.id} className="flex items-start gap-3 rounded-xl border border-line p-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{l.product_name}</p>
                  <p className="text-sm text-ink-2"><b>{fmtQty(l.qty)}</b> {l.uom ?? ""} · lot {l.lot ?? "—"} · exp {fmtDate(l.expiry)} · bin {l.location_code}</p>
                </div>
                <form action={removeReceiptLine}><input type="hidden" name="receipt_id" value={r.id} /><input type="hidden" name="line_id" value={l.id} />
                  <button className="min-h-10 rounded-lg px-3 text-sm font-medium text-danger hover:bg-danger-soft">Remove</button></form>
              </li>
            ))}
          </ul>
          <form action={answerReceiptStep} className="flex gap-3">{hidden}{nextBtn("All correct →")}</form>
        </div>
      );
      break;
    case "link_po":
      body = (
        <div className="space-y-4">
          {linkable.length === 0 ? <p className="text-ink-3">No open PO{r.supplier_name ? ` from ${r.supplier_name}` : ""} in the CRM yet.</p> : (
            <form action={linkReceiptPo} className="space-y-3">
              <input type="hidden" name="id" value={r.id} />
              <Select name="po_id" required placeholder="Choose the PO…" options={linkable.map((p) => ({ v: p.id, l: `${p.number} · ${p.supplier_name ?? ""}${p.supplier_ref ? ` · ref ${p.supplier_ref}` : ""}` }))} />
              <button className={`${btnSecondary} min-h-14 w-full text-lg`}>Link this PO</button>
            </form>
          )}
          <form action={answerReceiptStep} className="flex gap-3">{hidden}{skip}</form>
        </div>
      );
      break;
    case "notify":
      body = (
        <form action={answerReceiptStep} className="space-y-4">
          {hidden}
          <Select name="value" options={people.map((p) => ({ v: p.id, l: p.name }))} value={r.notify_to} placeholder="Choose a person…" />
          <div className="flex gap-3">{skip}{nextBtn()}</div>
        </form>
      );
      break;
    case "remarks":
      body = (
        <form action={answerReceiptStep} className="space-y-4">
          {hidden}
          <textarea name="remarks" rows={3} defaultValue={r.remarks ?? ""} className={`${input} py-3 text-lg`} placeholder="Anything QA should know" />
          <details>
            <summary className="cursor-pointer font-medium text-accent">Stock type, kit / sequence range, deviation no.</summary>
            <div className="mt-3 grid gap-3">
              <label className="grid gap-1"><span className="text-sm font-semibold">Stock type</span><Select name="stock_type" options={STOCK_TYPES} value={r.stock_type} /></label>
              <label className="grid gap-1"><span className="text-sm font-semibold">Kit range</span><input name="kit_range" defaultValue={r.kit_range ?? ""} className={input} /></label>
              <label className="grid gap-1"><span className="text-sm font-semibold">Sequence range</span><input name="seq_range" defaultValue={r.seq_range ?? ""} className={input} /></label>
              <label className="grid gap-1"><span className="text-sm font-semibold">Deviation no.</span><input name="vehicle_note" defaultValue={r.vehicle_note ?? ""} className={input} /></label>
            </div>
          </details>
          <div className="flex gap-3">{skip}{nextBtn()}</div>
        </form>
      );
      break;
    case "post":
      body = (
        <div className="space-y-4">
          <p className="text-ink-2">{lines.length} line(s), {fmtQty(lines.reduce((a, l) => a + l.qty, 0))} unit(s). Posting puts the goods into Quarantine, gives the GRN number{r.po_id ? " and updates the PO in the CRM" : ""}.</p>
          <form action={postReceipt} className="space-y-4">
            <input type="hidden" name="id" value={r.id} />
            <ESign meaning={MEANINGS.received} name={user.name} />
            <button className={`${btnPrimary} min-h-14 w-full text-lg`} disabled={!lines.length}>Sign and post</button>
          </form>
          <form action={deleteDraftReceipt} className="border-t border-line pt-4">
            <input type="hidden" name="id" value={r.id} />
            <button className={btnDanger}>Discard this receipt</button>
          </form>
        </div>
      );
      break;
  }

  return (
    <section className="mx-auto max-w-xl">
      {code && step.part < 2 && <RememberScan receiptId={r.id} code={code} />}
      <div className="mb-2 flex items-center justify-between text-sm font-semibold text-ink-3">
        <span>Part {step.part + 1} of {RECEIVE_PARTS.length}: {RECEIVE_PARTS[step.part]}</span>
        <span>{nInPart} / {inPart.length}</span>
      </div>
      <div className="mb-6 h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden="true"><div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} /></div>
      <h2 className="text-2xl font-semibold leading-snug">{step.q}</h2>
      {step.hint && <p className="mt-2 text-ink-2">{step.hint}</p>}
      <div className="mt-6">{body}</div>
      <div className="mt-8 flex items-center justify-between text-sm">
        {prev ? <Link href={`/receive/${r.id}?step=${prev.key}`} className="inline-flex min-h-12 items-center font-medium text-accent">← Back</Link> : <span />}
        <Link href={`/receive/${r.id}?view=all`} className="inline-flex min-h-12 items-center text-ink-3 underline">Show the whole form</Link>
      </div>
    </section>
  );
}
