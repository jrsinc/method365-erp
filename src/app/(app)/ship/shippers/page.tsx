import Link from "next/link";
import { requirePerm } from "@/lib/auth/dal";
import { all } from "@/lib/db";
import { userName } from "@/lib/crm";
import { daysAgo, SHIPPER_CSS, SHIPPER_LABEL, listCycles, listShippers, openCycle } from "@/lib/shippers";
import { addShipper, dispatchShipper, inspectShipper, receiveShipper } from "@/lib/actions/shippers";
import { Card, Empty, Field, Flash, PageHeader, Select, btnPrimary, btnSecondary, input, type SP } from "@/components/ui";

export const metadata = { title: "Reusable shippers" };

function YN({ name, label }: { name: string; label: string }) {
  return (
    <fieldset className="flex items-center gap-3">
      <legend className="mb-1 text-sm font-semibold text-ink-2">{label}</legend>
      <label className="flex min-h-11 items-center gap-1"><input type="radio" name={name} value="yes" required className="size-5" /> Yes</label>
      <label className="flex min-h-11 items-center gap-1"><input type="radio" name={name} value="no" className="size-5" /> No</label>
    </fieldset>
  );
}
function Cond({ name, label }: { name: string; label: string }) {
  return (
    <fieldset className="flex items-center gap-3">
      <legend className="mb-1 text-sm font-semibold text-ink-2">{label}</legend>
      <label className="flex min-h-11 items-center gap-1"><input type="radio" name={name} value="yes" required className="size-5" /> ✓ Satisfactory</label>
      <label className="flex min-h-11 items-center gap-1"><input type="radio" name={name} value="no" className="size-5" /> ✗ Not</label>
    </fieldset>
  );
}

