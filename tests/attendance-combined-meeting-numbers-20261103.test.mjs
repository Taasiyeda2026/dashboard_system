import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { JSDOM } from 'jsdom';
import {
  aggregateDashboardAttendanceRows,
  buildCorrectedAttendanceWorkbook,
  buildDashboardAttendanceRows,
  compareAttendanceRows,
  normalizeAttendanceApiRows,
  resultsHtml
} from '../frontend/src/screens/attendance-control.js';
import { buildAttendanceUpdatePayload } from '../frontend/src/screens/payroll-control-finish.js';

test('combined school report shows distinct dashboard meeting numbers instead of a dash', () => {
  const attendance = [{
    employeeId: '1528', employeeName: 'מדריך', date: '2026-10-21',
    activityType: 'קורס', program: 'טכנולוגיות החלל', school: 'רמבם מד-נהריה',
    authority: 'נהרייה', startTime: '08:20', endTime: '11:45',
    workHours: 4, meetingNo: '1, 2', kilometers: 56
  }];
  const dashboard = [
    { employeeId: '1528', date: '2026-10-21', activityId: 'ACT-1',
      activityType: 'course', program: 'טכנולוגיות החלל', school: 'רמבם מד-נהריה',
      authority: 'נהרייה', startTime: '08:20', endTime: '09:45',
      workHours: 2, meetingNo: 1, kilometers: 55.46 },
    { employeeId: '1528', date: '2026-10-21', activityId: 'ACT-2',
      activityType: 'course', program: 'טכנולוגיות החלל', school: 'רמבם מד-נהריה',
      authority: 'נהרייה', startTime: '10:15', endTime: '11:45',
      workHours: 2, meetingNo: 2, kilometers: null }
  ];
  const result = compareAttendanceRows(attendance, dashboard);
  assert.equal(result.comparisons.length, 1);
  assert.equal(result.comparisons[0].dashboard.meetingNo, '1, 2');
  assert.deepEqual(result.comparisons[0].dashboard.meetingNumbers, ['1','2']);
  assert.ok(!result.comparisons[0].differences.some(d => d.key === 'meetingNo'));
  const html = resultsHtml(result);
  assert.match(html, /מספר מפגש/);
  assert.doesNotMatch(html, /מספר מפגש שונה/);
});

const sameNumberActivity = (id, rowId, startTime, endTime, meetingNo = 9) => ({
  id, row_id: rowId, emp_id: '1502', instructor_name: 'אלדר מיכאל טייב',
  activity_name: 'ביומימיקרי', activity_type: 'course', activity_no: '6089',
  school: 'שמש גבולות', authority: 'אשכול', school_id: 2022, authority_id: 468,
  start_time: startTime, end_time: endTime,
  meetings: [{ date: '2026-12-16', meeting_no: meetingNo, start_time: startTime, end_time: endTime }]
});

const linkedAttendance = (sessionNumber, endTime = '13:00', workHours = 4) => normalizeAttendanceApiRows([{
  recordId: '45c81f3e-3163-49f4-b11e-ed5092e3e336', employeeId: '1502', employeeName: 'אלדר מיכאל טייב',
  employmentType: 'תעשיידע', attendanceDate: '2026-12-16', activityType: 'קורס',
  programName: 'ביומימיקרי', schoolName: 'שמש גבולות', municipality: 'אשכול',
  startTime: '09:45', endTime, workHours, sessionNumber, kilometers: 0
}]);

