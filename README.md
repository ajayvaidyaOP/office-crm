# Office CRM

A professional, Microsoft Teams–style CRM for offices. Employees sign in with an
**employee ID + PIN** issued by an administrator, and collaborate on contacts, a
sales pipeline, tasks, an activity feed, and a team chat — all in a polished,
flat "Graphite & Indigo" workspace.

## Features

- **Employee ID + PIN auth** — the admin generates IDs like `EMP001` and a secure
  6-digit PIN; employees sign in with just those two fields (PINs are bcrypt-hashed).
- **Team management (admin)** — create members, issue/reset PINs, change roles and
  activate/deactivate accounts. Credentials are shown only once.
- **Contacts** — full CRM contacts with company, email, phone, owner, tags and notes.
  CSV **import & export** built in (export is Excel-friendly with a UTF-8 BOM; import dedupes by email and is atomic).
  **Bulk actions** — select rows to assign/unassign owner, set status, add a tag or delete in one shot.
  **Cursor pagination** — "Load more" paging for large lists (with a total count).
- **Attachments** — upload files (≤ 5 MB; PDF/Office/image/text allowlist) to contacts and deals; stored on disk, download/delete from the UI.
- **Sales Pipeline** — Kanban board with drag-and-drop stage changes and per-column deal counts/totals. Cursor-paginated API. Deal files attach from the edit dialog.
- **Tasks** — assign, prioritize and track tasks across the team.
- **Reports** — win rate (count & value), deal funnel, revenue over the last 6 months (zero months included, no silent gaps), rep leaderboard and task health — visible to every signed-in member.
- **Activity feed + team Chat** — a live workspace feed (paged with "Load older activity") and a General channel.
- **Dashboard** — KPIs, pipeline-by-stage, contact mix and your due tasks.
- **Calendar** — month view of task due dates and deal close dates, day agenda with quick task creation, drag-and-drop to reschedule, team/my task scope and deal/task toggles.
- **Real-time updates (SSE)** — chat messages and notifications push over a Server-Sent Events stream the moment they happen (polling remains as fallback).
- **Email from the CRM** — send mail to any contact from their detail pane via SMTP (`SMTP_URL`). Unconfigured servers refuse to pretend — you get a clear error instead of a silent no-op.
- **Outbound webhooks** — HMAC-SHA256 signed deliveries on CRM events (task assigned/reassigned, deal won/lost, contact/deal created). Bridge into Zapier/Make, WhatsApp gateways or accounting tools. Admin-managed under Settings → Integrations, with a test-delivery button.
- **Calendar subscribe (.ics)** — personal RFC 5545 feed URL (Calendar page → "Subscribe") for your open tasks and owned deal close dates. Token rotates per click, stored as a hash, revocable.
- **Audit log** — immutable who-did-what record (create/update/delete/bulk/PIN reset/merge/email/webhooks), admin-only under Manage → Audit log.
- **Duplicate detection & merge** — finds contacts sharing an e-mail, admin merges them in one transaction (deals, timeline activity and attachments re-parented; duplicates deleted).
- **Viewer role** — read-only workspace access (browse everything, change own PIN, post nowhere). Enforced server-side on every write route and reflected in the UI.
- **Reports date range** — From/To pickers scope win-rate, revenue, the monthly chart and the rep leaderboard; funnel and task health stay all-time.
- **Global search** — press **Ctrl/⌘+K**, type anything: grouped results across contacts, deals, tasks and chat.
- **Server-backed notifications** — task assigned-to-you, deal won/lost, task reassigned: real notifications with unread badges, click-to-read and dismiss. Plus locally derived alerts (overdue tasks, deals closing this week) merged in the same bell.
- **Quick-create (+) menu** — one-click Contact/Deal/Task creation from anywhere.
- **Dark mode** — toggle from the profile menu; preference persisted, applied pre-paint (no flash).
- **Accessibility** — focus is trapped inside modals, dialogs carry `aria-modal`/`aria-label`, Escape closes.
- **Skeleton loaders** on the loading paths (Contacts, Tasks, Reports).
- **Sign-in hardening** — login rate-limited, PINs bcrypt-hashed, JWT sessions, overall rate limiting and helmet headers.
- **Ops** — `npm run smoke` (post-deploy checks), `npm run backup` (online `VACUUM INTO` snapshots of the live WAL-mode DB — safe to run while the server is up — keeps the 14 newest).

## Tech stack

- Backend: Node.js + Express + **node:sqlite** (built into Node 22.5+, WAL mode, FK enforcement, migrations at boot)
- Frontend: React + Vite, flat "Graphite & Indigo" design
- Auth: bcrypt-hashed PINs + JWT sessions
- Real-time: Server-Sent Events; Email: nodemailer; Webhooks: signed HTTP POST

## Run it

Requires **Node.js ≥ 22.5** (for `node:sqlite`).

```bash
npm install
npm run build      # build the React front-end into dist/
npm start          # serves the API + built app on http://localhost:3000
```

For development with hot reload, run the API (`npm run server`) and the Vite dev
server (`npm run dev`) separately — Vite proxies `/api` to port 3000.

## Default credentials

| Role          | Employee ID | PIN  |
|---------------|-------------|------|
| Administrator | `ADM001`    | *changed by the administrator* (was `0000`) |
| Team member   | `EMP001`    | `1234` |

