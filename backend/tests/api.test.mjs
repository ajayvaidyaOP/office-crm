/**
 * Black-box API tests. Each run spawns the real server against a throwaway
 * database in a temp dir — tests never touch ./data.
 *
 *   npm test
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { generateTOTP } = require('../totp.js');

const BACKEND_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3471;
const BASE = `http://127.0.0.1:${PORT}`;

let child;
let tmpDir;

const j = async (res) => res.json().catch(() => null);
const auth = (token, extra = {}) => ({ Authorization: `Bearer ${token}`, ...extra });
const postJson = (url, body, token) =>
  fetch(BASE + url, {
    method: 'POST',
    headers: auth(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
const login = async (employeeId, pin) => {
  const res = await postJson('/api/auth/login', { employeeId, pin });
  return { status: res.status, body: await j(res) };
};

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-crm-test-'));
  child = spawn(process.execPath, ['index.js'], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      PORT: String(PORT),
      OFFICE_CRM_DB: path.join(tmpDir, 'test.sqlite'),
      OFFICE_CRM_DATA: path.join(tmpDir, 'data'),
      JWT_SECRET: 'test-secret-not-for-production',
      OFFICE_CRM_EMAIL_TRANSPORT: 'json',
      OFFICE_CRM_INBOUND_TOKEN: 'test-inbound-token-123',
    },
    stdio: 'ignore',
  });
  // Wait for readiness (migrations + seed happen on boot).
  const deadline = Date.now() + 20000;
  for (;;) {
    try {
      const res = await fetch(BASE + '/healthz');
      if (res.ok) break;
    } catch (_) { /* not up yet */ }
    if (Date.now() > deadline) throw new Error('Server did not become ready in time');
    await new Promise((r) => setTimeout(r, 200));
  }
});