test('two activities that are both meeting 9 on the same day count as 9, 9', () => {
  const dashboard = aggregateDashboardAttendanceRows(buildDashboardAttendanceRows([
    sameNumberActivity(1690, 'ACT-9d569363-1e35-4f28-bb00-1cd04d899a65', '09:45', '11:10'),
    sameNumberActivity(1476, 'school_2027_101', '11:30', '13:00')
  ]));
  assert.equal(dashboard.length, 2, 'each activity keeps its own dashboard row');

  const result = compareAttendanceRows(linkedAttendance('9, 9'), dashboard);
  const [entry] = result.comparisons;
  assert.equal(result.comparisons.length, 1);
  assert.equal(entry.unmatched, false);
  assert.equal(entry.attendance.meetingNo, '9, 9');
  assert.equal(entry.dashboard.meetingNo, '9, 9');
  assert.deepEqual(entry.dashboard.meetingNumbers, ['9', '9']);
  assert.equal(entry.dashboard.meetingCount, 2);
  assert.equal(entry.dashboard.componentRows.length, 2);
  assert.ok(!entry.differences.some((difference) => difference.key === 'meetingNo'));
  assert.equal(result.dashboardOnly.length, 0, 'neither meeting is left as dashboard-only');

  const html = resultsHtml(result);
  assert.match(html, /<th>מספר מפגש<\/th>\s*<td>9, 9<\/td>\s*<td>9, 9<\/td>/);
  assert.doesNotMatch(html, /מספר המפגש שונה/);

  const workbook = buildCorrectedAttendanceWorkbook(result.comparisons, dashboard);
  const detail = XLSX.utils.sheet_to_json(workbook.Sheets['פירוט מלא'], { header: 1, raw: false });
  const meetingColumn = detail[0].indexOf('מספר מפגש');
  assert.equal(detail[1][meetingColumn], '9, 9');
});

test('three activities with the same meeting number count three meetings', () => {
  const dashboard = aggregateDashboardAttendanceRows(buildDashboardAttendanceRows([
    sameNumberActivity(1, 'A-1', '08:00', '09:30', 5),
    sameNumberActivity(2, 'A-2', '09:45', '11:15', 5),
    sameNumberActivity(3, 'A-3', '11:30', '13:00', 5)
  ]));
  const result = compareAttendanceRows(linkedAttendance('5, 5, 5', '13:00', 6), dashboard);
  const [entry] = result.comparisons;
  assert.equal(entry.dashboard.meetingNo, '5, 5, 5');
  assert.equal(entry.dashboard.meetingCount, 3);
  assert.ok(!entry.differences.some((difference) => difference.key === 'meetingNo'));
});

test('linked meeting list is shown read-only while editing and is not written back as one number', () => {
  const dashboard = aggregateDashboardAttendanceRows(buildDashboardAttendanceRows([
    sameNumberActivity(1690, 'ACT-1690', '09:45', '11:10'),
    sameNumberActivity(1476, 'ACT-1476', '11:30', '13:00')
  ]));
  const result = compareAttendanceRows(linkedAttendance('9, 9'), dashboard);
  result.comparisons[0].__recordEditing = true;
  const doc = new JSDOM(resultsHtml(result, '2026-12', {
    workflowByEmployee: { '1502': { workflow_status: 'employee_submitted', attendance_submission_status: 'submitted' } }
  })).window.document;
  assert.ok(doc.querySelector('[data-attendance-manual-input][data-field-key="startTime"]'));
  assert.equal(doc.querySelector('[data-attendance-manual-input][data-field-key="meetingNo"]'), null);

  const source = {
    ID: 'linked-meetings', employeeName: 'אלדר מיכאל טייב', employeeId: '1502', attendanceDate: '2026-12-16',
    startTime: '09:45', endTime: '13:00', workHours: 4, activityType: 'קורס', schoolName: 'שמש גבולות',
    municipality: 'אשכול', programName: 'ביומימיקרי', sessionNumber: '9, 9', totalExpenses: 0, kilometers: 0,
    publicTransport: false, publicTransportCost: 0, expensesDetails: '', notes: '', team: '', employmentType: '',
    attachmentsNames: '', status: 'submitted', approvedBy: '', approvedDate: ''
  };
  const attendance = { ...linkedAttendance('9, 9')[0], _source: source };
  const notesOnly = buildAttendanceUpdatePayload({ attendance, final: { ...attendance, notes: 'תיקון מנהל' } });
  assert.equal(notesOnly.changed, true);
  assert.equal(notesOnly.fields.notes, 'תיקון מנהל');
  assert.equal(Object.hasOwn(notesOnly.fields, 'sessionNumber'), false);

  const explicitMeeting = buildAttendanceUpdatePayload({ attendance, final: { ...attendance, meetingNo: '10' } });
  assert.equal(explicitMeeting.fields.sessionNumber, '10');

  const single = { ...attendance, meetingNo: '9', _source: { ...source, sessionNumber: '9' } };
  const singlePayload = buildAttendanceUpdatePayload({ attendance: single, final: { ...single, notes: 'x' } });
  assert.equal(singlePayload.fields.sessionNumber, '9');
});
