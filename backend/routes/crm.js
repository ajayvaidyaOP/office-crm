/**
 * Core CRM resources: contacts, deals (pipeline) and tasks, plus the dashboard
 * aggregate. Employees can read everything; writes are open to any active member
 * so the whole office can collaborate on the same workspace.
 */
const express = require('express');
const router = express.Router();
const { db, addActivity, notify, withTransaction, audit } = require('../db');
const { authenticate, requireMember } = require('../middleware');
const { dispatchWebhook } = require('../webhooks');
const { validateCustomFields, parseStored } = require('../customfields');

const CONTACT_STATUSES = ['lead', 'prospect', 'customer', 'churned'];
const DEAL_STAGES = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'];
const TASK_PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const TASK_STATUSES = ['open', 'in_progress', 'done'];

function ownerName(id) {
  if (!id) return null;
  const e = db.prepare('SELECT name FROM employees WHERE id = ?').get(id);
  return e ? e.name : null;
}

// ----------------------------- Contacts -----------------------------
router.get('/contacts', authenticate, (req, res) => {
  const { search = '', status = '', owner = '' } = req.query;
  const clauses = [];
  const params = [];
  if (search) {
    clauses.push('(c.name LIKE ? OR c.company LIKE ? OR c.email LIKE ?)');
    const s = `%${search}%`;
    params.push(s, s, s);
  }
  if (status) {
    clauses.push('c.status = ?');
    params.push(status);
  }
  if (owner) {
    clauses.push('c.owner_id = ?');
    params.push(Number(owner));
  }
  const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
  // Cursor pagination — `cursor` is the id of the oldest row already seen.
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 200);
  const cursor = Number(req.query.cursor) || 0;
  const cursorClause = cursor ? `${clauses.length ? 'AND' : 'WHERE'} c.id < ?` : '';
  const paramsWithCursor = cursor ? [...params, cursor] : [...params];
  const total = db.prepare(`SELECT COUNT(*) c FROM contacts c ${where}`).get(...params).c;
  const rows = db
    .prepare(
      `SELECT c.*, e.name AS owner_name
       FROM contacts c LEFT JOIN employees e ON e.id = c.owner_id
       ${where} ${cursorClause} ORDER BY c.id DESC LIMIT ?`
    )
    .all(...paramsWithCursor, limit + 1);
  const hasMore = rows.length > limit;
  const page = (hasMore ? rows.slice(0, limit) : rows).map((c) => ({
    ...c,
    custom_fields: parseStored(c.custom_fields),
  }));
  res.json({ contacts: page, total, nextCursor: hasMore ? page[page.length - 1].id : null });
});

