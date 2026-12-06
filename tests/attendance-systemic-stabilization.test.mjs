import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as XLSX from 'xlsx';
import { buildAdminAttendanceTotals } from '../frontend/src/admin-attendance-totals.js';
import {
  snapshotAttendanceRow,
  buildPayrollApprovedSnapshot,
  buildPayrollApprovalPrintHtml
} from '../frontend/src/screens/payroll-control-finish.js';
import {
  buildMaofDailyExcelRows,
  summarizeFinanceAttendance
} from '../frontend/src/screens/finance-attendance-summary.js';
import { buildMonthlySummaryItems } from '../attendance/src/components/monthly-report-summary.js';
import { exportMonthToExcel } from '../attendance/src/services/excel.service.js';

const migrationSql = await readFile(
  new URL('../supabase/migrations/20261203172404_attendance_systemic_stabilization.sql', import.meta.url),
  'utf8'
);
const apiJs = await readFile(new URL('../frontend/src/api.js', import.meta.url), 'utf8');
const bridgeJs = await readFile(new URL('../frontend/src/payroll-attendance-v2-bridge.js', import.meta.url), 'utf8');
const workspaceJs = await readFile(new URL('../frontend/src/manager-board-workspace-runtime.js', import.meta.url), 'utf8');
const reopenRuntimeJs = await readFile(new URL('../frontend/src/attendance-self-submit-reopen-runtime.js', import.meta.url), 'utf8');
const adminStandaloneJs = await readFile(new URL('../frontend/src/admin-attendance-standalone.js', import.meta.url), 'utf8');
const attendanceControlJs = await readFile(new URL('../frontend/src/screens/attendance-control.js', import.meta.url), 'utf8');
const expensesTabJs = await readFile(new URL('../attendance/src/screens/expenses-tab.js', import.meta.url), 'utf8');
const newReportJs = await readFile(new URL('../attendance/src/screens/new-report-screen.js', import.meta.url), 'utf8');
const homeScreenJs = await readFile(new URL('../attendance/src/screens/home-screen.js', import.meta.url), 'utf8');

