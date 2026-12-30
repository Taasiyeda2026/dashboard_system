import { approvalNavigationBadges } from './notifications/badges.js';
import { createNotificationService } from './notifications/service.js';
import { createNotificationRuntime } from './notifications/runtime.js';
import { api } from './api.js';
import { createRouteLoadControl, noteRouteLoadInvalidation } from './route-load-control.js';
import { createFinanceInvoiceResumeRuntime } from './microsoft/finance-invoice-mail.js';
import './styles/approvals-nav-status.css';
import './styles/activities-advanced-filters.css';
import { config } from './config.js';
import { isStaleDynamicImportError, recoverFromStaleBuild, setRecoveryRouteProvider, takeRecoveryRoute } from './stale-build-recovery.js';
import { ACTIVE_ACTIVITY_SEASON, globalActivityPeriodLabel, globalActivityPeriodFullLabel, globalActivityPeriodOptions, normalizeGlobalActivityPeriod } from './screens/shared/summer-activity.js';
import { state, setSession, defaultClientSettings, setGlobalActivityPeriod, setArchiveActivityPeriod } from './state.js';
import { resetDashboardSessionTimeoutState } from './session-security-runtime.js';
import { SCREEN_CACHE_STORAGE_PREFIX, screenCacheStorageKey, readPersistedScreenCache, writePersistedScreenCache, persistCacheEntry, deletePersistedCacheEntry, deletePersistedCacheByPrefixes } from './cache-persist.js';
import { escapeHtml } from './screens/shared/html.js';
import { hebrewRole, translateApiErrorForUser } from './screens/shared/ui-hebrew.js';
import { createSharedInteractionLayer } from './screens/shared/interactions.js';
import { headerNavGridHtml } from './screens/shared/act-nav-grid.js';
import { syncGlobalActivityPeriodSelector as syncGlobalActivityPeriodSelectorDom } from './screens/shared/shell-period-selector.js';
import { uniqueExceptionActivityCount } from './screens/shared/exceptions-metrics.js';
import { loginScreen } from './screens/login.js';
import { clearFinancePrefsIfUserChanged } from './screens/shared/finance-prefs-storage.js';
import { applyGlobalAccent, accentNameFromStorage, bindAccentPickerOnce as bindAccentPickerListenerOnce } from './accent-picker.js';
import { supabase, waitForSupabaseAuthSession } from './supabase-client.js';
import { resumeInspirationBridge } from './inspiration-session-bridge.js';
import { posterBridgePolicy, resumeCentralPosterBridge } from './central-poster-bridge.js';
import { resumeSpinOffBridge } from './spin-off-session-bridge.js';
import { POSTER_MANAGEMENT_URL, posterNavigationPlacement } from './poster-navigation.js';
import { permissionFlagYes as permissionEnabled } from './permissions.js';
import { hasPermission } from './permission-policy.js';
import { GEFEN_TENDER_ROUTE, hasPersonalGefenTenderAccess } from './gefen-tender/access.js';
import { ACTIVITY_IDEAS_ROUTE, hasActivityIdeasAccess, loadActivityIdeasAccess } from './activity-ideas/access.js';
import { canViewImpactFeedback, isFeedbackInstructor } from './impact-feedback/feedback-access.js';
import { ASSOCIATION_CHAIR_ROUTES, isAssociationChairViewer } from './association-chair-access.js';
import { PERSONAL_EDUCATION_ROUTE, isPersonalEducationViewer, withPersonalEducationRoute } from './personal-education-access.js';
import './styles/personal-education-activities.css';
import { countPendingApprovedProposals } from './screens/shared/proposals-pending-count.js';
import { bootstrapLocalBaselineMonitor } from './local-baseline-monitor.js';
import { installInstructorObservationRuntime } from './instructor-observation-runtime.js';

const app = document.getElementById('app');
const notificationService = createNotificationService(supabase);
const notificationRuntime = createNotificationRuntime({
  client: supabase, service: notificationService,
  onCounts(counts) {
    state.notificationTaskCount = counts.tasks;
    state.notificationUnreadCount = counts.unread;
    updateNavCountBadges();
  },
  onChange() { document.dispatchEvent(new CustomEvent('app:notifications-changed')); }
});

installInstructorObservationRuntime({ getUser: () => state.user });
bootstrapLocalBaselineMonitor({
  buildEnabled: import.meta.env.DEV || import.meta.env.VITE_DS_BASELINE_MONITOR === 'true',
  getContext: () => ({
    route: state.route,
    activity_period: state.activityPeriodTab,
    tab: state.operationsManagement?.tab || 'unknown',
    drawer_open: !!document.querySelector('[role="dialog"],.ds-drawer.is-open'),
    document_open: !!document.querySelector('[data-pa-document-detail],[data-pa-preview-modal]'),
    navigation_id: String(activeNavigationToken || navigationToken || 0)
  }),
  document
});
const loginLogoSrc  = new URL('../assets/logo1.png',      import.meta.url).href;
const systemLogoSrc = new URL('../assets/logo_system.png', import.meta.url).href;

let isMobileNavOpen = false;
let lastRenderedRoute = null;
let loginInlineError = (() => {
  try {
    const reason = sessionStorage.getItem('dashboard_session_timeout_reason');
    sessionStorage.removeItem('dashboard_session_timeout_reason');
    return reason ? 'פג תוקף ההתחברות. יש להתחבר מחדש.' : '';
  } catch { return ''; }
})();
let hasMountedAuthenticatedShell = false;
const ui = createSharedInteractionLayer();
let loginPerfStartMs = 0;
let loginShellPerfReported = false;
let initialRoutePerfReported = false;
let loginApiDurationMs = 0;
let loginBootstrapDurationMs = 0;

/** In-flight API request dedup: prevents duplicate calls when navigating quickly. */
const inflightRequests = new Map();
const routeLoads = createRouteLoadControl(inflightRequests);
const PERF_MAX_RENDERS = 150;

export { applyGlobalAccent };

export function syncGlobalActivityPeriodSelector(root = document) {
  const visiblePeriod = state.route === 'archive' && state.archiveActivityPeriod
    ? state.archiveActivityPeriod
    : state.activityPeriodTab;
  syncGlobalActivityPeriodSelectorDom(root, visiblePeriod);
}

export function bindAccentPickerOnce() {
  bindAccentPickerListenerOnce({
    getClientSettings: () => state.clientSettings,
    setClientSettings: (settings) => { state.clientSettings = settings; },
    saveRoutes: (settings) => saveRoutesToStorage(state.routes, state.route, settings),
    saveClientSetting: api.saveClientSetting
  });
}

applyGlobalAccent(accentNameFromStorage(state.clientSettings));

let firstAuthenticatedRenderTimerStarted = false;
let firstLoadTimerStarted = false;
let firstDashboardSnapshotTimerStarted = false;
let fastRerenderVersion = 0;
let navigationToken = 0;
let activeNavigationToken = 0;
let latestNavigationRoute = '';
let activeRouteTransitionLabel = null;
const activeConsoleTimers = new Set();
let shellEventsBound = false;
let mountedShellPermissions = '';
let permissionsRefresh = null;
/** Timestamp (performance.now()) when the most recent navigation to the activities route began. */
let activitiesNavStartMs = 0;
const STABILITY_HOTFIX_DISABLE_BACKGROUND_REFRESH = false;
const STABILITY_HOTFIX_DISABLE_PERSISTENT_SCREEN_CACHE = false;
/** Single switch: off = unregister all SW and skip registration (no stale shell risk during incidents). */
const SERVICE_WORKER_ENABLED = true;
const ROUTE_LOAD_GUARD_MS = 25000;
const BOOTSTRAP_GUARD_MS = 15000;
const ROUTE_LOAD_ERROR_HE = 'טעינת המסך נמשכת זמן רב מדי. נסו לרענן או להיכנס שוב.';
const SUPABASE_READONLY_CUTOVER = false;
const SUPABASE_READONLY_ROUTES = ['dashboard', 'activities', 'week', 'month', 'instructors', 'end-dates', 'exceptions', 'archive'];

if (typeof window !== 'undefined') {
  window.__HOTFIX_VERSION__ = config.HOTFIX_VERSION;
  window.__FRONTEND_BUILD_MARKER__ = import.meta.env?.VITE_BUILD_SHA || config.HOTFIX_VERSION;
}


// Recovery is tab-local and may restore only a route authorized for the same user.
setRecoveryRouteProvider(() => state.token && state.user?.auth_user_id
  ? { owner: state.user.auth_user_id, route: state.route } : null);

function logRuntimePermissionSnapshot(source) {
  if (typeof console === 'undefined') return;
  const user = state?.user || {};
  console.info('[runtime-permissions]', {
    source,
    role: user.role,
    can_edit_direct: !!user.can_edit_direct,
    can_request_edit: !!user.can_request_edit,
    can_add_activity: !!user.can_add_activity,
    can_request_create_activity: !!user.can_request_create_activity
  });
}

function clearStaleBuildStorageIfNeeded() {
  if (typeof localStorage === 'undefined') return;
  const key = 'dashboard_build_version';
  const current = String(config.HOTFIX_VERSION || '').trim();
  if (!current) return;
  try {
    const previous = localStorage.getItem(key) || '';
    if (previous && previous !== current) {
      localStorage.removeItem('dashboard_routes');
      localStorage.removeItem('dashboard_screen_cache_v1');
      Object.keys(localStorage)
        .filter((key) => key.startsWith(SCREEN_CACHE_STORAGE_PREFIX) || key.startsWith('ds_screen_cache_v2:'))
        .forEach((storageKey) => localStorage.removeItem(storageKey));
      console.info('[build-version-changed]', { previous, current, cleared: ['dashboard_routes', 'screen_cache'] });
    }
    localStorage.setItem(key, current);
  } catch {
    /* ignore */
  }
}

clearStaleBuildStorageIfNeeded();

function beginPerfTimer(label) {
  if (!label || typeof console === 'undefined' || typeof console.time !== 'function') return;
  if (activeConsoleTimers.has(label)) return;
  activeConsoleTimers.add(label);
  console.time(label);
}

function endPerfTimer(label) {
  if (!label || typeof console === 'undefined' || typeof console.timeEnd !== 'function') return;
  if (!activeConsoleTimers.has(label)) return;
  activeConsoleTimers.delete(label);
  console.timeEnd(label);
}

function scheduleRender() {
  beginPerfTimer('login:scheduleRender');
  const complete = () => {
    endPerfTimer('login:scheduleRender');
    render().catch(() => {});
  };
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(complete);
    return;
  }
  setTimeout(complete, 0);
}

/** Subtle header cue + aria-busy while a stale screen revalidates in the background (no full-screen spinner). */
function ensureRefreshIndicatorStyle() {
  if (ensureRefreshIndicatorStyle._done) return;
  ensureRefreshIndicatorStyle._done = true;
  if (typeof document === 'undefined') return;
  const el = document.createElement('style');
  el.setAttribute('data-ds', 'route-refresh');
  el.textContent =
    '.app-shell.is-route-refreshing .shell-top{box-shadow:0 2px 0 0 rgba(59,130,246,0.55);transition:box-shadow .2s ease}';
  document.head.appendChild(el);
}

function setRouteRefreshing(active) {
  if (typeof document === 'undefined') return;
  document.querySelector('.app-shell')?.classList.toggle('is-route-refreshing', !!active);
  const sr = document.getElementById('screenRoot');
  if (sr) {
    if (active) sr.setAttribute('aria-busy', 'true');
    else sr.removeAttribute('aria-busy');
  }
}


function recordRenderPerf(route, phase, durationMs, extra = {}) {
  if (typeof window === 'undefined') return;
  if (!window.__dsPerf) {
    window.__dsPerf = { requests: [], renders: [], screens: {} };
    window.__resetDsPerf = () => {
      window.__dsPerf = { requests: [], renders: [], screens: {} };
    };
  }
  const normalizedDuration = Math.round(durationMs);
  const entry = {
    route: String(route || 'unknown'),
    phase: String(phase || 'render'),
    duration_ms: normalizedDuration,
    slow: normalizedDuration > 3000,
    at: new Date().toISOString(),
    ...extra
  };
  window.__dsPerf.renders.push(entry);
  if (window.__dsPerf.renders.length > PERF_MAX_RENDERS) {
    window.__dsPerf.renders.splice(0, window.__dsPerf.renders.length - PERF_MAX_RENDERS);
  }
}

function reportPerfMilestone(kind, durationMs, extra = {}) {
  if (typeof console === 'undefined' || typeof console.info !== 'function') return;
  const base = {
    kind: String(kind || ''),
    duration_ms: Math.round(durationMs || 0),
    at: new Date().toISOString(),
    ...extra
  };
  // eslint-disable-next-line no-console
  console.info('[perf]', base);
}


function startupPerfStore() {
  if (typeof window === 'undefined') return null;
  if (!window.__dsStartupPerf) {
    window.__dsStartupPerf = { runs: [] };
  }
  return window.__dsStartupPerf;
}

function reportStartupPerf(entry) {
  const store = startupPerfStore();
  if (!store) return;
  const run = {
    measured_at: new Date().toISOString(),
    login_ms: Math.round(entry?.login_ms || 0),
    bootstrap_ms: Math.round(entry?.bootstrap_ms || 0),
    first_screen_ms: Math.round(entry?.first_screen_ms || 0),
    first_route: String(entry?.first_route || state.route || ''),
    source: String(entry?.source || 'login-flow')
  };
  store.runs.push(run);
  if (store.runs.length > 30) {
    store.runs.splice(0, store.runs.length - 30);
  }
  if (typeof console !== 'undefined' && typeof console.info === 'function') {
    console.info('[startup-perf]', run);
  }
}

