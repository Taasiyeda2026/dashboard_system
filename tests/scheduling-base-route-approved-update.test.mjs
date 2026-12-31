import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import * as contract from '../supabase/functions/_shared/travel-cache-contract.js';
import { parseGoogleRouteMetrics } from '../supabase/functions/scheduling-route/route-metrics.js';
import { selectPendingRouteBatch } from '../supabase/functions/scheduling-route/pending-batch.js';

const source = fs.readFileSync(new URL('../supabase/functions/scheduling-route/index.ts', import.meta.url), 'utf8');
const script = stripTypeScriptTypes(source.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, ''))
  + '\nthis.run = runBuildCache; this.processPair = processPair; this.buildSchoolSchoolPairs = buildSchoolSchoolPairs;';

const schools = [
  { school_id: 1, school_name: 'Alpha', authority_id: 1, authority_name: 'Town', address: 'Alpha, Town, ישראל' },
  { school_id: 2, school_name: 'Beta', authority_id: 1, authority_name: 'Town', address: 'Beta, Town, ישראל' }
];
const point = (id, latitude, longitude) => ({
  entity_key: `school_id:${id}`, latitude, longitude,
  approval_source: 'manager_confirmed', confirmed_at: '2026-10-17T03:00:00Z'
});

function row(a, b, distance = 0, extra = {}) {
  const from = schools[a - 1], to = schools[b - 1];
  return {
    origin_key: contract.cacheKey(from.address), destination_key: contract.cacheKey(to.address),
    origin_address: from.address, destination_address: to.address,
    origin_type: 'school', destination_type: 'school',
    origin_school_id: a, destination_school_id: b,
    origin_entity_key: `school_id:${a}`, destination_entity_key: `school_id:${b}`,
    distance_km: distance, duration_minutes: distance ? 3 : 0,
    provider: distance ? 'google' : 'google_verified_zero',
    location_suspect: false, calculated_at: '2026-10-17T04:00:00Z',
    expires_at: '9999-12-31T23:59:59.999Z', ...extra
  };
}

