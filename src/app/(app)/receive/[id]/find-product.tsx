"use client";
import { useState } from "react";
import { addMasterProduct, searchReceiptProducts, searchRegister } from "@/lib/actions/lookup";
import type { LookupChoice } from "@/lib/product-register";
import type { LineOption } from "./add-line";
import { ZONES } from "@/lib/inventory/constants";

const field = "min-h-12 w-full rounded-xl border border-line bg-surface px-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30";
const btn = "inline-flex min-h-12 items-center justify-center rounded-xl px-4 font-semibold disabled:opacity-50";

/**
 * FDA NDC Directory results, each one tap away from the shared Product Master (the CRM's product list): choose it,
 * type your password, and it is added (Active for product managers, otherwise Pending Approval).
 */
export function RegisterChoices({ receiptId, choices, onAdded }: {
  receiptId: string; choices: LookupChoice[]; onAdded: (o: LineOption, note: string) => void;
}) {
  const [open, setOpen] = useState<number | null>(choices.length === 1 ? 0 : null);
  const [pw, setPw] = useState("");
  const [zone, setZone] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const add = async (c: LookupChoice) => {
    setBusy(true); setErr(null);
    const r = await addMasterProduct(receiptId, c.fields, pw, zone).catch(() => ({ ok: false as const, error: "Couldn't reach the server. Try again." }));
    setBusy(false); setPw("");
    if (!r.ok) { setErr(r.error); return; }
    onAdded(r.option, r.existing ? `${r.option.name} was already in the Product Master: used it.`
      : r.status === "Active" ? `${r.option.name} added to the Product Master (CRM and ERP).`
      : `${r.option.name} added to the Product Master as Pending Approval: the product managers are asked to check it in the CRM.`);
  };
  return (
    <ul className="space-y-2">
      {choices.map((c, i) => (
        <li key={`${c.label}-${i}`} className={`rounded-xl border-2 p-3 ${open === i ? "border-accent" : "border-line"}`}>
          <button type="button" onClick={() => { setOpen(i); setErr(null); }} className="block w-full text-left">
            <b className="block">{c.label}</b>
            {c.detail && <span className="text-sm text-ink-2">{c.detail}</span>}
          </button>
          {open === i && (
            <form onSubmit={(e) => { e.preventDefault(); add(c); }} className="mt-3 space-y-2">
              <label className="block"><span className="text-sm font-semibold text-ink-2">How must it be stored? (see the pack)</span>
                <select value={zone} onChange={(e) => setZone(e.target.value)} required className={field}>
                  <option value="">Choose the temperature…</option>
                  {ZONES.map((z) => <option key={z} value={z}>{z}</option>)}
                </select></label>
              <label className="block"><span className="text-sm font-semibold text-ink-2">Your password, to add it to the Product Master</span>
                <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" required className={field} /></label>
              {err && <p className="text-sm font-medium text-danger">{err}</p>}
              <button disabled={busy || !pw || !zone} className={`${btn} w-full bg-accent text-accent-ink`}>{busy ? "Adding…" : "Add to Product Master and use it"}</button>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * No barcode on the pack: find the product by name, NDC or product number. First in the Product Master (on a PO:
 * the PO's lines), then, if it isn't there, in the FDA NDC Directory, from where it can be added to the master.
 */
export function FindProduct({ receiptId, noPo, lines, onPick }: {
  receiptId: string; noPo: boolean; lines: LineOption[]; onPick: (o: LineOption, note?: string) => void;
}) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<LineOption[] | null>(null);
  const [fda, setFda] = useState<LookupChoice[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const search = async () => {
    const t = q.trim();
    setFda(null); setMsg(null);
    if (t.length < 2) { setMsg("Type at least 2 letters or digits."); return; }
    if (!noPo) {
      const low = t.toLowerCase(), digits = t.replace(/\D/g, "");
      setFound(lines.filter((l) => l.name.toLowerCase().includes(low) || (l.material ?? "").toLowerCase().includes(low)
        || (digits.length >= 4 && (l.ndc ?? l.material ?? "").replace(/\D/g, "").includes(digits))));
      return;
    }
    setBusy(true);
    setFound(await searchReceiptProducts(receiptId, t).catch(() => []));
    setBusy(false);
  };
  const searchFda = async () => {
    setBusy(true); setMsg(null);
    const r = await searchRegister(q).catch(() => ({ ok: false as const, error: "Couldn't reach the server. Try again." }));
    setBusy(false);
    if (r.ok) setFda(r.choices); else { setFda(null); setMsg(r.error); }
  };
  const pick = (o: LineOption, note?: string) => { onPick(o, note); setQ(""); setFound(null); setFda(null); setMsg(null); };

  return (
    <div className="space-y-3">
      <form onSubmit={(e) => { e.preventDefault(); search(); }} className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={noPo ? "Product name, NDC or product number" : "Name or NDC of a PO line"}
          aria-label="Find the product" autoComplete="off" className={field} />
        <button disabled={busy} className={`${btn} shrink-0 bg-accent text-accent-ink`}>{busy ? "…" : "Search"}</button>
      </form>
      {msg && <p className="text-sm font-medium text-danger">{msg}</p>}
      {found && found.length > 0 && (
        <ul className="space-y-2">
          {found.map((o) => (
            <li key={o.id}>
              <button type="button" onClick={() => pick(o)} className="block w-full rounded-xl border-2 border-line p-3 text-left hover:border-accent">
                <b>{o.name}</b>{o.material && <span className="text-sm text-ink-2"> · {o.material}</span>}
                {o.ready && <span className="block text-sm text-warn">{o.ready}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {found && found.length === 0 && !fda && (
        noPo ? (
          <div className="space-y-2 rounded-xl bg-warn-soft p-3">
            <p className="font-medium text-warn">“{q.trim()}” isn&apos;t in the Product Master.</p>
            <button type="button" disabled={busy} onClick={searchFda} className={`${btn} border border-line bg-surface`}>{busy ? "Searching…" : "Search the FDA NDC Directory"}</button>
          </div>
        ) : <p className="text-sm font-medium text-danger">No line on this PO matches “{q.trim()}”.</p>
      )}
      {fda && (
        <div className="space-y-2">
          <p className="text-sm text-ink-2">From the FDA NDC Directory: choose the right pack.</p>
          <RegisterChoices receiptId={receiptId} choices={fda} onAdded={pick} />
        </div>
      )}
    </div>
  );
}
