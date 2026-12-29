import { displayName, scheduleMessages } from './shared/schedule-messages.js';
import { correctionEditor, readCorrection, bindCorrection, missingPairClock } from './review-correction.js';
import { isDelegatedActivityManager } from '../activity-policy.js';
import { describeImpact } from '../activity-removal.js';
import { createNotificationService } from '../notifications/service.js';
import { bindNotificationInbox } from '../notifications/view.js';
import { supabase } from '../supabase-client.js';
import { openPayrollControlWindow } from './shared/payroll-control-launcher.js';
import { escapeHtml } from './shared/html.js';
import { hebrewColumn, hebrewActivityType, translateApiErrorForUser } from './shared/ui-hebrew.js';
import {
  dsPageHeader,
  dsCard,
  dsScreenStack,
  dsStatusChip,
  dsEmptyState
} from './shared/layout.js';
import { showToast } from './shared/toast.js';
import {
  COURSE_ASSIGNMENT_MANAGER_APPROVAL_REQUEST_TYPE,
  loadCourseAssignmentManagerApprovalGroups,
  reviewCourseAssignmentManagerApproval
} from './shared/course-scheduling-manager-approval.js';
import {
  COURSE_MEETING_SUBSTITUTE_REQUEST_TYPE,
  loadCourseMeetingSubstituteRequestGroups,
  reviewCourseMeetingSubstituteRequest
} from './shared/course-meeting-substitute-requests.js';

/** Fields that are system/debug identifiers — hide from manager-facing cards only. */
const TECHNICAL_DISPLAY_FIELDS = new Set([
  'row_id',
  'RowID',
  'rowid',
  'id',
  'request_id',
  'source_row_id',
  'source_sheet',
  'emp_id',
  'emp_id_2',
  'authority_id',
  'school_id',
  'school_contact_id',
  'activity_name_override'
]);

const LOCAL_FIELD_LABELS = {
  billing_cancelled_meetings: 'מפגשים שבוטלו לחיוב',
  start_time: 'שעת התחלה',
  end_time: 'שעת סיום',
  contact_phone: 'טלפון איש קשר',
  contact_email: 'דוא״ל איש קשר',
  district: 'מחוז',
  activity_season: 'עונה',
  activity_domain: 'תחום',
  instruction_language: 'שפת הדרכה',
  item_type: 'סוג פריט',
  participants_count: 'מספר משתתפים',
  operations_private_notes: 'הערות תפעול',
  activity_family: 'משפחת פעילות',
  activity_no: 'מספר פעילות',
  group_number: 'מספר קבוצה',
  gefen_number: 'מספר גפ״ן',
  exists_in_gefen: 'קיים בגפ״ן',
  funding: 'מימון',
  funding_sources: 'גורמי מימון וסכומים'
};

function statusLabel(status) {
  if (status === 'pending') return 'ממתין';
  if (status === 'already_applied') return 'שינוי כבר בוצע';
  if (status === 'partial') return 'בוצע חלקית';
  if (status === 'approved') return 'אושר';
  if (status === 'rejected') return 'נדחה';
  if (status === 'conflict') return 'קונפליקט';
  return status || '—';
}

function statusVariant(status) {
  if (['approved','already_applied'].includes(status)) return 'success';
  if (status === 'rejected') return 'danger';
  if (status === 'conflict') return 'danger';
  if (status === 'pending') return 'warning';
  return 'neutral';
}

/** תאריך ISO YYYY-MM-DD → DD/MM/YYYY לתצוגה */
function formatDateDisplay(iso) {
  const s = String(iso || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-');
    return `${d}/${m}/${y}`;
  }
  const t = Date.parse(s);
  if (!Number.isNaN(t)) {
    const dt = new Date(t);
    const dd = String(dt.getDate()).padStart(2, '0');
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const yy = dt.getFullYear();
    return `${dd}/${mm}/${yy}`;
  }
  return s;
}

function formatTimeDisplay(value) {
  const s = String(value || '').trim();
  if (!s) return '';
  const match = /^(\d{1,2}):(\d{2})/.exec(s);
  if (!match) return s;
  return `${String(Number(match[1])).padStart(2, '0')}:${match[2]}`;
}

function isTechnicalDisplayField(field) {
  const f = String(field || '').trim();
  if (!f) return true;
  if (TECHNICAL_DISPLAY_FIELDS.has(f)) return true;
  // Foreign-key / system id columns (e.g. authority_id) — not business copy.
  if (/_id$/i.test(f)) return true;
  return false;
}

function hasDisplayValue(raw) {
  if (raw === null || raw === undefined) return false;
  if (typeof raw === 'boolean') return true;
  if (typeof raw === 'number') return Number.isFinite(raw);
  return String(raw).trim() !== '';
}

function fieldLabelHe(field) {
  const f = String(field || '').trim();
  if (!f) return 'שדה';
  if (/^meeting_note_\d+$/.test(f)) return 'הערה למפגש ' + (Number(f.slice(13)) + 1);
  if (f === 'course_hourly_rate') return 'תעריף שעתי';
  if (f === 'required_instructor_gender') return 'מגדר מדריך נדרש';
  if (f === 'tour_location') return 'מיקום סיור';
  if (f === 'status') return 'סטטוס פעילות';
  if (f === 'scheduling_selected_instructor') return 'מדריך שנבחר';
  if (f === 'scheduling_exception_reason') return 'סיבת החריגה';
  const m = /^date_(\d+)$/.exec(f);
  if (m) return `מפגש ${Number(m[1])}`;
  if (LOCAL_FIELD_LABELS[f]) return LOCAL_FIELD_LABELS[f];
  const label = hebrewColumn(f);
  return label === f && /[a-z_]/.test(label) ? 'פרט פעילות' : label;
}