export default async function Shippers({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requirePerm("erp.ship");
  void user;
  const sp = await searchParams;
  const shippers = listShippers();
  const today = daysAgo(0);
  const from = daysAgo(90);
  const history = listCycles(from, today).reverse().slice(0, 50);
  const shipments = all<{ id: string; number: string; status: string }>("SELECT id, number, status FROM erp_shipments WHERE status IN ('Checked','Packed','Shipped') ORDER BY created_at DESC LIMIT 30");
  const count = (st: string) => shippers.filter((s) => s.status === st).length;

  return (
    <div>
      <PageHeader title="Reusable shippers" back={{ href: "/ship", label: "Ship" }}
        sub="Validated shippers: out with a shipment, back into quarantine, cleaned and inspected, then reused or rejected (SOP OPS-034, FRM/OPS/050)."
        actions={<Link href={`/print/shippers?from=${from}&to=${today}`} target="_blank" className={btnSecondary}>Print register (FRM/OPS/050)</Link>} />
      <Flash sp={sp} />
      <p className="mb-4 text-ink-2"><b>{count("Ready")}</b> ready · <b>{count("Dispatched")}</b> out · <b className={count("Quarantine") ? "text-warn" : ""}>{count("Quarantine")}</b> to inspect · <b>{count("Rejected")}</b> rejected</p>

      <Card title="Shippers" pad={false}>
        {shippers.length === 0 ? <div className="p-4"><Empty>No shippers yet: add them below.</Empty></div> : (
          <ul className="divide-y divide-line">
            {shippers.map((s) => {
              const c = s.status === "Dispatched" || s.status === "Quarantine" ? openCycle(s.id) : null;
              return (
                <li key={s.id} className="px-4 py-3">
                  <details>
                    <summary className="flex min-h-12 cursor-pointer flex-wrap items-center gap-3">
                      <b className="font-mono">{s.code}</b>
                      <span className="flex-1 text-ink-2">{s.model ?? ""} · used {s.uses}×{c?.shipment_ref ? ` · ${c.shipment_ref}` : ""}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${SHIPPER_CSS[s.status]}`}>{SHIPPER_LABEL[s.status]}</span>
                    </summary>
                    <div className="mt-3">
                      {s.status === "Ready" && (
                        <div className="grid gap-4 lg:grid-cols-2">
                          <form action={dispatchShipper} className="grid gap-3 rounded-xl border border-line p-3">
                            <p className="font-semibold">Send out</p>
                            <input type="hidden" name="shipper_id" value={s.id} />
                            <Cond name="out_ok" label="Condition at dispatch" />
                            <Field label="Shipment"><Select name="shipment_id" options={shipments.map((x) => ({ v: x.id, l: `${x.number} · ${x.status}` }))} placeholder="Choose, or type a reference" /></Field>
                            <Field label="or reference (SO / DO / invoice)"><input name="shipment_ref" className={input} /></Field>
                            <Field label="Date"><input type="date" name="out_date" defaultValue={today} max={today} className={input} /></Field>
                            <button className={btnPrimary}>Dispatch</button>
                          </form>
                          <form action={receiveShipper} className="grid content-start gap-3 rounded-xl border border-line p-3">
                            <p className="font-semibold">Pull back for inspection</p>
                            <input type="hidden" name="shipper_id" value={s.id} />
                            <Cond name="in_ok" label="Condition" />
                            <input type="hidden" name="in_date" value={today} />
                            <button className={btnSecondary}>To quarantine</button>
                          </form>
                        </div>
                      )}
                      {s.status === "Dispatched" && (
                        <form action={receiveShipper} className="grid gap-3 sm:grid-cols-3 sm:items-end">
                          <input type="hidden" name="shipper_id" value={s.id} />
                          <Cond name="in_ok" label="Condition as received" />
                          <Field label="Date received"><input type="date" name="in_date" defaultValue={today} max={today} className={input} /></Field>
                          <button className={btnPrimary}>Received back → quarantine</button>
                        </form>
                      )}
                      {s.status === "Quarantine" && (
                        <form action={inspectShipper} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          <input type="hidden" name="shipper_id" value={s.id} />
                          <YN name="cleaned" label="Cleaned (70 % IPA / warm water, damp towel)" />
                          <YN name="inspected" label="Inspected (VIP panels rigid, joints closed)" />
                          <YN name="defects" label="Defects observed" />
                          <fieldset className="flex items-center gap-3">
                            <legend className="mb-1 text-sm font-semibold text-ink-2">Decision</legend>
                            <label className="flex min-h-11 items-center gap-1"><input type="radio" name="decision" value="Use" required className="size-5" /> Use</label>
                            <label className="flex min-h-11 items-center gap-1"><input type="radio" name="decision" value="Reject" className="size-5" /> Reject</label>
                          </fieldset>
                          <Field label="Remarks" hint="Parts replaced and post-repair check, or reason for rejecting" className="sm:col-span-2"><input name="remarks" className={input} /></Field>
                          <div className="sm:col-span-2 lg:col-span-3"><button className={btnPrimary}>Save inspection</button></div>
                        </form>
                      )}
                      {s.status === "Rejected" && <p className="text-ink-2">Rejected: it can&apos;t be dispatched again.</p>}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="Add a shipper">
        <form action={addShipper} className="grid gap-3 sm:grid-cols-3 sm:items-end">
          <Field label="Shipper ID"><input name="code" required className={input} placeholder="As marked on the shipper" /></Field>
          <Field label="Type / model"><input name="model" className={input} placeholder="e.g. VIP / TIC 6-panel, 2–8 °C, 96 h" /></Field>
          <button className={btnPrimary}>Add</button>
        </form>
      </Card>

      <Card title="Last 90 days" pad={false}>
        {history.length === 0 ? <div className="p-4"><Empty>No movements yet.</Empty></div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface-2 text-left text-ink-3"><tr><th className="p-2">Out</th><th className="p-2">Shipper</th><th className="p-2">Shipment</th><th className="p-2">By</th><th className="p-2">Back</th><th className="p-2">Cond.</th><th className="p-2">Clean / insp. / defects</th><th className="p-2">Decision</th><th className="p-2">Remarks</th></tr></thead>
              <tbody>
                {history.map((c) => (
                  <tr key={c.id} className="border-t border-line">
                    <td className="p-2">{c.out_date}</td><td className="p-2 font-mono">{c.code}</td><td className="p-2">{c.shipment_ref}</td><td className="p-2">{userName(c.out_by)}</td>
                    <td className="p-2">{c.in_date ?? "—"}</td><td className="p-2">{c.in_ok == null ? "" : c.in_ok ? "✓" : "✗"}</td>
                    <td className="p-2">{c.cleaned == null ? "" : `${c.cleaned ? "Y" : "N"} / ${c.inspected ? "Y" : "N"} / ${c.defects ? "Y" : "N"}`}</td>
                    <td className="p-2">{c.decision ?? ""}</td><td className="p-2">{c.remarks ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
