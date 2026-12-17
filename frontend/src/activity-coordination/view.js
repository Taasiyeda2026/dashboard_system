import { escapeHtml } from '../screens/shared/html.js';
import { COORDINATION_STATUS } from './domain.js';

export const STATUS_PRESENTATION = Object.freeze({
  [COORDINATION_STATUS.SENT]: { icon: '✅', label: 'נשלח', className: 'is-sent' },
  [COORDINATION_STATUS.CHANGED_SINCE_SENT]: { icon: '⚠', label: 'נדרש אישור מעודכן', className: 'is-changed' },
  [COORDINATION_STATUS.MISSING_DETAILS]: { icon: '⚠️', label: 'חסרים פרטים', className: 'is-missing' },
  [COORDINATION_STATUS.READY]: { icon: '○', label: 'מוכן לשליחה', className: 'is-ready' }
});

const MISSING_LABELS = Object.freeze({
  school: 'שם בית ספר',
  program: 'שם תוכנית / פעילות',
  contact: 'איש קשר',
  grade_class: 'כיתה / קבוצה',
  sessions: 'מספר מפגשים',
  sessions_unset_with_dates: 'מספר מפגשים חסר בפעילות למרות שקיימים מועדים מתוכננים',
  sessions_date_mismatch: 'מספר המועדים גדול ממספר המפגשים בפעילות',
  start_time: 'שעת התחלה',
  end_time: 'שעת סיום',
  instructor: 'מדריך/ה'
});

const OUTLOOK_DRAFTS_URL = 'https://outlook.office.com/mail/drafts';

export function preparedCoordinationDraftLink(result = {}) {
  return String(
    result?.value?.draft?.webLink
    || result?.value?.dispatch?.graph_web_link
    || result?.value?.dispatch?.webLink
    || ''
  ).trim();
}

// Compatibility helper: coordination drafts are now prepared silently. No
// transitional about:blank window is opened while Graph/SharePoint work runs.
export function openCoordinationDraftPlaceholder() {
  return null;
}

export function revealCoordinationDraft(result, _popup = null, windowRef = globalThis, progress = null) {
  const link = preparedCoordinationDraftLink(result) || OUTLOOK_DRAFTS_URL;
  const host = progress?.parentElement;
  host?.querySelector?.('[data-coordination-outlook]')?.remove?.();
  if (host && progress?.ownerDocument) {
    const button = progress.ownerDocument.createElement('button');
    button.type = 'button';
    button.className = 'ds-btn ds-btn--sm';
    button.dataset.coordinationOutlook = '';
    button.textContent = 'OUTLOOK';
    button.addEventListener('click', () => {
      try { windowRef?.open?.(link, '_blank', 'noopener,noreferrer'); } catch (_) {}
    });
    progress.insertAdjacentElement('afterend', button);
  }
  return link;
}

function clearCoordinationOutlookAction(progress) {
  progress?.parentElement?.querySelector?.('[data-coordination-outlook]')?.remove?.();
}

export function coordinationUiStatus(item = {}) {
  if (!item.readiness?.ready || item.technical_blocker) return COORDINATION_STATUS.MISSING_DETAILS;
  if (item.status === COORDINATION_STATUS.CHANGED_SINCE_SENT) return COORDINATION_STATUS.CHANGED_SINCE_SENT;
  if (item.status === COORDINATION_STATUS.SENT) return COORDINATION_STATUS.SENT;
  if (item.status === COORDINATION_STATUS.DRAFT) return COORDINATION_STATUS.DRAFT;
  return COORDINATION_STATUS.READY;
}