after(() => {
  if (child) child.kill('SIGTERM');
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

let adminToken;
let memberToken;

test('healthz is public and ok', async () => {
  const res = await fetch(BASE + '/healthz');
  assert.equal(res.status, 200);
  assert.equal((await j(res)).ok, true);
});

test('api health reports db up', async () => {
  const res = await fetch(BASE + '/api/health');
  const body = await j(res);
  assert.equal(res.status, 200);
  assert.equal(body.db, 'up');
});

test('wrong PIN is rejected with 401', async () => {
  const { status, body } = await login('EMP001', '9999');
  assert.equal(status, 401);
  assert.ok(body.error);
});

test('sign-in returns a token and the employee profile', async () => {
  const { status, body } = await login('EMP001', '1234');
  assert.equal(status, 200);
  assert.ok(body.token);
  assert.equal(body.employee.employee_id, 'EMP001');
  memberToken = body.token;
  // The throwaway DB seeds ADM001 / 0000 — a real admin session for admin flows.
  const adm = await login('ADM001', '0000');
  assert.equal(adm.status, 200);
  adminToken = adm.body.token;
});

test('anonymous requests are rejected', async () => {
  const res = await fetch(BASE + '/api/contacts');
  assert.equal(res.status, 401);
});

test('contacts CRUD + cursor pagination envelope', async () => {
  const created = await postJson('/api/contacts', { name: 'Test Person', company: 'TestCo', email: 'test@testco.test' }, adminToken);
  assert.equal(created.status, 201);
  const { contact } = await j(created);
  assert.ok(contact.id > 0);

  const list = await fetch(BASE + '/api/contacts?limit=2', { headers: auth(adminToken) });
  const page1 = await j(list);
  assert.ok(Array.isArray(page1.contacts));
  assert.ok(page1.contacts.length <= 2);
  assert.equal(typeof page1.total, 'number');
  assert.ok('nextCursor' in page1);

  // page 2 via cursor must not repeat page 1 rows
  if (page1.nextCursor) {
    const page2 = await j(await fetch(`${BASE}/api/contacts?limit=2&cursor=${page1.nextCursor}`, { headers: auth(adminToken) }));
    const ids1 = new Set(page1.contacts.map((c) => c.id));
    for (const c of page2.contacts) assert.ok(!ids1.has(c.id), 'cursor page repeated a row');
  }

  // delete our throwaway
  const del = await fetch(BASE + `/api/contacts/${contact.id}`, { method: 'DELETE', headers: auth(adminToken) });
  assert.equal(del.status, 200);
});

test('CSV export has a BOM and a header row', async () => {
  const res = await fetch(BASE + '/api/export/contacts.csv', { headers: auth(adminToken) });
  assert.equal(res.status, 200);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.ok(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, 'missing Excel BOM bytes');
  const text = buf.toString('utf8');
  assert.ok(text.includes('Name,Company'));
});

test('CSV import creates then duplicate-skips the same row', async () => {
  const csvRow = 'name,email\nCsv Roundtrip,csv-roundtrip@test.test\n';
  const first = await postJson('/api/import/contacts', { csv: csvRow }, adminToken);
  assert.equal(first.status, 200);
  const b1 = await j(first);
  assert.ok(b1.created >= 1, `expected a created row, got ${JSON.stringify(b1)}`);

  const second = await postJson('/api/import/contacts', { csv: csvRow }, adminToken);
  const b2 = await j(second);
  assert.equal(b2.created, 0);
  assert.ok(b2.skipped >= 1);

  // cleanup
  const found = await j(await fetch(BASE + '/api/contacts?search=csv-roundtrip@test.test', { headers: auth(adminToken) }));
  for (const c of found.contacts || []) {
    await fetch(BASE + `/api/contacts/${c.id}`, { method: 'DELETE', headers: auth(adminToken) });
  }
});

test('bulk assign updates owners atomically', async () => {
  const created = await postJson('/api/contacts', { name: 'Bulk Target', email: 'bulk-target@test.test' }, adminToken);
  const { contact } = await j(created);
  const bulk = await postJson('/api/contacts/bulk', { ids: [contact.id], action: 'assign', value: '2' }, adminToken);
  assert.equal(bulk.status, 200);
  assert.equal((await j(bulk)).affected, 1);
  const afterOne = await postJson('/api/contacts/bulk', { ids: [contact.id], action: 'status', value: 'nope' }, adminToken);
  assert.equal(afterOne.status, 400, 'invalid status must be rejected without mutating');
  await fetch(BASE + `/api/contacts/${contact.id}`, { method: 'DELETE', headers: auth(adminToken) });
});

test('assigning a task notifies the assignee; mark-all-read clears it', async () => {
  const employees = await j(await fetch(BASE + '/api/employees/public', { headers: auth(adminToken) }));
  const other = employees.employees.find((e) => e.employee_id === 'EMP002');
  const created = await postJson('/api/tasks', { title: 'Notification fanout test', assignee_id: other.id }, adminToken);
  assert.equal(created.status, 201);
  const { task } = await j(created);

  const { token: otherToken } = await login('EMP002', '1234').then((r) => r.body);
  const noteRes = await fetch(BASE + '/api/notifications', { headers: auth(otherToken) });
  const notes = await j(noteRes);
  assert.ok(notes.notifications.some((n) => n.entity_id === task.id && n.type === 'task_assigned'));
  assert.ok(notes.unread >= 1);

  const mark = await postJson('/api/notifications/read', {}, otherToken);
  assert.equal((await j(mark)).unread, 0);

  await fetch(BASE + `/api/tasks/${task.id}`, { method: 'DELETE', headers: auth(adminToken) });
});

test('attachment upload → download → delete roundtrip', async () => {
  const created = await postJson('/api/contacts', { name: 'Attachment Host', email: 'attach@test.test' }, adminToken);
  const { contact } = await j(created);

  const form = new FormData();
  form.append('entity_type', 'contact');
  form.append('entity_id', String(contact.id));
  form.append('file', new Blob(['hello attachment'], { type: 'text/plain' }), 'note.txt');
  const up = await fetch(BASE + '/api/attachments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: form,
  });
  const upBody = await j(up);
  assert.equal(up.status, 201, JSON.stringify(upBody));
  const id = upBody?.attachment?.id;
  assert.ok(id);

  const list = await j(await fetch(`${BASE}/api/attachments?entity_type=contact&entity_id=${contact.id}`, { headers: auth(adminToken) }));
  assert.equal(list.attachments.length, 1);

  const dl = await fetch(`${BASE}/api/attachments/${id}/download`, { headers: auth(adminToken) });
  assert.equal(dl.status, 200);
  assert.equal(await dl.text(), 'hello attachment');

  const del = await fetch(`${BASE}/api/attachments/${id}`, { method: 'DELETE', headers: auth(adminToken) });
  assert.equal(del.status, 200);

  await fetch(BASE + `/api/contacts/${contact.id}`, { method: 'DELETE', headers: auth(adminToken) });
});

test('reports returns funnel, win rate, monthly and tasks summary', async () => {
  const res = await fetch(BASE + '/api/reports', { headers: auth(adminToken) });
  assert.equal(res.status, 200);
  const body = await j(res);
  for (const key of ['funnel', 'winRate', 'monthly', 'byRep', 'tasksSummary', 'revenueWon', 'avgWonDeal']) {
    assert.ok(key in body, `reports missing ${key}`);
  }
  assert.ok(Array.isArray(body.funnel) && Array.isArray(body.byRep));
});

test('search returns grouped matches', async () => {
  const res = await fetch(BASE + '/api/search?q=Global', { headers: auth(adminToken) });
  assert.equal(res.status, 200);
  const body = await j(res);
  assert.ok(Array.isArray(body.contacts) && Array.isArray(body.deals) && Array.isArray(body.tasks) && Array.isArray(body.messages));
  assert.ok(body.contacts.some((c) => c.name.includes('Global')));
});

test('activity endpoint returns cursor envelope', async () => {
  const res = await fetch(BASE + '/api/activity?limit=3', { headers: auth(adminToken) });
  assert.equal(res.status, 200);
  const body = await j(res);
  assert.ok(Array.isArray(body.activities));
  assert.ok('nextCursor' in body);
});

test('contact timeline returns events for a seeded contact', async () => {
  const list = await j(await fetch(BASE + '/api/contacts?search=Global Tech', { headers: auth(adminToken) }));
  const target = (list.contacts || [])[0];
  assert.ok(target, 'seeded Global Tech contact exists');
  const res = await fetch(`${BASE}/api/contacts/${target.id}/timeline`, { headers: auth(adminToken) });
  assert.equal(res.status, 200);
  const body = await j(res);
  assert.ok(Array.isArray(body.timeline) && body.timeline.length > 0);
  assert.ok(body.timeline.every((e) => e.at && e.text));
});

// ---------------------------------------------------------------------------
// Gap-list features: viewer role, audit, email, webhooks, merge, ICS, reports
// ---------------------------------------------------------------------------
import http from 'node:http';
import crypto from 'node:crypto';

test('viewer role is read-only across the API but can change own PIN', async () => {
  // admin creates a viewer
  const created = await postJson('/api/employees', { name: 'Viewer Vera', role: 'viewer' }, adminToken);
  assert.equal(created.status, 201);
  const { employee: viewerEmp, credentials } = await j(created);
  assert.equal(viewerEmp.role, 'viewer');

  const { body: viewerLogin } = await login(credentials.employeeId, credentials.pin);
  const viewerToken = viewerLogin.token;

  // reads work
  const read = await fetch(BASE + '/api/contacts', { headers: auth(viewerToken) });
  assert.equal(read.status, 200);

  // writes are rejected
  const write = await postJson('/api/contacts', { name: 'Viewer Made This' }, viewerToken);
  assert.equal(write.status, 403);
  const bulk = await postJson('/api/contacts/bulk', { ids: [1], action: 'tag', value: 'x' }, viewerToken);
  assert.equal(bulk.status, 403);
  const chat = await postJson('/api/chat/messages', { text: 'hello from viewer' }, viewerToken);
  assert.equal(chat.status, 403);
  const del = await fetch(BASE + '/api/contacts/1', { method: 'DELETE', headers: auth(viewerToken) });
  assert.equal(del.status, 403);

  // admin audit log is not for viewers
  const auditRes = await fetch(BASE + '/api/audit', { headers: auth(viewerToken) });
  assert.equal(auditRes.status, 403);

  // own PIN change stays allowed (not 403)
  const pinChange = await postJson('/api/auth/change-pin', { currentPin: '0000', newPin: '5678' }, viewerToken);
  assert.notEqual(pinChange.status, 403);
});

test('audit log captures a bulk mutation with actor detail', async () => {
  const created = await postJson('/api/contacts', { name: 'Audit Target', email: 'audit-target@test.test' }, adminToken);
  const { contact } = await j(created);
  await postJson('/api/contacts/bulk', { ids: [contact.id], action: 'status', value: 'prospect' }, adminToken);

  const res = await fetch(BASE + '/api/audit?limit=25&action=contact.bulk', { headers: auth(adminToken) });
  assert.equal(res.status, 200);
  const body = await j(res);
  assert.ok(body.entries.some((e) => e.action === 'contact.bulk' && e.detail.includes('status=prospect')));
  assert.ok('nextCursor' in body);

  await fetch(BASE + `/api/contacts/${contact.id}`, { method: 'DELETE', headers: auth(adminToken) });
});

test('contact email goes through the configured transport (json in tests)', async () => {
  const created = await postJson('/api/contacts', { name: 'Email Recipient', email: 'email-recipient@test.test' }, adminToken);
  const { contact } = await j(created);
  const res = await postJson(`/api/contacts/${contact.id}/email`, { subject: 'Hello', text: 'Hi from the test suite' }, adminToken);
  assert.equal(res.status, 200);
  const body = await j(res);
  assert.equal(body.ok, true);
  assert.equal(body.mode, 'json');
  await fetch(BASE + `/api/contacts/${contact.id}`, { method: 'DELETE', headers: auth(adminToken) });
});

test('webhook: create → signed test delivery → delete', async () => {
  // local receiver that captures the signed delivery
  const received = [];
  const receiver = http.createServer((req, reqRes) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      received.push({ headers: req.headers, body: JSON.parse(body || '{}') });
      reqRes.writeHead(200, { 'Content-Type': 'application/json' });
      reqRes.end('{}');
    });
  });
  await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
  const { port } = receiver.address();

  try {
    const created = await postJson('/api/webhooks', { url: `http://127.0.0.1:${port}/hook`, events: 'test' }, adminToken);
    assert.equal(created.status, 201);
    const { webhook } = await j(created);
    assert.ok(webhook.secret && webhook.secret.length >= 32);

    const test = await postJson(`/api/webhooks/${webhook.id}/test`, {}, adminToken);
    assert.equal(test.status, 200);

    // give the delivery path a beat, then verify signature
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(received.length, 1);
    const delivery = received[0];
    // dispatcher sends compact JSON.stringify — round-tripping preserves it exactly
    const raw = JSON.stringify(delivery.body);
    const expected = 'sha256=' + crypto.createHmac('sha256', webhook.secret).update(raw).digest('hex');
    assert.equal(delivery.headers['x-crm-signature'], expected);
    assert.equal(delivery.body.event, 'test');
    assert.equal(delivery.headers['x-crm-event'], 'test');

    const del = await fetch(BASE + `/api/webhooks/${webhook.id}`, { method: 'DELETE', headers: auth(adminToken) });
    assert.equal(del.status, 200);
  } finally {
    receiver.close();
  }
});

