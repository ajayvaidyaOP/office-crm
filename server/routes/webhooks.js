/**
 * Outbound webhook management (admin-only). See server/webhooks.js for the
 * delivery contract (HMAC-SHA256 signature in X-CRM-Signature).
 */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { db, audit } = require('../db');
const { authenticate, requireRole } = require('../middleware');
const { testHook, EVENTS } = require('../webhooks');

const isHttpUrl = (s) => {
  try {
    const u = new URL(String(s));
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch (_) {
    return false;
  }
};

// GET /api/webhooks — list (secrets masked)
router.get('/webhooks', authenticate, requireRole('admin'), (req, res) => {
  const rows = db.prepare('SELECT id, url, secret, events, active, created_at FROM webhooks ORDER BY id DESC').all();
  res.json({
    events: EVENTS,
    webhooks: rows.map((w) => ({ ...w, active: !!w.active, secret: '••••••' + String(w.secret).slice(-4) })),
  });
});

// POST /api/webhooks — { url, secret?, events? } ; secret is shown ONCE
router.post('/webhooks', authenticate, requireRole('admin'), (req, res) => {
  const b = req.body || {};
  const url = String(b.url || '').trim();
  if (!isHttpUrl(url)) return res.status(400).json({ error: 'url must be a valid http(s) URL.' });
  const events = String(b.events || '*').trim() || '*';
  const secret = b.secret && String(b.secret).trim() ? String(b.secret).trim() : crypto.randomBytes(24).toString('hex');
  const info = db
    .prepare('INSERT INTO webhooks (url, secret, events, active, created_by) VALUES (?, ?, ?, 1, ?)')
    .run(url, secret, events, req.employee.id);
  audit(req.employee, 'webhook.create', 'webhook', Number(info.lastInsertRowid), url);
  res.status(201).json({ webhook: { id: Number(info.lastInsertRowid), url, events, active: true, secret } });
});

// PATCH /api/webhooks/:id — { active?: boolean, events?: string }
router.patch('/webhooks/:id', authenticate, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM webhooks WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Webhook not found.' });
  const b = req.body || {};
  const active = b.active === undefined ? existing.active : (b.active ? 1 : 0);
  const events = b.events === undefined ? existing.events : String(b.events);
  db.prepare('UPDATE webhooks SET active = ?, events = ? WHERE id = ?').run(active, events, id);
  audit(req.employee, 'webhook.update', 'webhook', id, `active=${active} events=${events}`);
  res.json({ ok: true });
});

// POST /api/webhooks/:id/test — synchronous test delivery
router.post('/webhooks/:id/test', authenticate, requireRole('admin'), async (req, res) => {
  const id = Number(req.params.id);
  const hook = db.prepare('SELECT * FROM webhooks WHERE id = ?').get(id);
  if (!hook) return res.status(404).json({ error: 'Webhook not found.' });
  const result = await testHook(hook, 'test');
  audit(req.employee, 'webhook.test', 'webhook', id, `ok=${result.ok}`);
  if (!result.ok) return res.status(502).json({ error: result.error || `Delivery failed (HTTP ${result.status || 'n/a'}).` });
  res.json({ ok: true, status: result.status });
});

// DELETE /api/webhooks/:id
router.delete('/webhooks/:id', authenticate, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM webhooks WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Webhook not found.' });
  db.prepare('DELETE FROM webhooks WHERE id = ?').run(id);
  audit(req.employee, 'webhook.delete', 'webhook', id, existing.url);
  res.json({ ok: true });
});

module.exports = router;
