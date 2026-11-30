import { YAEL_COMMISSION_LOGO_DATA_URL } from './logo-data-url.js';
import { YAEL_COMMISSION_STYLES } from './yael-commissions-styles.js';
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
import { buildYaelCertificatePayload } from '../shared/commission-certificate-pdf-payload.js';
import {
  yaelLiveGap
} from '../shared/commission-receipt-sync.js';

function commissionHasPdf(doc) {
  return Boolean(
    (doc?.sharepoint_web_url && doc?.sharepoint_status === 'stored')
    || doc?.final_pdf_path
  );
}
import {
  YAEL_BASE_SALARY,
  YAEL_COMMISSION_RATE,
  YAEL_VAT_RATE,
  buildYaelCollectionFromReceipts,
  buildYaelMonthOptions,
  calculateYaelPaymentTotals,
  collectionsTotalFromRows,
  defaultYaelMonthKey,
  escapeHtmlText,
  formatDisplayDate,
  formatMoney,
  formatMoneyInput,
  israelDateParts,
  monthDateRange,
  parseMoney,
  parseMonthKey,
  roundMoney
} from './yael-commissions-logic.js';

function emptyDraftState(now = new Date()) {
  const today = israelDateParts(now).ymd;
  const monthKey = defaultYaelMonthKey(now);
  return {
    monthKey,
    documentDate: today,
    paidDate: today,
    rows: [],
    autoRows: [],
    reviewItems: [],
    sourceLines: [],
    showOptionalPayment: false,
    paidAmount: 0,
    previousBalance: 0,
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

function resetYaelDocumentState(yaelState) {
  yaelState.documentReady = false;
  yaelState.activeDocument = null;
  yaelState.rows = [];
  yaelState.autoRows = [];
  yaelState.reviewItems = [];
  yaelState.sourceLines = [];
  yaelState.showOptionalPayment = false;
  yaelState.paidAmount = 0;
  yaelState.previousBalance = 0;
  yaelState.dirty = false;
  yaelState.loadedFromHistory = false;
  yaelState.workflow = 'editable';
  yaelState.lastLoadedFingerprint = `entry:${yaelState.monthKey}`;
  return yaelState;
}

export function createYaelCommissionsState(now = new Date()) {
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

export function applyYaelContextToState(yaelState, context, { preserveManual = false } = {}) {
  const domainMap = activityDomainMap(context?.activities || []);
  const built = buildYaelCollectionFromReceipts({
    receipts: context?.receipts || [],
    allocations: context?.allocations || [],
    activities: context?.activities || [],
    accounts: context?.accounts || [],
    activityDomainByRowId: domainMap,
    monthKey: yaelState.monthKey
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

  if (preserveManual && yaelState.dirty) {
    yaelState.autoRows = autoRows;
    yaelState.reviewItems = built.reviewItems || [];
    yaelState.sourceLines = built.sourceLines || [];
    yaelState.documentReady = true;
    yaelState.message = 'נטענו נתונים חדשים מהמערכת. השינויים הידניים נשמרו — בדקו לפני העברה לחתימה.';
    return yaelState;
  }

  yaelState.rows = autoRows.length
    ? autoRows
    : [{ payerKey: '', clientName: '', amount: 0, source: true, details: [] }];
  yaelState.autoRows = autoRows;
  yaelState.reviewItems = built.reviewItems || [];
  yaelState.sourceLines = built.sourceLines || [];
  yaelState.dirty = false;
  yaelState.loadedFromHistory = false;
  yaelState.workflow = 'editable';
  yaelState.activeDocument = null;
  yaelState.documentReady = true;
  yaelState.lastLoadedFingerprint = fingerprintRows(yaelState.rows);
  yaelState.loadError = '';
  yaelState.message = autoRows.length
    ? ''
    : 'לא נמצאו תקבולים מזכים לחודש זה.';
  return yaelState;
}

function readTableRows(root) {
  const rows = [];
  root.querySelectorAll('#yaelCollectionsTable tbody tr').forEach((tr) => {
    const nameInput = tr.querySelector('[data-yael-client]');
    const amountInput = tr.querySelector('[data-yael-amount]');
    rows.push({
      payerKey: tr.dataset.payerKey || '',
      clientName: nameInput?.value || '',
      amount: parseMoney(amountInput?.value),
      source: tr.dataset.source === '1',
      details: []
    });
  });
  return rows.length ? rows : [{ payerKey: '', clientName: '', amount: 0, source: false, details: [] }];
}

function syncStateFromDom(root, yaelState) {
  if (!root || !yaelState) return yaelState;
  const monthSelector = root.querySelector('#yaelMonthSelector');
  if (monthSelector?.value) yaelState.monthKey = monthSelector.value;
  const documentDate = root.querySelector('#yaelManualDate');
  if (documentDate) yaelState.documentDate = documentDate.value || yaelState.documentDate;
  const paidDate = root.querySelector('#yaelPaidDate');
  if (paidDate) yaelState.paidDate = paidDate.value || yaelState.paidDate;
  const showOptional = root.querySelector('#yaelShowOptionalPaymentBox');
  yaelState.showOptionalPayment = !!showOptional?.checked;
  const paidAmount = root.querySelector('#yaelPaidAmount');
  const previousBalance = root.querySelector('#yaelPreviousBalance');
  if (paidAmount) yaelState.paidAmount = parseMoney(paidAmount.value);
  if (previousBalance) yaelState.previousBalance = parseMoney(previousBalance.value);
  yaelState.rows = readTableRows(root);
  return yaelState;
}

function formatNumberInput(input) {
  let raw = String(input.value).replace(/,/g, '').trim();
  if (raw === '') {
    input.value = '';
    return;
  }
  raw = raw.replace(/[^\d.\-]/g, '');
  if (raw === '' || Number.isNaN(Number(raw))) {
    input.value = '';
    return;
  }
  let [intPart, decPart] = raw.split('.');
  if (decPart !== undefined) decPart = decPart.slice(0, 2);
  const numericInt = Number(intPart || 0);
  const formattedInt = numericInt.toLocaleString('he-IL');
  input.value = decPart !== undefined ? `${formattedInt}.${decPart}` : formattedInt;
}

function updateTotalsDom(root, yaelState) {
  const totals = calculateYaelPaymentTotals({
    collectionsTotal: collectionsTotalFromRows(yaelState.rows),
    paidAmount: yaelState.paidAmount,
    previousBalance: yaelState.previousBalance
  });
  const setText = (id, value) => {
    const el = root.querySelector(`#${id}`);
    if (el) el.textContent = value;
  };
  setText('yaelTotalCollections', formatMoney(totals.totalCollections));
  setText('yaelCommission', formatMoney(totals.commission));
  setText('yaelBaseSalary', formatMoney(totals.baseSalary));
  setText('yaelTotalBeforeVat', formatMoney(totals.beforeVat));
  setText('yaelVatAmount', formatMoney(totals.vat));
  setText('yaelTotalWithVat', formatMoney(totals.totalWithVat));
  setText('yaelOptionalTotalPaymentDisplay', formatMoney(totals.optionalTotal));
  return totals;
}

function rowHtml(row = {}) {
  return `<tr data-payer-key="${escapeHtmlText(row.payerKey || '')}" data-source="${row.source ? '1' : '0'}">
    <td class="commission-actions-col">
      <div class="yael-row-actions">
        <button class="yael-icon-btn minus-btn" type="button" data-yael-remove-row aria-label="הסר שורה" title="הסר שורה">−</button>
      </div>
    </td>
    <td class="commission-col-client"><input type="text" data-yael-client value="${escapeHtmlText(row.clientName || '')}"></td>
    <td class="commission-col-amount"><input type="text" data-yael-amount value="${escapeHtmlText(formatMoneyInput(row.amount || 0))}"></td>
  </tr>`;
}

export function yaelCommissionsViewHtml(backBarHtml, yaelState = createYaelCommissionsState(), { user } = {}) {
  const monthOptions = buildYaelMonthOptions();
  const range = monthDateRange(yaelState.monthKey);
  const showDocument = !!yaelState.documentReady;
  const rows = showDocument && Array.isArray(yaelState.rows) && yaelState.rows.length
    ? yaelState.rows
    : [{ payerKey: '', clientName: '', amount: 0 }];
  const totals = calculateYaelPaymentTotals({
    collectionsTotal: collectionsTotalFromRows(showDocument ? rows : []),
    paidAmount: yaelState.paidAmount,
    previousBalance: yaelState.previousBalance
  });
  const canSign = canSignCommissionDocuments(user);
  const workflow = yaelState.workflow || commissionWorkflowFromDoc(yaelState.activeDocument);
  const hasPdf = commissionHasPdf(yaelState.activeDocument);
  const locked = workflow === 'pending_signature' || workflow === 'signed';
  const statusText = commissionStatusHint(workflow, {
    canSign,
    loadError: yaelState.loadError,
    loading: yaelState.loading
  }) || yaelState.message || (showDocument ? '' : 'בחרו חודש גבייה והפיקו אישור ביצוע.');

  return `${backBarHtml('עמלות יעל')}
  <style>${YAEL_COMMISSION_STYLES}${COMMISSION_HISTORY_STYLES}</style>
  <div class="yael-commissions-root" dir="rtl" data-yael-commissions-root data-commission-workflow="${escapeHtmlText(workflow)}" data-commission-document-ready="${showDocument ? '1' : '0'}">
    <div class="ds-commission-toolbar ds-fin-att-toolbar yael-no-print" role="toolbar" aria-label="פעולות עמלות יעל">
      <label class="ds-fin-att-field">חודש גבייה
        <select id="yaelMonthSelector" class="ds-input" aria-label="חודש גבייה">
          ${monthOptions.map((option) => `
            <option value="${escapeHtmlText(option.key)}" ${option.key === yaelState.monthKey ? 'selected' : ''}>
              ${escapeHtmlText(option.label)}
            </option>`).join('')}
        </select>
      </label>
      <button type="button" class="ds-btn ds-btn--primary ds-commission-generate-btn" data-yael-generate-certificate ${yaelState.loading ? 'disabled' : ''}>הפקת אישור ביצוע</button>
      ${showDocument ? commissionToolbarActionsHtml({ prefix: 'yael', workflow, canSign, hasPdf, locked }) : commissionFolderLinkHtml()}
      <span class="yael-status ${yaelState.loadError ? 'is-error' : ''}" data-yael-status>${escapeHtmlText(statusText)}</span>
    </div>
    ${commissionHistoryHtml({
      prefix: 'yael',
      docs: yaelState.history || [],
      canSign,
      activeId: yaelState.activeDocument?.id || ''
    })}
    ${showDocument ? `<div class="yael-workspace-doc">
      <div class="yael-document-container" data-yael-document>
        <div class="yael-content">
          <div class="yael-header-logo">
            <div class="yael-header-text">
              <p>תעשיידע - תעשייה למען חינוך מתקדם</p>
              <p>ע"ר 580210094</p>
            </div>
            <img src="${YAEL_COMMISSION_LOGO_DATA_URL}" alt="לוגו תעשיידע">
          </div>
          <div class="yael-manual-date">
            <input type="date" id="yaelManualDate" value="${escapeHtmlText(yaelState.documentDate || '')}">
          </div>
          <h1 class="yael-title">יעל אביב - אישור ביצוע</h1>
          <div class="yael-date-range">
            <span id="yaelDateDisplay" class="yael-date-range__ltr" dir="ltr">${escapeHtmlText(range ? `${formatDisplayDate(range.start)} – ${formatDisplayDate(range.end)}` : '')}</span>
          </div>
          <div class="ds-commission-table-tools yael-no-print">
            <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-yael-add-row>${COMMISSION_PLUS_ICON}<span>הוספת שורה</span></button>
          </div>
          <table id="yaelCollectionsTable">
            <thead>
              <tr>
                <th class="commission-actions-col" scope="col" aria-label="פעולות"></th>
                <th class="commission-col-client" scope="col">שם לקוח</th>
                <th class="commission-col-amount" scope="col">סכום גבייה (₪)</th>
              </tr>
            </thead>
            <tbody>${rows.map((row) => rowHtml(row)).join('')}</tbody>
          </table>
          <div class="yael-summary-box">
            <table>
              <tr><td>סה"כ גבייה:</td><td id="yaelTotalCollections">${escapeHtmlText(formatMoney(totals.totalCollections))}</td></tr>
              <tr><td>עמלה (6%):</td><td id="yaelCommission">${escapeHtmlText(formatMoney(totals.commission))}</td></tr>
            </table>
          </div>
          <div class="yael-summary-box">
            <table>
              <tr><td>שכר בסיס:</td><td id="yaelBaseSalary">${escapeHtmlText(formatMoney(totals.baseSalary))}</td></tr>
              <tr><td>סה"כ לפני מע"מ:</td><td id="yaelTotalBeforeVat">${escapeHtmlText(formatMoney(totals.beforeVat))}</td></tr>
              <tr><td>מע"מ (18%):</td><td id="yaelVatAmount">${escapeHtmlText(formatMoney(totals.vat))}</td></tr>
              <tr class="total-row"><td>סה"כ לתשלום:</td><td id="yaelTotalWithVat">${escapeHtmlText(formatMoney(totals.totalWithVat))}</td></tr>
            </table>
            <div class="yael-invoice-note">* נא לשלוח חשבונית מס/קבלה</div>
          </div>
          <div class="yael-optional-payment-toggle yael-no-print">
            <label>
              <input type="checkbox" id="yaelShowOptionalPaymentBox" ${yaelState.showOptionalPayment ? 'checked' : ''}>
              הצג תיבת תשלום נוספת
            </label>
          </div>
          <div id="yaelOptionalPaymentBox" class="yael-summary-box yael-optional-payment-box ${yaelState.showOptionalPayment ? '' : 'hidden'}">
            <table>
              <tr>
                <td>
                  <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; width:100%;">
                    <span>שולם:</span>
                    <div class="yael-payment-date-field">
                      <input type="date" id="yaelPaidDate" value="${escapeHtmlText(yaelState.paidDate || '')}">
                    </div>
                  </div>
                </td>
                <td>
                  <div class="yael-currency-field">
                    <input type="text" id="yaelPaidAmount" value="${escapeHtmlText(formatMoneyInput(yaelState.paidAmount || 0))}">
                    <span>₪</span>
                  </div>
                </td>
              </tr>
              <tr>
                <td>יתרה לתשלום מחודשים קודמים:</td>
                <td>
                  <div class="yael-currency-field">
                    <input type="text" id="yaelPreviousBalance" value="${escapeHtmlText(formatMoneyInput(yaelState.previousBalance || 0))}">
                    <span>₪</span>
                  </div>
                </td>
              </tr>
              <tr class="total-row"><td>סה"כ לתשלום:</td><td id="yaelOptionalTotalPaymentDisplay">${escapeHtmlText(formatMoney(totals.optionalTotal))}</td></tr>
            </table>
          </div>
        </div>
        <div class="yael-signature-block">
          <div style="width:140px; margin:0 auto 4px; border-top:1px solid #000;"></div>
          <div style="font-weight:600; font-size:0.7rem;">עידן נחום, סמנכ"ל כספים</div>
        </div>
      </div>
    </div>` : ''}
  </div>`;
}

function buildSavePayload(yaelState, status, { documentHtmlSnapshot = '' } = {}) {
  const parsed = parseMonthKey(yaelState.monthKey);
  const totals = calculateYaelPaymentTotals({
    collectionsTotal: collectionsTotalFromRows(yaelState.rows),
    paidAmount: yaelState.paidAmount,
    previousBalance: yaelState.previousBalance
  });
  const sourceReceiptIds = [...new Set((yaelState.sourceLines || []).map((line) => line.receiptId).filter(Boolean))];
  const sourceAllocationIds = [...new Set((yaelState.sourceLines || []).map((line) => line.allocationId).filter(Boolean))];
  const manualAdjustments = (yaelState.rows || [])
    .filter((row) => !row.source || fingerprintRows([row]) !== fingerprintRows([{
      payerKey: row.payerKey,
      clientName: (yaelState.autoRows || []).find((auto) => auto.payerKey === row.payerKey)?.clientName || row.clientName,
      amount: (yaelState.autoRows || []).find((auto) => auto.payerKey === row.payerKey)?.amount || row.amount
    }]))
    .map((row) => ({
      payerKey: row.payerKey || null,
      clientName: row.clientName || '',
      amount: roundMoney(row.amount),
      kind: row.source ? 'edited' : 'manual'
    }));

  return {
    id: yaelState.activeDocument?.id || undefined,
    periodMonth: `${parsed.year}-${String(parsed.month).padStart(2, '0')}-01`,
    documentDate: yaelState.documentDate,
    status,
    documentHtmlSnapshot: documentHtmlSnapshot || undefined,
    snapshot: {
      monthKey: yaelState.monthKey,
      reviewItems: yaelState.reviewItems || [],
      sourceLines: yaelState.sourceLines || [],
      loadedFromHistory: !!yaelState.loadedFromHistory
    },
    collectionRows: (yaelState.rows || []).map((row) => ({
      payerKey: row.payerKey || null,
      clientName: row.clientName || '',
      amount: roundMoney(row.amount),
      source: !!row.source
    })),
    manualAdjustments,
    sourceReceiptIds,
    sourceAllocationIds,
    totalCollections: totals.totalCollections,
    commissionRate: YAEL_COMMISSION_RATE,
    commissionAmount: totals.commission,
    baseSalary: YAEL_BASE_SALARY,
    vatRate: YAEL_VAT_RATE,
    vatAmount: totals.vat,
    totalBeforeVat: totals.beforeVat,
    totalWithVat: totals.totalWithVat,
    showOptionalPayment: !!yaelState.showOptionalPayment,
    paidAmount: totals.paidAmount,
    paidDate: yaelState.paidDate || null,
    previousBalance: totals.previousBalance,
    optionalTotal: totals.optionalTotal
  };
}

function applySavedDocument(yaelState, doc) {
  if (!doc) return yaelState;
  yaelState.activeDocument = doc;
  yaelState.monthKey = `${doc.period_year}-${String(doc.period_month).padStart(2, '0')}`;
  yaelState.documentDate = doc.document_date || yaelState.documentDate;
  yaelState.paidDate = doc.paid_date || yaelState.paidDate;
  yaelState.showOptionalPayment = !!doc.show_optional_payment;
  yaelState.paidAmount = Number(doc.paid_amount) || 0;
  yaelState.previousBalance = Number(doc.previous_balance) || 0;
  const rows = Array.isArray(doc.collection_rows) ? doc.collection_rows : [];
  yaelState.rows = rows.length
    ? rows.map((row) => ({
      payerKey: row.payerKey || '',
      clientName: row.clientName || '',
      amount: roundMoney(row.amount),
      source: !!row.source,
      details: []
    }))
    : [{ payerKey: '', clientName: '', amount: 0, source: false, details: [] }];
  const snapshot = doc.snapshot && typeof doc.snapshot === 'object' ? doc.snapshot : {};
  yaelState.reviewItems = Array.isArray(snapshot.reviewItems) ? snapshot.reviewItems : [];
  yaelState.sourceLines = Array.isArray(snapshot.sourceLines) ? snapshot.sourceLines : [];
  yaelState.loadedFromHistory = doc.status !== 'draft';
  yaelState.workflow = commissionWorkflowFromDoc(doc);
  yaelState.documentReady = true;
  yaelState.dirty = false;
  yaelState.message = '';
  yaelState.lastLoadedFingerprint = fingerprintRows(yaelState.rows);
  return yaelState;
}

async function loadYaelMonth(api, yaelState, { forceConfirm = false, root } = {}) {
  if (yaelState.dirty && forceConfirm !== true) {
    const ok = window.confirm('יש שינויים שלא נשמרו. להחליף חודש ולדרוס את השינויים?');
    if (!ok) return false;
  }
  yaelState.loading = true;
  yaelState.loadError = '';
  try {
    const parsed = parseMonthKey(yaelState.monthKey);
    const monthDate = `${parsed.year}-${String(parsed.month).padStart(2, '0')}-01`;
    let monthDocs = [];
    if (typeof api.financeYaelCommissionDocuments === 'function') {
      monthDocs = await api.financeYaelCommissionDocuments(monthDate);
      yaelState.history = monthDocs;
    }
    const active = pickActiveCommissionDocument(monthDocs);
    if (active) {
      // Always restore the stored snapshot — never mutate a past generation with live receipts.
      applySavedDocument(yaelState, active);
      yaelState.loadedMonthKey = yaelState.monthKey;
      if (active.status === 'pending_signature' || active.status === 'final') {
        try {
          if (typeof api.financeYaelCommissionContext === 'function') {
            const context = await api.financeYaelCommissionContext(monthDate);
            const gap = yaelLiveGap(active, context, yaelState.monthKey);
            if (gap) {
              yaelState.message = `יש תקבולים מזכים חדשים (${gap.liveTotal.toLocaleString('he-IL')} ₪ חי vs ${gap.lockedTotal.toLocaleString('he-IL')} ₪ במסמך). המסמך הנעול לא שונה אוטומטית.`;
            }
          }
        } catch {
          /* gap check is best-effort */
        }
      } else {
        yaelState.message = '';
      }
      return true;
    }
    resetYaelDocumentState(yaelState);
    yaelState.loadedMonthKey = yaelState.monthKey;
    yaelState.message = 'בחרו חודש גבייה והפיקו אישור ביצוע.';
    return true;
  } catch (error) {
    resetYaelDocumentState(yaelState);
    yaelState.loadError = error?.message || 'טעינת מצב אישור הביצוע נכשלה.';
    yaelState.message = '';
    return false;
  } finally {
    yaelState.loading = false;
    if (root) {
      const status = root.querySelector('[data-yael-status]');
      if (status) {
        status.textContent = yaelState.loadError || yaelState.message || '';
        status.classList.toggle('is-error', !!yaelState.loadError);
      }
    }
  }
}

async function generateYaelCertificate(api, yaelState) {
  if (yaelState.loading) return false;
  yaelState.loading = true;
  yaelState.loadError = '';
  yaelState.message = '';
  try {
    const parsed = parseMonthKey(yaelState.monthKey);
    const monthDate = `${parsed.year}-${String(parsed.month).padStart(2, '0')}-01`;
    const context = await api.financeYaelCommissionContext(monthDate);
    if (!context || !Array.isArray(context.receipts) || !Array.isArray(context.allocations)) {
      throw new Error('תשובת השרת אינה תקינה');
    }
    applyYaelContextToState(yaelState, context, { preserveManual: false });
    yaelState.documentDate = israelDateParts().ymd;
    yaelState.loadedMonthKey = yaelState.monthKey;

    const totals = calculateYaelPaymentTotals({
      collectionsTotal: collectionsTotalFromRows(yaelState.rows),
      paidAmount: yaelState.paidAmount,
      previousBalance: yaelState.previousBalance
    });
    const temp = document.createElement('div');
    temp.innerHTML = yaelCommissionsViewHtml(() => '', yaelState, { user: { role: 'finance' } });
    const documentEl = temp.querySelector('[data-yael-document]');
    if (!documentEl) throw new Error('commission_generate_dom_missing');
    const documentHtml = buildUnsignedCertificateHtml({
      documentEl,
      rootClass: 'yael-commissions-root',
      styles: YAEL_COMMISSION_STYLES,
      noPrintSelector: '.yael-no-print',
      title: 'יעל אביב - אישור ביצוע'
    });

    const beginPayload = buildSavePayload(yaelState, 'draft', { documentHtmlSnapshot: documentHtml });
    let sharepointMaxVersion = 0;
    try {
      const listed = await api.listCommissionSharepointVersions({
        kind: 'yael',
        year: parsed.year,
        month: parsed.month
      });
      sharepointMaxVersion = Number(listed?.maxVersion || 0) || 0;
    } catch {
      /* DB advisory lock + conflictBehavior=fail still protect uniqueness */
    }
    const beginDoc = await api.financeYaelBeginCommissionGeneration({
      periodYear: parsed.year,
      periodMonth: parsed.month,
      documentDate: yaelState.documentDate,
      snapshot: beginPayload.snapshot,
      collectionRows: beginPayload.collectionRows,
      manualAdjustments: beginPayload.manualAdjustments,
      sourceReceiptIds: beginPayload.sourceReceiptIds,
      sourceAllocationIds: beginPayload.sourceAllocationIds,
      totalCollections: totals.totalCollections,
      commissionRate: YAEL_COMMISSION_RATE,
      commissionAmount: totals.commission,
      baseSalary: totals.baseSalary,
      vatRate: YAEL_VAT_RATE,
      vatAmount: totals.vat,
      totalBeforeVat: totals.beforeVat,
      totalWithVat: totals.totalWithVat,
      showOptionalPayment: yaelState.showOptionalPayment,
      paidAmount: yaelState.paidAmount,
      paidDate: yaelState.paidDate,
      previousBalance: yaelState.previousBalance,
      optionalTotal: totals.optionalTotal,
      documentHtmlSnapshot: documentHtml,
      sharepointMaxVersion
    });

    const certificate = buildYaelCertificatePayload(yaelState);
    const { doc } = await finalizeCommissionGeneration({
      api,
      kind: 'yael',
      beginDoc,
      documentHtml,
      certificate,
      completeRpc: (payload) => api.financeYaelCompleteCommissionGeneration(payload)
    });

    applySavedDocument(yaelState, doc);
    if (typeof api.financeYaelCommissionDocuments === 'function') {
      yaelState.history = await api.financeYaelCommissionDocuments(monthDate);
    }
    yaelState.message = 'המסמך נשמר ב-SharePoint.';
    return true;
  } catch (error) {
    yaelState.loadError = formatCommissionGenerateError(error);
    yaelState.message = '';
    return false;
  } finally {
    yaelState.loading = false;
  }
}

async function exportExcel(yaelState) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const rows = [['שם לקוח', 'סכום גבייה (₪)']];
  for (const row of yaelState.rows || []) {
    rows.push([row.clientName || '', roundMoney(row.amount)]);
  }
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'גבייה');
  const parsed = parseMonthKey(yaelState.monthKey);
  XLSX.writeFile(wb, `דוח_גבייה_יעל_${parsed?.year || ''}_${String(parsed?.month || '').padStart(2, '0')}.xlsx`);
}

export function bindYaelCommissions({ root, data, api, refresh, state }) {
  const host = root?.querySelector?.('[data-yael-commissions-root]');
  if (!host || !data) return;
  if (!data.yaelCommissions) data.yaelCommissions = createYaelCommissionsState();
  const yaelState = data.yaelCommissions;
  yaelState.canSign = canSignCommissionDocuments(state?.user);
  yaelState.workflow = yaelState.workflow || commissionWorkflowFromDoc(yaelState.activeDocument);
  const locked = yaelState.workflow === 'pending_signature' || yaelState.workflow === 'signed';
  setCommissionDocumentLocked(host, locked);
  applySignatureImageToDocument(
    host.querySelector('[data-yael-document]'),
    shouldShowCommissionSignatureOnDocument(yaelState.activeDocument)
  );

  if (yaelState.focusNewClientRow) {
    yaelState.focusNewClientRow = false;
    queueMicrotask(() => {
      const inputs = host.querySelectorAll('[data-yael-client]');
      const last = inputs[inputs.length - 1];
      last?.focus?.();
    });
  }

  if (yaelState.pendingHistoryAction) {
    const action = yaelState.pendingHistoryAction;
    yaelState.pendingHistoryAction = '';
    queueMicrotask(() => {
      if (action === 'transfer') host.querySelector('[data-yael-transfer-sign]')?.click();
      if (action === 'sign') host.querySelector('[data-yael-approve-sign]')?.click();
    });
  }

  const markDirty = () => {
    if (locked || !yaelState.documentReady) return;
    syncStateFromDom(host, yaelState);
    yaelState.dirty = true;
    updateTotalsDom(host, yaelState);
  };

  host.addEventListener('input', (event) => {
    const target = event.target;
    if (target?.matches?.('[data-yael-amount], #yaelPaidAmount, #yaelPreviousBalance')) {
      formatNumberInput(target);
      markDirty();
      return;
    }
    if (target?.matches?.('[data-yael-client], #yaelManualDate, #yaelPaidDate')) {
      markDirty();
    }
  });

  host.addEventListener('change', async (event) => {
    const target = event.target;
    if (target?.id === 'yaelShowOptionalPaymentBox') {
      if (locked || !yaelState.documentReady) return;
      yaelState.showOptionalPayment = !!target.checked;
      host.querySelector('#yaelOptionalPaymentBox')?.classList.toggle('hidden', !target.checked);
      yaelState.dirty = true;
      return;
    }
    if (target?.id === 'yaelMonthSelector') {
      if (yaelState.documentReady) syncStateFromDom(host, yaelState);
      if (yaelState.dirty) {
        const ok = window.confirm('יש שינויים שלא נשמרו בחודש הנוכחי. להחליף חודש ולדרוס אותם?');
        if (!ok) {
          target.value = yaelState.monthKey;
          return;
        }
      }
      yaelState.monthKey = target.value;
      yaelState.dirty = false;
      yaelState.activeDocument = null;
      await loadYaelMonth(api, yaelState, { forceConfirm: true });
      refresh?.();
    }
  });

  host.addEventListener('click', async (event) => {
    const generateBtn = event.target.closest('[data-yael-generate-certificate]');
    if (generateBtn) {
      if (yaelState.loading) return;
      if (yaelState.documentReady && !locked) syncStateFromDom(host, yaelState);
      await generateYaelCertificate(api, yaelState);
      refresh?.();
      return;
    }

    const historyOpen = event.target.closest('[data-yael-history-open]');
    if (historyOpen) {
      const id = historyOpen.getAttribute('data-yael-history-open');
      const doc = (yaelState.history || []).find((row) => String(row.id) === String(id));
      if (doc) {
        applySavedDocument(yaelState, doc);
        refresh?.();
      }
      return;
    }
    const historyPdf = event.target.closest('[data-yael-history-pdf]');
    if (historyPdf) {
      const id = historyPdf.getAttribute('data-yael-history-pdf');
      const doc = (yaelState.history || []).find((row) => String(row.id) === String(id));
      const url = doc?.sharepoint_web_url;
      if (url) window.open(url, '_blank', 'noopener');
      return;
    }
    const historyTransfer = event.target.closest('[data-yael-history-transfer]');
    if (historyTransfer) {
      const id = historyTransfer.getAttribute('data-yael-history-transfer');
      const doc = (yaelState.history || []).find((row) => String(row.id) === String(id));
      if (doc) applySavedDocument(yaelState, doc);
      yaelState.pendingHistoryAction = 'transfer';
      refresh?.();
      return;
    }
    const historySign = event.target.closest('[data-yael-history-sign]');
    if (historySign) {
      const id = historySign.getAttribute('data-yael-history-sign');
      const doc = (yaelState.history || []).find((row) => String(row.id) === String(id));
      if (doc) applySavedDocument(yaelState, doc);
      yaelState.pendingHistoryAction = 'sign';
      refresh?.();
      return;
    }
    const addBtn = event.target.closest('[data-yael-add-row]');
    if (addBtn) {
      if (locked) return;
      syncStateFromDom(host, yaelState);
      yaelState.rows.push({ payerKey: '', clientName: '', amount: 0, source: false, details: [] });
      yaelState.dirty = true;
      yaelState.focusNewClientRow = true;
      refresh?.();
      return;
    }
    const removeBtn = event.target.closest('[data-yael-remove-row]');
    if (removeBtn) {
      if (locked) return;
      syncStateFromDom(host, yaelState);
      if (yaelState.rows.length <= 1) {
        yaelState.rows = [{ payerKey: '', clientName: '', amount: 0, source: false, details: [] }];
      } else {
        const tr = removeBtn.closest('tr');
        const index = [...host.querySelectorAll('#yaelCollectionsTable tbody tr')].indexOf(tr);
        if (index >= 0) yaelState.rows.splice(index, 1);
      }
      yaelState.dirty = true;
      refresh?.();
      return;
    }

    if (event.target.closest('[data-yael-print]')) {
      syncStateFromDom(host, yaelState);
      try {
        printCommissionCertificate({
          documentEl: host.querySelector('[data-yael-document]'),
          rootClass: 'yael-commissions-root',
          styles: YAEL_COMMISSION_STYLES,
          noPrintSelector: '.yael-no-print',
          title: 'יעל אביב - אישור ביצוע',
          signatureImageUrl: shouldShowCommissionSignatureOnDocument(yaelState.activeDocument)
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
    if (event.target.closest('[data-yael-export-excel]')) {
      syncStateFromDom(host, yaelState);
      await exportExcel(yaelState);
      return;
    }

    if (event.target.closest('[data-yael-transfer-sign]')) {
      if (yaelState.canSign) {
        window.alert('אין להעביר לחתימה מממשק החותם. יש להשתמש באישור וחתימה.');
        return;
      }
      syncStateFromDom(host, yaelState);
      try {
        const documentEl = host.querySelector('[data-yael-document]');
        const htmlSnapshot = buildCommissionCertificateHtml({
          documentEl,
          rootClass: 'yael-commissions-root',
          styles: YAEL_COMMISSION_STYLES,
          noPrintSelector: '.yael-no-print',
          title: 'יעל אביב - אישור ביצוע'
        });
        const saved = await api.financeYaelSaveCommissionDocument(
          buildSavePayload(yaelState, 'pending_signature', { documentHtmlSnapshot: htmlSnapshot })
        );
        applySavedDocument(yaelState, saved);
        yaelState.message = '';
      } catch (error) {
        yaelState.loadError = error?.message || 'העברה לחתימה נכשלה';
      }
      refresh?.();
      return;
    }

    if (event.target.closest('[data-yael-approve-sign]')) {
      if (!yaelState.canSign) {
        window.alert('אין הרשאה לאשר ולחתום.');
        return;
      }
      syncStateFromDom(host, yaelState);
      const documentEl = host.querySelector('[data-yael-document]');
      try {
        // Like proposals: Idan may approve a document he prepared (editable) or one
        // already transferred (pending). Freeze content before opening the overlay.
        let doc = yaelState.activeDocument;
        if (!doc?.id || doc.status !== 'pending_signature') {
          const htmlSnapshot = buildCommissionCertificateHtml({
            documentEl,
            rootClass: 'yael-commissions-root',
            styles: YAEL_COMMISSION_STYLES,
            noPrintSelector: '.yael-no-print',
            title: 'יעל אביב - אישור ביצוע'
          });
          doc = await api.financeYaelSaveCommissionDocument(
            buildSavePayload(yaelState, 'pending_signature', { documentHtmlSnapshot: htmlSnapshot })
          );
          applySavedDocument(yaelState, doc);
        }
        if (!doc?.id || doc.status !== 'pending_signature') {
          throw new Error('לא ניתן היה להכין את המסמך לחתימה.');
        }

        const previewHtml = buildCommissionCertificateHtml({
          documentEl,
          rootClass: 'yael-commissions-root',
          styles: YAEL_COMMISSION_STYLES,
          noPrintSelector: '.yael-no-print',
          title: 'יעל אביב - אישור ביצוע',
          signatureImageUrl: COMMISSION_SIGNATURE_IMAGE
        });
        const pendingDoc = doc;
        const signed = await openCommissionSignatureOverlay({
          title: 'יעל אביב - אישור ביצוע',
          previewHtml: extractCommissionPreviewBody(previewHtml),
          onConfirm: async (signatureMeta) => {
            const { pdfBlob } = await buildSignedCertificateArtifacts({
              documentEl,
              rootClass: 'yael-commissions-root',
              styles: YAEL_COMMISSION_STYLES,
              noPrintSelector: '.yael-no-print',
              title: 'יעל אביב - אישור ביצוע'
            });
            const fileName = String(pendingDoc.final_pdf_file_name || '').trim();
            if (!fileName) throw new Error('commission_signed_filename_missing');
            const uploaded = await api.uploadCommissionSharepointPdf({
              pdfBlob,
              fileName,
              mode: pendingDoc.sharepoint_item_id ? 'replace' : 'create',
              sharepointItemId: pendingDoc.sharepoint_item_id || ''
            });
            return api.financeYaelSignCommissionDocument({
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
          applySavedDocument(yaelState, signed);
          yaelState.message = '';
          refresh?.();
        } else {
          // Cancel must leave the workspace unsigned; pending freeze may remain.
          refresh?.();
        }
      } catch (error) {
        yaelState.loadError = formatCommissionGenerateError(error) || 'אישור וחתימה נכשלו';
        refresh?.();
      }
      return;
    }

    if (event.target.closest('[data-yael-return-revision]')) {
      if (!yaelState.canSign) return;
      const doc = yaelState.activeDocument;
      if (!doc?.id || doc.status !== 'pending_signature') return;
      try {
        const returned = await api.financeYaelReturnCommissionDocument({ id: doc.id });
        applySavedDocument(yaelState, returned);
        yaelState.message = 'המסמך הוחזר לתיקון.';
        refresh?.();
      } catch (error) {
        yaelState.loadError = formatCommissionGenerateError(error) || 'החזרה לתיקון נכשלה';
        refresh?.();
      }
      return;
    }

    if (event.target.closest('[data-yael-save-draft]')) {
      if (yaelState.canSign) return;
      syncStateFromDom(host, yaelState);
      const documentEl = host.querySelector('[data-yael-document]');
      try {
        const htmlSnapshot = buildCommissionCertificateHtml({
          documentEl,
          rootClass: 'yael-commissions-root',
          styles: YAEL_COMMISSION_STYLES,
          noPrintSelector: '.yael-no-print',
          title: 'יעל אביב - אישור ביצוע'
        });
        const saved = await api.financeYaelSaveCommissionDocument(
          buildSavePayload(yaelState, 'draft', { documentHtmlSnapshot: htmlSnapshot })
        );
        applySavedDocument(yaelState, saved);
        yaelState.message = 'הטיוטה נשמרה.';
        refresh?.();
      } catch (error) {
        yaelState.loadError = formatCommissionGenerateError(error) || 'שמירת הטיוטה נכשלה';
        refresh?.();
      }
      return;
    }

    if (event.target.closest('[data-yael-open-pdf]')) {
      const doc = yaelState.activeDocument;
      if (!commissionHasPdf(doc)) return;
      try {
        const result = await api.getCommissionFinalPdfSignedUrl(doc);
        if (result?.signedUrl) window.open(result.signedUrl, '_blank', 'noopener');
      } catch (error) {
        yaelState.loadError = error?.message || 'פתיחת ה-PDF נכשלה';
        refresh?.();
      }
      return;
    }

    if (event.target.closest('[data-yael-send-mail]')) {
      const doc = yaelState.activeDocument;
      const fileName = doc?.final_pdf_file_name || 'YAEL-commission.pdf';
      if (!commissionHasPdf(doc)) return;
      try {
        const { pdfBlob } = await buildSignedCertificateArtifacts({
          documentEl: host.querySelector('[data-yael-document]'),
          rootClass: 'yael-commissions-root',
          styles: YAEL_COMMISSION_STYLES,
          noPrintSelector: '.yael-no-print',
          title: 'יעל אביב - אישור ביצוע'
        });
        const parsed = parseMonthKey(yaelState.monthKey);
        await createCommissionMailDraft({
          user: state?.user,
          subject: `אישור ביצוע – יעל אביב – ${parsed.month}/${parsed.year}`,
          body: `מצורף אישור הביצוע החתום.\nקישור SharePoint: ${doc.sharepoint_web_url || ''}`,
          pdfBlob,
          fileName
        });
        yaelState.message = 'נוצרה טיוטת מייל עם ה-PDF החתום.';
      } catch (error) {
        yaelState.loadError = error?.message || 'שליחה במייל נכשלה';
      }
      refresh?.();
    }
  });
}

export async function ensureYaelCommissionsLoaded(data, api, { force = false } = {}) {
  if (!data.yaelCommissions) data.yaelCommissions = createYaelCommissionsState();
  const yaelState = data.yaelCommissions;
  if (!force
    && yaelState.loadedMonthKey === yaelState.monthKey
    && yaelState.lastLoadedFingerprint
    && !yaelState.loadError
    && !yaelState.dirty) {
    return yaelState;
  }
  await loadYaelMonth(api, yaelState, { forceConfirm: true });
  return yaelState;
}
