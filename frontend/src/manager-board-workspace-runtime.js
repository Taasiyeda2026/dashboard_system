import { state } from './state.js';
import { api } from './api.js';
import { supabase, waitForSupabaseAuthSession } from './supabase-client.js';
import { hasPermission } from './permission-policy.js';
import { normalizeGlobalActivityPeriod } from './screens/shared/summer-activity.js';
import { escapeHtml } from './screens/shared/html.js';
import { requestAttendanceCorrectionReason } from './manager-attendance-return-dialog.js?v=20261125-attendance-return-v1';
import {
  managerAttendancePriorityRows,
  managerAttendanceAttentionTotals
} from './manager-attendance-priority.js?v=20261203-manager-travel-only-v1';
import {
  managerAttendanceHandoffState,
  managerAttendanceHandoffTotals
} from './manager-attendance-handoff.js?v=20261125-manager-attendance-handoff-v1';
import {
  attendanceControlHtml,
  attendanceExpenseNeedsReview,
  attendanceNeedsDailyTravel,
  attendanceIsReviewRecord,
  attendanceRecordReviewIsApproved,
  attendanceTravelHasCancellation,
  isDailyTravelReadyForSignoff,
  normalizeAttendanceApiRows,
  attendanceControlStylesHtml,
  attendanceMonthDateRange,
  bindAttendanceControl,
  resolveManagerAttendanceOverviewState
} from './screens/attendance-control.js?v=20261228-same-institution-waiting-gap-v1';
import { tableHtml as trackingTableHtml } from './manager-board-employee-file-tracking.js?v=20261004-overdue-date-red-v1';
import { attendanceBonusErrorMessage } from './attendance-course-bonuses.js';

const MANAGER_WORKSPACE_TAB_KEY = 'manager_board_workspace_tab';
const TEAM_ROSTER_TTL_MS = 90 * 1000;
const ATTENDANCE_SUMMARY_TTL_MS = 60 * 1000;
const SYNTHETIC_TEAM_ID = '__manager_workspace__';
const SYNTHETIC_MANAGER_ID = '__manager_workspace_user__';
const SHAREPOINT_EMPLOYEE_FILES_ROOT_2027 = 'https://think365orgil.sharepoint.com/sites/taasiyeda2027/Shared%20Documents/%D7%AA%D7%99%D7%A7%D7%99%D7%9D%20%D7%90%D7%99%D7%A9%D7%99%D7%99%D7%9D';
const HEBREW_MONTHS = new Map([
  ['ינואר', '01'], ['פברואר', '02'], ['מרץ', '03'], ['אפריל', '04'], ['מאי', '05'], ['יוני', '06'],
  ['יולי', '07'], ['אוגוסט', '08'], ['ספטמבר', '09'], ['אוקטובר', '10'], ['נובמבר', '11'], ['דצמבר', '12']
]);

/** Real ±1 month nav buttons only — never the board-root month state attribute. */
export const MANAGER_BOARD_MONTH_NAV_SELECTOR =
  '.manager-board-month-nav [data-manager-board-month="-1"], .manager-board-month-nav [data-manager-board-month="1"]';

export function resolveManagerBoardMonthNavButton(target) {
  return target instanceof Element ? target.closest(MANAGER_BOARD_MONTH_NAV_SELECTOR) : null;
}

let activeTab = restoreTab();
let userSelectedTab = false;
let restoredTabWithUser = false;
let observer = null;
let observerTimer = null;
let currentRenderToken = 0;
let lastContextSignature = '';
let resetMonthOnNextBoard = true;
let attendanceYm = '';
let trackingSyncInProgress = false;
let pendingSharePointReturn = null;
const rosterCache = new Map();
const attendanceSummaryCache = new Map();
const ATTENDANCE_REVIEW_OPEN_TIMEOUT_MS = 25000;

