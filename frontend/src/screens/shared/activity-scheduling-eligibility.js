import { meetingClock } from '../../meeting-clock.js';
export const SCHEDULING_SEASON = 'school_2027';

export const SCHEDULABLE_ACTIVITY_TYPES = new Set([
  'course', 'program', 'קורס', 'קורסים', 'תוכנית', 'תכנית',
  'workshop', 'סדנה', 'סדנא', 'סדנאות',
  'tour', 'סיור', 'סיורים'
]);

export function isSchedulableActivityType(value) {
  return SCHEDULABLE_ACTIVITY_TYPES.has(String(value ?? '').trim().toLocaleLowerCase('he-IL'));
}

export function schedulingActivityTypeCategory(value) {
  const type = String(value ?? '').trim().toLocaleLowerCase('he-IL');
  if (['course', 'program', 'קורס', 'קורסים', 'תוכנית', 'תכנית'].includes(type)) return 'course';
  if (['workshop', 'סדנה', 'סדנא', 'סדנאות'].includes(type)) return 'workshop';
  if (['tour', 'סיור', 'סיורים'].includes(type)) return 'tour';
  return '';
}

/**
 * Tours are operationally full-day assignments.
 * "התנסות בתעשייה" (activity 13990) is also recognized defensively by identity,
 * so legacy rows cannot bypass the full-day hard gate because of an old type value.
 */
export function isFullDaySchedulingActivity(activity = {}) {
  const category = schedulingActivityTypeCategory(
    activity?.activity_type ?? activity?.type ?? activity?.item_type
  );
  if (category === 'tour') return true;

  const activityNo = String(activity?.activity_no ?? '').trim();
  if (activityNo === '13990') return true;

  const names = [
    activity?.activity_name,
    activity?.program_name,
    activity?.name,
    activity?.title
  ]
    .map((value) => String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('he-IL'))
    .filter(Boolean);

  return names.some((value) => value.includes('התנסות בתעשייה'));
}

/** Courses are the only scheduling work targets. Assigned/drafted tours stay calendar blockers. */
export function isCourseSchedulingTargetActivity(activity = {}) {
  return schedulingActivityTypeCategory(activity.activity_type ?? activity.type ?? activity.item_type) === 'course'
    && !isFullDaySchedulingActivity(activity);
}

export const BLOCKED_SCHEDULING_STATUSES = new Set([
  'סגור', 'closed', 'בוטל', 'cancelled', 'canceled', 'נמחק', 'deleted', 'inactive', 'לא פעיל'
]);

export function normalizeSchedulingStatus(value) {
  return String(value ?? '').trim().toLocaleLowerCase('he-IL');
}

export function hasAssignedInstructor(activity = {}) {
  return [activity.emp_id, activity.emp_id_2, activity.instructor_name, activity.instructor_name_2]
    .some((value) => String(value ?? '').trim());
}

export function isSchedulingActivityActive(activity = {}) {
  if (String(activity.activity_season ?? '').trim() !== SCHEDULING_SEASON) return false;
  return !BLOCKED_SCHEDULING_STATUSES.has(normalizeSchedulingStatus(activity.status ?? activity.activity_status));
}

export function isSchedulingBlockingAssignment(activity = {}) {
  return isSchedulingActivityActive(activity) && hasAssignedInstructor(activity);
}

export function isActivitySchedulingEligible(activity) {
  if (!activity || String(activity.activity_season ?? '').trim() !== SCHEDULING_SEASON) return false;
  const status = normalizeSchedulingStatus(activity.status ?? activity.activity_status);
  const isSupportedActivity = isSchedulableActivityType(activity.activity_type ?? activity.type);
  const isOpen = ['פתוח', 'open'].includes(status);
  return isSupportedActivity && isOpen && !BLOCKED_SCHEDULING_STATUSES.has(status) && !hasAssignedInstructor(activity);
}

const text = (value) => String(value ?? '').trim();

function schedulingMeetings(activity = {}) {
  const cancelled = new Set((activity.cancelled_meeting_dates || activity._cancelledMeetingDates || [])
    .map((value) => text(value).slice(0, 10)));
  const meetings = Array.isArray(activity.meetings) && activity.meetings.length
    ? activity.meetings
    : Array.from({ length: 35 }, (_, index) => ({
      date: activity[`date_${index + 1}`], meeting_no: index + 1,
      start_time: activity.start_time, end_time: activity.end_time
    })).filter(m => m.date);
  return meetings.map(m => activity.meeting_time_overrides?.[m?.date]
    ? { ...m, ...meetingClock(activity, m.date, m) } : m).filter((meeting) => !cancelled.has(text(meeting?.date).slice(0, 10)));
}

