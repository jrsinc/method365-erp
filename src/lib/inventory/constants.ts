// Safe to import from server and client code.

/** Stock statuses (design rule R2: stock is born in Quarantine; only Released stock can be picked). */
export const STOCK_STATUSES = ["Quarantine", "Released", "Hold", "Rejected", "Damaged", "Expired", "Returned", "Pending destruction"] as const;
export type StockStatus = (typeof STOCK_STATUSES)[number];

/**
 * Bin kinds and their colour (company rule, Dec 2026):
 *   Blue   = store / ready to ship (Released stock);
 *   Yellow = quarantine (Quarantine and Hold);
 *   Red    = rejected, damaged, expired and returns.
 * (OPS-004 5.9.8.1.5 still says rejected goes in yellow: the SOP needs updating to match.)
 * The key "Expired" is kept for the red kind so existing bins keep working.
 */
export const LOCATION_KINDS = {
  Released: { colour: "Blue", label: "Store / ready to ship", code: "", css: "bg-blue-600 text-white", holds: ["Released"] },
  Quarantine: { colour: "Yellow", label: "Quarantine", code: "QRN", css: "bg-yellow-300 text-yellow-950", holds: ["Quarantine", "Hold"] },
  Expired: { colour: "Red", label: "Rejected / expired / returns", code: "REJ", css: "bg-red-600 text-white", holds: ["Rejected", "Damaged", "Expired", "Returned", "Pending destruction"] },
} as const satisfies Record<string, { colour: string; label: string; code: string; css: string; holds: readonly StockStatus[] }>;
export type LocationKind = keyof typeof LOCATION_KINDS;
export const LOCATION_KIND_NAMES = Object.keys(LOCATION_KINDS) as LocationKind[];

/** Status colours follow the bin colours: blue = store / ready to ship, yellow = quarantine, red = rejected / expired / returns. */
export const STATUS_CSS: Record<string, string> = {
  Released: "bg-blue-100 text-blue-900 ring-blue-300",
  "Ready to ship": "bg-blue-600 text-white ring-blue-700",
  Quarantine: "bg-yellow-100 text-yellow-900 ring-yellow-400",
  Hold: "bg-yellow-200 text-yellow-950 ring-yellow-500",
  Rejected: "bg-red-100 text-red-900 ring-red-300",
  Damaged: "bg-red-100 text-red-900 ring-red-300",
  Expired: "bg-red-200 text-red-950 ring-red-400",
  Returned: "bg-red-100 text-red-900 ring-red-300",
  "Pending destruction": "bg-red-600 text-white ring-red-700",
  Destroyed: "bg-surface-2 text-ink-3 ring-line",
  "Returned to customer": "bg-surface-2 text-ink-3 ring-line",
  Approved: "bg-good-soft text-good ring-good/30",
};
/** What staff see for a status (Released stock is "in store"). */
export const STATUS_LABEL: Record<string, string> = { Released: "Released · store" };

/** Short zone codes for bin names: BIN-AMB-001, BIN-COLD-QRN-001, BIN-AMB-REJ-001. */
export const ZONE_CODES: Record<string, string> = {
  "Room temperature (15–25 °C)": "AMB", "Controlled room temperature (20–25 °C)": "CRT", "Cool (8–15 °C)": "COOL",
  "Refrigerated (2–8 °C)": "COLD", "Frozen (-25 to -15 °C)": "FRZ", "Deep frozen (below -60 °C)": "ULT",
};
export const binPrefix = (zone: string, kind: string) => {
  const k = LOCATION_KINDS[kind as keyof typeof LOCATION_KINDS]?.code;
  return `BIN-${ZONE_CODES[zone] ?? "GEN"}-${k ? `${k}-` : ""}`;
};

/** Temperature zones of storage locations. Items must be stored in their own zone (rule R8). */
/** What QA wants done with goods rejected at receipt. */
export const REJECT_ACTIONS = ["Return to supplier", "Keep in reject area until the supplier decides"] as const;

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

/** Returns (SOP OPS-010 / OPS-011, FRM/OPS/023). "Return Retention Storage" is printed twice on the form: listed once. */
export const RETURN_PURPOSES = ["Return retention storage", "Specification of storage", "Packaging, relabeling", "Destruction", "Other"] as const;
export const RETURN_MATERIAL_TYPES = ["Retention product return", "Study / investigational product"] as const;
/** OPS-010 5: used, open, partially open and unused drug are kept and counted apart. */
export const RETURN_USE_STATES = ["Unused", "Used", "Opened", "Partly used"] as const;

/** Disposition (SOP OPS-012, FRM/OPS/047): what the customer decides for each line. */
export const DISPOSITIONS = ["Destroy", "Store", "Return"] as const;
export type Disposition = (typeof DISPOSITIONS)[number];
/** Stock that can go on a disposition record: it is already in a red bin (rejected, damaged, expired, returned). */
export const DISPOSABLE_STATUSES = ["Returned", "Expired", "Rejected", "Damaged"] as const;
/** Disposition attachment kinds (under 40 characters: the upload form's limit). */
export const DISP_DOC = { approval: "Customer approval", legal: "Statutory / legal document", cert: "Vendor certificate of destruction" } as const;