router.post('/contacts', authenticate, requireMember, (req, res) => {
  const { name, company, email, phone, status, tags, notes, owner_id, custom_fields } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: 'Contact name is required.' });
  const safeStatus = CONTACT_STATUSES.includes(status) ? status : 'lead';
  const cf = validateCustomFields('contact', custom_fields);
  if (!cf.ok) return res.status(400).json({ error: cf.error });
  const info = db
    .prepare(
      `INSERT INTO contacts (name, company, email, phone, owner_id, status, tags, notes, custom_fields)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      name.trim(),
      company ? company.trim() : null,
      email ? email.trim() : null,
      phone ? phone.trim() : null,
      owner_id ? Number(owner_id) : req.employee.id,
      safeStatus,
      tags || null,
      notes || null,
      cf.values ? JSON.stringify(cf.values) : null
    );
  const created = db.prepare('SELECT * FROM contacts WHERE id = ?').get(info.lastInsertRowid);
  created.custom_fields = parseStored(created.custom_fields);
  addActivity('contact', `${req.employee.name} added contact ${created.name}`, req.employee.id, created.id);
  audit(req.employee, 'contact.create', 'contact', created.id, created.name);
  dispatchWebhook('contact_created', { id: created.id, name: created.name, email: created.email, company: created.company });
  res.status(201).json({ contact: created });
});

router.patch('/contacts/:id', authenticate, requireMember, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Contact not found.' });
  const b = req.body || {};
  const name = b.name !== undefined ? String(b.name).trim() : existing.name;
  const company = b.company !== undefined ? (b.company ? String(b.company).trim() : null) : existing.company;
  const email = b.email !== undefined ? (b.email ? String(b.email).trim() : null) : existing.email;
  const phone = b.phone !== undefined ? (b.phone ? String(b.phone).trim() : null) : existing.phone;
  const status = b.status !== undefined && CONTACT_STATUSES.includes(b.status) ? b.status : existing.status;
  const tags = b.tags !== undefined ? (b.tags || null) : existing.tags;
  const notes = b.notes !== undefined ? (b.notes || null) : existing.notes;
  const owner_id = b.owner_id !== undefined ? (b.owner_id ? Number(b.owner_id) : null) : existing.owner_id;
  let custom_fields = existing.custom_fields;
  if (b.custom_fields !== undefined) {
    const cf = validateCustomFields('contact', b.custom_fields);
    if (!cf.ok) return res.status(400).json({ error: cf.error });
    custom_fields = cf.values ? JSON.stringify(cf.values) : null;
  }
  db.prepare(
    `UPDATE contacts SET name=?, company=?, email=?, phone=?, status=?, tags=?, notes=?, owner_id=?, custom_fields=? WHERE id=?`
  ).run(name, company, email, phone, status, tags, notes, owner_id, custom_fields, id);
  addActivity('contact', `${req.employee.name} updated contact ${name}`, req.employee.id, id);
  audit(req.employee, 'contact.update', 'contact', id, `fields: ${Object.keys(b).join(',')}`);
  const updated = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
  updated.custom_fields = parseStored(updated.custom_fields);
  res.json({ contact: updated });
});

router.delete('/contacts/:id', authenticate, requireMember, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Contact not found.' });
  db.prepare('DELETE FROM contacts WHERE id = ?').run(id);
  addActivity('contact', `${req.employee.name} deleted contact ${existing.name}`, req.employee.id);
  audit(req.employee, 'contact.delete', 'contact', id, existing.name);
  res.json({ ok: true });
});

// Contact timeline: creation, linked deals and matching activity entries (newest first).
router.get('/contacts/:id/timeline', authenticate, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid contact id.' });
  const contact = db.prepare('SELECT id, name, created_at FROM contacts WHERE id = ?').get(id);
  if (!contact) return res.status(404).json({ error: 'Contact not found.' });

  const events = [
    { kind: 'created', at: contact.created_at, text: `Contact ${contact.name} added` },
  ];

  const deals = db
    .prepare('SELECT id, title, stage, amount, currency, created_at FROM deals WHERE contact_id = ? ORDER BY created_at DESC')
    .all(id);
  for (const d of deals) {
    events.push({
      kind: 'deal', at: d.created_at,
      text: `Deal "${d.title}" opened · ${d.stage} · ${d.currency || 'USD'} ${Number(d.amount || 0).toLocaleString('en-US')}`,
    });
  }

  // Timeline events: rows explicitly linked to this contact (rename-proof),
  // plus legacy free-text matches for activities logged before the FK existed.
  const linked = db
    .prepare(
      `SELECT a.id, a.type, a.message, a.created_at, e.name AS employee_name FROM activities a
       LEFT JOIN employees e ON e.id = a.employee_id
       WHERE a.contact_id = ? ORDER BY a.id DESC LIMIT 50`
    )
    .all(id);
  const seen = new Set(linked.map((m) => m.id));
  const legacy = db
    .prepare(
      `SELECT a.id, a.type, a.message, a.created_at, e.name AS employee_name FROM activities a
       LEFT JOIN employees e ON e.id = a.employee_id
       WHERE a.contact_id IS NULL AND a.message LIKE ? ESCAPE '\\' ORDER BY a.id DESC LIMIT 50`
    )
    .all(`%${String(contact.name).replace(/[\\%_]/g, (m) => '\\' + m)}%`)
    .filter((m) => !seen.has(m.id));
  for (const m of [...linked, ...legacy]) {
    events.push({ kind: m.type, at: m.created_at, text: m.message, by: m.employee_name });
  }

  events.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  res.json({ timeline: events.slice(0, 50) });
});

// ----------------------------- Deals -----------------------------
router.get('/deals', authenticate, (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 500, 1), 1000);
  const cursor = Number(req.query.cursor) || 0;
  const cursorClause = cursor ? 'WHERE d.id < ?' : '';
  const rows = db
    .prepare(
      `SELECT d.*, c.name AS contact_name, e.name AS owner_name
       FROM deals d
       LEFT JOIN contacts c ON c.id = d.contact_id
       LEFT JOIN employees e ON e.id = d.owner_id
       ${cursorClause} ORDER BY d.id DESC LIMIT ?`
    )
    .all(...(cursor ? [cursor, limit + 1] : [limit + 1]));
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  res.json({ deals: page, nextCursor: hasMore ? page[page.length - 1].id : null });
});

router.post('/deals', authenticate, requireMember, (req, res) => {
  const { title, contact_id, stage, amount, currency, close_date, owner_id } = req.body || {};
  if (!title || !title.trim()) return res.status(400).json({ error: 'Deal title is required.' });
  const safeStage = DEAL_STAGES.includes(stage) ? stage : 'new';
  const info = db
    .prepare(
      `INSERT INTO deals (title, contact_id, owner_id, stage, amount, currency, close_date)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      title.trim(),
      contact_id ? Number(contact_id) : null,
      owner_id ? Number(owner_id) : req.employee.id,
      safeStage,
      Number(amount) || 0,
      currency || 'USD',
      close_date || null
    );
  const created = db.prepare('SELECT * FROM deals WHERE id = ?').get(info.lastInsertRowid);
  addActivity('deal', `${req.employee.name} created deal ${created.title}`, req.employee.id);
  audit(req.employee, 'deal.create', 'deal', created.id, created.title);
  dispatchWebhook('deal_created', { id: created.id, title: created.title, stage: created.stage, amount: created.amount, currency: created.currency, contact_id: created.contact_id });
  if (['won', 'lost'].includes(created.stage) && created.owner_id && created.owner_id !== req.employee.id) {
    notify({
      employeeId: created.owner_id, type: created.stage === 'won' ? 'deal_won' : 'deal_lost',
      title: `Deal ${created.stage}: ${created.title}`,
      body: `${req.employee.name} marked it ${created.stage}`,
      link: '/pipeline', entityType: 'deal', entityId: created.id,
    });
  }
  res.status(201).json({ deal: created });
});

