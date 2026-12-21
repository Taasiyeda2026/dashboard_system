import { meetingClock } from '../meeting-clock.js';
import { schedulingWeekendFailure } from './shared/scheduling-weekend-policy.js';
import { instructionLanguageLabel, profileSpeaksLanguage, resolveInstructionLanguage } from './shared/instruction-language.js';
import { normalizeCalendarSector } from './shared/school-calendar-logic.js';
import { isFullDaySchedulingActivity } from './shared/activity-scheduling-eligibility.js';

const LANGUAGE_LABELS = { he: 'עברית', ar: 'ערבית' };
/** One-way driving-route home→school hard eligibility limit (km). Inclusive at exactly this value. */
export const MAX_HOME_DISTANCE_KM = 40;
/** A manual home-distance exception needs manager approval only from this threshold (km). */
export const MANAGER_APPROVAL_DISTANCE_KM = 60;
/** Nearby-school transitions receive a smaller safety buffer when the verified route is at most 5 km. */
export const NEARBY_TRANSITION_DISTANCE_KM = 5;
export const NEARBY_TRANSITION_BUFFER_MINUTES = 5;
/** Default safety buffer for transitions above the nearby threshold and up to the hard cap. Applied once only. */
export const TRANSITION_BUFFER_MINUTES = 15;
/** Normal automatic limit between same-day schools (km); 30-45 requires owner approval, >45 is forbidden. */
export const MAX_TRANSITION_DISTANCE_KM = 30;
/** A gap above this value is treated as a separate trip, not a consecutive school-to-school transition. */
export const MAX_CONSECUTIVE_TRANSITION_GAP_MINUTES = 120;

export function transitionDistanceCapApplies(gapMinutes) {
  const gap = Number(gapMinutes);
  return Number.isFinite(gap) && gap >= 0;
}

export function transitionBufferMinutes(distanceKm) {
  const km = Number(distanceKm);
  return Number.isFinite(km) && km <= NEARBY_TRANSITION_DISTANCE_KM
    ? NEARBY_TRANSITION_BUFFER_MINUTES
    : TRANSITION_BUFFER_MINUTES;
}

export function exceedsTransitionDistanceLimit(distanceKm) {
  const km = Number(distanceKm);
  return Number.isFinite(km) && km > MAX_TRANSITION_DISTANCE_KM;
}

/** Shared hard transition policy; unknown routes never become zero-minute trips. */
export function schedulingTransitionFailure({ sameSchool = false, gapMinutes, route } = {}) {
  if (sameSchool) return null;
  if (route?.distance_km == null || route?.duration_minutes == null
    || !Number.isFinite(Number(route.distance_km)) || !Number.isFinite(Number(route.duration_minutes))) return 'travel_unverified';
  if (transitionDistanceCapApplies(gapMinutes) && exceedsTransitionDistanceLimit(route.distance_km)) return 'transition_distance_exceeded';
  if (Number(gapMinutes) < Number(route.duration_minutes) + transitionBufferMinutes(route.distance_km)) return 'transition_insufficient';
  return null;
}

export const DEFAULT_SCHEDULING_PROFILE = Object.freeze({
  gender: null,
  instruction_languages: [],
  friday_allowed: false,
  default_start_time: '08:00',
  default_end_time: '15:00',
  matching_note: null,
  blocked_authorities: [],
  course_restriction_mode: 'all',
  course_ids: [],
});

/** Hard personal constraint reason code (client). Server uses scheduling_authority_blocked. */
export const BLOCKED_AUTHORITY_CODE = 'blocked_authority';
export const BLOCKED_AUTHORITY_MESSAGE = 'המדריך ביקש שלא לעבוד ברשות זו';
export const BLOCKED_COURSE_CODE = 'blocked_course';
export const BLOCKED_COURSE_MESSAGE = 'הקורס חסום לשיבוץ עבור מדריך זה';

/** Course restrictions are keyed exclusively by registered program/activity number. */
export function isCourseBlocked(profile, activity) {
  if (profile?.course_restriction_mode !== 'block_selected') return false;
  const id = String(activity?.activity_no ?? activity?.gefen_number ?? '').trim();
  return !!id && (profile?.course_ids || []).some((value) => String(value).trim() === id);
}

