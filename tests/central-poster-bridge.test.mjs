import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePosterBridge, rememberPosterBridge, resumeCentralPosterBridge } from '../frontend/src/central-poster-bridge.js';

const origin = 'http://127.0.0.1:8056';
const path = '/app/premium/';
const state = 'a'.repeat(64);
const policy = { origin, paths: new Set([path]) };
const bridge = new URL('http://127.0.0.1:5173/central-poster-bridge.html');
bridge.search = new URLSearchParams({ origin, return: path, state });

test('bridge requires configured exact origin, path and nonce', () => {
  assert.deepEqual(parsePosterBridge(bridge, origin, policy.paths), { origin, path, state });
  assert.equal(parsePosterBridge(bridge, '', policy.paths), null);
  assert.equal(parsePosterBridge(bridge, 'https://another.test', policy.paths), null);
  assert.equal(parsePosterBridge(bridge, origin, new Set(['/app/spacetech/'])), null);
  bridge.searchParams.set('state', 'bad');
  assert.equal(parsePosterBridge(bridge, origin, policy.paths), null);
});

test('continuation waits for dashboard identity, consumes state once and rejects expiry', async () => {
  const values = new Map();
  const storage = { getItem: k => values.get(k), setItem: (k,v) => values.set(k,v), removeItem: k => values.delete(k) };
  let next;
  const location = { href: 'http://127.0.0.1:5173/', replace: url => { next = new URL(url); } };
  let user;
  const client = { auth: { getUser: async () => ({ data: { user } }) } };
  const resume = now => resumeCentralPosterBridge({ client, location, storage, policy, now });
  rememberPosterBridge(storage, { origin, path, state }, 100);
  assert.equal(await resume(200), false);
  user = { id: 'synthetic' };
  assert.equal(await resume(300), true);
  assert.equal(next.pathname, '/central-poster-bridge.html');
  assert.equal(next.searchParams.get('return'), path);
  assert.equal(await resume(301), false);
  rememberPosterBridge(storage, { origin, path, state }, 100);
  assert.equal(await resume(151000), false);
  assert.equal(values.size, 0);
});
