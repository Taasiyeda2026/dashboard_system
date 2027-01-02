/**
 * Idea approval module — data access. Every call is an RPC that re-checks the
 * caller on the server; nothing here is an authorization boundary.
 * Nothing returned by these calls is written to localStorage or the screen cache.
 */
const ERRORS = {
  activity_ideas_forbidden: 'אין הרשאה לבצע פעולה זו',
  activity_ideas_not_found: 'הפעילות לא נמצאה',
  activity_ideas_season_not_supported: 'ניתן להגדיר רק פעילויות של תשפ״ז',
  activity_ideas_approver_required: 'לא נמצא מנהל מאשר לפעילות',
  activity_ideas_template_unresolved: 'לא זוהה סוג טופס לפעילות. יש לבחור טופס',
  activity_ideas_template_invalid: 'סוג הטופס אינו תקין',
  activity_ideas_too_many: 'נבחרו יותר מדי פעילויות',
  activity_ideas_no_activities: 'לא נבחרו פעילויות',
  activity_ideas_locked: 'הרעיון נעול לעריכה',
  activity_ideas_under_review: 'הרעיון בבדיקה ולא ניתן לעריכה',
  activity_ideas_nothing_to_submit: 'אין רעיונות חדשים להגשה',
  activity_ideas_incomplete: 'יש להשלים את כל השדות',
  activity_ideas_sync_failed: 'לא ניתן היה לעדכן את הרעיון. נסו להגיש שוב.',
  activity_ideas_reason_required: 'יש להזין נימוק',
  activity_ideas_decision_invalid: 'ההחלטה אינה תקינה',
  activity_ideas_not_pending: 'הרעיון אינו ממתין לבדיקה',
  activity_ideas_decisions_missing: 'חסרות החלטות',
  activity_ideas_nothing_to_release: 'אין החלטות לשליחה'
};

/** Returns the Hebrew message; list suffixes (e.g. ":1,2") become part of the text. */
export function translateIdeasError(error) {
  const raw = String(error?.message || error || '');
  const match = raw.match(/(activity_ideas_[a-z_]+)(?::([^\s"']+))?/);
  if (!match) return raw || 'שגיאה לא צפויה';
  const base = ERRORS[match[1]] || match[1];
  if (!match[2]) return base;
  if (match[1] === 'activity_ideas_incomplete') return `${base} בקבוצות: ${match[2].replaceAll(',', ', ')}`;
  if (match[1] === 'activity_ideas_decisions_missing') return `${base} בקבוצות: ${match[2].replaceAll(',', ', ')}`;
  return `${base} (${match[2].replaceAll(',', ', ')})`;
}

// Loaded on first use so importing this module has no side effects (tests replace ideasApi).
async function client() {
  const { supabase } = await import('../supabase-client.js');
  if (!supabase) throw new Error('Supabase אינו זמין');
  return supabase;
}

async function rpc(name, args = {}) {
  const { data, error } = await (await client()).rpc(name, args);
  if (error) throw new Error(translateIdeasError(error), { cause: error });
  return data;
}

let scopedWorkspaceSupported = true;
async function workspace(view, activityId = null) {
  if (!scopedWorkspaceSupported) return rpc('activity_ideas_workspace', { p_view: view });
  const { data, error } = await (await client()).rpc('activity_ideas_workspace', {
    p_view: view, p_activity_row_id: activityId
  });
  if (error?.code === 'PGRST202') {
    scopedWorkspaceSupported = false;
    return rpc('activity_ideas_workspace', { p_view: view });
  }
  if (error) throw new Error(translateIdeasError(error), { cause: error });
  return data;
}

export const ideasApi = {
  access: () => rpc('activity_ideas_access'),
  workspace,
  async researchMeeting(activityId, operation, meeting, reason) {
    const space=operation.startsWith('space_');
    const bio=operation.startsWith('bio_');
    const action=space||bio?operation:operation==='except'?'journey_except':'journey_'+operation;
    const program=space?'spacetech':bio?'biomimicry-elementary':'portzot-derech';
    const payload={program,activityId};
    if(operation==='result' || operation==='except') payload.number=meeting;
    else if(meeting!=null) payload.meeting=meeting;
    if(operation==='except') payload.reason=reason;
    const {data,error}=await (await client()).rpc('research_group_workspace',{p_action:action,p:payload});
    if(data?.error==='history')throw new Error('history');
    if(error || data?.error) throw new Error(data?.error==='history'?'history':'unavailable');
    return data;
  },
  async researchGroups() {
    const { data, error } = await (await client()).rpc('research_group_workspace', { p_action: 'approvals' });
    if (error?.code === 'PGRST202') return {};
    if (error || data?.error) throw new Error(translateIdeasError(error || data.error));
    return data || {};
  },
  history: (ideaId) => rpc('activity_idea_history', { p_idea_id: ideaId }),
  saveIdea: (rowId, ideaId, payload) => rpc('save_activity_idea', {
    p_activity_row_id: rowId, p_idea_id: ideaId || null, p_payload: payload || {}
  }),
  deleteIdea: (ideaId) => rpc('delete_activity_idea', { p_idea_id: ideaId }),
  submit: (rowId, ideaId) => rpc('submit_activity_idea_group', {
    p_activity_row_id: rowId, p_idea_id: ideaId, p_return_missing_fields: true
  }),
  saveDecision: (ideaId, decision, reason) => rpc('save_activity_idea_decision', {
    p_idea_id: ideaId, p_decision: decision, p_reason: reason
  }),
  release: (rowId, ideaId) => rpc('release_activity_idea_group', { p_activity_row_id: rowId, p_idea_id: ideaId }),
  tracking: () => rpc('activity_ideas_tracking'),
  configOptions: () => rpc('activity_idea_config_options'),
  getSettings: (rowIds) => rpc('get_activity_idea_settings', { p_row_ids: rowIds }),
  setSettings: (rowIds, changes) => rpc('set_activity_idea_settings', { p_row_ids: rowIds, p_changes: changes }),
  /** Best effort: the queue keeps unsent mail, and the next call retries it. */
  async sendPendingMail() {
    try {
      const { data, error } = await (await client()).functions.invoke('activity-ideas-mail', { body: {} });
      return error ? { ok: false } : data;
    } catch {
      return { ok: false };
    }
  }
};
