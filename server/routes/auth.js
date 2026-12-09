/**
 * Authentication routes: login with employee ID + PIN, current user, change PIN.
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const router = express.Router();
const { db, addActivity, audit } = require('../db');
const { signToken, authenticate, publicEmployee, TOKEN_COOKIE } = require('../middleware');

function sessionCookie(req, token, maxAgeSeconds) {
  // HTTPS previews/iframes need SameSite=None + Secure so the cookie is
  // accepted and sent cross-site; plain HTTP (local dev) uses Lax.
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${TOKEN_COOKIE}=${token || ''}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    `SameSite=${secure ? 'None' : 'Lax'}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

// POST /api/auth/login  ->  { token, employee }
router.post('/login', (req, res) => {
  const { employeeId, pin } = req.body || {};
  if (!employeeId || !pin) {
    return res.status(400).json({ error: 'Employee ID and PIN are required.' });
  }

  const employee = db
    .prepare('SELECT * FROM employees WHERE employee_id = ? COLLATE NOCASE')
    .get(String(employeeId).trim());

  // Constant-time-ish comparison via bcrypt; generic error to avoid enumeration.
  if (!employee || !bcrypt.compareSync(String(pin), employee.pin_hash)) {
    return res.status(401).json({ error: 'Invalid employee ID or PIN.' });
  }
  if (employee.status !== 'active') {
    return res.status(403).json({ error: 'This account has been deactivated.' });
  }

  const token = signToken(employee);
  addActivity('login', `${employee.name} signed in`, employee.id);
  // Also set an HttpOnly session cookie so embedded/preview browsers keep the
  // session even when Authorization headers can't be used.
  res.setHeader('Set-Cookie', sessionCookie(req, token, 12 * 60 * 60));
  res.json({ token, employee: publicEmployee(employee) });
});

// POST /api/auth/logout  ->  clear the session cookie
router.post('/logout', (req, res) => {
  res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
  res.json({ ok: true });
});

// GET /api/auth/me  ->  current employee
router.get('/me', authenticate, (req, res) => {
  res.json({ employee: req.employee });
});

// POST /api/auth/change-pin  ->  update own PIN
router.post('/change-pin', authenticate, (req, res) => {
  const { currentPin, newPin } = req.body || {};
  if (!currentPin || !newPin) {
    return res.status(400).json({ error: 'Current and new PIN are required.' });
  }
  if (!/^\d{4,8}$/.test(String(newPin))) {
    return res.status(400).json({ error: 'PIN must be 4 to 8 digits.' });
  }
  const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(req.employee.id);
  if (!bcrypt.compareSync(String(currentPin), employee.pin_hash)) {
    return res.status(400).json({ error: 'Current PIN is incorrect.' });
  }
  const pin_hash = bcrypt.hashSync(String(newPin), 10);
  db.prepare('UPDATE employees SET pin_hash = ? WHERE id = ?').run(pin_hash, employee.id);
  addActivity('employee', `${employee.name} changed their PIN`, employee.id);
  audit(req.employee, 'auth.change_pin', 'employee', employee.id, employee.employee_id);
  res.json({ ok: true });
});

module.exports = router;
