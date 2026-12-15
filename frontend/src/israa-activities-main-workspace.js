import { effectiveActivityUser } from './activity-policy.js';
import { activitiesScreen } from './screens/activities.js';
import { createSharedInteractionLayer } from './screens/shared/interactions.js';
import { api } from './api.js';
import { state, clearScreenDataCache } from './state.js';
import { supabase } from './supabase-client.js';
import { mountIsraaShareLanguage, shareIsraaGroupWithLanguage, israaShareErrorMessage } from './israa-share-language.js';

const PANEL_SELECTOR = '.israa-mgmt .israa-activities-panel';
const ACTIVE_TAB_SELECTOR = '.israa-mgmt [data-israa-tab="activities"].is-active';
const WORKSPACE_MARK = 'israaMainActivitiesWorkspace';
const workspaceState = {};
const sharedUi = createSharedInteractionLayer();
const workspaceUi = sharedUi;
let workspaceRows = [];
let workspaceTracking = [];
let running = false;
let timer = null;

function clean(value) {
  return String(value == null ? '' : value).trim();
}

function draftRowId(trackingId, proposalItemId, groupNumber = 1) {
  return `israa-draft|${trackingId}|${proposalItemId}|${groupNumber}`;
}

function parseDraftRowId(value) {
  const parts = clean(value).split('|');
  if ((parts.length !== 3 && parts.length !== 4) || parts[0] !== 'israa-draft') return null;
  const groupNumber = Math.max(1, Number(parts[3] || 1) || 1);
  return { trackingId: parts[1], proposalItemId: parts[2], groupNumber };
}

function draftGroupOverride(draft = {}, groupNumber = 1) {
  const overrides = draft?.group_overrides;
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) return {};
  const value = overrides[String(groupNumber)];
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function normalizeSharedRow(row = {}) {
  const rowId = clean(row.RowID || row.row_id || row.id);
  return {
    ...row,
    RowID: rowId,
    row_id: rowId,
    source_row_id: rowId,
    source_sheet: row.source_sheet || 'activities',
    activity_season: row.activity_season || 'school_2027',
    activity_domain: 'E'
  };
}

function normalizeDraftRow(tracking = {}, draft = {}, groupNumber = 1) {
  const proposalItemId = clean(draft.proposal_item_id);
  const totalGroups = Math.max(1, Number(draft.quantity) || 1);
  const group = Math.min(totalGroups, Math.max(1, Number(groupNumber) || 1));
  const effective = { ...draft, ...draftGroupOverride(draft, group) };
  delete effective.group_overrides;
  const id = draftRowId(tracking.id, proposalItemId, group);
  const row = {
    ...effective,
    RowID: id,
    row_id: id,
    source_row_id: id,
    source_sheet: 'activities',
    activity_name: effective.activity_name || effective.program_name || 'פעילות',
    activity_no: effective.activity_no || effective.gefen_number || '',
    activity_type: effective.activity_type || effective.item_type || '',
    item_type: effective.item_type || effective.activity_type || '',
    authority: effective.authority || tracking.authority || '',
    authority_id: effective.authority_id || tracking.authority_id || null,
    school: effective.school || tracking.school_name || '',
    school_id: effective.school_id || tracking.school_id || null,
    grade: effective.grade || tracking.grade || '',
    class_group: effective.class_group || effective.group || `קבוצה ${group}`,
    sessions: effective.sessions ?? effective.meetings_count ?? '',
    funding: effective.funding || tracking.funding || '',
    start_date: effective.start_date || effective.activity_date || '',
    end_date: effective.end_date || '',
    start_time: effective.start_time || '',
    end_time: effective.end_time || '',
    emp_id: effective.emp_id || '',
    instructor_name: effective.instructor_name || '',
    emp_id_2: effective.emp_id_2 || '',
    instructor_name_2: effective.instructor_name_2 || '',
    activity_manager: effective.activity_manager || '',
    status: effective.status || 'פתוח',
    notes: effective.notes || '',
    activity_season: 'school_2027',
    activity_domain: 'E',
    israa_private_draft: true,
    israa_tracking_id: tracking.id,
    israa_source_item_id: proposalItemId,
    israa_group_number: group,
    israa_total_groups: totalGroups
  };
  for (let i = 1; i <= 35; i += 1) {
    const key = `date_${i}`;
    if (effective[key]) row[key] = effective[key];
  }
  return row;
}

