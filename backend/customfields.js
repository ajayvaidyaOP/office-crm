/**
 * Shared helpers for admin-defined custom fields (contacts only, for now).
 * Values are stored as a JSON object in contacts.custom_fields and validated
 * server-side on every write.
 */
const { db } = require('./db');

const CUSTOM_FIELD_TYPES = ['text', 'number', 'date', 'select'];
const KEY_RE = /^[a-z][a-z0-9_]{0,31}$/;

function loadDefs(entity = 'contact') {
  const rows = db
    .prepare('SELECT id, entity, key, label, type, options, required FROM custom_field_defs WHERE entity = ? ORDER BY id ASC')
    .all(entity);
  return rows.map((r) => ({
    ...r,
    options: r.options ? JSON.parse(r.options) : null,
    required: !!r.required,
  }));
}

/**
 * Validate & normalize the client-supplied custom_fields object.
 * Returns { ok, values?, error? } — never throws.
 */
function validateCustomFields(entity, obj) {
  if (obj === undefined || obj === null) return { ok: true, values: null };
  if (typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: 'custom_fields must be an object.' };
  }
  const defs = loadDefs(entity);
  const byKey = new Map(defs.map((d) => [d.key, d]));

  for (const key of Object.keys(obj)) {
    if (!byKey.has(key)) return { ok: false, error: `Unknown custom field: ${key}` };
  }
  const values = {};
  for (const def of defs) {
    let v = obj[def.key];
    if (v === undefined) v = null;
    if (v === '') v = null;
    if (v === null) {
      if (def.required) return { ok: false, error: `${def.label} is required.` };
      continue;
    }
    switch (def.type) {
      case 'text':
        if (typeof v !== 'string') return { ok: false, error: `${def.label} must be text.` };
        values[def.key] = v.trim().slice(0, 500);
        break;
      case 'number': {
        const n = Number(v);
        if (!Number.isFinite(n)) return { ok: false, error: `${def.label} must be a number.` };
        values[def.key] = n;
        break;
      }
      case 'date':
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
          return { ok: false, error: `${def.label} must be a date (YYYY-MM-DD).` };
        }
        values[def.key] = v;
        break;
      case 'select': {
        const options = def.options || [];
        if (typeof v !== 'string' || !options.includes(v)) {
          return { ok: false, error: `${def.label} must be one of: ${options.join(', ')}.` };
        }
        values[def.key] = v;
        break;
      }
      default:
        return { ok: false, error: `Unsupported field type for ${def.label}.` };
    }
  }
  return { ok: true, values };
}

/** Normalize a stored JSON string for the API response. */
function parseStored(json) {
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch (_) {
    return null;
  }
}

module.exports = { CUSTOM_FIELD_TYPES, KEY_RE, loadDefs, validateCustomFields, parseStored };
