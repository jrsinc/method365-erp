// Receiving step by step: one question per screen, in the order of SOP OPS-003 (outside of the box, inside the box,
// the products, then sign). A question that depends on an earlier answer is asked only when it applies (no data
// logger → no logger number or excursion). Safe on server and client: pure functions over the saved receipt.
import { CARRIERS, STOCK_TYPES, VEHICLE_OK } from "./constants";

export const RECEIVE_PARTS = ["Shipping box", "Inside the box", "Products", "Finish"] as const;

export type StepKind = "choice" | "yesno" | "confirm" | "text" | "number" | "photos" | "docs" | "epcis" | "types" | "scan" | "review" | "link_po" | "notify" | "remarks" | "post";

export type ReceiveStep = {
  key: string; part: 0 | 1 | 2 | 3; kind: StepKind; q: string; hint?: string;
  /** Receipt column the answer is saved in (choice / yesno / confirm / text / number). */
  field?: string;
  options?: readonly string[];
  /** Can be skipped. */
  optional?: boolean;
  /** Scan steps: which product (1-based) of how many. */
  n?: number; of?: number;
};

/** What the steps look at: the saved receipt (answers) and how many lines are on it. */
export type StepReceipt = {
  po_id: string | null; carrier: string | null; supplier_name: string | null; box_checked_at: string | null; wizard_done: string | null; product_types: number | null;
  vehicle_ok: string | null; damage: number | null; damage_on_awb: number | null; address_ok: number | null; logger: string | null; logger_excursion: number | null;
  po_on_dn: number | null; dn_matches: number | null; epcis_received: number | null;
};

