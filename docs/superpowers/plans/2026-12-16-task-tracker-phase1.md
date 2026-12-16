# CEL Task Tracker – Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Phase 1 Maintenance & Projects task tracker described in the Rev 1 scope: a PWA for phone and PC, backed by PocketBase, on a CEL Windows server.

**Architecture:**
- **Server:** one PocketBase executable holds the data, logins, files and email.
- **Business rules:** all of them (dates, windows, sort order, overdue, notifications, user import) live in plain CommonJS files under `server/pb_hooks/lib/`.
  - The same files are loaded by the PocketBase hooks, the React web app and the Vitest tests, so each rule is written once.
- **Writes:** clients never write to tasks directly. Every change goes through custom `/api/tt/...` endpoints, which validate it against the rules and write a history event.

**Tech Stack:**
- Server: PocketBase (latest 0.x at start; pin the version in `server/PB_VERSION`), with JS hooks (goja runtime, so ES2015 CommonJS only, no `async` and no npm packages).
- Web app: Node 20+, Vite, React 18, TypeScript, react-router, the `pocketbase` JS SDK, `vite-plugin-pwa`, Chart.js, SheetJS (`xlsx`).
- Tests: Vitest with @testing-library/react, and Playwright for the end-to-end smoke tests.
- Hosting: Caddy for HTTPS, WinSW to run as a Windows service.

**Spec:** `docs/Task Tracker Scope - Rev 1.docx` (section and rule numbers below refer to it). Mockups: `docs/CEL task tracker screens - PC.html`, `docs/CEL task tracker screens - Phone.html`. These are illustrations only; the scope wins wherever they differ.

## Global Constraints

- All day counts are calendar days, with no adjustment for Sundays or holidays. "Today" is the date in Asia/Kolkata (IST), on the server and in the browser.
- Dates are shown as `DD-MMM-YYYY` (e.g. `16-Dec-2026`). Days overdue are shown as `+n`, days remaining as `−n` (U+2212).
- English only.
- Primary colour is CEL green `#0A5F02`. Red = overdue, amber = due soon or date changed, green = agreed in review. Colour is always paired with a text label or icon.
- Priority windows: P1 = 2 days, P2 = 5 days, P3 = 9 days. E3 fires after 2× the window: 4 / 10 / 18 days.
- At assignment, the target date is at most 14 days after the assignment date (Rule 8.3).
- A target change can move the target to at most 14 days after the later of the current target and the change date (Rule 8.4). Only the task's assigner can change it.
- Overdue always counts from the **original** target date (Sections 5.2, 10, 12.3, Rule 8.15).
- The top 5 ranked open tasks per owner are Active (Rule 8.8). Load warning above 10 open tasks; commitment target 80%. Both are editable in Settings.
- Daily digest at 09:00 IST. R1 and R1a go out on Mondays.
- Tasks and users are never deleted (Rules 8.13, 3.1).
- Each task has one owner, which may be empty (Unassigned) only after the owner is deactivated (Rule 8.12).
- Accounts:
  - Temporary password valid for 72 hours.
  - New password: minimum 8 characters and not the temporary one.
  - Lockout after 5 wrong passwords in a row.
  - Session lasts 30 days.
- Manpower tasks are visible only to Admin and to users with manpower access.
- The app needs HTTPS. 40–60 named users.

## Decisions this plan makes (confirm before starting)

1. **Vague-update check (Rule 8.5):**
   - Reject text shorter than 15 characters.
   - Reject text that, once the phrases "in progress", "pending", "will check", "under process", "wip", "ongoing" and "done" are taken out, has fewer than 3 words left.
2. **Waiting and Done-pending tasks always sort into review group 5,** even if overdue. This follows the table in section 12.3 literally.
3. **F2 and F3 fire once,** on the day each threshold is crossed. They don't repeat daily; R1a lists these tasks every Monday anyway.
4. **E1, E3 and E4 fire once per task.** E3 can fire again after a new update resets the stall.
5. **Dropping a task:** only the assigner or Admin can drop it, and a reason is required.
6. **Meeting minutes PDF** comes from the browser's print dialog using a print stylesheet. The Excel export uses SheetJS.
7. **Backups:**
   - PocketBase's built-in backup runs nightly at 01:00 IST and makes a consistent zip.
   - A Windows scheduled task copies the zips to a second drive or network share and keeps 30 days.
   - Copying the live `pb_data` folder directly can corrupt SQLite, so the plan doesn't do that.
8. **Install folder on the server is `C:\cel-task-tracker`.** It should not sit under the current Mac folder name, which ends in a space.

---

## File structure

```
task Tracker/
  package.json                   # root: vitest + playwright scripts; workspaces: web
  vitest.config.ts
  server/
    PB_VERSION
    pb_migrations/               # 1_collections.js, 2_seed.js (JS migrations)
    pb_hooks/
      lib/                       # SHARED pure rules (CommonJS, no I/O)
        dates.js                 # IST today, add/diff days, DD-MMM-YYYY
        rules.js                 # validation: new task, update, target change, transitions
        sorting.js               # review groups, sort, ranking, active
        metrics.js               # overdue, buckets, update status, commitment %
        notify.js                # computeNotifications, buildDigest
        importUsers.js           # row checks for user import
        texts.js                 # email subject/body builders
      tasks.pb.js                # /api/tt/tasks/* endpoints
      reviews.pb.js              # /api/tt/reviews/* endpoints
      users.pb.js                # import, reset, unlock, deactivate, first sign-in, lockout hooks
      cron.pb.js                 # digest, escalations, weekly snapshot, rank refresh
      dashboard.pb.js            # GET /api/tt/dashboard
  web/
    src/
      lib/pb.ts, lib/api.ts, lib/format.ts, lib/auth.tsx
      components/                # AppShell, TaskCard, TaskTable, StateBadge, SourceTag, DatePickerWindow, ...
      screens/                   # Login, FirstSignIn, MyTasks, AssignedByMe, UpdateTask, NewTask,
                                 # TaskDetail, ReviewMeeting, Dashboard, Minutes, Settings, ImportUsers
  tests/
    unit/                        # vitest for server/pb_hooks/lib/*
    api/                         # vitest against a throwaway PocketBase (spawned per run)
    e2e/                         # playwright smoke tests
  deploy/
    caddy/Caddyfile, winsw/cel-task-tracker.xml, backup/copy-backups.ps1, README-IT.md
```

