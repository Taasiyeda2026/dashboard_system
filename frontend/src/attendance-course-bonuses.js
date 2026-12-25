import { supabase } from './supabase-client.js';
import { escapeHtml } from './screens/shared/html.js';

export const ATTENDANCE_BONUS_START_MONTH = '2026-12';
const KIND_LABELS = { mid: 'אמצע קורס', end: 'סיום קורס' };
const ERROR_MESSAGES = [
  [/attendance_bonus_decisions_pending/, 'לא ניתן להשלים: קיימים בונוסים הממתינים להחלטה.'],
  [/attendance_bonus_permission_denied/, 'אין הרשאה לבונוסים.'],
  [/attendance_bonus_self_decision_forbidden/, 'החלטה על בונוס עצמי שמורה למנהל המערכת.'],
  [/attendance_bonus_month_closed/, 'החודש הועבר לשכר ולא ניתן לשנותו.'],
  [/attendance_bonus_month_locked/, 'החודש נחתם. שינוי בונוס שמור למנהל המערכת.'],
  [/attendance_bonus_already_approved/, 'הבונוס כבר אושר למדריך אחר באותה קבוצה.'],
  [/attendance_bonus_not_eligible/, 'המדריך אינו זכאי לבונוס זה.'],
  [/attendance_bonus_not_found/, 'הבונוס אינו זמין עוד. רעננו את הבקרה.'],
  [/attendance_bonus_amount_required/, 'יש להזין סכום חיובי לכל בונוס מסומן.'],
  [/attendance_bonus_note_too_long/, 'ההערה ארוכה מדי.']
];

export function attendanceBonusErrorMessage(error, fallback = 'פעולת הבונוס נכשלה.') {
  const raw = String(error?.code || error?.message || error || '');
  return ERROR_MESSAGES.find(([pattern]) => pattern.test(raw))?.[1] || fallback;
}

/** Before the bonus migration is deployed the RPCs do not exist; reads then mean "no bonuses". */
export function isMissingAttendanceBonusRpc(error) {
  const code = String(error?.code || '');
  return code === 'PGRST202' || code === '42883'
    || /could not find the function|function [^ ]+ does not exist/i.test(String(error?.message || ''));
}

async function rpc(name, args, { missing } = {}) {
  if (!supabase) throw new Error('שירות הנתונים אינו זמין כרגע.');
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    if (missing !== undefined && isMissingAttendanceBonusRpc(error)) return missing;
    const raw = String(error.message || '');
    const wrapped = new Error(attendanceBonusErrorMessage(raw, raw || 'פעולת הבונוס נכשלה.'));
    wrapped.code = raw;
    throw wrapped;
  }
  return data;
}

