import { canManageAllPosters } from './permissions.js';

// Legacy live SpaceTech management (poster_private) — kept until cutover approval.
export const POSTER_MANAGEMENT_URL = 'https://taasiyeda2026.github.io/spin-off/poster.html?view=management';

// Central SpaceTech instructor UI (poster-prompt-pitch). Opens cloud management;
// instructors authenticate through the existing dashboard SSO bridge.
export const SPACETECH_CENTRAL_MANAGEMENT_URL =
  'https://taasiyeda2026.github.io/poster-prompt-pitch/app/spacetech/?mode=cloud&view=management';

export function posterNavigationPlacement(user = {}) {
  if (user?.is_active === false) return null;
  const role = String(user?.role || '').trim();
  if (role === 'admin') return 'admin-management';
  if (canManageAllPosters(user)) return 'manager-sidebar';
  if (role === 'activities_manager') return 'manager-sidebar';
  // Instructors reach SpaceTech group management via the central engine entry.
  if (role === 'instructor') return 'instructor-spacetech';
  return null;
}

export function posterManagementLinks(user = {}) {
  const placement = posterNavigationPlacement(user);
  if (!placement) return [];
  const links = [];
  if (placement === 'instructor-spacetech') {
    links.push({
      id: 'spacetech-central',
      label: 'ניהול SpaceTech',
      url: SPACETECH_CENTRAL_MANAGEMENT_URL,
    });
    return links;
  }
  links.push({
    id: 'legacy-poster',
    label: 'ניהול פוסטרים',
    url: POSTER_MANAGEMENT_URL,
  });
  links.push({
    id: 'spacetech-central',
    label: 'SpaceTech מרכזי',
    url: SPACETECH_CENTRAL_MANAGEMENT_URL,
  });
  return links;
}