Shared-lib rule: every file in `server/pb_hooks/lib/` is `module.exports = {...}`, has no `require` of npm modules, and takes "today" as a `'YYYY-MM-DD'` string argument. It never reads the clock. Hooks load it with `require(__hooks + '/lib/rules.js')`; the web app imports it through a Vite alias `@rules → ../server/pb_hooks/lib`.

---

### Task 1: Repository, PocketBase and test harness

**Files:**
- Create: `package.json`, `vitest.config.ts`, `.gitignore` (ignores `server/pb_data/`, `server/pocketbase*`, `node_modules/`), `server/PB_VERSION`, `scripts/get-pocketbase.mjs`, `tests/api/harness.ts`, `tests/api/smoke.test.ts`

**Interfaces:**
- Produces:
  - `startPb(): Promise<{url: string, admin: PocketBase, stop(): Promise<void>}>`: spawns `server/pocketbase serve --dir <tmp> --http 127.0.0.1:<free port> --hooksDir server/pb_hooks --migrationsDir server/pb_migrations`, creates a superuser, and resolves once `/api/health` returns 200.
  - `npm run pb:dev`: runs it locally with persistent `server/pb_data`.

- [ ] **Step 1:** `git init`, add `.gitignore`, and commit `docs/` as it is.
- [ ] **Step 2:** Write `scripts/get-pocketbase.mjs`. It downloads the release named in `PB_VERSION` for the current OS/arch into `server/`. Run it: `node scripts/get-pocketbase.mjs`. Expected: `server/pocketbase --version` prints the pinned version.
- [ ] **Step 3:** Write the test `tests/api/smoke.test.ts › health responds`: `startPb()`, `fetch(url+'/api/health')`, expect status 200.
- [ ] **Step 4:** Run `npx vitest run tests/api/smoke.test.ts`. Expected: FAIL (no harness). Implement `harness.ts`, re-run, expected: PASS.
- [ ] **Step 5:** Commit `chore: repo, pocketbase pin, test harness`.

### Task 2: Shared date helpers

**Files:** Create `server/pb_hooks/lib/dates.js`; Test `tests/unit/dates.test.js`

**Interfaces:**
- Produces:
  - `todayIST(nowMs: number) -> 'YYYY-MM-DD'`
  - `addDays(d: string, n: number) -> string`
  - `diffDays(a: string, b: string) -> number` (a − b)
  - `maxDate(a, b) -> string`
  - `fmt(d: string) -> 'DD-MMM-YYYY'`
  - `fmtShort(d) -> 'DD-MMM'`
  - `signedDays(n: number) -> '+4' | '−3' | '0'`
  - `isMonday(d) -> boolean`

- [ ] **Step 1: Failing tests:**
  - `todayIST(Date.UTC(2026,11,16,18,45))` is `'2026-12-17'` (00:15 IST).
  - `todayIST(Date.UTC(2026,11,16,18,15))` is `'2026-12-16'`.
  - `addDays('2026-12-30',3)` is `'2027-01-02'`.
  - `diffDays('2026-12-16','2026-12-12')` is `4`.
  - `fmt('2026-12-05')` is `'05-Dec-2026'`.
  - `signedDays(-3)` is `'−3'`.
  - `isMonday('2026-12-21')` is `true`.
