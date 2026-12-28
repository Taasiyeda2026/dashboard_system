import { SCHEDULING_SEASON, BLOCKED_SCHEDULING_STATUSES, isSchedulableActivityType, normalizeSchedulingStatus } from './shared/activity-scheduling-eligibility.js';

const text = (value) => String(value ?? '').trim();

export const MISSING_SCHEDULE_FILTER_STORAGE_KEY = 'dashboard:course-scheduling-missing-schedule-ids';

export const SCHEDULING_ROUTE_ERROR_HE = {
  authority_school_lookup_failed: 'לא ניתן לטעון את רשימת בתי הספר לחישוב מרחקים. נסו שוב; אם התקלה חוזרת, בדקו את הרשאות המסד.',
  cache_read_failed: 'קריאת מטמון המרחקים נכשלה. נסו שוב בעוד רגע.',
  cache_write_failed: 'שמירת מסלול במטמון המרחקים נכשלה. המנה לא הושלמה — ניתן להריץ שוב להמשך.',
  route_service_unavailable: 'שירות חישוב המסלולים אינו זמין כרגע. נסו שוב מאוחר יותר.',
  route_provider_rate_limited: 'שירות המפות הגיע למגבלת בקשות. החישוב הופסק; מסלולים שכבר נשמרו נשארו תקינים.',
  route_provider_authorization_failed: 'שירות המפות דחה את הרשאת השרת. נדרשת בדיקת מפתח והרשאות Google Maps.',
  route_data_invalid: 'שירות המפות החזיר נתוני מסלול לא תקינים. לא נשמר מרחק משוער.',
  route_not_found: 'לא נמצא מסלול עבור אחת הכתובות. בדקו את הכתובת במקור הנתונים.',
  unverified_zero_route: 'שירות המפות החזיר מרחק אפס בין שני מקומות שונים. המסלול לא נשמר.',
  google_key_not_configured: 'מפתח Google Maps אינו מוגדר בשרת. לא ניתן לבנות את מאגר המרחקים עד להגדרתו.',
  scheduling_permission_denied: 'אין הרשאה לחישוב מסלולי שיבוץ. נדרשת הרשאת שיבוצים.',
  scheduling_school_sector_missing: 'לא ניתן לבצע שיבוץ לפני שיוגדר בית ספר עם מגזר תקין.',
  authentication_required: 'יש להתחבר מחדש כדי לבנות את מאגר המרחקים.',
  authorization_check_failed: 'בדיקת ההרשאות נכשלה. נסו להתחבר מחדש ואז להריץ שוב.',
  instructor_lookup_failed: 'לא ניתן לטעון את רשימת המדריכים לחישוב מרחקים. נסו שוב.',
  invalid_authentication: 'ההתחברות אינה תקפה. יש להתחבר מחדש.',
  server_configuration_missing: 'הגדרות השרת לחישוב מסלולים חסרות. פנו לתמיכה טכנית.',
  missing_or_invalid_locations: 'חסרות כתובות תקינות לחישוב המסלול.',
  missing_address: 'חסרה כתובת למדריך פעיל. המסלולים שלו דולגו עד להשלמת הכתובת במקור הנתונים.',
  school_address_lookup_failed: 'לא ניתן לטעון את כתובות בתי הספר לשיבוץ. חישוב המרחקים הופסק כדי לא להשתמש בשם בית ספר ככתובת.',
  invalid_payroll_month: 'יש לבחור חודש תקין בפורמט YYYY-MM לפני עדכון מרחקים לבקרת שכר.',
  payroll_activity_lookup_failed: 'לא ניתן לטעון את פעילויות החודש לחישוב מרחקים. נסו שוב.',
  route_database_failed: 'קריאה או שמירה של נתוני המסלול נכשלה.',
  ambiguous_school_location: 'לא ניתן להבחין בין מיקומי בתי הספר לפי הכתובות השמורות.',
  location_review_required: 'המסלול חסום עד לבדיקת מיקומי המוצא והיעד.',
  missing_instructor_address: 'חסרה כתובת למדריך.',
  missing_school_address: 'חסרה כתובת לבית הספר.',
  payroll_school_catalog_lookup_failed: 'לא ניתן לטעון את קטלוג בתי הספר להשלמת מרחקי בקרת השכר.'
};

export function translateSchedulingRouteError(codeOrMessage, fallback = 'פעולת המרחקים נכשלה. נסו שוב.') {
  const raw = text(codeOrMessage);
  if (!raw) return fallback;
  if (/edge function returned a non-2xx status code/i.test(raw)) {
    return 'שירות חישוב המסלולים החזיר שגיאה. בדקו הרשאות, מפתח מפות וחיבור — ואז הריצו שוב.';
  }
  if (SCHEDULING_ROUTE_ERROR_HE[raw]) return SCHEDULING_ROUTE_ERROR_HE[raw];
  for (const [code, message] of Object.entries(SCHEDULING_ROUTE_ERROR_HE)) {
    if (raw.includes(code)) return message;
  }
  return raw || fallback;
}

