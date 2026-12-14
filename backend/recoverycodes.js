/**
 * One-time recovery codes for MFA lockout recovery.
 * 8 codes, each 10 chars from an unambiguous alphabet (no 0/O, 1/I/L),
 * grouped xxxxx-xxxxx, bcrypt-hashed at rest, single-use.
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateCode() {
  const pick = (n) => {
    const bytes = crypto.randomBytes(n);
    let out = '';
    for (let i = 0; i < n; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
    return out;
  };
  return `${pick(5)}-${pick(5)}`;
}

function generateRecoveryCodes(count = 8) {
  return Array.from({ length: count }, generateCode);
}

function hashCodes(codes) {
  return codes.map((c) => bcrypt.hashSync(c, 10));
}

/** Normalize user input: strip spaces/hyphens, uppercase, re-split. */
function normalizeCode(input) {
  const clean = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length !== 10) return null;
  return `${clean.slice(0, 5)}-${clean.slice(5)}`;
}

module.exports = { generateRecoveryCodes, hashCodes, normalizeCode };
