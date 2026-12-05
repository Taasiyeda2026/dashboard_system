/**
 * new-report-screen.js — Add a new attendance record
 *
 * Flow: date → activity type → activity name (filtered by canonical DB type).
 * Courses use date-specific dashboard choices; other assignments load once.
 */

import { createUnsavedChangesGuard } from '../services/unsaved-changes.js';
import { confirmSystemMessage, showSystemMessage } from '../components/system-dialog.js';
import { createIcon } from '../components/icon.js';
import { reportedKilometers } from '../services/reported-kilometers.js';
import { createInputField, createSelectField } from '../components/field.js';
import { createSearchableSelect } from '../components/searchable-select.js';
import { createCompactSelect } from '../components/compact-select.js';
import { createBoundedMonthPicker } from '../components/bounded-month-picker.js';
import { createTimePicker } from '../components/time-picker.js';
import { createDailyTravelTab } from './daily-travel-tab.js';
import { createExpensesTab } from './expenses-tab.js';
import { listInstructorDisplayMonths,readHistoricalAttendance,monthLabel,monthStatusLabel } from '../services/historical-display.service.js';
import {
  getInstructorActivities,
  getTrainingScheduleForDate,
  getMeetingNoForActivityOnDate,
  getSchoolOptions,
  calcHours,
  attendanceTimesFromActivity,
  getAllAuthoritySchoolList,
  deriveAuthoritySchoolListFromActivities,
  instructorActivitySelectOptions,
  searchCanonicalActivities,
  activityMatchesReportType,
  activitySearchHaystack,
  HEBREW_ACTIVITY_TYPES,
  ONLINE_REPORT_TYPE,
  TRAINING_REPORT_TYPE,
  OPERATIONS_REPORT_TYPE,
  NO_ACTIVITY_NAME_REPORT_TYPES,
  OPEN_FIELD_REPORT_TYPES,
} from '../services/activities.service.js';
import {
  createRecord,
  updateRecord,
  getMonthRecords,
  getMonthApproval,
  createAttachmentRecord,
  getOperationOptions,
  reconcileTravelCompensation,
  getBaseTrainingRoutePreview,
} from '../services/attendance.service.js';
import {
  canReportInlineCancellation,
  formatCancellationDuration,
  parseCancellationDuration,
  cancellationMinutesForSave,
} from '../services/cancellation-segments.js';
import { canEditMonth, editBlockReason, getMonthKey, latestReportDate } from '../services/month-gate.service.js';
import { uploadAttachment } from '../services/storage.service.js';
import { attendanceDateWarning } from '../services/activity-date-warning.js';
import { formatTravelMinutes } from '../components/report-summary-row.js';
import { scheduledTrainingReportFields } from '../services/training-schedule.helpers.js';
import { isZoomLocationReport } from '../services/attendance-location-policy.js';
import {
  createDashboardCourseChoiceState,
  loadDashboardCourseRows,
  resolveDashboardCourseChoice,
} from '../course-dashboard-choice-runtime.js';
import {
  attendanceOccurrenceKey,
  dashboardCourseChoiceKey,
  parseDashboardCourseOptionValue,
} from '../services/activities-report.helpers.js';

const TIME_MINUTE_STEP = 5;
const DAILY_TRAVEL_START_DATE = '2026-11-01';
const COURSE_REPORT_TYPE = 'קורס';
const WORKSHOP_REPORT_TYPE = 'סדנה';
const AUTO_TIME_REPORT_TYPES = new Set([COURSE_REPORT_TYPE, WORKSHOP_REPORT_TYPE]);
const BASE_TRAINING_OPTION_VALUE = '__attendance_base_training__';
const BASE_TRAINING_ALLOWED_DATES = new Set(['2026-09-15', '2026-09-16', '2026-09-17']);
const BASE_TRAINING_ACTIVITY = Object.freeze({
  row_id: BASE_TRAINING_OPTION_VALUE,
  activity_name: 'הכשרת בסיס',
  program_name: null,
  authority_id: null,
  authority_name: 'יקום',
  single_school_id: null,
  single_school_name: 'Greenwork',
  single_semel_mosad: null,
  school_link_status: 'single_school',
  linked_schools_json: [],
  __attendanceSynthetic: 'base_training',
});
const ALL_CANONICAL_REPORT_TYPES = new Set(['ביטול זמן', TRAINING_REPORT_TYPE, ONLINE_REPORT_TYPE]);

function localIsoDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function activityRowId(activity) {
  return String(activity?.RowID || activity?.row_id || activity?.id || '').trim();
}

function selectedActivityName(activity, fallback = '') {
  return String(activity?.activity_name || activity?.program_name || fallback || '').trim();
}

