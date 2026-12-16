/**
 * Navigation access for the idea approval module. The server decides what each
 * role may read or write; this only controls whether the menu entry appears.
 * Held in memory per user id and never persisted.
 */
import { ideasApi } from './api.js';

export const ACTIVITY_IDEAS_ROUTE = 'activity-ideas';

let cached = { userId: '', value: null };

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);
}

export async function loadActivityIdeasAccess(userId, { timeoutMs = 2500 } = {}) {
  const id = String(userId || '');
  if (!id) return null;
  try {
    const value = await withTimeout(ideasApi.access(), timeoutMs);
    cached = { userId: id, value: value && typeof value === 'object' ? value : null };
  } catch {
    cached = { userId: id, value: null };
  }
  return cached.value;
}

export function clearActivityIdeasAccess() {
  cached = { userId: '', value: null };
}

export function activityIdeasAccessFor(user) {
  const id = String(user?.user_id || '');
  return id && cached.userId === id ? cached.value : null;
}

export function hasActivityIdeasAccess(user) {
  const access = activityIdeasAccessFor(user);
  return Boolean(access && (access.instructor || access.approver || access.tracker));
}