function perfStore() {
  if (typeof window === 'undefined') return null;
  if (!window.__dsPerf) {
    window.__dsPerf = { requests: [], renders: [], screens: {} };
    window.__resetDsPerf = () => {
      window.__dsPerf = { requests: [], renders: [], screens: {} };
    };
  }
  if (!window.__dsPerf.navigation) {
    window.__dsPerf.navigation = {
      transitions: [],
      duplicate_requests: [],
      heavy_renders: []
    };
  }
  if (typeof window.__printDsPerfSummary !== 'function') {
    window.__printDsPerfSummary = () => {
      const currentStore = perfStore();
      if (!currentStore) return null;
      const requests = Array.isArray(currentStore.requests) ? currentStore.requests : [];
      const renders = Array.isArray(currentStore.renders) ? currentStore.renders : [];
      const interactions = Array.isArray(currentStore.interactions) ? currentStore.interactions : [];
      const slowestRequests = [...requests]
        .sort((a, b) => (b?.duration_ms || 0) - (a?.duration_ms || 0))
        .slice(0, 5);
      const slowestScreens = [...renders]
        .sort((a, b) => (b?.duration_ms || 0) - (a?.duration_ms || 0))
        .slice(0, 5);
      const slowestInteractions = [...interactions]
        .sort((a, b) => (b?.click_to_next_paint_ms || 0) - (a?.click_to_next_paint_ms || 0))
        .slice(0, 10);
      const actionCounts = requests.reduce((acc, item) => {
        const key = String(item?.action || 'unknown');
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {});
      const summary = {
        slowest_requests: slowestRequests,
        slowest_screens: slowestScreens,
        slowest_interactions: slowestInteractions,
        action_counts: actionCounts
      };
      if (typeof console !== 'undefined' && typeof console.table === 'function') {
        console.info('DS Perf Summary');
        console.table(slowestRequests);
        console.table(slowestScreens);
        console.table(slowestInteractions);
        console.table(Object.entries(actionCounts).map(([action, count]) => ({ action, count })));
      } else if (typeof console !== 'undefined' && typeof console.info === 'function') {
        console.info('DS Perf Summary', summary);
      }
      return summary;
    };
  }
  return window.__dsPerf;
}

if (typeof window !== 'undefined') {
  perfStore();
}

function pushDuplicateRequestPerf(cacheKey, route) {
  const store = perfStore();
  if (!store) return;
  store.navigation.duplicate_requests.push({
    cache_key: cacheKey,
    route: String(route || ''),
    at: new Date().toISOString()
  });
  if (store.navigation.duplicate_requests.length > PERF_MAX_RENDERS) {
    store.navigation.duplicate_requests.splice(0, store.navigation.duplicate_requests.length - PERF_MAX_RENDERS);
  }
}

function pushRouteTransitionPerf(entry) {
  const store = perfStore();
  if (!store) return;
  store.navigation.transitions.push({
    ...entry,
    at: new Date().toISOString()
  });
  if (store.navigation.transitions.length > PERF_MAX_RENDERS) {
    store.navigation.transitions.splice(0, store.navigation.transitions.length - PERF_MAX_RENDERS);
  }
}

function finishRouteTransition(transitionLabel, requestedRoute, cacheKey, mountStartMs, transitionToken) {
  recordRenderPerf(requestedRoute, 'mount-total', performance.now() - mountStartMs, { cache_key: cacheKey });
  pushRouteTransitionPerf({
    route: requestedRoute,
    cache_key: cacheKey,
    duration_ms: Math.round(performance.now() - mountStartMs),
    token: transitionToken
  });
  if (activeRouteTransitionLabel === transitionLabel) {
    endPerfTimer(transitionLabel);
    endPerfTimer('route:transition');
    activeRouteTransitionLabel = null;
  }
}

// ─── LocalStorage screen-data cache ───────────────────────────────────────
// Keys include the authenticated identity so users on the same browser don't
// share data. Entries survive page reloads so the first navigation after a
// refresh shows cached content immediately (stale-while-revalidate handles
// the async refresh in the background).
// persistCacheEntry and SCREEN_CACHE_STORAGE_PREFIX are imported from ./cache-persist.js
const SCREEN_CACHE_MAX_AGE_MS = 8 * 60 * 60 * 1000; // 8 hours — after this ignore stored entry

function persistCacheDelete(key) {
  if (STABILITY_HOTFIX_DISABLE_PERSISTENT_SCREEN_CACHE) return;
  try {
    deletePersistedCacheEntry(key);
  } catch { /* ignore */ }
}

function restoreScreenCacheFromStorage() {
  if (STABILITY_HOTFIX_DISABLE_PERSISTENT_SCREEN_CACHE) return;
  try {
    const stored = readPersistedScreenCache();
    if (!stored) return;
    const now = Date.now();
    let changed = false;
    Object.entries(stored).forEach(([k, v]) => {
      if (!v || !v.t) return;
      if (MEMORY_ONLY_CACHE_PREFIXES.some((prefix) => k.startsWith(prefix))) {
        delete stored[k];
        changed = true;
        return;
      }
      if (now - v.t > SCREEN_CACHE_MAX_AGE_MS) { delete stored[k]; changed = true; return; }
      if (!state.screenDataCache[k]) {
        const data = v.data && typeof v.data === 'object' && !Array.isArray(v.data)
          ? { ...v.data, _is_stale: true, _restored_from_storage: true }
          : v.data;
        state.screenDataCache[k] = { ...v, data, t: 0, storedAt: v.t, restoredFromStorage: true };
      }
    });
    if (changed) writePersistedScreenCache(stored);
  } catch { /* ignore */ }
}

function clearStorageCache() {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(SCREEN_CACHE_STORAGE_PREFIX))
      .forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}

function isDesktopViewport() {
  return typeof window !== 'undefined' && window.matchMedia('(min-width: 960px)').matches;
}

function withDeadline(operation, delay, code) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(code)), delay);
  });
  return Promise.race([operation, deadline]).finally(() => clearTimeout(timer));
}

function flushPaint() {
  // A hidden tab can suspend animation frames. The data request still needs to start.
  const paint = new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return withDeadline(paint, 120, 'paint_timeout').catch(() => {});
}

function screenLoadingMarkup() {
  if (state.route === 'activities') {
    return `
      <div class="ds-loading-card" dir="rtl" role="status" aria-live="polite">
        <p>טוען פעילויות…</p>
        <div class="ds-skeleton" aria-hidden="true">
          <div class="ds-skeleton-line"></div>
          <div class="ds-skeleton-line"></div>
          <div class="ds-skeleton-line"></div>
          <div class="ds-skeleton-line ds-skeleton-line--short"></div>
        </div>
      </div>
    `;
  }
  if (state.route === 'week') {
    return `
      <div class="ds-loading-card" dir="rtl" role="status" aria-live="polite">
        <p>טוען שבוע…</p>
        <div class="ds-skeleton" aria-hidden="true">
          <div class="ds-skeleton-line"></div>
          <div class="ds-skeleton-line"></div>
          <div class="ds-skeleton-line"></div>
        </div>
      </div>
    `;
  }
  return `
    <div class="ds-loading-card" dir="rtl" role="status" aria-live="polite">
      <div class="ds-spinner" aria-hidden="true"></div>
      <p>טוען נתונים...</p>
    </div>
  `;
}

/* ——— Route snapshot in localStorage (diagnostic only) ——— */
function saveRoutesToStorage(routes, defaultRoute, clientSettings) {
  try {
    localStorage.setItem('dashboard_routes', JSON.stringify({
      owner: screenCacheStorageKey(),
      routes,
      defaultRoute,
      clientSettings: clientSettings || {}
    }));
  } catch {}
}

const screenLabels = {
  [PERSONAL_EDUCATION_ROUTE]: 'מבט חינוכי',
  dashboard: 'לוח בקרה',
  activities: 'פעילויות',
  week: 'שבוע',
  month: 'חודש',
  exceptions: 'חריגות',
  instructors: 'מדריכים',
  'course-scheduling': 'שיבוץ פעילויות',
  'instructor-contacts': 'אנשי קשר מדריכים',
  contacts: 'אנשי קשר',
  'end-dates': 'תאריכי סיום',
  'instructor-calendar': 'לוח שנה',
  'instructor-dashboard': 'לוח בקרה',
  'instructor-work-schedule': 'סידור עבודה',
  'instructor-reports': 'דיווחים',
  'my-data': 'הפעילויות שלי',
  'instructor-completion-approvals': 'אישורי ביצוע',
  'instructor-guidelines': 'נהלים',
  attendance: 'נוכחות',
  workshops: 'סדנאות',
  'edit-requests': 'אישורים',
  permissions: 'הרשאות',
  [GEFEN_TENDER_ROUTE]: 'מכרז גפ״ן 2027',
  'admin-home': 'בית — ניהול',
  'admin-settings': 'הגדרות מערכת',
  'admin-lists': 'ניהול רשימות',
  archive: 'ארכיון',
  'proposals-agreements': 'תיק לקוח',
  finance: 'כספים',
  invitations: 'הזמנות לאירועים',
  orders: 'הזמנות לאירועים',
  catalog: 'קטלוג',
  'personal-reports': 'דוחות אישיים',
  'israa-management': 'ניהול איסראא',
  'operations-management': 'תפעול',
  certificates: 'תעודות',
  'impact-feedback': 'משובים',
  [ACTIVITY_IDEAS_ROUTE]: 'אישור רעיונות'
};

function navLabelForRoute(route) {
  const base = screenLabels[route] || 'מסך';
  if (route !== 'edit-requests') return base;
  const count = Number(state.openEditRequestsCount);
  if (!Number.isFinite(count) || count <= 0) return base;
  return `${base} (${count})`;
}

async function refreshOpenEditRequestsCount() {
  if (!state.token || !isAllowedRoute('edit-requests')) return;
  const requestedForUser=String(state.user?.user_id || '');
  try {
    const latest=await api.editRequestsBadgeCounts();
    if (!state.token || String(state.user?.user_id || '')!==requestedForUser) return;
    const normalize=v=>Number.isFinite(Number(v))&&Number(v)>0?Math.floor(Number(v)):0;
    const incoming=normalize(latest.incoming);
    const sent=normalize(latest.sent);
    const total=incoming+sent;
    if(state.openEditRequestsCount!==total
        || state.openEditRequestsIncomingCount!==incoming
        || state.openEditRequestsSentCount!==sent){
      state.openEditRequestsIncomingCount=incoming;
      state.openEditRequestsSentCount=sent;
      state.openEditRequestsCount=total;
      // Update only header/sidebar badges; do not remount the active screen.
      updateNavCountBadges();
    }
  } catch {
    // Keep last verified counts when a transient network/read error occurs.
  }
}

function setPendingApprovedProposalsCount(count) {
  const normalized = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (state.pendingApprovedProposalsCount !== normalized) {
    state.pendingApprovedProposalsCount = normalized;
    updateNavCountBadges();
  }
}

function syncPendingApprovedProposalsCountFromRows(rows) {
  enforceProposalsAgreementsRoute();
  if (!isAllowedRoute('proposals-agreements')) {
    setPendingApprovedProposalsCount(0);
    return;
  }
  setPendingApprovedProposalsCount(countPendingApprovedProposals(rows));
}

async function refreshPendingApprovedProposalsCount() {
  enforceProposalsAgreementsRoute();
  if (!isAllowedRoute('proposals-agreements')) {
    setPendingApprovedProposalsCount(0);
    return;
  }
  try {
    if (typeof api.proposalsPendingApprovedCount === 'function') {
      setPendingApprovedProposalsCount(await api.proposalsPendingApprovedCount());
      return;
    }
    const data = await api.proposalsAgreements();
    const rows = Array.isArray(data?.rows) ? data.rows : [];
    setPendingApprovedProposalsCount(countPendingApprovedProposals(rows));
  } catch {
    // Keep existing count on transient failures.
  }
}

// Routes that are visually owned by ops-management (share its header + tab bar wrapper).
const OPS_SUB_ROUTES = new Set(['invitations', 'catalog', 'certificates']);

/**
 * If `route` is an ops sub-route, wraps `markup` with the ops-management visual chrome.
 * Requires the ops-management screen to already be in loadedScreens (true in practice,
 * since the user must navigate through ops-management to reach these routes).
 */
function wrapWithOpsIfSubRoute(markup, route) {
  if (!OPS_SUB_ROUTES.has(route)) return markup;
  const opsScreen = loadedScreens.get('operations-management');
  if (!opsScreen?.opsSubRouteWrapperHtml) return markup;
  const is2027 = state.operationsManagement?.period === 'school_2027';
  return opsScreen.opsSubRouteWrapperHtml(route, markup, { is2027 });
}

/**
 * Binds the ops wrapper navigation buttons rendered around sub-route screens.
 * data-route tabs → app:navigate; data-ops-tab tabs → set tab in state + navigate to ops-management.
 */
function bindOpsSubRouteWrapper(screenRoot) {
  const wrapperRoot = screenRoot.querySelector('.ds-ops-sub-route-screen');
  if (!wrapperRoot) return;
  const tabsNav = wrapperRoot.querySelector('.ds-ops-mgmt-tabs');
  if (!tabsNav) return;

  // Route-link tabs (invitations, catalog, certificates)
  tabsNav.querySelectorAll('[data-route]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const r = btn.getAttribute('data-route');
      if (r) document.dispatchEvent(new CustomEvent('app:navigate', { detail: { route: r } }));
    });
  });

  // Internal ops tabs (completion_approval, authorities, workshops) → go to ops-management with that tab
  tabsNav.querySelectorAll('[data-ops-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-ops-tab');
      if (tab) {
        state.operationsManagement = state.operationsManagement || {};
        state.operationsManagement.context = 'operations';
        state.operationsManagement.customTab = '';
        state.operationsManagement.tab = tab;
      }
      document.dispatchEvent(new CustomEvent('app:navigate', { detail: { route: 'operations-management' } }));
    });
  });

  // 2027 custom tabs — added via applyOps2027ToWrapper (click → set activeCustomTab + navigate)
  if (wrapperRoot.dataset.opsYear === '2027') {
    const opsScreen = loadedScreens.get('operations-management');
    if (typeof opsScreen?.applyOps2027ToWrapper === 'function') {
      opsScreen.applyOps2027ToWrapper(wrapperRoot, () => {
        state.operationsManagement = state.operationsManagement || {};
        state.operationsManagement.context = 'operations';
        document.dispatchEvent(new CustomEvent('app:navigate', { detail: { route: 'operations-management' } }));
      }, state);
    }
  }
}

const screenLoaders = {
  [PERSONAL_EDUCATION_ROUTE]: () => import('./screens/personal-education-activities.js').then(m => m.personalEducationActivitiesScreen),
  dashboard: () => import('./screens/dashboard.js').then((m) => m.dashboardScreen),
  activities: () => import('./screens/activities.js').then((m) => m.activitiesScreen),
  week: () => import('./screens/week.js').then((m) => m.weekScreen),
  month: () => import('./screens/month.js').then((m) => m.monthScreen),
  exceptions: () => import('./screens/exceptions.js').then((m) => m.exceptionsScreen),
  instructors: () => import('./screens/instructors.js?v=20261226-instructor-bonus-terms-main-v1').then((m) => m.instructorsScreen),
  'course-scheduling': () => import('./screens/course-scheduling.js?v=20261006-checkpoint-commit-v1').then((m) => m.courseSchedulingScreen),
  'instructor-contacts': () => import('./screens/instructor-contacts.js').then((m) => m.instructorContactsScreen),
  contacts: () => import('./screens/contacts.js').then((m) => m.contactsScreen),
  'end-dates': () => import('./screens/end-dates.js').then((m) => m.endDatesScreen),
  'instructor-calendar': () => import('./screens/instructor-portal/calendar.js').then((m) => m.instructorPortalCalendarScreen),
  'instructor-dashboard': () => import('./screens/instructor-portal/dashboard.js').then((m) => m.instructorDashboardScreen),
  'instructor-work-schedule': () => import('./screens/instructor-portal/work-schedule.js').then((m) => m.instructorWorkScheduleScreen),
  'instructor-reports': () => import('./screens/instructor-portal/reports.js').then((m) => m.instructorReportsScreen),
  'my-data': () => import('./screens/instructor-portal/my-activities.js').then((m) => m.instructorMyActivitiesScreen),
  'instructor-completion-approvals': () => import('./screens/instructor-completion-approvals.js').then((m) => m.instructorCompletionApprovalsScreen),
  'instructor-guidelines': () => import('./screens/instructor-guidelines.js').then((m) => m.instructorGuidelinesScreen),
  'edit-requests': () => import('./screens/edit-requests.js').then((m) => m.editRequestsScreen),
  permissions: () => import('./screens/permissions.js').then((m) => m.permissionsScreen),
  [GEFEN_TENDER_ROUTE]: () => import('./screens/gefen-tender-2027.js').then((m) => m.gefenTenderScreen),
  'admin-home': () => import('./screens/admin-home.js').then((m) => m.adminHomeScreen),
  'admin-settings': () => import('./screens/admin-settings.js').then((m) => m.adminSettingsScreen),
  'admin-lists': () => import('./screens/admin-lists.js').then((m) => m.adminListsScreen),
  archive: () => import('./screens/archive.js').then((m) => m.archiveScreen),
  'proposals-agreements': () => import('./screens/proposals-agreements.js?v=20260912-client-drawer-cleanup-v1').then((m) => m.proposalsAgreementsScreen),
  finance: () => import('./screens/finance.js').then((m) => m.financeScreen),
  invitations: () => import('./screens/invitations.js').then((m) => m.invitationsScreen),
  orders: () => import('./screens/orders.js').then((m) => m.ordersScreen),
  catalog: () => import('./screens/catalog.js').then((m) => m.catalogScreen),
  'personal-reports': () => import('./screens/personal-reports.js').then((m) => m.personalReportsScreen),
  'israa-management': () => import('./screens/israa-management.js').then((m) => m.israaManagementScreen),
  'operations-management': () => import('./screens/operations-management.js').then((m) => m.operationsManagementScreen),
  certificates: () => import('./screens/certificates.js').then((m) => m.certificatesScreen),
  'impact-feedback': () => import('./screens/impact-feedback.js').then((m) => m.impactFeedbackScreen),
  [ACTIVITY_IDEAS_ROUTE]: () => import('./screens/activity-ideas.js').then((m) => m.activityIdeasScreen)
};
const loadedScreens = new Map();
const loadingScreens = new Map();