function nextMinuteStepTime(startTime) {
  const match = String(startTime || '').match(/^(\d{2}):(\d{2})$/);
  if (!match) return '';
  const total = parseInt(match[1], 10) * 60 + parseInt(match[2], 10) + TIME_MINUTE_STEP;
  if (total >= 24 * 60) return '23:59';
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function makeFormSection(title, variant, bodyClass, fields) {
  const section = document.createElement('section');
  section.className = `av2-form-section av2-form-section--${variant}`;
  const heading = document.createElement('h2');
  heading.className = 'av2-form-section__title';
  heading.textContent = title;
  const body = document.createElement('div');
  body.className = `av2-form-section__body ${bodyClass || ''}`.trim();
  for (const field of fields) body.append(field);
  section.append(heading, body);
  return section;
}

export function renderNewReportScreen(container, {
  instructor = {},
  defaultDate = localIsoDate(),
  initialTab = 'attendance',
  prefillRecord = null,
  onBack,
  onOpenMyReports,
  onSaved,
} = {}) {
  container.innerHTML = '';

  const wrap = document.createElement('section');
  wrap.className = 'av2-report';

  const inner = document.createElement('div');
  inner.className = 'av2-container av2-report__inner';

  const header = document.createElement('div');
  header.className = 'av2-report__header';
  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'av2-btn av2-btn--icon';
  backBtn.setAttribute('aria-label', 'חזרה');
  backBtn.append(createIcon('chevron-right'));
  backBtn.addEventListener('click', () => onBack?.());
  const title = document.createElement('h1');
  title.className = 'av2-report__title';
  title.textContent = 'דיווחי נוכחות, נסיעות והוצאות';
  title.classList.add('av2-report__title--sr-only');
  header.append(backBtn, title);

  const lockBanner = document.createElement('div');
  lockBanner.className = 'av2-report__lock-banner';
  lockBanner.hidden = true;

  const successBanner = document.createElement('div');
  successBanner.className = 'av2-report__success';
  successBanner.hidden = true;

  const formArea = document.createElement('div');
  formArea.className = 'av2-report__form-area';

  // Success banner stays near Save inside the attendance form, not above the tabs.
  inner.append(header, lockBanner, formArea);
  wrap.append(inner);
  container.append(wrap);

  // Rebuilt forms rebind this so success CTA / shortcuts always hit the live tab API.
  let openTravelForDate = null;

  let selectedActivity = null;
  const dashboardCourses = createDashboardCourseChoiceState();
  let courseLoadToken = 0;
  let reportDateToken = 0;
  let coursePrefill = null;
  let instructorActivities = [];
  /** @type {Map<string, object>} */
  const extendedActivityByRowId = new Map();
  /** @type {object[]} */
  let monthAttendanceRecords = [];
  let monthAttendanceRecordsReliable = false;
  let assignmentAuthoritySchoolData = [];
  let allAuthoritySchoolData = [];
  let pendingFiles = [];
  let formLocked = false;
  let previousReportType = '';
  let canonicalLoadToken = 0;
  let activityTimesAutoFilled = false;

  let schoolId = null;
  let schoolName = '';
  let semelMosad = null;
  let manualAuthId = null;
  let manualAuthName = '';
  let manualSchoolId = null;
  let manualSchoolName = '';

  let authSel = null;
  let schoolSel = null;
  let schoolMount = null;
  let schoolControl = null;
  let typeField = null;
  let activityNameSel = null;
  let activityNameWrap = null;
  let trainingDescField = null;
  let trainingDescWrap = null;
  let meetingField = null;
  let meetingWrap = null;
  let dateField = null;
  let startPicker = null;
  let endPicker = null;
  let saveBtn = null;
  let errorEl = null;
  let dateWarningEl = null;
  let dashboardMismatchEl = null;
  let hoursVal = null;
  let kmField = null;
  let publicTransportInput = null;
  let publicTransportCostField = null;
  let publicTransportCostWrap = null;
  let expField = null;
  let expDetailField = null;
  let notesField = null;
  let attachmentUi = null;
  let operationOptions = [];
  let baseTrainingRouteRow = null;
  let baseTrainingRouteToken = 0;
  let operationChoiceField = null;
  let teamModeField = null;
  let teamLocationField = null;
  let trainingModeField = null;
  let trainingLocationField = null;
  let publicTransportToggleEl = null;
  let cancellationToggle = null;
  let cancellationFields = null;
  let cancellationBeforeField = null;
  let cancellationAfterField = null;
  let scheduledTrainingIds = new Set();

  function getReportDate() {
    return dateField?.input?.value || defaultDate;
  }

  function getReportType() {
    return typeField?.input?.value || '';
  }

  function syncDateWarning() {
    if (!dateWarningEl) return '';
    const warning = attendanceDateWarning(selectedActivity, getReportDate());
    dateWarningEl.textContent = warning;
    dateWarningEl.hidden = !warning;
    return warning;
  }

  function isOnlineReportType(reportType = getReportType()) {
    return reportType === ONLINE_REPORT_TYPE;
  }

  function isOnlineTraining() {
    return getReportType() === TRAINING_REPORT_TYPE
      && (selectedActivity?.is_online === true || trainingModeField?.input?.value === 'online');
  }

  function isScheduledTraining(activity = selectedActivity) {
    return activity?.__attendanceTrainingSchedule === true;
  }

  function isOnlineActivity() {
    return isZoomLocationReport({
      activityType: getReportType(),
      trainingMode: isOnlineTraining() ? 'online' : trainingModeField?.input?.value,
      operationMeetingMode: operationSnapshot() === 'צוות' ? teamModeField?.input?.value : '',
      operationName: getReportType() === OPERATIONS_REPORT_TYPE ? operationSnapshot() : '',
    });
  }

  function isNoActivityNameType(reportType = getReportType()) {
    return NO_ACTIVITY_NAME_REPORT_TYPES.includes(reportType);
  }

  function isOpenFieldType(reportType = getReportType()) {
    return OPEN_FIELD_REPORT_TYPES.includes(reportType);
  }

  function requiresActivityName(reportType = getReportType()) {
    return reportType && !isNoActivityNameType(reportType) && !isOpenFieldType(reportType);
  }

  function isBaseTrainingDate(dateStr = getReportDate()) {
    return BASE_TRAINING_ALLOWED_DATES.has(String(dateStr || '').trim());
  }

  function findActivityByRowId(rowId) {
    const id = String(rowId || '').trim();
    if (!id) return null;
    if (id === BASE_TRAINING_OPTION_VALUE) return isBaseTrainingDate() ? BASE_TRAINING_ACTIVITY : null;
    const activity = instructorActivities.find((item) => activityRowId(item) === id)
      || extendedActivityByRowId.get(id)
      || null;
    return isBaseTrainingActivity(activity) && !isBaseTrainingDate() ? null : activity;
  }

  function rememberExtendedActivity(activity) {
    const id = activityRowId(activity);
    if (id && id !== BASE_TRAINING_OPTION_VALUE) extendedActivityByRowId.set(id, activity);
  }

  function isBaseTrainingActivity(activity) {
    return activity?.__attendanceSynthetic === 'base_training'
      || activityRowId(activity) === BASE_TRAINING_OPTION_VALUE
      || selectedActivityName(activity) === BASE_TRAINING_ACTIVITY.activity_name;
  }

  async function syncBaseTrainingRoutePreview(activity) {
    if (!baseTrainingRouteRow) return;
    const token = ++baseTrainingRouteToken;
    if (!isBaseTrainingActivity(activity)) {
      baseTrainingRouteRow.hidden = true;
      baseTrainingRouteRow.replaceChildren();
      return;
    }

    baseTrainingRouteRow.hidden = true;
    baseTrainingRouteRow.replaceChildren();

    const result = await getBaseTrainingRoutePreview().catch(() => null);
    if (token !== baseTrainingRouteToken || !baseTrainingRouteRow?.isConnected) return;

    if (result?.status === 'resolved') {
      baseTrainingRouteRow.hidden = false;
      const reminder = result.show_travel_report_reminder
        ? 'הנסיעה ארוכה מ־40 ק״מ בכיוון אחד — מומלץ לדווח את זמני הנסיעה בפועל לאחר השמירה.'
        : 'לאחר השמירה ניתן לדווח זמני נסיעה בפועל לצורך ביטול זמן.';
      baseTrainingRouteRow.innerHTML = `<strong>מסלול נסיעה</strong><span>הבית שלך → Greenwork, יקום</span><small>${reminder}</small>`;
    }
  }

  function editingRecordId() {
    try {
      return String(sessionStorage.getItem('av2_edit_record_id') || '').trim();
    } catch {
      return '';
    }
  }

  function clearSuccessBanner() {
    successBanner.hidden = true;
    successBanner.replaceChildren();
    successBanner.removeAttribute('role');
  }

  function recordsForReportDate(date = getReportDate()) {
    const day = String(date || '').slice(0, 10);
    return monthAttendanceRecords.filter((row) => String(row?.report_date || '').slice(0, 10) === day);
  }

  function occurrenceMatchesRecord(record, activity, {
    date = getReportDate(),
    meetingNo = null,
    startTime = '',
    endTime = '',
  } = {}) {
    if (!record || !activity) return false;
    if (String(record.report_date || '').slice(0, 10) !== String(date || '').slice(0, 10)) return false;
    const recordRow = String(record.activity_row_id || '').trim();
    const activityRow = activityRowId(activity);
    const recordMeeting = record.meeting_no == null || record.meeting_no === ''
      ? ''
      : String(Number(record.meeting_no));
    const activityMeeting = meetingNo == null || meetingNo === ''
      ? (activity.meeting_no == null || activity.meeting_no === '' ? '' : String(Number(activity.meeting_no)))
      : String(Number(meetingNo));
    if (recordRow && activityRow && recordRow === activityRow) {
      return !recordMeeting || !activityMeeting || recordMeeting === activityMeeting;
    }
    const recordIdentity = record.course_business_identity;
    const activityIdentity = activity.__dashboardCourseIdentity;
    if (recordIdentity && activityIdentity
      && JSON.stringify(recordIdentity) === JSON.stringify(activityIdentity)) {
      if (recordMeeting && activityMeeting && recordMeeting !== activityMeeting) return false;
      const recordStart = String(record.start_time || '').slice(0, 5);
      const recordEnd = String(record.end_time || '').slice(0, 5);
      const activityStart = String(
        startTime || activity.__dashboardCourseWork?.startTime || activity.start_time || '',
      ).slice(0, 5);
      const activityEnd = String(
        endTime || activity.__dashboardCourseWork?.endTime || activity.end_time || '',
      ).slice(0, 5);
      if (recordStart && recordEnd && activityStart && activityEnd) {
        return recordStart === activityStart && recordEnd === activityEnd;
      }
      return true;
    }
    const recordKey = attendanceOccurrenceKey(record);
    const activityKey = attendanceOccurrenceKey({
      report_date: date,
      activity_row_id: activityRow,
      activity_id: activity.id,
      meeting_no: activityMeeting || activity.meeting_no,
      course_business_identity: activityIdentity,
      start_time: startTime || activity.__dashboardCourseWork?.startTime || activity.start_time,
      end_time: endTime || activity.__dashboardCourseWork?.endTime || activity.end_time,
    });
    return Boolean(recordKey && activityKey && recordKey === activityKey);
  }

  function findExistingOccurrence({
    activity = selectedActivity,
    date = getReportDate(),
    meetingNo = meetingField?.getValue?.() || activity?.meeting_no,
    startTime = startPicker?.getValue?.() || '',
    endTime = endPicker?.getValue?.() || '',
    ignoreRecordId = editingRecordId(),
  } = {}) {
    if (!activity) return null;
    return recordsForReportDate(date).find((record) => {
      if (ignoreRecordId && String(record.id) === String(ignoreRecordId)) return false;
      return occurrenceMatchesRecord(record, activity, { date, meetingNo, startTime, endTime });
    }) || null;
  }

  function optionIsAlreadyReported(option, reportType = getReportType()) {
    const date = getReportDate();
    if (!date || !option) return false;
    // When month load failed, do not pretend activities are free or taken.
    if (!monthAttendanceRecordsReliable) return false;
    const ignoreId = editingRecordId();
    if (reportType === COURSE_REPORT_TYPE) {
      const rows = Array.isArray(option.candidateRows) ? option.candidateRows : [];
      if (!rows.length) return false;
      return rows.every((row) => recordsForReportDate(date).some((record) => {
        if (ignoreId && String(record.id) === String(ignoreId)) return false;
        return occurrenceMatchesRecord(record, {
          ...row,
          __dashboardCourseIdentity: (() => {
            try {
              const { businessValue } = parseDashboardCourseOptionValue(option.value);
              return JSON.parse(businessValue.slice('dashboard-course:'.length));
            } catch {
              return null;
            }
          })(),
          __dashboardCourseWork: {
            startTime: String(row.start_time || '').slice(0, 5),
            endTime: String(row.end_time || '').slice(0, 5),
          },
        }, {
          date,
          meetingNo: row.meeting_no,
          startTime: row.start_time,
          endTime: row.end_time,
        });
      }));
    }
    const activity = option.activity || findActivityByRowId(option.value);
    if (!activity) return false;
    return Boolean(findExistingOccurrence({ activity, date, meetingNo: activity.meeting_no }));
  }

  function activityOptionsForReportType(activities = [], reportType = getReportType(), query = '') {
    let options;
    if (reportType === COURSE_REPORT_TYPE) {
      options = dashboardCourses.options;
    } else {
      let source = Array.isArray(activities) ? [...activities] : [];
      if (reportType === TRAINING_REPORT_TYPE) {
        if (!isBaseTrainingDate()) {
          source = source.filter((activity) => !isBaseTrainingActivity(activity));
        } else {
          const q = String(query || '').trim().toLowerCase();
          if (
            (!q || activitySearchHaystack(BASE_TRAINING_ACTIVITY).includes(q))
            && !source.some((activity) => isBaseTrainingActivity(activity))
          ) {
            source.unshift(BASE_TRAINING_ACTIVITY);
          }
        }
      }
      options = instructorActivitySelectOptions(source, { reportType });
    }
    return options.filter((option) => !optionIsAlreadyReported(option, reportType));
  }

  async function refreshMonthAttendanceRecords(date = getReportDate(), { force = false } = {}) {
    const day = String(date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !instructor?.empId) {
      monthAttendanceRecords = [];
      monthAttendanceRecordsReliable = false;
      return { ok: false, records: [], reason: 'invalid-context' };
    }
    const year = Number(day.slice(0, 4));
    const month = Number(day.slice(5, 7));
    try {
      monthAttendanceRecords = await getMonthRecords(instructor.empId, year, month, { force });
      monthAttendanceRecordsReliable = true;
      return { ok: true, records: monthAttendanceRecords };
    } catch (error) {
      console.warn('month attendance load failed:', error?.message || error);
      // Fail closed: do not treat a fetch error as an empty month.
      monthAttendanceRecordsReliable = false;
      return {
        ok: false,
        records: monthAttendanceRecords,
        error,
        reason: 'fetch-failed',
      };
    }
  }

  function flatSchoolOptions(sourceData, authorityId = null) {
    const allSchoolsFlat = sourceData.flatMap((a) =>
      (a.schools || []).map((s) => ({
        value: String(s.id),
        label: a.authority_name ? `${s.name} — ${a.authority_name}` : (s.name || String(s.id)),
        authority_id: a.authority_id,
        authority_name: a.authority_name,
        semel_mosad: s.semel_mosad ?? null,
        searchText: [s.name, a.authority_name, s.semel_mosad].filter(Boolean).join(' ').toLowerCase(),
      })),
    );
    return authorityId
      ? allSchoolsFlat.filter((s) => s.authority_id === authorityId)
      : allSchoolsFlat;
  }

  function defaultAuthorityOptions() {
    const source = isOpenFieldType() ? allAuthoritySchoolData : assignmentAuthoritySchoolData;
    return source.map((a) => ({
      value: String(a.authority_id),
      label: a.authority_name,
      searchText: String(a.authority_name || '').toLowerCase(),
    }));
  }

  function setActivityNameVisible(visible) {
    if (activityNameWrap) activityNameWrap.hidden = !visible;
  }

  function setTrainingDescVisible(visible) {
    if (trainingDescWrap) trainingDescWrap.hidden = !visible;
    if (visible) syncOperationDetailVisibility();
  }

  function syncOperationDetailVisibility() {
    if (!trainingDescField?.wrap || !operationChoiceField?.input) return;
    const chosen = operationOptions.find((item) => item.id === operationChoiceField.input.value);
    const isTeam = chosen?.label === 'צוות' && getReportType() === OPERATIONS_REPORT_TYPE;
    trainingDescField.wrap.hidden = !chosen?.is_other;
    if (teamModeField?.wrap) teamModeField.wrap.hidden = !isTeam;
    if (teamLocationField?.wrap) teamLocationField.wrap.hidden = !isTeam || teamModeField.input.value !== 'physical';
    syncTravelMode();
  }

  function operationSnapshot() {
    const chosen = operationOptions.find((item) => item.id === operationChoiceField?.input?.value);
    return chosen?.is_other ? trainingDescField.input.value.trim() : String(chosen?.label || '').trim();
  }

  function setLocationFieldsVisible(visible) {
    const training = getReportType() === TRAINING_REPORT_TYPE;
    const physicalTraining = training && !isOnlineActivity();
    const showSchoolLocation = visible && !isOnlineActivity() && !training;
    if (authSel?.wrap) authSel.wrap.hidden = !showSchoolLocation;
    if (schoolMount) schoolMount.hidden = !showSchoolLocation;
    if (trainingLocationField?.wrap) trainingLocationField.wrap.hidden = !physicalTraining;
  }

  function setActivityNameEnabled(enabled) {
    activityNameSel?.setDisabled(!enabled);
  }

  function isCourseReportType(reportType = getReportType()) {
    return reportType === COURSE_REPORT_TYPE;
  }

  function shouldAutoFillActivityTimes(reportType = getReportType()) {
    return AUTO_TIME_REPORT_TYPES.has(reportType);
  }

  function clearAutoFilledActivityTimes() {
    if (!activityTimesAutoFilled || !startPicker || !endPicker) return;
    startPicker.clearValue();
    endPicker.setMinTime('');
    endPicker.clearValue();
    activityTimesAutoFilled = false;
    updateHoursDisplay();
  }

  function syncActivityTimes(activity) {
    if ((!shouldAutoFillActivityTimes() && !activity?.__attendanceTrainingSchedule) || !startPicker || !endPicker) return;

    const { startTime, endTime } = attendanceTimesFromActivity(activity, getReportType());
    if (!startTime || !endTime) {
      clearAutoFilledActivityTimes();
      return;
    }

    startPicker.setValue(startTime);
    syncEndTimeConstraints();
    endPicker.setValue(endTime);
    activityTimesAutoFilled = true;
    updateHoursDisplay();
  }

  function hasSelectedAuthority() {
    return !!(authSel?.getValue() || manualAuthId || selectedActivity?.authority_id);
  }

  function hasSelectedSchool() {
    return !!(schoolSel?.getValue?.() || schoolId || manualSchoolId);
  }

  function clearMeetingSelection() {
    meetingField?.setValue('');
  }

  function syncMeetingFieldState() {
    if (!meetingWrap || !meetingField?.select) return;
    const course = isCourseReportType();
    meetingWrap.hidden = !course || (selectedActivity?.__dashboardCourseSources?.length > 1);
    meetingField.select.disabled = !course || !hasSelectedAuthority() || !hasSelectedSchool();
    if (!course) clearMeetingSelection();
  }

  function setSchoolEnabled(enabled) {
    schoolSel?.setDisabled(!enabled);
    if (schoolControl) schoolControl.disabled = !enabled;
  }

  function syncLocationDependencies() {
    const hasType = !!getReportType();
    const showsLocation = !isOpenFieldType() && !isOnlineActivity()
      && getReportType() !== TRAINING_REPORT_TYPE;
    const courseAwaitingActivity = isCourseReportType() && !selectedActivity;
    authSel?.setDisabled(!hasType || !showsLocation || courseAwaitingActivity || !!selectedActivity);
    setSchoolEnabled(hasType && showsLocation && !courseAwaitingActivity && hasSelectedAuthority());
    syncMeetingFieldState();
  }

  function isDailyTravelDate() {
    return getReportDate() >= DAILY_TRAVEL_START_DATE;
  }

  function syncTravelMode() {
    if (!kmField?.input || !publicTransportInput || !publicTransportCostWrap) return;
    const online = isOnlineActivity();
    if (publicTransportToggleEl) publicTransportToggleEl.hidden = online || isDailyTravelDate();
    if (online) {
      publicTransportInput.checked = false;
      publicTransportInput.disabled = true;
    } else {
      publicTransportInput.disabled = false;
    }

    if (isDailyTravelDate()) publicTransportInput.checked = false;
    const usesPublicTransport = !online && publicTransportInput.checked;
    kmField.wrap.hidden = online || usesPublicTransport || isDailyTravelDate();
    kmField.input.disabled = online || usesPublicTransport;
    kmField.input.readOnly = online || usesPublicTransport;
    publicTransportCostWrap.hidden = isDailyTravelDate() || !usesPublicTransport;
    publicTransportCostField.input.disabled = isDailyTravelDate() || !usesPublicTransport;

    if (online || usesPublicTransport) kmField.input.value = '0';
    if (!usesPublicTransport) publicTransportCostField.input.value = '';
    syncInlineCancellationUi();
  }

  function syncInlineCancellationUi() {
    if (!cancellationToggle || !cancellationFields) return;
    const eligible = !isDailyTravelDate() && canReportInlineCancellation({ activityType: getReportType(), online: isOnlineActivity() });
    cancellationToggle.parentElement.hidden = !eligible;
    if (!eligible) cancellationToggle.checked = false;
    cancellationFields.hidden = !eligible || !cancellationToggle.checked;
  }

  function syncKmForReportType(newType, prevType) {
    if (!kmField?.input) return;
    if (newType === ONLINE_REPORT_TYPE) kmField.input.value = '0';
    if (prevType === ONLINE_REPORT_TYPE && newType !== ONLINE_REPORT_TYPE) kmField.input.value = '';
    syncTravelMode();
  }

  function mountManualSchoolSelect() {
    schoolMount.innerHTML = '';
    schoolControl = null;
    const source = isOpenFieldType() ? allAuthoritySchoolData : assignmentAuthoritySchoolData;

    function schoolOptsFor(authorityId) {
      return flatSchoolOptions(source, authorityId);
    }

    schoolSel = createSearchableSelect({
      id: 'av2-school',
      label: 'בית ספר',
      options: schoolOptsFor(manualAuthId),
      placeholder: 'בחר בית ספר…',
      searchPlaceholder: 'חיפוש בית ספר…',
      filterFn: (option, q) => String(option.searchText || option.label || '').includes(q),
      extendedSearch: {
        label: 'חיפוש מורחב',
        loadOptions: async (query) => {
          const opts = flatSchoolOptions(allAuthoritySchoolData, manualAuthId);
          const q = query.trim().toLowerCase();
          if (!q) return opts;
          return opts.filter((o) => String(o.searchText || o.label || '').includes(q));
        },
      },
      onChange(value, lbl, opt) {
        clearMeetingSelection();
        if (selectedActivity && !isOpenFieldType()) {
          clearLinkedActivity({ keepManualLocation: true });
        }
        if (value) {
          manualSchoolId = Number(value);
          manualSchoolName = (opt?.label || lbl || '').split(' — ')[0]?.trim() || lbl || '';
          semelMosad = opt?.semel_mosad ?? null;
          if (opt?.authority_id && opt.authority_id !== manualAuthId) {
            manualAuthId = opt.authority_id;
            manualAuthName = opt.authority_name || '';
            authSel?.setValue(String(opt.authority_id), opt.authority_name || '');
            schoolSel.setOptions(schoolOptsFor(manualAuthId));
          }
        } else {
          manualSchoolId = null;
          manualSchoolName = '';
          semelMosad = null;
        }
        syncMeetingFieldState();
      },
    });
    schoolMount.append(schoolSel.wrap);
    setSchoolEnabled(!!getReportType() && hasSelectedAuthority());
    return { schoolOptsFor };
  }

  function mountMultiSchoolSelect(activity) {
    schoolMount.innerHTML = '';
    schoolSel = null;
    schoolId = null;
    schoolName = '';
    semelMosad = null;
    const schoolOptions = getSchoolOptions(activity);
    const schoolWrap = document.createElement('div');
    schoolWrap.className = 'av2-field';
    const schoolLbl = document.createElement('label');
    schoolLbl.className = 'av2-field__label';
    schoolLbl.textContent = 'בית ספר';
    schoolLbl.htmlFor = 'av2-school-select';
    const schoolSelect = document.createElement('select');
    schoolSelect.id = 'av2-school-select';
    schoolSelect.className = 'av2-field__select';
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = 'בחר בית ספר…';
    schoolSelect.append(defOpt);
    for (const s of schoolOptions) {
      const opt = document.createElement('option');
      opt.value = String(s.id);
      opt.dataset.name = s.name;
      opt.dataset.semel = s.semel_mosad || '';
      opt.textContent = s.name + (s.semel_mosad ? ` (${s.semel_mosad})` : '');
      schoolSelect.append(opt);
    }
    schoolControl = schoolSelect;
    schoolSelect.addEventListener('change', () => {
      clearMeetingSelection();
      const opt = schoolSelect.selectedOptions[0];
      if (opt?.value) {
        schoolId = Number(opt.value);
        schoolName = opt.dataset.name;
        semelMosad = opt.dataset.semel ? Number(opt.dataset.semel) : null;
      } else {
        schoolId = null;
        schoolName = '';
        semelMosad = null;
      }
      syncMeetingFieldState();
      if (schoolId) void syncMeetingForSelectedDate();
    });
    schoolWrap.append(schoolLbl, schoolSelect);
    schoolMount.append(schoolWrap);
    syncLocationDependencies();
  }

  function mountReadonlySchool(activity) {
    schoolMount.innerHTML = '';
    schoolSel = null;
    const sf = createInputField({
      id: 'av2-school-readonly',
      label: 'בית ספר',
      value: activity.school_link_status === 'single_school' ? (activity.single_school_name || '') : '',
      placeholder: activity.school_link_status === 'authority_or_place_only' ? 'רשות / מקום בלבד' : 'שם בית הספר',
    });
    if (activity.school_link_status === 'single_school') sf.input.readOnly = true;
    schoolControl = sf.input;
    schoolId = activity.single_school_id || null;
    schoolName = activity.single_school_name || '';
    semelMosad = activity.single_semel_mosad || null;
    schoolMount.append(sf.wrap);
    syncLocationDependencies();
  }

  function clearLinkedActivity({ keepManualLocation = false } = {}) {
    selectedActivity = null;
    clearAutoFilledActivityTimes();
    schoolId = null;
    schoolName = '';
    if (!keepManualLocation) {
      semelMosad = null;
      manualAuthId = null;
      manualAuthName = '';
      manualSchoolId = null;
      manualSchoolName = '';
      authSel?.setValue('', '');
      authSel?.setDisabled(false);
      const { schoolOptsFor } = mountManualSchoolSelect();
      schoolSel?.setOptions(schoolOptsFor(manualAuthId));
    }
    activityNameSel?.reset();
    if (baseTrainingRouteRow) {
      baseTrainingRouteToken += 1;
      baseTrainingRouteRow.hidden = true;
      baseTrainingRouteRow.replaceChildren();
    }
    clearMeetingSelection();
    setLocationFieldsVisible(!isOpenFieldType());
    syncLocationDependencies();
    syncCourseDashboardLocks();
    setDashboardMismatchWarning([]);
    syncDateWarning();
  }

  function refreshActivityNameOptions({ preserveSelection = true } = {}) {
    if (!activityNameSel) return;
    const reportType = getReportType();
    if (!requiresActivityName(reportType)) return;

    const options = activityOptionsForReportType(instructorActivities, reportType);
    const current = preserveSelection ? activityNameSel.getValue() : '';
    activityNameSel.setOptions(options);

    if (current && options.some((opt) => opt.value === current)) {
      const match = options.find((opt) => opt.value === current);
      if (!isCourseReportType()) selectedActivity = findActivityByRowId(current);
      activityNameSel.setValue(current, isCourseReportType() ? match.label : selectedActivityName(selectedActivity, match?.label));
    } else if (preserveSelection && current) {
      clearLinkedActivity();
    }
  }

  async function applyDashboardCourseChoice(value, hints = {}) {
    const resolution = dashboardCourses.select(value, hints);
    if (resolution.status === 'resolved') {
      await applySelectedActivity(resolution.activity);
      return;
    }
    clearLinkedActivity();
    const choice = dashboardCourses.choice;
    if (choice) activityNameSel.setValue(choice.value, choice.label);
    setDashboardMismatchWarning([resolution.status === 'invalid_schedule'
      ? 'נתוני שעות הקורס בדשבורד דורשים תיקון על ידי הרכז/ת'
      : 'לא נמצא מפגש משובץ למדריך בתאריך שנבחר']);
  }

  async function refreshDashboardCourseOptions(hints = {}) {
    const token = ++courseLoadToken;
    const date = getReportDate();
    dashboardCourses.invalidate();
    clearLinkedActivity();
    activityNameSel.setOptions([]);
    setActivityNameEnabled(false);
    try {
      await refreshMonthAttendanceRecords(date);
      if (token !== courseLoadToken || !isCourseReportType() || getReportDate() !== date) return;
      const options = await dashboardCourses.load(date);
      if (!options || token !== courseLoadToken || !isCourseReportType() || getReportDate() !== date) return;
      const available = options.filter((option) => !optionIsAlreadyReported(option, COURSE_REPORT_TYPE));
      activityNameSel.setOptions(available);
      if (hints.activityRowId || hints.businessIdentity) {
        const choice = available.find((option) => hints.businessIdentity
          ? parseDashboardCourseOptionValue(option.value).businessValue
            === `dashboard-course:${JSON.stringify(hints.businessIdentity)}`
          : option.candidateRows.some((row) => activityRowId(row) === String(hints.activityRowId)));
        if (choice) await applyDashboardCourseChoice(choice.value, hints);
      }
    } catch (error) {
      if (token !== courseLoadToken || !isCourseReportType() || getReportDate() !== date) return;
      setDashboardMismatchWarning(['טעינת השיבוץ מהדשבורד נכשלה. יש לנסות שוב']);
      console.warn('dashboard course choice load failed:', error?.message || error);
    } finally {
      if (token === courseLoadToken && isCourseReportType() && getReportDate() === date) {
        setActivityNameEnabled(!formLocked);
      }
    }
  }

  async function loadAllCanonicalActivityOptions(reportType) {
    if (!ALL_CANONICAL_REPORT_TYPES.has(reportType) || !activityNameSel) return;
    const token = ++canonicalLoadToken;
    try {
      const rows = await searchCanonicalActivities({
        query: '',
        reportType,
        referenceDateStr: getReportDate(),
        limit: 100,
      });
      if (token !== canonicalLoadToken || getReportType() !== reportType) return;
      for (const row of rows) rememberExtendedActivity(row);
      const options = activityOptionsForReportType([...instructorActivities, ...rows], reportType);
      const current = activityNameSel.getValue();
      activityNameSel.setOptions(options);
      if (current && options.some((opt) => opt.value === current)) {
        const match = options.find((opt) => opt.value === current);
        activityNameSel.setValue(current, selectedActivityName(findActivityByRowId(current), match?.label));
      }
    } catch {
      // Extended search remains available if the initial canonical preload fails.
    }
  }

  function syncCourseDashboardLocks() {
    const locked = isCourseReportType() && !!selectedActivity;
    for (const picker of [startPicker, endPicker]) {
      if (!picker) continue;
      picker.hourSel.disabled = locked;
      picker.minSel.disabled = locked;
    }
  }

  function setDashboardMismatchWarning(reasons = []) {
    if (!dashboardMismatchEl) return;
    const list = Array.isArray(reasons) ? reasons.filter(Boolean) : [];
    dashboardMismatchEl.hidden = list.length === 0;
    dashboardMismatchEl.textContent = list.length
      ? `אי התאמה לנתוני הדשבורד – נדרשת בדיקה. ${list.join(' · ')}`
      : '';
  }

  async function validateCourseAgainstDashboard() {
    if (!isCourseReportType() || !selectedActivity || !getReportDate()) {
      if (isCourseReportType() && dashboardCourses.choice && !selectedActivity) {
        return { mismatch: true, reasons: [], unresolved: true };
      }
      setDashboardMismatchWarning([]);
      return { mismatch: false, reasons: [] };
    }

    const reasons = [];
    let rows = [];
    try {
      const date = getReportDate();
      const activity = selectedActivity;
      rows = await loadDashboardCourseRows(date);
      if (getReportDate() !== date || selectedActivity !== activity || !isCourseReportType()) {
        return { mismatch: true, reasons: ['בחירת הפעילות השתנתה'], unresolved: true };
      }
      const resolved = resolveDashboardCourseChoice(dashboardCourses.choice, rows);
      const expected = resolved.activity;
      if (JSON.stringify(expected?.__dashboardCourseSources) !== JSON.stringify(activity.__dashboardCourseSources)) {
        reasons.push('השיבוץ בדשבורד השתנה. יש לבחור שוב את הקורס');
      }

      if (!expected) {
        reasons.push('התאריך או הפעילות אינם מופיעים כמפגש משובץ בדשבורד');
      } else {
        const expectedTimes = attendanceTimesFromActivity(expected, COURSE_REPORT_TYPE);
        if (
          expectedTimes.startTime
          && expectedTimes.endTime
          && (startPicker.getValue() !== expectedTimes.startTime || endPicker.getValue() !== expectedTimes.endTime)
        ) {
          reasons.push('השעות אינן תואמות לדשבורד');
        }

        const expectedMeeting = Number(expected.meeting_no || 0);
        const actualMeeting = Number(meetingField?.getValue?.() || 0);
        if (expectedMeeting && actualMeeting !== expectedMeeting) {
          reasons.push('מספר המפגש אינו תואם לדשבורד');
        }

        if (expected.authority_id && Number(authSel?.getValue?.() || manualAuthId || 0) !== Number(expected.authority_id)) {
          reasons.push('הרשות אינה תואמת לדשבורד');
        }

        const actualSchoolId = Number(schoolSel?.getValue?.() || schoolId || manualSchoolId || 0);
        const singleSchoolId = Number(expected.single_school_id || 0);
        const linkedSchoolIds = (expected.linked_schools_json || [])
          .map((school) => Number(school?.id || 0))
          .filter(Boolean);
        if (
          singleSchoolId && actualSchoolId !== singleSchoolId
          || (!singleSchoolId && linkedSchoolIds.length && !linkedSchoolIds.includes(actualSchoolId))
        ) {
          reasons.push('בית הספר אינו תואם לדשבורד');
        }
      }
    } catch {
      setDashboardMismatchWarning(['טעינת השיבוץ מהדשבורד נכשלה. יש לנסות שוב']);
      return { mismatch: true, reasons: [], unresolved: true };
    }

    setDashboardMismatchWarning(reasons);
    const resolution = resolveDashboardCourseChoice(dashboardCourses.choice, rows, {
      activityRowId: activityRowId(selectedActivity),
    });
    return { mismatch: reasons.length > 0, reasons, unresolved: resolution.status !== 'resolved' || reasons.length > 0 };
  }

  async function syncMeetingForSelectedDate() {
    syncMeetingFieldState();
    if (!isCourseReportType() || !selectedActivity || !hasSelectedAuthority() || !hasSelectedSchool()) return;
    const activity = selectedActivity;
    const date = getReportDate();
    if (activity.__dashboardCourseSources?.length > 1) { clearMeetingSelection(); return; }
    const meetingNo = activity.meeting_no ?? await getMeetingNoForActivityOnDate(
      instructor.empId,
      activityRowId(selectedActivity),
      getReportDate(),
    );
    if (selectedActivity !== activity || getReportDate() !== date || !isCourseReportType()) return;
    if (meetingNo != null) {
      meetingField.setValue(String(meetingNo));
      meetingField.select.disabled = true;
    } else {
      syncMeetingFieldState();
    }
  }

  function syncAuthoritySchoolFromActivity(activity) {
    manualAuthId = activity.authority_id || null;
    manualAuthName = activity.authority_name || activity.authority || '';
    authSel.setValue(
      activity.authority_id ? String(activity.authority_id) : '',
      manualAuthName,
    );
    authSel.setDisabled(true);

    if (activity.school_link_status === 'multiple_schools') {
      mountMultiSchoolSelect(activity);
    } else if (activity.school_link_status === 'single_school') {
      mountReadonlySchool(activity);
    } else {
      mountReadonlySchool(activity);
    }
  }

  async function applySelectedActivity(activity, { autoFillTimes = true } = {}) {
    if (!activity) {
      clearLinkedActivity();
      return;
    }

    rememberExtendedActivity(activity);
    selectedActivity = activity;

    if (trainingModeField && getReportType() === TRAINING_REPORT_TYPE) {
      trainingModeField.input.value = activity.is_online === true ? 'online' : 'physical';
      trainingModeField.input.disabled = activity.__attendanceTrainingSchedule === true;
      if (trainingLocationField) {
        trainingLocationField.input.value = activity.training_location_name
          || activity.training_location_address
          || (isBaseTrainingActivity(activity) ? 'Greenwork, יקום' : trainingLocationField.input.value);
        trainingLocationField.input.readOnly = isScheduledTraining(activity);
      }
    }

    const rowId = isCourseReportType() ? dashboardCourseChoiceKey(activity) : activityRowId(activity);
    const reportType = getReportType();
    const options = activityOptionsForReportType(instructorActivities, reportType);
    const match = options.find((opt) => opt.value === rowId)
      || (!isCourseReportType() ? activityOptionsForReportType([activity], reportType)[0] : null);
    if (match) {
      activityNameSel.setOptions([
        ...options.filter((opt) => opt.value !== rowId),
        match,
      ].sort((a, b) => a.label.localeCompare(b.label, 'he')));
      activityNameSel.setValue(rowId, isCourseReportType() ? match.label : selectedActivityName(activity, match.label));
    }

    if (isScheduledTraining(activity)) {
      manualAuthId = null;
      manualAuthName = activity.training_location_name || '';
      authSel.setValue('', manualAuthName);
      authSel.setDisabled(true);
      mountManualSchoolSelect();
    } else {
      syncAuthoritySchoolFromActivity(activity);
    }
    if (autoFillTimes) syncActivityTimes(activity);
    setLocationFieldsVisible(!isBaseTrainingActivity(activity) && !isOnlineActivity() && !isScheduledTraining(activity));
    if (isOnlineTraining()) {
      baseTrainingRouteRow.hidden = true;
      baseTrainingRouteRow.replaceChildren();
    } else if (isScheduledTraining(activity)) {
      const location = activity.training_location_name || 'לא הוגדר מיקום להכשרה';
      const address = activity.training_location_address || '';
      baseTrainingRouteRow.hidden = false;
      baseTrainingRouteRow.innerHTML = `<strong>מיקום ההכשרה</strong><span>${location}</span>${address ? `<small>${address}</small>` : ''}`;
    } else {
      void syncBaseTrainingRoutePreview(activity);
    }
    syncTravelMode();
    syncLocationDependencies();
    await syncMeetingForSelectedDate();
    syncCourseDashboardLocks();
    syncDateWarning();
    void validateCourseAgainstDashboard();
  }

  function onActivityTypeChange({ loadCourses = true } = {}) {
    const newType = getReportType();
    const prevType = previousReportType;
    previousReportType = newType;
    canonicalLoadToken += 1;
    courseLoadToken += 1;
    dashboardCourses.invalidate();

    if (newType !== prevType) clearLinkedActivity();
    syncMeetingFieldState();
    syncKmForReportType(newType, prevType);
    trainingModeField.wrap.hidden = newType !== TRAINING_REPORT_TYPE;
    trainingModeField.input.disabled = selectedActivity?.__attendanceTrainingSchedule === true;

    if (isNoActivityNameType(newType)) {
      clearLinkedActivity();
      setActivityNameVisible(false);
      setTrainingDescVisible(false);
      setLocationFieldsVisible(true);
      mountManualSchoolSelect();
      syncLocationDependencies();
      return;
    }

    if (isOpenFieldType(newType)) {
      clearLinkedActivity();
      setActivityNameVisible(false);
      setTrainingDescVisible(true);
      setLocationFieldsVisible(false);
      syncLocationDependencies();
      return;
    }

    setLocationFieldsVisible(!isOnlineActivity());
    setActivityNameVisible(true);
    setTrainingDescVisible(false);

    if (selectedActivity) {
      if (newType === ONLINE_REPORT_TYPE) {
        const stillAssigned = instructorActivities.some(
          (item) => activityRowId(item) === activityRowId(selectedActivity),
        ) || extendedActivityByRowId.has(activityRowId(selectedActivity));
        if (!stillAssigned) clearLinkedActivity();
      } else if (!activityMatchesReportType(selectedActivity, newType)) {
        clearLinkedActivity();
      }
    }

    authSel?.setOptions(defaultAuthorityOptions());
    refreshActivityNameOptions({ preserveSelection: true });
    setActivityNameEnabled(!!newType);
    if (newType === COURSE_REPORT_TYPE && loadCourses) {
      void refreshDashboardCourseOptions(coursePrefill || {});
      coursePrefill = null;
    }
    if (ALL_CANONICAL_REPORT_TYPES.has(newType)) {
      void loadAllCanonicalActivityOptions(newType);
    }

    if (selectedActivity) {
      syncAuthoritySchoolFromActivity(selectedActivity);
    } else {
      mountManualSchoolSelect();
    }
    syncLocationDependencies();
    syncCourseDashboardLocks();
    void validateCourseAgainstDashboard();
  }

  async function onReportDateChange() {
    const dateToken = ++reportDateToken;
    const dateStr = getReportDate();
    syncTravelMode();
    if (dateStr) await refreshMonthAttendanceRecords(dateStr);
    if (dateToken !== reportDateToken || getReportDate() !== dateStr) return;
    if (isCourseReportType()) {
      void refreshDashboardCourseOptions(coursePrefill || {});
      coursePrefill = null;
    }
    if (!dateStr) return;
    dateField.input.max = latestReportDate();
    if (dateStr > dateField.input.max) {
      lockBanner.innerHTML = '<p>לא ניתן לדווח נוכחות עבור תאריך עתידי.</p>';
      lockBanner.hidden = false;
      formArea.querySelector('form')?.querySelectorAll('input,select,button,.av2-ssel__trigger,.av2-csel__trigger')
        .forEach((el) => { if (el !== dateField.input) el.disabled = true; });
      dateField.input.disabled = false;
      formLocked = true;
      return;
    }

    const [y, m] = dateStr.split('-').map(Number);
    const monthKey = getMonthKey(y, m);
    try {
      const approval = await getMonthApproval(instructor.empId, monthKey);
      if (dateToken !== reportDateToken || getReportDate() !== dateStr) return;
      if (!canEditMonth(y, m, approval)) {
        lockBanner.innerHTML = `<p>${editBlockReason(y, m, approval)}</p>`;
        lockBanner.hidden = false;
        formArea.querySelector('form')?.querySelectorAll('input,select,button,.av2-ssel__trigger,.av2-csel__trigger')
          .forEach((el) => { if (el !== dateField.input) el.disabled = true; });
        dateField.input.disabled = false;
        formLocked = true;
        return;
      }
    } catch {}

    if (dateToken !== reportDateToken || getReportDate() !== dateStr) return;

    lockBanner.hidden = true;
    formLocked = false;
    formArea.querySelector('form')?.querySelectorAll('input,select,button,.av2-ssel__trigger,.av2-csel__trigger')
      .forEach((el) => {
        if (el === saveBtn && el.hasAttribute('aria-busy')) return;
        if ((el === kmField?.input || el === publicTransportInput) && isOnlineReportType()) {
          el.disabled = true;
          return;
        }
        el.disabled = false;
      });
    if (isBaseTrainingActivity(selectedActivity) && !isBaseTrainingDate(dateStr)) {
      clearLinkedActivity();
    }
    try {
      const scheduled = await getTrainingScheduleForDate(instructor.empId, dateStr);
      if (dateToken !== reportDateToken || getReportDate() !== dateStr) return;
      instructorActivities = instructorActivities.filter((item) => !scheduledTrainingIds.has(activityRowId(item)));
      scheduledTrainingIds = new Set(scheduled.map(activityRowId));
      instructorActivities.push(...scheduled);
      if (getReportType() === TRAINING_REPORT_TYPE) refreshActivityNameOptions({ preserveSelection: true });
    } catch (error) {
      console.warn('training schedule load failed:', error?.message || error);
    }
    if (dateToken !== reportDateToken || getReportDate() !== dateStr) return;
    refreshActivityNameOptions({ preserveSelection: true });
    syncTravelMode();
    syncLocationDependencies();

    await syncMeetingForSelectedDate();
    syncCourseDashboardLocks();
    syncDateWarning();
    void validateCourseAgainstDashboard();
  }

  function syncEndTimeConstraints() {
    const startTime = startPicker.getValue();
    if (!startTime) {
      endPicker.setMinTime('');
      return;
    }
    endPicker.setMinTime(nextMinuteStepTime(startTime));
  }

  function updateHoursDisplay() {
  const h = selectedActivity?.__dashboardCourseWork?.totalHours ?? calcHours(startPicker.getValue(), endPicker.getValue());
  hoursVal.textContent = h > 0 ? formatTravelMinutes(Math.round(h * 60)) : '—';
}

  function buildForm(prefill = null, preservedDate = '') {
    formArea.innerHTML = '';
    selectedActivity = null;
    courseLoadToken += 1;
    reportDateToken += 1;
    dashboardCourses.invalidate();
    coursePrefill = prefill?.activity_type === COURSE_REPORT_TYPE
      ? (prefill.course_business_identity ? { businessIdentity: prefill.course_business_identity }
        : prefill.activity_row_id ? { activityRowId: String(prefill.activity_row_id) } : null) : null;
    pendingFiles.length = 0;
    activityTimesAutoFilled = false;
    previousReportType = prefill?.activity_type || '';

    let editingExisting = false;
    try {
      const editId = String(sessionStorage.getItem('av2_edit_record_id') || '').trim();
      editingExisting = Boolean(editId && prefill?.id && String(prefill.id) === editId);
    } catch {}
    if (prefill) {
      const dupNote = document.createElement('p');
      dupNote.className = 'av2-report__dup-note';
      dupNote.textContent = editingExisting ? 'עריכת פעילות' : 'שכפול פעילות';
      formArea.append(dupNote);
    }

    const form = document.createElement('form');
    // The reporting date selects the day; it is not itself unsaved report content.
    const draftGuard = createUnsavedChangesGuard(form, {ignore: target => target?.id === 'av2-report-date'});
    const creationRequestId = crypto.randomUUID();
    form.className = 'av2-report__form';
    form.noValidate = true;

    const initialReportType = prefill?.activity_type || '';

    dateField = createInputField({
      id: 'av2-report-date',
      label: 'תאריך',
      type: 'date',
      value: prefill?.report_date || preservedDate || defaultDate,
      attrs: { max: latestReportDate() },
    });

    const typeOptions = [
      { value: '', label: 'בחר' },
      ...HEBREW_ACTIVITY_TYPES.map((t) => ({ value: t, label: t })),
    ];
    if (initialReportType && !typeOptions.some((opt) => opt.value === initialReportType)) {
      typeOptions.push({ value: initialReportType, label: initialReportType });
    }
    typeField = createSelectField({
      id: 'av2-activity-type',
      label: 'סוג פעילות',
      options: typeOptions,
      value: initialReportType,
    });

    activityNameWrap = document.createElement('div');
    activityNameSel = createSearchableSelect({
      id: 'av2-activity-name',
      label: 'שם פעילות',
      options: activityOptionsForReportType(instructorActivities, initialReportType),
      placeholder: 'בחר פעילות',
      searchPlaceholder: 'חיפוש פעילות…',
      emptyText: 'לא נמצאו פעילויות',
      searchMode: 'extended-only',
      filterFn: (option, q) => String(option.searchText || option.label || '').includes(q),
      extendedSearch: {
        label: 'חיפוש מורחב',
        loadOptions: async (query) => {
          if (isCourseReportType()) {
            const q = query.trim().toLowerCase();
            return dashboardCourses.options.filter((option) => !q || option.searchText.includes(q));
          }
          const rows = await searchCanonicalActivities({
            query,
            reportType: getReportType(),
            referenceDateStr: getReportDate(),
          });
          for (const row of rows) rememberExtendedActivity(row);
          return activityOptionsForReportType(rows, getReportType(), query);
        },
      },
      onChange(value) {
        if (!value) {
          clearLinkedActivity();
          return;
        }
        if (isCourseReportType()) {
          void applyDashboardCourseChoice(value);
          return;
        }
        const activity = findActivityByRowId(value);
        if (activity) void applySelectedActivity(activity);
      },
    });
    activityNameWrap.append(activityNameSel.wrap);

    trainingDescWrap = document.createElement('div');
    trainingDescWrap.hidden = true;
    const legacyOperationSnapshot = initialReportType === OPERATIONS_REPORT_TYPE ? String(prefill?.activity_name_snapshot || '') : '';
    const matchedOperation = operationOptions.find((item) => !item.is_other && item.label === legacyOperationSnapshot);
    const otherOperation = operationOptions.find((item) => item.is_other);
    operationChoiceField = createSelectField({
      id: 'av2-operation-choice',
      label: 'פרטי תפעול *',
      options: [{ value: '', label: 'בחר סוג תפעול…' }, ...operationOptions.map((item) => ({ value: item.id, label: item.label }))],
      value: matchedOperation?.id || (legacyOperationSnapshot ? otherOperation?.id : ''),
    });
    trainingDescField = createInputField({
      id: 'av2-operation-desc',
      label: 'פירוט אחר *',
      placeholder: 'יש לפרט את סוג התפעול',
      value: legacyOperationSnapshot && !matchedOperation ? legacyOperationSnapshot : '',
    });
    operationChoiceField.input.addEventListener('change', syncOperationDetailVisibility);
    teamModeField = createSelectField({
      id: 'av2-team-meeting-mode',
      label: 'אופן מפגש צוות *',
      options: [
        { value: '', label: 'בחר אופן מפגש…' },
        { value: 'online', label: 'זום' },
        { value: 'physical', label: 'מפגש פיזי' },
      ],
      value: legacyOperationSnapshot === 'צוות' ? String(prefill?.operation_meeting_mode || '') : '',
    });
    teamLocationField = createInputField({
      id: 'av2-team-location',
      label: 'מיקום פיזי *',
      placeholder: 'בחר מיקום מהרשימה או הקלד כתובת מלאה',
      value: legacyOperationSnapshot === 'צוות' ? String(prefill?.destination_address_snapshot || '') : '',
    });
    // Existing operation addresses are offered as suggestions, while allowing other venues.
    const teamLocations = document.createElement('datalist');
    teamLocations.id = 'av2-team-known-locations';
    [...new Set(operationOptions.map((item) => String(item.address || '').trim()).filter(Boolean))]
      .forEach((address) => {
        const option = document.createElement('option');
        option.value = address;
        teamLocations.append(option);
      });
    teamLocationField.input.setAttribute('list', teamLocations.id);
    teamLocationField.wrap.append(teamLocations);
    teamModeField.input.addEventListener('change', syncOperationDetailVisibility);
    trainingDescWrap.append(operationChoiceField.wrap, trainingDescField.wrap, teamModeField.wrap, teamLocationField.wrap);
    syncOperationDetailVisibility();

    trainingModeField = createSelectField({
      id: 'av2-training-mode',
      label: 'אופן ההכשרה *',
      options: [
        { value: 'physical', label: 'פרונטלי' },
        { value: 'online', label: 'מקוון' },
      ],
      value: prefill?.training_mode === 'online' ? 'online' : 'physical',
    });
    trainingModeField.wrap.hidden = initialReportType !== TRAINING_REPORT_TYPE;
    trainingModeField.input.addEventListener('change', () => {
      setLocationFieldsVisible(!isOnlineTraining());
      syncTravelMode();
      syncLocationDependencies();
    });

    authSel = createSearchableSelect({
      id: 'av2-authority',
      label: 'רשות *',
      options: defaultAuthorityOptions(),
      placeholder: 'בחר רשות…',
      searchPlaceholder: 'חיפוש רשות…',
      filterFn: (option, q) => String(option.searchText || option.label || '').includes(q),
      extendedSearch: {
        label: 'חיפוש מורחב',
        loadOptions: async (query) => {
          const q = query.trim().toLowerCase();
          const opts = allAuthoritySchoolData.map((a) => ({
            value: String(a.authority_id),
            label: a.authority_name,
            searchText: String(a.authority_name || '').toLowerCase(),
          }));
          if (!q) return opts;
          return opts.filter((o) => o.searchText.includes(q));
        },
      },
      onChange(value, lbl) {
        if (selectedActivity) clearLinkedActivity({ keepManualLocation: true });
        manualAuthId = value ? Number(value) : null;
        manualAuthName = lbl || '';
        manualSchoolId = null;
        manualSchoolName = '';
        schoolId = null;
        schoolName = '';
        semelMosad = null;
        clearMeetingSelection();
        if (schoolSel) {
          const source = isOpenFieldType() ? allAuthoritySchoolData : assignmentAuthoritySchoolData;
          schoolSel.setOptions(flatSchoolOptions(source, manualAuthId));
          schoolSel.reset();
        }
        syncLocationDependencies();
      },
    });

    schoolMount = document.createElement('div');
    schoolMount.className = 'av2-report__school-mount';
    mountManualSchoolSelect();

    trainingLocationField = createInputField({
      id: 'av2-training-location',
      label: 'מיקום ההכשרה *',
      placeholder: 'בחר מיקום או הקלד כתובת מלאה',
      value: prefill?.destination_address_snapshot || prefill?.authority_name_snapshot || '',
    });
    const trainingLocations = document.createElement('datalist');
    trainingLocations.id = 'av2-training-known-locations';
    for (const location of new Set([
      'Greenwork, יקום',
      ...instructorActivities.flatMap((item) => [
        item.training_location_address, item.training_location_name,
      ]),
      ...operationOptions.map((item) => item.address),
    ].map((value) => String(value || '').trim()).filter(Boolean))) {
      const option = document.createElement('option');
      option.value = location;
      trainingLocations.append(option);
    }
    trainingLocationField.input.setAttribute('list', trainingLocations.id);
    trainingLocationField.wrap.append(trainingLocations);

    const meetingVal = prefill?.meeting_no != null ? String(prefill.meeting_no) : '';
    const meetingOptions = [{ value: '', label: '—' }];
    for (let i = 1; i <= 20; i++) meetingOptions.push({ value: String(i), label: String(i) });
    meetingField = createCompactSelect({
      id: 'av2-meeting-no',
      options: meetingOptions,
      placeholder: '—',
      value: meetingVal,
      maxHeight: 260,
    });
    meetingWrap = document.createElement('div');
    meetingWrap.className = 'av2-field';
    const meetingLbl = document.createElement('label');
    meetingLbl.className = 'av2-field__label';
    meetingLbl.textContent = 'מפגש מס׳';
    meetingLbl.htmlFor = 'av2-meeting-no-trigger';
    meetingWrap.append(meetingLbl, meetingField.wrap);

    const activitySection = makeFormSection(
      'פרטי פעילות',
      'activity',
      'av2-form-section__body--activity',
      [
        dateField.wrap,
        typeField.wrap,
        activityNameWrap,
        trainingModeField.wrap,
        trainingLocationField.wrap,
        trainingDescWrap,
        authSel.wrap,
        schoolMount,
        meetingWrap,
      ],
    );

    startPicker = createTimePicker('av2-start-time', 'התחלה', prefill?.start_time || '', TIME_MINUTE_STEP);
    endPicker = createTimePicker('av2-end-time', 'סיום', prefill?.end_time || '', TIME_MINUTE_STEP);

    const hoursDisplay = document.createElement('div');
    hoursDisplay.className = 'av2-report__hours-display av2-field';
    const hoursLbl = document.createElement('span');
    hoursLbl.className = 'av2-report__hours-label';
    hoursLbl.textContent = 'סה״כ שעות';
    hoursVal = document.createElement('span');
    hoursVal.className = 'av2-report__hours-value';
    hoursDisplay.append(hoursLbl, hoursVal);

    kmField = createInputField({
      id: 'av2-km',
      label: 'ק״מ הלוך־חזור',
      type: 'number',
      value: prefill?.roundtrip_km != null ? String(prefill.roundtrip_km) : '',
      attrs: { min: '0', step: '1', placeholder: 'יש להזין מספר' },
    });

    const publicTransportToggle = document.createElement('label');
    publicTransportToggle.className = 'av2-report__transport-toggle';
    publicTransportInput = document.createElement('input');
    publicTransportInput.id = 'av2-public-transport';
    publicTransportInput.type = 'checkbox';
    publicTransportInput.checked = prefill?.public_transport === true;
    const publicTransportLabel = document.createElement('span');
    publicTransportLabel.textContent = 'תחבורה ציבורית';
    publicTransportToggle.append(publicTransportInput, publicTransportLabel);
    publicTransportToggleEl = publicTransportToggle;

    publicTransportCostField = createInputField({
      id: 'av2-public-transport-cost',
      label: 'עלות תחבורה ציבורית',
      type: 'number',
      value: prefill?.public_transport_cost ? String(prefill.public_transport_cost) : '',
      attrs: { min: '0', step: '0.01', placeholder: '0.00' },
    });
    publicTransportCostWrap = publicTransportCostField.wrap;
    publicTransportInput.addEventListener('change', syncTravelMode);

    const timesGrid = document.createElement('div');
    timesGrid.className = 'av2-report__times-grid';
    const hoursFollowup = document.createElement('div');
    hoursFollowup.className = 'av2-report__hours-followup';
    // Travel, kilometres and cancellation are reported only in the separate travel tab.
    // Keep their legacy state adapters for unchanged historical record handling.
    timesGrid.append(startPicker.wrap, endPicker.wrap, hoursDisplay, hoursFollowup);
    baseTrainingRouteRow = document.createElement('div');
    baseTrainingRouteRow.className = 'av2-report__time-cancellation av2-report__base-training-route';
    baseTrainingRouteRow.hidden = true;
    // The route preview is intentionally not rendered in Attendance.

    // Non-work cancellation segments stay inside the original activity report.
    const cancellationRow = document.createElement('label');
    cancellationRow.className = 'av2-report__transport-toggle av2-report__inline-cancellation-toggle';
    cancellationToggle = document.createElement('input');
    cancellationToggle.type = 'checkbox';
    cancellationToggle.id = 'av2-has-cancellation';
    cancellationToggle.checked = prefill?.cancellation_before_minutes != null
      && prefill?.cancellation_after_minutes != null;
    const cancellationText = document.createElement('span');
    cancellationText.textContent = 'הוספת ביטול זמן';
    cancellationRow.append(cancellationToggle, cancellationText);
    cancellationBeforeField = createInputField({
      id: 'av2-cancellation-before',
      label: 'ביטול זמן לפני',
      value: formatCancellationDuration(prefill?.cancellation_before_minutes),
      placeholder: '0:00',
    });
    cancellationAfterField = createInputField({
      id: 'av2-cancellation-after',
      label: 'ביטול זמן אחרי',
      value: formatCancellationDuration(prefill?.cancellation_after_minutes),
      placeholder: '0:00',
    });
    for (const field of [cancellationBeforeField, cancellationAfterField]) {
      field.input.addEventListener('change', () => {
        const minutes = parseCancellationDuration(field.input.value);
        if (minutes !== null) field.input.value = formatCancellationDuration(minutes);
      });
    }
    cancellationFields = document.createElement('div');
    cancellationFields.className = 'av2-report__time-cancellation av2-report__inline-cancellation';
    cancellationFields.append(cancellationBeforeField.wrap, cancellationAfterField.wrap);
    // Position cancellation immediately after total hours, before transport/km.
    // The existing eligibility, validation and save flow remain unchanged.
    // Inline cancellation entry is no longer rendered in Attendance.
    cancellationToggle.addEventListener('change', syncInlineCancellationUi);
    syncInlineCancellationUi();

    const existingCompensation = prefill?.travel_compensation;
    if (existingCompensation) {
      const compensationRow = document.createElement('div');
      compensationRow.className = 'av2-report__time-cancellation';
      const inlineReported = existingCompensation.report_kind === 'inline_segments';
      const reported = inlineReported || (existingCompensation.reported_outbound_minutes != null
        && existingCompensation.reported_return_minutes != null);
      const approved = Number(existingCompensation.approved_cancellation_minutes || 0);
      const status = existingCompensation.review_status || 'none';
      let detail = 'ניתן לדווח זמני נסיעה בפועל לאחר השמירה.';
      if (inlineReported) {
        detail = `ביטול זמן לפני: ${formatCancellationDuration(existingCompensation.reported_before_cancellation_minutes)} · אחרי: ${formatCancellationDuration(existingCompensation.reported_after_cancellation_minutes)} · סטטוס: ${status}`;
      } else if (reported) {
        detail = `דווח הלוך ${existingCompensation.reported_outbound_minutes} דק׳ · חזור ${existingCompensation.reported_return_minutes} דק׳ · סטטוס: ${status}`;
      }
      if (approved > 0 && (status === 'approved' || status === 'corrected')) {
        detail += ` · מאושר לתשלום: ${formatTravelMinutes(approved)}`;
      }
      if (existingCompensation.show_travel_report_reminder) {
        detail += ' · תזכורת: הנסיעה מעל 40 ק״מ בכיוון אחד.';
      }
      compensationRow.innerHTML = `<strong>ביטול זמן נסיעה</strong><span>${reported ? 'דיווח נסיעה נשמר' : 'טרם דווח'}</span><small>${detail}</small>`;
      // Historical travel compensation is presented in the separate travel tab.
    }

    expField = createInputField({
      id: 'av2-expenses',
      label: 'סה"כ הוצאות',
      type: 'number',
      value: prefill?.expenses ? String(prefill.expenses) : '',
      attrs: { min: '0', step: '0.01', placeholder: '0.00' },
    });
    expDetailField = createInputField({
      id: 'av2-expense-detail',
      label: 'פירוט הוצאות',
      placeholder: 'פרט את ההוצאות',
      value: prefill?.expense_details || '',
    });
    attachmentUi = buildAttachmentSection(pendingFiles);

    notesField = createInputField({
      id: 'av2-notes',
      label: 'הערות',
      placeholder: 'הערות',
      value: prefill?.notes || '',
    });

    const expensesHeading = document.createElement('h3');
    expensesHeading.className = 'av2-form-section__subtitle';
    expensesHeading.textContent = 'הוצאות';
    const expenseFields = document.createElement('div');
    expenseFields.className = 'av2-report__expense-fields';
    expenseFields.append(expField.wrap, expDetailField.wrap);

    const expensesInner = document.createElement('div');
    expensesInner.className = 'av2-report__expenses';
    expensesInner.append(expensesHeading, expenseFields, attachmentUi.section);
    // Internal notes are retained as stored data, but not displayed to instructors.
    const travelShortcut = document.createElement('button');
    travelShortcut.type = 'button';
    travelShortcut.className = 'av2-report__tiny-travel-btn';
    travelShortcut.setAttribute('aria-label', 'השלם נסיעות ליום זה');
    travelShortcut.append(createIcon('map-pin'), document.createTextNode('השלם נסיעות'));
    hoursFollowup.append(travelShortcut);

    const timesSection = makeFormSection(
      'שעות עבודה',
      'times',
      'av2-form-section__body--times',
      [timesGrid],
    );

    form.append(activitySection, timesSection);

    const actionsRow = document.createElement('div');
    actionsRow.className = 'av2-report__actions';

    saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'av2-btn av2-btn--primary av2-report__save';
    const saveLbl = document.createElement('span');
    saveLbl.textContent = 'שמור';
    saveBtn.append(createIcon('check'), saveLbl);

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'av2-btn av2-btn--secondary av2-report__cancel';
    const cancelLbl = document.createElement('span');
    cancelLbl.textContent = 'ביטול';
    cancelBtn.append(createIcon('x'), cancelLbl);
    cancelBtn.addEventListener('click', async () => {
      if (draftGuard.busy) {
        await showSystemMessage('הפעולה עדיין מתבצעת. לא ניתן לבטל את הטופס כעת.');
        return;
      }
      if (draftGuard.dirty && !(await confirmSystemMessage('לבטל את הדיווח ולמחוק את הפרטים שטרם נשמרו?'))) return;
      draftGuard.markClean();
      clearSuccessBanner();
      lockBanner.hidden = true;
      try { sessionStorage.removeItem('av2_edit_record_id'); } catch {}
      buildForm(null, defaultDate);
    });

    actionsRow.append(saveBtn, cancelBtn);
    form.append(actionsRow);
    // Place success feedback next to Save so it is visible without scrolling up.
    clearSuccessBanner();
    actionsRow.after(successBanner);

    errorEl = document.createElement('p');
    errorEl.className = 'av2-report__error';
    errorEl.setAttribute('role','alert');
    errorEl.hidden = true;
    form.append(errorEl);
    dateWarningEl = document.createElement('p');
    dateWarningEl.className = 'av2-report__date-warning';
    dateWarningEl.setAttribute('role', 'status');
    dateWarningEl.hidden = true;
    dashboardMismatchEl = document.createElement('p');
    dashboardMismatchEl.className = 'av2-report__dashboard-mismatch';
    dashboardMismatchEl.setAttribute('role', 'status');
    dashboardMismatchEl.hidden = true;
    actionsRow.before(dateWarningEl, dashboardMismatchEl);

    typeField.input.addEventListener('change', () => { onActivityTypeChange(); });
    let acceptedReportDate=dateField.input.value;
    let syncWorkDayTabs = () => {};
    dateField.input.addEventListener('change', () => {
      const requestedDate=dateField.input.value;
      if (requestedDate===acceptedReportDate) return;
      // Changing the date is not leaving the report: keep entered values and revalidate the activity.
      if (draftGuard.busy) {
        dateField.input.value=acceptedReportDate;
        return;
      }
      acceptedReportDate=requestedDate;
      syncWorkDayTabs(requestedDate);
      void onReportDateChange();
    });
    form.addEventListener('av2:dashboard-duplicate-meeting', (event) => {
      const detail = event.detail || {};
      const priorRowId = activityRowId(selectedActivity) || prefill?.activity_row_id;
      if (detail.date) dateField.input.value = String(detail.date);
      if (isCourseReportType()) {
        void refreshDashboardCourseOptions({ activityRowId: priorRowId,
          businessIdentity: selectedActivity?.__dashboardCourseIdentity || prefill?.course_business_identity });
        return;
      }
      if (detail.meeting_no) meetingField.setValue(String(detail.meeting_no));
      if (detail.start_time && detail.end_time) {
        const expectedTimes = attendanceTimesFromActivity({
          start_time: detail.start_time,
          end_time: detail.end_time,
        }, COURSE_REPORT_TYPE);
        if (expectedTimes.startTime && expectedTimes.endTime) {
          startPicker.hourSel.disabled = false;
          startPicker.minSel.disabled = false;
          endPicker.hourSel.disabled = false;
          endPicker.minSel.disabled = false;
          startPicker.setValue(expectedTimes.startTime);
          syncEndTimeConstraints();
          endPicker.setValue(expectedTimes.endTime);
          activityTimesAutoFilled = true;
          updateHoursDisplay();
        }
      }
      syncCourseDashboardLocks();
      void validateCourseAgainstDashboard();
    });

    startPicker.hourSel.addEventListener('change', () => {
      syncEndTimeConstraints();
      updateHoursDisplay();
    });
    startPicker.minSel.addEventListener('change', () => {
      syncEndTimeConstraints();
      updateHoursDisplay();
      if (startPicker.hourSel.value !== '' && startPicker.minSel.value !== '') {
        endPicker.hourSel.focus();
      }
    });
    endPicker.hourSel.addEventListener('change', updateHoursDisplay);
    endPicker.minSel.addEventListener('change', () => {
      endPicker.minSel.blur();
      updateHoursDisplay();
    });

    syncEndTimeConstraints();
    updateHoursDisplay();
    syncTravelMode();

    if (initialReportType) {
      onActivityTypeChange({ loadCourses: false });
    } else {
      setActivityNameVisible(false);
      setTrainingDescVisible(false);
      setLocationFieldsVisible(true);
      setActivityNameEnabled(false);
      syncLocationDependencies();
    }

    if (prefill) {
      const prefAuthName = prefill.authority_name_snapshot || '';
      const prefSchoolName = prefill.school_name_snapshot || '';
      if (prefAuthName) {
        const matchAuth = [...assignmentAuthoritySchoolData, ...allAuthoritySchoolData]
          .find((a) => a.authority_name === prefAuthName);
        if (matchAuth) {
          authSel.setValue(String(matchAuth.authority_id), matchAuth.authority_name);
          manualAuthId = matchAuth.authority_id;
          manualAuthName = matchAuth.authority_name;
        } else {
          authSel.setValue('', prefAuthName);
          manualAuthName = prefAuthName;
        }
      }
      if (prefSchoolName && schoolSel) {
        const source = isOpenFieldType() ? allAuthoritySchoolData : assignmentAuthoritySchoolData;
        const filtered = flatSchoolOptions(source, manualAuthId);
        schoolSel.setOptions(filtered);
        const matchSchool = filtered.find((s) => s.label.startsWith(prefSchoolName) || s.label.includes(prefSchoolName));
        if (matchSchool) {
          schoolSel.setValue(matchSchool.value, matchSchool.label);
          manualSchoolId = Number(matchSchool.value);
          manualSchoolName = prefSchoolName;
          semelMosad = matchSchool.semel_mosad ?? null;
        } else {
          schoolSel.setValue('', prefSchoolName);
          manualSchoolName = prefSchoolName;
        }
      }
      if (
      initialReportType === TRAINING_REPORT_TYPE
      && String(prefill.activity_name_snapshot || '').trim() === BASE_TRAINING_ACTIVITY.activity_name
      && isBaseTrainingDate(prefill.report_date)
    ) {
      void applySelectedActivity(BASE_TRAINING_ACTIVITY, { autoFillTimes: false });
    } else if (prefill.activity_row_id && !isCourseReportType()) {
        const match = findActivityByRowId(prefill.activity_row_id);
        if (match) {
          void (async () => {
            await applySelectedActivity(match, { autoFillTimes: isCourseReportType() });
            if (prefSchoolName && schoolControl instanceof HTMLSelectElement) {
              const option = [...schoolControl.options].find((item) => item.dataset.name === prefSchoolName);
              if (option) {
                schoolControl.value = option.value;
                schoolId = Number(option.value);
                schoolName = option.dataset.name || prefSchoolName;
                semelMosad = option.dataset.semel ? Number(option.dataset.semel) : null;
              }
            }
            if (isCourseReportType() && meetingVal) meetingField.setValue(meetingVal);
            syncLocationDependencies();
          })();
        } else if (prefill.activity_name_snapshot) {
          // Keep the saved activity name visible even when the catalog match is gone.
          activityNameSel.setValue?.(
            String(prefill.activity_row_id),
            String(prefill.activity_name_snapshot)
          );
        }
      } else if (prefill.activity_name_snapshot && !isCourseReportType()) {
        activityNameSel.setValue?.(
          String(prefill.activity_row_id || ''),
          String(prefill.activity_name_snapshot)
        );
      }
      syncLocationDependencies();
    }

    let savedRecordForAttachmentRetry = null;
    let dailyTravel = null;

    function notifyTravelAttendanceChanged() {
      // Travel dayOptions.ready can go stale after attendance create/update.
      // Invalidate even when the travel panel is hidden so the next visit
      // refreshes from the database instead of reusing the cached list.
      dailyTravel?.invalidateAttendanceContext?.();
    }

    function finishSuccessfulSave(record, reportDate) {
      if (editingExisting) {
        try { sessionStorage.removeItem('av2_edit_record_id'); } catch {}
      }
      draftGuard.markClean();
      draftGuard.busy = false;
      saveBtn.disabled = true;
      saveBtn.querySelector('span').textContent = 'הדיווח נשמר בהצלחה';
      // Reset in the same task: a delayed reset could erase input entered
      // during the success animation after the previous save completed.
      onSaved?.(record);
      notifyTravelAttendanceChanged();
      void refreshMonthAttendanceRecords(reportDate || getReportDate(), { force: true });
      buildForm(null, reportDate);
      clearSuccessBanner();
      const savedMsg = document.createElement('span');
      savedMsg.textContent = 'הנוכחות נשמרה.';
      const travelCta = document.createElement('button');
      travelCta.type = 'button';
      travelCta.className = 'av2-report__success-cta';
      travelCta.textContent = 'השלם נסיעות ליום זה';
      travelCta.addEventListener('click', () => {
        clearSuccessBanner();
        openTravelForDate?.(reportDate || defaultDate);
      });
      successBanner.append(savedMsg, travelCta);
      successBanner.hidden = false;
      successBanner.setAttribute('role','status');
      const actions = formArea.querySelector('.av2-report__actions');
      if (actions) actions.after(successBanner);
      else formArea.querySelector('form')?.append(successBanner);
      successBanner.scrollIntoView({block:'nearest',behavior:'smooth'});
    }

    async function uploadPendingFiles(recordId) {
      const queue = [...pendingFiles];
      pendingFiles.length = 0;
      const failedFiles = [];
      for (const file of queue) {
        try {
          const storagePath = await uploadAttachment(file, instructor.empId, recordId, {
            employeeEmail: instructor.email || ''
          });
          await createAttachmentRecord(instructor.empId, recordId, {
            storagePath,
            fileName: file.name,
            fileType: file.type,
            fileSize: file.size,
          });
        } catch (uploadErr) {
          console.warn('File upload failed:', uploadErr.message);
          failedFiles.push(file);
        }
      }
      pendingFiles.push(...failedFiles);
      attachmentUi.refresh();
      return failedFiles;
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (draftGuard.busy) return;
      if (formLocked) return;
      const submitButton = saveBtn;
      draftGuard.busy = true;
      submitButton.disabled = true;
      submitButton.setAttribute('aria-busy', 'true');
      try {
      syncDateWarning();

      if (savedRecordForAttachmentRetry) {
        saveBtn.disabled = true;
        saveBtn.querySelector('span').textContent = 'מעלה קבצים…';
        const failedFiles = await uploadPendingFiles(savedRecordForAttachmentRetry.id);
        if (failedFiles.length) {
          errorEl.textContent = `הדיווח נשמר, אך ${failedFiles.length} קבצים עדיין לא עלו. אפשר לנסות שוב.`;
          errorEl.hidden = false;
          saveBtn.disabled = false;
          saveBtn.querySelector('span').textContent = 'נסה שוב העלאת קבצים';
          return;
        }
        finishSuccessfulSave(savedRecordForAttachmentRetry, savedRecordForAttachmentRetry.report_date || getReportDate());
        return;
      }

      const dateStr = getReportDate();
      const courseBeforeValidation = isCourseReportType() ? selectedActivity : null;
      const validatingCourse = isCourseReportType();
      const dashboardValidation = await validateCourseAgainstDashboard();
      if (validatingCourse && (getReportDate() !== dateStr || !isCourseReportType() || selectedActivity !== courseBeforeValidation)) {
        errorEl.textContent = 'התאריך או בחירת הקורס השתנו. יש לבדוק את הבחירה לפני השמירה.';
        errorEl.hidden = false;
        return;
      }
      if (isCourseReportType() && (!selectedActivity || dashboardValidation.unresolved)) {
        errorEl.textContent = 'השיבוץ לקורס אינו עדכני. יש לבחור שוב את הקורס ובית הספר לאחר טעינת הדשבורד.';
        errorEl.hidden = false;
        return;
      }
      const startTime = startPicker.getValue();
      const endTime = endPicker.getValue();
      const totalHours = selectedActivity?.__dashboardCourseWork?.totalHours ?? calcHours(startTime, endTime);
      const activity = selectedActivity;
      if (!editingExisting && activity) {
        const monthRefresh = await refreshMonthAttendanceRecords(dateStr, { force: true });
        if (!monthRefresh.ok) {
          const msg = document.createElement('span');
          msg.textContent = 'לא ניתן לוודא שאין דיווח כפול כרגע. הטופס נשמר אצלכם. ';
          const retry = document.createElement('button');
          retry.type = 'button';
          retry.className = 'av2-report__error-retry';
          retry.textContent = 'נסה שוב';
          retry.addEventListener('click', () => {
            errorEl.hidden = true;
            errorEl.replaceChildren();
            if (!draftGuard.busy) form.requestSubmit();
          });
          errorEl.replaceChildren(msg, retry);
          errorEl.hidden = false;
          return;
        }
        const existing = findExistingOccurrence({
          activity,
          date: dateStr,
          meetingNo: meetingField?.getValue?.() || activity.meeting_no,
          startTime,
          endTime,
        });
        if (existing) {
          const openExisting = await confirmSystemMessage(
            'פעילות זו כבר דווחה בתאריך זה. לפתוח את הדיווח הקיים לעריכה?',
          );
          draftGuard.busy = false;
          if (openExisting) {
            try { sessionStorage.setItem('av2_edit_record_id', String(existing.id)); } catch {}
            clearSuccessBanner();
            buildForm(existing, existing.report_date || dateStr);
            return;
          }
          errorEl.textContent = 'לא ניתן ליצור דיווח כפול לאותה פעילות ומפגש.';
          errorEl.hidden = false;
          return;
        }
      }
      const reportType = getReportType();
      const isNoActivity = isNoActivityNameType(reportType);
      const isOpen = isOpenFieldType(reportType);
      const isTeam = isOpen && operationSnapshot() === 'צוות';
      const isTeamOnline = isTeam && teamModeField.input.value === 'online';
      const isOnline = isOnlineActivity();
      const isBaseTraining = isBaseTrainingActivity(activity);

      errorEl.hidden = true;
      [activityNameSel?.wrap, trainingDescField?.wrap, teamModeField?.wrap, teamLocationField?.wrap, typeField.wrap, startPicker.wrap, endPicker.wrap, authSel.wrap]
        .forEach((w) => w?.classList.remove('av2-field--invalid'));

      const missing = [];
      let firstInvalid = null;
      function markInvalid(wrap, msg) {
        wrap?.classList.add('av2-field--invalid');
        missing.push(msg);
        if (!firstInvalid) firstInvalid = wrap;
      }

      if (dateStr && dateStr > latestReportDate()) {
        errorEl.textContent = 'לא ניתן לדווח נוכחות עבור תאריך עתידי.';
        errorEl.hidden = false;
        draftGuard.busy=false;
        dateField.input.focus();
        return;
      }
      if (isBaseTraining && !isBaseTrainingDate(dateStr)) {
        errorEl.textContent = 'הכשרת בסיס ניתנת לדיווח רק בתאריכים 15–17.09.2026.';
        errorEl.hidden = false;
        draftGuard.busy=false;
        dateField.input.focus();
        return;
      }

      if (!reportType) markInvalid(typeField.wrap, 'סוג פעילות');
      if (requiresActivityName(reportType) && !activityNameSel.getLabel().trim()) {
        markInvalid(activityNameSel.wrap, 'שם פעילות');
      }
      if (isOpen && !operationChoiceField.input.value) {
        markInvalid(operationChoiceField.wrap, 'פרטי תפעול');
      } else if (isOpen && !operationSnapshot()) {
        markInvalid(trainingDescField.wrap, 'פירוט אחר');
      }
      if (isTeam && !['online', 'physical'].includes(teamModeField.input.value)) {
        markInvalid(teamModeField.wrap, 'אופן מפגש צוות');
      }
      if (isTeam && teamModeField.input.value === 'physical' && !teamLocationField.input.value.trim()) {
        markInvalid(teamLocationField.wrap, 'מיקום פיזי');
      }
      if (!dateStr) markInvalid(dateField.wrap, 'תאריך');
      if (!startTime) markInvalid(startPicker.wrap, 'התחלה');
      if (!endTime) markInvalid(endPicker.wrap, 'סיום');
      if (startTime && endTime && totalHours <= 0) {
        markInvalid(endPicker.wrap, 'סיום חייב להיות מאוחר מהתחלה');
      }
      if (reportType === TRAINING_REPORT_TYPE && !isOnline
        && !trainingLocationField.input.value.trim()) {
        markInvalid(trainingLocationField.wrap, 'מיקום ההכשרה');
      }
      if (cancellationToggle.checked) {
        if (parseCancellationDuration(cancellationBeforeField.input.value) == null)
          markInvalid(cancellationBeforeField.wrap, 'ביטול זמן לפני הפעילות (שעות:דקות)');
        if (parseCancellationDuration(cancellationAfterField.input.value) == null)
          markInvalid(cancellationAfterField.wrap, 'ביטול זמן אחרי הפעילות (שעות:דקות)');
      }
      if (!activity && !isNoActivity && !isOpen && !isOnline && reportType !== TRAINING_REPORT_TYPE) {
        const authLabel = manualAuthName?.trim() || '';
        if (!authLabel) markInvalid(authSel.wrap, 'רשות');
      }

      if (missing.length) {
        errorEl.textContent = `שדות חובה חסרים: ${[...new Set(missing)].join(' · ')}`;
        errorEl.hidden = false;
        draftGuard.busy=false;
        firstInvalid?.querySelector('input,select,button,.av2-csel__trigger,.av2-ssel__trigger')?.focus();
        return;
      }

      const isTraining = reportType === TRAINING_REPORT_TYPE;
      const hasNoLocation = isOpen || isOnline;
      const location = isTraining && !isOnline
        ? (trainingLocationField.input.value.trim()
          || (editingExisting ? String(prefill?.destination_address_snapshot || '').trim() : ''))
        : '';
      const finalAuthorityId = hasNoLocation || isTraining ? null : (activity?.authority_id ?? manualAuthId ?? null);
      const finalAuthorityName = hasNoLocation ? null : (isTraining ? location : (activity?.authority_name ?? activity?.authority ?? manualAuthName ?? null));
      const finalSchoolId = hasNoLocation || isTraining ? null : (activity ? (schoolId || null) : (manualSchoolId || null));
      const finalSchoolName = hasNoLocation || isTraining ? null : (activity ? (schoolName || null) : (manualSchoolName || null));

      let activityNameSnapshot = null;
      if (isOpen) {
        activityNameSnapshot = operationSnapshot();
      } else if (requiresActivityName(reportType)) {
        activityNameSnapshot = String(
          activity?.activity_name
          || activity?.program_name
          || activityNameSel?.getLabel?.()
          || (editingExisting ? prefill?.activity_name_snapshot : '')
          || ''
        ).trim() || null;
      } else if (isNoActivity) {
        activityNameSnapshot = reportType;
      }

      const programName = activity?.program_name
        || activityNameSnapshot
        || (editingExisting ? prefill?.program_name_snapshot : null)
        || null;

      const usesPublicTransport = !isOnline && !isTeamOnline && publicTransportInput.checked;
      // Kilometres are reported separately in the travel tab. Never block
      // saving attendance because its kilometres input is no longer displayed.
      const legacyKm = reportedKilometers(kmField.input.value, {
        online: isOnline || isTeamOnline, publicTransport: usesPublicTransport, activityType: reportType,
      });
      const kmValue = isDailyTravelDate() || kmField.wrap.isConnected===false
        ? 0 : (legacyKm ?? 0);
      const publicTransportCost = usesPublicTransport && publicTransportCostField.input.value
        ? Number(publicTransportCostField.input.value)
        : 0;
      const scheduledTrainingFields = scheduledTrainingReportFields(activity);

      saveBtn.disabled = true;
      saveBtn.querySelector('span').textContent = 'שומר…';
      draftGuard.busy = true;

      try {
        let originalCancellationRecord = null;
        try {
          const editingId = form.dataset.av2EditRecordId || sessionStorage.getItem('av2_edit_record_id');
          if (prefill?.id && String(prefill.id) === editingId) originalCancellationRecord = prefill;
        } catch {}
        const payload = {
          report_date: dateStr,
          start_time: startTime,
          end_time: endTime,
          total_hours: totalHours,
          course_business_identity: isCourseReportType() ? activity?.__dashboardCourseIdentity ?? null : null,
          activity_type: reportType,
          operation_meeting_mode: isTeam ? teamModeField.input.value : null,
          destination_address_snapshot: isTeam && !isTeamOnline
            ? teamLocationField.input.value.trim() : (isTraining && !isOnline ? location : null),
          training_mode: reportType === TRAINING_REPORT_TYPE
            ? (isOnlineTraining() ? 'online' : 'physical')
            : null,
          activity_id: isOpen || isBaseTraining || activity?.__attendanceTrainingSchedule
            ? null
            : (activity?.id ?? (editingExisting ? prefill?.activity_id ?? null : null)),
          activity_row_id: isOpen || isBaseTraining || activity?.__attendanceTrainingSchedule
            ? null
            : (activityRowId(activity) || (editingExisting ? prefill?.activity_row_id || null : null)),
          activity_no: isOpen || isBaseTraining
            ? null
            : (activity?.activity_no ?? (editingExisting ? prefill?.activity_no ?? null : null)),
          activity_season: isOpen || isBaseTraining
            ? null
            : (activity?.activity_season ?? (editingExisting ? prefill?.activity_season ?? null : null)),
          activity_name_snapshot: activityNameSnapshot,
          meeting_no: isCourseReportType(reportType) && meetingField.getValue() ? Number(meetingField.getValue()) : null,
          authority_id: finalAuthorityId ?? (editingExisting && !hasNoLocation && !isTraining ? prefill?.authority_id ?? null : null),
          authority_name_snapshot: finalAuthorityName
            ?? (editingExisting && !hasNoLocation && !isTraining ? prefill?.authority_name_snapshot ?? null : null),
          school_id: finalSchoolId ?? (editingExisting && !hasNoLocation && !isTraining ? prefill?.school_id ?? null : null),
          school_name_snapshot: finalSchoolName
            ?? (editingExisting && !hasNoLocation && !isTraining ? prefill?.school_name_snapshot ?? null : null),
          semel_mosad: hasNoLocation || isTraining ? null : (semelMosad || null),
          program_name: isOpen || isBaseTraining ? null : (activity?.program_name ?? null),
          program_name_snapshot: programName,
          cancellation_before_minutes: !isDailyTravelDate() && cancellationToggle.checked
            ? cancellationMinutesForSave(cancellationBeforeField.input.value, originalCancellationRecord, 'cancellation_before_minutes') : null,
          cancellation_after_minutes: !isDailyTravelDate() && cancellationToggle.checked
            ? cancellationMinutesForSave(cancellationAfterField.input.value, originalCancellationRecord, 'cancellation_after_minutes') : null,
          roundtrip_km: kmValue,
          public_transport: usesPublicTransport,
          public_transport_cost: publicTransportCost,
          // Preserve existing expense fields on edit — expenses are edited in their own tab.
          expenses: editingExisting && prefill?.expenses != null ? Number(prefill.expenses) || 0 : 0,
          expense_details: editingExisting ? (prefill?.expense_details ?? null) : null,
          notes: notesField.input.value.trim() || null,
          ...scheduledTrainingFields,
        };

        if (isDailyTravelDate()) {
          payload.roundtrip_km = 0;
          payload.public_transport = false;
          payload.public_transport_cost = 0;
        }
        const record = editingExisting
          ? await updateRecord(prefill.id, instructor.empId, payload, { expectedUpdatedAt: prefill.updated_at })
          : await createRecord(instructor.empId, payload, {requestId:creationRequestId});
        // Attendance is committed: drop stale travel readiness even if attachment
        // upload fails and finishSuccessfulSave (which rebuilds the form) is skipped.
        notifyTravelAttendanceChanged();
        // Travel compensation is back-office processing. Never block or warn the
        // instructor: unresolved calculations remain visible to the team manager/admin.
        if (!isDailyTravelDate()) void reconcileTravelCompensation(record.id).catch(() => null);
        const failedFiles = await uploadPendingFiles(record.id);
        if (failedFiles.length) {
          savedRecordForAttachmentRetry = record;
          errorEl.textContent = `הדיווח נשמר, אבל ${failedFiles.length} קבצים לא עלו. אפשר לנסות לצרף שוב ואז ללחוץ "נסה שוב העלאת קבצים".`;
          errorEl.hidden = false;
          saveBtn.disabled = false;
          saveBtn.querySelector('span').textContent = 'נסה שוב העלאת קבצים';
          return;
        }

        finishSuccessfulSave(record, dateStr);
      } catch (err) {
        errorEl.textContent = err.message;
        errorEl.hidden = false;
        saveBtn.disabled = false;
        saveBtn.querySelector('span').textContent = 'שמור';
      }
      } catch (error) {
        errorEl.textContent=error.message||'הפעולה נכשלה. הנתונים נשארו בטופס.';
        errorEl.hidden=false;
      } finally {
        draftGuard.busy = false;
        submitButton.removeAttribute('aria-busy');
        if (saveBtn === submitButton) submitButton.disabled = formLocked;
      }
    });

    const workdayBar = document.createElement('div');
    workdayBar.className = 'av2-workday';
    const workdayLabel = document.createElement('strong');
    workdayLabel.className = 'av2-workday__label';
    workdayLabel.textContent = 'יום עבודה';
    const workdayDate = document.createElement('span');
    workdayDate.className = 'av2-workday__date';
    workdayBar.append(workdayLabel, workdayDate);
    function paintWorkDay(dateValue) {
      const raw = String(dateValue || dateField.input.value || defaultDate || '').slice(0, 10);
      workdayDate.textContent = /^\d{4}-\d{2}-\d{2}$/.test(raw)
        ? raw.split('-').reverse().join('.')
        : raw;
      workdayBar.dataset.workDate = raw;
    }
    paintWorkDay(dateField.input.value || defaultDate);

    const tabs = document.createElement('div');
    tabs.className = 'av2-report__tabs';
    tabs.setAttribute('role', 'tablist');
    const attendanceTab = document.createElement('button');
    attendanceTab.type = 'button';
    attendanceTab.className = 'av2-btn av2-btn--secondary';
    attendanceTab.textContent = 'נוכחות';
    attendanceTab.setAttribute('role','tab');
    const travelTab = document.createElement('button');
    travelTab.type = 'button';
    travelTab.className = 'av2-btn av2-btn--secondary';
    travelTab.textContent = 'נסיעות';
    travelTab.setAttribute('role','tab');
    const expenseTab = document.createElement('button');
    expenseTab.type = 'button';
    expenseTab.className = 'av2-btn av2-btn--secondary';
    expenseTab.textContent = 'הוצאות';
    expenseTab.setAttribute('role','tab');
    expenseTab.id='av2-expenses-tab-trigger';
    expenseTab.setAttribute('aria-controls','av2-expenses-tab-panel');
    attendanceTab.id='av2-attendance-tab-trigger';
    travelTab.id='av2-travel-tab-trigger';
    attendanceTab.setAttribute('aria-controls','av2-attendance-tab-panel');
    travelTab.setAttribute('aria-controls','av2-travel-tab-panel');
    form.id='av2-attendance-tab-panel';
    form.setAttribute('role','tabpanel');
    form.setAttribute('aria-labelledby',attendanceTab.id);
    tabs.append(attendanceTab, travelTab, expenseTab);
    dailyTravel = createDailyTravelTab({
      empId: instructor.empId,
      initialDate: dateField.input.value || defaultDate,
      onEditHistorical: (date) => onOpenMyReports?.(date)
    });
    const expensesPanel = createExpensesTab({
      instructor,initialDate: dateField.input.value || defaultDate || localIsoDate()
    });
    syncWorkDayTabs = (nextDate, options = {}) => {
      const dateValue = String(nextDate || dateField.input.value || defaultDate || '').slice(0, 10);
      paintWorkDay(dateValue);
      dailyTravel?.setDate?.(dateValue, options);
      expensesPanel?.setDate?.(dateValue);
    };
    const attendanceMonthWrap=document.createElement('div');
    attendanceMonthWrap.className='av2-daily-travel__month-wrap av2-report__attendance-month';
    const attendanceMonthLabel=document.createElement('label');
    attendanceMonthLabel.textContent='חודש דיווח';
    attendanceMonthLabel.htmlFor='av2-attendance-month-select';
    const attendanceMonthSelect=document.createElement('select');
    attendanceMonthSelect.id='av2-attendance-month-select';
    attendanceMonthSelect.className='av2-field__select av2-daily-travel__month-select';
    const monthPicker=createBoundedMonthPicker(attendanceMonthSelect);
    attendanceMonthWrap.append(attendanceMonthLabel,attendanceMonthSelect,monthPicker.wrap);
    const historyPanel=document.createElement('section');
    historyPanel.className='av2-report__history';
    historyPanel.hidden=true;
    const historyStatus=document.createElement('p');
    historyStatus.className='av2-report__history-status';
    const historyList=document.createElement('div');
    historyList.className='av2-report__history-list';
    historyPanel.append(historyStatus,historyList);
    const attendanceCurrentMonth=localIsoDate().slice(0,7);
    let attendanceSelectedMonth=attendanceCurrentMonth;
    let historyRequest=0;
    const monthEditableCache=new Map();
    let monthGateRequest=0;
    async function resolveSelectedMonthEditable(key){
      if(key===attendanceCurrentMonth)return true;
      if(monthEditableCache.has(key))return monthEditableCache.get(key);
      const [year,month]=String(key||'').split('-').map(Number);
      if(!year||!month)return false;
      const approval=await getMonthApproval(instructor.empId,key).catch(()=>null);
      const editable=canEditMonth(year,month,approval);
      monthEditableCache.set(key,editable);
      return editable;
    }
    async function loadHistory(){
      const token=++historyRequest;
      historyList.textContent='טוען דיווחים…';
      try{
        const key=attendanceSelectedMonth;
        const [year,month]=key.split('-').map(Number);
        const result=await readHistoricalAttendance(instructor.empId,key);
        if(token!==historyRequest || !formArea.contains(historyPanel))return;
        historyStatus.textContent=monthStatusLabel(result.approval);
        historyList.replaceChildren();
        const seen=new Set();
        for(const record of result.rows){
          if(!record.id || seen.has(record.id))continue;
          seen.add(record.id);
          const card=document.createElement('article');
          card.className='av2-report__history-card';
          const head=document.createElement('strong');
          head.textContent=[String(record.report_date||'').split('-').reverse().join('.'),
            record.activity_type].filter(Boolean).join(' · ');
          card.append(head);
          const info=document.createElement('p');
          info.textContent=[record.program_name_snapshot||record.activity_name_snapshot||record.program_name,
            record.school_name_snapshot||record.authority_name_snapshot].filter(Boolean).join(' · ');
          if(info.textContent)card.append(info);
          const hours=document.createElement('small');
          hours.textContent=record.start_time&&record.end_time
            ?String(record.start_time).slice(0,5)+'–'+String(record.end_time).slice(0,5):'';
          if(hours.textContent)card.append(hours);
          historyList.append(card);
        }
        if(!historyList.children.length)historyList.textContent='אין דיווחי נוכחות לחודש זה';
      }catch(error){
        if(token===historyRequest)historyList.textContent=error.message||'לא ניתן לטעון דיווחים';
      }
    }
    async function syncAttendanceMonth(){
      const key=attendanceSelectedMonth;
      const token=++monthGateRequest;
      const active=attendanceTab.getAttribute('aria-selected')==='true';
      attendanceMonthWrap.hidden=!active;
      if(key===attendanceCurrentMonth){
        form.hidden=!active;
        historyPanel.hidden=true;
        return;
      }
      const editable=await resolveSelectedMonthEditable(key);
      if(token!==monthGateRequest || key!==attendanceSelectedMonth)return;
      const stillActive=attendanceTab.getAttribute('aria-selected')==='true';
      const historical=!editable;
      form.hidden=!stillActive||historical;
      historyPanel.hidden=!stillActive||!historical;
      attendanceMonthWrap.hidden=!stillActive;
      if(stillActive&&!historical){
        if(!String(dateField.input.value||'').startsWith(`${key}-`)){
          const [y,m]=key.split('-').map(Number);
          const lastDay=new Date(y,m,0).getDate();
          const day=String(Math.min(Math.max(1,Number(String(defaultDate||'').slice(8,10))||1),lastDay)).padStart(2,'0');
          dateField.input.value=`${key}-${day}`;
          syncWorkDayTabs?.(dateField.input.value);
        }
      }else if(stillActive&&historical){
        void loadHistory();
      }
    }
    attendanceMonthSelect.addEventListener('change',()=>{
      attendanceSelectedMonth=attendanceMonthSelect.value;
      void syncAttendanceMonth();
    });
    void listInstructorDisplayMonths(instructor.empId).then(months=>{
      if(!formArea.contains(attendanceMonthWrap))return;
      attendanceMonthSelect.replaceChildren();
      for(const key of months){
        const option=document.createElement('option');
        option.value=key;
        option.textContent=monthLabel(key);
        attendanceMonthSelect.append(option);
      }
      if(!months.includes(attendanceSelectedMonth))attendanceSelectedMonth=months[0]||attendanceCurrentMonth;
      attendanceMonthSelect.value=attendanceSelectedMonth;
      monthPicker.sync();
      void syncAttendanceMonth();
    }).catch(()=>{
      const option=document.createElement('option');
      option.value=attendanceCurrentMonth;option.textContent=monthLabel(attendanceCurrentMonth);
      attendanceMonthSelect.replaceChildren(option);
      monthPicker.sync();
    });

    function showTab(kind) {
      const isAttendance = kind === 'attendance';
      const isTravel = kind === 'travel';
      const isExpenses = kind === 'expenses';
      // Attendance success must not linger on travel/expenses.
      clearSuccessBanner();
      if (isAttendance) {
        void syncAttendanceMonth();
      } else {
        form.hidden = true;
        historyPanel.hidden = true;
        attendanceMonthWrap.hidden = true;
      }
      dailyTravel.panel.hidden = !isTravel;
      expensesPanel.panel.hidden = !isExpenses;
      for(const [tab,active] of [
        [attendanceTab,isAttendance],[travelTab,isTravel],[expenseTab,isExpenses]
      ]){
        tab.setAttribute('aria-selected',String(active));
        tab.tabIndex=active?0:-1;
        tab.classList.toggle('av2-report__tab--active',active);
      }
      const workDate = dateField.input.value || defaultDate;
      paintWorkDay(workDate);
      if(isTravel){
        dailyTravel.setDate(workDate, {openInEdit: true});
        dailyTravel.panel.dataset.av2Visited='1';
        void dailyTravel.load();
      }
      if(isExpenses){
        expensesPanel.setDate?.(workDate);
        if(expensesPanel.panel.dataset.av2Visited!=='1'){
          expensesPanel.panel.dataset.av2Visited='1';
          void expensesPanel.load();
        }
      }
    }
    openTravelForDate = (dateValue) => {
      const workDate = String(dateValue || dateField.input.value || defaultDate || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(workDate) && dateField.input.value !== workDate) {
        dateField.input.value = workDate;
        acceptedReportDate = workDate;
      }
      syncWorkDayTabs(workDate, {openInEdit: true});
      showTab('travel');
      travelTab.focus();
    };
    travelShortcut.addEventListener('click',()=>{
      // Navigation only: retain all unsaved Attendance inputs without saving them.
      openTravelForDate(dateField.input.value || defaultDate);
    });
    attendanceTab.addEventListener('click',()=>showTab('attendance'));
    travelTab.addEventListener('click',()=>showTab('travel'));
    expenseTab.addEventListener('click',()=>showTab('expenses'));
    tabs.addEventListener('keydown',event=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      const tabsList=[attendanceTab,travelTab,expenseTab];
      const index=tabsList.indexOf(event.target);
      if(index<0)return;
      event.preventDefault();
      const nextIndex=event.key==='Home'?0:event.key==='End'?2:
        (index+(event.key==='ArrowLeft'?-1:1)+3)%3;
      showTab(['attendance','travel','expenses'][nextIndex]);
      tabsList[nextIndex].focus();
    });
    formArea.append(workdayBar,tabs,attendanceMonthWrap,form,historyPanel,dailyTravel.panel,expensesPanel.panel);
    showTab(initialTab === 'travel' ? 'travel' : 'attendance');
    void onReportDateChange();
  }

  Promise.all([
    getInstructorActivities(instructor.empId, defaultDate),
    getAllAuthoritySchoolList(instructor.empId),
    getOperationOptions(),
  ])
    .then(([activities, allAuthorities, operations]) => {
      instructorActivities = activities;
      assignmentAuthoritySchoolData = deriveAuthoritySchoolListFromActivities(activities);
      if (!assignmentAuthoritySchoolData.length) {
        assignmentAuthoritySchoolData = allAuthorities;
      }
      allAuthoritySchoolData = allAuthorities;
      operationOptions = operations;
    })
    .catch(() => {})
    .finally(() => {
      buildForm(prefillRecord);
    });
}

