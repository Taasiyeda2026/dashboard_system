import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canEditMonth, editBlockReason, resolveMonthDisplayStatus } from '../attendance/src/services/month-gate.service.js';

const migration = await readFile(
  new URL('../supabase/migrations/20261004180500_employee_self_submit_after_admin_reopen.sql', import.meta.url),
  'utf8'
);
const simplifyMigration = await readFile(
  new URL('../supabase/migrations/20261004184500_simplify_admin_attendance_reopen.sql', import.meta.url),
  'utf8'
);
const runtime = await readFile(new URL('../frontend/src/attendance-self-submit-reopen-runtime.js', import.meta.url), 'utf8');
const marker = await readFile(new URL('../frontend/src/release-marker-20260908.js', import.meta.url), 'utf8');
const dashboardSw = await readFile(new URL('../frontend/sw.js', import.meta.url), 'utf8');
const attendanceIndex = await readFile(new URL('../attendance/index.html', import.meta.url), 'utf8');
const attendanceSw = await readFile(new URL('../attendance/sw.js', import.meta.url), 'utf8');

test('normal month cutoff remains day 2 while explicit admin reopen stays editable until employee submits', () => {
  const oct4 = new Date(2026, 9, 4, 12, 0, 0);
  assert.equal(canEditMonth(2026, 9, null, oct4), false);
  assert.equal(canEditMonth(2026, 9, { status: 'open' }, oct4), false);
  assert.equal(canEditMonth(2026, 9, { status: 'reopened' }, oct4), true);
  assert.equal(canEditMonth(2026, 8, { status: 'reopened' }, oct4), true);
  assert.equal(canEditMonth(2026, 9, { status: 'submitted' }, oct4), false);
  assert.equal(canEditMonth(2026, 9, { status: 'locked' }, oct4), false);
});

test('October 4 month gate and Home status use the effective edit permission', () => {
  const oct4 = new Date(2026, 9, 4, 12, 0, 0);
  const closedMessage = /תקופת הדיווח לחודש זה הסתיימה/;

  assert.match(editBlockReason(2026, 9, null, oct4), closedMessage);
  assert.match(editBlockReason(2026, 8, null, oct4), closedMessage);
  assert.equal(resolveMonthDisplayStatus(null, canEditMonth(2026, 9, null, oct4)), 'closed');
  assert.equal(resolveMonthDisplayStatus({ status: 'reopened' }, canEditMonth(2026, 9, { status: 'reopened' }, oct4)), 'reopened');
  assert.equal(resolveMonthDisplayStatus(null, canEditMonth(2026, 10, null, oct4)), 'open');
  assert.equal(resolveMonthDisplayStatus({ status: 'submitted' }, false), 'submitted');
  assert.equal(resolveMonthDisplayStatus({ status: 'locked' }, false), 'locked');
  assert.equal(resolveMonthDisplayStatus({ status: 'approved_for_payroll' }, false), 'approved_for_payroll');
});

test('database reopen creates missing approval row and preserves target employee identity', () => {
  assert.match(migration, /insert into public\.attendance_month_approvals/);
  assert.match(migration, /on conflict \(emp_id, month_key\) do update/);
  assert.match(migration, /app\.av2_submission_override_emp_id/);
  assert.match(migration, /'employee_must_submit', true/);
  assert.match(migration, /reopened_at/);
});

test('singleton-admin reopen does not require or store reason/admin identity', () => {
  assert.match(simplifyMigration, /if v_role <> 'admin'/);
  assert.doesNotMatch(simplifyMigration, /attendance_reopen_reason_required/);
  assert.match(simplifyMigration, /reopened_by_user_id = null/);
  assert.match(simplifyMigration, /reopened_by_name = null/);
  assert.match(simplifyMigration, /reopen_reason = null/);
  assert.match(simplifyMigration, /'reopened_at', v_row\.reopened_at/);
  assert.doesNotMatch(simplifyMigration, /'reopened_by_name'/);
  assert.doesNotMatch(simplifyMigration, /'reason'/);
});

test('server write gate treats reopened as explicit exception and blocks final payroll', () => {
  assert.match(migration, /if v_status = 'reopened' then\s+return true;/);
  assert.match(migration, /pca\.status = 'approved_for_payroll'/);
  assert.match(migration, /if v_status in \('submitted', 'locked'\) then\s+return false;/);
});

test('admin submit-on-behalf is disabled for signed-in application users', () => {
  assert.match(
    migration,
    /revoke all on function public\.admin_submit_attendance_month_on_behalf\(text, text, text\)\s+from public, anon, authenticated;/
  );
});

test('dashboard runtime exposes one-click reopen without a reason prompt', () => {
  assert.match(runtime, /פתח לעובד להשלמה ואישור/);
  const adminPatch = runtime.split('async function patchAdminStandalone')[1].split('function managerMonthKey')[0];
  assert.doesNotMatch(adminPatch, /טרם אושר על ידי העובד|פתוח לעובד להשלמה ואישור|setStatusPill/);
  assert.match(runtime, /✓ המדריך אישר · ממתין לבקרת מנהל/);
  assert.match(runtime, /טרם אושר על ידי המדריך/);
  assert.match(runtime, /adminReopenAttendanceMonthForCorrection/);
  assert.match(runtime, /reason: null/);
  assert.doesNotMatch(runtime, /window\.prompt/);
  assert.doesNotMatch(runtime, /יש להזין סיבה/);
  assert.match(marker, /attendance-self-submit-reopen-runtime\.js\?v=[^\x27\x22]+/);
  assert.match(marker, /attendance-employee-self-submit-20261004-v2/);
  const dashboardCacheVersion = Number(dashboardSw.match(/const CACHE_VERSION = (\d+);/)?.[1]);
  assert.ok(dashboardCacheVersion >= 1887);
});

test('attendance app cache version still carries the reopened-month gate to instructors', () => {
  const version = Number(attendanceSw.match(/const CACHE_VERSION = (\d+);/)?.[1]);
  assert.ok(version >= 105);
  assert.ok(attendanceIndex.includes(`src/main.js?v=${version}"`));
});
