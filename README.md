# Method365 ERP

Warehouse and inventory for Method365, built for GMP/GDP pharmaceutical distribution. A separate Next.js app at
`erp.method365sign.com` that shares the CRM's database: customers, suppliers, products, sales and purchase orders and
users are the same records in both apps.

* **Design:** [docs/ERP-MODULES-AND-FLOWS.md](docs/ERP-MODULES-AND-FLOWS.md) (modules, flow charts, SOP form coverage).
* **CRM changes the ERP needs:** [CRM-CHANGES.md](CRM-CHANGES.md) and `docs/crm-changes.patch`.
* **Installing on the server:** [DEPLOY.md](DEPLOY.md).

## Sign-in

People sign in once, in the CRM. The ERP sends the browser to the CRM's `/erp/handoff`; the CRM returns a one-time
code (60 seconds, single use, stored only as a hash) and the ERP swaps it for its own session cookie on its own host.
The ERP session ends whenever the CRM session it came from ends. Access is set on the CRM's Access roles page
(permissions starting with "ERP:").

## Running locally

```bash
npm install
cp .env.example .env.local     # then edit
npm run dev                    # http://localhost:3002
```

In `.env.local`, point `DATABASE_PATH` at a **copy** of the CRM database (never the live file), e.g. made with
`VACUUM INTO`, and run the CRM (with the CRM changes applied) on port 3001 against the same copy:
`CRM_URL=http://localhost:3001`, `ERP_PUBLIC_URL=http://localhost:3002`, and `ERP_PUBLIC_URL=http://localhost:3002`
in the CRM's `.env.local`. Start the CRM first: it stamps the schema version the ERP checks.

```bash
npm run typecheck
npm run lint
npm run build
```

`node scripts/make-icons.mjs` regenerates the app icons in `public/icons`.

Step-by-step local testing with test data and test barcodes: [docs/LOCAL-TESTING.md](docs/LOCAL-TESTING.md).

## Status

- Step 1: app shell, sign-in handoff, permissions, installable app, deployment.
- Step 2 (inventory core): warehouses and colour-coded bins, item master (GTIN, zone, shelf life, reorder),
  receiving against CRM POs with GS1 barcode / camera scan, quarantine-first stock, QA release with e-signature and
  four-eyes rule, FRM/OPS/007 Goods Receipt Report and WH/LBL/001-02 bin label printing, moves, hold/release,
  adjustments with approval, file attachments, reports with CSV export.
- Step 3 (outbound): ship against CRM sales orders. QA-qualified customers only, FEFO reservations, scan-picking with
  lot checks, QA second check by a different person, packing, hand-over (stock issued, CRM SO status updated),
  FRM/OPS/019 Distribution Checklist and FRM/OPS/015 Certificate of Pedigree printing.
- Receiving v2: scan a pack to find its POs, box check first (logger number, DSCSA, EPCIS, six-side photos,
  documents), EPCIS file import with serial matching, packs scanned one by one. Ship: bin label scan before
  picking. Stock: sortable, filterable table with Excel / CSV / PDF export; status and bin colours (blue store,
  yellow quarantine, red rejected / expired / returns); bins named BIN-AMB-001, BIN-COLD-QRN-001.
- Next: temperature monitoring and excursions (FRM/OPS/017), cycle counts, returns, recalls.