test('duplicate detection + admin merge re-parents deals and deletes the dupe', async () => {
  const a = await postJson('/api/contacts', { name: 'Dupe Person', email: 'dupe-person@test.test' }, adminToken);
  const { contact: first } = await j(a);
  const b = await postJson('/api/contacts', { name: 'Dupe Person Clone', email: 'Dupe-Person@test.test' }, adminToken);
  const { contact: second } = await j(b);
  const deal = await postJson('/api/deals', { title: 'Dupe deal', contact_id: second.id, amount: 100 }, adminToken);
  const { deal: dealRow } = await j(deal);

  const dupes = await j(await fetch(BASE + '/api/contacts/duplicates', { headers: auth(adminToken) }));
  const group = (dupes.groups || []).find((g) => g.email === 'dupe-person@test.test');
  assert.ok(group, 'duplicate group detected case-insensitively');
  assert.ok(group.contacts.length >= 2);

  const merge = await postJson('/api/contacts/merge', { keep_id: first.id, merge_ids: [second.id] }, adminToken);
  assert.equal(merge.status, 200);

  const check = await j(await fetch(BASE + `/api/contacts?search=dupe-person@test.test`, { headers: auth(adminToken) }));
  assert.equal(check.contacts.length, 1);
  assert.equal(check.contacts[0].id, first.id);

  const deals = await j(await fetch(BASE + '/api/deals?limit=50', { headers: auth(adminToken) }));
  const mergedDeal = deals.deals.find((d) => d.id === dealRow.id);
  assert.equal(mergedDeal.contact_id, first.id);

  await fetch(BASE + `/api/deals/${dealRow.id}`, { method: 'DELETE', headers: auth(adminToken) });
  await fetch(BASE + `/api/contacts/${first.id}`, { method: 'DELETE', headers: auth(adminToken) });
});

