import { supabase } from './supabase-client.js';
import { state } from './state.js';
import { formatDateHe } from './screens/shared/format-date.js';
import { getActivityPeriodKey, normalizeGlobalActivityPeriod } from './screens/shared/summer-activity.js';

let rows = [];
let timer = null;
let inflight = null;

function text(value) {
  return String(value == null ? '' : value).trim();
}

function escapeHtml(value) {
  return text(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
}

function iso(value) {
  const match = text(value).match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] || '';
}

function selectedEndDatesMonth() {
  const month = text(state.endDatesMonthYm).slice(0, 7);
  return /^\d{4}-\d{2}$/.test(month) ? month : '';
}

function israelTodayIso(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now);
  const part = (type) => parts.find((p) => p.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function periodRows(source) {
  const today = israelTodayIso();
  const period = normalizeGlobalActivityPeriod(state.activityPeriodTab);
  const selectedMonth = selectedEndDatesMonth();
  return (Array.isArray(source) ? source : [])
    .map((row) => ({ ...row, _endDate: iso(row.end_date) || iso(row.date_end) }))
    .filter((row) => row._endDate && row._endDate >= today && getActivityPeriodKey(row) === period)
    .filter((row) => !selectedMonth || row._endDate.slice(0, 7) === selectedMonth)
    .sort((a, b) => a._endDate.localeCompare(b._endDate) || text(a.school).localeCompare(text(b.school), 'he'));
}

function monthLabel(key) {
  const [year, month] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('he-IL', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function render() {
  const screen = document.querySelector('#app .ds-end-dates-screen');
  if (!screen) return;
  const manager = text(state.endDatesManager);
  const source = periodRows(rows);
  const managers = [...new Set(source.map((row) => text(row.activity_manager)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he'));
  const visible = manager ? source.filter((row) => text(row.activity_manager) === manager) : source;
  const groups = new Map();
  visible.forEach((row) => {
    const key = row._endDate.slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  const content = visible.length
    ? [...groups.entries()].map(([key, items]) => `<section class="ds-end-dates__month-group"><h3 class="ds-end-dates__month-title">${escapeHtml(monthLabel(key))} <span class="ds-end-dates__month-count">${items.length}</span></h3><div class="ds-table-wrap ds-live-end-table-wrap"><table class="ds-table ds-live-end-table"><colgroup><col style="width:30%"><col style="width:21%"><col style="width:19%"><col style="width:16%"><col style="width:14%"></colgroup><thead><tr><th>שם פעילות</th><th>בית ספר</th><th>רשות</th><th>מנהל פעילות</th><th>תאריך סיום</th></tr></thead><tbody>${items.map((row) => `<tr><td>${escapeHtml(row.activity_name || '—')}</td><td>${escapeHtml(row.school || '—')}</td><td>${escapeHtml(row.authority || '—')}</td><td>${escapeHtml(row.activity_manager || '—')}</td><td><bdi dir="ltr">${escapeHtml(formatDateHe(row._endDate))}</bdi></td></tr>`).join('')}</tbody></table></div></section>`).join('')
    : '<div class="ds-empty" role="status"><p class="ds-empty__msg">אין פעילויות עם תאריך סיום מהיום והלאה</p></div>';
  screen.innerHTML = `<h1 class="ds-end-dates-page-title">תאריכי סיום פעילויות</h1><section class="ds-card ds-live-end-card"><div class="ds-card__body ds-card__body--padded"><div class="ds-end-dates__head-tools"><label class="ds-end-dates__manager-filter"><span>מנהל פעילויות</span><select class="ds-input ds-input--sm" data-live-end-manager><option value="">כל מנהלי הפעילויות</option>${managers.map((name) => `<option value="${escapeHtml(name)}"${name === manager ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}</select></label></div><div class="ds-end-dates__months">${content}</div></div></section>`;
  screen.querySelector('[data-live-end-manager]')?.addEventListener('change', (event) => {
    state.endDatesManager = event.target.value || '';
    render();
  });
}

async function refresh() {
  if (!supabase || inflight) return inflight;
  inflight = supabase.from('activities').select('*').limit(10000)
    .then(({ data, error }) => {
      if (error) throw error;
      rows = Array.isArray(data) ? data : [];
      render();
    })
    .catch((error) => console.warn('[end-dates-live] read failed', error?.message || error))
    .finally(() => { inflight = null; });
  return inflight;
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (document.querySelector('#app .ds-end-dates-screen')) void refresh();
  }, 40);
}

if (typeof document !== 'undefined') {
  const style = document.createElement('style');
  style.textContent = `
    #app .ds-end-dates-screen { width:100%; max-width:min(100%,1100px); min-width:0; box-sizing:border-box; }
    #app .ds-end-dates-screen .ds-live-end-card,
    #app .ds-end-dates-screen .ds-live-end-card > .ds-card__body { width:100%; min-width:0; box-sizing:border-box; }
    #app .ds-end-dates-screen .ds-live-end-card > .ds-card__body { padding:12px !important; }
    #app .ds-end-dates-screen .ds-end-dates__head-tools { flex-wrap:wrap; }
    #app .ds-end-dates-screen .ds-end-dates__manager-filter { flex-wrap:wrap; }
    #app .ds-end-dates-screen .ds-end-dates__manager-filter select { max-width:100%; }
    #app .ds-end-dates-screen .ds-live-end-table-wrap { width:100%; min-width:0; max-width:100%; box-sizing:border-box; }
    @media (min-width:821px) {
      #app .ds-end-dates-screen .ds-live-end-table { width:100%; min-width:0; max-width:100%; table-layout:fixed; margin:0; }
      #app .ds-end-dates-screen .ds-live-end-table :is(th,td) { padding:7px 9px; white-space:normal; overflow-wrap:anywhere; text-overflow:clip; text-align:right; vertical-align:middle; }
      #app .ds-end-dates-screen .ds-live-end-table :is(th,td):last-child { text-align:center; white-space:nowrap; padding-inline:3px; }
    }
  `;
  document.head.appendChild(style);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule();
  });
  window.addEventListener('focus', schedule);
  const app = document.getElementById('app');
  if (app && typeof MutationObserver === 'function') {
    new MutationObserver((mutations) => {
      if (mutations.some((mutation) => Array.from(mutation.addedNodes).some((node) => node.nodeType === 1 && (node.matches?.('.ds-end-dates-screen') || node.querySelector?.('.ds-end-dates-screen'))))) schedule();
    }).observe(app, { childList: true, subtree: true });
  }
  setInterval(() => {
    if (document.visibilityState !== 'hidden' && document.querySelector('#app .ds-end-dates-screen')) void refresh();
  }, 60000);
  schedule();
}
