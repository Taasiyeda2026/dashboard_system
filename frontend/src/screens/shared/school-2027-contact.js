import { ACTIVITY_SEASON_SCHOOL_2027, normalizeActivitySeason } from './summer-activity.js';

function text(value) {
  return String(value ?? '').trim();
}

export function activeContact(row) {
  return !row.archived && !['לא פעיל', 'no', '0', 'false'].includes(text(row.active).toLowerCase());
}

export function contactKey(row) {
  return text(row.client_contact_ref) || text(row.school_contact_id);
}

export function directoryContact(row) {
  const [source_table, source_id] = row.ref.split(':');
  return { ...row, source_table, source_id, id: source_table === 'contacts_schools' ? source_id : row.ref };
}

export function isSchool2027Activity(activity = {}) {
  return normalizeActivitySeason(activity.activity_season ?? activity.activitySeason) === ACTIVITY_SEASON_SCHOOL_2027;
}

export function isPrivateIsraaActivity(activity = {}) {
  if (text(activity.activity_domain ?? activity.activityDomain) !== 'E') return false;
  const value = activity.israa_shared;
  return value === false || ['false', '0', 'no'].includes(text(value).toLowerCase());
}

export function resolveSchool2027Contact(activity = {}, contacts = []) {
  if (!isSchool2027Activity(activity)) {
    return {
      name: text(activity.contact_name),
      phone: text(activity.contact_phone || activity.phone),
      email: text(activity.contact_email || activity.email),
      role: text(activity.contact_role),
      id: text(activity.school_contact_id),
      source: 'activity'
    };
  }

  const id = contactKey(activity);
  const selected = id && contacts.find(c => activeContact(c) && text(c.id) === id && (
    text(activity.school_id) ? text(c.school_id) === text(activity.school_id) :
      text(activity.authority) && text(activity.authority) === text(c.authority) &&
      text(activity.school) === text(c.school)
  ));
  if (!selected) {
    // Keep old text-only rows visible. A broken/archived link never falls
    // through to another person or to stale channels.
    return { id, source: id ? 'unavailable' : 'activity',
      name: id ? '' : text(activity.contact_name), phone: id ? '' : text(activity.contact_phone),
      email: id ? '' : text(activity.contact_email), role: id ? '' : text(activity.contact_role) };
  }
  return {
    mobile: text(selected.mobile), landline: text(selected.phone),
    name: text(selected.contact_name), phone: text(selected.mobile) || text(selected.phone),
    email: text(selected.email), role: text(selected.contact_role), id,
    source: activity.client_contact_ref ? 'client_contact_ref' : 'school_contact_id'
  };
}

export function withResolvedSchool2027Contact(activity = {}, contacts = []) {
  if (!isSchool2027Activity(activity)) return { ...activity };
  const resolved = resolveSchool2027Contact(activity, contacts);
  return {
    ...activity,
    resolved_school_2027_contact: resolved,
    resolved_contact_name: resolved.name,
    resolved_contact_phone: resolved.phone,
    resolved_contact_email: resolved.email,
    resolved_contact_role: resolved.role
  };
}