router.patch('/deals/:id', authenticate, requireMember, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM deals WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Deal not found.' });
  const b = req.body || {};
  const title = b.title !== undefined ? String(b.title).trim() : existing.title;
  const contact_id = b.contact_id !== undefined ? (b.contact_id ? Number(b.contact_id) : null) : existing.contact_id;
  const stage = b.stage !== undefined && DEAL_STAGES.includes(b.stage) ? b.stage : existing.stage;
  const amount = b.amount !== undefined ? Number(b.amount) || 0 : existing.amount;
  const currency = b.currency !== undefined ? b.currency : existing.currency;
  const close_date = b.close_date !== undefined ? (b.close_date || null) : existing.close_date;
  const owner_id = b.owner_id !== undefined ? (b.owner_id ? Number(b.owner_id) : null) : existing.owner_id;
  db.prepare(
    `UPDATE deals SET title=?, contact_id=?, stage=?, amount=?, currency=?, close_date=?, owner_id=? WHERE id=?`
  ).run(title, contact_id, stage, amount, currency, close_date, owner_id, id);
  addActivity('deal', `${req.employee.name} moved deal ${title} to ${stage}`, req.employee.id);
  audit(req.employee, 'deal.update', 'deal', id, `stage=${stage}${existing.stage !== stage ? ` (was ${existing.stage})` : ''}`);
  if (stage !== existing.stage && ['won', 'lost'].includes(stage)) {
    const notifyOwner = owner_id !== undefined ? owner_id : existing.owner_id;
    if (notifyOwner && notifyOwner !== req.employee.id) {
      notify({
        employeeId: notifyOwner, type: stage === 'won' ? 'deal_won' : 'deal_lost',
        title: `Deal ${stage}: ${title}`,
        body: `${req.employee.name} marked it ${stage}`,
        link: '/pipeline', entityType: 'deal', entityId: id,
      });
    }
  }
  res.json({ deal: db.prepare('SELECT * FROM deals WHERE id = ?').get(id) });
});

