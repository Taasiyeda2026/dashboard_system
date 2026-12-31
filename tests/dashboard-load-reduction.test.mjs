import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createRouteLoadControl, noteRouteLoadInvalidation } from '../frontend/src/route-load-control.js';

const read = (rel) => readFileSync(new URL(`../frontend/src/${rel}`, import.meta.url), 'utf8');
const slice = (src, from, to) => {
  const start = src.indexOf(from);
  const end = src.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `missing ${from}`);
  return src.slice(start, end);
};
const flush = () => new Promise((resolve) => setImmediate(resolve));
const until = async (check) => {
  for (let i = 0; i < 200 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(check());
};

for (const name of ['sessionStorage', 'localStorage']) {
  const store = new Map();
  globalThis[name] = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear()
  };
}

// Every network call stays inside this stub.
const net = { calls: [], hold: () => false, rows: () => [] };
globalThis.fetch = (input, init = {}) => {
  const table = new URL(String(input?.url || input)).pathname.split('/').pop();
  const call = { table, aborted: false };
  net.calls.push(call);
  const respond = () => new Response(JSON.stringify(net.rows(table)), { status: 200, headers: { 'content-type': 'application/json' } });
  call.release = () => {};
  if (!net.hold(table)) return Promise.resolve(respond());
  return new Promise((resolve, reject) => {
    call.release = () => resolve(respond());
    const abort = () => { call.aborted = true; reject(new DOMException('Aborted', 'AbortError')); };
    if (init.signal?.aborted) abort();
    else init.signal?.addEventListener('abort', abort, { once: true });
  });
};
await import('../frontend/src/network-request-dedupe.js');
const { supabase } = await import('../frontend/src/supabase-client.js');
const { api } = await import('../frontend/src/api.js');
const { state } = await import('../frontend/src/state.js');
const { createFinanceInvoiceResumeRuntime } = await import('../frontend/src/microsoft/finance-invoice-mail.js');
after(() => { supabase?.auth?.stopAutoRefresh?.(); });

function resetNet(hold, rows = () => []) {
  net.calls = [];
  net.hold = hold;
  net.rows = rows;
}

const main = read('main.js');
function router() {
  const inflightRequests = new Map();
  const routeLoads = createRouteLoadControl(inflightRequests);
  const ctx = {
    inflightRequests, routeLoads, api: {}, performance, console, setTimeout, clearTimeout,
    state: { route: 'a', screenDataCache: {} },
    ROUTE_LOAD_GUARD_MS: 20, _pendingRender: true,
    screenDataCacheKey: () => ctx.state.route,
    screenCacheTtl: () => 60000,
    pushDuplicateRequestPerf() {}, maybePersistScreenCacheEntry() {}
  };
  const mount = slice(main, 'const screenLoad = loadScreenDataWithCache(screen);', "endPerfTimer('route:loadData');");
  runInNewContext([
    slice(main, 'function withDeadline(', 'function flushPaint('),
    slice(main, 'async function loadScreenDataWithCache(', '\n}\n') + '\n}',
    `this.mount = async (screen) => { const cacheKey = screenDataCacheKey(); const requestedRoute = state.route; ${mount} return data; };`,
    'this.invalidate = () => invalidateActivityDataCaches();',
    slice(main, 'function invalidateActivityDataCaches(', '\n}\n') + '\n}'
  ].join('\n'), Object.assign(ctx, { noteRouteLoadInvalidation, persistCacheDelete() {} }));
  return ctx;
}

function slowScreen(cancellableLoad = false) {
  const screen = { cancellableLoad, loads: [] };
  screen.load = ({ signal }) => new Promise((resolve, reject) => screen.loads.push({ signal, resolve, reject }));
  return screen;
}

test('leaving a screen aborts its cancellable load and frees navigation at once', async () => {
  const ctx = router();
  ctx.ROUTE_LOAD_GUARD_MS = 5000;
  const screen = slowScreen(true);
  const mounted = ctx.mount(screen);
  assert.equal(ctx.routeLoads.leave('a'), false);
  ctx.state.route = 'b';
  assert.equal(ctx.routeLoads.leave('b'), true);
  assert.equal(await mounted, undefined);
  assert.equal(screen.loads[0].signal.aborted, true);
  assert.equal(ctx.inflightRequests.size, 0);
  screen.loads[0].resolve({ rows: [] });
  await flush();
  assert.deepEqual(Object.keys(ctx.state.screenDataCache), []);
});

