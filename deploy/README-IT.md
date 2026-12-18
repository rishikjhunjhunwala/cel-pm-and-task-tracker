# CEL Task Tracker: IT runbook

Audience: CEL IT. Server software is one PocketBase executable (v0.40.6) that also serves the web app (PWA) from `pb_public`. Everything below is installed under `C:\cel-task-tracker`.

## 0. Items to confirm with IT (open, not decided)

These are open with IT. Nothing in this runbook assumes an answer; fill in the right-hand column and tell the project owner.

| # | Item | Answer (IT to fill in) |
|---|------|------------------------|
| 1 | Server OS and version (steps below are written for Windows Server) | |
| 2 | IT security approval for access over plant Wi-Fi and mobile data | |
| 3 | Subdomain (`tasks.<company domain>`) and certificate route: Caddy (automatic or supplied certificate) or IIS reverse proxy | |
| 4 | SMTP account on the CEL mail server (host, port, TLS, user, sender address) | |
| 5 | Named IT contact for server, backups and certificate renewal | |
| 6 | Password and session policy (minimum length, lockout, session lifetime) | |
| 7 | Office network range (CIDR) allowed to open the admin panel | |
| 8 | Backup share path (`\\<share>\cel-task-tracker`) and the account the scheduled task runs as | |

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

The service id is `cel-task-tracker`, startup is Automatic, it restarts after a failure (10, 30, then 60 seconds), and logs in `C:\cel-task-tracker\logs` roll over by size. PocketBase listens on `127.0.0.1:8090` only; users reach it through the reverse proxy.

Check: `http://127.0.0.1:8090/api/health` on the server returns 200.

## 3. HTTPS reverse proxy (mandatory)

HTTPS is required (the PWA and logins must not run over plain HTTP).

**Caddy** (`deploy\caddy\Caddyfile`): replace `tasks.<company domain>` with the real subdomain and `<office CIDR>` with the office network range, then run Caddy as a service with that file. It proxies to `127.0.0.1:8090`, sends an HSTS header, and returns 403 from anywhere outside the office range for the admin panel (`/_/*`) and the superuser API behind it: superuser sign-in (`/api/collections/_superusers/*` and `/api/collections/pbc_3142635823/*`, the same collection by id), backups (`/api/backups*`), settings (`/api/settings*`) and logs (`/api/logs*`). Open ports 80 and 443 on the server firewall as the security approval allows; do not open 8090.

**IIS alternative**: if IT prefers IIS, use IIS with URL Rewrite and Application Request Routing to reverse-proxy the site to `http://127.0.0.1:8090`, bind the certificate in IIS, and add the same rules (block `/_/*`, `/api/collections/_superusers`, `/api/collections/_superusers/*`, `/api/collections/pbc_3142635823`, `/api/collections/pbc_3142635823/*`, `/api/backups*`, `/api/settings*` and `/api/logs*` outside the office range, HSTS). PocketBase accepts the collection id as well as the name in `/api/collections/{nameOrId}/...`, so the superuser collection must be blocked under both forms. No IIS configuration is shipped.

Check: `https://tasks.<company domain>/api/health` returns 200 from a phone on mobile data (only once item 2 in section 0 is approved), and `https://tasks.<company domain>/_/` and `https://tasks.<company domain>/api/collections/_superusers/auth-with-password` are 403 from outside the office range.

## 4. Application settings (superuser panel, `https://<host>/_/` from the office network)

1. Settings > Application: set **Application URL** to `https://tasks.<company domain>` (used for the links in emails).
2. Settings > Mail settings: set the sender and the SMTP server details from item 4 in section 0, then use "Send test email".
3. Apply the password and session policy from item 6 in section 0 (login lockout, session length).
4. Settings > Application > **Rate limiting**: turn it on and keep PocketBase's built-in rules (they include stricter limits for the sign-in endpoints). Why: the app is reachable from the internet so people can use it on mobile data; the app locks an account after 5 wrong passwords, but without rate limits anyone could still hammer the sign-in and API endpoints (guessing usernames, locking out staff on purpose, or simply loading the server). Rate limiting slows that down per IP address. If many users share one office IP (NAT) and see "Too many requests", raise the general limit rather than turning it off.
5. Create the app users (import or by hand; see Pilot below).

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

## 6. Certificate renewal and upgrades

- Certificate: with Caddy and a public domain, renewal is automatic; with a supplied or IIS certificate, the named IT contact renews it before expiry (item 5 in section 0).
- Upgrade: take a manual backup, stop the service, replace `pocketbase.exe`, `pb_hooks`, `pb_migrations` and `pb_public` from the new release (never touch `pb_data`), start the service. Migrations apply automatically at start.

## 7. Pilot checklist (for people, not code)

Setup
- [ ] Section 0 items answered; HTTPS and the Application URL working; SMTP test email received.
- [ ] Maintenance and projects users created (bulk task import is out of scope), each with a working login on phone and PC; PWA installed on a few phones (Android and iOS).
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

### 2026-12-18 (`cel-task-tracker-2026-12-18.zip`, replaces 2026-12-17)

What IT does: a normal upgrade as in section 6 (manual backup, stop the service, replace `pocketbase.exe`, `pb_hooks`, `pb_migrations` and `pb_public`, start the service). No database migrations, no new settings, no Caddy/IIS, WinSW or backup changes.

After the upgrade: `/api/health` returns 200, and a user can sign in. Because `pb_public` changed, phones with the PWA installed pick up the new version the next time the app is opened (close and reopen it if a user does not see the change).

Changes in this release:
- Review meeting: the chair (Admin or HOD) can create and assign a new task during an open review ("+ New task"). The source is set to Review meeting and the chair is the assigner. The task appears in the meeting minutes and in the owner's review summary email sent when the review is closed.
- Admin can create and assign tasks to any active user in any department, including Manpower tasks (already the case; now covered by a test).
