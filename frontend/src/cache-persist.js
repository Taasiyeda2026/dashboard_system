import { state } from './state.js';

export const SCREEN_CACHE_STORAGE_PREFIX = 'ds_screen_cache_v3';

const PERSIST_BLOCKED_PREFIXES = [
  'activityDetail:'
];
const PERSIST_MAX_BYTES = 100 * 1024; // 100 KB

export function screenCacheStorageKey(user = state.user) {
  if (!user?.auth_user_id || !user?.user_id) return '';
  return `${SCREEN_CACHE_STORAGE_PREFIX}:${user.auth_user_id}:${user.user_id}`;
}

function permissionSignature() {
  return JSON.stringify([state.user?.role, Object.entries(state.user?.permissions || {}).sort()]);
}

export function readPersistedScreenCache() {
  const key = screenCacheStorageKey();
  if (!key || !state.permissionsReady) return null;
  try {
    const snapshot = JSON.parse(localStorage.getItem(key) || 'null');
    return snapshot?.permissions === permissionSignature() ? snapshot.entries : null;
  } catch { return null; }
}

export function writePersistedScreenCache(entries) {
  const key = screenCacheStorageKey();
  if (!key || !state.permissionsReady) return;
  try {
    localStorage.setItem(key, JSON.stringify({ permissions: permissionSignature(), entries }));
  } catch { /* quota or storage error */ }
}

export function persistCacheEntry(key, entry, { maxBytes = PERSIST_MAX_BYTES } = {}) {
  if (PERSIST_BLOCKED_PREFIXES.some((p) => key.startsWith(p))) return;
  try {
    const serialized = JSON.stringify(entry);
    if (serialized.length > maxBytes) return;
    const stored = readPersistedScreenCache() || {};
    stored[key] = entry;
    writePersistedScreenCache(stored);
  } catch { /* quota or serialization error — silently ignore */ }
}


function removeFromStorage(mutator) {
  try {
    const stored = readPersistedScreenCache();
    if (!stored || typeof stored !== 'object') return [];
    const removed = [];
    Object.keys(stored).forEach((key) => {
      if (mutator(key)) {
        delete stored[key];
        removed.push(key);
      }
    });
    writePersistedScreenCache(stored);
    return removed;
  } catch {
    return [];
  }
}

export function deletePersistedCacheEntry(key) {
  const cacheKey = String(key || '');
  if (!cacheKey) return false;
  return removeFromStorage((storedKey) => storedKey === cacheKey).length > 0;
}

export function deletePersistedCacheByPrefixes(prefixes = []) {
  const safePrefixes = (Array.isArray(prefixes) ? prefixes : [])
    .map((p) => String(p || ''))
    .filter(Boolean);
  if (!safePrefixes.length) return [];
  return removeFromStorage((key) => safePrefixes.some((prefix) => key === prefix || key.startsWith(prefix)));
}
