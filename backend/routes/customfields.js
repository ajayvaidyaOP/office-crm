/**
 * Admin-defined custom fields for contacts — CRUD (admin-only writes,
 * member-readable definitions so forms can render).
 */
const express = require('express');
const router = express.Router();
const { db, audit } = require('../db');
const { authenticate, requireRole } = require('../middleware');
const { CUSTOM_FIELD_TYPES, KEY_RE, loadDefs } = require('../customfields');

// GET /api/custom-fields?entity=contact — definitions (any signed-in member)
router.get('/', authenticate, (req, res) => {
  const entity = String(req.query.entity || 'contact');
  res.json({ fields: loadDefs(entity) });
});

// POST /api/custom-fields — create a definition (admin only)
router.post('/', authenticate, requireRole('admin'), (req, res) => {
  const { entity = 'contact', key, label, type = 'text', options, required = false } = req.body || {};
  if (entity !== 'contact') {
    return res.status(400).json({ error: 'Only the contact entity supports custom fields right now.' });
  }
  const cleanKey = String(key || '').trim().toLowerCase();
  if (!KEY_RE.test(cleanKey)) {
    return res.status(400).json({ error: 'Field key must start with a letter and use lowercase letters, digits or _ (≤ 32 chars).' });
  }
  const cleanLabel = String(label || '').trim();
  if (!cleanLabel || cleanLabel.length > 80) {
    return res.status(400).json({ error: 'Label is required (≤ 80 chars).' });
  }
  if (!CUSTOM_FIELD_TYPES.includes(type)) {
    return res.status(400).json({ error: `Type must be one of: ${CUSTOM_FIELD_TYPES.join(', ')}.` });
  }
  let optionsJson = null;
  if (type === 'select') {
    const opts = Array.isArray(options) ? options.map((o) => String(o).trim()).filter(Boolean).slice(0, 20) : [];
    if (opts.length < 2) {
      return res.status(400).json({ error: 'Select fields need at least 2 options.' });
    }
    if (new Set(opts).size !== opts.length) {
      return res.status(400).json({ error: 'Select options must be unique.' });
    }
    optionsJson = JSON.stringify(opts);
  }
  try {
    const info = db
      .prepare('INSERT INTO custom_field_defs (entity, key, label, type, options, required) VALUES (?, ?, ?, ?, ?, ?)')
      .run(entity, cleanKey, cleanLabel, type, optionsJson, required ? 1 : 0);
    audit(req.employee, 'custom_field.create', 'custom_field', info.lastInsertRowid, `${entity}.${cleanKey}`);
    res.status(201).json({ field: loadDefs(entity).find((f) => f.key === cleanKey) });
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: `A custom field with key "${cleanKey}" already exists.` });
    }
    throw err;
  }
});

// DELETE /api/custom-fields/:id — remove a definition (admin only).
// Existing values are kept in contacts.custom_fields; re-adding the same key restores them.
router.delete('/:id', authenticate, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM custom_field_defs WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Custom field not found.' });
  db.prepare('DELETE FROM custom_field_defs WHERE id = ?').run(id);
  audit(req.employee, 'custom_field.delete', 'custom_field', id, `${existing.entity}.${existing.key}`);
  res.json({ ok: true });
});

module.exports = router;
