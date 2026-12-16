import Link from "next/link";
import { requirePerm } from "@/lib/auth/dal";
import { all } from "@/lib/db";
import { openPos, openPoLinesFor, productsForCode, searchOpenPos } from "@/lib/crm";
import { parseGs1 } from "@/lib/gs1";
import { FindScan } from "./find-scan";
import { PoSearch } from "./po-search";
import { fdaLine, fdaLookup } from "@/lib/fda";
import { listReceipts } from "@/lib/inventory/receipts";
import { SUPPLIER_OK } from "@/lib/inventory/constants";
import { startReceipt, startReceiptNoPo } from "@/lib/actions/receiving";
import { activePeople } from "@/lib/notify";
import { Card, Empty, Flash, PageHeader, Select, btnPrimary, fmtDate, fmtQty, type SP } from "@/components/ui";

export const metadata = { title: "Receive" };

export default async function Receive({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePerm("erp.receive");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const scan = typeof sp.scan === "string" ? sp.scan.slice(0, 300) : "";
  const pos = q ? searchOpenPos(q) : openPos();
  const g = scan ? parseGs1(scan) : null;
  const found = g ? productsForCode(g.gtin ?? null, g.gtin ? null : g.plain ?? null, g.nhrn ?? null) : [];
  const fda = g && !found.length ? await fdaLookup(g) : null;
  const matches = openPoLinesFor(found.map((p) => p.id));
  const warehouses = all<{ id: string; code: string; name: string }>("SELECT id, code, name FROM erp_warehouses WHERE active = 1 ORDER BY code");
  const draftList = listReceipts(["Draft"]);
  const suppliers = all<{ id: string; name: string }>(`SELECT id, name FROM suppliers WHERE status IN (${SUPPLIER_OK.map(() => "?").join(",")}) ORDER BY name`, ...SUPPLIER_OK);
  const people = activePeople();
  const waitingPo = all<{ id: string; number: string | null; status: string; receipt_date: string; supplier_name: string | null }>(
    "SELECT r.id, r.number, r.status, r.receipt_date, s.name AS supplier_name FROM erp_receipts r LEFT JOIN suppliers s ON s.id = r.supplier_id WHERE r.po_id IS NULL AND r.status NOT IN ('Draft', 'QA rejected') ORDER BY r.created_at DESC LIMIT 30");
  const recent = listReceipts(["Awaiting QA", "QA approved", "QA rejected", "Partly approved"], 15);
  const crm = process.env.CRM_URL?.replace(/\/+$/, "");

  const drafts = draftList.length > 0 && (

        <Card title="Receipts in progress">
          <ul className="grid gap-2">
            {draftList.map((r) => (
              <li key={r.id}>
                <Link href={`/receive/${r.id}`} className="flex min-h-16 items-center gap-3 rounded-xl border-2 border-accent/40 bg-accent-soft/40 px-4 py-3">
                  <span className="flex-1"><b>{r.po_number ?? "No PO yet"}</b> · {r.supplier_name ?? "supplier not set"} <span className="block text-sm text-ink-3">{r.lines} line(s), {fmtQty(r.qty)} units · started by {r.created_by_name}</span></span>
                  <span className="font-semibold text-accent">Continue →</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      
  );

  return (
    <div>
      <PageHeader title="Receive goods" sub="Receive against a purchase order from the CRM. Goods go into Quarantine until QA approves (SOP OPS-003)." />
      <Flash sp={sp} />

      <Card title="Find the purchase order">
        <div className="space-y-3">
          <FindScan />
          <PoSearch initial={q} warehouseId={warehouses.length === 1 ? warehouses[0].id : null} okStatuses={SUPPLIER_OK} />
          {(q || scan) && <Link href="/receive" className="inline-flex min-h-10 items-center text-sm font-medium text-accent">Clear search</Link>}
        </div>
        {g && (
          <div className="mt-4 space-y-2">
            {found.length === 0 ? (
              <p role="status" className="rounded-xl bg-warn-soft px-4 py-3 font-medium text-warn">{g.gtin ? `GTIN ${g.gtin}` : `“${scan}”`} isn&apos;t a product in the CRM yet{g.lot ? ` · lot ${g.lot}` : ""}{g.expiry ? ` · exp ${g.expiry}` : ""}{g.serial ? ` · serial ${g.serial}` : ""}.{fda ? <span className="mt-1 block font-normal text-ink">{fdaLine(fda)}</span> : null}<span className="mt-1 block text-sm font-normal text-ink-2">You can still receive it without a PO: the goods go into Quarantine and the scan is kept. To add the line, the product must be in the CRM ({crm ? <a href={`${crm}/pricing/products${fda ? `?q=${encodeURIComponent(fda.ndc)}` : ""}`} target="_blank" rel="noreferrer" className="font-semibold text-accent underline">Products</a> : "Products"}); if it&apos;s on a PO under another code, open that PO below and scan it there to link the code.</span></p>
            ) : (
              <p role="status" className="rounded-xl bg-good-soft px-4 py-3 font-medium text-good">
                {found.map((p) => p.name).join(", ")}{g.lot ? ` · lot ${g.lot}` : ""}{g.expiry ? ` · exp ${g.expiry}` : ""}{g.serial ? ` · serial ${g.serial}` : ""}
                <span className="block text-sm font-normal">{matches.length ? `On ${matches.length} open PO line(s). Choose the PO to receive against, or receive without a PO:` : "No open PO has this product left to receive. Receive it without a PO now and link the PO later:"}</span>
              </p>
            )}
            {matches.length > 0 && warehouses.length > 0 && (
              <ul className="grid gap-2">
                {matches.map((m) => {
                  const blocked = !SUPPLIER_OK.includes(m.supplier_status ?? "");
                  return (
                    <li key={`${m.po_id}-${m.product_id}`} className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-accent/40 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-lg font-semibold">{m.number} <span className="text-base font-normal text-ink-2">· {m.supplier_name}</span></p>
                        <p className="text-sm text-ink-3">{m.product_name}: {fmtQty(m.quantity - m.received)} of {fmtQty(m.quantity)} left · {m.status} · expected {fmtDate(m.expected_date)}{m.supplier_ref ? ` · vendor ref ${m.supplier_ref}` : ""}{m.lot_number ? ` · PO lot ${m.lot_number}` : ""}</p>
                        {blocked && <p className="mt-1 text-sm font-semibold text-danger">Supplier is {m.supplier_status ?? "not set"}: not on the approved list.</p>}
                      </div>
                      <form action={startReceipt} className="flex items-center gap-2">
                        <input type="hidden" name="po_id" value={m.po_id} />
                        <input type="hidden" name="code" value={scan} />
                        {warehouses.length > 1 ? <Select name="warehouse_id" options={warehouses.map((w) => ({ v: w.id, l: w.code }))} required /> : <input type="hidden" name="warehouse_id" value={warehouses[0].id} />}
                        <button className={btnPrimary} disabled={blocked}>Receive this PO</button>
                      </form>
                    </li>
                  );
                })}
              </ul>
            )}
            {warehouses.length > 0 && (
              <form action={startReceiptNoPo} className="flex flex-wrap items-center gap-2 rounded-xl border-2 border-dashed border-accent/50 px-4 py-3">
                <input type="hidden" name="code" value={scan} />
                <span className="flex-1 text-ink-2">{matches.length ? "Not on any of these POs?" : "No PO?"} Start the receipt now; this pack is counted as the first one.</span>
                {warehouses.length > 1 ? <Select name="warehouse_id" options={warehouses.map((w) => ({ v: w.id, l: w.code }))} required /> : <input type="hidden" name="warehouse_id" value={warehouses[0].id} />}
                <button className={btnPrimary}>Receive without PO</button>
              </form>
            )}
          </div>
        )}
      </Card>

      {!q && drafts}
      <Card title={q ? `Purchase orders matching “${q}”` : "Purchase orders waiting for goods"}>
        {warehouses.length === 0 ? (
          <Empty>Set up a warehouse and bins in Settings first.</Empty>
        ) : pos.length === 0 ? (
          <Empty>{q ? "No open purchase order matches." : "No open purchase orders (status Sent, Confirmed or Partially received) in the CRM."}</Empty>
        ) : (
          <ul className="grid gap-2">
            {pos.map((po) => {
              const blocked = !SUPPLIER_OK.includes(po.supplier_status ?? "");
              return (
                <li key={po.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-lg font-semibold">{po.number} <span className="text-base font-normal text-ink-2">· {po.supplier_name ?? "No supplier"}</span></p>
                    <p className="text-sm text-ink-3">{po.status} · {po.lines} line(s) · expected {fmtDate(po.expected_date)}{po.supplier_ref ? ` · vendor ref ${po.supplier_ref}` : ""}</p>
                    {blocked && <p className="mt-1 text-sm font-semibold text-danger">Supplier is {po.supplier_status ?? "not set"}: not on the approved list.</p>}
                  </div>
                  <form action={startReceipt} className="flex items-center gap-2">
                    <input type="hidden" name="po_id" value={po.id} />
                    {warehouses.length > 1 ? (
                      <Select name="warehouse_id" options={warehouses.map((w) => ({ v: w.id, l: w.code }))} required />
                    ) : (
                      <input type="hidden" name="warehouse_id" value={warehouses[0].id} />
                    )}
                    <button className={btnPrimary} disabled={blocked}>Receive</button>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="No PO? Receive without a PO">
        <p className="mb-3 text-ink-2">Receive the goods now (into Quarantine, as usual) and link the PO later. The person you choose is told at once in their CRM bell.</p>
        {warehouses.length === 0 ? <Empty>Add a warehouse first (Settings).</Empty> : (
          <form action={startReceiptNoPo} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
            {scan && <input type="hidden" name="code" value={scan} />}
            {warehouses.length > 1 ? (
              <label className="grid gap-1"><span className="font-medium">Warehouse</span><Select name="warehouse_id" options={warehouses.map((w) => ({ v: w.id, l: w.code }))} required /></label>
            ) : <input type="hidden" name="warehouse_id" value={warehouses[0].id} />}
            <label className="grid gap-1"><span className="font-medium">Supplier (if known)</span><Select name="supplier_id" options={suppliers.map((x) => ({ v: x.id, l: x.name }))} placeholder="Don't know yet" /></label>
            <label className="grid gap-1"><span className="font-medium">Tell this person</span><Select name="notify_to" options={people.map((p) => ({ v: p.id, l: p.name }))} placeholder="Only the usual people (Settings)" /></label>
            <button className={btnPrimary}>Receive without PO</button>
          </form>
        )}
      </Card>

      {waitingPo.length > 0 && (
        <Card title="Received without a PO: link the PO">
          <ul className="divide-y divide-line">
            {waitingPo.map((r) => (
              <li key={r.id}>
                <Link href={`/receive/${r.id}`} className="flex min-h-14 items-center gap-3 py-2">
                  <span className="w-36 font-mono font-semibold">{r.number}</span>
                  <span className="flex-1 text-ink-2">{r.supplier_name ?? "Supplier not set"} · {fmtDate(r.receipt_date)}</span>
                  <span className="text-sm font-semibold text-warn">Link PO →</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {q && drafts}

      <Card title="Recent receipts">
        {recent.length === 0 ? <Empty>None yet.</Empty> : (
          <ul className="divide-y divide-line">
            {recent.map((r) => (
              <li key={r.id}>
                <Link href={`/receive/${r.id}`} className="flex min-h-14 items-center gap-3 py-2">
                  <span className="w-36 font-mono font-semibold">{r.number}</span>
                  <span className="flex-1 text-ink-2">{r.po_number ?? "No PO"} · {r.supplier_name} · {fmtDate(r.receipt_date)}</span>
                  <span className="text-sm font-semibold">{r.status}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
