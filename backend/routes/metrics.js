/**
 * Lightweight operational metrics for admins — no external collector required.
 * Not a substitute for a real metrics stack (Prometheus etc.); enough to
 * answer "is the server healthy and roughly busy" from the admin UI/curl.
 */
const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { authenticate, requireRole } = require('../middleware');

// GET /api/metrics — admin only
router.get('/metrics', authenticate, requireRole('admin'), (req, res) => {
  const mem = process.memoryUsage();
  const count = (sql) => Number(db.prepare(sql).get().c);
  const schemaVersion =
    Number(db.prepare('SELECT MAX(version) v FROM schema_migrations').get().v || 0) || 0;
  res.json({
    uptime_seconds: Math.round(process.uptime()),
    node: process.version,
    memory: { rss: mem.rss, heap_used: mem.heapUsed, heap_total: mem.heapTotal },
    counts: {
      employees: count('SELECT COUNT(*) c FROM employees'),
      contacts: count('SELECT COUNT(*) c FROM contacts'),
      deals: count('SELECT COUNT(*) c FROM deals'),
      tasks: count('SELECT COUNT(*) c FROM tasks'),
      open_tasks: count("SELECT COUNT(*) c FROM tasks WHERE status != 'done'"),
      activities: count('SELECT COUNT(*) c FROM activities'),
      audit_entries: count('SELECT COUNT(*) c FROM audit_log'),
      webhooks: count('SELECT COUNT(*) c FROM webhooks'),
    },
    schema_version: schemaVersion,
    time: new Date().toISOString(),
  });
});

module.exports = router;
