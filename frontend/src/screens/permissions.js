import { activityGrant, activityKeys } from '../activity-policy.js';
import { escapeHtml } from './shared/html.js';
import { hebrewPermissionField, hebrewRole, translateApiErrorForUser, hebrewColumn } from './shared/ui-hebrew.js';
import { dsPageHeader, dsScreenStack, dsEmptyState, dsStatusChip } from './shared/layout.js';
import { showToast } from './shared/toast.js';
import { showConfirmModal } from './shared/interactions.js';
import { supabase } from '../supabase-client.js';
import {
  describeNewEntryCodeRule,
  isValidNewEntryCode,
  trimEntryCode
} from '../entry-code-policy.js';

const EYE_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;

const KEY_PERM_FLAGS = [
  'can_add_activity',
  'can_edit_direct',
  'can_request_edit',
  'can_request_edit_2',
  'can_request_create_activity',
  'can_review_requests',
  'can_review_requests_2',
  'view_admin',
  'view_permissions',
  'view_catalog',
  'view_orders',
  'view_proposals',
  'view_proposals_agreements',
  'manage_proposals_agreements',
  'view_israa_management',
  'manage_all_posters',
  'view_operations_management',
  'view_employee_files',
  'finance_access',
  'can_access_personal_reports',
  'personal_reports_manager'
];

const PERMISSION_ROLE_OPTIONS = [
  'admin',
  'operation_manager',
  'authorized_user',
  'instructor',
  'finance',
  'activities_manager',
  'domain_manager',
  'business_development_manager',
  'instructor_manager'
];

function renderRoleOptionsHtml(selectedRole = '') {
  const selected = String(selectedRole || '').trim();
  return PERMISSION_ROLE_OPTIONS.map((role) => {
    const attr = role === selected ? ' selected' : '';
    return `<option value="${escapeHtml(role)}"${attr}>${escapeHtml(hebrewRole(role))}</option>`;
  }).join('');
}

/** Normalized role code from API (`role`). */
function permRowRoleCode(row) {
  const code = String(row?.role != null && row.role !== '' ? row.role : row?.display_role || '').trim();
  return code;
}

/** Label from permissions sheet `display_role` column, or mapped Hebrew from code. */
function permRowRoleLabel(row) {
  const raw = String(row?.display_role || '').trim();
  const code = permRowRoleCode(row);
  if (raw && (!code || raw.toLowerCase() !== code.toLowerCase())) return raw;
  return hebrewRole(code);
}

/**
 * Renders the role-defaults preview snippet.
 * @param {string} role - e.g. 'authorized_user'
 * @param {Object|null} roleDefaults - server-computed roleDefaults map
 */
function buildRolePreviewHtml(role, roleDefaults) {
  if (role === 'admin') {
    return `<p class="ds-perm-section-label ds-perm-section-label--sub" style="margin-top:var(--space-2,8px)">ברירת מחדל: כל ההרשאות (מנהל/ת מערכת)</p>`;
  }
  const source = (roleDefaults && roleDefaults[role]) ? roleDefaults[role] : {};
  const grantedFlags = Object.keys(source).filter((f) => source[f] === 'yes');
  if (grantedFlags.length === 0) {
    return `<p class="ds-perm-section-label ds-perm-section-label--sub ds-muted" style="margin-top:var(--space-2,8px)">ברירת מחדל: ללא הרשאות</p>`;
  }
  const chips = grantedFlags.map((f) =>
    `<span class="ds-perm-flag ds-perm-flag--on" title="${escapeHtml(hebrewPermissionField(f))}">${escapeHtml(hebrewPermissionField(f))}</span>`
  ).join('');
  return `<div style="margin-top:var(--space-2,8px)">
    <p class="ds-perm-section-label ds-perm-section-label--sub">ברירת מחדל לתפקיד זה:</p>
    <div class="ds-perm-flag-grid" style="margin-top:var(--space-1,4px)">${chips}</div>
  </div>`;
}