- [ ] **Step 2:** Run `npx vitest run tests/unit/dates.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement with integer UTC-midnight arithmetic. IST is UTC+5:30 with no DST, so add 19 800 000 ms before taking the UTC date. Don't use `Intl`, which isn't reliable in goja.
- [ ] **Step 4:** Re-run. Expected: PASS. Commit `feat: shared IST date helpers`.

### Task 3: Collections, access rules and seed data

**Files:**
- Create: `server/pb_migrations/1_collections.js`, `server/pb_migrations/2_seed.js`
- Test: `tests/api/access.test.ts`

**Collections** (field: type; `*` = required):
- `departments`: name*, shared_visibility bool. Seed: Maintenance (true), Projects (true), HR, Purchase, Stores, Production, Quality (false).
- `users` (auth, extend the built-in collection):
  - Identity: name*, username* unique, emp_code* unique.
  - Role: department* → departments, role* select `user|hod|admin`, manpower_access bool, active bool (default true).
  - Sign-in state: must_change_password bool, temp_password_expires date, failed_logins number, locked bool, details_confirmed bool, welcome_seen bool.
  - Token duration: 30 days.
- `categories`: name*, kind select `type|project`, restricted bool, active bool, sort number.
  - Seed in this order: Breakdown / RCA, Corrective action, Improvement, Procurement & spares, Reporting & data, Manpower (restricted), Compliance & statutory.
- `areas`: name*, sort. Seed: Line 1, Line 2, Line 3, Line 4, Cast house, Finishing, Tool room, Utilities, General.
- `tasks`:
  - Identity: code* unique (`T-0001`), title*, category*, area*, tags json.
  - People: owner → users (nullable), owner_department → departments (denormalised), support → users (multi), assigner* → users.
  - Assignment: source* select `review|breakdown|pm_finding|audit|management|self`, priority* select `P1|P2|P3`, done_means*.
  - Targets: original_target* date, current_target* date, target_changes number.
  - Status: status* select `open|in_progress|waiting|done|closed|dropped`, status_since date, waiting_on text.
  - Latest update: latest_update text, latest_update_at date, latest_update_source select `owner|review`.
  - Next action: next_action text, next_action_date date, next_action_source select `owner|review`.
  - Ranking: last_updated date, rank number, rank_override number.
  - Closure: verified_by → users, closed_at date, drop_reason text.
- `task_events`:
  - task*, actor → users, created.
  - type* select `created|update|commitment|target_change|status|reassign|review_remark|assigner_remark|reminder_sent`.
  - source* select `owner|assigner|review|system`, review → reviews, data json.
- `next_actions`: task*, owner*, text*, due* date, source select `owner|review`, outcome select `pending|kept|not_kept`, marked_on date.
- `attachments`: task*, file* (max 5 MB, jpg/png/pdf/xlsx/docx), uploaded_by*.
- `reviews`: chair*, preset_name, filters json, present json (user ids), started*, closed date, summary json.
- `review_presets`: name*, owner → users, filters json.
- `settings` (single record, seeded):
  - windows json `{"P1":2,"P2":5,"P3":9}`, escalate_multiplier 2, max_days 14, active_count 5.
  - load_warning 10, commitment_target 80, digest_hour_ist 9.
  - e1_days json `{"P1":2,"P2":7,"P3":7}`, e4_days 15, f2_days 3, f3_days 7.
- `notification_log`: key* unique, user, code, task, sent date.
- `weekly_snapshots`: week* unique (`2026-W51`), data json.

**API rules** (list/view on `tasks`; `next_actions`, `attachments` and `task_events` use the same rule through their `task.` relation). Create, update and delete on these collections are `null` (superuser only), so all writes go through the endpoints:

```
@request.auth.id != "" && @request.auth.active = true && (
  (category.restricted = false || @request.auth.manpower_access = true || @request.auth.role = "admin") && (
    @request.auth.role = "admin" || owner = @request.auth.id || assigner = @request.auth.id ||
    support.id ?= @request.auth.id ||
    (@request.auth.role = "hod" && owner_department = @request.auth.department) ||
    (@request.auth.department.shared_visibility = true && owner_department.shared_visibility = true)))
```

`users` list rule: authenticated and active (needed for the owner pickers). Settings, presets and departments: everyone can view; only admin can update.

- [ ] **Step 1: Failing tests in `access.test.ts`.** Seed users: admin, maint user A, maint user B, HOD of Purchase, purchase user P, HR user H (manpower), stores user S.
  - `A sees B's maintenance task` → true.
  - `P sees maintenance task only if assigner/owner/support` → false, then true after P is added as support.
  - `Purchase HOD sees tasks owned by P` → true.
  - `S cannot see a Manpower task even as assigner unless manpower_access` → false.
  - `H sees Manpower task` → true.
  - `non-admin PATCH /api/collections/tasks/records/:id` → 403/404.
  - `DELETE any task as admin via API` → 403 (deleteRule null for everyone except superuser).
- [ ] **Step 2:** Run `npx vitest run tests/api/access.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Write both migrations. Run `npm run pb:dev`, then open `/_/` and check the collections exist.
- [ ] **Step 4:** Re-run the tests. Expected: PASS. Commit `feat: collections, visibility rules, seed`.

### Task 4: Rules – new task, update, target change, status transitions

**Files:** Create `server/pb_hooks/lib/rules.js`; Test `tests/unit/rules.test.js`

**Interfaces:**
- Consumes: `dates.js`, plus `settings` shaped as in Task 3.
- Produces (each returns `{ok: boolean, errors: {field: string, msg: string}[]}` unless noted):
  - `validateNewTask(input, today, settings)`. `input` = `{title, category, area, owner, support, source, priority, target, doneMeans, tags}`.
  - `isVague(text: string) -> boolean`
  - `nextActionCap(task, today, settings) -> string`. `task` uses the collection's field names.
  - `needsCommitmentMark(task, openNextAction, today) -> boolean`
  - `validateUpdate(task, openNextAction, input, today, settings)`. `input` = `{commitment: 'kept'|'not_kept'|null, latestUpdate, nextAction, nextActionDate, status, waitingOn, attachmentCount}`.
  - `targetChangeCap(task, today, settings) -> string`
  - `validateTargetChange(task, actorId, newTarget, remark, today, settings)`. Returns `{ok, errors, pushDays, changeNo}`.
  - `canTransition(task, actor, to) -> {ok, errors}`. `actor` = `{id, role}`.
  - `isTargetPassed(task, today) -> boolean`: status is open, in_progress or waiting, and today > current_target.

- [ ] **Step 1: Failing tests**, one per line.

  validateNewTask:
  - Target `assigned+14` is ok; `+15` gives error on `target` "Max 14 days: by 30-Dec-2026" (today 16-Dec).
  - Target before today is an error.
  - Missing done_means is an error.

  isVague:
  - `'in progress'` → true.
  - `'Pending.'` → true.
  - `'Will check tomorrow'` → true.
  - `'Seal collected; scoring on rod'` → false.
  - `'ok done'` → true (under 15 characters).

  nextActionCap:
  - P1, today 16-Dec, current_target 30-Dec → `'2026-12-18'`.
  - P2, current_target 17-Dec → `'2026-12-17'`.
  - Target passed: current_target 10-Dec, P2 → `'2026-12-21'` (Rule 8.15).

  validateUpdate:
  - Next action date beyond the cap → error on `nextActionDate`.
  - Open next action due 15-Dec, today 16-Dec, commitment null → error on `commitment`.
  - Status `waiting` without waitingOn → error.
  - Status `done` with attachmentCount 0 → error on `evidence`.
  - Vague latestUpdate → error with message `Updates like “in progress”, “pending” or “will check” are not accepted. Say what was done.`

  targetChangeCap:
  - current_target 30-Dec, today 16-Dec → `'2027-01-13'`.
  - current_target 10-Dec, today 16-Dec → `'2026-12-30'`.

  validateTargetChange:
  - Actor not the assigner (even admin or HOD) → error "Only the assigner can change the target date".
  - Empty remark → error.
  - newTarget before today → error.
  - Ok case returns `pushDays: 7, changeNo: 2` when moving 23-Dec → 30-Dec with target_changes 1.

  canTransition:
  - Owner open→in_progress ok.
  - Owner →done ok (the evidence check lives in validateUpdate).
  - Assigner done→closed ok; owner done→closed error.
  - Admin done→in_progress ok.
  - Owner →dropped error; assigner →dropped ok.
  - Closed→anything error.
- [ ] **Step 2:** Run `npx vitest run tests/unit/rules.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement `rules.js` against those signatures. Caps come from `settings.windows` and `settings.max_days`; nothing is hard-coded.
- [ ] **Step 4:** Re-run. Expected: PASS. Commit `feat: task validation and transition rules`.

