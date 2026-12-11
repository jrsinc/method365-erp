"use client";

/** Prints the current page (SOP: alarms are acknowledged, printed and reviewed). */
export function PrintNow({ className }: { className?: string }) {
  return <button type="button" onClick={() => window.print()} className={className}>Print</button>;
}
