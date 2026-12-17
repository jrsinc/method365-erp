# Method365 ERP: modules, flows and SOP form coverage

**Status:** draft design for review (v0.1, 10-DEC-2026). Nothing is built yet.
**Scope:** clinical-trial supply depot operations at JRS INC, under GMP and GDP (EU GDP 2013/C 343/01, WHO GDP, 21 CFR Part 11 / EU Annex 11, DSCSA for US shipments).
**Source:** the 31 OPS SOPs in `9 - Quality documents / 1. SOP- MASTER / … / OPS / Current` (plus OPS-018, OPS-029 and FRM-OPS-017 from the sub-folders). About 60 forms and labels were read page by page.

How to read this document:
1. [Design rules](#1-design-rules-gmp--gdp) – the rules every screen follows.
2. [Module map](#2-module-map) – all modules, and which SOP each one serves.
3. [End-to-end flow](#3-end-to-end-flow) and [process flow charts](#4-process-flow-charts).
4. [Scan to receive](#5-scan-to-receive) – how one scan fills the Goods Receipt Report.
5. [Printing and signing forms](#6-printing-and-signing-sop-forms).
6. [Form coverage matrix](#7-form-coverage-matrix) – every SOP form, the ERP screen that fills it, and where each field comes from.
7. [Gaps and decisions needed](#8-gaps-and-decisions-needed).
8. [Build order](#9-build-order).

---

## 1. Design rules (GMP / GDP)

These apply to every module. They come from the SOPs and from Part 11 / Annex 11, and the ERP enforces them in code, not by training alone.

| # | Rule | From |
|---|---|---|
| R1 | **Every record prints as its SOP form.** Same form number, version, title, related SOP, effective date, field order and signature blocks, plus "Page n of N". Sign by hand on paper, or e-sign. | All forms; user request |
| R2 | **Stock is born in Quarantine.** Nothing can be picked until QA releases it. Statuses: Quarantine, Released, Hold (QA / recall / excursion), Rejected, Damaged, Returned, Expired, Pending destruction, Destroyed. | OPS-003, 004, 010, 011, 013 |
| R3 | **Four-eyes on every critical step.** "Performed by" and "Checked / approved by" must be different people. QA second check at pick, QA approval at release, destruction and recall. | OPS-003, 004, 012, 013, 026 |
| R4 | **Electronic signature = user ID + password at the moment of signing**, with the signature's meaning (Performed / Checked / Reviewed / Approved), full name, date and time (with time zone). It is bound to that version of the record, and shown on screen and on every printout. | OPS-023 |
| R5 | **Audit trail on everything.** Who, what, when, old value and new value, and why. Nobody can edit or delete it. It is written to the CRM's shared `audit_log`. | OPS-023, Annex 11 |
| R6 | **No silent changes after signing.** Changing a signed record needs a reason, and the old signatures stay visible. If an override happens, both signatures are kept. | OPS-023 §5.7.5 |
| R7 | **Only qualified partners.** Receive only from Approved Supplier List vendors whose address matches. Ship only to QA-qualified customers. Use only approved 3PL, destruction, pest-control and maintenance vendors. | OPS-001, 003, 009, 012, 015, 016 |
| R8 | **Storage condition is enforced at putaway.** The product's storage class must match the location's temperature zone. Segregation rules are checked: no two shipments in one bin, no same product of two clients in one bin, ancillaries apart from medicine, returns apart from active stock, hazmat in hazmat zones. | OPS-004, 011, 030 |
| R9 | **FEFO picking** within the client's lot and expiry rules. The pick screen shows the lot to take. | OPS-004, 006 |
| R10 | **Training gate.** A user may only do or sign a step whose SOP they are trained on, at its current version. Hazmat shipping needs a valid 49 CFR 172.704 certificate (24-month expiry). | OPS-019, 030 |
| R11 | **Timers and alarms** for every SOP deadline: recall 24 h, complaint 24 h / 3 days / 30 days / 10 working days, return reconciliation 7 working days, expiry notice 30 days, maintenance, calibration, cleaning, pest control, mock recall in Q4, mock drill, BCP test yearly. | many |
| R12 | **Blinding.** Blinded users never see treatment-arm data. Exports and e-mails of unblinded data follow OPS-033: unblinded recipients only, password, disclaimer, and a checklist before sending. | OPS-026, 033 |
| R13 | **Downtime fallback.** If the ERP or the internet is down, work continues on the printed blank forms. When the ERP is back, entries are back-entered with the paper reference, the original date and time, and a second-person check. A deviation is raised. | OPS-022 |
| R14 | **The ERP itself is a validated GxP system.** URS, IQ, OQ and PQ are done before go-live and on each major change, using the OPS-024 approach. The ERP keeps its own validation register. | OPS-024, 025 |

---

## 2. Module map

The CRM keeps sales, purchasing, customers, suppliers, users, roles, HR, backups and the audit log. The ERP reads those and owns everything that happens to physical stock and to GxP quality records.

```mermaid
flowchart LR
  subgraph CRM["CRM (crm.method365sign.com) - owns shared tables"]
    C1[Customers & qualification]
    C2[Suppliers & Approved Supplier List]
    C3[Products]
    C4[Quotes / Sales orders]
    C5[Purchase orders]
    C6[Users, roles, HR & training]
    C7[Audit log & backups]
  end
  subgraph ERP["ERP (erp.method365sign.com) - owns erp_ tables"]
    E1[M1 Masters]
    E2[M2 Receiving]
    E3[M3 Inventory & storage]
    E4[M4 Outbound & distribution]
    E5[M5 Temperature & environment]
    E6[M6 Returns]
    E7[M7 Disposition & destruction]
    E8[M8 Recall & mock recall]
    E9[M9 Study close-out reconciliation]
    E10[M10 Quality events]
    E11[M11 Facility, equipment & cleaning]
    E12[M12 Security & business continuity]
    E13[M13 Hazardous materials]
    E14[M14 Labels, forms & documents]
    E15[M15 Reports & dashboard]
  end
  C3 --> E1
  C5 --> E2
  C4 --> E4
  C1 --> E4
  C2 --> E2
  C6 --> E14
  E2 --> E3 --> E4
  E4 --> E6 --> E7
  E3 --> E8
  E3 --> E9
  E5 --> E10
  E2 -. marks PO lines received .-> C5
  ERP -. writes .-> C7
```

| Module | What it does | SOPs | Forms / labels it prints |
|---|---|---|---|
| **M0 Core** (in every module) | Sign-in through the CRM, permissions, e-signature, audit trail, training gate, timers and alerts, downtime back-entry | OPS-019, 022, 023 | FRM/OPS/022 E-signature format (enrolment) |
| **M1 Masters** | Items linked to CRM products (GTIN, NDC/MA#, manufacturer, storage class, pack size, weight, dimensions, lot or serial control, hazmat class, photos). Studies/protocols (sponsor, blinding, sites, LPO date). Sites. Warehouses → Area → Rack → Shelf → Bin with temperature zone and colour status. 3PL depots. Vendors (3PL, destruction, pest control, maintenance, carriers) with qualification and documents. Validated shipper configurations. Data loggers. Disinfectants. | OPS-001, 004, 006, 007, 009, 027, 030 | WH/LBL/002-01 Status label |
| **M2 Receiving** | Expected receipts from CRM POs, document check, dedusting, damage and photos, logger check, **scan to receive**, GRN, quarantine putaway, QA approve/reject, 3PL receipts, T3/EPCIS attachments, marks CRM PO lines received | OPS-003, 005, 006, 027 | FRM/OPS/007 Goods Receipt Report; WH/LBL/001-02 Product Identification Label |
| **M3 Inventory & storage** | Stock by lot / serial / kit and by location and status. Putaway rules, moves, transfers, adjustments (reason + reference + approval over a value), FEFO, reservations for SOs, monthly expiry run with a 30-day client notice, quarterly stock verification, FIFO stock value | OPS-004, 008, 009 | FRM/OPS/008 Inventory Balance Sheet (template missing); Incoming / Outgoing shipment reports; Stock report |
| **M4 Outbound & distribution** | Delivery order from a CRM SO, pick list, scan-verified pick, QA second check, packing with a validated shipper, gel packs and logger, documents, one shipment handed over at a time, client notice, DSCSA, hazmat release, unblinded-communication guard, shipper box and reusable shipper tracking | OPS-004, 005, 006, 007, 021, 030, 033, 034 | FRM/OPS/019 Distribution Checklist; FRM/OPS/015 Certificate of Pedigree; FRM/OPS/045 Gel pack conditioning log (template missing); packing slip; FRM/OPS/050 Reusable Shipper Tracking Register |
| **M5 Temperature & environment** | Monitoring points per area/equipment, Annexure 1 alarm limits (Healthy / Alert / Action), alarm import and acknowledgement by Ops + QA, Annexure 2 excursion rules → deviation, manual daily log during outage, monthly review, shipment logger review | OPS-004, 006, 016, 022, 029, 031 | FRM/OPS/017 Temperature Monitoring Record |
| **M6 Returns** | Return notice before receipt, return form, reconciliation (7-working-day timer), segregation in the Returns area, QA inspection, client notice for disposition | OPS-010, 011 | FRM/OPS/023 Clinical Supplies Return Form; FRM/OPS/020 Return Reconciliation Log |
| **M7 Disposition & destruction** | Customer disposition per line (Destroy / Store / Return), destruction pick, Ops verify, QA approve, legal-documents gate, vendor certificate upload, write-off | OPS-012 | FRM/OPS/047 Customer Product Disposition Record; FRM/OPS/009 Certificate of Destruction |
| **M8 Recall & mock recall** | Recall hold on a lot everywhere (incl. 3PL and in transit), forward and backward trace, reconciliation % = (B+C+D)/A, timers, class I/II/III, report numbering, yearly mock recall in Q4 | OPS-013 | FRM/OPS/010 Recall/Mock Recall Report |
| **M9 Study close-out** | At LPO: per-lot reconciliation of packaged, released, shipped, returned, destroyed, damaged, available, sample, other. IWRS report import and variation | OPS-026 | FRM/OPS/042 Final Trial Reconciliation & Accountability Log |
| **M10 Quality events** | Deviations, complaints, CAPA, spills/incidents, unblinding events, change-control references, annual trending | OPS-013, 018, 020, 033; QAS-014/015 | FRM/OPS/012 Complaint Form; FRM/OPS/021 Register of Customer Complaints; FRM/OPS/040 Spill/Incident Report; FRM/QAS/014 Deviation Report and /015 Register (templates missing) |
| **M11 Facility, equipment & cleaning** | Equipment and asset register with IDs, maintenance and calibration schedules, validation register (stage gates URS → DQ → IQ → OQ → PQ → report, re-validation every 3 years), cleaning (weekly and after every label/packaging job), disinfectant monthly rotation, pest control (14 bait stations, 2 zappers), refrigerator/freezer/sealer rules, gel-pack conditioning (+18 h), spill kits | OPS-015, 016, 024, 025, 029, 031, 032 | FRM/OPS/011 Cleaning Record; FRM/OPS/046 Labeling & Packaging Area Cleaning Log; FRM/OPS/018 Bug Zapper record; FRM/OPS/044 Baits & Glue Pad report; FRM/OPS/043 Pest Control Layout (drawing); FRM/OPS/016 Unit Maintenance Record; FRM/OPS/024–036 validation records |
| **M12 Security & business continuity** | Visitor entry/exit register, access-log review, mock drills, BCP plan, assessment and contact list, BCP test log, restore-test log, downtime log | OPS-017, 022 | FRM/OPS/041 Mock Drill Log; FRM/OPS/037, 038, 039 |
| **M13 Hazardous materials** | MSHRA per product before it can be stored or shipped, hazmat flags on the item, hazmat zones, certified shippers only, QA release of hazmat shipments, 3-year retention | OPS-030 | FRM/OPS/048 Material Safe Handling Risk Assessment; FRM/OPS/049 Hazmat Training Certificate |
| **M14 Labels, forms & documents** | Form-template register (number, version, effective date, related SOP), print engine, labels on Zebra printers, upload of signed scans, controlled-copy marks | all; OPS-024, 025 | every form above |
| **M15 Reports & dashboard** | Stock on hand, low stock and reorder, expiring 30/60/90 days, stock value (FIFO), movement history, open QA tasks, overdue timers, temperature status, KPIs | OPS-008 and others | – |

**Stays in the CRM (read by the ERP):** sourcing and order handling (OPS-001: quotes, proforma invoices, POs, invoices FRM/OPS/001–005); client communication and satisfaction surveys (OPS-002); customer qualification (FRM/QAS/010); the Approved Supplier List (FRM/QAS/005); users, roles, HR records, training records and job descriptions (OPS-019); backups.

---

## 3. End-to-end flow

```mermaid
flowchart TD
  A["CRM: customer qualified by QA<br/>(FRM/QAS/010)"] --> B["CRM: sales order / client shipment request"]
  B --> C["CRM: vendor PO to approved supplier<br/>(Approved Supplier List)"]
  C --> D["M2 Receiving: scan, check, GRN FRM/OPS/007"]
  D --> E{"QA review"}
  E -- Approved --> F["M3 Released stock<br/>blue bin"]
  E -- Rejected / damaged --> G["Quarantine yellow bin<br/>return to supplier or destroy"]
  F --> H["M4 Pick, QA check, pack, ship<br/>FRM/OPS/019 + CoP FRM/OPS/015"]
  H --> I["Site / customer"]
  I -- return --> J["M6 Returns FRM/OPS/023 + 020"]
  J --> K["M7 Disposition FRM/OPS/047"]
  K -- Destroy --> L["Destruction FRM/OPS/009"]
  K -- Store --> F2["Returns area / retention"]
  K -- Return --> H
  F -- expiry --> M["Expired red bin, client informed"] --> K
  F -.-> N["M8 Recall hold on lot FRM/OPS/010"]
  N --> J
  I -. LPO .-> O["M9 Close-out FRM/OPS/042"]
  P["M5 Temperature monitoring"] -. excursion .-> Q["M10 Deviation"]
  Q -. may hold stock .-> F
```

---

## 4. Process flow charts

### 4.1 Receiving (OPS-003, OPS-005, OPS-006, OPS-027)

```mermaid
flowchart TD
  S([Shipment arrives at material gate]) --> A1{"Address correct<br/>and meant for JRS?"}
  A1 -- No --> X1[Refuse / inform PM] --> Z([End])
  A1 -- Yes --> A2[Move to dedusting area, dedust outer pack]
  A2 --> A3{"Damage or spillage?"}
  A3 -- Yes --> A4["Photos, note on AWB:<br/>'Material found in damaged condition',<br/>transporter signs, inform PM -> customer,<br/>inform supplier"] --> A5
  A3 -- No --> A5[Open receipt in ERP:<br/>pick the CRM PO or scan PO barcode]
  A5 --> A6{"Vendor on Approved Supplier List<br/>and address matches?"}
  A6 -- No --> Q1[Block receipt, raise discrepancy to HOD Warehouse + QA]
  A6 -- Yes --> A7["Document checklist:<br/>CoA if applicable, T3 / EPCIS if US,<br/>PO number on delivery note"]
  A7 --> A8{"Data logger / TempTale present?"}
  A8 -- Yes --> A9["Stop logger, upload data,<br/>excursion?"]
  A9 -- Excursion --> Q2[Hold + deviation, inform QA & management]
  A9 -- OK --> B1
  A8 -- No / N/A --> B1
  B1["SCAN each unit (GS1):<br/>GTIN, lot, expiry, serial -> fields filled"] --> B2{"Matches PO line?<br/>product, NDC, qty, batch rule"}
  B2 -- No --> Q1
  B2 -- Yes --> B3["Weight, dimensions, 6-side photos,<br/>kit range / sequence range for IMP"]
  B3 --> B4[System proposes yellow quarantine bin<br/>in the right temperature zone]
  B4 --> B5["Putaway scan: bin + label WH/LBL/001-02 printed"]
  B5 --> B6["Received and checked by (Ops) e-signs,<br/>print FRM/OPS/007"]
  B6 --> C1{"QA review"}
  C1 -- Approved --> C2[Status Released, move to blue bin,<br/>QA signs label + GRN]
  C1 -- Rejected --> C3[Status Rejected, stays in yellow bin,<br/>return to supplier or per QA/management]
  C2 --> C4[CRM PO lines marked received]
  Q1 --> C1
  Q2 --> C1
```

### 4.2 Storage, movements and stock verification (OPS-004, OPS-008)

```mermaid
flowchart TD
  P1[Putaway or move request: scan item + target bin] --> P2{"Rules OK?<br/>temperature zone, status colour,<br/>one shipment per bin, one client per bin,<br/>ancillary apart from medicine, hazmat zone"}
  P2 -- No --> P3[Blocked, reason shown]
  P2 -- Yes --> P4[Move posted, audit trail]
  E1([Monthly expiry run]) --> E2[List lots expiring within 30 days]
  E2 --> E3[Notify client one month before expiry]
  E3 --> E4{"Client confirms?"}
  E4 -- Yes --> E5[Move to red bin, status Expired] --> E6[Disposition M7]
  E4 -- Extension/retest --> E7[Labelling SOP, new expiry with QA approval]
  V1([Quarterly stock verification]) --> V2[Count sheet per location, blind count]
  V2 --> V3{"Variance?"}
  V3 -- No --> V5
  V3 -- Yes --> V4[Investigation: Ops Manager + QA,<br/>adjustment with reason, approval over limit]
  V4 --> V5["Inventory Balance Sheet FRM/OPS/008<br/>with expiry remarks, QA approval"]
  V1 -. 3PL depot .-> V6[Import 3PL inventory report, reconcile]
```

### 4.3 Outbound: pick, check, pack and ship (OPS-004, 005, 006, 007, 021, 030, 033)

```mermaid
flowchart TD
  O1([Delivery order: CRM SO / client request / PM]) --> O2{"Customer QA-qualified?<br/>Hazmat item? Blinded study?"}
  O2 -- Not qualified --> OX[Blocked]
  O2 -- OK --> O3["Section 1 Order processing:<br/>temperature class, client docs, TRD quantity"]
  O3 --> O4["Pick list with FEFO lots and bins"]
  O4 --> O5["Scan pick: protocol, lot, kit no., expiry,<br/>tamper seal, quantity (Section 2)"]
  O5 --> O6{"QA second check<br/>(different person, Section 3)"}
  O6 -- Fail --> O5
  O6 -- Pass --> O7{"Shipment method"}
  O7 -- JRS validated shipper --> O8["Select QA-approved shipper config,<br/>gel packs conditioned (FRM/OPS/045),<br/>refrigerated: pack in cold room"]
  O7 -- 3PL / courier service --> O9{"Alarm ON?"} 
  O9 -- Yes --> O10[Inform client]
  O9 -- No --> O11
  O8 --> O11["Logger: calibrated, 15 min start delay,<br/>placed per mapping, Warehouse + Packing + QA present"]
  O10 --> O11
  O11 --> O12["Pack, photos of material + logger,<br/>labels, packing slip, invoice (Section 4)"]
  O12 --> O13{"Hazmat?"}
  O13 -- Yes --> O14[Certified packer, UN packaging,<br/>DG declaration, QA hazmat release]
  O13 -- No --> O15
  O14 --> O15{"Waybill matches pre-alert<br/>or bill-to pre-approved?"}
  O15 -- No --> O16[Get customer pre-approval]
  O16 --> O15
  O15 -- Yes --> O17["DSCSA / EPCIS sent (US)"]
  O17 --> O18["Hand over ONE shipment at a time,<br/>Shipped by (Ops) signs, stock issued"]
  O18 --> O19["Client notice + document pack:<br/>AWB, licence, packing slip, temp data,<br/>invoice, biohazard declaration, CoP FRM/OPS/015"]
  O19 --> O20{"Contains unblinded info?"}
  O20 -- Yes --> O21[OPS-033 guard: unblinded recipients only,<br/>password sent separately, red disclaimer, checklist]
  O20 -- No --> O22([Sent])
  O21 --> O22
```

### 4.4 Temperature monitoring and excursions (OPS-004 Annexures 1 and 2, OPS-022)

```mermaid
flowchart TD
  T1([Reading or alarm from monitoring system / logger]) --> T2{"Annexure 1 band"}
  T2 -- Healthy --> T9([Logged])
  T2 -- Alert --> T3[Ops + QA acknowledge, print, review impact]
  T2 -- Action --> T3
  T3 --> T4{"Annexure 2 criteria met?<br/>e.g. 2-8 area: below 1.5 or above 8.4 for 15 min or more,<br/>below 0.5 or above 11.4 at once"}
  T4 -- No --> T9
  T4 -- Yes --> T5[QA opens deviation FRM/QAS/014,<br/>register FRM/QAS/015]
  T5 --> T6[Affected stock in that area -> Hold]
  T6 --> T7[Impact assessment, inform customer, QTA rules first]
  T7 --> T8{"Stock usable?"}
  T8 -- Yes --> T10[QA releases hold]
  T8 -- No --> T11[Reject -> disposition M7]
  D1([Monitoring system down]) --> D2[Calibrated loggers, record once daily<br/>on FRM/OPS/017]
  D2 --> D3[Back-enter in ERP, deviation, QA review]
  M1([Month end]) --> M2[Monthly review: Operation Manager then QA sign FRM/OPS/017 report]
```

### 4.5 Returns from sites (OPS-010, OPS-011)

```mermaid
flowchart TD
  R1([Site/client notifies return]) --> R2[Return notice in ERP: study, site, expected items]
  R2 --> R3[Site fills FRM/OPS/023 sections 1-2]
  R3 --> R4([Return shipment arrives])
  R4 --> R5[Stop and download logger, inform QA]
  R5 --> R6["Scan items: used / opened / partly used / unused,<br/>sealed? damaged? (FRM/OPS/023 sections 3-4)"]
  R6 --> R7{"Matches return form?"}
  R7 -- No --> R8[Inform client of discrepancy]
  R7 -- Yes --> R9
  R8 --> R9["Put away in Returns area only<br/>(status Returned, not available)"]
  R9 --> R10{"Broken / contaminated?"}
  R10 -- Yes --> R11[Keep apart, inform client,<br/>contaminated -> destruction per agreement]
  R10 -- No --> R12
  R11 --> R12["Reconcile within 7 working days:<br/>FRM/OPS/020 Return Reconciliation Log"]
  R12 --> R13[QA inspection / impact assessment report]
  R13 --> R14[Return GRN, client asked for disposition -> M7]
```

### 4.6 Disposition and destruction (OPS-012)

```mermaid
flowchart TD
  D1([Expired, returned, rejected or recalled stock]) --> D2["PM prepares FRM/OPS/047:<br/>Destroy / Store / Return per line"]
  D2 --> D3{"Customer approves<br/>(signature or e-mail attached)"}
  D3 -- Store --> D4[Keep in returns / retention area]
  D3 -- Return --> D5[Outbound to customer M4]
  D3 -- Destroy --> D6[Status Pending destruction]
  D6 --> D7[Ops picks material]
  D7 --> D8[Ops verifies against request - 1st check]
  D8 --> D9{"QA verifies and approves - 2nd check"}
  D9 -- No --> D7
  D9 -- Yes --> D10{"Statutory / legal documents attached?<br/>Approved destruction vendor?"}
  D10 -- No --> D11[Blocked]
  D10 -- Yes --> D12[Pack per state rules, vendor collects]
  D12 --> D13[Upload vendor certificate, OM verifies]
  D13 --> D14["Print FRM/OPS/009 Certificate of Destruction,<br/>Reviewed by Ops, Approved by QA"]
  D14 --> D15[Write-off stock, send CoD to client and sponsor]
  D6 -. 3PL depot .-> D16[Instruction e-mail to 3PL, 3PL CoD,<br/>JRS QA verifies, then write-off]
```

### 4.7 Recall and mock recall (OPS-013)

```mermaid
flowchart TD
  C1([Recall notice from customer, sponsor, manufacturer or MoH]) --> C2{"From MoH?"}
  C2 -- Yes --> C3[Tell customer/sponsor within 2 working days]
  C2 -- No --> C4
  C3 --> C4[PM/OM tells Head of Quality within 1 business day]
  C4 --> C5[Recall record JRS-RCL-YYYY-ZZZ,<br/>class I / II / III]
  C5 --> C6["Lot put on RECALL HOLD everywhere:<br/>JRS bins, 3PL, open picks"]
  C6 --> C7[In-transit shipments: courier told to return to depot]
  C5 --> C8["Trace report within 24 h:<br/>received, at JRS, shipped to sites, returned, destroyed"]
  C8 --> C9{"Reconciliation = (B+C+D)/A x 100 = 100%?"}
  C9 -- No --> C10[Investigate gap]
  C10 --> C8
  C9 -- Yes --> C11[FRM/OPS/010: prepared QA,<br/>reviewed Ops Manager + PM, authorised]
  C11 --> C12[Sent to customer for approval]
  C12 --> C13[Recall from sites via Returns M6]
  C13 --> C14[Disposition M7]
  C5 -. class I or II .-> C15[Report to Department of Health and sponsor immediately]
  MR([Q4 every year]) --> MR2[Mock recall JRS-MCL-YYYY-ZZZ, same steps, no hold]
```

### 4.8 Complaints (OPS-018)

```mermaid
flowchart TD
  K1([Complaint received: e-mail, phone, other]) --> K2[PM/OM reports to Head-QA within 24 h]
  K2 --> K3[Acknowledge customer within 3 calendar days]
  K3 --> K4[Part A initiation FRM/OPS/012]
  K4 --> K5[QA numbers JRS-COM-YYYY-XXX,<br/>enters register FRM/OPS/021]
  K5 --> K6["Part B: criticality minor/major/critical,<br/>FAR? recall? impacted areas, products, temperature"]
  K6 --> K7{"Recall needed?"}
  K7 -- Yes --> K8[Start recall 4.7]
  K7 -- No --> K9
  K8 --> K9["Part C investigation by SME:<br/>30 calendar days, critical 10 working days,<br/>root cause, risk, CAPA or justification"]
  K9 --> K10{"Part D QA evaluation"}
  K10 -- More info --> K9
  K10 -- Approved --> K11[Report to customer for approval]
  K11 --> K12{"Customer approves, or no answer<br/>after 3 follow-ups in 45 days?"}
  K12 -- Yes --> K13([Closed, date in register])
  K13 --> K14[Annual trend report]
```

### 4.9 Study close-out reconciliation (OPS-026)

```mermaid
flowchart TD
  L1([Last Patient Out date entered on study]) --> L2[Task created: final reconciliation]
  L2 --> L3[ERP fills per lot: packaged, released, shipped,<br/>returned, destroyed, damaged, available, sample]
  L3 --> L4[Import IWRS report figures]
  L4 --> L5{"Variation = 0 for every lot?"}
  L5 -- No --> L6[Remarks + investigation / deviation]
  L6 --> L5
  L5 -- Yes --> L7[FRM/OPS/042: Completed by Ops,<br/>Reviewed and approved by PM + QA]
  L7 --> L8([Study can be closed])
```

### 4.10 Equipment, cleaning and pest control (OPS-015, 016, 029, 031, 032, 034)

```mermaid
flowchart TD
  subgraph Equipment
    Q1([Schedule due: maintenance, calibration, filter, re-validation]) --> Q2[Work done in-house or by approved vendor]
    Q2 --> Q3[FRM/OPS/016 row: performed by + checked by]
    Q3 --> Q4{"Overdue or failed?"}
    Q4 -- Yes --> Q5[Equipment and its locations blocked for new stock / printing]
    Q4 -- No --> Q6([Monthly QA PM report])
  end
  subgraph Cleaning
    W1([Weekly per area / after each label or packaging job]) --> W2[FRM/OPS/011 grid or FRM/OPS/046 row]
    W2 --> W3{"Disinfectant same as last month?"}
    W3 -- Yes --> W4[Warning: monthly rotation]
    W3 -- No --> W5[Cleaned by + verified by, OM review, QA approve]
    W5 --> W6[Next label/packaging job allowed]
  end
  subgraph Pest
    P1([Monthly]) --> P2[Bait stations 1-14: FRM/OPS/044<br/>Zappers 1-2: FRM/OPS/018]
    P2 --> P3{"Rodent Y or insects found?"}
    P3 -- Yes --> P4[Alert QA + building maintenance]
    P3 -- No --> P5([Logged; yearly trend])
  end
  subgraph Shippers
    S1([Reusable shipper returns]) --> S2[Quarantine, clean, inspect VIP panels]
    S2 --> S3{"Use or reject?"}
    S3 -- Use --> S4[Ready to use]
    S3 -- Reject --> S5[Retired]
    S2 --> S6[FRM/OPS/050 row]
  end
```

### 4.11 Spills, unblinding and downtime (OPS-020, OPS-033, OPS-022)

```mermaid
flowchart TD
  X1([Spill]) --> X2[Evacuate if hazardous, read SDS, PPE, contain, clean]
  X2 --> X3[FRM/OPS/040 Spill/Incident Report + stock lot written off or held]
  X3 --> X4[Planned deviation + register, spill kit replaced]
  U1([Accidental unblinding]) --> U2[Inform Head-PM, QA, sponsor at once]
  U2 --> U3[Deviation, impact assessment, CAPA]
  N1([ERP or internet down]) --> N2[Use printed blank forms + calibrated loggers]
  N2 --> N3[ERP back: back-enter with paper reference,<br/>original time, second-person check]
  N3 --> N4[Downtime deviation, QA review]
```

---

## 5. Scan to receive

**Goal:** the warehouse person scans the product barcode, and the Goods Receipt Report (FRM/OPS/007) is filled in. Only the values the system cannot know are typed.

**Scanners supported**
- Phone or tablet camera, in the ERP app (works on Android and iPhone in the browser; no app store install).
- USB or Bluetooth handheld scanners (Zebra and similar), which type the code into the focused field.
- Both read 2D GS1 DataMatrix (used on DSCSA-serialised packs), GS1-128, QR, and plain 1D codes (UPC/EAN/NDC).

**What one scan gives**

| GS1 code (AI) | Meaning | Fills |
|---|---|---|
| (01) | GTIN | Product → from the item master: product name, NDC/MA#, manufacturer, country of origin, storage condition, pack size, weight, dimensions, hazmat class |
| (10) | Lot / batch | LOT # / BATCH # |
| (17) | Expiry (YYMMDD; day 00 = end of month) | EXP. DATE |
| (11) | Manufacturing date | Manufacturing date (needed on CoP FRM/OPS/015) |
| (21) | Serial number | Serial list; also counts quantity, and duplicate serials are refused |
| (00) | SSCC (case / pallet) | Case aggregation; one scan receives the whole case when the T3/EPCIS data lists its contents |
| (30) / (37) | Count | Quantity |

For US products, the NDC is taken from the GTIN. Plain NDC or UPC barcodes are also matched.

**What the system then does by itself**
1. Finds the open CRM PO line for that product and shows ordered, already received and remaining quantity. A product not on the PO is refused and sent to QA as a discrepancy.
2. Fills the supplier, vendor PO# and storage condition from the PO and item master.
3. Checks:
   - expiry against the client's minimum shelf life;
   - the lot is not on recall hold;
   - the serial has not already been received;
   - batch rule (single / multiple / specific batch) on the order;
   - storage condition of the product against the zone of the proposed bin.
4. Counts as you scan. Scan a case, or scan once and type the count.
5. Proposes a yellow quarantine bin in the right temperature zone, and prints the bin label WH/LBL/001-02.

**What is still typed or chosen (cannot come from a barcode):** carrier, AWB/waybill, shipper name, security seal number, delivery vehicle acceptable, stock type (New / Recalled / Returned / Damaged), data logger Yes/No/N/A and result, remarks, kit range and sequence range for IMP kits, photos. Fields that do not change between receipts (weight, dimensions, country of origin) are typed once on the item master, then filled automatically.

**First time a product arrives with no item record:** the scan opens "New item" already filled with GTIN, NDC, lot and expiry. The user adds name, manufacturer, storage class and pack size, takes the 6 side photos, and the item is saved for every later receipt. If the item could be hazardous, it is blocked until the MSHRA (FRM/OPS/048) is approved.

---

## 6. Printing and signing SOP forms

1. **Every form has a template record:** form number, version, title, related SOP, effective date, and its layout. When QA issues a new form version, the template gets the new version and effective date. Records keep the version they were made on.
2. **Print = the SOP form, filled.** Header block (FORM NUMBER / FORM VERSION / FORM TITLE / RELATED SOP / EFFECTIVE DATE), same field order and boxes as the paper form, signature blocks left blank for ink, and footer "Form No.: … Version … Page n of N".
3. **Each printout also carries:**
   - the ERP record number;
   - a QR code linking back to the record;
   - "Printed by / date-time";
   - for repeat prints, "COPY n".
4. **Two ways to sign, chosen per form and per client:**
   - **Wet ink (your request):** print, sign by hand, then scan the signed page with the tablet or phone camera, or upload a PDF. The QR code files it to the right record. A record is not complete until the signed copy is attached.
   - **Electronic (OPS-023):** sign on screen with your password and the meaning of the signature. The printout then shows name, meaning, date and time. Each client can require wet ink (OPS-023 §5.2).
5. **Blank forms for downtime:** every template can be printed blank (with "Page n of N") for paper use during an outage, then back-entered (rule R13).
6. **Labels** (WH/LBL/001-02, WH/LBL/002-01, shipping and hazard labels) print on the validated Zebra printer. Printing is blocked if the printer's validation (OPS-025) has lapsed.

---

## 7. Form coverage matrix

Legend for field source: **S** = from a scan · **A** = automatic from ERP data · **E** = typed or chosen by the user · **✍** = signature (ink on print, or e-signature) · **Missing** = template not in the files; field list needed before the screen is built.

| Form | Title | SOP | ERP screen | Kind | Coverage |
|---|---|---|---|---|---|
| FRM/OPS/007 v2.0 | Goods Receipt Report | OPS-003 | M2 Receipt | one per GRN | full (7.1) |
| WH/LBL/001-02 | Product Identification Label | OPS-004 | M2 / M3 bin label | per bin | full (7.2) |
| WH/LBL/002-01 | Status Label | OPS-004 | M1 / M11 | per item/asset | full (7.2) |
| FRM/OPS/015 v5.0 | Certificate of Pedigree | OPS-004 | M4 Shipment | per shipment/product | full (7.3) |
| FRM/OPS/019 v2.0 | Distribution Checklist | OPS-004 | M4 Shipment | per shipment | full (7.4) |
| FRM/OPS/017 v4.0 | Temperature Monitoring Record | OPS-004, 022 | M5 | log | full (7.5) |
| FRM/OPS/045 | Gel pack conditioning log | OPS-004 | M4 / M11 | log | **Missing** |
| FRM/OPS/008 | Inventory Balance Sheet | OPS-008 | M3 Stock verification | per count | **Missing** (draft fields proposed in 7.6) |
| FRM/OPS/020 v1.0 | Return Reconciliation Log | OPS-010 | M6 | per return | full (7.7) |
| FRM/OPS/023 v2.0 | Clinical Supplies Return Form | OPS-011 | M6 | per return | full (7.8) |
| FRM/OPS/047 v2.0 | Customer Product Disposition Record | OPS-012 | M7 | per request | full (7.9) |
| FRM/OPS/009 v3.0 | Certificate of Destruction | OPS-012 | M7 | per destruction | full (7.10) |
| FRM/OPS/010 v3.0 | Recall/Mock Recall Report | OPS-013 | M8 | per recall | full (7.11) |
| FRM/OPS/011 v3.0 | Cleaning Record | OPS-015, 029, 031, 032 | M11 | weekly sheet | full (7.12) |
| FRM/OPS/018 v3.0 | Bug Zapper record | OPS-015 | M11 | monthly log | full (7.12) |
| FRM/OPS/043 v1.0 | Pest Control Layout | OPS-015 | M11 (drawing attached; device list) | drawing | device list from it |
| FRM/OPS/044 v1.0 | Baits and Glue Pad report | OPS-015 | M11 | monthly log | full (7.12) |
| FRM/OPS/046 v1.0 | Labeling & Packaging Area Cleaning Log | OPS-015 | M11 | event log | full (7.12) |
| FRM/OPS/012 v3.0 | Complaint Form | OPS-018 | M10 | per complaint | full (7.13) |
| FRM/OPS/021 v2.0 | Register of Customer Complaints | OPS-018 | M10 | register | full (7.13) |
| FRM/OPS/016 v2.0 | Unit Maintenance Record | OPS-016, 029, 031, 032 | M11 | log | full (7.14) |
| FRM/OPS/041 v1.0 | Mock Drill Log | OPS-017 | M12 | per drill | full (7.15) |
| FRM/OPS/040 v1.0 | Spill/Incident Report | OPS-020 | M10 | per incident | full + 2 fields added (7.16) |
| FRM/OPS/037 v1.0 | Business Continuity Plan Process | OPS-022 | M12 | versioned plan | full (7.17) |
| FRM/OPS/038 v1.0 | Business Continuity Assessment | OPS-022 | M12 | checklist | full + assessor fields added (7.17) |
| FRM/OPS/039 v1.0 | BC & DM Contact List | OPS-022 | M12 (restricted) | list | full (7.17) |
| FRM/OPS/022 v1.0 | E-Signature Format | OPS-023 | M0 enrolment | per user | full + user fields added (7.18) |
| FRM/OPS/024–029 v1.0 | BarTender validation set (Report, Qualification, URS, IQ, OQ, PQ) | OPS-024 | M11 Validation register | per validation | register + stage gates + executed forms attached (7.19) |
| FRM/OPS/030–036 v1.0 | Zebra printer validation set | OPS-025 | M11 Validation register | per validation | as above (7.19) |
| FRM/OPS/042 v1.0 | Final Trial Reconciliation & Accountability Log | OPS-026 | M9 | per study | full + dates added (7.20) |
| FRM/OPS/048 v1.0 | Material Safe Handling Risk Assessment | OPS-030 | M13 | per product | full (7.21) |
| FRM/OPS/049 v1.0 | Hazmat Training Certificate | OPS-030 | M13 | per person | full (7.21) |
| FRM/OPS/050 v1.0 | Reusable Shipper Tracking Register | OPS-034 | M4 / M11 | log | full (7.22) |
| (none) | Shipper box tracking log, damage report | OPS-021 | M4 | log | ERP screen proposed (7.22) |
| (none) | Visitor entry/exit book | OPS-017 | M12 | log | ERP screen proposed (7.15) |
| (none) | Asset log, authorised service providers, spares list | OPS-016 | M11 | lists | ERP screens proposed |
| (none) | Unblinded communication pre-send checklist | OPS-033 | M4 / M10 | per communication | ERP screen proposed (7.23) |
| (none) | DSCSA portal screens (Track and Trace Rx) | OPS-027 | M2 / M4 | – | TTRx stays the DSCSA system; ERP stores T3 PDF / EPCIS XML and the TTRx reference per shipment |
| FRM/OPS/001–006 | Quote, Proforma, PO, Logistic invoice, Commercial invoice, PM flow chart | OPS-001 | **CRM** | – | CRM documents |
| FRM/QAS/002, 005, 010 | Training record, Approved Supplier List, Customer creation | OPS-001, 019 | **CRM** | – | CRM; ERP reads status |
| FRM/QAS/014, 015 | Deviation Report, Deviation Register | OPS-004, 020, 033 | M10 | – | **Missing** |
| FRM/OPS/013, 014 | Job Description, CV | OPS-019 | **CRM HR** | – | CRM |

### 7.1 FRM/OPS/007 Goods Receipt Report

| Field | Source |
|---|---|
| Delivered address | A (warehouse) |
| GRN# | A (numbering) |
| Receipt date | A |
| Supplier name / details | A (from CRM PO) |
| Shipper name / details | E |
| Carrier name | E (pick list) |
| Vendor PO# | A / S (PO barcode) |
| AWB / Waybill # | E or S (waybill barcode) |
| Data logger / TempTale: Yes / No / N/A | E (+ logger file upload) |
| Storage condition | A (item master) |
| Security seal number | E or S |
| Stock type: New / Recalled / Returned / Damaged | E |
| Delivery vehicle acceptable: Yes / No / Not able to confirm; if No, details / deviation no. | E (deviation link) |
| Product name | S → A |
| NDC# / MA# | S → A |
| Manufacturer | S → A |
| Country of origin | A (item master) |
| Lot # / Batch # | S |
| Storage location | A (proposed bin, confirmed by scan) |
| Exp. date | S |
| Weight (gms) | A (item master) |
| Quantity | S (count) |
| Dimensions (cms) | A (item master) |
| Medication list / kit list / packing slip | E (attachment) |
| Kit range | E or S (first and last kit scan) |
| Seq. range | E |
| Remarks | E |
| Electronic receipt complete | A (date-time when posted) |
| Received and checked by | ✍ Ops |
| Approved by | ✍ QA |
| *Added from SOP text:* CoA attached, T3 attached, PO# on delivery note, address checked, ASL checked, 6-side photos, manufacturing date, batch rule | E / A |

### 7.2 Labels WH/LBL/001-02 and WH/LBL/002-01

- **WH/LBL/001-02 (per bin):** Reference SO/PO/Study # (A), Material ID# (A), Product name (A), NDC# / MA# / Unique ID# (A), Lot# (S), Expiry date (S), Received by Operation sign/date (✍), Approved by QA sign/date (✍). Plus a barcode of the bin and the lot. The ERP records when the label is defaced (bin emptied).
- **WH/LBL/002-01:** Material/Equipment/Asset name (A), Identification # (A), Material status (E), Status assigned by sign/date (✍).

### 7.3 FRM/OPS/015 Certificate of Pedigree

Date (A); Shipment from / shipper (A); Customer name / sold to (A, CRM); Destination / shipped to (A, SO); Purchase reference (A); Shipping reference (A); Product name (A); Pack size (A); Manufacturer / MAH (A); NDC# / MA# / Unique ID (A); Lot number (A); Quantity (A); Manufacturing date (A, from receipt scan); Expiry date (A). "Procured directly from manufacturer/MAH" or "through approved wholesale distributor": A (from supplier type on the Approved Supplier List). The fixed statements print as on the form. Approved by name / signature / title / date (✍ QA).

### 7.4 FRM/OPS/019 Distribution Checklist

- **Header:** name of the customer, bill to address, name of the requestor, ship to address, date of shipment request, waybill number, invoice number (all A from SO / shipment; waybill E or S).
- **Section 1 Order processing:** temperature Ambient / Cold / Frozen (A); SO/DO# (A); client order available (A: Yes when linked); refer to client-specific documents (E); TRD required + quantity (E). Completed by Ops (✍).
- **Section 2 Picking:** protocol number vs pick list, lot vs pick list, tamper seal intact, kit number and expiry vs order (each turns Yes automatically when the scan matches, otherwise E), total quantity picked (A). Picked by Operation (✍).
- **Section 3 Inspection (QA):** client instructions followed, lot and expiry meet requirements, kit/reference number meets requirements, tamper seals intact, description vs order, total quantity packed (E by QA, with scan help). Inspected by QA (✍, must be a different user from the picker).
- **Section 4 Packing:** description and quantity vs packing list, cool/gel pack conditioning (A from the conditioning log), packing material, TRD serial (S), TRD switched on + by (✍ + time), labels match order, waybill matches pre-alert or pre-approval (E + e-mail attachment), DSCSA/EPCIS done for US (E / A). Performed by (✍), Shipped by Operation (✍).
- **Added:** a "No" answer to any question, which blocks the shipment and opens a deviation. The paper form has only Yes / N/A, so it prints as printed and the "No" path stays in the ERP.

### 7.5 FRM/OPS/017 Temperature Monitoring Record

Per row: date (A), storage area (A), equipment ID / node ID (A), temperature min / max / average (A from import, or E during an outage), RH min / max / average (A or E), performed by Operation (✍), remarks (E). Per sheet: reviewed by Operation Manager (✍), reviewed and approved by QA (✍). Printed both as the monthly review report and as the blank outage sheet.

### 7.6 FRM/OPS/008 Inventory Balance Sheet (template missing)

Proposed fields until the template is provided: location, count date, product, NDC/MA#, lot, expiry, status, book quantity, counted quantity, variance, expiry remark for dispatch planning, counted by (✍), verified by (✍), approved by Quality Manager (✍). **Please send the real FRM/OPS/008** so the print matches it.

### 7.7 FRM/OPS/020 Return Reconciliation Log

Header: protocol ID, sponsor name, investigator name, pharmacist name, site ID, site contact, site address, phone, e-mail, date of return shipment, date of delivery, waybill number (A from study/site master + return notice; E where new); reconciliation start date and end date (A). Lines: name of product, kit# / ID#, lot#, expiry date (S), returned quantity (A from return form), reconciled quantity (S count). Prepared by (✍), approved by (✍).

### 7.8 FRM/OPS/023 Clinical Supplies Return Form

- **Sections 1–2 (site):** sent to the site to fill, or entered from their copy (E). Fields: client, protocol no., site ID, site name, PI name, address, contact person, contact details, e-mail, mobile, purpose (Retention storage / Specification of storage / Packaging, relabeling / Destruction / Other), material type (Retention product return / Study IP), storage temperature, number of shippers, handling instructions; product lines with Sr. no., NDC / identity code, description, batch, expiry, total qty, kit no./ID, used/unused; checked and returned by (✍ site), site person (✍ site).
- **Section 3 (JRS at receipt):** condition as described Y/N, logger temperature, excursion Y/N + details, spillage Y/N, reconciliation remarks (E); received by name / e-mail / contact (A); client approval if required (✍).
- **Section 4 (JRS Ops):** per line Sr. no., NDC/identity code (S), sealed Y/N, damaged Y/N, remark (E); reconciliation receiving done by (✍), checked by (✍), approved by (✍).

### 7.9 FRM/OPS/047 Customer Product Disposition Record

Warehouse address, customer name, study/protocol# (A). Lines: Sr. no., material ID#, product description, lot / batch, expiry, qty (A), disposition Destroy / Store / Return (E, from the customer's answer). Prepared by Project Manager (✍), verified by warehouse member (✍), approved by customer representative (✍ or attached e-mail).

### 7.10 FRM/OPS/009 Certificate of Destruction

Warehouse address, customer name, study/protocol# (A). Lines: material ID#, product description, lot #, expiry date, qty (A from the destruction pick). Remarks (E). Material picked by Operation (✍), material verified by Operation (✍, different person), verified and approved by QA (✍). Certification statement as printed. Reviewed by Operations, approved by Quality Assurance: name / title / signature and date (✍). Vendor certificate attached.

### 7.11 FRM/OPS/010 Recall / Mock Recall Report

Warehouse address (A), report no. JRS-RCL/MCL-YYYY-ZZZ (A), type Recall / Mock recall (E). Sections 1–3 print as fixed text. Section 4 report (E). Section 5 reconciliation: A bulk units received, B unprocessed bulk remaining, C finished units shipped to sites (as of date), site returns available / destroyed, D finished units remaining, % = (B+C+D)/A × 100 (all A from stock history; editable with reason). Sections 6–8 summary, issues, attachments (E). Section 9: prepared by Quality Associate, reviewed and approved by Manager Operation and by Project Manager, authorised by (Managing Director / Head of Quality, see gap list), authorised by client if applicable; each with name, designation, department, signature and date (✍).

### 7.12 Cleaning and pest-control forms

- **FRM/OPS/011:** date of cleaning, disinfectant used (E, from the QA-approved list; rotation checked). A grid of 8 areas × 12 items (floor, door, tables, weighing balance, desk/platforms, waste bin, wall, ceiling, racks, bins/crates, light fixtures, printers), each √ / X / N/A (E, tap per cell), with cleaned by and verified by per row (✍). Reviewed by Operation Manager, approved by QA (✍).
- **FRM/OPS/046:** date, start time, end time (A when started and stopped on the tablet), cleaned by Operation (✍), verified by QA (✍), remarks (E). Linked to the packaging/label job it followed.
- **FRM/OPS/018:** month/year, zapper no. (A), date of observation, date of gum pad replacement, number of insects, performed by pest-control person (✍), checked by JRS person (✍), remarks. Reviewed by Manager Operation, approved by Manager QA (✍).
- **FRM/OPS/044:** month/year, bait station no. 1–14 (A), date of observation, date of replacement, observation N / Y, performed by pest-control person (✍), checked by JRS person (✍), remarks. Reviewed / approved (✍).

### 7.13 FRM/OPS/012 Complaint Form and FRM/OPS/021 Register

- **012 Part A:** complaint# (A), date opened (A), responsible person, responsible department (E), date due (A: +30 days, or +10 working days if critical), detailed description, immediate action, complaint origin, received via, client complaint#, reporting individual, received by, received on, customer/sponsor (A from CRM), attachment (E), initiator comment (E + ✍).
- **Part B:** criticality, FAR Y/N + attachment, recall Y/N + attachment (link), process step, current status of material (A from stock), impacted areas (9 boxes), impacted products (12 boxes + other), temperature range (4 boxes) (E); quality approver comment (E + ✍).
- **Part C:** investigation plan + attachment, investigation, root cause, historical review (A: earlier complaints on the same product or customer, shown for help), risk assessment, conclusion (E); SME comment (✍).
- **Part D:** QA evaluation (✍), customer approval (✍ or attached e-mail).
- **021 register:** filled automatically from 012 (Sr. no., complaint no., date of issue, description, responsible person, date due, issued by QA ✍, date closed, compiled by QA ✍).

### 7.14 FRM/OPS/016 Unit Maintenance Record

Warehouse address (A). Rows: date, maintenance area, equipment name (A from the equipment register), initial (✍ initials), remark (E), performed by (✍; vendor name if outsourced), checked by (✍).

### 7.15 FRM/OPS/041 Mock Drill Log and visitor register

- **041:** drill date, category (Fire / Hazmat evacuation / Medical emergency / Earthquake / Workplace safety), title, location (E). Attendees: Sr#, name, title (A from users), completed successfully Y/N (E), signature and date (✍ each attendee).
- **Visitor entry/exit register (no form number):** date, name, organisation, type (supplier / courier / visitor / technical / client-sponsor / auditor), purpose, pre-agreed Y/N, ID checked, bag/car check, escort (employee), areas allowed, time in, time out, guard signature (✍).

### 7.16 FRM/OPS/040 Spill/Incident Report

Date of report, date of spillage; reporter name / title / e-mail / phone; responder name / title / e-mail / phone (A from users, or E); substance, quantity, concentration, date, time started, time ended (E); A spill to land: site, address, city; B spill to water: water body, depth and width, flow rate; environmental damage (E); actions taken to contain, clean up, remove material, document disposal, prevent recurrence (E); closure responsible person (E); notification agency contacts: fire, emergency medical, community evacuation, police, hospital, additional (A from the contact list). **Added (needed by the SOP but not on the form):** deviation number, product / lot / kit / location affected, reporter and QA signatures (✍).

### 7.17 Business continuity forms

- **037:** version history (version#, revision date, summary of changes); prepared by / approved by (✍); 16 plan rows with pre-printed summary and a details box (E).
- **038:** 58 questions answered Yes / No / N/A / Don't know (numbering exactly as printed, gaps included). **Added:** assessment date, assessor (✍), reviewer (✍).
- **039:** Sr#, role, name, e-mail, contact# (A from users / E). Visible only to permitted users; printable for display.

### 7.18 FRM/OPS/022 E-Signature Format

Format Simple / Advance; typewritten, scanned, electronic representation of handwritten signature, unique representation of character, digital, fingerprint, retina scan (E). **Added:** user, employee ID, identity verified by, approved by Director (✍), date.

### 7.19 Validation forms FRM/OPS/024–036

The ERP keeps a **validation register** per system or equipment: system/equipment name, equipment ID, model, serial, software version, protocol number JRS/VAL1/NNN/YYYY-YY, current stage (URS → DQ → IQ → OQ → PQ → Report), each stage's performer and QA approval (✍), deviations, status, last validation date, next due date (+3 years), and attached executed forms. A stage cannot start until the one before is approved. **Phase 1:** the executed paper forms are attached. **Later:** each form can be made a fillable screen if you want; they are one-off documents, so attaching is enough for most sites.

### 7.20 FRM/OPS/042 Final Trial Reconciliation & Accountability Log

Trial/protocol ID, sponsor (A). Per lot: lot/batch #, expiry, kits packaged, kits released (A). From IWRS: released in IWRS, shipped, returned, destroyed, damaged, available, sample, other(s) (import, with the ERP's own figures shown next to them). Remarks (E), variation (A). Completed by, reviewed and approved by: signature, name, title, role (✍). **Added:** date and time on both signatures (OPS-023).

### 7.21 FRM/OPS/048 MSHRA and FRM/OPS/049 Hazmat certificate

- **048:** product name, manufacturer (A); SDS version number, SDS revision date, SDS supplier (E, SDS attached); 20 checkpoints Yes / No / N/A with notes; 4 final evaluation questions Yes / No with notes; remarks (E); prepared by Operations (✍), approved by QA (✍). On approval, the item master gets the hazmat flag, UN number, class, packing group and label.
- **049:** employee name (A), date of most recent training (E), location of training records (E), training provider name and address (E), trainer name / signature / date (✍). It sets the hazmat certificate expiry date (+24 months) used by the training gate.

### 7.22 FRM/OPS/050 Reusable Shipper Tracking Register and shipper boxes

- **050:** date, shipper ID (S). Outgoing: condition ✓/X, shipment ref (A), handled by (✍). Incoming: date, condition ✓/X, cleaning performed Y/N, inspection performed Y/N, defects Y/N, decision Use / Reject (E). Remarks, performed by (✍).
- **OPS-021 shipper box log (no form):** box ID, type/size, date used, shipment ref, date returned, condition, damage report.

### 7.23 OPS-033 unblinded communication checklist (no form)

Study, document or communication ID, contains unblinded information Y/N, each recipient's status (blinded / unblinded / mixed), sponsor or study-lead written confirmation (attachment), password protection applied, password sent by (separate e-mail / phone / other), disclaimer included, recipient list confirmed, attachment confirmed, sent by and when (✍), archive reference.

---

## 8. Gaps and decisions needed

### 8.1 Form templates not in the files (please send them)

| Form | Needed for |
|---|---|
| FRM/OPS/008 Inventory Balance Sheet | Quarterly stock verification printout |
| FRM/OPS/045 Gel pack conditioning log | Packing; FRM/OPS/019 section 4 |
| FRM/QAS/014 Deviation Report, FRM/QAS/015 Deviation Register | Excursions, spills, downtime, unblinding, discrepancies |
| FRM/QAS/005 Approved Supplier List, FRM/QAS/010 Customer creation | Supplier and customer qualification gates (CRM side) |
| FRM/QAS/002 Training Record; FRM/OPS/013 Job Description; FRM/OPS/014 CV | Training gate (CRM HR side) |
| OPS-022 Decision Trees 1.0 and 2.0 | Images could not be read |
| The labelling SOP (retest / expiry extension) and JRS/SOP/QAS/014 Deviation SOP | Expiry extension flow; deviation workflow |

### 8.2 Inconsistencies found in the SOPs (for QA to fix at next revision)

1. OPS-013 says the recall report is authorised by the Head of Quality, but form 010 shows Managing Director.
2. OPS-004 Annexure 2 freezer immediate limit prints "≥ 9.5"; probably "≥ −9.5".
3. FRM/OPS/019 has only YES / N/A, no NO.
4. FRM/OPS/040 has no deviation number, product/lot field or per-use signatures; OPS-020 calls it "Record of Spillages and Accidents".
5. FRM/OPS/042 has no date on its signature blocks.
6. FRM/OPS/023 lists "Return Retention Storage" twice.
7. OPS-030 says flash point "≤ 60 °C", FRM/OPS/048 says "< 60 °C".
8. Form footers misprinted: FRM/OPS/021 (shows SOP-018 v2.0), FRM/OPS/030 (shows 024), FRM/OPS/031 (shows 030), FRM/OPS/049 (shows 048); the OPS-034 e-sign envelope is titled OPS-032.
9. OPS-033 flow chart has Yes/No swapped on "Contains unblinded information?".
10. OPS-019 cites the job description as both FRM/QAS/013 and FRM/OPS/013.
11. OPS-021 and OPS-029/031/032 say "no forms" but require records (shipper box log; FRM/OPS/011 and 016).
12. FRM/OPS/038 skips question numbers 2, 23, 24 and 37.
13. OPS-032 refers to validated sealing temperature, speed and pressure without values.

The ERP prints forms exactly as they are today. When QA issues corrected versions, only the template record changes.

### 8.3 Decisions for you

1. **Signing:** wet ink on every printout (your request), with e-signature (OPS-023) as an option per form. Recommended: wet ink at go-live for all forms, then move form by form to e-signature once the ERP is validated.
2. **Training records:** keep them in the CRM HR module and let the ERP read them (recommended, since users and HR stay in the CRM), or keep them in the ERP.
3. **Temperature monitoring system:** which system and export do you use (Sensitech / Sens Scientific / other)? Import by CSV first, API later.
4. **DSCSA:** keep Track and Trace Rx as the DSCSA system, with the ERP storing T3/EPCIS files and references (recommended), or integrate later.
5. **IWRS:** which IWRS systems send the close-out report, and in what file format?
6. **Customer and supplier qualification:** these are CRM records. The CRM needs a "QA qualified" status on customers and an Approved Supplier List status on suppliers, so the ERP can block shipping and receiving. This is a CRM-side change.
7. **Approval limit** for stock adjustments (value above which QA must approve).
8. **ERP validation:** the ERP needs a URS / IQ / OQ / PQ before GxP use. I can write the URS and a traceability matrix from this document.

---

## 9. Build order

| Phase | Modules | Result |
|---|---|---|
| 1 Base (step 1, planned) | M0 core, app shell, sign-in handoff, permissions, deploy | ERP opens from the CRM on phone and tablet |
| 2 Inventory core | M1 masters (items, locations, studies), M2 receiving with scan, M3 inventory and storage, labels, M14 form printing (FRM/OPS/007, WH/LBL/001-02), M15 core reports | Receive, quarantine, release, move, count, report |
| 3 Distribution and temperature | M4 outbound (FRM/OPS/019, 015, 050), M5 temperature (FRM/OPS/017), reservations for SOs | Pick, check, pack and ship; alarms and excursions |
| 4 Returns, destruction, recall, close-out | M6, M7, M8, M9 | Full product lifecycle and traceability |
| 5 Quality and facility | M10 complaints / deviations / spills, M11 equipment / cleaning / pest / validation, M12 security / BCP, M13 hazmat | All OPS forms in the ERP |

**Permissions (replaces the 4 in the step 1 plan):** `erp.view`, `erp.receive`, `erp.store` (putaway, moves), `erp.ship`, `erp.qa` (release, second check, approvals), `erp.adjust`, `erp.approve` (over-limit adjustments), `erp.recall`, `erp.quality` (complaints, deviations), `erp.facility` (cleaning, maintenance, pest, security), `erp.unblinded` (may see unblinded data), `erp.settings`, `erp.access` (manage ERP roles). Since Dec 2026 they are granted on ERP roles in the ERP (/access), not in the CRM; every user can open the ERP.