/** Normalize authority display names for Set lookup (trim + collapse spaces + he-IL lower). */
export function normalizeAuthorityName(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('he-IL');
}

export function normalizeBlockedAuthorities(values) {
  const seen = new Set();
  const result = [];
  for (const raw of Array.isArray(values) ? values : []) {
    const display = String(raw ?? '').trim().replace(/\s+/g, ' ');
    if (!display) continue;
    const key = normalizeAuthorityName(display);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(display);
  }
  return result;
}

export function isAuthorityBlocked(blockedAuthorities, activityAuthority) {
  const activityKey = normalizeAuthorityName(activityAuthority);
  if (!activityKey) return false;
  const blocked = Array.isArray(blockedAuthorities) ? blockedAuthorities : [];
  if (!blocked.length) return false;
  const blockedSet = new Set(blocked.map(normalizeAuthorityName).filter(Boolean));
  return blockedSet.has(activityKey);
}

export function homeDistanceLimitFailureMessage(distanceKm) {
  return `מרחק הנסיעה לבית הספר הוא ${Math.round(Number(distanceKm))} ק״מ ועולה על המגבלה של ${MAX_HOME_DISTANCE_KM} ק״מ`;
}

export function exceedsHomeDistanceLimit(distanceKm) {
  const km = Number(distanceKm);
  return Number.isFinite(km) && km > MAX_HOME_DISTANCE_KM;
}

export function homeDistanceRequiresManagerApproval(distanceKm) {
  const km = Number(distanceKm);
  return Number.isFinite(km) && km >= MANAGER_APPROVAL_DISTANCE_KM;
}

export function schedulingQualityBand(score, eligible = true) {
  if (!eligible || !Number.isFinite(Number(score))) return null;
  if (Number(score) >= 60) return { qualityBand: 'recommended', qualityLabel: 'מומלץ' };
  if (Number(score) >= 40) return { qualityBand: 'warning', qualityLabel: 'מתאים עם אזהרה' };
  return { qualityBand: 'technical', qualityLabel: 'מתאים טכנית בלבד' };
}

export function normalizeGender(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const lower = raw.toLocaleLowerCase('he-IL');
  if (lower === 'any' || raw === 'ללא' || raw === 'ללא דרישה') return 'any';
  if (lower === 'female' || lower === 'f' || raw === 'נקבה' || raw === 'מדריכה' || raw === 'אישה') return 'female';
  if (lower === 'male' || lower === 'm' || raw === 'זכר' || raw === 'מדריך' || raw === 'גבר') return 'male';
  return null;
}

export function normalizeSchedulingProfile(profile = {}) {
  const gender = normalizeGender(profile?.gender);
  return {
    ...DEFAULT_SCHEDULING_PROFILE,
    ...(profile || {}),
    gender: gender === 'any' ? null : gender,
    instruction_languages: Array.isArray(profile?.instruction_languages) ? profile.instruction_languages : [],
    blocked_authorities: normalizeBlockedAuthorities(profile?.blocked_authorities),
    course_ids: [...new Set((Array.isArray(profile?.course_ids) ? profile.course_ids : [])
      .map((id) => String(id).trim()).filter(Boolean))]
  };
}

const minutes = (value) => {
  const [hours, mins] = String(value || '00:00').split(':').map(Number);
  return hours * 60 + mins;
};
const same = (a, b) => String(a || '').trim() === String(b || '').trim();

/**
 * True when two activity rows are confirmed to be at the same school.
 * Requires a non-empty school_id on both rows; school_id is the sole identifier.
 * When either school_id is absent the location cannot be confirmed as the same —
 * returns false (treat as different / unknown location, requiring travel verification).
 */
function sameSchoolLocation(a, b) {
  const idA = normId(a?.school_id);
  const idB = normId(b?.school_id);
  return !!(idA && idB && idA === idB);
}

function normText(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('he-IL');
}

function normId(value) {
  return String(value ?? '').trim();
}