test('merge endpoint rejects viewer and non-admin callers', async () => {
  const created = await postJson('/api/employees', { name: 'Merge Viewer', role: 'viewer' }, adminToken);
  const { credentials } = await j(created);
  const { body: vl } = await login(credentials.employeeId, credentials.pin);
  const res = await postJson('/api/contacts/merge', { keep_id: 1, merge_ids: [2] }, vl.token);
  assert.equal(res.status, 403);
});

test('ICS feed: token rotation → subscribe → unknown token 404s', async () => {
  const people = await j(await fetch(BASE + '/api/employees', { headers: auth(adminToken) }));
  const meAdmin = (people.employees || []).find((e) => e.employee_id === 'ADM001');
  const created = await postJson('/api/tasks', { title: 'ICS feed task', due_date: '2099-12-31', assignee_id: meAdmin.id }, adminToken);
  assert.equal(created.status, 201);
  const { task } = await j(created);

  const rot = await postJson('/api/calendar/token', {}, adminToken);
  assert.equal(rot.status, 200);
  const { token } = await j(rot);
  assert.ok(token && token.length >= 32);

  const feed = await fetch(`${BASE}/api/calendar.ics?token=${token}`);
  assert.equal(feed.status, 200);
  assert.match(feed.headers.get('content-type') || '', /text\/calendar/);
  const ics = await feed.text();
  assert.ok(ics.includes('BEGIN:VCALENDAR'));
  assert.ok(ics.includes('ICS feed task'));

  const bad = await fetch(`${BASE}/api/calendar.ics?token=${'0'.repeat(48)}`);
  assert.equal(bad.status, 404);

  await fetch(BASE + `/api/tasks/${task.id}`, { method: 'DELETE', headers: auth(adminToken) });
});