### Task 5: Metrics, review sort and ranking

**Files:** Create `server/pb_hooks/lib/metrics.js`, `server/pb_hooks/lib/sorting.js`; Test `tests/unit/metrics.test.js`, `tests/unit/sorting.test.js`

**Interfaces:**
- Produces:
  - `daysOverdue(task, today) -> number`: 0 when closed, dropped or not past original_target.
  - `overdueBucket(days) -> 'on_time'|'1-7'|'8-15'|'16-30'|'>30'`
  - `updateStatus(task, today, settings) -> 'on_time'|'due'|'late'`:
    - late: today > next_action_date, or today − last_updated > window.
    - due: today == next_action_date, or today − last_updated == window.
  - `commitmentKept(nextActions, fromDate, toDate) -> {due: number, kept: number, pct: number|null}`: counts next actions whose `due` falls in the period; kept = outcome kept.
  - `reviewGroup(task, today, settings) -> 1|2|3|4|5`
  - `compareForReview(a, b, today, settings) -> number`
  - `rankOwnerTasks(tasks, today, settings) -> {id, rank, active}[]`: open tasks only. rank_override values come first in override order. Active = rank ≤ settings.active_count.

- [ ] **Step 1: Failing tests:**
  - Seal kit (original 12-Dec, current 22-Dec, today 16-Dec) → daysOverdue 4, bucket `'1-7'`, reviewGroup 1.
  - RCA task P1 with next_action_date 15-Dec, today 16-Dec → updateStatus `'late'`, reviewGroup 2.
  - EOT crane, current target 24-Dec → group 4 (8 days out). Same task at 23-Dec → group 3.
  - Waiting task with original target passed → group 5 (Decision 2).
  - Sort: within group 1, P1 before P2; same priority → more days overdue first. Group 2 → longest since last_updated first. Groups 3 and 4 → nearest current_target first. Group 5 → longest status_since first.
  - rankOwnerTasks over 7 tasks → exactly 5 active. A rank_override of 1 on the 7th puts it first and pushes the 6th-sorted task out of Active.
  - commitmentKept over 6 next actions, 5 kept → `{due:6, kept:5, pct:83}` (rounded down).
  - Unassigned task (owner null) is excluded by `rankOwnerTasks` and still sorted by `compareForReview`.
- [ ] **Step 2:** Run `npx vitest run tests/unit/metrics.test.js tests/unit/sorting.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Re-run. Expected: PASS. Commit `feat: overdue metrics, review sort, ranking`.

### Task 6: Task endpoints

**Files:** Create `server/pb_hooks/tasks.pb.js`; Test `tests/api/tasks.test.ts`

**Interfaces:**
- Consumes: rules, metrics, sorting.
- Produces, all `POST` with JSON; each returns the updated task and writes `task_events` in the same DB transaction:
  - `/api/tt/tasks` → create. Assigns `code`, sets original = current target, writes event `created`, recomputes the owner's ranks. The response includes `loadWarning: {open, active, overdue}` when the owner already has more than `settings.load_warning` open tasks.
  - `/api/tt/tasks/{id}/update` → owner or support (Rev 1 §3). Only the owner may set status `done` (§6). Marks the open next action kept or not_kept, inserts the new `next_actions` row, and sets latest_update, next_action, last_updated, status and, when the status changes, status_since. Event `update` (+ `commitment`).
  - `/api/tt/tasks/{id}/target` `{newTarget, remark, reviewId?}` → assigner only. Increments target_changes. Event `target_change` with `data {old, new, pushDays, changeNo, remark}`; source `review` when reviewId is given, else `assigner`.
  - `/api/tt/tasks/{id}/remark` `{remark}` → assigner, event `assigner_remark` (Rule 8.15 review without a date change is just a remark plus a drop or target call).
  - `/api/tt/tasks/{id}/close`, `/send-back` → assigner or admin.
  - `/api/tt/tasks/{id}/drop` `{reason}` → assigner or admin.
  - `/api/tt/tasks/{id}/reassign` `{ownerId, reason}` → assigner or admin. Sets owner and owner_department, event `reassign`.
  - `/api/tt/tasks/{id}/remind` → assigner. Queues a one-off reminder email, event `reminder_sent`.
  - `GET /api/tt/tasks/{id}/history` → events plus next actions, newest first, with the same visibility rule as Task 3.
  - Attachments upload straight to the `attachments` collection. Its createRule: auth user is the task's owner or a support person.

- [ ] **Step 1: Failing tests:**
  - Create with target `+15` → 400 with field error.
  - Create for an owner with 11 open → 200 with loadWarning.open 11.
  - Owner update with a vague text → 400.
  - Owner update without marking the due commitment → 400. With `kept` → next_actions row has outcome kept.
  - Support person posting an update → 200. Support person setting status `done` → 403.
  - Every status change sets `status_since` to today.
  - Owner posting `/target` → 403. Admin (not assigner) posting `/target` → 403. Assigner `/target` +7 days → event data `{pushDays:7, changeNo:1}`.
  - **Stale cap:** the assigner moves the target earlier, then the owner submits a nextActionDate valid against the old target → 400. The server re-reads the task inside the transaction.
  - Owner `/close` → 403. Assigner closes a done task → status closed, verified_by set.
  - Done without an attachment → 400.
- [ ] **Step 2:** Run `npx vitest run tests/api/tasks.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement with `routerAdd` and `$app.runInTransaction`. Load the record inside the transaction before validating.
- [ ] **Step 4:** Re-run. Expected: PASS. Commit `feat: task endpoints with history`.

