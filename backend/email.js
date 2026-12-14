/**
 * Transactional email via SMTP.
 *
 * Configured entirely through the environment — no credentials live in the DB.
 *   SMTP_URL                      smtp(s)://user:pass@host:587 (required to send)
 *   OFFICE_CRM_EMAIL_FROM         "Office CRM <crm@example.com>" (default shown)
 *   OFFICE_CRM_EMAIL_TRANSPORT    set to `json` to print emails to stdout instead
 *                                 of sending (used by the test-suite / dev)
 *
 * With neither set, sending is disabled and every call returns a clear error —
 * we never pretend an email was sent when transport is unconfigured.
 */
const nodemailer = require('nodemailer');

function transportState() {
  if (process.env.OFFICE_CRM_EMAIL_TRANSPORT === 'json') {
    return { mode: 'json', transport: nodemailer.createTransport({ jsonTransport: true }) };
  }
  if (process.env.SMTP_URL) {
    return { mode: 'smtp', transport: nodemailer.createTransport(process.env.SMTP_URL) };
  }
  return { mode: 'disabled', transport: null };
}

let cached = null;
function getTransport() {
  if (!cached) cached = transportState();
  return cached;
}

/** For tests: drop the cached transport so env changes take effect. */
function resetTransportCache() {
  cached = null;
}

/**
 * Send a mail. Returns { ok, mode, messageId?, error? } — never throws.
 */
async function sendMail({ to, subject, text, html }) {
  const { mode, transport } = getTransport();
  if (!transport) {
    return { ok: false, mode, error: 'Email is not configured on this server. Set SMTP_URL (see README).' };
  }
  try {
    const info = await transport.sendMail({
      from: process.env.OFFICE_CRM_EMAIL_FROM || 'Office CRM <office-crm@localhost>',
      to,
      subject,
      text,
      html,
    });
    return { ok: true, mode, messageId: info.messageId || null };
  } catch (err) {
    console.error('sendMail failed:', err.message);
    return { ok: false, mode, error: err.message };
  }
}

module.exports = { sendMail, resetTransportCache };
