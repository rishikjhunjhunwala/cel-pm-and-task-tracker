# CEL Task Tracker: IT runbook

Audience: CEL IT. Server software is one PocketBase executable (v0.40.6) that also serves the web app (PWA) from `pb_public`, published to users through a Cloudflare Tunnel (`cloudflared`). Everything below is installed under `C:\cel-task-tracker` on a Windows Server VM at the Delhi office.

How users reach it (chosen route, decided 19-Dec-2026):

```
Phone / PC (anywhere) -> https://tracker.<app domain> -> Cloudflare -> tunnel (outbound from Delhi) -> 127.0.0.1:8090 PocketBase
```

Everyone, including Kharagpur and Delhi office users, uses the public URL. The company VPN is used only by admins, to remote-desktop into the server. The server has no inbound firewall ports and no public IP. The PocketBase admin panel is opened only on the server itself. Caddy or IIS (section 3B) is the fallback route if IT security does not approve Cloudflare.

## 0. Items to confirm with IT (open, not decided)

These are open with IT. Nothing in this runbook assumes an answer; fill in the right-hand column and tell the project owner.

| # | Item | Answer (IT to fill in) |
|---|------|------------------------|
| 1 | Delhi server VM: Windows Server version, CPU/RAM/disk, who restarts it after power or patch outages. Note that if the Delhi internet link or the tunnel is down, the app is unavailable to everyone (office users also use the public URL) | |
| 2 | IT security approval for an outbound-only Cloudflare Tunnel. Cloudflare terminates HTTPS, so it handles the app's traffic (sign-ins, task data, attachments) in decrypted form on its edge | |
| 3 | Outbound access from the server to Cloudflare: **TCP and UDP port 7844** to `region1.v2.argotunnel.com` and `region2.v2.argotunnel.com` (required; UDP is used for QUIC, TCP for HTTP/2). If the firewall enforces SNI, also `cftunnel.com` (TCP/UDP 7844), `h2.cftunnel.com` (TCP 7844), `quic.cftunnel.com` (UDP 7844) and `_v2-origintunneld._tcp.argotunnel.com` (TCP 7844). Optional, TCP 443: `api.cloudflare.com` and `update.argotunnel.com` (update checks only; the tunnel runs without them). Source: Cloudflare's "Tunnel with firewall" page; recheck it at install time | |
| 4 | App domain (`<app domain>`, a new domain for the app, not a CEL subdomain) and the Cloudflare account: both registered to CEL through a shared IT/maintenance mailbox, 2FA on, the named IT contact (item 6) given access, domain auto-renewal on. Not owned by one person | |
| 5 | SMTP account on the CEL mail server (host, port, TLS, user, sender address). The server is inside the CEL network and sends through it as before | |
| 6 | Named IT contact for the server, backups, the tunnel, the Cloudflare account and domain renewal | |
| 7 | Password and session policy (minimum length, lockout, session lifetime) | |
| 8 | Backup share path (`\\<share>\cel-task-tracker`) and the account the scheduled task runs as | |
| 9 | Fallback route only (section 3B): subdomain (`tasks.<company domain>`) and certificate route (Caddy or IIS), and the office network range (CIDR) allowed to open the admin panel | |

Sizing: 40 to 60 users; attachments are compressed on upload and are expected to total a few GB per year, so plan disk for the data folder plus 7 local backups.

## 1. Install the release

1. Take `cel-task-tracker-<date>.zip` (built by `npm run release`). Unzip it so that `pocketbase.exe`, `pb_hooks`, `pb_migrations`, `pb_public` and `deploy` sit directly in `C:\cel-task-tracker`.
2. Create `C:\cel-task-tracker\pb_data` and `C:\cel-task-tracker\logs`.
3. Create the first admin (superuser). There is no automatic first-run setup, and credentials are chosen by IT and never stored in the release or the repo:

   ```
   cd C:\cel-task-tracker
   pocketbase.exe superuser upsert <admin email> <password> --dir C:\cel-task-tracker\pb_data --hooksDir C:\cel-task-tracker\pb_hooks --migrationsDir C:\cel-task-tracker\pb_migrations
   ```

   Run this before the service starts for the first time. Keep the credentials in the IT password manager.
   (Developers need the same one-time step before `npm run pb:dev`, using `server\pb_data`.)

