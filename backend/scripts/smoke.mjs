/**
 * Smoke test against a RUNNING server. Usage:
 *   npm start            # in one terminal
 *   npm run smoke        # in another (or against BASE_URL)
 *
 * Env overrides: BASE_URL (default http://localhost:3000),
 *   EMPLOYEE_ID / EMPLOYEE_PIN (defaults EMP001 / 1234 — demo member),
 *   ADMIN_ID / ADMIN_PIN (defaults ADM001 / 0000 — only used if provided or reset).
 * Exits non-zero if any check fails.
 */
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const EID = process.env.EMPLOYEE_ID || 'EMP001';
const EPIN = process.env.EMPLOYEE_PIN || '1234';

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures += 1;
};

const req = async (method, path, { token, body, raw } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined && !raw) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  let data = null;
  const text = await res.text();
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, headers: res.headers, data };
};

(async () => {
  console.log(`Smoke testing ${BASE}\n`);

  // 1) Sign-in works and returns a token + the employee profile
  const login = await req('POST', '/api/auth/login', { body: { employeeId: EID, pin: EPIN } });
  check('login', login.status === 200 && login.data?.token && login.data?.employee?.employee_id === EID);
  const token = login.data?.token;

  // 2) Authenticated dashboard + reports respond with the expected shape
  const dash = await req('GET', '/api/dashboard', { token });
  check('dashboard aggregate', dash.status === 200 && dash.data?.myStats && dash.data?.stats, `status=${dash.status}`);
  const reports = await req('GET', '/api/reports', { token });
  check('reports aggregate', reports.status === 200 && reports.data?.funnel && reports.data?.winRate && reports.data?.monthly !== undefined, `status=${reports.status}`);

  // 3) Core resources list
  for (const path of ['/api/contacts', '/api/deals', '/api/tasks']) {
    const r = await req('GET', path, { token });
    check(`GET ${path}`, r.status === 200, `status=${r.status}`);
  }

  // 4) CSV export works and looks like CSV
  const csv = await fetch(`${BASE}/api/export/contacts.csv`, { headers: { Authorization: `Bearer ${token}` } });
  const csvText = await csv.text();
  check('contacts CSV export', csv.status === 200 && csvText.includes('Name,Company'), `status=${csv.status}`);

  // 5) Import round-trip — should create (first run) or skip (email exists); then clean up after ourselves
  const imp = await req('POST', '/api/import/contacts', { token, body: { csv: 'name,email\nSmoke Test,smoke@example.com\n' } });
  check('contacts CSV import', imp.status === 200 && typeof imp.data?.created === 'number', `created=${imp.data?.created}`);
  const found = await req('GET', '/api/contacts?search=smoke@example.com', { token });
  const smokeRow = (found.data?.contacts || []).find((c) => c.email === 'smoke@example.com');
  if (smokeRow) await req('DELETE', `/api/contacts/${smokeRow.id}`, { token });

  // 6) Unauthorised access is rejected
  const anon = await req('GET', '/api/dashboard');
  check('anonymous blocked', anon.status === 401);

  // 7) Wrong PIN rejected (a couple only — the login limiter kicks in beyond 30 failures)
  const bad = await req('POST', '/api/auth/login', { body: { employeeId: EID, pin: '9999' } });
  check('wrong PIN rejected', bad.status === 401);

  // 8) SPA is served
  const page = await fetch(`${BASE}/login`);
  const html = await page.text();
  check('SPA served', page.status === 200 && html.includes('<div id="root">'));

  console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error('Smoke test crashed:', err);
  process.exit(1);
});
