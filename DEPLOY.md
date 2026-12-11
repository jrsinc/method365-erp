# Production installation: Method365 ERP

The ERP runs next to the CRM on the same server and uses the **same database file**. Users, roles, security and
backups stay in the CRM; the ERP has no admin pages of its own.

| | CRM | ERP |
|---|---|---|
| Folder | `/opt/method365-crm` | `/opt/method365-erp` |
| pm2 name | `method365-crm` | `method365-erp` |
| Port | 3001 | 3002 |
| Address | `crm.method365sign.com` | `erp.method365sign.com` |

Needs Node.js 22.13 or newer (the same Node the CRM uses) and pm2.

## 0. Update the CRM first

Apply the CRM changes described in [CRM-CHANGES.md](CRM-CHANGES.md), set `ERP_PUBLIC_URL=https://erp.method365sign.com`
in the CRM's `.env.local`, and update the CRM (`bash scripts/update.sh` in the CRM folder). The CRM then stamps the
database with its schema version. The ERP will not start before that.

## 1. Get the code

```bash
sudo mkdir -p /opt/method365-erp && sudo chown "$USER" /opt/method365-erp
git clone <ERP repository URL> /opt/method365-erp
cd /opt/method365-erp
npm ci
```

## 2. Settings (`.env.local`)

```bash
cp .env.example .env.local
nano .env.local
```

| Setting | Production value |
|---|---|
| `DATABASE_PATH` | `/opt/method365-crm/data/crm.db` (the CRM's live database: same file, not a copy) |
| `CRM_URL` | `https://crm.method365sign.com` |
| `ERP_PUBLIC_URL` | `https://erp.method365sign.com` |

Run the ERP as the same Linux user as the CRM, so both can write the database and its `-wal`/`-shm` files.
Never commit `.env.local`.

## 3. Build and run

```bash
cd /opt/method365-erp
npm run build
pm2 start "npx next start -p 3002" --name method365-erp --cwd /opt/method365-erp
pm2 save
```

Check: `pm2 logs method365-erp --lines 20` shows `[erp] Database OK: CRM schema version matches.`
If it shows `[erp] Not starting: …`, the message says whether the CRM or the ERP needs updating.

## 4. Cloudflare tunnel: `erp.method365sign.com`

Add a public hostname to the tunnel that already serves the CRM.

**Dashboard** (Zero Trust → Networks → Tunnels → your tunnel → Public Hostname → Add):

| Field | Value |
|---|---|
| Subdomain | `erp` |
| Domain | `method365sign.com` |
| Service | `HTTP` → `localhost:3002` |

**Or a locally managed tunnel** (`/etc/cloudflared/config.yml`): add the ERP line above the catch-all, then
`sudo systemctl restart cloudflared`:

```yaml
ingress:
  - hostname: crm.method365sign.com
    service: http://localhost:3001
  - hostname: erp.method365sign.com
    service: http://localhost:3002
  - service: http_status:404
```

For a locally managed tunnel also create the DNS record once: `cloudflared tunnel route dns <tunnel-name> erp.method365sign.com`.

Cloudflare serves HTTPS, so the ERP's cookies are `Secure` and use the `__Host-` prefix: they belong to
`erp.method365sign.com` only and are never shared with the CRM or other subdomains. Don't set `INSECURE_COOKIES` in
production.

If you put Cloudflare Access in front of the ERP, also allow `crm.method365sign.com/erp/handoff` through, or sign-in
can't complete.

## 5. Give people access

In the CRM: **Access roles** → pick a role → tick **ERP: Open the ERP** plus the ERP parts that role needs
(Receive goods, QA release, …) → save. Super Admin always has everything. Changes apply within 30 seconds.

People open `https://erp.method365sign.com`; if they aren't signed in to the CRM they sign in there and come back.
On tablets and phones, "Add to Home screen" (or "Install app") gives a full-screen app.

## 6. Updating

```bash
cd /opt/method365-erp
bash scripts/update.sh
```

The live ERP keeps running while the new version builds in `.next-build`. Before switching, the script checks that
the CRM database is at the schema version this ERP release expects; if not, nothing is switched. If the new version
doesn't answer after the restart, the previous one is put back.

When a change touches both apps: update the CRM first, then the ERP.

## 7. Backups

The ERP's tables (`erp_*`) are inside the CRM database, so the CRM's backups already include them. Nothing extra to set up.

## Troubleshooting

| Problem | What to do |
|---|---|
| `Not starting: … schema version …` | Update whichever side the message names (CRM first). |
| `DATABASE_PATH is not set` / `database file was not found` | Fix `.env.local`; it must point at the CRM's `data/crm.db`. |
| Sign-in loops back to the CRM | Check `CRM_URL` (ERP) and `ERP_PUBLIC_URL` (CRM and ERP) are the https addresses, and the tunnel route exists. |
| "The sign-in didn't match this browser" | The sign-in was started in another browser or took over 10 minutes. Open the ERP again. |
| "You don't have access" | Give the role **ERP: Open the ERP** in the CRM's Access roles. |
| `database is locked` in the logs | Both apps wait up to 5 seconds for each other; if it persists, check nothing else holds the file (an open backup tool or sqlite shell). |
