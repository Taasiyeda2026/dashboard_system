import { hasPermission } from '../permission-policy.js';
import { activityGrant } from '../activity-policy.js';
import { escapeHtml } from './shared/html.js';
import { dsScreenStack, dsCard, dsInteractiveCard } from './shared/layout.js';
import { activityWorkDrawerHtml } from './shared/activity-detail-html.js';
import { monthDayCardsHtml } from './shared/day-session-cards.js';
import { applyActivityDrawerLayoutPipeline } from '../activity-drawer-layout-pipeline.js';
import { bindActivityEditForm as bindActivityEditFormShared } from './shared/bind-activity-edit-form.js';
import { formatDateHe, formatTimeRangeShort } from './shared/format-date.js';
import { getHolidayLabel } from './shared/holidays.js';
import {
  ensureActivityListFilters,
  prepareRowsForSearch,
  applyLocalFilters,
  filtersToolbarHtml,
  bindLocalFilters
} from './shared/activity-list-filters.js';
import { activityManagerDisplayName, getFilterOptionOverrides } from './shared/activity-options.js';
import { calendarMonthSessionKey, cleanupLegacyCalendarMonthLocalStorage } from '../state.js';
import { renderActivitiesViewSwitcher, bindActivitiesViewSwitcher } from './shared/view-switcher.js';
import { monthScreenCacheKey } from './shared/calendar-cache-key.js';

const inflightActivityDetailRequests = new Map();
const inflightMonthRequests = new Map();
const MONTH_SCOPE = 'calendar';
const CALENDAR_FILTER_FIELDS = [
  { key: 'activity_manager', label: 'מנהל פעילות', getValues: (row) => [activityManagerDisplayName(row?.activity_manager)] },
  { key: 'instructor', label: 'מדריך', getValues: (row) => [row?.instructor_name, row?.instructor_name_2] },
  { key: 'activity_name', label: 'תוכנית' },
  { key: 'authority', label: 'רשות' },
  { key: 'funding', label: 'מימון' },
  { key: 'school', label: 'בית ספר' }
];
const CALENDAR_SEARCH_FIELDS = [
  'RowID',
  'activity_name',
  'activity_manager',
  'instructor_name',
  'instructor_name_2',
  'authority',
  'school',
  'funding',
  'status'
];

const HEBREW_MONTHS = [
  'ינואר',
  'פברואר',
  'מרץ',
  'אפריל',
  'מאי',
  'יוני',
  'יולי',
  'אוגוסט',
  'ספטמבר',
  'אוקטובר',
  'נובמבר',
  'דצמבר'
];

/** כותרות ימים — עמודה ראשונה = יום ראשון (תואם ל־getDay()). */
const HEBREW_WEEKDAY_SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];

function activitySortKey(item) {
  return [
    String(item?.start_date || item?.activity_date || item?.date || '').slice(0, 10),
    String(item?.start_time || item?.StartTime || '').trim(),
    String(item?.school || '').trim(),
    String(item?.activity_name || '').trim()
  ].join('|');
}

function sortActivitiesChronologically(items = []) {
  return (Array.isArray(items) ? items : []).slice().sort((a, b) => activitySortKey(a).localeCompare(activitySortKey(b), 'he'));
}

function localYmd() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseYm(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m) return null;
  return { y: Number(m[1]), mo: Number(m[2]) };
}

function inferMonthSpec(data) {
  const parsed = parseYm(data?.month);
  if (parsed) return parsed;
  const first = data?.cells?.[0]?.date;
  if (first && /^\d{4}-\d{2}-\d{2}$/.test(String(first))) {
    return { y: Number(first.slice(0, 4)), mo: Number(first.slice(5, 7)) };
  }
  const d = new Date();
  return { y: d.getFullYear(), mo: d.getMonth() + 1 };
}

function daysInMonth1Based(y, mo) {
  return new Date(y, mo, 0).getDate();
}

function monthTitleHebrew(spec) {
  if (!spec || spec.mo < 1 || spec.mo > 12) return 'חודש';
  return `${HEBREW_MONTHS[spec.mo - 1]} ${spec.y}`;
}

function cellMapFromCells(cells) {
  const map = {};
  for (const c of cells) {
    const d = Number(c?.day);
    if (!Number.isFinite(d)) continue;
    map[d] = c;
  }
  return map;
}

