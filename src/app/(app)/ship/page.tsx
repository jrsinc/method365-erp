import { requirePerm } from "@/lib/auth/dal";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Ship" };

export default async function Page() {
  await requirePerm("erp.ship");
  return <ComingSoon title="Ship" what="Pick by FEFO against sales orders, pack, and print the shipping documents." />;
}