export function emptyDistanceBuildStats() {
  return {
    required_count: 0,
    existing_count: 0,
    missing_count: 0,
    refresh_required_count: 0,
    total_count: 0,
    processed_count: 0,
    inserted_count: 0,
    renewed_count: 0,
    already_valid_count: 0,
    skipped_count: 0,
    skipped_instructors_missing_address_count: 0,
    failed_count: 0,
    remaining_count: 0,
    failures: [],
    month: '',
    relevant_meeting_count: 0,
    relevant_instructor_count: 0,
    relevant_location_count: 0,
    unresolved_location_count: 0,
    ambiguous_location_count: 0,
    missing_instructor_address_count: 0,
    exceptions: []
  };
}

export function dedupeDistanceBuildFailures(failures = []) {
  const seen = new Set();
  const unique = [];
  for (const row of failures || []) {
    const key = `${text(row?.entity_type)}|${text(row?.entity_id)}|${text(row?.reason)}`;
    if (!key || key === '||' || seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }
  return unique;
}

export function mergeDistanceBuildStats(acc, batch) {
  const next = { ...acc };
  next.total_count = Number(batch?.total_count) || next.total_count;
  for (const field of ['required_count', 'existing_count', 'missing_count', 'refresh_required_count']) {
    if (Number.isFinite(Number(batch?.[field]))) next[field] = Number(batch[field]);
  }
  next.processed_count += Number(batch?.processed_count) || 0;
  next.inserted_count += Number(batch?.inserted_count) || 0;
  next.renewed_count += Number(batch?.renewed_count) || 0;
  next.already_valid_count += Number(batch?.already_valid_count) || 0;
  next.skipped_count = Math.max(next.skipped_count, Number(batch?.skipped_count) || 0);
  next.skipped_instructors_missing_address_count = Math.max(
    next.skipped_instructors_missing_address_count,
    Number(batch?.skipped_instructors_missing_address_count) || 0
  );
  if (text(batch?.month)) next.month = text(batch.month);
  for (const field of [
    'relevant_meeting_count',
    'relevant_instructor_count',
    'relevant_location_count',
    'unresolved_location_count',
    'ambiguous_location_count',
    'missing_instructor_address_count'
  ]) {
    if (Number.isFinite(Number(batch?.[field]))) next[field] = Number(batch[field]);
  }
  if (Array.isArray(batch?.exceptions)) next.exceptions = batch.exceptions.slice(0, 50);
  next.failed_count += Number(batch?.failed_count) || 0;
  next.remaining_count = Number(batch?.remaining_count) || 0;
  const failures = Array.isArray(batch?.failures) ? batch.failures : [];
  next.failures = dedupeDistanceBuildFailures([...(next.failures || []), ...failures]).slice(0, 100);
  return next;
}

export function distanceBuildFailureDetails(failures = [], data = {}) {
  const names = new Map();
  const add = (key, name, overwrite = false) => {
    const label = text(name);
    if (label && (overwrite || !names.has(key))) names.set(key, label);
  };
  for (const activity of data?.activities || []) {
    if (text(activity.school_id)) add(`school_id:${text(activity.school_id)}`, activity.school);
    if (text(activity.emp_id)) add(`instructor:${text(activity.emp_id)}`, activity.instructor_name);
    if (text(activity.emp_id_2)) add(`instructor:${text(activity.emp_id_2)}`, activity.instructor_name_2);
  }
  for (const instructor of [...(data?.manualInstructors || []), ...(data?.instructors || [])]) {
    if (text(instructor.emp_id)) add(`instructor:${text(instructor.emp_id)}`, instructor.full_name || instructor.name, true);
  }
  for (const school of data?.schoolLocations || []) {
    if (text(school.school_id)) {
      const name = text(school.school_name);
      const authority = text(school.authority_name);
      add(`school_id:${text(school.school_id)}`, name && authority && !name.includes(authority) ? `${name} (${authority})` : name, true);
    }
    if (text(school.entity_key)) add(text(school.entity_key), school.school_name);
  }

  const endpoint = (key, provided) => {
    if (names.has(key)) return names.get(key);
    if (text(provided)) return text(provided);
    if (key.startsWith('instructor:')) return `מדריך ${key.slice('instructor:'.length)}`;
    if (key.startsWith('school_id:')) return `בית ספר ${key.slice('school_id:'.length)}`;
    if (key.startsWith('school_ref|')) {
      const [, authority, name] = key.split('|');
      return [name, authority].filter(Boolean).join(', ') || 'בית ספר';
    }
    if (key === 'training:base_training') return 'הכשרת בסיס';
    if (key.startsWith('operation:')) return key.slice('operation:'.length);
    if (key.startsWith('location:')) return key.split(':')[2] || 'יעד';
    return key || 'מיקום לא ידוע';
  };

  return (failures || []).filter(Boolean).map((failure) => {
    const id = text(failure.entity_id);
    const parts = id.split('->');
    const route = parts.length === 2
      ? `מוצא: ${endpoint(parts[0], failure.origin_name)} · יעד: ${endpoint(parts[1], failure.destination_name)}`
      : endpoint(id, failure.origin_name);
    const reason = translateSchedulingRouteError(failure.reason, 'חישוב המסלול נכשל.');
    return {
      route,
      reason: /^[a-z][a-z0-9_]*$/.test(reason) ? 'חישוב המסלול נכשל.' : reason
    };
  });
}

export function formatDistanceBuildProgress(stats = {}, { stopped = false, done = false } = {}) {
  const missingInstructors = Number(stats.skipped_instructors_missing_address_count) || 0;
  const skippedTotal = Number(stats.skipped_count) || 0;
  const skippedOther = Math.max(0, skippedTotal - missingInstructors);
  const failedCount = Number(stats.failed_count) || 0;
  const lines = [
    `סך מסלולים: ${Number(stats.total_count) || 0}`,
    `עובדו: ${Number(stats.processed_count) || 0}`,
    `נוספו: ${Number(stats.inserted_count) || 0}`,
    `חודשו: ${Number(stats.renewed_count) || 0}`,
    `כבר היו תקפים: ${Number(stats.already_valid_count) || 0}`,
    `מדריכים פעילים ללא כתובת: ${missingInstructors}`,
    `דולגו מסיבות אחרות: ${skippedOther}`,
    `נכשלו: ${failedCount}`,
    `נותרו: ${Number(stats.remaining_count) || 0}`
  ];
  let prefix = 'בונה את מאגר המרחקים…';
  if (stopped) {
    prefix = 'בניית מאגר המרחקים נעצרה וניתן להמשיך בהרצה נוספת.';
  } else if (done && failedCount > 0) {
    prefix = 'בניית מאגר המרחקים הושלמה עם כשלים.';
  } else if (done) {
    prefix = 'בניית מאגר המרחקים הושלמה בהצלחה.';
  }
  const failureNote = (stats.failures || []).length
    ? ` כשלים לדוגמה: ${(stats.failures || []).slice(0, 5).map((row) => `${row.entity_type} ${row.entity_id} (${translateSchedulingRouteError(row.reason, row.reason)})`).join(' · ')}.`
    : '';
  return `${prefix} ${lines.join(' · ')}.${failureNote}`;
}

export function isOpenSchool2027Course(activity = {}) {
  if (text(activity.activity_season) !== SCHEDULING_SEASON) return false;
  if (!isSchedulableActivityType(activity.activity_type || activity.type)) return false;
  const status = normalizeSchedulingStatus(activity.status ?? activity.activity_status);
  if (BLOCKED_SCHEDULING_STATUSES.has(status)) return false;
  return ['פתוח', 'open'].includes(status);
}

export function isMissingScheduleCourse(activity = {}) {
  if (!isOpenSchool2027Course(activity)) return false;
  return !text(activity.start_date) || !text(activity.start_time);
}

export function collectMissingScheduleCourseIds(activities = []) {
  return (activities || [])
    .filter(isMissingScheduleCourse)
    .map((course) => text(course.row_id || course.RowID || course.id))
    .filter(Boolean);
}

export function readMissingScheduleIdSet(storage = globalThis.sessionStorage) {
  try {
    const raw = storage?.getItem?.(MISSING_SCHEDULE_FILTER_STORAGE_KEY);
    const ids = JSON.parse(raw || '[]');
    return new Set((Array.isArray(ids) ? ids : []).map((value) => text(value)).filter(Boolean));
  } catch {
    return new Set();
  }
}

export function applyMissingScheduleFilter(rows, state = {}, storage = globalThis.sessionStorage) {
  if (!state?.activitiesMissingScheduleOnly) return rows;
  const idSet = readMissingScheduleIdSet(storage);
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    const id = text(row?.row_id || row?.RowID || row?.id);
    if (idSet.size && idSet.has(id)) return true;
    return isMissingScheduleCourse(row);
  });
}

