import { activityMeetingCheckpoints } from './activity-meeting-checkpoints.js';
import { activityInstructorAssignmentState } from './activity-instructor-filter.js';
import { escapeHtml } from './html.js';
import { formatDateHe } from './format-date.js';

const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' });

export function managementToday(now = new Date()) {
  const parts = dayFormatter.formatToParts(now);
  return ['year', 'month', 'day'].map((key) => parts.find((p) => p.type === key).value).join('-');
}

function dateKey(value) {
  const date = String(value || '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
}

/** Preserve numbered slots, including gaps and repeated dates. */
export function activityManagementMeetingSlots(row = {}) {
  const numbered = Array.from({ length: 35 }, (_, i) => ({
    date: dateKey(row['date_' + (i + 1)] || row['Date' + (i + 1)]), meetingNo: i + 1
  }));
  if (numbered.some((item) => item.date)) return numbered.filter((item) => item.date);
  if (Array.isArray(row.meeting_schedule) && row.meeting_schedule.length) {
    return row.meeting_schedule.map((item, index) => ({
      date: dateKey(item?.date), meetingNo: Number(item?.slot) || index + 1
    })).filter((item) => item.date);
  }
  const dates = Array.isArray(row.meeting_dates) && row.meeting_dates.length ? row.meeting_dates
    : Array.isArray(row.date_cols) ? row.date_cols : [];
  return dates.map((date, index) => ({ date: dateKey(date), meetingNo: index + 1 })).filter((item) => item.date);
}

function slotIsCancelled(row, evidence, { date, meetingNo }) {
  const item = (Array.isArray(row.meeting_schedule) ? row.meeting_schedule : [])
    .find((entry, index) => Number(entry?.slot || index + 1) === meetingNo);
  return (evidence.cancelledDates || []).includes(date)
    || row.billing_cancelled_meetings?.[meetingNo] === date
    || (item?.cancelled === true && dateKey(item.date) === date);
}

function reportsForSlot(evidence, slots, { date, meetingNo }) {
  // A date-only legacy record can cover one unambiguous slot, never two.
  const uniqueDate = slots.filter((slot) => slot.date === date).length === 1;
  return (evidence.attendance || []).filter((record) =>
    record.date === date && (String(record.meetingNo) === String(meetingNo)
      || (!record.meetingNo && uniqueDate)));
}

// Count exact report memberships, even if the activity's timetable was
// subsequently moved. Multiple reports for the same numbered slot/date are one meeting.
function reportedMeetingKeys(evidence, slots) {
  const keys = new Map();
  for (const record of evidence.attendance || []) {
    const date = dateKey(record.date);
    if (!date) continue;
    let meetingNo = String(record.meetingNo || '');
    if (!meetingNo) {
      const candidates = slots.filter((slot) => slot.date === date);
      if (candidates.length !== 1) continue;
      meetingNo = String(candidates[0].meetingNo);
    }
    if (!/^[1-9]\d*$/.test(meetingNo)) continue;
    keys.set(date + '|' + meetingNo, { date, meetingNo });
  }
  return [...keys.values()];
}

function offScheduleReports(evidence, slots) {
  return reportedMeetingKeys(evidence, slots).filter((record) =>
    !slots.some((slot) => slot.date === record.date && String(slot.meetingNo) === record.meetingNo));
}

/** Repeated dates remain separate meetings. Attendance is not execution approval. */
export function activityManagementSummary(row = {}, today = managementToday()) {
  const numberedDates = activityManagementMeetingSlots(row);
  const dates = numberedDates.map((slot) => slot.date).sort();
  const recorded = Number(row.sessions || row.meetings_total);
  const total = Number.isInteger(recorded) && recorded > 0 ? recorded : null;
  const evidence = row.management || {};
  const cancelledDates = new Set(evidence.cancelledDates || []);
  const activeSlots = numberedDates.filter((slot) => !slotIsCancelled(row, evidence, slot));
  const activeDates = activeSlots.map((slot) => slot.date).sort();
  const elapsed = activeDates.filter((date) => date < today).length;
  const approvedDates = new Set(evidence.approvedDates || []);
  const verified = evidence.approvalsAvailable ? dates.filter((date) => approvedDates.has(date) && !cancelledDates.has(date)).length : null;
  const cancelled = evidence.cancellationsAvailable ? dates.filter((date) => cancelledDates.has(date)).length : null;
  const elapsedUnverified = evidence.approvalsAvailable && evidence.cancellationsAvailable ? dates.filter((date) => date < today && !approvedDates.has(date) && !cancelledDates.has(date)).length : null;
  const reportedMeetings = evidence.attendanceAvailable ? reportedMeetingKeys(evidence, numberedDates).length : null;
  const offSchedule = offScheduleReports(evidence, numberedDates);
  const missingSlots = activeSlots.filter((slot) => slot.date < today && !reportsForSlot(evidence, numberedDates, slot).length);
  // A moved past slot with an earlier exact report needs reconciliation, not a
  // false missing-report alert or a false claim that the new date was delivered.
  const ambiguousMovedSlot = missingSlots.some((slot) => offSchedule.some((record) => record.meetingNo === String(slot.meetingNo)));
  const ambiguousLegacySlot = missingSlots.some((slot) => numberedDates.filter((item) => item.date === slot.date).length > 1
    && (evidence.attendance || []).some((record) => record.date === slot.date && !record.meetingNo));
  const missingReports = evidence.attendanceAvailable && evidence.attendanceComplete && evidence.cancellationsAvailable && !ambiguousMovedSlot && !ambiguousLegacySlot
    ? missingSlots.length : null;
  return { total, elapsed, future: activeDates.filter((date) => date >= today).length, missingDates: total === null ? null : Math.max(0, total - dates.length), next: activeDates.find((date) => date >= today) || '', end: dateKey(row.end_date || row.date_end) || dates.at(-1) || '', verified, cancelled, elapsedUnverified, reportedMeetings, offScheduleReported: evidence.attendanceAvailable ? offSchedule.length : null, missingReports };
}

export function activityPlanningFactsHtml(row, today) {
  const s = activityManagementSummary(row, today);
  const historical = row.activity_season === 'summer_2026';
  return `<div class="activity-planning-facts" data-planning-facts>
    <span class="activity-planning-progress">התקדמות הקורס: <bdi>${s.elapsed}${s.total === null ? '' : '/' + s.total}</bdi> מפגשים</span>
    ${s.missingDates ? `<span>${s.missingDates} ללא תאריך</span>` : ''}
    ${historical && s.verified !== null ? `<span>אישורי ביצוע: ${s.verified}</span>` : ''}
    ${s.cancelled > 0 ? `<span>ביטולים: ${s.cancelled}</span>` : ''}
    ${s.next ? `<span class="activity-planning-next">המפגש הבא: <bdi>${escapeHtml(formatDateHe(s.next))}</bdi></span>` : ''}
  </div>`;
}

/** Present existing evidence only; unknown sources are not counted as zero. */
export function activityManagementIndicatorsHtml(row, { interactive = true, compact = false } = {}) {
  const m = row.management;
  if (!m) return '';
  const s = activityManagementSummary(row);
  const status = { assigned: 'משובץ', draft: 'ממתין לאישור שיבוץ', unassigned: 'ללא מדריך' }[activityInstructorAssignmentState(row)];
  const action = (key, label, value, enabled = true) => `<${enabled && interactive ? 'button type="button"' : 'span'} class="activity-management-indicator" ${enabled && interactive ? `data-management-action="${key}" data-management-row="${escapeHtml(row.RowID || row.row_id)}"` : ''}><small>${escapeHtml(label)}</small> ${escapeHtml(value)}</${enabled && interactive ? 'button' : 'span'}>`;
  const coordinationLabels = { not_sent: 'טרם נשלח', ready: 'מוכן לשליחה', draft: 'טיוטה', sent: 'נשלח', changed_since_sent: 'נדרש עדכון', missing_details: 'חסרים פרטים' };
  const slots = m.feedback?.available ? (m.feedback.slots || []) : [];
  const linked = s.reportedMeetings;
  const offScheduleLabel = s.offScheduleReported > 0 ? ` · ${s.offScheduleReported} מחוץ ללוח` : '';
  return `<div class="activity-management-indicators">
    ${!compact ? action('activity', 'שיבוץ', status || 'ללא מדריך') : ''}
    ${m.coordination?.available ? action('coordination', 'תיאום', coordinationLabels[m.coordination.status] || m.coordination.status) : ''}
    ${s.missingReports !== null ? action('attendance', 'נוכחות', `${linked} מפגשים מדווחים · ${s.missingReports} דיווחים חסרים${offScheduleLabel}`, m.attendanceAvailable) : m.attendanceAvailable && (linked > 0 || s.elapsed > 0) ? action('attendance', 'נוכחות', linked > 0 ? `${linked} מפגשים מדווחים · מידע חלקי${offScheduleLabel}` : 'צפייה בדיווחים · מידע חלקי') : ''}
    ${m.exceptionsAvailable ? action('exceptions', 'חריגות', String(m.exceptions.length)) : ''}
    ${s.cancelled > 0 ? action('activity', 'ביטולים', String(s.cancelled)) : ''}
    ${compact && slots.length ? action('feedback', 'משובים', m.feedback.needsAttention ? 'דורש טיפול' : 'לצפייה') : !compact ? slots.map((slot) => action('feedback', slot.label, `${slot.statusLabel}${slot.responses === null ? '' : ` · ${slot.responses} תשובות`}`)).join('') : ''}
    ${!compact ? activityMeetingCheckpoints(row).map((point) => `<span class="activity-management-checkpoint"><small>${escapeHtml(point.label)}</small> <bdi>${escapeHtml(formatDateHe(point.date))}</bdi></span>`).join('') : ''}
  </div>`;
}

export function activityMobileSummaryHtml(row, { manager = '', classGroup = '', school = '', authority = '', instructorHtml = '', compact2027 = row.activity_season === 'school_2027', showStart = false } = {}) {
  const s = activityManagementSummary(row);
  const clean = (value) => {
    const text = String(value || '').trim();
    return /^(?:[-—–]|לא משויך|ללא)?$/.test(text) ? '' : text;
  };
  const field = (label, value) => value ? `<span><small>${escapeHtml(label)}</small> <bdi>${escapeHtml(value)}</bdi></span>` : '';
  const identity = [clean(school), clean(authority), clean(classGroup)].filter(Boolean).join(' · ');
  const percent = s.total ? Math.max(0, Math.min(100, Math.round(s.elapsed / s.total * 100))) : 0;
  const rowId = String(row.RowID || row.row_id || '');
  const managerField = field('מנהל', clean(manager) || (compact2027 ? '' : 'ללא מנהל'));
  const validInstructor = instructorHtml && (!compact2027 || !/data-assignment-state=["']unassigned["']|ללא מדריך/.test(instructorHtml));
  const start = showStart ? dateKey(row.start_date || row.date_start) : '';
  const schedule = new Map();
  for (const [label, date] of [['התחלה', start], ['המפגש הבא', s.next], ['סיום', s.end]]) {
    if (date) schedule.set(date, schedule.has(date) ? schedule.get(date) + ' / ' + label : label);
  }
  const dateFields = [...schedule].map(([date, label]) => field(label, formatDateHe(date))).join('');
  return `<div class="activity-mobile-summary" data-mobile-card-identity="${compact2027 || instructorHtml ? '1' : '0'}"${compact2027 ? ' data-mobile-2027-card' : ''}>
    <div class="activity-mobile-summary__identity"><span class="activity-mobile-status">${escapeHtml(row.status || 'ללא סטטוס')}</span>${identity ? `<span>${escapeHtml(identity)}</span>` : ''}</div>
    ${managerField || validInstructor ? `<div class="activity-mobile-summary__team">${managerField}${validInstructor ? `<span class="activity-mobile-instructor-line"><small>מדריך:</small> ${instructorHtml}</span>` : ''}</div>` : ''}
    <div class="activity-mobile-summary__progress"><span>התקדמות הקורס</span><strong><bdi>${s.elapsed}${s.total === null ? '' : '/' + s.total}</bdi></strong></div>
    ${s.total ? `<div class="activity-mobile-progress-track" role="progressbar" aria-label="התקדמות הקורס" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100"><span style="width:${percent}%"></span></div>` : ''}
    ${dateFields ? `<div class="activity-mobile-summary__schedule">${dateFields}</div>` : ''}
    ${!dateKey(row.start_date || row.date_start) ? '<span class="activity-mobile-summary__warning">חסר תאריך התחלה</span>' : ''}
    ${compact2027 ? '' : `<div class="activity-mobile-summary__expanded">${activityManagementIndicatorsHtml(row, { compact: true })}</div>`}
    <div class="activity-mobile-summary__actions">${rowId ? `<button type="button" class="activity-mobile-open" data-management-action="activity" data-management-row="${escapeHtml(rowId)}">פרטי פעילות</button>` : ''}</div>
  </div>`;
}

export function activityMeetingManagementHtml(row) {
  const m = row.management || {};
  const slots = activityManagementMeetingSlots(row);
  const today = managementToday();
  const next = activityManagementSummary(row).next;
  const historical = m.attendanceAvailable ? offScheduleReports(m, slots) : [];
  return `<details class="activity-meeting-control"><summary>בקרת מפגשים לפי הלוח (${slots.length})</summary><ol>${slots.map((slot) => {
    const { date, meetingNo } = slot;
    const cancelled = slotIsCancelled(row, m, slot);
    const approved = row.activity_season === 'summer_2026' && m.approvalsAvailable && m.approvedDates.includes(date);
    const status = cancelled ? 'בוטל' : approved ? 'קיים אישור ביצוע מאושר' : date >= today ? 'מתוכנן' : 'מועד שחלף';
    const reports = reportsForSlot(m, slots, slot);
    const history = (m.history || []).filter((event) => event.date === date);
    return `<li><strong>מפגש ${meetingNo} · <bdi>${escapeHtml(formatDateHe(date))}</bdi></strong>${!cancelled && date === next ? '<span>המפגש הבא לפי לוח</span>' : ''}<span>${status}</span>${m.attendanceAvailable && reports.length ? `<span>נוכחות: ${reports.length} דיווחים</span>` : ''}${history.map((event) => `<span>אירוע שיבוץ: ${escapeHtml(event.instructor || 'שם לא צוין')} · <bdi>${escapeHtml(formatDateHe(String(event.recordedAt || '').slice(0, 10)))}</bdi></span>`).join('')}</li>`;
  }).join('')}</ol>${historical.length ? `<div class="activity-meeting-control__historical"><strong>דיווחים מחוץ ללוח (${historical.length})</strong><ul>${historical.map((record) => `<li>מפגש ${escapeHtml(record.meetingNo)} · <bdi>${escapeHtml(formatDateHe(record.date))}</bdi></li>`).join('')}</ul></div>` : ''}</details>`;
}

export function activityManagementPanelHtml(row) {
  return `<section class="activity-drawer__section activity-management-panel" data-management-panel data-mode="view"><h3 class="activity-drawer__section-title">תמונת מצב ניהולית</h3>${activityManagementIndicatorsHtml(row)}${activityMeetingManagementHtml(row)}</section>`;
}