function meetingRows(activity) {
  // Exclude cancelled meetings so they do not cause spurious overlap failures.
  const cancelledSet = new Set(
    Array.isArray(activity.cancelled_meeting_dates)
      ? activity.cancelled_meeting_dates.map((d) => String(d).slice(0, 10))
      : []
  );
  const dates = Array.isArray(activity.meetings)
    ? activity.meetings
    : Array.from({ length: 35 }, (_, index) => ({
      date: activity[`date_${index + 1}`], meeting_no: index + 1,
      start_time: activity.start_time, end_time: activity.end_time
    })).filter(m => m.date);
  return dates
    .map((value) => typeof value === 'string'
      ? { date: value, start_time: activity.start_time, end_time: activity.end_time }
      : value)
    .map(m => ({ ...m, ...meetingClock(activity, m.date, m) }))
    .filter((value) => value.date && !cancelledSet.has(String(value.date).slice(0, 10)));
}

function overlaps(a, b) {
  return minutes(a.start_time) < minutes(b.end_time) && minutes(b.start_time) < minutes(a.end_time);
}

function checkResult(passed, label, reason = '') {
  return { passed, label, reason };
}

/** Shared Hebrew wording for affected-meeting counts (1 = singular). */
export function formatAffectedMeetingsPhrase(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n === 1) return 'משפיע על מפגש אחד';
  return `משפיע על ${n} מפגשים`;
}

function formatDisplayDate(value) {
  const raw = String(value || '').slice(0, 10);
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  return `${match[3]}.${match[2]}.${match[1]}`;
}

/** User-facing persisted-activity reference: name, school, date when available. */
export function formatPersistedActivityReference(activity = {}, meetingDate = '') {
  const name = String(activity?.activity_name || '').trim();
  const school = String(activity?.school || '').trim();
  const date = formatDisplayDate(meetingDate || activity?.date);
  const parts = [];
  if (name) parts.push(name);
  if (school) parts.push(`בבית ספר ${school}`);
  if (date) parts.push(`ביום ${date}`);
  return parts.join(' ');
}

export function defaultAvailabilityForWeekday() {
  return { available: false, start_time: null, end_time: null };
}

export function adjacentActivities(existingActivities, meeting) {
  const day = existingActivities
    .filter((activity) => String(activity.date || '').slice(0, 10) === meeting.date)
    .sort((a, b) => minutes(a.start_time) - minutes(b.start_time));
  return {
    previous: [...day].reverse().find((activity) => minutes(activity.end_time) <= minutes(meeting.start_time)) || null,
    next: day.find((activity) => minutes(activity.start_time) >= minutes(meeting.end_time)) || null,
    day
  };
}

