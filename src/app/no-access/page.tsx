import Link from "next/link";
import { PlainPage } from "@/components/plain-page";

export const metadata = { title: "No access" };

export default async function NoAccess({ searchParams }: { searchParams: Promise<{ reason?: string; perm?: string }> }) {
  const { reason, perm } = await searchParams;
  const crm = process.env.CRM_URL?.replace(/\/+$/, "");
  return (
    <PlainPage title={reason === "password" ? "Change your password first" : "You don't have access"}>
      {reason === "password" ? (
        <p>Your password must be changed before you can use the ERP. Change it in the CRM, then come back.</p>
      ) : perm ? (
        <p>Your role can&apos;t use this part of the ERP. Ask a Super Admin to add it to your role on the CRM&apos;s Access roles page.</p>
      ) : (
        <p>Your role doesn&apos;t include the ERP. Ask a Super Admin to give your role <b>Open the ERP</b> on the CRM&apos;s Access roles page.</p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        {perm && <Link href="/" className="inline-flex min-h-12 items-center rounded-xl bg-accent px-5 font-semibold text-accent-ink">ERP home</Link>}
        {crm && <a href={crm} className="inline-flex min-h-12 items-center rounded-xl border border-line px-5 font-semibold">Open CRM</a>}
      </div>
    </PlainPage>
  );
}