test('reports range filters win-rate window and rejects inverted range', async () => {
  const month = '2026-10';
  const res = await fetch(`${BASE}/api/reports?from=${month}-01&to=${month}-31`, { headers: auth(adminToken) });
  assert.equal(res.status, 200);
  const body = await j(res);
  assert.deepEqual(body.monthly.map((m) => m.month), [month]);

  const bad = await fetch(`${BASE}/api/reports?from=2026-10-31&to=2026-10-01`, { headers: auth(adminToken) });
  assert.equal(bad.status, 400);
});

test('calendar reschedule semantics: PATCH task due_date and deal close_date persist', async () => {
  const taskRes = await postJson('/api/tasks', { title: 'Reschedule me', due_date: '2026-12-20' }, adminToken);
  const { task } = await j(taskRes);
  const patch = await fetch(`${BASE}/api/tasks/${task.id}`, {
    method: 'PATCH', headers: auth(adminToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ due_date: '2026-12-25' }),
  });
  assert.equal(patch.status, 200);
  assert.equal((await j(patch)).task.due_date, '2026-12-25');

  const dealRes = await postJson('/api/deals', { title: 'Reschedule deal', close_date: '2026-12-20', amount: 10 }, adminToken);
  const { deal } = await j(dealRes);
  const dpatch = await fetch(`${BASE}/api/deals/${deal.id}`, {
    method: 'PATCH', headers: auth(adminToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ close_date: '2026-12-28' }),
  });
  assert.equal(dpatch.status, 200);
  assert.equal((await j(dpatch)).deal.close_date, '2026-12-28');

  await fetch(BASE + `/api/tasks/${task.id}`, { method: 'DELETE', headers: auth(adminToken) });
  await fetch(BASE + `/api/deals/${deal.id}`, { method: 'DELETE', headers: auth(adminToken) });
});