router.delete('/deals/:id', authenticate, requireMember, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM deals WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Deal not found.' });
  db.prepare('DELETE FROM deals WHERE id = ?').run(id);
  addActivity('deal', `${req.employee.name} deleted deal ${existing.title}`, req.employee.id);
  audit(req.employee, 'deal.delete', 'deal', id, existing.title);
  res.json({ ok: true });
});

// ----------------------------- Tasks -----------------------------
router.get('/tasks', authenticate, (req, res) => {
  const { assignee = '', status = '' } = req.query;
  const clauses = [];
  const params = [];
  if (assignee) {
    clauses.push('t.assignee_id = ?');
    params.push(Number(assignee));
  }
  if (status) {
    clauses.push('t.status = ?');
    params.push(status);
  }
  const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
  const rows = db
    .prepare(
      `SELECT t.*, a.name AS assignee_name, c.name AS creator_name
       FROM tasks t
       LEFT JOIN employees a ON a.id = t.assignee_id
       LEFT JOIN employees c ON c.id = t.created_by
       ${where} ORDER BY
         CASE t.status WHEN 'done' THEN 1 ELSE 0 END,
         CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
         t.due_date ASC LIMIT 500`
    )
    .all(...params);
  res.json({ tasks: rows });
});

router.post('/tasks', authenticate, requireMember, (req, res) => {
  const { title, description, assignee_id, due_date, priority } = req.body || {};
  if (!title || !title.trim()) return res.status(400).json({ error: 'Task title is required.' });
  const safePriority = TASK_PRIORITIES.includes(priority) ? priority : 'normal';
  const info = db
    .prepare(
      `INSERT INTO tasks (title, description, assignee_id, created_by, due_date, priority, status)
       VALUES (?, ?, ?, ?, ?, ?, 'open')`
    )
    .run(
      title.trim(),
      description || null,
      assignee_id ? Number(assignee_id) : null,
      req.employee.id,
      due_date || null,
      safePriority
    );
  const created = db.prepare('SELECT * FROM tasks WHERE id = ?').get(info.lastInsertRowid);
  audit(req.employee, 'task.create', 'task', created.id, created.title);
  const who = ownerName(created.assignee_id);
  addActivity('task', `${req.employee.name} assigned task "${created.title}"${who ? ' to ' + who : ''}`, req.employee.id);
  if (created.assignee_id && created.assignee_id !== req.employee.id) {
    notify({
      employeeId: created.assignee_id, type: 'task_assigned',
      title: `New task: ${created.title}`,
      body: `${req.employee.name} assigned it to you${created.due_date ? ' · due ' + created.due_date : ''}`,
      link: '/tasks', entityType: 'task', entityId: created.id,
    });
  }
  res.status(201).json({ task: created });
});

router.patch('/tasks/:id', authenticate, requireMember, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Task not found.' });
  const b = req.body || {};
  const title = b.title !== undefined ? String(b.title).trim() : existing.title;
  const description = b.description !== undefined ? (b.description || null) : existing.description;
  const assignee_id = b.assignee_id !== undefined ? (b.assignee_id ? Number(b.assignee_id) : null) : existing.assignee_id;
  const due_date = b.due_date !== undefined ? (b.due_date || null) : existing.due_date;
  const priority = b.priority !== undefined && TASK_PRIORITIES.includes(b.priority) ? b.priority : existing.priority;
  const status = b.status !== undefined && TASK_STATUSES.includes(b.status) ? b.status : existing.status;
  db.prepare(
    `UPDATE tasks SET title=?, description=?, assignee_id=?, due_date=?, priority=?, status=? WHERE id=?`
  ).run(title, description, assignee_id, due_date, priority, status, id);
  addActivity('task', `${req.employee.name} updated task "${title}"`, req.employee.id);
  audit(req.employee, 'task.update', 'task', id, `status=${status} priority=${priority}`);
  if (assignee_id && assignee_id !== existing.assignee_id && assignee_id !== req.employee.id) {
    notify({
      employeeId: assignee_id, type: 'task_assigned',
      title: `Task assigned to you: ${title}`,
      body: `${req.employee.name} reassigned it${due_date ? ' · due ' + due_date : ''}`,
      link: '/tasks', entityType: 'task', entityId: id,
    });
  }
  res.json({ task: db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) });
});

