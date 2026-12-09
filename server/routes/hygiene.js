/**
 * Contact hygiene: find duplicate contacts (same e-mail, case-insensitive)
 * and merge them. Merge keeps one record, re-parents everything that points
 * at the merged ids (deals, activities, attachments) to the kept record and
 * deletes the duplicates — atomically, inside one transaction.
 *
 * Listing duplicates: any signed-in member. Merging: admins only, since it
 * destroys rows. Every merge is written to the audit log.
 */
const express = require('express');
const router = express.Router();
const { db, audit, withTransaction } = require('../db');
const { authenticate, requireMember, requireRole } = require('../middleware');

// GET /api/contacts/duplicates — groups of active contacts sharing an e-mail
router.get('/contacts/duplicates', authenticate, (req, res) => {
  const groups = db
    .prepare(
      `SELECT lower(trim(email)) AS email_key, COUNT(*) AS c
       FROM contacts
       WHERE email IS NOT NULL AND trim(email) != ''
       GROUP BY email_key HAVING COUNT(*) > 1
       ORDER BY COUNT(*) DESC, email_key ASC`
    )
    .all();
  const out = [];
  for (const g of groups) {
    const rows = db
      .prepare(
        `SELECT id, name, company, email, phone, status, tags, owner_id, created_at
         FROM contacts WHERE lower(trim(email)) = ? ORDER BY id ASC`
      )
      .all(g.email_key);
    out.push({ email: g.email_key, contacts: rows });
  }
  res.json({ groups: out });
});

// POST /api/contacts/merge — { keep_id, merge_ids[] } (admin)
router.post('/contacts/merge', authenticate, requireRole('admin'), (req, res) => {
  const b = req.body || {};
  const keepId = Number(b.keep_id);
  const mergeIds = [...new Set((Array.isArray(b.merge_ids) ? b.merge_ids : []).map(Number).filter((n) => Number.isFinite(n) && n > 0))];
  if (!Number.isFinite(keepId) || keepId <= 0) return res.status(400).json({ error: 'keep_id is required.' });
  if (!mergeIds.length) return res.status(400).json({ error: 'merge_ids must list at least one contact id.' });
  if (mergeIds.includes(keepId)) return res.status(400).json({ error: 'keep_id cannot also be in merge_ids.' });

  const keep = db.prepare('SELECT * FROM contacts WHERE id = ?').get(keepId);
  if (!keep) return res.status(404).json({ error: 'keep_id contact not found.' });
  const victims = db
    .prepare(`SELECT * FROM contacts WHERE id IN (${mergeIds.map(() => '?').join(',')})`)
    .all(...mergeIds);
  if (victims.length !== mergeIds.length) {
    return res.status(400).json({ error: 'One or more merge_ids do not exist.' });
  }

  withTransaction(() => {
    for (const id of mergeIds) {
      db.prepare('UPDATE deals SET contact_id = ? WHERE contact_id = ?').run(keepId, id);
      db.prepare('UPDATE activities SET contact_id = ? WHERE contact_id = ?').run(keepId, id);
      db.prepare("UPDATE attachments SET entity_id = ? WHERE entity_type = 'contact' AND entity_id = ?").run(keepId, id);
      db.prepare('DELETE FROM contacts WHERE id = ?').run(id);
    }
    // If the keeper has no e-mail but a merged row did, keep the keeper's data — no overwrites.
    audit(
      req.employee,
      'contact.merge',
      'contact',
      keepId,
      `merged [${mergeIds.join(',')}] into "${keep.name}" (${mergeIds.length} record(s))`
    );
  });

  res.json({ ok: true, kept: keepId, merged: mergeIds.length });
});

// POST /api/contacts/:id/email — send a real email to the contact via SMTP
router.post('/contacts/:id/email', authenticate, requireMember, async (req, res) => {
  const id = Number(req.params.id);
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
  if (!contact) return res.status(404).json({ error: 'Contact not found.' });
  if (!contact.email) return res.status(400).json({ error: 'This contact has no e-mail address on file.' });
  const { subject, text } = req.body || {};
  if (!subject || !String(subject).trim()) return res.status(400).json({ error: 'Subject is required.' });
  if (!text || !String(text).trim()) return res.status(400).json({ error: 'Message body is required.' });

  const { sendMail } = require('../email');
  const result = await sendMail({ to: contact.email, subject: String(subject).trim(), text: String(text) });
  if (!result.ok) {
    return res.status(502).json({ error: result.error || 'Sending failed.' });
  }
  audit(req.employee, 'contact.email', 'contact', id, `to ${contact.email}: ${String(subject).trim()}`);
  res.json({ ok: true, mode: result.mode, messageId: result.messageId });
});

module.exports = router;
