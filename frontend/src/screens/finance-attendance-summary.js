import * as XLSX from 'xlsx';
import { attendanceMonthLabel, normalizeAttendanceName } from './attendance-control.js';
import {
  buildDailyCanonicalDaySet,
  projectedPayrollKilometers,
  projectedPayrollPublicTransportCost
} from '../attendance-travel-payroll-exclusivity.js';

export const PAYROLL_FINAL_APPROVAL_STATUS = 'approved_for_payroll';

export const FINANCE_HOUR_CATEGORIES = [
  { key: 'course', label: 'קורס' },
  { key: 'training', label: 'הכשרה' },
  { key: 'workshop', label: 'סדנה' },
  { key: 'tour', label: 'סיור' },
  { key: 'operations', label: 'תפעול' },
  { key: 'time_cancel', label: 'ביטול זמן' },
  { key: 'zoom', label: 'זום' },
  // No approved hours may disappear merely because a category is unrecognized.
  { key: 'uncategorized', label: 'לא מסווג – לבדיקה' }
];

export const FINANCE_ATTENDANCE_COLUMNS = [
  'מנהל צוות',
  'שם העובד',
  'סוג העסקה',
  'ימי עבודה',
  ...FINANCE_HOUR_CATEGORIES.map((item) => item.label),
  'סה״כ שעות',
  'סה״כ ק״מ',
  'תחבורה ציבורית (₪)',
  'הוצאות',
  'בונוסים (₪)',
  'קובץ',
  'הערות'
];

export const FINANCE_BONUS_SHEET = 'בונוסים';
export const FINANCE_BONUS_COLUMNS = ['שם העובד', 'מספר עובד', 'סוג בונוס', 'סכום (₪)', 'תאריך המפגש', 'בית ספר', 'קורס', 'קבוצה'];
const FINANCE_BONUS_KIND_LABELS = { mid: 'אמצע קורס', end: 'סיום קורס' };

export const FINANCE_ATTENDANCE_GENERAL_SHEET = 'נוכחות';
export const FINANCE_ATTENDANCE_EMPLOYMENT_SHEETS = ['תעשיידע', 'מעוף', 'MANPOWER', 'עצמאי'];
export const FINANCE_TAASIYEDA_SHEET = 'תעשיידע';
export const FINANCE_MAOF_SHEET = 'מעוף';
export const FINANCE_ATTENDANCE_EXPORT_FULL = 'full';
export const FINANCE_ATTENDANCE_EXPORT_MAOF = 'maof';
export const FINANCE_ATTENDANCE_EXPORT_TAASIYEDA = 'taasiyeda';
export const FINANCE_ATTENDANCE_EXPORT_OPTIONS = [
  { value: FINANCE_ATTENDANCE_EXPORT_FULL, label: 'קובץ מלא' },
  { value: FINANCE_ATTENDANCE_EXPORT_MAOF, label: 'מעוף' },
  { value: FINANCE_ATTENDANCE_EXPORT_TAASIYEDA, label: 'תעשיידע' }
];
export const FINANCE_MAOF_DAILY_COLUMNS = [
  'תאריך',
  'שם מדריך',
  'מספר עובד',
  'רשות',
  'סוג פעילות',
  'שעות פעילות',
  'סה״כ שעות',
  'סה״כ ק״מ ליום',
  'תחבורה ציבורית (₪)',
  'הוצאות (₪)'
];

const txt = (value) => String(value ?? '').trim();