async function getScreen(route) {
  if (!route) return null;
  if (loadedScreens.has(route)) return loadedScreens.get(route);
  if (loadingScreens.has(route)) return loadingScreens.get(route);
  const loader = screenLoaders[route];
  if (!loader) return null;
  const request = loader()
    .then((screen) => {
      loadedScreens.set(route, screen);
      loadingScreens.delete(route);
      return screen;
    })
    .catch((error) => {
      loadingScreens.delete(route);
      if (isStaleDynamicImportError(error)) void recoverFromStaleBuild();
      throw error;
    });
  loadingScreens.set(route, request);
  return request;
}

function navSidebarHiddenRoutesSet() {
  const list = state?.clientSettings?.navigation?.sidebar_hidden_routes;
  return new Set(Array.isArray(list) ? list : []);
}

const DEFAULT_CONTEXTUAL_ROUTES = ['week', 'month', 'instructors', 'end-dates', 'exceptions'];

function navContextualRoutesSet() {
  const list = state?.clientSettings?.navigation?.contextual_only_routes;
  return new Set(Array.isArray(list) ? list : DEFAULT_CONTEXTUAL_ROUTES);
}

function navDisabledRoutesSet(settings = state.clientSettings) {
  const list = settings?.navigation?.disabled_routes;
  return new Set(Array.isArray(list) ? list : []);
}

const ACTIVE_INSTRUCTOR_EMP_IDS = new Set(['1525', '1527', '1502', '1507', '1509', '1500', '1503', '1511']);
function isActiveInstructorPilotUser(user = state?.user || {}) {
  return [user.emp_id, user.employee_id, user.user_id].map((v) => String(v || '').trim()).some((id) => ACTIVE_INSTRUCTOR_EMP_IDS.has(id));
}
function instructorOnlyRoutes() {
  const routes = ['instructor-dashboard', 'instructor-work-schedule', 'instructor-calendar', 'my-data', 'instructor-completion-approvals', 'instructor-guidelines', 'impact-feedback', 'edit-requests'];
  return hasActivityIdeasAccess(state?.user) ? [...routes, ACTIVITY_IDEAS_ROUTE] : routes;
}

const INSTRUCTOR_MOBILE_NAV = [
  // Keep the instructor's three daily destinations visible without horizontal scrolling.
  { route: 'instructor-calendar', short: 'לוח שנה', icon: '📅' },
  { route: null, short: 'נוכחות', icon: '✅', externalUrl: config.instructorAttendanceUrl },
  { route: 'impact-feedback', short: 'משובים', icon: '📝' },
  { route: 'my-data', short: 'פעילויות', icon: '📋' },
  { route: 'edit-requests', short: 'אישורים', icon: '✅' },
  { route: null, short: 'מצגות', icon: '📂', externalUrlBlank: config.instructorPresentationsUrl },
  { route: 'instructor-dashboard', short: 'בית', icon: '🏠' }
];

function instructorBottomNavHtml(currentRoute) {
  const buttons = INSTRUCTOR_MOBILE_NAV.map(({ route, short, icon, externalUrl, externalUrlBlank }) => {
    if (externalUrlBlank) {
      return `<button type="button" class="instructor-bottom-nav__btn" data-external-url-blank="${escapeHtml(externalUrlBlank)}" aria-label="${escapeHtml(short)}"><span class="instructor-bottom-nav__icon" aria-hidden="true">${icon}</span><span class="instructor-bottom-nav__label">${escapeHtml(short)}</span></button>`;
    }
    if (externalUrl) {
      return `<button type="button" class="instructor-bottom-nav__btn" data-external-url="${escapeHtml(externalUrl)}" aria-label="${escapeHtml(short)}"><span class="instructor-bottom-nav__icon" aria-hidden="true">${icon}</span><span class="instructor-bottom-nav__label">${escapeHtml(short)}</span></button>`;
    }
    return `<button type="button" class="instructor-bottom-nav__btn${route === currentRoute ? ' is-active' : ''}" data-route="${route}" aria-label="${escapeHtml(screenLabels[route] || short)}"><span class="instructor-bottom-nav__icon" aria-hidden="true">${icon}</span><span class="instructor-bottom-nav__label">${escapeHtml(short)}${route === 'edit-requests' ? approvalNavigationBadges({incoming:state.openEditRequestsIncomingCount,sent:state.openEditRequestsSentCount,tasks:state.notificationTaskCount,unread:state.notificationUnreadCount}) : ''}</span></button>`;
  }).join('');
  return `<nav class="instructor-bottom-nav" aria-label="ניווט מדריך">${buttons}</nav>`;
}

function isAdminRole(user = state?.user || {}) {
  return String(user?.role || '').trim().toLowerCase() === 'admin';
}

const INSTRUCTOR_PERSONAL_ROUTES = new Set([
  'my-data', 'instructor-dashboard', 'instructor-calendar', 'instructor-work-schedule',
  'instructor-completion-approvals', 'instructor-guidelines'
]);

function routeAllowedByRole(route, user = state?.user || {}) {
  if (route === GEFEN_TENDER_ROUTE) return hasPersonalGefenTenderAccess(user);
  if (route === PERSONAL_EDUCATION_ROUTE) return isPersonalEducationViewer(user);
  const instructor = String(user?.role || '').trim() === 'instructor';
  if (route === 'instructor-reports') return false;
  if (INSTRUCTOR_PERSONAL_ROUTES.has(route)) return instructor;
  if (route === 'impact-feedback') return canViewImpactFeedback(user) || isFeedbackInstructor(user);
  if (route === ACTIVITY_IDEAS_ROUTE) return hasActivityIdeasAccess(user);
  return true;
}

function applySettingsToRoutes(routes, settings = state.clientSettings) {
  if (String(state?.user?.role || '').trim() === 'instructor') return instructorOnlyRoutes();
  if (SUPABASE_READONLY_CUTOVER) {
    const seen = new Set();
    return SUPABASE_READONLY_ROUTES.filter((route) => {
      if (seen.has(route)) return false;
      if (!screenLoaders[route]) return false;
      seen.add(route);
      return true;
    });
  }
  const blocked = navDisabledRoutesSet(settings);
  const seen = new Set();
  const baseRoutes = Array.isArray(routes) ? [...routes] : [];
  return baseRoutes
    .map((route) => (route === 'orders' ? 'invitations' : route))
    .filter((route) => {
      if (!route || blocked.has(route) || (route === 'invitations' && blocked.has('orders')) || seen.has(route)) return false;
      if (!routeAllowedByRole(route)) return false;
      if (!screenLoaders[route]) return false;
      seen.add(route);
      return true;
    });
}

function effectiveRoutes() {
  const routes = Array.isArray(state.effectiveRoutes) && state.effectiveRoutes.length ? state.effectiveRoutes : (Array.isArray(state.routes) ? state.routes : []);
  const available = withPersonalEducationRoute(routes, state.user);
  if (hasPersonalGefenTenderAccess(state.user) && !available.includes(GEFEN_TENDER_ROUTE)) {
    return [...available, GEFEN_TENDER_ROUTE];
  }
  return available;
}

function currentUserRoutesForAccess() {
  if (Array.isArray(state?.user?.routes)) return state.user.routes;
  return effectiveRoutes();
}

function hasActivitiesRouteAccess() {
  const user = state?.user || {};
  const permissions = user.permissions && typeof user.permissions === 'object' ? user.permissions : {};
  const role = String(user.role || '').trim();
  const displayRole = String(user.display_role || '').trim();
  const routes = currentUserRoutesForAccess();
  const hasActivitiesAccess = hasPermission(user, 'view_activities');
  console.info('[activities-access]', {
    username: user.username,
    role,
    displayRole,
    permissions,
    routes,
    hasActivitiesAccess,
    reasonDenied: hasActivitiesAccess ? '' : 'view_activities is not granted'
  });
  return hasActivitiesAccess;
}

/**
 * Routes that are permanently disabled regardless of user permissions.
 * Any attempt to navigate to these is silently redirected to dashboard (or the first allowed route).
 */
const PERMANENTLY_DISABLED_ROUTES = new Set([]);

function redirectIfDisabledRoute() {
  if (!PERMANENTLY_DISABLED_ROUTES.has(state.route)) return;
  const fallback = effectiveRoutes().includes('dashboard') ? 'dashboard' : (effectiveRoutes()[0] || 'dashboard');
  state.route = fallback;
}

function isAllowedRoute(route) {
  if (!state.permissionsReady && !SUPABASE_READONLY_CUTOVER) return false;
  if (PERMANENTLY_DISABLED_ROUTES.has(route)) return false;
  if (!routeAllowedByRole(route)) return false;
  if (isAssociationChairViewer(state?.user)) {
    if (!ASSOCIATION_CHAIR_ROUTES.includes(route)) return false;
    if (route === 'impact-feedback') return canViewImpactFeedback(state.user);
    return effectiveRoutes().includes(route) || (route === 'activities' && hasActivitiesRouteAccess());
  }
  if (route === 'activities' && hasActivitiesRouteAccess()) return true;
  return !!route && effectiveRoutes().includes(route);
}

function readRequestedRouteFromUrl() {
  try {
    return String(new URL(window.location.href).searchParams.get('route') || '').trim();
  } catch {
    return '';
  }
}

/** Deep links from catalog.html (?route=catalog) or sessionStorage after redirect. */
function consumePendingRouteFromUrlOrSession() {
  let pending = readRequestedRouteFromUrl();
  if (!pending) {
    try {
      pending = String(sessionStorage.getItem('dashboard_pending_route') || '').trim();
    } catch {
      pending = '';
    }
  }
  if (!pending) return;
  // A stale deep link must not replace the instructor portal's first screen.
  // Normal in-session navigation still uses app:navigate and is unaffected.
  if (String(state?.user?.role || '').trim() === 'instructor' && !hasMountedAuthenticatedShell && pending !== ACTIVITY_IDEAS_ROUTE) {
    try { sessionStorage.removeItem('dashboard_pending_route'); } catch { /* ignore */ }
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('route');
      window.history.replaceState({}, '', url);
    } catch { /* ignore */ }
    return;
  }
  if (!state.token || !effectiveRoutes().length) {
    try { sessionStorage.setItem('dashboard_pending_route', pending); } catch { /* ignore */ }
    return;
  }
  try { sessionStorage.removeItem('dashboard_pending_route'); } catch { /* ignore */ }
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('route')) {
      url.searchParams.delete('route');
      window.history.replaceState({}, '', url);
    }
  } catch { /* ignore */ }
  if (pending === 'orders') pending = 'invitations';
  if (isAllowedRoute(pending)) {
    state.route = pending;
    saveRoutesToStorage(state.routes, pending, state.clientSettings);
  }
}

function resolveAllowedDefaultRoute(preferred, routes) {
  if (SUPABASE_READONLY_CUTOVER) {
    return SUPABASE_READONLY_ROUTES[0];
  }
  const knownRoutes = Array.isArray(routes) ? routes.filter((r) => !!screenLoaders[r] && !PERMANENTLY_DISABLED_ROUTES.has(r) && routeAllowedByRole(r)) : [];
  if (preferred && screenLoaders[preferred] && knownRoutes.includes(preferred)) return preferred;
  return knownRoutes[0] || '';
}

function resolveInitialAuthenticatedRoute(preferred, routes) {
  if (!SUPABASE_READONLY_CUTOVER && withPersonalEducationRoute(routes, state.user).includes(PERSONAL_EDUCATION_ROUTE)) return PERSONAL_EDUCATION_ROUTE;
  if (String(state?.user?.role || '').trim() === 'instructor' && routes?.includes?.('instructor-dashboard')) {
    setGlobalActivityPeriod(ACTIVE_ACTIVITY_SEASON);
    return 'instructor-dashboard';
  }
  return resolveAllowedDefaultRoute(preferred, routes);
}

function resolveAuthenticatedRoute(preferred, routes = effectiveRoutes()) {
  const available = withPersonalEducationRoute(routes, state.user);
  const knownRoutes = Array.isArray(available)
    ? available.filter((r) => !!screenLoaders[r] && !PERMANENTLY_DISABLED_ROUTES.has(r) && routeAllowedByRole(r))
    : [];
  if (preferred && preferred !== 'login' && knownRoutes.includes(preferred)) return preferred;
  if (knownRoutes.includes('dashboard')) return 'dashboard';
  return resolveAllowedDefaultRoute('', knownRoutes);
}

function bootstrapSupabaseReadonlySession() {
  if (!SUPABASE_READONLY_CUTOVER) return;
  if (!state.token) {
    setSession({
      token: 'supabase-readonly',
      user: {
        user_id: 'supabase-readonly',
        display_role: 'viewer',
        full_name: 'Supabase Readonly'
      }
    });
  }
  state.routes = [...SUPABASE_READONLY_ROUTES];
  state.effectiveRoutes = [...SUPABASE_READONLY_ROUTES];
  if (!SUPABASE_READONLY_ROUTES.includes(state.route)) {
    state.route = SUPABASE_READONLY_ROUTES[0];
  }
}

function systemNameRaw() {
  return String(state?.clientSettings?.system_name || 'Dashboard Taasiyeda').trim() || 'Dashboard Taasiyeda';
}

function systemNameDisplay() {
  const raw = systemNameRaw();
  if (raw === 'Dashboard Taasiyeda') return 'דשבורד תעשיידע';
  return raw;
}

