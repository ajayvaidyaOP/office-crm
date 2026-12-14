/**
 * Analytics for the workspace — funnel, win rate, revenue by month, rep
 * leaderboard and task health. Visible to every signed-in member: the whole
 * office works off the same shared pipeline, so hiding the numbers helps nobody.
 */
const express = require('express');
const router = express.Router();
const { db } = require('../db');
const { authenticate } = require('../middleware');

router.get('/reports', authenticate, (req, res) => {
  // Optional date range — inclusive YYYY-MM-DD. Applies to closed-won metrics
  // and the by-rep table; the funnel stays a current-state snapshot.
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const from = DATE_RE.test(String(req.query.from || '')) ? String(req.query.from) : null;
  const to = DATE_RE.test(String(req.query.to || '')) ? String(req.query.to) : null;
  if (from && to && from > to) {
    return res.status(400).json({ error: 'from must be on or before to.' });
  }
  const rangeClause = (col) => {
    const clauses = [];
    const params = [];
    if (from) { clauses.push(`${col} >= ?`); params.push(from); }
    if (to) { clauses.push(`${col} <= ?`); params.push(to); }
    return { where: clauses.length ? ' AND ' + clauses.join(' AND ') : '', params };
  };
  const wonRange = rangeClause('close_date');

  // Funnel — every deal counts once, grouped by current stage.
  const funnel = db
    .prepare('SELECT stage, COUNT(*) c, COALESCE(SUM(amount),0) value FROM deals GROUP BY stage')
    .all();

  // Win-rate/revenue over the requested window (default: all time). With no
  // range we count won/lost regardless of close_date; with a range only deals
  // whose close_date falls inside it can be placed, so undated ones drop out.
  const ranged = !!(from || to);
  const aggSql = (stage) =>
    `SELECT COUNT(*) c, COALESCE(SUM(amount),0) value FROM deals
     WHERE stage = '${stage}'${ranged ? ` AND close_date IS NOT NULL${wonRange.where}` : ''}`;
  const aggParams = ranged ? wonRange.params : [];
  const wonAgg = db.prepare(aggSql('won')).get(...aggParams);
  const lostAgg = db.prepare(aggSql('lost')).get(...aggParams);
  const wonRow = { c: wonAgg.c, value: wonAgg.value };
  const lostRow = { c: lostAgg.c, value: lostAgg.value };
  const closed = wonRow.c + lostRow.c;
  const closedValue = (wonRow.value || 0) + (lostRow.value || 0);
  const winRate = {
    byCount: closed ? Math.round((wonRow.c / closed) * 100) : null,
    byValue: closedValue ? Math.round((wonRow.value / closedValue) * 100) : null,
    wonDeals: wonRow.c,
    lostDeals: lostRow.c,
  };

  const revenueWon = wonRow.value;
  const avgWonDeal = wonRow.c ? Math.round(revenueWon / wonRow.c) : 0;

  // Revenue by month — won deals grouped by close month. Emits the zero
  // months inside the window too, so a chart never silently skips gaps.
  const wonByMonth = new Map(
    db
      .prepare(
        `SELECT strftime('%Y-%m', close_date) AS month, COALESCE(SUM(amount),0) value, COUNT(*) c
         FROM deals WHERE stage = 'won' AND close_date IS NOT NULL
         GROUP BY month`
      )
      .all()
      .map((r) => [r.month, r])
  );
  const monthly = [];
  const ymOf = (d) => d.toISOString().slice(0, 7);
  if (ranged) {
    const start = from ? new Date(from + 'T00:00:00Z') : new Date('1970-01-01T00:00:00Z');
    const end = to ? new Date(to + 'T00:00:00Z') : new Date();
    start.setUTCDate(1);
    end.setUTCDate(1);
    let cursor = start;
    let guard = 0;
    while (cursor <= end && guard < 24) {
      const key = ymOf(cursor);
      const hit = wonByMonth.get(key);
      monthly.push({ month: key, value: hit ? hit.value : 0, c: hit ? hit.c : 0 });
      cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
      guard += 1;
    }
  } else {
    const cursor = new Date();
    cursor.setUTCDate(1);
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() - i, 1));
      const key = ymOf(d);
      const hit = wonByMonth.get(key);
      monthly.push({ month: key, value: hit ? hit.value : 0, c: hit ? hit.c : 0 });
    }
  }

  // Rep leaderboard — won totals respect the selected window (default: all time).
  // Qualify the range for alias d in the correlated subselects.
  const repParts = [];
  const repParams = [];
  if (from) { repParts.push('d.close_date >= ?'); repParams.push(from); }
  if (to) { repParts.push('d.close_date <= ?'); repParams.push(to); }
  const repWhere = repParts.length ? ' AND ' + repParts.join(' AND ') : '';
  const byRep = db
    .prepare(
      `SELECT e.id, e.employee_id, e.name, e.role,
              (SELECT COUNT(*) FROM deals d WHERE d.owner_id = e.id AND d.stage = 'won'${repWhere}) AS wonDeals,
              (SELECT COALESCE(SUM(amount),0) FROM deals d WHERE d.owner_id = e.id AND d.stage = 'won'${repWhere}) AS wonValue,
              (SELECT COUNT(*) FROM deals d WHERE d.owner_id = e.id AND d.stage NOT IN ('won','lost')) AS openDeals,
              (SELECT COUNT(*) FROM tasks t WHERE t.assignee_id = e.id AND t.status != 'done') AS openTasks,
              (SELECT COUNT(*) FROM tasks t WHERE t.assignee_id = e.id AND t.status = 'done') AS doneTasks
       FROM employees e
       WHERE e.status = 'active'
       ORDER BY wonValue DESC, wonDeals DESC`
    )
    .all(...repParams, ...repParams);

  // Task health across the office.
  const taskCount = (where) =>
    db.prepare(`SELECT COUNT(*) c FROM tasks WHERE ${where}`).get().c;
  const today = new Date().toISOString().slice(0, 10);
  const overdue = db
    .prepare("SELECT COUNT(*) c FROM tasks WHERE status != 'done' AND due_date IS NOT NULL AND due_date < ?")
    .get(today).c;
  const tasksSummary = {
    open: taskCount("status = 'open'"),
    inProgress: taskCount("status = 'in_progress'"),
    done: taskCount("status = 'done'"),
    overdue,
  };
  const totalTasks = tasksSummary.open + tasksSummary.inProgress + tasksSummary.done;
  tasksSummary.completionRate = totalTasks ? Math.round((tasksSummary.done / totalTasks) * 100) : null;

  res.json({ funnel, winRate, revenueWon, avgWonDeal, monthly, byRep, tasksSummary });
});

module.exports = router;