## 2. Windows service (WinSW)

1. Download WinSW **v2** `WinSW-x64.exe` from the official GitHub releases page (https://github.com/winsw/winsw/releases). Verify its SHA-256 against the value published for that release (`Get-FileHash .\WinSW-x64.exe -Algorithm SHA256`) before using it. The release zip does not include WinSW.
2. Copy it to `C:\cel-task-tracker\cel-task-tracker.exe` and copy `deploy\winsw\cel-task-tracker.xml` to `C:\cel-task-tracker\cel-task-tracker.xml` (the two names must match).
3. In an elevated prompt in that folder:

   ```
   cel-task-tracker.exe install
   cel-task-tracker.exe start
   ```

The service id is `cel-task-tracker`, startup is Automatic, it restarts after a failure (10, 30, then 60 seconds), and logs in `C:\cel-task-tracker\logs` roll over by size. PocketBase listens on `127.0.0.1:8090` only; users reach it through the tunnel (section 3A) or, on the fallback route, the reverse proxy (section 3B).

Check: `http://127.0.0.1:8090/api/health` on the server returns 200.

## 3. Publishing the app over HTTPS (mandatory)

HTTPS is required (the PWA and logins must not run over plain HTTP). Use 3A. Use 3B only if IT security does not approve Cloudflare (item 2 in section 0).

### 3A. Cloudflare Tunnel (chosen route)

`cloudflared` runs on the server as a Windows service and makes outbound connections to Cloudflare; Cloudflare serves `https://tracker.<app domain>` and passes requests down the tunnel to `127.0.0.1:8090`. No inbound ports are opened and no certificate is installed on the server. The rules for what passes are in `deploy\cloudflared\config.yml` (a locally managed tunnel, so they are kept with the release).

**1. Install cloudflared.** Download `cloudflared-windows-amd64.exe` from the official releases page (https://github.com/cloudflare/cloudflared/releases). Verify its SHA-256 against the value listed under "SHA256 Checksums" in that release's notes (`Get-FileHash .\cloudflared-windows-amd64.exe -Algorithm SHA256`) before using it. Create `C:\cel-task-tracker\cloudflared` and save the file there as `cloudflared.exe`.

**2. Create the tunnel and its DNS record.** The domain must already be in the CEL Cloudflare account (item 4 in section 0). Do this once, from an admin PC with `cloudflared` (or on the server):

```
cloudflared tunnel login
cloudflared tunnel create cel-task-tracker
cloudflared tunnel route dns cel-task-tracker tracker.<app domain>
```

`login` opens a browser to pick the domain and writes `cert.pem` to `%USERPROFILE%\.cloudflared`; `create` prints the tunnel id (a UUID) and writes `<tunnel id>.json` (the tunnel's credentials) to the same folder; `route dns` adds the `tracker` CNAME to `<tunnel id>.cfargotunnel.com`. Copy only `<tunnel id>.json` to `C:\cel-task-tracker\cloudflared\` on the server and limit that file to Administrators and SYSTEM. Then delete `cert.pem`: it can create and delete tunnels for the whole domain and is not needed to run this one (run `cloudflared tunnel login` again if it is ever needed).

**3. Configure.** Copy `deploy\cloudflared\config.yml` to `C:\cel-task-tracker\cloudflared\config.yml` and replace `<tunnel id>` and `<app domain>`. Its ingress rules, in order: 403 for the admin panel and superuser API paths (`/_` and `/_/*`, `/api/collections/_superusers[/*]`, `/api/collections/pbc_3142635823[/*]` (the same collection by id), `/api/backups*`, `/api/settings*`, `/api/logs*`, matched regardless of case and doubled slashes), then `tracker.<app domain>` to `http://127.0.0.1:8090`, then 404 for anything else. Check it:

```
cd C:\cel-task-tracker\cloudflared
cloudflared.exe tunnel --config config.yml ingress validate
cloudflared.exe tunnel --config config.yml ingress rule https://tracker.<app domain>/_/
cloudflared.exe tunnel --config config.yml ingress rule https://tracker.<app domain>/api/health
```

Expected: `OK`, then `http_status:403` for `/_/`, then `http://127.0.0.1:8090` for `/api/health`.

**4. Windows service (WinSW).** Same pattern as section 2, with its own copy of WinSW: copy `WinSW-x64.exe` to `C:\cel-task-tracker\cel-task-tracker-tunnel.exe` and `deploy\winsw\cel-task-tracker-tunnel.xml` to `C:\cel-task-tracker\cel-task-tracker-tunnel.xml`, then in an elevated prompt:

```
cel-task-tracker-tunnel.exe install
cel-task-tracker-tunnel.exe start
```

The service id is `cel-task-tracker-tunnel`, startup is Automatic, it restarts after a failure (10, 30, then 60 seconds), and its logs roll over in `C:\cel-task-tracker\logs`. It runs `cloudflared.exe tunnel --config C:\cel-task-tracker\cloudflared\config.yml run`. Do not use `cloudflared service install` instead: the WinSW service keeps the config path explicit. The config sets `no-autoupdate: true`; upgrades are done by IT (section 6). In the Cloudflare dashboard, the tunnel (Zero Trust > Networks > Tunnels) shows as Healthy.

**5. Cloudflare dashboard settings** (zone `<app domain>`):

a) **Always Use HTTPS** on (SSL/TLS > Edge Certificates), and **HSTS** on there with max-age 12 months (this replaces the HSTS header Caddy sent). Minimum TLS version 1.2.

b) **WAF custom rule** (Security > WAF > Custom rules; the free plan allows 5, without regex), action **Block**, as a second layer behind the tunnel rules. Expression:

```
starts_with(lower(http.request.uri.path), "/_/") or lower(http.request.uri.path) eq "/_" or starts_with(lower(http.request.uri.path), "/api/collections/_superusers") or starts_with(lower(http.request.uri.path), "/api/collections/pbc_3142635823") or starts_with(lower(http.request.uri.path), "/api/backups") or starts_with(lower(http.request.uri.path), "/api/settings") or starts_with(lower(http.request.uri.path), "/api/logs")
```

If the dashboard does not accept a function on the free plan, build the same rule with the field "URI Path" and the operators it offers ("starts with" / "equals"), one line per path.

c) **Caching.** PocketBase sends no `Cache-Control` header for the web app's files (checked on v0.40.6), so Cloudflare's defaults would apply: it caches `.js` files such as `/sw.js` and `/registerSW.js` at its edge for up to 2 hours and tells browsers to keep files for 4 hours. That would delay app updates. So:
   - Caching > Cache Rules: a rule "No cache except hashed assets", custom filter expression `not starts_with(http.request.uri.path, "/assets/")`, cache eligibility **Bypass cache**. This covers `/sw.js`, `/registerSW.js`, `/`, `/index.html` (which PocketBase redirects to `/`), `/manifest.webmanifest` and `/api/*`. Files under `/assets/` have a content hash in their names and are safe to cache.
   - Caching > Configuration: **Browser Cache TTL** = "Respect Existing Headers", so Cloudflare does not add its own browser cache time.