function repairHebrewMojibake(value) {
  const raw = value == null ? '' : String(value);
  if (!raw) return '';
  const hasHebrew = /[\u0590-\u05FF]/.test(raw);
  const looksBroken = /[×�□]/.test(raw);
  if (hasHebrew && !looksBroken) return raw;
  if (!looksBroken) return raw;
  try {
    const latin1Bytes = Uint8Array.from(Array.from(raw), (ch) => ch.charCodeAt(0) & 0xff);
    const repaired = new TextDecoder('utf-8', { fatal: true }).decode(latin1Bytes).trim();
    if (/[\u0590-\u05FF]/.test(repaired)) return repaired;
  } catch (_) {
    // Keep original value if decoding fails.
  }
  return raw.replace(/[�□]/g, '').trim();
}

function shellUserDisplayName() {
  const user = state.user || {};
  const displayName = [user.full_name, user.name, user.email, user.auth_email]
    .map((value) => repairHebrewMojibake(value).trim())
    .find(Boolean);
  return escapeHtml(displayName || 'משתמש');
}


function proposalsNavCount() {
  const stored = Number(state.pendingApprovedProposalsCount);
  if (Number.isFinite(stored) && stored > 0) return stored;
  const entry = state.screenDataCache?.['proposals-agreements'];
  const rows = Array.isArray(entry?.data?.rows) ? entry.data.rows : [];
  if (rows.length) return countPendingApprovedProposals(rows);
  return Number.isFinite(stored) ? stored : 0;
}

function exceptionsNavCount() {
  const entry = state.screenDataCache?.exceptions;
  const instances = Array.isArray(entry?.data?.exceptionInstances) ? entry.data.exceptionInstances : [];
  const uniqueInstanceActivities = uniqueExceptionActivityCount(instances);
  if (uniqueInstanceActivities > 0) return uniqueInstanceActivities;
  const rows = Array.isArray(entry?.data?.rows) ? entry.data.rows : [];
  const uniqueRowActivities = uniqueExceptionActivityCount(rows);
  if (uniqueRowActivities > 0) return uniqueRowActivities;
  const explicit = Number(
    entry?.data?.uniqueExceptionActivities ??
    entry?.data?.summary?.uniqueExceptionActivities ??
    entry?.data?.summary?.operational_gaps_unique_count ??
    entry?.data?.totalExceptionRows ??
    entry?.data?.summary?.totalExceptionRows ??
    entry?.data?.summary?.total_exception_rows
  );
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const dashboardKey = buildScreenDataCacheKey('dashboard', state);
  const dashboardEntry = state.screenDataCache?.[dashboardKey] || state.screenDataCache?.dashboard;
  const dashboardCount = Number(
    dashboardEntry?.data?.summary?.uniqueExceptionActivities ??
    dashboardEntry?.data?.summary?.operational_gaps_unique_count ??
    dashboardEntry?.data?.summary?.totalExceptionRows ??
    dashboardEntry?.data?.summary?.total_exception_rows
  );
  return Number.isFinite(dashboardCount) && dashboardCount > 0 ? dashboardCount : 0;
}

function navLabelHtmlForRoute(route) {
  const baseLabel = screenLabels[route] || 'מסך';
  if (route === 'edit-requests') {
    return escapeHtml(baseLabel)+approvalNavigationBadges({
      incoming: state.openEditRequestsIncomingCount, sent: state.openEditRequestsSentCount,
      tasks: state.notificationTaskCount, unread: state.notificationUnreadCount,
      legacyTotal: state.openEditRequestsCount
    });
  }
  if (route === 'proposals-agreements') {
    const count = proposalsNavCount();
    const label = escapeHtml(baseLabel);
    if (!Number.isFinite(count) || count <= 0) return label;
    const safeCount = escapeHtml(String(count));
    return `${label} <span class="ds-nav-count-badge ds-nav-count-badge--proposals-pending" aria-label="${safeCount} הצעות מחיר מאושרות ממתינות לשליחה">${safeCount}</span>`;
  }
  const label = escapeHtml(navLabelForRoute(route));
  if (route !== 'exceptions') return label;
  const count = exceptionsNavCount();
  if (!Number.isFinite(count) || count <= 0) return label;
  const safeCount = escapeHtml(String(count));
  return `${label} <span class="ds-nav-count-badge" aria-label="${safeCount} חריגות">(${safeCount})</span>`;
}

function updateNavCountBadges() {
  if (typeof document === 'undefined') return;
  ['exceptions', 'edit-requests', 'proposals-agreements'].forEach((route) => {
    document.querySelectorAll(`[data-route="${route}"] .ds-act-nav-item__label, [data-act-subnav="${route}"] .ds-act-nav-item__label`).forEach((node) => {
      node.innerHTML = navLabelHtmlForRoute(route);
    });
    document.querySelectorAll(`.instructor-bottom-nav__btn[data-route="${route}"]`).forEach((node) => {
      const label = node.querySelector('.instructor-bottom-nav__label');
      if (label) label.innerHTML = navLabelHtmlForRoute(route);
    });
    document.querySelectorAll(`.shell-nav__btn[data-route="${route}"]`).forEach((node) => {
      node.innerHTML = navLabelHtmlForRoute(route);
    });
  });
}

function updateExceptionNavCount() {
  updateNavCountBadges();
}

function shellUserRoleLine() {
  const user = state.user || {};
  const code = String(user.role || '').trim();
  const rawDisplayRole = repairHebrewMojibake(user.display_role).trim();
  if (rawDisplayRole && (!code || rawDisplayRole.toLowerCase() !== code.toLowerCase())) {
    return escapeHtml(rawDisplayRole);
  }
  const sheetLabel = repairHebrewMojibake(user.display_role_label).trim();
  if (sheetLabel && (!code || sheetLabel.toLowerCase() !== code.toLowerCase())) {
    return escapeHtml(sheetLabel);
  }
  const r2 = repairHebrewMojibake(user.display_role2).trim();
  if (r2) return escapeHtml(r2);
  return escapeHtml(repairHebrewMojibake(hebrewRole(code)));
}

// מסכים אלו מגיעים מניווט גריד בלבד — לא מוצגים בסרגל הצד
const ACTIVITIES_CHILD_ROUTES = new Set(['week', 'month', 'instructors', 'course-scheduling', 'end-dates', 'exceptions', 'instructor-contacts', 'archive', 'contacts', 'edit-requests']);

function enforceProposalsAgreementsRoute() {
  if (!state.token || !state.user) return;
  if (!screenLoaders['proposals-agreements']) return;
  if ((state.effectiveRoutes || []).includes('proposals-agreements')) return;
  if (hasPermission(state.user, 'view_proposals_agreements')) {
    state.effectiveRoutes = [...(state.effectiveRoutes || []), 'proposals-agreements'];
    state.routes = state.effectiveRoutes;
  }
}

function enforceCourseSchedulingRoute() {
  if (!state.token || !hasPermission(state?.user, 'view_operations_scheduling')) return;
  if (!(state.effectiveRoutes || []).includes('course-scheduling')) state.effectiveRoutes = [...(state.effectiveRoutes || []), 'course-scheduling'];
  state.routes = state.effectiveRoutes;
}

// Admin/Israa retain their management view; instructors use the same route with restricted data.
function enforceImpactFeedbackRoute() {
  const current = Array.isArray(state.effectiveRoutes) ? state.effectiveRoutes : [];
  if (!state.token || !(canViewImpactFeedback(state.user) || isFeedbackInstructor(state.user))) {
    const withoutFeedback = current.filter((route) => route !== 'impact-feedback');
    state.effectiveRoutes = withoutFeedback;
    state.routes = withoutFeedback;
    return;
  }
  if (!current.includes('impact-feedback')) state.effectiveRoutes = [...current, 'impact-feedback'];
  state.routes = state.effectiveRoutes;
}

// The server grants the module per user (assigned instructor, approver or tracker); the route is only added for them.
function enforceActivityIdeasRoute() {
  const current = Array.isArray(state.effectiveRoutes) ? state.effectiveRoutes : [];
  const allowed = !!state.token && hasActivityIdeasAccess(state.user);
  if (allowed === current.includes(ACTIVITY_IDEAS_ROUTE)) return;
  state.effectiveRoutes = allowed ? [...current, ACTIVITY_IDEAS_ROUTE] : current.filter((route) => route !== ACTIVITY_IDEAS_ROUTE);
  state.routes = state.effectiveRoutes;
}

// מסכי ניהול — נגישים למי שיש לו הרשאה, אך לא מוצגים בסרגל הצד
const ADMIN_SIDEBAR_HIDDEN_ROUTES = new Set(['admin-home', 'admin-settings', 'admin-lists', 'invitations', 'catalog', 'certificates', 'operations-management']);

function shell(content) {
  enforceProposalsAgreementsRoute();
  enforceCourseSchedulingRoute();
  enforceImpactFeedbackRoute();
  enforceActivityIdeasRoute();
  const hiddenSet = navSidebarHiddenRoutesSet();
  const contextualSet = navContextualRoutesSet();
  const isAdminUser = state?.user?.role === 'admin';
  const isInstructorUser = String(state?.user?.role || '').trim() === 'instructor';
  // לאדמין: הנתונים שלי — מוסתר לחלוטין; הרשאות — בסרגל בלבד
  const adminSidebarExclude = isAdminUser && !isActiveInstructorPilotUser() ? new Set(['my-data']) : new Set();
  const instructorSidebarItems = [
    { route: 'instructor-dashboard', label: 'לוח בקרה' },
    { route: 'my-data', label: 'הפעילויות שלי' },
    { route: 'instructor-calendar', label: 'לוח שנה' },
    { label: 'מערכת נוכחות', externalUrl: config.instructorAttendanceUrl },
    { label: 'מצגות', externalUrlBlank: config.instructorPresentationsUrl },
    { route: 'impact-feedback', label: 'משובים' },
    ...(hasActivityIdeasAccess(state?.user) ? [{ route: ACTIVITY_IDEAS_ROUTE, label: 'אישור רעיונות' }] : [])
  ];
  // Feedback viewers must see the route in the main sidebar even if legacy
  // user-specific navigation settings still mark it hidden/contextual.
  // This is limited to authorized users; the feedback server enforces read-only.
  const regularNav = effectiveRoutes()
    .filter((route) =>
      routeAllowedByRole(route) && !(isAdminUser && ['impact-feedback', ACTIVITY_IDEAS_ROUTE].includes(route)) && (
        route === 'impact-feedback' || route === PERSONAL_EDUCATION_ROUTE || route === GEFEN_TENDER_ROUTE || (
          !hiddenSet.has(route) &&
          !contextualSet.has(route) &&
          !ACTIVITIES_CHILD_ROUTES.has(route) &&
          !ADMIN_SIDEBAR_HIDDEN_ROUTES.has(route) &&
          !adminSidebarExclude.has(route)
        )
      )
    )
    .map(
      (route) =>
        `<button type="button" class="shell-nav__btn ${route === state.route ? 'is-active' : ''}" data-route="${route}">${navLabelHtmlForRoute(route)}</button>`
    )
    .join('');
  const instructorNav = instructorSidebarItems.map((item) => {
    const target = item.externalUrl
      ? `data-external-url="${escapeHtml(item.externalUrl)}"`
      : item.externalUrlBlank
        ? `data-external-url-blank="${escapeHtml(item.externalUrlBlank)}"`
        : `data-route="${escapeHtml(item.route)}"`;
    return `<button type="button" class="shell-nav__btn ${item.route === state.route ? 'is-active' : ''}" ${target}>${escapeHtml(item.label)}</button>`;
  }).join('');
  const nav = isInstructorUser ? instructorNav : regularNav;
  const posterPlacement = posterNavigationPlacement(state.user);
  const posterNavBtn = !isAdminUser && ['admin-management', 'manager-sidebar', 'instructor-spacetech', 'logo-management'].includes(posterPlacement)
    ? '<button type="button" class="shell-nav__btn" data-poster-manager-nav="true">פוסטרים</button>'
    : '';
  const attendanceNavBtn = isAdminUser
      ? `<button type="button" class="shell-nav__btn" data-external-url="/dashboard_system/attendance/">👥 נוכחות</button>`
      : '';

  const displayName = shellUserDisplayName();
  const roleLine = shellUserRoleLine();
  const drawerClass = isMobileNavOpen ? ' is-mobile-nav-open' : '';
  const drawerHidden = !isDesktopViewport() && !isMobileNavOpen ? 'true' : 'false';
  const drawerExpanded = isMobileNavOpen ? 'true' : 'false';

  const systemName = escapeHtml(systemNameDisplay());

  const HEADER_ALWAYS_EXCLUDE = new Set(['instructor-contacts', 'proposals-agreements', 'week', 'month']);
  const adminHeaderExclude = isAdminUser ? new Set(['operations', ...(isActiveInstructorPilotUser() ? [] : ['my-data']), 'permissions']) : new Set();
  const hasUnifiedClientFile = effectiveRoutes().includes('proposals-agreements');
  const headerNavHtml = headerNavGridHtml({
    route: state.route,
    routes: effectiveRoutes().filter((r) => routeAllowedByRole(r) && !adminHeaderExclude.has(r) && !HEADER_ALWAYS_EXCLUDE.has(r) && !(hasUnifiedClientFile && r === 'contacts')),
    operationsManagement: state.operationsManagement
  }, { exceptions: exceptionsNavCount(), editRequests: Number(state.openEditRequestsCount) || 0,
      editRequestsIncoming: Number(state.openEditRequestsIncomingCount) || 0,
      editRequestsSent: Number(state.openEditRequestsSentCount) || 0,
      notificationTasks: state.notificationTaskCount, notificationUnread: state.notificationUnreadCount });
  const headerTechHtml = '';
  const instructorMobileHeader = isInstructorUser
    ? `<div class="shell-top__instr-meta"><span class="shell-top__instr-user">${displayName}</span><button type="button" class="shell-logout-btn shell-logout-btn--mobile" aria-label="התנתקות" title="התנתקות"><span aria-hidden="true">⏻</span></button></div>`
    : '';
  const instructorBottomNav = isInstructorUser ? instructorBottomNavHtml(state.route) : '';

  return `
    <div class="app-shell${drawerClass}${isInstructorUser ? ' app-shell--instructor' : ''} route-${escapeHtml(String(state.route || ''))}" data-current-route="${escapeHtml(String(state.route || ''))}" dir="rtl">
      <button type="button" class="shell-backdrop" data-mobile-close aria-label="סגירת תפריט"></button>
      <aside class="shell-sidebar${isInstructorUser ? ' shell-sidebar--instructor' : ''}" aria-label="ניווט ראשי" id="mobileNavDrawer" aria-hidden="${drawerHidden}">
        <div class="shell-sidebar__mobile-head">
          <span class="shell-sidebar__mobile-brand">${systemName}</span>
          <button type="button" class="shell-close-btn" data-mobile-close aria-label="סגירת תפריט">✕</button>
        </div>
        <div class="shell-brand">
          <img class="shell-brand__mark" src="${systemLogoSrc}" alt="" width="120" height="52" decoding="async" />
          <div class="shell-sidebar__user" aria-label="משתמש מחובר">
            <span class="shell-sidebar__user-name">${displayName}</span>
            <span class="shell-sidebar__user-role">${roleLine}</span>
          </div>
        </div>
        <hr class="shell-sidebar__divider" />
        <nav class="shell-nav">${nav}${posterNavBtn}${attendanceNavBtn}</nav>
        <div class="shell-sidebar__footer" dir="rtl">
          ${isInstructorUser ? '' : `<div class="shell-period-wrap" data-global-period-wrap>
            <button type="button" class="shell-period-btn" data-global-period-toggle aria-haspopup="listbox" aria-expanded="false" aria-label="תקופת פעילות גלובלית" title="${escapeHtml(globalActivityPeriodFullLabel(state.activityPeriodTab))}">${escapeHtml(globalActivityPeriodLabel(state.activityPeriodTab))}</button>
            <div class="shell-period-menu" data-global-period-menu hidden role="listbox" aria-label="בחירת תקופת פעילות">
              ${globalActivityPeriodOptions().map((option) => `<button type="button" class="shell-period-option${normalizeGlobalActivityPeriod(state.activityPeriodTab) === option.value ? ' is-active' : ''}" data-global-period-option="${escapeHtml(option.value)}" role="option" aria-selected="${normalizeGlobalActivityPeriod(state.activityPeriodTab) === option.value ? 'true' : 'false'}"><span>${escapeHtml(option.label)}</span><strong>${escapeHtml(option.shortLabel)}</strong></button>`).join('')}
            </div>
          </div>`}
          <div class="ds-accent-picker-wrap" data-accent-picker-wrap>
            <button type="button" class="ds-accent-picker-btn" data-accent-picker-btn aria-label="צבע ממשק" title="צבע ממשק"></button>
            <div class="ds-accent-picker-popover" data-accent-picker-popover hidden>
              <button type="button" class="ds-accent-swatch" data-accent-swatch data-accent="blue" style="background:#1a3358" title="כחול"></button>
              <button type="button" class="ds-accent-swatch" data-accent-swatch data-accent="green" style="background:#166534" title="ירוק"></button>
              <button type="button" class="ds-accent-swatch" data-accent-swatch data-accent="purple" style="background:#5b21b6" title="סגול"></button>
              <button type="button" class="ds-accent-swatch" data-accent-swatch data-accent="red" style="background:#c62828" title="אדום"></button>
              <button type="button" class="ds-accent-swatch" data-accent-swatch data-accent="gray" style="background:#334155" title="אפור"></button>
              <button type="button" class="ds-accent-swatch" data-accent-swatch data-accent="pink" style="background:#d94f70" title="ורוד"></button>
              <button type="button" class="ds-accent-swatch" data-accent-swatch data-accent="cyan" style="background:#0292b7" title="תכלת"></button>
            </div>
          </div>
          <button type="button" class="shell-logout-btn shell-logout-btn--sidebar" id="logoutBtn" aria-label="התנתקות" title="התנתקות">
            <span aria-hidden="true">⏻</span>
          </button>
        </div>
      </aside>
      <div class="shell-main">
        <header class="shell-top">
          <div class="shell-top__start">
            <button
              type="button"
              class="shell-menu-btn"
              id="mobileMenuBtn"
              aria-controls="mobileNavDrawer"
              aria-expanded="${drawerExpanded}"
              aria-label="פתיחת תפריט ניווט"
            >
              <span aria-hidden="true">☰</span>
            </button>
            <p class="shell-top__mobile-brand">${screenLabels[state.route] || systemName}</p>
          </div>
          ${headerNavHtml}
          <div class="shell-top__end">
            ${instructorMobileHeader}
            ${headerTechHtml}
          </div>
        </header>
        <div class="shell-stage">
          <div id="screenRoot" class="screen-root">${content}</div>
        </div>
      </div>
      ${instructorBottomNav}
    </div>
  `;
}

