import Link from "next/link";
import { requireUser, can } from "@/lib/auth/dal";
import { get } from "@/lib/db";
import { NAV } from "@/lib/nav";
import { Icon } from "@/components/icon";

export const metadata = { title: "Home" };

/** Open purchase orders still waiting for goods (read from the CRM's tables). */
function openPoCount() {
  try {
    return get<{ n: number }>("SELECT COUNT(*) n FROM purchase_orders WHERE status IN ('Sent','Confirmed','Partially received')")?.n ?? 0;
  } catch {
    return null; // table not present in this CRM database
  }
}
function openSoCount() {
  try {
    return get<{ n: number }>("SELECT COUNT(*) n FROM sales_orders WHERE status IN ('Confirmed','Partially shipped')")?.n ?? 0;
  } catch {
    return null;
  }
}

export default async function Home() {
  const user = await requireUser();
  const pos = openPoCount();
  const sos = openSoCount();
  const tiles = NAV.filter((n) => n.href !== "/" && can(user, n.perm));

  const stats: { label: string; value: string; hint: string }[] = [
    { label: "POs waiting for goods", value: pos == null ? "—" : String(pos), hint: "Sent, confirmed or part-received in the CRM" },
    { label: "SOs to ship", value: sos == null ? "—" : String(sos), hint: "Confirmed or part-shipped in the CRM" },
    { label: "In quarantine", value: "—", hint: "Available after inventory is set up" },
    { label: "Expiring in 90 days", value: "—", hint: "Available after inventory is set up" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Hello, {user.name.split(/\s+/)[0]}</h1>
        <p className="text-ink-3">What would you like to do?</p>
      </div>

      <section aria-label="Tasks" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className="flex min-h-28 flex-col items-start justify-between rounded-2xl border border-line bg-surface p-4 text-lg font-semibold shadow-sm hover:border-accent hover:bg-accent-soft active:scale-[0.99]"
          >
            <span className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent"><Icon d={t.icon} /></span>
            {t.label}
          </Link>
        ))}
      </section>

      <section aria-label="Today" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-2xl border border-line bg-surface p-4">
            <p className="text-sm text-ink-3">{s.label}</p>
            <p className="mt-1 text-3xl font-semibold">{s.value}</p>
            <p className="mt-1 text-xs text-ink-3">{s.hint}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