router.delete('/tasks/:id', authenticate, requireMember, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Task not found.' });
  db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
  audit(req.employee, 'task.delete', 'task', id, existing.title);
  addActivity('task', `${req.employee.name} removed task "${existing.title}"`, req.employee.id);
  res.json({ ok: true });
});

// ----------------------------- Dashboard -----------------------------
router.get('/dashboard', authenticate, (req, res) => {
  const stats = {};
  stats.totalContacts = db.prepare('SELECT COUNT(*) c FROM contacts').get().c;
  stats.activeLeads = db.prepare("SELECT COUNT(*) c FROM contacts WHERE status IN ('lead','prospect')").get().c;
  stats.openDeals = db.prepare("SELECT COUNT(*) c FROM deals WHERE stage NOT IN ('won','lost')").get().c;
  stats.openTasks = db.prepare("SELECT COUNT(*) c FROM tasks WHERE status != 'done'").get().c;

  const won = db.prepare("SELECT COALESCE(SUM(amount),0) v FROM deals WHERE stage='won'").get().v;
  const pipeline = db.prepare("SELECT COALESCE(SUM(amount),0) v FROM deals WHERE stage NOT IN ('won','lost')").get().v;
  stats.revenueWon = won;
  stats.pipelineValue = pipeline;

  // Tasks due soon (next 7 days) for current user
  const myTasks = db
    .prepare(
      `SELECT id, title, due_date, priority, status FROM tasks
       WHERE assignee_id = ? AND status != 'done' ORDER BY due_date ASC LIMIT 5`
    )
    .all(req.employee.id);

  // Pipeline by stage
  const byStage = db
    .prepare(
      `SELECT stage, COUNT(*) c, COALESCE(SUM(amount),0) value
       FROM deals GROUP BY stage`
    )
    .all();

  // Contacts by status
  const byStatus = db
    .prepare(`SELECT status, COUNT(*) c FROM contacts GROUP BY status`)
    .all();

  // Recent activity
  const activity = db
    .prepare(
      `SELECT a.*, e.name AS employee_name FROM activities a
       LEFT JOIN employees e ON e.id = a.employee_id
       ORDER BY a.created_at DESC LIMIT 8`
    )
    .all();

  // Personal briefing — what *this* employee owns (shown to both roles)
  const today = new Date().toISOString().slice(0, 10);
  const myStats = {};
  myStats.openTasks = db
    .prepare("SELECT COUNT(*) c FROM tasks WHERE assignee_id = ? AND status != 'done'")
    .get(req.employee.id).c;
  myStats.overdue = db
    .prepare(
      "SELECT COUNT(*) c FROM tasks WHERE assignee_id = ? AND status != 'done' AND due_date IS NOT NULL AND due_date < ?"
    )
    .get(req.employee.id, today).c;
  myStats.openDeals = db
    .prepare("SELECT COUNT(*) c FROM deals WHERE owner_id = ? AND stage NOT IN ('won','lost')")
    .get(req.employee.id).c;
  myStats.pipelineValue = db
    .prepare("SELECT COALESCE(SUM(amount),0) v FROM deals WHERE owner_id = ? AND stage NOT IN ('won','lost')")
    .get(req.employee.id).v;
  myStats.wonValue = db
    .prepare("SELECT COALESCE(SUM(amount),0) v FROM deals WHERE owner_id = ? AND stage = 'won'")
    .get(req.employee.id).v;

  // Team scoreboard — only the workspace owner (admin) sees everyone's numbers
  let team = null;
  if (req.employee.role === 'admin') {
    team = db
      .prepare(
        `SELECT e.id, e.employee_id, e.name, e.role,
                (SELECT COUNT(*) FROM deals d WHERE d.owner_id = e.id AND d.stage NOT IN ('won','lost')) AS openDeals,
                (SELECT COALESCE(SUM(amount),0) FROM deals d WHERE d.owner_id = e.id AND d.stage = 'won') AS wonValue,
                (SELECT COUNT(*) FROM tasks t WHERE t.assignee_id = e.id AND t.status != 'done') AS openTasks
         FROM employees e
         WHERE e.status = 'active'
         ORDER BY wonValue DESC, openDeals DESC
         LIMIT 10`
      )
      .all();
  }

  res.json({ stats, myTasks, byStage, byStatus, activity, myStats, team });
});