function shellPermissions() {
  return JSON.stringify([screenCacheStorageKey(), state.user?.role, state.user?.permissions, effectiveRoutes(), state.clientSettings?.navigation]);
}

function paintShell(content) {
  app.innerHTML = shell(content);
  mountedShellPermissions = shellPermissions();
}

function renderShellLoadingImmediately() {
  if (!state.token || !effectiveRoutes().length) return;
  if (document.querySelector('.app-shell #screenRoot')) return;
  paintShell(screenLoadingMarkup());
  bindShell();
  bindAccentPickerOnce();
  applyGlobalAccent(accentNameFromStorage(state.clientSettings));
  if (loginPerfStartMs > 0 && !loginShellPerfReported) {
    loginShellPerfReported = true;
    reportPerfMilestone('login_shell_visible', performance.now() - loginPerfStartMs);
  }
}

function setMobileNavOpen(open) {
  isMobileNavOpen = !!open;
  document.body.classList.toggle('is-shell-nav-open', isMobileNavOpen && !isDesktopViewport());
  const shellNode = document.querySelector('.app-shell');
  if (!shellNode) return;
  shellNode.classList.toggle('is-mobile-nav-open', isMobileNavOpen);
  const drawer = shellNode.querySelector('.shell-sidebar');
  if (drawer) {
    const nextAriaHidden = !isDesktopViewport() && !isMobileNavOpen ? 'true' : 'false';
    // Move focus out of the sidebar before aria-hiding it; otherwise the browser
    // logs "Blocked aria-hidden on an element because its descendant retained focus".
    if (nextAriaHidden === 'true' && drawer.contains(document.activeElement)) {
      const menuBtn = shellNode.querySelector('#mobileMenuBtn');
      if (menuBtn) {
        menuBtn.focus({ preventScroll: true });
      } else if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    }
    drawer.setAttribute('aria-hidden', nextAriaHidden);
  }
  const menuBtn = shellNode.querySelector('#mobileMenuBtn');
  if (menuBtn) {
    menuBtn.setAttribute('aria-expanded', isMobileNavOpen ? 'true' : 'false');
  }
}

function closeMobileNav() {
  if (!isMobileNavOpen) return;
  setMobileNavOpen(false);
}

function buildScreenDataCacheKey(route, cacheState = state) {
  const activityPeriod = normalizeGlobalActivityPeriod(cacheState?.activityPeriodTab || 'regular');
  // Projection/version stamp so 2026/2027 and list-shape changes never share one cache entry.
  // Bump when activities list projection columns change so stale
  // cached rows without the new fields are not reused.
  const projection = 'p4';
  // p5: price is included in activity list rows (required by price presence filter).
  // p4 and older activity caches omit price, so must not be reused.
  const activitiesProjection = 'p5';
  const withActivityPeriod = (base) => `${base}:period:${activityPeriod}:proj:${projection}`;
  if (route === 'activities') {
    return `activities:periods:proj:${activitiesProjection}`;
  }
  if (route === 'dashboard') {
    const ym = cacheState.dashboardMonthYm && /^\d{4}-\d{2}$/.test(cacheState.dashboardMonthYm) ? cacheState.dashboardMonthYm : 'default';
    return withActivityPeriod(`dashboard:${ym}`);
  }
  if (route === 'archive') {
    const archivePeriod = normalizeGlobalActivityPeriod(cacheState?.archiveActivityPeriod || activityPeriod);
    return `archive:period:${archivePeriod}:proj:${projection}`;
  }
  if (route === 'week') {
    return withActivityPeriod(`week:${cacheState.weekOffset || 0}`);
  }
  if (route === 'month') {
    const ym = cacheState.monthYm && /^\d{4}-\d{2}$/.test(cacheState.monthYm) ? cacheState.monthYm : 'current';
    return withActivityPeriod(`month:${ym}`);
  }
  if (route === 'exceptions') {
    return withActivityPeriod(route);
  }
  if (route === 'end-dates') {
    return withActivityPeriod('end-dates');
  }
  if (['operations-management', 'instructor-completion-approvals'].includes(route)) {
    return withActivityPeriod(route);
  }
  if (route === 'proposals-agreements') {
    return `proposals-agreements:list:proj:${projection}`;
  }
  if (route === 'contacts') {
    return `contacts:list:proj:${projection}`;
  }
  if (route === 'instructors') {
    return withActivityPeriod('instructors:list');
  }
  return `${route}:proj:${projection}`;
}

function screenDataCacheKey() {
  return buildScreenDataCacheKey(state.route, state);
}

/**
 * מסכים שבהם הנתונים משתנים לעיתים תכופות — TTL קצר יותר.
 * שאר המסכים מקבלים TTL של 15 דקות.
 */
const SCREEN_CACHE_TTL_MS = {
  [PERSONAL_EDUCATION_ROUTE]: 60 * 1000,
  dashboard: 5 * 60 * 1000,
  activities: 5 * 60 * 1000,
  week: 8 * 60 * 1000,
  month: 8 * 60 * 1000,
  exceptions: 8 * 60 * 1000,
  'proposals-agreements': 2 * 60 * 1000,
};
const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;

function screenCacheTtl() {
  return SCREEN_CACHE_TTL_MS[state.route] ?? DEFAULT_CACHE_TTL_MS;
}
const MEMORY_ONLY_CACHE_PREFIXES = [
  'education-activities:',
  'activityDetail:',
  'operations:',
  'proposals-agreements',
  'contacts'
];

const PROPOSALS_RELATED_CACHE_PREFIXES = ['proposals-agreements', 'contacts'];

function purgeProposalsRelatedCaches() {
  noteRouteLoadInvalidation();
  const deletedKeys = [];
  Object.keys(state.screenDataCache || {}).forEach((key) => {
    if (PROPOSALS_RELATED_CACHE_PREFIXES.some((prefix) => key === prefix || key.startsWith(`${prefix}:`))) {
      delete state.screenDataCache[key];
      deletedKeys.push(key);
    }
  });
  const persistedKeys = deletePersistedCacheByPrefixes(PROPOSALS_RELATED_CACHE_PREFIXES);
  deletedKeys.push(...persistedKeys.filter((key) => !deletedKeys.includes(key)));
  deletedKeys.forEach((key) => persistCacheDelete(key));
  if (deletedKeys.length) {
    // eslint-disable-next-line no-console
    console.info('[proposals-cache-purge]', { deletedKeys });
  }
}

function purgeScreenCacheEntry(cacheKey) {
  if (!cacheKey) return;
  noteRouteLoadInvalidation();
  delete state.screenDataCache[cacheKey];
  persistCacheDelete(cacheKey);
}

function logProposalsAgreementsContactOptions(data) {
  const options = Array.isArray(data?.contactOptions) ? data.contactOptions : [];
  // eslint-disable-next-line no-console
  console.info('[pa-data-contact-options]', {
    total: options.length,
    authorities: options.filter((c) => c._catalog_source === 'authorities').length,
    schools: options.filter((c) => c._catalog_source === 'schools').length,
    sampleAuthority: options.find((c) => c._catalog_source === 'authorities')
  });
}

const MAX_PERSISTED_CACHE_ENTRY_BYTES = 80000;
// Activities stores all rows (no slice); allow up to 400 KB so large deployments fit.
// localStorage quota is 5–10 MB per origin; other cache entries are small (<80 KB each).
const MAX_PERSISTED_ACTIVITIES_BYTES = 400 * 1024;

function shouldPersistScreenCacheEntry(key, entry) {
  const cacheKey = String(key || '');

  if (MEMORY_ONLY_CACHE_PREFIXES.some((prefix) => cacheKey.startsWith(prefix))) {
    return false;
  }

  try {
    const normalized = normalizeEntryForPersistentCache(cacheKey, entry);
    if (!normalized) return false;
    const limit = cacheKey.startsWith('activities:')
      ? MAX_PERSISTED_ACTIVITIES_BYTES
      : MAX_PERSISTED_CACHE_ENTRY_BYTES;
    return JSON.stringify(normalized).length <= limit;
  } catch {
    return false;
  }
}

function compactActivityRowForPersistence(row) {
  if (!row || typeof row !== 'object') return row;
  // Strip computed/duplicate per-row fields that inflate storage but are not
  // needed for list display, counts, search, or client-side filtering:
  //   date_cols   — exact alias of meeting_dates; code prefers meeting_dates first
  //   meeting_schedule — array of {date,performed} used only in the drawer
  //   _debug      — internal debug object
  // All 35 date_1..date_35 columns and meeting_dates are kept for month filtering.
  // eslint-disable-next-line no-unused-vars
  const { date_cols, meeting_schedule, _debug, ...compact } = row;
  return compact;
}

function normalizeEntryForPersistentCache(cacheKey, entry) {
  if (!entry || typeof entry !== 'object') return null;
  const payload = entry.data;
  if (cacheKey.startsWith('activities:') && payload && Array.isArray(payload.rows)) {
    // Store ALL rows (no slice) so counts/search/filter are correct on first paint.
    // Strip redundant computed fields per row to reduce size without losing fidelity.
    return { ...entry, data: { ...payload, rows: payload.rows.map(compactActivityRowForPersistence) } };
  }
  if (cacheKey.startsWith('week:') || cacheKey.startsWith('month:')) {
    if (payload && Array.isArray(payload.rows)) {
      return { ...entry, data: { ...payload, rows: payload.rows.slice(0, 80) } };
    }
  }
  return entry;
}

function maybePersistScreenCacheEntry(key, entry) {
  if (STABILITY_HOTFIX_DISABLE_PERSISTENT_SCREEN_CACHE) return;
  if (!shouldPersistScreenCacheEntry(key, entry)) return;
  const normalized = normalizeEntryForPersistentCache(String(key || ''), entry);
  const opts = String(key || '').startsWith('activities:')
    ? { maxBytes: MAX_PERSISTED_ACTIVITIES_BYTES }
    : undefined;
  persistCacheEntry(key, normalized, opts);
}
/**
 * Returns cached data immediately if available and fresh (within TTL).
 * Deduplicates in-flight requests so rapid navigation doesn't fire duplicate API calls.
 */
