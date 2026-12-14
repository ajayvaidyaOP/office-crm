/**
 * Office CRM — application server.
 *
 * Serves the REST API under /api and, in production, the built React app from
 * dist/. Run `npm run build` then `npm start`.
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const { authenticate } = require('./middleware');

const { initDb, seed, db } = require('./db');
const authRoutes = require('./routes/auth');
const employeeRoutes = require('./routes/employees');
const crmRoutes = require('./routes/crm');
const activityRoutes = require('./routes/activity');
const chatRoutes = require('./routes/chat');
const csvRoutes = require('./routes/csv');
const reportRoutes = require('./routes/reports');
const notificationRoutes = require('./routes/notifications');
const searchRoutes = require('./routes/search');
const attachmentRoutes = require('./routes/attachments');
const calendarRoutes = require('./routes/calendar');
const hygieneRoutes = require('./routes/hygiene');
const auditRoutes = require('./routes/audit');
const webhookRoutes = require('./routes/webhooks');
const integrationRoutes = require('./routes/integrations');
const customFieldRoutes = require('./routes/customfields');
const gdprRoutes = require('./routes/gdpr');
const metricRoutes = require('./routes/metrics');
const inboundRoutes = require('./routes/inbound');
const { sseHandler } = require('./sse');

const PORT = process.env.PORT || 3000;

const app = express();
// Behind a TLS-terminating proxy (the preview gateway / office reverse proxy).
// Trust exactly the first hop — express-rate-limit rejects a blanket `true`
// because it would let clients spoof X-Forwarded-For to dodge the PIN limiter.
app.set('trust proxy', 1);

// Security headers. CSP and X-Frame-Options stay OFF: the app is embedded in the
// preview iframe and ships React inline style attributes — both would break it.
// Everything else helmet provides (nosniff, Referrer-Policy, DNS prefetch off…) stays.
app.use(helmet({ contentSecurityPolicy: false, xFrameOptions: false, crossOriginEmbedderPolicy: false }));

// Same-origin app: no cross-origin browser access is required (dev proxy, curl and
// the embedded preview all talk to the same origin). No CORS headers are emitted.
app.use(cors({ origin: false }));

// Brute-force protection on the PIN login, generous global API throttle.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  skipSuccessfulRequests: true, // only failed attempts count
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Please try again in 15 minutes.' },
});
// Configurable: offices whose users share one NAT/proxy IP can raise this.
// Default stays conservative (2000 req / 15 min per IP).
const API_RATE_LIMIT = Number(process.env.OFFICE_CRM_API_RATE_LIMIT || 2000);
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number.isFinite(API_RATE_LIMIT) && API_RATE_LIMIT > 0 ? API_RATE_LIMIT : 2000,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down.' },
});
app.use('/api', apiLimiter);
app.use('/api/auth/login', loginLimiter);

app.use(express.json({ limit: '2mb' }));

// Request logging with status code and credential source (helps diagnose
// sign-in/session issues from the live preview logs).
app.use((req, res, next) => {
  if (!req.path.startsWith('/api')) return next();
  const started = Date.now();
  res.on('finish', () => {
    const auth = req.headers.authorization?.startsWith('Bearer ')
      ? 'bearer'
      : (req.headers.cookie || '').includes('office_crm_token')
        ? 'cookie'
        : req.query && req.query.access_token
          ? 'query-token'
          : 'none';
    console.log(
      `${new Date().toISOString()} ${req.method} ${req.path} -> ${res.statusCode} auth=${auth} ${Date.now() - started}ms`
    );
  });
  next();
});

// Liveness/readiness probes — no auth, coarse payload only.
const startedAt = Date.now();
app.get('/healthz', (_req, res) => {
  res.json({ ok: true, uptime: Math.round(process.uptime()), time: new Date().toISOString() });
});
app.get('/api/health', (_req, res) => {
  try {
    db.prepare('SELECT 1 AS ok').get();
    res.json({ ok: true, db: 'up', uptime: Math.round((Date.now() - startedAt) / 1000), time: new Date().toISOString() });
  } catch (err) {
    res.status(503).json({ ok: false, db: 'down', error: err.message });
  }
});

// API routes
app.use('/api/auth', authRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api', crmRoutes); // contacts, deals, tasks, dashboard
app.use('/api', csvRoutes); // export/import CSV
app.use('/api', reportRoutes); // sales & team analytics (router paths carry /reports)
app.use('/api/notifications', notificationRoutes); // persistent per-member notifications
app.use('/api', searchRoutes); // workspace-wide search
app.use('/api/attachments', attachmentRoutes); // file uploads
app.use('/api/activity', activityRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api', calendarRoutes);   // ICS token rotation + subscribable feed
app.use('/api', hygieneRoutes);    // duplicate detection + merge + contact email
app.use('/api', auditRoutes);      // admin audit log
app.use('/api', webhookRoutes);    // admin outbound webhook management
app.use('/api', integrationRoutes); // admin integration status
app.use('/api/custom-fields', customFieldRoutes); // admin-defined contact fields
app.use('/api', gdprRoutes);         // GDPR: self export + admin contact anonymize
app.use('/api', metricRoutes);       // admin operational metrics
app.use('/api/inbound', inboundRoutes); // shared-secret inbound email bridge
// Real-time SSE stream (chat pushes, targeted notifications). Token rides the
// query channel because EventSource cannot set headers.
app.get('/api/events', authenticate, sseHandler);

// API 404
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

// Serve the built front-end (if present).
// index.html is always revalidated (stale HTML = old buggy bundle in the
// browser cache); hashed assets under /assets are cached immutably.
const distDir = path.join(__dirname, '..', 'frontend', 'dist');
if (fs.existsSync(distDir)) {
  app.use(
    express.static(distDir, {
      setHeaders(res, filePath) {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    })
  );
  // SPA fallback
  app.get(/^\/(?!api).*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res.type('text').send('Office CRM API is running. Build the front-end with `npm run build`.');
  });
}

// Centralized error handler
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  // eslint-disable-next-line no-console
  console.error(err);
  res.status(500).json({ error: 'Internal server error.' });
});

async function start() {
  await initDb();
  seed();

  app.listen(PORT, () => {
    // eslint-disable-next-line no-console
    console.log(`\n  Office CRM running on http://localhost:${PORT}`);
    console.log('  Default admin — ID: ADM001   PIN: 0000\n');
  });
}

start().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Failed to start server:', err);
  process.exit(1);
});
