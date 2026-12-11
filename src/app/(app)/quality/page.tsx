import { requirePerm } from "@/lib/auth/dal";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Quality" };

export default async function Page() {
  await requirePerm("erp.qa");
  return <ComingSoon title="Quality" what="QA release of quarantined stock, holds, recalls, complaints and deviations." />;
}
