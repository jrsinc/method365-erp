import { requirePerm } from "@/lib/auth/dal";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Stock" };

export default async function Page() {
  await requirePerm("erp.view");
  return <ComingSoon title="Stock" what="Stock on hand by warehouse, bin and lot, with expiry and status (quarantine, released, on hold)." />;
}