export function courseSchedulingDataReadiness(activities = []) {
  const openCourses = (activities || []).filter(isOpenSchool2027Course);
  let missingStartDate = 0;
  let missingStartTime = 0;
  let missingScheduleCount = 0;
  let readyForInterface = 0;
  for (const course of openCourses) {
    const hasDate = !!text(course.start_date);
    const hasTime = !!text(course.start_time);
    if (hasDate && hasTime) readyForInterface += 1;
    if (!hasDate) missingStartDate += 1;
    if (!hasTime) missingStartTime += 1;
    if (!hasDate || !hasTime) missingScheduleCount += 1;
  }
  return {
    openCount: openCourses.length,
    readyForInterface,
    missingStartDate,
    missingStartTime,
    missingScheduleCount
  };
}

export function courseReadinessMissingFields(course = {}) {
  const missing = [];
  const meetings = Array.isArray(course.meetings) && course.meetings.length
    ? course.meetings
    : Array.from({ length: 35 }, (_, index) => course[`date_${index + 1}`]).filter(Boolean).map((date) => ({ date, start_time: course.start_time, end_time: course.end_time }));
  if (!text(course.activity_name || course.program_name || course.name || course.title)) missing.push('שם פעילות');
  if (!text(course.school)) missing.push('בית ספר');
  if (!text(course.school_address)) missing.push('כתובת בית ספר תקינה');
  if (!text(course.calendar_sector)) missing.push('מגזר בית הספר');
  if (!meetings.length) missing.push('תאריכי המפגשים');
  if (!text(course.start_time) || meetings.some((meeting) => !text(meeting.start_time || course.start_time))) missing.push('שעת התחלה');
  if (!text(course.end_time) || meetings.some((meeting) => !text(meeting.end_time || course.end_time))) missing.push('שעת סיום');
  if (!text(course.instruction_language || 'he')) missing.push('שפת הדרכה');
  if (!text(course.required_instructor_gender || 'any')) missing.push('דרישת מגדר');
  return [...new Set(missing)];
}

