/**
 * Subscribable calendar feed (RFC 5545) for tasks and deal close dates.
 *
 * Two steps, no external account needed:
 *   1. POST /api/calendar/token  (signed in) — rotates + returns your personal
 *      feed token. Store the URL; the token is shown once. Revoke by rotating.
 *   2. GET  /api/calendar.ics?token=...      — the feed. Paste it into Google
 *      Calendar / Outlook ("Subscribe from web") for live CRM events.
 *
 * Only the owner's own open tasks and owned deals are exposed. Tokens are
 * stored as SHA-256 hashes — a database leak does not leak usable URLs.
 */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { db, audit } = require('../db');
const { authenticate } = require('../middleware');

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');

function stampNow() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function vevent({ uid, start, allDay, summary, description }) {
  const dt = (d) => {
    const date = new Date(d + 'T00:00:00Z');
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
  };
  const lines = ['BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stampNow()}`];
  if (allDay) {
    lines.push(`DTSTART;VALUE=DATE:${dt(start)}`);
    // All-day end is exclusive — roll forward one day.
    const end = new Date(start + 'T00:00:00Z');
    end.setUTCDate(end.getUTCDate() + 1);
    lines.push(`DTEND;VALUE=DATE:${end.toISOString().slice(0, 10).replace(/-/g, '')}`);
  } else {
    lines.push(`DTSTART:${dt(start)}T090000Z`);
  }
  lines.push(`SUMMARY:${esc(summary)}`);
  if (description) lines.push(`DESCRIPTION:${esc(description)}`);
  lines.push('END:VEVENT');
  return lines.join('\r\n');
}

// POST /api/calendar/token — rotate and return your personal feed token
router.post('/calendar/token', authenticate, (req, res) => {
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('UPDATE employees SET ics_token_hash = ? WHERE id = ?').run(sha256(token), req.employee.id);
  audit(req.employee, 'calendar.token_rotate', 'employee', req.employee.id, 'ICS feed token rotated');
  res.json({ token });
});

// GET /api/calendar.ics?token=... — the feed itself (token auth, no JWT)
router.get('/calendar.ics', (req, res) => {
  const token = String(req.query.token || '');
  if (!token) return res.status(401).json({ error: 'Missing feed token.' });
  const employee = db.prepare('SELECT id, name FROM employees WHERE ics_token_hash = ?').get(sha256(token));
  if (!employee) return res.status(404).json({ error: 'Unknown or revoked feed token.' });

  const tasks = db
    .prepare(
      `SELECT id, title, description, due_date, status FROM tasks
       WHERE assignee_id = ? AND status != 'done' AND due_date IS NOT NULL
       ORDER BY due_date ASC LIMIT 500`
    )
    .all(employee.id);
  const deals = db
    .prepare(
      `SELECT id, title, amount, currency, close_date FROM deals
       WHERE owner_id = ? AND close_date IS NOT NULL AND stage NOT IN ('lost')
       ORDER BY close_date ASC LIMIT 500`
    )
    .all(employee.id);

  const events = [
    ...tasks.map((t) =>
      vevent({ uid: `task-${t.id}@office-crm`, start: t.due_date, allDay: true, summary: `Task: ${t.title}`, description: t.description || undefined })
    ),
    ...deals.map((d) =>
      vevent({ uid: `deal-${d.id}@office-crm`, start: d.close_date, allDay: true, summary: `Deal: ${d.title}`, description: `${d.currency} ${d.amount}` })
    ),
  ];

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Office CRM//Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:Office CRM — ${esc(employee.name)}`,
    ...events,
    'END:VCALENDAR',
  ].join('\r\n');

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="office-crm.ics"');
  res.setHeader('Cache-Control', 'no-store');
  res.send(ics);
});

module.exports = router;
