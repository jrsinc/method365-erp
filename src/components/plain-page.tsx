export function PlainPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-bg p-6">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 text-center shadow-sm">
        <p className="text-sm font-semibold uppercase tracking-wide text-ink-3">Method365 ERP</p>
        <h1 className="mt-2 text-2xl font-semibold">{title}</h1>
        <div className="mt-3 space-y-4 text-ink-2">{children}</div>
      </div>
    </main>
  );
}