function sortedPermissionEditorKeys(row) {
  const keys = [...new Set([...Object.keys(row), ...activityKeys])].filter((k) => {
    if (['can_request_edit_2','can_review_requests_2'].includes(k)) return false;
    if (activityKeys.includes(k)) return true;
    if (k === 'user_id' || k === 'role' || k === 'display_role') return false;
    if (k === 'view_finance') return false;
    return (
      k === 'entry_code' ||
      k === 'full_name' ||
      k === 'display_role2' ||
      k === 'default_view' ||
      k.startsWith('view_') ||
      k.startsWith('can_') ||
      k === 'finance_access' || (k === 'manage_all_posters' || k === 'manage_activity_archive')
    );
  });
  const rank = (k) => {
    if (k === 'entry_code') return 10;
    if (k === 'full_name') return 20;
    if (k === 'display_role2') return 30;
    if (k === 'default_view') return 40;
    if (k.startsWith('view_')) return 100;
    if (k.startsWith('can_')) return 200;
    return 300;
  };
  keys.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return keys;
}

function buildPermFlagGrid(row, keys) {
  const allFlags = keys.filter((k) => k.startsWith('view_') || k.startsWith('can_') || (k === 'manage_all_posters' || k === 'manage_activity_archive'));
  if (allFlags.length === 0) return '';

  const chips = allFlags.map((k) => {
    const active = activityGrant(row,k) ?? (String(row[k] || '').toLowerCase() === 'yes');
    const isKey = KEY_PERM_FLAGS.includes(k);
    return `<span class="ds-perm-flag ${active ? 'ds-perm-flag--on' : 'ds-perm-flag--off'} ${isKey && active ? 'ds-perm-flag--key' : ''}" title="${escapeHtml(hebrewPermissionField(k))}">
      ${active ? '✓' : '✗'} ${escapeHtml(hebrewPermissionField(k))}
    </span>`;
  }).join('');

  return `<div class="ds-perm-flag-grid">${chips}</div>`;
}

function buildAddUserDrawerHtml(roleDefaults) {
  return `<div class="ds-perm-edit-form" dir="rtl">
    <div class="ds-perm-edit-section">
      <p class="ds-perm-section-label">פרטי משתמש חדש</p>
      <div class="ds-perm-field">
        <span class="ds-muted">מזהה משתמש</span>
        <input type="text" class="ds-input ds-input--sm" id="new-user-id" placeholder="user_id" />
      </div>
      <div class="ds-perm-field">
        <span class="ds-muted">שם מלא</span>
        <input type="text" class="ds-input ds-input--sm" id="new-full-name" placeholder="שם מלא" />
      </div>
      <div class="ds-perm-field">
        <span class="ds-muted">קוד כניסה</span>
        <input type="text" class="ds-input ds-input--sm" id="new-entry-code" placeholder="קוד כניסה" />
      </div>
      <div class="ds-perm-field">
        <span class="ds-muted">תפקיד</span>
        <select class="ds-input ds-input--sm" id="new-display-role">
          ${renderRoleOptionsHtml('instructor')}
        </select>
      </div>
      <div data-role-preview>${buildRolePreviewHtml('instructor', roleDefaults)}</div>
    </div>
    <div class="ds-perm-actions">
      <button type="button" class="ds-btn ds-btn--primary" data-add-user-submit>הוספה</button>
      <p class="ds-perm-save-status ds-muted" role="status" aria-live="polite"></p>
    </div>
  </div>`;
}

