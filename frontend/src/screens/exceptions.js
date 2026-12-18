import { activityGrant } from '../activity-policy.js';
import { escapeHtml } from './shared/html.js';
import './exception-contact-audit.css';
import { formatDateHe } from './shared/format-date.js';
import { hebrewExceptionType, hebrewColumn } from './shared/ui-hebrew.js';
import { activityWorkDrawerHtml } from './shared/activity-detail-html.js';
import { bindActivityEditForm as bindActivityEditFormShared } from './shared/bind-activity-edit-form.js';
import {
  dsScreenStack,
  dsEmptyState,
  dsStatusChip
} from './shared/layout.js';
import {
  ensureActivityListFilters,
  prepareRowsForSearch,
  applyLocalFilters,
  filtersToolbarHtml,
  bindLocalFilters
} from './shared/activity-list-filters.js';
import { activityManagerDisplayName, getFilterOptionOverrides } from './shared/activity-options.js';
import { isEmptyValue } from '../utils/empty-value.js';
import { EXCEPTION_TYPE_ORDER, exceptionActivityKey, normalizedExceptionTypes, uniqueExceptionActivityCount } from './shared/exceptions-metrics.js';
import { hasPermission } from '../permission-policy.js';
import { canEditDirect } from '../permissions.js';
import {
  ACTIVITY_SEASON_REGULAR,
  ACTIVITY_SEASON_SCHOOL_2027,
  isSummerActivity,
  normalizeGlobalActivityPeriod
} from './shared/summer-activity.js';
import { showToast } from './shared/toast.js';
import { loadContactReadinessAudit, CONTACT_READINESS_ISSUES, CONTACT_READINESS_ISSUE_ORDER } from './exception-contact-audit.js';

const EXCEPTIONS_SCOPE = 'exceptions';
const EXCEPTIONS_TAB_GENERAL = 'general';
const EXCEPTIONS_TAB_SUMMER_DATES = 'summer_dates';
const EXCEPTIONS_INNER_DISTRICTS = 'districts';
const EXCEPTIONS_INNER_CONTACTS = 'contacts';
const SUMMER_EXCEPTIONS_DEFAULT_FROM = '2026-06-15';
const SUMMER_EXCEPTIONS_DEFAULT_TO = '2026-09-01';

function isSummerExceptionsDefaultPeriod() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const today = `${year}-${month}-${day}`;
  return today >= SUMMER_EXCEPTIONS_DEFAULT_FROM && today <= SUMMER_EXCEPTIONS_DEFAULT_TO;
}

/** Summer-2026 exceptions tab is only available in the 2026 working year. */
function showSummerExceptionsTab(state = {}, data = {}) {
  const period = normalizeGlobalActivityPeriod(state?.activityPeriodTab || data?.activity_period || '');
  return period === ACTIVITY_SEASON_REGULAR;
}

const HEBREW_MONTHS = ['ינואר','פברואר','מרץ','אפריל','מאי','יוני','יולי','אוגוסט','ספטמבר','אוקטובר','נובמבר','דצמבר'];
function hebrewMonthLabel(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m) return String(ym || '');
  const idx = Number(m[2]) - 1;
  return `${HEBREW_MONTHS[idx] || m[2]} ${m[1]}`;
}

const EXCEPTION_FILTER_FIELDS = [
  { key: 'district', label: 'מחוז/אזור', getValues: (row) => [exceptionDistrictKey(row)] },
  { key: 'activity_manager', label: 'מנהל פעילות', getValues: (row) => [activityManagerDisplayName(row?.activity_manager)] },
  { key: 'authority', label: 'רשות' },
  { key: 'funding', label: 'מימון' },
  { key: 'school', label: 'בית ספר' },
  { key: 'exception_type', label: 'סוג חריגה', getValues: (row) => [row?.exception_type], getOptionLabel: (value) => hebrewExceptionType(value) }
];

function fieldRow(label, value) {
  const display = !isEmptyValue(value)
    ? escapeHtml(String(value).trim())
    : '<em style="color:var(--ds-text-muted)">—</em>';
  return `<p><strong>${escapeHtml(label)}:</strong> ${display}</p>`;
}

function exceptionCardTone(row, fallbackTone = 'other') {
  const type = normalizedExceptionTypes(row)[0] || fallbackTone;
  if (type === 'missing_start_date') return 'waiting-date';
  if (type === 'missing_end_date') return 'date-range';
  if (type === 'end_date_passed' || type === 'summer_ended_open') return 'ended-open';
  if (type === 'end_date_after_cutoff') return 'end-date-sync';
  if (type === 'missing_instructor') return 'missing-instructor';
  if (type === 'missing_completion_approval') return 'waiting-date';
  if (type === 'missing_district' || type === 'missing_authority') return 'missing-assignment';
  return 'other';
}

function exceptionGroupKey(type) {
  if (type === 'missing_start_date') return 'waiting-date';
  if (type === 'missing_end_date') return 'date-range';
  if (type === 'end_date_passed' || type === 'summer_ended_open') return 'ended-open';
  if (type === 'end_date_after_cutoff') return 'end-date-sync';
  if (type === 'missing_instructor') return 'missing-instructor';
  if (type === 'missing_completion_approval') return 'waiting-date';
  if (type === 'missing_district' || type === 'missing_authority') return 'missing-assignment';
  return 'other';
}

