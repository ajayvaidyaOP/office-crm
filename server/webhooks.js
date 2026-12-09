/**
 * Outbound webhooks — the integration backbone for automation tools
 * (Zapier/Make/WhatsApp gateways/accounting bridges). On supported events the
 * CRM POSTs a signed JSON payload to every active webhook subscribed to that
 * event. Signature: `X-CRM-Signature: sha256=<hex hmac of raw body>` keyed by
 * the webhook's secret, so receivers can verify authenticity.
 *
 * Delivery is best-effort: 5s timeout, failures are logged, never thrown —
 * webhook outages must not break CRM writes.
 */
const crypto = require('crypto');
const { db } = require('./db');

const EVENTS = ['task_assigned', 'task_reassigned', 'deal_won', 'deal_lost', 'contact_created', 'deal_created', 'test'];

function sign(secret, body) {
  return 'sha256=' + crypto.createHmac('sha256', String(secret)).update(body).digest('hex');
}

async function deliver(hook, event, payload, { timeoutMs = 5000 } = {}) {
  const body = JSON.stringify({ event, data: payload, sent_at: new Date().toISOString() });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(hook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CRM-Event': event,
        'X-CRM-Signature': sign(hook.secret, body),
      },
      body,
      signal: controller.signal,
    });
    if (!res.ok) {
      console.error(`webhook ${hook.id} (${hook.url}) -> HTTP ${res.status}`);
      return { ok: false, status: res.status };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    console.error(`webhook ${hook.id} (${hook.url}) failed: ${err.message}`);
    return { ok: false, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

function hooksFor(event) {
  let hooks = [];
  try {
    hooks = db.prepare('SELECT * FROM webhooks WHERE active = 1').all();
  } catch (err) {
    console.error('webhook lookup failed:', err.message);
    return [];
  }
  return hooks.filter((h) => {
    const list = String(h.events || '*').split(',').map((s) => s.trim()).filter(Boolean);
    return list.includes('*') || list.includes(event);
  });
}

/** Fire-and-forget dispatch (called from notification/create paths). */
function dispatchWebhook(event, payload) {
  const hooks = hooksFor(event);
  for (const hook of hooks) {
    deliver(hook, event, payload).catch((err) => console.error('webhook dispatch error:', err.message));
  }
  return hooks.length;
}

/** Awaited delivery of a single hook (used by the admin "test" button). */
async function testHook(hook, event = 'test') {
  return deliver(hook, event, { message: 'Office CRM webhook test delivery.' });
}

module.exports = { dispatchWebhook, deliver, testHook, hooksFor, EVENTS };