function formatFieldValueForDisplay(fieldName, raw) {
  if (fieldName === 'billing_cancelled_meetings' && raw != null && raw !== '') {
    let slots = raw;
    if (typeof raw === 'string') {
      try { slots = JSON.parse(raw); } catch { return 'נתוני ביטול לא תקינים'; }
    }
    if (!slots || typeof slots !== 'object' || Array.isArray(slots)) return 'נתוני ביטול לא תקינים';
    return Object.entries(slots).map(([slot, date]) =>
      `מפגש ${slot} · ${formatDateDisplay(date)}`).join(', ') || 'אין מפגשים מבוטלים';
  }
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const fn = String(fieldName || '');
  if (['price','course_hourly_rate'].includes(fn) && Number.isFinite(Number(s))) return Number(s).toLocaleString('he-IL',{style:'currency',currency:'ILS'});
  if (fn === 'instruction_language') return ({he:'עברית',ar:'ערבית'})[s] || s;
  if (fn === 'required_instructor_gender') return ({male:'מדריך',female:'מדריכה',any:'ללא העדפה'})[s] || s;
  if (fn === 'start_date' || fn === 'end_date' || /^date_\d+$/.test(fn)) {
    return formatDateDisplay(s) || s;
  }
  if (fn === 'start_time' || fn === 'end_time') {
    return formatTimeDisplay(s) || s;
  }
  if (fn === 'activity_type' || fn === 'item_type') {
    const he = hebrewActivityType(s);
    return he && he !== 'לא מסווג' ? he : s;
  }
  if (fn === 'exists_in_gefen' || fn === 'activity_name_override') {
    if (s === 'true' || s === 'yes' || s === '1') return 'כן';
    if (s === 'false' || s === 'no' || s === '0') return 'לא';
  }
  return s;
}

function scheduleReport(details) {
  let report;
  try { report = JSON.parse(details); } catch { return {}; }
  return {
    blockers: Array.isArray(report?.scheduleBlockers) ? report.scheduleBlockers : [],
    warnings: Array.isArray(report?.scheduleWarnings) ? report.scheduleWarnings : [],
    historicalDates: Array.isArray(report?.historicalDates) ? report.historicalDates : []
  };
}

export function reviewScheduleConflictLines(details) {
  return scheduleLines(scheduleReport(details).blockers || []);
}

const availabilityCode = 'scheduling_instructor_unavailable';

function availabilityLine(w, times) {
  const labels = {
    new: 'חריגת זמינות חדשה', unchanged: 'חריגת זמינות קיימת', reduced: 'חריגת זמינות שהצטמצמה',
    worsened: 'חריגת זמינות שהוחמרה', changed: 'שינוי בשעות החריגה', retrospective: 'שינוי במפגש שהסתיים',
    restricted: 'מגבלת זמינות', recheck: 'נדרשת בדיקת זמינות מלאה', unverified: 'לא ניתן לאמת את הזמינות'
  };
  const availabilityWindow = w.availableStart && w.availableEnd
    ? `זמינות \u2066${formatTimeDisplay(w.availableStart)}–${formatTimeDisplay(w.availableEnd)}\u2069`
    : w.available === false ? 'אין זמינות ביום זה' : '';
  return [formatDateDisplay(w.date), labels[w.change] || 'חריגת זמינות', w.instructor,
    times && `מפגש \u2066${times}\u2069`, w.exception && 'חריג לתאריך זה', availabilityWindow,
    w.earlyMinutes > 0 && `${w.earlyMinutes} דקות לפני תחילת הזמינות`,
    w.lateMinutes > 0 && `${w.lateMinutes} דקות אחרי סיום הזמינות`].filter(Boolean).join(' · ');
}

export function scheduleLines(rows) {
  const changes = {
    unchanged: 'חפיפה קיימת ללא שינוי', reduced: 'חפיפה קיימת שהצטמצמה',
    worsened: 'חפיפה שהוחמרה', new: 'חפיפה חדשה', changed: 'שעות החפיפה השתנו',
    recheck: 'נדרשת בדיקה מלאה בעקבות שינוי בפרטי הפעילות',
    unverified: 'לא ניתן לאמת שהחפיפה נשארה ללא שינוי'
  };
  const reasons = {
    scheduling_conflict_detected: 'חפיפה בשיבוץ המדריך',
    scheduling_full_day_tour_conflict: 'סיור יום מלא חוסם שיבוץ נוסף',
    scheduling_transition_insufficient: 'זמן המעבר בין הפעילויות אינו מספיק',
    scheduling_school_calendar_blocked: 'התאריך חסום בלוח בית הספר',
    scheduling_saturday_blocked: 'שיבוץ בשבת חסום לבית הספר',
    scheduling_friday_not_allowed: 'המדריך אינו משובץ בימי שישי',
    scheduling_instructor_unavailable: 'המדריך אינו זמין בשעות המפגש',
    scheduling_course_blocked: 'התוכנית חסומה לשיבוץ המדריך',
    scheduling_authority_blocked: 'הרשות חסומה לשיבוץ המדריך',
    scheduling_language_mismatch: 'שפת ההדרכה אינה תואמת',
    scheduling_gender_mismatch: 'השיבוץ אינו תואם לדרישת מגדר המדריך',
    instructor_inactive: 'המדריך אינו פעיל',
    scheduling_activity_not_open: 'הפעילות אינה פתוחה לשיבוץ'
  };
  return rows.map(w => {
    const times = w.startTime && w.endTime
      ? `${formatTimeDisplay(w.startTime)}–${formatTimeDisplay(w.endTime)}` : '';
    if (w.code === availabilityCode && w.change) return availabilityLine(w, times);
    const editedTimes = w.editedStart && w.editedEnd
      ? `${formatTimeDisplay(w.editedStart)}–${formatTimeDisplay(w.editedEnd)}` : '';
    if (w.change) {
      const previous = w.previousStart && w.previousEnd && (w.previousStart !== w.editedStart || w.previousEnd !== w.editedEnd)
        ? `לפני העריכה \u2066${formatTimeDisplay(w.previousStart)}–${formatTimeDisplay(w.previousEnd)}\u2069` : '';
      return [formatDateDisplay(w.date), changes[w.change], w.instructor, w.editedActivity, w.editedSchool,
        editedTimes && `\u2066${editedTimes}\u2069`, previous, `מול ${displayName(w.activityName) || 'פעילות נוספת'}`,
        w.school, times && `\u2066${times}\u2069`].filter(Boolean).join(' · ');
    }
    return [reasons[w.code] || 'יש לבדוק את השיבוץ', w.activityName,
      w.school, formatDateDisplay(w.date), times].filter(Boolean).join(' · ');
  });
}

