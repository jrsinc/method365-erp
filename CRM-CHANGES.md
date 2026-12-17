# CRM changes needed for the ERP

The ERP shares the CRM's database. The CRM owns every shared table and runs the migrations, so these changes go into
the **CRM repository first**. Deploy the CRM, then the ERP.

The full change is in [`docs/crm-changes.patch`](docs/crm-changes.patch). It was tested on a clone of the CRM at commit
`d1a7ed5` ("Add SO and PO policy pages, editable in Configuration") and applies cleanly there:

```bash
cd /opt/method365-crm            # or your CRM checkout
git apply --check /path/to/method365-erp/docs/crm-changes.patch
git apply /path/to/method365-erp/docs/crm-changes.patch
npx tsc --noEmit
```

Then add `ERP_PUBLIC_URL=https://erp.method365sign.com` to the CRM's `.env.local` and restart the CRM.

## What changes, file by file

| # | File | Change | Why |
|---|------|--------|-----|
| 1 | `src/lib/config.ts` | Adds `ERP_PERMISSIONS` (12 entries), the `ErpPermission` type, adds it to `Permission`, and adds `SCHEMA_VERSION = 1`. | ERP permissions are granted on the CRM's Access roles page, like every other permission. The version is what the ERP checks before it starts. |
| 2 | `src/lib/db.ts` | At the end of `migrate()`: creates table `erp_handoff_codes`, then runs `PRAGMA user_version = SCHEMA_VERSION`. | One-time sign-in codes; the schema stamp. Must stay the **last** statement of `migrate()`. |
| 3 | `src/lib/erp-handoff.ts` (new) | `issueErpCode()` makes a random code, stores only its SHA-256 (60 s, single use, tied to the CRM session and the ERP's `state`), audits `erp.handoff`, and returns the ERP callback URL built from `ERP_PUBLIC_URL`. | Never redirects to an address taken from the request. |
| 4 | `src/app/erp/handoff/route.ts` (new) | Entry point from the ERP. Signed in → code and redirect to the ERP. Not signed in → remembers `/erp/continue?state=…` in `m365_after_login`, sends to `/login`. | |
| 5 | `src/app/erp/continue/page.tsx` (new) | Where sign-in lands when the ERP started it; issues the code and redirects. | Sign-in is a Server Action, which can't follow a redirect to another site (the browser hangs on "Signing in…"). A page redirect becomes a full browser navigation. |
| 6 | `src/lib/auth/login.ts` | `afterLogin()` also allows `^/erp/continue?state=[\w-]{20,128}$`. | Return to the ERP after sign-in. Strict pattern: no open redirect. |
| 7 | `src/proxy.ts` | Adds `/^\/erp\/handoff$/` to `PUBLIC`. | The route must run when the user isn't signed in yet, to remember the `state`. |
| 8 | `src/app/(app)/access/page.tsx` | Adds the ERP permissions to `PERMS` (labelled "ERP: …"). | Checkboxes on the Access roles page. |
| 9 | `src/lib/actions/team.ts` | Adds the ERP permission keys to `PERMS`. | Otherwise saving a role drops them. |
| 10 | `src/app/(app)/settings/page.tsx` | Adds labels for the ERP permissions to `PERM_LABELS`. | `Record<Permission, string>` must cover every permission. |
| 11 | `.env.example` | Documents `ERP_PUBLIC_URL`. | Leave empty when the ERP isn't used: `/erp/handoff` then answers 404. |

## Table created by the CRM

```sql
CREATE TABLE IF NOT EXISTS erp_handoff_codes (
  code_hash TEXT PRIMARY KEY,                       -- sha256 of the code; the code itself is never stored
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  crm_session_hash TEXT NOT NULL,                   -- sessions.token_hash of the CRM session that issued it
  state TEXT NOT NULL,                              -- the ERP's random state, checked again by the ERP
  expires_at TEXT NOT NULL,                         -- issued + 60 seconds
  used_at TEXT,                                     -- set by the ERP when it uses the code (once)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

The ERP creates only its own `erp_*` tables (`erp_meta`, `erp_sessions`), never a CRM table.

## Where the ERP writes to CRM tables (agreed)

| Table | What the ERP does | When |
|-------|-------------------|------|
| `erp_handoff_codes` | Sets `used_at` (one atomic `UPDATE … WHERE used_at IS NULL AND expires_at > now`). | Sign-in. |
| `sessions` | Deletes the one CRM session its own session came from. | "Sign out" in the ERP, so a shared warehouse tablet is fully signed out. |
| `audit_log` | Appends `erp.*` rows (`erp.login`, `erp.login.failed`, `erp.login.denied`, `erp.logout`, later inventory actions). | Always. The table stays append-only. |
| `purchase_orders` | `status` → Partially received / Received. Received quantities are kept in the ERP's own receipt lines. | Posting a goods receipt (step 2). |
| `notifications` | Inserts bell notices (`user_id`, `title`, `href` = an ERP link) and shows them in its own bell; sets `read = 1` on those rows when the user opens the ERP bell. No email is sent by the ERP. | Goods received without a PO, a PO linked to a receipt, a receipt posted (people chosen in ERP Settings and on the receipt). |
| `products`, `numbering` | Inserts a product found in the FDA NDC Directory, exactly as the CRM's `createProduct` (`src/lib/product-create.ts`) does: same columns plus `temp_requirement` (the storage temperature asked when receiving), next `products` number, Active for roles with `products.manage`, otherwise Pending Approval with a bell notice (CRM link `/catalogue/<id>`) to Sales Managers and Super Admins. An existing product with the same NDC is used instead. Password asked; audited as `erp.product.create`. The ERP's copy of the FDA lookup is `src/lib/product-register.ts` (keep it in step with the CRM's `src/lib/product-lookup.ts`). | Receiving without PO, when a pack (scanned or searched by name) isn't in the Product Master yet. There is one Product Master: the CRM's `products` table, which both apps read. |
| `products` | Fills `manufacturer`, `weight_g`, `length_cm`, `width_cm`, `height_cm` **only where they are empty** (`COALESCE`), from what the receiver reads or measures on the pack. Audited as `erp.item.details_set`. | Adding lines to a goods receipt, when the Goods Receipt Report (FRM/OPS/007) needs a detail the Product Master doesn't have yet. |
| `sales_orders` | `status` → Partially shipped / Shipped (only from Confirmed or Partially shipped). Shipped quantities are kept in the ERP's own picks. | Signing "Shipped" on a shipment (step 3). |

The ERP reads `users`, `roles`, `sessions`, `settings` and the order/product tables.

## Sessions: how the two apps stay in step

* The ERP cookie (`__Host-m365_erp_session` in production) is host-only on `erp.method365sign.com`. No cookie is shared
  across `.method365sign.com`.
* Each ERP session is tied to the CRM session that handed it over. Every ERP request checks that this CRM session
  still exists and hasn't expired, and that the user is still active. So signing out of the CRM, the CRM revoking a
  user's sessions (password change, deactivation, restore) or the CRM session expiring ends the ERP session too.
* Since ERP schema 15 the ERP no longer uses the ERP permissions on the CRM's roles (changes 1, 8, 9, 10 above are unused):
  every active CRM user can open the ERP, and ERP roles are kept and edited in the ERP itself (/access). Schema 15
  copied each CRM role's ERP permissions once, so nobody lost access on the switch-over. The CRM may drop them later.

## Rule for later CRM releases

Whenever a CRM release changes a shared table the ERP uses, raise `SCHEMA_VERSION` in `src/lib/config.ts`, then
release the ERP with the same number in `src/lib/schema.ts` (`EXPECTED_CRM_SCHEMA_VERSION`). Until both match, the ERP
refuses to start and says which side to update. Releases that don't touch shared tables keep the number.

## Later (not in this patch)

Implied by the ERP design ([docs/ERP-MODULES-AND-FLOWS.md](docs/ERP-MODULES-AND-FLOWS.md), section 8):

* Customer "QA qualified" status (GDP: ship only to qualified customers).
* Supplier Approved Supplier List status (receive only from approved suppliers).
* Product fields for GTIN, storage condition and shelf life if they aren't on `products` yet.

Each is a shared-table change, so each raises `SCHEMA_VERSION`.
