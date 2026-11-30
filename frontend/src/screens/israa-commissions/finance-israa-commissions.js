import { YAEL_COMMISSION_LOGO_DATA_URL } from '../yael-commissions/logo-data-url.js';
import { ISRAA_COMMISSION_STYLES } from './israa-commissions-styles.js';
import {
  COMMISSION_PLUS_ICON,
  buildCommissionCertificateHtml,
  printCommissionCertificate
} from '../shared/commission-certificate-print.js';
import {
  COMMISSION_SIGNATURE_IMAGE,
  applySignatureImageToDocument,
  buildSignedCertificateArtifacts,
  canSignCommissionDocuments,
  commissionFolderLinkHtml,
  commissionStatusHint,
  commissionToolbarActionsHtml,
  commissionWorkflowFromDoc,
  createCommissionMailDraft,
  extractCommissionPreviewBody,
  openCommissionSignatureOverlay,
  pickActiveCommissionDocument,
  setCommissionDocumentLocked,
  shouldShowCommissionSignatureOnDocument
} from '../shared/commission-sign-send.js';
import {
  COMMISSION_HISTORY_STYLES,
  commissionHistoryHtml
} from '../shared/commission-versioning.js';
import {
  buildUnsignedCertificateHtml,
  finalizeCommissionGeneration,
  formatCommissionGenerateError
} from '../shared/commission-generate-pipeline.js';
import { buildIsraaCertificatePayload } from '../shared/commission-certificate-pdf-payload.js';
import {
  israaLiveGap
} from '../shared/commission-receipt-sync.js';

import {
  ISRAA_COMMISSION_RATE,
  buildIsraaCollectionFromReceipts,
  calculateIsraaCommissionTotals,
  collectionsTotalFromRows,
  formatMoney,
  formatMoneyInput,
  parseMoney,
  roundMoney
} from './israa-commissions-logic.js';
import {
  buildYaelMonthOptions,
  defaultYaelMonthKey,
  escapeHtmlText,
  formatDisplayDate,
  israelDateParts,
  monthDateRange,
  parseMonthKey
} from '../yael-commissions/yael-commissions-logic.js';

function commissionHasPdf(doc) {
  return Boolean(
    (doc?.sharepoint_web_url && doc?.sharepoint_status === 'stored')
    || doc?.final_pdf_path
  );
}

function emptyDraftState(now = new Date()) {
  const today = israelDateParts(now).ymd;
  return {
    monthKey: defaultYaelMonthKey(now),
    documentDate: today,
    rows: [],
    autoRows: [],
    reviewItems: [],
    sourceLines: [],
    dirty: false,
    loading: false,
    loadError: '',
    message: '',
    history: [],
    activeDocument: null,
    loadedFromHistory: false,
    lastLoadedFingerprint: '',
    loadedMonthKey: '',
    documentReady: false,
    focusNewClientRow: false,
    canSign: false,
    workflow: 'editable'
  };
}

function resetIsraaDocumentState(israaState) {
  israaState.documentReady = false;
  israaState.activeDocument = null;
  israaState.rows = [];
  israaState.autoRows = [];
  israaState.reviewItems = [];
  israaState.sourceLines = [];
  israaState.dirty = false;
  israaState.loadedFromHistory = false;
  israaState.workflow = 'editable';
  israaState.lastLoadedFingerprint = `entry:${israaState.monthKey}`;
  return israaState;
}

export function createIsraaCommissionsState(now = new Date()) {
  return emptyDraftState(now);
}

function activityDomainMap(activities = []) {
  const map = new Map();
  for (const activity of activities) {
    const rowId = String(activity?.row_id || '').trim();
    if (rowId) map.set(rowId, activity.activity_domain);
  }
  return map;
}

function fingerprintRows(rows = []) {
  return JSON.stringify(rows.map((row) => ({
    payerKey: row.payerKey || '',
    clientName: row.clientName || '',
    amount: roundMoney(row.amount)
  })));
}