test('logout-all revokes only that account’s sessions', async () => {
  const created = await postJson('/api/employees', { name: 'Revoke Person', role: 'employee' }, adminToken);
  assert.equal(created.status, 201);
  const creds = (await j(created)).credentials;
  const l = await login(creds.employeeId, creds.pin);
  const t1 = l.body.token;
  const before = await fetch(BASE + '/api/auth/me', { headers: auth(t1) });
  assert.equal(before.status, 200);
  await postJson('/api/auth/logout-all', {}, t1);
  const afterLogout = await fetch(BASE + '/api/auth/me', { headers: auth(t1) });
  assert.equal(afterLogout.status, 401);
  const adminMe = await fetch(BASE + '/api/auth/me', { headers: auth(adminToken) });
  assert.equal(adminMe.status, 200);
});

test('MFA: enroll → enable → login requires code → verify → disable', async () => {
  const created = await postJson('/api/employees', { name: 'MFA Person', role: 'employee' }, adminToken);
  assert.equal(created.status, 201);
  const creds = (await j(created)).credentials;

  const first = await login(creds.employeeId, creds.pin);
  assert.equal(first.status, 200);
  assert.ok(first.body.token);

  const enroll = await postJson('/api/auth/mfa/enroll', {}, first.body.token);
  assert.equal(enroll.status, 200);
  const { secret, otpauth, qr } = await j(enroll);
  assert.ok(secret && otpauth.startsWith('otpauth://totp/') && qr.startsWith('data:image/png'));

  const bad = await postJson('/api/auth/mfa/enable', { code: '000000' }, first.body.token);
  // 000000 is (astronomically likely) not the live code — enabling with a wrong code must fail.
  assert.ok([401, 400].includes(bad.status));

  const enable = await postJson('/api/auth/mfa/enable', { code: generateTOTP(secret) }, first.body.token);
  assert.equal(enable.status, 200);

  // PIN alone no longer yields a session.
  const challenged = await login(creds.employeeId, creds.pin);
  assert.equal(challenged.status, 200);
  assert.equal(challenged.body.mfa_required, true);
  assert.ok(!challenged.body.token);

  const verify = await postJson('/api/auth/mfa/verify', { mfa_token: challenged.body.mfa_token, code: generateTOTP(secret) });
  assert.equal(verify.status, 200);
  const session = (await j(verify));
  assert.ok(session.token);

  // Disabling requires the PIN — a wrong one is rejected.
  const wrongPin = await postJson('/api/auth/mfa/disable', { pin: '0000' }, session.token);
  assert.equal(wrongPin.status, 400);
  const disable = await postJson('/api/auth/mfa/disable', { pin: creds.pin }, session.token);
  assert.equal(disable.status, 200);
});

test('change-PIN revokes other sessions but keeps the caller signed in', async () => {
  const created = await postJson('/api/employees', { name: 'Pin Person', role: 'employee' }, adminToken);
  const creds = (await j(created)).credentials;
  const l = await login(creds.employeeId, creds.pin);
  const oldToken = l.body.token;
  const change = await postJson('/api/auth/change-pin', { currentPin: creds.pin, newPin: '654321' }, oldToken);
  assert.equal(change.status, 200);
  const fresh = (await j(change));
  assert.ok(fresh.token, 'change-pin returns a fresh token');
  const stale = await fetch(BASE + '/api/auth/me', { headers: auth(oldToken) });
  assert.equal(stale.status, 401, 'old token revoked');
  const alive = await fetch(BASE + '/api/auth/me', { headers: auth(fresh.token) });
  assert.equal(alive.status, 200, 'caller session survives');
});

