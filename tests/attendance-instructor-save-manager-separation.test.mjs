import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { instructorAttendanceError } from '../attendance/src/services/instructor-error.service.js';
import { listManualCancellationTravelConflictDays } from '../frontend/src/screens/attendance-control.js';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

const migration = await read('supabase/migrations/20261122180000_allow_manual_cancellation_save_manager_review.sql');
const attendanceService = await read('attendance/src/services/attendance.service.js');
const systemic = await read('supabase/migrations/20261105013000_attendance_systemic_b_through_e.sql');
const doublePay = await read('supabase/migrations/20261119190227_nov_travel_double_pay_guard.sql');
const control = await read('frontend/src/screens/attendance-control.js');
const attendanceSw = await read('attendance/sw.js');
const attendanceIndex = await read('attendance/index.html');
const frontendSw = await read('frontend/sw.js');
const config = await read('frontend/src/config.js');

test('instructor createRecord no longer blocks manual ביטול זמן on system travel path', () => {
  assert.doesNotMatch(
    attendanceService,
    /attendance_manual_cancellation_blocked_system_travel_path/
  );
  assert.match(attendanceService, /Double-pay \/ eligibility conflicts are manager\+payroll/);
});

test('migration turns the blocking trigger into a no-op without dropping payroll helpers', () => {
  assert.match(migration, /av2_block_manual_cancellation_when_system_path/);
  assert.match(migration, /Formerly raised attendance_manual_cancellation_blocked_system_travel_path/);
  assert.match(migration, /return new;/);
  assert.doesNotMatch(migration, /raise exception 'attendance_manual_cancellation_blocked_system_travel_path'/);
  assert.match(systemic, /av2_month_has_double_cancellation/);
  assert.match(doublePay, /attendance_double_cancellation_same_day/);
  assert.match(doublePay, /av2_month_has_double_cancellation/);
});

test('legacy blocked-code maps to refresh guidance, not a manager-approval save gate', () => {
  assert.match(
    instructorAttendanceError({ message: 'attendance_manual_cancellation_blocked_system_travel_path' }),
    /גרסת שרת ישנה|רעננו/
  );
  assert.doesNotMatch(
    instructorAttendanceError({ message: 'attendance_manual_cancellation_blocked_system_travel_path' }),
    /פנו למנהל לחריג|אישור מנהל/
  );
  assert.match(
    instructorAttendanceError({ message: 'attendance_double_cancellation_same_day' }),
    /כפל ביטול זמן/
  );
});

test('manager control flags real payable manual + travel cancellation conflicts without false-positiving km-only, no_travel, or Nov+ Legacy rows', () => {
  const conflicts = listManualCancellationTravelConflictDays(
    [
      // Real Nov+ overlap: manual (>0) + daily_travel_cancellation (>0)
      {
        attendance: {
          employeeId: '1538',
          date: '2026-11-19',
          activityType: 'ביטול זמן',
          workHours: 1.08,
          _source: { generation_kind: null },
        },
      },
      {
        attendance: {
          employeeId: '1538',
          date: '2026-11-19',
          activityType: 'ביטול זמן',
          workHours: 1.75,
          _source: { generationKind: 'daily_travel_cancellation' },
        },
      },
      // Real Nov+ overlap via approved dailyTravelReports with approved_cancellation_minutes > 0
      {
        attendance: {
          employeeId: '1538',
          date: '2026-11-18',
          activityType: 'ביטול זמן',
          workHours: 1,
          _source: {},
        },
      },
      // False-positive cases that must NOT be flagged:
      // 1) km/PT-only day (approved_cancellation_minutes = 0, daily_travel_cancellation workHours = 0)
      {
        attendance: {
          employeeId: '1528',
          date: '2026-11-30',
          activityType: 'ביטול זמן',
          workHours: 1.5,
          _source: {},
        },
      },
      {
        attendance: {
          employeeId: '1528',
          date: '2026-11-30',
          activityType: 'ביטול זמן',
          workHours: 0,
          _source: { generationKind: 'daily_travel_cancellation' },
        },
      },
      // 2) Legacy travel_time_cancellation on Nov+ date must be ignored
      {
        attendance: {
          employeeId: '1546',
          date: '2026-11-26',
          activityType: 'ביטול זמן',
          workHours: 1.5,
          _source: {},
        },
      },
      {
        attendance: {
          employeeId: '1546',
          date: '2026-11-26',
          activityType: 'ביטול זמן',
          workHours: 1.0,
          _source: { generationKind: 'travel_time_cancellation' },
        },
      },
      // 3) Regular non-cancellation activity
      {
        attendance: {
          employeeId: '1540',
          date: '2026-11-18',
          activityType: 'קורס',
          workHours: 2,
          _source: {},
        },
      },
    ],
    [
      { emp_id: 1538, travel_date: '2026-11-18', review_status: 'approved', no_travel: false, approved_cancellation_minutes: 45 },
      { emp_id: 1528, travel_date: '2026-11-30', review_status: 'approved', no_travel: false, approved_cancellation_minutes: 0 },
      { emp_id: 1546, travel_date: '2026-11-26', review_status: 'rejected', no_travel: false, approved_cancellation_minutes: 0 },
    ]
  );
  assert.deepEqual(conflicts, ['1538|2026-11-18', '1538|2026-11-19']);
  assert.match(control, /listManualCancellationTravelConflictDays/);
  assert.match(control, /ימי חשד לכפל ביטול זמן/);
  assert.match(control, /data-attendance-month-blockers/);
  assert.match(control, /data-double-cancellation-day/);
  assert.match(control, /חשד לכפל ביטול זמן עם נסיעות/);
  assert.match(control, /doubleCancellationIssue/);
});

test('attendance app scripts use the service-worker release and the dashboard retains both markers', () => {
  const attendanceVersion = Number(attendanceSw.match(/const CACHE_VERSION = (\d+)/)?.[1]);
  const dashboardVersion = Number(frontendSw.match(/const CACHE_VERSION = (\d+)/)?.[1]);
  assert.ok(attendanceVersion >= 184);
  assert.ok(dashboardVersion >= 2131);
  const entryVersions = [...attendanceIndex.matchAll(/(?:src|href)="[^"]+[?]v=(\d+)"/g)].map(match => Number(match[1]));
  assert.ok(entryVersions.length > 1);
  assert.ok(entryVersions.every(version => version === attendanceVersion));
  assert.match(config, /instructor-save-manager-separation-20261122-v1/);
  assert.match(config, /manager-conflict-day-visibility-20261123-v1/);
});
