/**
 * Persistent, cross-device notifications for the signed-in member.
 * Events (task assigned, deal won/lost) are written by the CRM routes;
 * deadline alerts (overdue/due-today) stay client-computed in the bell.
 */
const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { authenticate } = require('../middleware');

// GET /api/notifications — newest first + unread count
router.get('/', authenticate, (req, res) => {
  const rows = db
    .prepare(
      `SELECT * FROM notifications WHERE employee_id = ? ORDER BY id DESC LIMIT 50`
    )
    .all(req.employee.id);
  const unread = db
    .prepare('SELECT COUNT(*) c FROM notifications WHERE employee_id = ? AND read_at IS NULL')
    .get(req.employee.id).c;
  res.json({ notifications: rows, unread });
});

// POST /api/notifications/read — { id } marks one, {} marks all as read
router.post('/read', authenticate, (req, res) => {
  const { id } = req.body || {};
  if (id !== undefined && id !== null) {
    db.prepare(
      "UPDATE notifications SET read_at = datetime('now') WHERE id = ? AND employee_id = ? AND read_at IS NULL"
    ).run(Number(id), req.employee.id);
  } else {
    db.prepare(
      "UPDATE notifications SET read_at = datetime('now') WHERE employee_id = ? AND read_at IS NULL"
    ).run(req.employee.id);
  }
  const unread = db
    .prepare('SELECT COUNT(*) c FROM notifications WHERE employee_id = ? AND read_at IS NULL')
    .get(req.employee.id).c;
  res.json({ ok: true, unread });
});

// DELETE /api/notifications/:id — dismiss one (hard delete, owned rows only)
router.delete('/:id', authenticate, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid id.' });
  db.prepare('DELETE FROM notifications WHERE id = ? AND employee_id = ?').run(id, req.employee.id);
  res.json({ ok: true });
});

module.exports = router;
