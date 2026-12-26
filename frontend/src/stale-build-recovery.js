const RECOVERY_SESSION_KEY = 'dashboard_stale_dynamic_import_recovery';
const DASHBOARD_STATIC_CACHE_PREFIX = 'dashboard-static-v';
const RECOVERY_ROUTE_KEY = 'dashboard_stale_recovery_route';
const activeRecoveries = new WeakSet();
let recoveryRouteProvider = () => null;

export function setRecoveryRouteProvider(provider) {
  recoveryRouteProvider = typeof provider === 'function' ? provider : () => null;
}

export function takeRecoveryRoute(win, owner) {
  try {
    const entry = JSON.parse(win?.sessionStorage?.getItem(RECOVERY_ROUTE_KEY) || 'null');
    win?.sessionStorage?.removeItem(RECOVERY_ROUTE_KEY);
    return owner && entry?.owner === owner && typeof entry.route === 'string' ? entry.route : '';
  } catch { return ''; }
}

function rememberRecoveryRoute(win) {
  try {
    const entry = recoveryRouteProvider();
    if (entry?.owner && entry?.route) win.sessionStorage?.setItem(RECOVERY_ROUTE_KEY, JSON.stringify(entry));
  } catch { /* Recovery can proceed without route persistence. */ }
}

async function boundedCleanup(action, timeoutMs = 2500) {
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(action), new Promise(resolve => { timer = setTimeout(resolve, timeoutMs); })]);
  } finally { clearTimeout(timer); }
}

function errorMessage(value) {
  if (value instanceof Error) return value.message || String(value);
  if (value && typeof value === 'object') {
    if (value.message) return String(value.message);
    if (value.reason) return errorMessage(value.reason);
  }
  return String(value || '');
}

export function isStaleDynamicImportError(value) {
  const message = errorMessage(value).toLowerCase();
  return message.includes('failed to fetch dynamically imported module')
    || message.includes('error loading dynamically imported module')
    || message.includes('importing a module script failed');
}

export async function purgeDashboardStaticCaches(cacheStorage = globalThis.caches) {
  if (!cacheStorage?.keys || !cacheStorage?.delete) return [];
  const keys = await cacheStorage.keys();
  const stale = keys.filter((key) => String(key).startsWith(DASHBOARD_STATIC_CACHE_PREFIX));
  await Promise.all(stale.map((key) => cacheStorage.delete(key)));
  return stale;
}

export async function requestFreshServiceWorker(serviceWorker = globalThis.navigator?.serviceWorker) {
  if (!serviceWorker?.getRegistration) return false;
  const registration = await serviceWorker.getRegistration();
  if (!registration) return false;
  try {
    await registration.update();
  } catch {
    // A reload still goes network-first even when the explicit SW update is unavailable.
  }
  registration.waiting?.postMessage?.({ type: 'SKIP_WAITING' });
  return true;
}

function currentBuildMarker(win) {
  return String(win?.__FRONTEND_BUILD_MARKER__ || win?.__HOTFIX_VERSION__ || 'unknown-build');
}

export async function recoverFromStaleBuild({
  win = globalThis.window,
  cacheStorage = globalThis.caches,
  serviceWorker = globalThis.navigator?.serviceWorker,
  force = false
} = {}) {
  if (!win?.location?.reload || activeRecoveries.has(win)) return false;
  const marker = currentBuildMarker(win);
  try {
    const storage = win.sessionStorage;
    if (!force && (!storage?.getItem || !storage?.setItem || storage.getItem(RECOVERY_SESSION_KEY) === marker)) return false;
    storage?.setItem(RECOVERY_SESSION_KEY, marker);
  } catch {
    // Without a persistent guard, only an explicit retry is safe (no reload loop).
    if (!force) return false;
  }
  activeRecoveries.add(win);

  console.warn('[stale-build] recovering from a missing dynamic module', { marker });
  try {
    await boundedCleanup(() => purgeDashboardStaticCaches(cacheStorage));
  } catch (error) {
    console.warn('[stale-build] cache cleanup skipped', error);
  }
  try {
    await boundedCleanup(() => requestFreshServiceWorker(serviceWorker));
  } catch (error) {
    console.warn('[stale-build] service worker refresh skipped', error);
  }
  try {
    rememberRecoveryRoute(win);
    win.location.reload();
    return true;
  } finally {
    activeRecoveries.delete(win);
  }
}

export function installStaleBuildRecovery(win = globalThis.window, recover = recoverFromStaleBuild) {
  if (!win?.addEventListener || win.__DASHBOARD_STALE_BUILD_RECOVERY_BOUND__) return false;
  win.__DASHBOARD_STALE_BUILD_RECOVERY_BOUND__ = true;

  win.addEventListener('vite:preloadError', () => {
    // Vite 6 resolves a failed dynamic import to undefined if this event is canceled.
    // Keep recovery active, but let the original rejection reach the route loader.
    void recover({ win });
  });

  win.addEventListener('unhandledrejection', (event) => {
    if (!isStaleDynamicImportError(event?.reason)) return;
    event?.preventDefault?.();
    void recover({ win });
  });
  return true;
}

if (typeof window !== 'undefined') installStaleBuildRecovery(window);
