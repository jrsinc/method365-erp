// Safe to import from server and client code.

/** Stock statuses (design rule R2: stock is born in Quarantine; only Released stock can be picked). */
export const STOCK_STATUSES = ["Quarantine", "Released", "Hold", "Rejected", "Damaged", "Expired"] as const;
export type StockStatus = (typeof STOCK_STATUSES)[number];

/**
 * Bin kinds and their colour (OPS-004 5.9.8): Quarantine = Yellow, Active (released) = Blue, Expired = Red.
 * Rejected and damaged material also goes in Quarantine (yellow) bins (5.9.8.1.5).
 */
export const LOCATION_KINDS = {
  Quarantine: { colour: "Yellow", css: "bg-yellow-300 text-yellow-950", holds: ["Quarantine", "Hold", "Rejected", "Damaged"] },
  Released: { colour: "Blue", css: "bg-blue-600 text-white", holds: ["Released"] },
  Expired: { colour: "Red", css: "bg-red-600 text-white", holds: ["Expired"] },
} as const satisfies Record<string, { colour: string; css: string; holds: readonly StockStatus[] }>;
export type LocationKind = keyof typeof LOCATION_KINDS;
export const LOCATION_KIND_NAMES = Object.keys(LOCATION_KINDS) as LocationKind[];

export const STATUS_CSS: Record<StockStatus, string> = {
  Quarantine: "bg-yellow-100 text-yellow-900 ring-yellow-300",
  Released: "bg-blue-100 text-blue-900 ring-blue-300",
  Hold: "bg-orange-100 text-orange-900 ring-orange-300",
  Rejected: "bg-red-100 text-red-900 ring-red-300",
  Damaged: "bg-red-100 text-red-900 ring-red-300",
  Expired: "bg-red-200 text-red-950 ring-red-400",
};

/** Temperature zones of storage locations. Items must be stored in their own zone (rule R8). */
export const ZONES = [
  "Room temperature (15–25 °C)",
  "Controlled room temperature (20–25 °C)",
  "Cool (8–15 °C)",
  "Refrigerated (2–8 °C)",
  "Frozen (-25 to -15 °C)",
  "Deep frozen (below -60 °C)",
] as const;
export type Zone = (typeof ZONES)[number];

/** Zones an item of `itemZone` may be stored in. CRT (20–25) lies inside room temperature (15–25), so it qualifies. */
export function zonesFor(itemZone: string | null | undefined): string[] {
  if (!itemZone) return [];
  if (itemZone === ZONES[0]) return [ZONES[0], ZONES[1]];
  return [itemZone];
}

/** Best guess of the zone from the CRM product's "Temp. requirement" text. */
export function zoneFromTempRequirement(t: string | null | undefined): Zone | null {
  if (!t) return null;
  const exact = ZONES.find((z) => z === t);
  if (exact) return exact;
  const s = t.toLowerCase();
  if (/2\s*[-–]\s*8|refrig|fridge/.test(s)) return "Refrigerated (2–8 °C)";
  if (/below\s*-?\s*60|deep|ultra|-70|-80/.test(s)) return "Deep frozen (below -60 °C)";
  if (/-25|-20|-15|frozen|freez/.test(s) && !/do not freeze/.test(s)) return "Frozen (-25 to -15 °C)";
  if (/8\s*[-–]\s*15|cool/.test(s)) return "Cool (8–15 °C)";
  if (/20\s*[-–]\s*25|controlled room/.test(s)) return "Controlled room temperature (20–25 °C)";
  if (/15\s*[-–]\s*25|room temp|ambient/.test(s)) return "Room temperature (15–25 °C)";
  return null;
}

export const ADJUST_REASONS = ["Count variance", "Damaged in storage", "Breakage", "QC sample", "Found stock", "Data entry correction", "Other"] as const;
export const STOCK_TYPES = ["New", "Recalled", "Returned", "Damaged"] as const;
export const YES_NO_NA = ["Yes", "No", "N/A"] as const;
export const VEHICLE_OK = ["Yes", "No", "Not able to confirm"] as const;
export const CARRIERS = ["FedEx", "UPS", "DHL", "World Courier", "Marken", "Cryoport", "Own vehicle", "Other"] as const;

export const RECEIPT_STATUSES = ["Draft", "Awaiting QA", "QA approved", "QA rejected", "Partly approved"] as const;

/** CRM supplier statuses that may deliver (rule R7). Others block a receipt. */
export const SUPPLIER_OK = ["Approved", "Active"];
/** CRM purchase-order statuses that can be received against. */
export const PO_OPEN = ["Sent", "Confirmed", "Partially received"];
