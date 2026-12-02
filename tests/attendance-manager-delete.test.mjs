import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = path => readFile(new URL('../'+path,import.meta.url),'utf8');
test('activities manager attendance deletion is scoped, audited and gated', async () => {
  const sql = await read('supabase/migrations/20261201103000_activities_manager_attendance_delete.sql');
  assert.match(sql,/auth\.uid\(\) is null or coalesce\(public\.app_current_role\(\),''\) <> 'activities_manager'/);
  assert.match(sql,/attendance_manager_can_review_employee\(v_record\.emp_id\)/);
  assert.match(sql,/v_month\.status is distinct from 'submitted'/);
  assert.match(sql,/v_month\.manager_approved_at is not null/);
  assert.match(sql,/av2_attendance_month_is_closed/);
  assert.match(sql,/payroll_control_approvals/);
  assert.match(sql,/generation_kind is not null/);
  assert.match(sql,/attendance_manager_record_reviews/);
  assert.match(sql,/insert into private\.attendance_manager_record_deletions/);
  assert.match(sql,/delete from public\.attendance_records where id=p_record_id/);
  assert.match(sql,/manager_return_attendance_month_for_correction/);
  assert.match(sql,/revoke all on function public\.delete_manager_attendance_record\(uuid\) from public, anon, authenticated/);
  assert.match(sql,/grant execute on function public\.delete_manager_attendance_record\(uuid\) to authenticated/);
});
test('deletion is explicit, confirmed and refreshes the manager view', async () => {
  const ui = await read('frontend/src/screens/attendance-control.js');
  const bridge = await read('frontend/src/payroll-attendance-v2-bridge.js');
  assert.match(ui,/const allowReopened = \['activities_manager','admin'\]\.includes\(role\)/);
  assert.match(ui,/canDeleteAttendance: allowReopened/);
  assert.match(ui,/options\.canDeleteAttendance && !approved/);
  assert.match(ui,/data-attendance-delete-record/);
  assert.match(ui,/defaultView\.confirm\('למחוק את רשומת הנוכחות/);
  assert.match(ui,/api\.attendanceControlDeleteRecord\(recordId, entry\.attendance\?\._source\?\.recordUpdatedAt\)/);
  assert.match(ui,/response\.reopened/);
  assert.match(bridge,/supabase\.rpc\('delete_manager_attendance_record',\{p_record_id:recordId,p_expected_updated_at:expectedUpdatedAt\}\)/);
  assert.match(bridge,/if \(!data\?\.deleted\)/);
});

test('manager controls reflect record approval and rejected travel independently', async () => {
  const { resultsHtml } = await import('../frontend/src/screens/attendance-control.js');
  const recordId = '00000000-0000-4000-8000-000000000001';
  const row = { recordId, employeeId: '1501', employeeName: 'בדיקה', date: '2026-11-05',
    startTime: '09:00', endTime: '10:00', workHours: 1, activityType: 'קורס' };
  const entry = { id: 'entry', attendance: row, final: row, managerRecordApproved: true };
  const result = { comparisons: [], notCompared: [entry], dashboardOnly: [], dailyKilometers: [],
    dailyTravelReports: [{ emp_id: '1501', travel_date: row.date, review_status: 'rejected' }] };
  const options = { canDeleteAttendance: true, workflowByEmployee: {
    '1501': { workflow_status: 'submitted', attendance_submission_status: 'submitted' }
  } };
  const render = () => resultsHtml(result, '2026-11', options);
  assert.match(render(), /data-attendance-unapprove-record="entry"/);
  assert.doesNotMatch(render(), /data-attendance-delete-record="entry"/);
  assert.match(render(), /data-payroll-pending-travel="1"/);
  result.dailyTravelReports[0].eligible_for_signoff = true;
  assert.match(render(), /data-payroll-pending-travel="0"/);
  result.dailyTravelReports[0].review_status = 'approved';
  result.dailyTravelReports[0].eligible_for_signoff = false;
  assert.match(render(), /data-payroll-pending-travel="1"/);
  result.dailyTravelReports[0].eligible_for_signoff = true;
  assert.match(render(), /data-payroll-pending-travel="0"/);
  entry.managerRecordApproved = false;
  assert.doesNotMatch(render(), /data-attendance-unapprove-record="entry"/);
  assert.match(render(), /data-attendance-delete-record="entry"/);
  options.workflowByEmployee['1501'] = { workflow_status: 'not_submitted', attendance_submission_status: 'reopened' };
  assert.doesNotMatch(render(), /data-attendance-delete-record="entry"/);
  options.allowReopened = true;
  assert.match(render(), /data-attendance-delete-record="entry"/);
  assert.doesNotMatch(render(), /data-payroll-finish=/);
  options.canCancelSignature = true;
  options.workflowByEmployee['1501'] = { workflow_status:'manager_approved',
    attendance_submission_status:'locked',manager_approved_at:'2026-11-07T10:10:00Z' };
  assert.match(render(), /data-attendance-cancel-signature="1501"/);
  options.approvalsByEmployee = {'1501':{status:'admin_approved'}};
  assert.doesNotMatch(render(), /data-attendance-cancel-signature=/);
});

test('instructor errors keep month locks, stale records and permission failures distinct', async () => {
  const { instructorAttendanceError } = await import('../attendance/src/services/instructor-error.service.js');
  assert.match(instructorAttendanceError({ message: 'attendance_month_locked' }), /החודש נעול/);
  assert.match(instructorAttendanceError({ code: 'PGRST116', message: 'no rows' }), /השתנתה/);
  assert.match(instructorAttendanceError({ code: '42501', message: 'permission denied' }), /לא התיר/);
  assert.match(instructorAttendanceError({ code: '42501', message: 'הקורס אינו משויך למדריך בתאריך המדווח בדשבורד' }), /הקורס אינו משויך/);
});
