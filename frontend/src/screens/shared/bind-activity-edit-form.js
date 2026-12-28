import { meetingCancellationCheckboxHtml, meetingCancellationsFromForm } from './activity-meeting-cancellation.js';
import { removeActivity } from '../../activity-removal.js';
import { bindCourseFormPricing, courseFormPricing } from '../../course-hourly-pricing.js';
import { translateApiErrorForUser } from './ui-hebrew.js';
import { showToast } from './toast.js';
import { formatDateHe } from './format-date.js';
import { escapeHtml } from './html.js';
import { syncActivityEndTimeOptions } from './activity-time-options.js';
import { applyActivityDrawerLayoutPipeline } from '../../activity-drawer-layout-pipeline.js';
import { guardInitialValueRefreshWhileEditing } from '../../activity-drawer-edit-dedup.js';
import { applyApprovedDrawerFixes } from '../../activity-drawer-approved-fixes.js';
import { activityTypeMatches, getValidInstructorUsers, humanDisplayText, INSTRUCTOR_CONTACTS_MISSING_ERROR_MESSAGE, INSTRUCTOR_IDENTITY_ERROR_MESSAGE, isCanonicalActivityTypeKey, normalizeActivityTypeKey, normalizeOneDayActivityType, resolveInstructorSelectionByEmpId } from './activity-options.js';
import { catalogActivityChangesFromSelection, selectedActivityCatalogIdentity, syncActivityCatalogIdentityFromName } from '../../activity-catalog-identity.js';
import { loadEditFundingPicker, validateCourseFundingSplit } from '../../activity-funding-picker-compact.js';
import { generateSessionDatesFromFirstMeeting } from './school-calendar-form-guard.js';
import { loadSchoolCalendarRows } from './school-calendar-data.js';
import { isSummerActivitySeason } from './school-calendar-logic.js';
import { resolveAuthorityRecord, resolveSchoolRecord, schoolsForAuthority } from './activity-form-rules.js';
import {
  READ_ONLY_ACTIVITY_PERIOD_MESSAGE,
  isActivityMutationBlocked
} from './activity-readonly-period.js';

/**
 * Event-level guard for the historical 2026 period: even a direct click handler call
 * must not be able to start an edit, save, or delete a read-only activity.
 */
function isReadOnlyActivityForm(form, appState = {}) {
  if (!form) return false;
  if (String(form.dataset.activityReadOnly || '') === 'yes') return true;
  return isActivityMutationBlocked({
    activityPeriod: String(appState?.activityPeriodTab || ''),
    activitySeason: String(form.getAttribute('data-activity-season') || '')
  });
}

function blockReadOnlyActivityMutation(form, appState = {}) {
  if (!isReadOnlyActivityForm(form, appState)) return false;
  setStatus(form?.querySelector?.('.ds-activity-edit-status'), 'is-error', READ_ONLY_ACTIVITY_PERIOD_MESSAGE);
  showToast(READ_ONLY_ACTIVITY_PERIOD_MESSAGE, 'error', 3200);
  return true;
}

function setEditMode(form, editing) {
  form.dataset.editing = editing ? 'yes' : 'no';
  form.querySelectorAll('[data-mode="view"]').forEach((el) => el.toggleAttribute('hidden', editing));
  form.querySelectorAll('[data-mode="edit"]').forEach((el) => el.toggleAttribute('hidden', !editing));
  form.querySelectorAll('[data-view-only]').forEach((el) => el.toggleAttribute('hidden', editing));
  form.querySelectorAll('[data-edit-only]').forEach((el) => el.toggleAttribute('hidden', !editing));
  form.querySelectorAll('[data-edit-actions]').forEach((el) => el.toggleAttribute('hidden', !editing));
  const editBtn = form.querySelector('[data-action="start-edit"]');
  if (editBtn) editBtn.toggleAttribute('hidden', editing);
  const existsInGefen = form.querySelector('[data-gefen-exists-checkbox]');
  if (existsInGefen) existsInGefen.disabled = !editing;
  syncMeetingRemoveButtons(form);
}

function setStatus(statusEl, kind, text) {
  if (!statusEl) return;
  statusEl.textContent = text;
  statusEl.classList.remove('is-pending', 'is-error', 'is-success', 'is-warning');
  if (kind) statusEl.classList.add(kind);
}

const HUMAN_DISPLAY_FIELDS = new Set([
  'instructor_name',
  'instructor_name_2',
  'activity_manager',
  'previous_activity_manager',
  'school',
  'school_name',
  'authority',
  'activity_name',
  'program_name',
  'name',
  'title'
]);

