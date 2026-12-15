// Mirror of public.activity_role_allows. The matrix test checks both sources.
const managers = ['admin', 'operation_manager'];
const editors = [...managers, 'business_development_manager'];
const coordinators = ['activities_manager', 'domain_manager'];
const requesters = [...editors, ...coordinators, 'finance'];
const grants = {
  view_activities: [...requesters, 'authorized_user'],
  can_edit_direct: editors,
  can_add_activity: managers,
  can_delete_activity: managers,
  can_request_edit: ['admin', ...coordinators, 'finance'],
  can_request_create_activity: ['admin', 'business_development_manager', ...coordinators],
  can_request_delete_activity: requesters,
  can_review_requests: managers,
  can_approve_delete_activity: ['admin'],
  manage_activity_archive: ['admin']
};
export const activityKeys = Object.freeze(Object.keys(grants));
export function activityGrant(user, permission) {
  const key = permission === 'can_request_edit_2' ? 'can_request_edit'
    : permission === 'can_review_requests_2' ? 'can_review_requests' : permission;
  if (!Object.hasOwn(grants, key)) return undefined;
  if (key === 'view_activities' && !grants[key].includes(user?.role)) return undefined;
  return user?.is_active !== false && grants[key].includes(user?.role);
}

export function effectiveActivityUser(user) {
  if (!user) return user;
  const result = { ...user, permissions: { ...user.permissions } };
  for (const key of [...activityKeys, 'can_request_edit_2', 'can_review_requests_2']) {
    const allowed = activityGrant(user, key);
    if (allowed === undefined) continue;
    result[key] = allowed;
    result.permissions[key] = allowed ? 'yes' : 'no';
  }
  return result;
}