export function coordinationMissingDetails(item = {}) {
  const details = (item.readiness?.missing || []).map((key) => key.startsWith('date_') ? 'תאריכי פעילות' : (MISSING_LABELS[key] || key));
  if (item.technical_blocker) {
    details.push(/מייל|דוא[״\"]?ל/.test(item.technical_blocker) ? 'מייל' : item.technical_blocker.replace(/^חסר(?:ה|ים)?\s+/, ''));
  }
  return [...new Set(details)];
}

export function coordinationStatusHtml(item, { action = false, compact = false } = {}) {
  const uiStatus = coordinationUiStatus(item);
  const meta = STATUS_PRESENTATION[uiStatus];
  const sentDate = item?.persisted?.sent_at ? new Date(item.persisted.sent_at).toLocaleDateString('he-IL') : '';
  const title = [item?.technical_blocker, item?.cc_warning, item?.persisted?.reconciliation_error].filter(Boolean).join(' · ');
  const buttonLabel = item?.status === COORDINATION_STATUS.CHANGED_SINCE_SENT ? 'שליחת אישור מעודכן' : 'אישור תיאום';
  const button = action && item?.readiness?.ready && !item?.technical_blocker && ![COORDINATION_STATUS.DRAFT, COORDINATION_STATUS.SENT].includes(item?.status)
    ? `<button type="button" class="coordination-send-link" data-coordination-send="${escapeHtml(item.activity_row_id)}">${buttonLabel}</button>` : '';
  const changed = !compact && uiStatus === COORDINATION_STATUS.CHANGED_SINCE_SENT ? '<small class="coordination-changed-note">הפרטים השתנו מאז השליחה</small>' : '';
  if (uiStatus === COORDINATION_STATUS.MISSING_DETAILS) {
    return `<span class="coordination-missing-list" title="${escapeHtml(title)}"><span aria-hidden="true">⚠</span> חסרים: ${coordinationMissingDetails(item).map(escapeHtml).join(', ')}</span>`;
  }
  if (item?.status === COORDINATION_STATUS.DRAFT) {
    return `<span class="coordination-status is-draft" title="${escapeHtml(title)}"><span aria-hidden="true">✉</span> טיוטה ב-Outlook · ממתין לשליחה</span>`;
  }
  return `<span class="coordination-status ${meta.className}" title="${escapeHtml(title)}"><span aria-hidden="true">${meta.icon}</span> ${meta.label}${sentDate ? ` · ${escapeHtml(sentDate)}` : ''}</span>${changed}${button}`;
}

export function coordinationDrawerActionHtml(item) {
  if (coordinationUiStatus(item) === COORDINATION_STATUS.MISSING_DETAILS) {
    return '<span class="coordination-missing-list">חסרים פרטים לאישור תיאום</span>';
  }
  if (item?.status === COORDINATION_STATUS.SENT) {
    return '<span class="coordination-drawer-sent"><span class="coordination-drawer-sent__check" aria-hidden="true">✓</span> אישור תיאום נשלח</span>';
  }
  if (item?.status === COORDINATION_STATUS.DRAFT) {
    return '<span class="coordination-drawer-draft"><span aria-hidden="true">✉</span> טיוטה ב-Outlook · ממתין לשליחה</span>';
  }
  const label = item?.status === COORDINATION_STATUS.CHANGED_SINCE_SENT ? 'שליחת אישור מעודכן' : 'אישור תיאום';
  return `<button type="button" class="ds-btn ds-btn--sm" data-coordination-approval>${label}</button>`;
}

const workspaceTabs = [
  ['all', 'הכל'],
  [COORDINATION_STATUS.MISSING_DETAILS, 'חסרים פרטים'],
  [COORDINATION_STATUS.READY, 'מוכנים לשליחה'],
  [COORDINATION_STATUS.DRAFT, 'טיוטות Outlook'],
  [COORDINATION_STATUS.CHANGED_SINCE_SENT, 'נדרש עדכון'],
  [COORDINATION_STATUS.SENT, 'נשלחו']
];

const workspaceFilters = [
  ['authority', 'רשות'], ['school', 'בית ספר'],
  ['manager', 'מנהל פעילות'], ['type', 'סוג פעילות']
];

const searchable = (value) => String(value ?? '').trim().toLocaleLowerCase('he');
const schoolName = (item) => item.snapshot?.school?.name || item.activity?.school || '';
const activityName = (item) => item.snapshot?.program?.name || item.activity?.activity_name || '';
const activityStart = (item) => String(item.activity?.start_date
  || item.snapshot?.program?.meetings?.find((meeting) => meeting.date)?.date || '').slice(0, 10);

function coordinationFilterValue(item, key) {
  if (key === 'school') return schoolName(item);
  if (key === 'authority') return item.activity?.authority || item.snapshot?.school?.authority || '';
  if (key === 'manager') return item.activity?.activity_manager || '';
  return item.activity?.activity_type || '';
}

function filteredCoordinationItems(items, filters = {}) {
  const query = searchable(filters.search);
  return items.filter((item) =>
    workspaceFilters.every(([key]) => !filters[key] || coordinationFilterValue(item, key) === filters[key])
    && (!filters.start || filters.start === activityStart(item))
    && (!query || searchable([activityName(item), item.recipient_email, item.snapshot?.contact?.name,
      ...workspaceFilters.map(([key]) => coordinationFilterValue(item, key))].join(' ')).includes(query))
  );
}

function coordinationDate(date) {
  return /^\d{4}-\d\d-\d\d$/.test(date) ? date.split('-').reverse().join('.') : '';
}

function draftOutlookLink(item) {
  try {
    const url = new URL(item.persisted?.graph_web_link);
    if (url.protocol === 'https:' && /^(outlook\.office\.com|outlook\.office365\.com|outlook\.live\.com)$/.test(url.hostname)) return url.href;
  } catch {}
  return OUTLOOK_DRAFTS_URL;
}

function coordinationWorkspaceRows(items, preferences, canManage) {
  const tab = preferences.tab || 'all';
  const counts = new Map(workspaceTabs.map(([key]) => [key, 0]));
  counts.set('all', items.length);
  const groups = new Map();
  for (const item of items) {
    const status = coordinationUiStatus(item);
    counts.set(status, counts.get(status) + 1);
    if (tab !== 'all' && tab !== status) continue;
    const key = item.school_id || item.activity?.school_id || JSON.stringify([schoolName(item), coordinationFilterValue(item, 'authority')]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ item, status });
  }
  const tabs = workspaceTabs.map(([key, label]) =>
    `<button type="button" class="ds-btn ds-btn--sm" data-coordination-tab="${key}" aria-pressed="${key === tab}">${label} <span>${counts.get(key)}</span></button>`
  ).join('');
  const selectable = (status) => canManage && [COORDINATION_STATUS.READY, COORDINATION_STATUS.CHANGED_SINCE_SENT].includes(status);
  const table = `<table class="coordination-workspace-table" aria-label="אישורי תיאום">
    <thead><tr>${canManage ? '<th scope="col" class="coordination-table-select"><input type="checkbox" data-coordination-all aria-label="בחירת כל הפעילויות המוצגות"></th>' : ''}
      <th scope="col">פעילות</th><th scope="col">מנהל פעילות</th><th scope="col">תחילה</th><th scope="col">סטטוס</th><th scope="col">פעולה</th>
    </tr></thead>
    ${[...groups.values()].sort(([a], [b]) => schoolName(a.item).localeCompare(schoolName(b.item), 'he')).map((group) => {
      const first = group[0].item;
      const title = schoolName(first) || 'ללא בית ספר';
      const authority = coordinationFilterValue(first, 'authority');
      return `<tbody data-coordination-school>
        <tr class="coordination-school-header"><th scope="rowgroup" colspan="${canManage ? 6 : 5}">
          ${group.some(({ status }) => selectable(status)) ? `<input type="checkbox" data-coordination-school-select aria-label="בחירת פעילויות ${escapeHtml(title)}">` : ''}
          <strong>${escapeHtml(title)}</strong>${authority ? ` <span>${escapeHtml(authority)}</span>` : ''}
        </th></tr>
        ${group.map(({ item, status }) => {
          const id = escapeHtml(item.activity_row_id);
          const name = escapeHtml(activityName(item) || 'פעילות');
          return `<tr data-coordination-row data-status="${status}">
            ${canManage ? `<td class="coordination-select-cell">${selectable(status) ? `<input type="checkbox" data-coordination-item value="${id}" aria-label="בחירת ${name}"${preferences.selected?.has(item.activity_row_id) ? ' checked' : ''}>` : ''}</td>` : ''}
            <td class="coordination-activity-cell"><button type="button" data-coordination-open="${id}">${name}</button>
              ${[item.activity?.activity_type, item.activity?.grade, item.activity?.class_group].some(Boolean)
                ? `<small>${escapeHtml([item.activity?.activity_type, item.activity?.grade, item.activity?.class_group].filter(Boolean).join(' · '))}</small>` : ''}</td>
            <td class="coordination-manager-cell">${escapeHtml(coordinationFilterValue(item, 'manager'))}</td>
            <td class="coordination-date-cell">${escapeHtml(coordinationDate(activityStart(item)))}</td>
            <td class="coordination-status-cell">${coordinationStatusHtml(item, { compact: true })}</td>
            <td class="coordination-action-cell">${status === COORDINATION_STATUS.DRAFT
              ? `<a class="ds-btn ds-btn--sm" href="${escapeHtml(draftOutlookLink(item))}" target="_blank" rel="noopener noreferrer">פתיחה ב-Outlook</a>`
              : selectable(status)
                ? `<button type="button" class="ds-btn ds-btn--sm" data-coordination-prepare-one="${id}">${status === COORDINATION_STATUS.CHANGED_SINCE_SENT ? 'הכנת עדכון' : 'הכנת אישור'}</button>`
                : ''}</td>
          </tr>`;
        }).join('')}
      </tbody>`;
    }).join('')}
  </table>`;
  return { tabs, table: groups.size ? table : '<p class="coordination-section__empty">אין פעילויות בתצוגה זו.</p>' };
}

export function renderCoordinationWorkspace(context = {}, { canManage = false, preferences = {} } = {}) {
  const items = context.items || [];
  const filters = preferences.filters || {};
  const { tabs, table } = coordinationWorkspaceRows(filteredCoordinationItems(items, filters), preferences, canManage);
  return `<section class="coordination-workspace" dir="rtl">
    <div class="coordination-controls">
      <nav class="coordination-tabs" aria-label="סטטוס אישורי תיאום" data-coordination-tabs>${tabs}</nav>
      <div class="coordination-filters">
        <input type="search" class="ds-input" data-coordination-filter="search" aria-label="חיפוש פעילות" placeholder="חיפוש פעילות" value="${escapeHtml(filters.search || '')}">
        ${workspaceFilters.map(([key, label]) => {
          const values = [...new Set(items.map((item) => coordinationFilterValue(item, key)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he'));
          return `<select class="ds-input" data-coordination-filter="${key}" aria-label="${label}">
            <option value="">${label}</option>
            ${values.map((value) => `<option value="${escapeHtml(value)}"${filters[key] === value ? ' selected' : ''}>${escapeHtml(value)}</option>`).join('')}
          </select>`;
        }).join('')}
        <label class="coordination-start-date">תאריך התחלה <input type="date" class="ds-input" data-coordination-filter="start" value="${escapeHtml(filters.start || '')}"></label>
      </div>
      <div class="coordination-toolbar">
        ${canManage ? '<button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-coordination-prepare disabled>הכנת אישורים</button>' : ''}
        <span data-coordination-progress role="status" aria-live="polite">${escapeHtml(preferences.message || '')}</span>
      </div>
    </div>
    <div data-coordination-table>${table}</div>
  </section>`;
}

export function bindCoordinationWorkspace(root, context, {
  loginHint = '', onChanged = () => {}, beforePrepare = async (items) => items,
  onOpenActivity = () => {}, preferences = {}, prepareDrafts
} = {}) {
  let items = context.items || [];
  let byId = new Map(items.map((item) => [String(item.activity_row_id), item]));
  const progress = root.querySelector('[data-coordination-progress]');
  const primary = root.querySelector('[data-coordination-prepare]');
  const tabs = root.querySelector('[data-coordination-tabs]');
  const table = root.querySelector('[data-coordination-table]');
  const selected = preferences.selected ??= new Set();
  const filters = preferences.filters ??= {};
  let busy = false;
  const boxesIn = (scope) => [...scope.querySelectorAll('[data-coordination-item]')];

  function syncSelection() {
    for (const control of root.querySelectorAll('[data-coordination-all], [data-coordination-school-select]')) {
      const boxes = boxesIn(control.closest('tbody') || table);
      const count = boxes.filter((box) => box.checked).length;
      control.checked = count > 0 && count === boxes.length;
      control.indeterminate = count > 0 && count < boxes.length;
      control.disabled = !boxes.length;
    }
    if (primary) primary.disabled = busy || !boxesIn(table).some((box) => box.checked);
    for (const button of table.querySelectorAll('[data-coordination-prepare-one]')) button.disabled = busy;
  }

  function updateRows() {
    const view = coordinationWorkspaceRows(filteredCoordinationItems(items, filters), preferences, Boolean(primary));
    tabs.innerHTML = view.tabs;
    table.innerHTML = view.table;
    syncSelection();
  }

  function setProgress(message) {
    preferences.message = progress.textContent = message;
  }

  async function prepare(ids) {
    const activities = ids.map((id) => byId.get(id)).filter(Boolean);
    if (!activities.length || busy || !primary) return;
    busy = true;
    syncSelection();
    clearCoordinationOutlookAction(progress);
    setProgress('מכין אישורים…');
    try {
      const fresh = await beforePrepare(activities);
      const run = prepareDrafts || (await import('./outlook.js')).prepareCoordinationDrafts;
      const results = await run(fresh, {
        loginHint,
        onProgress: ({ current, total }) => setProgress(`מכין אישור ${current} מתוך ${total}`)
      });
      const success = results.find((result) => result.ok && !result.value?.pending);
      const failure = results.find((result) => !result.ok);
      if (success) {
        for (const result of results) {
          if (!result.ok) continue;
          for (const item of result.group.activities) selected.delete(String(item.activity_row_id));
        }
      }
      setProgress(failure ? (failure.error?.message || 'הכנת האישורים נכשלה') : 'הטיוטות מעודכנות ב-Outlook');
      await onChanged(results);
      if (success && root.isConnected) revealCoordinationDraft(success, null, globalThis, progress);
    } catch (error) {
      setProgress(error?.message || 'הכנת האישורים נכשלה');
    } finally {
      busy = false;
      syncSelection();
    }
  }

  root.addEventListener('input', (event) => {
    if (event.target.dataset.coordinationFilter !== 'search') return;
    filters.search = event.target.value;
    updateRows();
  });
  root.addEventListener('change', (event) => {
    const input = event.target;
    const filter = input.dataset.coordinationFilter;
    if (filter && filter !== 'search') {
      filters[filter] = input.value;
      updateRows();
    }
    if (input.matches('[data-coordination-school-select], [data-coordination-all], [data-coordination-item]')) {
      const boxes = input.matches('[data-coordination-item]') ? [input] : boxesIn(input.closest('tbody') || table);
      for (const box of boxes) {
        box.checked = input.checked;
        if (box.checked) selected.add(box.value);
        else selected.delete(box.value);
      }
      syncSelection();
    }
  });
  root.addEventListener('click', (event) => {
    const control = event.target.closest('button');
    if (!control) return;
    if (control.dataset.coordinationTab) {
      preferences.tab = control.dataset.coordinationTab;
      updateRows();
      tabs.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
    } else if (control.dataset.coordinationOpen) {
      onOpenActivity(byId.get(control.dataset.coordinationOpen)?.activity);
    } else if (control.dataset.coordinationPrepareOne) {
      void prepare([control.dataset.coordinationPrepareOne]);
    } else if (control === primary) {
      void prepare(boxesIn(table).filter((box) => box.checked).map((box) => box.value));
    }
  });
  syncSelection();
  return (nextContext) => {
    items = nextContext.items || [];
    byId = new Map(items.map((item) => [String(item.activity_row_id), item]));
    updateRows();
  };
}

export function renderCoordinationActivityModal(item) {
  if (!item) return '<p class="ds-muted">לא נמצאו נתוני אישור תיאום לפעילות זו.</p>';
  const meetings = item.snapshot?.program?.meetings || [];
  const dates = meetings.map((meeting) => meeting.date).filter(Boolean).join(', ');
  const hours = meetings.find((meeting) => meeting.hours)?.hours || '';
  const grade = [item.activity?.grade, item.activity?.class_group].filter(Boolean).join(' / ');
  const canPrepare = item.status !== COORDINATION_STATUS.DRAFT
    && (coordinationUiStatus(item) === COORDINATION_STATUS.READY || item.status === COORDINATION_STATUS.CHANGED_SINCE_SENT);
  const label = item.status === COORDINATION_STATUS.CHANGED_SINCE_SENT ? 'הכנת מייל מעודכן ב-Outlook' : 'הכנת מייל ב-Outlook';
  const field = (name, value) => value ? `<div><dt>${name}</dt><dd>${escapeHtml(value)}</dd></div>` : '';
  return `<section class="coordination-activity-modal" data-coordination-activity-modal data-activity-id="${escapeHtml(item.activity_row_id)}" dir="rtl">
    <div class="coordination-activity-modal__status">${coordinationStatusHtml(item)}</div>
    <dl>${field('בית ספר', item.snapshot?.school?.name)}${field('תוכנית / פעילות', item.snapshot?.program?.name)}${field('כיתה / קבוצה', grade)}${field('תאריכים', dates)}${field('שעות', hours)}${field('איש קשר', item.snapshot?.contact?.name)}${field('מייל לנמען', item.recipient_email)}${field('העתק', item.cc_email)}${field('מסמכים', 'סיכום תיאום ואישור צילום')}</dl>
    ${canPrepare ? `<button type="button" class="ds-btn ds-btn--primary" data-coordination-modal-prepare>${label}</button>` : ''}
    <span data-coordination-modal-progress role="status" aria-live="polite"></span>
  </section>`;
}

export function bindCoordinationActivityModal(root, item, {
  loginHint = '', onChanged = () => {}, beforePrepare = async (items) => items
} = {}) {
  root.querySelector('[data-coordination-modal-prepare]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const progress = root.querySelector('[data-coordination-modal-progress]');
    clearCoordinationOutlookAction(progress);
    button.disabled = true;
    progress.textContent = 'מכין את המייל והמסמכים…';
    try {
      const fresh = await beforePrepare([item]);
      const { prepareCoordinationDrafts } = await import('./outlook.js');
      const results = await prepareCoordinationDrafts(fresh, { loginHint });
      const failed = results.find((result) => !result.ok);
      if (failed) throw failed.error;
      const successful = results.find((result) => result.ok);
      if (!successful) throw new Error('לא נוצרה טיוטת Outlook.');
      revealCoordinationDraft(successful, null, globalThis, progress);
      progress.textContent = successful.value?.existing
        ? 'טיוטת אישור התיאום כבר מוכנה ב-Outlook.'
        : 'טיוטת אישור התיאום מוכנה ב-Outlook עם המסמכים המצורפים.';
      await onChanged(results);
    } catch (error) {
      progress.textContent = `לא ניתן להכין את טיוטת אישור התיאום: ${error?.message || 'בדקו את חיבור Microsoft 365 ונסו שוב.'}`;
      button.disabled = false;
    }
  });
}

