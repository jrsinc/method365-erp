"use client";
import { useRouter } from "next/navigation";
import { ScanInput } from "@/components/scanner";

/** Scan a pack from the outside of the delivery: the page lists every open PO with that product. */
export function FindScan() {
  const router = useRouter();
  return <ScanInput autoFocus={false} placeholder="Scan a product barcode to find its purchase orders" onScan={(c) => router.push(`/receive?scan=${encodeURIComponent(c)}`)} />;
}