const groupedSchedule = rows => scheduleMessages(rows, row => scheduleLines([row])[0]);

export async function confirmDirectSchedule({blockers = [], warnings = []}) {
  const dialog = document.createElement('dialog');
  dialog.dir = 'rtl';
  dialog.style.cssText = 'width:min(92vw,34rem);box-sizing:border-box;max-height:85dvh;overflow:auto;overflow-wrap:anywhere;border:0;border-radius:16px;padding:20px;font:inherit;line-height:1.5';
  const blocked = blockers.length > 0;
  dialog.innerHTML = `<form method="dialog"><strong>${blocked ? 'השמירה נחסמה' : 'אפשר לשמור עם החריגות הקיימות'}</strong>
    <p>${blocked ? 'יש לתקן את המועדים או לבחור מדריך מתאים בשיבוצים.' : 'השינוי אינו מחמיר את החריגות. ניתן לטפל בהן בשיבוצים.'}</p>
    ${groupedSchedule(blocked ? blockers : warnings)}
    <button class="ds-btn" value="cancel" autofocus>חזרה לעריכה</button>
    ${blocked ? '' : '<button class="ds-btn ds-btn--primary" value="save">שמירת השינוי</button>'}</form>`;
  document.body.append(dialog);
  try {
    const closed = new Promise(resolve => dialog.addEventListener('close',resolve,{once:true}));
    dialog.showModal();
    await closed;
    return !blocked && dialog.returnValue === 'save';
  } finally { dialog.remove(); }
}

function displayOldNew(fieldName, oldVal, newVal) {
  const oldDisp = formatFieldValueForDisplay(fieldName, oldVal);
  const newDisp = formatFieldValueForDisplay(fieldName, newVal);
  return {
    oldHtml: oldDisp ? escapeHtml(oldDisp) : '<span class="ds-muted">לא הוגדר</span>',
    newHtml: newDisp ? escapeHtml(newDisp) : '<span class="ds-muted">נמחק / ריק</span>'
  };
}

/** Scheduling cards may still show emp_id; edit/create cards pass includeEmpId=false. */
function instructorLine(activity, { includeEmpId = false } = {}) {
  if (!activity) return '';
  const n1 = String(activity.instructor_name || '').trim();
  const n2 = String(activity.instructor_name_2 || '').trim();
  const e1 = String(activity.emp_id || '').trim();
  const e2 = String(activity.emp_id_2 || '').trim();
  const parts = [];
  if (n1) parts.push(includeEmpId && e1 ? `${n1} (${e1})` : n1);
  else if (includeEmpId && e1) parts.push(e1);
  if (n2) parts.push(includeEmpId && e2 ? `${n2} (${e2})` : n2);
  else if (includeEmpId && e2) parts.push(e2);
  return parts.join(' · ');
}

function requestTypeLabel(type) {
  if (type === 'delete_activity') return 'בקשת מחיקת פעילות';
  const requestType = String(type || '');
  if (requestType === 'create_activity') return 'בקשה להוספת פעילות';
  if (requestType === COURSE_ASSIGNMENT_MANAGER_APPROVAL_REQUEST_TYPE) return 'אישור חריגה בשיבוץ';
  if (requestType === COURSE_MEETING_SUBSTITUTE_REQUEST_TYPE) return 'בקשת החלפה חד־פעמית';
  return 'בקשת עריכה';
}

function activityTypeDisplay(raw) {
  const activityTypeRaw = String(raw || '').trim();
  if (!activityTypeRaw) return '';
  const he = hebrewActivityType(activityTypeRaw);
  return he && he !== 'לא מסווג' ? he : activityTypeRaw;
}

function metaItem(label, value) {
  const v = String(value || '').trim();
  if (!v) return '';
  return `<p><span class="ds-muted">${escapeHtml(label)}:</span> ${escapeHtml(v)}</p>`;
}

function visibleChangeFields(fields, { isCreateRequest }) {
  const list = Array.isArray(fields) ? fields : [];
  return list.filter((f) => {
    const name = String(f?.field_name || '').trim();
    if (!name || isTechnicalDisplayField(name)) return false;
    if (isCreateRequest) return hasDisplayValue(f?.new_value);
    return true;
  });
}

function requesterFooterHtml(group) {
  const name = String(group.requested_by_name || '').trim();
  const when = formatDateDisplay(group.requested_at) || String(group.requested_at || '').trim();
  const who = name || 'לא צוין';
  return `
    <div class="ds-er-footer" dir="rtl">
      <p class="ds-er-requester-line">
        <span class="ds-muted">נשלח על ידי:</span>
        ${escapeHtml(who)}
      </p>
      ${when ? `<p class="ds-er-request-date"><span class="ds-muted">תאריך הבקשה:</span> ${escapeHtml(when)}</p>` : ''}
    </div>
  `;
}