export function applyIsraaContextToState(israaState, context, { preserveManual = false } = {}) {
  const built = buildIsraaCollectionFromReceipts({
    receipts: context?.receipts || [],
    allocations: context?.allocations || [],
    activities: context?.activities || [],
    accounts: context?.accounts || [],
    activityDomainByRowId: activityDomainMap(context?.activities || []),
    monthKey: israaState.monthKey
  });
  const autoRows = (built.rows || []).map((row) => ({
    payerKey: row.payerKey,
    clientName: row.payerName || row.clientName || '',
    amount: roundMoney(row.amount),
    source: true,
    accountId: row.accountId || null,
    accountNumber: row.accountNumber || '',
    details: row.details || []
  }));
  if (preserveManual && israaState.dirty) {
    israaState.autoRows = autoRows;
    israaState.reviewItems = built.reviewItems || [];
    israaState.sourceLines = built.sourceLines || [];
    israaState.documentReady = true;
    israaState.message = 'נטענו נתונים חדשים מהמערכת. השינויים הידניים נשמרו — בדקו לפני העברה לחתימה.';
    return israaState;
  }
  israaState.rows = autoRows.length
    ? autoRows
    : [{ payerKey: '', clientName: '', amount: 0, source: true, details: [] }];
  israaState.autoRows = autoRows;
  israaState.reviewItems = built.reviewItems || [];
  israaState.sourceLines = built.sourceLines || [];
  israaState.dirty = false;
  israaState.loadedFromHistory = false;
  israaState.workflow = 'editable';
  israaState.activeDocument = null;
  israaState.documentReady = true;
  israaState.lastLoadedFingerprint = fingerprintRows(israaState.rows);
  israaState.loadError = '';
  israaState.message = autoRows.length
    ? ''
    : 'לא נמצאו תקבולים מזכים לחודש זה.';
  return israaState;
}

function readTableRows(root) {
  const rows = [];
  root.querySelectorAll('#israaCollectionsTable tbody tr').forEach((tr) => {
    rows.push({
      payerKey: tr.dataset.payerKey || '',
      clientName: tr.querySelector('[data-israa-client]')?.value || '',
      amount: parseMoney(tr.querySelector('[data-israa-amount]')?.value),
      source: tr.dataset.source === '1',
      details: []
    });
  });
  return rows.length ? rows : [{ payerKey: '', clientName: '', amount: 0, source: false, details: [] }];
}

function syncStateFromDom(root, israaState) {
  if (!root || !israaState) return israaState;
  const monthSelector = root.querySelector('#israaMonthSelector');
  if (monthSelector?.value) israaState.monthKey = monthSelector.value;
  const documentDate = root.querySelector('#israaManualDate');
  if (documentDate) israaState.documentDate = documentDate.value || israaState.documentDate;
  israaState.rows = readTableRows(root);
  return israaState;
}

function formatNumberInput(input) {
  let raw = String(input.value).replace(/,/g, '').trim();
  if (raw === '') { input.value = ''; return; }
  raw = raw.replace(/[^\d.\-]/g, '');
  if (raw === '' || Number.isNaN(Number(raw))) { input.value = ''; return; }
  let [intPart, decPart] = raw.split('.');
  if (decPart !== undefined) decPart = decPart.slice(0, 2);
  const formattedInt = Number(intPart || 0).toLocaleString('he-IL');
  input.value = decPart !== undefined ? `${formattedInt}.${decPart}` : formattedInt;
}

function updateTotalsDom(root, israaState) {
  const totals = calculateIsraaCommissionTotals({
    collectionsTotal: collectionsTotalFromRows(israaState.rows)
  });
  const setText = (id, value) => {
    const el = root.querySelector(`#${id}`);
    if (el) el.textContent = value;
  };
  setText('israaTotalCollections', formatMoney(totals.totalCollections));
  setText('israaCommission', formatMoney(totals.commission));
  return totals;
}

function rowHtml(row = {}) {
  return `<tr data-payer-key="${escapeHtmlText(row.payerKey || '')}" data-source="${row.source ? '1' : '0'}">
    <td class="commission-actions-col">
      <div class="israa-row-actions">
        <button class="israa-icon-btn minus-btn" type="button" data-israa-remove-row aria-label="הסר שורה" title="הסר שורה">−</button>
      </div>
    </td>
    <td class="commission-col-client"><input type="text" data-israa-client value="${escapeHtmlText(row.clientName || '')}"></td>
    <td class="commission-col-amount"><input type="text" data-israa-amount value="${escapeHtmlText(formatMoneyInput(row.amount || 0))}"></td>
  </tr>`;
}

