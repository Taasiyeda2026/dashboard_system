import { consumeNotificationTarget } from './notifications/target.js';
import { state } from './state.js';
import { api } from './api.js';
import { supabase, waitForSupabaseAuthSession } from './supabase-client.js';
import { escapeHtml } from './screens/shared/html.js';
import { buildAdminAttendanceTotals, adminAttendanceTotalsHtml } from './admin-attendance-totals.js';
import {
  buildDailyCanonicalDaySet,
  projectedPayrollKilometers,
  projectedPayrollPublicTransportCost
} from './attendance-travel-payroll-exclusivity.js';
import { attendanceControlHtml, attendanceControlStylesHtml, bindAttendanceControl } from './screens/attendance-control.js?v=20261226-attendance-review-status-labels-v1';
import {
  resolveAdminAttendanceDefaultMonth,
  attendanceMonthDateRange
} from './screens/attendance-control.js?v=20261226-attendance-review-status-labels-v1';

const ADMIN_ROLE = 'admin';
const LEGACY_MANAGER_TAB = 'payroll-attendance';
const MANAGER_TAB_STORAGE_KEY = 'manager_board_workspace_tab';
const PENDING_MANAGER_TAB_KEY = 'admin_management_pending_manager_tab';
const STANDALONE_ATTRIBUTE = 'data-admin-attendance-standalone';
const STYLE_ID = 'admin-attendance-standalone-style';
const HIDDEN_CLASS = 'is-admin-attendance-hidden';
const PENDING_BADGE_ATTR = 'data-admin-attendance-pending-badge';
const PENDING_BADGE_COUNT_ATTR = 'data-admin-attendance-pending-count';

let renderToken = 0;
let pendingSummaryCache = { rows: null, loadedAt: 0, total: 0 };
let pendingSummaryInFlight = null;
let pendingSummaryInvalidated = false;
let pendingSummaryTrailingRefresh = false;
let pendingSummaryRetryAfter = 0;
let syncScheduled = false;
const PENDING_SUMMARY_TTL_MS = 60 * 1000;
const PENDING_SUMMARY_RETRY_BACKOFF_MS = 5 * 1000;

