/**
 * Authentication & authorization middleware.
 *
 * PINs are verified server-side; on success we issue a stateless JWT that the
 * client sends back as a Bearer token. `requireRole` guards admin-only routes.
 */
const jwt = require('jsonwebtoken');
const { db, addActivity } = require('./db');

// A stable secret is used in development so sessions survive restarts.
// In production JWT_SECRET MUST be set — the server refuses to boot otherwise
// rather than run with a publicly-known signing secret.
const DEV_SECRET = 'office-crm-development-secret-change-me';
const JWT_SECRET = process.env.JWT_SECRET || DEV_SECRET;
if (process.env.NODE_ENV === 'production' && JWT_SECRET === DEV_SECRET) {
  // eslint-disable-next-line no-console
  console.error('FATAL: JWT_SECRET environment variable is not set.');
  console.error('Refusing to start in production with the built-in development secret.');
  process.exit(1);
}
if (JWT_SECRET === DEV_SECRET) {
  // eslint-disable-next-line no-console
  console.warn('WARNING: using the built-in development JWT secret — set JWT_SECRET before deploying.');
}
const TOKEN_TTL = '12h';
const TOKEN_COOKIE = 'office_crm_token';

function getCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch (_) {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return null;
}

function signToken(employee) {
  return jwt.sign(
    // token_version binds the token to the employee's current credential state;
    // any PIN reset / logout-all bumps it and kills outstanding sessions.
    { sub: employee.id, eid: employee.employee_id, role: employee.role, tv: employee.token_version ?? 0 },
    JWT_SECRET,
    { expiresIn: TOKEN_TTL }
  );
}

function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (_) {
    return null;
  }
}

function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : null;
  // Dual-mode auth: Bearer token first, then the HttpOnly session cookie.
  // The cookie keeps embedded/preview sessions alive when Authorization
  // headers can't traverse a proxy or storage is blocked.
  // Last resort for locked-down embedded iframes: token as a query param
  // (custom headers and cookies can both be stripped by the host page;
  // this channel cannot be filtered out by the host environment).
  let token = bearer || getCookie(req, TOKEN_COOKIE);
  if (!token && req.query && typeof req.query.access_token === 'string') {
    token = req.query.access_token;
  }
  if (!token) return res.status(401).json({ error: 'Authentication required.' });

  const payload = verifyToken(token);
  if (!payload) return res.status(401).json({ error: 'Invalid or expired session.' });

  const employee = db
    .prepare('SELECT id, employee_id, name, email, role, status, token_version, mfa_enabled FROM employees WHERE id = ?')
    .get(payload.sub);
  if (!employee) return res.status(401).json({ error: 'Account no longer exists.' });
  if (employee.status !== 'active') {
    return res.status(403).json({ error: 'This account has been deactivated.' });
  }
  if ((payload.tv ?? 0) !== (employee.token_version ?? 0)) {
    return res.status(401).json({ error: 'Session expired. Please sign in again.' });
  }

  // Strip internal counters — routes may return req.employee to clients.
  const { token_version, ...safeEmployee } = employee;
  req.employee = safeEmployee;
  next();
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.employee) return res.status(401).json({ error: 'Authentication required.' });
    if (req.employee.role !== role) {
      return res.status(403).json({ error: 'Admin access required.' });
    }
    next();
  };
}

/**
 * Read-only members ("viewer" role) can browse everything but never mutate.
 * Applied to every write route; admins and employees pass through.
 */
function requireMember(req, res, next) {
  if (!req.employee) return res.status(401).json({ error: 'Authentication required.' });
  if (req.employee.role === 'viewer') {
    return res.status(403).json({ error: 'Your role is read-only. Ask a workspace admin to enable editing.' });
  }
  next();
}

function publicEmployee(row) {
  if (!row) return null;
  // Never leak credential material or internal counters to the client.
  const { pin_hash, mfa_secret, ics_token_hash, token_version, ...rest } = row;
  return rest;
}

module.exports = { signToken, verifyToken, authenticate, requireRole, requireMember, publicEmployee, addActivity, JWT_SECRET, TOKEN_COOKIE };