const txt = (value) => String(value ?? '').trim();
const shekel = (value) => `₪${Number(value || 0).toLocaleString('he-IL', { maximumFractionDigits: 2 })}`;
const dateLabel = (value) => {
  const match = txt(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : txt(value);
};

export function bonusKindLabel(kind) {
  return KIND_LABELS[kind] || txt(kind);
}

export function instructorBonusTermLabel(eligible, amount) {
  return eligible ? shekel(amount) : 'לא זכאי';
}

export function loadInstructorBonusTerms(empId) {
  return rpc('admin_get_instructor_bonus_terms', { p_employee_id: txt(empId) }, { missing: null });
}

export function saveInstructorBonusTerms(empId, terms) {
  return rpc('admin_set_instructor_bonus_terms', {
    p_employee_id: txt(empId),
    p_mid_eligible: terms.mid_eligible === true,
    p_mid_amount: terms.mid_eligible ? Number(terms.mid_amount) : null,
    p_end_eligible: terms.end_eligible === true,
    p_end_amount: terms.end_eligible ? Number(terms.end_amount) : null
  });
}

export function instructorBonusTermsFormHtml(terms = {}) {
  const row = (kind, label) => {
    const eligible = terms[`${kind}_eligible`] === true;
    const amount = eligible && terms[`${kind}_amount`] != null ? String(Number(terms[`${kind}_amount`])) : '';
    return `<div class="instructor-bonus-form__row">
      <label class="instructor-bonus-form__check"><input type="checkbox" name="${kind}_eligible"${eligible ? ' checked' : ''}> ${escapeHtml(label)}</label>
      <label class="instructor-bonus-form__amount">סכום (₪) <input class="ds-input" type="number" name="${kind}_amount" min="1" step="0.01" inputmode="decimal" value="${escapeHtml(amount)}"${eligible ? '' : ' disabled'}></label>
    </div>`;
  };
  return `<style>.instructor-bonus-form{display:grid;gap:12px}.instructor-bonus-form__row{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center}.instructor-bonus-form__check{display:flex;gap:6px;align-items:center;min-width:200px;font-weight:600}.instructor-bonus-form__amount{display:flex;gap:6px;align-items:center}.instructor-bonus-form__amount .ds-input{width:120px}</style>
  <form class="instructor-bonus-form" dir="rtl" data-instructor-bonus-form>
    ${row('mid', 'זכאות לבונוס אמצע קורס')}
    ${row('end', 'זכאות לבונוס סיום קורס')}
    <p class="ds-muted" role="status" data-instructor-bonus-status></p>
  </form>`;
}

export function bindInstructorBonusTermsForm(form) {
  form?.querySelectorAll('input[type="checkbox"]').forEach((box) => box.addEventListener('change', () => {
    const amount = form.querySelector(`[name="${box.name.replace('_eligible', '_amount')}"]`);
    if (!amount) return;
    amount.disabled = !box.checked;
    if (box.checked) amount.focus();
    else amount.value = '';
  }));
}

export function readInstructorBonusTermsForm(form) {
  const read = (kind) => {
    const eligible = form.querySelector(`[name="${kind}_eligible"]`)?.checked === true;
    const amount = Number(form.querySelector(`[name="${kind}_amount"]`)?.value);
    if (eligible && !(Number.isFinite(amount) && amount > 0)) throw new Error('יש להזין סכום חיובי לכל בונוס מסומן.');
    return { eligible, amount: eligible ? Math.round(amount * 100) / 100 : null };
  };
  const mid = read('mid');
  const end = read('end');
  return { mid_eligible: mid.eligible, mid_amount: mid.amount, end_eligible: end.eligible, end_amount: end.amount };
}

const reviewCache = new Map();
const reviewKey = (empId, month) => `${txt(empId)}|${txt(month)}`;
const bonusMonthApplies = (month) => /^\d{4}-(0[1-9]|1[0-2])$/.test(txt(month)) && txt(month) >= ATTENDANCE_BONUS_START_MONTH;

export async function loadAttendanceCourseBonuses(empId, month, { force = false } = {}) {
  const key = reviewKey(empId, month);
  if (!force && reviewCache.has(key)) return reviewCache.get(key);
  const payload = await rpc('get_attendance_course_bonuses', { p_employee_id: txt(empId), p_month_key: txt(month) }, {
    missing: { employee_id: txt(empId), month_key: txt(month), editable: false, closed: false, rows: [] }
  });
  reviewCache.set(key, payload);
  return payload;
}

export function attendanceBonusPendingCount(payload) {
  return (payload?.rows || []).filter((row) => !row.decision).length;
}

/** Fresh server count, used right before a manager signs the month. */
export async function pendingAttendanceBonusCount(empId, month) {
  if (!bonusMonthApplies(month)) return 0;
  return attendanceBonusPendingCount(await loadAttendanceCourseBonuses(empId, month, { force: true }));
}

export function attendanceBonusPlaceholderHtml(empId, month) {
  if (!bonusMonthApplies(month)) return '';
  return `<section class="attendance-bonuses" aria-label="בונוסים" data-attendance-bonuses="${escapeHtml(txt(empId))}" data-attendance-bonus-month="${escapeHtml(txt(month))}" hidden></section>`;
}

function bonusRowHtml(row, editable) {
  const state = row.decision || 'pending';
  const status = state === 'approved' ? 'אושר' : state === 'rejected' ? 'אין זכאות' : 'ממתין להחלטה';
  const course = [txt(row.course_name), txt(row.class_group)].filter(Boolean).join(' · ') || '—';
  const deliveredBy = (row.delivered_by_names || []).map(txt).filter(Boolean).join(', ');
  const substitution = row.is_substitution
    ? `<small class="attendance-bonuses__flag">החלפת מדריך${deliveredBy ? ` · העביר: ${escapeHtml(deliveredBy)}` : ''}</small>` : '';
  const ids = `data-activity-id="${escapeHtml(txt(row.activity_id))}" data-bonus-kind="${escapeHtml(txt(row.bonus_kind))}"`;
  const actions = editable
    ? `<input class="ds-input ds-input--sm attendance-bonuses__note" data-attendance-bonus-note maxlength="500" placeholder="הערה" aria-label="הערה" value="${escapeHtml(txt(row.note))}">${
      state !== 'approved' ? `<button type="button" class="ds-btn ds-btn--sm" data-attendance-bonus-decide="approved" ${ids}>אישור</button>` : ''}${
      state !== 'rejected' ? `<button type="button" class="ds-btn ds-btn--sm" data-attendance-bonus-decide="rejected" ${ids}>אין זכאות</button>` : ''}`
    : (txt(row.note) ? `<span class="attendance-bonuses__note-text">${escapeHtml(txt(row.note))}</span>` : '');
  return `<article class="attendance-bonuses__row" data-state="${state}">
    <span class="attendance-bonuses__course"><strong>${escapeHtml(course)}</strong><small>${escapeHtml(txt(row.school_name) || '—')}</small>${substitution}</span>
    <span>${escapeHtml(bonusKindLabel(row.bonus_kind))}</span>
    <span>${escapeHtml(dateLabel(row.meeting_date))}</span>
    <span>${row.amount == null ? '—' : escapeHtml(shekel(row.amount))}</span>
    <span class="attendance-bonuses__status">${status}</span>
    <span class="attendance-bonuses__actions">${actions}</span>
  </article>`;
}

export function attendanceBonusSectionHtml(payload) {
  const rows = payload?.rows || [];
  if (!rows.length) return '';
  return `<h3 class="attendance-control__compact-heading">בונוסים</h3>${rows.map((row) => bonusRowHtml(row, payload.editable === true)).join('')}<p class="attendance-bonuses__message" role="status" data-attendance-bonus-message hidden></p>`;
}

function paintSection(section, payload) {
  const html = attendanceBonusSectionHtml(payload);
  section.innerHTML = html;
  section.hidden = !html;
  section.dataset.attendanceBonusLoaded = '1';
}

async function hydrateSection(section, { force = false } = {}) {
  if (!section?.isConnected || section.dataset.attendanceBonusLoading === '1') return;
  const empId = section.dataset.attendanceBonuses;
  const month = section.dataset.attendanceBonusMonth;
  const cached = reviewCache.get(reviewKey(empId, month));
  if (cached && !force) { paintSection(section, cached); return; }
  section.dataset.attendanceBonusLoading = '1';
  try {
    paintSection(section, await loadAttendanceCourseBonuses(empId, month, { force }));
  } catch (error) {
    const message = attendanceBonusErrorMessage(error, 'טעינת הבונוסים נכשלה.');
    section.hidden = /attendance_bonus_permission_denied/.test(String(error?.code || ''));
    section.innerHTML = section.hidden ? '' : `<p class="attendance-bonuses__message" role="status">${escapeHtml(message)}</p>`;
  } finally {
    delete section.dataset.attendanceBonusLoading;
  }
}

/** Loads bonus sections of open employees only; others load when opened. */
export function hydrateAttendanceBonusSections(container) {
  container?.querySelectorAll('details[open] > [data-attendance-bonuses]').forEach((section) => { void hydrateSection(section); });
}

export function bindAttendanceBonusSections(container) {
  if (!container || container.dataset.attendanceBonusBound === '1') return;
  container.dataset.attendanceBonusBound = '1';
  container.addEventListener('toggle', (event) => {
    const details = event.target;
    if (!(details instanceof HTMLDetailsElement) || !details.open) return;
    const section = details.querySelector(':scope > [data-attendance-bonuses]');
    if (section) void hydrateSection(section);
  }, true);
  container.addEventListener('click', async (event) => {
    const button = event.target.closest?.('[data-attendance-bonus-decide]');
    const section = button?.closest('[data-attendance-bonuses]');
    if (!button || !section) return;
    event.preventDefault();
    event.stopPropagation();
    const message = section.querySelector('[data-attendance-bonus-message]');
    const note = button.closest('.attendance-bonuses__row')?.querySelector('[data-attendance-bonus-note]')?.value || '';
    section.querySelectorAll('[data-attendance-bonus-decide]').forEach((item) => { item.disabled = true; });
    try {
      const payload = await rpc('decide_attendance_course_bonus', {
        p_employee_id: section.dataset.attendanceBonuses,
        p_month_key: section.dataset.attendanceBonusMonth,
        p_activity_id: button.dataset.activityId,
        p_bonus_kind: button.dataset.bonusKind,
        p_decision: button.dataset.attendanceBonusDecide,
        p_note: txt(note) || null
      });
      reviewCache.set(reviewKey(section.dataset.attendanceBonuses, section.dataset.attendanceBonusMonth), payload);
      paintSection(section, payload);
    } catch (error) {
      section.querySelectorAll('[data-attendance-bonus-decide]').forEach((item) => { item.disabled = false; });
      if (message) { message.hidden = false; message.textContent = attendanceBonusErrorMessage(error); }
    }
  });
}

export function attendanceBonusStylesCss() {
  return `.attendance-bonuses{display:grid;gap:6px;margin:8px}.attendance-bonuses[hidden]{display:none}
.attendance-bonuses__row{display:grid;grid-template-columns:minmax(0,2fr) max-content max-content max-content max-content minmax(0,2fr);gap:8px;align-items:center;padding:6px 8px;border:1px solid #dbe5ef;border-radius:6px;background:#fff;font-size:.9rem}
.attendance-bonuses__row[data-state="pending"]{background:#fff2df}
.attendance-bonuses__course{display:grid;min-width:0;overflow-wrap:anywhere}.attendance-bonuses__course small{color:#64748b}.attendance-bonuses__course .attendance-bonuses__flag{color:#946200;font-weight:600}
.attendance-bonuses__status{font-weight:600}.attendance-bonuses__actions{display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:flex-end;min-width:0}
.attendance-bonuses__note{flex:1 1 110px;min-width:0;max-width:220px}.attendance-bonuses__note-text{color:#475569;overflow-wrap:anywhere}
.attendance-bonuses__message{margin:0;color:#b91c1c;font-weight:600}
@media (max-width:760px){.attendance-bonuses__row{grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 10px}.attendance-bonuses__course,.attendance-bonuses__actions{grid-column:1/-1}.attendance-bonuses__actions{justify-content:flex-start}}`;
}

export async function loadPayrollCourseBonuses(month) {
  if (!bonusMonthApplies(month)) return [];
  const data = await rpc('get_payroll_attendance_course_bonuses', { p_month_key: txt(month) }, { missing: [] });
  return Array.isArray(data) ? data : [];
}
