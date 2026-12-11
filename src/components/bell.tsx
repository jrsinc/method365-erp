"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { markNoticesRead } from "@/lib/actions/notices";

type N = { id: number; title: string; path: string; read: boolean; at: string };

/** Notification bell: ERP notices (goods without a PO, PO linked, receipts posted). Checks every minute. */
export function Bell({ initial }: { initial: N[] }) {
  const [list, setList] = useState(initial);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const unread = list.filter((n) => !n.read).length;

  const load = useCallback(async () => {
    if (document.hidden) return;
    try {
      const r = await fetch("/notices", { cache: "no-store" });
      if (r.ok) setList((await r.json()).notices ?? []);
    } catch { /* offline: try again next minute */ }
  }, []);

  useEffect(() => {
    const t = setInterval(load, 60_000);
    document.addEventListener("visibilitychange", load);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", load); };
  }, [load]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const toggle = () => {
    setOpen((o) => !o);
    if (!open && unread) {
      markNoticesRead().catch(() => {});
      setTimeout(() => setList((l) => l.map((n) => ({ ...n, read: true }))), 4000);
    }
  };

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={toggle} aria-label={unread ? `Notifications, ${unread} new` : "Notifications"} aria-expanded={open}
        className="relative grid size-11 place-items-center rounded-lg border border-line text-lg hover:bg-surface-2">
        <span aria-hidden="true">🔔</span>
        {unread > 0 && <span className="absolute -top-1 -right-1 grid min-w-5 place-items-center rounded-full bg-danger px-1 text-xs font-bold text-white">{unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-[min(22rem,90vw)] overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
          <p className="border-b border-line px-3 py-2 font-semibold">Notifications</p>
          {list.length === 0 ? <p className="p-3 text-ink-3">Nothing yet.</p> : (
            <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto">
              {list.map((n) => (
                <li key={n.id}>
                  <Link href={n.path} onClick={() => setOpen(false)} className={`block px-3 py-2 text-sm hover:bg-surface-2 ${n.read ? "text-ink-2" : "font-semibold"}`}>
                    {!n.read && <span className="mr-1 inline-block size-2 rounded-full bg-accent" aria-hidden="true" />}
                    {n.title}
                    <span className="block text-xs font-normal text-ink-3">{n.at} UTC</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