d) **Upload size.** Cloudflare's free plan limits a request body to 100 MB. Attachments are compressed on upload and capped at 5 MB, so this is not expected to matter. Cloudflare also ends a request that gets no response within 125 seconds (error 524); the app does not hold requests open that long.

e) Leave **Bot Fight Mode** and "I'm Under Attack" off: their browser challenges can break the app's API calls from an installed PWA.

Checks (3A):
- `https://tracker.<app domain>/api/health` returns 200 from a phone on mobile data.
- `https://tracker.<app domain>/_/` and `https://tracker.<app domain>/api/collections/_superusers/auth-with-password` return 403 through the public URL (also try `/api/collections/_SUPERUSERS/auth-with-password`).
- `https://tracker.<app domain>/api/collections/tasks/records` does **not** return 403 (401 or 200 is right: the app rule is reached).
- On the server (remote desktop over the VPN), `http://127.0.0.1:8090/_/` opens the admin panel.

### 3B. Fallback: Caddy or IIS

Use only if IT security rejects Cloudflare (item 2 in section 0). Item 9 in section 0 applies to this route.

**Caddy** (`deploy\caddy\Caddyfile`): replace `tasks.<company domain>` with the real subdomain and `<office CIDR>` with the office network range, then run Caddy as a service with that file. It proxies to `127.0.0.1:8090`, sends an HSTS header, and returns 403 from anywhere outside the office range for the admin panel (`/_/*`) and the superuser API behind it: superuser sign-in (`/api/collections/_superusers/*` and `/api/collections/pbc_3142635823/*`, the same collection by id), backups (`/api/backups*`), settings (`/api/settings*`) and logs (`/api/logs*`). Open ports 80 and 443 on the server firewall as the security approval allows; do not open 8090.

