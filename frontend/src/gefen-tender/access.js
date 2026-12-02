export const GEFEN_TENDER_ROUTE = 'gefen-tender-2027';

// Navigation mirrors the authenticated profile. Supabase authorizes all data access.
export function hasPersonalGefenTenderAccess(user) {
  return user?.profile_is_active !== false && user?.is_active !== false
    && Boolean(user?.auth_user_id)
    && String(user.user_id) === '3030'
    && user.role === 'business_development_manager';
}