function buildEntryCodeResetSectionHtml(row) {
  const uid = escapeHtml(row.user_id);
  const username = escapeHtml(String(row.username_display || row.username || row.user_id || '').trim() || 'לא הוגדר');
  return `<div class="ds-perm-edit-section" data-entry-code-reset-section data-user-id="${uid}">
      <p class="ds-perm-section-label">איפוס קוד כניסה</p>
      <p class="ds-muted" style="margin:0 0 8px;">שם משתמש: <strong dir="ltr">${username}</strong></p>
      <div class="ds-perm-field">
        <span class="ds-muted">קוד כניסה חדש</span>
        <div style="display:flex;gap:6px;align-items:center;">
          <input
            type="password"
            class="ds-input ds-input--sm"
            data-admin-entry-code
            data-user-id="${uid}"
            inputmode="numeric"
            autocomplete="new-password"
            placeholder="4–6 ספרות"
            style="flex:1;direction:ltr;text-align:left;letter-spacing:2px;"
          />
          <button
            type="button"
            class="ds-btn ds-btn--ghost ds-btn--sm"
            data-toggle-entry-code-visibility
            data-user-id="${uid}"
            title="הצגת או הסתרת קוד הכניסה"
            aria-label="הצגת או הסתרת קוד הכניסה"
            style="min-width:36px;padding:6px;"
          >${EYE_ICON}</button>
        </div>
        <span class="ds-muted" style="font-size:.78rem;">4–6 ספרות</span>
      </div>
      <div class="ds-perm-actions" style="margin-top:8px;">
        <button type="button" class="ds-btn ds-btn--sm" data-admin-reset-entry-code data-user-id="${uid}">איפוס קוד כניסה</button>
        <p class="ds-perm-reset-status ds-muted" data-admin-reset-status role="status" aria-live="polite"></p>
      </div>
    </div>`;
}

function buildEditDrawerHtml(row, { showEntryCodeReset = false } = {}) {
  // Ensure new key permission flags are always visible in the form even if not yet stored
  row = { view_proposals: 'no', view_israa_management: 'no', manage_all_posters: 'no', ...row };
  const uid = escapeHtml(row.user_id);
  const keys = sortedPermissionEditorKeys(row);

  const textFields = keys
    .filter((k) => !k.startsWith('view_') && !k.startsWith('can_') && k !== 'manage_all_posters' && k !== 'manage_activity_archive')
    .map((k) => {
      const val = escapeHtml(String(row[k] ?? ''));
      const fieldAttr = `data-perm-field="${escapeHtml(k)}" data-user-id="${uid}"`;
      return `<div class="ds-perm-field">
        <span class="ds-muted">${escapeHtml(hebrewPermissionField(k))}</span>
        <input type="text" class="ds-input ds-input--sm" ${fieldAttr} value="${val}" />
      </div>`;
    })
    .join('');

  const viewFlags = keys.filter((k) => k.startsWith('view_'));
  const canFlags = keys.filter((k) => k.startsWith('can_') || (k === 'manage_all_posters' || k === 'manage_activity_archive'));

  function renderBoolGroup(flagKeys, groupTitle) {
    if (flagKeys.length === 0) return '';
    const fields = flagKeys.map((k) => {
      const checked = activityGrant(row,k) ?? (String(row[k] || '').toLowerCase() === 'yes');
      const fieldAttr = `data-perm-field="${escapeHtml(k)}" data-user-id="${uid}"`;
      return `<label class="ds-perm-check">
        <input type="checkbox" ${activityGrant(row,k) !== undefined ? 'disabled' : ''} ${fieldAttr} ${checked ? 'checked' : ''} />
        ${escapeHtml(hebrewPermissionField(k))}
      </label>`;
    }).join('');
    return `<div class="ds-perm-bool-group">
      <p class="ds-perm-section-label ds-perm-section-label--sub">${escapeHtml(groupTitle)}</p>
      <div class="ds-perm-bool-grid">${fields}</div>
    </div>`;
  }

  return `<div class="ds-perm-edit-form" dir="rtl">
    <div class="ds-perm-edit-section">
      <p class="ds-perm-section-label">פרטי משתמש</p>
      <div class="ds-perm-field">
        <span class="ds-muted">${escapeHtml(hebrewColumn('display_role'))}</span>
        <select data-role-select data-user-id="${uid}" class="ds-input ds-input--sm">
          ${renderRoleOptionsHtml(permRowRoleCode(row))}
        </select>
      </div>
      <div class="ds-perm-field">
        <label class="ds-perm-check">
          <input type="checkbox" data-active-toggle data-user-id="${uid}" ${String(row.active || '').toLowerCase() === 'yes' ? 'checked' : ''} />
          פעיל/ה
        </label>
      </div>
      ${textFields}
    </div>
    <div class="ds-perm-edit-section">
      <p class="ds-perm-section-label">הרשאות גישה</p>
      ${renderBoolGroup(viewFlags, 'צפייה במסכים')}
      ${renderBoolGroup(canFlags, 'פעולות מותרות')}
    </div>
    ${showEntryCodeReset ? buildEntryCodeResetSectionHtml(row) : ''}
    <div class="ds-perm-actions">
      <button type="button" class="ds-btn ds-btn--primary" data-save-permission data-user-id="${uid}">שמירה</button>
      <p class="ds-perm-save-status ds-muted" role="status" aria-live="polite"></p>
    </div>
  </div>`;
}

