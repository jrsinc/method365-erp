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
| Receive | Receive → PO-0000x → **Receive** | A draft receipt opens. The blocked supplier's PO can't be received. |
| Scan | Scan box (a USB/Bluetooth scanner types + Enter), or **Camera** | Product, lot, expiry, quantity and a fitting yellow bin are filled in. Typing the bracketed text from `test-barcodes.html`, e.g. `(01)…(17)…(10)…`, works too. |
| Short expiry | Scan the "short expiry" vaccine | Refused: below the 90-day minimum shelf life. |
| Over-receipt | Enter more than ordered | Refused. |
| Details + post | Fill carrier, logger, vehicle, checks → **Save details** → password → **Sign and post** | GRN number, goods in Quarantine, PO in the CRM becomes Partially received / Received. Wrong password is refused and logged. |
| Print | **Print Goods Receipt Report** | FRM/OPS/007 v2.0 layout, one sheet per product, QR code, page numbers. |
| QA | Sign in as the **other** user → Quality → receipt → Release/Reject per line | The receiver can't approve their own receipt. A red/blue bin that doesn't fit the decision is refused. |
| Stock | Stock → tap a row | Move to another bin, hold/release (QA), adjust, print the WH/LBL/001-02 bin label. |
| Adjustment | Adjust below the limit (Settings, default 500) | Posted at once. Above the limit, or no cost known → waits in Quality for a different person with Approve adjustments. |
| Files | Receipt → Documents and photos | Upload a CoA / photo (PDF, images, CSV, Excel, ≤ 15 MB). Stored in `data/files` (never committed). |
| Reports | Reports | On hand, low stock, expiring 30/60/90, FIFO value, movements; **Download CSV**. |
| Qualify customer | Ship → Customer qualification (QA) | Until QA sets the customer to Qualified, **Pick** is refused (GDP). |
| Pick | Ship → SO → **Pick** | Released, in-date stock is reserved earliest-expiry first; shortages are listed. Reserved stock can't be moved or adjusted. |
| Scan-pick | Shipment → scan each pack | A wrong product or wrong lot is refused and logged. "Barcode won't scan?" lets you type the lot instead. |
| Section 1–2 | Fill order processing, answer the picking questions, sign | A "No" answer blocks the step. |
| QA check | Sign in as the **other** user → Quality → shipment | The picker can't inspect. QA scans every pack again and confirms the total; Fail sends it back to picking. |
| Pack and ship | Section 4 (carrier, waybill, TRD) → **Sign: shipped** | Stock leaves the warehouse; the CRM SO becomes Partially shipped / Shipped. |
| Print | **Print Distribution Checklist**, **Certificate of Pedigree** | FRM/OPS/019 v2.0 with all four sections and signatures; FRM/OPS/015 v5.0, one page per product lot. |

To try shipping you need Released stock first: receive the test PO and have QA release it.

Camera scanning needs `localhost` or https. On a phone on your Wi-Fi, use a USB/Bluetooth scanner or test on the
server (https) instead.

## 4. Start again from clean

Stop both servers, make a new copy of the database (step 1.1), delete `data/files`, start again and run
`npm run seed:test`.