function monthCellItems(cell, itemsById) {
  const items = Array.isArray(cell?.items) ? cell.items : (Array.isArray(cell?.item_ids) ? cell.item_ids : []).map((id) => itemsById?.[id]).filter(Boolean);
  return sortActivitiesChronologically(items);
}

function padDayKey(y, mo, dayNum) {
  return `${y}-${String(mo).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
}

function dayNeedsAttention(items) {
  const list = Array.isArray(items) ? items : [];
  return list.some((it) => {
    const id1 = String(it?.emp_id || '').trim();
    const id2 = String(it?.emp_id_2 || '').trim();
    return !id1 && !id2;
  });
}

function mobileMonthSelectedDay(spec, state, hideSaturday, today = localYmd()) {
  const ym = padDayKey(spec.y, spec.mo, 1).slice(0, 7);
  const dim = daysInMonth1Based(spec.y, spec.mo);
  const valid = date => typeof date === 'string' && date.startsWith(ym + '-') && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number(date.slice(-2)) >= 1 && Number(date.slice(-2)) <= dim
    && (!hideSaturday || new Date(spec.y, spec.mo - 1, Number(date.slice(-2))).getDay() !== 6);
  if (valid(state.mobileMonthSelectedDate)) return Number(state.mobileMonthSelectedDate.slice(-2));
  if (valid(today)) return Number(today.slice(-2));
  return hideSaturday && new Date(spec.y, spec.mo - 1, 1).getDay() === 6 ? 2 : 1;
}

function mobileMonthDayHtml(items, date) {
  const count = items.length;
  const cards = count ? monthDayCardsHtml(items, date, { subtitleText: item => {
    const location = [item.school, item.authority].map(v => String(v || '').trim()).filter(v => v && !/^(?:—|-|לא משויך)$/.test(v)).join(' · ');
    const hours = formatTimeRangeShort(item.start_time || item.StartTime, item.end_time || item.EndTime);
    return [location, hours === '—' ? '' : hours].filter(Boolean).join(' · ');
  } }) : '<p class="ds-muted">אין פעילויות ביום זה</p>';
  return `<div class="mobile-month-day-content"><h2>פעילויות ליום ${escapeHtml(formatDateHe(date))}</h2><p class="mobile-month-day-count">${count} פעילויות</p>${cards}</div>`;
}

function activityDotsMeta(n) {
  if (n <= 0) return '';
  if (n <= 5) return '●'.repeat(n);
  return `●●●●● +${n - 5}`;
}

function shiftMonthYm(ym, delta) {
  const d = ym && /^\d{4}-\d{2}$/.test(ym) ? new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1) : new Date();
  d.setMonth(d.getMonth() + delta);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function activityDetailCacheKey(row) {
  return `activityDetail:${row.source_sheet || ''}:${row.RowID || ''}`;
}
function getCachedActivityDetail(row, s) {
  const entry = s?.screenDataCache?.[activityDetailCacheKey(row)];
  return entry ? entry.data : null;
}
function putCachedActivityDetail(row, fullRow, s) {
  if (s?.screenDataCache) {
    s.screenDataCache[activityDetailCacheKey(row)] = { data: fullRow, t: Date.now() };
  }
}
function patchCachedActivityDetail({ sourceSheet, sourceRowId, changes, row }, s) {
  const key = `activityDetail:${sourceSheet || ''}:${sourceRowId || ''}`;
  const entry = s?.screenDataCache?.[key];
  if (entry?.data && typeof entry.data === 'object') Object.assign(entry.data, row || changes || {});
}

export const monthScreen = {
  cancellableLoad: true,
  load: ({ api, state, signal }) => {
    const now = new Date();
    const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const ym = state.monthYm && /^\d{4}-\d{2}$/.test(state.monthYm) ? state.monthYm : currentYm;
    return api.month({ ym, ...(signal ? { signal } : {}) });
  },
  render(data, { state }) {
    const spec = inferMonthSpec(data || {});
    const y = spec.y;
    const mo = spec.mo;
    const dim = daysInMonth1Based(y, mo);
    const first = new Date(y, mo - 1, 1);
    const firstWeekday = first.getDay();
    const totalUsed = firstWeekday + dim;
    const rowCount = Math.ceil(totalUsed / 7);
    const slotCount = rowCount * 7;

    const safeCells = Array.isArray(data?.cells) ? data.cells : [];
    const itemsById = data?.items_by_id && typeof data.items_by_id === 'object' ? data.items_by_id : {};
    const filterState = ensureActivityListFilters(state, MONTH_SCOPE);
    const allItems = Object.values(itemsById || {});
    prepareRowsForSearch(allItems, CALENDAR_SEARCH_FIELDS);
    const toolbarHtml = filtersToolbarHtml(MONTH_SCOPE, allItems, state, {
      filterFields: CALENDAR_FILTER_FIELDS,
      searchPlaceholder: 'חיפוש פעילויות בלוח החודש…',
      optionsOverrides: getFilterOptionOverrides(state?.clientSettings || {})
    });
    const byDay = cellMapFromCells(safeCells);
    const todayIso = localYmd();
    const hideSaturday = !!data?.hide_saturday;
    const selectedDay = mobileMonthSelectedDay(spec, state, hideSaturday, todayIso);

    const weekdayRow = HEBREW_WEEKDAY_SHORT.map(
      (label) => `<div class="ds-cal-wd" role="columnheader">${escapeHtml(label)}</div>`
    ).join('');

    const slots = [];
    const prevMonthDate = new Date(y, mo - 2, 1);
    const prevDays = daysInMonth1Based(prevMonthDate.getFullYear(), prevMonthDate.getMonth() + 1);
    for (let i = 0; i < slotCount; i += 1) {
      if (i < firstWeekday || i >= firstWeekday + dim) {
        const isPrev = i < firstWeekday;
        const dayNum = isPrev
          ? (prevDays - firstWeekday + i + 1)
          : (i - (firstWeekday + dim) + 1);
        const outTitle = String(dayNum);
        slots.push(
          `<div class="ds-cal-slot-hit is-other-month" aria-hidden="true">
            <article class="ds-interactive-card ds-interactive-card--day-cell is-other-month">
              <p class="ds-interactive-card__title">${escapeHtml(outTitle)}</p>
            </article>
          </div>`
        );
        continue;
      }
      const dayNum = i - firstWeekday + 1;
      const cellDate = new Date(y, mo - 1, dayNum);
      if (hideSaturday && cellDate.getDay() === 6) {
        slots.push('<div class="ds-cal-slot ds-cal-slot--shabbat-off" aria-hidden="true"></div>');
        continue;
      }
      const cell = byDay[dayNum] || {
        day: dayNum,
        date: padDayKey(y, mo, dayNum),
        item_ids: []
      };
      const cellItems = applyLocalFilters(monthCellItems(cell, itemsById), filterState, { filterFields: CALENDAR_FILTER_FIELDS });
      const n = cellItems.length;
      const isToday = cell.date === todayIso;
      const dayOfWeek = cellDate.getDay();
      const isShabbat = dayOfWeek === 6;
      const isFriday = dayOfWeek === 5;
      const warn = dayNeedsAttention(cellItems);
      const extra = [
        isToday ? 'is-cal-today' : '',
        warn ? 'is-month-warn' : '',
        isShabbat ? 'is-shabbat' : '',
        (isFriday || isShabbat) ? 'is-weekend' : '',
        n > 0 ? 'has-activities' : 'is-no-activities'
      ].filter(Boolean).join(' ');
      const holiday = getHolidayLabel(cell.date);
      const subtitle = holiday || '';
      const meta = n > 0 ? `${n} פעילויות` : '';
      const hay = cellItems
        .map((it) =>
          [it.activity_name, it.RowID, it.emp_id, it.emp_id_2, it.instructor_name, it.instructor_name_2].filter(Boolean).join(' ')
        )
        .join(' ');
      slots.push(
        `<div class="ds-cal-slot-hit" data-list-item data-search="${escapeHtml(hay)}" data-filter=""${dayNum === selectedDay ? ' data-mobile-month-selected="true"' : ''}>
        ${dsInteractiveCard({
          variant: 'day-cell',
          action: `monthcell|${dayNum}`,
          title: String(dayNum),
          subtitle,
          meta,
          mobileMeta: n > 0 ? n : null,
          extraClass: extra.trim()
        })}
      </div>`
      );
    }

    const navLoading = !!state.monthNavLoading;
    const gridHtml = `
      <div class="ds-cal-wrap${hideSaturday ? ' ds-cal-wrap--hide-shabbat' : ''}${navLoading ? ' is-inline-loading' : ''}" dir="rtl">
        <div class="ds-cal-weekdays" role="row">${weekdayRow}</div>
        <div class="ds-cal-grid" role="grid" aria-label="לוח חודש">${slots.join('')}</div>
      </div>`;

    const currentYm = data?.month || `${y}-${String(mo).padStart(2, '0')}`;
    const monthTitle = monthTitleHebrew(spec);

    const hasAnyActivities = allItems.length > 0;
    const hasFilteredResults = filterState.q || Object.values(filterState.filters || {}).some(Boolean);
    const emptyNotice = !hasAnyActivities && !navLoading
      ? `<div class="ds-empty" role="status" dir="rtl"><p class="ds-empty__msg">אין פעילויות רשומות בחודש ${escapeHtml(monthTitle)}</p></div>`
      : !hasAnyActivities && hasFilteredResults
        ? `<div class="ds-empty" role="status" dir="rtl"><p class="ds-empty__msg">לא נמצאו פעילויות התואמות לסינון</p></div>`
        : '';

    const selectedCell = { ...(byDay[selectedDay] || { item_ids: [] }), date: padDayKey(y, mo, selectedDay) };
    const selectedItems = applyLocalFilters(monthCellItems(selectedCell, itemsById), filterState, { filterFields: CALENDAR_FILTER_FIELDS });
    const viewSwitcher = renderActivitiesViewSwitcher(state, 'month');
    const html = dsScreenStack(`
      ${viewSwitcher}
      <nav class="ds-cal-nav${navLoading ? ' is-nav-loading' : ''}" role="navigation" aria-label="ניווט חודשי" dir="rtl">
        <button type="button" class="ds-btn ds-btn--sm ds-btn--nav-arrow" data-month-prev aria-label="חודש קודם" title="חודש קודם" ${navLoading ? 'disabled' : ''}>▶</button>
        <span class="ds-cal-nav__label">${escapeHtml(monthTitle)} ${navLoading ? '<span class="ds-inline-loading-dot is-inline-loading" aria-hidden="true"></span>' : ''}</span>
        ${currentYm === localYmd().slice(0, 7) ? '' : `<button type="button" class="ds-btn ds-btn--sm ds-btn--today" data-month-today ${navLoading ? 'disabled' : ''}>TODAY</button>`}
        <button type="button" class="ds-btn ds-btn--sm ds-btn--nav-arrow" data-month-next aria-label="חודש הבא" title="חודש הבא" ${navLoading ? 'disabled' : ''}>◀</button>
      </nav>
      ${toolbarHtml}
      ${emptyNotice}
      ${dsCard({
        body: gridHtml,
        padded: false
      })}
      <section class="mobile-month-day" data-mobile-month-day aria-label="פעילויות ביום הנבחר">${mobileMonthDayHtml(selectedItems, selectedCell.date)}</section>
    `);
    return html;
  },
  bind({ root, ui, data, state, rerender, clearScreenDataCache, api }) {
    bindActivitiesViewSwitcher(root, state, rerender);
    root.classList.remove('is-month-loading');
    root.setAttribute('aria-busy', 'false');
    const hideEmpIds = !!state?.clientSettings?.hide_emp_id_on_screens;
    const hideRowId = !!state?.clientSettings?.hide_row_id_in_ui;
    const hideActivityNo = !!state?.clientSettings?.hide_activity_no_on_screens;
    const canEditActivity = !!(state?.user?.can_edit_direct || state?.user?.can_request_edit);
    const userRole = String(state?.user?.role || '');
    const showPrivateNote = userRole === 'operation_manager';
    const instructorLimited = userRole === 'instructor';
    bindLocalFilters(root, state, MONTH_SCOPE, rerender, { debounceMs: 150 });
    const cells = Array.isArray(data?.cells) ? data.cells : [];
    const itemsById = data?.items_by_id && typeof data.items_by_id === 'object' ? data.items_by_id : {};
    const allItemsByRowId = new Map();
    cells.forEach((cell) => {
      monthCellItems(cell, itemsById).forEach((item) => {
        allItemsByRowId.set(String(item?.RowID || ''), item);
      });
    });

    const bindActivityEditForm = (contentRoot) =>
      bindActivityEditFormShared(contentRoot, { api, ui, appState: state, clearScreenDataCache, rerender, onRowSaved: (p) => patchCachedActivityDetail(p, state) });
    const onOpenActivityDrawer = (contentRoot) => {
      applyActivityDrawerLayoutPipeline(contentRoot, state?.clientSettings || {});
      if (canEditActivity) bindActivityEditForm(contentRoot);
    };

    /** Bind the accordion toggles and activity card clicks inside a day drawer. */
    const bindDayDrawer = (contentRoot) => {
      contentRoot.addEventListener('click', (ev) => {
        const badge = ev.target.closest('[data-group-toggle]');
        if (!badge) return;
        ev.stopPropagation();
        ev.preventDefault();
        const groupEl = badge.closest('.ds-week-session-group');
        if (!groupEl) return;
        const extra = groupEl.querySelector('.ds-week-group__extra');
        if (!extra) return;
        const isOpen = !extra.hasAttribute('hidden');
        extra.toggleAttribute('hidden', isOpen);
        badge.setAttribute('aria-expanded', String(!isOpen));
        const count = badge.dataset.groupCount || '';
        badge.textContent = isOpen ? `(${count})` : '▲';
      });

      ui.bindInteractiveCards(contentRoot, (action) => {
        if (!action.startsWith('monthsession|')) return;
        const parts = action.split('|');
        const date = decodeURIComponent(parts[1] || '');
        const rowId = decodeURIComponent(parts[2] || '');
        const item = allItemsByRowId.get(String(rowId));
        if (!item) {
          ui.openDrawer({ title: 'פעילות', content: '<p class="ds-muted">לא נמצאו נתונים</p>' });
          return;
        }
        const openItem = (row) => {
          const privateNote = showPrivateNote ? row.private_note || '—' : null;
          ui.openDrawer({
            title: row.activity_name || 'פעילות',
            content: activityWorkDrawerHtml(row, {
              privateNote,
              canEdit: canEditActivity,
              canDirectEdit: !!state?.user?.can_edit_direct,
              canRequestEdit: !!state?.user?.can_request_edit,
              user: state?.user,
              canSchedule: hasPermission(state?.user, 'view_operations_scheduling'),
              canDeleteActivity: activityGrant(state?.user, 'can_delete_activity'),
              hideEmpIds,
              hideRowId,
              hideActivityNo,
              settings: state?.clientSettings || {},
              instructorLimited
            }),
            onOpen: onOpenActivityDrawer
          });
        };
        const cached = getCachedActivityDetail(item, state);
        if (cached) {
          openItem(cached);
          return;
        }
        openItem(item);
        const detailKey = activityDetailCacheKey(item);
        let request = inflightActivityDetailRequests.get(detailKey);
        if (!request) {
          request = api.activityDetail(item.RowID, item.source_sheet)
            .finally(() => {
              inflightActivityDetailRequests.delete(detailKey);
            });
          inflightActivityDetailRequests.set(detailKey, request);
        }
        request.then((rsp) => {
          const full = rsp?.row || item;
          putCachedActivityDetail(item, full, state);
          openItem(full);
        }).catch(() => {});
      });
    };

    const currentYm = data?.month || '';
    const resolveBaseYm = () => {
      const spec = inferMonthSpec(data || {});
      if (/^\d{4}-\d{2}$/.test(String(state.monthYm || ''))) return state.monthYm;
      if (/^\d{4}-\d{2}$/.test(String(currentYm || ''))) return currentYm;
      return `${spec.y}-${String(spec.mo).padStart(2, '0')}`;
    };
    const prevBtn = root.querySelector('[data-month-prev]');
    const nextBtn = root.querySelector('[data-month-next]');
    const todayBtn = root.querySelector('[data-month-today]');
    const doMonthShift = async (delta) => {
      if (state.monthNavLoading) return;
      const startedAt = Date.now();
      const targetYm = shiftMonthYm(resolveBaseYm(), delta);
      const targetKey = monthScreenCacheKey(targetYm, state);
      const hasCachedTarget = !!state?.screenDataCache?.[targetKey];
      state.monthYm = targetYm;
      state.monthNavLoading = true;
      try {
        cleanupLegacyCalendarMonthLocalStorage(state.user?.user_id);
        const calKey = calendarMonthSessionKey(state.user?.user_id);
        if (calKey) sessionStorage.setItem(calKey, state.monthYm);
      } catch { /* ignore */ }

      try {
        if (hasCachedTarget) {
          rerender?.();
        } else {
          root.classList.add('is-month-loading');
          root.setAttribute('aria-busy', 'true');
          rerender?.();
          let request = inflightMonthRequests.get(targetKey);
          if (!request) {
            request = api.month({ ym: targetYm }, { timeout_ms: 12000 })
              .finally(() => {
                inflightMonthRequests.delete(targetKey);
              });
            inflightMonthRequests.set(targetKey, request);
          }
          const monthData = await request;
          if (state?.screenDataCache && monthData) {
            state.screenDataCache[targetKey] = { data: monthData, t: Date.now() };
          }
          const _now = new Date();
          const _nowYm = `${_now.getFullYear()}-${String(_now.getMonth() + 1).padStart(2, '0')}`;
          const _minYm = shiftMonthYm(_nowYm, -1);
          const _maxYm = shiftMonthYm(_nowYm, 1);
          [-1, 1].forEach((adj) => {
            const adjYm = shiftMonthYm(targetYm, adj);
            if (adjYm < _minYm || adjYm > _maxYm) return;
            const adjKey = monthScreenCacheKey(adjYm, state);
            if (!state?.screenDataCache?.[adjKey] && !inflightMonthRequests.has(adjKey)) {
              const adjReq = api.month({ ym: adjYm }, { timeout_ms: 12000 })
                .then((adjData) => {
                  if (state?.screenDataCache && adjData && !state.screenDataCache[adjKey]) {
                    state.screenDataCache[adjKey] = { data: adjData, t: Date.now() };
                  }
                })
                .catch(() => {})
                .finally(() => { inflightMonthRequests.delete(adjKey); });
              inflightMonthRequests.set(adjKey, adjReq);
            }
          });
        }
      } catch {
        // Keep current month content and allow regular route load retry.
      } finally {
        const minMs = 250;
        setTimeout(() => {
          state.monthNavLoading = false;
          root.classList.remove('is-month-loading');
          root.setAttribute('aria-busy', 'false');
          rerender?.();
        }, Math.max(0, minMs - (Date.now() - startedAt)));
      }
    };
    prevBtn?.addEventListener('click', () => { doMonthShift(-1); });
    nextBtn?.addEventListener('click', () => { doMonthShift(1); });
    todayBtn?.addEventListener('click', () => {
      if (state.monthNavLoading) return;
      state.monthYm = localYmd().slice(0, 7);
      try {
        cleanupLegacyCalendarMonthLocalStorage(state.user?.user_id);
        const calKey = calendarMonthSessionKey(state.user?.user_id);
        if (calKey) sessionStorage.setItem(calKey, state.monthYm);
      } catch { /* ignore */ }
      rerender?.();
    });

    const mobileDay = root.querySelector('[data-mobile-month-day]');
    if (ui?.bindInteractiveCards && mobileDay?.firstElementChild) bindDayDrawer(mobileDay.firstElementChild);
    ui?.bindInteractiveCards(root, (action) => {
      if (!action.startsWith('monthcell|')) return;
      const dayNum = action.split('|')[1];
      const cells = Array.isArray(data?.cells) ? data.cells : [];
      const itemsById = data?.items_by_id && typeof data.items_by_id === 'object' ? data.items_by_id : {};
      const spec = inferMonthSpec(data || {});
      const dim = daysInMonth1Based(spec.y, spec.mo);
      const d = Number(dayNum);
      if (!Number.isFinite(d) || d < 1 || d > dim) return;

      const byDay = cellMapFromCells(cells);
      const cell = byDay[d] || {
        day: d,
        date: padDayKey(spec.y, spec.mo, d),
        item_ids: []
      };
      const filterState = ensureActivityListFilters(state, MONTH_SCOPE);
      const cellItems = applyLocalFilters(monthCellItems(cell, itemsById), filterState, { filterFields: CALENDAR_FILTER_FIELDS });
      if (root.ownerDocument.defaultView?.matchMedia?.('(max-width: 820px)')?.matches && mobileDay) {
        const selectedDate = padDayKey(spec.y, spec.mo, d);
        state.mobileMonthSelectedDate = selectedDate;
        root.querySelectorAll('[data-mobile-month-selected]').forEach(slot => slot.removeAttribute('data-mobile-month-selected'));
        root.querySelector(`[data-card-action="monthcell|${d}"]`)?.closest('.ds-cal-slot-hit')?.setAttribute('data-mobile-month-selected', 'true');
        mobileDay.innerHTML = mobileMonthDayHtml(cellItems, selectedDate);
        bindDayDrawer(mobileDay.firstElementChild);
        mobileDay.scrollIntoView?.({ block: 'start', behavior: 'auto' });
        return;
      }
      if (!cellItems.length) return;

      ui.openDrawer({
        title: `${formatDateHe(cell.date) || `יום ${d}`} · ${cellItems.length} פעילויות`,
        content: monthDayCardsHtml(cellItems, cell.date),
        onOpen: bindDayDrawer
      });
    });
  }
};
