import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isMissingAttendanceBonusRpc } from '../frontend/src/attendance-course-bonuses.js';

test('bonus reads treat an undeployed RPC as missing, but not other failures', () => {
  assert.equal(isMissingAttendanceBonusRpc({ code: 'PGRST202', message: 'Could not find the function public.get_attendance_course_bonuses(p_employee_id, p_month_key) in the schema cache' }), true);
  assert.equal(isMissingAttendanceBonusRpc({ code: '42883', message: 'function public.get_attendance_course_bonuses(text, text) does not exist' }), true);
  assert.equal(isMissingAttendanceBonusRpc({ message: 'Could not find the function public.get_payroll_attendance_course_bonuses' }), true);
  assert.equal(isMissingAttendanceBonusRpc({ code: 'P0001', message: 'attendance_bonus_permission_denied' }), false);
  assert.equal(isMissingAttendanceBonusRpc({ code: '42501', message: 'permission denied for function get_attendance_course_bonuses' }), false);
  assert.equal(isMissingAttendanceBonusRpc({ message: 'Failed to fetch' }), false);
});