export function israaCommissionsViewHtml(backBarHtml, israaState = createIsraaCommissionsState(), { user } = {}) {
  const monthOptions = buildYaelMonthOptions();
  const range = monthDateRange(israaState.monthKey);
  const showDocument = !!israaState.documentReady;
  const rows = showDocument && Array.isArray(israaState.rows) && israaState.rows.length
    ? israaState.rows
    : [{ payerKey: '', clientName: '', amount: 0 }];
  const totals = calculateIsraaCommissionTotals({
    collectionsTotal: collectionsTotalFromRows(showDocument ? rows : [])
  });
  const canSign = canSignCommissionDocuments(user);
  const workflow = israaState.workflow || commissionWorkflowFromDoc(israaState.activeDocument);
  const hasPdf = commissionHasPdf(israaState.activeDocument);
  const locked = workflow === 'pending_signature' || workflow === 'signed';
  const statusText = commissionStatusHint(workflow, {
    canSign,
    loadError: israaState.loadError,
    loading: israaState.loading
  }) || israaState.message || (showDocument ? '' : 'בחרו חודש גבייה והפיקו אישור ביצוע.');

  return `${backBarHtml('עמלות איסראא')}
  <style>${ISRAA_COMMISSION_STYLES}${COMMISSION_HISTORY_STYLES}</style>
  <div class="israa-commissions-root" dir="rtl" data-israa-commissions-root data-commission-workflow="${escapeHtmlText(workflow)}" data-commission-document-ready="${showDocument ? '1' : '0'}">
    <div class="ds-commission-toolbar ds-fin-att-toolbar israa-no-print" role="toolbar" aria-label="פעולות עמלות איסראא">
      <label class="ds-fin-att-field">חודש גבייה
        <select id="israaMonthSelector" class="ds-input" aria-label="חודש גבייה">
          ${monthOptions.map((option) => `
            <option value="${escapeHtmlText(option.key)}" ${option.key === israaState.monthKey ? 'selected' : ''}>
              ${escapeHtmlText(option.label)}
            </option>`).join('')}
        </select>
      </label>
      <button type="button" class="ds-btn ds-btn--primary ds-commission-generate-btn" data-israa-generate-certificate ${israaState.loading ? 'disabled' : ''}>הפקת אישור ביצוע</button>
      ${showDocument ? commissionToolbarActionsHtml({ prefix: 'israa', workflow, canSign, hasPdf, locked }) : commissionFolderLinkHtml()}
      <span class="israa-status ${israaState.loadError ? 'is-error' : ''}" data-israa-status>${escapeHtmlText(statusText)}</span>
    </div>
    ${commissionHistoryHtml({
      prefix: 'israa',
      docs: israaState.history || [],
      canSign,
      activeId: israaState.activeDocument?.id || ''
    })}
    ${showDocument ? `<div class="israa-workspace-doc">
      <div class="israa-document-container" data-israa-document>
        <div class="israa-content">
          <div class="israa-header-logo">
            <div class="israa-header-text">
              <p>תעשיידע - תעשייה למען חינוך מתקדם</p>
              <p>ע"ר 580210094</p>
            </div>
            <img src="${YAEL_COMMISSION_LOGO_DATA_URL}" alt="לוגו תעשיידע">
          </div>
          <div class="israa-manual-date">
            <input type="date" id="israaManualDate" value="${escapeHtmlText(israaState.documentDate || '')}">
          </div>
          <h1 class="israa-title">איסראא – אישור ביצוע</h1>
          <div class="israa-date-range">
            <span id="israaDateDisplay" class="israa-date-range__ltr" dir="ltr">${escapeHtmlText(range ? `${formatDisplayDate(range.start)} – ${formatDisplayDate(range.end)}` : '')}</span>
          </div>
          <div class="ds-commission-table-tools israa-no-print">
            <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-israa-add-row>${COMMISSION_PLUS_ICON}<span>הוספת שורה</span></button>
          </div>
          <table id="israaCollectionsTable">
            <thead>
              <tr>
                <th class="commission-actions-col" scope="col" aria-label="פעולות"></th>
                <th class="commission-col-client" scope="col">שם לקוח</th>
                <th class="commission-col-amount" scope="col">סכום גבייה (₪)</th>
              </tr>
            </thead>
            <tbody>${rows.map((row) => rowHtml(row)).join('')}</tbody>
          </table>
          <div class="israa-summary-box">
            <table>
              <tr><td>סה"כ גבייה:</td><td id="israaTotalCollections">${escapeHtmlText(formatMoney(totals.totalCollections))}</td></tr>
              <tr class="total-row"><td>סה"כ עמלת גבייה (10%):</td><td id="israaCommission">${escapeHtmlText(formatMoney(totals.commission))}</td></tr>
            </table>
          </div>
        </div>
        <div class="israa-signature-block">
          <div class="israa-signature-line"></div>
          <div class="israa-signature-label">עידן נחום, סמנכ"ל כספים</div>
        </div>
      </div>
    </div>` : ''}
  </div>`;
}