// ----------------------------- Bulk contact actions -----------------------------
router.post('/contacts/bulk', authenticate, requireMember, (req, res) => {
  const { ids, action, value } = req.body || {};
  const idList = Array.isArray(ids)
    ? [...new Set(ids.map(Number).filter((n) => Number.isFinite(n) && n > 0))].slice(0, 500)
    : [];
  if (!idList.length) return res.status(400).json({ error: 'No contact ids provided.' });
  if (!['assign', 'status', 'tag', 'delete'].includes(action)) {
    return res.status(400).json({ error: 'Unsupported action. Use assign, status, tag or delete.' });
  }

  // Validate everything BEFORE mutating so a bad request touches nothing.
  let owner = null;
  if (action === 'assign') {
    if (value !== null && value !== '') {
      owner = Number(value);
      if (!Number.isFinite(owner)) return res.status(400).json({ error: 'Invalid owner id.' });
      const exists = db.prepare('SELECT id FROM employees WHERE id = ?').get(owner);
      if (!exists) return res.status(400).json({ error: 'Owner not found.' });
    }
  } else if (action === 'status') {
    if (!CONTACT_STATUSES.includes(value)) {
      return res.status(400).json({ error: `Status must be one of: ${CONTACT_STATUSES.join(', ')}` });
    }
  } else if (action === 'tag') {
    if (!value || !String(value).trim()) return res.status(400).json({ error: 'Tag value is required.' });
  }

  let affected = 0;
  withTransaction(() => {
    if (action === 'delete') {
      const stmt = db.prepare('DELETE FROM contacts WHERE id = ?');
      for (const id of idList) affected += stmt.run(id).changes;
      return;
    }
    if (action === 'assign') {
      const stmt = db.prepare('UPDATE contacts SET owner_id = ? WHERE id = ?');
      for (const id of idList) affected += stmt.run(owner, id).changes;
      return;
    }
    if (action === 'status') {
      const stmt = db.prepare('UPDATE contacts SET status = ? WHERE id = ?');
      for (const id of idList) affected += stmt.run(value, id).changes;
      return;
    }
    // tag — merge + dedupe comma-separated tags per contact
    const tag = String(value).trim();
    const getStmt = db.prepare('SELECT tags FROM contacts WHERE id = ?');
    const setStmt = db.prepare('UPDATE contacts SET tags = ? WHERE id = ?');
    for (const id of idList) {
      const row = getStmt.get(id);
      if (!row) continue;
      const tags = String(row.tags || '')
        .split(',').map((t) => t.trim()).filter(Boolean);
      if (!tags.includes(tag)) tags.push(tag);
      setStmt.run(tags.join(','), id);
      affected += 1;
    }
  });

  addActivity(
    'contact',
    `${req.employee.name} bulk ${action} on ${affected} contact(s)${action === 'tag' ? ` (tag: ${String(value).trim()})` : ''}`,
    req.employee.id
  );
  audit(req.employee, 'contact.bulk', 'contact', null, `${action} x${affected}${action === 'assign' ? ` owner=${value}` : ''}${action === 'status' ? ` status=${value}` : ''} [ids:${idList.join(',')}]`);
  res.json({ ok: true, affected });
});

module.exports = router;