> Change the admin PIN after first login from **Settings → Change PIN**.

## Testing

```bash
npm test           # black-box API tests (node --test), 23 checks — spawns the
                   # server on a throwaway DB in a temp dir; never touches ./data
npm run build      # front-end production build
```

Covered: auth + rate limiting, CSV export BOM/import dedupe, cursor pagination,
bulk actions, notifications, attachment round-trip, viewer-role enforcement,
audit-log capture, signed webhook delivery (real HMAC verification), duplicate
detection + merge, the .ics feed, reports date-range — all black-box.

CI (GitHub Actions, `.github/workflows/ci.yml`) runs `npm ci`, `npm run build` and `npm test` on every push to main and every PR.

## Health checks

- `GET /healthz` — public liveness (`{ok, uptime, time}`)
- `GET /api/health` — includes `db: "up"` after migrations run

## Database & migrations

`server/db.js` applies numbered migrations at boot (tracked in `schema_migrations`):

1. Base schema (employees, contacts, deals, tasks, activities, messages, notifications, chat read state, schema_migrations)
2. `activities.contact_id` FK (+ backfill is handled by new writes; legacy rows fall back to text match)
3. Indexes for the paged/sorted list queries
4. Attachments table
5. Audit log table
6. Webhooks table + `employees.ics_token_hash` (private calendar feed token)

The app upgrades the live DB in place — back up first (`npm run backup`).

## Configuration

| Env var           | Default            | Purpose                                        |
|-------------------|--------------------|------------------------------------------------|
| `PORT`            | `3000`             | HTTP port                                      |
| `JWT_SECRET`      | built-in dev value | **Set this in production**                     |
| `OFFICE_CRM_DB`   | `data/office-crm.sqlite` | Database file path                        |
| `OFFICE_CRM_DATA` | `./data`           | Directory for the DB's sibling files & uploads |
| `DB_FILE`         | `data/office-crm.sqlite` | Override source for `npm run backup`     |
| `SMTP_URL`        | *(unset)*          | e.g. `smtp://user:pass@host:587` — without it, email sending is disabled (clear error, never a fake success) |
| `OFFICE_CRM_EMAIL_FROM` | `Office CRM <office-crm@localhost>` | From: identity for outgoing mail |
| `OFFICE_CRM_EMAIL_TRANSPORT` | *(unset)*    | `json` = dev/test transport that prints instead of sending (used by the test suite) |

## Project layout

```
server/
  index.js        Express app + static hosting (helmet, rate limiting, trust proxy)
  db.js           node:sqlite connection, migrations at boot, seed, helpers (notify/audit)
  middleware.js   JWT auth + role guards (admin / employee / viewer)
  sse.js          Server-Sent Events hub (chat push, targeted notifications)
  email.js        nodemailer transport (SMTP_URL; json mode for dev/tests)
  webhooks.js     HMAC-signed outbound webhook dispatcher
  routes/         auth, employees, crm (contacts/deals/tasks bulk + paging),
                  activity, chat, reports, csv, notifications, search,
                  attachments, calendar (.ics), hygiene (duplicates/merge/email),
                  audit, webhooks, integrations
scripts/
  smoke.mjs       Post-deploy smoke test (BASE_URL, EMPLOYEE_ID/PIN)
  backup.mjs      Online VACUUM INTO snapshot → backups/ (keeps 14)
  reset-pin.mjs   CLI: reset ANY employee's PIN (e.g. ADM001) — writes an audit row
tests/
  api.test.mjs    Black-box API tests (node --test), throwaway DB per run
src/
  pages/          Login, Dashboard, Contacts, Pipeline, Tasks, Team, Chat,
                  Activity, Reports, Calendar, Settings, Audit
  components/     AppSidebar, TopBar, AppShell, Attachments, Integrations, UI primitives
  api.js, auth.jsx, events.js, utils.js
```

## Locked out of the admin account?

```bash
node scripts/reset-pin.mjs ADM001          # prints a fresh random 6-digit PIN
node scripts/reset-pin.mjs ADM001 482913   # or set one explicitly
```

The reset is written to the audit log. It only touches the local database — back it up first.

## Known limits (honest list)

- **Integrations are outbound-only** — no inbound email parsing, no native WhatsApp/accounting sync. Webhooks are the supported bridge (signed deliveries).
- **Roles are `admin` / `employee` / `viewer`** — no custom role builder, no field-level permissions.
- **Email** requires `SMTP_URL` on the server; without it, sending returns a clear error.
- **Chat** pushes over SSE but has no history pagination beyond the latest 200 messages; no typing indicators or read receipts.
- **Attachment storage is local disk** — mount a shared volume (or point `OFFICE_CRM_DATA` at one) if you run multiple instances.
- **Drag-and-drop** (calendar/kanban) is verified via build + jsdom smoke only, not hands-on pointer testing.
- **Mobile/touch layout** has media-query coverage but no real-device pass.

## Verifying a deployment

```bash
npm test          # offline: full API suite on a throwaway DB
npm run smoke     # online:  login, dashboard, reports, CSV export/import, auth checks
npm run backup    # snapshot the SQLite DB (VACUUM INTO — safe online)
```
