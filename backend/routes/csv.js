/**
 * CSV import/export for contacts and deals.
 * Export = one row per record with proper RFC-4180 escaping.
 * Import = tolerant parser, email-dedupe, reports created/skipped/errors.
 */
const express = require('express');
const router = express.Router();
const { db, addActivity, withTransaction, audit } = require('../db');
const { authenticate, requireMember } = require('../middleware');
const { loadDefs, validateCustomFields, parseStored } = require('../customfields');

const CONTACT_STATUSES = ['lead', 'prospect', 'customer', 'churned'];

function csvEscape(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows, columns) {
  const header = columns.map((c) => csvEscape(c.label)).join(',');
  const body = rows.map((row) => columns.map((c) => csvEscape(row[c.key])).join(',')).join('\r\n');
  return `${header}\r\n${body}`;
}

function filename(base) {
  return `${base}-${new Date().toISOString().slice(0, 10)}.csv`;
}

function sendCsv(res, base, content) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename(base)}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(`﻿${content}`); // BOM so Excel opens UTF-8 correctly
}

// GET /api/export/contacts.csv
router.get('/export/contacts.csv', authenticate, (req, res) => {
  const cfDefs = loadDefs('contact');
  const rows = db
    .prepare(
      `SELECT c.name, c.company, c.email, c.phone, c.status, c.tags, c.notes, e.name AS owner, c.created_at, c.custom_fields
       FROM contacts c LEFT JOIN employees e ON e.id = c.owner_id ORDER BY c.created_at DESC`
    )
    .all()
    .map((r) => {
      const out = { ...r };
      const cf = parseStored(r.custom_fields) || {};
      for (const d of cfDefs) out[`cf_${d.key}`] = cf[d.key] ?? '';
      return out;
    });
  const csv = toCsv(rows, [
    { key: 'name', label: 'Name' },
    { key: 'company', label: 'Company' },
    { key: 'email', label: 'Email' },
    { key: 'phone', label: 'Phone' },
    { key: 'status', label: 'Status' },
    { key: 'tags', label: 'Tags' },
    { key: 'notes', label: 'Notes' },
    { key: 'owner', label: 'Owner' },
    { key: 'created_at', label: 'Created' },
    ...cfDefs.map((d) => ({ key: `cf_${d.key}`, label: d.label })),
  ]);
  addActivity('export', `${req.employee.name} exported contacts as CSV`, req.employee.id);
  sendCsv(res, 'contacts', csv);
});

// GET /api/export/deals.csv
router.get('/export/deals.csv', authenticate, (req, res) => {
  const rows = db
    .prepare(
      `SELECT d.title, c.name AS contact, e.name AS owner, d.stage, d.amount, d.currency, d.close_date, d.created_at
       FROM deals d
       LEFT JOIN contacts c ON c.id = d.contact_id
       LEFT JOIN employees e ON e.id = d.owner_id
       ORDER BY d.created_at DESC`
    )
    .all();
  const csv = toCsv(rows, [
    { key: 'title', label: 'Deal' },
    { key: 'contact', label: 'Contact' },
    { key: 'owner', label: 'Owner' },
    { key: 'stage', label: 'Stage' },
    { key: 'amount', label: 'Amount' },
    { key: 'currency', label: 'Currency' },
    { key: 'close_date', label: 'Close date' },
    { key: 'created_at', label: 'Created' },
  ]);
  addActivity('export', `${req.employee.name} exported deals as CSV`, req.employee.id);
  sendCsv(res, 'deals', csv);
});

// Minimal RFC-4180 parser: handles quoted fields, embedded commas/newlines/quotes.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const pushField = () => { row.push(field); field = ''; };
  const pushRow = () => {
    if (row.length && row.some((f) => f !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else { inQuotes = false; }
      } else field += ch;
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === ',') { pushField(); continue; }
    if (ch === '\n') { pushField(); pushRow(); continue; }
    if (ch === '\r') continue;
    field += ch;
  }
  pushField();
  pushRow();
  return rows;
}

// POST /api/import/contacts   body: { csv: string }
router.post('/import/contacts', authenticate, requireMember, (req, res) => {
  const csv = (req.body && req.body.csv) || '';
  if (!csv.trim()) return res.status(400).json({ error: 'CSV content is required.' });
  if (csv.length > 1_500_000) return res.status(400).json({ error: 'CSV is too large (max ~1.5 MB).' });

  const rows = parseCsv(csv);
  if (rows.length < 2) return res.status(400).json({ error: 'CSV needs a header row and at least one record.' });

  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (name) => header.indexOf(name);
  const idx = { name: col('name'), company: col('company'), email: col('email'), phone: col('phone'), status: col('status'), tags: col('tags'), notes: col('notes') };
  // Custom-field columns match on key or label (case-insensitive).
  const cfDefs = loadDefs('contact');
  const cfIdx = cfDefs.map((d) => ({ def: d, at: header.indexOf(d.key.toLowerCase()) !== -1 ? header.indexOf(d.key.toLowerCase()) : header.indexOf(d.label.trim().toLowerCase()) }))
    .filter((x) => x.at !== -1);
  if (idx.name === -1) return res.status(400).json({ error: 'CSV must include at least a "name" column.' });

  const existingEmails = new Set(
    db.prepare("SELECT lower(email) e FROM contacts WHERE email IS NOT NULL AND email <> ''").all().map((r) => r.e)
  );

  const insert = db.prepare(
    `INSERT INTO contacts (name, company, email, phone, owner_id, status, tags, notes, custom_fields)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let created = 0;
  let skipped = 0;
  const errors = [];
  // Atomic import — either the whole file lands or nothing does.
  try {
    withTransaction(() => {
      for (let i = 1; i < rows.length; i += 1) {
        const r = rows[i];
        const get = (k) => (idx[k] === -1 ? '' : (r[idx[k]] || '').trim());
        const name = get('name');
        if (!name) { errors.push(`Row ${i + 1}: missing name`); continue; }
        const email = get('email').toLowerCase();
        if (email && existingEmails.has(email)) { skipped += 1; continue; }
        const status = CONTACT_STATUSES.includes(get('status').toLowerCase()) ? get('status').toLowerCase() : 'lead';
        let customFieldsJson = null;
        if (cfIdx.length) {
          const raw = {};
          for (const { def, at } of cfIdx) {
            const v = (r[at] || '').trim();
            if (v !== '') raw[def.key] = v;
          }
          const cf = validateCustomFields('contact', raw);
          if (!cf.ok) { errors.push(`Row ${i + 1}: ${cf.error}`); continue; }
          customFieldsJson = cf.values ? JSON.stringify(cf.values) : null;
        }
        insert.run(name, get('company') || null, email || null, get('phone') || null, req.employee.id, status, get('tags') || null, get('notes') || null, customFieldsJson);
        existingEmails.add(email);
        created += 1;
      }
    });
  } catch (err) {
    return res.status(500).json({ error: 'Import failed — no records were saved.' });
  }

  addActivity('import', `${req.employee.name} imported ${created} contact(s) from CSV`, req.employee.id);
  audit(req.employee, 'contact.import', 'contact', null, `created=${created} skipped=${skipped}`);
  res.json({ created, skipped, errors: errors.slice(0, 10) });
});

module.exports = router;