const TRASH_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/><path d="M9 6V4h6v2"/></svg>`;

function renderUserRow(row, canEdit, isAdmin, currentUserId, adminCount) {
  const uid = escapeHtml(row.user_id);
  const code = permRowRoleCode(row);
  const label = permRowRoleLabel(row);
  const isActive = String(row.active || '').toLowerCase() === 'yes';
  const activeLabel = isActive ? 'פעיל/ה' : 'לא פעיל/ה';
  const isSelf = String(row.user_id) === String(currentUserId);
  const usernameDisplay = String(row.username_display || row.username || '').trim() || 'לא הוגדר';
  const employeeCode = row.user_id ? escapeHtml(String(row.user_id)) : '—';

  const editBtn = canEdit
    ? `<button type="button" class="ds-btn ds-btn--sm" data-edit-perm data-user-id="${uid}" title="עריכת הרשאות">עריכה</button>`
    : '';
  const permissionsBtn = `<button type="button" class="ds-btn ds-btn--ghost ds-btn--sm" data-view-perm data-user-id="${uid}" title="צפייה בהרשאות">הרשאות</button>`;
  const deactivateBtn = isAdmin && isActive && !isSelf
    ? `<button type="button" class="ds-btn ds-btn--sm ds-btn--danger" data-deactivate-user data-user-id="${uid}">השבת</button>`
    : '';
  const reactivateBtn = isAdmin && !isActive
    ? `<button type="button" class="ds-btn ds-btn--sm ds-btn--success" data-reactivate-user data-user-id="${uid}">הפעל</button>`
    : '';
  const isLastAdmin = adminCount === 1 && permRowRoleCode(row) === 'admin';
  const deleteBtn = isAdmin && !isActive
    ? isLastAdmin
      ? `<button type="button" class="ds-perm-delete-btn" disabled title="לא ניתן למחוק את מנהל המערכת האחרון" aria-label="לא ניתן למחוק">${TRASH_ICON}</button>`
      : `<button type="button" class="ds-perm-delete-btn" data-delete-user data-user-id="${uid}" title="מחיקת משתמש" aria-label="מחיקת משתמש">${TRASH_ICON}</button>`
    : '';

  const actionBtns = [editBtn, permissionsBtn, deactivateBtn, reactivateBtn, deleteBtn].filter(Boolean).join(' ');

  return `<tr class="ds-perm-row" data-perm-user="${uid}">
    <td style="font-weight:600;">${escapeHtml(row.full_name || uid)}</td>
    <td>${escapeHtml(usernameDisplay)}</td>
    <td class="ds-muted">${employeeCode}</td>
    <td>${escapeHtml(label)}</td>
    <td>${escapeHtml(activeLabel)}</td>
    <td><div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;">${actionBtns}</div></td>
  </tr>`;
}

function buildPermissionsDetailsHtml(row) {
  const keys = sortedPermissionEditorKeys(row).filter((k) => k.startsWith('view_') || k.startsWith('can_') || (k === 'manage_all_posters' || k === 'manage_activity_archive'));
  const groups = [
    { label: 'לוח בקרה', keys: ['view_admin'] },
    { label: 'פעילויות', keys: activityKeys },
    { label: 'קטלוג', keys: ['view_catalog'] },
    { label: 'הזמנות', keys: ['view_orders'] },
    { label: 'ארכיון', keys: ['view_archive'] },
    { label: 'הצעות מחיר', keys: ['view_proposals'] },
    { label: 'אנשי קשר', keys: ['view_contacts'] },
    { label: 'אישורים', keys: ['view_approvals'] },
    { label: 'הרשאות', keys: ['view_permissions'] },
    { label: 'ניהול איסראא', keys: ['view_israa_management', 'manage_all_posters'] },
    { label: 'ניהול משתמשים', keys: ['view_user_management'] },
    { label: 'נתונים אישיים', keys: ['view_profile'] }
  ];

  const known = new Set(groups.flatMap((g) => g.keys));
  const extraKeys = keys.filter((k) => !known.has(k));
  if (extraKeys.length) groups.push({ label: 'הרשאות נוספות', keys: extraKeys });

  const sections = groups
    .map((group) => {
      const rows = group.keys
        .filter((k) => keys.includes(k))
        .map((k) => {
          const active = activityGrant(row,k) ?? (String(row[k] || '').toLowerCase() === 'yes');
          return `<div class="ds-perm-detail-item">
            <span>${escapeHtml(hebrewPermissionField(k))}</span>
            ${dsStatusChip(active ? 'מאופשר' : 'חסום', active ? 'success' : 'neutral')}
          </div>`;
        })
        .join('');
      if (!rows) return '';
      return `<section class="ds-perm-detail-section">
        <h4 class="ds-perm-detail-title">${group.label}</h4>
        <div class="ds-perm-detail-grid">${rows}</div>
      </section>`;
    })
    .filter(Boolean)
    .join('');

  return `<div class="ds-perm-details" dir="rtl">${sections || '<p class="ds-muted">לא נמצאו הרשאות להצגה.</p>'}</div>`;
}

export const permissionsScreen = {
  load: ({ api }) => api.permissions(),
  render(data, { state }) {
    const canEdit = state?.user?.display_role === 'admin';
    const isAdmin = state?.user?.display_role === 'admin';
    const safeRows = Array.isArray(data?.rows) ? data.rows : [];
    const adminCount = safeRows.filter((r) => permRowRoleCode(r) === 'admin').length;

    const rowPairs = safeRows.map((row) => renderUserRow(row, canEdit, isAdmin, state?.user?.user_id, adminCount)).join('');

    const tableHtml =
      safeRows.length === 0
        ? dsEmptyState('לא נמצאו שורות הרשאה')
        : `<div class="ds-table-wrap ds-perm-table-wrap" dir="rtl"><table class="ds-table ds-perm-table">
            <thead><tr><th>שם</th><th>שם משתמש</th><th>קוד עובד</th><th>תפקיד</th><th>סטטוס</th><th style="text-align:start;">פעולות</th></tr></thead>
            <tbody>${rowPairs}</tbody>
          </table></div>`;

    const addUserBtn = isAdmin
      ? `<div style="margin:8px 0 12px;display:flex;justify-content:flex-end;">
           <button type="button" class="ds-btn ds-btn--primary" data-open-add-user>+ הוסף משתמש</button>
         </div>`
      : '';

    return dsScreenStack(`
      <section class="ds-perm-screen">
        ${dsPageHeader('משתמשים והרשאות', '')}
        ${addUserBtn}
        ${tableHtml}
      </section>
    `);
  },
  bind({ root, data, api, ui, state, rerender, clearScreenDataCache }) {
    const safeRows = Array.isArray(data?.rows) ? data.rows : [];
    const isAdmin = String(state?.user?.display_role || state?.user?.role || '').trim() === 'admin';

    root.querySelectorAll('[data-deactivate-user]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const userId = btn.dataset.userId;
        const row = safeRows.find((r) => String(r.user_id) === String(userId));
        const name = row?.full_name || userId;
        showConfirmModal(ui, {
          title: 'השבתת משתמש/ת',
          message: `האם להשבית את המשתמש/ת "${name}"?\nהמשתמש/ת לא יוכל/תוכל להתחבר למערכת לאחר מכן.`,
          confirmLabel: 'השבת',
          confirmClass: 'ds-btn--danger',
          onConfirm: async () => {
            btn.classList.add('is-loading');
            btn.disabled = true;
            try {
              await api.deactivateUser(userId);
              clearScreenDataCache?.();
              if (typeof rerender === 'function') await rerender();
              showToast(`המשתמש/ת "${name}" הושבת/ה בהצלחה`, 'success');
            } catch (error) {
              showToast(translateApiErrorForUser(error?.message), 'error');
              btn.classList.remove('is-loading');
              btn.disabled = false;
            }
          }
        });
      });
    });

    root.querySelectorAll('[data-reactivate-user]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const userId = btn.dataset.userId;
        const row = safeRows.find((r) => String(r.user_id) === String(userId));
        const name = row?.full_name || userId;
        showConfirmModal(ui, {
          title: 'הפעלה מחדש של משתמש/ת',
          message: `האם להפעיל מחדש את המשתמש/ת "${name}"?`,
          confirmLabel: 'הפעל',
          confirmClass: 'ds-btn--success',
          onConfirm: async () => {
            btn.classList.add('is-loading');
            btn.disabled = true;
            try {
              await api.reactivateUser(userId);
              clearScreenDataCache?.();
              if (typeof rerender === 'function') await rerender();
              showToast(`המשתמש/ת "${name}" הופעל/ה מחדש בהצלחה`, 'success');
            } catch (error) {
              showToast(translateApiErrorForUser(error?.message), 'error');
              btn.classList.remove('is-loading');
              btn.disabled = false;
            }
          }
        });
      });
    });

    root.querySelectorAll('[data-delete-user]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const userId = btn.dataset.userId;
        const row = safeRows.find((r) => String(r.user_id) === String(userId));
        const name = row?.full_name || userId;
        const isTargetAdmin = permRowRoleCode(row) === 'admin';
        const adminWarning = isTargetAdmin ? '\n\n⚠️ שים לב: משתמש/ת זה/זו הוא/היא מנהל/ת המערכת!' : '';
        showConfirmModal(ui, {
          title: 'מחיקת משתמש/ת',
          message: `פעולה זו תמחק לצמיתות את המשתמש/ת "${name}" מגיליון ההרשאות.\nלא ניתן לבטל פעולה זו. להמשיך?${adminWarning}`,
          confirmLabel: 'מחק',
          confirmClass: 'ds-btn--danger',
          onConfirm: async () => {
            btn.classList.add('is-loading');
            btn.disabled = true;
            try {
              await api.deleteUser(userId);
              clearScreenDataCache?.();
              if (typeof rerender === 'function') await rerender();
            } catch (error) {
              showToast(translateApiErrorForUser(error?.message), 'error');
              btn.classList.remove('is-loading');
              btn.disabled = false;
            }
          }
        });
      });
    });

    function openEditModal(row) {
      if (!row || !ui) return;
      const userId = String(row.user_id);
      const isActive = String(row.active || '').toLowerCase() === 'yes';
      const contentHtml = buildEditDrawerHtml(row, {
        showEntryCodeReset: isAdmin && isActive
      });
      ui.openModal({
        title: `עריכת הרשאות — ${row.full_name || userId}`,
        content: contentHtml,
        onClose: () => {}
      });
      /* Bind save inside modal after it opens */
      requestAnimationFrame(() => {
        const modalContent = document.querySelector('.ds-modal__content');
        if (!modalContent) return;
        const statusEl = modalContent.querySelector('.ds-perm-save-status');
        const saveBtn = modalContent.querySelector('[data-save-permission]');
        if (!saveBtn) return;

        saveBtn.addEventListener('click', async () => {
          const role = modalContent.querySelector(`[data-role-select][data-user-id="${userId}"]`)?.value;
          const active = modalContent.querySelector(`[data-active-toggle][data-user-id="${userId}"]`)?.checked
            ? 'yes'
            : 'no';

          const payload = { user_id: userId, role, active };
          modalContent.querySelectorAll('[data-perm-field]').forEach((el) => {
            const field = el.getAttribute('data-perm-field');
            if (!field) return;
            if (el.type === 'checkbox') payload[field] = el.checked ? 'yes' : 'no';
            else payload[field] = String(el.value || '').trim();
          });

          saveBtn.classList.add('is-loading');
          if (statusEl) statusEl.textContent = '';
          try {
            await api.savePermission(payload);
            if (statusEl) statusEl.textContent = 'נשמר בהצלחה';
            clearScreenDataCache?.();
            if (typeof rerender === 'function') await rerender();
          } catch (error) {
            if (statusEl) statusEl.textContent = translateApiErrorForUser(error?.message);
          } finally {
            saveBtn.classList.remove('is-loading');
          }
        });

        const codeInput = modalContent.querySelector('[data-admin-entry-code]');
        const toggleVisibilityBtn = modalContent.querySelector('[data-toggle-entry-code-visibility]');
        const resetBtn = modalContent.querySelector('[data-admin-reset-entry-code]');
        const resetStatusEl = modalContent.querySelector('[data-admin-reset-status]');

        toggleVisibilityBtn?.addEventListener('click', () => {
          if (!codeInput) return;
          const showing = codeInput.type === 'text';
          codeInput.type = showing ? 'password' : 'text';
          toggleVisibilityBtn.setAttribute(
            'aria-label',
            showing ? 'הצגת או הסתרת קוד הכניסה' : 'הסתרת קוד הכניסה'
          );
        });

        resetBtn?.addEventListener('click', () => {
          const newCode = trimEntryCode(codeInput?.value);
          if (!isValidNewEntryCode(newCode)) {
            if (resetStatusEl) resetStatusEl.textContent = describeNewEntryCodeRule();
            return;
          }
          showConfirmModal(ui, {
            title: 'איפוס קוד כניסה',
            message: 'האם לאפס את קוד הכניסה של המשתמש? לאחר האיפוס, קוד הכניסה הקודם לא יהיה תקף.',
            confirmLabel: 'איפוס קוד כניסה',
            confirmClass: 'ds-btn--danger',
            onConfirm: async () => {
              resetBtn.classList.add('is-loading');
              resetBtn.disabled = true;
              if (resetStatusEl) resetStatusEl.textContent = '';
              try {
                const { data, error } = await supabase.functions.invoke('management-password-reset', {
                  body: {
                    action: 'admin_reset',
                    target_user_id: userId,
                    new_entry_code: newCode
                  }
                });
                if (error || !data?.ok) {
                  const code = String(data?.error || error?.message || 'update_failed');
                  if (resetStatusEl) {
                    resetStatusEl.textContent = translateApiErrorForUser(
                      code === 'invalid_new_entry_code' ? 'invalid_new_entry_code' : code
                    );
                  }
                  return;
                }
                if (codeInput) codeInput.value = '';
                if (resetStatusEl) resetStatusEl.textContent = 'קוד הכניסה עודכן בהצלחה';
                showToast('קוד הכניסה עודכן בהצלחה', 'success');
              } catch (error) {
                if (resetStatusEl) resetStatusEl.textContent = translateApiErrorForUser(error?.message);
              } finally {
                resetBtn.classList.remove('is-loading');
                resetBtn.disabled = false;
              }
            }
          });
        });
      });
    }

    root.querySelectorAll('[data-view-perm]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const userId = btn.dataset.userId;
        const row = safeRows.find((r) => String(r.user_id) === String(userId));
        if (!row || !ui) return;
        ui.openDrawer({
          title: `הרשאות משתמש — ${row.full_name || userId}` ,
          content: buildPermissionsDetailsHtml(row)
        });
      });
    });

    root.querySelectorAll('[data-edit-perm]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const userId = btn.dataset.userId;
        const row = safeRows.find((r) => String(r.user_id) === String(userId));
        openEditModal(row);
      });
    });

    root.querySelectorAll('[data-open-add-user]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!ui) return;
        const roleDefaults = data?.roleDefaults || null;
        const contentHtml = buildAddUserDrawerHtml(roleDefaults);
        ui.openModal({
          title: 'הוספת משתמש חדש',
          content: contentHtml,
          onClose: () => {}
        });
        requestAnimationFrame(() => {
          const modalContent = document.querySelector('.ds-modal__content');
          if (!modalContent) return;
          const statusEl = modalContent.querySelector('.ds-perm-save-status');
          const submitBtn = modalContent.querySelector('[data-add-user-submit]');
          const roleSelect = modalContent.querySelector('#new-display-role');
          const rolePreview = modalContent.querySelector('[data-role-preview]');
          if (roleSelect && rolePreview) {
            roleSelect.addEventListener('change', () => {
              rolePreview.innerHTML = buildRolePreviewHtml(roleSelect.value, roleDefaults);
            });
          }
          if (!submitBtn) return;
          submitBtn.addEventListener('click', async () => {
            const userId = String(modalContent.querySelector('#new-user-id')?.value || '').trim();
            const fullName = String(modalContent.querySelector('#new-full-name')?.value || '').trim();
            const entryCode = String(modalContent.querySelector('#new-entry-code')?.value || '').trim();
            const role = String(roleSelect?.value || 'instructor').trim();
            if (!userId) {
              if (statusEl) statusEl.textContent = 'יש להזין מזהה משתמש';
              return;
            }
            if (entryCode && !/^\d{4,6}$/.test(entryCode)) {
              if (statusEl) statusEl.textContent = 'קוד כניסה חדש חייב להכיל 4 עד 6 ספרות בלבד (מותר להתחיל ב-0).';
              return;
            }
            submitBtn.classList.add('is-loading');
            submitBtn.disabled = true;
            if (statusEl) statusEl.textContent = '';
            try {
              // Never persist plaintext entry codes. Auth is the only secret store;
              // initial קוד כניסה is set via recovery / onboarding access provisioning.
              await api.addUser({ user_id: userId, full_name: fullName, entry_code: '', role });
              if (statusEl) {
                statusEl.textContent = entryCode
                  ? 'המשתמש נוסף. קוד הכניסה לא נשמר בטקסט גלוי — יש להגדיר אותו דרך שחזור מאובטח או פתיחת גישה.'
                  : 'המשתמש נוסף בהצלחה';
              }
              submitBtn.disabled = false;
              submitBtn.classList.remove('is-loading');
              clearScreenDataCache?.();
              if (typeof rerender === 'function') await rerender();
              showToast(`המשתמש "${fullName || userId}" נוסף בהצלחה`, 'success');
            } catch (error) {
              if (statusEl) statusEl.textContent = translateApiErrorForUser(error?.message);
              submitBtn.classList.remove('is-loading');
              submitBtn.disabled = false;
            }
          });
        });
      });
    });
  }
};
