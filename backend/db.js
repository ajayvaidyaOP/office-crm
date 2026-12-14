/**
 * Database layer for Office CRM.
 *
 * Built on `node:sqlite` (Node ≥22.5, stdlib synchronous SQLite driver) —
 * real durable storage with real transactions, WAL journaling and foreign
 * keys, with zero native builds. Schema is managed by numbered, recorded
 * migrations (see `schema_migrations`) instead of ad-hoc CREATE TABLE calls,
 * so existing installs upgrade cleanly.
 *
 * The database file lives at `data/office-crm.sqlite` and can be overridden
 * with `OFFICE_CRM_DB` (used by the test-suite for throwaway databases).
 */
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.OFFICE_CRM_DATA || path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = process.env.OFFICE_CRM_DB || path.join(DATA_DIR, 'office-crm.sqlite');

let realDb = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS employees (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id   TEXT UNIQUE NOT NULL,
  name          TEXT NOT NULL,
  email         TEXT,
  role          TEXT NOT NULL DEFAULT 'employee',
  pin_hash      TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contacts (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  company       TEXT,
  email         TEXT,
  phone         TEXT,
  owner_id      INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  status        TEXT NOT NULL DEFAULT 'lead',
  tags          TEXT,
  notes         TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS deals (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  contact_id    INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
  owner_id      INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  stage         TEXT NOT NULL DEFAULT 'new',
  amount        REAL NOT NULL DEFAULT 0,
  currency      TEXT NOT NULL DEFAULT 'USD',
  close_date    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tasks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  description   TEXT,
  assignee_id   INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  created_by    INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  due_date      TEXT,
  priority      TEXT NOT NULL DEFAULT 'normal',
  status        TEXT NOT NULL DEFAULT 'open',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS activities (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  type          TEXT NOT NULL,
  message       TEXT NOT NULL,
  employee_id   INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id   INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  text          TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

/**
 * Ordered, idempotent migrations. Each runs inside its own transaction and is
 * recorded in `schema_migrations`. Never edit an already-applied migration —
 * add a new one instead.
 */
const migrations = [
  {
    version: 1,
    name: 'base_schema',
    up(db) {
      db.exec(SCHEMA);
    },
  },
  {
    version: 2,
    name: 'activity_contact_link_and_indexes',
    up(db) {
      const cols = db.prepare("SELECT name FROM pragma_table_info('activities')").all();
      const names = new Set(cols.map((c) => c.name));
      if (!names.has('contact_id')) {
        db.exec('ALTER TABLE activities ADD COLUMN contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL');
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_activities_contact ON activities(contact_id)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_activities_created ON activities(id DESC)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_contacts_created ON contacts(id DESC)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_deals_created ON deals(id DESC)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_created ON tasks(id DESC)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_deals_contact ON deals(contact_id)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id, status)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_deals_close ON deals(close_date)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date)');
    },
  },
  {
    version: 3,
    name: 'notifications',
    up(db) {
      db.exec(`
CREATE TABLE IF NOT EXISTS notifications (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id   INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  type          TEXT NOT NULL,
  title         TEXT NOT NULL,
  body          TEXT,
  link          TEXT,
  entity_type   TEXT,
  entity_id     INTEGER,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  read_at       TEXT
);
      `);
      db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(employee_id, read_at)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(employee_id, id DESC)');
    },
  },
  {
    version: 4,
    name: 'attachments',
    up(db) {
      db.exec(`
CREATE TABLE IF NOT EXISTS attachments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type   TEXT NOT NULL,
  entity_id     INTEGER NOT NULL,
  filename      TEXT NOT NULL,
  stored_name   TEXT NOT NULL UNIQUE,
  mime          TEXT,
  size          INTEGER NOT NULL,
  uploaded_by   INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
      `);
      db.exec('CREATE INDEX IF NOT EXISTS idx_attachments_entity ON attachments(entity_type, entity_id)');
    },
  },
  {
    version: 5,
    name: 'audit_log',
    up(db) {
      db.exec(`
CREATE TABLE IF NOT EXISTS audit_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id      INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  actor_name    TEXT,
  action        TEXT NOT NULL,
  entity_type   TEXT,
  entity_id     INTEGER,
  detail        TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
      `);
      db.exec('CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(id DESC)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity_type, entity_id)');
    },
  },
  {
    version: 6,
    name: 'webhooks_and_ics_token',
    up(db) {
      db.exec(`
CREATE TABLE IF NOT EXISTS webhooks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  url           TEXT NOT NULL,
  secret        TEXT NOT NULL,
  events        TEXT NOT NULL DEFAULT '*',
  active        INTEGER NOT NULL DEFAULT 1,
  created_by    INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
      `);
      const cols = db.prepare("SELECT name FROM pragma_table_info('employees')").all();
      if (!cols.some((c) => c.name === 'ics_token_hash')) {
        db.exec('ALTER TABLE employees ADD COLUMN ics_token_hash TEXT');
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_employees_ics ON employees(ics_token_hash)');
    },
  },
  {
    version: 7,
    name: 'auth_hardening_custom_fields_audit_chain',
    up(db) {
      const crypto = require('crypto');
      const empCols = new Set(db.prepare("SELECT name FROM pragma_table_info('employees')").all().map((c) => c.name));
      if (!empCols.has('token_version')) {
        db.exec('ALTER TABLE employees ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0');
      }
      if (!empCols.has('mfa_secret')) {
        db.exec('ALTER TABLE employees ADD COLUMN mfa_secret TEXT');
      }
      if (!empCols.has('mfa_enabled')) {
        db.exec('ALTER TABLE employees ADD COLUMN mfa_enabled INTEGER NOT NULL DEFAULT 0');
      }
      const contactCols = new Set(db.prepare("SELECT name FROM pragma_table_info('contacts')").all().map((c) => c.name));
      if (!contactCols.has('custom_fields')) {
        db.exec('ALTER TABLE contacts ADD COLUMN custom_fields TEXT'); // JSON object
      }
      db.exec(`
CREATE TABLE IF NOT EXISTS custom_field_defs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  entity        TEXT NOT NULL DEFAULT 'contact',
  key           TEXT NOT NULL,
  label         TEXT NOT NULL,
  type          TEXT NOT NULL DEFAULT 'text',
  options       TEXT,
  required      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (entity, key)
);
      `);
      const auditCols = new Set(db.prepare("SELECT name FROM pragma_table_info('audit_log')").all().map((c) => c.name));
      if (!auditCols.has('prev_hash')) {
        db.exec('ALTER TABLE audit_log ADD COLUMN prev_hash TEXT');
      }
      if (!auditCols.has('hash')) {
        db.exec('ALTER TABLE audit_log ADD COLUMN hash TEXT');
      }
      // Backfill the hash chain over any pre-existing rows (genesis = no previous hash).
      const rows = db.prepare('SELECT * FROM audit_log ORDER BY id ASC').all();
      const update = db.prepare('UPDATE audit_log SET prev_hash = ?, hash = ? WHERE id = ?');
      let prev = null;
      for (const r of rows) {
        if (r.hash) { prev = r.hash; continue; } // already chained (idempotent re-run)
        const payload = auditPayload(r);
        const h = crypto.createHash('sha256').update((prev || '') + '|' + payload).digest('hex');
        update.run(prev, h, r.id);
        prev = h;
      }
    },
  },
  {
    version: 8,
    name: 'mfa_recovery_codes',
    up(db) {
      db.exec(`
CREATE TABLE IF NOT EXISTS employee_recovery_codes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id   INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  code_hash     TEXT NOT NULL,
  used_at       TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
      `);
      db.exec('CREATE INDEX IF NOT EXISTS idx_recovery_codes_employee ON employee_recovery_codes(employee_id, used_at)');
    },
  },
];

function normalizeRow(row) {
  return row ? { ...row } : undefined;
}

/** Stable handle exported to the rest of the app. */
const db = {
  prepare(sql) {
    const stmt = realDb.prepare(sql);
    return {
      get(...params) {
        return normalizeRow(stmt.get(...params));
      },
      all(...params) {
        return stmt.all(...params).map(normalizeRow);
      },
      run(...params) {
        const info = stmt.run(...params);
        return { lastInsertRowid: Number(info.lastInsertRowid), changes: Number(info.changes) };
      },
    };
  },
  exec(sql) {
    return realDb.exec(sql);
  },
  /** Raw handle for the migration runner / tests only. */
  _raw() {
    return realDb;
  },
};

/** Apply any pending migrations. Called once at boot before seed(). */
function migrate() {
  realDb.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (datetime('now')))"
  );
  const applied = new Set(
    realDb.prepare('SELECT version FROM schema_migrations').all().map((r) => Number(r.version))
  );
  for (const m of migrations) {
    if (applied.has(m.version)) continue;
    realDb.exec('BEGIN');
    try {
      m.up(realDb);
      realDb.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(m.version, m.name);
      realDb.exec('COMMIT');
      console.log(`migration ${m.version} (${m.name}) applied`);
    } catch (err) {
      try {
        realDb.exec('ROLLBACK');
      } catch (_) {
        /* already aborted */
      }
      throw new Error(`Migration ${m.version} (${m.name}) failed: ${err.message}`);
    }
  }
}

/**
 * Open the database, set pragmas, apply migrations.
 * Kept async for compatibility with the existing boot sequence.
 */
async function initDb() {
  realDb = new DatabaseSync(DB_FILE);
  realDb.exec('PRAGMA journal_mode = WAL;');
  realDb.exec('PRAGMA foreign_keys = ON;');
  migrate();
}

/**
 * Generate the next sequential employee identifier, e.g. EMP001, EMP002.
 */
function nextEmployeeId() {
  const row = db.prepare("SELECT COUNT(*) AS c FROM employees WHERE employee_id LIKE 'EMP%'").get();
  const n = (row && row.c ? row.c : 0) + 1;
  return 'EMP' + String(n).padStart(3, '0');
}

function addActivity(type, message, employeeId = null, contactId = null) {
  db.prepare(
    'INSERT INTO activities (type, message, employee_id, contact_id) VALUES (?, ?, ?, ?)'
  ).run(type, message, employeeId, contactId);
}

/**
 * Record an immutable entry in the audit log. Best-effort: audit failures
 * are logged but never break the request that triggered them.
 */
/**
 * Canonical payload for one audit row. Hash chain input — must stay stable.
 * Order is fixed and `created_at` comes from the row itself.
 */
function auditPayload(row) {
  return [
    row.id,
    row.actor_id ?? '',
    row.actor_name ?? '',
    row.action,
    row.entity_type ?? '',
    row.entity_id ?? '',
    row.detail ?? '',
    row.created_at,
  ].join('|');
}

/** Recompute the whole chain; returns { ok, checked, brokenAt }. */
function verifyAuditChain() {
  const crypto = require('crypto');
  const rows = db.prepare('SELECT * FROM audit_log ORDER BY id ASC').all();
  let prev = null;
  let checked = 0;
  for (const r of rows) {
    if (!r.hash) return { ok: false, checked, brokenAt: r.id, reason: 'missing hash' };
    const h = crypto.createHash('sha256').update((prev || '') + '|' + auditPayload(r)).digest('hex');
    if (r.hash !== h) return { ok: false, checked, brokenAt: r.id, reason: 'hash mismatch' };
    if (r.prev_hash !== prev) return { ok: false, checked, brokenAt: r.id, reason: 'chain link broken' };
    prev = r.hash;
    checked++;
  }
  return { ok: true, checked };
}

function audit(actor, action, entityType = null, entityId = null, detail = null) {
  try {
    const actorId = actor && typeof actor === 'object' && actor.id ? actor.id : (typeof actor === 'number' ? actor : null);
    const actorName = actor && typeof actor === 'object' && actor.name ? actor.name : (typeof actor === 'string' ? actor : 'system');
    const info = db.prepare(
      `INSERT INTO audit_log (actor_id, actor_name, action, entity_type, entity_id, detail)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(actorId, actorName, action, entityType, entityId, detail);
    // Chain: read the row back (created_at is DB-generated), hash prev|payload.
    const row = db.prepare('SELECT * FROM audit_log WHERE id = ?').get(info.lastInsertRowid);
    const crypto = require('crypto');
    const prevForThis = db.prepare('SELECT hash FROM audit_log WHERE id < ? AND hash IS NOT NULL ORDER BY id DESC LIMIT 1').get(row.id);
    const prevHash = prevForThis ? prevForThis.hash : null;
    const h = crypto.createHash('sha256').update((prevHash || '') + '|' + auditPayload(row)).digest('hex');
    db.prepare('UPDATE audit_log SET prev_hash = ?, hash = ? WHERE id = ?').run(prevHash, h, row.id);
  } catch (err) {
    console.error('audit() failed:', err.message);
  }
}

/**
 * Queue a persistent, cross-device notification for a member.
 * Best-effort: failures must never break the request that triggered them.
 */
function notify({ employeeId, type, title, body = null, link = null, entityType = null, entityId = null }) {
  if (!employeeId) return;
  try {
    db.prepare(
      `INSERT INTO notifications (employee_id, type, title, body, link, entity_type, entity_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(employeeId, type, title, body, link, entityType, entityId);
  } catch (err) {
    console.error('notify() failed:', err.message);
  }
  // Every persisted notification doubles as a webhook event — best-effort.
  try {
    require('./webhooks').dispatchWebhook(type, { employeeId, title, body, link, entityType, entityId });
  } catch (err) {
    console.error('webhook dispatch from notify() failed:', err.message);
  }
  // ...and as a real-time push to that member's connected tabs.
  try {
    require('./sse').broadcast('notification', { type, title, body, link, entityType, entityId }, employeeId);
  } catch (err) {
    console.error('SSE broadcast from notify() failed:', err.message);
  }
}

/**
 * Run `fn` as one atomic unit. Real BEGIN/COMMIT — on any error everything
 * rolls back. Callers never need to worry about partial writes.
 */
function withTransaction(fn) {
  realDb.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    realDb.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      realDb.exec('ROLLBACK');
    } catch (_) {
      /* already aborted */
    }
    throw err;
  }
}

function seed() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM employees').get().c;
  if (count > 0) return;
  withTransaction(() => runSeed());
}

function runSeed() {
  const pinHash = (pin) => bcrypt.hashSync(String(pin), 10);

  const admin = db
    .prepare(
      `INSERT INTO employees (employee_id, name, email, role, pin_hash, status)
       VALUES (?, ?, ?, 'admin', ?, 'active')`
    )
    .run('ADM001', 'Office Admin', 'admin@office.local', pinHash('0000'));

  const adminId = admin.lastInsertRowid;
  addActivity('system', 'Workspace created. Admin account ADM001 is ready.', adminId);

  const demoEmployees = [
    ['Aarav Sharma', 'aarav@office.local'],
    ['Priya Nair', 'priya@office.local'],
    ['Rohan Mehta', 'rohan@office.local'],
    ['Sneha Iyer', 'sneha@office.local'],
  ];
  const employeeIds = [];
  for (const [name, email] of demoEmployees) {
    const id = db
      .prepare(
        `INSERT INTO employees (employee_id, name, email, role, pin_hash, status)
         VALUES (?, ?, ?, 'employee', ?, 'active')`
      )
      .run(nextEmployeeId(), name, email, pinHash('1234'))
      .lastInsertRowid;
    employeeIds.push(id);
  }

  const contacts = [
    ['Global Tech Ltd', 'Daniel Craig', 'daniel@globatech.com', '+1 212 555 0142', 'customer', 'enterprise,vip'],
    ['Bright Solutions', 'Meera Rao', 'meera@brightsolutions.io', '+1 415 555 0199', 'prospect', 'smb'],
    ['Nova Retail', 'Liam Smith', 'liam@novaretail.com', '+1 312 555 0177', 'lead', 'retail'],
    ['Summit Logistics', 'Olivia Brown', 'olivia@summitlog.com', '+1 646 555 0123', 'prospect', 'logistics'],
    ['Acme Corp', 'Noah Patel', 'noah@acme.com', '+1 206 555 0188', 'lead', 'smb'],
    ['Vertex Media', 'Emma Wilson', 'emma@vertexmedia.tv', '+1 305 555 0166', 'customer', 'media,vip'],
  ];
  const contactIds = [];
  contacts.forEach((c, i) => {
    const id = db
      .prepare(
        `INSERT INTO contacts (name, company, email, phone, owner_id, status, tags)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(c[0], c[1], c[2], c[3], employeeIds[i % employeeIds.length], c[4], c[5])
      .lastInsertRowid;
    contactIds.push(id);
  });

  const deals = [
    ['Annual Software License', 0, 'won', 48000, '2026-11-30'],
    ['Onboarding Package', 1, 'qualified', 12000, '2026-12-20'],
    ['Pilot Integration', 2, 'contacted', 8000, '2027-01-15'],
    ['Enterprise Renewal', 3, 'proposal', 96000, '2027-02-10'],
    ['Support Retainer', 4, 'new', 6000, '2027-01-05'],
    ['Media Campaign', 5, 'won', 22000, '2026-10-15'],
  ];
  for (const [title, ci, stage, amount, close] of deals) {
    db.prepare(
      `INSERT INTO deals (title, contact_id, owner_id, stage, amount, currency, close_date)
       VALUES (?, ?, ?, ?, ?, 'USD', ?)`
    ).run(title, contactIds[ci], employeeIds[ci % employeeIds.length], stage, amount, close);
  }

  const tasks = [
    ['Send proposal to Bright Solutions', 1, 'high', 'open', '2026-12-12'],
    ['Follow up with Nova Retail', 2, 'normal', 'in_progress', '2026-12-11'],
    ['Close Vertex Media renewal', 5 % employeeIds.length, 'urgent', 'open', '2026-12-10'],
    ['Prepare Q4 report', 0, 'normal', 'open', '2026-12-31'],
    ['Onboard new hire', 3, 'low', 'done', '2026-12-05'],
  ];
  for (const [title, ai, priority, status, due] of tasks) {
    db.prepare(
      `INSERT INTO tasks (title, description, assignee_id, created_by, due_date, priority, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(title, '', employeeIds[ai], adminId, due, priority, status);
  }

  db.prepare('INSERT INTO chat_messages (employee_id, text) VALUES (?, ?)').run(
    employeeIds[0],
    'Morning team! Pipeline review at 11. Bring your numbers.'
  );
  db.prepare('INSERT INTO chat_messages (employee_id, text) VALUES (?, ?)').run(
    employeeIds[1],
    'On it. I just moved Bright Solutions to Qualified.'
  );

  addActivity('system', 'Demo workspace seeded with sample team, contacts and deals.', adminId);
}

module.exports = { db, initDb, nextEmployeeId, addActivity, notify, audit, verifyAuditChain, seed, withTransaction };