test('stabilization migration closes legacy overloads, anon RLS, NULL holes, and timezone cutoffs', () => {
  assert.match(migrationSql, /drop function if exists public\.delete_manager_attendance_record\(uuid\)/i);
  assert.match(migrationSql, /drop function if exists public\.set_manager_attendance_record_review\(uuid,\s*boolean\)/i);
  assert.match(migrationSql, /drop policy if exists allow_dashboard_select on public\.contacts_instructors/i);
  assert.match(migrationSql, /revoke all on (?:table )?public\.contacts_instructors from public, anon/i);
  assert.match(migrationSql, /revoke all on (?:table )?public\.payroll_control_approvals from public, anon/i);
  assert.match(migrationSql, /grant select on (?:table )?public\.payroll_control_approvals to authenticated/i);
  assert.match(migrationSql, /generation_kind is not distinct from 'daily_travel_cancellation'::text/i);
  assert.match(migrationSql, /create trigger av2_guard_nov_cutover_manual_travel/i);
  assert.match(migrationSql, /now\(\) at time zone 'Asia\/Jerusalem'/i);
  assert.match(migrationSql, /nullif\(trim\(coalesce\(ci\.direct_manager, ''\)\), ''\) is not null/i);
  assert.match(migrationSql, /create or replace function public\.av2_submit_attendance_month\(/i);
  assert.match(migrationSql, /d\.review_status = 'corrected'/i);
});

test('mixed-mode daily_travel_cancellation preserves both km and PT and excludes Nov+ manual legacy km across totals, snapshot, print, and finance', () => {
  const mixedRow = {
    recordId: 'gen-1',
    employeeId: '9001',
    employeeName: 'מדריך אחד',
    employmentType: 'מעוף',
    attendanceDate: '2026-11-10',
    startTime: '00:00',
    endTime: '00:30',
    workHours: 0.5,
    activityType: 'ביטול זמן',
    generationKind: 'daily_travel_cancellation',
    kilometers: 38,
    publicTransport: true,
    publicTransportCost: 24,
    totalExpenses: 0
  };
  const manualSameDay = {
    recordId: 'man-1',
    employeeId: '9001',
    employeeName: 'מדריך אחד',
    employmentType: 'מעוף',
    attendanceDate: '2026-11-10',
    startTime: '09:00',
    endTime: '11:00',
    workHours: 2,
    activityType: 'קורס',
    generationKind: '',
    kilometers: 99,
    publicTransport: false,
    publicTransportCost: 0,
    expenses: 15,
    totalExpenses: 15
  };

  const totals = buildAdminAttendanceTotals([mixedRow, manualSameDay], {
    monthKey: '2026-11',
    employeeIds: ['9001']
  });
  assert.equal(totals.totalKilometers, 38);

  const snapshot = buildPayrollApprovedSnapshot({
    employeeId: '9001',
    employeeName: 'מדריך אחד',
    monthKey: '2026-11',
    entries: [
      { source: 'matched', attendance: mixedRow, final: { ...mixedRow, date: '2026-11-10' } },
      { source: 'matched', attendance: manualSameDay, final: { ...manualSameDay, date: '2026-11-10' } }
    ]
  });
  assert.equal(snapshot.rows[0].generationKind, 'daily_travel_cancellation');

  const printHtml = buildPayrollApprovalPrintHtml({
    employee_id: '9001',
    employee_name: 'מדריך אחד',
    month_key: '2026-11',
    approved_snapshot: snapshot
  });
  assert.match(printHtml, /38 ק״מ \+ תחבורה ציבורית/);
  assert.match(printHtml, /סה״כ ק״מ: 38/);
  assert.match(printHtml, /סה״כ עלות תחבורה ציבורית: 24/);

  const approvalRecord = {
    employee_id: '9001',
    employee_name: 'מדריך אחד',
    month_key: '2026-11',
    status: 'approved_for_payroll',
    approved_snapshot: snapshot
  };
  const maofRows = buildMaofDailyExcelRows([approvalRecord]);
  assert.equal(maofRows[0]['סה״כ ק״מ ליום'], 38);
  assert.equal(maofRows[0]['תחבורה ציבורית (₪)'], 24);
  assert.equal(maofRows[0]['הוצאות (₪)'], 15);

  const finance = summarizeFinanceAttendance([approvalRecord]);
  assert.equal(finance.rows[0].kilometers, 38);
  assert.equal(finance.rows[0].publicTransportCost, 24);
  assert.equal(finance.rows[0].expenses, 15);
});

test('Nov+ instructor Excel export uses canonical dailyTravelReports totals matching monthly-report-summary', () => {
  const records = [
    {
      id: 'rec-1',
      emp_id: 9001,
      report_date: '2026-11-10',
      start_time: '09:00',
      end_time: '11:00',
      total_hours: 2,
      activity_type: 'קורס',
      roundtrip_km: 0,
      expenses: 0
    }
  ];
  const dailyTravelReports = [
    {
      emp_id: 9001,
      travel_date: '2026-11-10',
      no_travel: false,
      total_km: 42.5,
      cancellation_minutes: 30,
      public_transport_cost: 12
    }
  ];
  const summaryItems = buildMonthlySummaryItems(records, dailyTravelReports);
  const summaryKm = summaryItems.find((i) => i.key === 'kilometers')?.numericValue || 0;
  const summaryCancel = summaryItems.find((i) => i.activityType === 'ביטול זמן')?.numericValue || 0;

  let exported;
  globalThis.window = { XLSX: { ...XLSX, writeFile: (wb) => { exported = wb; } } };
  exportMonthToExcel(records, { name: 'מדריך אחד', empId: 9001 }, 2026, 11, dailyTravelReports, []);
  const wb = XLSX.read(XLSX.write(exported, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  const summary = XLSX.utils.sheet_to_json(wb.Sheets['סיכום'], { range: 2 });
  const total = summary.find((row) => row['סוג פעילות'] === 'סה"כ');
  const cancelRow = summary.find((row) => row['סוג פעילות'] === 'ביטול זמן');

  assert.equal(total['ק"מ'], summaryKm);
  assert.equal(Math.round(cancelRow['שעות'] * 1440), Math.round(summaryCancel * 60));
  assert.equal(Math.round(total['שעות'] * 1440), 150);
});

test('UI workflow mutations dispatch notifications refresh and listener runs on document', () => {
  assert.match(bridgeJs, /notifyWorkflowChanged\(\)/);
  assert.match(workspaceJs, /document\.addEventListener\('app:notifications-refresh'/);
  assert.match(reopenRuntimeJs, /document\.addEventListener\('app:notifications-refresh'/);
  assert.match(adminStandaloneJs, /document\.addEventListener\('app:notifications-refresh'/);
  assert.doesNotMatch(apiJs, /savePayrollControlApproval\s*:/);
  assert.match(adminStandaloneJs, /\['manager_approved', 'admin_approved'\]\.includes\(status\.raw\)/);
  assert.match(attendanceControlJs, /isNovPlusLegacyBlockedField/);
  assert.match(attendanceControlJs, /const isNovPlusMonth = monthKey >= '2026-11'/);
  assert.match(expensesTabJs, /canEditMonth\(selYear,selMonth,history\.approval\)/);
  assert.match(newReportJs, /resolveSelectedMonthEditable/);
  assert.match(homeScreenJs, /onSelectMonth\?\.\(year, month\)/);
});


test('approved standalone expenses enter payroll snapshot once, scoped to employee and month', () => {
  const expense = { id: 'expense-1', emp_id: 1509, expense_date: '2026-11-02', review_status: 'approved', approved_amount: 107.60, details: 'receipt' };
  const snapshot = buildPayrollApprovedSnapshot({employeeId:'1509', employeeName:'Test', monthKey:'2026-11', expenseReports:[expense, expense, {...expense,id:'pending',review_status:'pending_review'}, {...expense,id:'other',emp_id:1537}, {...expense,id:'next',expense_date:'2026-12-01'}]});
  assert.equal(snapshot.rows.length,1);
  assert.equal(snapshot.rows[0].expenses,107.60);
  assert.equal(snapshot.rows[0].workHours,0);
  assert.equal(snapshot.rows[0].generationKind,'standalone_expense');
});
