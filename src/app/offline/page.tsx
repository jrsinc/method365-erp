import { PlainPage } from "@/components/plain-page";

export const metadata = { title: "Offline" };

export default function Offline() {
  return (
    <PlainPage title="No connection">
      <p>The ERP needs a connection to record stock. Nothing has been saved while offline.</p>
      <p>If the system stays down, use the paper downtime forms and enter them when it is back.</p>
    </PlainPage>
  );
}