export function renderGroup(group, canReview, {readOnly=false,canCorrect=false}={}) {
  const activity = group.activity || null;
  const requestType = String(group.request_type || '');
  const isCreateRequest = requestType === 'create_activity';
  const removal = requestType === 'delete_activity';
  const edit = requestType === 'edit_activity';
  const displayStatus = edit && isOpen(group) ? group.edit_state || group.status : group.status;
  const conflict = edit && displayStatus === 'conflict';
  const closeOnly = edit && isOpen(group) && displayStatus === 'already_applied';
  const compare = conflict || closeOnly || displayStatus === 'partial';
  const isSchedulingApproval = requestType === COURSE_ASSIGNMENT_MANAGER_APPROVAL_REQUEST_TYPE;
  const isMeetingSubstituteRequest = requestType === COURSE_MEETING_SUBSTITUTE_REQUEST_TYPE;
  const hasActivity = Boolean(activity);
  const titleName = String((isSchedulingApproval ? activity?.activity_name : group.activity_name) || activity?.activity_name || '').trim() || 'פעילות ללא שם';
  const activityType = activityTypeDisplay(
    isCreateRequest ? group?.requested_payload?.activity_type : activity?.activity_type
  );
  const authority = String((isSchedulingApproval ? activity?.authority : group.authority) || activity?.authority || '').trim();
  const school = String((isSchedulingApproval ? activity?.school : group.school) || activity?.school || '').trim();
  const manager = String((isCreateRequest ? group?.requested_payload?.activity_manager : activity?.activity_manager) || '').trim();
  const fallbackDate = isCreateRequest ? group?.requested_payload?.date_1 : activity?.date_1;
  const startD = formatDateDisplay(String((isCreateRequest ? group?.requested_payload?.start_date : activity?.start_date) || fallbackDate || '').trim());
  const endD = formatDateDisplay(String((isCreateRequest ? group?.requested_payload?.end_date : activity?.end_date) || '').trim());
  const startEnd = startD && endD && startD !== endD ? `${startD} — ${endD}` : (startD || endD || '');
  const startTime = formatTimeDisplay(isCreateRequest ? group?.requested_payload?.start_time : activity?.start_time);
  const endTime = formatTimeDisplay(isCreateRequest ? group?.requested_payload?.end_time : activity?.end_time);
  const activityTimes = [startTime, endTime].filter(Boolean).join('–');

  const canApprove = !readOnly && ((isSchedulingApproval || isMeetingSubstituteRequest)
    ? group.status === 'pending' && group.can_approve === true
    : canReview && (group.status === 'pending' || (edit && group.status === 'conflict')) && group.can_approve !== false && (!removal || group.can_approve === true));
  const actionsHtml = removal && group.impact_unavailable && canApprove
    ? `<p role="alert">לא ניתן לבדוק שיוכים כרגע. יש לרענן לפני אישור.</p><button type="button" data-action="reject" data-request-id="${escapeHtml(group.request_id)}">דחייה</button>`
    : canApprove ? `
    ${canCorrect && edit && activity && !conflict && !closeOnly ? correctionEditor(group) : ''}
    <div class="ds-er-actions">
      <button type="button" class="ds-btn ds-btn--success ds-btn--sm" data-action="${closeOnly ? 'close-applied' : 'approve'}" data-request-id="${escapeHtml(group.request_id)}">${closeOnly
        ? 'סגירה – שינוי כבר בוצע' : conflict ? 'בדיקה ואישור מחדש' : displayStatus === 'partial' ? 'אישור יתר השינויים' : 'אישור'}</button>
      <button type="button" class="ds-btn ds-btn--danger ds-btn--sm" data-action="reject" data-request-id="${escapeHtml(group.request_id)}">${conflict ? 'דחייה והחזרה להגשה מחדש' : 'דחייה'}</button>
    </div>
  ` : '';

  const reviewerNoteHtml = group.review_note ? `
    <p class="ds-er-reviewer-note"><span class="ds-muted">הערת סוקר:</span> ${escapeHtml(group.review_note)}</p>
  ` : '';

  if (isMeetingSubstituteRequest) {
    const payload = group?.requested_payload || {};
    const action = String(payload.action || 'set');
    const meetingDate = formatDateDisplay(payload.meeting_date) || String(payload.meeting_date || '—');
    const currentInstructor = String(payload.expected_current_instructor_name || payload.expected_current_emp_id || '—');
    const requestedInstructor = action === 'clear'
      ? 'ביטול ההחלפה והחזרה למדריך הקבוע'
      : String(payload.substitute_instructor_name || payload.substitute_emp_id || '—');
    const schedulingSummary = [activityType, school, authority].filter(Boolean).join(' · ') || '—';

    return `
    <article class="ds-er-group" data-requested-date="${escapeHtml(group.requested_at || '')}" data-status="${escapeHtml(group.status || '')}" data-request-id="${escapeHtml(group.request_id)}" data-request-type="${escapeHtml(requestType)}">
      <header class="ds-er-card-head">
        <h3 class="ds-er-card-title">${escapeHtml(requestTypeLabel(requestType))}: ${escapeHtml(titleName)}</h3>
        <div>${dsStatusChip(statusLabel(displayStatus), statusVariant(displayStatus))}</div>
      </header>
      <div class="ds-er-meta-grid" dir="rtl">
        <p><span class="ds-muted">פעילות:</span> <strong>${escapeHtml(schedulingSummary)}</strong></p>
        <p><span class="ds-muted">מפגש:</span> <strong>${escapeHtml(meetingDate)}</strong></p>
        <p><span class="ds-muted">מדריך נוכחי:</span> <strong>${escapeHtml(currentInstructor)}</strong></p>
        <p><span class="ds-muted">עדכון מבוקש:</span> <strong>${escapeHtml(requestedInstructor)}</strong></p>
      </div>
      ${requesterFooterHtml(group)}
      ${actionsHtml}
    </article>
  `;
  }

  if (isSchedulingApproval) {
    const requestedInstructor = instructorLine(activity, { includeEmpId: true }) || '—';
    const exceptionReason = String(
      (group.fields || []).find((field) => field?.field_name === 'scheduling_exception_reason')?.new_value
      || group?.requested_payload?.exception_reason
      || 'חריגה מכללי השיבוץ'
    ).trim();
    const schedulingSummary = [activityType, school, authority].filter(Boolean).join(' · ') || '—';
    const timeHtml = activityTimes
      ? ` · <span dir="ltr">${escapeHtml(activityTimes)}</span>`
      : '';

    return `
    <article class="ds-er-group" data-requested-date="${escapeHtml(group.requested_at || '')}" data-status="${escapeHtml(group.status || '')}" data-request-id="${escapeHtml(group.request_id)}" data-request-type="${escapeHtml(requestType)}">
      <header class="ds-er-card-head">
        <h3 class="ds-er-card-title">${escapeHtml(requestTypeLabel(requestType))}: ${escapeHtml(titleName)}</h3>
        <div>${dsStatusChip(statusLabel(displayStatus), statusVariant(displayStatus))}</div>
      </header>
      <div class="ds-er-meta-grid" dir="rtl">
        <p><span class="ds-muted">פעילות:</span> <strong>${escapeHtml(schedulingSummary)}</strong></p>
        <p><span class="ds-muted">מועד:</span> <strong>${escapeHtml(startEnd || '—')}</strong>${timeHtml}</p>
        <p><span class="ds-muted">מדריך מבוקש:</span> <strong>${escapeHtml(requestedInstructor)}</strong></p>
      </div>
      <div class="ds-er-warn ds-er-exception-warning" role="note">
        <strong>סיבת החריגה:</strong> ${escapeHtml(exceptionReason)}
      </div>
      <p class="ds-er-requester-line" dir="rtl">
        <span class="ds-muted">נשלח על ידי:</span>
        ${escapeHtml(group.requested_by_name || group.requested_by_user_id || '—')}
        <span class="ds-muted"> · </span>
        ${escapeHtml(formatDateDisplay(group.requested_at) || String(group.requested_at || '—'))}
      </p>
      ${reviewerNoteHtml}
      ${actionsHtml}
    </article>
  `;
  }

  const warnIncomplete = (!hasActivity && !isCreateRequest)
    ? `<div class="ds-er-warn" role="alert">לא נמצאו פרטי פעילות מלאים לבדיקה — לא ניתן לאשר עד שנטענת הפעילות מהמערכת.</div>`
    : '';

  const instructorNames = instructorLine(
    isCreateRequest ? (group.requested_payload || {}) : activity,
    { includeEmpId: false }
  );

  const metaHtml = [
    metaItem('מספר פעילות', activity?.activity_no || group.requested_payload?.activity_no),
    metaItem('רשות', authority),
    metaItem('בית ספר', school),
    metaItem('סוג פעילות', activityType),
    metaItem('מדריך', instructorNames),
    metaItem('מנהל פעילות', manager),
    metaItem('תאריך', startEnd),
    metaItem('שעות', activityTimes && `\u2066${activityTimes}\u2069`)
  ].filter(Boolean).join('');

  const changeFields = visibleChangeFields(group.fields, { isCreateRequest });
  const fieldsRows = changeFields.map((f) => {
    const { oldHtml, newHtml } = displayOldNew(f.field_name, f.old_value, f.new_value);
    if (isCreateRequest) {
      return `
    <tr>
      <td class="ds-er-field-name">${escapeHtml(fieldLabelHe(f.field_name))}</td>
      <td class="ds-er-new">${newHtml}</td>
    </tr>`;
    }
    return `
    <tr>
      <td class="ds-er-field-name">${escapeHtml(fieldLabelHe(f.field_name))}${f.conflicting ? ' · קונפליקט' : f.already_applied && !closeOnly ? ' · כבר בוצע' : ''}</td>
      <td class="ds-er-old">${oldHtml}</td>
      ${compare ? `<td>${displayOldNew(f.field_name,Object.hasOwn(f,'current_value') ? f.current_value : f.old_value,'').oldHtml}</td>` : '<td class="ds-er-arrow">→</td>'}
      <td class="ds-er-new">${newHtml}</td>
    </tr>`;
  }).join('');

  const sectionTitle = isCreateRequest ? 'פרטי הפעילות המבוקשת' : 'מה מבוקש לשנות?';
  const tableHead = isCreateRequest
    ? '<tr><th>שדה</th><th>ערך</th></tr>'
    : compare ? '<tr><th>שדה</th><th>מקורי</th><th>כעת במערכת</th><th>מבוקש</th></tr>'
    : '<tr><th>שדה</th><th>ערך נוכחי</th><th></th><th>ערך מבוקש</th></tr>';
  const requiresLanguageSelection = isCreateRequest
    && String(group?.requested_payload?.activity_season || '').trim() === 'school_2027'
    && !['he', 'ar'].includes(String(group?.requested_payload?.instruction_language || '').trim());
  const languageSelectionHtml = requiresLanguageSelection ? `
    <label class="ds-er-language-selection" dir="rtl">
      <strong>שפת הדרכה — חובה לבחור לפני האישור</strong>
      <select class="ds-input" data-approval-language aria-label="שפת הדרכה לאישור פעילות">
        <option value="">בחרו שפת הדרכה</option>
        <option value="he">עברית</option>
        <option value="ar">ערבית</option>
      </select>
    </label>
  ` : '';

  const fieldsTableHtml = changeFields.length ? `
      <h4 class="ds-er-section-title">${sectionTitle}</h4>
      <div class="ds-table-wrap ds-er-fields-wrap">
        <table class="ds-table ds-er-fields-table${compare ? ' ds-er-comparison' : ''}${isCreateRequest ? ' ds-er-fields-table--create' : ''}">
          <thead>${tableHead}</thead>
          <tbody>${fieldsRows}</tbody>
        </table>
      </div>
  ` : `
      <h4 class="ds-er-section-title">${sectionTitle}</h4>
      <p class="ds-er-empty-changes ds-muted">אין פרטים להצגה</p>
  `;

  return `
    <article class="ds-er-group" data-requested-date="${escapeHtml(group.requested_at || '')}" data-status="${escapeHtml(group.status || '')}" data-request-id="${escapeHtml(group.request_id)}" data-request-type="${escapeHtml(requestType)}">
      <header class="ds-er-card-head">
        <div class="ds-er-card-heading">
          <p class="ds-er-card-kicker">${escapeHtml(requestTypeLabel(requestType))}</p>
          <h3 class="ds-er-card-title">${escapeHtml(titleName)}</h3>
        </div>
        <div>${dsStatusChip(statusLabel(displayStatus), statusVariant(displayStatus))}</div>
      </header>
      ${metaHtml ? `<div class="ds-er-meta-grid" dir="rtl">${metaHtml}</div>` : ''}
      ${warnIncomplete}
      ${languageSelectionHtml}
      ${requesterFooterHtml(group)}
      ${group.request_note ? `<p><strong>${removal ? 'סיבת מחיקה' : 'הערה'}</strong> ${escapeHtml(group.request_note)}</p>` : ''}
      ${group.proposal_conversion_item ? '<p>יצירת קבוצות לפי שורת הצעה</p>' : ''}
      ${removal ? (group.removal_impact ? `<p>${escapeHtml(describeImpact(group.removal_impact))}</p>` : '') : fieldsTableHtml}
      ${reviewerNoteHtml}
      <div data-review-blockers role="alert"></div>
      ${actionsHtml}
    </article>
  `;
}

