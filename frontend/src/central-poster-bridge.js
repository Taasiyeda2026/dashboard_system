const KEY = 'central_poster_pending_bridge_v1';
const TTL = 150000;

export function parsePosterBridge(url, origin, paths) {
  if (!origin || !paths.size) return null;
  const params = url.searchParams;
  const state = params.get('state');
  const path = params.get('return');
  return params.get('origin') === origin && /^[a-f0-9]{64}$/.test(state ?? '') && paths.has(path)
    ? { origin, state, path } : null;
}

export function posterBridgePolicy() {
  const { VITE_CENTRAL_POSTER_ORIGIN, VITE_CENTRAL_POSTER_PATHS } = import.meta.env;
  return {
    origin: VITE_CENTRAL_POSTER_ORIGIN,
    paths: new Set((VITE_CENTRAL_POSTER_PATHS ?? '').split(',').map(path => path.trim()).filter(Boolean)),
  };
}

export function rememberPosterBridge(storage, request, now = Date.now()) {
  storage.setItem(KEY, JSON.stringify({ ...request, at: now }));
}

export async function resumeCentralPosterBridge({ client, location, storage, policy, now = Date.now() }) {
  let saved;
  try { saved = JSON.parse(storage.getItem(KEY) || 'null'); } catch { storage.removeItem(KEY); }
  if (!saved) return false;
  const destination = new URL('./central-poster-bridge.html', location.href);
  destination.search = new URLSearchParams({ origin: saved.origin, state: saved.state, return: saved.path });
  if (!Number.isFinite(saved.at) || now < saved.at || now - saved.at > TTL ||
      !parsePosterBridge(destination, policy.origin, policy.paths)) {
    storage.removeItem(KEY);
    return false;
  }
  try {
    const { data, error } = await client.auth.getUser();
    if (error || !data?.user?.id) return false;
    // Consume before navigation so reloads cannot repeat the continuation.
    storage.removeItem(KEY);
    location.replace(destination.href);
    return true;
  } catch {
    return false;
  }
}