**IIS alternative**: if IT prefers IIS, use IIS with URL Rewrite and Application Request Routing to reverse-proxy the site to `http://127.0.0.1:8090`, bind the certificate in IIS, and add the same rules (block `/_/*`, `/api/collections/_superusers`, `/api/collections/_superusers/*`, `/api/collections/pbc_3142635823`, `/api/collections/pbc_3142635823/*`, `/api/backups*`, `/api/settings*` and `/api/logs*` outside the office range, HSTS). PocketBase accepts the collection id as well as the name in `/api/collections/{nameOrId}/...`, so the superuser collection must be blocked under both forms. No IIS configuration is shipped.

Check: `https://tasks.<company domain>/api/health` returns 200 from a phone on mobile data (only once item 2 in section 0, or its equivalent for this route, is approved), and `https://tasks.<company domain>/_/` and `https://tasks.<company domain>/api/collections/_superusers/auth-with-password` are 403 from outside the office range.

## 4. Application settings (superuser panel)

Open the admin panel on the server itself: remote-desktop into the server over the VPN and browse to `http://127.0.0.1:8090/_/`. It is blocked through the public URL. (On the fallback route, it is `https://<host>/_/` from the office network.)

1. Settings > Application: set **Application URL** to `https://tracker.<app domain>` (used for the links in emails; on the fallback route, `https://tasks.<company domain>`).
2. Settings > Mail settings: set the sender and the SMTP server details from item 5 in section 0, then use "Send test email".
3. Apply the password and session policy from item 7 in section 0 (login lockout, session length).
4. Settings > Application > **IP proxy headers**: set **Trusted IP proxy headers** to `CF-Connecting-IP` (stored as `trustedProxy.headers`; leave "IP priority" at its default). Why: every request arrives from `cloudflared` on the same server, so without this PocketBase sees every user as `127.0.0.1`. Rate limiting (step 5) works per IP, so one busy or hostile client would get **all** users "Too many requests", and the logs would not show who connected from where. With it, PocketBase uses the visitor's real IP, which Cloudflare puts in `CF-Connecting-IP`. This is safe only because PocketBase listens on `127.0.0.1` and nothing but `cloudflared` (and admins on the server) can reach it. (The app's own lockout after 5 wrong passwords is per account, not per IP, so it does not depend on this.) Leave this empty on the fallback route unless the proxy is set to send a header PocketBase should trust.
5. Settings > Application > **Rate limiting**: turn it on and keep PocketBase's built-in rules (they include stricter limits for the sign-in endpoints). Why: the app is reachable from the internet so people can use it on mobile data; the app locks an account after 5 wrong passwords, but without rate limits anyone could still hammer the sign-in and API endpoints (guessing usernames, locking out staff on purpose, or simply loading the server). Rate limiting slows that down per IP address (which needs step 4 on the tunnel route). If many users share one office IP (NAT) and see "Too many requests", raise the general limit rather than turning it off.
6. Create the app users (import or by hand; see Pilot below).

### Scheduled jobs (these run in UTC; times below are IST)

| Job | UTC cron | IST |
|-----|----------|-----|
| Daily digest email | `30 3 * * *` | 09:00 every day |
| Escalation check | `5 * * * *` | every hour at :05 |
| Weekly snapshot and rank refresh | `0 1 * * 1` | Monday 06:30 |

The server clock and time zone do not matter for these (they are fixed in UTC). On day 1 of the pilot, check that the 09:00 digest was received by a test user, and look in `C:\cel-task-tracker\logs` if not.

