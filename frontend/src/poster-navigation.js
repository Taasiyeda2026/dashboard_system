import { canManageAllPosters } from './permissions.js';

// Single active SpaceTech poster source after cutover.
export const SPACETECH_CENTRAL_MANAGEMENT_URL =
  'https://taasiyeda2026.github.io/poster-prompt-pitch/app/spacetech/?mode=cloud&view=management';

export const POSTER_MANAGEMENT_URL =
  'https://taasiyeda2026.github.io/poster-prompt-pitch/app/?view=management';

export function posterNavigationPlacement(user = {}) {
  if (user?.is_active === false) return null;
  const role = String(user?.role || '').trim();
  if (role === 'admin') return 'admin-management';
  if (canManageAllPosters(user)) return 'manager-sidebar';
  if (role === 'operation_manager') return 'logo-management';
  if (role === 'activities_manager') return 'manager-sidebar';
  // Instructors reach SpaceTech group management via the central engine entry.
  if (role === 'instructor') return 'instructor-spacetech';
  return null;
}

export function posterManagementLinks(user = {}) {
  const placement = posterNavigationPlacement(user);
  if (!placement) return [];
  return [{
    id: 'spacetech-central',
    label: 'ניהול פוסטרים',
    url: POSTER_MANAGEMENT_URL,
  }];
}