function buildSavePayload(israaState, status, { documentHtmlSnapshot = '' } = {}) {
  const parsed = parseMonthKey(israaState.monthKey);
  const totals = calculateIsraaCommissionTotals({
    collectionsTotal: collectionsTotalFromRows(israaState.rows)
  });
  return {
    id: israaState.activeDocument?.id || undefined,
    periodMonth: `${parsed.year}-${String(parsed.month).padStart(2, '0')}-01`,
    documentDate: israaState.documentDate,
    status,
    documentHtmlSnapshot: documentHtmlSnapshot || undefined,
    snapshot: {
      monthKey: israaState.monthKey,
      reviewItems: israaState.reviewItems || [],
      sourceLines: israaState.sourceLines || []
    },
    collectionRows: (israaState.rows || []).map((row) => ({
      payerKey: row.payerKey || null,
      clientName: row.clientName || '',
      amount: roundMoney(row.amount),
      source: !!row.source
    })),
    manualAdjustments: (israaState.rows || [])
      .filter((row) => !row.source)
      .map((row) => ({
        payerKey: row.payerKey || null,
        clientName: row.clientName || '',
        amount: roundMoney(row.amount),
        kind: 'manual'
      })),
    sourceReceiptIds: [...new Set((israaState.sourceLines || []).map((line) => line.receiptId).filter(Boolean))],
    sourceAllocationIds: [...new Set((israaState.sourceLines || []).map((line) => line.allocationId).filter(Boolean))],
    totalCollections: totals.totalCollections,
    commissionRate: ISRAA_COMMISSION_RATE,
    commissionAmount: totals.commission
  };
}

function applySavedDocument(israaState, doc) {
  if (!doc) return israaState;
  israaState.activeDocument = doc;
  israaState.monthKey = `${doc.period_year}-${String(doc.period_month).padStart(2, '0')}`;
  israaState.documentDate = doc.document_date || israaState.documentDate;
  const rows = Array.isArray(doc.collection_rows) ? doc.collection_rows : [];
  israaState.rows = rows.length
    ? rows.map((row) => ({
      payerKey: row.payerKey || '',
      clientName: row.clientName || '',
      amount: roundMoney(row.amount),
      source: !!row.source,
      details: []
    }))
    : [{ payerKey: '', clientName: '', amount: 0, source: false, details: [] }];
  const snapshot = doc.snapshot && typeof doc.snapshot === 'object' ? doc.snapshot : {};
  israaState.reviewItems = Array.isArray(snapshot.reviewItems) ? snapshot.reviewItems : [];
  israaState.sourceLines = Array.isArray(snapshot.sourceLines) ? snapshot.sourceLines : [];
  israaState.loadedFromHistory = doc.status !== 'draft';
  israaState.workflow = commissionWorkflowFromDoc(doc);
  israaState.documentReady = true;
  israaState.dirty = false;
  israaState.message = '';
  israaState.lastLoadedFingerprint = fingerprintRows(israaState.rows);
  return israaState;
}

async function loadIsraaMonth(api, israaState, { forceConfirm = false } = {}) {
  if (israaState.dirty && forceConfirm !== true) {
    const ok = window.confirm('יש שינויים שלא נשמרו. להחליף חודש ולדרוס את השינויים?');
    if (!ok) return false;
  }
  israaState.loading = true;
  israaState.loadError = '';
  try {
    const parsed = parseMonthKey(israaState.monthKey);
    const monthDate = `${parsed.year}-${String(parsed.month).padStart(2, '0')}-01`;
    let monthDocs = [];
    if (typeof api.financeIsraaCommissionDocuments === 'function') {
      monthDocs = await api.financeIsraaCommissionDocuments(monthDate);
      israaState.history = monthDocs;
    }
    const active = pickActiveCommissionDocument(monthDocs);
    if (active) {
      // Always restore the stored snapshot — never mutate a past generation with live receipts.
      applySavedDocument(israaState, active);
      israaState.loadedMonthKey = israaState.monthKey;
      if (active.status === 'pending_signature' || active.status === 'final') {
        try {
          if (typeof api.financeIsraaCommissionContext === 'function') {
            const context = await api.financeIsraaCommissionContext(monthDate);
            const gap = israaLiveGap(active, context, israaState.monthKey);
            if (gap) {
              israaState.message = `יש תקבולים מזכים חדשים (${gap.liveTotal.toLocaleString('he-IL')} ₪ חי vs ${gap.lockedTotal.toLocaleString('he-IL')} ₪ במסמך). המסמך הנעול לא שונה אוטומטית.`;
            }
          }
        } catch {
          /* gap check is best-effort */
        }
      } else {
        israaState.message = '';
      }
      return true;
    }
    resetIsraaDocumentState(israaState);
    israaState.loadedMonthKey = israaState.monthKey;
    israaState.message = 'בחרו חודש גבייה והפיקו אישור ביצוע.';
    return true;
  } catch (error) {
    resetIsraaDocumentState(israaState);
    israaState.loadError = error?.message || 'טעינת מצב אישור הביצוע נכשלה.';
    israaState.message = '';
    return false;
  } finally {
    israaState.loading = false;
  }
}

