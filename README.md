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
- **Two-factor authentication** — optional per-user TOTP (any RFC 6238 app), QR enrollment from Settings, verified server-side; ships with 8 single-use recovery codes (bcrypt-hashed at rest, regenerable).
- **Session revocation** — "Sign out everywhere" revokes every outstanding token for your account (token versioning); changing or resetting a PIN invalidates all other sessions automatically.
- **Custom contact fields** — admin-defined `text` / `number` / `date` / `select` attributes, validated server-side on writes, round-tripped through CSV import/export.
- **Tamper-evident audit log** — every audit row hash-chains (SHA-256) onto the previous one; `GET /api/audit/verify` recomputes the chain from genesis and pinpoints any break. (Detection only — anchor externally if you need tamper-proofing against a hostile DBA.)
- **GDPR-style privacy** — members download their own data as JSON (Settings → Your data); admins can erase a contact's PII end-to-end (fields, custom fields, attachment files; deals are unlinked, not deleted; timeline entries redacted).
- **Inbound email bridge** — shared-secret webhook (`POST /api/inbound/email`, header `X-Inbound-Token`) for SendGrid/Mailgun/SES-style inbound-parse or an IMAP→POST bridge you run; mail from a known contact address is logged against that contact.
- **Admin metrics** — `GET /api/metrics`: uptime, memory, table counts, applied schema version. No external collector required.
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

Requires **Node.js ≥ 22.5** (for `node:sqlite`). npm workspaces — one install at the root covers both apps.

```bash
npm install
npm run build      # build the front-end (frontend/dist/)
npm start          # backend serves the API + built front-end on http://localhost:3000
```

For development with hot reload, run each app in its own terminal — the Vite
dev server (`npm run dev:frontend`, port 5173) proxies `/api` to the backend
(`npm run dev:backend`, port 3000).

## Default credentials

| Role          | Employee ID | PIN  |
|---------------|-------------|------|
| Administrator | `ADM001`    | *changed by the administrator* (was `0000`) |
| Team member   | `EMP001`    | `1234` |

> Change the admin PIN after first login from **Settings → Change PIN**.

## Testing

```bash
npm test           # backend (node --test, 34 checks — spawns the server on a
                   # throwaway DB; never touches ./data) + frontend (vitest, 9 unit tests)
npm run build      # front-end production build
```

Covered: auth + rate limiting + token revocation (change-PIN / logout-all / PIN-reset),
the full MFA flow (enroll → enable → login challenge → TOTP + one-time recovery codes),
custom fields (CRUD, write validation, CSV export column), audit-log hash-chain
verification, GDPR export + contact anonymization, inbound email webhook auth +
contact matching, admin metrics, CSV export BOM/import dedupe, cursor pagination,
bulk actions, notifications, attachment round-trip, viewer-role enforcement,
signed webhook delivery (real HMAC verification), duplicate detection + merge,
the .ics feed, reports date-range — backend checks are all black-box.

CI (GitHub Actions, `.github/workflows/ci.yml`) runs `npm ci`, `npm run build` and `npm test` (backend 34 + frontend 9) on every push to main and every PR.

## Health checks

- `GET /healthz` — public liveness (`{ok, uptime, time}`)
- `GET /api/health` — includes `db: "up"` after migrations run

## Database & migrations

`backend/db.js` applies numbered migrations at boot (tracked in `schema_migrations`):

1. Base schema (employees, contacts, deals, tasks, activities, messages, notifications, chat read state, schema_migrations)
2. `activities.contact_id` FK (+ backfill is handled by new writes; legacy rows fall back to text match)
3. Indexes for the paged/sorted list queries
4. Attachments table
5. Audit log table
6. Webhooks table + `employees.ics_token_hash` (private calendar feed token)
7. Auth hardening + custom fields + audit hash chain (`employees.token_version`, `mfa_secret`, `mfa_enabled`, `contacts.custom_fields`, `custom_field_defs`, `audit_log.prev_hash`/`hash` — backfilled from genesis)
8. `employee_recovery_codes` (bcrypt-hashed, single-use, regenerable)

The app upgrades the live DB in place — back up first (`npm run backup`).

## Configuration

| Env var           | Default            | Purpose                                        |
|-------------------|--------------------|------------------------------------------------|
| `PORT`            | `3000`             | HTTP port                                      |
| `JWT_SECRET`      | built-in dev value | **Set this in production**                     |
| `OFFICE_CRM_DB`   | `data/office-crm.sqlite` | Database file path                        |
| `OFFICE_CRM_DATA` | `./data`           | Directory for the DB's sibling files & uploads |
| `OFFICE_CRM_API_RATE_LIMIT` | `2000`  | Max `/api` requests per 15 min per IP — raise it if your office shares one NAT/proxy IP |
| `OFFICE_CRM_INBOUND_TOKEN` | *(unset)* | Shared secret for the inbound email bridge (`X-Inbound-Token`). Without it the endpoint refuses (503) — never silently open |
| `DB_FILE`         | `data/office-crm.sqlite` | Override source for `npm run backup`     |
| `SMTP_URL`        | *(unset)*          | e.g. `smtp://user:pass@host:587` — without it, email sending is disabled (clear error, never a fake success) |
| `OFFICE_CRM_EMAIL_FROM` | `Office CRM <office-crm@localhost>` | From: identity for outgoing mail |
| `OFFICE_CRM_EMAIL_TRANSPORT` | *(unset)*    | `json` = dev/test transport that prints instead of sending (used by the test suite) |