export function evaluateInstructor({
  instructor,
  profile: rawProfile,
  rules = [],
  exceptions = [],
  activity,
  existingActivities = [],
  travel = null,
  validateTravel = true,
  weeklyLoad = 0,
  averageWeeklyLoad = 0,
  workloadRatio = null,
  averageWorkloadRatio = null,
  fixedCourseCount = null,
  weeklyWorkDayCount = null,
  workloadPoints = null,
  includeLegacyScore = true
}) {
  const profile = normalizeSchedulingProfile(rawProfile);
  const failures = [];
  const failureCodes = [];
  const missingProfileData = [];
  const warnings = [];
  const scoreReasons = [];
  const schedule = [];
  const issues = [];
  const meetings = meetingRows(activity);
  const language = resolveInstructionLanguage(activity);
  const requiredGender = normalizeGender(activity.required_instructor_gender) || 'any';
  const profileGender = normalizeGender(profile.gender);
  const femaleInstructor = profileGender === 'female';
  const fullDayActivity = isFullDaySchedulingActivity(activity);

  if (String(instructor.active ?? 'yes').toLowerCase() === 'no' || instructor.active === false) failures.push('המדריך אינו פעיל');
  if (!String(instructor.address || '').trim()) missingProfileData.push('כתובת');

  // Hard personal constraint: course exclusion — before travel/scoring.
  if (isCourseBlocked(profile, activity)) {
    failures.push(BLOCKED_COURSE_MESSAGE);
    failureCodes.push(BLOCKED_COURSE_CODE);
    issues.push({ kind: BLOCKED_COURSE_CODE, key: 'course', message: BLOCKED_COURSE_MESSAGE, dates: [], missing: false });
    return {
      eligible: false, score: null, ...schedulingQualityBand(null, false),
      failures: [...new Set(failures)], failureCodes: [...new Set(failureCodes)],
      missingProfileData: [...new Set(missingProfileData)], warnings: [],
      explanation: '', scoreReasons: [], scoreBreakdown: null,
      checks: {
        blockedCourse: checkResult(false, 'קורס חסום', BLOCKED_COURSE_MESSAGE),
        gender: checkResult(null, 'מגדר', 'לא נבדק'),
        language: checkResult(null, 'שפה', 'לא נבדק'),
        availability: checkResult(null, 'זמינות', 'לא נבדק'),
        travel: checkResult(null, 'מרחק', 'לא נבדק'),
        notes: checkResult(true, 'הערות', [activity?.scheduling_note, profile.matching_note].filter(Boolean).join(' · '))
      },
      schedule: [], issues
    };
  }

  // Hard personal constraint: blocked authorities — fail before travel/scoring/meetings.
  if (isAuthorityBlocked(profile.blocked_authorities, activity?.authority)) {
    failures.push(BLOCKED_AUTHORITY_MESSAGE);
    failureCodes.push(BLOCKED_AUTHORITY_CODE);
    issues.push({
      kind: BLOCKED_AUTHORITY_CODE,
      key: 'authority',
      message: BLOCKED_AUTHORITY_MESSAGE,
      dates: [],
      missing: false
    });
    return {
      eligible: false,
      score: null,
      ...schedulingQualityBand(null, false),
      failures: [...new Set(failures)],
      failureCodes: [...new Set(failureCodes)],
      missingProfileData: [...new Set(missingProfileData)],
      warnings: [],
      explanation: '',
      scoreReasons: [],
      scoreBreakdown: null,
      checks: {
        blockedAuthority: checkResult(false, 'רשות חסומה', BLOCKED_AUTHORITY_MESSAGE),
        gender: checkResult(null, 'מגדר', 'לא נבדק'),
        language: checkResult(null, 'שפה', 'לא נבדק'),
        availability: checkResult(null, 'זמינות', 'לא נבדק'),
        travel: checkResult(null, 'מרחק', 'לא נבדק'),
        notes: checkResult(true, 'הערות', [activity?.scheduling_note, profile.matching_note].filter(Boolean).join(' · '))
      },
      schedule: [],
      issues
    };
  }

  let languageCheck = checkResult(null, 'שפה', 'לא נבדק');
  if (!profile.instruction_languages.length) {
    missingProfileData.push('לא ניתן לאמת שפת הדרכה');
    languageCheck = checkResult(false, 'לא ניתן לאמת שפת הדרכה', 'חסרה הגדרת שפת הדרכה בפרופיל');
  } else if (!profileSpeaksLanguage(profile.instruction_languages, language)) {
    const reason = 'שפת ההדרכה אינה תואמת';
    failures.push(`${reason}: נדרשת ${LANGUAGE_LABELS[language] || instructionLanguageLabel(language)}`);
    languageCheck = checkResult(false, `${LANGUAGE_LABELS[language] || instructionLanguageLabel(language)} - לא מתאים`, `${reason}: נדרשת ${LANGUAGE_LABELS[language] || instructionLanguageLabel(language)}`);
  } else {
    languageCheck = checkResult(true, `${LANGUAGE_LABELS[language] || instructionLanguageLabel(language)} - מתאים`, '');
  }

  let genderCheck = checkResult(null, 'מגדר', 'לא נבדק');
  if (!profileGender) {
    missingProfileData.push('מגדר');
    genderCheck = checkResult(false, 'חסר מגדר בפרופיל', 'מגדר הוא שדה חובה בפרופיל המדריך');
  } else if (requiredGender !== 'any' && profileGender !== requiredGender) {
    const reason = requiredGender === 'female' ? 'הקורס דורש מדריכה' : 'הקורס דורש מדריך';
    failures.push(reason);
    genderCheck = checkResult(false, femaleInstructor ? 'אינה עומדת בדרישה' : 'אינו עומד בדרישה', reason);
  } else if (requiredGender === 'any') {
    genderCheck = checkResult(true, 'ללא דרישת מגדר', '');
  } else {
    genderCheck = checkResult(true, femaleInstructor ? 'עומדת בדרישה' : 'עומד בדרישה', '');
  }

  const ruleMap = new Map(rules.map((rule) => [Number(rule.weekday), rule]));
  const exceptionMap = new Map(exceptions.map((exception) => [String(exception.exception_date).slice(0, 10), exception]));
  if (!rules.length) missingProfileData.push('זמינות שבועית');

  const addIssue = (kind, key, message, date, missing = false) => {
    let issue = issues.find((value) => value.kind === kind && value.key === key);
    if (!issue) {
      issue = { kind, key, message, dates: [], missing };
      issues.push(issue);
    }
    if (date && !issue.dates.includes(date)) issue.dates.push(date);
  };

  let sameSchool = 0;
  let sameAuthority = 0;
  let waitMinutes = 0;
  let separateTrips = 0;
  let schoolContinuityPoints = 0;
  let authorityContinuityPoints = 0;
  let availableMeetings = 0;
  const availabilityIssueKinds = new Set(['missing_availability', 'hours_unavailable', 'day_blocked', 'overlap', 'full_day_tour_conflict']);
  const travelIssueKinds = new Set(['unverified_transition', 'insufficient_transition', 'transition_distance_exceeded']);
  for (const meeting of meetings) {
    const weekday = new Date(`${meeting.date}T12:00:00Z`).getUTCDay();
    const availability = exceptionMap.get(meeting.date) || ruleMap.get(weekday);
    const weekendFailure = schedulingWeekendFailure({ date: meeting.date, profile, activity, availability });
    if (weekendFailure) { failures.push(`${weekendFailure === 'friday_not_allowed' ? 'נדרש היתר נפרד לעבודה ביום שישי' : weekendFailure === 'saturday_sector' ? 'שבת מותרת רק בפעילות בחברה הערבית או הדרוזית' : 'לא הוגדרה זמינות מפורשת לשבת'} (${meeting.date})`); failureCodes.push(weekendFailure); continue; }

    if (!availability) {
      const day = new Intl.DateTimeFormat('he-IL', { weekday: 'long' }).format(new Date(`${meeting.date}T12:00:00`));
      addIssue('missing_availability', `${weekday}-${meeting.start_time}-${meeting.end_time}`, `לא הוגדרה זמינות לימי ${day} בשעות ${meeting.start_time}–${meeting.end_time}`, meeting.date, true);
      continue;
    }
    if (!availability.available || minutes(meeting.start_time) < minutes(availability.start_time) || minutes(meeting.end_time) > minutes(availability.end_time)) {
      addIssue(
        availability.available ? 'hours_unavailable' : 'day_blocked',
        `${weekday}-${meeting.start_time}-${meeting.end_time}`,
        availability.available ? `הזמינות המוגדרת אינה מכסה את שעות ${meeting.start_time}–${meeting.end_time}` : 'היום הקבוע חסום',
        meeting.date
      );
    } else {
      availableMeetings += 1;
    }

    const { previous, next, day } = adjacentActivities(existingActivities, meeting);
    const fullDayConflict = day.find((existing) =>
      fullDayActivity
      || existing?.full_day_blocking === true
      || isFullDaySchedulingActivity(existing)
    );
    const conflict = fullDayConflict || day.find((existing) => overlaps(meeting, existing));
    if (fullDayConflict) {
      const conflictRef = formatPersistedActivityReference(fullDayConflict, meeting.date);
      const conflictLabel = conflictRef || fullDayConflict.activity_name || 'פעילות אחרת';
      addIssue(
        'full_day_tour_conflict',
        String(fullDayConflict.activity_id || fullDayConflict.activity_name || fullDayConflict.school || 'tour-day'),
        fullDayActivity
          ? `סיור תופס יום עבודה מלא ולא ניתן לשבץ אותו ביום שבו קיימת ${conflictLabel}`
          : `ביום זה כבר משובץ סיור שתופס יום עבודה מלא: ${conflictLabel}`,
        meeting.date
      );
    } else if (conflict) {
      const conflictRef = formatPersistedActivityReference(conflict, meeting.date);
      const conflictLabel = conflictRef || conflict.activity_name || 'פעילות אחרת';
      addIssue('overlap', String(conflict.activity_name || conflict.school || 'activity'), `חפיפה חוזרת עם ${conflictLabel}`, meeting.date);
    }

    const transition = travel?.transitions?.[meeting.date] || {};
    const inspect = (neighbor, leg, direction) => {
      if (!neighbor) return;
      const gap = direction === 'previous'
        ? minutes(meeting.start_time) - minutes(neighbor.end_time)
        : minutes(neighbor.start_time) - minutes(meeting.end_time);
      const required = leg?.duration_minutes;
      const distance = leg?.distance_km;
      const label = direction === 'previous' ? 'מהפעילות הקודמת' : 'לפעילות הבאה';
      const neighborRef = formatPersistedActivityReference(neighbor, neighbor.date || meeting.date);
      const sameLocation = sameSchoolLocation(neighbor, activity);
      const transitionFailure = schedulingTransitionFailure({ sameSchool: sameLocation, gapMinutes: gap, route: leg });
      if (transitionFailure === 'travel_unverified') {
        const message = neighborRef
          ? (direction === 'previous'
            ? `לא ניתן לאמת זמן מעבר לאחר ${neighborRef}`
            : `לא ניתן לאמת זמן מעבר לפני ${neighborRef}`)
          : `לא ניתן לאמת זמן מעבר ${label}`;
        addIssue('unverified_transition', direction, message, meeting.date);
      } else if (transitionFailure === 'transition_distance_exceeded') {
        const message = neighborRef
          ? (direction === 'previous'
            ? `המרחק אחרי ${neighborRef} גדול מ־${MAX_TRANSITION_DISTANCE_KM} ק״מ`
            : `המרחק לפני ${neighborRef} גדול מ־${MAX_TRANSITION_DISTANCE_KM} ק״מ`)
          : `המרחק בין הפעילויות גדול מ־${MAX_TRANSITION_DISTANCE_KM} ק״מ`;
        addIssue('transition_distance_exceeded', `${direction}-${distance}`, message, meeting.date);
      } else if (transitionFailure === 'transition_insufficient') {
        const needed = Number(required) + transitionBufferMinutes(distance);
        const message = neighborRef
          ? (direction === 'previous'
            ? `אין זמן מעבר מספיק לאחר ${neighborRef}`
            : `אין זמן מעבר מספיק לפני ${neighborRef}`)
          : `אין זמן מעבר מספיק ${label} (${gap} דקות זמינות, ${needed} דקות נדרשות כולל מרווח בטיחות)`;
        addIssue('insufficient_transition', `${direction}-${required}-${gap}`, message, meeting.date);
      }
      if (sameSchoolLocation(neighbor, activity)) {
        sameSchool += 1;
        schoolContinuityPoints += gap <= 30 ? 10 : gap <= 90 ? 7 : 4;
      } else if (same(neighbor.authority, activity.authority)) {
        sameAuthority += 1;
        if (required != null && gap - required >= transitionBufferMinutes(distance)) authorityContinuityPoints += 8;
        else if (required != null) authorityContinuityPoints += 5;
        else authorityContinuityPoints += 3;
      }
      waitMinutes += Math.max(0, gap - (required || 0));
      if (gap > 120) separateTrips += 1;
    };
    if (validateTravel) {
      inspect(previous, transition.previous, 'previous');
      inspect(next, transition.next, 'next');
    }

    schedule.push({
      date: meeting.date,
      previous,
      next,
      previous_travel: transition.previous || null,
      next_travel: transition.next || null
    });
  }

  for (const issue of issues) {
    const summary = `${issue.message} - ${formatAffectedMeetingsPhrase(issue.dates.length)}`;
    (issue.missing ? missingProfileData : failures).push(summary);
  }

  const availabilityIssues = issues.filter((issue) => availabilityIssueKinds.has(issue.kind));
  let availabilityCheck;
  if (!rules.length) {
    availabilityCheck = checkResult(null, 'זמינות', 'לא נבדק — חסרה זמינות שבועית');
  } else if (availabilityIssues.length) {
    availabilityCheck = checkResult(false, 'לא זמין במלואו', availabilityIssues[0].message);
  } else if (meetings.length && availableMeetings === meetings.length) {
    availabilityCheck = checkResult(
      true,
      femaleInstructor ? `פנויה בכל ${meetings.length} המפגשים` : `פנוי בכל ${meetings.length} המפגשים`,
      ''
    );
  } else {
    availabilityCheck = checkResult(false, 'לא זמין במלואו', 'לא כל מועדי הקורס מכוסים בזמינות');
  }

  let travelCheck = checkResult(null, 'מרחק', 'לא נבדק');
  const travelIssues = issues.filter((issue) => travelIssueKinds.has(issue.kind));
  const homeKm = travel?.home?.distance_km;
  const homeMinutes = travel?.home?.duration_minutes;
  if (!validateTravel) {
    travelCheck = checkResult(null, 'מרחק', 'לא נבדק');
  } else if (travelIssues.length) {
    travelCheck = checkResult(false, 'מרחק', travelIssues[0].message);
  } else if (homeKm != null && Number.isFinite(Number(homeKm)) && homeMinutes != null && Number.isFinite(Number(homeMinutes))) {
    if (exceedsHomeDistanceLimit(homeKm)) {
      const reason = homeDistanceLimitFailureMessage(homeKm);
      failures.push(reason);
      travelCheck = checkResult(false, 'מרחק', reason);
    } else {
      travelCheck = checkResult(true, `${Math.round(Number(homeKm))} ק״מ, ${Math.round(Number(homeMinutes))} דקות`, '');
    }
  } else if (travel?.unavailableReason === 'missing_instructor_address') {
    if (!missingProfileData.includes('כתובת')) missingProfileData.push('כתובת');
    travelCheck = checkResult(false, 'מרחק', 'חסרה כתובת מדריך');
  } else if (travel?.unavailableReason === 'missing_school_address') {
    missingProfileData.push('כתובת בית הספר');
    travelCheck = checkResult(false, 'מרחק', 'חסרה כתובת בית ספר');
  } else if (travel?.unavailableReason === 'service_unavailable' || travel?.unavailableReason === 'not_calculated') {
    missingProfileData.push('מסלול נסיעה אמין');
    travelCheck = checkResult(false, 'מרחק', 'שירות המרחקים לא היה זמין');
  } else if (travel && Object.prototype.hasOwnProperty.call(travel, 'home') && travel.home == null) {
    missingProfileData.push('מסלול נסיעה אמין');
    travelCheck = checkResult(false, 'מרחק', 'לא נמצא מסלול');
  } else if (validateTravel && travel && (homeKm == null || homeMinutes == null)) {
    missingProfileData.push('מסלול נסיעה אמין');
    travelCheck = checkResult(false, 'מרחק', 'לא נמצא מסלול');
  }

  if ((workloadRatio != null && averageWorkloadRatio != null && Number(workloadRatio) > Number(averageWorkloadRatio) * 1.5)
    || (weeklyLoad != null && averageWeeklyLoad != null && Number(weeklyLoad) > Number(averageWeeklyLoad) * 1.5)) {
    warnings.push('עומס שבועי גבוה ביחס לממוצע');
  }

  const checks = {
    gender: genderCheck,
    language: languageCheck,
    availability: availabilityCheck,
    travel: travelCheck,
    notes: checkResult(true, 'הערות', [activity.scheduling_note, profile.matching_note].filter(Boolean).join(' · '))
  };

  // The course-scheduling engine passes includeLegacyScore=false and owns the
  // single approved 100-point scoring contract in course-scheduling-score.js.
  // Legacy callers can still request the historical local score while they are
  // migrated independently.
  let score = includeLegacyScore && !failures.length && !missingProfileData.length ? 0 : null;
  let scoreBreakdown = null;
  if (score !== null) {
    if (language) scoreReasons.push(`מתאים לשפה ${LANGUAGE_LABELS[language]}`);
    scoreReasons.push(femaleInstructor ? 'פנויה בכל המפגשים' : 'פנוי בכל המפגשים');

    let continuityPoints = 0;
    let continuityLabel = 'אין רציפות בבית הספר או ברשות';
    const hasSchoolContinuity = sameSchool || existingActivities.some((other) => sameSchoolLocation(other, activity));
    const hasAuthorityContinuity = !hasSchoolContinuity && (sameAuthority || existingActivities.some((other) => same(other.authority, activity.authority)));
    if (hasSchoolContinuity) {
      continuityPoints = 30;
      continuityLabel = 'רציפות באותו בית ספר';
      scoreReasons.push('רציפות באותו בית ספר במחצית הנבחרת');
    } else if (hasAuthorityContinuity) {
      continuityPoints = 20;
      continuityLabel = 'רציפות באותה רשות';
      scoreReasons.push('רציפות באותה רשות במחצית הנבחרת');
    }

    let distancePoints = 0;
    if (travel?.home?.distance_km != null && Number.isFinite(Number(travel.home.distance_km))) {
      const km = Number(travel.home.distance_km);
      scoreReasons.push(`${Math.round(km)} ק״מ מהבית, ${Math.round(Number(travel.home.duration_minutes) || 0)} דקות נסיעה`);
      distancePoints = Math.max(0, 40 - km);
    } else {
      scoreReasons.push('המרחק טרם חושב');
    }

    const workloadBreakdown = workloadPoints || { points: 20, totalHoursPoints: 12, courseWeeksPoints: 8, label: 'עומס וחלוקה שוויונית' };
    const seniorityYears = Math.max(0, Math.floor(Number(profile.seniority_years ?? profile.years_of_experience ?? instructor.seniority_years ?? 0) || 0));
    const seniorityPoints = Math.min(10, seniorityYears);
    if (seniorityPoints) scoreReasons.push(`${seniorityPoints} נקודות ותק`);

    if (failures.length || missingProfileData.length) {
      score = null;
      scoreBreakdown = null;
    } else {
      const roundedDistance = Math.round(Math.max(0, Math.min(40, distancePoints)));
      const roundedContinuity = Math.round(continuityPoints);
      const roundedWorkload = Math.round(Math.max(0, Math.min(20, Number(workloadBreakdown.points) || 0)));
      const roundedSeniority = Math.round(seniorityPoints);
      score = roundedDistance + roundedContinuity + roundedWorkload + roundedSeniority;
      scoreBreakdown = {
        distance: { points: roundedDistance, label: 'מרחק ונסיעה', distance_km: travel?.home?.distance_km ?? null, duration_minutes: travel?.home?.duration_minutes ?? null },
        continuity: { points: roundedContinuity, label: continuityLabel },
        workload: { points: roundedWorkload, label: 'עומס וחלוקה שוויונית', totalHoursPoints: workloadBreakdown.totalHoursPoints, courseWeeksPoints: workloadBreakdown.courseWeeksPoints, totalHours: workloadBreakdown.totalHours, courseWeeksHours: workloadBreakdown.courseWeeksHours },
        seniority: { points: roundedSeniority, label: 'ותק' },
        gateNote: 'פעילות, כתובת, זמינות, שפה ומגדר הם תנאי סף ואינם מוסיפים נקודות.'
      };
    }
  }

  const eligible = !failures.length && !missingProfileData.length;
  return {
    eligible,
    score,
    ...schedulingQualityBand(score, eligible),
    failures: [...new Set(failures)],
    failureCodes: [...new Set(failureCodes)],
    missingProfileData: [...new Set(missingProfileData)],
    warnings: [...new Set(warnings)],
    explanation: [...scoreReasons, ...warnings].join(', '),
    scoreReasons,
    scoreBreakdown,
    checks,
    schedule,
    issues
  };
}