function fixture(options = {}) {
  const data = {
    scheduling_travel_cache: options.cache || [row(1, 2), row(2, 1, 4)],
    scheduling_route_approved_points: options.approved ?? [point(1, 32.69, 35.03), point(2, 32.70, 35.04)],
    scheduling_route_missing_queue: options.queue || [],
    scheduling_route_location_hints: [],
    schools: schools.map(s => ({ id: s.school_id, semel_mosad: 1000 + s.school_id })),
    activities: schools.map(s => ({ emp_id: 9, emp_id_2: null, school_id: s.school_id, activity_season: 'school_2027', status: '' }))
  };
  const writes = [], google = [], official = [];
  const db = {
    async rpc(name) {
      if (name === 'scheduling_authority_school_locations') return { data: structuredClone(schools), error: null };
      if (name === 'scheduling_active_instructor_locations') return { data: [], error: null };
      throw new Error(name);
    },
    from(table) {
      const filters = [];
      let op = 'read', payload, range = null, limit = null;
      const q = {
        select() { return q; },
        eq(k, v) { filters.push(r => r[k] === v); return q; },
        in(k, vs) { filters.push(r => vs.includes(r[k])); return q; },
        not(k, operator, v) { filters.push(r => r[k] != null); return q; },
        range(a, b) { range = [a, b]; return q; },
        limit(n) { limit = n; return q; },
        upsert(p) { op = 'upsert'; payload = p; return q; },
        delete() { op = 'delete'; return q; },
        then(resolve, reject) {
          return Promise.resolve().then(() => {
            if (options.failTable === table && op === 'read') return { data: null, error: { message: 'read failed' } };
            const rows = data[table];
            if (!rows) throw new Error('Unknown table ' + table);
            if (op === 'upsert') {
              writes.push({ op, table, payload: structuredClone(payload) });
              const i = rows.findIndex(r => r.origin_key === payload.origin_key && r.destination_key === payload.destination_key);
              if (i < 0) rows.push({ location_suspect: false, ...structuredClone(payload) });
              else rows[i] = { ...rows[i], ...structuredClone(payload) };
              return { data: null, error: null };
            }
            let found = rows.filter(r => filters.every(f => f(r)));
            if (op === 'delete') {
              writes.push({ op, table });
              data[table] = rows.filter(r => !found.includes(r));
              return { data: null, error: null };
            }
            if (range) found = found.slice(range[0], range[1] + 1);
            if (limit != null) found = found.slice(0, limit);
            return { data: structuredClone(found), error: null };
          }).then(resolve, reject);
        }
      };
      return q;
    }
  };
  const fetch = async (url, init) => {
    if (String(url).startsWith('https://data.gov.il/')) {
      official.push(String(url));
      if (options.officialUnavailable) return new Response('', { status: 503 });
      return Response.json({ result: { records: schools.map(s => ({
        SEMEL_MOSAD: String(1000 + s.school_id),
        UTM_X: String(35.05 + s.school_id / 100),
        UTM_Y: String(32.71 + s.school_id / 100),
        RAMAT_DIYUK_MIKUM: 'גבוהה מאוד'
      })) } });
    }
    assert.equal(String(url), 'https://routes.googleapis.com/directions/v2:computeRoutes');
    const body = JSON.parse(init.body);
    google.push(body);
    if (options.quota) return new Response('', { status: 429 });
    const resolved = !options.alwaysZero && body.origin.location && body.destination.location;
    return Response.json({ routes: [resolved
      ? { distanceMeters: 850, duration: '120s', legs: [{ startLocation: body.origin.location, endLocation: body.destination.location }] }
      : { duration: '0s', legs: [{
          startLocation: { latLng: { latitude: 32.68, longitude: 35.02 } },
          endLocation: { latLng: { latitude: 32.68, longitude: 35.02 } }
        }] }] });
  };
  const ctx = vm.createContext({
    ...contract, sharedCacheKey: contract.cacheKey, parseGoogleRouteMetrics, selectPendingRouteBatch,
    Deno: { serve() {}, env: { get() { return ''; } } },
    fetch, Response, URL, URLSearchParams, AbortSignal, console, structuredClone
  });
  vm.runInContext(script, ctx);
  const run = async (mode = 'build_cache') => {
    const response = await ctx.run(db, 'test-key', { mode, scope: 'school_school', limit: 50 });
    return response.json();
  };
  const find = (a, b) => data.scheduling_travel_cache.find(r =>
    r.origin_key === contract.cacheKey(schools[a - 1].address)
    && r.destination_key === contract.cacheKey(schools[b - 1].address));
  const process = async (a, b) => {
    const pairs = ctx.buildSchoolSchoolPairs(schools.map(s => ({ ...s, entity_key: `school_id:${s.school_id}` })));
    return ctx.processPair(db, pairs.find(p => p.origin_school_id === a && p.destination_school_id === b), 'test-key');
  };
  return { data, writes, google, official, run, find, process };
}

test('coverage and update reuse a valid canonical route hidden by an outdated approved duplicate', async () => {
  const stale = row(1, 2, 1.165, {
    origin_key: 'approved:school_id:1', destination_key: 'approved:school_id:2',
    destination_address: 'Town', provider: 'google_approved_coordinates'
  });
  const f = fixture({ cache: [row(1, 2, 1.165, { provider: 'google_approved_coordinates' }), stale, row(2, 1, 4)] });
  const before = structuredClone(f.data);
  assert.equal((await f.run('coverage')).missing_count, 0);
  assert.equal((await f.run()).missing_count, 0);
  assert.equal(f.google.length, 0);
  assert.deepEqual(f.data, before);
});

