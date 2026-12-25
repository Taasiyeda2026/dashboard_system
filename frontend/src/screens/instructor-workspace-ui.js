import { escapeHtml } from './shared/html.js';
import { dsEmptyState } from './shared/layout.js';
import { formatDateHe, formatTimeRangeShort } from './shared/format-date.js';
import { activityTypeIconSvg } from './shared/activity-type-icons.js';
import { INSTRUCTOR_WEEKDAYS } from './instructor-scheduling-data.js';
import { formatInstructorSeniority, instructorSeniorityValues } from './instructor-seniority.js';
import { instructorBonusTermLabel } from '../attendance-course-bonuses.js';

export function text(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

export function activeFlag(value) {
  if (value === false || value === 0) return 'no';
  const normalized = String(value ?? '').trim().toLowerCase();
  return ['no', 'false', '0'].includes(normalized) ? 'no' : 'yes';
}

export function assigned(row) {
  return !!row?.has_activity_stats || Number(row?.programs_count || 0) + Number(row?.one_day_count || 0) > 0;
}

const TYPES = [
  { keys: ['course', 'קורס', 'קורסים'], label: 'קורסים', icon: 'course' },
  { keys: ['workshop', 'סדנה', 'סדנאות'], label: 'סדנאות', icon: 'workshop' },
  { keys: ['escape_room', 'escape room', 'חדר בריחה'], label: 'חדרי בריחה', icon: 'escape_room' },
  { keys: ['tour', 'סיור', 'סיורים'], label: 'סיורים', icon: 'tour' },
  { keys: ['after_school', 'אפטרסקול'], label: 'אפטרסקול', icon: 'after_school' }
];

// Longer names must still render in full on one line, so the card shrinks to
// fit its own name (see .instructor-card in instructors.js) and this only
// scales the font down as a fallback for names that would otherwise force the
// card wider than a short name needs to be.
function instructorCardNameFontSize(name) {
  const len = name.length;
  if (len <= 11) return '1rem';
  if (len <= 14) return '.95rem';
  if (len <= 17) return '.89rem';
  if (len <= 20) return '.83rem';
  if (len <= 24) return '.77rem';
  return '.7rem';
}

function employeeFileIconSvg() {
  return '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 7.5h6l2-2h9v13h-17z"/><path d="M3.5 9h17"/><path d="M8 14h8"/></svg>';
}

export function instructorCard(row, { canViewEmployeeFiles = false } = {}) {
  const counts = row.activity_type_counts || {};
  const statItems = TYPES.map(({ keys, label, icon }) => {
    const count = keys.reduce((sum, key) => sum + Number(counts[key] || 0), 0);
    if (count === 0) return null;
    return `<span title="${escapeHtml(label)}" class="instructor-card__stat"><span aria-hidden="true">${activityTypeIconSvg(icon, 13)}</span><strong>${count}</strong></span>`;
  }).filter(Boolean);
  const hasActivity = statItems.length > 0;
  const name = text(row.full_name || row.emp_id) || '—';
  const employeeFileAction = canViewEmployeeFiles && activeFlag(row.active) === 'yes'
    ? `<button type="button" class="instructor-card__employee-file-action instructor-card__employee-file-action--${escapeHtml(row.scheduling_profile?.gender || 'neutral')}" data-instructor-employee-file="${escapeHtml(row.emp_id)}" title="תיק עובד" aria-label="תיק עובד">${employeeFileIconSvg()}</button>`
    : '';
  return `<article class="instructor-card-shell"><button type="button" class="instructor-card instructor-card__profile-action" data-instructor-profile="${escapeHtml(row.emp_id)}" data-instructor-card="${escapeHtml(row.emp_id)}">
    <span class="instructor-card__name" style="font-size:${instructorCardNameFontSize(name)}">${escapeHtml(name)}</span>
    <span class="instructor-card__id">${escapeHtml(row.emp_id || '')}</span>
    ${hasActivity ? `<span class="instructor-card__stats">${statItems.join('')}</span>` : ''}
  </button>${employeeFileAction}</article>`;
}

function field(label, value, dir = 'rtl') {
  const displayValue = text(value) || '—';
  return `<div class="instructor-profile__field"><span class="instructor-profile__field-label">${escapeHtml(label)}</span><span class="instructor-profile__field-value${displayValue === '—' || displayValue === 'ללא' || displayValue === 'לא הוגדר' ? ' instructor-profile__field-value--muted' : ''}" dir="${dir}">${escapeHtml(displayValue)}</span></div>`;
}

function timeRangeHtml(start, end, className = 'instructor-time-range') {
  return `<bdi class="${className}" dir="ltr">${escapeHtml(formatTimeRangeShort(start, end))}</bdi>`;
}

function weeklySummary(row) {
  const byDay = new Map((row.availability_rules || []).map((rule) => [Number(rule.weekday), rule]));
  return INSTRUCTOR_WEEKDAYS.map((day) => {
    const rule = byDay.get(day.value);
    if (!rule || !rule.available) return `<div>${escapeHtml(day.label)}: לא זמין</div>`;
    return `<div>${escapeHtml(day.label)}: ${timeRangeHtml(rule.start_time, rule.end_time)}</div>`;
  });
}

export function schedulingProfileMissingFields(row = {}) {
  const profile = row.scheduling_profile;
  const missing = [];
  if (!text(row.address)) missing.push('כתובת');
  if (!profile?.gender) missing.push('מגדר');
  if (!profile?.instruction_languages?.length) missing.push('שפות הדרכה');
  if (!(row.availability_rules || []).some((rule) => rule?.available && rule?.start_time && rule?.end_time)) missing.push('זמינות שבועית');
  return missing;
}

function activitiesHtml(items) {
  if (!items.length) return dsEmptyState('אין פעילויות פעילות או עתידיות למדריך זה');
  return `<div style="overflow:auto"><table class="ds-table" dir="rtl"><thead><tr><th>פעילות</th><th>בית ספר</th><th>רשות</th><th>תקופה</th></tr></thead><tbody>${items.map((item) => {
    const id = text(item.row_id || item.RowID || item.source_row_id);
    const start = item.start_date ? formatDateHe(item.start_date) : '—';
    const end = item.end_date ? formatDateHe(item.end_date) : '';
    return `<tr><td><button type="button" class="ds-link-btn" data-open-instructor-activity="${escapeHtml(id)}">${escapeHtml(item.activity_name || '—')}</button></td><td>${escapeHtml(item.school || '—')}</td><td>${escapeHtml(item.authority || '—')}</td><td>${escapeHtml(end ? `${start}–${end}` : start)}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}

export function profileHtml(row, activities, canEdit, schedulingLoaded, courseOptions = [], bonusTerms = null) {
  const profile = row.scheduling_profile || {};
  const exceptions = row.availability_exceptions || [];
  const profileMissing = schedulingProfileMissingFields(row);
  const blockedAuthorities = Array.isArray(profile.blocked_authorities)
    ? profile.blocked_authorities.map((name) => String(name || '').trim()).filter(Boolean)
    : [];
  const blockedAuthoritiesLabel = blockedAuthorities.length
    ? blockedAuthorities.join(' · ')
    : 'אין';
  const blockedCourseIds = profile.course_restriction_mode === 'block_selected'
    ? (profile.course_ids || []).map(String)
    : [];
  const courseLabels = new Map(courseOptions.map((item) => [String(item.value), item.label]));
  const blockedCoursesLabel = blockedCourseIds.length
    ? blockedCourseIds.map((id) => courseLabels.get(id) || id).join(' · ')
    : 'אין';
  return `<div dir="rtl" class="instructor-profile">
    ${profileMissing.length ? `<p class="scheduling-warning"><b>חסר להשלמה:</b> ${escapeHtml(profileMissing.join(', '))}.</p>` : ''}
    <section class="instructor-profile__section"><div class="instructor-profile__section-head"><h3>פרטי מדריך</h3>${canEdit ? '<button type="button" class="ds-btn ds-btn--sm instructor-profile__action" data-edit-instructor-contact>עריכת פרטים</button>' : ''}</div><div class="instructor-profile__fields">${field('נייד', row.mobile || row.phone, 'ltr')}${field('דוא״ל', row.email, 'ltr')}${field('כתובת', row.address)}${field('סוג העסקה', row.employment_type)}${field('ותק', formatInstructorSeniority(row.seniority_years))}${field('מנהל ישיר', row.direct_manager)}</div></section>
    ${bonusTerms ? `<section class="instructor-profile__section"><div class="instructor-profile__section-head"><h3>בונוסים</h3><button type="button" class="ds-btn ds-btn--sm instructor-profile__action" data-edit-instructor-bonus>עריכת בונוסים</button></div><div class="instructor-profile__fields">${field('בונוס אמצע קורס', instructorBonusTermLabel(bonusTerms.mid_eligible, bonusTerms.mid_amount))}${field('בונוס סיום קורס', instructorBonusTermLabel(bonusTerms.end_eligible, bonusTerms.end_amount))}</div></section>` : ''}
    <section class="instructor-profile__section"><div class="instructor-profile__section-head"><h3>זמינות ואילוצים</h3>${canEdit ? '<button type="button" class="ds-btn ds-btn--sm ds-btn--primary instructor-profile__action" data-edit-instructor-constraints>עדכון אילוצים</button>' : ''}</div>${schedulingLoaded ? `<div class="instructor-profile__availability">${weeklySummary(row).join('')}</div>${exceptions.length ? `<div class="ds-muted">${exceptions.length} חריגים לפי תאריך</div>` : ''}` : '<p class="ds-muted">אזור האילוצים אינו זמין לחשבון זה.</p>'}</section>
    <section style="display:grid;gap:10px"><div style="display:flex;justify-content:space-between;align-items:center"><h3 style="margin:0">התאמה לשיבוץ</h3>${canEdit ? '<button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-edit-instructor-matching>עריכת התאמה</button>' : ''}</div><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:9px">${field('מגדר', profile.gender === 'female' ? 'מדריכה' : profile.gender === 'male' ? 'מדריך' : 'טרם הוגדר')}${field('שפות הדרכה', (profile.instruction_languages || []).map(v => v === 'he' ? 'עברית' : 'ערבית').join(', '))}${field('רשויות חסומות', blockedAuthoritiesLabel)}${field('קורסים חסומים', blockedCoursesLabel)}</div>${profile.matching_note ? `<p class="ds-muted">הערה פנימית: ${escapeHtml(profile.matching_note)}</p>` : ''}</section>
    <section style="display:grid;gap:10px"><h3 style="margin:0">פעילויות פעילות ועתידיות <span class="ds-badge">${activities.length}</span></h3>${activitiesHtml(activities)}</section>
  </div>`;
}

export function matchingForm(row, options = {}) {
  const p = row.scheduling_profile || {};
  const checked = (items, value) => (items || []).includes(value) ? ' checked' : '';
  const choice = (name, value, label, current) => `<label class="instructor-matching__choice"><input type="radio" name="${name}" value="${value}"${current === value ? ' checked' : ''}><span>${label}</span></label>`;
  const selectedBlocked = Array.isArray(p.blocked_authorities)
    ? p.blocked_authorities.map((name) => String(name || '').trim()).filter(Boolean)
    : [];
  const selectedCourseIds = p.course_restriction_mode === 'block_selected'
    ? [...new Set((p.course_ids || []).map((id) => String(id).trim()).filter(Boolean))]
    : [];
  const courses = [...new Map((options.courses || []).map((item) => [
    String(item.value), { value: String(item.value), label: String(item.label) }
  ])).values()].filter((item) => item.value && item.label)
    .sort((a,b) => a.label.localeCompare(b.label, 'he'));
  const courseLabels = new Map(courses.map((item) => [item.value,item.label]));
  const selectedCourseChips = selectedCourseIds.map((id) => {
    const label = courseLabels.get(id) || id;
    return `<span class="instructor-matching__chip">${escapeHtml(label)}<button type="button" class="instructor-matching__chip-remove" data-remove-blocked-course="${escapeHtml(id)}" aria-label="הסרת ${escapeHtml(label)}">×</button></span>`;
  }).join('');
  const courseOptions = courses.map((item) => `<option value="${escapeHtml(item.value)}">${escapeHtml(item.label)}</option>`).join('');
  const authorityOptions = (Array.isArray(options.authorities) ? options.authorities : [])
    .map((item) => ({
      value: String(item?.label || item?.value || '').trim(),
      label: String(item?.label || item?.value || '').trim()
    }))
    .filter((item) => item.value);
  const uniqueAuthorities = [...new Map(authorityOptions.map((item) => [item.value.toLocaleLowerCase('he-IL'), item])).values()]
    .sort((a, b) => a.label.localeCompare(b.label, 'he'));
  const chips = selectedBlocked.map((name) => (
    `<span class="instructor-matching__chip" data-blocked-authority-chip="${escapeHtml(name)}">${escapeHtml(name)}<button type="button" class="instructor-matching__chip-remove" data-remove-blocked-authority="${escapeHtml(name)}" aria-label="הסרת ${escapeHtml(name)}">×</button></span>`
  )).join('');
  const optionHtml = uniqueAuthorities.map((item) => (
    `<option value="${escapeHtml(item.value)}"></option>`
  )).join('');
  return `<form class="instructor-matching" dir="rtl" data-instructor-matching-form>
    <section class="instructor-matching__card"><h3>התאמה בסיסית</h3><div class="instructor-matching__basic-grid"><fieldset><legend>מגדר</legend><div class="instructor-matching__choices">${choice('gender','','טרם הוגדר',p.gender || '')}${choice('gender','female','מדריכה',p.gender || '')}${choice('gender','male','מדריך',p.gender || '')}</div></fieldset><fieldset><legend>שפות הדרכה</legend><div class="instructor-matching__choices"><label class="instructor-matching__choice"><input type="checkbox" name="language" value="he"${checked(p.instruction_languages,'he')}><span>עברית</span></label><label class="instructor-matching__choice"><input type="checkbox" name="language" value="ar"${checked(p.instruction_languages,'ar')}><span>ערבית</span></label></div></fieldset></div></section>
    <section class="instructor-matching__card"><h3>רשויות חסומות</h3>
      <p class="ds-muted" style="margin:0 0 8px">המדריך לא יוצע ולא ישובץ לפעילויות ברשויות אלו.</p>
      <div class="instructor-matching__blocked-authorities" data-blocked-authorities>
        <div class="instructor-matching__chips" data-blocked-authority-chips>${chips || '<span class="ds-muted" data-blocked-authority-empty>לא נבחרו רשויות</span>'}</div>
        <label class="instructor-matching__authority-search"><span>חיפוש והוספת רשות</span>
          <input class="ds-input" type="search" list="instructor-blocked-authority-options" placeholder="הקלידו שם רשות…" data-blocked-authority-search autocomplete="off">
        </label>
        <datalist id="instructor-blocked-authority-options">${optionHtml}</datalist>
        <input type="hidden" name="blocked_authorities" value="${escapeHtml(selectedBlocked.join('\u001f'))}" data-blocked-authorities-value>
      </div>
    </section>
    <section class="instructor-matching__card"><h3>קורסים חסומים לשיבוץ</h3>
      <p class="ds-muted" style="margin:0 0 8px">בחירת קורס תמנע הצעות שיבוץ חדשות של המדריך לקורס זה. שיבוצים שכבר אושרו לא יתבטלו.</p>
      <div class="instructor-matching__chips" data-blocked-course-chips>${selectedCourseChips || '<span class="ds-muted">לא נבחרו קורסים</span>'}</div>
      <label style="display:grid;gap:5px;margin-top:8px"><span>בחירת קורס מהרשימה</span>
        <select class="ds-input" data-blocked-course-select aria-label="בחרו קורס לחסימה">
          <option value="">בחירת קורס להוספה…</option>${courseOptions}
        </select>
      </label>
      <input type="hidden" data-blocked-courses-value value="${escapeHtml(selectedCourseIds.join('\u001f'))}">
    </section>
    <section class="instructor-matching__card"><h3>הערה פנימית</h3><label class="instructor-matching__note"><span>הערת התאמה פנימית</span><textarea class="ds-input" name="matching_note" rows="4">${escapeHtml(p.matching_note || '')}</textarea><small>ההערה מיועדת לצוות התפעול ואינה מוצגת למדריך/ה.</small></label></section>
    <p class="instructor-matching__status" role="alert" data-matching-status hidden></p>
  </form>`;
}

export function contactForm(row) {
  const input = (label, name, value, type = 'text', dir = 'rtl') => `<label style="display:grid;gap:5px"><span class="ds-muted">${escapeHtml(label)}</span><input class="ds-input" type="${type}" name="${name}" value="${escapeHtml(value || '')}" dir="${dir}"></label>`;
  const select = (label, name, value, options) => `<label style="display:grid;gap:5px"><span class="ds-muted">${escapeHtml(label)}</span><select class="ds-input" name="${name}">${options.map((option) => `<option value="${escapeHtml(option.value)}"${String(option.value) === String(value ?? '') ? ' selected' : ''}>${escapeHtml(option.label)}</option>`).join('')}</select></label>`;
  const seniorityOptions = [{ value: '', label: 'לא הוגדר' }, ...instructorSeniorityValues().map((year) => ({ value: String(year), label: String(year) }))];
  return `<div dir="rtl" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px">${input('שם מלא','full_name',row.full_name)}${input('נייד','mobile',row.mobile,'tel','ltr')}${input('דוא״ל','email',row.email,'email','ltr')}${input('כתובת','address',row.address)}${input('סוג העסקה','employment_type',row.employment_type)}${select('ותק','seniority_years',row.seniority_years,seniorityOptions)}${input('מנהל ישיר','direct_manager',row.direct_manager)}<label style="display:grid;gap:5px"><span class="ds-muted">סטטוס</span><select class="ds-input" name="active"><option value="yes"${row.active === 'yes' ? ' selected' : ''}>פעיל</option><option value="no"${row.active === 'no' ? ' selected' : ''}>לא פעיל</option></select></label><p class="ds-muted" data-instructor-form-status style="grid-column:1/-1;margin:0"></p></div>`;
}

function defaultRule(row, weekday) {
  const hit = (row.availability_rules || []).find((rule) => Number(rule.weekday) === weekday);
  if (hit) return hit;
  return { weekday, available: false, start_time: '', end_time: '' };
}

export function constraintsForm(row) {
  const profile = row.scheduling_profile || {};
  const weekly = INSTRUCTOR_WEEKDAYS.map((day) => {
    const rule = defaultRule(row, day.value);
    const disabled = !rule.available;
    return `<div class="instructor-constraints__day" data-weekday-row="${day.value}"><strong>${escapeHtml(day.label)}</strong><label class="instructor-constraints__available"><input type="checkbox" name="available"${rule.available ? ' checked' : ''}> זמין</label><label><span>משעה</span><input class="ds-input ds-input--sm" type="time" name="start_time" value="${escapeHtml(String(rule.start_time || '').slice(0,5))}"${disabled ? ' disabled' : ''}></label><label><span>עד שעה</span><input class="ds-input ds-input--sm" type="time" name="end_time" value="${escapeHtml(String(rule.end_time || '').slice(0,5))}"${disabled ? ' disabled' : ''}></label></div>`;
  }).join('');
  const exceptions = (row.availability_exceptions || []).map((item) => `<div class="instructor-constraints__exception"><span><strong>${escapeHtml(formatDateHe(item.exception_date))}</strong> — ${item.available ? `זמין ${timeRangeHtml(item.start_time, item.end_time)}` : 'חסום'}${item.notes ? ` · ${escapeHtml(item.notes)}` : ''}</span><button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-delete-availability-exception="${escapeHtml(item.id)}">מחיקה</button></div>`).join('');
  return `<form class="instructor-constraints" dir="rtl" data-instructor-constraints-form>
    <section class="instructor-constraints__card"><h3>זמינות שבועית</h3><p class="ds-muted" style="margin:0 0 8px">מסמנים רק את ימי העבודה הרלוונטיים ומגדירים לכל יום את שעות הזמינות.</p><div class="instructor-constraints__week">${weekly}</div><label class="instructor-constraints__notes"><span>הערה פנימית</span><textarea class="ds-input" name="notes" rows="2">${escapeHtml(profile.notes || '')}</textarea></label></section>
    <section class="instructor-constraints__card"><h3>חריגים לפי תאריך</h3><div class="instructor-constraints__exceptions">${exceptions || '<span class="ds-muted">לא הוגדרו חריגים.</span>'}</div><div class="instructor-constraints__exception-form"><label>תאריך<input class="ds-input ds-input--sm" type="date" name="exception_date"></label><label>סוג<select class="ds-input ds-input--sm" name="exception_available"><option value="no">חסום</option><option value="yes">זמין בשעות מיוחדות</option></select></label><label>משעה<input class="ds-input ds-input--sm" type="time" name="exception_start_time" value="08:00"></label><label>עד שעה<input class="ds-input ds-input--sm" type="time" name="exception_end_time" value="15:00"></label><label class="instructor-constraints__exception-note">הערה<input class="ds-input ds-input--sm" name="exception_notes"></label><button type="button" class="ds-btn ds-btn--sm" data-add-availability-exception>הוספת חריג</button></div></section>
    <p class="instructor-constraints__status" role="alert" data-constraints-status hidden></p>
  </form>`;
}
