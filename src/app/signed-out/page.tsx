import { PlainPage } from "@/components/plain-page";

export const metadata = { title: "Signed out" };

const REASONS: Record<string, string> = {
  "missing-state": "The sign-in link was incomplete or opened in a different browser. Please sign in again.",
  "state-mismatch": "The sign-in didn't match this browser. Please sign in again.",
  "code-invalid": "The sign-in link has expired or was already used. Please sign in again.",
  "crm-session-ended": "Your CRM session has ended. Please sign in again.",
};

export default async function SignedOut({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const { reason } = await searchParams;
  return (
    <PlainPage title={reason ? "Sign-in didn't complete" : "You're signed out"}>
      <p>{(reason && REASONS[reason]) ?? "You have been signed out of the ERP and the CRM on this device."}</p>
      <a href="/auth/start" className="inline-flex min-h-12 items-center rounded-xl bg-accent px-6 font-semibold text-accent-ink">Sign in</a>
    </PlainPage>
  );
}