export function receiveSteps(r: StepReceipt, lineCount: number): ReceiveStep[] {
  const s: (ReceiveStep | false)[] = [
    // 1. Shipping box (outside), before it is opened.
    { key: "carrier", part: 0, kind: "choice", field: "carrier", q: "Which courier brought it?", options: CARRIERS },
    // "Other" → the courier's name, saved in place of "Other" (so a name not in the list keeps this question).
    !!r.carrier && (r.carrier === "Other" || !(CARRIERS as readonly string[]).includes(r.carrier)) && { key: "carrier_name", part: 0, kind: "text", field: "carrier", q: "What is the courier's name?" },
    { key: "awb", part: 0, kind: "text", field: "awb", q: "Tracking / airway bill number", hint: "On the courier label.", optional: true },
    { key: "box_count", part: 0, kind: "number", field: "box_count", q: "How many boxes came?", optional: true },
    { key: "shipper", part: 0, kind: "text", field: "shipper", q: "Who sent it?", hint: "The shipper's name on the label.", optional: true },
    { key: "dedusted", part: 0, kind: "confirm", field: "dedusted", q: "Dedust the box in the dedusting area", hint: "Clean, dry mop, before it is looked at closely or opened." },
    { key: "damage", part: 0, kind: "yesno", field: "damage", q: "Is the box damaged, wet or opened?" },
    r.damage === 1 && { key: "damage_on_awb", part: 0, kind: "yesno", field: "damage_on_awb", q: "Is “Material found in damaged condition” written on the airway bill and signed by the driver?" },
    r.damage === 1 && r.damage_on_awb === 0 && { key: "box_note", part: 0, kind: "text", field: "box_note", q: "Why isn't the damage written on the airway bill?", hint: "For example: the driver had left." },
    { key: "address_ok", part: 0, kind: "yesno", field: "address_ok", q: "Is our address on the label?" },
    { key: "vehicle_ok", part: 0, kind: "choice", field: "vehicle_ok", q: "Was the delivery vehicle OK?", hint: "Clean, closed, right temperature.", options: VEHICLE_OK },
    r.vehicle_ok === "No" && { key: "vehicle_note", part: 0, kind: "text", field: "vehicle_note", q: "What was wrong with the vehicle?", hint: "Details, and the deviation no. if one was raised (FRM/OPS/007)." },
    { key: "photos", part: 0, kind: "photos", q: "Take photos of the box", hint: r.damage === 1 ? "All six sides, the label and the damage. At least one photo is needed." : "All six sides and the label, plus the seal and logger if you see them." },

    // 2. Inside the box.
    { key: "stock_type", part: 1, kind: "choice", field: "stock_type", q: "What kind of stock is this?", options: STOCK_TYPES },
    { key: "logger", part: 1, kind: "choice", field: "logger", q: "Is there a data logger in the box?", options: ["Yes", "No"] },
    r.logger === "Yes" && { key: "logger_no", part: 1, kind: "text", field: "logger_no", q: "Logger number", hint: "Printed on the logger." },
    r.logger === "Yes" && { key: "logger_excursion", part: 1, kind: "yesno", field: "logger_excursion", q: "Does the logger show an alarm (temperature excursion)?" },
    r.logger === "Yes" && r.logger_excursion === 1 && { key: "logger_result", part: 1, kind: "text", field: "logger_result", q: "What does the logger show?", hint: "Highest / lowest temperature and for how long. QA is told at once." },
    { key: "seal_no", part: 1, kind: "text", field: "seal_no", q: "Seal number", hint: "Only if the box has a numbered seal.", optional: true },
    { key: "coa_attached", part: 1, kind: "yesno", field: "coa_attached", q: "Is a CoA (certificate of analysis) in the box?" },
    { key: "po_on_dn", part: 1, kind: "yesno", field: "po_on_dn", q: "Is the PO number on the delivery note?" },
    !!r.po_id && { key: "dn_matches", part: 1, kind: "yesno", field: "dn_matches", q: "Does the delivery note match the PO?", hint: "Same products, NDC and quantities." },
    (r.address_ok === 0 || r.po_on_dn === 0 || r.dn_matches === 0) && { key: "discrepancy_note", part: 1, kind: "text", field: "discrepancy_note", q: "Something doesn't match. What was done?", hint: `${[r.address_ok === 0 && "Address not on the label", r.po_on_dn === 0 && "no PO number on the delivery note", r.dn_matches === 0 && "delivery note doesn't match the PO"].filter(Boolean).join(", ")}. QA and the HOD Warehouse are told automatically.` },
    { key: "docs", part: 1, kind: "docs", q: "Add the papers from the box", hint: "Delivery note, invoice, CoA, logger file: take a photo or choose files.", optional: true },
    { key: "t3_attached", part: 1, kind: "yesno", field: "t3_attached", q: "Did DSCSA data (TI / TS / T3) come with the shipment?" },
    { key: "epcis_received", part: 1, kind: "yesno", field: "epcis_received", q: "Did the supplier send an EPCIS file?" },
    r.epcis_received === 1 && { key: "epcis", part: 1, kind: "epcis", q: "Load the EPCIS file", hint: "Each pack you scan is then checked against it.", optional: true },

    // 3. Products: how many kinds, then each kind on its own.
    { key: "types", part: 2, kind: "types", q: "How many different products are in the box?", hint: "Count each product (name and strength) once, however many packs there are." },
    ...Array.from({ length: Math.min(r.product_types ?? 0, 50) }, (_, i): ReceiveStep => (
      { key: `scan_${i + 1}`, part: 2, kind: "scan", n: i + 1, of: r.product_types ?? 0, q: `Product ${i + 1} of ${r.product_types}: scan every pack of it` })),
    lineCount > 0 && { key: "review", part: 2, kind: "review", q: "Check what you received" },

    // 4. Finish.
    !r.po_id && { key: "link_po", part: 3, kind: "link_po", q: "Do you know the PO now?", hint: "You can also link it later, after posting.", optional: true },
    { key: "notify", part: 3, kind: "notify", q: "Tell someone these goods arrived?", hint: "They see it in their CRM bell.", optional: true },
    { key: "kit_range", part: 3, kind: "text", field: "kit_range", q: "Kit range", hint: "First and last kit number, if the shipment has kits.", optional: true },
    { key: "seq_range", part: 3, kind: "text", field: "seq_range", q: "Sequence range", hint: "First and last sequence number, if any.", optional: true },
    { key: "remarks", part: 3, kind: "remarks", q: "Any remarks?", optional: true },
    { key: "post", part: 3, kind: "post", q: "Sign and post the receipt" },
  ];
  return s.filter((x): x is ReceiveStep => !!x);
}

/**
 * Step keys answered or skipped. Box steps count as answered once the box was checked (receipts started before).
 * A required question is answered only when its answer is saved: it can never be passed over on the way to posting.
 */
export function stepDone(r: StepReceipt, step: ReceiveStep) {
  if (step.kind === "post") return false;
  if (step.field && !step.optional && step.kind !== "photos" && (r as unknown as Record<string, unknown>)[step.field] == null) return false;
  // Answered once a name replaces "Other" (choosing "Other" again asks again).
  if (step.key === "carrier_name") return r.carrier !== "Other";
  if (step.part === 0 && r.box_checked_at) return true;
  return (r.wizard_done ?? "").split(",").includes(step.key);
}

/** The step to show: the one asked for (if it is not past the first open one), else the first open one. */
export function currentStep(steps: ReceiveStep[], r: StepReceipt, asked?: string) {
  const open = steps.findIndex((x) => !stepDone(r, x));
  const first = open < 0 ? steps.length - 1 : open;
  const want = asked ? steps.findIndex((x) => x.key === asked) : -1;
  // The products part can't start before the box is checked.
  const i = want >= 0 && want <= first ? want : first;
  return { index: i, step: steps[i] };
}
