/**
 * Inbound email webhook — the honest bridge for two-way email.
 *
 * An external mail gateway (SendGrid/Mailgun inbound-parse, SES receipt rule,
 * or a small IMAP→POST bridge you run yourself) POSTs parsed mail here:
 *
 *   POST /api/inbound/email
 *   X-Inbound-Token: <OFFICE_CRM_INBOUND_TOKEN>
 *   { "from": "alice@example.com", "to": "crm@example.com",
 *     "subject": "…", "text": "…" }
 *
 * Auth is a shared secret, not a user session. If OFFICE_CRM_INBOUND_TOKEN is
 * unset the endpoint returns 503 (disabled) instead of pretending to work.
 * Mail from a known contact address logs an activity linked to that contact;
 * unknown senders are still recorded (linked to no contact) — nothing is dropped silently.
 */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { db, audit } = require('../db');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN = process.env.OFFICE_CRM_INBOUND_TOKEN || '';

function tokenOk(req) {
  const presented = String(req.headers['x-inbound-token'] || '');
  if (!TOKEN || !presented || presented.length !== TOKEN.length) return false;
  return crypto.timingSafeEqual(Buffer.from(presented), Buffer.from(TOKEN));
}

// POST /api/inbound/email
router.post('/email', (req, res) => {
  if (!TOKEN) {
    return res.status(503).json({ error: 'Inbound email is not configured. Set OFFICE_CRM_INBOUND_TOKEN on the server.' });
  }
  if (!tokenOk(req)) {
    return res.status(401).json({ error: 'Invalid inbound token.' });
  }
  const { from, subject = '', text = '' } = req.body || {};
  const sender = String(from || '').trim();
  if (!EMAIL_RE.test(sender)) {
    return res.status(400).json({ error: 'A valid "from" email address is required.' });
  }
  const cleanSubject = String(subject).slice(0, 300).replace(/[\r\n]+/g, ' ').trim();
  const snippet = String(text).slice(0, 2000);

  const contact = db
    .prepare('SELECT id, name FROM contacts WHERE email = ? COLLATE NOCASE ORDER BY id DESC LIMIT 1')
    .get(sender);

  const message = contact
    ? `Inbound email from ${contact.name} <${sender}>: ${cleanSubject || '(no subject)'}`
    : `Inbound email from unknown sender <${sender}>: ${cleanSubject || '(no subject)'}`;

  const info = db
    .prepare('INSERT INTO activities (type, message, employee_id, contact_id) VALUES (?, ?, NULL, ?)')
    .run('email', message, contact ? contact.id : null);
  audit('system', 'inbound.email', contact ? 'contact' : 'activity', contact ? contact.id : info.lastInsertRowid, `from=${sender}`);

  res.status(201).json({ ok: true, matched: !!contact, contact_id: contact ? contact.id : null, activity_id: info.lastInsertRowid });
});

module.exports = router;