async function loadScreenDataWithCache(screen) {
  if (!screen.load) return {};
  const routeName = String(state.route || '');
  const routePerfEnabled = routeName === 'dashboard' || routeName === 'activities' || routeName === 'week' || routeName === 'month' || routeName === 'contacts' || routeName === 'proposals-agreements';
  const routePerfStart = routePerfEnabled ? (typeof performance !== 'undefined' ? performance.now() : Date.now()) : 0;
  const key = screenDataCacheKey();
  // Requests can be approved in a different session. Always fetch current
  // statuses on entering this page, regardless of the dashboard cache TTL.
  const hit = routeName === 'edit-requests' ? null : state.screenDataCache[key];
  const ttl = screenCacheTtl();
  const age = hit ? Date.now() - hit.t : 0;
  const serverMarkedStale = !!(hit && hit.data && hit.data._is_stale === true);
  if (hit && age < ttl && !serverMarkedStale) {
    if (routePerfEnabled) {
      const dur = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - routePerfStart);
      console.info('[route-load]', { route: routeName, duration_ms: dur, cache_hit: true, fallback_used: false, source: 'memory-cache-fresh' });
    }
    return hit.data;
  }

  if (hit) {
    if (STABILITY_HOTFIX_DISABLE_BACKGROUND_REFRESH) {
      if (routePerfEnabled) {
        const dur = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - routePerfStart);
        console.info('[route-load]', { route: routeName, duration_ms: dur, cache_hit: true, fallback_used: false, source: 'memory-cache-stale-bg-disabled' });
      }
      return hit.data;
    }
    if (!inflightRequests.has(key)) {
      backgroundRefreshScreen(screen, key);
    }
    if (routePerfEnabled) {
      const dur = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - routePerfStart);
      console.info('[route-load]', { route: routeName, duration_ms: dur, cache_hit: true, fallback_used: false, source: 'memory-cache-swr' });
    }
    if (routeName === 'activities') {
      const ageS = Math.round((Date.now() - (hit.storedAt || hit.t || 0)) / 1000);
      const firstPaintMs = activitiesNavStartMs
        ? Math.round(performance.now() - activitiesNavStartMs)
        : null;
      // eslint-disable-next-line no-console
      console.info('[activities:perf]', {
        event: 'first-paint',
        source: hit.restoredFromStorage ? 'localStorage' : 'memory',
        rows: hit.data?.rows?.length ?? 0,
        age_s: ageS,
        first_paint_ms: firstPaintMs
      });
    }
    return hit.data;
  }

  routeLoads.discardInvalidated(key, state.screenDataCache);
  if (inflightRequests.has(key)) {
    pushDuplicateRequestPerf(key, state.route);
    const inflight = inflightRequests.get(key);
    if (routePerfEnabled) {
      const dur = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - routePerfStart);
      console.info('[route-load]', { route: routeName, duration_ms: dur, cache_hit: false, fallback_used: false, source: 'inflight-dedup' });
    }
    return inflight;
  }

  const cache = state.screenDataCache;
  const routeLoad = routeLoads.start(screen, { api, state });
  const p = routeLoad.promise
    .then((data) => {
      routeLoads.discardInvalidated(key, state.screenDataCache);
      if (inflightRequests.get(key) !== p || state.screenDataCache !== cache) return data;
      if (routePerfEnabled) {
        const dur = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - routePerfStart);
        console.info('[route-load]', {
          route: routeName,
          duration_ms: dur,
          cache_hit: false,
          fallback_used: !!(data && (data._snapshot_unavailable === true || data._is_stale === true)),
          source: 'network'
        });
      }
      const entry = { data, t: Date.now() };
      state.screenDataCache[key] = entry;
      maybePersistScreenCacheEntry(key, entry);
      if (routeName === 'proposals-agreements') {
        logProposalsAgreementsContactOptions(data);
        syncPendingApprovedProposalsCountFromRows(data?.rows);
      }
      if (key === 'exceptions') updateExceptionNavCount();
      inflightRequests.delete(key);
      return data;
    })
    .catch((err) => {
      if (inflightRequests.get(key) === p) inflightRequests.delete(key);
      throw err;
    });
  inflightRequests.set(key, routeLoad.track(p));
  return p;
}

/**
 * Background refresh — fetches fresh data after showing stale cache.
 * Updates UI silently if the user is still on the same screen.
 */
async function backgroundRefreshScreen(screen, cacheKey) {
  if (STABILITY_HOTFIX_DISABLE_BACKGROUND_REFRESH) return;
  if (!screen.load) return;
  if (inflightRequests.has(cacheKey)) return;
  ensureRefreshIndicatorStyle();
  const prevBg =
    typeof globalThis !== 'undefined' ? globalThis.__DS_BG_SCREEN_REFRESH__ : undefined;
  if (typeof globalThis !== 'undefined') globalThis.__DS_BG_SCREEN_REFRESH__ = true;
  setRouteRefreshing(true);
  const guardedToken = activeNavigationToken;
  const guardedRoute = state.route;
  const cache = state.screenDataCache;
  let p;
  try {
    p = screen.load({ api, state, forceRefresh: true });
    inflightRequests.set(cacheKey, p);
    const data = await p;
    if (inflightRequests.get(cacheKey) !== p || cache !== state.screenDataCache) return;
    inflightRequests.delete(cacheKey);
    const entry = { data, t: Date.now() };
    state.screenDataCache[cacheKey] = entry;
    maybePersistScreenCacheEntry(cacheKey, entry);
    if (cacheKey === 'exceptions') updateExceptionNavCount();
    if (cacheKey === 'proposals-agreements') syncPendingApprovedProposalsCountFromRows(data?.rows);
    if (cacheKey.startsWith('activities:')) {
      const freshDataMs = activitiesNavStartMs
        ? Math.round(performance.now() - activitiesNavStartMs)
        : null;
      // eslint-disable-next-line no-console
      console.info('[activities:perf]', {
        event: 'fresh-data-ready',
        rows: data?.rows?.length ?? 0,
        total_ms: freshDataMs
      });
    }
    if (
      activeNavigationToken === guardedToken &&
      state.route === guardedRoute &&
      screenDataCacheKey() === cacheKey
    ) {
      const screenRoot = document.getElementById('screenRoot');
      if (screenRoot) {
        const renderStart = performance.now();
        screenRoot.innerHTML = wrapWithOpsIfSubRoute(screen.render(data, { state }), state.route);
        bindScreen(screen, screenRoot, data);
        recordRenderPerf(state.route, 'background-refresh-render', performance.now() - renderStart, {
          cache_key: cacheKey
        });
      }
    }
  } catch (err) {
    inflightRequests.delete(cacheKey);
    // eslint-disable-next-line no-console
    console.warn('[route-refresh:failed]', { route: guardedRoute, cacheKey, error: err?.message || String(err) });
  } finally {
    if (typeof globalThis !== 'undefined') globalThis.__DS_BG_SCREEN_REFRESH__ = prevBg;
    setRouteRefreshing(false);
  }
}

function setShellNavBusy(busy) {
  document.querySelectorAll('.app-shell [data-route]').forEach((b) => {
    b.disabled = busy;
  });
  document.querySelector('.app-shell')?.classList.toggle('is-route-loading', busy);
}

function updateNavActiveClasses() {
  const shellNode = document.querySelector('.app-shell');
  if (shellNode) {
    Array.from(shellNode.classList).forEach((cls) => {
      if (cls.startsWith('route-')) shellNode.classList.remove(cls);
    });
    const routeClass = `route-${String(state.route || '')}`;
    shellNode.classList.add(routeClass);
    shellNode.setAttribute('data-current-route', String(state.route || ''));
  }
  document.querySelectorAll('[data-route]').forEach((btn) => {
    const route = btn.dataset.route;
    let active = route === state.route;
    if (route === 'instructors') {
      active = state.route === 'instructors'
        || state.route === 'course-scheduling'
        || (state.route === 'operations-management' && state.operationsManagement?.context === 'instructors');
    } else if (route === 'operations-management') {
      active = (state.route === 'operations-management' && state.operationsManagement?.context !== 'instructors')
        || OPS_SUB_ROUTES.has(state.route);
    }
    btn.classList.toggle('is-active', active);
  });
  updateExceptionNavCount();
  syncGlobalActivityPeriodSelector();
  const mobileBrand = document.querySelector('.shell-top__mobile-brand');
  if (mobileBrand) {
    mobileBrand.textContent = screenLabels[state.route] || systemNameDisplay();
  }
  document.body.classList.toggle('pref-compact-layout', !!state?.clientSettings?.compact_layout_preferred);
  document.body.classList.toggle('pref-narrow-boxes', !!state?.clientSettings?.narrow_boxes_preferred);
  document.body.classList.toggle('pref-emoji-ui', !!state?.clientSettings?.prefer_emoji_over_wide_boxes);
  document.body.classList.toggle('pref-hebrew-only', !!state?.clientSettings?.hebrew_only_headers);
  document.body.classList.toggle('is-instructor-user', String(state?.user?.role || '').trim() === 'instructor');
  document.title = systemNameRaw();
}

/**
 * Fast re-render for same-route filter/search changes.
 * Uses cached data immediately; if cache is missing, fetches in place
 * (same screen root) to avoid full-shell reload/spinner.
 */
async function fastRerenderScreen(screen, routeAtBind) {
  const rerenderVersion = ++fastRerenderVersion;
  const rerenderToken = activeNavigationToken;
  const perfStart = performance.now();
  if (state.route !== routeAtBind) { render(); return; }
  const key = screenDataCacheKey();
  const screenRoot = document.getElementById('screenRoot');
  if (!screenRoot) { render(); return; }
  if (!screen.load) { render(); return; }
  const requestedKey = key;
  try {
    const data = await loadScreenDataWithCache(screen);
    if (rerenderVersion !== fastRerenderVersion) return;
    if (rerenderToken !== activeNavigationToken) return;
    if (state.route !== routeAtBind) return;
    if (screenDataCacheKey() !== requestedKey) return;
    screenRoot.innerHTML = wrapWithOpsIfSubRoute(screen.render(data, { state }), routeAtBind);
    bindScreen(screen, screenRoot, data);
    const cached = state.screenDataCache[requestedKey];
    const fresh = cached && Date.now() - cached.t < screenCacheTtl();
    recordRenderPerf(routeAtBind, fresh ? 'fast-rerender' : 'fast-rerender-stale-served', performance.now() - perfStart, {
      cache_key: requestedKey
    });
    maybePrefetchFromDashboard();
  } catch {
    render();
  }
}


function renderScreenIntoRoot({ route, screen, data, screenRoot, phase, cacheKey }) {
  const dataKeys = data && typeof data === 'object' ? Object.keys(data) : [];
  // eslint-disable-next-line no-console
  console.info('[route-render:start]', { route, data_keys: dataKeys });
  const renderStart = performance.now();
  try {
    const markup = wrapWithOpsIfSubRoute(screen.render(data, { state }), route);
    screenRoot.innerHTML = markup;
    const text = (screenRoot.textContent || '').trim();
    if (text === 'טוען נתונים...' && data && typeof data === 'object') {
      // eslint-disable-next-line no-console
      console.warn('[route-render:retry]', { route, reason: 'loading-stuck-after-render' });
      screenRoot.innerHTML = wrapWithOpsIfSubRoute(screen.render(data, { state }), route);
    }
    const afterText = (screenRoot.textContent || '').trim();
    if (afterText === 'טוען נתונים...') {
      throw new Error('render_stuck_on_loading');
    }
    beginPerfTimer('route:bindScreen');
    bindScreen(screen, screenRoot, data);
    endPerfTimer('route:bindScreen');
    recordRenderPerf(route, phase || 'fresh-data-render', performance.now() - renderStart, {
      cache_key: cacheKey
    });
    // eslint-disable-next-line no-console
    console.info('[route-render:success]', { route });
    return true;
  } catch (err) {
    endPerfTimer('route:bindScreen');
    // eslint-disable-next-line no-console
    console.warn('[route-render:failed]', { route, error: err?.message || String(err), data_keys: dataKeys });
    screenRoot.innerHTML = `<div class="ds-loading-card" dir="rtl" role="alert">
      <p style="color:var(--ds-color-danger,#c0392b);font-weight:600;">⚠ שגיאה בהצגת המסך</p>
      <p>אירעה תקלה בהצגת הנתונים. נסו לרענן את הדף.</p>
      <button type="button" class="ds-btn ds-btn--sm" style="margin-top:8px" onclick="window.location.reload()">נסה שוב</button>
    </div>`;
    throw err;
  }
}
/**
 * Invalidates all activity-related caches (activities:*, week:*, month:*) plus
 * the current screen's cache entry when applicable.
 *
 * MUST be called only after a true data mutation (add / save / delete / approve).
 * Do NOT call for UI-only actions (tab switch, month navigation, filter, search,
 * visibleCount change) — those must rerender from the already-loaded rows in
 * state.screenDataCache without touching persisted or in-memory cache entries.
 *
 * Previously named clearScreenDataCache. The old name is kept as an alias on the
 * bind arg so existing screens do not require simultaneous updates.
 */
function invalidateActivityDataCaches() {
  noteRouteLoadInvalidation();
  const deletedKeys = [];
  // Always purge week, month and activities caches — any activity mutation can affect
  // these views regardless of which screen initiated the save.
  Object.keys(state.screenDataCache).forEach((key) => {
    if (key.startsWith('week:') || key.startsWith('month:') || key.startsWith('activities:')) {
      delete state.screenDataCache[key];
      deletedKeys.push(key);
    }
  });
  // Also purge the current screen's own cache entry so it reloads fresh data.
  if (state.route === 'dashboard') {
    Object.keys(state.screenDataCache).forEach((key) => {
      if (key.startsWith('dashboard:')) { delete state.screenDataCache[key]; deletedKeys.push(key); }
    });
  } else if (!['activities', 'week', 'month'].includes(state.route)) {
    const k = screenDataCacheKey();
    if (state.route === 'course-scheduling' && state.screenDataCache[k]?.data) {
      state.screenDataCache[k].data._is_stale = true;
      state.screenDataCache[k].t = 0;
    } else {
      delete state.screenDataCache[k];
    }
    deletedKeys.push(k);
  }
  deletedKeys.forEach(persistCacheDelete);
}
// Backward-compatible alias — screens still receive this name via the bind arg.
const clearScreenDataCache = invalidateActivityDataCaches;

function bindScreen(screen, screenRoot, data) {
  const routeAtBind = state.route;
  if (routeAtBind === 'proposals-agreements') {
    logProposalsAgreementsContactOptions(data);
  }
  screen.bind?.({
    root: screenRoot,
    data,
    state,
    api,
    ui,
    rerender: () => fastRerenderScreen(screen, routeAtBind),
    rerenderActivitiesView: () => rerenderActivitiesViewOnly(screen, screenRoot),
    clearScreenDataCache
  });
  // Bind the shared ops-management wrapper nav for sub-route screens.
  if (OPS_SUB_ROUTES.has(routeAtBind)) {
    bindOpsSubRouteWrapper(screenRoot);
  }
}

function rerenderActivitiesViewOnly(screen, screenRoot) {
  if (state.route !== 'activities') {
    render();
    return;
  }
  const key = screenDataCacheKey();
  const raw = state.screenDataCache[key];
  const hit = raw && Date.now() - raw.t < screenCacheTtl() ? raw : null;
  if (!hit) {
    render();
    return;
  }
  screenRoot.innerHTML = screen.render(hit.data, { state });
  bindScreen(screen, screenRoot, hit.data);
}

function readOwnedRouteSnapshot() {
  try {
    const saved = JSON.parse(localStorage.getItem('dashboard_routes') || 'null');
    return saved?.owner === screenCacheStorageKey() ? saved : null;
  } catch { return null; }
}

