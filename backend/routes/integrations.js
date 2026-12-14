/**
 * Read-only integration status for the Settings page (admin-only).
 * Never leaks secrets — only transport modes.
 */
const express = require('express');
const router = express.Router();
const { authenticate, requireRole } = require('../middleware');

// GET /api/integrations/status
router.get('/integrations/status', authenticate, requireRole('admin'), (req, res) => {
  const emailMode =
    process.env.OFFICE_CRM_EMAIL_TRANSPORT === 'json' ? 'json' : (process.env.SMTP_URL ? 'smtp' : 'disabled');
  res.json({
    email: {
      mode: emailMode,
      from: process.env.OFFICE_CRM_EMAIL_FROM || 'Office CRM <office-crm@localhost>',
    },
  });
});

module.exports = router;
