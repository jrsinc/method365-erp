"use client";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { ScanInput } from "@/components/scanner";
import { parseGs1 } from "@/lib/gs1";

/** Scan a pack (finds its lot), a bin label (finds the bin) or type a name. */
export function StockScan() {
  const router = useRouter();
  const onScan = useCallback((code: string) => {
    const g = parseGs1(code);
    const q = g.lot ?? g.gtin ?? g.plain ?? code.trim();
    router.push(`/stock?q=${encodeURIComponent(q)}`);
  }, [router]);
  return <ScanInput onScan={onScan} autoFocus={false} placeholder="Scan a pack or bin label, or type a name / lot / bin" />;
}
