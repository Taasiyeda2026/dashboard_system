import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import * as contract from '../supabase/functions/_shared/travel-cache-contract.js';

const edgePath = new URL('../supabase/functions/scheduling-route/index.ts', import.meta.url);
const migrationPath = new URL('../supabase/migrations/20261017032828_verify_shared_campus_zero_route_20261017.sql', import.meta.url);

test('reviewed same-campus zero does not generalize to generic same-city routes', async () => {
  const edge = await readFile(edgePath, 'utf8');
  assert.match(edge, /isUsableCachedRoute,[\s\S]*?from '\.\.\/_shared\/travel-cache-contract\.js'/);
  const ctx = vm.createContext({
    ...contract,
    Deno: { serve() {}, env: { get() { return ''; } } },
    fetch() { throw new Error('Unexpected network request'); },
    console
  });
  vm.runInContext(
    stripTypeScriptTypes(edge.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, ''))
      + '\nthis.isUsableForPair = isUsableForPair; this.isLookupCacheValid = isLookupCacheValid;',
    ctx
  );

  for (const sameAddress of [false, true]) {
    const origin = 'Town';
    const destination = sameAddress ? 'Town' : 'Other school, Town';
    const pair = {
      origin_address: origin, destination_address: destination,
      origin_school_id: 1, destination_school_id: 2,
      origin_entity_key: 'school_id:1', destination_entity_key: 'school_id:2'
    };
    const verified = {
      origin_address: origin, destination_address: destination,
      origin_type: 'school', destination_type: 'school',
      origin_school_id: 1, destination_school_id: 2,
      origin_entity_key: 'school_id:1', destination_entity_key: 'school_id:2',
      distance_km: 0, duration_minutes: 0,
      provider: 'manager_verified_shared_campus',
      location_suspect: false,
      expires_at: '9999-12-31T23:59:59.999Z'
    };
    const check = (changes, expected) => {
      const cached = { ...verified, ...changes };
      const label = JSON.stringify({ sameAddress, changes });
      assert.equal(contract.isUsableCachedRoute(cached, origin, destination), expected, label);
      assert.equal(ctx.isUsableForPair(cached, pair), expected, label);
      assert.equal(ctx.isLookupCacheValid(cached, origin, destination), expected, label);
    };

    check({}, true);
    for (const provider of ['google', 'google_verified_zero', 'google_approved_coordinates', 'same_school', '']) {
      check({ provider }, false);
    }
    for (const changes of [
      { location_suspect: true },
      { distance_km: -1 },
      { duration_minutes: null },
      { origin_address: 'Changed address' },
      { destination_address: 'Changed address' }
    ]) {
      check(changes, false);
    }
    for (const changes of [
      { origin_type: 'instructor' },
      { destination_type: 'location' },
      { origin_school_id: 0 },
      { destination_school_id: 0 },
      { distance_km: 1 },
      { duration_minutes: 1 }
    ]) {
      check(changes, false);
    }
    for (const changes of [
      { origin_school_id: null },
      { destination_school_id: null },
      { destination_school_id: 1 }
    ]) {
      if (!sameAddress) {
        check(changes, false);
      } else {
        // The shared reader retains its same-place rule when no two distinct
        // schools are recorded; the pair reader also checks school identity.
        const cached = { ...verified, ...changes };
        assert.equal(contract.isUsableCachedRoute(cached, origin, destination), true);
        assert.equal(ctx.isUsableForPair(cached, pair), changes.destination_school_id !== 1);
      }
    }
    assert.equal(ctx.isUsableForPair({
      ...verified, origin_school_id: 3, origin_entity_key: 'school_id:3'
    }, pair), false);
  }
});

test('SQL route reader requires manager-verified distinct schools within 20 metres', async () => {
  const sql = await readFile(migrationPath, 'utf8');
  assert.match(sql, /q\.status='pending'/);
  assert.match(sql, /c\.provider='manager_verified_shared_campus'/);
  assert.match(sql, /ao\.approval_source='manager_confirmed_maps_20261017'/);
  assert.match(sql, /ad\.approval_source='manager_confirmed_maps_20261017'/);
  assert.match(sql, /c\.origin_school_id<>c\.destination_school_id/);
  assert.match(sql, /\)\)\)<=20/);
  assert.match(sql, /AND NOT c\.location_suspect/);
});
