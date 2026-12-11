/**
 * ERP permissions. They are granted on the CRM's Access roles page (the CRM keeps users and roles), and stored in
 * the same `roles.permissions` list as the CRM's own permissions. Super Admin, and any role set to "*", has all.
 * Keep this list identical to the ERP group in the CRM's src/lib/config.ts (see CRM-CHANGES.md).
 */
export const ERP_PERMISSIONS = [
  ["erp.view", "Open the ERP", "See stock, receipts, shipments and reports. Needed for everything else below."],
  ["erp.receive", "Receive goods", "Book receipts against purchase orders and returns, scan, print the Goods Receipt Report."],
  ["erp.store", "Put away and move stock", "Put away, move between bins and warehouses, count stock."],
  ["erp.ship", "Pick, pack and ship", "Pick lists, packing, shipping documents."],
  ["erp.qa", "QA release and checks", "Release or reject quarantined stock, second checks, QA approvals on ERP records."],
  ["erp.adjust", "Adjust stock", "Stock adjustments with a reason (above the set value they need approval)."],
  ["erp.approve", "Approve adjustments", "Approve stock adjustments above the set value."],
  ["erp.recall", "Recalls", "Put lots on recall hold, run recall and mock-recall reports."],
  ["erp.quality", "Quality events", "Complaints, deviations, spills and other quality records."],
  ["erp.facility", "Facility and equipment", "Cleaning, pest control, maintenance, calibration, security and continuity records."],
  ["erp.unblinded", "See unblinded data", "Treatment-arm and randomisation data for blinded studies. Give to unblinded staff only."],
  ["erp.settings", "ERP settings", "Warehouses, bins, units and other ERP set-up."],
] as const;

export type ErpPermission = (typeof ERP_PERMISSIONS)[number][0];
export const ERP_PERMISSION_KEYS: ErpPermission[] = ERP_PERMISSIONS.map((p) => p[0]);
