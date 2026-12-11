import Link from "next/link";
import { LOCATION_KINDS, STATUS_CSS, STATUS_LABEL, type LocationKind } from "@/lib/inventory/constants";

export type SP = Record<string, string | string[] | undefined>;
export const sp1 = (sp: SP, k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]) ?? "";

export const btn = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold disabled:opacity-50";
export const btnPrimary = `${btn} bg-accent text-accent-ink hover:opacity-90`;
export const btnSecondary = `${btn} border border-line bg-surface hover:bg-surface-2`;
export const btnDanger = `${btn} bg-danger text-white hover:opacity-90`;
export const input = "min-h-12 w-full rounded-xl border border-line bg-surface px-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30";

export function PageHeader({ title, sub, back, actions }: { title: string; sub?: React.ReactNode; back?: { href: string; label: string }; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1">
        {back && <Link href={back.href} className="mb-1 inline-flex min-h-9 items-center text-sm font-medium text-accent">← {back.label}</Link>}
        <h1 className="text-2xl font-semibold">{title}</h1>
        {sub && <div className="mt-0.5 text-ink-3">{sub}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Flash({ sp }: { sp: SP }) {
  const ok = sp1(sp, "ok"), err = sp1(sp, "err");
  if (!ok && !err) return null;
  return (
    <div role={err ? "alert" : "status"} className={`mb-4 rounded-xl border px-4 py-3 text-base font-medium ${err ? "border-danger/40 bg-danger-soft text-danger" : "border-good/40 bg-good-soft text-good"}`}>
      {err || ok}
    </div>
  );
}

export function Card({ title, children, actions, pad = true }: { title?: React.ReactNode; children: React.ReactNode; actions?: React.ReactNode; pad?: boolean }) {
  return (
    <section className="mb-4 rounded-2xl border border-line bg-surface shadow-sm">
      {(title || actions) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <h2 className="flex-1 text-lg font-semibold">{title}</h2>
          {actions}
        </div>
      )}
      <div className={pad ? "p-4" : ""}>{children}</div>
    </section>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const css = STATUS_CSS[status] ?? "bg-surface-2 text-ink-2 ring-line";
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-semibold ring-1 ${css}`}>{STATUS_LABEL[status] ?? status}</span>;
}

export function KindBadge({ kind }: { kind: string }) {
  const k = LOCATION_KINDS[kind as LocationKind];
  return <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-bold ${k?.css ?? "bg-surface-2"}`}>{k ? `${k.colour} · ${k.label}` : kind}</span>;
}

export function Field({ label, hint, children, className = "" }: { label: string; hint?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-sm font-semibold text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-3">{hint}</span>}
    </label>
  );
}

export function Select({ name, options, value, required, placeholder }: { name: string; options: readonly (string | { v: string; l: string })[]; value?: string | null; required?: boolean; placeholder?: string }) {
  return (
    <select name={name} defaultValue={value ?? ""} required={required} className={input}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (typeof o === "string" ? <option key={o} value={o}>{o}</option> : <option key={o.v} value={o.v}>{o.l}</option>))}
    </select>
  );
}

/** Password box for an electronic signature (OPS-023). Shows exactly what the signature means. */
export function ESign({ meaning, name }: { meaning: string; name: string }) {
  return (
    <fieldset className="rounded-xl border-2 border-accent/40 bg-accent-soft/40 p-3">
      <legend className="px-1 text-sm font-semibold text-accent">Electronic signature</legend>
      <p className="mb-2 text-sm text-ink-2">
        Signing as <b>{name}</b> — meaning: <b>{meaning}</b>. Your password confirms it is you.
      </p>
      <input type="password" name="password" required autoComplete="current-password" placeholder="Your password" className={input} />
    </fieldset>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-line p-6 text-center text-ink-3">{children}</p>;
}

export const fmtQty = (n: number | null | undefined) => (n == null ? "—" : Number.isInteger(n) ? String(n) : n.toFixed(2));
export const fmtMoney = (n: number | null | undefined, cur?: string | null) =>
  n == null ? "—" : `${cur ?? ""} ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim();
export const fmtDate = (d: string | null | undefined) => (d ? d.slice(0, 10) : "—");
export { daysUntil } from "@/lib/dates";