const OPEN_STATUSES = new Set(['pending','open','awaiting approval','awaiting_approval']);
function isOpen(group) {
  if (group?.request_type === 'edit_activity' && group.status === 'conflict') return true;
  return OPEN_STATUSES.has(String(group?.status || '').trim());
}
export function approvalViewBuckets(data) {
  const groups=Array.isArray(data?.groups) ? data.groups : [];
  const valid=groups.filter(group=>
    ['delete_activity','create_activity'].includes(group?.request_type)
    || String(group?.request_type || '')===COURSE_ASSIGNMENT_MANAGER_APPROVAL_REQUEST_TYPE
    || String(group?.request_type || '')===COURSE_MEETING_SUBSTITUTE_REQUEST_TYPE
    || (Array.isArray(group?.fields) && group.fields.length>0)
  );
  const id=String(data?.currentUserId || '').trim();
  const canReview=!!data?.canReviewWorkflow || !!data?.canReview;
  const own=valid.filter(g=>id && String(g.requested_by_user_id||'').trim()===id)
    .sort((a,b)=>String(b.requested_at||'').localeCompare(String(a.requested_at||'')));
  const incoming=canReview?valid.filter(g=>
    isOpen(g) && (g.request_type !== 'delete_activity' || g.can_approve === true)
    && (!id || String(g.requested_by_user_id||'').trim()!==id || (g.can_approve && ['edit_activity','create_activity','delete_activity'].includes(g.request_type)))
    && (data?.canReview || (String(g.request_type||'')===COURSE_MEETING_SUBSTITUTE_REQUEST_TYPE
        && g.can_approve===true))
  ):[];
  return {incoming,ownOpen:own.filter(isOpen),ownResolved:own.filter(g=>!isOpen(g)).slice(0,30)};
}
export const editRequestsScreen = {
  cancellableLoad: true,
  async load({ api, state, signal }) {
    const base = await (signal ? api.editRequests({ signal }) : api.editRequests());
    if (signal?.aborted) throw new Error('route_load_cancelled');
    const baseGroups = Array.isArray(base?.groups) ? base.groups : [];
    const role = String(state?.user?.role || '').trim();
    const canApproveSubstitute = !isDelegatedActivityManager(state.user)
      && (role === 'admin' || role === 'operation_manager');
    const [schedulingGroups, substituteGroups] = await Promise.all([
      loadCourseAssignmentManagerApprovalGroups(),
      loadCourseMeetingSubstituteRequestGroups({ canApprove: canApproveSubstitute })
    ]);
    const byId = new Map();
    for (const group of [...baseGroups,...schedulingGroups,...substituteGroups]) {
      const id = String(group?.request_id || '').trim();
      if (id) byId.set(id,group);
    }
    return {
      ...base,
      canCorrect: !!base.canReview && role === 'admin' && String(state.user.user_id) === '8000',
      canReviewWorkflow:!!base.canReview || canApproveSubstitute,
      currentUserId: String(state?.user?.user_id || '').trim(),
      groups: [...byId.values()]
    };
  },
  render(data) {
    const {incoming,ownOpen,ownResolved}=approvalViewBuckets(data);
    const canReview=!!data?.canReviewWorkflow || !!data?.canReview;
    const legacy = (rows, review, readOnly = false) => rows.map(g => renderGroup(g,review,{readOnly,canCorrect:data?.canCorrect})).join('');
    return dsScreenStack(`
      ${dsPageHeader('אישורים')}
      <section data-notification-inbox data-incoming-count="${incoming.length}" data-sent-count="${ownOpen.length}" dir="rtl">
        <div class="ds-er-status-overview" aria-label="סטטוס האישורים">
          <span>ממתינים לטיפולי <strong data-notification-task-count>${incoming.length}</strong></span>
          <span>עדכונים חדשים <strong data-notification-unread-count>0</strong></span>
          <span>בקשות ששלחתי <strong>${ownOpen.length}</strong></span>
        </div>
        <div class="ds-notification-tabs" role="tablist" aria-label="סוגי אישורים">
          <button class="ds-btn" type="button" role="tab" id="approvals-pending-tab" data-notification-tab="pending" aria-controls="approvals-pending" aria-selected="true">ממתינים לטיפולי</button>
          <button class="ds-btn" type="button" role="tab" id="approvals-updates-tab" data-notification-tab="updates" aria-controls="approvals-updates" aria-selected="false">עדכונים</button>
          <button class="ds-btn" type="button" role="tab" id="approvals-history-tab" data-notification-tab="history" aria-controls="approvals-history" aria-selected="false">היסטוריה</button>
        </div>
        <section role="tabpanel" id="approvals-pending" aria-labelledby="approvals-pending-tab" data-notification-panel="pending">
          <div data-notification-issues></div>
          <div data-notification-tasks></div>
          <div class="ds-er-list" data-er-incoming>${legacy(incoming,canReview)}</div>
          <p class="ds-notification-empty" data-notification-empty${incoming.length ? ' hidden' : ''}>אין כרגע משימות הממתינות לטיפולך.</p>
        </section>
        <section role="tabpanel" id="approvals-updates" aria-labelledby="approvals-updates-tab" data-notification-panel="updates" hidden>
          <div data-notification-updates><p>טוען עדכונים…</p></div>
          ${ownOpen.length ? `<details class="ds-notification-sent"><summary>בקשות ששלחתי — ממתינות למענה (${ownOpen.length})</summary><div class="ds-er-list" data-er-sent-pending>${legacy(ownOpen,false,true)}</div></details>` : ''}
        </section>
        <section role="tabpanel" id="approvals-history" aria-labelledby="approvals-history-tab" data-notification-panel="history" hidden>
          <div class="ds-filter-bar ds-notification-filters">
            <label>סוג תהליך<select class="ds-input" data-notification-filter="domain"><option value="">הכול</option><option value="personal_report">דוחות אישיים</option><option value="attendance">נוכחות</option><option value="proposal">הצעות מחיר</option><option value="edit_request">בקשות עריכה</option></select></label>
            <label>מתאריך<input class="ds-input" type="date" data-notification-filter="from"></label>
            <label>עד תאריך<input class="ds-input" type="date" data-notification-filter="to"></label>
          </div>
          <div data-notification-history></div>
          ${ownResolved.length ? `<div data-notification-legacy-history><h2 class="ds-card__title">בקשות עריכה שטופלו</h2><div class="ds-er-list" data-er-sent-resolved>${legacy(ownResolved,false,true)}</div></div>` : ''}
        </section>
      </section>
    `);
  },
  bind({ root, api, state, rerender, clearScreenDataCache }) {
    if (!root) return;
    const service = createNotificationService(supabase);
    bindNotificationInbox({ root, service, state, openAttendance: openPayrollControlWindow,
      refreshCounts: () => document.dispatchEvent(new CustomEvent('app:notifications-refresh')) });

    const cancelPreview = new WeakMap();
    root.querySelectorAll('[data-action]').forEach((btn) => {
      let scheduleAck;
      const originalLabel = btn.textContent;
      const card = btn.closest('.ds-er-group');
      const editor = card?.querySelector('[data-correction]');
      if (editor && btn.dataset.action === 'approve') {
        cancelPreview.set(editor, bindCorrection(editor,
          (correction, signal) => api.previewReviewCorrection(btn.dataset.requestId, correction, signal),
          () => {
            scheduleAck = undefined;
            btn.textContent = originalLabel;
            card.querySelector('[data-review-blockers]')?.replaceChildren();
          },
          error => reviewScheduleConflictLines(error.cause?.details).join(' · ')
            || (error.message === 'existing_schedule_conflicts'
              ? 'נדרש אישור חריגות קיימות. לחצו על אישור להצגת הפרטים.'
              : translateApiErrorForUser(error.message))));
      }
      btn.addEventListener('click', async () => {
        const action = btn.dataset.action;
        const requestId = btn.dataset.requestId;
        if (!requestId || !action) return;

        const status = action === 'approve' ? 'approved' : action === 'close-applied' ? 'already_applied' : 'rejected';
        const groupEl = btn.closest('.ds-er-group');
        const requestType = groupEl?.dataset.requestType || '';
        const isSchedulingApproval = requestType === COURSE_ASSIGNMENT_MANAGER_APPROVAL_REQUEST_TYPE;
        const isMeetingSubstituteRequest = requestType === COURSE_MEETING_SUBSTITUTE_REQUEST_TYPE;
        const languageSelect = groupEl?.querySelector('[data-approval-language]');
        if (status === 'approved' && languageSelect && !['he', 'ar'].includes(languageSelect.value)) {
          showToast('כדי לאשר את הפעילות יש לבחור שפת הדרכה: עברית או ערבית', 'error');
          languageSelect.focus();
          return;
        }
        const reviewOptions = { request_type:requestType, instruction_language:languageSelect?.value };
        if (status === 'approved' && editor) {
          const missing = missingPairClock(editor);
          if (missing) {
            editor.open = true;
            editor.querySelector('output').textContent = 'יש להזין שעות התחלה וסיום לשני המפגשים באותו תאריך.';
            missing.focus();
            return;
          }
          reviewOptions.correction = readCorrection(editor);
        }
        if (scheduleAck) reviewOptions.scheduleAck = scheduleAck;
        if (!isSchedulingApproval && !isMeetingSubstituteRequest && status === 'rejected') {
          reviewOptions.note = window.prompt('נימוק לדחייה (לא חובה)', '');
          if (reviewOptions.note === null) return;
        }
        if (requestType === 'delete_activity' && status === 'approved' && !window.confirm('לאשר את הבקשה ולמחוק את הפעילות לצמיתות?')) return;
        const controls = editor ? [...card.querySelectorAll('[data-action]:enabled')] : [btn];
        if (editor) {
          cancelPreview.get(editor)?.();
          editor.querySelector('fieldset').disabled = true;
        }
        controls.forEach(control => { control.disabled = true; });

        try {
          if (card?.dataset.verifyStatus) {
            const current = await api.reviewRequestStatus(requestId);
            if (current !== 'pending') {
              clearScreenDataCache?.();
              card.remove();
              rerender?.();
              return;
            }
            delete card.dataset.verifyStatus;
          }
          const reviewed = isSchedulingApproval
            ? await reviewCourseAssignmentManagerApproval(requestId, status)
            : (isMeetingSubstituteRequest
              ? await reviewCourseMeetingSubstituteRequest(requestId, status)
              : await api.reviewEditRequest(requestId, status, reviewOptions));

          if (reviewed?.status === 'conflict') {
            groupEl?.remove();
            clearScreenDataCache?.();
            showToast(requestType === 'edit_activity' ? 'הפעילות השתנתה. יש לבדוק את הערכים ולהחזיר להגשה מחדש.' : 'הטיוטה השתנתה או בוטלה ולכן הבקשה אינה תקפה עוד', 'error');
            rerender?.();
            return;
          }

          groupEl?.remove();
          clearScreenDataCache?.();
          try { document.dispatchEvent(new CustomEvent('app:edit-requests-updated')); } catch (_) { /* ignore */ }
          if (reviewed?.status === 'already_applied') {
            showToast('הבקשה נסגרה. השינוי כבר בוצע בפעילות.', 'success');
          } else if (isSchedulingApproval) {
            showToast(status === 'approved' ? 'הבקשה אושרה. ניתן להשלים את השיבוץ.' : 'הבקשה נדחתה', 'success');
          } else if (isMeetingSubstituteRequest) {
            showToast(status === 'approved' ? 'הבקשה אושרה וההחלפה עודכנה במפגש' : 'הבקשה נדחתה', 'success');
          } else {
            showToast(status === 'approved' ? 'הבקשה אושרה והשינוי נשמר בפעילויות' : 'הבקשה נדחתה', 'success');
          }
          rerender?.();
        } catch (err) {
          if (card && !isSchedulingApproval && !isMeetingSubstituteRequest && (err.cause?.code === '57014' || /timeout|timed out|failed to fetch/i.test(err.message))) {
            card.dataset.verifyStatus = 'true';
          }
          if (err.message === 'activity_edit_preview_changed') {
            clearScreenDataCache?.();
            showToast(translateApiErrorForUser(err.message), 'error');
            rerender?.();
            return;
          }
          const panel = groupEl?.querySelector('[data-review-blockers]');
          if (scheduleAck) {
            scheduleAck = undefined;
            btn.textContent = originalLabel;
          }
          const { blockers = [], warnings = [], historicalDates = [] } = scheduleReport(err.cause?.details);
          if (panel && (blockers.length || warnings.length)) {
            panel.replaceChildren();
            const append = (tag, text) => {
              const node = document.createElement(tag);
              node.textContent = text;
              panel.append(node);
              return node;
            };
            if (blockers.length) {
              append('strong', 'האישור נחסם');
              panel.insertAdjacentHTML('beforeend',groupedSchedule(blockers));
            }
            if (warnings.length) {
              const availability = warnings.filter(w => w.code === availabilityCode);
              const overlaps = warnings.filter(w => w.code !== availabilityCode);
              if (overlaps.length) {
                append('strong', `חפיפות קיימות לטיפול בשיבוצים (${overlaps.length})`);
                panel.insertAdjacentHTML('beforeend',groupedSchedule(overlaps));
              }
              if (availability.length) {
                append('strong', `חריגות זמינות קיימות (${availability.length})`);
                panel.insertAdjacentHTML('beforeend',groupedSchedule(availability));
              }
              if (!blockers.length && err.message === 'existing_schedule_conflicts' && status === 'approved') {
                append('p', availability.length
                  ? 'ניתן לאשר את העריכה ולטפל בחריגות הקיימות בנפרד.'
                  : 'העריכה אינה יוצרת או מחמירה חפיפות. אפשר לאשר את השינוי ולטפל בחפיפות בנפרד.');
                scheduleAck = warnings;
                btn.textContent = availability.length ? 'אישור השינוי עם החריגות הקיימות' : 'אישור השינוי עם החפיפות הקיימות';
              }
            }
            if (historicalDates.length) {
              append('p', `מפגשי עבר ללא שינוי שאינם חוסמים את האישור (${historicalDates.length})`);
            }
            panel.scrollIntoView?.({block: 'nearest'});
          } else {
            panel?.replaceChildren();
            if (editor && card.dataset.verifyStatus) {
              editor.querySelector('output').textContent = 'האישור לא אומת. התיקונים נשמרו במסך. בניסיון הבא נבדוק תחילה את מצב הבקשה.';
            } else showToast(translateApiErrorForUser(err.message), 'error');
          }
        } finally {
          if (editor) editor.querySelector('fieldset').disabled = false;
          controls.forEach(control => { control.disabled = false; });
        }
      });
    });
  }
};