### Task 7: Accounts – lockout, temp password, first sign-in, leavers, import

**Files:**
- Create: `server/pb_hooks/users.pb.js`, `server/pb_hooks/lib/importUsers.js`
- Test: `tests/unit/importUsers.test.js`, `tests/api/users.test.ts`

**Interfaces:**
- Produces:
  - `checkImportRows(rows, existing: {empCodes:Set, usernames:Set, emails:Set}, departments: string[]) -> {row, status:'ready'|'error'|'duplicate'|'exists', msg}[]`
  - `POST /api/tt/users/import {rows, mode:'ready_only'|'all_or_nothing', sendWelcome}` → `{created:[{id, username, tempPassword}], skipped}`. Admin only.
  - `POST /api/tt/users/{id}/reset-password` → new temp password, 72h expiry, unlocks the account.
  - `/unlock`, `/deactivate`. Deactivate implements Rule 8.12:
    - The user's open owned tasks get owner = null, with event `reassign` (reason "Owner deactivated").
    - The user's open assigned tasks get assigner = first admin, with event `reassign`.
  - `POST /api/tt/me/password {newPassword}`, `POST /api/tt/me/confirm-details {ok:boolean, note?}` (when ok is false, emails the admin), `POST /api/tt/me/welcome-seen`.
  - Auth hook (`onRecordAuthWithPasswordRequest`):
    - Rejects when locked or inactive.
    - Rejects an expired temp password with "Temporary password expired. Contact the admin."
    - Increments failed_logins on failure and locks at 5; resets the count on success.

- [ ] **Step 1: Failing unit tests (`checkImportRows`):**
  - Row missing email → error "email missing".
  - Department "Purchse" → error "unknown department".
  - Same emp_code twice in the file → second row duplicate "Duplicate of row 2".
  - Emp code already in the DB → `exists` (skipped, never overwritten).
  - Role "Manager" → error.
  - Manpower "y" → accepted as true.
- [ ] **Step 2: Failing API tests:**
  - 5 wrong passwords → the 6th attempt with the correct password is refused with "locked".
  - Temp password used after 72h (expiry set in the past) → refused.
  - `/me/password` with the temp password itself or 7 characters → 400.
  - A `must_change_password` user calling `GET /api/collections/tasks/records` → 403 until the password is set.
  - Import `all_or_nothing` with 1 error → creates 0. `ready_only` → creates the ready rows.
  - Deactivate the owner of 2 open tasks → both have owner null and appear in the assigner's view.
- [ ] **Step 3:** Run `npx vitest run tests/unit/importUsers.test.js tests/api/users.test.ts`. Expected: FAIL. Then implement. Temp passwords: 10 characters from an unambiguous alphabet (no 0/O/1/l).
- [ ] **Step 4:** Re-run. Expected: PASS. Commit `feat: accounts, lockout, first sign-in, import, leavers`.

### Task 8: Notifications engine

**Files:**
- Create: `server/pb_hooks/lib/notify.js`, `server/pb_hooks/lib/texts.js`, `server/pb_hooks/cron.pb.js`
- Test: `tests/unit/notify.test.js`, `tests/api/cron.test.ts`

**Interfaces:**
- Produces:
  - `computeNotifications({tasks, nextActions, events, users, settings, today, log:Set<string>}) -> {to: userId, code, taskId, key, immediate: boolean}[]`
  - `buildDigest(userId, items, tasks, today) -> {subject, text, html}`. Items are grouped: overdue, target passed, update due, Monday list. Each line has a link `https://<host>/t/<code>`.
  - Cron (times are UTC; IST = UTC+5:30):
    - `cronAdd('tt_digest','30 3 * * *')`: daily digest.
    - `cronAdd('tt_escalations','5 * * * *')`: hourly, immediate codes only.
    - `cronAdd('tt_weekly','0 1 * * 1')`: Monday 06:30 IST snapshot plus rank refresh.
  - `/api/tt/admin/run-digest?today=YYYY-MM-DD`: superuser only, for tests and manual reruns.

**Rule table** (key = `code|task|date-or-cycle`; a key in `log` never sends again):