export function courseReadinessRows(activities = []) {
  return (activities || [])
    .filter(isOpenSchool2027Course)
    .map((course) => ({ course, missing: courseReadinessMissingFields(course) }))
    .filter((row) => row.missing.length);
}

function hasValidAvailabilityRule(rule = {}) {
  if (!rule.available) return false;
  const start = text(rule.start_time);
  const end = text(rule.end_time);
  return start && end && start < end;
}

export function instructorReadinessMissingFields(instructor = {}, profile = null, rules = []) {
  const missing = [];
  if (!text(instructor.address)) missing.push('כתובת');
  if (!Array.isArray(profile?.instruction_languages) || !profile.instruction_languages.length) missing.push('שפות הדרכה');
  if (!rules.length) missing.push('זמינות שבועית');
  if (!rules.some(hasValidAvailabilityRule)) missing.push('יום זמין אחד לפחות עם שעות תקינות');
  return [...new Set(missing)];
}

export function instructorReadinessRows(data = {}) {
  const profiles = new Map((data?.scheduling?.profiles || []).map((row) => [text(row.emp_id), row]));
  const rules = new Map();
  for (const rule of (data?.scheduling?.rules || [])) {
    const empId = text(rule.emp_id);
    if (empId) (rules.get(empId) || rules.set(empId, []).get(empId)).push(rule);
  }
  return (data?.instructors || [])
    .filter((row) => ['yes', 'true', '1'].includes(text(row.active).toLowerCase()))
    .map((instructor) => {
      const empId = text(instructor.emp_id);
      const profile = profiles.get(empId) || null;
      return { instructor, profile, rules: rules.get(empId) || [], missing: instructorReadinessMissingFields(instructor, profile, rules.get(empId) || []) };
    })
    .filter((row) => row.missing.length);
}

export function pickNearestActionableCourse(rowModels = [], todayStr = new Date().toISOString().slice(0, 10)) {
  const actionable = (rowModels || []).filter((row) => row?.bucket && row?.course);
  if (!actionable.length) return null;
  const scored = actionable.map((row) => {
    const start = text(row.course.start_date) || '9999-12-31';
    const days = Math.ceil((new Date(`${start}T00:00:00`) - new Date(`${todayStr}T00:00:00`)) / 86400000);
    return { row, start, days };
  });
  scored.sort((a, b) => {
    const aFuture = a.days >= 0 ? 0 : 1;
    const bFuture = b.days >= 0 ? 0 : 1;
    if (aFuture !== bFuture) return aFuture - bFuture;
    if (aFuture === 0) return a.days - b.days || a.start.localeCompare(b.start);
    return b.days - a.days || b.start.localeCompare(a.start);
  });
  return scored[0]?.row || null;
}

export function normalizePlaceKey(value) {
  return text(value).toLowerCase().replace(/\s+/g, ' ');
}