function applyAuthenticatedBootstrap(bootstrap, { restore = false, preserveRoute = false } = {}) {
  const profile = bootstrap.profile;
  const current = state.user;
  if (!profile?.auth_user_id || profile.auth_user_id !== current?.auth_user_id
      || profile.user_id !== current.user_id || !profile.is_active) {
    throw new Error('unauthorized');
  }

  const snapshot = restore && !preserveRoute ? readOwnedRouteSnapshot() : null;
  const previousRoute = state.route;
  const previousPermissions = shellPermissions();
  const user = { ...current };
  for (const key of Object.keys(current.permissions || {})) delete user[key];
  const permissions = bootstrap.permission_flags || {};
  state.user = {
    ...user, ...permissions, ...profile,
    permissions,
    can_add_activity: permissionEnabled(bootstrap.can_add_activity),
    can_edit_direct: permissionEnabled(bootstrap.can_edit_direct),
    can_request_edit: permissionEnabled(bootstrap.can_request_edit),
    can_review_requests: permissionEnabled(bootstrap.can_review_requests),
    can_request_create_activity: permissionEnabled(bootstrap.can_request_create_activity),
    finance_access: !!bootstrap.has_finance_access,
    profile_is_active: bootstrap.profile_is_active !== false,
    can_access_personal_reports: !!bootstrap.has_personal_reports_access,
    personal_reports_manager: !!bootstrap.has_personal_reports_manager
  };
  state.clientSettings = { ...defaultClientSettings(), ...bootstrap.client_settings };
  state.routes = applySettingsToRoutes(bootstrap.routes || [], state.clientSettings);
  state.effectiveRoutes = state.routes;
  enforceProposalsAgreementsRoute();
  enforceCourseSchedulingRoute();
  enforceImpactFeedbackRoute();
  enforceActivityIdeasRoute();
  if (hasActivitiesRouteAccess() && !state.effectiveRoutes.includes('activities')) {
    state.effectiveRoutes = [...state.effectiveRoutes, 'activities'];
    state.routes = state.effectiveRoutes;
  }

  const routes = effectiveRoutes();
  const preferred = routes.includes(snapshot?.defaultRoute) ? snapshot.defaultRoute : bootstrap.default_route;
  state.route = preserveRoute && routes.includes(previousRoute)
    ? previousRoute
    : resolveInitialAuthenticatedRoute(preferred, routes);
  if (!state.route) throw new Error('unauthorized');
  if (previousPermissions !== shellPermissions()) {
    state.screenDataCache = {};
    routeLoads.clear();
    inflightRequests.clear();
  }
  state.authSessionReady = true;
  state.permissionsReady = true;
  localStorage.setItem('dashboard_user', JSON.stringify(state.user));
  saveRoutesToStorage(state.routes, state.route, state.clientSettings);
  if (!preserveRoute || previousPermissions !== shellPermissions()) restoreScreenCacheFromStorage();
  consumePendingRouteFromUrlOrSession();
  const recoveryRoute = takeRecoveryRoute(window, state.user?.auth_user_id);
  if (recoveryRoute && isAllowedRoute(recoveryRoute)) {
    state.route = recoveryRoute;
    saveRoutesToStorage(state.routes, recoveryRoute, state.clientSettings);
  }
  logRuntimePermissionSnapshot('bootstrap');
}

async function restoreSession({ preserveRoute = false } = {}) {
  const expectedUser = state.user;
  const expectedToken = state.token;
  const session = await withDeadline(waitForSupabaseAuthSession(), BOOTSTRAP_GUARD_MS, 'route_load_timeout');
  if (!session?.user?.id || session.user.id !== expectedUser?.auth_user_id) {
    throw new Error('unauthorized');
  }
  const bootstrap = await withDeadline(api.bootstrap(), BOOTSTRAP_GUARD_MS, 'route_load_timeout');
  const { data } = await withDeadline(supabase.auth.getSession(), BOOTSTRAP_GUARD_MS, 'route_load_timeout');
  if (state.token !== expectedToken || state.user !== expectedUser) throw new Error('session_changed');
  if (data?.session?.user?.id !== session.user.id) throw new Error('unauthorized');
  await loadActivityIdeasAccess(expectedUser?.user_id);
  if (state.token !== expectedToken || state.user !== expectedUser) throw new Error('session_changed');
  applyAuthenticatedBootstrap(bootstrap, { restore: true, preserveRoute });
  clearFinancePrefsIfUserChanged(state.user.user_id);
  refreshOpenEditRequestsCount().catch(() => {});
  refreshPendingApprovedProposalsCount().catch(() => {});
  if (!preserveRoute) purgeProposalsRelatedCaches();
}

function renderRouteLoadError(screenRoot, err, retry = render) {
  const isRouteTimeout = String(err?.message || '').includes('route_load_timeout');
  const isModuleError = isStaleDynamicImportError(err);
  const msg = isModuleError
    ? 'לא ניתן לטעון את קובצי המסך. נסו לטעון מחדש את הגרסה העדכנית של המערכת.'
    : isRouteTimeout
      ? ROUTE_LOAD_ERROR_HE
      : (translateApiErrorForUser(err?.message) || 'אירעה שגיאה בטעינת הדף');
  const rawErrCode = String(err?.message || '').trim();
  const debugLine = !isModuleError && rawErrCode && rawErrCode !== msg
    ? `<p style="font-size:0.78rem;color:#888;margin-top:4px;direction:ltr;text-align:start;">[${escapeHtml(rawErrCode)}]</p>`
    : '';
  screenRoot.innerHTML = `<div class="ds-loading-card" dir="rtl" role="alert">
    <p style="color:var(--ds-color-danger,#c0392b);font-weight:600;">⚠ שגיאה בטעינת הדף</p>
    <p>${escapeHtml(msg)}</p>
    ${debugLine}
    <button type="button" class="ds-btn ds-btn--sm" style="margin-top:8px" data-route-load-retry>${isModuleError ? 'טען גרסה עדכנית' : 'נסה שוב'}</button>
  </div>`;
  screenRoot.querySelector('[data-route-load-retry]')?.addEventListener('click', (event) => {
    event.currentTarget.disabled = true;
    if (!isModuleError) {
      if (screenRoot === app) app.innerHTML = screenLoadingMarkup();
      void retry();
      return;
    }
    void recoverFromStaleBuild({ force: true });
  }, { once: true });
}

async function mountScreen() {
  if (!state.permissionsReady && !SUPABASE_READONLY_CUTOVER) {
    await restoreSession();
    financeInvoiceResume.sync();
    notificationRuntime.switchUser(state.user.auth_user_id);
  }
  if (await resumeInspirationBridge({ client: supabase, location: window.location, storage: window.sessionStorage })) return;
  if (await resumeSpinOffBridge({ client: supabase, location: window.location, storage: window.sessionStorage })) return;
  const centralPosterPolicy = posterBridgePolicy();
  if (centralPosterPolicy.origin && await resumeCentralPosterBridge({
    client: supabase, location: window.location, storage: window.sessionStorage, policy: centralPosterPolicy,
  })) return;
  redirectIfDisabledRoute();
  let requestedRoute = state.route;
  const transitionToken = ++navigationToken;
  activeNavigationToken = transitionToken;
  latestNavigationRoute = requestedRoute;
  window.__dsLocalBaseline?.markNavigation?.({ route: requestedRoute });
  const transitionLabel = `route:transition:${transitionToken}`;
  activeRouteTransitionLabel = transitionLabel;
  beginPerfTimer('route:transition');
  beginPerfTimer(transitionLabel);
  const mountStartMs = performance.now();
  if (requestedRoute === 'activities') activitiesNavStartMs = mountStartMs;
  if (isDesktopViewport()) {
    isMobileNavOpen = false;
    document.body.classList.remove('is-shell-nav-open');
  }
  consumePendingRouteFromUrlOrSession();
  if (!isAllowedRoute(state.route)) state.route = resolveAuthenticatedRoute(state.route);

  if (requestedRoute !== state.route) {
    const previousRequestedRoute = requestedRoute;
    requestedRoute = state.route;
    latestNavigationRoute = requestedRoute;
    // eslint-disable-next-line no-console
    console.info('[route-load:corrected]', {
      previousRequestedRoute,
      requestedRoute,
      stateRoute: state.route,
      reason: previousRequestedRoute === 'login' ? 'authenticated-login-redirect' : 'route-state-correction'
    });
  }

  if (transitionToken !== activeNavigationToken || requestedRoute !== latestNavigationRoute) {
    finishRouteTransition(transitionLabel, requestedRoute, screenDataCacheKey(), mountStartMs, transitionToken);
    return;
  }
  const routeChanged = lastRenderedRoute !== state.route;
  if (routeChanged) {
    const leavingScreen = loadedScreens.get(lastRenderedRoute);
    if (leavingScreen?.onLeave) leavingScreen.onLeave({ state });
    ui.closeAll();
    closeMobileNav();
  }

  let screen = await withDeadline(getScreen(state.route), ROUTE_LOAD_GUARD_MS, 'route_load_timeout');
  if (transitionToken !== activeNavigationToken || requestedRoute !== state.route) {
    finishRouteTransition(transitionLabel, requestedRoute, screenDataCacheKey(), mountStartMs, transitionToken);
    return;
  }
  if (!screen) {
    const fallback = effectiveRoutes().find((r) => !!screenLoaders[r] && isAllowedRoute(r));
    if (fallback) {
      state.route = fallback;
      requestedRoute = fallback;
      latestNavigationRoute = fallback;
      screen = await withDeadline(getScreen(fallback), ROUTE_LOAD_GUARD_MS, 'route_load_timeout');
    }
  }
  if (!screen) throw new Error('מסך לא זמין');

  const cacheKey = screenDataCacheKey();
  const routeLoadStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  // eslint-disable-next-line no-console
  console.info('[route-load:start]', { route: requestedRoute, cacheKey });
  const rawEntry = !screen.load ? null : state.screenDataCache[cacheKey];
  const isStale = rawEntry && (Date.now() - rawEntry.t >= screenCacheTtl() || rawEntry.data?._is_stale === true);

  const shellExists = !!(state.token && document.querySelector('.app-shell #screenRoot')
    && mountedShellPermissions === shellPermissions());
  const firstAuthenticatedMount = !!(state.token && !hasMountedAuthenticatedShell);
  if (firstAuthenticatedMount && !firstAuthenticatedRenderTimerStarted) {
    firstAuthenticatedRenderTimerStarted = true;
    beginPerfTimer('login:firstAuthenticatedRender');
  }

  if (!shellExists) {
    // First mount: build shell HTML.
    // Use any available entry (fresh or stale) to paint immediately.
    const shellBody = rawEntry ? screen.render(rawEntry.data, { state }) : screenLoadingMarkup();
    paintShell(shellBody);
    bindShell();
    bindAccentPickerOnce();
    applyGlobalAccent(accentNameFromStorage(state.clientSettings));
    if (rawEntry) {
      beginPerfTimer('route:renderScreen');
      const renderStart = performance.now();
      const screenRoot = document.getElementById('screenRoot');
      if (screenRoot) {
        beginPerfTimer('route:bindScreen');
        bindScreen(screen, screenRoot, rawEntry.data);
        endPerfTimer('route:bindScreen');
      }
      endPerfTimer('route:renderScreen');
      recordRenderPerf(state.route, 'first-mount-cached', performance.now() - renderStart, {
        cache_key: cacheKey,
        stale: !!isStale
      });
      if (routeChanged) lastRenderedRoute = state.route;
      if (isStale) backgroundRefreshScreen(screen, cacheKey);
      finishRouteTransition(transitionLabel, requestedRoute, cacheKey, mountStartMs, transitionToken);
      return;
    }
    await flushPaint();
  } else if (rawEntry) {
    beginPerfTimer('route:renderScreen');
    const renderStart = performance.now();
    // Shell exists + have any data (fresh or stale): render immediately, no spinner.
    updateNavActiveClasses();
    const screenRoot = document.getElementById('screenRoot');
    if (screenRoot) {
      screenRoot.innerHTML = screen.render(rawEntry.data, { state });
      beginPerfTimer('route:bindScreen');
      bindScreen(screen, screenRoot, rawEntry.data);
      endPerfTimer('route:bindScreen');
    }
    endPerfTimer('route:renderScreen');
    recordRenderPerf(state.route, 'shell-cached', performance.now() - renderStart, {
      cache_key: cacheKey,
      stale: !!isStale
    });
    if (routeChanged) lastRenderedRoute = state.route;
    if (isStale) backgroundRefreshScreen(screen, cacheKey);
    finishRouteTransition(transitionLabel, requestedRoute, cacheKey, mountStartMs, transitionToken);
    return;
  } else {
    // No data at all: show loading spinner and fetch.
    setShellNavBusy(true);
    const sr = document.getElementById('screenRoot');
    if (sr) sr.innerHTML = screenLoadingMarkup();
    updateNavActiveClasses();
    await flushPaint();
  }

  try {
    beginPerfTimer('route:loadData');
    if (firstAuthenticatedMount && !firstLoadTimerStarted) {
      firstLoadTimerStarted = true;
      beginPerfTimer('screen:firstLoad');
    }
    if (firstAuthenticatedMount && state.route === 'dashboard' && !firstDashboardSnapshotTimerStarted) {
      firstDashboardSnapshotTimerStarted = true;
      beginPerfTimer('dashboardSheet:firstLoad');
    }
    const screenLoad = loadScreenDataWithCache(screen);
    const pending = inflightRequests.get(cacheKey);
    let data;
    try {
      data = await withDeadline(routeLoads.wait(cacheKey, requestedRoute, screenLoad, pending), ROUTE_LOAD_GUARD_MS, 'route_load_timeout');
    } catch (error) {
      if (error?.message === 'route_load_cancelled' && _pendingRender) return;
      routeLoads.fail(cacheKey, pending);
      throw error;
    }
    endPerfTimer('route:loadData');
    // eslint-disable-next-line no-console
    console.info('[route-load:guard]', { transitionToken, activeNavigationToken, requestedRoute, latestNavigationRoute, stateRoute: state.route, tokenMatch: transitionToken === activeNavigationToken, routeMatch: requestedRoute === latestNavigationRoute });
    if (transitionToken !== activeNavigationToken || requestedRoute !== latestNavigationRoute) return;
    if (state.route !== requestedRoute) return;
    if (firstAuthenticatedMount && state.route === 'dashboard') {
      endPerfTimer('dashboardSheet:firstLoad');
    }
    beginPerfTimer('route:renderScreen');
    const screenRoot = document.getElementById('screenRoot');
    if (!screenRoot) throw new Error('אזור התצוגה לא זמין');
    renderScreenIntoRoot({
      route: requestedRoute,
      screen,
      data,
      screenRoot,
      phase: 'fresh-data-render',
      cacheKey
    });
    window.__dsLocalBaseline?.markContent?.({ route: requestedRoute });
    endPerfTimer('route:renderScreen');
    // eslint-disable-next-line no-console
    console.info('[route-load:success]', {
      route: requestedRoute,
      duration_ms: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - routeLoadStartMs)
    });
    if (routeChanged) lastRenderedRoute = state.route;
    if (data?._is_stale === true && !STABILITY_HOTFIX_DISABLE_BACKGROUND_REFRESH) {
      const _staleGuardToken = activeNavigationToken;
      const _staleGuardRoute = requestedRoute;
      setTimeout(() => {
        if (activeNavigationToken === _staleGuardToken && state.route === _staleGuardRoute) {
          backgroundRefreshScreen(screen, cacheKey);
        }
      }, 3000);
    }
  } catch (err) {
    endPerfTimer('route:loadData');
    endPerfTimer('route:renderScreen');
    endPerfTimer('route:bindScreen');
    if (transitionToken !== activeNavigationToken || state.route !== requestedRoute) return;
    if (firstAuthenticatedMount && state.route === 'dashboard') {
      endPerfTimer('dashboardSheet:firstLoad');
    }
    const screenRoot = document.getElementById('screenRoot');
    if (screenRoot) renderRouteLoadError(screenRoot, err);
    // eslint-disable-next-line no-console
    console.warn('[route-load:failed]', {
      route: requestedRoute,
      duration_ms: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - routeLoadStartMs),
      error: err?.message || String(err)
    });
  } finally {
    if (!hasMountedAuthenticatedShell) {
      hasMountedAuthenticatedShell = true;
      endPerfTimer('login:firstAuthenticatedRender');
      endPerfTimer('screen:firstLoad');
    }
    setShellNavBusy(false);
    finishRouteTransition(transitionLabel, requestedRoute, cacheKey, mountStartMs, transitionToken);
  }
}