function syncWorkspaceState() {
  if (!workspaceState.__initialized) {
    Object.assign(workspaceState, state || {});
    workspaceState.__initialized = true;
    workspaceState.activityListFilters = { ...(state?.activityListFilters || {}) };
    workspaceState.screenDataCache = {};
  }
  workspaceState.clientSettings = state?.clientSettings || {};
  workspaceState.activityPeriodTab = 'school_2027';
  if (!workspaceState.activitiesInnerTab || workspaceState.activitiesInnerTab === 'regular_2026' || workspaceState.activitiesInnerTab === 'summer_2026') {
    workspaceState.activitiesInnerTab = 'year_all';
  }
  const sourceUser = state?.user || {};
  workspaceState.user = effectiveActivityUser(sourceUser);
}

async function loadWorkspaceRows() {
  const [trackingResult, sharedResult] = await Promise.all([
    api.israaProgramTracking(),
    supabase.from('activities').select('*').eq('activity_domain', 'E')
  ]);
  if (sharedResult?.error) throw new Error(sharedResult.error.message || 'israa_activities_read_failed');
  workspaceTracking = Array.isArray(trackingResult?.rows) ? trackingResult.rows : [];
  const allIsraaActivities = (Array.isArray(sharedResult?.data) ? sharedResult.data : []).map(normalizeSharedRow);
  const sharedGroupKeys = new Set(allIsraaActivities
    .filter((row) => clean(row.israa_tracking_id) && clean(row.israa_source_item_id) && Number(row.israa_group_number) > 0)
    .map((row) => `${clean(row.israa_tracking_id)}|${clean(row.israa_source_item_id)}|${Number(row.israa_group_number)}`));
  const privateRows = allIsraaActivities.filter((row) => {
    const value = row.israa_shared;
    return value === false || ['false', '0', 'no'].includes(clean(value).toLowerCase());
  });
  const drafts = [];
  workspaceTracking.forEach((tracking) => {
    const selected = Array.isArray(tracking?.selected_activity_drafts) ? tracking.selected_activity_drafts : [];
    selected.forEach((draft) => {
      if (!draft?.proposal_item_id) return;
      const quantity = Math.max(1, Number(draft.quantity) || 1);
      for (let groupNumber = 1; groupNumber <= quantity; groupNumber += 1) {
        const groupKey = `${clean(tracking.id)}|${clean(draft.proposal_item_id)}|${groupNumber}`;
        if (sharedGroupKeys.has(groupKey)) continue;
        drafts.push(normalizeDraftRow(tracking, draft, groupNumber));
      }
    });
  });
  // Once a row is shared to the canonical activities table it leaves Israa's
  // private activities workspace. Keep only unshared manual rows plus drafts.
  workspaceRows = [...drafts, ...privateRows];
  return workspaceRows;
}

function currentDraftRow(rowId) {
  return workspaceRows.find((row) => clean(row.RowID || row.row_id) === clean(rowId)) || null;
}

async function refreshWorkspace({ rerender = true } = {}) {
  await loadWorkspaceRows();
  if (rerender) renderWorkspace();
}

async function createManualActivity(payload = {}) {
  const activity = payload?.activity && typeof payload.activity === 'object' ? payload.activity : payload;
  const { data, error } = await supabase.rpc('create_israa_manual_activity', {
    p_activity: {
      ...(activity || {}),
      activity_season: 'school_2027',
      activity_domain: 'E'
    }
  });
  if (error) throw new Error(error.message || 'israa_manual_activity_create_failed');
  await refreshWorkspace({ rerender: false });
  const row = normalizeSharedRow(data?.row || data || {});
  return {
    ok: true,
    RowID: row.RowID,
    row_id: row.row_id,
    source_sheet: 'activities',
    row
  };
}

async function updateManualActivity(rowId, changes = {}) {
  const { data, error } = await supabase.rpc('update_israa_manual_activity', {
    p_row_id: rowId,
    p_changes: changes || {}
  });
  if (error) throw new Error(error.message || 'israa_manual_activity_update_failed');
  return { row: normalizeSharedRow(data?.row || data || {}) };
}

