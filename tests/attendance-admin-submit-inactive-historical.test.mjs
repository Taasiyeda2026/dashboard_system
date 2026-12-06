import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const old = await readFile(new URL('../supabase/migrations/20261206095500_restore_admin_attendance_submit.sql', import.meta.url), 'utf8');
const next = await readFile(new URL('../supabase/migrations/20261206100500_admin_submit_inactive_historical.sql', import.meta.url), 'utf8');
test('only historical target eligibility changes; admin, records, travel, audit and payroll guards remain identical', () => {
  assert.equal(next, old.replace("where u.emp_id::text = btrim(p_employee_id)\n    and u.is_active = true", "where u.emp_id::text = btrim(p_employee_id)\n    and (u.is_active = true or p_month_key < to_char(current_timestamp at time zone 'Asia/Jerusalem', 'YYYY-MM'))"));
  assert.ok(next.includes("where u.emp_id::text = btrim(p_employee_id)\n    and (u.is_active = true or p_month_key < to_char(current_timestamp at time zone 'Asia/Jerusalem', 'YYYY-MM'))"));
});