export function localityCompareKey(value) {
  const normalized = text(value)
    .toLowerCase()
    .replace(/[\u05be\u2010-\u2015\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized === 'דלית אל כרמל' ? 'דאלית אל כרמל' : normalized;
}

export function isSamePlace(origin, destination) {
  return !!text(origin) && !!text(destination)
    && localityCompareKey(origin) === localityCompareKey(destination);
}

export function schoolEntityKey(school = {}) {
  if (school.school_id != null && Number.isFinite(Number(school.school_id))) {
    return `school_id:${Number(school.school_id)}`;
  }
  return [
    'school_ref',
    normalizePlaceKey(school.authority_name || ''),
    normalizePlaceKey(school.school_name || ''),
    normalizePlaceKey(school.address || '')
  ].join('|');
}

export function instructorEntityKey(empId) {
  return `instructor:${Number(empId)}`;
}

export function pairFailureId(originEntityKey, destinationEntityKey) {
  return `${originEntityKey}->${destinationEntityKey}`;
}

function addressScore(address) {
  return text(address).length;
}

export function preferSchoolRow(current, candidate) {
  if (!current) return candidate;
  const currentAuthority = current.authority_id != null ? 1 : 0;
  const candidateAuthority = candidate.authority_id != null ? 1 : 0;
  if (candidateAuthority !== currentAuthority) return candidateAuthority > currentAuthority ? candidate : current;
  if (addressScore(candidate.address) !== addressScore(current.address)) {
    return addressScore(candidate.address) > addressScore(current.address) ? candidate : current;
  }
  return current;
}

export function dedupeAuthoritySchools(schools = []) {
  const byKey = new Map();
  let duplicateCount = 0;
  for (const school of schools || []) {
    const address = text(school.address);
    if (!address) continue;
    const key = schoolEntityKey({ ...school, address });
    if (byKey.has(key)) {
      duplicateCount += 1;
      byKey.set(key, preferSchoolRow(byKey.get(key), { ...school, address }));
      continue;
    }
    byKey.set(key, { ...school, address });
  }
  return {
    schools: [...byKey.values()],
    duplicateCount,
    uniqueCount: byKey.size
  };
}

export function buildSchoolLocationLookup(schoolRows = []) {
  const { schools, duplicateCount, uniqueCount } = dedupeAuthoritySchools(schoolRows);
  const bySchoolId = new Map();
  const byAuthorityAndName = new Map();
  for (const school of schools) {
    if (school.school_id != null && Number.isFinite(Number(school.school_id))) {
      bySchoolId.set(Number(school.school_id), school);
    }
    const nameKey = `${normalizePlaceKey(school.authority_name || '')}|${normalizePlaceKey(school.school_name || '')}`;
    if (nameKey !== '|') byAuthorityAndName.set(nameKey, school);
  }
  return { schools, bySchoolId, byAuthorityAndName, duplicateCount, uniqueCount };
}

export function resolveCanonicalSchoolRow(activity = {}, lookup) {
  const schoolId = activity.school_id == null ? null : Number(activity.school_id);
  if (schoolId != null && Number.isFinite(schoolId) && lookup?.bySchoolId?.has(schoolId)) {
    return lookup.bySchoolId.get(schoolId) || null;
  }
  return null;
}

export function resolveCanonicalSchoolAddress(activity = {}, lookup) {
  return text(resolveCanonicalSchoolRow(activity, lookup)?.address);
}

export function enrichActivitiesWithSchoolAddresses(activities = [], schoolRows = []) {
  const lookup = buildSchoolLocationLookup(schoolRows);
  let missingCount = 0;
  const enriched = (activities || []).map((activity) => {
    const schoolRow = resolveCanonicalSchoolRow(activity, lookup);
    const school_address = text(schoolRow?.address);
    const school_sector = text(schoolRow?.school_sector);
    const calendar_sector = text(schoolRow?.calendar_sector);
    if (!school_address) missingCount += 1;
    return {
      ...activity,
      school_address,
      school_address_missing: !school_address,
      school_sector,
      calendar_sector
    };
  });
  return {
    activities: enriched,
    lookup,
    missingCount,
    uniqueSchoolCount: lookup.uniqueCount,
    duplicateSchoolCount: lookup.duplicateCount
  };
}

export function travelCacheKey(originAddress, destinationAddress) {
  return `${normalizePlaceKey(originAddress)}|${normalizePlaceKey(destinationAddress)}`;
}

function isFiniteMetric(value) {
  if (value == null || value === '') return false;
  return Number.isFinite(Number(value));
}

export function isLookupTravelCacheValid(cached, originAddress, destinationAddress, now = Date.now()) {
  if (!cached) return false;
  const cachedOrigin = text(cached.origin_address);
  const cachedDestination = text(cached.destination_address);
  if (cachedOrigin && cachedOrigin !== text(originAddress)) return false;
  if (cachedDestination && cachedDestination !== text(destinationAddress)) return false;
  const expiresAt = new Date(String(cached.expires_at || '')).getTime();
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return false;
  return isFiniteMetric(cached.distance_km) && isFiniteMetric(cached.duration_minutes);
}

export function isUsableTravelCacheRow(cached, originAddress, destinationAddress) {
  if (!cached) return false;
  const originKey = normalizePlaceKey(originAddress);
  const destinationKey = normalizePlaceKey(destinationAddress);
  const cachedOrigin = normalizePlaceKey(cached.origin_address || cached.origin_key);
  const cachedDestination = normalizePlaceKey(cached.destination_address || cached.destination_key);
  if (cachedOrigin !== originKey || cachedDestination !== destinationKey) return false;
  if (!isFiniteMetric(cached.distance_km) || !isFiniteMetric(cached.duration_minutes)) return false;
  const distance = Number(cached.distance_km);
  const duration = Number(cached.duration_minutes);
  if (distance < 0 || duration < 0) return false;
  if ((distance === 0 || duration === 0) && !isSamePlace(originAddress, destinationAddress)) return false;
  return true;
}

export function travelCacheRouteState(cached, originAddress, destinationAddress, now = Date.now()) {
  if (!isUsableTravelCacheRow(cached, originAddress, destinationAddress)) return 'missing';
  const expiresAt = new Date(String(cached.expires_at || '')).getTime();
  return Number.isFinite(expiresAt) && expiresAt > now ? 'existing' : 'refresh_required';
}

export function calculateTravelCoverage(pairs = [], cacheRows = [], now = Date.now()) {
  const uniquePairs = [...new Map((pairs || []).map((pair) => [travelCacheKey(pair.origin_address, pair.destination_address), pair])).values()];
  let existingCount = 0;
  let refreshRequiredCount = 0;
  for (const pair of uniquePairs) {
    const cached = findCachedRowForPair(cacheRows, pair);
    const state = travelCacheRouteState(cached, pair.origin_address, pair.destination_address, now);
    if (state !== 'missing') existingCount += 1;
    if (state === 'refresh_required') refreshRequiredCount += 1;
  }
  return {
    required_count: uniquePairs.length,
    existing_count: existingCount,
    missing_count: uniquePairs.length - existingCount,
    refresh_required_count: refreshRequiredCount
  };
}

export function resolveSinglePairFromTravelCache(cacheRows = [], originAddress, destinationAddress, now = Date.now()) {
  const originKey = normalizePlaceKey(originAddress);
  const destinationKey = normalizePlaceKey(destinationAddress);
  if (!originKey || !destinationKey) {
    return { calculated: false, reason: 'missing_or_invalid_locations', mapsCall: false };
  }
  const cached = (cacheRows || []).find((row) => (
    normalizePlaceKey(row.origin_key || row.origin_address) === originKey
    && normalizePlaceKey(row.destination_key || row.destination_address) === destinationKey
  )) || null;

  if (isUsableTravelCacheRow(cached, originAddress, destinationAddress)) {
    return {
      calculated: true,
      cached: true,
      renewed: false,
      needs_refresh: travelCacheRouteState(cached, originAddress, destinationAddress, now) === 'refresh_required',
      mapsCall: false,
      distance_km: Number(cached.distance_km),
      duration_minutes: Number(cached.duration_minutes)
    };
  }

  if (isSamePlace(originAddress, destinationAddress)) {
    return {
      calculated: true,
      cached: false,
      renewed: !!cached,
      mapsCall: false,
      distance_km: 0,
      duration_minutes: 0,
      provider: 'same_school'
    };
  }

  return {
    calculated: false,
    cached: false,
    reason: cached ? 'cache_expired_or_invalid' : 'route_not_found',
    mapsCall: true,
    renewed: !!cached
  };
}

export function buildGoogleAddressQuery({ schoolName = '', address = '', authorityName = '' } = {}) {
  const chunks = [schoolName, address, authorityName, 'ישראל'].map(text).filter(Boolean);
  const unique = [];
  for (const chunk of chunks) {
    if (!unique.some((existing) => normalizePlaceKey(existing) === normalizePlaceKey(chunk))) unique.push(chunk);
  }
  return unique.join(', ');
}

function enrichSchool(school) {
  const address = text(school.address);
  return {
    ...school,
    address,
    entity_key: schoolEntityKey({ ...school, address })
  };
}

export function buildInstructorSchoolPairs(instructors = [], schools = []) {
  const { schools: uniqueSchools } = dedupeAuthoritySchools(schools);
  const pairs = [];
  for (const instructor of instructors) {
    const originAddress = text(instructor.address);
    if (!originAddress) continue;
    const originEntityKey = instructorEntityKey(instructor.emp_id);
    for (const rawSchool of uniqueSchools) {
      const school = enrichSchool(rawSchool);
      if (!school.address) continue;
      pairs.push({
        pair_kind: 'instructor_school',
        origin_instructor_emp_id: instructor.emp_id ?? null,
        destination_school_id: school.school_id ?? null,
        origin_address: originAddress,
        destination_address: school.address,
        origin_entity_key: originEntityKey,
        destination_entity_key: school.entity_key,
        query_destination_address: buildGoogleAddressQuery({
          schoolName: school.school_name,
          address: school.address,
          authorityName: school.authority_name
        })
      });
    }
  }
  return pairs;
}

export function buildSchoolSchoolPairs(schools = []) {
  const { schools: uniqueSchools } = dedupeAuthoritySchools(schools);
  const groups = new Map();
  for (const raw of uniqueSchools) {
    const school = enrichSchool(raw);
    if (!school.address) continue;
    const groupKey = school.authority_id != null
      ? `id:${school.authority_id}`
      : `name:${normalizePlaceKey(school.authority_name || '')}`;
    if (!groupKey || groupKey === 'id:null' || groupKey === 'name:') continue;
    const list = groups.get(groupKey) || [];
    list.push(school);
    groups.set(groupKey, list);
  }
  const pairs = [];
  for (const list of groups.values()) {
    for (let i = 0; i < list.length; i += 1) {
      for (let j = 0; j < list.length; j += 1) {
        if (i === j) continue;
        const origin = list[i];
        const destination = list[j];
        if (origin.entity_key === destination.entity_key) continue;
        if (
          origin.school_id != null
          && destination.school_id != null
          && origin.school_id === destination.school_id
        ) continue;
        pairs.push({
          pair_kind: 'school_school',
          origin_school_id: origin.school_id ?? null,
          destination_school_id: destination.school_id ?? null,
          authority_id: origin.authority_id ?? null,
          origin_address: origin.address,
          destination_address: destination.address,
          origin_entity_key: origin.entity_key,
          destination_entity_key: destination.entity_key
        });
      }
    }
  }
  return pairs;
}

export function shouldSkipValidCacheEntry(cached, originAddress, destinationAddress, now = Date.now()) {
  if (!cached) return false;
  if (text(cached.origin_address) !== text(originAddress)) return false;
  if (text(cached.destination_address) !== text(destinationAddress)) return false;
  const expiresAt = new Date(String(cached.expires_at || '')).getTime();
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return false;
  return isFiniteMetric(cached.distance_km) && isFiniteMetric(cached.duration_minutes);
}

export function shouldRenewCacheForAddressChange(cached, originAddress, destinationAddress) {
  if (!cached) return false;
  return text(cached.origin_address) !== text(originAddress)
    || text(cached.destination_address) !== text(destinationAddress);
}

export function findCachedRowForPair(cacheRows = [], pair = {}) {
  const originEntityKey = text(pair.origin_entity_key);
  const destinationEntityKey = text(pair.destination_entity_key);
  if (originEntityKey && destinationEntityKey) {
    const byEntity = (cacheRows || []).find((row) => (
      row.provider === 'google_approved_coordinates'
      && text(row.origin_entity_key) === originEntityKey
      && text(row.destination_entity_key) === destinationEntityKey
    )) || (cacheRows || []).find((row) => (
      text(row.origin_entity_key) === originEntityKey
      && text(row.destination_entity_key) === destinationEntityKey
    ));
    if (byEntity) return byEntity;
  }
  return (cacheRows || []).find((row) => (
    text(row.origin_key) === normalizePlaceKey(pair.origin_address)
    && text(row.destination_key) === normalizePlaceKey(pair.destination_address)
  )) || null;
}

export function classifyTravelCachePair(cacheRows = [], pair = {}, now = Date.now()) {
  const existing = findCachedRowForPair(cacheRows, pair);
  if (shouldSkipValidCacheEntry(existing, pair.origin_address, pair.destination_address, now)) {
    return { action: 'already_valid', mapsCall: false, existing };
  }
  if (!existing) return { action: 'insert', mapsCall: true, existing: null };
  if (shouldRenewCacheForAddressChange(existing, pair.origin_address, pair.destination_address)) {
    return { action: 'renew', mapsCall: true, existing };
  }
  return { action: 'renew', mapsCall: true, existing };
}

export function simulateConsecutiveTravelBuilds(pairs = [], { now = Date.now(), routeFactory } = {}) {
  const cache = [];
  const runs = [];
  const makeRoute = routeFactory || (() => ({ distance_km: 1.5, duration_minutes: 8 }));
  for (let runIndex = 0; runIndex < 2; runIndex += 1) {
    const stats = emptyDistanceBuildStats();
    stats.total_count = pairs.length;
    let mapsCalls = 0;
    for (const pair of pairs) {
      const decision = classifyTravelCachePair(cache, pair, now);
      if (decision.action === 'already_valid') {
        stats.already_valid_count += 1;
        stats.processed_count += 1;
        continue;
      }
      mapsCalls += 1;
      const route = makeRoute(pair);
      const row = {
        origin_key: normalizePlaceKey(pair.origin_address),
        destination_key: normalizePlaceKey(pair.destination_address),
        origin_address: pair.origin_address,
        destination_address: pair.destination_address,
        origin_entity_key: pair.origin_entity_key,
        destination_entity_key: pair.destination_entity_key,
        destination_school_id: pair.destination_school_id ?? null,
        origin_school_id: pair.origin_school_id ?? null,
        distance_km: route.distance_km,
        duration_minutes: route.duration_minutes,
        expires_at: new Date(now + 30 * 86400000).toISOString()
      };
      if (decision.existing) {
        const index = cache.indexOf(decision.existing);
        if (index >= 0) cache.splice(index, 1, row);
        else cache.push(row);
        stats.renewed_count += 1;
      } else {
        cache.push(row);
        stats.inserted_count += 1;
      }
      stats.processed_count += 1;
    }
    runs.push({ stats, mapsCalls, cacheSize: cache.length });
  }
  return { runs, cache };
}

export async function invokeSchedulingRouteBuild(invoke, body) {
  const { data, error } = await invoke(body);
  let payload = data && typeof data === 'object' ? data : null;
  if (error && !payload && error.context && typeof error.context.json === 'function') {
    try {
      const response = typeof error.context.clone === 'function' ? error.context.clone() : error.context;
      const body = await response.json();
      if (body && typeof body === 'object') payload = body;
    } catch {
      // Keep the original error when the response has no JSON body.
    }
  }
  const code = payload?.error || payload?.reason || '';
  if (error) {
    const message = translateSchedulingRouteError(code || error.message);
    const err = new Error(message);
    err.code = code || 'route_service_unavailable';
    err.payload = payload;
    throw err;
  }
  if (payload?.error && !payload?.calculated && payload?.build !== true) {
    const err = new Error(translateSchedulingRouteError(payload.error));
    err.code = payload.error;
    err.payload = payload;
    throw err;
  }
  return payload;
}

export async function loadDistanceCoverage(invoke, scope = 'all', options = {}) {
  const body = { mode: 'coverage', scope };
  if (scope === 'payroll_month') body.month = options.month;
  const coverage = await invokeSchedulingRouteBuild(invoke, body);
  return mergeDistanceBuildStats(emptyDistanceBuildStats(), coverage);
}

export async function runDistanceBuildLoop({
  invoke,
  scope = 'all',
  month,
  limit = 50,
  initialCoverage = null,
  shouldStop = () => false,
  onProgress = async () => {}
} = {}) {
  let cursor = null;
  let done = false;
  let stats = initialCoverage
    ? mergeDistanceBuildStats(emptyDistanceBuildStats(), initialCoverage)
    : emptyDistanceBuildStats();
  let stopped = false;

  // Maintenance is a delta operation. The screen already loaded authoritative
  // coverage immediately before starting the build, so when nothing is missing
  // there is no reason to enter build_cache and rescan the complete route
  // universe from cursor 0. Valid cached routes remain completely untouched.
  if (initialCoverage) {
    const pending = (Number(initialCoverage.missing_count) || 0)
      + (Number(initialCoverage.refresh_required_count) || 0);
    if (pending === 0) {
      stats.remaining_count = 0;
      return { stats, done: true, stopped: false };
    }
  }

  while (!done) {
    if (shouldStop()) {
      stopped = true;
      break;
    }
    const body = {
      mode: 'build_cache',
      scope,
      cursor,
      limit
    };
    if (scope === 'payroll_month') body.month = month;
    let batch;
    try {
      batch = await invokeSchedulingRouteBuild(invoke, body);
    } catch (error) {
      if (error && typeof error === 'object') {
        error.stats = mergeDistanceBuildStats(stats, {
          failures: Array.isArray(error.payload?.failures) ? error.payload.failures : []
        });
      }
      throw error;
    }
    stats = mergeDistanceBuildStats(stats, batch);
    done = !!batch?.done;
    cursor = batch?.next_cursor || null;
    await onProgress({ stats, done, stopped: false, batch });
    if (!done && !cursor) break;
  }

  return { stats, done, stopped };
}
