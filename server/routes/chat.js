/**
 * Simple team chat (general channel). Messages are shared across the workspace,
 * mimicking the Teams general channel.
 */
const express = require('express');
const router = express.Router();
const { db, addActivity, audit } = require('../db');
const { authenticate, requireMember } = require('../middleware');
const { broadcast } = require('../sse');

// GET /api/chat/messages
router.get('/messages', authenticate, (req, res) => {
  const rows = db
    .prepare(
      `SELECT m.*, e.name AS employee_name, e.employee_id AS employee_code
       FROM chat_messages m LEFT JOIN employees e ON e.id = m.employee_id
       ORDER BY m.created_at ASC LIMIT 200`
    )
    .all();
  res.json({ messages: rows });
});

// POST /api/chat/messages  { text }
router.post('/messages', authenticate, requireMember, (req, res) => {
  const text = (req.body && req.body.text ? String(req.body.text) : '').trim();
  if (!text) return res.status(400).json({ error: 'Message cannot be empty.' });
  if (text.length > 2000) return res.status(400).json({ error: 'Message too long.' });

  const info = db
    .prepare('INSERT INTO chat_messages (employee_id, text) VALUES (?, ?)')
    .run(req.employee.id, text);
  const created = db
    .prepare(
      `SELECT m.*, e.name AS employee_name, e.employee_id AS employee_code
       FROM chat_messages m LEFT JOIN employees e ON e.id = m.employee_id
       WHERE m.id = ?`
    )
    .get(info.lastInsertRowid);
  addActivity('message', `${req.employee.name} posted in General`, req.employee.id);
  broadcast('message_created', created);
  res.status(201).json({ message: created });
});

module.exports = router;
