import { api, readContactsForSchool2027Activities } from './api.js';
import { supabase } from './supabase-client.js';
import { isPrivateIsraaActivity, withResolvedSchool2027Contact } from './screens/shared/school-2027-contact.js';

const PATCH_KEY = Symbol.for('taasiyeda.activity2027ContactList');
// The Activities screen owns its progressive contact enrichment. This legacy
// runtime remains only for allActivities consumers that still need the combined
// list contract.
const CONTACT_ENRICHMENT_METHODS = ['allActivities'];

function text(value) {
  return String(value ?? '').trim();
}

function isSchool2027(row = {}) {
  return text(row.activity_season ?? row.activitySeason) === 'school_2027';
}

export { isPrivateIsraaActivity };

function mergeActivityContactMeta(row = {}, metaByRowId = new Map()) {
  const rowId = text(row.RowID || row.row_id);
  const meta = metaByRowId.get(rowId) || {};
  return {
    ...row,
    ...('school_contact_id' in meta ? {
      school_contact_id: meta.school_contact_id, client_contact_ref: meta.client_contact_ref,
      contact_name: text(meta.contact_name), contact_phone: text(meta.contact_phone), contact_email: text(meta.contact_email)
    } : {}),
    activity_manager: text(meta.activity_manager) || text(row.activity_manager),
    activity_domain: text(meta.activity_domain) || text(row.activity_domain),
    israa_shared: meta.israa_shared ?? row.israa_shared ?? true
  };
}

async function readActivityContactMetadata(rows = []) {
  const rowIds = [...new Set(rows.map((row) => text(row.RowID || row.row_id)).filter(Boolean))];
  if (!rowIds.length) return new Map();
  const { data, error } = await supabase
    .from('activities')
    .select('row_id,school_contact_id,client_contact_ref,contact_name,contact_phone,contact_email,activity_manager,activity_domain,israa_shared')
    .in('row_id', rowIds);
  if (error) throw error;
  return new Map((Array.isArray(data) ? data : []).map((row) => [text(row.row_id), row]));
}

export async function enrichSchool2027ActivityContacts(payload = {}) {
  if (!supabase || !Array.isArray(payload?.rows)) return payload;
  const school2027Rows = payload.rows.filter(isSchool2027);
  if (!school2027Rows.length) return payload;

  const metaByRowId = await readActivityContactMetadata(school2027Rows);
  const rowsWithMeta = payload.rows.map((row) => (
    isSchool2027(row) ? mergeActivityContactMeta(row, metaByRowId) : row
  ));
  const visibleRows = rowsWithMeta.filter((row) => !isPrivateIsraaActivity(row));
  const contactRows = await readContactsForSchool2027Activities(visibleRows.filter(isSchool2027));
  return {
    ...payload,
    rows: visibleRows.map((row) => (
      isSchool2027(row) ? withResolvedSchool2027Contact(row, contactRows) : row
    ))
  };
}

function installContactEnrichmentMethod(targetApi, methodName) {
  if (typeof targetApi?.[methodName] !== 'function') return false;
  const original = targetApi[methodName].bind(targetApi);
  targetApi[methodName] = async (...args) => {
    const payload = await original(...args);
    try {
      return await enrichSchool2027ActivityContacts(payload);
    } catch (error) {
      console.warn(`[activities-2027-contact-list] ${methodName} enrichment failed`, error?.message || error);
      return payload;
    }
  };
  return true;
}

export function installActivity2027ContactListRuntime(targetApi = api) {
  if (!targetApi || targetApi[PATCH_KEY]) return false;
  const installed = CONTACT_ENRICHMENT_METHODS
    .map((methodName) => installContactEnrichmentMethod(targetApi, methodName))
    .some(Boolean);
  if (!installed) return false;
  Object.defineProperty(targetApi, PATCH_KEY, { value: true });
  return true;
}

installActivity2027ContactListRuntime(api);
