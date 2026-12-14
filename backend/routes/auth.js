/**
 * Authentication routes: login with employee ID + PIN, optional TOTP MFA,
 * current user, change PIN and session revocation.
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const qrcode = require('qrcode');
const router = express.Router();
const { db, addActivity, audit } = require('../db');
const { signToken, authenticate, publicEmployee, JWT_SECRET, TOKEN_COOKIE } = require('../middleware');
const { generateSecret, verifyTOTP, otpauthUri } = require('../totp');
const { generateRecoveryCodes, hashCodes, normalizeCode } = require('../recoverycodes');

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

function issueSession(req, res, employee, { activity } = {}) {
  const token = signToken(employee);
  if (activity) addActivity('login', activity, employee.id);
  res.setHeader('Set-Cookie', sessionCookie(req, token, 12 * 60 * 60));
  res.json({ token, employee: publicEmployee(employee) });
}

// POST /api/auth/login  ->  { token, employee } | { mfa_required, mfa_token }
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

  // MFA gate: correct PIN is not enough — a second factor is required.
  if (employee.mfa_enabled) {
    const mfaToken = jwt.sign(
      { sub: employee.id, scope: 'mfa' },
      JWT_SECRET,
      { expiresIn: '5m' } // single narrow purpose; full token issued only after the code verifies
    );
    return res.json({ mfa_required: true, mfa_token: mfaToken });
  }

  issueSession(req, res, employee, { activity: `${employee.name} signed in` });
});

// POST /api/auth/mfa/verify  ->  exchange the short-lived MFA token + code for a session
router.post('/mfa/verify', (req, res) => {
  const { mfa_token, code } = req.body || {};
  if (!mfa_token || !code) {
    return res.status(400).json({ error: 'MFA token and code are required.' });
  }
  let payload = null;
  try {
    payload = jwt.verify(String(mfa_token), JWT_SECRET);
  } catch (_) {
    return res.status(401).json({ error: 'MFA session expired. Please sign in again.' });
  }
  if (!payload || payload.scope !== 'mfa') {
    return res.status(401).json({ error: 'Invalid MFA token.' });
  }
  const employee = db.prepare('SELECT * FROM employees WHERE id = ?').get(payload.sub);
  if (!employee || employee.status !== 'active' || !employee.mfa_enabled || !employee.mfa_secret) {
    return res.status(401).json({ error: 'MFA is not available for this account.' });
  }
  let recoveryUsed = false;
  if (!verifyTOTP(employee.mfa_secret, code)) {
    const normalized = normalizeCode(code);
    const unused = normalized
      ? db.prepare('SELECT id, code_hash FROM employee_recovery_codes WHERE employee_id = ? AND used_at IS NULL').all(employee.id)
      : [];
    let matched = null;
    for (const row of unused) {
      if (bcrypt.compareSync(normalized, row.code_hash)) { matched = row; break; }
    }
    if (!matched) {
      return res.status(401).json({ error: 'Invalid authentication code.' });
    }
    db.prepare('UPDATE employee_recovery_codes SET used_at = datetime(\'now\') WHERE id = ?').run(matched.id);
    recoveryUsed = true;
    audit(employee, 'auth.recovery_code_used', 'employee', employee.id, employee.employee_id);
  }
  const token = signToken(employee);
  addActivity('login', `${employee.name} signed in (MFA${recoveryUsed ? ', recovery code' : ''})`, employee.id);
  res.setHeader('Set-Cookie', sessionCookie(req, token, 12 * 60 * 60));
  const remaining = db
    .prepare('SELECT COUNT(*) c FROM employee_recovery_codes WHERE employee_id = ? AND used_at IS NULL')
    .get(employee.id).c;
  res.json({ token, employee: publicEmployee(employee), recovery_used: recoveryUsed || undefined, recovery_remaining: remaining });
});

// POST /api/auth/mfa/enroll  ->  generate (but do not enable) a TOTP secret
router.post('/mfa/enroll', authenticate, async (req, res) => {
  const existing = db.prepare('SELECT mfa_enabled FROM employees WHERE id = ?').get(req.employee.id);
  if (existing && existing.mfa_enabled) {
    return res.status(400).json({ error: 'MFA is already enabled. Disable it first to re-enroll.' });
  }
  const secret = generateSecret();
  db.prepare('UPDATE employees SET mfa_secret = ? WHERE id = ?').run(secret, req.employee.id);
  const employee = db.prepare('SELECT employee_id FROM employees WHERE id = ?').get(req.employee.id);
  const otpauth = otpauthUri(secret, employee.employee_id);
  let qr = null;
  try {
    qr = await qrcode.toDataURL(otpauth, { margin: 1, width: 220 });
  } catch (err) {
    console.error('qr generation failed:', err.message);
  }
  res.json({ secret, otpauth, qr });
});

// POST /api/auth/mfa/enable  ->  confirm the code from the authenticator app
router.post('/mfa/enable', authenticate, (req, res) => {
  const { code } = req.body || {};
  const employee = db.prepare('SELECT mfa_secret, mfa_enabled FROM employees WHERE id = ?').get(req.employee.id);
  if (!employee || !employee.mfa_secret) {
    return res.status(400).json({ error: 'Enroll first to generate a secret.' });
  }
  if (employee.mfa_enabled) {
    return res.status(400).json({ error: 'MFA is already enabled.' });
  }
  if (!verifyTOTP(employee.mfa_secret, code)) {
    return res.status(401).json({ error: 'Invalid authentication code — check your authenticator app.' });
  }
  db.prepare('UPDATE employees SET mfa_enabled = 1 WHERE id = ?').run(req.employee.id);
  db.prepare('DELETE FROM employee_recovery_codes WHERE employee_id = ?').run(req.employee.id);
  const codes = generateRecoveryCodes(8);
  const insert = db.prepare('INSERT INTO employee_recovery_codes (employee_id, code_hash) VALUES (?, ?)');
  for (const h of hashCodes(codes)) insert.run(req.employee.id, h);
  addActivity('employee', `${req.employee.name} enabled two-factor authentication`, req.employee.id);
  audit(req.employee, 'auth.mfa_enable', 'employee', req.employee.id, req.employee.employee_id);
  res.json({ ok: true, recovery_codes: codes });
});

// POST /api/auth/mfa/disable  ->  requires the account PIN (not a code) to turn off
router.post('/mfa/disable', authenticate, (req, res) => {
  const { pin } = req.body || {};
  if (!pin) return res.status(400).json({ error: 'Current PIN is required to disable MFA.' });
  const employee = db.prepare('SELECT pin_hash FROM employees WHERE id = ?').get(req.employee.id);
  if (!employee || !bcrypt.compareSync(String(pin), employee.pin_hash)) {
    return res.status(400).json({ error: 'Current PIN is incorrect.' });
  }
  db.prepare('UPDATE employees SET mfa_enabled = 0, mfa_secret = NULL WHERE id = ?').run(req.employee.id);
  addActivity('employee', `${req.employee.name} disabled two-factor authentication`, req.employee.id);
  audit(req.employee, 'auth.mfa_disable', 'employee', req.employee.id, req.employee.employee_id);
  res.json({ ok: true });
});

// GET /api/auth/mfa/status
router.get('/mfa/status', authenticate, (req, res) => {
  const employee = db.prepare('SELECT mfa_enabled, mfa_secret FROM employees WHERE id = ?').get(req.employee.id);
  let recoveryRemaining = null;
  if (employee.mfa_enabled) {
    recoveryRemaining = db
      .prepare('SELECT COUNT(*) c FROM employee_recovery_codes WHERE employee_id = ? AND used_at IS NULL')
      .get(req.employee.id).c;
  }
  res.json({ enabled: !!employee.mfa_enabled, pending: !employee.mfa_enabled && !!employee.mfa_secret, recovery_remaining: recoveryRemaining });
});

// POST /api/auth/logout  ->  clear the session cookie
router.post('/logout', (req, res) => {
  res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
  res.json({ ok: true });
});

// POST /api/auth/logout-all  ->  revoke every outstanding token for this account
router.post('/logout-all', authenticate, (req, res) => {
  db.prepare('UPDATE employees SET token_version = token_version + 1 WHERE id = ?').run(req.employee.id);
  res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
  addActivity('employee', `${req.employee.name} signed out everywhere`, req.employee.id);
  audit(req.employee, 'auth.logout_all', 'employee', req.employee.id, req.employee.employee_id);
  res.json({ ok: true });
});

// GET /api/auth/me  ->  current employee
router.get('/me', authenticate, (req, res) => {
  res.json({ employee: req.employee });
});

// POST /api/auth/change-pin  ->  update own PIN; other sessions are revoked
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
  db.prepare('UPDATE employees SET pin_hash = ?, token_version = token_version + 1 WHERE id = ?').run(pin_hash, employee.id);
  const updated = db.prepare('SELECT * FROM employees WHERE id = ?').get(employee.id);
  // Issue a fresh session so the current device stays signed in while
  // every other outstanding token is revoked by the version bump.
  const token = signToken(updated);
  res.setHeader('Set-Cookie', sessionCookie(req, token, 12 * 60 * 60));
  addActivity('employee', `${employee.name} changed their PIN`, employee.id);
  audit(req.employee, 'auth.change_pin', 'employee', employee.id, employee.employee_id);
  res.json({ ok: true, token });
});

// POST /api/auth/mfa/recovery-codes — invalidate old codes, mint a fresh set of 8 (MFA must be on)
router.post('/mfa/recovery-codes', authenticate, (req, res) => {
  const employee = db.prepare('SELECT mfa_enabled FROM employees WHERE id = ?').get(req.employee.id);
  if (!employee || !employee.mfa_enabled) {
    return res.status(400).json({ error: 'MFA is not enabled for this account.' });
  }
  db.prepare('DELETE FROM employee_recovery_codes WHERE employee_id = ?').run(req.employee.id);
  const codes = generateRecoveryCodes(8);
  const insert = db.prepare('INSERT INTO employee_recovery_codes (employee_id, code_hash) VALUES (?, ?)');
  for (const h of hashCodes(codes)) insert.run(req.employee.id, h);
  audit(req.employee, 'auth.recovery_codes_regenerate', 'employee', req.employee.id, req.employee.employee_id);
  res.json({ ok: true, recovery_codes: codes });
});

module.exports = router;
