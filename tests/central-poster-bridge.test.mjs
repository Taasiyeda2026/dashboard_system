import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePosterBridge, rememberPosterBridge, resumeCentralPosterBridge, posterBridgePeer } from '../frontend/src/central-poster-bridge.js';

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

test('all eight program roots can be allowlisted without accepting free paths', () => {
  const paths = new Set([
    '/app/spacetech/', '/app/premium/', '/app/portzot-derech/', '/app/rokhim-olam/',
    '/app/biomimicry-elementary/', '/app/biomimicry-middle/',
    '/app/artificial-intelligence/', '/app/applied-ai/',
  ]);
  for (const returnPath of paths) {
    const url = new URL(bridge);
    url.searchParams.set('state', state);
    url.searchParams.set('return', returnPath);
    url.searchParams.set('origin', origin);
    assert.deepEqual(parsePosterBridge(url, origin, paths), { origin, path: returnPath, state });
  }
  const evil = new URL(bridge);
  evil.searchParams.set('state', state);
  evil.searchParams.set('return', 'https://evil.example/steal');
  evil.searchParams.set('origin', origin);
  assert.equal(parsePosterBridge(evil, origin, paths), null);
});

test('GitHub Pages return paths keep the repository segment', () => {
  const pagesOrigin = 'https://taasiyeda2026.github.io';
  const paths = new Set([
    '/poster-prompt-pitch/app/spacetech/',
    '/poster-prompt-pitch/app/premium/',
  ]);
  for (const returnPath of paths) {
    const url = new URL('https://dashboard.example/central-poster-bridge.html');
    url.search = new URLSearchParams({ origin: pagesOrigin, return: returnPath, state });
    assert.deepEqual(parsePosterBridge(url, pagesOrigin, paths), {
      origin: pagesOrigin, path: returnPath, state,
    });
  }
  const droppedRepo = new URL('https://dashboard.example/central-poster-bridge.html');
  droppedRepo.search = new URLSearchParams({
    origin: pagesOrigin, return: '/app/spacetech/', state,
  });
  assert.equal(parsePosterBridge(droppedRepo, pagesOrigin, paths), null);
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


test('silent renewal permits only modules below an explicitly configured course root', () => {
  for (const program of ['spacetech','premium','portzot-derech','rokhim-olam','biomimicry-elementary','biomimicry-middle','artificial-intelligence','applied-ai']) {
    const root = '/poster-prompt-pitch/app/' + program + '/';
    const paths = new Set([root]);
    for (const module of ['research','poster','prompt','pitch','presentation','hub']) {
      const path = root + module + '/';
      const url = new URL('https://dashboard.test/central-poster-bridge.html');
      url.search = new URLSearchParams({origin,return:path,state,silent:'1'});
      assert.equal(parsePosterBridge(url,origin,paths)?.path,path);
      url.searchParams.set('return',root + '../premium/');
      assert.equal(parsePosterBridge(url,origin,paths),null);
      url.searchParams.set('return',root + 'unapproved/');
      assert.equal(parsePosterBridge(url,origin,paths),null);
    }
  }
});
test('same-origin silent bridge validates parent path and never accepts a sibling repository', () => {
  const request={origin:'https://pages.test',path:'/poster-prompt-pitch/app/premium/',state};
  const parent={location:{origin:request.origin,pathname:request.path},closed:false};
  const win={parent,opener:null,location:{origin:request.origin}};
  assert.equal(posterBridgePeer(win,request,true),parent);
  parent.location.pathname='/other-repository/';
  assert.equal(posterBridgePeer(win,request,true),null);
  win.parent=win;
  assert.equal(posterBridgePeer(win,request,true),null);
});