## Project layout

```
backend/                  REST API (npm workspace: office-crm-backend)
  index.js                Express app + static hosting of frontend/dist (helmet, rate limiting)
  db.js                   node:sqlite connection, migrations at boot, seed, helpers (notify/audit)
  middleware.js           JWT auth + role guards (admin / employee / viewer)
  sse.js                  Server-Sent Events hub (chat push, targeted notifications)
  email.js                nodemailer transport (SMTP_URL; json mode for dev/tests)
  webhooks.js             HMAC-signed outbound webhook dispatcher
  totp.js                 RFC 6238 TOTP (base32, HMAC-SHA1) for MFA
  recoverycodes.js        single-use MFA recovery codes (bcrypt at rest)
  customfields.js         admin-defined contact fields — validation helpers
  routes/                 auth (login/MFA/recovery/logout-all/change-pin), employees,
                          crm (contacts/deals/tasks bulk + paging), activity, chat,
                          reports, csv, notifications, search, attachments,
                          calendar (.ics), hygiene (duplicates/merge/email),
                          audit (+ hash-chain verify), webhooks, integrations,
                          customfields, gdpr (export + anonymize), metrics, inbound
  scripts/
    smoke.mjs             Post-deploy smoke test (BASE_URL, EMPLOYEE_ID/PIN)
    backup.mjs            Online VACUUM INTO snapshot → <repo>/backups/ (keeps 14)
    reset-pin.mjs         CLI: reset ANY employee's PIN (e.g. ADM001) — writes an audit row
  tests/
    api.test.mjs          Black-box API tests (node --test), throwaway DB per run
frontend/                 Web client (npm workspace: office-crm-frontend)
  index.html              Vite entry (pre-paint theme script)
  vite.config.cjs         Dev server :5173, proxies /api → :3000
  src/
    pages/                Login, Dashboard, Contacts, Pipeline, Tasks, Team, Chat,
                          Activity, Reports, Calendar, Settings, Audit
    components/           AppSidebar, TopBar, AppShell, Attachments, Integrations, UI primitives
    api.js, auth.jsx, events.js, utils.js, index.css
data/                     SQLite database + uploads (gitignored — created on first boot)
```

## Locked out of the admin account?

```bash
npm run reset-pin -- ADM001          # prints a fresh random 6-digit PIN
npm run reset-pin -- ADM001 482913   # or set one explicitly
```

The reset is written to the audit log. It only touches the local database — back it up first.

## Known limits (honest list)

- **No SSO/OIDC/SAML** — auth is employee-ID + PIN, optionally with TOTP MFA. Federated corporate login is not implemented.
- **MFA is TOTP-app based only** — no SMS factor, no hardware keys; recovery codes are the fallback and must be stored by the user.
- **Integrations are outbound-only** — no native WhatsApp/accounting sync; inbound email works only via the shared-secret bridge (or a gateway you operate). No two-way Gmail/Outlook mailbox sync (IMAP) and no two-way calendar sync.
- **Roles are `admin` / `employee` / `viewer`** — no custom role builder, no field-level permissions.
- **Custom fields exist for contacts only** (not deals/tasks).
- **Email** requires `SMTP_URL` on the server; without it, sending returns a clear error.
- **Inbound email** requires `OFFICE_CRM_INBOUND_TOKEN`; without it the webhook returns 503.
- **Attachment scanning** — type allowlist + size cap only; no antivirus/malware scan (no scanner is available offline).
- **GDPR erasure is best-effort for free text** — contact PII and files are erased, but activity history is only redacted in place; there is no per-user "right to be forgotten across the whole DB" report.
- **Audit hash chain detects tampering after the fact** — anyone with full DB write access could recompute the whole chain; anchor `/api/audit/verify` externally for independent assurance.
- **Chat** pushes over SSE but has no history pagination beyond the latest 200 messages; no typing indicators or read receipts.
- **Attachment storage is local disk** — mount a shared volume (or point `OFFICE_CRM_DATA` at one) if you run multiple instances.
- **No multi-tenancy, no HA/clustering** — single-node design; SQLite is the system of record.
- **Drag-and-drop** (calendar/kanban) is verified via build + jsdom only, not hands-on pointer testing; jsdom dogfooding is not a browser engine.
- **Mobile/touch layout** has media-query coverage but no real-device pass.
- **Load** — API latency p50 ≈ 5–8 ms on SQLite (fresh DB); global `/api` throttle defaults to 2000 req / 15 min per IP (raise via `OFFICE_CRM_API_RATE_LIMIT` behind shared corporate NATs). No rate-limit exemption is granted automatically to proxies.

## Verifying a deployment

```bash
npm test          # offline: full API suite on a throwaway DB
npm run smoke     # online:  login, dashboard, reports, CSV export/import, auth checks
npm run backup    # snapshot the SQLite DB (VACUUM INTO — safe online)
```