function bindShell() {
  if (shellEventsBound) return;
  shellEventsBound = true;

  const navigateToRoute = (route, { force = false } = {}) => {
    if (!isAllowedRoute(route)) return;
    if (route === state.route && !force) return;
    closeMobileNav();
    if (route === 'activities') {
      state.activityQuickFamily = '';
      state.activityQuickManager = '';
      state.activitiesGapFilter = '';
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('gap');
        window.history.replaceState({}, '', url);
      } catch { /* ignore */ }
    }
    state.route = route;
    render();
  };

  /* Allow any screen to navigate programmatically via custom event */
  document.addEventListener('app:navigate', (e) => {
    const target = e?.detail?.notificationTarget;
    if (target && isAllowedRoute(target.route)) {
      state.notificationTarget = { ...target, authUserId: state.user?.auth_user_id };
      delete state.screenDataCache[target.route];
    }
    navigateToRoute(e?.detail?.route, { force: e?.detail?.force === true });
  });

  document.addEventListener('app:notifications-refresh', () => { void notificationRuntime.refresh(); });
  document.addEventListener('app:edit-requests-updated', () => {
    refreshOpenEditRequestsCount().catch(() => {});
  });
  // Approvals may be completed by another user in a different session.
  // Keep the header current without refreshing the whole dashboard.
  setInterval(() => {
    if (state.token && document.visibilityState !== 'hidden')
      refreshOpenEditRequestsCount().catch(() => {});
  }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (!state.token || !state.permissionsReady || document.visibilityState !== 'visible' || permissionsRefresh) return;
    const owner = screenCacheStorageKey();
    const current = shellPermissions();
    permissionsRefresh = restoreSession({ preserveRoute: true })
      .then(() => {
        if (current !== shellPermissions()) return render();
      })
      .catch((error) => {
        if (error?.message !== 'unauthorized' || owner !== screenCacheStorageKey()) return;
        setSession(null);
        return render();
      })
      .finally(() => { permissionsRefresh = null; });
  });

  document.addEventListener('app:proposals-pending-updated', (e) => {
    const rows = e?.detail?.rows;
    if (Array.isArray(rows)) {
      syncPendingApprovedProposalsCountFromRows(rows);
      return;
    }
    refreshPendingApprovedProposalsCount().catch(() => {});
  });

  // The shell is replaced during rendering, so bind route navigation once via
  // delegation instead of attaching handlers only to the buttons from the
  // initial render. This keeps newly rendered header tabs clickable as well.
  document.addEventListener('click', (event) => {
    const posterButton = event.target?.closest?.('[data-poster-manager-nav]');
    if (posterButton) {
      if (['admin-management', 'manager-sidebar', 'instructor-spacetech', 'logo-management'].includes(posterNavigationPlacement(state.user))) {
        closeMobileNav();
        window.open(POSTER_MANAGEMENT_URL, '_blank', 'noopener,noreferrer');
      }
      return;
    }
    if (event.target?.closest?.('.app-shell #logoutBtn, .shell-logout-btn--mobile')) {
      handleLogout();
      return;
    }
    if (event.target?.closest?.('#mobileMenuBtn')) {
      setMobileNavOpen(!isMobileNavOpen);
      return;
    }
    if (event.target?.closest?.('[data-mobile-close]')) {
      closeMobileNav();
      return;
    }
    const external = event.target?.closest?.('.app-shell [data-external-url], .app-shell [data-external-url-blank]');
    if (external?.dataset.externalUrlBlank) {
      window.open(external.dataset.externalUrlBlank, '_blank', 'noopener,noreferrer');
      return;
    }
    if (external?.dataset.externalUrl) {
      window.location.href = external.dataset.externalUrl;
      return;
    }
    const button = event.target?.closest?.('[data-route]');
    if (button) navigateToRoute(button.dataset.route);
  });

  const handleLogout = () => {
    ui.closeAll();
    clearStorageCache();
    hasMountedAuthenticatedShell = false;
    setSession(null);
    localStorage.removeItem('dashboard_routes');
    render();
  };
  document.addEventListener('click', (ev) => {
    const toggle = ev.target?.closest?.('[data-global-period-toggle]');
    const option = ev.target?.closest?.('[data-global-period-option]');
    const wrap = ev.target?.closest?.('[data-global-period-wrap]');
    const currentWrap = document.querySelector('[data-global-period-wrap]');
    const periodToggle = currentWrap?.querySelector('[data-global-period-toggle]');
    const periodMenu = currentWrap?.querySelector('[data-global-period-menu]');
    const setPeriodMenuOpen = (open) => {
      if (!periodMenu || !periodToggle) return;
      periodMenu.hidden = !open;
      periodToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    if (toggle) {
      ev.stopPropagation();
      setPeriodMenuOpen(!!periodMenu?.hidden);
      return;
    }
    if (option) {
      ev.stopPropagation();
      if (String(state?.user?.role || '').trim() === 'instructor') {
        setGlobalActivityPeriod(ACTIVE_ACTIVITY_SEASON);
        setPeriodMenuOpen(false);
        return;
      }
      const selected = normalizeGlobalActivityPeriod(option.getAttribute('data-global-period-option'));
      // NOTE: the capture-phase listener in activity-period-selector-access-hotfix.js
      // intercepts year-switch clicks first via stopImmediatePropagation, so this
      // branch only runs if that file is ever removed. Keep it consistent: both
      // 2026 and 2027 are live operational periods — always open the dashboard.
      if (state.activityPeriodTab !== selected || state.route === 'archive') {
        setArchiveActivityPeriod(ACTIVE_ACTIVITY_SEASON); // clears archiveActivityPeriod → null
        setGlobalActivityPeriod(selected);
        state.route = 'dashboard';
        syncGlobalActivityPeriodSelector();
        clearScreenDataCache();
        scheduleRender();
      }
      setPeriodMenuOpen(false);
      return;
    }
    if (!wrap) setPeriodMenuOpen(false);
  });

}

let _isRendering = false;
let _pendingRender = false;

const financeInvoiceResume = createFinanceInvoiceResumeRuntime({ getUser: () => state.user, api,
  onChanged: () => { if (state.route === 'finance') {
    clearScreenDataCacheForFinance();
  } }
});
function clearScreenDataCacheForFinance() {
  // The persisted statuses are loaded on the next finance navigation.
  for (const key of Object.keys(state.screenDataCache || {})) if (key.includes('finance')) delete state.screenDataCache[key];
  window.dispatchEvent(new Event('finance-invoice-drafts-changed'));
}
async function render() {
  if (!state.token || state.permissionsReady) financeInvoiceResume.sync();
  notificationRuntime.switchUser(state.token && state.permissionsReady ? state.user?.auth_user_id : '');
  if (_isRendering) {
    _pendingRender = true;
    routeLoads.leave(state.route);
    return;
  }
  _isRendering = true;
  _pendingRender = false;
  try {
    if (SUPABASE_READONLY_CUTOVER && !state.token) {
      bootstrapSupabaseReadonlySession();
    }
    if (!state.token) {
      lastRenderedRoute = null;
      isMobileNavOpen = false;
      mountedShellPermissions = '';
      routeLoads.clear();
      inflightRequests.clear();
      document.body.classList.remove('is-shell-nav-open');
      ui.closeAll();
      app.innerHTML = loginScreen.render(escapeHtml(loginInlineError), escapeHtml(systemNameDisplay()));
      loginScreen.bind({
        root: app,
        onLogin: async (userId, code, errorNode) => {
          loginInlineError = '';
          const clearRoutesSnapshot = () => localStorage.removeItem('dashboard_routes');
          const rollbackToLogin = (message) => {
            setSession(null);
            clearRoutesSnapshot();
            loginInlineError = message;
          };
          beginPerfTimer('login:total');
          try {
            loginPerfStartMs = performance.now();
            loginShellPerfReported = false;
            initialRoutePerfReported = false;
            beginPerfTimer('login:api.login');
            const loginApiStartMs = performance.now();
            console.info('[login username]', { username: userId });
            const data = await withDeadline(api.login(userId, code), BOOTSTRAP_GUARD_MS, 'route_load_timeout');
            const { data: auth } = await withDeadline(supabase.auth.getSession(), BOOTSTRAP_GUARD_MS, 'route_load_timeout');
            if (auth?.session?.user?.id !== data?.user?.auth_user_id) throw new Error('unauthorized');
            loginApiDurationMs = performance.now() - loginApiStartMs;
            endPerfTimer('login:api.login');
            console.info('[login user]', {
              login_username: userId,
              user_id: data?.user?.user_id,
              role: data?.user?.role,
              routes_returned: data?.routes || [],
              default_route: data?.default_route || '',
              has_client_settings: !!data?.client_settings
            });
            hasMountedAuthenticatedShell = false;
            firstAuthenticatedRenderTimerStarted = false;
            firstLoadTimerStarted = false;
            firstDashboardSnapshotTimerStarted = false;
            beginPerfTimer('login:setSession');
            resetDashboardSessionTimeoutState({
              user: { id: data.user?.auth_user_id, last_sign_in_at: new Date().toISOString() }
            });
            setSession({ token: data.token, user: data.user });
            // A classroom activity opened this login in a popup. Complete its
            // secure SSO return before rendering the ordinary dashboard or
            // allowing a post-login service-worker refresh to race navigation.
            if (await resumeInspirationBridge({
              client: supabase, location: window.location, storage: window.sessionStorage
            })) {
              return 'inspiration-redirect';
            }
            clearFinancePrefsIfUserChanged(data.user?.user_id);
            endPerfTimer('login:setSession');
            beginPerfTimer('login:applyBootstrap');
            const bootstrapApplyStartMs = performance.now();
            await loadActivityIdeasAccess(data.user?.user_id);
            applyAuthenticatedBootstrap(data);
            console.info('[effectiveRoutes after applySettingsToRoutes]', {
              effectiveRoutes: effectiveRoutes(),
              default_route: state.route
            });
            refreshOpenEditRequestsCount().catch(() => {});
            refreshPendingApprovedProposalsCount().catch(() => {});
            purgeProposalsRelatedCaches();
            loginBootstrapDurationMs = performance.now() - bootstrapApplyStartMs;
            applyGlobalAccent(accentNameFromStorage(state.clientSettings));
            renderShellLoadingImmediately();
            // eslint-disable-next-line no-console
            console.info('[login-success]', { route: state.route, routes_count: effectiveRoutes().length });
            // eslint-disable-next-line no-console
            console.info('[first-route-render:start]', { route: state.route });
            loginInlineError = '';
            endPerfTimer('login:applyBootstrap');
            render().then(() => {
              // eslint-disable-next-line no-console
              console.info('[first-route-render:success]', { route: state.route });
              if (loginPerfStartMs > 0 && !initialRoutePerfReported) {
                initialRoutePerfReported = true;
                const firstScreenDurationMs = performance.now() - loginPerfStartMs;
                reportPerfMilestone('initial_route_loaded', firstScreenDurationMs, {
                  route: String(state.route || '')
                });
                reportStartupPerf({
                  login_ms: loginApiDurationMs,
                  bootstrap_ms: loginBootstrapDurationMs,
                  first_screen_ms: firstScreenDurationMs,
                  first_route: String(state.route || ''),
                  source: 'login'
                });
              }
              // Preload activities JS bundle in idle time after first screen renders.
              // No API calls — JS parse only; subsequent navigation to activities skips dynamic-import delay.
              if (state.route !== 'activities' && effectiveRoutes().includes('activities')) {
                const scheduleIdle = typeof requestIdleCallback === 'function'
                  ? (cb) => requestIdleCallback(cb, { timeout: 4000 })
                  : (cb) => setTimeout(cb, 2000);
                scheduleIdle(() => {
                  import('./feature-loaders.js')
                    .then(({ preloadScreenModule }) => preloadScreenModule('activities'))
                    .catch(() => {});
                });
              }
            }).catch((error) => {
              const message = error?.message || String(error);
              // eslint-disable-next-line no-console
              console.error('[first route load error]', { route: state.route, error: message });
              loginInlineError = '';
              app.innerHTML = `<div class="ds-error" dir="rtl"><h1>שגיאה בטעינת המסך הראשון</h1><p>${escapeHtml(message)}</p><button type="button" id="logoutBtn">חזרה להתחברות</button></div>`;
              document.getElementById('logoutBtn')?.addEventListener('click', () => {
                setSession(null);
                clearRoutesSnapshot();
                render().catch(() => {});
              });
            });
          } catch (error) {
            endPerfTimer('login:api.login');
            endPerfTimer('login:setSession');
            endPerfTimer('login:applyBootstrap');
            endPerfTimer('login:scheduleRender');
            const msg = error?.message === 'route_load_timeout'
              ? ROUTE_LOAD_ERROR_HE
              : translateApiErrorForUser(error?.message);
            if (errorNode) errorNode.textContent = msg;
            rollbackToLogin(msg);
            throw error;
          } finally {
            endPerfTimer('login:total');
          }
        }
      });
      return;
    }
    await mountScreen();
  } catch (err) {
    if (!state.token) {
      _pendingRender = true;
    } else {
      const screenRoot = document.getElementById('screenRoot');
      if (!state.permissionsReady || !screenRoot) throw err;
      setShellNavBusy(false);
      renderRouteLoadError(screenRoot, err);
    }
  } finally {
    _isRendering = false;
    if (_pendingRender) {
      _pendingRender = false;
      render().catch(() => {});
    }
  }
}


if (!globalThis.__DASHBOARD_SKIP_AUTO_RENDER__) {
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeMobileNav();
    }
  });

  window.addEventListener('resize', () => {
    if (isDesktopViewport()) {
      closeMobileNav();
    }
  });

  if ('serviceWorker' in navigator && !SERVICE_WORKER_ENABLED) {
    navigator.serviceWorker.getRegistrations()
      .then((regs) => Promise.all(regs.map((reg) => reg.unregister())))
      .catch(() => {});
    if (typeof caches !== 'undefined') {
      caches.keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .catch(() => {});
    }
  }

  if ('serviceWorker' in navigator && SERVICE_WORKER_ENABLED) {
    window.addEventListener('load', () => {
      const swUrl = new URL('./sw.js', window.location.href);
      navigator.serviceWorker
        .register(swUrl.href, { updateViaCache: 'none' })
        .then((reg) => {
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              reg.update().catch(() => {});
            }
          });
        })
        .catch(() => {});
    });
  }

  async function startDashboard() {
    try {
      await render();
    } catch (error) {
      if (state.token && !state.permissionsReady && error?.message === 'route_load_timeout') {
        // A stalled read does not invalidate the session. Keep the shell
        // closed until restoreSession revalidates the identity and permissions.
        renderRouteLoadError(app, error, startDashboard);
        return;
      }
      loginInlineError = translateApiErrorForUser(error?.message);
      setSession(null);
      render().catch(() => {});
    }
  }
  void startDashboard();
}
