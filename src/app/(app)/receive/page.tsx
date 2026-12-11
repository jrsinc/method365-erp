import { requirePerm } from "@/lib/auth/dal";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Receive" };

export default async function Page() {
  await requirePerm("erp.receive");
  return <ComingSoon title="Receive" what="Scan goods against a purchase order, check temperature and CoA, and print the Goods Receipt Report for signing." />;
}
