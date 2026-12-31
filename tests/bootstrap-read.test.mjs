import test from 'node:test';
import assert from 'node:assert/strict';
import { bootstrapRead } from '../frontend/src/bootstrap-read.js';
import { resolveActiveUserRowAfterAuth } from '../frontend/src/auth-user-resolve.js';

test('a stalled read is cancelled before its single replacement', async () => {
  const signals = [];
  const result = await bootstrapRead(() => ({
    abortSignal(signal) {
      signals.push(signal);
      if (signals.length === 2) {
        assert.equal(signals[0].aborted, true);
        return { data: ['fresh'] };
      }
      return new Promise(resolve => signal.addEventListener('abort', () => resolve({ error: signal.reason })));
    }
  }), 5);
  assert.deepEqual(result.data, ['fresh']);
  assert.equal(signals.length, 2);
});

test('persistent stalls stop after two attempts even if abort rejects', async () => {
  let attempts = 0;
  await assert.rejects(bootstrapRead(() => ({
    abortSignal(signal) {
      attempts++;
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    }
  }), 5), /route_load_timeout/);
  assert.equal(attempts, 2);
});

test('normal reads and permission errors are never replayed', async () => {
  for (const result of [{ data: [] }, { error: { code: '42501' } }]) {
    let calls = 0;
    assert.equal(await bootstrapRead(() => ({ abortSignal() { calls++; return result; } })), result);
    assert.equal(calls, 1);
  }
});

test('gateway timeouts do not fan out into user lookups', async () => {
  for (const status of [522, 524]) {
    const supabase = {
      rpc: async () => ({ status, error: { message: 'gateway timeout' } }),
      from: () => assert.fail('unexpected users lookup')
    };
    await assert.rejects(resolveActiveUserRowAfterAuth({
      supabase, authUserId: 'owner', sessionUserId: 'user', username: 'name'
    }), /route_load_timeout/);
  }
});

test('fallback checks the stored user id only once when it equals the username', async () => {
  const filters = [];
  const supabase = {
    from() { return this; },
    select() { return this; },
    eq(column, value) { filters.push([column, value]); return this; },
    async maybeSingle() { return { data: null }; }
  };
  const result = await resolveActiveUserRowAfterAuth({ supabase, sessionUserId: 'same', username: 'same' });
  assert.equal(result.status, 'not_found');
  assert.deepEqual(filters.filter(([column]) => column === 'user_id'), [['user_id', 'same']]);
});
