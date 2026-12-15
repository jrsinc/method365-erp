import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePerm, can } from "@/lib/auth/dal";
import { get } from "@/lib/db";
import { getStockView, movements, MOVE_LABEL } from "@/lib/inventory/queries";
import { dispositionOf, listLocations, putawayProblem, getStock, receiptOfStock, returnOfStock } from "@/lib/inventory/stock";
import { ADJUST_REASONS, type StockStatus } from "@/lib/inventory/constants";
import { getErpSettings } from "@/lib/erp-settings";
import { MEANINGS } from "@/lib/esign";
import { holdStockAction, moveStockAction, requestAdjustment } from "@/lib/actions/stock";
import { Card, ESign, Field, Flash, PageHeader, Select, StatusBadge, btnPrimary, btnSecondary, daysUntil, fmtDate, fmtMoney, fmtQty, input, type SP } from "@/components/ui";

export const metadata = { title: "Stock" };

export default async function StockDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.view");
  const { id } = await params;
  const sp = await searchParams;
  const s = getStockView(id);
  if (!s) notFound();
  const raw = getStock(id)!;
  const receiptId = receiptOfStock(id);
  const returnId = returnOfStock(id);
  const all = listLocations({ activeOnly: true });
  const fits = (status: StockStatus) => all.filter((l) => l.id !== s.location_id || status !== s.status).filter((l) => !putawayProblem(s.product_id, l, status, receiptId, returnId));
  const moveTo = fits(s.status as StockStatus).filter((l) => l.id !== s.location_id);
  const onDisp = dispositionOf(id);
  const locked = !!onDisp || s.status === "Pending destruction";
  const isReturn = s.status === "Returned";
  const releaseTo = isReturn ? [] : all.filter((l) => !putawayProblem(s.product_id, l, "Released", receiptId, returnId));
  const holdTo = isReturn ? [] : all.filter((l) => !putawayProblem(s.product_id, l, "Hold", receiptId, returnId));
  const pending = get<{ number: string; qty_after: number }>("SELECT number, qty_after FROM erp_adjustments WHERE stock_id = ? AND status = 'Pending approval'", id);
  const left = daysUntil(s.expiry);
  const hist = movements({ productId: s.product_id, lotId: s.lot_id, limit: 50 });
  const limit = getErpSettings().adjust_approval_limit;
  const opt = (l: (typeof all)[number]) => ({ v: l.id, l: `${l.warehouse_code} / ${l.code} · ${l.kind} · ${l.zone}` });

  return (
    <div>
      <PageHeader
        title={s.product_name}
        back={{ href: "/stock", label: "Stock" }}
        sub={<>Lot <b className="font-mono">{s.lot ?? "—"}</b> · exp {fmtDate(s.expiry)}{left != null ? ` (${left} days)` : ""} · <StatusBadge status={s.status} /></>}
        actions={<Link href={`/print/label/${id}`} target="_blank" className={btnSecondary}>Print bin label</Link>}
      />
      <Flash sp={sp} />
      <Card>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-4">
          <div><dt className="text-sm text-ink-3">Quantity</dt><dd className="text-3xl font-semibold">{fmtQty(s.qty)} <span className="text-base font-normal">{s.uom ?? ""}</span></dd></div>
          <div><dt className="text-sm text-ink-3">Bin</dt><dd className="font-mono text-xl font-semibold">{s.warehouse_code} / {s.location_code}</dd><dd className="text-sm text-ink-3">{s.location_kind} · {s.zone}</dd></div>
          <div><dt className="text-sm text-ink-3">Received</dt><dd>{s.received_at.slice(0, 10)}{returnId ? <> · <Link className="text-accent underline" href={`/returns/${returnId}`}>return</Link></> : null}{s.receipt_id ? <> · <Link className="text-accent underline" href={`/receive/${s.receipt_id}`}>{s.receipt_number}</Link></> : null}</dd></div>
          <div><dt className="text-sm text-ink-3">Unit cost / value</dt><dd>{fmtMoney(s.unit_cost, s.currency)} / {s.unit_cost != null ? fmtMoney(s.unit_cost * s.qty, s.currency) : "—"}</dd></div>
        </dl>
      </Card>

      {locked && (
        <p className="mb-4 rounded-xl bg-danger-soft px-4 py-3 font-medium text-danger">
          {onDisp ? <>This stock is on disposition record <Link className="underline" href={`/dispositions/${onDisp.id}`}>{onDisp.number}</Link>: it can only be handled there.</> : "Pending destruction: handled on its disposition record."}
        </p>
      )}
      {!locked && can(user, "erp.store") && (
        <Card title="Move to another bin">
          {moveTo.length === 0 ? <p className="text-ink-3">No other bin fits this stock (status {s.status}, zone, shipment rule). Add bins in Settings.</p> : (
            <form action={moveStockAction} className="grid gap-3 sm:grid-cols-[8rem_1fr_1fr_auto] sm:items-end">
              <input type="hidden" name="stock_id" value={id} />
              <Field label="Quantity"><input name="qty" type="number" min={1} max={s.qty} step="any" defaultValue={s.qty} className={input} required /></Field>
              <Field label="To bin"><Select name="to_location_id" options={moveTo.map(opt)} required /></Field>
              <Field label="Note"><input name="reason" className={input} /></Field>
              <button className={btnPrimary}>Move</button>
            </form>
          )}
        </Card>
      )}

      {!locked && can(user, "erp.qa") && (
        <Card title="QA status">
          <form action={holdStockAction} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="stock_id" value={id} />
            <Field label="Action">
              <Select name="action" required placeholder="Choose…" options={[
                ...(s.status !== "Hold" ? [{ v: "hold", l: "Put on hold (stays in or moves to a yellow bin)" }] : []),
                ...(s.status === "Hold" ? [{ v: "release", l: "Release (to a blue bin)" }] : []),
                ...(s.status !== "Rejected" ? [{ v: "reject", l: "Reject (yellow bin)" }] : []),
              ]} />
            </Field>
            <Field label="To bin" hint="Leave as is to keep it in this bin, if the bin allows the new status.">
              <Select name="to_location_id" placeholder="This bin" options={[...new Map([...releaseTo, ...holdTo].map((l) => [l.id, l])).values()].map(opt)} />
            </Field>
            <Field label="Reason" className="sm:col-span-2"><input name="reason" required className={input} placeholder="e.g. temperature excursion, deviation DEV-…, customer approval" /></Field>
            <div className="sm:col-span-2"><ESign meaning={`${MEANINGS.hold} / ${MEANINGS.release_hold}`} name={user.name} /></div>
            <div><button className={btnPrimary}>Sign and change status</button></div>
          </form>
        </Card>
      )}

      {!locked && can(user, "erp.adjust") && (
        <Card title="Adjust quantity">
          {pending ? <p className="text-warn">{pending.number} (to {pending.qty_after}) is waiting for approval.</p> : (
            <form action={requestAdjustment} className="grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="stock_id" value={id} />
              <Field label="Correct quantity" hint={`Now ${raw.qty}. Above ${limit} in value, or with no cost known, a second person must approve.`}><input name="new_qty" type="number" min={0} step="any" required className={input} /></Field>
              <Field label="Reason"><Select name="reason" options={ADJUST_REASONS} required placeholder="Choose…" /></Field>
              <Field label="Reference" hint="Count sheet, deviation or incident number."><input name="reference" className={input} /></Field>
              <Field label="Note"><input name="note" className={input} /></Field>
              <div className="sm:col-span-2"><ESign meaning={MEANINGS.adjust_requested} name={user.name} /></div>
              <div><button className={btnPrimary}>Sign adjustment</button></div>
            </form>
          )}
        </Card>
      )}

      <Card title="History of this lot" pad={false}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface-2 text-left text-ink-3"><tr><th className="p-2">When (UTC)</th><th className="p-2">What</th><th className="p-2">Qty</th><th className="p-2">From</th><th className="p-2">To</th><th className="p-2">Ref</th><th className="p-2">By</th></tr></thead>
            <tbody>
              {hist.map((m) => (
                <tr key={m.id} className="border-t border-line">
                  <td className="p-2 whitespace-nowrap">{m.created_at}</td>
                  <td className="p-2">{MOVE_LABEL[m.type] ?? m.type}{m.reason ? <div className="text-xs text-ink-3">{m.reason}</div> : null}</td>
                  <td className="p-2 font-semibold">{m.qty > 0 && m.type === "adjust" ? "+" : ""}{fmtQty(m.qty)}</td>
                  <td className="p-2">{m.from_code ?? ""} {m.from_status ?? ""}</td>
                  <td className="p-2">{m.to_code ?? ""} {m.to_status ?? ""}</td>
                  <td className="p-2">{m.ref_number ?? ""}</td>
                  <td className="p-2">{m.user_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