function text(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

function normalizedName(value) {
  return text(value)
    .replace(/[״"'׳']/g, '')
    .toLocaleLowerCase('he-IL');
}

function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function shiftAttendanceMonth(ym, delta) {
  const match = text(ym).match(/^(20\d{2})-(\d{2})$/);
  if (!match) return currentMonthKey();
  const date = new Date(Number(match[1]), Number(match[2]) - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function attendanceMonthLabel(ym) {
  const match = text(ym).match(/^(20\d{2})-(\d{2})$/);
  if (!match) return ym;
  return new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric' }).format(new Date(Number(match[1]), Number(match[2]) - 1, 1));
}

function attendanceMonthMode(ym) {
  const current = currentMonthKey();
  if (ym === current) return { key: 'current', label: 'בקרה שוטפת' };
  if (ym < current) return { key: 'closed', label: 'בקרה ואישור' };
  return { key: 'future', label: 'חודש עתידי' };
}

function attendanceMinMonth(period = periodKey()) {
  const periodMin = period === 'school_2027' ? '2026-09' : '2025-09';
  const current = currentMonthKey();
  return current < periodMin ? current : periodMin;
}

function role() {
  return text(state?.user?.role);
}

function canUseWorkspace() {
  return hasPermission(state?.user, 'view_attendance_control')
    || hasPermission(state?.user, 'view_manager_tracking');
}

function canUsePayrollAttendanceAdminTab() {
  return role() === 'admin';
}

function workspaceTabs() {
  // Tab id `payroll-attendance` is kept for backward compatibility (localStorage).
  // The UI label is "בקרת נוכחות אדמין".
  const tabs = ['management'];
  if (hasPermission(state?.user, 'view_attendance_control')) tabs.push('attendance');
  if (hasPermission(state?.user, 'view_attendance_control') || hasPermission(state?.user, 'view_manager_tracking')) tabs.push('tracking');
  if (canUsePayrollAttendanceAdminTab()) tabs.push('payroll-attendance');
  return tabs;
}

function restoreTab() {
  try {
    const stored = localStorage.getItem(MANAGER_WORKSPACE_TAB_KEY);
    return workspaceTabs().includes(stored) ? stored : 'management';
  } catch {
    return 'management';
  }
}

function setActiveTab(tab) {
  activeTab = workspaceTabs().includes(tab) ? tab : 'management';
  try { localStorage.setItem(MANAGER_WORKSPACE_TAB_KEY, activeTab); } catch { /* ignore */ }
}

function periodKey() {
  return normalizeGlobalActivityPeriod(state?.activityPeriodTab);
}

function schoolYearForPeriod(period = periodKey()) {
  return period === 'school_2027' ? '2027' : '2026';
}

function currentManagerName(boardRoot) {
  const select = boardRoot?.querySelector('[data-manager-board-manager]');
  if (select?.value) return text(select.value);
  const fixed = boardRoot?.querySelector('.manager-board-manager-fixed strong');
  if (fixed?.textContent) return text(fixed.textContent);
  const user = state?.user || {};
  return text(user.full_name || user.name || user.username || '');
}

function parseMonthLabel(label) {
  const value = text(label);
  const match = value.match(/^([^\d]+?)\s+(20\d{2})$/);
  if (!match) return '';
  const month = HEBREW_MONTHS.get(text(match[1]));
  return month ? `${match[2]}-${month}` : '';
}

function defaultMonth(period = periodKey()) {
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const minYm = period === 'school_2027' ? '2026-09' : '2025-09';
  const maxYm = period === 'school_2027' ? '2027-08' : '2026-08';
  if (ym < minYm) return minYm;
  if (ym > maxYm) return maxYm;
  return ym;
}

function currentMonth(boardRoot, period = periodKey()) {
  const label = boardRoot?.querySelector('.manager-board-month-nav strong')?.textContent;
  return parseMonthLabel(label) || defaultMonth(period);
}

function contextFromBoard(boardRoot) {
  const period = normalizeGlobalActivityPeriod(boardRoot?.dataset?.managerBoardPeriod || periodKey());
  const manager = currentManagerName(boardRoot);
  const ym = activeTab === 'attendance' ? (attendanceYm || currentMonthKey()) : text(boardRoot?.dataset?.managerBoardYm) || currentMonth(boardRoot, period);
  const schoolYear = text(boardRoot?.dataset?.managerBoardSchoolYear) || schoolYearForPeriod(period);
  return { period, manager, ym, schoolYear };
}

function validBoardRoot() {
  const root = document.querySelector('.manager-board-screen[data-manager-board-root]');
  if (!root || !canUseWorkspace()) return null;
  return root;
}

function resetBoardMonthIfNeeded(boardRoot) {
  if (activeTab === 'attendance') {
    resetMonthOnNextBoard = false;
    return false;
  }
  if (!resetMonthOnNextBoard) return false;
  const period = periodKey();
  const shown = currentMonth(boardRoot, period);
  const target = defaultMonth(period);
  if (!shown || shown === target) {
    resetMonthOnNextBoard = false;
    return false;
  }
  const direction = shown < target ? '1' : '-1';
  const button = boardRoot.querySelector(`[data-manager-board-month="${direction}"]`);
  if (!button || button.disabled) {
    resetMonthOnNextBoard = false;
    return false;
  }
  button.click();
  return true;
}

async function ensureAuthSession() {
  await waitForSupabaseAuthSession({ timeoutMs: 7000 }).catch(() => null);
}

async function loadRoster(manager, schoolYear, force = false) {
  if (!supabase) throw new Error('חיבור הנתונים אינו זמין.');
  const key = `${manager}|${schoolYear}`;
  const cached = rosterCache.get(key);
  if (!force && cached && Date.now() - cached.loadedAt < TEAM_ROSTER_TTL_MS) return cached.rows;
  await ensureAuthSession();
  const { data, error } = await supabase.rpc('get_manager_team_roster', {
    p_manager_name: manager,
    p_school_year: schoolYear
  });
  if (error) throw new Error(error.message || 'טעינת צוות המנהל נכשלה.');
  const rows = Array.isArray(data) ? data : [];
  rosterCache.set(key, { rows, loadedAt: Date.now() });
  return rows;
}

async function loadAttendanceRosterForMonth(manager, monthKey, force = false) {
  if (!supabase) throw new Error('חיבור הנתונים אינו זמין.');
  const month = text(monthKey);
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('חודש נוכחות אינו תקין.');
  const managerName = text(manager);
  const key = `attendance:${managerName || '__all__'}|${month}`;
  const cached = rosterCache.get(key);
  if (!force && cached && Date.now() - cached.loadedAt < TEAM_ROSTER_TTL_MS) return cached.rows;

  await ensureAuthSession();
  const { data, error } = await supabase.rpc('get_payroll_attendance_team_roster_for_month', {
    p_month_key: month
  });
  if (error) throw new Error(error.message || 'טעינת צוות הנוכחות נכשלה.');

  const rows = (Array.isArray(data) ? data : [])
    .map((row) => ({
      emp_id: text(row.employee_id),
      full_name: text(row.employee_name),
      employment_type: text(row.employment_type),
      direct_manager: text(row.team)
    }))
    .filter((row) => row.emp_id && (!managerName || normalizedName(row.direct_manager) === normalizedName(managerName)))
    .sort((a, b) => text(a.full_name).localeCompare(text(b.full_name), 'he') || text(a.emp_id).localeCompare(text(b.emp_id), 'he'));

  rosterCache.set(key, { rows, loadedAt: Date.now() });
  return rows;
}

async function distinctDirectManagerNames() {
  await ensureAuthSession();
  const { data, error } = await supabase
    .from('contacts_instructors')
    .select('direct_manager,active');
  if (error) throw new Error(error.message || 'טעינת רשימת המנהלים נכשלה.');
  const names = new Set();
  for (const row of Array.isArray(data) ? data : []) {
    const active = text(row?.active).toLowerCase();
    if (['no', 'false', '0', 'לא'].includes(active)) continue;
    const name = text(row?.direct_manager);
    if (name) names.add(name);
  }
  return [...names];
}

async function loadAllTeamRosters(schoolYear, force = false) {
  const managers = await distinctDirectManagerNames();
  const lists = await Promise.all(managers.map((name) => loadRoster(name, schoolYear, force).catch(() => [])));
  const byId = new Map();
  for (const rows of lists) {
    for (const row of rows) {
      const id = text(row.emp_id);
      if (id && !byId.has(id)) byId.set(id, row);
    }
  }
  return [...byId.values()].sort((a, b) => {
    const managerCmp = text(a.direct_manager).localeCompare(text(b.direct_manager), 'he');
    if (managerCmp) return managerCmp;
    return text(a.full_name).localeCompare(text(b.full_name), 'he') || String(a.emp_id).localeCompare(String(b.emp_id));
  });
}

function rawEmployeeId(row) {
  return text(row?.employeeId || row?.EmployeeId || row?.empNum || row?.emp_id || row?.ID || row?.id);
}

function rawRecordMonth(row) {
  const raw = row?.attendanceDate || row?.AttendanceDate || row?.date;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return `${raw.getFullYear()}-${String(raw.getMonth() + 1).padStart(2, '0')}`;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const parsed = (globalThis.XLSX?.SSF || null)?.parse_date_code?.(raw);
    if (parsed?.y && parsed?.m) return `${parsed.y}-${String(parsed.m).padStart(2, '0')}`;
    const date = new Date((raw - (raw >= 61 ? 25569 : 25568)) * 86400000);
    if (!Number.isNaN(date.getTime())) return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  const value = text(raw);
  const iso = value.match(/^(20\d{2})-(\d{2})-/);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const dmy = value.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](20\d{2})$/);
  if (dmy) return `${dmy[3]}-${String(dmy[2]).padStart(2, '0')}`;
  return '';
}

async function loadAttendanceSummary(roster, ym, force = false) {
  const ids = roster.map((row) => text(row.emp_id)).filter(Boolean).sort();
  const numericIds = ids.map(Number);
  if (numericIds.some(id => !Number.isSafeInteger(id) || id <= 0)) {
    return { recordsError: 'מזהי צוות המדריכים אינם תקינים.' };
  }
  const key = `${ym}|${ids.join(',')}`;
  const cached = attendanceSummaryCache.get(key);
  if (!force && cached && Date.now() - cached.loadedAt < ATTENDANCE_SUMMARY_TTL_MS) return cached.value;

  const recordCounts = new Map(ids.map((id) => [id, 0]));
  const workflowByEmployee = new Map();
  let records = [];
  let recordsError = '';
  let workflowError = '';
  const { fromDate, toDate } = attendanceMonthDateRange(ym);
  try {
    records = ids.length
      ? await api.attendanceControlRecords({ employeeIds: ids, fromDate, toDate })
      : [];
    if (!Array.isArray(records)) throw new Error('תגובת דיווחי הנוכחות אינה תקינה.');
    for (const row of records) {
      const empId = rawEmployeeId(row);
      if (!recordCounts.has(empId) || rawRecordMonth(row) !== ym) continue;
      const generationKind = text(row?.generationKind || row?.generation_kind);
      if (generationKind === 'travel_time_cancellation') continue;
      recordCounts.set(empId, (recordCounts.get(empId) || 0) + 1);
    }
  } catch (error) {
    recordsError = error?.message || 'טעינת דיווחי הנוכחות נכשלה.';
  }

  try {
    if (ids.length) {
      if (typeof api.attendanceControlMonthWorkflowStatuses !== 'function') {
        throw new Error('שירות סטטוסי החודש אינו זמין.');
      }
      const workflowRows = await api.attendanceControlMonthWorkflowStatuses({ monthKey: ym, employeeIds: ids });
      if (!Array.isArray(workflowRows)) throw new Error('תגובת סטטוסי החודש אינה תקינה.');
      for (const row of workflowRows) {
        const empId = text(row?.employee_id || row?.employeeId);
        if (empId) workflowByEmployee.set(empId, row);
      }
    }
  } catch (error) {
    workflowError = error?.message || 'טעינת סטטוסי החודש נכשלה.';
  }

  const approvals = new Map();
  let approvalsError = '';
  try {
    if (ids.length) {
      // This RPC reveals only the final stage for employees the logged-in
      // manager may review; payroll records and salaries remain protected by RLS.
      if (typeof api.managerAttendanceHandoffStatuses !== 'function') {
        throw new Error('שירות סטטוס הבקרה הסופית אינו זמין.');
      }
      const rows = await api.managerAttendanceHandoffStatuses({ monthKey: ym, employeeIds: ids });
      if (!Array.isArray(rows)) throw new Error('תגובת סטטוס הבקרה הסופית אינה תקינה.');
      for (const row of rows) {
        const empId = text(row?.employee_id || row?.employeeId);
        const finalStatus = text(row?.final_status);
        if (finalStatus && !['admin_approved', 'approved_for_payroll'].includes(finalStatus)) {
          throw new Error('התקבל סטטוס אישור סופי שאינו מוכר.');
        }
        if (recordCounts.has(empId) && finalStatus) {
          approvals.set(empId, { employee_id: empId, status: finalStatus });
        }
      }
    }
  } catch (error) {
    approvalsError = error?.message || 'טעינת אישורי הבקרה נכשלה.';
  }

  // Audit is read-only and team-authorized in the database. Never infer that a
  // signed PDF still matches live records when the audit could not be loaded.
  const auditByEmployee = new Map();
  let auditError = '';
  try {
    if (ids.length) {
      if (typeof api.managerAttendancePostApprovalAudit !== 'function') {
        throw new Error('שירות בדיקת שינויים לאחר אישור אינו זמין.');
      }
      const rows = await api.managerAttendancePostApprovalAudit({ employeeIds: ids, monthKey: ym });
      if (!Array.isArray(rows)) throw new Error('תגובת בדיקת השינויים אינה תקינה.');
      for (const row of rows) {
        const empId = text(row?.employee_id);
        const count = Number(row?.changed_records);
        if (recordCounts.has(empId) && Number.isSafeInteger(count) && count > 0) {
          auditByEmployee.set(empId, count);
        }
      }
    }
  } catch (error) {
    auditError = error?.message || 'בדיקת שינויים לאחר אישור מנהל נכשלה.';
  }

  const pendingRecordsByEmployee = new Map(ids.map(id => [id, 0]));
  const pendingTravelByEmployee = new Map(ids.map(id => [id, 0]));
  const missingTravelByEmployee = new Map(ids.map(id => [id, 0]));
  const supplementalReportsByEmployee = new Map();
  const pendingExpensesByEmployee = new Map(ids.map(id => [id, 0]));
  const reviewRows = recordsError ? [] : normalizeAttendanceApiRows(records)
    .filter(row => recordCounts.has(row.employeeId) && row.date.slice(0, 7) === ym && attendanceIsReviewRecord(row));
  const recordIds = [...new Set(reviewRows.map(row => row.recordId)
    .filter(id => /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(id)))];
  const [reviews, travel, expenses] = await Promise.allSettled([
    recordIds.length ? Promise.resolve().then(() => api.attendanceControlRecordReviews({ recordIds })) : [],
    ids.length ? Promise.resolve().then(() => api.attendanceControlDailyTravelReports({ employeeIds: numericIds, fromDate, toDate })) : [],
    ids.length ? Promise.resolve().then(() => api.attendanceControlExpenseReports({ employeeIds: ids, fromDate, toDate })) : []
  ]);
  const sourceError = (source, message) => source.status === 'fulfilled' && Array.isArray(source.value)
    ? '' : source.reason?.message || message;
  const reviewsError = sourceError(reviews, 'טעינת אישורי הרשומות נכשלה.');
  const travelError = sourceError(travel, 'טעינת דיווחי הנסיעות נכשלה.');
  const expensesError = sourceError(expenses, 'טעינת דיווחי ההוצאות נכשלה.');
  const travelByDay = new Map((travelError ? [] : travel.value).map(row => [
    text(row.emp_id || row.employee_id) + '|' + text(row.travel_date || row.date), row
  ]));
  const approvedTravel = new Set([...travelByDay].filter(([, row]) =>
    ['approved', 'corrected'].includes(row.review_status)).map(([key]) => key));
  const approvedRecords = new Set((reviewsError ? [] : reviews.value).map(row => text(row.record_id || row.recordId)));
  const requiredTravelDays = new Set();
  const increment = (counts, id) => counts.set(id, counts.get(id) + 1);
  for (const row of reviewRows) {
    if (!attendanceRecordReviewIsApproved(row, approvedRecords, approvedTravel)) {
      increment(pendingRecordsByEmployee, row.employeeId);
    }
    const key = row.employeeId + '|' + row.date;
    if (!attendanceNeedsDailyTravel(row) || requiredTravelDays.has(key)) continue;
    requiredTravelDays.add(key);
    const report = travelByDay.get(key);
    if (!report) increment(missingTravelByEmployee, row.employeeId);
    else if (!isDailyTravelReadyForSignoff(report)) increment(pendingTravelByEmployee, row.employeeId);
  }
  for (const [key, report] of travelByDay) {
    const [id, date] = key.split('|');
    if (date.slice(0, 7) === ym && recordCounts.has(id)) supplementalReportsByEmployee.set(id, true);
    if (date.slice(0, 7) === ym && pendingTravelByEmployee.has(id)
      && !requiredTravelDays.has(key) && attendanceTravelHasCancellation(report) && !isDailyTravelReadyForSignoff(report)) {
      increment(pendingTravelByEmployee, id);
    }
  }
  for (const row of expensesError ? [] : expenses.value) {
    const id = text(row.emp_id);
    if (!recordCounts.has(id) || text(row.expense_date).slice(0, 7) !== ym) continue;
    supplementalReportsByEmployee.set(id, true);
    if (attendanceExpenseNeedsReview(row)) increment(pendingExpensesByEmployee, id);
  }

  const value = {
    recordCounts, workflowByEmployee, approvals, records, recordsError, approvalsError, workflowError,
    auditByEmployee, auditError, pendingRecordsByEmployee, pendingTravelByEmployee,
    missingTravelByEmployee, pendingExpensesByEmployee, supplementalReportsByEmployee, reviewsError, travelError, expensesError
  };
  attendanceSummaryCache.set(key, { value, loadedAt: Date.now() });
  return value;
}

function syncAttendanceMonthNav(boardRoot) {
  if (!boardRoot || activeTab !== 'attendance') return;
  const nav = boardRoot.querySelector('.manager-board-month-nav');
  const label = nav?.querySelector('strong');
  const previous = nav?.querySelector('[data-manager-board-month="-1"]');
  const next = nav?.querySelector('[data-manager-board-month="1"]');
  if (!nav || !label || !previous || !next) return;
  if (nav.dataset.attendanceMonthPatched !== 'true') {
    nav.dataset.attendanceMonthPatched = 'true';
    nav.dataset.attendanceOriginalLabel = label.textContent || '';
    nav.dataset.attendanceOriginalPreviousDisabled = previous.disabled ? 'true' : 'false';
    nav.dataset.attendanceOriginalNextDisabled = next.disabled ? 'true' : 'false';
  }
  if (!attendanceYm) attendanceYm = currentMonthKey();
  const nextLabel = attendanceMonthLabel(attendanceYm);
  if (label.textContent !== nextLabel) label.textContent = nextLabel;
  previous.disabled = shiftAttendanceMonth(attendanceYm, -1) < attendanceMinMonth();
  next.disabled = shiftAttendanceMonth(attendanceYm, 1) > currentMonthKey();
}

function restoreAttendanceMonthNav(boardRoot) {
  const nav = boardRoot?.querySelector('.manager-board-month-nav');
  if (!nav || nav.dataset.attendanceMonthPatched !== 'true') return;
  const label = nav.querySelector('strong');
  const previous = nav.querySelector('[data-manager-board-month="-1"]');
  const next = nav.querySelector('[data-manager-board-month="1"]');
  if (label) label.textContent = nav.dataset.attendanceOriginalLabel || label.textContent;
  if (previous) previous.disabled = nav.dataset.attendanceOriginalPreviousDisabled === 'true';
  if (next) next.disabled = nav.dataset.attendanceOriginalNextDisabled === 'true';
  delete nav.dataset.attendanceMonthPatched;
  delete nav.dataset.attendanceOriginalLabel;
  delete nav.dataset.attendanceOriginalPreviousDisabled;
  delete nav.dataset.attendanceOriginalNextDisabled;
}

function applyTabVisibility(boardRoot) {
  const isManagement = activeTab === 'management';
  boardRoot.classList.toggle('is-manager-workspace-subtab', !isManagement);
  const alerts = boardRoot.querySelector('[data-manager-workspace-management-alerts]');
  const view = boardRoot.querySelector('[data-manager-workspace-view]');
  if (alerts) alerts.hidden = !isManagement;
  if (view) view.hidden = isManagement;
  boardRoot.querySelectorAll('[data-manager-workspace-tab]').forEach((button) => {
    const selected = button.dataset.managerWorkspaceTab === activeTab;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-selected', selected ? 'true' : 'false');
  });
}

function handleWorkspaceClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  if (activeTab === 'attendance') {
    // Only real ±1 nav buttons — never the board-root month state attribute.
    const monthButton = resolveManagerBoardMonthNavButton(target);
    const monthBoardRoot = monthButton?.closest('[data-manager-board-root]');
    if (monthButton && monthBoardRoot) {
      event.preventDefault();
      event.stopImmediatePropagation();
      const delta = Number(monthButton.dataset.managerBoardMonth || 0);
      if (!delta) return;
      const nextMonth = shiftAttendanceMonth(attendanceYm || currentMonthKey(), delta);
      if (nextMonth < attendanceMinMonth() || nextMonth > currentMonthKey()) return;
      attendanceYm = nextMonth;
      syncAttendanceMonthNav(monthBoardRoot);
      lastContextSignature = '';
      void renderWorkspace(true);
      return;
    }
  }

  if (target.closest('[data-manager-board-open]')) {
    resetMonthOnNextBoard = true;
    return;
  }

  const syncButton = target.closest('[data-manager-tracking-sync]');
  if (syncButton && activeTab === 'tracking') {
    event.preventDefault();
    void syncTrackingDocuments();
    return;
  }

  // The employee folder opens in a separate SharePoint tab. When the manager
  // returns, rescan only that employee instead of scanning the whole team.
  const folderLink = target.closest('[data-manager-tracking-folder-emp-id]');
  if (folderLink && activeTab === 'tracking') {
    const boardRoot = folderLink.closest('[data-manager-board-root]');
    if (boardRoot) {
      const context = contextFromBoard(boardRoot);
      pendingSharePointReturn = {
        empId: text(folderLink.dataset.managerTrackingFolderEmpId),
        manager: context.manager,
        schoolYear: context.schoolYear
      };
    }
  }

  const button = target.closest('[data-manager-workspace-tab]');
  if (!button || !canUseWorkspace()) return;
  const boardRoot = button.closest('[data-manager-board-root]');
  if (!boardRoot) return;
  const next = button.dataset.managerWorkspaceTab;
  if (!workspaceTabs().includes(next)) return;

  event.preventDefault();
  if (activeTab === 'attendance' && next !== 'attendance') restoreAttendanceMonthNav(boardRoot);
  userSelectedTab = true;
  setActiveTab(next);
  if (next === 'tracking') {
    const context = contextFromBoard(boardRoot);
    rosterCache.delete(`${context.manager}|${context.schoolYear}`);
  }
  if (next === 'attendance') {
    attendanceYm = currentMonthKey();
    syncAttendanceMonthNav(boardRoot);
  }
  lastContextSignature = '';
  applyTabVisibility(boardRoot);
  void renderWorkspace(true);
}

function managerAttendanceSummaryError(summary = {}) {
  return [
    summary.recordsError, summary.workflowError, summary.approvalsError,
    summary.auditError, summary.reviewsError, summary.travelError, summary.expensesError
  ].map(text).filter(Boolean).join(' · ');
}

function managementAlertsHtml(roster, summary) {
  const loadingError = managerAttendanceSummaryError(summary);
  if (loadingError) {
    return `<div class="manager-workspace-alert-strip" dir="rtl" role="alert">
      <div class="manager-workspace-alert-strip__title"><strong>נתוני בקרת הנוכחות לא נטענו במלואם</strong><span>לא ניתן להציג סטטוסים או ספירות מהימנים.</span></div>
      <p class="manager-workspace-inline-error">${escapeHtml(loadingError)}</p>
      <button type="button" class="manager-workspace-link-button" data-manager-attendance-retry>נסה שוב</button>
    </div>`;
  }
  const rows = managerAttendancePriorityRows(roster, summary, resolveManagerAttendanceOverviewState);
  const totals = managerAttendanceAttentionTotals(rows);
  return `<div class="manager-workspace-alert-strip" dir="rtl" aria-label="סיכום בקרת נוכחות">
    <div class="manager-workspace-alert-strip__title"><strong>מה ממתין לבקרה?</strong></div>
    <article><span>דוחות חודשיים לבקרת מנהל</span><strong>${totals.awaitingManager}</strong></article>
    <article class="${totals.pendingRecords ? 'is-warning' : ''}"><span>רשומות לאישור</span>${totals.pendingRecords ? `<button type="button" class="manager-workspace-link-button" data-manager-attendance-open-pending aria-label="פתיחת ${totals.pendingRecords} רשומות לאישור">${totals.pendingRecords}</button>` : '<strong>0</strong>'}</article>
    <article class="${totals.pendingTravel ? 'is-warning' : ''}"><span>נסיעות יומיות לבדיקה</span><strong>${totals.pendingTravel}</strong></article>
    <article><span>ימי נסיעה חסרים</span><strong>${totals.missingTravel}</strong></article>
    <article><span>הוצאות לבדיקה</span><strong>${totals.pendingExpenses}</strong></article>
    <article><span>מדריכים להשלמת דיווח</span><strong>${totals.awaitingInstructor}</strong></article>
    ${totals.postApprovalChanges
      ? `<article class="is-warning"><span>רשומות ששונו לאחר אישור מנהל</span><strong>${totals.postApprovalChanges}</strong></article>`
      : ''}
  </div>`;
}

function managerAttendanceHandoffSummaryHtml(roster, summary) {
  if (managerAttendanceSummaryError(summary) || !roster.length) return '';
  const phases = roster.map((row) => {
    const employeeId = text(row.emp_id);
    return managerAttendanceHandoffState({
      workflow: summary.workflowByEmployee?.get(employeeId) || {},
      finalApproval: summary.approvals?.get(employeeId) || null,
      auditCount: summary.auditByEmployee?.get(employeeId) || 0
    });
  });
  const totals = managerAttendanceHandoffTotals(phases);
  return `<section class="manager-workspace-handoff-strip" dir="rtl" aria-label="התקדמות הבקרה עד השכר">
    <div class="manager-workspace-handoff-strip__title"><strong>לאחר אישור המנהל</strong></div>
    <div><strong>${totals.awaitingAdmin}</strong><span>ממתינים לבקרה סופית</span></div>
    <div><strong>${totals.pdfPending}</strong><span>PDF חסר אחרי חתימה</span></div>
    <div><strong>${totals.adminApproved}</strong><span>אושרו סופית</span></div>
    <div><strong>${totals.sentToPayroll}</strong><span>הועברו לשכר</span></div>
  </section>`;
}

function attendanceOverviewActionHtml(empId, overview) {
  if (overview.actionKind === 'none' || !overview.actionLabel) return '';
  if (overview.actionKind === 'pdf') {
    return `<button type="button" class="manager-workspace-link-button" data-manager-attendance-open-pdf="${escapeHtml(empId)}" data-manager-attendance-pdf-url="${escapeHtml(overview.pdfUrl || '')}">${escapeHtml(overview.actionLabel)}</button>`;
  }
  return `<button type="button" class="manager-workspace-link-button" data-manager-attendance-open-employee="${escapeHtml(empId)}" data-manager-attendance-action-kind="${escapeHtml(overview.actionKind)}">${escapeHtml(overview.actionLabel)}</button>`;
}

function attendanceReopenActionHtml(empId, overview) {
  if (overview.status !== 'submitted') return '';
  return `<button type="button" class="manager-workspace-link-button is-reopen" data-manager-attendance-reopen-employee="${escapeHtml(empId)}">${role() === 'admin' ? 'פתח חודש לעובד' : 'החזר לתיקון'}</button>`;
}

function fragmentFromHtml(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content;
}

function attendanceSummaryRowHtml(item, summary) {
  const { row, employeeId: empId, recordCount: count, overview, auditCount,
    recordsToReview, travelToReview, missingTravel, expensesToReview, needsAttention, priority } = item;
  const reportCell = overview.status === 'no_report'
    ? '<span class="manager-workspace-report-count is-missing">לא נמצא דיווח</span>'
    : `<span class="manager-workspace-report-count">קיים · ${count} דיווחים</span>`;
  const postApprovalWarning = auditCount > 0
    ? `<p class="manager-workspace-inline-error" role="alert">⚠ ${auditCount} דיווחים עודכנו לאחר אישור המנהל — נדרש בירור.</p>`
    : '';
  const handoff = managerAttendanceHandoffState({
    workflow: summary.workflowByEmployee?.get(empId) || {},
    finalApproval: summary.approvals?.get(empId) || null,
    auditCount
  });
  const handoffNote = ['awaiting_admin', 'pdf_pending', 'admin_approved', 'sent_to_payroll'].includes(handoff.step)
    ? `<p class="manager-workspace-handoff-note${handoff.pdfPending ? ' is-warning' : ''}" data-manager-handoff-phase="${handoff.step}">${escapeHtml(handoff.label)}</p>`
    : '';
  const reviewNotes = overview.status === 'submitted'
    ? `<div class="manager-workspace-attention-notes">${recordsToReview ? `<button type="button" class="manager-workspace-link-button" data-manager-attendance-open-pending-employee="${escapeHtml(empId)}">${recordsToReview} רשומות לאישור</button>` : ''}
         ${travelToReview ? `<span>${travelToReview} נסיעות לבדיקה</span>` : ''}
          ${missingTravel ? `<span>${missingTravel} ימי נסיעה חסרים</span>` : ''}
         ${expensesToReview ? `<span>${expensesToReview} הוצאות לבדיקה</span>` : ''}
         ${!count ? '<span>אין רשומות נוכחות לאישור</span>' : ''}
         ${count && !recordsToReview && !travelToReview && !missingTravel && !expensesToReview ? '<span>נותר אישור חודשי</span>' : ''}</div>`
    : '';
  return `<tr data-manager-attendance-employee="${escapeHtml(empId)}" data-manager-attendance-status="${escapeHtml(overview.status)}" data-manager-attendance-priority="${priority}" data-manager-attendance-attention="${needsAttention ? '1' : '0'}">
    <td class="manager-workspace-attendance-person" data-label="מדריך"><strong>${escapeHtml(text(row.full_name) || empId)}</strong></td>
    <td class="manager-workspace-attendance-employee-id" data-label="מס׳ עובד">${escapeHtml(empId)}</td>
    <td data-label="דיווח">${reportCell}</td>
    <td data-label="סטטוס אישור"><span class="manager-workspace-status ${escapeHtml(overview.statusClass)}">${escapeHtml(overview.statusLabel)}</span>${reviewNotes}${handoffNote}${postApprovalWarning}<span data-manager-attendance-row-feedback role="status"></span></td>
    <td class="manager-workspace-attendance-action" data-label="פעולות"><div class="manager-workspace-attendance-actions">${attendanceOverviewActionHtml(empId, overview)}${attendanceReopenActionHtml(empId, overview)}</div></td>
  </tr>`;
}

function attendanceSummaryTableHtml(roster, summary, ym) {
  if (managerAttendanceSummaryError(summary)) {
    return '<p class="manager-workspace-inline-error">דיווחי הנוכחות, סטטוסי ההגשה והאישורים לא אומתו. הטבלה מוסתרת עד לטעינה תקינה.</p>';
  }
  if (!roster.length) return '<div class="manager-workspace-empty">אין מדריכים להצגה בחודש שנבחר.</div>';
  const sortedRows = managerAttendancePriorityRows(roster, summary, resolveManagerAttendanceOverviewState);
  const totals = managerAttendanceAttentionTotals(sortedRows);
  const rows = sortedRows.map(item => attendanceSummaryRowHtml(item, summary)).join('');
  return `<div class="manager-workspace-attendance-list">
    <div class="manager-workspace-attendance-filter" role="group" aria-label="סינון מדריכים לפי צורך בבקרה">
      <button type="button" class="is-active" aria-pressed="true" data-manager-attendance-filter="all">כל המדריכים (${roster.length})</button>
      <button type="button" aria-pressed="false" data-manager-attendance-filter="attention">דורשים טיפול (${totals.attentionCount})</button>
    </div>
    <p class="manager-workspace-attendance-filter-empty" data-manager-attendance-filter-empty hidden>אין מדריכים שממתינים לטיפול בחודש הנבחר.</p>
    <div class="manager-workspace-table-wrap"><table class="manager-workspace-table manager-workspace-attendance-table" data-manager-attendance-live>
    <thead><tr><th>מדריך</th><th>מס׳ עובד</th><th>דיווח ${escapeHtml(ym)}</th><th>סטטוס אישור</th><th>פעולות</th></tr></thead>
    <tbody>${rows}<tr class="manager-workspace-attendance-detail-row" data-manager-attendance-detail-row hidden><td colspan="5"><div class="manager-workspace-attendance-host" data-manager-attendance-host hidden></div></td></tr></tbody>
    </table></div>
  </div>`;
}

function sharePointRootButton(schoolYear) {
  if (schoolYear !== '2027') return '';
  return `<a class="manager-workspace-sharepoint-root" href="${SHAREPOINT_EMPLOYEE_FILES_ROOT_2027}" target="_blank" rel="noopener">פתיחת כל תיקי המדריכים</a>`;
}

function buildScopedAttendanceApi(roster, snapshot = null, onWrite = null) {
  const rosterIds = new Set(roster.map((row) => text(row.emp_id)).filter(Boolean));
  const syntheticEmployees = roster.map((row) => ({
    employeeId: text(row.emp_id),
    EmployeeId: text(row.emp_id),
    empNum: text(row.emp_id),
    employeeName: text(row.full_name),
    EmployeeName: text(row.full_name),
    employmentType: text(row.employment_type),
    EmploymentType: text(row.employment_type),
    team: SYNTHETIC_TEAM_ID,
    Team: SYNTHETIC_TEAM_ID,
    role: 'instructor',
    Role: 'instructor'
  }));
  syntheticEmployees.unshift({
    employeeId: SYNTHETIC_MANAGER_ID,
    EmployeeId: SYNTHETIC_MANAGER_ID,
    employeeName: 'צוות המנהל',
    EmployeeName: 'צוות המנהל',
    team: SYNTHETIC_TEAM_ID,
    Team: SYNTHETIC_TEAM_ID,
    role: 'manager',
    Role: 'manager'
  });

  return new Proxy(api, {
    get(target, prop) {
      if (prop === 'attendanceControlTeams') return async () => syntheticEmployees;
      if (prop === 'attendanceControlRecords') {
        return async (opts = {}) => {
          const employeeIds = [...rosterIds];
          if (!employeeIds.length) return [];
          if (opts.force) {
            snapshot = null;
          }
          const records = snapshot?.records ?? await target.attendanceControlRecords({
            ...opts,
            employeeIds
          });
          return (Array.isArray(records) ? records : [])
            .filter((row) => rosterIds.has(rawEmployeeId(row)))
            .map((row) => ({ ...row, team: SYNTHETIC_TEAM_ID, Team: SYNTHETIC_TEAM_ID }));
        };
      }
      if (prop === 'attendanceControlExpenseReports') {
        return async (opts = {}) => {
          const rows = await target.attendanceControlExpenseReports({ ...opts, employeeIds: [...rosterIds] });
          return rows.filter((row) => rosterIds.has(text(row.emp_id)))
            .map((row) => ({ ...row, team: SYNTHETIC_TEAM_ID }));
        };
      }
      if (prop === 'attendanceControlDashboardSources') {
        return async (opts = {}) => {
          if (snapshot?.sources) return snapshot.sources;
          const employeeIds = [...rosterIds];
          if (!employeeIds.length) return { activities: [], contacts: [], travelCache: [], expenses: [], trainingSchedule: [] };
          return target.attendanceControlDashboardSources({
            ...opts,
            employeeIds,
            skipRouteBuild: true,
            compactScope: true
          });
        };
      }
      if (prop === 'listPayrollControlApprovals' && snapshot) {
        return async () => Array.isArray(snapshot.approvals) ? snapshot.approvals : [];
      }
      if (prop === 'attendanceControlMonthWorkflowStatuses' && snapshot) {
        return async () => Array.isArray(snapshot.workflow) ? snapshot.workflow : [];
      }
      if (prop === 'managerFinalizeAttendanceMonthReview') {
        return async (...args) => {
          const value = await target[prop](...args);
          snapshot = null;
          attendanceSummaryCache.clear();
          return value;
        };
      }
      if (prop === 'managerBulkCourseReview' && typeof target[prop] === 'function') {
        return async (request) => {
          const value = await target[prop](request);
          if (request.apply) {
            snapshot = null;
            attendanceSummaryCache.clear();
            onWrite?.();
          }
          return value;
        };
      }
      if (prop === 'attendanceControlUpdateRecord' || prop === 'attendanceControlApproveRecord'
          || prop === 'reviewAttendanceTravelCompensation' || prop === 'attendanceControlDeleteRecord'
          || prop === 'attendanceControlCancelSignature' || prop === 'attendanceControlRestoreRecord'
          || prop === 'attendanceControlCreateRecord' || prop === 'attendanceControlReviewExpense'
          || prop === 'attendanceControlReviewDailyTravel' || prop === 'managerReturnAttendanceMonthForCorrection'
          || prop === 'attendanceControlDeleteOrphanDailyTravel' || prop === 'attendanceControlResolveTravelPayrollOverlap') {
        return async (...args) => {
          const value = await target[prop](...args);
          attendanceSummaryCache.clear();
          snapshot = null;
          onWrite?.();
          return value;
        };
      }
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
}

function scopedAttendanceState() {
  return {
    ...state,
    user: {
      ...(state?.user || {}),
      role: ['activities_manager', 'admin'].includes(role()) ? role() : 'manager',
      emp_id: SYNTHETIC_MANAGER_ID,
      employee_id: SYNTHETIC_MANAGER_ID,
      user_id: SYNTHETIC_MANAGER_ID
    }
  };
}

async function openEmployeeAttendance(host, empId, roster, context, onWrite, reviewFilter) {
  const selectedRoster = empId ? roster.filter((row) => text(row.emp_id) === text(empId)) : roster;
  const loading = document.createElement('p');
  loading.className = 'manager-workspace-loading';
  loading.textContent = 'טוען דוח מדריך…';
  const report = document.createElement('div');
  report.hidden = true;
  host.replaceChildren(loading, report);
  host.hidden = false;
  host.setAttribute('aria-busy', 'true');

  let timer;
  try {
    if (!selectedRoster.length) throw new Error('המדריך אינו מופיע בצוות לחודש שנבחר.');
    const timeout = new Promise((_, reject) => {
      timer = window.setTimeout(() => reject(new Error('טעינת הדוח ארכה זמן רב מדי. יש לנסות שוב.')), ATTENDANCE_REVIEW_OPEN_TIMEOUT_MS);
    });
    await Promise.race([bindEmbeddedAttendance(report, selectedRoster, context, onWrite, empId, reviewFilter), timeout]);
    if (!report.isConnected) return;
    loading.remove();
    report.hidden = false;
    report.scrollIntoView?.({ block: 'nearest' });
  } catch (error) {
    if (!report.isConnected) return;
    console.error('[manager-attendance] report open failed', error);
    report.remove();
    loading.className = 'manager-workspace-inline-error';
    loading.setAttribute('role', 'alert');
    loading.textContent = error?.message || 'פתיחת דוח הנוכחות נכשלה. יש לנסות שוב.';
  } finally {
    window.clearTimeout(timer);
    if (host.contains(report) || host.contains(loading)) host.removeAttribute('aria-busy');
  }
}

async function bindEmbeddedAttendance(report, roster, context, onWrite, employeeId, reviewFilter) {
  let snapshot = null;
  if (employeeId && typeof api.managerAttendanceReviewSnapshot === 'function') {
    try {
      snapshot = await api.managerAttendanceReviewSnapshot({ employeeId, monthKey: context.ym });
    } catch (error) {
      const failure = new Error(error?.message || 'טעינת דוח הנוכחות נכשלה. יש לנסות שוב.');
      failure.cause = error;
      throw failure;
    }
  }
  if (!report.isConnected) return;

  report.closest('[data-manager-attendance-host]').dataset.managerAttendanceMonthMode = attendanceMonthMode(context.ym).key;
  report.innerHTML = `<style>
    [data-manager-attendance-host] .attendance-control__uploads,
    [data-manager-attendance-host] .attendance-control__summary-bar,
    [data-manager-attendance-host] .attendance-control__metrics-details { display:none !important; }
    [data-manager-attendance-host] .attendance-control__day > .attendance-control__compact-row,
    [data-manager-attendance-host] .attendance-control__compact-columns {
      display: grid;
      grid-template-columns: 94px 78px minmax(140px,1.25fr) minmax(140px,1.25fr) 104px 72px minmax(112px,1fr) 114px;
      padding: 0;
      gap: 0;
      align-items: stretch;
      box-sizing: border-box;
      font-size: .83rem;
      min-width: 780px;
    }
    [data-manager-attendance-host] .attendance-control__compact-columns {
      font-weight: 700; background: #f8fafc; color: #475569;
    }
    [data-manager-attendance-host] .attendance-control__compact-heading { margin: 6px 8px; font-size: .9rem; }
    [data-manager-attendance-host] .attendance-control__compact-row > .attendance-control__review-cell { display:grid; justify-items:center; white-space:normal; }
    [data-manager-attendance-host] .attendance-control__compact-row .attendance-control__row-status { grid-column: auto; white-space: normal; text-align: center; }
    [data-manager-attendance-host] .attendance-control__employee-days { gap: 0; padding: 0; margin: 0 8px 8px; border: 1px solid #dbe5ed; border-top: 0; border-radius: 0 0 6px 6px; overflow-x: auto; }
    [data-manager-attendance-host] .attendance-control__compact-columns { margin: 0 8px; border: 1px solid #dbe5ed; border-radius: 6px 6px 0 0; overflow-x: auto; }
    [data-manager-attendance-host] .attendance-control__employee-days > .attendance-control__day { margin: 0; border: 0; border-bottom: 1px solid #dbe5ed; border-radius: 0; min-width: 780px; }
    [data-manager-attendance-host] .attendance-control__employee-days > .attendance-control__day:last-child { border-bottom: 0; }
    [data-manager-attendance-host] .attendance-control__compact-row > *,
    [data-manager-attendance-host] .attendance-control__compact-columns > * { min-width: 0; min-height: 36px; padding: 6px 8px; border-inline-end: 1px solid #dbe5ef; display: flex; align-items: center; justify-content: center; text-align: center; box-sizing: border-box; white-space: nowrap; overflow-wrap: normal; word-break: normal; }
    [data-manager-attendance-host] .attendance-control__compact-row > :is(:nth-child(3),:nth-child(4),:nth-child(7)) { justify-content: flex-start; text-align: start; white-space: normal; overflow-wrap: break-word; }
    [data-manager-attendance-host] :is(.attendance-control__compact-row,.attendance-control__compact-columns) > :is(:nth-child(3),:nth-child(4)) { justify-content: flex-start; text-align: start; }
    [data-manager-attendance-host] :is(.attendance-control__compact-row,.attendance-control__compact-columns) > :last-child { border-inline-end: 0; }
    [data-manager-attendance-host] .attendance-control__day > .attendance-control__compact-row { background: #fff; }
    [data-manager-attendance-host] .attendance-control__day > .attendance-control__compact-row:hover { background: #f2f8fb; }
    [data-manager-attendance-host] .attendance-control__day[data-attendance-review-state="pending"] > .attendance-control__compact-row { background: #fff2df; }
    [data-manager-attendance-host] .attendance-control__reports { padding: 8px; }
    [data-manager-attendance-host] .attendance-control__report { border-radius: 6px; box-shadow: none; }
    [data-manager-attendance-host] .attendance-control__comparison-wrap { margin: 6px 8px; }
    [data-manager-attendance-host] .attendance-control__comparison-table { border-radius: 4px; }
    [data-manager-attendance-host] .attendance-control__comparison-table :is(th,td) { padding: 6px 8px; border-inline-end: 1px solid #dce5ef; }
    [data-manager-attendance-host] .attendance-control__comparison-table :is(th,td):last-child { border-inline-end: 0; }
    [data-manager-attendance-host] .attendance-control__daily-travel > summary:not(.attendance-control__compact-row) { padding: 7px 10px; min-height: 36px; }
    [data-manager-attendance-host] .attendance-control__employee-actions .ds-btn,
    [data-manager-attendance-host] .attendance-control__manager-actions .ds-btn { white-space: nowrap; flex: 0 0 auto; }
    [data-manager-attendance-host] .attendance-control__conflict-marker { color: #946200; font-weight: 700; margin-inline-start: 4px; }
    [data-manager-attendance-host] .attendance-control__expense--compact {
      display: grid; grid-template-columns: auto minmax(0,1fr) auto auto; align-items: center; gap: 6px;
      padding: 6px 8px;
    }
    [data-manager-attendance-host] .attendance-control__expense-actions { grid-column: 1/-1; display: flex; flex-wrap: wrap; gap: 6px; }
    [data-manager-attendance-host] .attendance-control__expense-actions:empty { display: none; }
    [data-manager-attendance-host] .attendance-control__expense-actions svg { width: 16px; height: 16px; }
    @media (max-width: 760px) {
      [data-manager-attendance-host] .attendance-control__compact-columns { display:none; }
      [data-manager-attendance-host] .attendance-control__employee-days > .attendance-control__day,
      [data-manager-attendance-host] .attendance-control__day > .attendance-control__compact-row {
        min-width: 0;
      }
      [data-manager-attendance-host] .attendance-control__day > .attendance-control__compact-row {
        grid-template-columns: repeat(4,minmax(0,1fr)); gap: 0; font-size: .78rem;
      }
      [data-manager-attendance-host] .attendance-control__compact-row > :is(:nth-child(3), :nth-child(4), :nth-child(7), :nth-child(8)) {
        grid-column: span 2;
      }
      [data-manager-attendance-host] .attendance-control__expense--compact { grid-template-columns: repeat(2,minmax(0,1fr)); }
    }
  </style>${attendanceControlStylesHtml()}${attendanceControlHtml()}`;
  report.querySelector('[data-attendance-control]').hidden = false;
  report.querySelector('[data-attendance-close]')?.remove();
  await bindAttendanceControl(report, {
    api: buildScopedAttendanceApi(roster, snapshot, onWrite),
    state: scopedAttendanceState(),
    standalone: true,
    initialTarget: { employeeId, monthKey: context.ym, reviewFilter },
    compactManagerReview: true,
    onMonthApproved: onWrite
  });
}


async function renderAttendance(boardRoot, context, roster, renderToken) {
  const view = boardRoot.querySelector('[data-manager-workspace-view]');
  if (!view) return;
  view.innerHTML = '<div class="manager-workspace-loading">טוען בקרת נוכחות לצוות…</div>';
  const summary = await loadAttendanceSummary(roster, context.ym);
  if (renderToken !== currentRenderToken || activeTab !== 'attendance' || !boardRoot.isConnected) return;

  view.innerHTML = `${managementAlertsHtml(roster, summary)}
    ${managerAttendanceHandoffSummaryHtml(roster, summary)}
    <section class="manager-workspace-panel manager-workspace-attendance" dir="rtl">
    <header class="manager-workspace-panel__head"><h2>בקרת נוכחות</h2><span>${escapeHtml(attendanceMonthMode(context.ym).label)}</span><button type="button" class="manager-workspace-link-button" data-manager-attendance-refresh>רענון נתונים</button></header>
    ${attendanceSummaryTableHtml(roster, summary, context.ym)}
  </section>`;

  const detailRow = view.querySelector('[data-manager-attendance-detail-row]');
  const host = detailRow?.querySelector('[data-manager-attendance-host]');
  const filter = view.querySelector('[data-manager-attendance-filter="attention"]');
  const empty = view.querySelector('[data-manager-attendance-filter-empty]');
  const pendingRefresh = new Map();
  let selectedEmployee = '';
  const applyAttendanceFilter = () => {
    const attentionOnly = filter?.getAttribute('aria-pressed') === 'true';
    let visible = 0;
    view.querySelectorAll('[data-manager-attendance-employee]').forEach((row) => {
      row.hidden = attentionOnly && row.dataset.managerAttendanceAttention !== '1'
        && row.dataset.managerAttendanceEmployee !== selectedEmployee;
      if (!row.hidden) visible += 1;
    });
    if (empty) empty.hidden = visible !== 0;
  };
  const refreshManagerAttendance = () => {
    attendanceSummaryCache.clear();
    void renderWorkspace(true);
  };
  view.querySelector('[data-manager-attendance-retry]')?.addEventListener('click', refreshManagerAttendance);
  view.querySelector('[data-manager-attendance-refresh]')?.addEventListener('click', () => {
    if (!selectedEmployee) refreshManagerAttendance();
    else void refreshEmployeeSummary(selectedEmployee);
  });

  async function refreshEmployeeSummary(employeeId) {
    const employee = roster.find(row => text(row.emp_id) === employeeId);
    const row = view.querySelector(`[data-manager-attendance-employee="${CSS.escape(employeeId)}"]`);
    if (!employee || !row) return;
    const previous = pendingRefresh.get(employeeId);
    const operation = (previous || Promise.resolve()).catch(() => {}).then(async () => {
      if (!view.contains(row)) return;
      const focused = await loadAttendanceSummary([employee], context.ym, true);
      if (renderToken !== currentRenderToken || !view.contains(row)) return;
      if (pendingRefresh.get(employeeId) !== operation) return;
      const error = managerAttendanceSummaryError(focused);
      if (error) {
        row.querySelector('[data-manager-attendance-row-feedback]').textContent =
          'מצב הדוח לא אומת. יש לנסות שוב דרך רענון נתונים.';
        return;
      }
      for (const [key, values] of Object.entries(focused)) {
        if (!(values instanceof Map)) continue;
        if (values.has(employeeId)) summary[key].set(employeeId, values.get(employeeId));
        else summary[key].delete(employeeId);
      }
      attendanceSummaryCache.clear();
      const [item] = managerAttendancePriorityRows([employee], summary, resolveManagerAttendanceOverviewState);
      const updated = fragmentFromHtml('<table><tbody>' + attendanceSummaryRowHtml(item, summary) + '</tbody></table>').querySelector('tr');
      const focusedButton = row.contains(document.activeElement) ? document.activeElement : null;
      const action = focusedButton?.getAttributeNames().find(name => name.startsWith('data-manager-attendance-'));
      row.replaceChildren(...updated.childNodes);
      if (action) row.querySelector(`[${action}]`)?.focus({ preventScroll: true });
      row.dataset.managerAttendanceStatus = updated.dataset.managerAttendanceStatus;
      row.dataset.managerAttendancePriority = updated.dataset.managerAttendancePriority;
      row.dataset.managerAttendanceAttention = updated.dataset.managerAttendanceAttention;
      bindEmployeeActions(row);
      const rows = managerAttendancePriorityRows(roster, summary, resolveManagerAttendanceOverviewState);
      const totals = managerAttendanceAttentionTotals(rows);
      filter.textContent = `דורשים טיפול (${totals.attentionCount})`;
      view.querySelector('.manager-workspace-alert-strip')?.replaceWith(
        fragmentFromHtml(managementAlertsHtml(roster, summary)));
      bindPendingTotal();
      view.querySelector('.manager-workspace-handoff-strip')?.replaceWith(
        fragmentFromHtml(managerAttendanceHandoffSummaryHtml(roster, summary)));
      applyAttendanceFilter();
    });
    pendingRefresh.set(employeeId, operation);
    row.setAttribute('aria-busy', 'true');
    row.querySelector('[data-manager-attendance-row-feedback]').textContent = 'מעדכן מצב דוח…';
    try {
      await operation;
    } catch {
      if (pendingRefresh.get(employeeId) === operation) {
        row.querySelector('[data-manager-attendance-row-feedback]').textContent = 'עדכון מצב הדוח נכשל. יש לנסות שוב דרך רענון נתונים.';
      }
    } finally {
      if (pendingRefresh.get(employeeId) === operation) {
        pendingRefresh.delete(employeeId);
        row.removeAttribute('aria-busy');
      }
    }
  }

  view.querySelectorAll('[data-manager-attendance-filter]').forEach((button) => {
    button.addEventListener('click', () => {
      const attentionOnly = button.dataset.managerAttendanceFilter === 'attention';
      view.querySelectorAll('[data-manager-attendance-filter]').forEach((choice) => {
        const selected = choice === button;
        choice.classList.toggle('is-active', selected);
        choice.setAttribute('aria-pressed', String(selected));
      });
      applyAttendanceFilter();
    });
  });

  function bindPendingTotal() {
    const button = view.querySelector('[data-manager-attendance-open-pending]');
    button?.addEventListener('click', openPendingReports);
  }
  async function openPendingReports(event) {
    const button = event.currentTarget;
    const pendingRoster = managerAttendancePriorityRows(roster, summary, resolveManagerAttendanceOverviewState)
      .filter(item => item.recordsToReview > 0).map(item => item.row);
    if (!pendingRoster.length) return;
    selectedEmployee = '';
    button.disabled = true;
    view.querySelector('[data-manager-attendance-live] tbody').prepend(detailRow);
    detailRow.hidden = false;
    try {
      await openEmployeeAttendance(host, '', pendingRoster, context, () => {
        pendingRoster.forEach(row => { void refreshEmployeeSummary(text(row.emp_id)); });
      }, 'pending');
    } finally {
      button.disabled = false;
    }
  }
  bindPendingTotal();

  function bindEmployeeActions(container) {
    container.querySelectorAll('[data-manager-attendance-open-employee], [data-manager-attendance-open-pending-employee]').forEach((button) => {
      button.addEventListener('click', async () => {
        const previousText = button.textContent;
        button.disabled = true;
        button.textContent = 'טוען דוח…';
        try {
          const employeeId = button.dataset.managerAttendanceOpenEmployee || button.dataset.managerAttendanceOpenPendingEmployee;
          selectedEmployee = employeeId;
          button.closest('tr').after(detailRow);
          detailRow.hidden = false;
          applyAttendanceFilter();
          await openEmployeeAttendance(host, employeeId, roster, context, () => {
            void refreshEmployeeSummary(employeeId);
          }, button.hasAttribute('data-manager-attendance-open-pending-employee') ? 'pending' : undefined);
        } finally {
          button.disabled = false;
          button.textContent = previousText;
        }
      });
    });
    container.querySelectorAll('[data-manager-attendance-reopen-employee]').forEach((button) => {
      button.addEventListener('click', async () => {
        const empId = text(button.dataset.managerAttendanceReopenEmployee);
        const employeeName = text(roster.find((row) => text(row.emp_id) === empId)?.full_name) || empId;
        const isAdminReopen = role() === 'admin';
        const correctionReason = isAdminReopen
          ? null
          : await requestAttendanceCorrectionReason({
            documentRef: button.ownerDocument,
            employeeName,
            monthKey: context.ym
          });
        if (isAdminReopen) {
          if (!window.confirm(
            `פתיחת ${context.ym} עבור ${employeeName} תחזיר את החודש לעובד לעריכה. העובד יצטרך לבצע שוב "סיום ואישור חודש". להמשיך?`
          )) return;
        } else if (correctionReason === null) {
          return;
        }

        const previousText = button.textContent;
        button.disabled = true;
        button.textContent = isAdminReopen ? 'פותח חודש…' : 'מחזיר לתיקון…';
        try {
          if (isAdminReopen) {
            await api.adminReopenAttendanceMonthForCorrection({
              employee_id: empId,
              month_key: context.ym,
              reason: ''
            });
          } else {
            await api.managerReturnAttendanceMonthForCorrection({
              employee_id: empId,
              month_key: context.ym,
              reason: correctionReason
            });
          }
          await refreshEmployeeSummary(empId);
          if (selectedEmployee === empId && host.isConnected) {
            await openEmployeeAttendance(host, empId, roster, context, () => {
              void refreshEmployeeSummary(empId);
            });
          }
        } catch (error) {
          window.alert(error?.message || 'החזרת הדוח לתיקון נכשלה.');
          button.disabled = false;
          button.textContent = previousText;
        }
      });
    });
    container.querySelectorAll('[data-manager-attendance-open-pdf]').forEach((button) => {
      button.addEventListener('click', () => {
        const pdfUrl = text(button.dataset.managerAttendancePdfUrl);
        if (pdfUrl) window.open(pdfUrl, '_blank', 'noopener');
      });
    });
  }
  bindEmployeeActions(view);
}


function trackingSyncStatus(message, isError = false) {
  const status = validBoardRoot()?.querySelector('[data-manager-tracking-sync-status]');
  if (!status) return;
  status.textContent = message;
  status.setAttribute('role', isError ? 'alert' : 'status');
}

/**
 * Refreshes only mapped employee folders from SharePoint. This is an explicit
 * refresh or a single-employee return sync, never an automatic full-team poll.
 * The Edge Function enforces the existing employee-file access permission.
 */
async function syncTrackingDocuments(onlyEmpIds = null) {
  const boardRoot = validBoardRoot();
  if (!boardRoot || activeTab !== 'tracking' || trackingSyncInProgress
    || !hasPermission(state?.user, 'view_attendance_control')) return;
  const context = contextFromBoard(boardRoot);
  trackingSyncInProgress = true;
  const syncButton = boardRoot.querySelector('[data-manager-tracking-sync]');
  if (syncButton) syncButton.disabled = true;
  try {
    const roster = await loadRoster(context.manager, context.schoolYear);
    const targets = roster.filter((row) =>
      text(row.folder_web_url)
      && (!onlyEmpIds || onlyEmpIds.has(text(row.emp_id)))
    );
    if (!targets.length) {
      trackingSyncStatus('אין תיקי עובדים מקושרים לסנכרון.');
      return;
    }
    let next = 0;
    let completed = 0;
    const errors = [];
    trackingSyncStatus(`מסנכרן מסמכים מ-SharePoint: 0 מתוך ${targets.length}`);
    const worker = async () => {
      while (next < targets.length) {
        const row = targets[next++];
        try {
          const { data, error } = await supabase.functions.invoke('instructor-employee-file-live', {
            body: { empId: Number(row.emp_id), schoolYear: context.schoolYear, refresh: true }
          });
          if (error || data?.error || data?.live !== true) {
            throw new Error(error?.message || data?.error || data?.reason || 'sync_unavailable');
          }
        } catch (error) {
          errors.push(`${text(row.full_name) || row.emp_id}: ${error?.message || 'שגיאת סנכרון'}`);
        }
        completed += 1;
        trackingSyncStatus(`מסנכרן מסמכים מ-SharePoint: ${completed} מתוך ${targets.length}`);
      }
    };
    // SharePoint Graph queries are already parallel inside a single employee scan.
    // Limit employee-level concurrency to protect Graph and the Edge service.
    await Promise.all(Array.from({ length: Math.min(3, targets.length) }, () => worker()));
    rosterCache.delete(`${context.manager}|${context.schoolYear}`);

    const currentRoot = validBoardRoot();
    const currentContext = currentRoot && contextFromBoard(currentRoot);
    if (activeTab === 'tracking' && currentContext?.manager === context.manager &&
        currentContext?.schoolYear === context.schoolYear) {
      lastContextSignature = '';
      await renderWorkspace(true);
      const successful = targets.length - errors.length;
      trackingSyncStatus(errors.length
        ? `עודכנו ${successful} מתוך ${targets.length} תיקים. ${errors.length} נכשלו: ${errors.slice(0, 3).join('; ')}`
        : `הסנכרון הושלם: ${successful} תיקי עובדים עודכנו.`, errors.length > 0);
    }
  } catch (error) {
    trackingSyncStatus(`רענון המסמכים נכשל: ${error?.message || 'שגיאה לא ידועה'}`, true);
  } finally {
    trackingSyncInProgress = false;
    const currentButton = validBoardRoot()?.querySelector('[data-manager-tracking-sync]');
    if (currentButton) currentButton.disabled = false;
  }
}

function syncSharePointReturn() {
  if (!pendingSharePointReturn || trackingSyncInProgress ||
      document.visibilityState === 'hidden' || !document.hasFocus()) return;
  const pending = pendingSharePointReturn;
  pendingSharePointReturn = null;
  const boardRoot = validBoardRoot();
  if (!boardRoot || activeTab !== 'tracking') return;
  const context = contextFromBoard(boardRoot);
  if (context.manager !== pending.manager || context.schoolYear !== pending.schoolYear) return;
  void syncTrackingDocuments(new Set([pending.empId]));
}

function renderTracking(boardRoot, context, roster) {
  const view = boardRoot.querySelector('[data-manager-workspace-view]');
  if (!view) return;
  view.innerHTML = `<section class="manager-workspace-panel manager-workspace-tracking" dir="rtl">
    <header class="manager-workspace-panel__head"><div><h2>מעקב צוות</h2><p>${escapeHtml(context.manager)} · שנת ${escapeHtml(context.schoolYear)}</p></div>${sharePointRootButton(context.schoolYear)}${hasPermission(state?.user, 'view_attendance_control') ? '<button type="button" class="manager-workspace-run-team" data-manager-tracking-sync>רענון מסמכים</button>' : ''}</header>
    <p class="manager-workspace-tracking-sync-status" data-manager-tracking-sync-status role="status" aria-live="polite"></p>
    ${trackingTableHtml(roster, { schoolYear: context.schoolYear })}
  </section>`;
}

function approvalCell(name, at, missingLabel) {
  const who = text(name);
  const when = at ? new Date(at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '';
  if (!who && !when) return `<span class="manager-workspace-status is-muted">${escapeHtml(missingLabel)}</span>`;
  return `<div class="manager-workspace-approval-cell"><strong>${escapeHtml(who || '—')}</strong><small>${escapeHtml(when || '—')}</small></div>`;
}

async function renderPayrollAttendanceAdmin(boardRoot, context, roster, renderToken) {
  const view = boardRoot.querySelector('[data-manager-workspace-view]');
  if (!view) return;
  view.innerHTML = '<div class="manager-workspace-loading">טוען בקרת נוכחות אדמין…</div>';

  const employeeIds = roster.map((row) => text(row.emp_id)).filter(Boolean);
  const monthKey = context.ym;
  const [workflowRows, finalRows] = await Promise.all([
    api.attendanceControlMonthWorkflowStatuses({ monthKey, employeeIds }),
    api.listPayrollControlApprovals({ monthKey, employeeIds, statuses: ['approved_for_payroll'] })
  ]);
  if (renderToken !== currentRenderToken || activeTab !== 'payroll-attendance' || !boardRoot.isConnected) return;

  const workflowByEmployee = new Map((workflowRows || []).map((row) => [text(row.employee_id || row.employeeId), row]));
  const finalByEmployee = new Map((finalRows || []).map((row) => [text(row.employee_id || row.employeeId), row]));

  const rowsHtml = roster.map((row) => {
    const empId = text(row.emp_id);
    const workflowRow = workflowByEmployee.get(empId) || {};
    const submittedByAdmin = text(workflowRow.submitted_by_name).includes('(אדמין בשם ');
    const workflow = {
      status: text(workflowRow.workflow_status || 'not_submitted'),
      label: text(workflowRow.workflow_status || 'not_submitted') === 'approved'
        ? 'אושר סופית'
        : text(workflowRow.workflow_status || '') === 'manager_approved'
          ? 'אושר על ידי המנהל'
          : text(workflowRow.workflow_status || '') === 'submitted'
            ? (submittedByAdmin ? 'אושר ע״י אדמין / בבקרת מנהל' : 'אושר על ידי העובד / בבקרת מנהל')
            : 'פתוח לדיווח'
    };
    const finalApproval = finalByEmployee.get(empId) || null;
    const finalApproveBtn = workflow.status === 'manager_approved' && !finalApproval
      ? `<button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-admin-payroll-final="${escapeHtml(empId)}">אישור סופי</button>`
      : '';
    const lockReleaseBtn = (workflow.status === 'manager_approved'
      || (workflow.status === 'approved' && text(finalApproval?.status) !== 'approved_for_payroll'))
      ? `<button type="button" class="ds-btn ds-btn--sm" data-admin-payroll-release="${escapeHtml(empId)}">שחרור נעילה</button>`
      : '';
    const managerPdfUrl = text(workflowRow.manager_pdf_sharepoint_url);
    const finalPdfPath = text(finalApproval?.pdf_path);
    const openPdfBtn = (managerPdfUrl || finalPdfPath)
      ? `<button type="button" class="ds-btn ds-btn--sm" data-admin-payroll-open-pdf="${escapeHtml(empId)}">צפייה ב-PDF</button>`
      : '';
    return `<tr data-admin-payroll-row="${escapeHtml(empId)}">
      <td><strong>${escapeHtml(text(row.full_name) || empId)}</strong><small>${escapeHtml(empId)}</small></td>
      <td>${escapeHtml(text(row.direct_manager) || '—')}</td>
      <td>${escapeHtml(monthKey)}</td>
      <td>${approvalCell(workflowRow.submitted_by_name, workflowRow.submitted_at, 'טרם אושר עובד')}</td>
      <td>${approvalCell(workflowRow.manager_approved_by_name, workflowRow.manager_approved_at, 'טרם אושר מנהל')}</td>
      <td>${approvalCell(finalApproval?.approved_by_name, finalApproval?.approved_at, 'טרם אושר סופית')}</td>
      <td><span class="manager-workspace-status ${workflow.status === 'approved' ? 'is-ok' : (workflow.status === 'not_submitted' ? 'is-muted' : 'is-pending')}">${escapeHtml(workflow.label)}</span></td>
      <td><div class="manager-workspace-actions">${finalApproveBtn}${openPdfBtn}${lockReleaseBtn}</div></td>
    </tr>`;
  }).join('');

  view.innerHTML = `<section class="manager-workspace-panel manager-workspace-payroll-attendance" dir="rtl">
    <header class="manager-workspace-panel__head">
      <div>
        <h2>בקרת נוכחות אדמין</h2>
        <p>${escapeHtml(context.ym)} · כלל העובדים לפי שיוך צוות למנהל</p>
      </div>
      <button type="button" class="manager-workspace-run-team" data-admin-payroll-refresh>רענון</button>
    </header>
    <p class="manager-workspace-source-note">האישור הסופי הופך את החודש ל״מוכן לביצוע שכר״. שחרור נעילה מבטל אישורים נדרשים עד לאישור מחדש.</p>
    <div class="manager-workspace-table-wrap">
      <table class="manager-workspace-table">
        <thead>
          <tr><th>עובד</th><th>מנהל</th><th>חודש</th><th>אישור עובד</th><th>אישור מנהל</th><th>אישור מנהל סופי</th><th>סטטוס</th><th>פעולות</th></tr>
        </thead>
        <tbody>${rowsHtml || '<tr><td colspan="8">לא נמצאו עובדים.</td></tr>'}</tbody>
      </table>
    </div>
    <p class="manager-workspace-inline-error" data-admin-payroll-status hidden></p>
  </section>`;

  const statusEl = view.querySelector('[data-admin-payroll-status]');
  const setStatus = (message = '', isError = false) => {
    if (!statusEl) return;
    statusEl.hidden = !message;
    statusEl.textContent = message;
    statusEl.style.color = isError ? '#b91c1c' : '#166534';
  };

  view.querySelector('[data-admin-payroll-refresh]')?.addEventListener('click', () => {
    lastContextSignature = '';
    void renderWorkspace(true);
  });

  view.querySelectorAll('[data-admin-payroll-open-pdf]').forEach((button) => {
    button.addEventListener('click', async () => {
      const empId = text(button.dataset.adminPayrollOpenPdf);
      const workflowRow = workflowByEmployee.get(empId) || {};
      const finalApproval = finalByEmployee.get(empId) || null;
      const managerPdfUrl = text(workflowRow.manager_pdf_sharepoint_url);
      if (managerPdfUrl) {
        window.open(managerPdfUrl, '_blank', 'noopener');
        return;
      }
      const finalPdfPath = text(finalApproval?.pdf_path);
      if (!finalPdfPath) return;
      if (finalPdfPath.startsWith('http://') || finalPdfPath.startsWith('https://')) {
        window.open(finalPdfPath, '_blank', 'noopener');
        return;
      }
      try {
        const signed = await api.payrollControlApprovalSignedUrl(finalPdfPath);
        if (signed?.signedUrl) window.open(signed.signedUrl, '_blank', 'noopener');
      } catch (error) {
        setStatus(error?.message || 'פתיחת PDF נכשלה.', true);
      }
    });
  });

  view.querySelectorAll('[data-admin-payroll-final]').forEach((button) => {
    button.addEventListener('click', async () => {
      const empId = text(button.dataset.adminPayrollFinal);
      if (!empId) return;
      button.disabled = true;
      try {
        setStatus('שומר אישור סופי…');
        await api.adminFinalizeAttendanceMonthPayroll({
          employee_id: empId,
          month_key: monthKey,
          final_approved_by_name: text(state?.user?.full_name || state?.user?.name || state?.user?.username)
        });
        setStatus('האישור הסופי נשמר בהצלחה.');
        lastContextSignature = '';
        await renderWorkspace(true);
      } catch (error) {
        setStatus(attendanceBonusErrorMessage(error, error?.message || 'שמירת אישור סופי נכשלה.'), true);
      } finally {
        button.disabled = false;
      }
    });
  });

  view.querySelectorAll('[data-admin-payroll-release]').forEach((button) => {
    button.addEventListener('click', async () => {
      const empId = text(button.dataset.adminPayrollRelease);
      if (!empId) return;
      const reason = window.prompt('סיבת שחרור נעילה (אופציונלי):', '') || '';
      button.disabled = true;
      try {
        setStatus('משחרר נעילה…');
        await api.adminReopenAttendanceMonthForCorrection({
          employee_id: empId,
          month_key: monthKey,
          reason
        });
        setStatus('החודש שוחרר בהצלחה ונפתח לתיקון.');
        lastContextSignature = '';
        await renderWorkspace(true);
      } catch (error) {
        setStatus(error?.message || 'שחרור נעילה נכשל.', true);
      } finally {
        button.disabled = false;
      }
    });
  });
}

async function renderWorkspace(force = false) {
  const boardRoot = validBoardRoot();
  if (!boardRoot) return;
  if (!boardRoot.querySelector('[data-manager-workspace-tabs]')) return;
  applyTabVisibility(boardRoot);

  // Management content is rendered synchronously by manager-board-runtime.js.
  // Do not load or rewrite workspace content on that tab, which prevents the return-trip layout shift.
  if (activeTab === 'management') return;

  const context = contextFromBoard(boardRoot);
  const signature = activeTab === 'payroll-attendance'
    ? `${context.period}|all-teams|${context.ym}|${context.schoolYear}|${activeTab}`
    : `${context.period}|${context.manager}|${context.ym}|${context.schoolYear}|${activeTab}`;
  if (!force && signature === lastContextSignature && boardRoot.dataset.managerWorkspaceReady === 'true') return;
  lastContextSignature = signature;
  boardRoot.dataset.managerWorkspaceReady = 'true';
  const renderToken = ++currentRenderToken;

  const view = boardRoot.querySelector('[data-manager-workspace-view]');
  if (view) view.innerHTML = '<div class="manager-workspace-loading">טוען נתוני צוות…</div>';

  try {
    const roster = activeTab === 'attendance'
      ? await loadAttendanceRosterForMonth(context.manager, context.ym, force)
      : activeTab === 'payroll-attendance'
        ? await loadAttendanceRosterForMonth('', context.ym, force)
        : await loadRoster(context.manager, context.schoolYear, force && activeTab === 'tracking');
    if (renderToken !== currentRenderToken || !boardRoot.isConnected) return;
    if (activeTab === 'attendance') await renderAttendance(boardRoot, context, roster, renderToken);
    else if (activeTab === 'payroll-attendance') await renderPayrollAttendanceAdmin(boardRoot, context, roster, renderToken);
    else renderTracking(boardRoot, context, roster);
  } catch (error) {
    if (renderToken !== currentRenderToken || !boardRoot.isConnected) return;
    if (view) view.innerHTML = `<div class="manager-workspace-error"><strong>לא ניתן לטעון את צוות המנהל</strong><span>${escapeHtml(error?.message || 'אירעה תקלה זמנית.')}</span><button type="button" data-manager-workspace-retry>נסה שוב</button></div>`;
    view?.querySelector('[data-manager-workspace-retry]')?.addEventListener('click', () => {
      rosterCache.delete(`${context.manager}|${context.schoolYear}`);
      attendanceSummaryCache.clear();
      lastContextSignature = '';
      void renderWorkspace(true);
    });
  }
}

function syncWorkspace() {
  if (!state?.user) {
    restoredTabWithUser = false;
    userSelectedTab = false;
  }
  const boardRoot = validBoardRoot();
  if (!boardRoot) {
    lastContextSignature = '';
    return;
  }
  if (!boardRoot.querySelector('[data-manager-workspace-tabs]')) {
    lastContextSignature = '';
    return;
  }
  if (!userSelectedTab && !restoredTabWithUser && state?.user && canUseWorkspace()) {
    restoredTabWithUser = true;
    const restored = restoreTab();
    if (restored !== activeTab) activeTab = restored;
  }
  if (!workspaceTabs().includes(activeTab)) setActiveTab('management');
  if (activeTab === 'attendance') syncAttendanceMonthNav(boardRoot);
  if (resetBoardMonthIfNeeded(boardRoot)) return;
  void renderWorkspace(false);
}

function scheduleSync() {
  window.clearTimeout(observerTimer);
  observerTimer = window.setTimeout(syncWorkspace, 50);
}

function startWorkspaceRuntime() {
  if (observer) return;
  const app = document.getElementById('app');
  if (!app) return;
  window.addEventListener('click', handleWorkspaceClick, true);
  window.addEventListener('focus', syncSharePointReturn);
  document.addEventListener('visibilitychange', syncSharePointReturn);
  observer = new MutationObserver(scheduleSync);
  observer.observe(app, { childList: true, subtree: true });
  window.addEventListener('storage', (event) => {
    if (event.key === MANAGER_WORKSPACE_TAB_KEY || event.key?.startsWith('manager_board_manager:')) scheduleSync();
  });
  document.addEventListener('app:notifications-refresh', () => {
    attendanceSummaryCache.clear();
    const openAttendanceHost = document.querySelector('[data-manager-attendance-host]:not([hidden])');
    if (openAttendanceHost) {
      return;
    }
    lastContextSignature = '';
    scheduleSync();
  });
  scheduleSync();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startWorkspaceRuntime, { once: true });
else startWorkspaceRuntime();
