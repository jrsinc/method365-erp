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

## Status

Step 1 (this version): app shell, sign-in handoff, permissions, installable app, deployment. The Receive, Stock, Ship,
Quality, Reports and Settings screens are placeholders until step 2 (inventory).
