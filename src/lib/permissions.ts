/**
 * ERP permissions. They are granted to ERP roles on the ERP's own Access page (/access), not in the CRM. Every
 * active CRM user can open the ERP (erp.view); a user's ERP role decides the rest. CRM Super Admins have all.
 */
export const ERP_PERMISSIONS = [
  ["erp.view", "Open the ERP", "Every user has this: see stock, items and reports."],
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
  ["erp.access", "Manage ERP access", "Create and change ERP roles and give users their ERP role."],
] as const;

export type ErpPermission = (typeof ERP_PERMISSIONS)[number][0];
export const ERP_PERMISSION_KEYS: ErpPermission[] = ERP_PERMISSIONS.map((p) => p[0]);
