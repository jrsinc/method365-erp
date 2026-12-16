# Testing the ERP on your own computer

Everything runs on `localhost` against a **copy** of the CRM database. Nothing touches the live CRM.

## 1. One-time set-up

1. **Make a test copy of the database** (the file name must contain `test`; the seed script refuses otherwise).
   In the CRM folder, with the CRM stopped or running:

   ```powershell
   node -e "const {DatabaseSync}=require('node:sqlite'); new DatabaseSync('data/crm.db').exec(\"VACUUM INTO 'C:/Users/<you>/Documents/m365-testdata/crm-test.db'\")"
   ```

2. **A CRM to sign in with.** Use a separate checkout of the CRM with `docs/crm-changes.patch` applied
   (`git apply docs/crm-changes.patch` in the CRM folder), so your normal CRM folder stays untouched.
   Its `.env.local`:

   ```
   DATABASE_PATH=C:/Users/<you>/Documents/m365-testdata/crm-test.db
   APP_URL=http://localhost:3001
   ERP_PUBLIC_URL=http://localhost:3002
   ```

3. **The ERP's `.env.local`** (in this folder):

   ```
   DATABASE_PATH=C:/Users/<you>/Documents/m365-testdata/crm-test.db
   CRM_URL=http://localhost:3001
   ERP_PUBLIC_URL=http://localhost:3002
   NEXT_PUBLIC_ENV_LABEL=Local test
   ```

4. **Users and roles.** In the test CRM, go to Access roles and tick the "ERP:" permissions on a role. To try
   the four-eyes rules you need **two** users: one who receives (Receive) and one who approves (QA review,
   Approve adjustments).

## 2. Start it

Two terminals: CRM first (it sets the schema version the ERP checks), then the ERP.

```powershell
npx next dev -p 3001        # in the CRM test checkout
```

```powershell
npm run dev                 # in this folder: http://localhost:3002
```

Then, once, load test data (an approved supplier, a blocked supplier, 3 products with GTINs, a PO in status Sent,
a customer with a Confirmed sales order, warehouse MAIN with yellow/blue/red bins in room-temperature and 2–8 °C zones):

```powershell
npm run seed:test
```

It also writes `test-barcodes.html` next to the test database. Open it to scan from the screen, or print it.

## 3. What to try