async function generateIsraaCertificate(api, israaState) {
  if (israaState.loading) return false;
  israaState.loading = true;
  israaState.loadError = '';
  israaState.message = '';
  try {
    const parsed = parseMonthKey(israaState.monthKey);
    const monthDate = `${parsed.year}-${String(parsed.month).padStart(2, '0')}-01`;
    const context = await api.financeIsraaCommissionContext(monthDate);
    if (!context || !Array.isArray(context.receipts) || !Array.isArray(context.allocations)) {
      throw new Error('תשובת השרת אינה תקינה');
    }
    applyIsraaContextToState(israaState, context);
    israaState.documentDate = israelDateParts().ymd;
    israaState.loadedMonthKey = israaState.monthKey;

    const totals = calculateIsraaCommissionTotals({
      collectionsTotal: collectionsTotalFromRows(israaState.rows)
    });
    const temp = document.createElement('div');
    temp.innerHTML = israaCommissionsViewHtml(() => '', israaState, { user: { role: 'finance' } });
    const documentEl = temp.querySelector('[data-israa-document]');
    if (!documentEl) throw new Error('commission_generate_dom_missing');
    const documentHtml = buildUnsignedCertificateHtml({
      documentEl,
      rootClass: 'israa-commissions-root',
      styles: ISRAA_COMMISSION_STYLES,
      noPrintSelector: '.israa-no-print',
      title: 'איסראא – אישור ביצוע'
    });

    const beginPayload = buildSavePayload(israaState, 'draft', { documentHtmlSnapshot: documentHtml });
    let sharepointMaxVersion = 0;
    try {
      const listed = await api.listCommissionSharepointVersions({
        kind: 'israa',
        year: parsed.year,
        month: parsed.month
      });
      sharepointMaxVersion = Number(listed?.maxVersion || 0) || 0;
    } catch {
      /* DB advisory lock + conflictBehavior=fail still protect uniqueness */
    }
    const beginDoc = await api.financeIsraaBeginCommissionGeneration({
      periodYear: parsed.year,
      periodMonth: parsed.month,
      documentDate: israaState.documentDate,
      snapshot: beginPayload.snapshot,
      collectionRows: beginPayload.collectionRows,
      manualAdjustments: beginPayload.manualAdjustments,
      sourceReceiptIds: beginPayload.sourceReceiptIds,
      sourceAllocationIds: beginPayload.sourceAllocationIds,
      totalCollections: totals.totalCollections,
      commissionRate: ISRAA_COMMISSION_RATE,
      commissionAmount: totals.commission,
      documentHtmlSnapshot: documentHtml,
      sharepointMaxVersion
    });

    const certificate = buildIsraaCertificatePayload(israaState);
    const { doc } = await finalizeCommissionGeneration({
      api,
      kind: 'israa',
      beginDoc,
      documentHtml,
      certificate,
      completeRpc: (payload) => api.financeIsraaCompleteCommissionGeneration(payload)
    });

    applySavedDocument(israaState, doc);
    if (typeof api.financeIsraaCommissionDocuments === 'function') {
      israaState.history = await api.financeIsraaCommissionDocuments(monthDate);
    }
    israaState.message = 'המסמך נשמר ב-SharePoint.';
    return true;
  } catch (error) {
    israaState.loadError = formatCommissionGenerateError(error);
    israaState.message = '';
    return false;
  } finally {
    israaState.loading = false;
  }
}

async function exportExcel(israaState) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const rows = [['שם לקוח', 'סכום גבייה (₪)']];
  for (const row of israaState.rows || []) rows.push([row.clientName || '', roundMoney(row.amount)]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'גבייה');
  const parsed = parseMonthKey(israaState.monthKey);
  XLSX.writeFile(wb, `דוח_גבייה_איסראא_${parsed?.year || ''}_${String(parsed?.month || '').padStart(2, '0')}.xlsx`);
}