test('update uses approved coordinates, stores canonical routes and skips completed routes on later clicks', async () => {
  const old = row(1, 2, 0, {
    origin_key: 'approved:school_id:1', destination_key: 'approved:school_id:2',
    destination_address: 'Old address', provider: 'google_approved_coordinates'
  });
  const f = fixture({ cache: [row(1, 2), old, row(2, 1, 4)] });
  const approved = structuredClone(f.data.scheduling_route_approved_points);
  const valid = structuredClone(f.find(2, 1));
  const result = await f.run();
  assert.equal(result.inserted_count, 1);
  assert.equal(result.failed_count, 0);
  assert.equal(f.google.length, 1);
  assert.deepEqual(f.google[0].origin, { location: { latLng: { latitude: 32.69, longitude: 35.03 } } });
  assert.deepEqual(f.google[0].destination, { location: { latLng: { latitude: 32.70, longitude: 35.04 } } });
  assert.equal(f.find(1, 2).distance_km, 0.85);
  assert.equal(f.find(1, 2).duration_minutes, 2);
  assert.equal(f.find(1, 2).provider, 'google_approved_coordinates');
  assert.deepEqual(f.find(2, 1), valid);
  assert.deepEqual(f.data.scheduling_route_approved_points, approved);
  assert.ok(f.data.scheduling_travel_cache.some(r => r.origin_key === old.origin_key));
  assert.equal((await f.run()).processed_count, 0);
  assert.equal(f.google.length, 1);
  assert.equal(f.official.length, 0);
});

test('update copies a usable entity-specific route to the canonical key without another Google call', async () => {
  const saved = row(1, 2, 2, {
    origin_key: 'approved:school_id:1', destination_key: 'approved:school_id:2',
    provider: 'google_approved_coordinates',
    query_origin_address: '32.69,35.03', query_destination_address: '32.7,35.04'
  });
  const f = fixture({ cache: [saved, row(2, 1, 4)] });
  const result = await f.process(1, 2);
  assert.equal(result.inserted, true);
  assert.equal(f.google.length, 0);
  assert.equal(f.find(1, 2).distance_km, 2);
  assert.equal(f.find(1, 2).calculated_at, saved.calculated_at);
  assert.equal(f.data.scheduling_travel_cache.length, 3);
});

test('previously reviewed GPS route is restored from saved evidence without Google', async () => {
  const evidence = {
    provider: 'google_latest_confirmed_gps_20261017', created_at: '2026-10-17T03:46:34Z',
    distance_km: 1.719, duration_minutes: 5,
    origin_entity_key: 'school_id:1', destination_entity_key: 'school_id:2',
    canonical_origin_key: contract.cacheKey(schools[0].address),
    canonical_destination_key: contract.cacheKey(schools[1].address)
  };
  const f = fixture({ queue: [{ status: 'resolved', review_evidence: { verified_route_20261017: evidence } }] });
  const result = await f.run();
  assert.equal(result.inserted_count, 1);
  assert.equal(f.google.length, 0);
  assert.equal(f.find(1, 2).distance_km, 1.719);
  assert.equal(f.find(1, 2).calculated_at, '2026-10-17T03:46:34.000Z');

  const newer = point(2, 32.72, 35.06);
  newer.confirmed_at = '2026-12-01T00:00:00Z';
  const changed = fixture({
    approved: [point(1, 32.69, 35.03), newer],
    queue: [{ status: 'resolved', review_evidence: { verified_route_20261017: evidence } }]
  });
  await changed.run();
  assert.equal(changed.google.length, 1);
  assert.equal(changed.find(1, 2).query_destination_address, '32.72,35.06');
});

test('zero address routes fall back to official school coordinates while preserving approved endpoints', async () => {
  for (const previousZero of [true, false]) {
    const f = fixture({
      cache: previousZero ? [row(1, 2), row(2, 1, 4)] : [row(2, 1, 4)],
      approved: [point(1, 32.69, 35.03)]
    });
    const result = await f.run();
    assert.equal(result.inserted_count, 1);
    assert.equal(f.google.length, previousZero ? 1 : 2);
    const last = f.google.at(-1);
    assert.deepEqual(last.origin.location.latLng, { latitude: 32.69, longitude: 35.03 });
    assert.deepEqual(last.destination.location.latLng, { latitude: 32.71 + 2 / 100, longitude: 35.05 + 2 / 100 });
    assert.equal(f.data.scheduling_route_approved_points.length, 1);
    if (!previousZero) {
      assert.equal(f.google[0].destination.address, 'Beta, Town, ישראל');
    }
  }
});

