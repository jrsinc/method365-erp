/**
 * Controlled form templates (SOP form register). Printouts carry exactly these header values.
 * When QA issues a new version, update the version and effective date here (and keep the old layout if records
 * must reprint on their original version).
 */
export const FORMS = {
  "FRM/OPS/007": { number: "JRS/FRM/OPS/007", version: "2.0", title: "GOOD RECEIPT REPORT", sop: "JRS/SOP/OPS/003", effective: "10-AUG-2023" },
  "FRM/OPS/019": { number: "JRS/FRM/OPS/019", version: "2.0", title: "DISTRIBUTION CHECKLIST", sop: "JRS/SOP/OPS/004", effective: "15-OCT-2025" },
  "FRM/OPS/015": { number: "JRS/FRM/OPS/015", version: "5.0", title: "CERTIFICATE OF PEDIGREE", sop: "JRS/SOP/OPS/004", effective: "15-OCT-2025" },
  "FRM/OPS/017": { number: "JRS/FRM/OPS/017", version: "4.0", title: "TEMPERATURE MONITORING RECORD", sop: "JRS/SOP/OPS/004", effective: "30-APR-2025" },
  "FRM/OPS/050": { number: "JRS/FRM/OPS/050", version: "1.0", title: "REUSABLE SHIPPER TRACKING REGISTER", sop: "JRS/SOP/OPS/034", effective: "27-APR-2026" },
  "FRM/OPS/023": { number: "JRS/FRM/OPS/023", version: "2.0", title: "CLINICAL SUPPLIES RETURN FORM", sop: "JRS/SOP/OPS/011", effective: "03-SEP-2025" },
  "FRM/OPS/020": { number: "JRS/FRM/OPS/020", version: "1.0", title: "RETURN RECONCILIATION LOG", sop: "JRS/SOP/OPS/010", effective: "25-SEP-2023" },
  "FRM/OPS/047": { number: "JRS/FRM/OPS/047", version: "2.0", title: "CUSTOMER PRODUCT DISPOSITION RECORD", sop: "JRS/SOP/OPS/012", effective: "23-SEP-2026" },
  "FRM/OPS/009": { number: "JRS/FRM/OPS/009", version: "3.0", title: "CERTIFICATE OF DESTRUCTION", sop: "JRS/SOP/OPS/012", effective: "31-MAR-2025" },
  "WH/LBL/001": { number: "WH/LBL/001-02", version: "02", title: "PRODUCT IDENTIFICATION LABEL", sop: "JRS/SOP/OPS/004", effective: "" },
} as const;