function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const parsed = Number(txt(value).replace(/[₪,\s]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function roundHours(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function emptyHours() {
  return Object.fromEntries(FINANCE_HOUR_CATEGORIES.map((item) => [item.key, 0]));
}

function recordIdOf(value = {}) {
  return txt(value.recordId || value.record_id || value.ID || value.Id || value.id);
}

function normalizeFinanceAttachments(value = [], fallbackNames = '') {
  const raw = Array.isArray(value) ? value : [];
  const normalized = raw.map((item) => ({
    fileName: txt(item?.fileName || item?.file_name || item?.name),
    storagePath: txt(item?.storagePath || item?.storage_path || item?.path)
  })).filter((item) => item.fileName || item.storagePath);
  if (normalized.length) return normalized;
  return txt(fallbackNames).split(',').map((name) => txt(name)).filter(Boolean).map((fileName) => ({
    fileName,
    storagePath: ''
  }));
}

function employeeIdOf(value) {
  return txt(value?.employeeId || value?.employee_id || value?.emp_id || value?.empNum);
}

function lookupText(value) {
  if (value && typeof value === 'object') return txt(value.Value || value.value || value.Label || value.label);
  return txt(value);
}

export function financeHourCategory(value) {
  const raw = txt(value);
  if (!raw) return '';
  const normalized = normalizeAttendanceName(raw);
  if (normalized.includes('ביטולזמן')) return 'time_cancel';
  if (normalized.includes('הכשרה')) return 'training';
  if (normalized.includes('חדרבריחה') || normalized.includes('escaperoom')) return '';
  if (normalized.includes('סדנאותקיץ')) return '';
  if (normalized.includes('אפטרסקול') || normalized.includes('afterschool')) return '';
  if (normalized.includes('סדנה') || normalized === 'workshop' || normalized === 'workshops') return 'workshop';
  if (normalized.includes('סיור') || normalized === 'tour' || normalized === 'tours') return 'tour';
  if (normalized.includes('קורס') || normalized === 'course' || normalized === 'courses') return 'course';
  if (normalized.includes('תפעול')) return 'operations';
  if (normalized === 'זום' || normalized === 'zoom' || normalized === 'online' || normalized === 'מקוון') return 'zoom';
  return '';
}

export function isFinalPayrollApproval(approval = {}) {
  return txt(approval?.status).toLowerCase() === PAYROLL_FINAL_APPROVAL_STATUS;
}

function snapshotRows(approval = {}) {
  const snapshot = approval?.approved_snapshot && typeof approval.approved_snapshot === 'object'
    ? approval.approved_snapshot
    : {};
  if (Array.isArray(snapshot.rows)) return snapshot.rows;
  if (Array.isArray(approval?.rows)) return approval.rows;
  return [];
}

function approvalFileUrl(approval = {}) {
  const path = txt(approval.pdf_path || approval.manager_pdf_sharepoint_url);
  if (/^https?:\/\//i.test(path)) return path;
  return '';
}

function approvalHasFile(approval = {}) {
  return Boolean(approvalFileUrl(approval) || txt(approval.pdf_path) || txt(approval.pdf_file_name));
}

export function buildEmployeeTeamMap(employees = []) {
  const map = new Map();
  for (const employee of employees || []) {
    const id = employeeIdOf(employee) || txt(employee?.id);
    const team = lookupText(employee?.team || employee?.Team);
    if (id && team && !map.has(id)) map.set(id, team);
  }
  return map;
}

function rowTeam(row = {}, approval = {}, teamByEmployee = new Map()) {
  const fromRow = lookupText(row.team || row.Team);
  if (fromRow) return fromRow;
  const fromApproval = lookupText(approval.team || approval.Team);
  if (fromApproval) return fromApproval;
  const employeeId = employeeIdOf(row) || employeeIdOf(approval);
  return txt(teamByEmployee.get(employeeId));
}

function rowDate(row = {}) {
  return txt(row.date || row.attendanceDate || row.AttendanceDate).slice(0, 10);
}

function rowAuthority(row = {}) {
  return lookupText(row.authority || row.municipality || row.Municipality);
}

function rowActivityType(row = {}) {
  return txt(row.activityType || row.ActivityType);
}

function parseTimeMinutes(value) {
  const match = txt(value).match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function formatTimeMinutes(total) {
  const minutes = Math.max(0, Math.round(Number(total) || 0));
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export function mergeFinanceReportedTimeRanges(ranges = []) {
  const parsed = (ranges || [])
    .map((range) => ({
      start: parseTimeMinutes(range?.start || range?.startTime),
      end: parseTimeMinutes(range?.end || range?.endTime)
    }))
    .filter((range) => range.start != null && range.end != null && range.end > range.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const range of parsed) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
      continue;
    }
    merged.push({ ...range });
  }
  return merged.map((range) => ({
    start: formatTimeMinutes(range.start),
    end: formatTimeMinutes(range.end),
    hours: roundHours((range.end - range.start) / 60)
  }));
}

export function formatFinanceReportedHourRanges(ranges = []) {
  return mergeFinanceReportedTimeRanges(ranges)
    .map((range) => `${range.start}–${range.end}`)
    .join(', ');
}

function formatMaofDate(value) {
  const iso = txt(value).slice(0, 10);
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : iso;
}

function approvalEmploymentType(approval = {}, rows = []) {
  return txt(approval?.approved_snapshot?.employmentType || rows[0]?.employmentType);
}

export function buildMaofDailyExcelRows(approvals = []) {
  const groups = new Map();
  const dailyKm = new Map();
  const dailyTransport = new Map();
  const dailyExpenses = new Map();
  for (const approval of approvals || []) {
    if (!isFinalPayrollApproval(approval)) continue;
    const rows = snapshotRows(approval);
    if (financeEmploymentSheetName(approvalEmploymentType(approval, rows)) !== FINANCE_MAOF_SHEET) continue;
    const employeeId = employeeIdOf(approval) || employeeIdOf(approval?.approved_snapshot) || employeeIdOf(rows[0]);
    if (!employeeId) continue;
    const dailyCanonicalDays = buildDailyCanonicalDaySet(rows.map((row) => ({
      employeeId: employeeIdOf(row) || employeeId,
      attendanceDate: rowDate(row),
      generationKind: row.generationKind || row.generation_kind
    })));
    const employeeName = txt(approval.employee_name || approval.approved_snapshot?.employeeName || rows[0]?.employeeName) || employeeId;
    for (const row of rows) {
      const date = rowDate(row);
      if (!date) continue;
      const activityType = rowActivityType(row);
      const authority = rowAuthority(row);
      const groupKey = `${employeeId}|${date}|${authority}|${activityType}`;
      let group = groups.get(groupKey);
      if (!group) {
        group = {
          employeeId,
          employeeName,
          date,
          authority,
          activityType,
          ranges: [],
          extraHours: 0
        };
        groups.set(groupKey, group);
      }
      const startTime = txt(row.startTime || row.StartTime || row.start);
      const endTime = txt(row.endTime || row.EndTime || row.end);
      if (parseTimeMinutes(startTime) != null && parseTimeMinutes(endTime) != null) {
        group.ranges.push({ start: startTime, end: endTime });
      } else {
        group.extraHours = roundHours(group.extraHours + num(row.workHours ?? row.WorkHours));
      }
      const dayKey = `${employeeId}|${date}`;
      const usesPublicTransport = row.publicTransport === true || row.publicTransport === 'true' || row.publicTransport === 1;
      const generationKind = txt(row.generationKind || row.generation_kind);
      const isMixedDaily = generationKind === 'daily_travel_cancellation';
      const projectionRow = {
        employeeId: employeeIdOf(row) || employeeId,
        attendanceDate: date,
        generationKind,
        kilometers: num(row.kilometers ?? row.Kilometers ?? row.km),
        publicTransport: usesPublicTransport,
        publicTransportCost: num(row.publicTransportCost ?? row.PublicTransportCost ?? row.public_transport_cost)
      };
      const projectedKm = (!usesPublicTransport || isMixedDaily)
        ? projectedPayrollKilometers(projectionRow, { dailyCanonicalDays, preserveHistoricalSnapshot: true })
        : 0;
      dailyKm.set(dayKey, roundHours((dailyKm.get(dayKey) || 0) + projectedKm));
      dailyTransport.set(dayKey, roundHours((dailyTransport.get(dayKey) || 0)
        + projectedPayrollPublicTransportCost(projectionRow, { dailyCanonicalDays, preserveHistoricalSnapshot: true })));
      dailyExpenses.set(dayKey, roundHours((dailyExpenses.get(dayKey) || 0)
        + num(row.expenses ?? row.totalExpenses ?? row.TotalExpenses)));
    }
  }

  const entries = [...groups.values()].map((group) => {
    const merged = mergeFinanceReportedTimeRanges(group.ranges);
    const rangeHours = merged.reduce((sum, range) => sum + range.hours, 0);
    return {
      date: group.date,
      displayDate: formatMaofDate(group.date),
      employeeName: group.employeeName,
      employeeId: group.employeeId,
      authority: group.authority,
      activityType: group.activityType,
      hourRanges: formatFinanceReportedHourRanges(group.ranges),
      totalHours: roundHours(rangeHours + group.extraHours),
      firstStart: merged[0]?.start || '',
      dayKey: `${group.employeeId}|${group.date}`
    };
  }).sort((a, b) => (
    a.date.localeCompare(b.date)
    || a.employeeName.localeCompare(b.employeeName, 'he')
    || a.employeeId.localeCompare(b.employeeId, 'he')
    || a.firstStart.localeCompare(b.firstStart)
    || a.authority.localeCompare(b.authority, 'he')
    || a.activityType.localeCompare(b.activityType, 'he')
  ));

  const seenDay = new Set();
  return entries.map((entry) => {
    const showKm = !seenDay.has(entry.dayKey);
    if (showKm) seenDay.add(entry.dayKey);
    return {
      'תאריך': entry.displayDate,
      'שם מדריך': entry.employeeName,
      'מספר עובד': entry.employeeId,
      'רשות': entry.authority,
      'סוג פעילות': entry.activityType,
      'שעות פעילות': entry.hourRanges,
      'סה״כ שעות': entry.totalHours,
      'סה״כ ק״מ ליום': showKm ? (dailyKm.get(entry.dayKey) || 0) : '',
      'תחבורה ציבורית (₪)': showKm ? (dailyTransport.get(entry.dayKey) || 0) : '',
      'הוצאות (₪)': showKm ? (dailyExpenses.get(entry.dayKey) || 0) : ''
    };
  });
}

export function unmappedFinanceActivityTypes(approvals = []) {
  const found = new Set();
  for (const approval of approvals || []) {
    if (!isFinalPayrollApproval(approval)) continue;
    for (const row of snapshotRows(approval)) {
      const type = txt(row.activityType || row.ActivityType);
      if (type && !financeHourCategory(type)) found.add(type);
    }
  }
  return [...found].sort((a, b) => a.localeCompare(b, 'he'));
}

function bonusTotalsByEmployee(bonuses = []) {
  const totals = new Map();
  for (const bonus of bonuses || []) {
    const id = employeeIdOf(bonus);
    if (id) totals.set(id, roundHours((totals.get(id) || 0) + num(bonus.amount)));
  }
  return totals;
}

export function summarizeFinanceAttendance(approvals = [], { employees = [], employeeSearch = '', attendanceRecords = [], bonuses = [] } = {}) {
  const teamByEmployee = buildEmployeeTeamMap(employees);
  const bonusByEmployee = bonusTotalsByEmployee(bonuses);
  const liveRecordById = new Map((attendanceRecords || [])
    .map((row) => [recordIdOf(row), row])
    .filter(([id]) => id));
  const byEmployee = new Map();
  for (const approval of approvals || []) {
    if (!isFinalPayrollApproval(approval)) continue;
    const rows = snapshotRows(approval);
    const employeeId = employeeIdOf(approval) || employeeIdOf(approval?.approved_snapshot) || employeeIdOf(rows[0]);
    if (!employeeId) continue;
    let entry = byEmployee.get(employeeId);
    if (!entry) {
      entry = {
        employeeId,
        employeeName: txt(approval.employee_name || approval.approved_snapshot?.employeeName || rows[0]?.employeeName),
        employmentType: txt(approval.approved_snapshot?.employmentType || rows[0]?.employmentType),
        team: '',
        workDates: new Set(),
        hours: emptyHours(),
        kilometers: 0,
        expenses: 0,
        publicTransportCost: 0,
        totalHours: 0,
        expenseItems: [],
        notes: [],
        fileUrl: '',
        fileName: '',
        hasFile: false,
        unmappedTypes: []
      };
      byEmployee.set(employeeId, entry);
    }
    if (!entry.employeeName) entry.employeeName = txt(approval.employee_name || approval.approved_snapshot?.employeeName);
    if (!entry.employmentType) entry.employmentType = txt(approval.approved_snapshot?.employmentType || rows[0]?.employmentType);
    if (approvalHasFile(approval) && !entry.hasFile) {
      entry.hasFile = true;
      entry.fileUrl = approvalFileUrl(approval);
      entry.fileName = txt(approval.pdf_file_name) || 'קובץ';
    }
    const dailyCanonicalDays = buildDailyCanonicalDaySet(rows.map((row) => ({
      employeeId: employeeIdOf(row) || employeeId,
      attendanceDate: rowDate(row),
      generationKind: row.generationKind || row.generation_kind
    })));
    for (const row of rows) {
      const date = rowDate(row);
      if (date) entry.workDates.add(date);
      const category = financeHourCategory(row.activityType || row.ActivityType);
      const hours = num(row.workHours ?? row.WorkHours);
      entry.hours[category || 'uncategorized'] = roundHours(entry.hours[category || 'uncategorized'] + hours);
      entry.totalHours = roundHours(entry.totalHours + hours);
      if (!category) entry.unmappedTypes.push(txt(row.activityType || row.ActivityType) || 'ללא סוג פעילות');
      const usesPublicTransport = row.publicTransport === true || row.publicTransport === 'true' || row.publicTransport === 1;
      const generationKind = txt(row.generationKind || row.generation_kind);
      const isMixedDaily = generationKind === 'daily_travel_cancellation';
      const projectionRow = {
        employeeId: employeeIdOf(row) || employeeId,
        attendanceDate: date,
        generationKind,
        kilometers: num(row.kilometers ?? row.Kilometers ?? row.km),
        publicTransport: usesPublicTransport,
        publicTransportCost: num(row.publicTransportCost ?? row.PublicTransportCost ?? row.public_transport_cost)
      };
      if (!usesPublicTransport || isMixedDaily) {
        entry.kilometers = roundHours(entry.kilometers + projectedPayrollKilometers(projectionRow, { dailyCanonicalDays, preserveHistoricalSnapshot: true }));
      }
      const expenseAmount = num(row.expenses ?? row.totalExpenses ?? row.TotalExpenses);
      entry.expenses = roundHours(entry.expenses + expenseAmount);
      const projectedPt = projectedPayrollPublicTransportCost(projectionRow, { dailyCanonicalDays, preserveHistoricalSnapshot: true });
      if (projectedPt > 0) {
        entry.publicTransportCost = roundHours(entry.publicTransportCost + projectedPt);
      }
      if (expenseAmount > 0) {
        const recordId = recordIdOf(row);
        const liveRow = liveRecordById.get(recordId) || {};
        const snapshotAttachments = normalizeFinanceAttachments(row.attachments, row.attachmentsNames || row.AttachmentsNames);
        const attachments = snapshotAttachments.some((item) => item.storagePath)
          ? snapshotAttachments
          : normalizeFinanceAttachments(liveRow.attachments, row.attachmentsNames || row.AttachmentsNames || liveRow.attachmentsNames);
        entry.expenseItems.push({
          recordId,
          date,
          amount: roundHours(expenseAmount),
          details: txt(row.expenseDetails || row.expensesDetails || row.ExpensesDetails),
          attachments
        });
      }
      const note = txt(row.notes || row.Notes);
      if (note && !entry.notes.includes(note)) entry.notes.push(note);
      if (!entry.employmentType) entry.employmentType = txt(row.employmentType);
      if (!entry.team) entry.team = rowTeam(row, approval, teamByEmployee);
    }
    if (!entry.team) entry.team = rowTeam({}, approval, teamByEmployee);
  }

  const search = normalizeAttendanceName(employeeSearch);
  const summaries = [...byEmployee.values()]
    .map((entry) => ({
      employeeId: entry.employeeId,
      employeeName: entry.employeeName || entry.employeeId,
      employmentType: entry.employmentType,
      team: entry.team,
      workDays: entry.workDates.size,
      hours: entry.hours,
      kilometers: roundHours(entry.kilometers),
      totalHours: roundHours(entry.totalHours),
      publicTransportCost: roundHours(entry.publicTransportCost),
      expenses: roundHours(entry.expenses),
      bonuses: bonusByEmployee.get(entry.employeeId) || 0,
      totalReimbursements: roundHours(entry.publicTransportCost + entry.expenses),
      expenseItems: entry.expenseItems,
      notes: entry.notes.join(' · '),
      fileUrl: entry.fileUrl,
      fileName: entry.fileName,
      hasFile: entry.hasFile,
      unmappedTypes: [...new Set(entry.unmappedTypes)]
    }))
    .filter((entry) => !search || normalizeAttendanceName(entry.employeeName).includes(search) || normalizeAttendanceName(entry.employeeId).includes(search))
    .sort((a, b) => a.employeeName.localeCompare(b.employeeName, 'he') || a.employeeId.localeCompare(b.employeeId, 'he'));

  return {
    rows: summaries,
    unmappedActivityTypes: unmappedFinanceActivityTypes(approvals)
  };
}

export function financeAttendanceDisplayRow(entry = {}) {
  const hours = entry.hours || emptyHours();
  return {
    'מנהל צוות': entry.team || '',
    'שם העובד': entry.employeeName || '',
    'סוג העסקה': entry.employmentType || '',
    'ימי עבודה': entry.workDays || 0,
    קורס: hours.course || 0,
    הכשרה: hours.training || 0,
    סדנה: hours.workshop || 0,
    סיור: hours.tour || 0,
    תפעול: hours.operations || 0,
    'ביטול זמן': hours.time_cancel || 0,
    'זום': hours.zoom || 0,
    'לא מסווג – לבדיקה': hours.uncategorized || 0,
    'סה״כ שעות': entry.totalHours || 0,
    'סה״כ ק״מ': entry.kilometers || 0,
    'תחבורה ציבורית (₪)': entry.publicTransportCost || 0,
    הוצאות: entry.expenses || 0,
    'בונוסים (₪)': entry.bonuses || 0,
    קובץ: entry.hasFile ? (entry.fileUrl || entry.fileName || 'קובץ') : '',
    הערות: entry.notes || ''
  };
}

export function buildFinanceAttendanceExcelRows(entries = []) {
  return (entries || []).map(financeAttendanceDisplayRow);
}

export function normalizeFinanceEmploymentType(value) {
  return String(value ?? '').trim().replace(/\s+/g, '').toLowerCase();
}

export function financeEmploymentSheetName(employmentType) {
  const key = normalizeFinanceEmploymentType(employmentType);
  return FINANCE_ATTENDANCE_EMPLOYMENT_SHEETS.find((label) => normalizeFinanceEmploymentType(label) === key) || '';
}

export function normalizeFinanceAttendanceExportType(value) {
  const key = String(value ?? '').trim().toLowerCase();
  if (key === FINANCE_ATTENDANCE_EXPORT_MAOF) return FINANCE_ATTENDANCE_EXPORT_MAOF;
  if (key === FINANCE_ATTENDANCE_EXPORT_TAASIYEDA) return FINANCE_ATTENDANCE_EXPORT_TAASIYEDA;
  return FINANCE_ATTENDANCE_EXPORT_FULL;
}

function filterEntriesForExportType(entries = [], exportType = FINANCE_ATTENDANCE_EXPORT_FULL) {
  const type = normalizeFinanceAttendanceExportType(exportType);
  if (type === FINANCE_ATTENDANCE_EXPORT_MAOF) {
    return (entries || []).filter((entry) => financeEmploymentSheetName(entry?.employmentType) === FINANCE_MAOF_SHEET);
  }
  if (type === FINANCE_ATTENDANCE_EXPORT_TAASIYEDA) {
    return (entries || []).filter((entry) => financeEmploymentSheetName(entry?.employmentType) === FINANCE_TAASIYEDA_SHEET);
  }
  return entries || [];
}

function filterApprovalsForExportType(approvals = [], exportType = FINANCE_ATTENDANCE_EXPORT_FULL) {
  const type = normalizeFinanceAttendanceExportType(exportType);
  if (type === FINANCE_ATTENDANCE_EXPORT_FULL) return approvals || [];
  return (approvals || []).filter((approval) => {
    const rows = snapshotRows(approval);
    const employmentType = approvalEmploymentType(approval, rows);
    if (type === FINANCE_ATTENDANCE_EXPORT_MAOF) return financeEmploymentSheetName(employmentType) === FINANCE_MAOF_SHEET;
    if (type === FINANCE_ATTENDANCE_EXPORT_TAASIYEDA) return financeEmploymentSheetName(employmentType) === FINANCE_TAASIYEDA_SHEET;
    return true;
  });
}

function setExcelDurationCell(sheet, rowIndex, columnIndex, decimalHours) {
  const hours = num(decimalHours);
  const ref = XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex });
  if (!(hours > 0)) {
    delete sheet[ref];
    return;
  }
  const cell = sheet[ref] || {};
  cell.t = 'n';
  cell.v = hours / 24;
  cell.z = '[h]:mm';
  sheet[ref] = cell;
}

function applyFinanceAttendanceDurationFormats(sheet, entries = []) {
  (entries || []).forEach((entry, index) => {
    for (const item of FINANCE_HOUR_CATEGORIES) {
      const columnIndex = FINANCE_ATTENDANCE_COLUMNS.indexOf(item.label);
      if (columnIndex < 0) continue;
      setExcelDurationCell(sheet, index + 1, columnIndex, entry?.hours?.[item.key]);
    }
    setExcelDurationCell(sheet, index + 1, FINANCE_ATTENDANCE_COLUMNS.indexOf('סה״כ שעות'), entry?.totalHours);
  });
}

function applyMaofDurationFormats(sheet, rows = []) {
  const columnIndex = FINANCE_MAOF_DAILY_COLUMNS.indexOf('סה״כ שעות');
  if (columnIndex < 0) return;
  (rows || []).forEach((row, index) => {
    setExcelDurationCell(sheet, index + 1, columnIndex, row?.['סה״כ שעות']);
  });
}

function appendFinanceAttendanceSheet(workbook, sheetName, entries = []) {
  const rows = buildFinanceAttendanceExcelRows(entries);
  const sheetRows = [
    FINANCE_ATTENDANCE_COLUMNS,
    ...rows.map((row) => FINANCE_ATTENDANCE_COLUMNS.map((header) => row[header] ?? ''))
  ];
  const sheet = XLSX.utils.aoa_to_sheet(sheetRows);
  applyFinanceAttendanceDurationFormats(sheet, entries);
  const fileCol = FINANCE_ATTENDANCE_COLUMNS.indexOf('קובץ');
  (entries || []).forEach((entry, index) => {
    if (!entry?.hasFile || !entry.fileUrl || fileCol < 0) return;
    const cellRef = XLSX.utils.encode_cell({ r: index + 1, c: fileCol });
    const cell = sheet[cellRef] || { t: 's', v: 'קובץ' };
    cell.l = { Target: entry.fileUrl };
    cell.v = 'קובץ';
    sheet[cellRef] = cell;
  });
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
}

function appendMaofDailySheet(workbook, approvals = []) {
  const rows = buildMaofDailyExcelRows(approvals);
  const sheetRows = [
    FINANCE_MAOF_DAILY_COLUMNS,
    ...rows.map((row) => FINANCE_MAOF_DAILY_COLUMNS.map((header) => row[header] ?? ''))
  ];
  const sheet = XLSX.utils.aoa_to_sheet(sheetRows);
  applyMaofDurationFormats(sheet, rows);
  XLSX.utils.book_append_sheet(workbook, sheet, FINANCE_MAOF_SHEET);
}

export function buildFinanceBonusExcelRows(bonuses = [], employeeIds = null) {
  return (bonuses || [])
    .filter((bonus) => !employeeIds || employeeIds.has(employeeIdOf(bonus)))
    .map((bonus) => ({
      'שם העובד': txt(bonus.employee_name),
      'מספר עובד': employeeIdOf(bonus),
      'סוג בונוס': FINANCE_BONUS_KIND_LABELS[txt(bonus.bonus_kind)] || txt(bonus.bonus_kind),
      'סכום (₪)': roundHours(num(bonus.amount)),
      'תאריך המפגש': formatMaofDate(bonus.meeting_date),
      'בית ספר': txt(bonus.school_name),
      'קורס': txt(bonus.course_name),
      'קבוצה': txt(bonus.class_group)
    }));
}

function appendBonusSheet(workbook, bonuses = [], employeeIds = null) {
  const rows = buildFinanceBonusExcelRows(bonuses, employeeIds);
  if (!rows.length) return;
  const sheet = XLSX.utils.aoa_to_sheet([
    FINANCE_BONUS_COLUMNS,
    ...rows.map((row) => FINANCE_BONUS_COLUMNS.map((header) => row[header] ?? ''))
  ]);
  XLSX.utils.book_append_sheet(workbook, sheet, FINANCE_BONUS_SHEET);
}

/**
 * Immutable-approval reconciliation. Export must not silently discard hours or
 * employee-funded transit. It never updates approved payroll records.
 */
export function auditFinanceAttendanceReconciliation(entries = [], approvals = [], exportType = FINANCE_ATTENDANCE_EXPORT_FULL) {
  const type = normalizeFinanceAttendanceExportType(exportType);
  const expectedByEmployee = new Map();
  for (const approval of filterApprovalsForExportType(approvals, type)) {
    if (!isFinalPayrollApproval(approval)) continue;
    const rows = snapshotRows(approval);
    const id = employeeIdOf(approval) || employeeIdOf(approval.approved_snapshot) || employeeIdOf(rows[0]);
    if (!id) continue;
    const expected = expectedByEmployee.get(id) || { hours: 0, transport: 0, expenses: 0 };
    for (const row of rows) {
      expected.hours += num(row.workHours ?? row.WorkHours);
      expected.expenses += num(row.expenses ?? row.totalExpenses ?? row.TotalExpenses);
      if (row.publicTransport === true || row.publicTransport === 'true' || row.publicTransport === 1) {
        expected.transport += num(row.publicTransportCost ?? row.PublicTransportCost ?? row.public_transport_cost);
      }
    }
    expectedByEmployee.set(id, expected);
  }
  if (!expectedByEmployee.size) return [];

  const actualByEmployee = new Map();
  if (type === FINANCE_ATTENDANCE_EXPORT_MAOF) {
    for (const row of buildMaofDailyExcelRows(approvals)) {
      const id = txt(row['מספר עובד']);
      const actual = actualByEmployee.get(id) || { transport: 0, expenses: 0 };
      actual.transport += num(row['תחבורה ציבורית (₪)']);
      actual.expenses += num(row['הוצאות (₪)']);
      actualByEmployee.set(id, actual);
    }
  } else {
    for (const row of filterEntriesForExportType(entries, type)) {
      actualByEmployee.set(employeeIdOf(row), {
        hours: num(row.totalHours),
        categorizedHours: roundHours(Object.values(row.hours || {}).reduce((sum, h) => sum + num(h), 0)),
        transport: num(row.publicTransportCost),
        expenses: num(row.expenses)
      });
    }
  }

  const mismatches = [];
  for (const [id, expected] of expectedByEmployee) {
    const actual = actualByEmployee.get(id);
    if (!actual) { mismatches.push(id + ': לא נמצא בסיכום השכר'); continue; }
    const moneyMismatch = Math.abs(roundHours(expected.transport) - roundHours(actual.transport)) > 0.01
      || Math.abs(roundHours(expected.expenses) - roundHours(actual.expenses)) > 0.01;
    const hourMismatch = type !== FINANCE_ATTENDANCE_EXPORT_MAOF
      && (Math.abs(roundHours(expected.hours) - roundHours(actual.hours)) > 0.02
        || Math.abs(roundHours(expected.hours) - roundHours(actual.categorizedHours)) > 0.02);
    if (moneyMismatch || hourMismatch) mismatches.push(id + ': אי התאמה בשעות או בהחזרים');
  }
  return mismatches;
}

export function buildFinanceAttendanceWorkbook(entries = [], { approvals = [], exportType = FINANCE_ATTENDANCE_EXPORT_FULL, bonuses = [] } = {}) {
  const type = normalizeFinanceAttendanceExportType(exportType);
  const inconsistencies = auditFinanceAttendanceReconciliation(entries, approvals, type);
  const entryIds = new Set((entries || []).map(employeeIdOf));
  const orphanBonusIds = [...bonusTotalsByEmployee(bonuses).keys()].filter((id) => !entryIds.has(id));
  if (orphanBonusIds.length) inconsistencies.push(...orphanBonusIds.map((id) => id + ': בונוס ללא דיווח מאושר'));
  if (inconsistencies.length) {
    throw new Error('ייצוא שכר נחסם: הנתונים אינם תואמים לרשומות המאושרות. ' + inconsistencies.join(' · '));
  }
  const workbook = buildFinanceAttendanceSheets(entries, approvals, type);
  const exportedIds = type === FINANCE_ATTENDANCE_EXPORT_FULL ? null
    : type === FINANCE_ATTENDANCE_EXPORT_MAOF
      ? new Set(filterApprovalsForExportType(approvals, type).map((approval) => employeeIdOf(approval)))
      : new Set(filterEntriesForExportType(entries, type).map(employeeIdOf));
  appendBonusSheet(workbook, bonuses, exportedIds);
  return workbook;
}

function buildFinanceAttendanceSheets(entries, approvals, type) {
  if (type === FINANCE_ATTENDANCE_EXPORT_FULL) {
    const workbook = XLSX.utils.book_new();
    appendFinanceAttendanceSheet(workbook, FINANCE_ATTENDANCE_GENERAL_SHEET, entries);
    for (const sheetName of FINANCE_ATTENDANCE_EMPLOYMENT_SHEETS) {
      if (sheetName === FINANCE_MAOF_SHEET) {
        appendMaofDailySheet(workbook, approvals);
        continue;
      }
      const typed = (entries || []).filter((entry) => financeEmploymentSheetName(entry?.employmentType) === sheetName);
      appendFinanceAttendanceSheet(workbook, sheetName, typed);
    }
    return workbook;
  }
  if (type === FINANCE_ATTENDANCE_EXPORT_MAOF) {
    const workbook = XLSX.utils.book_new();
    appendMaofDailySheet(workbook, filterApprovalsForExportType(approvals, type));
    return workbook;
  }
  const workbook = XLSX.utils.book_new();
  appendFinanceAttendanceSheet(
    workbook,
    FINANCE_TAASIYEDA_SHEET,
    filterEntriesForExportType(entries, type)
  );
  return workbook;
}

export function financeAttendanceExportFilename(monthKey, exportType = FINANCE_ATTENDANCE_EXPORT_FULL) {
  const label = attendanceMonthLabel(monthKey) || txt(monthKey) || 'חודש';
  const type = normalizeFinanceAttendanceExportType(exportType);
  const suffix = type === FINANCE_ATTENDANCE_EXPORT_MAOF
    ? 'מעוף'
    : type === FINANCE_ATTENDANCE_EXPORT_TAASIYEDA
      ? 'תעשיידע'
      : 'מלא';
  return `דיווח_נוכחות_${suffix}_${label.replace(/\s+/g, '_')}.xlsx`;
}

export function downloadFinanceAttendanceExcel(entries = [], monthKey = '', options = {}) {
  const exportType = normalizeFinanceAttendanceExportType(options.exportType);
  XLSX.writeFile(
    buildFinanceAttendanceWorkbook(entries, { ...options, exportType }),
    financeAttendanceExportFilename(monthKey, exportType),
    { compression: true }
  );
}

export function currentFinanceMonthKey(now = new Date()) {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}
