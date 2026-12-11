import { requirePerm } from "@/lib/auth/dal";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Reports" };

export default async function Page() {
  await requirePerm("erp.view");
  return <ComingSoon title="Reports" what="Stock on hand, low stock, expiring in 30/60/90 days, stock value and movement history." />;
}
