/**
 * File attachments for contacts and deals.
 *
 * Files are stored on disk under `data/uploads/` with a random storage name;
 * the original filename is kept only for display/download. Types are limited
 * to a safe allowlist, payloads to 5 MB. Deleting is restricted to the
 * uploader and workspace admins.
 */
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const router = express.Router();
const { db, addActivity, audit } = require('../db');
const { authenticate, requireMember } = require('../middleware');

const DATA_DIR = process.env.OFFICE_CRM_DATA || path.join(__dirname, '..', '..', 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const ALLOWED = new Map([
  ['.pdf', 'application/pdf'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.txt', 'text/plain'],
  ['.csv', 'text/csv'],
  ['.md', 'text/markdown'],
  ['.doc', 'application/msword'],
  ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['.xls', 'application/vnd.ms-excel'],
  ['.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['.ppt', 'application/vnd.ms-powerpoint'],
  ['.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    cb(null, `${Date.now().toString(36)}-${crypto.randomBytes(12).toString('hex')}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter(_req, file, cb) {
    const ext = path.extname(String(file.originalname || '')).toLowerCase();
    if (!ALLOWED.has(ext)) {
      cb(new Error(`File type "${ext || 'unknown'}" is not allowed.`));
      return;
    }
    cb(null, true);
  },
});

const ENTITY_TABLE = { contact: 'contacts', deal: 'deals' };

function safeDisplayName(name) {
  return String(name || 'file').replace(/["\r\n]/g, '_').slice(0, 180);
}

// POST /api/attachments — multipart: file + entity_type + entity_id
router.post('/', authenticate, requireMember, (req, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File exceeds the 5 MB limit.' : err.message });
    }
    const entityType = String(req.body.entity_type || '');
    const entityId = Number(req.body.entity_id);
    const table = ENTITY_TABLE[entityType];
    if (!table || !Number.isFinite(entityId)) {
      if (req.file) fs.unlink(path.join(UPLOAD_DIR, req.file.filename), () => {});
      return res.status(400).json({ error: "entity_type must be 'contact' or 'deal' and entity_id a number." });
    }
    const entity = db.prepare(`SELECT id, ${entityType === 'contact' ? 'name' : 'title'} AS label FROM ${table} WHERE id = ?`).get(entityId);
    if (!entity) {
      if (req.file) fs.unlink(path.join(UPLOAD_DIR, req.file.filename), () => {});
      return res.status(404).json({ error: 'Target record not found.' });
    }
    if (!req.file) return res.status(400).json({ error: 'No file provided.' });

    const info = db
      .prepare(
        `INSERT INTO attachments (entity_type, entity_id, filename, stored_name, mime, size, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entityType,
        entityId,
        safeDisplayName(req.file.originalname),
        req.file.filename,
        req.file.mimetype || null,
        req.file.size,
        req.employee.id
      );
    addActivity('attachment', `${req.employee.name} attached ${safeDisplayName(req.file.originalname)} to ${entityType} "${entity.label}"`, req.employee.id, entityType === 'contact' ? entityId : null);
    const row = db.prepare('SELECT a.*, e.name AS uploader_name FROM attachments a LEFT JOIN employees e ON e.id = a.uploaded_by WHERE a.id = ?').get(info.lastInsertRowid);
    res.status(201).json({ attachment: row });
  });
});

// GET /api/attachments?entity_type=contact&entity_id=1 — list for a record
router.get('/', authenticate, (req, res) => {
  const entityType = String(req.query.entity_type || '');
  const entityId = Number(req.query.entity_id);
  if (!ENTITY_TABLE[entityType] || !Number.isFinite(entityId)) {
    return res.status(400).json({ error: "entity_type must be 'contact' or 'deal' and entity_id a number." });
  }
  const rows = db
    .prepare(
      `SELECT a.*, e.name AS uploader_name FROM attachments a
       LEFT JOIN employees e ON e.id = a.uploaded_by
       WHERE a.entity_type = ? AND a.entity_id = ? ORDER BY a.id DESC`
    )
    .all(entityType, entityId);
  res.json({ attachments: rows });
});

// GET /api/attachments/:id/download — stream with the original filename
router.get('/:id/download', authenticate, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM attachments WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Attachment not found.' });
  const filePath = path.join(UPLOAD_DIR, row.stored_name);
  if (!path.resolve(filePath).startsWith(path.resolve(UPLOAD_DIR))) {
    return res.status(400).json({ error: 'Invalid stored filename.' });
  }
  if (!fs.existsSync(filePath)) return res.status(410).json({ error: 'File is missing from storage.' });
  res.download(filePath, row.filename);
});

// DELETE /api/attachments/:id — uploader or workspace admin only
router.delete('/:id', authenticate, requireMember, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM attachments WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Attachment not found.' });
  const isUploader = row.uploaded_by === req.employee.id;
  const isAdmin = req.employee.role === 'admin';
  if (!isUploader && !isAdmin) {
    return res.status(403).json({ error: 'Only the uploader or a workspace admin can delete this file.' });
  }
  db.prepare('DELETE FROM attachments WHERE id = ?').run(id);
  fs.unlink(path.join(UPLOAD_DIR, row.stored_name), () => {});
  addActivity('attachment', `${req.employee.name} removed attachment ${row.filename}`, req.employee.id, row.entity_type === 'contact' ? row.entity_id : null);
  audit(req.employee, 'attachment.delete', row.entity_type, row.entity_id, row.filename);
  res.json({ ok: true });
});

module.exports = router;
