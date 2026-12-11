"use client";
import { useRef } from "react";
import { ScanInput } from "@/components/scanner";

/** Scan a pack: posts the code to the scanPick action (server checks product, lot and expiry against the pick list). */
export function PickScan({ id, action }: { id: string; action: (fd: FormData) => Promise<void> }) {
  const form = useRef<HTMLFormElement>(null);
  const code = useRef<HTMLInputElement>(null);
  return (
    <form ref={form} action={action}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="code" ref={code} />
      <ScanInput placeholder="Scan each pack (GS1 DataMatrix / GS1-128)" onScan={(c) => { if (code.current && form.current) { code.current.value = c; form.current.requestSubmit(); } }} />
    </form>
  );
}
