/**
 * Admin/CLI helper to reset ANY employee's PIN — including the workspace
 * admin — when nobody can sign in. Run locally on the host:
 *
 *   node scripts/reset-pin.mjs EMP001                 # random 6-digit PIN
 *   node scripts/reset-pin.mjs EMP001 123456          # explicit PIN
 *
 * Uses the same database file as the server (OFFICE_CRM_DB override honored).
 * Writes an 'auth.reset_pin' row to the audit log. The old PIN is lost
 * forever (only the bcrypt hash is replaced).
 */
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

const [, , employeeId, explicitPin] = process.argv;
if (!employeeId) {
  console.error('Usage: node scripts/reset-pin.mjs <EMPLOYEE_ID> [newPin]');
  process.exit(2);
}
const pin = explicitPin || String(crypto.randomInt(0, 1000000)).padStart(6, '0');
if (!/^\d{4,8}$/.test(pin)) {
  console.error('PIN must be 4 to 8 digits.');
  process.exit(2);
}

const { initDb, db, audit } = require('../db');
(async () => {
  await initDb();
  const employee = db.prepare('SELECT id, name, employee_id FROM employees WHERE employee_id = ?').get(employeeId);
  if (!employee) {
    console.error(`No such employee: ${employeeId}`);
    process.exit(1);
  }
  db.prepare('UPDATE employees SET pin_hash = ?, token_version = token_version + 1 WHERE id = ?').run(bcrypt.hashSync(pin, 10), employee.id);
  audit('cli', 'auth.reset_pin', 'employee', employee.id, `${employee.employee_id} via scripts/reset-pin.mjs`);
  console.log(`PIN reset for ${employee.name} (${employee.employee_id}): ${pin}`);
  process.exit(0);
})().catch((err) => {
  console.error('Reset failed:', err);
  process.exit(1);
});
