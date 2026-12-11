export const dynamic = "force-dynamic";

/** Print pages: no menus, paper-like, A4. */
export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return <div className="print-root bg-white text-black">{children}</div>;
}
