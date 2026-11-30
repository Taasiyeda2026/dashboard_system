/** Shared commission certificate versioning + history helpers (Yael / Israa). */

const MONTH_CODES = Object.freeze([
  '', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
  'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'
]);

export function commissionMarketerCode(kind) {
  return String(kind || '').trim().toLowerCase() === 'israa' ? 'ESRAA' : 'YAEL';
}

export function commissionMonthCode(month) {
  const m = Number(month);
  return MONTH_CODES[m] || '';
}

export function buildCommissionPdfFileName({ kind, year, month, version }) {
  const marketer = commissionMarketerCode(kind);
  const code = commissionMonthCode(month);
  const y = Number(year);
  const v = Math.max(1, Number(version) || 1);
  if (!code || !Number.isFinite(y)) throw new Error('commission_filename_period_invalid');
  return `${marketer}-${code}${y}-${v}.pdf`;
}

export function formatCommissionGeneratedAt(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat('he-IL', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}

export function commissionDocumentStatusLabel(doc) {
  const status = String(doc?.status || '').trim();
  const signed = Boolean(doc?.signature_meta?.signed_at && doc?.signature_meta?.signature?.image);
  const sp = String(doc?.sharepoint_status || '').trim();
  if (sp === 'failed') return 'שמירה נכשלה';
  if (sp === 'pending') return 'ממתין לשמירה';
  if (status === 'pending_signature') return 'ממתין לחתימה';
  if (status === 'returned_for_changes') return 'הוחזר לתיקון';
  if (status === 'final' && signed) return 'חתום';
  if (status === 'final') return 'סופי';
  if (status === 'superseded') return 'בארכיון';
  if (status === 'draft') return 'הופק';
  return status || '—';
}

/**
 * Main history table: one official final (if any) plus current working docs.
 * Failed / superseded / archived attempts stay in DB but are hidden here.
 */
export function commissionHistoryDocs(docs = []) {
  const all = (Array.isArray(docs) ? docs : []).slice();
  const visible = all.filter((doc) => {
    const status = String(doc?.status || '').trim();
    if (status === 'superseded') return false;
    const sp = String(doc?.sharepoint_status || '').trim();
    if (status === 'draft' && sp === 'failed') return false;
    return true;
  });
  return visible.sort((a, b) => {
    const va = Number(b?.version || 0) - Number(a?.version || 0);
    if (va !== 0) return va;
    return String(b?.generated_at || b?.updated_at || '').localeCompare(String(a?.generated_at || a?.updated_at || ''));
  });
}

export function moneyCell(value) {
  const n = Number(value || 0);
  return `${n.toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₪`;
}

/**
 * Compact history table for the selected collection month.
 * @param {object} opts
 * @param {'yael'|'israa'} opts.prefix
 * @param {Array} opts.docs
 * @param {boolean} opts.canSign
 * @param {string} [opts.activeId]
 */
export function commissionHistoryHtml({
  prefix,
  docs,
  canSign = false,
  activeId = ''
}) {
  const list = commissionHistoryDocs(docs);
  if (!list.length) {
    return `<div class="ds-commission-history" data-${prefix}-commission-history>
      <div class="ds-commission-history__title">אישורי ביצוע לחודש זה</div>
      <div class="ds-commission-history__empty">אין הפקות לחודש שנבחר.</div>
    </div>`;
  }

  const rows = list.map((doc) => {
    const id = String(doc?.id || '');
    const fileName = String(doc?.final_pdf_file_name || '').trim() || `v${doc?.version || '?'}`;
    const active = id && id === String(activeId || '');
    const signed = Boolean(doc?.signature_meta?.signed_at && doc?.signature_meta?.signature?.image);
    const hasSp = Boolean(doc?.sharepoint_web_url && doc?.sharepoint_status === 'stored');
    const status = String(doc?.status || '');
    const pending = status === 'pending_signature';
    const editable = (status === 'draft' || status === 'returned_for_changes') && !signed;
    const superseded = status === 'superseded';
    const signedStored = signed && hasSp && status === 'final';
    const canInternalView = !signedStored && (
      status === 'draft'
      || status === 'pending_signature'
      || status === 'returned_for_changes'
    );
    const actions = [];
    // Signed SharePoint finals: PDF only (no internal preview / regenerate).
    if (canInternalView) {
      actions.push(`<button type="button" class="ds-btn ds-btn--xs ds-btn--ghost" data-${prefix}-history-open="${escapeAttr(id)}">צפייה</button>`);
    }
    if (hasSp) {
      actions.push(`<button type="button" class="ds-btn ds-btn--xs ds-btn--ghost" data-${prefix}-history-pdf="${escapeAttr(id)}" data-commission-sharepoint-url="${escapeAttr(doc.sharepoint_web_url)}">PDF</button>`);
    }
    if (!superseded && !canSign && editable) {
      actions.push(`<button type="button" class="ds-btn ds-btn--xs ds-btn--primary" data-${prefix}-history-transfer="${escapeAttr(id)}">העברה לחתימה</button>`);
    }
    if (!superseded && canSign && (editable || pending)) {
      actions.push(`<button type="button" class="ds-btn ds-btn--xs ds-btn--primary" data-${prefix}-history-sign="${escapeAttr(id)}">אישור וחתימה</button>`);
    }
    return `<tr class="${active ? 'is-active' : ''}" data-${prefix}-history-row="${escapeAttr(id)}">
      <td>${escapeHtml(fileName)}</td>
      <td>${escapeHtml(formatCommissionGeneratedAt(doc?.generated_at || doc?.created_at))}</td>
      <td>${escapeHtml(moneyCell(doc?.total_collections))}</td>
      <td>${escapeHtml(moneyCell(doc?.commission_amount))}</td>
      <td>${escapeHtml(commissionDocumentStatusLabel(doc))}</td>
      <td class="ds-commission-history__actions">${actions.join(' ')}</td>
    </tr>`;
  }).join('');

  return `<div class="ds-commission-history" data-${prefix}-commission-history>
    <div class="ds-commission-history__title">אישורי ביצוע לחודש זה</div>
    <div class="ds-commission-history__table-wrap">
      <table class="ds-commission-history__table">
        <thead>
          <tr>
            <th>שם המסמך</th>
            <th>מועד הפקה</th>
            <th>סכום גבייה</th>
            <th>סכום עמלה</th>
            <th>סטטוס</th>
            <th>פעולות</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </div>`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/'/g, '&#39;');
}

export const COMMISSION_HISTORY_STYLES = `
.ds-commission-history {
  margin: 10px 0 14px;
  padding: 10px 12px;
  border: 1px solid var(--ds-border, #d7e0e7);
  border-radius: 10px;
  background: #fff;
}
.ds-commission-history__title {
  font-size: 0.85rem;
  font-weight: 700;
  color: #0d364b;
  margin: 0 0 8px;
}
.ds-commission-history__empty {
  font-size: 0.8rem;
  color: #64748b;
}
.ds-commission-history__table-wrap {
  overflow-x: auto;
}
.ds-commission-history__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.78rem;
}
.ds-commission-history__table th,
.ds-commission-history__table td {
  padding: 6px 8px;
  border-bottom: 1px solid #e8eef2;
  text-align: right;
  white-space: nowrap;
}
.ds-commission-history__table tr.is-active td {
  background: #eef7fb;
}
.ds-commission-history__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.ds-btn--xs {
  padding: 2px 8px;
  font-size: 0.72rem;
  line-height: 1.4;
}
`;