## 5. Backups

### 5.1 PocketBase built-in backup (nightly)

Superuser panel > Settings > Backups: enable auto backups, cron `30 19 * * *` (UTC, which is 01:00 IST), keep the latest **7** locally. Backups are written to `C:\cel-task-tracker\pb_data\backups`. Use "Initialize backup" once to confirm it works.

### 5.2 Copy to the share (30-day retention)

`deploy\backup\copy-backups.ps1` copies new backup zips to a share and removes copies on the share older than 30 days. It skips files already copied (safe to rerun), writes `C:\cel-task-tracker\logs\copy-backups.log`, and never deletes anything from `pb_data\backups`.

Create a scheduled task that runs daily at 02:00 (after the 01:00 IST backup), as an account with write access to the share:

```
schtasks /Create /TN "CEL Task Tracker backup copy" /SC DAILY /ST 02:00 /RU <service account> /RP * ^
  /TR "powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\cel-task-tracker\deploy\backup\copy-backups.ps1 -Destination \\<share>\cel-task-tracker"
```

Check the next morning: a new zip on the share and a "Copied" line in the log. Look at the log weekly; an `ERROR` line means the copy failed.

### 5.3 Restore test (monthly)

Do this on the server, never against live data:

1. Create the scratch folders `C:\restore-test\<yyyy-mm-dd>\pb_data` and `C:\restore-test\<yyyy-mm-dd>\empty_hooks` (leave `empty_hooks` empty). Copy the latest backup zip from the share (or from `pb_data\backups`) and unzip it **into `C:\restore-test\<yyyy-mm-dd>\pb_data`**. The zip has `data.db` and the storage folders at its root (no `pb_data` wrapper), so you should see `C:\restore-test\<date>\pb_data\data.db`.
2. Create a superuser in the scratch copy. Use the empty hooks folder, not the live `pb_hooks`:

   ```
   cd C:\cel-task-tracker
   pocketbase.exe superuser upsert restore@test.local <temporary password> --dir C:\restore-test\<date>\pb_data --hooksDir C:\restore-test\<date>\empty_hooks --migrationsDir C:\cel-task-tracker\pb_migrations
   ```
3. Start it on port 8091 (not as a service), again with the empty hooks folder:

   ```
   pocketbase.exe serve --http 127.0.0.1:8091 --dir C:\restore-test\<date>\pb_data --hooksDir C:\restore-test\<date>\empty_hooks --migrationsDir C:\cel-task-tracker\pb_migrations --publicDir C:\cel-task-tracker\pb_public --hooksWatch=false
   ```

   Why: the restored data carries the live SMTP settings and Application URL. With no hooks loaded, the digest and escalation cron jobs do not exist in the scratch instance, so it cannot email real users.
4. Immediately after it starts, open `http://127.0.0.1:8091/_/`, sign in as `restore@test.local`, go to Settings > Mail settings and turn SMTP off (belt and braces). Do not use "Send test email".
5. Open `http://127.0.0.1:8091/`, log in with a real user, and confirm tasks, comments and an attachment are present and the latest data matches the backup date. (Hooks are not loaded, so server-side rules and notifications are not exercised; this test proves the data restores and opens.)
6. Stop it (Ctrl+C), delete the scratch folder, and record the result in the table below.

Restore test results (IT to fill in; monthly):

| Date | Backup zip used | Done by | Tasks/attachments present? | Result (pass/fail) | Notes |
|------|-----------------|---------|----------------------------|--------------------|-------|
|      |                 |         |                            |                    |       |

To restore for real: stop the service, rename `C:\cel-task-tracker\pb_data` to `pb_data.old-<date>` (never delete it), create a new empty `C:\cel-task-tracker\pb_data`, unzip the chosen backup into it (`data.db` must sit directly in `pb_data`), then start the service and check `/api/health`.

## 6. Certificates, domain and upgrades

