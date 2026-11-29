import { escapeHtml } from './shared/html.js';
import { dsScreenStack, dsInteractiveCard } from './shared/layout.js';
import { activityWorkDrawerHtml } from './shared/activity-detail-html.js';
import { applyActivityDrawerLayoutPipeline } from '../activity-drawer-layout-pipeline.js';
import { bindActivityEditForm as bindActivityEditFormShared } from './shared/bind-activity-edit-form.js';
import { formatDateHe, formatTimeRangeShort, formatTimeShort } from './shared/format-date.js';
import { getHolidayLabel } from './shared/holidays.js';
import {
  ensureActivityListFilters,
  prepareRowsForSearch,
  applyLocalFilters,
  filtersToolbarHtml,
  bindLocalFilters
} from './shared/activity-list-filters.js';
import { activityManagerDisplayName, getFilterOptionOverrides } from './shared/activity-options.js';
import { bindActNavGrid } from './shared/act-nav-grid.js';
import { renderActivitiesViewSwitcher, bindActivitiesViewSwitcher } from './shared/view-switcher.js';
import { weekScreenCacheKey } from './shared/calendar-cache-key.js';

const inflightActivityDetailRequests = new Map();
const inflightWeekRequests = new Map();
const WEEK_SCOPE = 'calendar';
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