| Code | Fires when (today) | To | Skip if |
|---|---|---|---|
| R1 | Monday | owner: all their open tasks, overdue first | — |
| R1a | Monday | assigner: their tasks that are overdue, target passed, update late, done pending, or unassigned | — |
| R2 | today = current_target − 2 | owner | owner null |
| R3 | today = current_target, status not done | owner | owner null |
| R4 | Active and updateStatus ≠ on_time | owner | owner null |
| R5 | review closed (sent by Task 10, not cron) | each owner discussed | — |
| R6 | a target_change event dated yesterday | owner | owner null |
| F1 | today = current_target + 1, open | owner + assigner | self-assigned (owner = assigner) |
| F2 | today − status_since = f2_days + 1, status done | assigner | self-assigned |
| F3 | waiting and today − status_since = f3_days + 1 | owner + assigner | self-assigned |
| E1 | daysOverdue > e1_days[priority] (once per task) | assigner + all admins | — |
| E3 | Active and today − last_updated ≥ 2× window (once per last_updated value) | assigner + admins | — |
| E4 | category Breakdown / RCA, open, today − created > e4_days (once) | admins | — |

Immediate codes: E1, E3, E4. All others go in the 09:00 digest. There is no E2 or E5.

- [ ] **Step 1: Failing unit tests**, one per table row, plus:
  - Self-assigned task past its target → F1 absent, R3 present the day before.
  - Owner null → no owner codes, R1a includes the task.
  - Same inputs with all keys already in `log` → empty list (no duplicates after a restart).
  - Two codes for the same user → one digest with both lines.
  - Digest subject `CEL Task Tracker · 3 items · 16-Dec-2026`.
- [ ] **Step 2:** Run `npx vitest run tests/unit/notify.test.js`. Expected: FAIL. Implement. Re-run. Expected: PASS.
- [ ] **Step 3: Failing API test (`cron.test.ts`).** Point SMTP at a local catcher (spawn `smtp-sink` from the `smtp-server` npm package in the test). `run-digest` for Monday 21-Dec sends 1 mail per user with items and writes `notification_log`. A second run sends 0.
- [ ] **Step 4:** Implement `cron.pb.js` (send through `$app.newMailClient()`), run `npx vitest run tests/api/cron.test.ts`, expected PASS. Commit `feat: reminders, follow-ups, escalations, digest`.

### Task 9: Web app shell, auth and first sign-in

**Files:**
- Create: `web/` (Vite React TS), `web/vite.config.ts` (PWA manifest: name "CEL Task Tracker", theme `#0A5F02`, display standalone, icons 192/512)
- Create: `web/src/lib/{pb.ts,api.ts,format.ts,auth.tsx}`, `web/src/components/AppShell.tsx`, `web/src/screens/{Login,FirstSignIn}.tsx`
- Test: `web/src/lib/format.test.ts`, `tests/e2e/first-signin.spec.ts`

**Interfaces:**
- Produces:
  - `api.post<T>(path, body) -> Promise<T>`: throws `ApiError{fields: Record<string,string>}`.
  - `useAuth() -> {user, signIn(u,p), signOut()}`
  - `<AppShell>`: left menu on PC (My work: My tasks, Assigned by me, New task; Manage: Review meeting, Team dashboard, Meeting minutes, Settings, shown to HOD/admin). Bottom bar on phone under 768px (My tasks, + New, Assigned by me, More › Sign out).
  - Routes: `/login`, `/welcome/1..3`, `/my`, `/assigned`, `/new`, `/t/:code`, `/t/:code/update`, `/review`, `/dashboard`, `/minutes`, `/settings`, `/settings/import`.

- [ ] **Step 1:** Failing test `format.test.ts`: `stateLabel` returns `'+4 days overdue'`, `'Due in 8 days'`, `'Target passed – assigner review'`, `'Update late'`, `'Waiting on HR'`.
- [ ] **Step 2:** Implement the screens:
  - Login copy: "CENTURY EXTRUSIONS LIMITED", "Maintenance Task Tracker", "Forgot password? Contact the admin."
  - First sign-in steps 1–3 as in Rev 1 §3.2. Step 3 shows the add-to-home-screen hint ("⋮ or Share › Add to Home Screen") only under 768px.
  - A router guard sends `must_change_password` users to `/welcome/1` and `details_confirmed=false` users to `/welcome/2`.
- [ ] **Step 3:** Failing e2e test `first-signin.spec.ts`: an imported user logs in with the temp password, is forced to `/welcome/1`, a 7-character password is rejected, a valid one is accepted, they confirm details and land on `/my`. Run `npx playwright test tests/e2e/first-signin.spec.ts`. Expected: FAIL, then PASS after implementation.
- [ ] **Step 4:** Commit `feat: web shell, login, first sign-in, PWA manifest`.

### Task 10: Owner and assigner screens

**Files:**
- Create: `web/src/screens/{MyTasks,AssignedByMe,UpdateTask,NewTask,TaskDetail}.tsx`, `web/src/components/{TaskCard,TaskTable,StateBadge,SourceTag,WindowDatePicker,AttachmentPicker}.tsx`
- Test: `web/src/screens/UpdateTask.test.tsx`, `web/src/screens/NewTask.test.tsx`, `tests/e2e/owner-update.spec.ts`

**Interfaces:**
- Consumes: Task 6 endpoints; `@rules` (`nextActionCap`, `needsCommitmentMark`, `isVague`, `validateNewTask`, `compareForReview`, `isTargetPassed`); `stateLabel` from `web/src/lib/format.ts` (Task 9).
- `AttachmentPicker`: compresses images on the client to a long edge of 1600 px, JPEG quality 0.8, before upload. Other files over 5 MB are refused with "File too large (max 5 MB)".

Screen requirements (Rev 1 §13.1):
- **My tasks:**
  - Chips: Overdue / Update due / Active / All, with counts.
  - Cards (phone) or table (PC) sorted with `compareForReview`.
  - Next action with its date, "AGREED IN REVIEW dd-MMM" tag when next_action_source is review, "changed ×n" when target_changes > 0.
  - PC side panel: commitment kept this week.
