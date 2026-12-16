/**
 * Idea-submission obligation settings, opened from the existing activities screen.
 * The list is the set of rows currently shown (after the screen's own filters), so one
 * activity or many can be selected. The obligation is stored by activity on the server
 * (RPC set_activity_idea_settings, allowed only to direct activity editors).
 */
import { escapeHtml } from '../screens/shared/html.js';
import { showToast } from '../screens/shared/toast.js';
import { ideasApi } from './api.js';
import { ensureActivityIdeasStyles } from './styles.js';

const text = (node) => String(node?.textContent || '').replace(/\s+/g, ' ').trim();

export function visibleActivityRows(root) {
  return [...root.querySelectorAll('.ds-activities-row[data-row-id]')].map((tr) => ({
    row_id: tr.dataset.rowId,
    label: [text(tr.querySelector('.ds-activities-program-name')), text(tr.querySelector('.ds-activities-col--school')),
      text(tr.querySelector('.ds-activities-col--instructor'))].filter(Boolean).join(' · ')
  })).filter((row) => row.row_id);
}

/** Only the fields the user filled are sent for several activities; a single activity sends all. */
export function buildChanges({ single, required, due, topic, template }) {
  const changes = {};
  if (required === 'yes') changes.is_required = true;
  else if (required === 'no') changes.is_required = false;
  if (single || due) changes.due_date = due || null;
  if (single || topic) changes.required_topic = topic || null;
  if (template) changes.template_key = template;
  return changes;
}

function dialogHtml(rows, options, settings) {
  const state = new Map(settings.map((item) => [item.row_id, item]));
  const items = rows.map((row) => {
    const current = state.get(row.row_id);
    return `<label class="ai-cfg__item" data-cfg-item data-search="${escapeHtml(row.label)}">
      <input type="checkbox" value="${escapeHtml(row.row_id)}" data-cfg-row><span>${escapeHtml(row.label)}</span>
      ${current?.is_required ? '<span class="ai-pill ai-pill--topic">חובה</span>' : ''}</label>`;
  }).join('');
  const templateOptions = options.templates.map((item) => `<option value="${escapeHtml(item.template_key)}">${escapeHtml(item.label)}</option>`).join('');
  return `<div class="ai-cfg" dir="rtl">
    <div class="ai-cfg__tools"><input type="search" class="ds-input ds-input--sm" data-cfg-search placeholder="חיפוש" aria-label="חיפוש">
      <label class="ai-check"><input type="checkbox" data-cfg-all> הכל</label><span class="ai-muted" data-cfg-count>0</span></div>
    <div class="ai-cfg__list">${items}<p class="ai-muted ai-cfg-empty" data-cfg-empty ${items ? 'hidden' : ''}>אין פעילויות תואמות</p></div>
    <div class="ai-cfg__grid">
      <label class="ai-field"><span class="ai-field__label">חובת הגשת רעיונות</span>
        <select class="ds-input" data-cfg-required><option value="">ללא שינוי</option><option value="yes">כן</option><option value="no">לא</option></select></label>
      <label class="ai-field"><span class="ai-field__label">תאריך אחרון להגשה</span><input class="ds-input" type="date" data-cfg-due></label>
      <label class="ai-field"><span class="ai-field__label">נושא מחייב נוסף</span><input class="ds-input" type="text" maxlength="200" data-cfg-topic></label>
      <label class="ai-field"><span class="ai-field__label">טופס</span>
        <select class="ds-input" data-cfg-template><option value="">לפי הקורס</option>${templateOptions}</select></label>
    </div></div>`;
}

export async function openActivityIdeasSettings({ ui, root }) {
  const rows = visibleActivityRows(root);
  await ensureActivityIdeasStyles();
  const [options, settings] = await Promise.all([
    ideasApi.configOptions(),
    rows.length ? ideasApi.getSettings(rows.map((row) => row.row_id)) : Promise.resolve([])
  ]);
  ui.openModal({
    title: 'הגשת רעיונות',
    modalClass: 'ai-cfg-modal',
    content: dialogHtml(rows, options, settings || []),
    actions: `<button type="button" class="ds-btn ds-btn--primary" data-cfg-save>שמירה</button>
      <button type="button" class="ds-btn" data-ui-close-modal>ביטול</button>`
  });
  const modal = document.querySelector('.ds-modal__content .ai-cfg')?.closest('.ds-modal') || document;
  const scope = modal.querySelector?.('.ai-cfg') || document.querySelector('.ai-cfg');
  if (!scope) return;
  const byRow = new Map((settings || []).map((item) => [item.row_id, item]));
  const checked = () => [...scope.querySelectorAll('[data-cfg-row]:checked')].map((box) => box.value);
  const field = (name) => scope.querySelector(`[data-cfg-${name}]`);

  const visibleBoxes = () => [...scope.querySelectorAll('[data-cfg-item]:not([hidden]) [data-cfg-row]')];
  const syncAll = () => {
    const boxes = visibleBoxes();
    const all = field('all');
    all.disabled = boxes.length === 0;
    all.checked = boxes.length > 0 && boxes.every(box => box.checked);
    all.indeterminate = boxes.some(box => box.checked) && !all.checked;
  };
  const sync = () => {
    const ids = checked();
    scope.querySelector('[data-cfg-count]').textContent = `${ids.length} נבחרו`;
    syncAll();
    if (ids.length !== 1) return;
    // A single activity shows its current values; saving then replaces all of them.
    const current = byRow.get(ids[0]) || {};
    field('required').value = '';
    field('due').value = current.due_date || '';
    field('topic').value = current.required_topic || '';
    field('template').value = current.template_key || '';
  };
  scope.addEventListener('change', (event) => {
    if (event.target.matches('[data-cfg-all]')) {
      visibleBoxes().forEach((box) => { box.checked = event.target.checked; });
    }
    if (event.target.matches('[data-cfg-all], [data-cfg-row]')) sync();
  });
  scope.querySelector('[data-cfg-search]').addEventListener('input', (event) => {
    const q = event.target.value.trim().toLocaleLowerCase('he');
    scope.querySelectorAll('[data-cfg-item]').forEach((item) => {
      item.hidden = Boolean(q) && !item.dataset.search.toLocaleLowerCase('he').includes(q);
    });
    const list = scope.querySelector('.ai-cfg__list');
    list.scrollTop = 0;
    syncAll();
    scope.querySelector('[data-cfg-empty]').hidden = visibleBoxes().length !== 0;
  });
  sync();

  const save = modal.querySelector('[data-cfg-save]');
  save?.addEventListener('click', async () => {
    const ids = checked();
    if (!ids.length) { showToast('יש לבחור פעילות', 'error'); return; }
    const changes = buildChanges({
      single: ids.length === 1, required: field('required').value, due: field('due').value,
      topic: field('topic').value.trim(), template: field('template').value
    });
    if (!Object.keys(changes).length) { showToast('לא בוצע שינוי', 'error'); return; }
    save.disabled = true;
    try {
      await ideasApi.setSettings(ids, changes);
      showToast(`נשמר עבור ${ids.length} פעילויות`, 'success');
      if (typeof ui.closeModal === 'function') ui.closeModal();
      else modal.querySelector('.ds-modal__footer [data-ui-close-modal]')?.click();
    } catch (error) {
      showToast(error?.message || 'שגיאה', 'error', 6000);
      save.disabled = false;
    }
  });
}