function timeKey(value) {
  const time = formatTimeShort(value);
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : '99:99';
}
function activitySortKey(item) {
  return [
    timeKey(item?.start_time || item?.StartTime),
    timeKey(item?.end_time || item?.EndTime),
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

function weekItemMeta(item) {
  const names = [item.instructor_name, item.instructor_name_2].filter((x) => x && String(x).trim()).join(' · ');
  return names || 'ללא מדריך';
}

function weekMobileDetails(item) {
  const location = [item.school, item.authority].map(v => String(v || '').trim()).filter(v => v && !/^(?:—|-|לא משויך)$/.test(v)).join(' · ');
  const hours = formatTimeRangeShort(item.start_time || item.StartTime, item.end_time || item.EndTime);
  return [location, hours === '—' ? '' : hours].filter(Boolean).join(' · ');
}

function weekRangeLabel(days) {
  if (!days || days.length === 0) return '';
  const dayDates = days.map((d) => String(d?.date || '')).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const first = dayDates[0] || '';
  const last = dayDates[dayDates.length - 1] || '';
  if (!first) return '';
  const fmtFirst = formatDateHe(first);
  const fmtLast = formatDateHe(last);
  return first === last ? fmtFirst : `${fmtFirst} — ${fmtLast}`;
}

function weekDayItems(day, itemsById) {
  const items = Array.isArray(day?.items) ? day.items : (Array.isArray(day?.item_ids) ? day.item_ids : []).map((id) => itemsById?.[id]).filter(Boolean);
  return sortActivitiesChronologically(items);
}

function normalizeWeekResponseForRender(data) {
  const itemsById = data?.items_by_id && typeof data.items_by_id === 'object' ? data.items_by_id : {};
  const days = Array.isArray(data?.days)
    ? data.days.map((day) => ({
        date: typeof day?.date === 'string' ? day.date : '',
        weekday_label: typeof day?.weekday_label === 'string' ? day.weekday_label : '',
        item_ids: Array.isArray(day?.item_ids) ? day.item_ids : [],
        items: Array.isArray(day?.items) ? day.items : undefined
      }))
    : [];
  return { days, itemsById };
}

/** Group consecutive programs within each instructor's daily sequence,
 * then sort all resulting cards by the first session's start time. */
function groupItemsByInstructorAndProgram(items) {
  const groups = [];
  const lastByInstructor = new Map();
  for (const item of sortActivitiesChronologically(items)) {
    const instructor = String(item.emp_id || '').trim() || String(item.instructor_name || '').trim();
    const second = String(item.emp_id_2 || '').trim() || String(item.instructor_name_2 || '').trim();
    const program = String(item.activity_name || '').trim();
    const valid = instructor && program && timeKey(item.start_time || item.StartTime) !== '99:99';
    const previous = lastByInstructor.get(instructor);
    if (valid && previous && previous.program === program && previous.second === second) {
      previous.group.push(item);
    } else {
      const group = [item];
      groups.push(group);
      if (instructor) lastByInstructor.set(instructor, valid ? { program, second, group } : null);
    }
    // A different assignment involving the same secondary instructor also breaks their sequence.
    if (second && second !== instructor) lastByInstructor.delete(second);
  }
  return groups.sort((a, b) => activitySortKey(a[0]).localeCompare(activitySortKey(b[0]), 'he'));
}

function groupHours(group) {
  const start = group[0].start_time || group[0].StartTime;
  const ends = group.map(item => timeKey(item.end_time || item.EndTime)).filter(time => time !== '99:99').sort();
  const end = ends.length === group.length ? ends[ends.length - 1] : '';
  return formatTimeRangeShort(timeKey(start) === '99:99' ? '' : start, end);
}

function renderWeekGroup(group, date, dow) {
  const main = group[0];
  const extras = group.slice(1);

  const hayParts = group
    .flatMap((item) => [
      item.activity_name,
      item.RowID,
      item.instructor_name,
      item.instructor_name_2,
      item.emp_id,
      item.emp_id_2,
      date,
      dow
    ])
    .filter(Boolean);
  const hay = escapeHtml(hayParts.join(' '));

  const mainCard = dsInteractiveCard({
    variant: 'session',
    action: `${extras.length ? 'weekgroup' : 'weeksession'}|${encodeURIComponent(date)}|${encodeURIComponent(main.RowID)}`,
    title: main.activity_name || 'ללא שם',
    meta: weekItemMeta(main),
    subtitle: groupHours(group),
    mobileDetails: [main.school, main.authority].filter(Boolean).join(' · ')
  });

  if (extras.length === 0) {
    return `<div class="ds-week-session-wrap" data-list-item data-search="${hay}" data-filter="">${mainCard}</div>`;
  }

  const totalCount = group.length;
  const extraCards = group
    .map((item) =>
      dsInteractiveCard({
        variant: 'session',
        action: `weeksession|${encodeURIComponent(date)}|${encodeURIComponent(item.RowID)}`,
        title: formatTimeRangeShort(item.start_time || item.StartTime, item.end_time || item.EndTime),
        meta: [[item.school, item.authority].map(value => String(value || '').trim()).filter(value => value && !/^(?:—|-|לא משויך)$/.test(value)).join(' | '), [item.grade, item.class_group].filter(Boolean).join(' / ')].filter(Boolean).join(' · ')
      })
    )
    .join('');

  return `<div class="ds-week-session-wrap ds-week-session-group" data-list-item data-search="${hay}" data-filter="">
    <div class="ds-week-group__main-wrap">
      ${mainCard.replace('data-card-action=', 'aria-expanded="false" data-card-action=')}
      <button type="button" class="ds-week-group__badge" data-group-toggle data-group-count="${totalCount}" aria-expanded="false">${totalCount}</button>
    </div>
    <div class="ds-week-group__extra" hidden>
      ${extraCards}
    </div>
  </div>`;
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

export const weekScreen = {
  load: ({ api, state }) => {
    const offset = state.weekOffset || 0;
    return api.week({ week_offset: offset });
  },
  render(data, { state }) {
    const { days: safeDays, itemsById } = normalizeWeekResponseForRender(data);
    const filterState = ensureActivityListFilters(state, WEEK_SCOPE);
    const allItems = Object.values(itemsById || {});
    prepareRowsForSearch(allItems, CALENDAR_SEARCH_FIELDS);
    const todayIso = localYmd();
    const weekOffset = state.weekOffset || 0;
    const toolbarHtml = filtersToolbarHtml(WEEK_SCOPE, allItems, state, {
      filterFields: CALENDAR_FILTER_FIELDS,
      searchPlaceholder: 'חיפוש פעילויות בלוח השבוע…',
      optionsOverrides: getFilterOptionOverrides(state?.clientSettings || {})
    });

    const columns = safeDays
      .map((d, idx) => {
        const items = applyLocalFilters(weekDayItems(d, itemsById), filterState, { filterFields: CALENDAR_FILTER_FIELDS });
        const dayDate = d.date || '';
        const isToday = dayDate === todayIso;
        const dow = d.weekday_label || '';
        const groups = groupItemsByInstructorAndProgram(items);
        const sessionBlocks = items.length
          ? groups.map((group) => renderWeekGroup(group, d.date, dow)).join('')
          : '';
        const holiday = dayDate ? getHolidayLabel(dayDate) : '';
        const displayDate = /^\d{4}-\d{2}-\d{2}$/.test(dayDate) ? formatDateHe(dayDate) : '—';
        return `
      <section class="ds-week-col${isToday ? ' is-today' : ''}" data-day-idx="${idx}" aria-label="${escapeHtml(dayDate || `day-${idx + 1}`)}">
        <header class="ds-week-col__head">
          <div class="ds-week-col__head-top">
            <span class="ds-week-col__dow">${escapeHtml(dow || `יום ${idx + 1}`)}</span>
            ${isToday ? '<span class="ds-week-col__today-badge">היום</span>' : ''}
            <span class="ds-week-col__count">${items.length}</span>
          </div>
          <span class="ds-week-col__date">${escapeHtml(displayDate)}</span>
          ${holiday ? `<span class="ds-week-col__holiday">${escapeHtml(holiday)}</span>` : ''}
        </header>
        <div class="ds-week-col__body">${sessionBlocks}</div>
      </section>`;
      })
      .join('');

    const hasAnyItems = allItems.length > 0;
    const weekEmptyNotice = (!hasAnyItems && safeDays.length > 0)
      ? `<div class="ds-empty" role="status" dir="rtl" style="padding:16px 0"><p class="ds-empty__msg">אין פעילויות רשומות בשבוע זה</p></div>`
      : '';

    const body =
      columns ||
      `<div class="ds-empty"><p class="ds-empty__msg">אין נתוני שבוע זמינים</p></div>`;

    const rangeLabel = weekRangeLabel(safeDays);
    const isCurrentWeek = weekOffset === 0;
    const navLabel = isCurrentWeek
      ? `שבוע נוכחי${rangeLabel ? ` · ${rangeLabel}` : ''}`
      : weekOffset < 0
        ? `${Math.abs(weekOffset)} שבועות אחורה${rangeLabel ? ` · ${rangeLabel}` : ''}`
        : `${rangeLabel || 'שבוע'}`;

    const navLoading = !!state.weekNavLoading;
    const navDirection = state.weekNavDirection === 'prev' ? ' week-transition is-entering-prev' : state.weekNavDirection === 'next' ? ' week-transition is-entering-next' : '';
    const viewSwitcher = renderActivitiesViewSwitcher(state, 'week');
    const html = dsScreenStack(`
      ${viewSwitcher}
      <nav class="ds-cal-nav${navLoading ? ' is-nav-loading' : ''}" role="navigation" aria-label="ניווט שבועי" dir="rtl">
        <button type="button" class="ds-btn ds-btn--sm ds-btn--nav-arrow" data-week-prev aria-label="שבוע קודם" title="שבוע קודם" ${navLoading ? 'disabled' : ''}>▶</button>
        <span class="ds-cal-nav__label">${escapeHtml(navLabel)} ${navLoading ? '<span class="ds-inline-loading-dot is-inline-loading" aria-hidden="true"></span>' : ''}</span>
        ${isCurrentWeek ? '' : `<button type="button" class="ds-btn ds-btn--sm ds-btn--today" data-week-today ${navLoading ? 'disabled' : ''}>TODAY</button>`}
        <button type="button" class="ds-btn ds-btn--sm ds-btn--nav-arrow" data-week-next aria-label="שבוע הבא" title="שבוע הבא" ${navLoading ? 'disabled' : ''}>◀</button>
      </nav>
      ${toolbarHtml}
      ${weekEmptyNotice}
      <div class="ds-week-board${navLoading ? ' is-inline-loading' : ''}${navDirection}" style="--week-cols:${safeDays.length || 7}" role="region" aria-label="לוח שבוע">${body}</div>
    `);
    return html;
  },
  bind({ root, ui, data, state, rerender, clearScreenDataCache, api }) {
    if (root._weekBindAbort) root._weekBindAbort.abort();
    root._weekBindAbort = new AbortController();
    const bindOpts = { signal: root._weekBindAbort.signal };
    const bindListener = (target, eventName, handler) => {
      if (!target) return;
      try {
        target.addEventListener(eventName, handler, bindOpts);
      } catch {
        // Older WebViews may not support addEventListener({ signal }).
        target.addEventListener(eventName, handler);
      }
    };

    if (typeof bindActNavGrid === 'function') {
      bindActNavGrid(root, { state, rerender });
    }
    bindActivitiesViewSwitcher(root, state, rerender);
    root.classList.remove('is-week-loading');
    root.setAttribute('aria-busy', 'false');
    const hideEmpIds = !!state?.clientSettings?.hide_emp_id_on_screens;
    const hideRowId = !!state?.clientSettings?.hide_row_id_in_ui;
    const hideActivityNo = !!state?.clientSettings?.hide_activity_no_on_screens;
    const canEditActivity = !!(state?.user?.can_edit_direct || state?.user?.can_request_edit);
    const userRole = String(state?.user?.role || '');
    const showPrivateNote = userRole === 'operation_manager';
    const instructorLimited = userRole === 'instructor';
    bindLocalFilters(root, state, WEEK_SCOPE, rerender, { debounceMs: 150 });

    const bindActivityEditForm = (contentRoot) =>
      bindActivityEditFormShared(contentRoot, { api, ui, clearScreenDataCache, rerender, onRowSaved: (p) => patchCachedActivityDetail(p, state) });
    const onOpenActivityDrawer = (contentRoot) => {
      applyActivityDrawerLayoutPipeline(contentRoot, state?.clientSettings || {});
      if (canEditActivity) bindActivityEditForm(contentRoot);
    };

    const prevBtn = root.querySelector('[data-week-prev]');
    const nextBtn = root.querySelector('[data-week-next]');
    const todayBtn = root.querySelector('[data-week-today]');
    const doWeekShift = async (delta) => {
      if (state.weekNavLoading) return;
      const startedAt = Date.now();
      const nextOffset = (state.weekOffset || 0) + delta;
      const nextKey = weekScreenCacheKey(nextOffset, state);
      const cached = state?.screenDataCache?.[nextKey];
      const ttlMs = 8 * 60 * 1000;
      const hasFreshCache = !!(cached && Date.now() - Number(cached.t || 0) < ttlMs);
      state.weekNavLoading = true;
      state.weekNavDirection = delta > 0 ? 'next' : 'prev';
      state.weekOffset = nextOffset;
      rerender?.();

      try {
        if (!hasFreshCache) {
          let request = inflightWeekRequests.get(nextKey);
          if (!request) {
            request = api.week({ week_offset: nextOffset }, { timeout_ms: 12000 })
              .finally(() => {
                inflightWeekRequests.delete(nextKey);
              });
            inflightWeekRequests.set(nextKey, request);
          }
          const weekData = await request;
          if (state?.screenDataCache && weekData) {
            state.screenDataCache[nextKey] = { data: weekData, t: Date.now() };
          }
          [-1, 1].forEach((adj) => {
            const adjOffset = nextOffset + adj;
            if (adjOffset < -1 || adjOffset > 1) return;
            const adjKey = weekScreenCacheKey(adjOffset, state);
            const adjCached = state?.screenDataCache?.[adjKey];
            const adjFresh = !!(adjCached && Date.now() - Number(adjCached.t || 0) < ttlMs);
            if (!adjFresh && !inflightWeekRequests.has(adjKey)) {
              const adjReq = api.week({ week_offset: adjOffset }, { timeout_ms: 12000 })
                .then((adjData) => {
                  if (state?.screenDataCache && adjData) {
                    const existing = state.screenDataCache[adjKey];
                    if (!existing || Date.now() - Number(existing.t || 0) >= ttlMs) {
                      state.screenDataCache[adjKey] = { data: adjData, t: Date.now() };
                    }
                  }
                })
                .catch(() => {})
                .finally(() => { inflightWeekRequests.delete(adjKey); });
              inflightWeekRequests.set(adjKey, adjReq);
            }
          });
        }
      } catch {
        // Keep current week content and let regular route load retry if needed.
      } finally {
        const minMs = 180;
        setTimeout(() => {
          state.weekNavLoading = false;
          state.weekNavDirection = '';
          rerender?.();
        }, Math.max(0, minMs - (Date.now() - startedAt)));
      }
    };
    bindListener(prevBtn, 'click', () => doWeekShift(-1));
    bindListener(nextBtn, 'click', () => doWeekShift(1));
    bindListener(todayBtn, 'click', () => {
      if (state.weekNavLoading) return;
      state.weekNavDirection = '';
      state.weekOffset = 0;
      rerender?.();
    });

    const setGroupOpen = (groupEl, open) => {
      const extra = groupEl?.querySelector('.ds-week-group__extra');
      const badge = groupEl?.querySelector('[data-group-toggle]');
      if (!extra || !badge) return;
      extra.toggleAttribute('hidden', !open);
      badge.setAttribute('aria-expanded', String(open));
      groupEl.querySelector('[data-card-action^="weekgroup|"]')?.setAttribute('aria-expanded', String(open));
    };
    const toggleGroup = (groupEl) => {
      if (!groupEl) return;
      const open = groupEl.querySelector('.ds-week-group__extra')?.hasAttribute('hidden');
      root.querySelectorAll('.ds-week-session-group').forEach(el => setGroupOpen(el, el === groupEl && open));
    };
    bindListener(root, 'click', (ev) => {
      const badge = ev.target.closest('[data-group-toggle]');
      if (!badge) return;
      ev.stopPropagation();
      ev.preventDefault();
      toggleGroup(badge.closest('.ds-week-session-group'));
    });

    ui.bindInteractiveCards(root, (action) => {
      if (action.startsWith('weekgroup|')) {
        const card = Array.from(root.querySelectorAll('[data-card-action^="weekgroup|"]')).find(el => el.dataset.cardAction === action);
        toggleGroup(card?.closest('.ds-week-session-group'));
        return;
      }
      if (!action.startsWith('weeksession|')) return;
      const rest = action.slice('weeksession|'.length);
      const sep = rest.indexOf('|');
      if (sep < 0) return;
      const date = decodeURIComponent(rest.slice(0, sep));
      const rowId = decodeURIComponent(rest.slice(sep + 1));
      const days = Array.isArray(data?.days) ? data.days : [];
      const itemsById = data?.items_by_id && typeof data.items_by_id === 'object' ? data.items_by_id : {};
      const day = days.find((x) => x.date === date);
      const items = weekDayItems(day, itemsById);
      const item = items.find((x) => String(x.RowID) === String(rowId));
      if (!item) {
        ui.openDrawer({ title: 'פעילות', content: '<p class="ds-muted">לא נמצאו נתונים</p>' });
        return;
      }
      // Always open the shared single-activity detail used by month / all-activities.
      // Multi-activity instructor groups stay choosable via the week-board accordion;
      // selecting a card opens the full detail for that RowID only (no summary drawer).
      const openItem = (row) => {
        const privateNote = showPrivateNote ? row.private_note || '—' : null;
        ui.openDrawer({
          title: row.activity_name || 'פעילות',
          content: activityWorkDrawerHtml(row, {
            privateNote,
            canEdit: canEditActivity,
            canDirectEdit: !!state?.user?.can_edit_direct,
            canRequestEdit: !!state?.user?.can_request_edit,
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
    root.dataset.weeksessionBound = '1';
    console.debug?.('[week] weeksession interactive cards bound');
  }
};
