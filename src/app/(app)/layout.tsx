import { requireUser, can } from "@/lib/auth/dal";
import { userRoleLabel } from "@/lib/roles";
import { NAV } from "@/lib/nav";
import { SideNav, BottomNav } from "@/components/nav-links";
import { Bell } from "@/components/bell";
import { erpNotices } from "@/lib/notify";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const items = NAV.filter((n) => can(user, n.perm)).map(({ href, label, icon }) => ({ href, label, icon }));
  const notices = erpNotices(user.id).map(({ id, title, path, read, created_at }) => ({ id, title, path, read: !!read, at: created_at }));
  const crm = process.env.CRM_URL?.replace(/\/+$/, "");
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
      <aside className="no-print hidden bg-nav md:flex md:min-h-dvh md:flex-col">
        <div className="px-5 py-5">
          <p className="text-lg font-semibold text-white">Method365 ERP</p>
          <p className="text-xs text-nav-muted">Warehouse &amp; inventory</p>
        </div>
        <SideNav items={items} />
        <div className="mt-auto space-y-1 p-4 text-sm text-nav-muted">
          {crm && <a href={crm} className="flex min-h-11 items-center rounded-lg px-2 hover:bg-white/10 hover:text-white">Open CRM ↗</a>}
        </div>
      </aside>

      <div className="flex min-h-dvh flex-col pb-20 md:pb-0">
        <header className="no-print sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-surface/95 px-4 py-2 backdrop-blur pt-[max(0.5rem,env(safe-area-inset-top))]">
          <p className="text-base font-semibold md:hidden">Method365 ERP</p>
          <div className="ml-auto flex items-center gap-3">
            <Bell initial={notices} />
            <div className="hidden text-right leading-tight sm:block">
              <p className="text-sm font-medium">{user.name}</p>
              <p className="text-xs text-ink-3">{userRoleLabel(user)}</p>
            </div>
            <span className="grid size-10 place-items-center rounded-full text-sm font-semibold text-white" style={{ background: user.avatar_color }} aria-hidden="true">
              {user.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase()}
            </span>
            <form action="/auth/signout" method="post">
              <button type="submit" className="min-h-11 rounded-lg border border-line px-3 text-sm font-medium hover:bg-surface-2">Sign out</button>
            </form>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 md:px-6">{children}</main>
      </div>

      <BottomNav items={items} />
    </div>
  );
}