| Step | Where | What should happen |
|---|---|---|
| Find the PO | Receive → scan a pack from the outside of the box, or search (PO #, supplier, vendor ref, product, NDC) | Every open PO with that product is listed; choose one. The blocked supplier's PO can't be received. |
| 1. Box | Carrier, AWB, boxes, seal, logger (+ logger number), vehicle, address, damage, DSCSA data, EPCIS file → **Box checked: open it** | Can't open the box (scan products) until these are filled in. Six-side photos, other photos (label, logger, inside, damage) and all documents (several files at once) on the same card. |
| 2. EPCIS | **Load EPCIS file** (XML or JSON from the supplier or your track-and-trace system) | Serials, lot, expiry and case are read; the card shows matched / not yet scanned. |
| 3. Scan packs | Scan each pack one by one (a USB/Bluetooth scanner types + Enter), or **Camera** | Each scan of the same lot counts one more pack (or adds its serial). A serial not in the EPCIS file, a different lot than EPCIS says, or the same pack twice is refused. Typing the bracketed text from the test barcode sheets, e.g. `(01)…(17)…(10)…(21)…`, works too. |
| Short expiry | Scan the "short expiry" vaccine | Refused: below the 90-day minimum shelf life. |
| Over-receipt | Enter more than ordered | Refused. |
| Post | Password → **Sign and post** | GRN number, goods in Quarantine, PO in the CRM becomes Partially received / Received. Wrong password is refused and logged. |
| Print | **Print Goods Receipt Report** | FRM/OPS/007 v2.0 layout, one sheet per product, QR code, page numbers. |
| QA | Sign in as the **other** user → Quality → receipt → Release/Reject per line | The receiver can't approve their own receipt. A red/blue bin that doesn't fit the decision is refused. |
| Stock table | Stock | Filter by text, status, warehouse, zone, bin type, expiry; click a column to sort; **Excel**, **CSV**, **PDF** (print → Save as PDF) use the same filters. Colours: blue = store / ready to ship, yellow = quarantine / hold, red = rejected / damaged / expired / returned. |
| Stock row | Stock → tap a row | Move to another bin, hold/release (QA), adjust, print the WH/LBL/001-02 bin label. |
| Adjustment | Adjust below the limit (Settings, default 500) | Posted at once. Above the limit, or no cost known → waits in Quality for a different person with Approve adjustments. |
| Files | Receipt → card 1 | Photos and documents (PDF, images, CSV, XML, Excel, ≤ 15 MB each). Stored in `data/files` (never committed). |
| Reports | Reports | On hand, low stock, expiring 30/60/90, FIFO value, movements; **Download CSV**. |
| Qualify customer | Ship → Customer qualification (QA) | Until QA sets the customer to Qualified, **Pick** is refused (GDP). |
| Pick | Ship → SO → **Pick** | Released, in-date stock is reserved earliest-expiry first; shortages are listed. Reserved stock can't be moved or adjusted. |
| Scan-pick | Shipment → scan the **bin label**, then each pack from that bin | A pack from another bin, a wrong product or a wrong lot is refused and logged. |
| Scan-pick (lots) | Shipment → scan each pack | A wrong product or wrong lot is refused and logged. "Barcode won't scan?" lets you type the lot instead. |
| Section 1–2 | Fill order processing, answer the picking questions, sign | A "No" answer blocks the step. |
| QA check | Sign in as the **other** user → Quality → shipment | The picker can't inspect. QA scans every pack again and confirms the total; Fail sends it back to picking. |
| Pack and ship | Section 4 (carrier, waybill, TRD) → **Sign: shipped** | Stock leaves the warehouse; the CRM SO becomes Partially shipped / Shipped. |
| Print | **Print Distribution Checklist**, **Certificate of Pedigree** | FRM/OPS/019 v2.0 with all four sections and signatures; FRM/OPS/015 v5.0, one page per product lot. |

To try shipping you need Released stock first: receive the test PO and have QA release it.

Camera scanning needs `localhost` or https. On a phone on your Wi-Fi, use a USB/Bluetooth scanner, test on the
server (https), or open the ERP through a tunnel such as ngrok: set `ALLOWED_DEV_ORIGINS=*.ngrok-free.dev` and
`ERP_PUBLIC_URL` to the tunnel address in `.env.local`, and point the CRM's `ERP_PUBLIC_URL` at it too.

Bins: Settings → Bins adds bins named BIN-zone-type-number (BIN-AMB-001 store, BIN-COLD-QRN-001 quarantine,
BIN-AMB-REJ-001 red), numbered on from the last one; an admin can type another prefix.

### Receiving: what changed (Dec 2026)

* **Step by step**: a draft receipt asks one question per screen in four parts: 1 Shipping box (courier, AWB,
  boxes, shipper, dedusting, damage, address, vehicle, photos), 2 Inside the box (logger, seal, CoA, delivery note,
  papers, DSCSA, EPCIS), 3 Products ("how many different products?", then each one scanned on its own, then a check),
  4 Finish (link the PO, tell someone, remarks, sign). Questions that depend on an answer appear only when they apply:
  logger "No" skips the logger number and excursion; box damaged "Yes" asks about the airway bill and needs a photo.
  **← Back** changes an earlier answer; **Show the whole form** opens the one-page form below.
* **Outside of the box first, only what you can see on the label**: carrier and "box damaged?" are the only required
  fields, then **Box OK: open it**. Logger, CoA and documents are in **Inside the box (if applicable)**; DSCSA data and the EPCIS file are in **Scan each pack**; posting
  needs only the carrier and the logger answer (and its number when there is one).
* **Photos**: one **Add photos** button. Choose or take any number; they save by themselves (turned into JPEG on the
  phone). **Open all photos as one PDF** gives one page per photo, headed with product name, NDC, PO, vendor ref, lot.
* **Scanning**: the square 2D code fills product, lot, expiry and serial, even when the scanner drops the group
  separator. A linear UPC only gives the product, so the page asks for the 2D code. Products are matched by GTIN, by
  NDC in 10- or 11-digit form, or by a linked code.
* **Codes that aren't US GTINs** (comparators, EU/UK packs, PZN, national numbers): scan, choose the line, and the code is
  linked to that product for next time (audited `erp.item.code_linked`). Unknown US packs show what the FDA NDC
  Directory says.
* **Serials are optional**: scan each pack to record its serial (never more than the quantity, never twice).
* **Search**: matching POs drop down while typing; Enter / Search shows the full list.
* **No PO?** Use **Receive without PO** (supplier and PO can be unknown). Choose who to tell; that person and the
  people ticked in **Settings → Receiving notifications** get a notice in the ERP bell (🔔, top right, checked every minute) and in the CRM bell (no email). Link the PO on the
  receipt later, even after posting: lines are matched by product and the PO status follows.
* Test pack data (real Vijoice labels): GTIN 00300781028843, lot A0HVDF, expiry 2028-10-31, serials 10015596448902,
  10015574389907, 10015592282609, 10016334425163. The test EPCIS file in `m365-testdata` lists these four.

### Receiving checks from SOP OPS-003 v3.0 (Dec 2026)

* Step 1 needs **Box dedusted** = Yes. If the box is damaged, answer whether "Material found in damaged condition" is on
  the airway bill, signed by the driver (if not, say why in Notes on the box).
* Step 2 asks whether the **delivery note matches the PO** and, with a logger, whether it **shows an excursion** (then the
  logger reading is required). A mismatch needs "what was done" before posting.
* QA (users whose role has erp.qa; super admins if none) gets a bell notice once per problem: damage, each
  discrepancy, logger excursion. The temperature watchers are told about logger excursions too.
* QA can't release goods from a receipt without a PO until the PO is linked (approved supplier not confirmed), and must
  write a QA note to release anything with damage, a discrepancy or a logger excursion.
* FRM/OPS/007 shows APPROVED / REJECTED per product and the manufacturing date.

### Temperature and reusable shippers (step 3, Dec 2026)

* **Settings → Temperature monitoring points**: one per probe / node. The node ID must match the monitoring-system
  export; "Monitors" picks the SOP OPS-004 limits (warehouse 15–25 °C with RH, cold room or fridge 2–8 °C, freezer
  −25 to −15 °C). **Settings → Temperature notifications**: who gets the bell notice for alarms.
* **Temperature → Import readings**: a CSV with node, date/time, temperature (and RH). Annexure 1 gives Healthy /
  Alert / Action; Annexure 2 marks an EXCURSION (outside the limit for 15 min or more, or past the immediate limit).
  Re-importing the same file adds nothing twice. Test file: `m365-testdata/temperature-test-export.csv` (nodes
  COLD-01 and WH-01; a 20-minute cold-room rise to 9.1 °C on 10 Dec).
* **Daily record when the system is down**: one row per area per day (FRM/OPS/017); a value past the limits opens an
  alarm, and QA decides on the deviation because the duration isn't known.
* **Alarm page**: Operations acknowledges (e-signature), then a different QA person reviews it, with the deviation
  number (FRM/QAS/014) required for an excursion. QA can put all released stock of that area **on hold in place**;
  held stock can't be picked, checked, packed or shipped until QA releases it.
* **FRM/OPS/017**: monthly record per warehouse, signed by the Operation Manager and then QA (different people, after
  the month ends, all alarms closed). Print / PDF, or print a blank outage sheet.
* **Ship → Reusable shippers** (SOP OPS-034, FRM/OPS/050): add a shipper, dispatch it (only Ready, condition ✓), receive
  it back into quarantine, record cleaning, inspection, defects and Use / Reject. Print the register.

## 4. Start again from clean

Stop both servers, make a new copy of the database (step 1.1), delete `data/files`, start again and run
`npm run seed:test`.

## Returns (M6: SOP OPS-010 / OPS-011, FRM/OPS/023 and FRM/OPS/020)

Menu **Returns** (permission `erp.receive`; QA inspection needs `erp.qa`).

1. **New return notice**: client, original shipment (optional, for traceability), protocol, site, purpose. Nothing can be
   received as a return without a notice (OPS-010 5.1).
2. **Site's list** (form section 2): scan the packs or kits from the site's form, or add rows by hand.
3. **Arrival** (section 3): delivery date, logger number and temperature, excursion, condition, spillage. Saving it
   tells QA and starts the 7-working-day reconciliation clock (OPS-011 5.5); the list shows overdue returns in red.
4. **Count** (section 4): scan every unit; state (unused / used / opened / partly used), sealed, damaged,
   contaminated, red returns bin. Damaged or contaminated units need a remark and QA is told.
5. **Reconciliation** (FRM/OPS/020): site's list against the count per product, lot and kit; lots not on the original
   shipment are flagged. With a discrepancy or damage, remarks and "client informed" are required. Posting is
   e-signed and puts the goods in the returns bin as **Returned** stock: never pickable, never in a bin with other stock,
   and its status can't change until the client's disposition is carried out (next module, M7).
6. **QA inspection** (four-eyes: not the person who counted) with the impact assessment, e-signed.
7. **Client's disposition**: record when and how the client was asked (destroy / store / return).

Print: **Print FRM/OPS/023 + 020** on the return page (both forms, with the e-signatures; one 020 row per kit).

## Disposition and destruction (M7: SOP OPS-012, FRM/OPS/047 and FRM/OPS/009)

Menu **Disposition**. Four-eyes needs three people: the local test copy has **ERP Test QA** (QA only) besides the
warehouse and admin test users (see TEST-LOGINS.txt).

1. **New disposition record**: from a return waiting for the client's disposition (button on the return, step 7), or
   add any returned / expired / rejected / damaged stock from the red bins. Stock on an open record is locked: it can't
   be moved, adjusted or re-statused anywhere else.
2. **Customer's decision** per line: Destroy, Store or Return; the customer representative, date and reference of their
   approval, and the approval itself attached as "Customer approval" (signed form or e-mail).
3. **Prepared** (Project Manager, e-signed), then **verified** by another warehouse member (e-signed) or sent back.
   Verifying carries out the decisions: Destroy → **Pending destruction** (stays in its red bin, never pickable);
   Store → stays where it is and is free again; Return → waits to be shipped back.
4. **Destruction** (FRM/OPS/009): picked by Operation → verified by a second Operation person → verified and approved
   by QA (not either of them; QA can send it back) → handed to the vendor. Dispatch is blocked without an **approved**
   CRM supplier as the destruction vendor and the statutory / legal documents (reference + attached file).
5. **Certificate**: attach the vendor's certificate, enter its number and date, tick that it matches; the Operations
   review (needs "Adjust stock") writes the stock off as **Destroyed**. QA (another person) approves the certificate,
   then record when it was sent to the client and sponsor.
6. **Return to customer**: ship date, carrier and waybill, e-signed (needs "Pick, pack and ship"); the stock leaves the
   books. The record closes when every line is done, and the return it came from closes with it.

Print: **Print FRM/OPS/047 + 009** on the record (047 portrait, 009 landscape with the certification statement).