export async function reconcileVisibleDrafts(context, { loginHint = '', authUserId = '' } = {}) {
  const [{ delegatedMailToken }, { reconcileDispatch }] = await Promise.all([import('../microsoft/graph-mail.js'), import('./outlook.js')]);
  const drafts = new Map();
  const currentAuthUserId = String(authUserId || '').trim();
  for (const item of context.items || []) {
    const p = item.persisted || {};
    const draftOwnerId = String(p.draft_created_by || '').trim();
    if (!p.active_draft_dispatch_id || !p.graph_message_id) continue;
    if (!currentAuthUserId || !draftOwnerId || draftOwnerId !== currentAuthUserId) continue;
    drafts.set(p.active_draft_dispatch_id, {
      id: p.active_draft_dispatch_id, graph_message_id: p.graph_message_id,
      client_correlation_id: p.client_correlation_id, recipient_email: p.recipient_email,
      summary_pdf_filename: p.summary_pdf_filename, photography_pdf_filename: p.photography_pdf_filename
    });
  }
  if (!drafts.size) return [];
  const token = await delegatedMailToken(loginHint, { interactive: false });
  if (!token) return [];
  const results = [];
  for (const dispatch of drafts.values()) results.push(await reconcileDispatch(dispatch, token).catch((error) => ({ status: 'error', error })));
  return results;
}
