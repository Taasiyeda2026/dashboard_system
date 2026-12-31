import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workspace = await readFile(new URL('../frontend/src/manager-board-workspace-runtime.js', import.meta.url), 'utf8');
const attendance = await readFile(new URL('../frontend/src/screens/attendance-control.js', import.meta.url), 'utf8');
const api = await readFile(new URL('../frontend/src/api.js', import.meta.url), 'utf8');
const finalFixes = await readFile(new URL('../frontend/src/manager-board-final-fixes-runtime.js', import.meta.url), 'utf8');
const bridge = await readFile(new URL('../frontend/src/payroll-attendance-v2-bridge.js', import.meta.url), 'utf8');
const snapshotMigration = await readFile(new URL('../supabase/migrations/20260926203000_manager_attendance_review_snapshot.sql', import.meta.url), 'utf8');

test('manager attendance drilldown loads only the clicked instructor on demand', () => {
  assert.match(workspace, /async function openEmployeeAttendance\(host, empId, roster, context, onWrite, reviewFilter\)/);
  assert.match(workspace, /selectedRoster = empId \? roster\.filter\(\(row\) => text\(row\.emp_id\) === text\(empId\)\) : roster/);
  assert.match(workspace, /bindEmbeddedAttendance\(report, selectedRoster, context, onWrite, empId, reviewFilter\)/);
  assert.match(workspace, /initialTarget: \{ employeeId, monthKey: context\.ym, reviewFilter \}/);
  assert.match(workspace, /button\.textContent = 'טוען דוח…'/);
  assert.match(workspace, /overview\.actionLabel/);
  assert.doesNotMatch(workspace, /פתח דוח לבדיקה/);
});

test('manager drilldown scopes dashboard sources and does not block on route generation', () => {
  assert.match(workspace, /prop === 'attendanceControlDashboardSources'/);
  assert.match(workspace, /employeeIds,[\s\S]*skipRouteBuild: true,[\s\S]*compactScope: true/);
  assert.match(api, /attendanceControlDashboardSources: async \(\{ employeeIds = \[\], fromDate = '', toDate = '', skipRouteBuild = true, compactScope = false \}/);
  assert.match(api, /void skipRouteBuild;/);
});

test('manager attendance overview derives status and action from workflow in the renderer', () => {
  assert.match(workspace, /resolveManagerAttendanceOverviewState/);
  assert.match(attendance, /טרם אושר ע״י העובד/);
  assert.match(attendance, /אושר על ידי העובד/);
  assert.doesNotMatch(finalFixes, /setAttendanceWorkflowBadge/);
  assert.doesNotMatch(finalFixes, /attendanceControlMonthWorkflowStatuses/);
});


test('manager detail uses the snapshot and does not repeat the full load after a snapshot failure', () => {
  assert.match(workspace, /function buildScopedAttendanceApi\(roster, snapshot = null, onWrite = null\)/);
  assert.match(workspace, /const records = snapshot\?\.records \?\? await target\.attendanceControlRecords/);
  assert.match(workspace, /if \(snapshot\?\.sources\) return snapshot\.sources/);
  assert.match(workspace, /prop === 'listPayrollControlApprovals' && snapshot/);
  assert.match(workspace, /prop === 'attendanceControlMonthWorkflowStatuses' && snapshot/);
  assert.match(workspace, /טעינת דוח הנוכחות נכשלה\. יש לנסות שוב\./);
  assert.doesNotMatch(workspace, /falling back to scoped reads/);
});

test('compact manager detail avoids loading the full school catalog and scopes activities at Supabase', () => {
  assert.match(api, /compactScope \? Promise\.resolve\(null\) : readAuthoritySchoolCatalog\(\)/);
  assert.match(api, /employeeIds: compactScope \? ids : \[\]/);
  assert.match(api, /query = query\.or\(\`emp_id\.in\.\(\$\{values\}\),emp_id_2\.in\.\(\$\{values\}\)\`\)/);
  assert.match(api, /effectiveCatalog = \{[\s\S]*schoolLookup: buildSchoolCatalogLookup\(compactSchools\)[\s\S]*authorityLookup: buildAuthorityCatalogLookup\(compactAuthorities\)/);
});


test('manager attendance snapshot bridge performs one RPC and normalizes the response', () => {
  assert.match(bridge, /api\.managerAttendanceReviewSnapshot = async function/);
  assert.match(bridge, /supabase\.rpc\('get_manager_attendance_review_snapshot'/);
  assert.match(bridge, /legacyRecordsFromSnapshotParts/);
  assert.match(bridge, /schoolLookup: \{ list:/);
  assert.match(bridge, /authorityLookup: \{ list:/);
});

test('snapshot RPC contains the full manager review payload behind server-side authorization', () => {
  assert.match(snapshotMigration, /create or replace function public\.get_manager_attendance_review_snapshot/);
  assert.match(snapshotMigration, /payroll_attendance_permission_denied/);
  assert.match(snapshotMigration, /get_payroll_attendance_records/);
  assert.match(snapshotMigration, /from public\.activities a/);
  assert.match(snapshotMigration, /scheduling_travel_cache/);
  assert.match(snapshotMigration, /get_payroll_attendance_month_statuses/);
  assert.match(snapshotMigration, /grant execute on function public\.get_manager_attendance_review_snapshot/);
});