test('unresolved zero routes are reported as failures and never written or counted as repaired', async () => {
  const f = fixture({ approved: [], officialUnavailable: true });
  const before = structuredClone(f.data);
  const result = await f.run();
  assert.equal(result.inserted_count, 0);
  assert.equal(result.failed_count, 1);
  assert.equal(result.missing_count, 1);
  assert.equal(result.failures[0].reason, 'unverified_zero_route');
  assert.deepEqual(f.data, before);
});

test('quarantined and conflicting routes remain blocked', async () => {
  for (const blocked of [
    row(1, 2, 0, { location_suspect: true }),
    row(1, 2, 0, { origin_school_id: 3, origin_entity_key: 'school_id:3' })
  ]) {
    const f = fixture({ cache: [blocked, row(2, 1, 4)] });
    const result = await f.run();
    assert.equal(result.failed_count, 1);
    assert.equal(f.google.length, 0);
    assert.equal(f.writes.length, 0);
  }
});

test('an address route incompatible with approved coordinates is recalculated once', async () => {
  const wrong = row(1, 2, 48.355, {
    duration_minutes: 47,
    query_origin_address: 'Alpha, Alpha, Town, ישראל',
    query_destination_address: 'Beta, Beta, Town, ישראל'
  });
  const plausible = row(2, 1, 4, {
    query_origin_address: 'Beta, Town, ישראל',
    query_destination_address: 'Alpha, Town, ישראל'
  });
  const f = fixture({
    cache: [wrong, plausible],
    approved: [point(1, 32.6996237254798, 35.0404639134925), point(2, 32.6974, 35.0371)]
  });
  const kept = structuredClone(f.find(2, 1));
  const approved = structuredClone(f.data.scheduling_route_approved_points);

  assert.equal((await f.run('coverage')).missing_count, 1);
  const result = await f.run();
  assert.equal(result.inserted_count, 1);
  assert.equal(result.failed_count, 0);
  assert.equal(f.google.length, 1);
  assert.deepEqual(f.google[0].origin, { location: { latLng: { latitude: 32.6996237254798, longitude: 35.0404639134925 } } });
  assert.deepEqual(f.google[0].destination, { location: { latLng: { latitude: 32.6974, longitude: 35.0371 } } });
  assert.equal(f.find(1, 2).distance_km, 0.85);
  assert.equal(f.find(1, 2).provider, 'google_approved_coordinates');
  assert.deepEqual(f.find(2, 1), kept);
  assert.deepEqual(f.data.scheduling_route_approved_points, approved);
  assert.equal((await f.run('coverage')).missing_count, 0);
  assert.equal((await f.run()).processed_count, 0);
  assert.equal(f.google.length, 1);
});

test('approved point read failure and Google quota stop without writing routes', async () => {
  const failed = fixture({ failTable: 'scheduling_route_approved_points' });
  assert.equal((await failed.run()).error, 'cache_read_failed');
  assert.equal(failed.google.length, 0);
  assert.equal(failed.writes.length, 0);

  const quota = fixture({ quota: true });
  assert.equal((await quota.run()).error, 'route_provider_rate_limited');
  assert.equal(quota.writes.length, 0);
});

