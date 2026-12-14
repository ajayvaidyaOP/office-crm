/**
 * Admin audit log — immutable record of who changed what. Admin-only read.
 * Cursor-paginated (newest first). Entries are written by the instrumented
 * routes via `audit()` in db.js.
 */
const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { authenticate, requireRole } = require('../middleware');

// GET /api/audit?limit=50&cursor=<last id>&action=<substring>
router.get('/audit', authenticate, requireRole('admin'), (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const cursor = Number(req.query.cursor) || null;
  const action = String(req.query.action || '').trim();

  const clauses = [];
  const params = [];
  if (cursor) { clauses.push('id < ?'); params.push(cursor); }
  if (action) { clauses.push('action LIKE ?'); params.push(`%${action}%`); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const rows = db.prepare(`SELECT * FROM audit_log ${where} ORDER BY id DESC LIMIT ?`).all(...params, limit + 1);
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  res.json({ entries: page, nextCursor: hasMore ? page[page.length - 1].id : null });
});

// GET /api/audit/verify — recompute the hash chain from genesis; admin-only.
router.get('/audit/verify', authenticate, requireRole('admin'), (req, res) => {
  const { verifyAuditChain } = require('../db');
  res.json(verifyAuditChain());
});

module.exports = router;
