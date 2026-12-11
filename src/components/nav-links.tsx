"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./icon";

type Item = { href: string; label: string; icon: string };

const active = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));

/** Side rail on tablets and desktops. */
export function SideNav({ items }: { items: Item[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-col gap-1 p-2">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={active(path, i.href) ? "page" : undefined}
          className="flex min-h-14 items-center gap-3 rounded-xl px-4 text-base font-medium text-nav-ink hover:bg-white/10 aria-[current=page]:bg-nav-accent aria-[current=page]:text-white"
        >
          <Icon d={i.icon} />
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

/** Bottom tab bar on phones: large thumb targets, at most 5 tabs (the rest are in "More"). */
export function BottomNav({ items }: { items: Item[] }) {
  const path = usePathname();
  const main = items.slice(0, 4);
  const more = items.slice(4);
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
      <ul className="grid" style={{ gridTemplateColumns: `repeat(${main.length + (more.length ? 1 : 0)}, minmax(0, 1fr))` }}>
        {main.map((i) => (
          <li key={i.href}>
            <Link
              href={i.href}
              aria-current={active(path, i.href) ? "page" : undefined}
              className="flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-medium text-ink-3 aria-[current=page]:text-accent"
            >
              <Icon d={i.icon} />
              {i.label}
            </Link>
          </li>
        ))}
        {more.length > 0 && (
          <li>
            <details className="group relative h-full">
              <summary className="flex min-h-16 cursor-pointer list-none flex-col items-center justify-center gap-1 text-xs font-medium text-ink-3 [&::-webkit-details-marker]:hidden">
                <Icon d="M5 12h.01M12 12h.01M19 12h.01" />
                More
              </summary>
              <div className="absolute bottom-full right-2 mb-2 w-52 rounded-xl border border-line bg-surface p-1 shadow-lg">
                {more.map((i) => (
                  <Link key={i.href} href={i.href} className="flex min-h-12 items-center gap-3 rounded-lg px-3 text-base hover:bg-surface-2">
                    <Icon d={i.icon} className="size-5" />
                    {i.label}
                  </Link>
                ))}
              </div>
            </details>
          </li>
        )}
      </ul>
    </nav>
  );
}