function buildAttachmentSection(pendingFiles) {
  const section = document.createElement('div');
  section.className = 'av2-attach-section';

  const label = document.createElement('p');
  label.className = 'av2-field__label';
  label.textContent = 'מסמכים מצורפים';

  const fileList = document.createElement('div');
  fileList.className = 'av2-attach-list';

  function renderFileList() {
    fileList.innerHTML = '';
    for (let i = 0; i < pendingFiles.length; i++) {
      const row = document.createElement('div');
      row.className = 'av2-attach-item';
      const name = document.createElement('span');
      name.textContent = pendingFiles[i].name;
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'av2-btn av2-btn--icon';
      delBtn.setAttribute('aria-label', 'הסר קובץ');
      delBtn.append(createIcon('x', { size: 14 }));
      delBtn.addEventListener('click', () => {
        pendingFiles.splice(i, 1);
        renderFileList();
      });
      row.append(name, delBtn);
      fileList.append(row);
    }
  }

  const uploadBtn = document.createElement('label');
  uploadBtn.className = 'av2-attach-upload-btn';
  uploadBtn.textContent = '+ הוסף קובץ';
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*,.pdf';
  fileInput.multiple = true;
  fileInput.style.display = 'none';
  fileInput.addEventListener('change', () => {
    for (const f of fileInput.files) pendingFiles.push(f);
    renderFileList();
    fileInput.value = '';
  });
  uploadBtn.append(fileInput);

  renderFileList();
  section.append(label, fileList, uploadBtn);
  return { section, refresh: renderFileList };
}