- **Search (My tasks and Assigned by me):** a search box that matches task code, title (so PR/PO numbers, Rule 8.10) and tags.
- **Assigned by me:**
  - Chips: To verify / Overdue / Target passed / Update late / Unassigned / All.
  - Actions: Close or Send back on done tasks; Send reminder on late ones; Change target date + remark on target passed; Give new owner on unassigned.
- **Update task:**
  - Step 1 Kept / Not kept, shown only when `needsCommitmentMark`.
  - Step 2 fields; the date picker has max = `nextActionCap`, with the hint "P1: within 2 days, by 18-Dec-2026".
  - Status In progress / Waiting / Done; Waiting on; evidence.
  - Collapsible "Done means" on phone, side panel on PC.
  - Vague-text error shown inline before submit.
- **New task:** all §5.1 fields (no Repeat). The target picker has max today+14. The load warning appears after the owner is picked ("S. Pal has 11 open tasks (5 active). You can still assign.").
- **Task detail:**
  - Header state, Done means, commitments kept, attachments.
  - History timeline with Owner / Assigner / Review tags. Target changes read "Target pushed +7 days (change 1): 23-Dec → 30-Dec · remark".
  - "Change target date" shown only when `user.id === task.assigner`.

- [ ] **Step 1: Failing component tests:**
  - UpdateTask: the date input `max` equals `nextActionCap` for P1 (`2026-12-18`).
  - Typing "pending" shows the vague-text message and disables Save.
  - **Failed save keeps input:** the API rejects with a network error → all fields keep their values and an error banner "Not saved – check connection and try again" shows.
  - NewTask: an owner with 11 open shows the load warning.
  - TaskDetail: as owner, there is no "Change target date" button; as assigner, it is present.
- [ ] **Step 2:** Run `npx vitest run web/src/screens`. Expected: FAIL. Implement. Re-run. Expected: PASS.
- [ ] **Step 3: Failing e2e test `owner-update.spec.ts`** at a 390×844 viewport: open My tasks, tap the RCA task, Update, mark Not kept, fill, Save. It returns to My tasks with the card no longer "Update late". The test times the flow and asserts under 60 s of scripted steps, as a guard on the step count.
- [ ] **Step 4:** Commit `feat: owner and assigner screens`.

### Task 11: Review meeting and minutes

**Files:**
- Create: `server/pb_hooks/reviews.pb.js`, `web/src/screens/{ReviewMeeting,Minutes}.tsx`
- Test: `tests/api/reviews.test.ts`, `tests/e2e/review.spec.ts`

**Interfaces:**
- Produces:
  - `POST /api/tt/reviews {filters, present, presetName}` → review (admin/HOD).
  - `POST /api/tt/reviews/{id}/entry {taskId, remark?, nextAction?, nextActionDate?, rankOverride?, priority?}`:
    - Writes events with source `review`.
    - Sets next_action_source = review on the task.
    - Validates nextActionDate with `nextActionCap`.
    - Priority and rank changes are admin/HOD only.
  - Target changes in review reuse `/api/tt/tasks/{id}/target` with `reviewId`, so the assigner-only check still applies.
  - `POST /api/tt/reviews/{id}/close`: stores `summary` (present, absent, filters, every event with this review id), sends R5 per owner discussed including absentees, and returns minutes.
  - Presets: CRUD on `review_presets` (admin/HOD).

Screen requirements (Rev 1 §12):
- Filters: departments, owners present (tick boxes), category, priority, assigner, include Waiting/Done. Preset save and load.
- Summary strip per present owner: open · overdue · update late · kept % (4-week).
- Mixed list sorted by `compareForReview`, or grouped by owner.
- Columns as in §12.4. "Change target date" appears only on rows where `task.assigner === chair`.
- Colour coding as in §12.5, each with a text tag:
  - review entries: green background, "Review dd-Mmm"
  - target changed in review: amber, old date struck through, "Review dd-Mmm · change n"
  - target changed outside review: amber outline, "Assigner dd-Mmm · change n"
- Minutes: list for the last 3 months and a detail page. Export Excel (SheetJS: one sheet "Changes", one sheet "Attendance") and Print/PDF (print stylesheet).

- [ ] **Step 1: Failing API tests:**
  - HOD chair posts a target change on a task they didn't assign → 403.
  - Entry with nextActionDate beyond the cap → 400.
  - Close → R5 queued for an absent owner whose task was changed.
  - The summary contains every review event.
- [ ] **Step 2:** Implement and run `npx vitest run tests/api/reviews.test.ts`. Expected: PASS.
- [ ] **Step 3:** e2e `review.spec.ts`: load the preset, untick an absentee (their rows disappear), agree a next action (row turns green with "Review 16-Dec"), close the review. Minutes show 1 next action agreed. Run `npx playwright test tests/e2e/review.spec.ts`. Expected: PASS.
- [ ] **Step 4:** Commit `feat: review meeting, minutes, exports`.

### Task 12: Team dashboard and weekly snapshot

**Files:**
- Create: `server/pb_hooks/dashboard.pb.js`, `web/src/screens/Dashboard.tsx`
- Modify: `server/pb_hooks/cron.pb.js` (the weekly job writes `weekly_snapshots`)
- Test: `tests/unit/dashboard.test.js` (pure `buildDashboard`, in `server/pb_hooks/lib/metrics.js`)