- Certificate (3A): Cloudflare issues and renews the certificate for `tracker.<app domain>` automatically; nothing is installed on the server. The named IT contact (item 6 in section 0) keeps the domain registration on auto-renew and watches the Cloudflare account's email.
- Certificate (3B fallback): with Caddy and a public domain, renewal is automatic; with a supplied or IIS certificate, the named IT contact renews it before expiry (item 6 in section 0).
- cloudflared upgrade: Cloudflare supports only recent `cloudflared` releases, so upgrade it at least every quarter and whenever Cloudflare announces a security fix. Download the new `cloudflared-windows-amd64.exe`, verify its SHA-256 as in 3A step 1, stop the tunnel service (`cel-task-tracker-tunnel.exe stop`), replace `C:\cel-task-tracker\cloudflared\cloudflared.exe`, start the service, and repeat the 3A checks. Users are cut off for the minute this takes.
- Upgrade: take a manual backup, stop the service, replace `pocketbase.exe`, `pb_hooks`, `pb_migrations` and `pb_public` from the new release (never touch `pb_data`), start the service. Migrations apply automatically at start.

## 7. Pilot checklist (for people, not code)

Setup
- [ ] Section 0 items answered; tunnel Healthy in the Cloudflare dashboard and the 3A checks passed (health 200 from mobile data, admin paths 403 through the public URL, admin panel opens on the server); Application URL set; SMTP test email received.
- [ ] Maintenance and projects users created (bulk task import is out of scope), each with a working login on phone and PC at `https://tracker.<app domain>`, from Kharagpur, Delhi and mobile data; PWA installed from the public URL on a few phones (Android and iOS).
- [ ] Live tasks entered by hand for the pilot teams.
- [ ] Day 1: first 09:00 IST digest received and checked.
- [ ] First nightly backup present locally and on the share.

Run
- [ ] Two weekly reviews held in the app (Monday review after the weekly snapshot).
- [ ] Monthly restore test done once during the pilot and recorded above.

Week-1 baseline (record at the end of week 1; these are the spec section 14 measures)

| Measure | Week-1 baseline | How to read it |
|---------|-----------------|----------------|
| Update compliance | | share of active tasks with an owner update in the week |
| Overdue % | | overdue tasks as a share of open tasks |
| Kept % | | share of next-action dates kept (not slipped) |
| Tasks opened / closed | | counts for the week |
| Review duration | | minutes the weekly review took |

Take the figures from the team dashboard and weekly snapshots; compare weeks 2 and later against this baseline.

## 8. Release notes

Newest first. Each entry says what IT has to do; product changes are listed for the record only.

### 2026-12-21: hosting change (documentation and configuration only)

The app is the same as in the 2026-12-18 release; no application code, migrations or settings in the database changed.

What IT does:
- Install on the Delhi server VM and publish through Cloudflare Tunnel as in section 3A: cloudflared (hash-checked), the tunnel and its DNS record, `deploy\cloudflared\config.yml`, the new WinSW service `deploy\winsw\cel-task-tracker-tunnel.xml`, and the Cloudflare dashboard settings (HTTPS and HSTS, WAF rule, cache rule).
- Allow the server's outbound access to Cloudflare (item 3 in section 0). No inbound ports.
- Section 4 step 4: set the trusted IP proxy header to `CF-Connecting-IP`.
- Open the admin panel only on the server (`http://127.0.0.1:8090/_/` over remote desktop); it is blocked through the public URL.
- Caddy/IIS (section 3B) is not installed unless IT security rejects Cloudflare.
- Section 0 is rewritten for this route: answer the new items there.

### 2026-12-18 (`cel-task-tracker-2026-12-18.zip`, replaces 2026-12-17)

What IT does: a normal upgrade as in section 6 (manual backup, stop the service, replace `pocketbase.exe`, `pb_hooks`, `pb_migrations` and `pb_public`, start the service). No database migrations, no new settings, no Caddy/IIS, WinSW or backup changes.

After the upgrade: `/api/health` returns 200, and a user can sign in. Because `pb_public` changed, phones with the PWA installed pick up the new version the next time the app is opened (close and reopen it if a user does not see the change).

Changes in this release:
- Review meeting: the chair (Admin or HOD) can create and assign a new task during an open review ("+ New task"). The source is set to Review meeting and the chair is the assigner. The task appears in the meeting minutes and in the owner's review summary email sent when the review is closed.
- Admin can create and assign tasks to any active user in any department, including Manpower tasks (already the case; now covered by a test).
