/**
 * GDPR-style privacy endpoints:
 *  - GET  /api/gdpr/export           — every signed-in member downloads their own data
 *  - POST /api/contacts/:id/anonymize — admin erases a contact's personal data (right to erasure)
 *
 * Export is a portable JSON snapshot. Anonymize is best-effort: identifying
 * fields are wiped, attachments for the contact are deleted from disk, and
 * timeline references are unlinked/redacted. The audit trail records THAT an
 * erasure happened (actor, timestamp, id) — never the erased values.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const { db, audit, withTransaction } = require('../db');
const { authenticate, requireRole } = require('../middleware');

const DATA_DIR = process.env.OFFICE_CRM_DATA || path.join(__dirname, '..', '..', 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');

// GET /api/gdpr/export — personal data the CRM holds about the caller
router.get('/gdpr/export', authenticate, (req, res) => {
  const me = req.employee.id;
  const payload = {
    exported_at: new Date().toISOString(),
    employee: {
      id: me,
      employee_id: req.employee.employee_id,
      name: req.employee.name,
      email: req.employee.email,
      role: req.employee.role,
    },
    assigned_tasks: db.prepare('SELECT * FROM tasks WHERE assignee_id = ? ORDER BY id').all(me),
    created_tasks: db.prepare('SELECT * FROM tasks WHERE created_by = ? ORDER BY id').all(me),
    activities: db.prepare('SELECT * FROM activities WHERE employee_id = ? ORDER BY id').all(me),
    notifications: db.prepare('SELECT * FROM notifications WHERE employee_id = ? ORDER BY id').all(me),
    chat_messages: db.prepare('SELECT * FROM chat_messages WHERE employee_id = ? ORDER BY id').all(me),
  };
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="office-crm-export-${req.employee.employee_id}.json"`);
  res.json(payload);
});

// POST /api/contacts/:id/anonymize — admin-only erasure of one contact
router.post('/contacts/:id/anonymize', authenticate, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
  if (!contact) return res.status(404).json({ error: 'Contact not found.' });

  const attachments = db
    .prepare("SELECT stored_name FROM attachments WHERE entity_type = 'contact' AND entity_id = ?")
    .all(id);

  withTransaction(() => {
    db.prepare(
      `UPDATE contacts SET
         name = ?, company = NULL, email = NULL, phone = NULL,
         tags = NULL, notes = NULL, custom_fields = NULL
       WHERE id = ?`
    ).run('Anonymized contact', id);
    // Free-text activity entries for the contact can contain PII ("called <email>").
    db.prepare("UPDATE activities SET message = '[redacted — contact anonymized]' WHERE contact_id = ?").run(id);
    // Unlink deals rather than delete commercial history; contact_id is nulled by FK-safe update here.
    db.prepare('UPDATE deals SET contact_id = NULL WHERE contact_id = ?').run(id);
    db.prepare("DELETE FROM attachments WHERE entity_type = 'contact' AND entity_id = ?").run(id);
  });

  // Best-effort file removal (after the DB transaction commits).
  for (const a of attachments) {
    const stored = String(a.stored_name);
    if (stored.includes('/') || stored.includes('\\')) continue; // never path traversal
    fs.unlink(path.join(UPLOAD_DIR, stored), () => {});
  }

  audit(req.employee, 'gdpr.anonymize', 'contact', id, 'personal data erased');
  res.json({ ok: true, contact_id: id, attachments_removed: attachments.length });
});

module.exports = router;