function text(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

function isAdmin() {
  return text(state?.user?.role || state?.user?.display_role) === ADMIN_ROLE;
}

function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function monthMode(monthKey) {
  const current = currentMonthKey();
  if (monthKey === current) return { key: 'current', label: 'בקרה שוטפת' };
  if (monthKey < current) return { key: 'closed', label: 'בקרה ואישור' };
  return { key: 'future', label: 'חודש עתידי' };
}

function isActiveEmployee(row = {}) {
  if (row.active === false || row.is_active === false) return false;
  const value = text(row.active ?? row.is_active).toLowerCase();
  return !['false', '0', 'no', 'לא', 'inactive', 'לא פעיל'].includes(value);
}

function employeeId(row = {}) {
  return text(row.emp_id || row.employee_id || row.employeeId || row.EmployeeId || row.empNum || row.ID || row.id);
}

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .${HIDDEN_CLASS} { display: none !important; }
    [data-manager-workspace-tab="${LEGACY_MANAGER_TAB}"] { display: none !important; }
    .admin-attendance-standalone { width: min(100%, 1600px); min-width: 0; max-width: 100%; margin-inline: auto; direction: rtl; }
    .admin-attendance-standalone__top { display:flex; align-items:flex-start; justify-content:space-between; gap:18px; margin-bottom:18px; }
    .admin-attendance-standalone__title-wrap { display:flex; align-items:flex-start; gap:12px; min-width:0; }
    .admin-attendance-standalone__back { appearance:none; border:1px solid var(--color-border,#dbe3ec); background:var(--color-surface,#fff); color:var(--color-text,#172033); border-radius:10px; padding:8px 11px; cursor:pointer; font:inherit; }
    .admin-attendance-standalone__top h1 { margin:0; font-size:26px; line-height:1.2; }
    .admin-attendance-standalone__mode { display:inline-flex; margin-top:6px; border-radius:999px; padding:4px 8px; background:#eef2ff; color:#334155; font-size:11px; font-weight:700; }
    .admin-attendance-standalone__tools { display:flex; align-items:end; gap:8px; flex-wrap:wrap; }
    .admin-attendance-standalone__month { display:grid; gap:4px; font-size:12px; color:var(--color-text-secondary,#64748b); }
    .admin-attendance-standalone__month input { min-height:38px; border:1px solid var(--color-border,#dbe3ec); border-radius:10px; padding:6px 10px; background:var(--color-surface,#fff); color:var(--color-text,#172033); font:inherit; }
    .admin-attendance-standalone__refresh { min-height:38px; border:1px solid var(--color-border,#dbe3ec); border-radius:10px; padding:7px 13px; background:var(--color-surface,#fff); color:var(--color-text,#172033); cursor:pointer; font:inherit; }
    .admin-attendance-standalone__control { min-height:38px; border:1px solid var(--color-primary,#2563eb); border-radius:10px; padding:7px 13px; background:var(--color-primary,#2563eb); color:#fff; cursor:pointer; font:inherit; font-weight:700; }
    .admin-attendance-standalone__overview-tools { display:contents; }
    .admin-attendance-standalone.is-control-mode .admin-attendance-standalone__overview-tools { display:none; }
    .admin-attendance-standalone.is-control-mode [data-admin-attendance-body] { display:none; }
    .admin-attendance-standalone__control-host { margin-top:8px; }
    .admin-attendance-standalone:not(.is-control-mode) .admin-attendance-standalone__control-host { display:none; }
    .admin-attendance-standalone__summary-row { display:flex; align-items:stretch; gap:8px; margin-bottom:12px; }
    .admin-attendance-standalone__summary { display:grid; grid-template-columns:repeat(auto-fit,minmax(125px,1fr)); gap:8px; flex:1; margin:0; }
    .admin-attendance-standalone__summary article { border:1px solid var(--color-border,#dbe3ec); border-radius:10px; padding:8px 12px; background:var(--color-surface,#fff); }
    .admin-attendance-standalone__summary span { display:block; color:var(--color-text-secondary,#64748b); font-size:11px; margin-bottom:2px; }
    .admin-attendance-standalone__summary strong { font-size:18px; line-height:1.1; }
    .admin-attendance-editor-host {
      position:fixed; inset:0; z-index:10020; overflow:auto;
      padding:24px; box-sizing:border-box; background:rgba(15,23,42,.48);
    }
    .admin-attendance-editor-host .attendance-control {
      display:block; max-width:1200px; margin:12px auto;
      background:#fff; box-shadow:0 12px 45px rgba(15,23,42,.25);
    }
    @media(max-width:640px) {
      .admin-attendance-editor-host { padding:6px; }
      .admin-attendance-editor-host .attendance-control { margin:0 auto; }
    }
    .admin-attendance-totals { margin-bottom:18px; }
    .admin-attendance-totals h2 { margin:0 0 8px; font-size:15px; }
    .admin-attendance-totals__warning { display:inline-block; margin:8px 0 0; padding:5px 9px; border:1px solid #f3cd91; border-radius:7px; background:#fff8e9; color:#8c4318; font-size:12px; font-weight:600; }
    .admin-attendance-totals__warning strong { font-weight:800; }
    .admin-attendance-totals__review-trigger { appearance:none; font:inherit; cursor:pointer; text-align:right; }
    .admin-attendance-totals__review-trigger:hover { border-color:#ca8b42; }
    .admin-attendance-totals__review-list { margin-top:10px; overflow-x:auto; border:1px solid #dbe3ec; border-radius:10px; background:#fff; }
    .admin-attendance-totals__review-list[hidden] { display:none; }
    .admin-attendance-totals__review-table { border-collapse:collapse; width:100%; min-width:550px; font-size:12px; }
    .admin-attendance-totals__review-table th,.admin-attendance-totals__review-table td { padding:8px; border-bottom:1px solid #edf1f5; text-align:right; }
    .admin-attendance-totals__review-table th { background:#f1f5f9; }
    .admin-attendance-totals__review-table button { padding:5px 10px; border:1px solid #93c5fd; border-radius:7px; color:#075985; background:#f0f9ff; cursor:pointer; font:inherit; white-space:nowrap; }

    .admin-attendance-totals__empty { margin:0; color:var(--color-text-secondary,#64748b); font-size:13px; }
    .admin-attendance-standalone__batch { min-width:max-content; white-space:nowrap; flex:0 0 auto; border:1px solid var(--color-primary,#2563eb); border-radius:10px; padding:8px 14px; background:var(--color-primary,#2563eb); color:#fff; cursor:pointer; font:inherit; font-weight:700; }
    .admin-attendance-standalone__batch:disabled { opacity:.45; cursor:not-allowed; }
    .admin-attendance-team { border:1px solid var(--color-border,#dbe3ec); border-radius:16px; background:var(--color-surface,#fff); margin-bottom:14px; overflow:hidden; min-width:0; max-width:100%; }
    .admin-attendance-team__head { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:14px 16px; border-bottom:1px solid var(--color-border,#e5e7eb); background:var(--color-surface-muted,#f8fafc); }
    .admin-attendance-team__head h2 { margin:0; font-size:16px; }
    .admin-attendance-team__head span { color:var(--color-text-secondary,#64748b); font-size:12px; }
    .admin-attendance-table-wrap { overflow-x:auto; overflow-y:visible; width:100%; max-width:100%; }
    .admin-attendance-table { width:100%; border-collapse:collapse; table-layout:auto; min-width:920px; }
    .admin-attendance-table th,.admin-attendance-table td { text-align:right; padding:8px 10px; border-bottom:1px solid var(--color-border,#e2e8f0); border-inline-end:1px solid #dce5ef; vertical-align:middle; font-size:13px; line-height:1.35; }
    .admin-attendance-table th:last-child,.admin-attendance-table td:last-child { border-inline-end:0; }
    .admin-attendance-table tbody tr:hover { background:#f8fbff; }
    .admin-attendance-table th { color:var(--color-text-secondary,#64748b); font-size:12px; font-weight:700; background:#f8fafc; white-space:nowrap; }
    .admin-attendance-table td:nth-child(n+2):nth-child(-n+7) { width:1%; white-space:nowrap; }
    .admin-attendance-table tr:last-child td { border-bottom:0; }
    .admin-attendance-person strong { display:block; font-size:13px; }
    .admin-attendance-person small { display:block; margin-top:2px; color:var(--color-text-secondary,#64748b); font-size:11px; }
    .admin-attendance-status { display:inline; padding:0; border-radius:0; background:transparent; color:#475569; font-size:11px; font-weight:700; white-space:nowrap; }
    .admin-attendance-status.is-ok { background:transparent; color:#166534; }
    .admin-attendance-status.is-pending { background:transparent; color:#9a3412; }
    .admin-attendance-approval-check { appearance:none; border:0; padding:2px 5px; background:transparent; color:#166534; cursor:pointer; font:inherit; font-size:17px; font-weight:800; line-height:1; }
    .admin-attendance-approval-popover { position:fixed; z-index:10020; width:min(260px,calc(100vw - 16px)); padding:10px 12px; border:1px solid var(--color-border,#dbe3ec); border-radius:10px; background:var(--color-surface,#fff); box-shadow:0 8px 24px rgba(15,23,42,.14); color:var(--color-text,#172033); direction:rtl; }
    .admin-attendance-approval-popover strong { display:block; margin-bottom:6px; font-size:13px; }
    .admin-attendance-approval-popover dl { display:grid; grid-template-columns:auto 1fr; gap:4px 8px; margin:0; font-size:12px; }
    .admin-attendance-approval-popover dt { color:var(--color-text-secondary,#64748b); }
    .admin-attendance-approval-popover dd { margin:0; }
    .admin-attendance-actions { display:flex; align-items:center; gap:4px; flex-wrap:wrap; justify-content:flex-start; min-width:0; max-width:100%; }
    .admin-attendance-actions button { border:1px solid var(--color-border,#dbe3ec); border-radius:8px; padding:6px 9px; background:var(--color-surface,#fff); color:var(--color-text,#172033); cursor:pointer; font:inherit; font-size:11px; white-space:nowrap; }
    .admin-attendance-actions .admin-attendance-icon-action { width:30px; height:30px; padding:0; display:inline-flex; align-items:center; justify-content:center; flex:0 0 30px; }
    .admin-attendance-icon-action svg { width:18px; height:18px; display:block; fill:none; stroke:currentColor; stroke-width:1.9; stroke-linecap:round; stroke-linejoin:round; pointer-events:none; }
    .admin-attendance-actions button.is-primary { background:var(--color-primary,#2563eb); border-color:var(--color-primary,#2563eb); color:#fff; }
    .admin-attendance-actions button:disabled { opacity:.55; cursor:wait; }
    .admin-attendance-preview-row > td { padding:0 10px 12px; background:#f8fafc; }
    .admin-attendance-preview { border:1px solid #cbd5e1; border-radius:12px; padding:12px; background:#fff; }
    .admin-attendance-preview__head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; margin-bottom:10px; }
    .admin-attendance-preview__head strong { display:block; font-size:14px; }
    .admin-attendance-preview__head small { display:block; margin-top:3px; color:var(--color-text-secondary,#64748b); font-size:11px; }
    .admin-attendance-preview__summary { display:grid; grid-template-columns:repeat(6,minmax(105px,1fr)); gap:6px; margin-bottom:10px; }
    .admin-attendance-preview__summary article { padding:7px 9px; border:1px solid #e2e8f0; border-radius:9px; background:#f8fafc; }
    .admin-attendance-preview__summary span { display:block; color:#64748b; font-size:10px; }
    .admin-attendance-preview__summary strong { display:block; margin-top:2px; font-size:13px; }
    .admin-attendance-table th:nth-child(n+4):nth-child(-n+6),
    .admin-attendance-table td:nth-child(n+4):nth-child(-n+6) { text-align:center; }
    .admin-attendance-table th:nth-child(2),.admin-attendance-table td:nth-child(2) { text-align:center; }
    .admin-attendance-table td:nth-child(7) { overflow-wrap:normal; }
    .admin-attendance-table td:last-child { min-width:0; width:1%; white-space:nowrap; }
    .admin-attendance-table .admin-attendance-actions { justify-content:flex-start; flex-wrap:nowrap; }
    .admin-attendance-actions > button:not(.admin-attendance-icon-action) {
      white-space:nowrap; flex:0 0 auto; line-height:1.25;
    }
    @media (max-width:760px) {
      .admin-attendance-table { min-width:920px; }
    }
    .admin-attendance-preview__table-wrap { overflow:auto; border:1px solid #e2e8f0; border-radius:9px; }
    .admin-attendance-preview__table { width:100%; min-width:940px; border-collapse:collapse; table-layout:auto; }
    .admin-attendance-preview__table th,.admin-attendance-preview__table td { padding:7px 9px; border-bottom:1px solid #edf1f5; border-inline-end:1px solid #e5ebf3; text-align:right; vertical-align:middle; font-size:12px; line-height:1.35; }
    .admin-attendance-preview__table th:last-child,.admin-attendance-preview__table td:last-child { border-inline-end:0; }
    .admin-attendance-preview__table th:nth-child(-n+4),.admin-attendance-preview__table td:nth-child(-n+4) { width:1%; white-space:nowrap; }
    .admin-attendance-preview__table th { position:sticky; top:0; background:#f8fafc; color:#475569; white-space:nowrap; }
    .admin-attendance-preview__table tr:last-child td { border-bottom:0; }
    .admin-attendance-preview__muted { color:#64748b; }
    .admin-attendance-preview__empty { padding:14px; color:#64748b; text-align:center; font-size:12px; }
    .admin-attendance-message { margin:0 0 12px; padding:10px 12px; border-radius:10px; background:#ecfdf3; color:#166534; font-size:12px; }
    .admin-attendance-message.is-error { background:#fef2f2; color:#b91c1c; }
    .admin-attendance-loading,.admin-attendance-empty { border:1px solid var(--color-border,#dbe3ec); border-radius:14px; background:var(--color-surface,#fff); padding:28px; text-align:center; color:var(--color-text-secondary,#64748b); }
    .admin-management-tile[${PENDING_BADGE_ATTR}] .admin-management-tile__content small[data-admin-attendance-pending-label] { display:inline-flex; align-items:center; gap:6px; margin-top:2px; color:#9a3412; font-weight:700; }
    .admin-management-tile[${PENDING_BADGE_ATTR}] .admin-management-tile__pending-count { display:inline; min-width:0; height:auto; padding:0; border-radius:0; background:transparent; color:#9a3412; font-size:12px; font-weight:800; }
    @media (max-width:900px) { .admin-attendance-standalone__summary-row { flex-direction:column; } .admin-attendance-standalone__summary { grid-template-columns:repeat(2,minmax(0,1fr)); } .admin-attendance-standalone__top { flex-direction:column; } .admin-attendance-preview__summary { grid-template-columns:repeat(3,minmax(0,1fr)); } }
    @media (max-width:620px) { .admin-attendance-standalone__summary { grid-template-columns:1fr 1fr; gap:8px; } .admin-attendance-standalone__top h1 { font-size:22px; } }
  `;
  document.head.append(style);
}

async function requestAdminPendingSummary() {
  const previousCache = pendingSummaryCache.rows ? pendingSummaryCache : null;
  try {
    const rows = typeof api.adminPendingAttendanceByMonth === 'function'
      ? await api.adminPendingAttendanceByMonth()
      : [];
    const normalized = (Array.isArray(rows) ? rows : []).map((row) => ({
      month_key: text(row.month_key || row.monthKey),
      pending_count: Math.max(0, Number(row.pending_count ?? row.pendingCount) || 0)
    })).filter((row) => row.month_key && row.pending_count > 0);
    const total = normalized.reduce((sum, row) => sum + row.pending_count, 0);
    pendingSummaryCache = { rows: normalized, total, loadedAt: Date.now() };
    pendingSummaryRetryAfter = 0;
    return pendingSummaryCache;
  } catch {
    pendingSummaryRetryAfter = Date.now() + PENDING_SUMMARY_RETRY_BACKOFF_MS;
    return previousCache || { rows: [], total: 0, loadedAt: 0 };
  }
}

export async function loadAdminPendingSummary(force = false) {
  if (!isAdmin()) return { rows: [], total: 0 };
  if (!force && pendingSummaryCache.rows && Date.now() - pendingSummaryCache.loadedAt < PENDING_SUMMARY_TTL_MS) {
    return pendingSummaryCache;
  }
  if (pendingSummaryInFlight) {
    if (force && !pendingSummaryTrailingRefresh) pendingSummaryInvalidated = true;
    return pendingSummaryInFlight;
  }
  if (!force && !pendingSummaryCache.rows && Date.now() < pendingSummaryRetryAfter) {
    return { rows: [], total: 0, loadedAt: 0 };
  }

  pendingSummaryInvalidated = false;
  pendingSummaryTrailingRefresh = false;
  pendingSummaryInFlight = (async () => {
    let summary = await requestAdminPendingSummary();
    if (pendingSummaryInvalidated) {
      pendingSummaryInvalidated = false;
      pendingSummaryTrailingRefresh = true;
      summary = await requestAdminPendingSummary();
    }
    return summary;
  })().finally(() => {
    pendingSummaryInFlight = null;
    pendingSummaryInvalidated = false;
    pendingSummaryTrailingRefresh = false;
  });
  return pendingSummaryInFlight;
}

export function applyAdminHubPendingBadge(total = 0) {
  const normalizedTotal = Math.max(0, Number(total) || 0);
  document.querySelectorAll('[data-admin-attendance-open]').forEach((button) => {
    const content = button.querySelector('.admin-management-tile__content');
    if (!content) return;
    let label = content.querySelector('[data-admin-attendance-pending-label]');
    if (normalizedTotal > 0) {
      const totalText = String(normalizedTotal);
      if (button.getAttribute(PENDING_BADGE_ATTR) !== 'true') {
        button.setAttribute(PENDING_BADGE_ATTR, 'true');
      }
      if (!label) {
        label = document.createElement('small');
        label.setAttribute('data-admin-attendance-pending-label', 'true');
        const count = document.createElement('span');
        count.className = 'admin-management-tile__pending-count';
        count.setAttribute(PENDING_BADGE_COUNT_ATTR, 'true');
        count.textContent = totalText;
        label.append(count, document.createTextNode(' דוחות חודשיים ממתינים לאישור'));
        content.append(label);
        return;
      }
      let count = label.querySelector(`[${PENDING_BADGE_COUNT_ATTR}]`);
      if (!count) {
        count = label.querySelector('.admin-management-tile__pending-count');
        if (count) count.setAttribute(PENDING_BADGE_COUNT_ATTR, 'true');
      }
      const suffix = count?.nextSibling;
      const hasExpectedStructure = count
        && label.childNodes.length === 2
        && suffix?.nodeType === Node.TEXT_NODE
        && suffix.textContent === ' דוחות חודשיים ממתינים לאישור';
      if (!hasExpectedStructure) {
        const replacementCount = document.createElement('span');
        replacementCount.className = 'admin-management-tile__pending-count';
        replacementCount.setAttribute(PENDING_BADGE_COUNT_ATTR, 'true');
        replacementCount.textContent = totalText;
        label.replaceChildren(replacementCount, document.createTextNode(' דוחות חודשיים ממתינים לאישור'));
      } else if (count.textContent !== totalText) {
        count.textContent = totalText;
      }
    } else {
      if (button.hasAttribute(PENDING_BADGE_ATTR)) button.removeAttribute(PENDING_BADGE_ATTR);
      if (label) label.remove();
    }
  });
}

function patchAdminHubTile() {
  if (!isAdmin()) return;
  const legacyTiles = document.querySelectorAll(`[data-admin-hub-manager-tab="${LEGACY_MANAGER_TAB}"]`);
  const existingTiles = document.querySelectorAll('[data-admin-attendance-open]');
  if (!legacyTiles.length && !existingTiles.length) return;
  legacyTiles.forEach((button) => {
    button.removeAttribute('data-admin-hub-manager-tab');
    button.removeAttribute('data-manager-board-open');
    button.setAttribute('data-admin-attendance-open', 'true');
  });
  try { sessionStorage.removeItem(PENDING_MANAGER_TAB_KEY); } catch { /* ignore */ }
  if (!document.querySelector('[data-admin-attendance-open]')) return;
  void loadAdminPendingSummary().then((summary) => applyAdminHubPendingBadge(summary.total || 0));
}

function separateFromManagerBoard() {
  document.querySelectorAll(`[data-manager-workspace-tab="${LEGACY_MANAGER_TAB}"]`).forEach((button) => button.remove());
  if (!isAdmin()) return;
  let stored = '';
  try { stored = text(localStorage.getItem(MANAGER_TAB_STORAGE_KEY)); } catch { /* ignore */ }
  if (stored !== LEGACY_MANAGER_TAB) return;
  try { localStorage.setItem(MANAGER_TAB_STORAGE_KEY, 'management'); } catch { /* ignore */ }
  const managementButton = document.querySelector('[data-manager-board-root] [data-manager-workspace-tab="management"]');
  if (managementButton && !managementButton.classList.contains('is-active')) managementButton.click();
}

async function ensureAuth() {
  await waitForSupabaseAuthSession({ timeoutMs: 7000 }).catch(() => null);
}

async function loadEmployees(monthKey) {
  if (!supabase) throw new Error('חיבור הנתונים אינו זמין.');
  const month = text(monthKey);
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('חודש נוכחות אינו תקין.');
  await ensureAuth();
  const { data, error } = await supabase.rpc('get_payroll_attendance_team_roster_for_month', {
    p_month_key: month
  });
  if (error) throw new Error(error.message || 'טעינת העובדים נכשלה.');
  const byId = new Map();
  for (const row of Array.isArray(data) ? data : []) {
    const normalized = {
      emp_id: text(row.employee_id),
      full_name: text(row.employee_name),
      employment_type: text(row.employment_type),
      direct_manager: text(row.team),
      active: 'yes'
    };
    const id = employeeId(normalized);
    if (!id || byId.has(id)) continue;
    byId.set(id, normalized);
  }
  return [...byId.values()].sort((a, b) => {
    const managerCmp = text(a.direct_manager).localeCompare(text(b.direct_manager), 'he');
    if (managerCmp) return managerCmp;
    return text(a.full_name).localeCompare(text(b.full_name), 'he') || employeeId(a).localeCompare(employeeId(b), 'he');
  });
}

function workflowStatus(row = {}, finalApproval = null, monthKey = '', priorDispatch = null) {
  const raw = text(row.workflow_status || row.status || 'not_submitted');
  const submission = text(row.attendance_submission_status);
  const payrollStatus = text(finalApproval?.status);
  if (payrollStatus === 'approved_for_payroll') return { raw: 'sent_to_payroll', label: 'הועבר לשכר', cls: 'is-ok' };
  if (payrollStatus === 'admin_approved') return { raw: 'admin_approved', label: 'מוכן לשכר', cls: 'is-ok' };
  if (submission === 'reopened') {
    return priorDispatch
      ? { raw: 'correction_required', label: 'דורש תיקון', cls: 'is-pending' }
      : { raw: 'reopened', label: 'נפתח לעדכון', cls: 'is-pending' };
  }
  if (raw === 'manager_approved') return { raw, label: 'ממתין לאדמין', cls: 'is-pending' };
  if (raw === 'submitted') return { raw, label: 'ממתין למנהל', cls: 'is-pending' };
  if (monthMode(monthKey).key === 'closed') return { raw: 'not_submitted', label: 'ממתין לעובד', cls: 'is-pending' };
  return { raw: 'not_submitted', label: 'פתוח', cls: '' };
}

export function approvalCell(kind, name, at) {
  const who = text(name);
  const when = at ? new Date(at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '';
  if (!who && !when) return '';
  const label = kind === 'employee' ? 'אישור עובד' : kind === 'manager' ? 'אישור מנהל' : 'אישור אדמין';
  return `<button type="button" class="admin-attendance-approval-check" data-admin-attendance-approval-check data-approval-kind="${escapeHtml(label)}" data-approval-name="${escapeHtml(who)}" data-approval-at="${escapeHtml(at || '')}" aria-label="${escapeHtml(`${label}: ${who || 'אושר'}${when ? `, ${when}` : ''}`)}">✓</button>`;
}

function groupEmployees(employees) {
  const groups = new Map();
  for (const employee of employees) {
    const manager = text(employee.direct_manager) || 'ללא מנהל משויך';
    if (!groups.has(manager)) groups.set(manager, []);
    groups.get(manager).push(employee);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, 'he'));
}

function actionIcon(kind) {
  if (kind === 'edit') return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 4 4M4 20l4.5-1 10-10a2.12 2.12 0 0 0-3-3l-10 10L4 20Z"/></svg>';
  if (kind === 'approve') return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m8 12 2.6 2.6L16.5 9"/></svg>';
  if (kind === 'payroll') return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 20h14"/></svg>';
  if (kind === 'view') return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.6"/></svg>';
  if (kind === 'pdf') return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 2.5h8l4 4V21H6Z"/><path d="M14 2.5v4h4"/><path d="M9 12h6M9 16h6"/></svg>';
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M9 10V7a4 4 0 0 1 7.6-1.7"/><path d="M12 14v2"/></svg>';
}

function iconActionButton({ label, icon, attr, empId, primary = false, expanded = false }) {
  return `<button type="button" class="admin-attendance-icon-action${primary ? ' is-primary' : ''}" ${attr}="${escapeHtml(empId)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"${expanded ? ' aria-expanded="false"' : ''}>${actionIcon(icon)}</button>`;
}

function actionButtons(empId, workflowRow, finalApproval, monthKey, priorDispatch) {
  const status = workflowStatus(workflowRow, finalApproval, monthKey, priorDispatch);
  const submissionStatus = text(workflowRow.attendance_submission_status || 'open');
  const submitButton = state?.user?.role === 'admin' && monthKey <= currentMonthKey() && !finalApproval
    && ['not_submitted', 'reopened', 'correction_required'].includes(status.raw)
    && ['open', 'reopened'].includes(submissionStatus)
    ? '<button type="button" class="is-primary" data-admin-attendance-submit-on-behalf="' + escapeHtml(empId) + '">הגשת דוח בשם העובד</button>'
    : '';
  const canApprove = monthMode(monthKey).key === 'closed';
  const finalButton = canApprove && status.raw === 'manager_approved' && !finalApproval
    ? iconActionButton({ label: 'אישור סופי', icon: 'approve', attr: 'data-admin-attendance-final', empId, primary: true })
    : '';
  const holdActive = workflowRow?.payroll_hold === true || workflowRow?.payrollHold === true;
  const sendButton = canApprove && text(finalApproval?.status) === 'admin_approved' && !holdActive
    ? iconActionButton({ label: 'העבר לשכר', icon: 'payroll', attr: 'data-admin-attendance-send-payroll', empId, primary: true })
    : '';
  const managerPdfUrl = text(workflowRow.manager_pdf_sharepoint_url);
  const finalPdfPath = text(finalApproval?.pdf_path);
  const recordsButton = ['manager_approved', 'admin_approved', 'sent_to_payroll'].includes(status.raw)
    ? iconActionButton({ label: 'צפייה ברשומות שאושרו', icon: 'view', attr: 'data-admin-attendance-records', empId, expanded: true })
    : '';
  const pdfButton = managerPdfUrl || finalPdfPath
    ? iconActionButton({ label: 'פתיחת PDF', icon: 'pdf', attr: 'data-admin-attendance-pdf', empId })
    : (status.raw === 'manager_approved'
      ? iconActionButton({ label: 'הפקת PDF חסר', icon: 'pdf', attr: 'data-admin-attendance-repair-pdf', empId })
      : '');
  const editButton = iconActionButton({ label: 'עריכת דיווחי העובד', icon: 'edit', attr: 'data-admin-attendance-edit', empId });
  const releaseButton = canApprove && ['manager_approved', 'admin_approved'].includes(status.raw)
    ? iconActionButton({ label: 'שחרור נעילה', icon: 'unlock', attr: 'data-admin-attendance-release', empId })
    : '';
  const holdButton = canApprove && ['manager_approved', 'admin_approved'].includes(status.raw)
    ? iconActionButton({
      label: holdActive ? 'שחרור השהיית שכר' : 'השהיית העברה לשכר',
      icon: 'unlock',
      attr: holdActive ? 'data-admin-attendance-clear-hold' : 'data-admin-attendance-hold',
      empId
    })
    : '';
  const holdNote = holdActive
    ? '<span class="admin-attendance-hold-note">מושהה לשכר — רעננו דוח ואז שחררו השהיה</span>'
    : '';
  return `<div class="admin-attendance-actions">${editButton}${submitButton}${finalButton}${sendButton}${holdButton}${recordsButton}${pdfButton}${releaseButton}${holdNote}</div>`;
}

function approvedNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function approvedUsesPublicTransport(row = {}) {
  return row.publicTransport === true || row.publicTransport === 'true' || row.publicTransport === 1;
}

function approvedRowsChronological(rows = []) {
  return (Array.isArray(rows) ? rows : [])
    .map((row, index) => ({ row: row || {}, index }))
    .sort((left, right) => {
      const dateCompare = text(left.row.date).localeCompare(text(right.row.date));
      if (dateCompare) return dateCompare;
      const leftTime = text(left.row.startTime) || '99:99';
      const rightTime = text(right.row.startTime) || '99:99';
      return leftTime.localeCompare(rightTime) || left.index - right.index;
    })
    .map(({ row }) => row);
}

function approvedDate(value) {
  const raw = text(value);
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : (raw || '—');
}

function approvedMoney(value) {
  return `₪${approvedNumber(value).toFixed(2)}`;
}

export function approvedSnapshotPreviewHtml(result = {}, employee = {}, monthKey = '') {
  const snapshot = result?.approved_snapshot && typeof result.approved_snapshot === 'object'
    ? result.approved_snapshot
    : {};
  const rows = approvedRowsChronological(snapshot.rows);
  const snapshotEmployeeId = text(snapshot.employeeId || result.employee_id || employeeId(employee));
  const dailyCanonicalDays = buildDailyCanonicalDaySet(rows.map((row) => ({
    employeeId: text(row.employeeId || snapshotEmployeeId),
    attendanceDate: row.date,
    generationKind: row.generationKind
  })));
  const totalHours = rows.reduce((sum, row) => sum + approvedNumber(row.workHours), 0);
  const totalKm = rows.reduce((sum, row) => {
    const isMixedDaily = text(row.generationKind) === 'daily_travel_cancellation';
    if (!isMixedDaily && approvedUsesPublicTransport(row)) return sum;
    return sum + projectedPayrollKilometers({
      employeeId: text(row.employeeId || snapshotEmployeeId),
      attendanceDate: row.date,
      generationKind: row.generationKind,
      kilometers: row.kilometers
    }, { dailyCanonicalDays, preserveHistoricalSnapshot: true });
  }, 0);
  const totalExpenses = rows.reduce((sum, row) => sum + approvedNumber(row.expenses), 0);
  const publicTransportCost = rows.reduce((sum, row) => {
    return sum + projectedPayrollPublicTransportCost({
      employeeId: text(row.employeeId || snapshotEmployeeId),
      attendanceDate: row.date,
      generationKind: row.generationKind,
      publicTransport: approvedUsesPublicTransport(row),
      publicTransportCost: row.publicTransportCost
    }, { dailyCanonicalDays, preserveHistoricalSnapshot: true });
  }, 0);
  const totalReimbursements = totalExpenses + publicTransportCost;
  const employeeName = text(snapshot.employeeName || employee.full_name) || snapshotEmployeeId;
  const managerName = text(snapshot.managerApprovalName || result.manager_approved_by_name) || 'לא צוין';
  const approvedAtRaw = text(snapshot.managerApprovalAt || result.manager_approved_at);
  const approvedAt = approvedAtRaw ? new Date(approvedAtRaw) : null;
  const approvedAtText = approvedAt && !Number.isNaN(approvedAt.getTime())
    ? approvedAt.toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })
    : approvedAtRaw;
  const detailRows = rows.map((row, index) => {
    const publicTransport = approvedUsesPublicTransport(row);
    const isMixedDaily = text(row.generationKind) === 'daily_travel_cancellation';
    const projectionRow = {
      employeeId: text(row.employeeId || snapshotEmployeeId),
      attendanceDate: row.date,
      generationKind: row.generationKind,
      kilometers: row.kilometers,
      publicTransport,
      publicTransportCost: row.publicTransportCost
    };
    const kmValue = isMixedDaily || !publicTransport
      ? projectedPayrollKilometers(projectionRow, { dailyCanonicalDays, preserveHistoricalSnapshot: true })
      : 0;
    const ptValue = projectedPayrollPublicTransportCost(projectionRow, { dailyCanonicalDays, preserveHistoricalSnapshot: true });
    const travel = [
      kmValue ? `${kmValue.toFixed(1)} ק״מ` : '',
      ptValue > 0 || (publicTransport && (isMixedDaily || approvedDate(row.date) < '2026-11-01')) ? `תחבורה ציבורית · ${approvedMoney(ptValue)}` : ''
    ].filter(Boolean).join(' · ') || '—';
    const frame = [
      text(row.program),
      text(row.school),
      text(row.authority),
      text(row.meetingNo) ? `מפגש ${text(row.meetingNo)}` : ''
    ].filter(Boolean).join(' · ') || '—';
    const timeRange = text(row.startTime) || text(row.endTime)
      ? `${text(row.startTime) || '—'}–${text(row.endTime) || '—'}`
      : '—';
    const expenseText = approvedNumber(row.expenses)
      ? `${approvedMoney(row.expenses)}${text(row.expenseDetails) ? `<br><span class="admin-attendance-preview__muted">${escapeHtml(text(row.expenseDetails))}</span>` : ''}`
      : (text(row.expenseDetails) ? escapeHtml(text(row.expenseDetails)) : '—');
    return `<tr>
      <td>${index + 1}</td>
      <td>${escapeHtml(approvedDate(row.date))}</td>
      <td>${escapeHtml(text(row.activityType) || '—')}</td>
      <td>${escapeHtml(timeRange)}<br><span class="admin-attendance-preview__muted">${approvedNumber(row.workHours).toFixed(2)} שעות</span></td>
      <td>${escapeHtml(frame)}</td>
      <td>${escapeHtml(travel)}</td>
      <td>${expenseText}</td>
      <td>${escapeHtml(text(row.notes) || '—')}</td>
      <td>${escapeHtml(text(row.attachmentsNames) || '—')}</td>
    </tr>`;
  }).join('');
  return `<div class="admin-attendance-preview" data-admin-attendance-approved-preview>
    <div class="admin-attendance-preview__head"><div><strong>הרשומות שאושרו למנהל — ${escapeHtml(employeeName)}</strong><small>חודש ${escapeHtml(text(snapshot.monthKey || monthKey))} · אושר על ידי ${escapeHtml(managerName)}${approvedAtText ? ` · ${escapeHtml(approvedAtText)}` : ''}</small></div><span class="admin-attendance-status is-ok">דוח חתום ומאושר</span></div>
    <div class="admin-attendance-preview__summary">
      <article><span>רשומות</span><strong>${rows.length}</strong></article>
      <article><span>שעות מאושרות</span><strong>${totalHours.toFixed(2)}</strong></article>
      <article><span>קילומטרים</span><strong>${totalKm.toFixed(1)}</strong></article>
      <article><span>תחבורה ציבורית (₪)</span><strong>${approvedMoney(publicTransportCost)}</strong></article>
      <article><span>הוצאות אחרות</span><strong>${approvedMoney(totalExpenses)}</strong></article>
      <article><span>סה״כ החזרים</span><strong>${approvedMoney(totalReimbursements)}</strong></article>
    </div>
    <div class="admin-attendance-preview__table-wrap"><table class="admin-attendance-preview__table">
      <thead><tr><th>#</th><th>תאריך</th><th>פעילות</th><th>שעות</th><th>תוכנית / מוסד / רשות</th><th>נסיעה</th><th>הוצאות ופירוט</th><th>הערות</th><th>אסמכתאות</th></tr></thead>
      <tbody>${detailRows || '<tr><td colspan="9" class="admin-attendance-preview__empty">לא נמצאו רשומות בדוח המאושר.</td></tr>'}</tbody>
    </table></div>
  </div>`;
}

function summaryHtml(employees, workflowByEmployee, finalByEmployee, dispatchByEmployee, monthKey) {
  if (monthMode(monthKey).key === 'current') {
    let open = 0;
    let reopened = 0;
    for (const employee of employees) {
      const workflow = workflowByEmployee.get(employeeId(employee)) || {};
      if (text(workflow.attendance_submission_status) === 'reopened') reopened += 1;
      else if (!workflow.submitted_at) open += 1;
    }
    return `<div class="admin-attendance-standalone__summary-row"><div class="admin-attendance-standalone__summary">
      <article><span>עובדים פעילים</span><strong>${employees.length}</strong></article>
      <article><span>פתוח לדיווח</span><strong>${open}</strong></article>
      <article><span>נפתח לעדכון</span><strong>${reopened}</strong></article>
    </div></div>`;
  }
  const counts = { not_submitted: 0, submitted: 0, manager_approved: 0, admin_approved: 0, sent_to_payroll: 0, correction_required: 0 };
  for (const employee of employees) {
    const id = employeeId(employee);
    const workflow = workflowByEmployee.get(id) || {};
    const status = workflowStatus(workflow, finalByEmployee.get(id) || null, monthKey, dispatchByEmployee.get(id) || null);
    if (Object.hasOwn(counts, status.raw)) counts[status.raw] += 1;
  }
  return `<div class="admin-attendance-standalone__summary-row"><div class="admin-attendance-standalone__summary">
    <article><span>ממתינים לעובד</span><strong>${counts.not_submitted}</strong></article>
    <article><span>ממתינים למנהל</span><strong>${counts.submitted}</strong></article>
    <article><span>ממתינים לאדמין</span><strong>${counts.manager_approved}</strong></article>
    <article><span>מוכנים לשכר</span><strong>${counts.admin_approved}</strong></article>
    <article><span>הועברו לשכר</span><strong>${counts.sent_to_payroll}</strong></article>
  </div><button type="button" class="admin-attendance-standalone__batch" data-admin-attendance-send-all${counts.admin_approved ? '' : ' disabled'}>העבר את כלל המוכנים לשכר</button></div>`;
}

function employeeMainRowHtml(employee, workflowByEmployee, finalByEmployee, dispatchByEmployee, monthKey) {
  const id = employeeId(employee);
  const workflow = workflowByEmployee.get(id) || {};
  const finalApproval = finalByEmployee.get(id) || null;
  const priorDispatch = dispatchByEmployee.get(id) || null;
  const status = workflowStatus(workflow, finalApproval, monthKey, priorDispatch);
  return `<tr data-admin-attendance-row="${escapeHtml(id)}">
    <td class="admin-attendance-person"><strong>${escapeHtml(text(employee.full_name) || id)}</strong></td>
    <td class="admin-attendance-employee-id">${escapeHtml(id)}</td>
    <td class="admin-attendance-employment">${escapeHtml(text(employee.employment_type) || '—')}</td>
    <td>${approvalCell('employee', workflow.submitted_by_name, workflow.submitted_at)}</td>
    <td>${approvalCell('manager', workflow.manager_approved_by_name, workflow.manager_approved_at)}</td>
    <td>${approvalCell('admin', finalApproval?.approved_by_name, finalApproval?.approved_at)}</td>
    <td><span class="admin-attendance-status ${status.cls}">${escapeHtml(status.label)}</span></td>
    <td>${actionButtons(id, workflow, finalApproval, monthKey, priorDispatch)}</td>
  </tr>`;
}

function groupsHtml(employees, workflowByEmployee, finalByEmployee, dispatchByEmployee, monthKey) {
  return groupEmployees(employees).map(([manager, rows]) => {
    const body = rows.map((employee) => {
      const id = employeeId(employee);
      const workflow = workflowByEmployee.get(id) || {};
      const finalApproval = finalByEmployee.get(id) || null;
      const priorDispatch = dispatchByEmployee.get(id) || null;
      const status = workflowStatus(workflow, finalApproval, monthKey, priorDispatch);
      const mainRow = employeeMainRowHtml(employee, workflowByEmployee, finalByEmployee, dispatchByEmployee, monthKey);
      const previewRow = ['manager_approved', 'admin_approved', 'sent_to_payroll'].includes(status.raw)
        ? `<tr class="admin-attendance-preview-row" data-admin-attendance-preview-row="${escapeHtml(id)}" hidden><td colspan="8"><div class="admin-attendance-preview__empty">טוען את הרשומות שאושרו…</div></td></tr>`
        : '';
      return `${mainRow}${previewRow}`;
    }).join('');
    return `<section class="admin-attendance-team">
      <header class="admin-attendance-team__head"><h2>${escapeHtml(manager)}</h2><span>${rows.length} עובדים · ${escapeHtml(monthKey)}</span></header>
      <div class="admin-attendance-table-wrap"><table class="admin-attendance-table">
        <thead><tr><th>שם העובד</th><th>מספר עובד</th><th>סוג העסקה</th><th>אישור עובד</th><th>אישור מנהל</th><th>אישור אדמין</th><th>סטטוס</th><th>פעולות</th></tr></thead>
        <tbody>${body}</tbody>
      </table></div>
    </section>`;
  }).join('');
}

function replaceHtmlElement(current, html) {
  if (!current) return null;
  const template = document.createElement('template');
  template.innerHTML = String(html || '').trim();
  const replacement = template.content.firstElementChild;
  if (!replacement) return null;
  current.replaceWith(replacement);
  return replacement;
}

function refreshAdminAttendanceEmployeeRow(root, empId) {
  const context = root.__adminAttendanceContext || {};
  const employee = (context.employees || []).find((item) => employeeId(item) === empId);
  if (!employee) return;
  const current = root.querySelector(`[data-admin-attendance-row="${CSS.escape(empId)}"]`);
  replaceHtmlElement(current, employeeMainRowHtml(
    employee,
    context.workflowByEmployee || new Map(),
    context.finalByEmployee || new Map(),
    context.dispatchByEmployee || new Map(),
    context.monthKey
  ));
}

function refreshAdminAttendanceSummary(root) {
  const context = root.__adminAttendanceContext || {};
  const current = root.querySelector('.admin-attendance-standalone__summary-row');
  replaceHtmlElement(current, summaryHtml(
    context.employees || [],
    context.workflowByEmployee || new Map(),
    context.finalByEmployee || new Map(),
    context.dispatchByEmployee || new Map(),
    context.monthKey
  ));
}

function setMessage(root, message = '', isError = false) {
  const target = root?.querySelector('[data-admin-attendance-message]');
  if (!target) return;
  target.hidden = !message;
  target.textContent = message;
  target.classList.toggle('is-error', !!isError);
}

async function renderData(root, monthKey, message = '') {
  if (!root || !isAdmin()) return;
  const token = ++renderToken;
  const body = root.querySelector('[data-admin-attendance-body]');
  if (body) body.innerHTML = '<div class="admin-attendance-loading">טוען את כלל הצוותים וסטטוסי הנוכחות…</div>';
  setMessage(root, message, false);
  try {
    const employees = await loadEmployees(monthKey);
    const ids = employees.map(employeeId).filter(Boolean);
    const { fromDate, toDate } = attendanceMonthDateRange(monthKey);
    const [workflowRows, finalRows, dispatchRows, records] = await Promise.all([
      api.attendanceControlMonthWorkflowStatuses({ monthKey, employeeIds: ids }),
      api.listPayrollControlApprovals({ monthKey, employeeIds: ids, statuses: ['admin_approved', 'approved_for_payroll'] }),
      typeof api.listAttendancePayrollDispatches === 'function'
        ? api.listAttendancePayrollDispatches({ monthKey, employeeIds: ids })
        : Promise.resolve([]),
      ids.length ? api.attendanceControlRecords({ employeeIds: ids, fromDate, toDate }) : Promise.resolve([])
    ]);
    if (token !== renderToken || !root.isConnected) return;
    const workflowByEmployee = new Map((workflowRows || []).map((row) => [text(row.employee_id || row.employeeId), row]));
    const finalByEmployee = new Map((finalRows || []).map((row) => [text(row.employee_id || row.employeeId), row]));
    const dispatchByEmployee = new Map();
    for (const row of Array.isArray(dispatchRows) ? dispatchRows : []) {
      const id = text(row.employee_id || row.employeeId);
      if (id && !dispatchByEmployee.has(id)) dispatchByEmployee.set(id, row);
    }
    const totals = buildAdminAttendanceTotals(records || [], { monthKey, employeeIds: ids });
    root.__adminAttendanceContext = { employees, workflowByEmployee, finalByEmployee, dispatchByEmployee, monthKey, totals };
    const modeEl = root.querySelector('[data-admin-attendance-mode]');
    if (modeEl) modeEl.textContent = monthMode(monthKey).label;
    if (body) body.innerHTML = employees.length
      ? `${adminAttendanceTotalsHtml(totals, monthKey)}${summaryHtml(employees, workflowByEmployee, finalByEmployee, dispatchByEmployee, monthKey)}${groupsHtml(employees, workflowByEmployee, finalByEmployee, dispatchByEmployee, monthKey)}`
      : '<div class="admin-attendance-empty">לא נמצאו עובדים להצגה בחודש שנבחר.</div>';
  } catch (error) {
    if (token !== renderToken || !root.isConnected) return;
    if (body) body.innerHTML = '<div class="admin-attendance-empty">לא ניתן לטעון את בקרת הנוכחות כרגע.</div>';
    setMessage(root, error?.message || 'טעינת בקרת הנוכחות נכשלה.', true);
  }
}

async function toggleApprovedSnapshot(root, button, empId) {
  const context = root.__adminAttendanceContext || {};
  const row = root.querySelector(`[data-admin-attendance-preview-row="${CSS.escape(empId)}"]`);
  if (!row) return;
  if (!row.hidden) {
    row.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    return;
  }
  root.querySelectorAll('[data-admin-attendance-preview-row]').forEach((candidate) => { candidate.hidden = true; });
  root.querySelectorAll('[data-admin-attendance-records]').forEach((candidate) => candidate.setAttribute('aria-expanded', 'false'));
  row.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  const cell = row.querySelector('td');
  if (cell) cell.innerHTML = '<div class="admin-attendance-preview__empty">טוען את הרשומות שאושרו…</div>';
  button.disabled = true;
  let result;
  try {
    result = await api.adminAttendanceApprovedSnapshot({ employee_id: empId, month_key: context.monthKey });
    if (!result) throw new Error('האישור השתנה. רעננו את רשימת הדוחות.');
  } catch (error) {
    if (cell) cell.innerHTML = `<div class="admin-attendance-preview__empty">${escapeHtml(error?.message || 'טעינת הרשומות המאושרות נכשלה.')}</div>`;
    return;
  } finally {
    button.disabled = false;
  }
  if (root.__adminAttendanceContext !== context || row.hidden) return;
  const employee = (context.employees || []).find((item) => employeeId(item) === empId) || {};
  if (cell) cell.innerHTML = approvedSnapshotPreviewHtml(result, employee, context.monthKey);
}

async function openPdf(root, empId) {
  const context = root.__adminAttendanceContext || {};
  const monthKey = context.monthKey;
  const employeeIds = [empId];
  const [workflows, approvals] = await Promise.all([
    api.attendanceControlMonthWorkflowStatuses({ monthKey, employeeIds }),
    api.listPayrollControlApprovals({ monthKey, employeeIds, statuses: ['admin_approved', 'approved_for_payroll'] })
  ]);
  if (root.__adminAttendanceContext !== context) return;
  const workflow = (workflows || []).find((row) => text(row.employee_id || row.employeeId) === empId) || {};
  const finalApproval = (approvals || []).find((row) => text(row.employee_id || row.employeeId) === empId);
  if (!['manager_approved', 'admin_approved', 'sent_to_payroll'].includes(workflowStatus(workflow, finalApproval, monthKey).raw)) {
    throw new Error('האישור השתנה. רעננו את רשימת הדוחות.');
  }
  const managerPdfUrl = text(workflow.manager_pdf_sharepoint_url);
  if (managerPdfUrl) {
    window.open(managerPdfUrl, '_blank', 'noopener');
    return;
  }
  const finalPdfPath = text(finalApproval?.pdf_path);
  if (!finalPdfPath) return;
  if (/^https?:\/\//i.test(finalPdfPath)) {
    window.open(finalPdfPath, '_blank', 'noopener');
    return;
  }
  const signed = await api.payrollControlApprovalSignedUrl(finalPdfPath);
  if (signed?.signedUrl) window.open(signed.signedUrl, '_blank', 'noopener');
}

async function refreshPendingBadge(force = false) {
  const summary = await loadAdminPendingSummary(force);
  applyAdminHubPendingBadge(summary.total || 0);
  return summary;
}

function renderAdminAttendanceReviewList(root, kind) {
  const context = root.__adminAttendanceContext || {};
  const list = root.querySelector('[data-admin-attendance-review-list]');
  if (!list) return;
  const rows = kind === 'cancellation'
    ? context.totals?.suspectCancellationRecords || []
    : context.totals?.unclassifiedOnlineRecords || [];
  const employeeNames = new Map((context.employees || []).map(employee =>
    [employeeId(employee), text(employee.full_name || employee.name || '')]));
  const heading = kind === 'cancellation' ? 'ביטולי זמן חריגים' : 'דיווחים מקוונים ללא סיווג';
  const line = record => {
    const empId = text(record.employeeId);
    const name = employeeNames.get(empId) || empId;
    const detail = kind === 'cancellation'
      ? `לפני: ${escapeHtml(String(record.cancellation_before_minutes ?? '—'))} דקות · אחרי: ${escapeHtml(String(record.cancellation_after_minutes ?? '—'))} דקות`
      : `${escapeHtml(record.activity_name || record.notes || '—')} · ${Math.round(record.total_hours * 60)} דקות`;
    return `<tr><td>${escapeHtml(name)} · ${escapeHtml(empId)}</td><td dir="ltr">${escapeHtml(record.date)}</td><td>${detail}</td><td><button type="button" data-admin-attendance-review-edit="${escapeHtml(empId)}" data-admin-attendance-review-record="${escapeHtml(record.id)}" aria-label="פתח דיווח של ${escapeHtml(name)} בתאריך ${escapeHtml(record.date)}">פתח דיווח</button></td></tr>`;
  };
  list.innerHTML = `<table class="admin-attendance-totals__review-table"><thead><tr><th colspan="4">${heading} (${rows.length})</th></tr><tr><th>עובד</th><th>תאריך</th><th>פרטי הדיווח</th><th>פעולה</th></tr></thead><tbody>${rows.map(line).join('')}</tbody></table>`;
  list.hidden = false;
  list.dataset.reviewKind = kind;
  root.querySelectorAll('[data-admin-attendance-review-kind]').forEach(button => {
    button.setAttribute('aria-expanded', String(button.dataset.adminAttendanceReviewKind === kind));
  });
}

function openAdminAttendanceEmployeeEditor(root, empId, monthKey, recordId = '') {
  root.querySelector('[data-admin-attendance-editor-host]')?.remove();
  const host = root.ownerDocument.createElement('section');
  host.className = 'admin-attendance-editor-host';
  host.setAttribute('data-admin-attendance-editor-host', '');
  host.setAttribute('role', 'dialog');
  host.setAttribute('aria-modal', 'true');
  host.setAttribute('aria-label', 'עריכת דיווחי נוכחות');
  host.innerHTML = `${attendanceControlStylesHtml()}${attendanceControlHtml()}`;
  root.append(host);
  const panel = host.querySelector('[data-attendance-control]');
  if (panel) panel.hidden = false;
  const close = () => {
    host.remove();
    void renderData(root, monthKey);
  };
  bindAttendanceControl(host, {
    api, state, standalone: true,
    initialTarget: { employeeId: empId, monthKey, recordId },
    onClose: close
  });
}

async function repairMissingManagerPdf(root, employeeId, monthKey) {
  const context = root.__adminAttendanceContext || {};
  const workflow = context.workflowByEmployee?.get(employeeId) || {};
  if (text(workflow.manager_pdf_sharepoint_url)) return workflow.manager_pdf_sharepoint_url;
  const stage = workflowStatus(workflow, context.finalByEmployee?.get(employeeId), monthKey, context.dispatchByEmployee?.get(employeeId));
  if (stage.raw !== 'manager_approved' || !workflow.manager_approved_at) {
    throw new Error('לא קיים אישור מנהל נעול שמאפשר שחזור PDF.');
  }
  const result = await api.attendanceManagerApprovalArtifacts({
    employee_id: employeeId,
    month_key: monthKey,
    suppress_email: true
  });
  if (!result?.attachedToApproval || !text(result?.sharepointWebUrl)) {
    throw new Error('הפקת PDF הסתיימה ללא קישור מאומת לרשומת האישור.');
  }
  workflow.manager_pdf_sharepoint_url = result.sharepointWebUrl;
  workflow.manager_pdf_sharepoint_item_id = result.sharepointItemId || null;
  workflow.manager_pdf_file_name = result.fileName || '';
  workflow.manager_pdf_version = result.managerPdfVersion || 1;
  context.workflowByEmployee?.set(employeeId, workflow);
  refreshAdminAttendanceEmployeeRow(root, employeeId);
  return result.sharepointWebUrl;
}

async function handleAction(button, root) {
  const monthKey = text(root.querySelector('[data-admin-attendance-month]')?.value) || currentMonthKey();
  const submitEmpId = text(button.dataset.adminAttendanceSubmitOnBehalf);
  if (submitEmpId) {
    if (state?.user?.role !== 'admin' || button.disabled) return;
    const context = root.__adminAttendanceContext || {};
    if (context.monthKey !== monthKey) return;
    const employee = context.employees?.find(row => employeeId(row) === submitEmpId);
    if (!employee) return;
    const name = text(employee.full_name || employee.name) || submitEmpId;
    const reason = text(window.prompt('סיבת הגשת הדוח בשם ' + name + ':', ''));
    if (!reason || !window.confirm('להגיש את דוח ' + name + ' לחודש ' + monthKey + ' לבקרת מנהל?')) return;
    button.disabled = true;
    try {
      await api.adminSubmitAttendanceMonthOnBehalf({ employee_id: submitEmpId, month_key: monthKey, reason });
      await renderData(root, monthKey, 'הדוח הוגש בשם העובד וממתין לבקרת מנהל.');
      await refreshPendingBadge(true);
    } catch (error) {
      setMessage(root, adminAttendanceActionError(error), true);
    } finally {
      button.disabled = false;
    }
    return;
  }
  const editEmpId = text(button.dataset.adminAttendanceEdit);
  if (editEmpId) {
    button.disabled = true;
    try {
      const context = root.__adminAttendanceContext || {};
      const workflow = context.workflowByEmployee?.get(editEmpId) || {};
      const final = context.finalByEmployee?.get(editEmpId) || {};
      const dispatch = context.dispatchByEmployee?.get(editEmpId) || {};
      const status = workflowStatus(workflow, final, monthKey, dispatch);
      if (['manager_approved', 'admin_approved', 'sent_to_payroll'].includes(status.raw)) {
        window.alert(
          status.raw === 'sent_to_payroll'
            ? 'החודש כבר הועבר לשכר. אפשר לצפות בדיווחים. תיקון מחייב טיפול לפי נוהל תיקון לאחר העברה לשכר.'
            : 'החודש כבר אושר. אפשר לצפות בדיווחים. כדי לערוך אותם, שחררו את נעילת החודש.'
        );
      }
      openAdminAttendanceEmployeeEditor(root, editEmpId, monthKey, text(root.__adminAttendanceReviewRecordId || ''));
      root.__adminAttendanceReviewRecordId = '';
    } catch (error) {
      setMessage(root, error?.message || 'פתיחת עריכת הנוכחות נכשלה.', true);
    } finally {
      button.disabled = false;
    }
    return;
  }
  const finalEmpId = text(button.dataset.adminAttendanceFinal);
  const sendPayrollEmpId = text(button.dataset.adminAttendanceSendPayroll);
  const releaseEmpId = text(button.dataset.adminAttendanceRelease);
  const pdfEmpId = text(button.dataset.adminAttendancePdf);
  const repairPdfEmpId = text(button.dataset.adminAttendanceRepairPdf);
  const recordsEmpId = text(button.dataset.adminAttendanceRecords);
  if (recordsEmpId) {
    try { await toggleApprovedSnapshot(root, button, recordsEmpId); } catch (error) { setMessage(root, error?.message || 'טעינת הרשומות המאושרות נכשלה.', true); }
    return;
  }
  if (pdfEmpId) {
    try { await openPdf(root, pdfEmpId); } catch (error) { setMessage(root, error?.message || 'פתיחת ה-PDF נכשלה.', true); }
    return;
  }
  if (repairPdfEmpId) {
    button.disabled = true;
    try {
      setMessage(root, 'מפיק PDF חסר מתוך אישור המנהל השמור, ללא שליחת מייל…');
      await repairMissingManagerPdf(root, repairPdfEmpId, monthKey);
      setMessage(root, 'דוח המנהל נוצר ונשמר ב-SharePoint. כעת ניתן לבצע אישור סופי.');
    } catch (error) {
      setMessage(root, error?.message || 'שחזור דוח המנהל נכשל.', true);
    } finally {
      button.disabled = false;
    }
    return;
  }
  const holdEmpId = text(button.dataset.adminAttendanceHold);
  const clearHoldEmpId = text(button.dataset.adminAttendanceClearHold);
  if (holdEmpId || clearHoldEmpId) {
    button.disabled = true;
    try {
      const empId = holdEmpId || clearHoldEmpId;
      const holding = Boolean(holdEmpId);
      await api.adminSetAttendancePayrollHold({
        employee_id: empId,
        month_key: monthKey,
        hold: holding,
        reason: holding ? 'השהיה ידנית עד מחזור התשלום המתאים' : ''
      });
      const workflow = root.__adminAttendanceContext?.workflowByEmployee?.get(empId) || {};
      workflow.payroll_hold = holding;
      workflow.payroll_hold_reason = holding ? 'השהיה ידנית עד מחזור התשלום המתאים' : null;
      root.__adminAttendanceContext?.workflowByEmployee?.set(empId, workflow);
      refreshAdminAttendanceEmployeeRow(root, empId);
      setMessage(root, holding ? 'ההעברה לשכר הושהתה לחודש זה.' : 'השהיית השכר בוטלה.');
    } catch (error) {
      setMessage(root, error?.message || 'עדכון השהיית שכר נכשל.', true);
    } finally {
      button.disabled = false;
    }
    return;
  }
  if (!finalEmpId && !sendPayrollEmpId && !releaseEmpId) return;
  if (monthMode(monthKey).key !== 'closed') {
    setMessage(root, 'אישור חודשי זמין לאחר סיום החודש.');
    return;
  }
  button.disabled = true;
  try {
    if (finalEmpId) {
      const workflow = root.__adminAttendanceContext?.workflowByEmployee?.get(finalEmpId) || {};
      if (!text(workflow.manager_pdf_sharepoint_url)) {
        setMessage(root, 'משלים PDF חסר לפני אישור סופי, ללא שליחת מייל…');
        await repairMissingManagerPdf(root, finalEmpId, monthKey);
      }
      setMessage(root, 'שומר אישור סופי…');
      const saved = await api.adminFinalizeAttendanceMonthPayroll({
        employee_id: finalEmpId,
        month_key: monthKey,
        final_approved_by_name: text(state?.user?.full_name || state?.user?.name || state?.user?.username)
      });
      root.__adminAttendanceContext?.finalByEmployee?.set(finalEmpId, saved);
      refreshAdminAttendanceEmployeeRow(root, finalEmpId);
      refreshAdminAttendanceSummary(root);
      setMessage(root, 'האישור הסופי נשמר. החודש מוכן לשכר.');
      await refreshPendingBadge(true);
      return;
    }
    if (sendPayrollEmpId) {
      setMessage(root, 'מעביר לשכר…');
      const saved = await api.adminSendAttendanceMonthToPayroll({
        employee_id: sendPayrollEmpId,
        month_key: monthKey,
        sent_by_name: text(state?.user?.full_name || state?.user?.name || state?.user?.username)
      });
      root.__adminAttendanceContext?.finalByEmployee?.set(sendPayrollEmpId, saved);
      root.__adminAttendanceContext?.dispatchByEmployee?.set(sendPayrollEmpId, {
        employee_id: sendPayrollEmpId,
        month_key: monthKey,
        dispatched_at: saved?.payroll_dispatched_at || '',
        dispatched_by_name: saved?.payroll_dispatched_by_name || ''
      });
      refreshAdminAttendanceEmployeeRow(root, sendPayrollEmpId);
      refreshAdminAttendanceSummary(root);
      setMessage(root, 'העובד הועבר לשכר.');
      await refreshPendingBadge(true);
      return;
    }
    const currentFinal = root.__adminAttendanceContext?.finalByEmployee?.get(releaseEmpId) || null;
    if (text(currentFinal?.status) === 'approved_for_payroll') {
      const confirmed = window.confirm('העובד כבר הועבר לשכר. פתיחה לעדכון תשאיר את ההעברה הקודמת בהיסטוריה ותדרוש אישור ושליחה מחדש. להמשיך?');
      if (!confirmed) return;
    }
    setMessage(root, 'משחרר נעילה…');
    await api.adminReopenAttendanceMonthForCorrection({ employee_id: releaseEmpId, month_key: monthKey });
    await renderData(root, monthKey, 'החודש שוחרר ונפתח לתיקון.');
    await refreshPendingBadge(true);
  } catch (error) {
    setMessage(root, adminAttendanceActionError(error), true);
  } finally {
    button.disabled = false;
  }
}

function adminAttendanceActionError(error, fallback = 'הפעולה נכשלה.') {
  const raw = String(error?.message || error || '');
  if (/attendance_payroll_hold_active/i.test(raw)) {
    return 'העברה לשכר מושהית לחודש זה. רעננו את הדוח ושחררו את ההשהיה לפני השליחה.';
  }
  if (/attendance_double_cancellation_same_day/i.test(raw)) {
    return 'קיים כפל ביטול זמן באותו יום. יש להשאיר מסלול תשלום אחד לפני העברה לשכר.';
  }
  if (/attendance_expense_reviews_pending/i.test(raw)) {
    return 'יש הוצאות שממתינות לאישור מנהל לפני העברה לשכר.';
  }
  if (/attendance_bonus_decisions_pending/i.test(raw)) {
    return 'יש בונוסים הממתינים להחלטה לפני העברה לשכר.';
  }
  if (/attendance_daily_travel_reviews_pending|attendance_travel_reviews_pending/i.test(raw)) {
    return 'יש דיווחי נסיעות שממתינים לאישור מנהל לפני העברה לשכר.';
  }
  if (/attendance_duplicate_records_in_month/i.test(raw)) {
    return 'לא ניתן לאשר את החודש עד לטיפול בדיווחי הנוכחות הכפולים.';
  }
  if (/attendance_records_not_fully_approved/i.test(raw)) {
    return 'לא כל רשומות הנוכחות אושרו לפני חתימת המנהל.';
  }
  if (/attendance_payable_changed_after_manager_approval/i.test(raw)) {
    return 'התשלום השתנה אחרי אישור המנהל. יש לאשר מחדש לפני העברה לשכר.';
  }
  if (/attendance_payroll_already_dispatched_correction_requires_review/i.test(raw)) {
    return 'העובד כבר הועבר לשכר. פתיחה לתיקון חסומה ללא אישור אדמין מתאים.';
  }
  if (/attendance_reopen_window_closed/i.test(raw)) {
    return 'חלון הפתיחה לתיקון לחודש זה נסגר.';
  }
  if (/[\u0590-\u05FF]/.test(raw) && raw.length <= 220) return raw;
  return fallback;
}

async function handleBatchPayroll(root) {
  const monthKey = text(root.querySelector('[data-admin-attendance-month]')?.value) || currentMonthKey();
  if (monthMode(monthKey).key !== 'closed') return;
  const context = root.__adminAttendanceContext || {};
  const readyIds = (context.employees || [])
    .map(employeeId)
    .filter((id) => {
      const final = context.finalByEmployee?.get(id);
      const workflow = context.workflowByEmployee?.get(id) || {};
      if (text(final?.status) !== 'admin_approved') return false;
      if (workflow.payroll_hold === true || workflow.payrollHold === true) return false;
      return true;
    });
  if (!readyIds.length) {
    setMessage(root, 'אין עובדים שמוכנים להעברה לשכר (כולל סינון השהיות).');
    return;
  }
  if (!window.confirm(`יועברו לשכר ${readyIds.length} עובדים שמוכנים לכך. להמשיך?`)) return;
  const button = root.querySelector('[data-admin-attendance-send-all]');
  if (button) button.disabled = true;
  setMessage(root, 'מעביר את העובדים לשכר…');
  try {
    const result = await api.adminSendAttendanceMonthToPayrollBatch({
      month_key: monthKey,
      employee_ids: readyIds,
      sent_by_name: text(state?.user?.full_name || state?.user?.name || state?.user?.username)
    });
    const sent = Number(result?.sent_count) || 0;
    if (sent === readyIds.length) {
      const sentAt = new Date().toISOString();
      const sentByName = text(state?.user?.full_name || state?.user?.name || state?.user?.username);
      for (const id of readyIds) {
        const currentFinal = context.finalByEmployee?.get(id) || {};
        context.finalByEmployee?.set(id, {
          ...currentFinal,
          status: 'approved_for_payroll',
          payroll_dispatched_at: sentAt,
          payroll_dispatched_by_name: sentByName
        });
        context.dispatchByEmployee?.set(id, { employee_id: id, month_key: monthKey, dispatched_at: sentAt, dispatched_by_name: sentByName });
        refreshAdminAttendanceEmployeeRow(root, id);
      }
      refreshAdminAttendanceSummary(root);
      setMessage(root, `${sent} עובדים הועברו לשכר.`);
    } else {
      // A concurrent change altered the ready set while the RPC was running;
      // only then reconcile from the server instead of showing stale state.
      await renderData(root, monthKey, `${sent} עובדים הועברו לשכר.`);
    }
  } catch (error) {
    setMessage(root, adminAttendanceActionError(error, 'העברת העובדים לשכר נכשלה.'), true);
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}

function standaloneHtml(monthKey = currentMonthKey()) {
  const selectedMonth = text(monthKey) || currentMonthKey();
  return `<section class="admin-attendance-standalone" ${STANDALONE_ATTRIBUTE} dir="rtl">
    <div class="admin-attendance-standalone__top">
      <div class="admin-attendance-standalone__title-wrap">
        <button type="button" class="admin-attendance-standalone__back" data-admin-attendance-back>חזרה לניהול</button>
        <div><h1>בקרת נוכחות אדמין</h1><span class="admin-attendance-standalone__mode" data-admin-attendance-mode>בקרה שוטפת</span></div>
      </div>
      <div class="admin-attendance-standalone__tools">
        <span class="admin-attendance-standalone__overview-tools">
          <label class="admin-attendance-standalone__month"><span>חודש</span><input type="month" value="${selectedMonth}" max="${currentMonthKey()}" data-admin-attendance-month></label>
          <button type="button" class="admin-attendance-standalone__refresh" data-admin-attendance-refresh>רענון</button>
          <button type="button" class="admin-attendance-standalone__control" data-admin-attendance-control-open>בקרה ועריכה</button>
        </span>
        <button type="button" class="admin-attendance-standalone__refresh" data-admin-attendance-control-back hidden>חזרה לסקירה</button>
      </div>
    </div>
    <p class="admin-attendance-message" data-admin-attendance-message hidden></p>
    <div data-admin-attendance-body></div>
    <div class="admin-attendance-standalone__control-host" data-admin-attendance-control-host hidden></div>
  </section>`;
}

async function openStandalone(button, notificationTarget = null) {
  if (!isAdmin()) return;
  ensureStyles();
  const screenRoot = button.closest('#screenRoot') || document.getElementById('screenRoot') || document.getElementById('app');
  if (!screenRoot) return;
  const existing = screenRoot.querySelector(`[${STANDALONE_ATTRIBUTE}]`);
  if (existing) return;
  const hub = screenRoot.querySelector('.admin-management-home');
  if (!hub) return;
  hub.classList.add(HIDDEN_CLASS);
  const pending = await loadAdminPendingSummary();
  const monthKey = notificationTarget?.monthKey || resolveAdminAttendanceDefaultMonth({
    pendingByMonth: pending.rows || [],
    currentMonth: currentMonthKey()
  });
  applyAdminHubPendingBadge(pending.total || 0);
  hub.insertAdjacentHTML('afterend', standaloneHtml(monthKey));
  const root = screenRoot.querySelector(`[${STANDALONE_ATTRIBUTE}]`);
  await renderData(root, monthKey);
  if (notificationTarget?.employeeId && root?.isConnected) {
    const action = [...root.querySelectorAll('[data-admin-attendance-final],[data-admin-attendance-send-payroll],[data-admin-attendance-records]')].find(el => el.getAttribute('data-admin-attendance-final') === notificationTarget.employeeId || el.getAttribute('data-admin-attendance-send-payroll') === notificationTarget.employeeId || el.getAttribute('data-admin-attendance-records') === notificationTarget.employeeId);
    action?.closest('tr')?.scrollIntoView?.({ block: 'center' });
    action?.focus?.();
  }
}

function closeStandalone(root) {
  if (!root) return;
  const screenRoot = root.closest('#screenRoot') || document.getElementById('screenRoot') || document.getElementById('app');
  root.remove();
  screenRoot?.querySelector('.admin-management-home')?.classList.remove(HIDDEN_CLASS);
}

async function openControlMode(root) {
  if (!root || !isAdmin()) return;
  const host = root.querySelector('[data-admin-attendance-control-host]');
  const backToOverview = root.querySelector('[data-admin-attendance-control-back]');
  const modeEl = root.querySelector('[data-admin-attendance-mode]');
  if (!host) return;
  root.classList.add('is-control-mode');
  host.hidden = false;
  if (backToOverview) backToOverview.hidden = false;
  if (modeEl) modeEl.textContent = 'בקרה ועריכה';
  setMessage(root, '', false);
  host.innerHTML = '<div class="admin-attendance-loading">טוען את ממשק הבקרה הקיים…</div>';
  try {
    const attendance = await import('./screens/attendance-control.js?v=20261226-attendance-review-status-labels-v1');
    host.innerHTML = `${attendance.attendanceControlStylesHtml()}${attendance.attendanceControlHtml()}`;
    const panel = host.querySelector('[data-attendance-control]');
    if (panel) panel.hidden = false;
    host.querySelector('[data-attendance-close]')?.remove();
    attendance.bindAttendanceControl(host, {
      api,
      state,
      standalone: true
    });
  } catch (error) {
    host.innerHTML = '<div class="admin-attendance-empty">לא ניתן לפתוח את מצב בקרה ועריכה כרגע.</div>';
    setMessage(root, error?.message || 'פתיחת בקרה ועריכה נכשלה.', true);
  }
}

function closeControlMode(root) {
  if (!root) return;
  const host = root.querySelector('[data-admin-attendance-control-host]');
  const backToOverview = root.querySelector('[data-admin-attendance-control-back]');
  const modeEl = root.querySelector('[data-admin-attendance-mode]');
  const month = text(root.querySelector('[data-admin-attendance-month]')?.value) || currentMonthKey();
  root.classList.remove('is-control-mode');
  if (host) {
    host.hidden = true;
    host.innerHTML = '';
  }
  if (backToOverview) backToOverview.hidden = true;
  if (modeEl) modeEl.textContent = monthMode(month).label;
  void renderData(root, month);
  void refreshPendingBadge(true);
}

function sync() {
  syncScheduled = false;
  ensureStyles();
  patchAdminHubTile();
  separateFromManagerBoard();
  const hub = document.querySelector('.admin-management-home');
  if (hub && isAdmin()) {
    const target = consumeNotificationTarget(state, 'admin-home');
    if (target) void openStandalone(hub, target);
  }
}

function scheduleSync() {
  if (syncScheduled) return;
  syncScheduled = true;
  requestAnimationFrame(sync);
}

function closeApprovalPopover() {
  document.querySelector('[data-admin-attendance-approval-popover]')?.remove();
}

function openApprovalPopover(button) {
  closeApprovalPopover();
  const kind = text(button.dataset.approvalKind) || 'פרטי אישור';
  const name = text(button.dataset.approvalName) || 'לא צוין';
  const rawAt = text(button.dataset.approvalAt);
  const approvalDate = rawAt ? new Date(rawAt) : null;
  const date = approvalDate && !Number.isNaN(approvalDate.getTime())
    ? approvalDate.toLocaleDateString('he-IL')
    : (rawAt || 'לא צוין');
  const time = approvalDate && !Number.isNaN(approvalDate.getTime())
    ? approvalDate.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })
    : '';
  const popover = document.createElement('div');
  popover.className = 'admin-attendance-approval-popover';
  popover.setAttribute('data-admin-attendance-approval-popover', 'true');
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', kind);
  popover.innerHTML = `<strong>${escapeHtml(kind)}</strong><dl>
    <dt>${kind === 'אישור עובד' ? 'חתם/ה' : 'אושר על ידי'}</dt><dd>${escapeHtml(name)}</dd>
    <dt>תאריך</dt><dd>${escapeHtml(date)}</dd>
    ${time ? `<dt>שעה</dt><dd>${escapeHtml(time)}</dd>` : ''}
  </dl>`;
  document.body.append(popover);
  const rect = button.getBoundingClientRect();
  const width = popover.offsetWidth || 260;
  const left = Math.min(window.innerWidth - width - 8, Math.max(8, rect.right - width));
  const top = Math.min(window.innerHeight - (popover.offsetHeight || 120) - 8, rect.bottom + 6);
  popover.style.left = `${Math.max(8, left)}px`;
  popover.style.top = `${Math.max(8, top)}px`;
}

function handleClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const approvalCheck = target.closest('[data-admin-attendance-approval-check]');
  if (approvalCheck) {
    event.preventDefault();
    event.stopPropagation();
    openApprovalPopover(approvalCheck);
    return;
  }
  if (!target.closest('[data-admin-attendance-approval-popover]')) closeApprovalPopover();
  const openButton = target.closest('[data-admin-attendance-open]');
  if (openButton) {
    event.preventDefault();
    event.stopImmediatePropagation();
    openStandalone(openButton);
    return;
  }
  const root = target.closest(`[${STANDALONE_ATTRIBUTE}]`);
  if (!root) return;
  if (target.closest('[data-admin-attendance-control-open]')) {
    event.preventDefault();
    void openControlMode(root);
    return;
  }
  if (target.closest('[data-admin-attendance-control-back]')) {
    event.preventDefault();
    closeControlMode(root);
    return;
  }
  if (target.closest('[data-admin-attendance-back]')) {
    event.preventDefault();
    if (root.classList.contains('is-control-mode')) {
      closeControlMode(root);
      return;
    }
    closeStandalone(root);
    return;
  }
  const reviewTrigger = target.closest('[data-admin-attendance-review-kind]');
  if (reviewTrigger) {
    event.preventDefault();
    const list = root.querySelector('[data-admin-attendance-review-list]');
    const kind = reviewTrigger.dataset.adminAttendanceReviewKind;
    if (list && !list.hidden && list.dataset.reviewKind === kind) {
      list.hidden = true;
      reviewTrigger.setAttribute('aria-expanded', 'false');
    } else renderAdminAttendanceReviewList(root, kind);
    return;
  }
  const reviewEdit = target.closest('[data-admin-attendance-review-edit]');
  if (reviewEdit) {
    event.preventDefault();
    const id = text(reviewEdit.dataset.adminAttendanceReviewEdit);
    if (!id) return;
    // Reuse the existing approval-aware edit action, do not bypass payroll controls.
    const rowEditButton = [...root.querySelectorAll('[data-admin-attendance-edit]')]
      .find(button => button.dataset.adminAttendanceEdit === id);
    if (rowEditButton) {
      root.__adminAttendanceReviewRecordId = text(reviewEdit.dataset.adminAttendanceReviewRecord);
      void handleAction(rowEditButton, root);
    } else setMessage(root, 'לא נמצאה פעולת עריכה עבור העובד בחודש שנבחר.', true);
    return;
  }
  if (target.closest('[data-admin-attendance-refresh]')) {
    const month = text(root.querySelector('[data-admin-attendance-month]')?.value) || currentMonthKey();
    void renderData(root, month);
    return;
  }
  if (target.closest('[data-admin-attendance-send-all]')) {
    // The shared system confirm dialog records the triggering element later in
    // the same click dispatch. Defer work one task so confirmation can replay
    // this exact button instead of a stale/previous activation.
    window.setTimeout(() => void handleBatchPayroll(root), 0);
    return;
  }
  const action = target.closest('[data-admin-attendance-submit-on-behalf], [data-admin-attendance-edit], [data-admin-attendance-final], [data-admin-attendance-send-payroll], [data-admin-attendance-release], [data-admin-attendance-records], [data-admin-attendance-pdf], [data-admin-attendance-repair-pdf], [data-admin-attendance-hold], [data-admin-attendance-clear-hold]');
  if (action) window.setTimeout(() => void handleAction(action, root), 0);
}

function handleKeydown(event) {
  if (event.key === 'Escape') closeApprovalPopover();
}

function handleChange(event) {
  const input = event.target instanceof HTMLInputElement ? event.target : null;
  if (!input?.matches('[data-admin-attendance-month]')) return;
  const root = input.closest(`[${STANDALONE_ATTRIBUTE}]`);
  if (!root) return;
  const month = text(input.value) || currentMonthKey();
  if (month > currentMonthKey()) {
    input.value = currentMonthKey();
    void renderData(root, currentMonthKey());
    return;
  }
  void renderData(root, month);
}

function start() {
  ensureStyles();
  document.addEventListener('click', handleClick, true);
  document.addEventListener('change', handleChange);
  document.addEventListener('keydown', handleKeydown);
  document.addEventListener('app:notifications-refresh', () => {
    const root = document.querySelector(`[${STANDALONE_ATTRIBUTE}]`);
    if (root && !root.classList.contains('is-control-mode')) {
      const month = text(root.querySelector('[data-admin-attendance-month]')?.value) || currentMonthKey();
      void renderData(root, month);
    }
    void refreshPendingBadge(true);
  });
  const observer = new MutationObserver(scheduleSync);
  observer.observe(document.getElementById('app') || document.documentElement, { childList: true, subtree: true });
  scheduleSync();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
