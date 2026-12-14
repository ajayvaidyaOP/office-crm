/**
 * Employee administration (admin only).
 * Admins create employee IDs + PINs, reset PINs, and manage status. The raw PIN
 * is only returned at creation / reset time and is never stored in plaintext.
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const router = express.Router();
const { db, nextEmployeeId, addActivity, audit } = require('../db');
const { authenticate, requireRole, publicEmployee } = require('../middleware');

function generatePin() {
  // 6-digit human-friendly PIN
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

// GET /api/employees  (admin only — full detail)
router.get('/', authenticate, requireRole('admin'), (req, res) => {
  const rows = db
    .prepare(
      `SELECT id, employee_id, name, email, role, status, created_at FROM employees ORDER BY created_at ASC`
    )
    .all();
  res.json({ employees: rows });
});

// GET /api/employees/public  (any signed-in member — minimal fields for pickers)
router.get('/public', authenticate, (req, res) => {
  const rows = db
    .prepare(`SELECT id, name, employee_id, role, status FROM employees WHERE status='active' ORDER BY name ASC`)
    .all();
  res.json({ employees: rows });
});

// POST /api/employees  ->  create employee, returns generated id + pin
router.post('/', authenticate, requireRole('admin'), (req, res) => {
  const { name, email, role } = req.body || {};
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Employee name is required.' });
  }
  const empRole = ['admin', 'viewer'].includes(role) ? role : 'employee';
  const employeeId = nextEmployeeId();
  const pin = generatePin();
  const pin_hash = bcrypt.hashSync(pin, 10);

  const info = db
    .prepare(
      `INSERT INTO employees (employee_id, name, email, role, pin_hash, status)
       VALUES (?, ?, ?, ?, ?, 'active')`
    )
    .run(employeeId, name.trim(), email ? email.trim() : null, empRole, pin_hash);

  const created = db.prepare('SELECT * FROM employees WHERE id = ?').get(info.lastInsertRowid);
  addActivity('employee', `${req.employee.name} added ${created.name} (${employeeId})`, req.employee.id);
  audit(req.employee, 'employee.create', 'employee', created.id, `${employeeId} role=${empRole}`);

  // Return the plaintext PIN exactly once, for the admin to share securely.
  res.status(201).json({
    employee: publicEmployee(created),
    credentials: { employeeId, pin },
  });
});

// POST /api/employees/:id/reset-pin  ->  returns new pin
router.post('/:id/reset-pin', authenticate, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(id);
  if (!employee) return res.status(404).json({ error: 'Employee not found.' });

  const pin = generatePin();
  const pin_hash = bcrypt.hashSync(pin, 10);
  db.prepare('UPDATE employees SET pin_hash = ?, token_version = token_version + 1 WHERE id = ?').run(pin_hash, id);
  addActivity('employee', `${req.employee.name} reset PIN for ${employee.name}`, req.employee.id);
  audit(req.employee, 'employee.reset_pin', 'employee', employee.id, employee.employee_id);

  res.json({ credentials: { employeeId: employee.employee_id, pin } });
});

// PATCH /api/employees/:id  ->  update profile / status
router.patch('/:id', authenticate, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(id);
  if (!employee) return res.status(404).json({ error: 'Employee not found.' });

  const { name, email, role, status } = req.body || {};
  const nextName = name !== undefined ? String(name).trim() : employee.name;
  const nextEmail = email !== undefined ? (email ? String(email).trim() : null) : employee.email;
  const nextRole = role !== undefined ? (['admin', 'viewer'].includes(role) ? role : 'employee') : employee.role;
  let nextStatus = employee.status;
  if (status !== undefined && ['active', 'inactive'].includes(status)) {
    nextStatus = status;
  }

  // Prevent an admin from deactivating the last active admin.
  if (nextStatus === 'inactive' && employee.role === 'admin') {
    const activeAdmins = db
      .prepare("SELECT COUNT(*) AS c FROM employees WHERE role='admin' AND status='active'")
      .get().c;
    if (activeAdmins <= 1) {
      return res.status(400).json({ error: 'Cannot deactivate the last active admin.' });
    }
  }

  db.prepare(
    `UPDATE employees SET name=?, email=?, role=?, status=? WHERE id=?`
  ).run(nextName, nextEmail, nextRole, nextStatus, id);

  addActivity('employee', `${req.employee.name} updated ${employee.name}`, req.employee.id);
  audit(req.employee, 'employee.update', 'employee', employee.id, `role=${nextRole}${nextRole !== employee.role ? ` (was ${employee.role})` : ''} status=${nextStatus}`);
  const updated = db.prepare('SELECT * FROM employees WHERE id = ?').get(id);
  res.json({ employee: publicEmployee(updated) });
});

// DELETE /api/employees/:id  ->  deactivate (soft delete)
router.delete('/:id', authenticate, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(id);
  if (!employee) return res.status(404).json({ error: 'Employee not found.' });
  if (employee.id === req.employee.id) {
    return res.status(400).json({ error: 'You cannot deactivate your own account.' });
  }
  if (employee.role === 'admin') {
    const activeAdmins = db
      .prepare("SELECT COUNT(*) AS c FROM employees WHERE role='admin' AND status='active'")
      .get().c;
    if (activeAdmins <= 1) {
      return res.status(400).json({ error: 'Cannot remove the last active admin.' });
    }
  }
  db.prepare("UPDATE employees SET status='inactive' WHERE id=?").run(id);
  addActivity('employee', `${req.employee.name} deactivated ${employee.name}`, req.employee.id);
  audit(req.employee, 'employee.deactivate', 'employee', employee.id, employee.employee_id);
  res.json({ ok: true });
});

module.exports = router;
