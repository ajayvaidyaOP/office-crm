/**
 * Activity feed endpoint.
 */
const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { authenticate } = require('../middleware');

// GET /api/activity?limit=20&cursor=<id>
// Cursor = id of the oldest activity already seen. Response keeps `activities`
// and adds `nextCursor` (null when there are no older entries).
router.get('/', authenticate, (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
  const cursor = Number(req.query.cursor) || 0;
  const cursorClause = cursor ? 'WHERE a.id < ?' : '';
  const rows = db
    .prepare(
      `SELECT a.*, e.name AS employee_name FROM activities a
       LEFT JOIN employees e ON e.id = a.employee_id
       ${cursorClause}
       ORDER BY a.id DESC LIMIT ?`
    )
    .all(...(cursor ? [cursor, limit + 1] : [limit + 1]));
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  res.json({ activities: page, nextCursor: hasMore ? page[page.length - 1].id : null });
});

module.exports = router;