const workspaceApi = new Proxy(api, {
  get(target, prop) {
    if (prop === 'activities') {
      return async () => ({ rows: await loadWorkspaceRows() });
    }
    if (prop === 'addActivity') {
      return createManualActivity;
    }
    if (prop === 'saveActivity') {
      return async (payload = {}) => {
        const rowId = clean(payload.source_row_id || payload.row_id || payload.RowID || payload.id);
        const changes = payload.changes && typeof payload.changes === 'object' ? payload.changes : payload;
        const draftRef = parseDraftRowId(rowId);
        if (draftRef) {
          const result = await api.saveIsraaActivityGroupDraft(draftRef.trackingId, draftRef.proposalItemId, draftRef.groupNumber, changes);
          await refreshWorkspace({ rerender: false });
          return { row: currentDraftRow(rowId) || { ...(result?.draft || {}), RowID: rowId, row_id: rowId, source_sheet: 'activities', activity_season: 'school_2027', activity_domain: 'E' } };
        }
        const current = workspaceRows.find((row) => clean(row.RowID || row.row_id) === rowId);
        const result = current?.israa_tracking_id
          ? await api.updateIsraaSharedActivity(rowId, changes)
          : await updateManualActivity(rowId, changes);
        await refreshWorkspace({ rerender: false });
        return result;
      };
    }
    if (prop === 'activityDetail') {
      return async (rowId, sourceSheet = 'activities') => {
        const draftRef = parseDraftRowId(rowId);
        if (draftRef) return { row: currentDraftRow(rowId) };
        return api.activityDetail(rowId, sourceSheet);
      };
    }
    if (prop === 'activityDates') {
      return async (rowId, sourceSheet = 'activities') => {
        if (parseDraftRowId(rowId)) return { rows: [], dates: [], meeting_schedule: [] };
        return api.activityDates(rowId, sourceSheet);
      };
    }
    if (prop === 'submitCreateActivityRequest') {
      return (activity) => api.submitCreateActivityRequest({ ...activity, activity_domain: 'E', activity_season: 'school_2027' });
    }
    if (prop === 'deleteActivity') {
      return async () => { throw new Error('israa_workspace_action_not_allowed'); };
    }
    return target[prop];
  }
});

function closeActivityDrawer() {
  const form = document.querySelector('.activity-drawer__form[data-row-id^="israa-draft|"]');
  const drawer = form?.closest('.ds-drawer');
  const close = drawer?.querySelector('[data-ui-close-drawer], .ds-drawer__close, [aria-label="סגירה"]');
  close?.click();
}

function injectWorkspaceStyle() {
  if (document.getElementById('israa-main-activities-workspace-style')) return;
  const style = document.createElement('style');
  style.id = 'israa-main-activities-workspace-style';
  style.textContent = `
    .israa-activities-panel[data-${WORKSPACE_MARK}="yes"]{display:block!important;min-width:0;width:100%}
    html.israa-main-activities-active [data-action="delete-activity"]{display:none!important}
    .israa-draft-special-actions{display:flex;gap:8px;flex-wrap:wrap;padding:10px 16px;margin:0 0 8px;border:1px solid #dbe3ee;border-radius:10px;background:#f8fafc}
    .israa-draft-special-actions button{min-height:34px}
  `;
  document.head.appendChild(style);
}

function decorateManualAddButton(panel = document.querySelector(PANEL_SELECTOR)) {
  if (!panel) return;
  const button = panel.querySelector('[data-activities-add-btn]');
  if (!workspaceState.user?.can_add_activity || !button || button.dataset.israaManualAddDecorated === 'yes') return;
  button.dataset.israaManualAddDecorated = 'yes';
  if (button.textContent !== '+ הוספת פעילות') button.textContent = '+ הוספת פעילות';
  button.classList.remove('ds-btn--icon-only');
  button.classList.add('ds-activities-toolbar-btn');
  button.setAttribute('aria-label', 'הוספת פעילות');
  button.title = 'הוספת פעילות';
}

