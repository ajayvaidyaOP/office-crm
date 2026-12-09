/**
 * Workspace-wide search. One call fans out to contacts, deals, tasks and
 * chat messages; each group is capped so the palette stays snappy.
 */
const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { authenticate } = require('../middleware');

router.get('/search', authenticate, (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ contacts: [], deals: [], tasks: [], messages: [] });
  const s = `%${q}%`;

  const contacts = db
    .prepare(
      `SELECT id, name, company, email, status FROM contacts
       WHERE name LIKE ? OR company LIKE ? OR email LIKE ?
       ORDER BY id DESC LIMIT 5`
    )
    .all(s, s, s);

  const deals = db
    .prepare(
      `SELECT id, title, stage, amount, currency FROM deals
       WHERE title LIKE ? ORDER BY id DESC LIMIT 5`
    )
    .all(s);

  const tasks = db
    .prepare(
      `SELECT id, title, status, due_date, priority FROM tasks
       WHERE title LIKE ? ORDER BY id DESC LIMIT 5`
    )
    .all(s);

  const messages = db
    .prepare(
      `SELECT m.id, m.text, m.created_at, e.name AS employee_name FROM chat_messages m
       LEFT JOIN employees e ON e.id = m.employee_id
       WHERE m.text LIKE ? ORDER BY m.id DESC LIMIT 5`
    )
    .all(s);

  res.json({ contacts, deals, tasks, messages });
});

module.exports = router;
