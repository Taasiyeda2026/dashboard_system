import test from 'node:test';
import assert from 'node:assert/strict';
import {
  installStaleBuildRecovery,
  isStaleDynamicImportError,
  recoverFromStaleBuild,
  setRecoveryRouteProvider,
  takeRecoveryRoute
} from '../frontend/src/stale-build-recovery.js';

test('recognizes stale Vite dynamic-import failures without treating generic network errors as stale builds', () => {
  assert.equal(isStaleDynamicImportError(new TypeError('Failed to fetch dynamically imported module: https://example.test/assets/chunk-old.js')), true);
  assert.equal(isStaleDynamicImportError(new Error('Error loading dynamically imported module')), true);
  assert.equal(isStaleDynamicImportError(new Error('Importing a module script failed')), true);
  assert.equal(isStaleDynamicImportError(new Error('Failed to fetch attendance rows')), false);
});

test('binds Vite preload recovery and the unhandled-rejection fallback', async () => {
  const handlers = new Map();
  let recoveries = 0;
  const win = {
    addEventListener(name, handler) { handlers.set(name, handler); }
  };
  const recover = async () => { recoveries += 1; };
  assert.equal(installStaleBuildRecovery(win, recover), true);
  assert.equal(installStaleBuildRecovery(win, recover), false);

  let prevented = 0;
  handlers.get('vite:preloadError')({ preventDefault() { prevented += 1; } });
  handlers.get('unhandledrejection')({
    reason: new TypeError('Failed to fetch dynamically imported module: old.js'),
    preventDefault() { prevented += 1; }
  });
  handlers.get('unhandledrejection')({
    reason: new Error('ordinary request failed'),
    preventDefault() { prevented += 100; }
  });
  await Promise.resolve();
  assert.equal(recoveries, 2);
  assert.equal(prevented, 1);
});

test('recovery purges only dashboard static caches, refreshes the worker and reloads once per build', async () => {
  const store = new Map();
  const sessionStorage = {
    getItem(key) { return store.get(key) || null; },
    setItem(key, value) { store.set(key, String(value)); }
  };
  let reloads = 0;
  const win = {
    __FRONTEND_BUILD_MARKER__: 'build-20261006',
    sessionStorage,
    location: { reload() { reloads += 1; } }
  };
  const deleted = [];
  const cacheStorage = {
    async keys() { return ['dashboard-static-v1913', 'dashboard-static-v1914', 'unrelated-cache']; },
    async delete(key) { deleted.push(key); return true; }
  };
  let updates = 0;
  const messages = [];
  const serviceWorker = {
    async getRegistration() {
      return {
        async update() { updates += 1; },
        waiting: { postMessage(message) { messages.push(message); } }
      };
    }
  };

  assert.equal(await recoverFromStaleBuild({ win, cacheStorage, serviceWorker }), true);
  assert.deepEqual(deleted, ['dashboard-static-v1913', 'dashboard-static-v1914']);
  assert.equal(updates, 1);
  assert.deepEqual(messages, [{ type: 'SKIP_WAITING' }]);
  assert.equal(reloads, 1);
  assert.equal(await recoverFromStaleBuild({ win, cacheStorage, serviceWorker }), false);
  assert.equal(reloads, 1);
});


test('preserves Vite dynamic-import rejection instead of returning undefined to the screen loader', async () => {
  const handlers = new Map();
  let recoveries = 0;
  const win = { addEventListener(name, handler) { handlers.set(name, handler); } };
  installStaleBuildRecovery(win, async () => { recoveries += 1; });

  // Vite 6.4.2 importAnalysisBuild: baseModule().catch(handlePreloadError).
  // A canceled preload event causes handlePreloadError to return undefined.
  function handlePreloadError(error) {
    const event = new Event('vite:preloadError', { cancelable: true });
    event.payload = error;
    handlers.get(event.type)(event);
    if (!event.defaultPrevented) throw error;
  }

  const original = new TypeError('Failed to fetch dynamically imported module: impact-feedback-old.js');
  const load = (importModule) => importModule().catch(handlePreloadError).then((module) => module.impactFeedbackScreen);
  await assert.rejects(load(() => Promise.reject(original)), (error) => error === original);
  assert.equal(recoveries, 1);

  const screen = { render() {} };
  assert.equal(await load(() => Promise.resolve({ impactFeedbackScreen: screen })), screen);
  assert.equal(recoveries, 1);
});


test('new release marker re-enables automatic recovery; explicit retry works after the guard', async () => {
  const store = new Map();
  let reloads = 0;
  const win = { __FRONTEND_BUILD_MARKER__: 'sha-a', sessionStorage: {
    getItem: key => store.get(key), setItem: (key, value) => store.set(key, value)
  }, location: { reload() { reloads++; } } };
  const options = { win, cacheStorage: null, serviceWorker: null };
  assert.equal(await recoverFromStaleBuild(options), true);
  assert.equal(await recoverFromStaleBuild(options), false);
  win.__FRONTEND_BUILD_MARKER__ = 'sha-b';
  assert.equal(await recoverFromStaleBuild(options), true);
  assert.equal(await recoverFromStaleBuild({ ...options, force: true }), true);
  assert.equal(reloads, 3);
});

test('concurrent recovery requests coalesce and unavailable session storage does not loop', async () => {
  let reloads = 0;
  const store = new Map();
  const win = { sessionStorage: { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) }, location: { reload() { reloads++; } } };
  const options = { win, cacheStorage: null, serviceWorker: null };
  const first = recoverFromStaleBuild(options);
  assert.equal(await recoverFromStaleBuild({ ...options, force: true }), false);
  assert.equal(await first, true);
  assert.equal(await recoverFromStaleBuild({ ...options, win: { location: win.location } }), false);
  assert.equal(reloads, 1);
});

test('recovery route is consumed once and cannot transfer between users', async () => {
  const store = new Map();
  const win = { sessionStorage: { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) }, location: { reload() {} } };
  const options = { win, cacheStorage: null, serviceWorker: null, force: true };
  setRecoveryRouteProvider(() => ({ owner: 'user-a', route: 'activity-ideas' }));
  try {
    await recoverFromStaleBuild(options);
    assert.equal(takeRecoveryRoute(win, 'user-a'), 'activity-ideas');
    assert.equal(takeRecoveryRoute(win, 'user-a'), '');
    await recoverFromStaleBuild(options);
    assert.equal(takeRecoveryRoute(win, 'user-b'), '');
    assert.equal(takeRecoveryRoute(win, 'user-a'), '');
  } finally { setRecoveryRouteProvider(null); }
});
