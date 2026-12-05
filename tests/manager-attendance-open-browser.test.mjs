import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const root = new URL('../', import.meta.url);
const origin = 'http://attendance.test';
const importMap = '<script type="importmap">{"imports":{"xlsx":"/node_modules/xlsx/xlsx.mjs"}}</script>';
const adminHtml = `<div id="app"><section class="admin-management-home">
  <button data-admin-attendance-open>בקרת נוכחות אדמין</button>
</section></div>${importMap}<script type="module" src="/frontend/src/admin-attendance-standalone.js"></script>`;
const html = `<div id="app"><section class="manager-board-screen" data-manager-board-root data-manager-board-period="school_2027">
  <div data-manager-workspace-tabs><button data-manager-workspace-tab="attendance">בקרת נוכחות</button></div>
  <div class="manager-board-month-nav"><button data-manager-board-month="-1">חודש קודם</button><strong>דצמבר 2026</strong><button data-manager-board-month="1">חודש הבא</button></div>
  <div data-manager-workspace-view hidden></div>
</section></div>${importMap}<script type="module" src="/frontend/src/manager-board-workspace-runtime.js"></script>`;

const fixtureApi = `
const bulkScenario = location.search.includes("bulk");
const removed = new Set();
const approved = new Set(['00000000-0000-4000-8000-000000000101']);
const updated = new Map();
const signed = new Set();
const reviewedExpenses = new Set();
window.qaReads = [];
const recordId = id => '00000000-0000-4000-8000-000000000' + id;
const records = (ids, date) => ids.filter(id => !removed.has(recordId(id))).map(id => ({
  employeeId: id, employeeName: 'Instructor ' + id, attendanceDate: date.slice(0, 7) + '-09',
  startTime: '09:00', endTime: '10:00', team: 'Manager', activityType: 'הדרכה',
  schoolName: '', municipality: '', sessionNumber: '', totalExpenses: 0, kilometers: 0,
  publicTransport: false, publicTransportCost: 0, expensesDetails: '', notes: '',
  employmentType: '', attachmentsNames: '', status: '', approvedBy: '', approvedDate: '',
  recordId: recordId(id), workHours: 1, recordUpdatedAt: '2026-12-10T10:00:00Z',
  duplicateAttendanceRecord: id === '102' && location.search.includes('duplicate'),
  reviewRequiresReapproval: id === '102' && location.search.includes('stale'),
  programName: 'Attendance ' + id + ' ' + date.slice(0, 7),
  ...(bulkScenario ? {activityType:'קורס', activityRowId:'bulk-course', sessionNumber:'1', schoolName:'School'} : {}),
  ...updated.get(recordId(id))
}));
const workflow = ids => ids.map(employee_id => ({
  employee_id, attendance_submission_status: signed.has(employee_id) ? 'locked' : 'submitted',
  ...(signed.has(employee_id) ? { workflow_status: 'manager_approved', manager_approved_at: '2026-12-15T12:00:00Z' } : {})
}));
const sources = (id, monthKey) => ({ activities: bulkScenario ? [{
  row_id:'bulk-course', emp_id:Number(id), school:'School', activity_type:'course',
  activity_name:'Attendance ' + id + ' ' + monthKey, start_time:'09:00', end_time:'10:00',
  meetings:[{date:monthKey+'-09',meeting_no:1,start_time:'09:00',end_time:'10:00'}]
}] : [], trainingSchedule: [], travelSourceAvailable:true, expenseSourceAvailable:true });
export const api = {
  async managerBulkCourseReview({employeeId, records, apply}) {
    if (!bulkScenario || employeeId !== '102') throw new Error('Unexpected bulk request');
    if (apply) for (const row of records) approved.add(row.record_id);
    return records;
  },
  async attendanceControlRecords({ employeeIds = ['101', '102'], fromDate, force }) {
    window.qaReads.push([...employeeIds]);
    if (force && location.pathname !== '/admin') throw new Error('Standalone forced read rejected');
    return records(employeeIds, fromDate);
  },
  async attendanceControlTeams() {
    return ['101', '102'].map(employeeId => ({ employeeId, employeeName: 'Instructor ' + employeeId, team: 'Manager' }));
  },
  async attendanceControlMonthWorkflowStatuses({ employeeIds = ['101', '102'] }) { return workflow(employeeIds); },
  async managerAttendanceHandoffStatuses() { return []; },
  async managerAttendancePostApprovalAudit() { return []; },
  async attendanceControlRecordReviews({ recordIds }) {
    if (window.rejectRecordReviews) throw new Error('Record reviews unavailable');
    return recordIds.filter(id => approved.has(id)).map(record_id => ({ record_id }));
  },
  async attendanceControlDailyTravelReports({ employeeIds, fromDate }) {
    return employeeIds.map(emp_id => ({
      emp_id, travel_date: fromDate.slice(0, 7) + '-09', total_km: 13, review_status: 'approved'
    }));
  },
  async attendanceControlExpenseReports({ employeeIds = ['101', '102'], fromDate }) {
    return employeeIds.map(emp_id => ({
      emp_id, id: 'expense-' + emp_id, employee_name: 'Instructor ' + emp_id, team: 'Manager',
      expense_date: fromDate.slice(0, 7) + '-09', amount: 23, details: 'Expense ' + emp_id,
      review_status: emp_id === '101' && !reviewedExpenses.has(emp_id) ? 'pending_review' : 'approved'
    }));
  },
  async attendanceControlReviewExpense({ id }) { reviewedExpenses.add(id.replace('expense-', '')); },
  async managerFinalizeAttendanceMonthReview({ employee_id }) { signed.add(employee_id); return {}; },
  async attendanceManagerApprovalArtifacts() { return {}; },
  async attendanceControlDashboardSources({employeeIds, fromDate}) {
    return sources(employeeIds[0], fromDate.slice(0,7));
  },
  async listPayrollControlApprovals() { return []; },
  async attendanceControlApproveRecord(id, decision) {
    if (decision) approved.add(id);
    else approved.delete(id);
  },
  async attendanceControlUpdateRecord(id, fields) {
    updated.set(id, fields);
    return { updatedAt: '2026-12-10T11:00:00Z' };
  },
  async attendanceControlDeleteRecord(id) { removed.add(id); return { reopened: false }; },
  async attendanceControlOrphanDailyTravelReports() { return []; },
  async managerAttendanceReviewSnapshot({ employeeId, monthKey }) {
    const response = await fetch('/snapshot?employee=' + employeeId + '&month=' + monthKey);
    if (!response.ok) throw new Error('Snapshot rejected');
    return {
      employeeId, monthKey, records: records([employeeId], monthKey),
      sources: sources(employeeId, monthKey),
      approvals: [], workflow: workflow([employeeId])
    };
  }
};`;

