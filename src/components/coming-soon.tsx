import Link from "next/link";

export function ComingSoon({ title, what }: { title: string; what: string }) {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <div className="rounded-2xl border border-dashed border-line bg-surface p-6">
        <p className="text-lg font-medium">Coming in the next step</p>
        <p className="mt-1 text-ink-2">{what}</p>
        <Link href="/" className="mt-4 inline-flex min-h-12 items-center rounded-xl bg-accent px-5 font-semibold text-accent-ink">Back to Home</Link>
      </div>
    </div>
  );
}