const EXCEPTION_DISTRICT_ORDER = ['מחוז צפון', 'מחוז דרום', 'מחוז מרכז'];
const EXCEPTION_DISTRICT_ALIASES = new Map([
  ['צפון', 'מחוז צפון'],
  ['הצפון', 'מחוז צפון'],
  ['מחוז צפון', 'מחוז צפון'],
  ['מחוז הצפון', 'מחוז צפון'],
  ['דרום', 'מחוז דרום'],
  ['הדרום', 'מחוז דרום'],
  ['מחוז דרום', 'מחוז דרום'],
  ['מחוז הדרום', 'מחוז דרום'],
  ['מרכז', 'מחוז מרכז'],
  ['המרכז', 'מחוז מרכז'],
  ['מחוז מרכז', 'מחוז מרכז'],
  ['מחוז המרכז', 'מחוז מרכז']
]);

function exceptionDistrictKey(row = {}) {
  const district = String(row?.district || '').trim();
  if (!district || district === 'ממתין לשיוך מחוזי') return 'ללא מחוז / לא משויך';
  return EXCEPTION_DISTRICT_ALIASES.get(district) || district;
}

function exceptionDistrictSortIndex(district) {
  const index = EXCEPTION_DISTRICT_ORDER.indexOf(district);
  return index === -1 ? EXCEPTION_DISTRICT_ORDER.length : index;
}

function exceptionRowIdentity(row = {}) {
  return [row?.RowID, row?.row_id, row?.source_row_id]
    .map((value) => String(value ?? '').trim())
    .find(Boolean) || '';
}