**Interfaces:**
- Produces:
  - `buildDashboard(tasks, nextActions, snapshots, today, settings, departmentIds) -> {headline, loadByPerson, keptByPerson, openedClosed12w, overduePct12w, byCategory, waitingOn, oldestOverdue}`
  - `GET /api/tt/dashboard?departments=a,b` (admin/HOD).

The eight panels follow Rev 1 §11. "Overdue" uses the original target throughout. Waiting-on is grouped by the `waiting_on` text, matched case-insensitively against department names, otherwise "Vendor / other". The list shows the 10 oldest overdue tasks.

- [ ] **Step 1: Failing tests:**
  - Headline overdue % = overdue open ÷ open, rounded.
  - Opened vs closed per ISO week across 12 weeks, missing weeks = 0.
  - Kept % uses 4 weeks ending today.
  - Manpower tasks are counted only when the caller can see them (the endpoint filters before calling the pure function).
- [ ] **Step 2:** Implement and run `npx vitest run tests/unit/dashboard.test.js`. Expected: PASS.
- [ ] **Step 3:** Build the screen with Chart.js:
  - horizontal stacked bars for load
  - paired bars with an 80% line for commitment kept
  - paired columns for opened vs closed
  - a line for overdue %
  - bars for category and waiting-on
  - a table for the oldest overdue tasks
  - A "Start review" button opens `/review` with the same departments.
- [ ] **Step 4:** Commit `feat: team dashboard and weekly snapshots`.

### Task 13: Admin settings

**Files:**
- Create: `web/src/screens/{Settings,ImportUsers}.tsx`
- Test: `tests/e2e/admin.spec.ts`

Tabs: Users and roles (add, edit, reset password, unlock, deactivate), Departments, Categories and projects (add a project category; deactivating hides it from New task only), Review presets, Thresholds (the `settings` fields), Email settings (shows the SMTP status and a "Send test email" button that calls a superuser endpoint).

Import: Download template (SheetJS writes the 7 columns from §3.1) → upload → table of rows with Ready / Error / Duplicate / Exists → choose mode → tick "Email a welcome message" → Import. A per-user temporary-password view appears when email is off.

- [ ] **Step 1:** Failing e2e test: import the sample file `tests/fixtures/users.xlsx` (8 rows: 5 ready, 2 errors, 1 duplicate, matching the mockup) → "Import 5 users" → 5 users listed. Deactivating a user moves their tasks to Unassigned.
- [ ] **Step 2:** Implement. Run `npx playwright test tests/e2e/admin.spec.ts`. Expected: PASS.
- [ ] **Step 3:** Commit `feat: admin settings and user import`.

### Task 14: Deployment pack, backups and pilot

**Files:**
- Create: `deploy/caddy/Caddyfile`, `deploy/winsw/cel-task-tracker.xml`, `deploy/backup/copy-backups.ps1`, `deploy/README-IT.md`, `scripts/build-release.mjs`

**Interfaces:**
- Produces `npm run release`. It builds `web/dist` into `server/pb_public/`, then zips `pocketbase.exe` (Windows amd64), `pb_hooks`, `pb_migrations`, `pb_public` and `deploy/` into `release/cel-task-tracker-<date>.zip`.

**IT runbook:**
- Service: WinSW runs `pocketbase.exe serve --http 127.0.0.1:8090`. It starts automatically and restarts on failure.
- Caddy: `tasks.<company domain> { reverse_proxy 127.0.0.1:8090 }`. The `/_/*` admin panel is allowed only from the office subnet (`remote_ip <office CIDR>`; anything else gets 403).
- SMTP is set in the PocketBase settings.
- Backups:
  - PocketBase backup cron `0 1 * * *` IST (`30 19 * * *` UTC), keeping 7 zips locally.
  - `copy-backups.ps1` runs as a scheduled task at 02:00 and copies them to `\\<share>\cel-task-tracker\`, deleting copies older than 30 days.
  - Monthly restore test: restore the latest zip into a scratch folder, start it on port 8091, log in.

- [ ] **Step 1:** Run `npm run release` on a Windows VM or the CEL server test folder. Expected: the service starts and `https://<host>/api/health` returns 200 through Caddy.
- [ ] **Step 2:** Run the restore test from the runbook and record the result in `deploy/README-IT.md`.
- [ ] **Step 3:** Pilot:
  - Import the maintenance and projects users and create live tasks by hand (bulk import is out of scope).
  - Run 2 weekly reviews.
  - Record the week-1 baseline for the §14 measures: update compliance, overdue %, kept %, opened/closed, review duration.
- [ ] **Step 4:** Commit `chore: deployment pack and IT runbook`.

---

## Review Focus

These are failure modes the spec implies but no task exercises on its own. Each now has a test in the task named.

1. **Date boundary at midnight IST.** An update saved at 00:15 IST must count as the new day, whatever timezone the server is set to. Test: `todayIST` cases in Task 2. Cron times are written in UTC in Task 8.
2. **Owner saves while the assigner changes the target.** The server must re-validate against the task as it is now and reject a next action date the new target no longer allows. Test: "Stale cap" in Task 6.
3. **Unassigned tasks (owner null) after a leaver.** They must still sort and show to the assigner, never email a missing owner, and never count in anyone's Active five. Tests in Tasks 5, 7 and 8.
4. **Patchy shop-floor Wi-Fi.** A failed save must keep everything the owner typed. Test: "Failed save keeps input" in Task 10.
5. **Duplicate emails after a server restart or a cron rerun.** Every notification has a log key and sends once. Tests: the duplicate case in Task 8, steps 1 and 3.

## Dependencies outside the code (from Rev 1 §16)

These block Task 14, not the build:
- server OS
- IT security approval and the subdomain or certificate route
- SMTP account
- user list
- project categories
- IT contact
- users without email
- password and session policy

Start them in parallel with Task 1.
