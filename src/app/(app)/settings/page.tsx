import { requirePerm } from "@/lib/auth/dal";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Settings" };

export default async function Page() {
  await requirePerm("erp.settings");
  return <ComingSoon title="Settings" what="Warehouses, bins, storage zones and units." />;
}