export function bindIsraaCommissions({ root, data, api, refresh, state }) {
  const host = root?.querySelector?.('[data-israa-commissions-root]');
  if (!host || !data) return;
  if (!data.israaCommissions) data.israaCommissions = createIsraaCommissionsState();
  const israaState = data.israaCommissions;
  israaState.canSign = canSignCommissionDocuments(state?.user);
  israaState.workflow = israaState.workflow || commissionWorkflowFromDoc(israaState.activeDocument);
  const locked = israaState.workflow === 'pending_signature' || israaState.workflow === 'signed';
  setCommissionDocumentLocked(host, locked);
  applySignatureImageToDocument(
    host.querySelector('[data-israa-document]'),
    shouldShowCommissionSignatureOnDocument(israaState.activeDocument)
  );

  if (israaState.focusNewClientRow) {
    israaState.focusNewClientRow = false;
    queueMicrotask(() => {
      const inputs = host.querySelectorAll('[data-israa-client]');
      inputs[inputs.length - 1]?.focus?.();
    });
  }

  if (israaState.pendingHistoryAction) {
    const action = israaState.pendingHistoryAction;
    israaState.pendingHistoryAction = '';
    queueMicrotask(() => {
      if (action === 'transfer') host.querySelector('[data-israa-transfer-sign]')?.click();
      if (action === 'sign') host.querySelector('[data-israa-approve-sign]')?.click();
    });
  }

  const markDirty = () => {
    if (locked || !israaState.documentReady) return;
    syncStateFromDom(host, israaState);
    israaState.dirty = true;
    updateTotalsDom(host, israaState);
  };

  host.addEventListener('input', (event) => {
    const target = event.target;
    if (target?.matches?.('[data-israa-amount]')) {
      formatNumberInput(target);
      markDirty();
      return;
    }
    if (target?.matches?.('[data-israa-client], #israaManualDate')) markDirty();
  });

  host.addEventListener('change', async (event) => {
    const target = event.target;
    if (target?.id === 'israaMonthSelector') {
      if (israaState.documentReady) syncStateFromDom(host, israaState);
      if (israaState.dirty) {
        const ok = window.confirm('יש שינויים שלא נשמרו בחודש הנוכחי. להחליף חודש ולדרוס אותם?');
        if (!ok) { target.value = israaState.monthKey; return; }
      }
      israaState.monthKey = target.value;
      israaState.dirty = false;
      israaState.activeDocument = null;
      await loadIsraaMonth(api, israaState, { forceConfirm: true });
      refresh?.();
    }
  });

  host.addEventListener('click', async (event) => {
    if (event.target.closest('[data-israa-generate-certificate]')) {
      if (israaState.loading) return;
      if (israaState.documentReady && !locked) syncStateFromDom(host, israaState);
      await generateIsraaCertificate(api, israaState);
      refresh?.();
      return;
    }
    const historyOpen = event.target.closest('[data-israa-history-open]');
    if (historyOpen) {
      const id = historyOpen.getAttribute('data-israa-history-open');
      const doc = (israaState.history || []).find((row) => String(row.id) === String(id));
      if (doc) {
        applySavedDocument(israaState, doc);
        refresh?.();
      }
      return;
    }
    const historyPdf = event.target.closest('[data-israa-history-pdf]');
    if (historyPdf) {
      const id = historyPdf.getAttribute('data-israa-history-pdf');
      const doc = (israaState.history || []).find((row) => String(row.id) === String(id));
      if (doc?.sharepoint_web_url) window.open(doc.sharepoint_web_url, '_blank', 'noopener');
      return;
    }
    const historyTransfer = event.target.closest('[data-israa-history-transfer]');
    if (historyTransfer) {
      const id = historyTransfer.getAttribute('data-israa-history-transfer');
      const doc = (israaState.history || []).find((row) => String(row.id) === String(id));
      if (doc) applySavedDocument(israaState, doc);
      israaState.pendingHistoryAction = 'transfer';
      refresh?.();
      return;
    }
    const historySign = event.target.closest('[data-israa-history-sign]');
    if (historySign) {
      const id = historySign.getAttribute('data-israa-history-sign');
      const doc = (israaState.history || []).find((row) => String(row.id) === String(id));
      if (doc) applySavedDocument(israaState, doc);
      israaState.pendingHistoryAction = 'sign';
      refresh?.();
      return;
    }
    if (event.target.closest('[data-israa-add-row]')) {
      if (locked) return;
      syncStateFromDom(host, israaState);
      israaState.rows.push({ payerKey: '', clientName: '', amount: 0, source: false, details: [] });
      israaState.dirty = true;
      israaState.focusNewClientRow = true;
      refresh?.();
      return;
    }
    if (event.target.closest('[data-israa-remove-row]')) {
      if (locked) return;
      syncStateFromDom(host, israaState);
      if (israaState.rows.length <= 1) {
        israaState.rows = [{ payerKey: '', clientName: '', amount: 0, source: false, details: [] }];
      } else {
        const tr = event.target.closest('tr');
        const index = [...host.querySelectorAll('#israaCollectionsTable tbody tr')].indexOf(tr);
        if (index >= 0) israaState.rows.splice(index, 1);
      }
      israaState.dirty = true;
      refresh?.();
      return;
    }
    if (event.target.closest('[data-israa-print]')) {
      syncStateFromDom(host, israaState);
      try {
        printCommissionCertificate({
          documentEl: host.querySelector('[data-israa-document]'),
          rootClass: 'israa-commissions-root',
          styles: ISRAA_COMMISSION_STYLES,
          noPrintSelector: '.israa-no-print',
          title: 'איסראא – אישור ביצוע',
          signatureImageUrl: shouldShowCommissionSignatureOnDocument(israaState.activeDocument)
            ? COMMISSION_SIGNATURE_IMAGE
            : ''
        });
      } catch (error) {
        if (String(error?.message || '').includes('popup_blocked')) {
          window.alert('יש לאפשר חלונות קופצים כדי להדפיס את אישור הביצוע.');
        } else {
          window.print();
        }
      }
      return;
    }
    if (event.target.closest('[data-israa-export-excel]')) {
      syncStateFromDom(host, israaState);
      await exportExcel(israaState);
      return;
    }
    if (event.target.closest('[data-israa-transfer-sign]')) {
      if (israaState.canSign) {
        window.alert('אין להעביר לחתימה מממשק החותם. יש להשתמש באישור וחתימה.');
        return;
      }
      syncStateFromDom(host, israaState);
      try {
        const documentEl = host.querySelector('[data-israa-document]');
        const htmlSnapshot = buildCommissionCertificateHtml({
          documentEl,
          rootClass: 'israa-commissions-root',
          styles: ISRAA_COMMISSION_STYLES,
          noPrintSelector: '.israa-no-print',
          title: 'איסראא – אישור ביצוע'
        });
        const saved = await api.financeIsraaSaveCommissionDocument(
          buildSavePayload(israaState, 'pending_signature', { documentHtmlSnapshot: htmlSnapshot })
        );
        applySavedDocument(israaState, saved);
        israaState.message = '';
      } catch (error) {
        israaState.loadError = error?.message || 'העברה לחתימה נכשלה';
      }
      refresh?.();
      return;
    }
    if (event.target.closest('[data-israa-approve-sign]')) {
      if (!israaState.canSign) {
        window.alert('אין הרשאה לאשר ולחתום.');
        return;
      }
      syncStateFromDom(host, israaState);
      const documentEl = host.querySelector('[data-israa-document]');
      try {
        let doc = israaState.activeDocument;
        if (!doc?.id || doc.status !== 'pending_signature') {
          const htmlSnapshot = buildCommissionCertificateHtml({
            documentEl,
            rootClass: 'israa-commissions-root',
            styles: ISRAA_COMMISSION_STYLES,
            noPrintSelector: '.israa-no-print',
            title: 'איסראא – אישור ביצוע'
          });
          doc = await api.financeIsraaSaveCommissionDocument(
            buildSavePayload(israaState, 'pending_signature', { documentHtmlSnapshot: htmlSnapshot })
          );
          applySavedDocument(israaState, doc);
        }
        if (!doc?.id || doc.status !== 'pending_signature') {
          throw new Error('לא ניתן היה להכין את המסמך לחתימה.');
        }

        const previewHtml = buildCommissionCertificateHtml({
          documentEl,
          rootClass: 'israa-commissions-root',
          styles: ISRAA_COMMISSION_STYLES,
          noPrintSelector: '.israa-no-print',
          title: 'איסראא – אישור ביצוע',
          signatureImageUrl: COMMISSION_SIGNATURE_IMAGE
        });
        const pendingDoc = doc;
        const signed = await openCommissionSignatureOverlay({
          title: 'איסראא – אישור ביצוע',
          previewHtml: extractCommissionPreviewBody(previewHtml),
          onConfirm: async (signatureMeta) => {
            const { pdfBlob } = await buildSignedCertificateArtifacts({
              documentEl,
              rootClass: 'israa-commissions-root',
              styles: ISRAA_COMMISSION_STYLES,
              noPrintSelector: '.israa-no-print',
              title: 'איסראא – אישור ביצוע'
            });
            const fileName = String(pendingDoc.final_pdf_file_name || '').trim();
            if (!fileName) throw new Error('commission_signed_filename_missing');
            const uploaded = await api.uploadCommissionSharepointPdf({
              pdfBlob,
              fileName,
              mode: pendingDoc.sharepoint_item_id ? 'replace' : 'create',
              sharepointItemId: pendingDoc.sharepoint_item_id || ''
            });
            return api.financeIsraaSignCommissionDocument({
              id: pendingDoc.id,
              signatureMeta,
              sharepointDriveId: uploaded.sharepointDriveId,
              sharepointItemId: uploaded.sharepointItemId,
              sharepointWebUrl: uploaded.sharepointWebUrl,
              finalPdfFileName: fileName
            });
          }
        });
        if (signed) {
          applySavedDocument(israaState, signed);
          israaState.message = '';
          refresh?.();
        } else {
          refresh?.();
        }
      } catch (error) {
        israaState.loadError = formatCommissionGenerateError(error) || 'אישור וחתימה נכשלו';
        refresh?.();
      }
      return;
    }
    if (event.target.closest('[data-israa-return-revision]')) {
      if (!israaState.canSign) return;
      const doc = israaState.activeDocument;
      if (!doc?.id || doc.status !== 'pending_signature') return;
      try {
        const returned = await api.financeIsraaReturnCommissionDocument({ id: doc.id });
        applySavedDocument(israaState, returned);
        israaState.message = 'המסמך הוחזר לתיקון.';
        refresh?.();
      } catch (error) {
        israaState.loadError = formatCommissionGenerateError(error) || 'החזרה לתיקון נכשלה';
        refresh?.();
      }
      return;
    }
    if (event.target.closest('[data-israa-save-draft]')) {
      if (israaState.canSign) return;
      syncStateFromDom(host, israaState);
      const documentEl = host.querySelector('[data-israa-document]');
      try {
        const htmlSnapshot = buildCommissionCertificateHtml({
          documentEl,
          rootClass: 'israa-commissions-root',
          styles: ISRAA_COMMISSION_STYLES,
          noPrintSelector: '.israa-no-print',
          title: 'איסראא – אישור ביצוע'
        });
        const saved = await api.financeIsraaSaveCommissionDocument(
          buildSavePayload(israaState, 'draft', { documentHtmlSnapshot: htmlSnapshot })
        );
        applySavedDocument(israaState, saved);
        israaState.message = 'הטיוטה נשמרה.';
        refresh?.();
      } catch (error) {
        israaState.loadError = formatCommissionGenerateError(error) || 'שמירת הטיוטה נכשלה';
        refresh?.();
      }
      return;
    }
    if (event.target.closest('[data-israa-open-pdf]')) {
      const doc = israaState.activeDocument;
      if (!commissionHasPdf(doc)) return;
      try {
        const result = await api.getCommissionFinalPdfSignedUrl(doc);
        if (result?.signedUrl) window.open(result.signedUrl, '_blank', 'noopener');
      } catch (error) {
        israaState.loadError = error?.message || 'פתיחת ה-PDF נכשלה';
        refresh?.();
      }
      return;
    }
    if (event.target.closest('[data-israa-send-mail]')) {
      const doc = israaState.activeDocument;
      const fileName = doc?.final_pdf_file_name || 'ESRAA-commission.pdf';
      if (!commissionHasPdf(doc)) return;
      try {
        const { pdfBlob } = await buildSignedCertificateArtifacts({
          documentEl: host.querySelector('[data-israa-document]'),
          rootClass: 'israa-commissions-root',
          styles: ISRAA_COMMISSION_STYLES,
          noPrintSelector: '.israa-no-print',
          title: 'איסראא – אישור ביצוע'
        });
        const parsed = parseMonthKey(israaState.monthKey);
        await createCommissionMailDraft({
          user: state?.user,
          subject: `אישור ביצוע – איסראא – ${parsed.month}/${parsed.year}`,
          body: `מצורף אישור הביצוע החתום.\nקישור SharePoint: ${doc.sharepoint_web_url || ''}`,
          pdfBlob,
          fileName
        });
        israaState.message = 'נוצרה טיוטת מייל עם ה-PDF החתום.';
      } catch (error) {
        israaState.loadError = error?.message || 'שליחה במייל נכשלה';
      }
      refresh?.();
    }
  });
}

export async function ensureIsraaCommissionsLoaded(data, api, { force = false } = {}) {
  if (!data.israaCommissions) data.israaCommissions = createIsraaCommissionsState();
  const israaState = data.israaCommissions;
  if (!force
    && israaState.loadedMonthKey === israaState.monthKey
    && israaState.lastLoadedFingerprint
    && !israaState.loadError
    && !israaState.dirty) {
    return israaState;
  }
  await loadIsraaMonth(api, israaState, { forceConfirm: true });
  return israaState;
}