test('a timeout aborts a cancellable load and the retry starts one fresh load', async () => {
  const ctx = router();
  const screen = slowScreen(true);
  await assert.rejects(ctx.mount(screen), /route_load_timeout/);
  assert.equal(screen.loads[0].signal.aborted, true);
  const retry = ctx.mount(screen);
  screen.loads[1].resolve({ ok: true });
  assert.deepEqual(await retry, { ok: true });
});

test('the first retry replaces an expired shared load and ignores late data', async () => {
  const ctx = router();
  const screen = slowScreen();
  await assert.rejects(ctx.mount(screen), /route_load_timeout/);
  assert.equal(ctx.inflightRequests.size, 0);
  const retry = ctx.mount(screen);
  assert.equal(screen.loads.length, 2);
  screen.loads[0].resolve({ stale: true });
  await flush();
  assert.equal(ctx.state.screenDataCache.a, undefined);
  assert.equal(ctx.inflightRequests.size, 1);
  screen.loads[1].resolve({ ok: true });
  assert.deepEqual(await retry, { ok: true });
});

test('leaving a shared load frees navigation and a return joins only valid work', async () => {
  for (const invalidate of [false, true]) {
    const ctx = router();
    const screen = slowScreen();
    const first = ctx.mount(screen);
    ctx.state.route = 'b';
    assert.equal(ctx.routeLoads.leave('b'), true);
    assert.equal(await first, undefined);
    if (invalidate) ctx.invalidate();
    ctx.state.route = 'a';
    const next = ctx.mount(screen);
    assert.equal(screen.loads.length, invalidate ? 2 : 1);
    screen.loads.at(-1).resolve({ ok: true });
    assert.deepEqual(await next, { ok: true });
  }
});

test('a GET past the route deadline cannot pin a fresh retry', async (t) => {
  const url = 'https://example.supabase.co/rest/v1/activities?select=stalled';
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  resetNet(() => true);
  const old = fetch(url);
  now = 25001;
  const fresh = fetch(url);
  assert.equal(net.calls.length, 2);
  net.calls[0].release();
  await old;
  const joined = fetch(url);
  assert.equal(net.calls.length, 2);
  net.calls[1].release();
  await Promise.all([fresh, joined]);
});

test('aborting one caller keeps a shared GET alive for the others', async () => {
  const url = 'https://example.supabase.co/rest/v1/activities?select=id';
  resetNet(() => true);
  const first = new AbortController();
  const a = fetch(url, { signal: first.signal });
  const b = fetch(url);
  first.abort();
  await assert.rejects(a, { name: 'AbortError' });
  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].aborted, false);
  net.calls[0].release();
  assert.deepEqual(await (await b).json(), []);

  const only = new AbortController();
  const c = fetch(url, { signal: only.signal });
  only.abort();
  await assert.rejects(c, { name: 'AbortError' });
  assert.equal(net.calls[1].aborted, true);
  net.hold = () => false;
  assert.deepEqual(await (await fetch(url)).json(), []);
  assert.equal(net.calls.length, 3);
});