test('route failures identify each route by name and explain the reason', async () => {
  const { distanceBuildFailureDetails } = await import('../frontend/src/screens/course-scheduling-distance-build.js');
  const f = fixture({ approved: [], officialUnavailable: true });
  const result = await f.run();
  assert.equal(result.failures[0].origin_name, 'Alpha');
  assert.equal(result.failures[0].destination_name, 'Beta');

  const data = {
    instructors: [{ emp_id: 9, full_name: 'Instructor Nine' }],
    schoolLocations: schools
  };
  const failures = [
    ...result.failures,
    { entity_type: 'instructor_school', entity_id: 'instructor:9->school_id:2', reason: 'route_not_found' },
    { entity_type: 'school_school', entity_id: 'school_id:2->school_id:1', reason: 'location_review_required' }
  ];
  const details = distanceBuildFailureDetails(failures, data);
  assert.deepEqual(details, [
    { route: 'מוצא: Alpha (Town) · יעד: Beta (Town)', reason: 'שירות המפות החזיר מרחק אפס בין שני מקומות שונים. המסלול לא נשמר.' },
    { route: 'מוצא: Instructor Nine · יעד: Beta (Town)', reason: 'לא נמצא מסלול עבור אחת הכתובות. בדקו את הכתובת במקור הנתונים.' },
    { route: 'מוצא: Beta (Town) · יעד: Alpha (Town)', reason: 'המסלול חסום עד לבדיקת מיקומי המוצא והיעד.' }
  ]);
  assert.equal(distanceBuildFailureDetails(result.failures)[0].route, 'מוצא: Alpha · יעד: Beta');

  const screen = fs.readFileSync(new URL('../frontend/src/screens/course-scheduling.js', import.meta.url), 'utf8');
  const start = screen.indexOf('  const doneMessage = text(state.courseSchedulingDistanceDoneMessage);');
  const end = screen.indexOf('  const actionRequiredCount =', start);
  const renderStart = screen.indexOf('${routeFailures.length ?', end);
  const renderEnd = screen.indexOf('\n', renderStart);
  assert.ok(start >= 0 && end > start && renderStart > end);
  const { escapeHtml } = await import('../frontend/src/screens/shared/html.js');
  const render = vm.runInNewContext(
    `(function(state, data) { ${screen.slice(start, end)} return \`${screen.slice(renderStart, renderEnd)}\`; })`,
    { text: contract.text, distanceBuildFailureDetails, escapeHtml }
  );
  const html = render({
    courseSchedulingDistanceDoneMessage: 'נותרו 3 מסלולים לעדכון',
    courseSchedulingDistanceStats: { failures }
  }, data);
  for (const detail of details) {
    assert.ok(html.includes(escapeHtml(detail.route)));
    assert.ok(html.includes(escapeHtml(detail.reason)));
  }
  const escaped = render({
    courseSchedulingDistanceDoneMessage: 'נותרו מסלולים',
    courseSchedulingDistanceStats: { failures: [{ entity_id: 'school_id:7->school_id:8', origin_name: '<script>', destination_name: 'B', reason: 'route_not_found' }] }
  }, {});
  assert.ok(escaped.includes('&lt;script&gt;'));
  assert.ok(!escaped.includes('<script>'));
});

test('database and quota failures retain the affected route and translated reason', async () => {
  const { runDistanceBuildLoop } = await import('../frontend/src/screens/course-scheduling-distance-build.js');
  const f = fixture({ failTable: 'scheduling_route_approved_points' });
  const result = await f.run();
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].entity_id, 'school_id:1->school_id:2');
  assert.equal(result.failures[0].reason, 'route_database_failed');

  const quota = fixture({ quota: true });
  const quotaResult = await quota.run();
  await assert.rejects(
    runDistanceBuildLoop({
      invoke: async () => ({ data: null, error: { message: 'Edge Function returned a non-2xx status code', context: Response.json(quotaResult, { status: 429 }) } })
    }),
    (error) => {
      assert.equal(error.code, 'route_provider_rate_limited');
      assert.equal(error.stats.failures[0].entity_id, 'school_id:1->school_id:2');
      assert.equal(error.stats.failures[0].reason, 'route_provider_rate_limited');
      return true;
    }
  );
});
