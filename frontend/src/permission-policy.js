import { activityGrant } from './activity-policy.js';
import { permissionFlagYes } from './permissions.js';
import { CAPABILITY_REGISTRY, tabCapability } from './capability-registry.js';
import { isAssociationChairViewer } from './association-chair-access.js';

export const PERMISSION_ALIASES = Object.freeze({
  can_request_edit: ['can_request_edit_2'],
  can_review_requests: ['can_review_requests_2'],
  view_workshop_stock: ['view_inventory'],
  finance_access: ['view_finance']
});

function rawPermission(user = {}, key) {
  const grant = activityGrant(user, key);
  if (grant !== undefined) return grant;
  const nested = user?.permissions && typeof user.permissions === 'object' ? user.permissions : {};
  const canonical = nested?.[key] ?? user?.[key];
  if (canonical !== undefined && canonical !== null && String(canonical).trim() !== '') {
    return permissionFlagYes(canonical);
  }
  for (const alias of PERMISSION_ALIASES[key] || []) {
    const legacy = nested?.[alias] ?? user?.[alias];
    if (legacy !== undefined && legacy !== null && String(legacy).trim() !== '') return permissionFlagYes(legacy);
  }
  return false;
}

export function hasPermission(user = {}, key) {
  const grant = activityGrant(user, key);
  if (grant !== undefined) return grant;
  if (String(user?.role || user?.display_role || '').trim() === 'admin') return true;
  if (CAPABILITY_REGISTRY.some((item) => item.adminOnly && item.legacyPermission === key)) return false;
  if (!rawPermission(user, key)) return false;
  const capability = CAPABILITY_REGISTRY.find((item) => item.permission === key);
  let parent = capability?.parent ? CAPABILITY_REGISTRY.find((item) => item.id === capability.parent) : null;
  while (parent) {
    if (parent.permission && !rawPermission(user, parent.permission)) return false;
    parent = parent.parent ? CAPABILITY_REGISTRY.find((item) => item.id === parent.parent) : null;
  }
  return true;
}

export function canDeleteFinanceTransactionAccounts(user = {}) {
  return user?.role === 'admin' || (
    user?.role === 'finance' && String(user.emp_id) === '7000'
    && hasPermission(user, 'finance_access')
    && hasPermission(user, 'delete_finance_transaction_accounts')
  );
}

export const MANAGED_ROUTE_PERMISSIONS = Object.freeze(Object.fromEntries(
  CAPABILITY_REGISTRY
    .filter((item) => item.permission && (item.route || item.routes) && !item.context)
    .flatMap((item) => (item.routes || [item.route]).map((route) => [route, item.permission]))
));

export function enforceManagedRoutes(routes = [], user = {}) {
  if (String(user?.role || user?.display_role || '').trim() === 'admin') return [...new Set(routes)];
  const chairViewer = isAssociationChairViewer(user);
  return [...new Set(routes)].filter((route) => {
    // Personal inbox visibility is distinct from permission to approve requests.
    // Association chair is view-only and must not inherit the edit-requests workspace.
    if (route === 'edit-requests') return !chairViewer && user.is_active !== false;
    const candidates = CAPABILITY_REGISTRY.filter((item) => !item.adminOnly && !item.context && (item.route === route || item.routes?.includes(route)));
    return !candidates.length || candidates.some((item) => hasPermission(user, item.permission));
  });
}

export const OPERATIONS_TAB_PERMISSIONS = Object.freeze({
  ...Object.fromEntries(CAPABILITY_REGISTRY.filter((item) => item.parent?.startsWith('operations') && item.tab && item.permission).map((item) => [item.tab, item.permission]))
});

export function canOpenOperationsTab(user = {}, tab) {
  const permission = tabCapability(String(tab || ''), 'operations')?.permission || OPERATIONS_TAB_PERMISSIONS[String(tab || '')];
  return !permission || hasPermission(user, permission);
}

export function canOpenCapability(user = {}, capabilityId) {
  const capability = CAPABILITY_REGISTRY.find((item) => item.id === capabilityId);
  if (!capability) return false;
  if (capability.adminOnly) return String(user?.role || user?.display_role || '').trim() === 'admin';
  return hasPermission(user, capability.permission);
}

export function canOpenRoute(user = {}, route) {
  return enforceManagedRoutes([route], user).includes(route);
}