export function rankInstructors(input) {
  const candidates = input.instructors.map((instructor) => ({
    instructor,
    ...evaluateInstructor({
      ...input,
      instructor,
      profile: input.profiles?.[String(instructor.emp_id)],
      rules: input.rules?.[String(instructor.emp_id)] || [],
      exceptions: input.exceptions?.[String(instructor.emp_id)] || [],
      existingActivities: input.assignments?.[String(instructor.emp_id)] || [],
      travel: input.travel?.[String(instructor.emp_id)] || null,
      weeklyLoad: input.weeklyLoads?.[String(instructor.emp_id)] || 0,
      averageWeeklyLoad: Number(input.averageWeeklyLoad) || 0,
      workloadRatio: input.workloadRatios?.[String(instructor.emp_id)] ?? null,
      averageWorkloadRatio: input.averageWorkloadRatio ?? null,
      fixedCourseCount: input.fixedCourseCounts?.[String(instructor.emp_id)] ?? null,
      weeklyWorkDayCount: input.weeklyWorkDayCounts?.[String(instructor.emp_id)] ?? null
    })
  }));
  return {
    recommended: candidates.filter((candidate) => candidate.qualityBand === 'recommended' && !candidate.warnings.length).sort((a, b) => b.score - a.score),
    exceptions: candidates.filter((candidate) => candidate.eligible && (candidate.qualityBand !== 'recommended' || candidate.warnings.length)).sort((a, b) => b.score - a.score),
    incomplete: candidates.filter((candidate) => !candidate.failures.length && candidate.missingProfileData.length),
    rejected: candidates.filter((candidate) => candidate.failures.length)
  };
}