test('custom fields: admin-only defs, validation, CSV export column', async () => {
  const denied = await postJson('/api/custom-fields', { key: 'tier', label: 'Tier', type: 'select', options: ['Gold', 'Silver'] }, memberToken);
  assert.equal(denied.status, 403);

  const create = await postJson('/api/custom-fields', { entity: 'contact', key: 'tier', label: 'Tier', type: 'select', options: ['Gold', 'Silver'] }, adminToken);
  assert.equal(create.status, 201);
  const field = (await j(create)).field;

  const ok = await postJson('/api/contacts', { name: 'Tier Person', email: 'tierperson@example.test', custom_fields: { tier: 'Gold' } }, adminToken);
  assert.equal(ok.status, 201);
  const contact = (await j(ok)).contact;
  assert.equal(contact.custom_fields.tier, 'Gold');

  const badValue = await postJson('/api/contacts', { name: 'Tier Bad', custom_fields: { tier: 'Platinum' } }, adminToken);
  assert.equal(badValue.status, 400);
  const unknownKey = await postJson('/api/contacts', { name: 'Tier Bad2', custom_fields: { nonsense: 'x' } }, adminToken);
  assert.equal(unknownKey.status, 400);

  const csvRes = await fetch(BASE + '/api/export/contacts.csv', { headers: auth(adminToken) });
  const csvText = await csvRes.text();
  assert.ok(csvText.includes('Tier'), 'export carries the custom field label');

  const del = await fetch(BASE + `/api/custom-fields/${field.id}`, { method: 'DELETE', headers: auth(adminToken) });
  assert.equal(del.status, 200);
  await fetch(BASE + `/api/contacts/${contact.id}`, { method: 'DELETE', headers: auth(adminToken) });
});

test('audit chain verifies from genesis (admin only)', async () => {
  const denied = await fetch(BASE + '/api/audit/verify', { headers: auth(memberToken) });
  assert.equal(denied.status, 403);
  const res = await fetch(BASE + '/api/audit/verify', { headers: auth(adminToken) });
  assert.equal(res.status, 200);
  const body = await j(res);
  assert.equal(body.ok, true, `chain broken at ${body.brokenAt}: ${body.reason}`);
  assert.ok(body.checked > 0);
});

test('gdpr export returns the caller’s own data', async () => {
  const res = await fetch(BASE + '/api/gdpr/export', { headers: auth(memberToken) });
  assert.equal(res.status, 200);
  const body = await j(res);
  assert.equal(body.employee.employee_id, 'EMP001');
  for (const key of ['assigned_tasks', 'created_tasks', 'activities', 'notifications', 'chat_messages']) {
    assert.ok(Array.isArray(body[key]), `export includes ${key}`);
  }
});

test('gdpr anonymize erases contact PII (admin only)', async () => {
  const created = await postJson('/api/contacts', { name: 'Secret Person', email: 'secret-person@example.test', phone: '+1 555 0100', notes: 'private note', custom_fields: {} }, adminToken);
  const contact = (await j(created)).contact;

  const denied = await fetch(BASE + `/api/contacts/${contact.id}/anonymize`, { method: 'POST', headers: auth(memberToken) });
  assert.equal(denied.status, 403);

  const anon = await fetch(BASE + `/api/contacts/${contact.id}/anonymize`, { method: 'POST', headers: auth(adminToken) });
  assert.equal(anon.status, 200);

  const list = await j(await fetch(BASE + '/api/contacts?search=Anonymized', { headers: auth(adminToken) }));
  const found = list.contacts.find((c) => c.id === contact.id);
  assert.equal(found.name, 'Anonymized contact');
  assert.equal(found.email, null);
  assert.equal(found.phone, null);
  assert.equal(found.notes, null);
});

