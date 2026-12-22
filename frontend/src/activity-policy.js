// Mirror of public.activity_role_allows. The matrix test checks both sources.
const managers = ['admin', 'operation_manager'];
const editors = [...managers, 'business_development_manager'];
const coordinators = ['activities_manager', 'domain_manager'];
const requesters = [...editors, ...coordinators, 'finance'];
const grants = {
  view_activities: [...requesters, 'authorized_user'],
  can_edit_direct: editors,
  can_add_activity: managers,
  can_delete_activity: ['admin'],
  can_request_edit: ['admin', ...coordinators, 'finance'],
  can_request_create_activity: ['admin', 'business_development_manager', ...coordinators],
  can_request_delete_activity: ['admin'],
  can_review_requests: managers,
  can_approve_delete_activity: ['admin'],
  manage_activity_archive: ['admin']
};
export const activityKeys = Object.freeze(Object.keys(grants));
const delegatedUserIds = new Set(['1500', '5000', '6000']);

export function isDelegatedActivityManager(user) {
  return user?.is_active !== false && delegatedUserIds.has(String(user?.user_id ?? ''));
}

export function activityGrant(user, permission) {
  const delegated = isDelegatedActivityManager(user);
  if (delegated && ['view_operations_scheduling', 'send_activity_coordination_approvals'].includes(permission)) return true;
  if (permission === 'can_request_delete_activity' && delegated) {
    return !user.activityPolicySeason || user.activityPolicySeason === 'school_2027';
  }
  if (['can_delete_activity', 'can_request_delete_activity', 'can_approve_delete_activity'].includes(permission)) {
    return user?.is_active !== false && user?.role === 'admin';
  }
  if (delegated && ['can_add_activity','can_edit_direct'].includes(permission)) {
    return !user.activityPolicySeason || user.activityPolicySeason === 'school_2027';
  }
  if (delegated && ['can_request_edit','can_request_edit_2','can_request_create_activity'].includes(permission)) return false;
  if (!delegated && user?.activityPolicySeason && user.activityPolicySeason !== 'school_2027') return undefined;
  const role = delegated ? 'activities_manager' : user?.role;
  const key = permission === 'can_request_edit_2' ? 'can_request_edit'
    : permission === 'can_review_requests_2' ? 'can_review_requests' : permission;
  if (!Object.hasOwn(grants, key)) return undefined;
  if (key === 'view_activities' && !grants[key].includes(role)) return undefined;
  return user?.is_active !== false && grants[key].includes(role);
}

export function effectiveActivityUser(user) {
  if (!user) return user;
  const stored = user.activityLegacyFlags || Object.fromEntries(
    activityKeys.map(key => [key, user.permissions?.[key] ?? user[key] ?? 'no'])
  );
  const result = { ...user, activityPolicySeason: 'school_2027', activityLegacyFlags: stored,
    permissions: { ...user.permissions } };
  for (const key of [...activityKeys, 'can_request_edit_2', 'can_review_requests_2']) {
    const allowed = activityGrant(result, key);
    if (allowed === undefined) continue;
    result[key] = allowed;
    result.permissions[key] = allowed ? 'yes' : 'no';
  }
  return result;
}

// Preserve the original flags for historical views and summer layout actions.
// The active matrix must not be saved into a legacy permission record.
export function activityUserForPeriod(user, season) {
  if (!user || !season || season === 'school_2027') return user;
  const stored = user.activityLegacyFlags || {};
  return { ...user, ...stored, activityPolicySeason: season,
    permissions: { ...user.permissions, ...stored } };
}
