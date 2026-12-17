# Method365 ERP: rules for anyone (or any agent) changing this code

* The ERP shares the CRM's SQLite database. **The CRM owns every shared table and runs all migrations.** The ERP only
  creates and migrates its own `erp_*` tables (see `src/lib/db.ts`), and writes to CRM tables only in the places
  listed in CRM-CHANGES.md.
* A change that touches both apps: change the CRM first, raise its `SCHEMA_VERSION` if a shared table changed, then
  set `EXPECTED_CRM_SCHEMA_VERSION` in `src/lib/schema.ts` to match.
* Users, security and backups stay in the CRM. **ERP access is the ERP's own** (decided by the owner, Dec 2026):
  every active CRM user can open the ERP, and an ERP role (tables `erp_roles`, `erp_user_roles`, edited on the ERP's
  /access page by users with `erp.access`) decides the modules. It does not follow the CRM's roles; CRM Super Admins
  have everything. Permissions are listed in `src/lib/permissions.ts`; check them with `can()` / `userHas()`.
* Every server page and action checks the user (`requireUser` / `requirePerm` in `src/lib/auth/dal.ts`); the proxy is
  only an optimistic redirect.
* Record every ERP action in the shared audit trail with `audit()` and an `erp.` action name. Never put passwords,
  tokens or file contents in audit details.
* Cookies stay host-only (no `domain`). Never share a cookie across `.method365sign.com`.
* Local testing: point `DATABASE_PATH` at a copy of the database, never the live file. Never commit `.env.local`,
  databases or backups.
* Records that match an SOP form must print as that form (header, fields, signatures): see docs/ERP-MODULES-AND-FLOWS.md.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