test('metrics endpoint is admin-only and reports shape', async () => {
  const denied = await fetch(BASE + '/api/metrics', { headers: auth(memberToken) });
  assert.equal(denied.status, 403);
  const res = await fetch(BASE + '/api/metrics', { headers: auth(adminToken) });
  assert.equal(res.status, 200);
  const body = await j(res);
  assert.ok(body.counts.employees >= 2);
  assert.ok(body.schema_version >= 7);
  assert.ok(body.uptime_seconds >= 0);
});

test('inbound email webhook authenticates, matches contact, logs activity', async () => {
  const created = await postJson('/api/contacts', { name: 'Mail Person', email: 'mailperson@example.test' }, adminToken);
  assert.equal(created.status, 201);

  const wrong = await fetch(BASE + '/api/inbound/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Inbound-Token': 'definitely-wrong-token' },
    body: JSON.stringify({ from: 'mailperson@example.test', subject: 'Pricing?', text: 'please send pricing' }),
  });
  assert.equal(wrong.status, 401);

  const res = await fetch(BASE + '/api/inbound/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Inbound-Token': 'test-inbound-token-123' },
    body: JSON.stringify({ from: 'mailperson@example.test', subject: 'Pricing?', text: 'please send pricing' }),
  });
  assert.equal(res.status, 201);
  const body = await j(res);
  assert.equal(body.matched, true);
  assert.equal(body.contact_id, (await j(created)).contact.id);

  const tl = JSON.stringify(await j(await fetch(BASE + `/api/contacts/${body.contact_id}/timeline`, { headers: auth(adminToken) })));
  assert.ok(tl.includes('Inbound email'), 'timeline records the inbound mail');
});

test('MFA recovery codes: one-time login, code is consumed, status tracks remaining', async () => {
  const created = await postJson('/api/employees', { name: 'Recovery Person', role: 'employee' }, adminToken);
  const creds = (await j(created)).credentials;
  const first = await login(creds.employeeId, creds.pin);
  const enroll = await postJson('/api/auth/mfa/enroll', {}, first.body.token);
  const { secret } = await j(enroll);
  const enable = await postJson('/api/auth/mfa/enable', { code: generateTOTP(secret) }, first.body.token);
  assert.equal(enable.status, 200);
  const codes = (await j(enable)).recovery_codes;
  assert.equal(codes.length, 8);

  const challenged = await login(creds.employeeId, creds.pin);
  assert.equal(challenged.body.mfa_required, true);
  const v1 = await postJson('/api/auth/mfa/verify', { mfa_token: challenged.body.mfa_token, code: codes[0] });
  assert.equal(v1.status, 200);
  const used = (await j(v1));
  assert.equal(used.recovery_used, true);
  assert.equal(used.recovery_remaining, 7);

  // The same code cannot be used twice.
  const challenged2 = await login(creds.employeeId, creds.pin);
  const v2 = await postJson('/api/auth/mfa/verify', { mfa_token: challenged2.body.mfa_token, code: codes[0] });
  assert.equal(v2.status, 401);

  const status = await fetch(BASE + '/api/auth/mfa/status', { headers: auth(used.token) });
  assert.equal((await j(status)).recovery_remaining, 7);

  // Regenerating mints a fresh set and invalidates the old ones.
  const regen = await postJson('/api/auth/mfa/recovery-codes', {}, used.token);
  assert.equal(regen.status, 200);
  const fresh = (await j(regen)).recovery_codes;
  assert.equal(fresh.length, 8);
  const challenged3 = await login(creds.employeeId, creds.pin);
  const v3 = await postJson('/api/auth/mfa/verify', { mfa_token: challenged3.body.mfa_token, code: codes[1] });
  assert.equal(v3.status, 401, 'old set invalidated after regenerate');
  const challenged4 = await login(creds.employeeId, creds.pin);
  const v4 = await postJson('/api/auth/mfa/verify', { mfa_token: challenged4.body.mfa_token, code: fresh[0] });
  assert.equal(v4.status, 200, 'fresh code works');
});