test('opens the selected manager report from its snapshot and reloads it across employees and months', async () => {
  const browser = await chromium.launch({
    executablePath: process.env.ATTENDANCE_TEST_CHROMIUM_PATH || undefined,
    args: ['--no-sandbox']
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    let rejectSnapshot = false;
    const snapshots = [];
    let holdSnapshot = false;
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install({ time: new Date('2026-12-15T12:00:00Z') });
    await page.route(origin + '/**', async route => {
      const url = new URL(route.request().url());
      const modules = {
        '/frontend/src/state.js': `export const state = { user: {
          role: location.pathname === '/admin' ? 'admin' : 'activities_manager',
          full_name: 'Manager', view_attendance_control: true, view_instructors: true
        } };`,
        '/frontend/src/api.js': fixtureApi,
        '/frontend/src/supabase-client.js': `
          export const waitForSupabaseAuthSession = async () => {};
          export const supabase = { rpc: async () => ({ data: [101, 102].map(employee_id => ({
            employee_id, employee_name: 'Instructor ' + employee_id, team: 'Manager'
          })) }) };
        `
      };
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
      if (url.pathname === '/admin') return route.fulfill({ contentType: 'text/html', body: adminHtml });
      if (url.pathname === '/snapshot') {
        snapshots.push([url.searchParams.get('employee'), url.searchParams.get('month')]);
        if (holdSnapshot) return;
        if (rejectSnapshot) return route.fulfill({ status: 503, json: {} });
        return route.fulfill({ json: {} });
      }
      try {
        const body = modules[url.pathname] ?? await readFile(new URL('.' + url.pathname, root), 'utf8');
        return route.fulfill({ contentType: 'text/javascript', body });
      } catch {
        return route.fulfill({ status: 404 });
      }
    });
    await page.goto(origin);
    await page.locator('[data-manager-workspace-tab="attendance"]').click();
    const openReport = async (id, month) => {
      await page.locator(`[data-manager-attendance-open-employee="${id}"]`).click();
      const detail = page.locator(`[data-payroll-employee="${id}"][open]`);
      await detail.waitFor();
      assert.match(await detail.textContent(), new RegExp('Attendance ' + id + ' ' + month));
      assert.equal(await page.locator('[data-payroll-employee]').count(), 1);
      assert.equal(await page.locator('.attendance-control__uploads').isVisible(), false);
      assert.equal(await page.locator('[data-manager-attendance-detail-row]').evaluate(row =>
        row.previousElementSibling.dataset.managerAttendanceEmployee), id);
      assert.equal(await page.locator('[data-manager-attendance-host]').getAttribute('aria-busy'), null);
      return detail;
    };
    const attention = page.locator('[data-manager-attendance-filter="attention"]');
    await attention.click();
    const firstRow = page.locator('[data-manager-attendance-employee="101"]');
    await firstRow.getByText('1 הוצאות לבדיקה', { exact: true }).waitFor();
    assert.equal(await firstRow.getByText('נותר אישור חודשי', { exact: true }).count(), 0);
    const first = await openReport('101', '2026-12');
    const compactRow = first.locator('.attendance-control__compact-row');
    assert.match(await compactRow.innerText(), /Attendance 101 2026-12/);
    assert.equal(await compactRow.locator('> span').count(), 8);
    assert.equal(await first.locator('.attendance-control__expense--compact').count(), 1);
    await first.locator('[data-expense-review="approve"]').click();
    await firstRow.getByText('נותר אישור חודשי', { exact: true }).waitFor();
    assert.match(await first.locator('.attendance-control__expense').textContent(), /Expense 101/);
    assert.match(await first.locator('.attendance-control__daily-travel:not(.attendance-control__expense)').first().textContent(), /13.*אושר|אושר.*13/);
    const row = first.locator('details[data-attendance-row-id]');
    await row.locator('summary').click();
    await row.locator('[data-attendance-unapprove-record]').click();
    await firstRow.getByText('1 רשומות לאישור', { exact: true }).waitFor();
    await row.getByRole('button', { name: 'אישור רשומה', exact: true }).click();
    await row.locator('[data-attendance-unapprove-record]').click();
    await row.locator('[data-attendance-edit-record]').click();
    await row.locator('[data-attendance-manual-input][data-field-key="endTime"]').fill('10:30');
    await row.locator('[data-attendance-save-record]').click();
    await page.locator('[data-attendance-status]').getByText(/השינויים נשמרו/).waitFor();
    assert.match(await row.textContent(), /09:00–10:30/);
    page.once('dialog', dialog => dialog.accept());
    await row.locator('[data-attendance-delete-record]').click();
    await row.waitFor({ state: 'detached' });
    await firstRow.getByText('קיים · 0 דיווחים').waitFor();
    await first.locator('.attendance-control__daily-travel:not(.attendance-control__expense)').waitFor();
    assert.equal(await first.isVisible(), true);
    assert.equal(await attention.getAttribute('aria-pressed'), 'true');
    const reads = await page.evaluate(() => window.qaReads);
    assert.deepEqual(reads[0], ['101','102']);
    assert.ok(reads.slice(1).every(ids => ids.length === 1 && String(ids[0]) === '101'));

    assert.match(await first.locator('.attendance-control__expense').textContent(), /Expense 101/);

    const pendingTotal = page.locator('[data-manager-attendance-open-pending]');
    assert.equal(await pendingTotal.innerText(), '1');
    await pendingTotal.click();
    const teamPending = page.locator('[data-manager-attendance-host] [data-attendance-review-state="pending"]:visible');
    await teamPending.waitFor();
    assert.equal(await teamPending.count(), 1);
    assert.match(await teamPending.locator('summary').innerText(), /לא נמצאה פעילות תואמת בדשבורד/);
    assert.equal(await teamPending.locator('summary').evaluate(row => getComputedStyle(row).backgroundColor), 'rgb(255, 242, 223)');
    const pendingLink = page.locator('[data-manager-attendance-open-pending-employee="102"]');
    await pendingLink.click();
    const second = page.locator('[data-manager-attendance-host] [data-payroll-employee="102"][open]');
    await second.waitFor();
    assert.match(await second.locator('.attendance-control__employee-record-progress').innerText(), /סה״כ 1 · מאושרות 0 · ממתינות לאישור 1/);
    assert.equal(await second.locator('[data-attendance-review-filter="pending"]').getAttribute('aria-pressed'), 'true');
    await second.locator('[data-attendance-review-filter="approved"]').click();
    assert.equal(await second.locator('[data-attendance-review-state]:visible').count(), 0);
    await second.locator('[data-attendance-review-filter="all"]').click();
    await second.locator('summary [data-attendance-approve-reported]').waitFor();

    await openReport('102', '2026-12');
    await page.locator('[data-manager-board-month="-1"]').click();
    await openReport('102', '2026-11');
    await openReport('102', '2026-11');
    assert.deepEqual(snapshots, [['101', '2026-12'], ['102', '2026-12'], ['102', '2026-12'], ['102', '2026-11'], ['102', '2026-11']]);

    const host = page.locator('[data-manager-attendance-host]');
    const openSecond = page.locator('[data-manager-attendance-open-employee="102"]');
    await page.evaluate(() => { window.rejectRecordReviews = true; });
    await openSecond.click();
    await host.locator('[data-attendance-status].is-error').waitFor();
    assert.equal(await host.locator('[data-payroll-employee]').count(), 0);
    assert.equal(await host.getAttribute('aria-busy'), null);
    await page.evaluate(() => { window.rejectRecordReviews = false; });
    await openReport('102', '2026-11');

    rejectSnapshot = true;
    await openReport('102', '2026-11');
    rejectSnapshot = false;

    holdSnapshot = true;
    await openSecond.click();
    await page.clock.runFor(26000);
    await host.getByRole('alert').waitFor();
    assert.match(await host.getByRole('alert').textContent(), /טעינת הדוח ארכה זמן רב מדי/);
    assert.equal(await host.getAttribute('aria-busy'), null);
    assert.equal(await openSecond.isEnabled(), true);
    holdSnapshot = false;
    const signedReport = await openReport('102', '2026-11');
    await signedReport.locator('details[data-attendance-row-id] summary').click();
    await signedReport.getByRole('button', { name: 'אישור רשומה', exact: true }).click();
    await signedReport.locator('[data-payroll-finish]').click();
    await page.locator('[data-payroll-sign]').click();
    await page.locator('[data-manager-attendance-employee="102"][data-manager-attendance-status="manager_approved"]').waitFor();
    assert.equal(await signedReport.isVisible(), true);
    await page.locator('[data-attendance-status]').getByText(/אישור המנהל נשמר/).waitFor();
    await page.goto(origin + '/?bulk=1');
    await page.locator('[data-manager-workspace-tab="attendance"]').click();
    const bulkReport = await openReport('102', '2026-12');
    await bulkReport.getByRole('checkbox', { name: /בחירה לאישור/ }).check();
    await bulkReport.getByRole('button', { name: 'אישור רשומות שנבחרו' }).click();
    await page.locator('[data-attendance-status]').getByText('אושרו 1 רשומות.').waitFor();
    assert.equal(await bulkReport.isVisible(), true);
    assert.equal(await bulkReport.locator('[data-attendance-bulk-record]').count(), 0);

    await page.goto(origin + '/?stale=1');
    await page.locator('[data-manager-workspace-tab="attendance"]').click();
    const stale = await openReport('102', '2026-12');
    await stale.getByText('הדיווח השתנה לאחר אישור הרשומה', { exact: true }).waitFor();
    await stale.getByRole('button', { name: 'אישור מחדש', exact: true }).waitFor();

    await page.goto(origin + '/?duplicate=1');
    await page.locator('[data-manager-workspace-tab="attendance"]').click();
    const duplicate = await openReport('102', '2026-12');
    await duplicate.getByRole('alert').filter({ hasText: /נמצא דיווח נוכחות כפול/ }).waitFor();
    await duplicate.locator('[data-attendance-row-id] summary').getByText('דיווח נוכחות כפול', { exact: true }).waitFor();
    assert.equal(await duplicate.locator('[data-payroll-finish]').isDisabled(), true);

    await page.goto(origin + '/admin');
    await page.locator('[data-admin-attendance-open]').click();
    await page.locator('[data-admin-attendance-body]').getByText('Instructor 101', { exact: true }).first().waitFor();
    await page.getByRole('button', { name: 'בקרה ועריכה', exact: true }).click();
    const adminControl = page.locator('[data-admin-attendance-control-host]');
    await adminControl.locator('[data-attendance-month]').fill('2026-11');
    await adminControl.locator('[data-attendance-team]').selectOption('Manager');
    await adminControl.locator('[data-attendance-instructor]').selectOption('102');
    await adminControl.locator('[data-attendance-run]').click();
    const adminDetail = adminControl.locator('[data-payroll-employee="102"]');
    await adminDetail.locator('summary').first().click();
    assert.match(await adminDetail.textContent(), /Attendance 102 2026-11/);
    assert.equal(await adminControl.locator('[data-payroll-employee]').count(), 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