function timeMinutes(value) {
  const match = text(value).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] || 0);
  if (!Number.isInteger(hours) || hours < 0 || hours > 23
    || !Number.isInteger(minutes) || minutes < 0 || minutes > 59
    || !Number.isInteger(seconds) || seconds < 0 || seconds > 59) return null;
  return (hours * 60) + minutes + (seconds / 60);
}

function isValidTimeRange(startValue, endValue) {
  const start = timeMinutes(startValue);
  const end = timeMinutes(endValue);
  return start != null && end != null && end > start;
}

function hasValidSchoolId(value) {
  const schoolId = Number(text(value));
  return Number.isInteger(schoolId) && schoolId > 0;
}

/**
 * Full completeness diagnostics for a safe automatic recommendation.
 * These fields do not control whether the activity is visible in the scheduling workspace.
 */
export function activitySchedulingReadinessMissingFields(activity = {}) {
  const missing = [];
  if (!text(activity.activity_name || activity.program_name || activity.name || activity.title)) missing.push('שם פעילות');
  if (!hasValidSchoolId(activity.school_id)) missing.push('בית ספר');
  if (!text(activity.school_address)) missing.push('כתובת בית ספר תקינה');
  const meetings = schedulingMeetings(activity);
  if (!meetings.length) missing.push('תאריכי המפגשים');
  if (!text(activity.start_time) || meetings.some((meeting) => !text(meeting.start_time || activity.start_time))) missing.push('שעת התחלה');
  if (!text(activity.end_time) || meetings.some((meeting) => !text(meeting.end_time || activity.end_time))) missing.push('שעת סיום');
  if (meetings.length && meetings.some((meeting) => !isValidTimeRange(meeting.start_time || activity.start_time, meeting.end_time || activity.end_time))) missing.push('טווח שעות תקין');
  if (!text(activity.instruction_language)) missing.push('שפת הדרכה');
  return [...new Set(missing)];
}

/**
 * Rolling-scheduling entry gate: a course enters the workspace as soon as it has
 * a start date (explicit or first meeting) and a start time. Missing details are
 * shown as "חסר מידע" instead of hiding the activity from the user.
 */
export function isSchedulingReadyActivity(activity = {}) {
  if (!isActivitySchedulingEligible(activity)) return false;
  const firstMeetingDate = text(schedulingMeetings(activity)[0]?.date);
  const startDate = text(activity.start_date) || firstMeetingDate;
  return !!startDate && !!text(activity.start_time);
}

export function isValidSchedulingAvailabilityRule(rule = {}) {
  const available = rule.available === true || ['yes', 'true', '1'].includes(text(rule.available).toLowerCase());
  const weekdayText = text(rule.weekday);
  const weekday = Number(weekdayText);
  return available && weekdayText !== '' && Number.isInteger(weekday) && weekday >= 0 && weekday <= 6
    && isValidTimeRange(rule.start_time, rule.end_time);
}

export function instructorSchedulingReadinessMissingFields(instructor = {}, profile = null, rules = []) {
  const missing = [];
  const active = ['yes', 'true', '1'].includes(text(instructor.active).toLowerCase());
  if (!active) missing.push('מדריך פעיל');
  if (!text(instructor.address)) missing.push('כתובת');
  if (!text(profile?.gender)) missing.push('מגדר');
  if (!Array.isArray(profile?.instruction_languages) || !profile.instruction_languages.some(text)) missing.push('שפות הדרכה');
  if (!Array.isArray(rules) || !rules.some(isValidSchedulingAvailabilityRule)) missing.push('זמינות שבועית תקינה');
  return missing;
}

/**
 * Instructor entry gate intentionally filters only inactive people. Completeness
 * is evaluated by the matching engine so missing profiles appear as "נדרש טיפול"
 * rather than disappearing from the candidate population.
 */
export function isSchedulingReadyInstructor(instructor = {}) {
  return ['yes', 'true', '1'].includes(text(instructor.active).toLowerCase());
}

// The interface and engine intentionally share the rolling entry gate.
export function isCourseSchedulingInterfaceEligible(activity) {
  return isSchedulingReadyActivity(activity);
}

// A draft holds an instructor's calendar slot without finalizing the assignment,
// so it must block overlapping suggestions the same way a real assignment does.
export function hasDraftInstructor(activity = {}) {
  return !!String(activity.draft_emp_id ?? '').trim();
}

export function isSchedulingDraftAssignment(activity = {}) {
  return isSchedulingActivityActive(activity) && hasDraftInstructor(activity);
}