test('route readers abort their network requests and stop follow-up reads', { skip: !supabase }, async () => {
  state.user = { role: 'admin', user_id: 'u1', auth_user_id: 'u1' };
  supabase.auth.getSession = async () => ({ data: { session: { user: { id: 'u1' } } }, error: null });
  const rows = (table) => ({
    proposals_agreements_directory_view: [{ id: 'p1' }],
    edit_requests: Array.from({ length: 120 }, (_, i) => ({ request_id: i, source_row_id: `A-${i}`, requested_by_user_id: 'u1' }))
  })[table] || [];
  const proposals = (signal) => api.proposalsAgreements({ limit: 50, includeLinkedDocuments: true, signal });
  const cases = [
    [(signal) => api.week({ week_offset: 0, signal }), 'activities'],
    [(signal) => api.month({ ym: '2026-12', signal }), 'activities'],
    [proposals, 'proposals_agreements_directory_view'],
    [proposals, 'proposal_agreement_items'],
    [proposals, 'proposal_linked_documents'],
    [(signal) => api.editRequests({ signal }), 'edit_requests'],
    [(signal) => api.editRequests({ signal }), 'activities']
  ];
  for (const [load, table] of cases) {
    resetNet((name) => name === table, rows);
    const controller = new AbortController();
    const result = load(controller.signal);
    await until(() => net.calls.some((call) => call.table === table));
    const sent = net.calls.length;
    controller.abort();
    await assert.rejects(result, /route_load_cancelled/, table);
    assert.equal(net.calls.find((call) => call.table === table).aborted, true, table);
    assert.equal(net.calls.length, sent);
    resetNet(() => false, rows);
    assert.ok(await load(new AbortController().signal));
  }
});

test('only the wired screens opt in to cancellation', () => {
  for (const name of ['week', 'month', 'proposals-agreements', 'edit-requests']) {
    assert.match(read(`screens/${name}.js`), /cancellableLoad: true,\s+(async )?load/);
  }
  assert.match(main, /_pendingRender = true;\s+routeLoads\.leave\(state\.route\);/);
});

test('repeated clicks on one activity share a single open', async () => {
  const src = read('screens/activities.js');
  const opened = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const ctx = {
    ui: {},
    activityDetailCacheKey: (row) => row.RowID,
    loadAndOpenActivityDetail: async (row) => { await gate; opened.push(row.RowID); }
  };
  runInNewContext(slice(src, 'let pendingActivityDetailOpen', 'let activitiesLoadGeneration')
    + slice(src, 'function openActivityDetail(', 'async function loadAndOpenActivityDetail('), ctx);
  const clicks = Array.from({ length: 13 }, () => ctx.openActivityDetail({ RowID: '2323' }));
  release();
  await Promise.all(clicks);
  assert.deepEqual(opened, ['2323']);
  await ctx.openActivityDetail({ RowID: '2323' });
  assert.equal(opened.length, 2);
});

test('polling pauses in hidden tabs and resumes when visible', async (t) => {
  const timers = [];
  t.mock.method(globalThis, 'setInterval', (fn) => timers.push(fn));
  t.mock.method(globalThis, 'clearInterval', () => {});
  const target = new EventTarget();
  target.document = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
  let polls = 0;
  const runtime = createFinanceInvoiceResumeRuntime({
    getUser: () => ({ auth_user_id: 'issuer', role: 'admin' }), target, tokenProvider: async () => 'token',
    api: { pendingFinanceDelegatedAccounts: async () => { polls += 1; return []; }, dispatchFinanceTransactionAccount: async () => {} }
  });
  runtime.sync();
  await flush();
  const initial = polls;
  assert.ok(initial > 0);
  timers[0]();
  await flush();
  assert.equal(polls, initial);
  target.document.visibilityState = 'visible';
  target.document.dispatchEvent(new Event('visibilitychange'));
  await flush();
  assert.equal(polls, initial + 1);
  timers[0]();
  await flush();
  assert.equal(polls, initial + 2);
  runtime.stop();

  for (const [file, from, to] of [
    ['end-dates-live-fix.js', 'setInterval(() => {', '60000);'],
    ['gefen-start-reminder-runtime.js', 'window.setInterval(', 'POLL_INTERVAL_MS);'],
    ['screens/activities.js', 'state.activityCoordinationTimer = setInterval(', '30000);']
  ]) {
    let count = 0;
    let poll;
    const document = { visibilityState: 'hidden', querySelector: () => ({}) };
    const setInterval = (fn) => { poll = fn; };
    const hit = () => { count += 1; };
    runInNewContext(slice(read(file), from, to) + to, {
      document, setInterval, window: { setInterval }, state: {}, POLL_INTERVAL_MS: 1,
      refresh: hit, scheduleReminderCheck: hit, reconcileNow: hit
    });
    poll();
    assert.equal(count, 0, file);
    document.visibilityState = 'visible';
    poll();
    assert.equal(count, 1, file);
  }
});