function decodeFormRecords(value) {
  try {
    const parsed = JSON.parse(decodeURIComponent(String(value || '')));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function syncActivityEditLocation(form, { resetInvalidSchool = false, selectedSchoolId = '' } = {}) {
  const authorityInput = form?.querySelector?.('[data-role="activity-authority"]');
  const authorityIdInput = form?.querySelector?.('[data-role="activity-authority-id"]');
  const schoolInput = form?.querySelector?.('[data-role="activity-school"]');
  const schoolIdInput = form?.querySelector?.('[data-role="activity-school-id"]');
  const schoolList = form?.querySelector?.('[data-role="activity-school-options"]');
  if (!authorityInput || !authorityIdInput || !schoolInput || !schoolIdInput) return { valid: true, values: null };

  const authorityRecords = decodeFormRecords(form.dataset.authorityRecords);
  const schoolRecords = decodeFormRecords(form.dataset.schoolRecords);
  const storedAuthority = form._initialLocationValues?.authority === authorityInput.value
    ? form._initialLocationValues.authority_id
    : '';
  const authority = resolveAuthorityRecord(authorityRecords, storedAuthority || authorityInput.value);
  const authorityId = String(authority?.id || '').trim();
  authorityIdInput.value = authorityId;

  const filteredSchools = schoolsForAuthority(schoolRecords, authorityId);
  if (schoolList) {
    schoolList.innerHTML = filteredSchools
      .map((school) => {
        const name = humanDisplayText(school?.name || school?.value);
        return `<button type="button" role="option" data-school-name="${escapeHtml(name)}" data-school-id="${escapeHtml(school.school_id ?? school.id ?? '')}">${escapeHtml(name)}</button>`;
      })
      .join('');
  }

  const storedSchool = resolveSchoolRecord(schoolRecords, schoolIdInput.value, authorityId);
  const lookupSchool = selectedSchoolId || (storedSchool?.name === schoolInput.value ? schoolIdInput.value : schoolInput.value);
  const school = resolveSchoolRecord(schoolRecords, lookupSchool, authorityId);
  if (!school && resetInvalidSchool) {
    schoolInput.value = '';
    schoolIdInput.value = '';
  } else {
    schoolIdInput.value = String(school?.school_id ?? school?.id ?? '').trim();
    if (school) schoolInput.value = humanDisplayText(school?.name || school?.value);
  }

  const hasAuthorityText = Boolean(humanDisplayText(authorityInput.value));
  const hasSchoolText = Boolean(humanDisplayText(schoolInput.value));
  return {
    valid: (!hasAuthorityText || Boolean(authority)) && (!hasSchoolText || Boolean(school)),
    values: {
      authority: authority ? humanDisplayText(authority?.name || authority?.value) : '',
      authority_id: authorityId,
      school: school ? humanDisplayText(school?.name || school?.value) : '',
      school_id: String(school?.school_id ?? school?.id ?? '').trim(),
    },
  };
}

export function setActivitySchoolPickerOpen(form, open) {
  const input = form?.querySelector?.('[data-role="activity-school"]');
  const menu = form?.querySelector?.('[data-role="activity-school-options"]');
  if (!input || !menu) return;
  menu.hidden = !open;
  input.setAttribute('aria-expanded', open ? 'true' : 'false');
}

export function filterActivitySchoolPicker(form) {
  const input = form?.querySelector?.('[data-role="activity-school"]');
  const query = humanDisplayText(input?.value).toLowerCase();
  form?.querySelectorAll?.('[data-role="activity-school-options"] [data-school-name]').forEach((option) => {
    option.hidden = Boolean(query) && !humanDisplayText(option.dataset.schoolName).toLowerCase().includes(query);
  });
}

export function handleActivityAuthorityChange(form) {
  const location = syncActivityEditLocation(form, { resetInvalidSchool: true });
  const schoolInput = form?.querySelector?.('[data-role="activity-school"]');
  schoolInput?.focus();
  setActivitySchoolPickerOpen(form, true);
  return location;
}

export function activityEditLocationChanges(initialValues = {}, values = null) {
  if (!values) return {};
  const keys = ['authority', 'authority_id', 'school', 'school_id'];
  const changed = keys.some((key) => String(values[key] || '') !== String(initialValues[key] || ''));
  return changed ? Object.fromEntries(keys.map((key) => [key, values[key] || ''])) : {};
}

export function captureActivityEditLocationValues(form) {
  return Object.fromEntries(['authority', 'authority_id', 'school', 'school_id'].map((name) => [
    name,
    String(form?.querySelector?.(`[name="${name}"]`)?.value ?? '').trim(),
  ]));
}

export function activityEditLocationForSave(form) {
  const initialValues = form?._initialLocationValues || {};
  const currentValues = captureActivityEditLocationValues(form);
  const hasCanonicalInitialLocation = ['authority', 'authority_id', 'school', 'school_id']
    .every((key) => Boolean(String(initialValues[key] || '').trim()));
  const locationNamesChanged = ['authority', 'school'].some((key) => (
    humanDisplayText(currentValues[key]) !== humanDisplayText(initialValues[key])
  )) || Boolean(currentValues.school_id && currentValues.school_id !== initialValues.school_id);

  if (hasCanonicalInitialLocation && !locationNamesChanged) {
    Object.entries(initialValues).forEach(([name, value]) => {
      const input = form?.querySelector?.(`[name="${name}"]`);
      if (input) input.value = String(value || '').trim();
    });
    return { valid: true, values: { ...initialValues } };
  }

  return syncActivityEditLocation(form);
}

async function loadActivityEditLocationCatalog(form, loadCatalog) {
  const authority = form.querySelector('[data-role="activity-authority"]');
  const schoolInput = form.querySelector('[data-role="activity-school"]');
  if (!authority || !schoolInput || form.dataset.locationCatalogLoading === 'yes'
      || form.getAttribute('data-activity-season') !== 'school_2027') return;
  form.dataset.locationCatalogLoading = 'yes';
  authority.disabled = schoolInput.disabled = true;
  let catalog;
  try {
    catalog = await loadCatalog();
  } finally {
    delete form.dataset.locationCatalogLoading;
    authority.disabled = schoolInput.disabled = false;
  }
  if (!form.isConnected) return;
  const warning = form.querySelector('[data-school-link-error]');
  if (!catalog?.school_records.length || !catalog.authority_records.length) {
    if (warning) {
      warning.hidden = false;
      warning.textContent = 'רשימת בתי הספר לא נטענה. ניתן לשמור שינויים ללא שינוי השיוך.';
    }
    form.dataset.locationCatalogUnavailable = 'yes';
    return;
  }
  form.dataset.locationCatalogUnavailable = 'no';
  form.dataset.authorityRecords = encodeURIComponent(JSON.stringify(catalog.authority_records));
  form.dataset.schoolRecords = encodeURIComponent(JSON.stringify(catalog.school_records));
  const current = captureActivityEditLocationValues(form);
  if (authority.tagName === 'SELECT') {
    const names = [...new Set([current.authority, ...catalog.authorities].filter(Boolean))];
    const Option = form.ownerDocument.defaultView.Option;
    authority.replaceChildren(new Option('—', ''), ...names.map((name) => new Option(name, name)));
    authority.value = current.authority;
  }
  syncActivityEditLocation(form);
  Object.entries(current).forEach(([name, value]) => { form.elements.namedItem(name).value = value; });
  const savedSchool = catalog.school_records.find((school) => school.school_id === current.school_id);
  const mismatch = Boolean(savedSchool && current.authority_id && savedSchool.authority_id !== current.authority_id);
  if (warning) {
    warning.hidden = !mismatch;
    warning.textContent = mismatch ? 'בית הספר השמור משויך לרשות אחרת. יש לבחור בית ספר מהרשימה.' : '';
  }
  form.dataset.locationMismatch = mismatch ? 'yes' : 'no';
}

function drawerExportRow(form) {
  try {
    return JSON.parse(form?.dataset?.exportRow || '{}') || {};
  } catch {
    return {};
  }
}

export function ensureExistingActivityNameSelected(form) {
  const select = form?.querySelector?.('[data-role="activity-name-select"]');
  if (!select) return false;

  const row = drawerExportRow(form);
  const storedName = humanDisplayText(
    row.activity_name
    || row.program_name
    || row.title
    || row.name
    || form?._initialValues?.activity_name
  );
  if (!storedName) return false;

  const activityNoInput = form.querySelector('[data-activity-no], [name="activity_no"]');
  const gefenNumberInput = form.querySelector('[data-gefen-number], [name="gefen_number"]');
  const storedActivityNo = String(row.activity_no || activityNoInput?.value || '').trim();
  const storedGefenNumber = String(row.gefen_number || gefenNumberInput?.value || '').trim();
  const storedType = normalizeActivityTypeKey(row.activity_type || row.item_type || form.querySelector('[name="activity_type"]')?.value || '');
  const storedMeetings = String(row.sessions ?? '').trim();

  const candidates = Array.from(select.options).filter((option) => String(option.value || '').trim() === storedName);
  let selectedOption = candidates.find((option) => {
    const optionActivityNo = String(option.dataset.activityNo || '').trim();
    const optionGefenNumber = String(option.dataset.gefenNumber || '').trim();
    if (!storedActivityNo && !storedGefenNumber) return true;
    return (storedActivityNo && optionActivityNo === storedActivityNo)
      || (storedGefenNumber && optionGefenNumber === storedGefenNumber);
  }) || null;

  if (!selectedOption) {
    selectedOption = form.ownerDocument.createElement('option');
    selectedOption.value = storedName;
    selectedOption.textContent = storedName;
    select.appendChild(selectedOption);
  }

  if (storedActivityNo && !String(selectedOption.dataset.activityNo || '').trim()) {
    selectedOption.dataset.activityNo = storedActivityNo;
  }
  if (storedGefenNumber && !String(selectedOption.dataset.gefenNumber || '').trim()) {
    selectedOption.dataset.gefenNumber = storedGefenNumber;
  }
  if (storedMeetings && !String(selectedOption.dataset.meetingsCount || '').trim()) {
    selectedOption.dataset.meetingsCount = storedMeetings;
  }
  if (storedType && !String(selectedOption.dataset.activityType || '').trim()) {
    selectedOption.dataset.activityType = storedType;
  }

  Array.from(select.options).forEach((option) => {
    option.selected = option === selectedOption;
  });
  select.value = storedName;
  if (activityNoInput && storedActivityNo) activityNoInput.value = storedActivityNo;
  if (gefenNumberInput && storedGefenNumber) gefenNumberInput.value = storedGefenNumber;
  return select.value === storedName;
}

function normalizeActivityStatusForSave(value) {
  const clean = String(value || '').trim();
  if (clean === 'סגור' || clean.toLowerCase() === 'closed') return 'סגור';
  return 'פתוח';
}

const GENERIC_ONE_DAY_ACTIVITY_NAMES = new Set(['סדנה', 'סדנאות', 'סיור', 'סיורים', 'חדר בריחה', 'חדרי בריחה']);

function activityNameOptionsForType(allOptions, activityType) {
  const sourceOptions = Array.isArray(allOptions) ? allOptions : [];
  const normalizedType = normalizeActivityTypeKey(activityType);
  if (!normalizedType) return { filtered: [], hasTagged: sourceOptions.some((o) => String(o?.parent_value || o?.activity_type || '').trim()) };
  const hasTagged = sourceOptions.some((o) => String(o?.parent_value || o?.activity_type || '').trim());
  let filtered = sourceOptions.filter((o) => activityTypeMatches(o?.parent_value || o?.activity_type, normalizedType));
  if (!filtered.length && !hasTagged) filtered = sourceOptions;
  return { filtered, hasTagged };
}

function renderActivityNameOptions(options, activityType = '') {
  const normalizedType = normalizeActivityTypeKey(activityType);
  if (!normalizedType) return '<option value="">בחרו קודם סוג פעילות</option>';
  return ['<option value="">—</option>']
    .concat((Array.isArray(options) ? options : []).map((o) => {
      const label = String(o?.label || '').trim();
      const actNo = String(o?.activity_no || '').trim();
      const gefenNumber = String(o?.gefen_number || '').trim();
      const meetingsCount = String(o?.meetings_count ?? '').trim();
      const actType = String(o?.parent_value || o?.activity_type || '').trim();
      return `<option value="${escapeHtml(label)}" data-activity-no="${escapeHtml(actNo)}" data-gefen-number="${escapeHtml(gefenNumber)}" data-meetings-count="${escapeHtml(meetingsCount)}" data-activity-type="${escapeHtml(actType)}">${escapeHtml(label)}</option>`;
    }))
    .join('');
}

function validateActivityTypeAndName(form, statusEl) {
  const typeEl = form.querySelector('[name="activity_type"]');
  const nameSel = form.querySelector('[data-role="activity-name-select"]');
  if (!typeEl || !nameSel) return true;
  const selectedType = normalizeActivityTypeKey(typeEl.value);
  if (!selectedType || !isCanonicalActivityTypeKey(selectedType)) {
    setStatus(statusEl, 'is-error', 'יש לבחור סוג פעילות חוקי');
    showToast('יש לבחור סוג פעילות חוקי', 'error', 2600);
    return false;
  }
  const optionList = Array.from(nameSel.options).filter((opt) => String(opt.value || '').trim());
  if (!optionList.length) return true;
  const selectedName = String(nameSel.value || '').trim();
  const selectedOption = selectedName ? optionList.find((opt) => opt.value === selectedName) : null;
  const hasTagged = optionList.some((opt) => String(opt.dataset.activityType || '').trim());
  const isMatchingType = selectedOption && (!hasTagged || activityTypeMatches(selectedOption.dataset.activityType, selectedType));
  if (selectedName && isMatchingType) return true;
  setStatus(statusEl, 'is-error', 'יש לבחור שם פעילות מתוך הרשימה המתאימה לסוג הפעילות');
  showToast('יש לבחור שם פעילות מתוך הרשימה המתאימה לסוג הפעילות', 'error', 2600);
  return false;
}

function addDays(dateStr, days) {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T12:00:00`);
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function updateEndDateDisplay(form) {
  const pickers = Array.from(form.querySelectorAll('input[data-meeting-idx]'));
  const first = pickers[0];
  const last = pickers[pickers.length - 1];
  const startDate = first ? String(first.value || '') : '';
  const maxDate = last ? String(last.value || '') : '';
  const startDisplay = form.querySelector('[data-computed-start-display]');
  if (startDisplay) startDisplay.textContent = startDate ? (formatDateHe(startDate) || startDate) : '—';
  const display = form.querySelector('[data-computed-end-display]');
  if (display) display.textContent = maxDate ? (formatDateHe(maxDate) || maxDate) : '—';
  form.dataset.autoEndDate = maxDate;
}

function applyChainShift(form, changedIdx, _oldDate, newDate) {
  if (!newDate) return;
  const pickers = Array.from(form.querySelectorAll('input[data-meeting-idx]')).sort(
    (a, b) => Number(a.dataset.meetingIdx) - Number(b.dataset.meetingIdx)
  );
  if (!pickers.length) return;
  pickers.forEach((p) => {
    const idx = Number(p.dataset.meetingIdx);
    if (idx <= changedIdx) return;
    const daysAfterChanged = (idx - changedIdx) * 7;
    p.value = addDays(newDate, daysAfterChanged) || p.value;
  });
}

function getChainMode(form) {
  const active = form.querySelector('[data-chain-toggle] [data-date-mode].is-active');
  return active ? String(active.dataset.dateMode || 'single') : 'single';
}

function buildMeetingPickerCell(form, idx, dateValue) {
  const cell = form.ownerDocument.createElement('div');
  cell.className = 'activity-drawer__date-card';
  cell.dataset.meetingIndex = String(idx);
  const dayLetter = (() => {
    if (!dateValue) return '';
    const d = new Date(`${dateValue}T12:00:00`);
    return Number.isNaN(d.getTime()) ? '' : ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'][d.getDay()] || '';
  })();
  const isOnce = form?.dataset?.isOnce === 'yes';
  const removeBtn = isOnce
    ? ''
    : `<button type="button" class="activity-drawer__date-remove" data-action="remove-meeting" aria-label="הסר מפגש">🗑</button>`;
  cell.innerHTML = `
    <div class="activity-drawer__date-card-top">
      <span class="activity-drawer__meeting-index">מפגש ${idx + 1}</span>
      <span class="activity-drawer__date-card-top-aside">
        ${removeBtn}
        <span class="activity-drawer__weekday">${dayLetter}</span>
      </span>
    </div>
    <input class="ds-input" type="date" name="meeting_date_${idx}" data-role="meeting-date" data-meeting-index="${idx}" data-meeting-idx="${idx}" value="${escapeHtml(String(dateValue || ''))}">
    <input type="hidden" name="meeting_performed_${idx}" value="no">
    ${form.querySelector('[data-meeting-cancellation-editor]') ? meetingCancellationCheckboxHtml({ date: dateValue }) : ''}`;
  return cell;
}

function resizeMeetingDateCardsToSessionCount(form, targetCount) {
  const grid = form?.querySelector?.('[data-meeting-dates-edit]');
  if (!grid || form?.dataset?.isOnce === 'yes') return 0;

  const parsedTotal = Number.parseInt(String(targetCount ?? ''), 10);
  if (!Number.isFinite(parsedTotal) || parsedTotal < 1) return 0;
  const total = Math.min(35, parsedTotal);

  let cards = Array.from(grid.querySelectorAll(':scope > .activity-drawer__date-card'));
  while (cards.length > total) {
    cards[cards.length - 1]?.remove();
    cards = Array.from(grid.querySelectorAll(':scope > .activity-drawer__date-card'));
  }

  while (cards.length < total) {
    grid.appendChild(buildMeetingPickerCell(form, cards.length, ''));
    cards = Array.from(grid.querySelectorAll(':scope > .activity-drawer__date-card'));
  }

  const datesSection = grid.closest('[data-dates-section]');
  if (datesSection) datesSection.dataset.sessionTotal = String(total);
  reindexMeetingDateCards(form);
  updateMeetingWeekdays(form);
  updateMoreDatesToggle(form);
  return total;
}

export function syncMeetingDatesToSessionCount(form, targetCount, blockedDatesContext = []) {
  const total = resizeMeetingDateCardsToSessionCount(form, targetCount);
  if (!total) return false;

  generateSessionDatesFromFirstMeeting(form, blockedDatesContext);
  updateMeetingWeekdays(form);
  updateMoreDatesToggle(form);
  updateEndDateDisplay(form);
  return true;
}

async function syncCatalogMeetingDates(form, catalogIdentity) {
  if (!catalogIdentity?.isCatalogSelection || !Number.isFinite(Number(catalogIdentity.meetings_count))) return false;
  const total = resizeMeetingDateCardsToSessionCount(form, catalogIdentity.meetings_count);
  if (!total) return false;

  const season = String(form.getAttribute('data-activity-season') || form.dataset.activitySeason || '').trim();
  const calendarRows = isSummerActivitySeason(season) ? [] : await loadSchoolCalendarRows();
  return syncMeetingDatesToSessionCount(form, total, calendarRows);
}

function updateMeetingWeekdays(form) {
  form.querySelectorAll('.activity-drawer__date-card').forEach((cell) => {
    const picker = cell.querySelector('input[data-meeting-idx]');
    const label = cell.querySelector('.activity-drawer__date-card-top .activity-drawer__weekday');
    if (!picker || !label) return;
    if (!picker.value) {
      label.textContent = '';
      return;
    }
    const d = new Date(`${picker.value}T12:00:00`);
    label.textContent = Number.isNaN(d.getTime()) ? '' : (['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'][d.getDay()] || '');
  });
}

function syncMeetingRemoveButtons(form) {
  const grid = form.querySelector('[data-meeting-dates-edit]');
  if (!grid) return;
  const cards = grid.querySelectorAll(':scope > .activity-drawer__date-card');
  const hideRemove = form.dataset.isOnce === 'yes' || cards.length <= 1;
  cards.forEach((card) => {
    const btn = card.querySelector('[data-action="remove-meeting"]');
    if (btn) btn.toggleAttribute('hidden', hideRemove);
  });
}

function reindexMeetingDateCards(form) {
  const grid = form.querySelector('[data-meeting-dates-edit]');
  if (!grid) return;
  const cards = Array.from(grid.querySelectorAll(':scope > .activity-drawer__date-card'));
  cards.forEach((card, i) => {
    card.dataset.meetingIndex = String(i);
    const idxLabel = card.querySelector('.activity-drawer__meeting-index');
    if (idxLabel) idxLabel.textContent = `מפגש ${i + 1}`;
    const dateInput = card.querySelector('input[data-meeting-idx]');
    const perfInput = card.querySelector('input[type="hidden"][name^="meeting_performed_"]');
    if (dateInput) {
      dateInput.name = `meeting_date_${i}`;
      dateInput.setAttribute('data-meeting-index', String(i));
      dateInput.dataset.meetingIndex = String(i);
      dateInput.dataset.meetingIdx = String(i);
    }
    if (perfInput) perfInput.name = `meeting_performed_${i}`;
  });
  syncMeetingRemoveButtons(form);
}

function updateMoreDatesToggle(form) {
  const editCards = Array.from(form.querySelectorAll('[data-meeting-dates-edit] .activity-drawer__date-card'));

  editCards.forEach((card) => {
    card.hidden = false;
  });

  syncMeetingRemoveButtons(form);
}

function readMeetingDatePickerValues(form) {
  const values = Array.from({ length: 35 }, () => '');
  const pickers = Array.from(form.querySelectorAll('[data-meeting-dates-edit] input[data-meeting-idx]')).sort(
    (a, b) => Number(a.dataset.meetingIdx) - Number(b.dataset.meetingIdx)
  );
  pickers.forEach((picker) => {
    const idx = Number(picker.dataset.meetingIdx);
    if (!Number.isFinite(idx) || idx < 0 || idx >= 35) return;
    values[idx] = String(picker?.value || '').trim();
  });
  return values;
}

function initialMeetingDateValue(initialValues = {}, index = 0) {
  return String(initialValues[`meeting_date_${index}`] ?? initialValues[`date_${index + 1}`] ?? '').trim();
}

function buildMeetingDatesSnapshot(form) {
  const normalized = readMeetingDatePickerValues(form);
  let endDate = '';
  normalized.forEach((value) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) endDate = value;
  });
  const startDate = /^\d{4}-\d{2}-\d{2}$/.test(normalized[0] || '') ? normalized[0] : '';
  return { dates: normalized, startDate, endDate };
}

function hasMeetingDatesChanged(form, initialValues = {}) {
  const dates = readMeetingDatePickerValues(form);
  for (let i = 0; i < 35; i++) {
    if (String(dates[i] || '').trim() !== initialMeetingDateValue(initialValues, i)) return true;
  }
  return false;
}

function captureFormInitialValues(form) {
  const initialValues = {};
  form.querySelectorAll('[name]').forEach((el) => {
    const name = el.getAttribute('name');
    if (!name || name.startsWith('_')) return;
    initialValues[name] = el.matches('input[type="checkbox"]')
      ? el.checked
      : el.matches('select[multiple]')
      ? [...el.selectedOptions].map((option) => String(option.value).trim()).filter(Boolean)
      : String(el.value ?? '').trim();
  });
  for (let i = 0; i < 35; i++) {
    const meetingKey = `meeting_date_${i}`;
    const dateKey = `date_${i + 1}`;
    if (initialValues[meetingKey] && !initialValues[dateKey]) {
      initialValues[dateKey] = initialValues[meetingKey];
    } else if (!initialValues[meetingKey] && initialValues[dateKey]) {
      initialValues[meetingKey] = initialValues[dateKey];
    }
  }
  const funding = form.querySelector('select[name="funding_sources"][multiple]');
  form._originalFunding = funding && [...funding.selectedOptions].map(option => ({
    funding_source_id: option.value, amount: option.dataset.fundingAmount ? Number(option.dataset.fundingAmount) : null
  })).sort((a,b) => a.funding_source_id.localeCompare(b.funding_source_id));
  if (form.querySelector('[data-meeting-cancellation-editor]')) {
    initialValues.billing_cancelled_meetings = meetingCancellationsFromForm(form);
  }
  form._initialValues = initialValues;
  return initialValues;
}

function normalizeStoredMeetingDate(value) {
  const clean = String(value ?? '').trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(clean);
  return match ? match[1] : '';
}

function verifyMeetingDateChangesApplied(changes, row = {}) {
  for (const [key, sentRaw] of Object.entries(changes || {})) {
    const match = /^meeting_date_(\d+)$/.exec(key);
    if (!match) continue;
    const dateKey = `date_${Number(match[1]) + 1}`;
    const expected = sentRaw === null || sentRaw === '' ? '' : normalizeStoredMeetingDate(sentRaw);
    const actual = normalizeStoredMeetingDate(row[dateKey]);
    if (expected !== actual) {
      const err = new Error('activity_date_db_verify_failed');
      err.code = 'activity_date_db_verify_failed';
      err.field = dateKey;
      err.expected = expected;
      err.actual = actual;
      throw err;
    }
  }
}

function collectMeetingDateChanges(form, initialValues = {}, changes = {}, { onlyWhenDatesChange = false } = {}) {
  const pickerValues = readMeetingDatePickerValues(form);
  if (onlyWhenDatesChange && !pickerValues.some((date, index) => date !== initialMeetingDateValue(initialValues, index))) return;
  const isOnce = form.dataset.isOnce === 'yes';
  let prevEndDate = '';
  for (let j = 34; j >= 0; j--) {
    const value = initialMeetingDateValue(initialValues, j);
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      prevEndDate = value;
      break;
    }
  }

  for (let i = 0; i < 35; i++) {
    const current = String(pickerValues[i] || '').trim();
    const prev = initialMeetingDateValue(initialValues, i);
    if (current !== prev) {
      changes[`meeting_date_${i}`] = current ? current : null;
    }
  }

  const snapshot = buildMeetingDatesSnapshot(form);
  const previousStartDate = String(initialValues.start_date || initialMeetingDateValue(initialValues, 0) || '').slice(0, 10);
  if (snapshot.startDate !== previousStartDate) {
    changes.start_date = snapshot.startDate || null;
  }
  const computedEndDate = isOnce ? snapshot.startDate : snapshot.endDate;
  if (computedEndDate !== prevEndDate) {
    changes.end_date = computedEndDate || null;
  }
}

export function bindActivityEditForm(contentRoot, {
  api,
  ui,
  clearScreenDataCache,
  rerender,
  onRowSaved,
  onSaveSuccess,
  quietRefresh,
  forceDirectEdit = false,
  appState = {}
}) {
  if (!api || !contentRoot) return;
  if (contentRoot._activityEditAbort) {
    contentRoot._activityEditAbort.abort();
  }
  const abortController = new AbortController();
  contentRoot._activityEditAbort = abortController;
  const { signal } = abortController;

  applyActivityDrawerLayoutPipeline(contentRoot, appState?.clientSettings || {});

  async function saveActivityForm(form, request = false) {
    if (blockReadOnlyActivityMutation(form, appState)) return;
    if (form.dataset.saveInFlight === 'yes') {
      // eslint-disable-next-line no-console
      console.warn('[activity-save:duplicate-submit-blocked]', {
        rowId: form.getAttribute('data-row-id') || '',
        source_sheet: form.getAttribute('data-source-sheet') || ''
      });
      return;
    }
    const statusEl = form.querySelector('.ds-activity-edit-status');
    const submitBtn = form.querySelector('[data-action="save-edit"]');
    const sourceSheet = form.getAttribute('data-source-sheet') || '';
    const sourceRowId = form.getAttribute('data-row-id') || '';
    const rawCanDirectEdit = String(form.dataset.canDirectEdit || '') === 'yes';
    const canRequestEdit = String(form.dataset.canRequestEdit || '') === 'yes';
    const sessionRequestOnly = !appState?.user?.can_edit_direct && !!appState?.user?.can_request_edit;
    const canDirectEdit = !request && rawCanDirectEdit && (forceDirectEdit || !sessionRequestOnly);
    const changes = {};
    const initialValues = form._initialValues || {};
    const location = activityEditLocationForSave(form);
    const locationChanged = Object.keys(activityEditLocationChanges(form._initialLocationValues, location.values)).length > 0;
    if (!location.valid || (locationChanged && form.dataset.locationCatalogUnavailable === 'yes')
        || (!locationChanged && form.dataset.locationMismatch === 'yes')) {
      const message = form.dataset.locationCatalogUnavailable === 'yes'
        ? 'לא ניתן לאמת שינוי בשיוך. יש לפתוח מחדש את העריכה ולנסות שוב.'
        : 'יש לבחור רשות ובית ספר תקינים מתוך הרשימות המסוננות';
      setStatus(statusEl, 'is-error', message);
      showToast(message, 'error', 3000);
      return;
    }

    form.querySelectorAll('[name]').forEach((el) => {
      const name = el.getAttribute('name');
      if (!name || name.startsWith('_')) return;
      if (/^meeting_date_\d+$/.test(name) || /^meeting_performed_\d+$/.test(name)) return;
      if (el.closest('[hidden]')) return;
      if (el.matches('input[type="checkbox"]')) {
        const nextValue = el.checked;
        if (nextValue !== Boolean(initialValues[name])) changes[name] = nextValue;
        return;
      }
      if (el.matches('select[multiple][data-scheduling-multi]')) {
        if (el.hasAttribute('data-funding-pending')) return;
        const nextValues = [...el.selectedOptions].map((option) => ({
          funding_source_id: String(option.value).trim(),
          amount: String(option.dataset.fundingAmount || '').trim()
        })).filter((item) => item.funding_source_id);
        const previousValues = Array.isArray(initialValues[name]) ? initialValues[name].map(String) : [];
        const comparableNext = nextValues.map((item) => item.funding_source_id);
        const amountsChanged = nextValues.some((item) => item.amount !== String([...el.options].find((option) => String(option.value) === item.funding_source_id)?.dataset.initialFundingAmount || ''));
        if (JSON.stringify(comparableNext) !== JSON.stringify(previousValues) || amountsChanged) changes[name] = nextValues;
        return;
      }
      const rawValue = el.value;
      if (rawValue === undefined || rawValue === null) return;
      const rawNextValue = String(rawValue).trim();
      const nextValue = name === 'status'
        ? normalizeActivityStatusForSave(rawNextValue)
        : (HUMAN_DISPLAY_FIELDS.has(name) ? humanDisplayText(rawNextValue) : rawNextValue);
      const prevValue = String(initialValues[name] ?? '').trim();
      if (nextValue === prevValue) return;
      changes[name] = nextValue;
    });

    Object.assign(changes, activityEditLocationChanges(form._initialLocationValues || initialValues, location.values));

    // An empty scheduling language is a real optional value, never an implicit Hebrew default.
    if (Object.prototype.hasOwnProperty.call(changes, 'instruction_language') && changes.instruction_language === '') {
      changes.instruction_language = null;
    }

    if (!validateActivityTypeAndName(form, statusEl)) return;

    const catalogSelectionDirty = String(form.dataset.activityCatalogDirty || '') === 'yes';
    if (!catalogSelectionDirty) {
      // Opening/rebuilding an existing drawer may rewrite option metadata. Those
      // internal changes are not a user catalog edit and must never leak into
      // a status-only (or other unrelated) save.
      ['activity_name', 'activity_no', 'gefen_number', 'activity_name_override'].forEach((key) => {
        delete changes[key];
      });
    }
    const catalogSelection = selectedActivityCatalogIdentity(form);
    const catalogSelectionChanged = catalogSelectionDirty && catalogSelection.isCatalogSelection && (
      catalogSelection.activity_name !== String(initialValues.activity_name || '').trim() ||
      catalogSelection.activity_no !== String(initialValues.activity_no || '').trim() ||
      catalogSelection.gefen_number !== String(initialValues.gefen_number || '').trim()
    );
    if (catalogSelectionChanged && Number.isFinite(Number(catalogSelection.meetings_count))) {
      await syncCatalogMeetingDates(form, catalogSelection);
    }

    if (initialValues.billing_cancelled_meetings) {
      const cancellations = meetingCancellationsFromForm(form);
      if (JSON.stringify(cancellations) !== JSON.stringify(initialValues.billing_cancelled_meetings)) {
        changes.billing_cancelled_meetings = cancellations;
      }
    }
    collectMeetingDateChanges(form, initialValues, changes, {
      onlyWhenDatesChange: Object.hasOwn(changes, 'billing_cancelled_meetings')
    });

    if (catalogSelectionChanged) {
      Object.assign(changes, catalogActivityChangesFromSelection(catalogSelection, {
        normalizeActivityType: normalizeActivityTypeKey
      }));
    } else if (Object.prototype.hasOwnProperty.call(changes, 'activity_name')) {
      // A user-entered name remains a manual override. A normal catalog
      // selection above is explicitly marked as catalog-controlled instead.
      changes.activity_name_override = true;
    }

    const initialType = normalizeActivityTypeKey(initialValues.activity_type || initialValues.item_type || '');
    const selectedType = normalizeActivityTypeKey(form.querySelector('[name="activity_type"]')?.value || '');
    const userChangedActivityType = selectedType !== initialType;
    if (Object.prototype.hasOwnProperty.call(changes, 'activity_type') && !userChangedActivityType && !catalogSelectionChanged) {
      delete changes.activity_type;
      delete changes.item_type;
    }
    if (Object.prototype.hasOwnProperty.call(changes, 'activity_type')) {
      const canonicalType = normalizeActivityTypeKey(changes.activity_type);
      if (!canonicalType) {
        delete changes.activity_type;
        delete changes.item_type;
      } else {
        changes.activity_type = canonicalType;
        changes.item_type = canonicalType;
      }
    }

    const effectiveType = normalizeOneDayActivityType(changes.activity_type || initialValues.activity_type || '');
    if (effectiveType) {
      const effectiveName = String(changes.activity_name ?? form.querySelector('[name="activity_name"]')?.value ?? initialValues.activity_name ?? '').trim();
      if (!effectiveName || GENERIC_ONE_DAY_ACTIVITY_NAMES.has(effectiveName)) {
        setStatus(statusEl, 'is-error', 'יש לבחור שם פעילות מתוך הרשימה');
        showToast('יש לבחור שם פעילות מתוך הרשימה', 'error', 2600);
        return;
      }
      changes.activity_type = effectiveType;
      changes.item_type = effectiveType;
      if (String(changes.status || '').trim() === 'פעיל') changes.status = 'פתוח';
    }

    const saveType = normalizeActivityTypeKey(
      changes.activity_type || initialValues.activity_type || form.querySelector('[name="activity_type"]')?.value || ''
    );
    if (saveType === 'course' && form.querySelector('[name="course_hourly_rate"]')) {
      const sessionField=form.querySelector('[name="sessions"]');
      if (catalogSelectionChanged && Number.isFinite(Number(catalogSelection.meetings_count)) && sessionField) sessionField.value=String(catalogSelection.meetings_count);
      const pricing=courseFormPricing(form);
      if (!pricing.valid || (!pricing.rate && initialValues.course_hourly_rate)) {
        setStatus(statusEl,'is-error','יש להזין תעריף שעתי תקין; המחיר הכולל חייב להיות בשקלים שלמים');
        return;
      }
      if (!pricing.preserved && pricing.rate && (pricing.rate!==String(initialValues.course_hourly_rate||'') || String(sessionField?.value)!==String(initialValues.sessions||'') || String(pricing.total)!==String(initialValues.price||''))) {
        changes.course_hourly_rate=pricing.rate;
        changes.sessions=String(sessionField.value);
        changes.price=String(pricing.total);
      }
    }
    if (saveType === 'course' && Object.prototype.hasOwnProperty.call(changes, 'price') && !Object.prototype.hasOwnProperty.call(changes, 'funding_sources')) {
      const fundingSelect = form.querySelector('select[name="funding_sources"][multiple]');
      if (fundingSelect?.hasAttribute('data-funding-pending')) {
        setStatus(statusEl, 'is-error', 'יש לטעון את גורמי המימון לפני שינוי המחיר');
        return;
      }
      if (fundingSelect?.selectedOptions.length) changes.funding_sources = [...fundingSelect.selectedOptions].map((option) => ({
        funding_source_id: String(option.value).trim(),
        amount: String(option.dataset.fundingAmount || '').trim()
      })).filter((item) => item.funding_source_id);
    }
    if (saveType === 'course' && Object.prototype.hasOwnProperty.call(changes, 'funding_sources')) {
      const fundingRows = changes.funding_sources;
      const price = Number(changes.price ?? form.querySelector('[name="price"]')?.value ?? initialValues.price);
      if (fundingRows.length === 1) {
        fundingRows[0].amount = Number.isFinite(price) ? price : null;
      } else if (fundingRows.length > 1) {
        if (!validateCourseFundingSplit(fundingRows, price).valid) {
          setStatus(statusEl, 'is-error', 'סכומי גורמי המימון חייבים להיות שווים למחיר הפעילות');
          showToast('סכומי גורמי המימון חייבים להיות שווים למחיר הפעילות', 'error', 3000);
          return;
        }
      }
    }
    const isSchool2027TourScope = String(form.getAttribute('data-activity-season') || '') === 'school_2027';
    if (!isSchool2027TourScope || saveType !== 'tour') {
      delete changes.tour_location;
      // Clear only a 2027 tour destination when its activity is deliberately retyped.
      if (isSchool2027TourScope && initialType === 'tour' && saveType !== 'tour') changes.tour_location = null;
    } else if (Object.prototype.hasOwnProperty.call(changes, 'tour_location')
      && Array.from(String(changes.tour_location ?? '')).length > 15) {
      setStatus(statusEl, 'is-error', 'מיקום הסיור מוגבל ל-15 תווים');
      showToast('מיקום הסיור מוגבל ל-15 תווים', 'error', 2600);
      return;
    }
    const supportsParticipants = saveType === 'workshop' || saveType === 'escape_room';
    if (!supportsParticipants) {
      delete changes.participants_count;
    } else if (Object.prototype.hasOwnProperty.call(changes, 'participants_count')) {
      const raw = changes.participants_count;
      if (raw === '' || raw === null) {
        changes.participants_count = null;
      } else {
        const n = Number(raw);
        if (!Number.isInteger(n) || n <= 0) {
          setStatus(statusEl, 'is-error', 'מספר משתתפים מעודכן חייב להיות מספר שלם חיובי');
          showToast('מספר משתתפים מעודכן חייב להיות מספר שלם חיובי', 'error', 2600);
          return;
        }
        changes.participants_count = n;
      }
    }

    if (Object.hasOwn(changes, 'emp_id') || Object.hasOwn(changes, 'emp_id_2')) {
      const roster = getValidInstructorUsers(appState?.clientSettings || {});
      for (const [empKey, nameKey] of [['emp_id', 'instructor_name'], ['emp_id_2', 'instructor_name_2']]) {
        if (!Object.hasOwn(changes, empKey)) continue;
        const instructor = resolveInstructorSelectionByEmpId(changes[empKey], roster);
        if (instructor.error) {
          const message = instructor.error === 'instructor_not_in_contacts'
            ? INSTRUCTOR_CONTACTS_MISSING_ERROR_MESSAGE
            : INSTRUCTOR_IDENTITY_ERROR_MESSAGE;
          setStatus(statusEl, 'is-error', message);
          showToast(message, 'error', 2600);
          return;
        }
        changes[empKey] = instructor.emp_id;
        changes[nameKey] = instructor.name;
      }
    }

    const contactSection = form.querySelector('[data-contact-2027-section]');
    if (contactSection) {
      for (const key of ['school_contact_id', 'client_contact_ref', 'contact_name', 'contact_phone', 'contact_email']) {
        if (contactSection.dataset.changed === 'yes') changes[key] = form.elements[key]?.value || null;
        else delete changes[key];
      }
    }

    let persistenceSucceeded = false;
    try {
      if (!Object.keys(changes).length) {
        setStatus(statusEl, 'is-error', 'לא זוהו שינויים לשמירה');
        showToast('לא זוהו שינויים לשמירה', 'info', 2200);
        return;
      }

      const meetingSnapshot = buildMeetingDatesSnapshot(form);
      const rowId = sourceRowId;
      const rawChanges = { ...changes };
      const dateNamedFields = Array.from(form.querySelectorAll('[name]'))
        .map((el) => el.getAttribute('name'))
        .filter((name) => name === 'start_date' || name === 'end_date' || /^date(_|$)|^date_\d+$/.test(name || '') || /^meeting_date_\d+$/.test(name || ''));
      console.info('[activity-date-save-proof:form]', {
        rowId,
        rawChanges,
        meetingSnapshot,
        initialValues,
        dateNamedFields
      });

      const debugPayload = { source_sheet: sourceSheet, source_row_id: sourceRowId, changes };
      if (Object.hasOwn(changes, 'billing_cancelled_meetings')) {
        debugPayload.original = { billing_cancelled_meetings: initialValues.billing_cancelled_meetings };
      }

      if (!canDirectEdit && !canRequestEdit) {
        setStatus(statusEl, 'is-error', 'אין לך הרשאה לערוך פעילות זו');
        showToast('אין לך הרשאה לערוך פעילות זו', 'error', 2600);
        return;
      }

      setStatus(statusEl, 'is-pending', canDirectEdit ? 'שומר...' : 'שולח בקשת עריכה...');
      form.dataset.saveInFlight = 'yes';
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.classList.add('is-loading');
      }

      let requestResult = null;
      if (canDirectEdit) {
        requestResult = await api.saveActivity({ ...debugPayload,
          original: { ...initialValues, funding_sources: form._originalFunding ?? undefined } });
        if (!requestResult?.row) {
          throw new Error('activity_update_no_row_returned');
        }
        verifyMeetingDateChangesApplied(changes, requestResult.row);
      } else if (canRequestEdit) {
        const note = window.prompt('הערה לבקשת העדכון (לא חובה)', '');
        if (note === null) { setStatus(statusEl,'',''); return; }
        requestResult = await api.submitEditRequest({ ...debugPayload, original: { ...initialValues, funding_sources: form._originalFunding ?? undefined }, note });
      } else {
        throw new Error('insufficient_permissions_for_edit');
      }
      // From this point onward the server mutation has completed and (for a
      // direct save) the returned row has passed the persistence verification.
      // Any later failure is a UI refresh failure, not a server/save failure.
      persistenceSucceeded = true;
      const savedMessage = requestResult?.row?.status === 'סגור' && changes.status === 'סגור'
        ? 'הפעילות נסגרה והועברה לארכיון'
        : 'הפעילות נשמרה בהצלחה';
      const requestId = String(requestResult?.request_id || '').trim();
      const requestStatusText = requestId
        ? `✅ הבקשה נשלחה לאישור. סטטוס: ממתין לאישור · מזהה בקשה: ${requestId}`
        : '✅ הבקשה נשלחה לאישור. סטטוס: ממתין לאישור';
      setStatus(
        statusEl,
        'is-success',
        canDirectEdit ? savedMessage : requestStatusText
      );
      if (!canDirectEdit) form.dataset.lastEditRequestId = requestId;
      showToast(
        canDirectEdit ? savedMessage : 'הבקשה נשלחה לאישור · סטטוס: ממתין לאישור',
        'success',
        3000
      );
      if (!canDirectEdit) {
        try { document.dispatchEvent(new CustomEvent('app:edit-requests-updated')); } catch (_) { /* ignore */ }
      }
      if (canDirectEdit && requestResult?.row) {
        clearScreenDataCache?.();
        if (Object.prototype.hasOwnProperty.call(changes, 'participants_count')) {
          clearScreenDataCache?.('activities');
          clearScreenDataCache?.('operations-management');
        }
        const finalRow = requestResult.row;
        console.info('[activity-date-save-proof:final-db-row]', {
          row_id: finalRow.row_id || finalRow.RowID || sourceRowId,
          start_date: finalRow.start_date || '',
          end_date: finalRow.end_date || '',
          date_1: finalRow.date_1 || '',
          date_2: finalRow.date_2 || '',
          date_3: finalRow.date_3 || '',
          date_4: finalRow.date_4 || '',
          date_5: finalRow.date_5 || ''
        });
      }
      if (canDirectEdit && typeof onRowSaved === 'function') onRowSaved({ sourceSheet, sourceRowId, changes, form, row: requestResult?.row || null });
      if (!canDirectEdit) {
        form.reset();
        updateMeetingWeekdays(form);
        updateMoreDatesToggle(form);
        updateEndDateDisplay(form);
      }
      setEditMode(form, false);
      if (canDirectEdit && typeof onSaveSuccess === 'function') {
        await onSaveSuccess({ sourceSheet, sourceRowId, changes, form, contentRoot });
      } else if (typeof quietRefresh === 'function') {
        quietRefresh({ sourceSheet, sourceRowId, changes: canDirectEdit ? changes : {}, form });
      } else if (typeof rerender === 'function') {
        requestAnimationFrame(() => {
          rerender();
        });
      }
    } catch (err) {
      const errMsg = err?.message || err?.status || err?.code || '';
      if (errMsg === 'activity_save_cancelled') { setStatus(statusEl,'',''); return; }
      if (persistenceSucceeded) {
        // The activity/request was already persisted. Do not overwrite a
        // successful save with the generic "server error" just because a local
        // patch, drawer refresh or rerender failed afterwards.
        // eslint-disable-next-line no-console
        console.warn('[activity-post-save-ui-error]', {
          rowId: sourceRowId,
          source_sheet: sourceSheet,
          changed_fields: Object.keys(changes),
          error: errMsg || String(err)
        });
        setStatus(
          statusEl,
          'is-success',
          canDirectEdit
            ? '✅ הפעילות נשמרה בהצלחה. רענון התצוגה לא הושלם — ניתן לרענן את המסך.'
            : '✅ הבקשה נשלחה בהצלחה. רענון התצוגה לא הושלם — ניתן לרענן את המסך.'
        );
      } else {
        // eslint-disable-next-line no-console
        console.error('[activity-save-error]', {
          rowId: sourceRowId,
          source_sheet: sourceSheet,
          changed_fields: Object.keys(changes),
          supabase_error_code: err?.code || err?.status || '',
          supabase_error_message: err?.message || '',
          supabase_error_details: err?.details || '',
          supabase_error_hint: err?.hint || '',
          error: err
        });
        const isTimeout = errMsg === 'save_timeout' || errMsg === 'request_timeout' || String(errMsg).toLowerCase().includes('timeout');
        setStatus(statusEl, isTimeout ? 'is-warning' : 'is-error', `⚠️ ${translateApiErrorForUser(errMsg)}`);
      }
    } finally {
      form.dataset.saveInFlight = 'no';
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.classList.remove('is-loading');
      }
    }
  }

  contentRoot.addEventListener(
    'click',
    (ev) => {
      const form = ev.target.closest('[data-drawer-form]');
      if (!form) return;

      if (ev.target.closest('[data-open-activity-scheduling]')) {
        const activityId = String(form?.dataset.rowId || '').trim();
        if (!activityId) return;
        let activity = {};
        try { activity = JSON.parse(form?.dataset.exportRow || '{}'); } catch { activity = {}; }
        const dates = [
          ...Array.from({ length: 35 }, (_, index) => String(activity?.[`date_${index + 1}`] || '').trim()),
          String(activity?.start_date || '').trim()
        ].filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value)).sort();
        const firstDate = dates[0] || '';
        appState.courseSchedulingSelectedId = activityId;
        appState.courseSchedulingFocusMode = true;
        appState.courseSchedulingFocusSelectedCard = true;
        appState.courseSchedulingListSearch = '';
        appState.courseSchedulingTab = '';
        appState.courseSchedulingDistrict = '';
        appState.courseSchedulingAuthority = '';
        appState.activitySchedulingType = 'all';
        appState.courseSchedulingBusinessStatus = 'all';
        appState.courseSchedulingSimulationView = false;
        appState.courseSchedulingPeriodKey = firstDate && firstDate >= '2027-01-31' ? 'second' : 'first';
        ui?.closeDrawer?.();
        document.dispatchEvent(new CustomEvent('app:navigate', { detail: { route: 'course-scheduling' } }));
        return;
      }

      if (ev.target.closest('[data-action="start-edit"]')) {
        if (blockReadOnlyActivityMutation(form, appState)) return;
        form.dataset.activityCatalogDirty = 'no';
        ensureExistingActivityNameSelected(form);
        setEditMode(form, true);
        applyApprovedDrawerFixes(form);
        ensureExistingActivityNameSelected(form);
        captureFormInitialValues(form);
        if (typeof api.activityLocationCatalog === 'function') {
          void loadActivityEditLocationCatalog(form, api.activityLocationCatalog);
        }
        const nameSel = form.querySelector('[data-role="activity-name-select"]');
        if (nameSel && nameSel.options.length < 2) {
          // eslint-disable-next-line no-console
          console.warn('[activity-edit] activity-name-select has fewer than 2 options; dropdown_options.activity_names may be missing from client settings');
        }
        return;
      }

      if (ev.target.closest('[data-action="cancel-edit"]')) {
        form.reset();
        form.dataset.activityCatalogDirty = 'no';
        setStatus(form.querySelector('.ds-activity-edit-status'), '', '');
        updateMeetingWeekdays(form);
        updateMoreDatesToggle(form);
        updateEndDateDisplay(form);
        setEditMode(form, false);
        return;
      }

      if (ev.target.closest('[data-action="request-edit"]')) {
        ev.preventDefault();
        void saveActivityForm(form,true);
        return;
      }
      if (ev.target.closest('[data-action="save-edit"]')) {
        ev.preventDefault();
        if (blockReadOnlyActivityMutation(form, appState)) return;
        void saveActivityForm(form);
        return;
      }
      const removalButton = ev.target.closest('[data-action="delete-activity"], [data-action="request-delete"]');
      if (removalButton) {
        ev.preventDefault();
        if (blockReadOnlyActivityMutation(form, appState)) return;
        const rowId = String(form.getAttribute('data-row-id') || '').trim();
        if (!rowId) return;
        const request = removalButton.dataset.action === 'request-delete';
        removeActivity({api, button:removalButton, rowId, request})
          .then(async removed => {
            if (!removed) return;
            if (request) {
              removalButton.disabled = true;
              removalButton.textContent = 'ממתין לאישור מחיקה';
              showToast('בקשת המחיקה נשלחה. אפשר לעקוב אחריה בבקשות ששלחתי.', 'success');
              return;
            }
            showToast('הפעילות נמחקה מהדשבורד', 'success', 2400);
            clearScreenDataCache?.();
            ui?.closeDrawer?.();
            if (typeof onSaveSuccess === 'function') {
              await onSaveSuccess({ sourceSheet: form.getAttribute('data-source-sheet') || '', sourceRowId: rowId, changes: { status: 'נמחק' }, form, contentRoot });
            } else if (typeof rerender === 'function') {
              rerender();
            }
          })
          .catch((err) => {
            showToast(translateApiErrorForUser(err?.message || 'delete_activity_not_confirmed'), 'error', 4200);
          });
        return;
      }

      const chainBtn = ev.target.closest('[data-date-mode]');
      if (chainBtn) {
        const toggle = chainBtn.closest('[data-chain-toggle]');
        if (toggle) {
          toggle.querySelectorAll('[data-date-mode]').forEach((b) => b.classList.remove('is-active'));
          chainBtn.classList.add('is-active');
        }
        return;
      }

      if (ev.target.closest('[data-action="remove-meeting"]')) {
        if (form.dataset.isOnce === 'yes') return;
        const grid = form.querySelector('[data-meeting-dates-edit]');
        const cell = ev.target.closest('.activity-drawer__date-card');
        if (!grid || !cell || !grid.contains(cell)) return;
        const cards = grid.querySelectorAll(':scope > .activity-drawer__date-card');
        if (cards.length <= 1) return;
        cell.remove();
        reindexMeetingDateCards(form);
        updateMeetingWeekdays(form);
        updateMoreDatesToggle(form);
        updateEndDateDisplay(form);
        return;
      }

      if (ev.target.closest('[data-action="add-meeting"]')) {
        const grid = form.querySelector('[data-meeting-dates-edit]');
        if (!grid) return;
        if (form.dataset.isOnce === 'yes') return;
        const allPickers = Array.from(grid.querySelectorAll('input[data-meeting-idx]'));
        const currentCount = allPickers.length;
        const lastDate = allPickers.length ? allPickers[allPickers.length - 1].value : '';
        const nextDate = lastDate ? addDays(lastDate, 7) : '';
        const cell = buildMeetingPickerCell(form, currentCount, nextDate);
        grid.appendChild(cell);
        reindexMeetingDateCards(form);
        updateMeetingWeekdays(form);
        updateMoreDatesToggle(form);
        updateEndDateDisplay(form);
        return;
      }

    },
    { signal }
  );

  contentRoot.querySelectorAll('[data-drawer-form]').forEach((form) => {
    setEditMode(form, false);
    reindexMeetingDateCards(form);
    updateMeetingWeekdays(form);
    updateMoreDatesToggle(form);
    updateEndDateDisplay(form);
    syncActivityEndTimeOptions(form.querySelector('[name="start_time"]'), form.querySelector('[name="end_time"]'));
    const typeEl = form.querySelector('[name="activity_type"]');
    const syncTourLocation = () => {
      const isTour = String(form.getAttribute('data-activity-season') || '') === 'school_2027'
        && normalizeActivityTypeKey(typeEl?.value) === 'tour';
      form.querySelectorAll('[data-tour-location-field]').forEach((field) => { field.hidden = !isTour; });
    };
    syncTourLocation();
    const nameSel = form.querySelector('[data-role="activity-name-select"]');
    if (nameSel) nameSel.disabled = !normalizeActivityTypeKey(typeEl?.value);
    if (typeEl) form.dataset.activityNameType = normalizeActivityTypeKey(typeEl.value);
    form.dataset.activityCatalogDirty = 'no';
    ensureExistingActivityNameSelected(form);
    syncActivityCatalogIdentityFromName(form);
    const authorityInput = form.querySelector('[data-role="activity-authority"]');
    const schoolInput = form.querySelector('[data-role="activity-school"]');
    authorityInput?.addEventListener('change', () => handleActivityAuthorityChange(form), { signal });
    schoolInput?.addEventListener('focus', () => setActivitySchoolPickerOpen(form, true), { signal });
    schoolInput?.addEventListener('input', () => {
      syncActivityEditLocation(form);
      filterActivitySchoolPicker(form);
      setActivitySchoolPickerOpen(form, true);
    }, { signal });
    schoolInput?.addEventListener('change', () => syncActivityEditLocation(form), { signal });
    form.querySelector('[data-role="activity-school-options"]')?.addEventListener('click', (event) => {
      const option = event.target.closest('[data-school-name]');
      if (!option || !schoolInput) return;
      schoolInput.value = option.dataset.schoolName || '';
      syncActivityEditLocation(form, { selectedSchoolId: option.dataset.schoolId });
      setActivitySchoolPickerOpen(form, false);
    }, { signal });
    form._initialLocationValues = captureActivityEditLocationValues(form);
    activityEditLocationForSave(form);
    captureFormInitialValues(form);
    bindCourseFormPricing(form,{signal});
    form._refreshInitialValues = () => {
      form._initialLocationValues = captureActivityEditLocationValues(form);
      return captureFormInitialValues(form);
    };
    guardInitialValueRefreshWhileEditing(form);
    if (form.dataset.canDirectEdit === 'yes' || form.dataset.canRequestEdit === 'yes') {
      void loadEditFundingPicker(form, api, signal);
    }

    form.addEventListener(
      'change',
      (ev) => {
        if (ev.target.matches('[data-meeting-idx]')) {
          const checkbox = ev.target.closest('.activity-drawer__date-card')?.querySelector('[data-meeting-cancelled]');
          if (checkbox) checkbox.disabled = !ev.target.value;
        }
        const isApprovedTimeEditor = Boolean(ev.target.closest?.('[data-activity-time-editor-enhanced="true"]'));
        if (ev.target.matches('[name="start_time"]') && !isApprovedTimeEditor) {
          syncActivityEndTimeOptions(ev.target, form.querySelector('[name="end_time"]'));
        }
        const nameEl = ev.target.closest('[data-role="activity-name-select"]');
        if (nameEl) {
          form.dataset.activityCatalogDirty = 'yes';
          const catalogIdentity = syncActivityCatalogIdentityFromName(form, { clearWhenNoSelection: true });
          if (catalogIdentity?.isCatalogSelection && Number.isFinite(Number(catalogIdentity.meetings_count))) {
            const requestKey = `${catalogIdentity.activity_no || catalogIdentity.gefen_number || catalogIdentity.activity_name}:${catalogIdentity.meetings_count}`;
            form.dataset.catalogDateSyncRequest = requestKey;
            resizeMeetingDateCardsToSessionCount(form, catalogIdentity.meetings_count);
            const pricingSessions=form.querySelector('[name="sessions"]');
            if(pricingSessions){pricingSessions.value=String(catalogIdentity.meetings_count);courseFormPricing(form);}
            const season = String(form.getAttribute('data-activity-season') || form.dataset.activitySeason || '').trim();
            void loadSchoolCalendarRows().then((rows) => {
              if (form.dataset.catalogDateSyncRequest !== requestKey) return;
              syncMeetingDatesToSessionCount(form, catalogIdentity.meetings_count, isSummerActivitySeason(season) ? [] : rows);
            });
          }
        }

        const typeEl = ev.target.closest('[name="activity_type"]');
        if (typeEl) {
          const newType = normalizeActivityTypeKey(typeEl.value);
          syncTourLocation();
          const previousType = normalizeActivityTypeKey(form.dataset.activityNameType);
          if (newType === previousType) return;
          form.dataset.activityCatalogDirty = 'yes';
          form.dataset.activityNameType = newType;
          const nameSel = form.querySelector('[data-role="activity-name-select"]');
          if (nameSel && nameSel.dataset.allActivityNames) {
            let allOptions = [];
            try { allOptions = JSON.parse(decodeURIComponent(nameSel.dataset.allActivityNames)); } catch { allOptions = []; }
            const { filtered } = activityNameOptionsForType(allOptions, newType);
            nameSel.innerHTML = renderActivityNameOptions(filtered, newType);
            nameSel.disabled = !newType;
            nameSel.value = '';
            syncActivityCatalogIdentityFromName(form, { clearWhenNoSelection: true });
          }
        }

        const datePicker = ev.target.closest('input[data-meeting-idx]');
        if (datePicker) {
          const idx = Number(datePicker.dataset.meetingIdx);
          if (getChainMode(form) === 'chain') {
            const oldDate = datePicker.dataset.prevValue || '';
            applyChainShift(form, idx, oldDate, datePicker.value);
          }
          datePicker.dataset.prevValue = datePicker.value;
          updateMeetingWeekdays(form);
          updateEndDateDisplay(form);
        }
      },
      { signal }
    );

    form.addEventListener(
      'focusin',
      (ev) => {
        const datePicker = ev.target.closest('input[data-meeting-idx]');
        if (datePicker) datePicker.dataset.prevValue = datePicker.value;
      },
      { signal }
    );
  });
}