function decorateDraftDrawer() {
  if (!document.querySelector(ACTIVE_TAB_SELECTOR)) return;
  const form = document.querySelector('.activity-drawer__form[data-row-id^="israa-draft|"]');
  if (!form || form.querySelector('[data-israa-draft-special-actions]')) return;
  const ref = parseDraftRowId(form.dataset.rowId);
  if (!ref) return;
  const bar = document.createElement('div');
  bar.className = 'israa-draft-special-actions';
  bar.dataset.israaDraftSpecialActions = 'yes';
  bar.innerHTML = `
    <button type="button" class="ds-btn ds-btn--primary" data-israa-workspace-share ${workspaceState.user.can_add_activity || workspaceState.user.can_request_create_activity ? '' : 'hidden disabled'}>${workspaceState.user.can_add_activity ? 'שתף לפעילויות' : 'בקשת יצירת פעילות'}</button>
    <button type="button" class="ds-btn" data-israa-workspace-remove>הסר מהפעילויות שלי</button>
  `;
  form.prepend(bar);
  const languageSelect = mountIsraaShareLanguage(form, bar, currentDraftRow(form.dataset.rowId)?.instruction_language);
  bar.querySelector('[data-israa-workspace-share]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await shareIsraaGroupWithLanguage(api, ref, languageSelect);
      closeActivityDrawer();
      await refreshWorkspace();
      window.dispatchEvent(new CustomEvent('israa-activities-changed'));
    } catch (error) {
      console.error('[israa-workspace-share]', error);
      button.disabled = false;
      window.alert(israaShareErrorMessage(error));
    }
  });
  bar.querySelector('[data-israa-workspace-remove]')?.addEventListener('click', async (event) => {
    if (!window.confirm('להסיר מהפעילויות שלי? הפעילות תישאר בהצעה וניתן יהיה לבחור אותה שוב.')) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const { error } = await supabase.rpc('remove_israa_activity_draft', {
        p_tracking_id: ref.trackingId,
        p_proposal_item_id: ref.proposalItemId
      });
      if (error) throw error;
      closeActivityDrawer();
      await refreshWorkspace();
      window.dispatchEvent(new CustomEvent('israa-activities-changed'));
    } catch (error) {
      console.error('[israa-workspace-remove]', error);
      button.disabled = false;
      window.alert('לא ניתן להסיר את הפעילות כרגע.');
    }
  });
}

function isolateWorkspaceEvents(panel) {
  if (panel.dataset.israaWorkspaceEventsIsolated === 'yes') return;
  panel.dataset.israaWorkspaceEventsIsolated = 'yes';
  ['click', 'change', 'input', 'submit'].forEach((type) => {
    panel.addEventListener(type, (event) => event.stopPropagation());
  });
}

function renderWorkspace() {
  const panel = document.querySelector(PANEL_SELECTOR);
  if (!panel || !document.querySelector(ACTIVE_TAB_SELECTOR)) return;
  syncWorkspaceState();
  panel.dataset[WORKSPACE_MARK] = 'yes';
  panel.style.display = 'block';
  const data = { rows: workspaceRows };
  const rerender = () => {
    if (!document.body.contains(panel) || !document.querySelector(ACTIVE_TAB_SELECTOR)) return;
    panel.innerHTML = activitiesScreen.render(data, { state: workspaceState });
    activitiesScreen.bind({
      root: panel,
      data,
      state: workspaceState,
      rerender,
      rerenderActivitiesView: rerender,
      api: workspaceApi,
      ui: workspaceUi,
      clearScreenDataCache
    });
    isolateWorkspaceEvents(panel);
    decorateManualAddButton(panel);
    requestAnimationFrame(decorateDraftDrawer);
  };
  rerender();
}

async function enhance(force = false) {
  if (running) return;
  const active = document.querySelector(ACTIVE_TAB_SELECTOR);
  if (!active) {
    document.documentElement.classList.remove('israa-main-activities-active');
    return;
  }
  document.documentElement.classList.add('israa-main-activities-active');
  injectWorkspaceStyle();
  const panel = document.querySelector(PANEL_SELECTOR);
  if (!panel) return;
  if (!force && panel.dataset[WORKSPACE_MARK] === 'yes') {
    decorateDraftDrawer();
    decorateManualAddButton(panel);
    return;
  }
  running = true;
  try {
    await loadWorkspaceRows();
    renderWorkspace();
  } catch (error) {
    console.error('[israa-main-activities-workspace]', error);
    panel.innerHTML = '<div class="ds-empty" dir="rtl"><p class="ds-empty__msg">לא ניתן לטעון את הפעילויות כרגע.</p></div>';
  } finally {
    running = false;
  }
}

function schedule(force = false) {
  clearTimeout(timer);
  timer = setTimeout(() => enhance(force), 40);
}

window.addEventListener('israa-activities-changed', () => schedule(true));
window.addEventListener('israa-tracking-updated', () => schedule(true));
new MutationObserver(() => {
  schedule(false);
  decorateDraftDrawer();
  decorateManualAddButton();
}).observe(document.documentElement, { childList: true, subtree: true });

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => schedule(), { once: true });
else schedule();