export function dedupeExceptionInstanceRows(rows = []) {
  const seen = new Set();
  const deduped = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const rowId = exceptionRowIdentity(row);
    const exceptionType = String(row?.exception_type || '').trim();
    if (!rowId || !exceptionType) {
      deduped.push(row);
      continue;
    }
    const key = `${rowId}:${exceptionType}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
  }
  return deduped;
}

function prepareExceptionDisplayRows(data = {}) {
  const sourceRows = Array.isArray(data?.exceptionInstances)
    ? approvedExceptionRows(data.exceptionInstances)
    : exceptionInstanceRows(data?.rows || []);
  return dedupeExceptionInstanceRows(sourceRows);
}

function exceptionInstanceRows(rows = []) {
  const list = Array.isArray(rows) ? rows : [];
  return list.flatMap((row) => {
    const types = normalizedExceptionTypes(row);
    return types.map((type) => ({
      ...row,
      exception_type: type,
      exception_types: types.length ? types : [type],
      exception_instance_key: `${String(row?.RowID || row?.row_id || '').trim() || row?.activity_name || 'row'}:${type}`
    }));
  });
}

function exceptionCardActionKey(row = {}) {
  return String(row?.exception_instance_key || `${exceptionRowIdentity(row)}:${row?.exception_type || ''}`).trim();
}

function splitRowsByExceptionTab(rows = []) {
  const general = [];
  const summerDates = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (isSummerActivity(row) || String(row?.activity_season || row?.activitySeason || '').trim() === 'summer_2026') {
      summerDates.push(row);
    } else {
      general.push(row);
    }
  }
  return { general, summerDates };
}

function exceptionTabsHtml(activeTab, counts, { showSummerTab = true } = {}) {
  const tabs = [
    [EXCEPTIONS_TAB_GENERAL, 'חריגות כלליות', counts.general || 0]
  ];
  if (showSummerTab) {
    tabs.push([EXCEPTIONS_TAB_SUMMER_DATES, 'חריגות קיץ 2026', counts.summerDates || 0]);
  }
  if (tabs.length < 2) return '';
  return `<nav class="ds-exceptions-tabs" aria-label="חלוקת חריגות">
    ${tabs.map(([key, label, count]) => `<button
      type="button"
      class="ds-exceptions-tab ${activeTab === key ? 'is-active' : ''}"
      data-exceptions-tab="${escapeHtml(key)}"
      aria-pressed="${activeTab === key ? 'true' : 'false'}"
    >${escapeHtml(label)} <span>${escapeHtml(String(count))}</span></button>`).join('')}
  </nav>`;
}

function approvedExceptionRows(rows = []) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) => {
      const types = normalizedExceptionTypes(row);
      if (!types.length) return null;
      return {
        ...row,
        exception_type: types[0],
        exception_types: types
      };
    })
    .filter(Boolean);
}

function exceptionCardHtml(row, groupKey) {
  const activityName = String(row?.activity_name || '').trim() || '—';
  const school = String(row?.school || '').trim() || 'ללא בית ספר';
  const authority = String(row?.authority || '').trim() || 'ללא רשות';
  const tone = groupKey || exceptionCardTone(row);
  const actionKey = exceptionCardActionKey(row);
  return `<div data-list-item class="ds-exception-list-item">
    <button
      type="button"
      class="ds-interactive-card ds-interactive-card--session ds-exception-card"
      data-exception-tone="${escapeHtml(tone)}"
      data-exception-type="${escapeHtml(String(row?.exception_type || ''))}"
      data-card-action="${escapeHtml(`exception:${actionKey}`)}"
      aria-label="פתיחת פרטי חריגה עבור ${escapeHtml(activityName)}"
    >
      <span class="ds-exception-card__accent" aria-hidden="true"></span>
      <span class="ds-exception-card__content">
        <span class="ds-exception-card__activity">${escapeHtml(activityName)}</span>
        <span class="ds-exception-card__school">${escapeHtml(school)}</span>
        <span class="ds-exception-card__authority">${escapeHtml(authority)}</span>
      </span>
    </button>
  </div>`;
}

function exceptionGroupCard({ title, rows, key }) {
  const uniqueCount = uniqueExceptionActivityCount(rows);
  const groupTitle = `${title} · ${uniqueCount}`;
  const rowCount = Array.isArray(rows) ? rows.length : 0;
  const countMeta = rowCount !== uniqueCount
    ? `<span class="ds-exception-group__meta">${escapeHtml(String(uniqueCount))} פעילויות (${escapeHtml(String(rowCount))} שורות)</span>`
    : '';
  const body = `<div class="ds-exceptions-grid">${rows.map((row) => exceptionCardHtml(row, key)).join('')}</div>`;
  return `<section class="ds-exception-group" data-exception-group="${escapeHtml(key || 'other')}">
    <header class="ds-exception-group__head">
      <button type="button" class="ds-exception-group__title" data-exception-type-filter="${escapeHtml(String(rows[0]?.exception_type || ''))}">${escapeHtml(groupTitle)}</button>
      ${countMeta}
    </header>
    <div class="ds-exception-group__body">${body}</div>
  </section>`;
}

function exceptionClearFilterButton(tab = 'general') {
  const dataAttribute = tab === 'contacts' ? 'data-exception-contact-reset' : 'data-filter-clear="exceptions"';
  return `<button type="button" class="ds-exception-clear-icon"
    ${dataAttribute} title="ניקוי סינון" aria-label="ניקוי סינון">
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M3 11a9 9 0 1 0 2.64-6.36L3 7"></path>
      <path d="M3 2v5h5"></path>
    </svg>
  </button>`;
}

function exceptionsSummaryHtml(rows = []) {
  const uniqueActivities = uniqueExceptionActivityCount(rows);
  const byDistrict = new Map();
  rows.forEach((row) => {
    const key = exceptionDistrictKey(row);
    if (!byDistrict.has(key)) byDistrict.set(key, new Set());
    byDistrict.get(key).add(exceptionActivityKey(row));
  });
  const districtsHtml = [...byDistrict.entries()]
    .map(([district, activities]) => [district, activities.size])
    .sort((a, b) => {
      const orderDiff = exceptionDistrictSortIndex(a[0]) - exceptionDistrictSortIndex(b[0]);
      if (orderDiff !== 0) return orderDiff;
      return b[1] - a[1] || a[0].localeCompare(b[0], 'he');
    })
    .map(([district, count]) => `<button type="button" class="ds-exception-district-chip" data-exception-district-filter="${escapeHtml(district)}"><span>${escapeHtml(district)}</span><strong>${escapeHtml(String(count))}</strong></button>`)
    .join('');
  return `<section class="ds-exceptions-summary" aria-label="סיכום חריגות">
    <div class="ds-exceptions-summary__card"><span>חריגות</span><strong data-exceptions-unique-activities>${escapeHtml(String(uniqueActivities))}</strong></div>
    <div class="ds-exceptions-summary__districts">${districtsHtml}</div>
  </section>`;
}


function exceptionInnerTabsHtml(active) {
  const tabs = [
    [EXCEPTIONS_INNER_DISTRICTS, 'מחוזות'],
    [EXCEPTIONS_INNER_CONTACTS, 'פרטי אנשי קשר']
  ];
  return `<nav class="ds-exceptions-tabs ds-contact-view-tabs" aria-label="סוג החריגות" role="tablist">
    ${tabs.map(([key, label]) => `<button type="button"
      class="ds-exceptions-tab ${active===key?'is-active':''}"
      data-exception-inner-tab="${key}" role="tab"
      aria-selected="${active===key?'true':'false'}">${label}</button>`).join('')}
  </nav>`;
}

function exceptionContactsToolbarHtml(audit, state = {}) {
  if (!audit) return '';
  const district = String(state.exceptionsContactDistrict || '');
  const issue = String(state.exceptionsContactIssue || '');
  const search = String(state.exceptionsContactSearch || '');
  const districts = [...new Set(audit.rows.map(row=>exceptionDistrictKey(row)))].sort((a,b)=>
    exceptionDistrictSortIndex(a)-exceptionDistrictSortIndex(b) || a.localeCompare(b,'he'));
  const opts = (values, selected) => values.map(([value,label])=>
    `<option value="${escapeHtml(value)}"${selected===value?' selected':''}>${escapeHtml(label)}</option>`).join('');
  const types = CONTACT_READINESS_ISSUE_ORDER.filter(key=>audit.byIssue[key]).map(key=>[key,CONTACT_READINESS_ISSUES[key]]);
  return `<div class="ds-contact-audit__toolbar" role="search" aria-label="סינון חריגות אנשי קשר" dir="rtl">
    <input class="ds-input ds-input--sm" type="search" aria-label="חיפוש חריגות אנשי קשר" data-exception-contact-search value="${escapeHtml(search)}" placeholder="חיפוש פעילות, רשות, בית ספר או איש קשר">
    <select class="ds-input ds-input--sm" data-exception-contact-district aria-label="מחוז" title="מחוז">${opts([['','כל המחוזות'],...districts.map(x=>[x,x])],district)}</select>
    <select class="ds-input ds-input--sm" data-exception-contact-issue aria-label="סוג חריגה" title="סוג חריגה">${opts([['','כל סוגי החריגות'],...types],issue)}</select>
    ${exceptionClearFilterButton('contacts')}
  </div>`;
}

function exceptionContactsHtml(audit, state = {}) {
  if (state.exceptionsContactLoading) {
    return '<section class="ds-exceptions-screen__section"><p role="status">טוען פרטי אנשי קשר…</p></section>';
  }
  if (state.exceptionsContactError) {
    return `<section class="ds-exceptions-screen__section"><p role="alert">לא ניתן לטעון את נתוני אנשי הקשר.</p><button type="button" class="ds-btn ds-btn--sm" data-exception-contact-refresh>נסה שוב</button></section>`;
  }
  if (!audit) return `<section class="ds-exceptions-screen__section"><button type="button" class="ds-btn ds-btn--sm" data-exception-contact-refresh>טען פרטי אנשי קשר</button></section>`;
  const district=String(state.exceptionsContactDistrict||'');
  const issue=String(state.exceptionsContactIssue||'');
  const search=String(state.exceptionsContactSearch||'').trim().toLocaleLowerCase('he');
  const selected=audit.rows.filter(row=>(!district||exceptionDistrictKey(row)===district)
    &&(!issue||row.issue===issue)
    &&(!search||[row.activity_name,row.authority,row.school,row.contact_name,row.contact_email,row.row_id]
      .some(value=>String(value||'').toLocaleLowerCase('he').includes(search))));
  const visibleCount=Math.max(25,Number(state.exceptionsContactVisibleCount)||50);
  const visible=selected.slice(0,visibleCount);
  const byDistrict=new Map();
  selected.forEach(row=>{
    const key=exceptionDistrictKey(row);
    byDistrict.set(key,(byDistrict.get(key)||0)+1);
  });
  const districtChips=[...byDistrict].sort((a,b)=>exceptionDistrictSortIndex(a[0])-exceptionDistrictSortIndex(b[0])
    ||a[0].localeCompare(b[0],'he'))
    .map(([name,count])=>`<button type="button" class="ds-exception-district-chip" data-exception-contact-district-chip="${escapeHtml(name)}"><span>${escapeHtml(name)}</span><strong>${count}</strong></button>`).join('');
  const groups=CONTACT_READINESS_ISSUE_ORDER.map(key=>({
    key,title:CONTACT_READINESS_ISSUES[key],rows:visible.filter(row=>row.issue===key),
    total:selected.filter(row=>row.issue===key).length
  })).filter(group=>group.rows.length>0);
  const cleanEmail=(value)=>String(value||'').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'').trim();
  const card=(row)=>{
    const name=String(row.contact_name||'').trim();
    const email=cleanEmail(row.contact_email);
    const details=[name,email].filter(Boolean).join(' · ');
    const context=[row.activity_name,row.school,row.authority,CONTACT_READINESS_ISSUES[row.issue],name,email].filter(Boolean).join(' · ');
    return `<div data-list-item class="ds-exception-list-item">
      <button type="button" class="ds-interactive-card ds-interactive-card--session ds-exception-card ds-exception-card--contact"
        data-exception-tone="other" data-exception-contact-open="${escapeHtml(row.row_id)}"
        aria-label="פתיחת פעילות לטיפול בפרטי קשר: ${escapeHtml(context)}" title="${escapeHtml(context)}">
        <span class="ds-exception-card__accent" aria-hidden="true"></span>
        <span class="ds-exception-card__content">
          <span class="ds-exception-card__activity">${escapeHtml(row.activity_name||'—')}</span>
          <span class="ds-exception-card__school">${escapeHtml(row.school||'ללא בית ספר')}</span>
          <span class="ds-exception-card__authority">${escapeHtml(row.authority||'ללא רשות')}</span>
          ${details?`<span class="ds-exception-card__contact">${escapeHtml(details)}</span>`:''}
        </span>
      </button>
    </div>`;
  };
  const sections=groups.map(group=>`<section class="ds-exception-group" data-exception-group="contact-${escapeHtml(group.key)}">
    <header class="ds-exception-group__head">
      <button type="button" class="ds-exception-group__title" data-exception-contact-group="${escapeHtml(group.key)}">${escapeHtml(group.title)} · ${group.total}</button>
    </header>
    <div class="ds-exception-group__body"><div class="ds-exceptions-grid">${group.rows.map(card).join('')}</div></div>
  </section>`).join('');
  return `<div class="ds-contact-audit" dir="rtl" aria-label="חריגות פרטי אנשי קשר">
    <section class="ds-exceptions-summary" aria-label="סיכום חריגות אנשי קשר">
      <div class="ds-exceptions-summary__card">
        <span>חריגות</span>
        <strong>${selected.length}</strong>
      </div>
      <div class="ds-exceptions-summary__districts">${districtChips}</div>
      <button type="button" class="ds-btn ds-btn--sm ds-contact-audit__refresh" data-exception-contact-refresh title="רענון נתונים">רענון</button>
    </section>
    ${selected.length===0?`<section class="ds-exceptions-screen__section">${dsEmptyState('אין פעילויות עם חריגות פרטי קשר בסינון הנוכחי.')}</section>`:sections}
    ${selected.length>visible.length?`<button type="button" class="ds-btn ds-btn--sm ds-contact-audit__more" data-exception-contact-more>הצג עוד (${visible.length} מתוך ${selected.length})</button>`:''}
  </div>`;
}

function activityDrawerContent(row, canSeePrivateNotes, canEdit, canDirectEdit, canRequestEdit, canDeleteActivity, hideEmpIds, hideRowId, hideActivityNo, settings, user) {
  const privateNote = canSeePrivateNotes ? row.private_note || '—' : null;
  return activityWorkDrawerHtml(row, {
    privateNote,
    canEdit,
    canDirectEdit,
    canRequestEdit,
    canDeleteActivity,
    user,
    canSchedule: hasPermission(user, 'view_operations_scheduling'),
    hideEmpIds: !!hideEmpIds,
    hideRowId,
    hideActivityNo,
    settings,
    showFinance: false,
    showFinanceFields: false
  });
}

function exceptionDrawerHtml(row, hideRowId) {
  const exceptionTypes = normalizedExceptionTypes(row);
  const chips = exceptionTypes.map((et) => dsStatusChip(hebrewExceptionType(String(et || '').trim()), 'neutral')).join(' ');

  const instructor  = isEmptyValue(row.instructor_name) ? '' : String(row.instructor_name).trim();
  const instructor2 = isEmptyValue(row.instructor_name_2) ? '' : String(row.instructor_name_2).trim();
  const startDate   = isEmptyValue(row.start_date) ? '' : (formatDateHe(row.start_date) || String(row.start_date).trim());
  const endDate     = isEmptyValue(row.end_date)   ? '' : (formatDateHe(row.end_date)   || String(row.end_date).trim());
  const grade = String(row.grade || '').trim();
  const classGroup = String(row.class_group || '').trim();
  const classDisplay = [grade, classGroup].filter(Boolean).join(' ');
  const calculatedEndDate = String(row?._calculated_end_date || '').trim();

  return `<div class="ds-details-grid" dir="rtl">
    ${hideRowId ? '' : `<p><strong>${escapeHtml(hebrewColumn('RowID'))}:</strong> ${escapeHtml(String(row.RowID || '—'))}</p>`}
    <p><strong>סוגי חריגה:</strong> ${chips || "—"}</p>
    ${fieldRow(hebrewColumn('activity_name'),    row.activity_name)}
    ${fieldRow(hebrewColumn('activity_type'),    row.activity_type)}
    ${fieldRow(hebrewColumn('authority'),        row.authority)}
    ${fieldRow(hebrewColumn('school'),           row.school)}
    ${classDisplay ? fieldRow('שכבה/כיתה', classDisplay) : ''}
    ${fieldRow(hebrewColumn('activity_manager'), activityManagerDisplayName(row.activity_manager))}
    ${fieldRow('מדריך',
        instructor  ? (row.emp_id  ? `${instructor} (${row.emp_id})`  : instructor)  : '')}
    ${instructor2 ? fieldRow('מדריך 2',
        row.emp_id_2 ? `${instructor2} (${row.emp_id_2})` : instructor2) : ''}
    ${fieldRow(hebrewColumn('start_date'),  startDate)}
    ${fieldRow(hebrewColumn('end_date'),    endDate)}
    ${fieldRow(hebrewColumn('sessions'),    row.sessions)}
    ${fieldRow(hebrewColumn('status'),      row.status)}
    ${calculatedEndDate ? fieldRow('תאריך סיום מחושב', formatDateHe(calculatedEndDate) || calculatedEndDate) : ''}
    ${row.notes ? fieldRow('הערות', row.notes) : ''}
  </div>`;
}

export const exceptionsScreen = {
  load: ({ api, state }) => {
    const now = new Date();
    const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const month = state?.exceptionsMonthYm || state?.dashboardMonthYm || currentYm;
    return api.exceptions({ month, activity_period: state?.activityPeriodTab });
  },
  render(data, { state } = {}) {
    const allRows   = prepareExceptionDisplayRows(data);
    const filterState = ensureActivityListFilters(state, EXCEPTIONS_SCOPE);
    prepareRowsForSearch(allRows, ['RowID', 'activity_name', 'activity_manager', 'authority', 'school', 'funding', 'exception_type', 'exception_types']);
    const filteredRows = applyLocalFilters(allRows, filterState, { filterFields: EXCEPTION_FILTER_FIELDS });
    const tabRows = splitRowsByExceptionTab(filteredRows);
    const showSummerTab = showSummerExceptionsTab(state, data);
    const savedTab = state?.exceptionsTab;
    const defaultTab = showSummerTab && isSummerExceptionsDefaultPeriod()
      ? EXCEPTIONS_TAB_SUMMER_DATES
      : EXCEPTIONS_TAB_GENERAL;
    const requestedTab = savedTab === EXCEPTIONS_TAB_SUMMER_DATES || savedTab === EXCEPTIONS_TAB_GENERAL
      ? savedTab
      : defaultTab;
    const activeTab = requestedTab === EXCEPTIONS_TAB_SUMMER_DATES && !showSummerTab
      ? EXCEPTIONS_TAB_GENERAL
      : requestedTab;
    const visibleRows = activeTab === EXCEPTIONS_TAB_SUMMER_DATES ? tabRows.summerDates : tabRows.general;
    const contactAuditAvailable = activeTab === EXCEPTIONS_TAB_GENERAL &&
      normalizeGlobalActivityPeriod(state?.activityPeriodTab || data?.activity_period || '') === ACTIVITY_SEASON_SCHOOL_2027;
    const activeInnerTab = contactAuditAvailable && state?.exceptionsInnerTab === EXCEPTIONS_INNER_CONTACTS
      ? EXCEPTIONS_INNER_CONTACTS : EXCEPTIONS_INNER_DISTRICTS;
    const hideRowId = !!state?.clientSettings?.hide_row_id_in_ui;
    const toolbarHtml = filtersToolbarHtml(EXCEPTIONS_SCOPE, allRows, state, {
      filterFields: EXCEPTION_FILTER_FIELDS,
      searchPlaceholder: 'חיפוש חריגות…',
      optionsOverrides: getFilterOptionOverrides(state?.clientSettings || {}),
      clear: false
    }).replace(/<\/div>\s*$/, `${exceptionClearFilterButton('general')}</div>`);
    const byType = new Map();
    visibleRows.forEach((row) => {
      const type = String(row?.exception_type || '').trim() || 'other';
      if (!byType.has(type)) byType.set(type, []);
      byType.get(type).push(row);
    });
    const orderedTypes = [
      ...EXCEPTION_TYPE_ORDER.filter((type) => byType.has(type)),
      ...[...byType.keys()].filter((type) => !EXCEPTION_TYPE_ORDER.includes(type)).sort((a, b) => a.localeCompare(b, 'he'))
    ];
    const hasAnyRows = visibleRows.length > 0;
    const groups = orderedTypes.map((type) => ({
      key: exceptionGroupKey(type),
      title: hebrewExceptionType(type),
      rows: byType.get(type) || []
    })).filter((group) => group.rows.length > 0);
    const emptyText = activeTab === EXCEPTIONS_TAB_SUMMER_DATES
      ? 'אין חריגות קיץ פעילות להצגה.'
      : 'אין חריגות כלליות פעילות להצגה.';

    return dsScreenStack(`
      <div class="ds-exceptions-screen">
      ${activeInnerTab===EXCEPTIONS_INNER_CONTACTS?exceptionContactsToolbarHtml(state?.exceptionsContactAudit, state):toolbarHtml}
      <section class="ds-exceptions-screen__section"><h2 class="ds-section-title ds-exceptions-screen__title">חריגות</h2></section>
      ${(() => { try { return sessionStorage.getItem('ds_exceptions_save_notice') === '1'; } catch { return false; } })() ? `<div class="ds-exceptions-save-notice" role="status" dir="rtl"><strong>הפעילות נשמרה בהצלחה.</strong> החריגה תוקנה ולכן הפעילות הוסרה ממסך החריגות. <button type="button" class="ds-btn ds-btn--sm" data-exception-go-activities>מעבר למסך פעילויות</button></div>` : ''}
      ${exceptionTabsHtml(activeTab, { general: uniqueExceptionActivityCount(tabRows.general), summerDates: uniqueExceptionActivityCount(tabRows.summerDates) }, { showSummerTab })}
      ${contactAuditAvailable ? exceptionInnerTabsHtml(activeInnerTab) : ''}
      ${activeInnerTab===EXCEPTIONS_INNER_CONTACTS
        ? exceptionContactsHtml(state?.exceptionsContactAudit, state)
        : `${exceptionsSummaryHtml(visibleRows)}
          ${!hasAnyRows ? `<section class="ds-exceptions-screen__section">${dsEmptyState(emptyText)}</section>` : groups.map((group) => `<section class="ds-exceptions-screen__section">${exceptionGroupCard(group)}</section>`).join('')}`}
      </div>
    `);
  },
  bind({ root, data, ui, state, rerender, api, clearScreenDataCache }) {
    try { sessionStorage.removeItem('ds_exceptions_save_notice'); } catch { /* ignore */ }
    const allRows   = prepareExceptionDisplayRows(data);
    bindLocalFilters(root, state, EXCEPTIONS_SCOPE, rerender, { debounceMs: 150 });
    const canSeePrivateNotes = String(state?.user?.role || '').trim() === 'operation_manager';
    const canEditActivity = !!(state?.user?.can_edit_direct || state?.user?.can_request_edit);
    const hideEmpIds = !!state?.clientSettings?.hide_emp_id_on_screens;
    const canDeleteActivity = activityGrant(state?.user, 'can_delete_activity');
    const hideRowId = !!state?.clientSettings?.hide_row_id_in_ui;
    const hideActivityNo = !!state?.clientSettings?.hide_activity_no_on_screens;

    const detailCache = new Map();
    async function refreshContactAudit() {
      if (state.exceptionsContactLoading) return;
      state.exceptionsContactLoading = true;
      state.exceptionsContactError = '';
      state.exceptionsContactAuditAt = Date.now();
      rerender();
      try {
        state.exceptionsContactAudit = await loadContactReadinessAudit();
      } catch {
        state.exceptionsContactAudit = null;
        state.exceptionsContactError = 'load_failed';
      } finally {
        state.exceptionsContactLoading = false;
        rerender();
      }
    }
    // Contacts fixed on another screen must not keep showing as exceptions:
    // re-validate a shown audit in the background, keeping the list visible.
    async function revalidateContactAudit() {
      if (state.exceptionsContactLoading || state.exceptionsContactRevalidating) return;
      state.exceptionsContactRevalidating = true;
      state.exceptionsContactAuditAt = Date.now();
      try {
        const fresh = await loadContactReadinessAudit();
        const changed = JSON.stringify(fresh) !== JSON.stringify(state.exceptionsContactAudit);
        state.exceptionsContactAudit = fresh;
        if (changed && root.isConnected) rerender();
      } catch {
        // Keep the last verified audit; the explicit refresh button still reports errors.
      } finally {
        state.exceptionsContactRevalidating = false;
      }
    }
    if (state.exceptionsInnerTab === EXCEPTIONS_INNER_CONTACTS && state.exceptionsContactAudit
        && Date.now() - Number(state.exceptionsContactAuditAt || 0) > 120000) {
      void revalidateContactAudit();
    }
    root.querySelectorAll('[data-exception-inner-tab]').forEach(btn=>btn.addEventListener('click',()=>{
      const target=btn.dataset.exceptionInnerTab;
      state.exceptionsInnerTab=target===EXCEPTIONS_INNER_CONTACTS?EXCEPTIONS_INNER_CONTACTS:EXCEPTIONS_INNER_DISTRICTS;
      if (state.exceptionsInnerTab===EXCEPTIONS_INNER_CONTACTS) {
        void refreshContactAudit();
      } else rerender();
    }));
    root.querySelector('[data-exception-contact-refresh]')?.addEventListener('click',()=>void refreshContactAudit());
    root.querySelector('[data-exception-contact-district]')?.addEventListener('change',ev=>{
      state.exceptionsContactDistrict=ev.target.value;state.exceptionsContactVisibleCount=50;rerender();
    });
    root.querySelector('[data-exception-contact-issue]')?.addEventListener('change',ev=>{
      state.exceptionsContactIssue=ev.target.value;state.exceptionsContactVisibleCount=50;rerender();
    });
    root.querySelector('[data-exception-contact-search]')?.addEventListener('change',ev=>{
      state.exceptionsContactSearch=ev.target.value;state.exceptionsContactVisibleCount=50;rerender();
    });
    root.querySelectorAll('[data-exception-contact-district-chip]').forEach(btn=>btn.addEventListener('click',()=>{
      const value=btn.dataset.exceptionContactDistrictChip||'';
      state.exceptionsContactDistrict=state.exceptionsContactDistrict===value?'':value;
      state.exceptionsContactVisibleCount=50;
      rerender();
    }));
    root.querySelectorAll('[data-exception-contact-group]').forEach(btn=>btn.addEventListener('click',()=>{
      const value=btn.dataset.exceptionContactGroup||'';
      state.exceptionsContactIssue=state.exceptionsContactIssue===value?'':value;
      state.exceptionsContactVisibleCount=50;
      rerender();
    }));
    root.querySelector('[data-exception-contact-reset]')?.addEventListener('click',()=>{
      state.exceptionsContactDistrict='';
      state.exceptionsContactIssue='';
      state.exceptionsContactSearch='';
      state.exceptionsContactVisibleCount=50;
      rerender();
    });
    root.querySelector('[data-exception-contact-more]')?.addEventListener('click',()=>{
      state.exceptionsContactVisibleCount=(Number(state.exceptionsContactVisibleCount)||50)+50;rerender();
    });
    root.querySelectorAll('[data-exception-contact-open]').forEach(btn=>btn.addEventListener('click',()=>{
      const rowId=btn.dataset.exceptionContactOpen||'';
      if(!rowId)return;
      state.activityPeriodTab=ACTIVITY_SEASON_SCHOOL_2027;
      state.activitiesInnerTab='year_all';
      state.listFilters=state.listFilters||{};
      state.listFilters.activities={q:rowId,visibleCount:200};
      document.dispatchEvent(new CustomEvent('app:navigate',{detail:{route:'activities'}}));
    }));

    root.querySelectorAll('[data-exception-go-activities]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.dispatchEvent(new CustomEvent('app:navigate', { detail: { route: 'activities' } }));
      });
    });


    const bindActivityEditForm = (contentRoot) =>
      bindActivityEditFormShared(contentRoot, {
        api,
        ui,
        appState: state,
        clearScreenDataCache,
        rerender,
        onSaveSuccess: async ({ sourceSheet, sourceRowId, changes, form }) => {
          detailCache.delete(`${sourceSheet || ''}|${sourceRowId || ''}`);
          clearScreenDataCache?.();
          if (changes.status === 'סגור' || changes.status === 'נמחק') {
            ui.closeDrawer?.();
            rerender();
            return;
          }
          const statusEl = form?.querySelector?.('.ds-activity-edit-status');
          if (statusEl) {
            statusEl.textContent = 'הפעילות נשמרה בהצלחה. החריגה תוקנה ולכן הפעילות הוסרה ממסך החריגות.';
            statusEl.classList.remove('is-pending', 'is-error', 'is-warning');
            statusEl.classList.add('is-success');
          }
          showToast('הפעילות נשמרה בהצלחה. החריגה תוקנה ולכן הפעילות הוסרה ממסך החריגות.', 'success', 4200);
          try { sessionStorage.setItem('ds_exceptions_save_notice', '1'); } catch { /* ignore */ }
          rerender();
        }
      });

    async function loadDetailRow(summaryRow) {
      const cacheKey = `${summaryRow.source_sheet || ''}|${summaryRow.RowID || ''}`;
      if (detailCache.has(cacheKey)) return detailCache.get(cacheKey);
      const rsp = await api.activityDetail(summaryRow.RowID, summaryRow.source_sheet);
      const row = rsp?.row || summaryRow;
      detailCache.set(cacheKey, row);
      return row;
    }

    function hideShellHeader(contentRoot) {
      const shellHdr = contentRoot.closest('.ds-drawer')?.querySelector(':scope > header');
      if (shellHdr) shellHdr.hidden = true;
    }

    function makeOnOpen(contentRoot) {
      hideShellHeader(contentRoot);
      bindActivityEditForm(contentRoot);
    }

    function exceptionTypeHeader(summaryRow) {
      const exTypes = normalizedExceptionTypes(summaryRow);
      if (!exTypes.length) return '';
      const chips = exTypes.map((et) => dsStatusChip(hebrewExceptionType(String(et || '').trim()), 'neutral')).join(' ');
      const multiBadge = exTypes.length > 1 ? `<span class="ds-badge" aria-label="${escapeHtml(String(exTypes.length))} חריגות">${escapeHtml(String(exTypes.length))}</span>` : '';
      return `<div style="margin-bottom:10px;direction:rtl">${chips} ${multiBadge}</div>`;
    }

    async function openActivityDetail(summaryRow) {
      if (!summaryRow || !ui) return;
      const cacheKey = `${summaryRow.source_sheet || ''}|${summaryRow.RowID || ''}`;
      const cached = detailCache.get(cacheKey);
      const initialRow = cached || summaryRow;
      const typeHeader = exceptionTypeHeader(summaryRow);
      const onClose = () => {
        const shellHdr = document.querySelector('.ds-drawer > header');
        if (shellHdr) shellHdr.hidden = false;
      };
      ui.openDrawer({
        title: '',
        content: typeHeader + activityDrawerContent(
          initialRow,
          canSeePrivateNotes,
          canEditActivity,
          !!state?.user?.can_edit_direct,
          !!state?.user?.can_request_edit,
          canDeleteActivity,
          hideEmpIds,
          hideRowId,
          hideActivityNo,
          state?.clientSettings || {},
          state?.user
        ),
        onOpen: makeOnOpen,
        onClose
      });
      if (cached) return;
      try {
        const row = await loadDetailRow(summaryRow);
        ui.openDrawer({
          title: '',
          content: typeHeader + activityDrawerContent(
            row,
            canSeePrivateNotes,
            canEditActivity,
            !!state?.user?.can_edit_direct,
            !!state?.user?.can_request_edit,
            canDeleteActivity,
            hideEmpIds,
            hideRowId,
            hideActivityNo,
            state?.clientSettings || {},
            state?.user
          ),
          onOpen: makeOnOpen,
          onClose
        });
      } catch {}
    }

    const openAt = (idx) => {
      const list = allRows;
      const hit = list[idx];
      if (!hit || !ui) return;
      if (!api) {
        ui.openDrawer({
          title: hit.activity_name || (hideRowId ? 'חריגה' : `חריגה · ${hit.RowID}`),
          content: exceptionDrawerHtml(hit, hideRowId)
        });
        return;
      }
      void openActivityDetail(hit);
    };

    ui?.bindInteractiveCards(root, (action) => {
      if (action.startsWith('exception:')) {
        const actionKey = action.slice('exception:'.length);
        const idx = allRows.findIndex((row) => exceptionCardActionKey(row) === actionKey);
        openAt(idx);
        return;
      }
    });

    root.querySelectorAll('[data-exception-district-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const district = btn.dataset.exceptionDistrictFilter || '';
        state.listFilters = state.listFilters || {};
        state.listFilters[EXCEPTIONS_SCOPE] = {
          ...ensureActivityListFilters(state, EXCEPTIONS_SCOPE),
          district,
          visibleCount: 200
        };
        rerender();
      });
    });

    root.querySelectorAll('[data-exception-type-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const exceptionType = btn.dataset.exceptionTypeFilter || '';
        if (!exceptionType) return;
        state.listFilters = state.listFilters || {};
        state.listFilters[EXCEPTIONS_SCOPE] = {
          ...ensureActivityListFilters(state, EXCEPTIONS_SCOPE),
          exception_type: exceptionType,
          visibleCount: 200
        };
        rerender();
      });
    });

    root.querySelectorAll('[data-exceptions-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.exceptionsTab || EXCEPTIONS_TAB_GENERAL;
        state.exceptionsTab = tab === EXCEPTIONS_TAB_SUMMER_DATES ? EXCEPTIONS_TAB_SUMMER_DATES : EXCEPTIONS_TAB_GENERAL;
        rerender();
      });
    });

  }
};
