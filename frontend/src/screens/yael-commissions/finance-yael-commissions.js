import { YAEL_COMMISSION_LOGO_DATA_URL } from './logo-data-url.js';
import { YAEL_COMMISSION_STYLES } from './yael-commissions-styles.js';
import {
  COMMISSION_PLUS_ICON,
  printCommissionCertificate
} from '../shared/commission-certificate-print.js';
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

const EXCEL_IMPORT_HINT = 'עמודת A = שם לקוח, עמודת B = סכום גבייה';

function emptyDraftState(now = new Date()) {
  const today = israelDateParts(now).ymd;
  const monthKey = defaultYaelMonthKey(now);
  return {
    monthKey,
    documentDate: today,
    paidDate: today,
    rows: [{ payerKey: '', clientName: '', amount: 0, source: true, details: [] }],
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
    historyOpen: false,
    detailOpen: false,
    activeDocument: null,
    loadedFromHistory: false,
    lastLoadedFingerprint: '',
    focusNewClientRow: false
  };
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
    activityDomainByRowId: domainMap,
    monthKey: yaelState.monthKey
  });

  const autoRows = (built.rows || []).map((row) => ({
    payerKey: row.payerKey,
    clientName: row.payerName || row.clientName || '',
    amount: roundMoney(row.amount),
    source: true,
    details: row.details || []
  }));

  if (preserveManual && yaelState.dirty) {
    yaelState.autoRows = autoRows;
    yaelState.reviewItems = built.reviewItems || [];
    yaelState.sourceLines = built.sourceLines || [];
    yaelState.message = 'נטענו נתונים חדשים מהמערכת. השינויים הידניים נשמרו — בדקו לפני שמירה.';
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
  yaelState.lastLoadedFingerprint = fingerprintRows(yaelState.rows);
  yaelState.loadError = '';
  yaelState.message = autoRows.length
    ? `נטענו ${autoRows.length} לקוחות מחודש הגבייה.`
    : 'לא נמצאו תקבולים מזכים בחודש שנבחר.';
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

function historyPanelHtml(yaelState) {
  if (!yaelState.historyOpen) return '';
  const items = Array.isArray(yaelState.history) ? yaelState.history : [];
  return `<div class="yael-side-panel yael-no-print" data-yael-history-panel>
    <h3>היסטוריית אישורי ביצוע</h3>
    ${items.length ? `<ul class="yael-history-list">
      ${items.map((doc) => {
        const period = `${String(doc.period_month).padStart(2, '0')}/${doc.period_year}`;
        const status = doc.status === 'final' ? 'סופי' : doc.status === 'draft' ? 'טיוטה' : 'הוחלף';
        return `<li><button type="button" data-yael-open-history="${escapeHtmlText(doc.id)}">
          ${escapeHtmlText(period)} · ${escapeHtmlText(status)} · גרסה ${escapeHtmlText(doc.version)}
          <br><small>${escapeHtmlText(String(doc.updated_at || doc.created_at || '').slice(0, 19).replace('T', ' '))}</small>
        </button></li>`;
      }).join('')}
    </ul>` : '<div class="yael-hint-text">אין מסמכים שמורים עדיין.</div>'}
  </div>`;
}

function detailPanelHtml(yaelState) {
  if (!yaelState.detailOpen) return '';
  const lines = Array.isArray(yaelState.sourceLines) ? yaelState.sourceLines : [];
  const reviews = Array.isArray(yaelState.reviewItems) ? yaelState.reviewItems : [];
  return `<div class="yael-side-panel yael-no-print" data-yael-detail-panel>
    <h3>פירוט תקבולים מזכים (לא מודפס)</h3>
    ${lines.length ? `<table>
      <thead><tr><th>לקוח</th><th>סכום</th><th>תחום</th><th>תאריך</th><th>מזהה</th></tr></thead>
      <tbody>
        ${lines.map((line) => `<tr>
          <td>${escapeHtmlText(line.payerName || '')}</td>
          <td>${escapeHtmlText(formatMoney(line.amount))}</td>
          <td>${escapeHtmlText(line.activityDomain || '—')}</td>
          <td>${escapeHtmlText(formatDisplayDate(line.receivedDate))}</td>
          <td>${escapeHtmlText(String(line.allocationId || line.receiptId || '').slice(0, 8))}</td>
        </tr>`).join('')}
      </tbody>
    </table>` : '<div class="yael-hint-text">אין פירוט תקבולים לחודש זה.</div>'}
    ${reviews.length ? `<h3 style="margin-top:12px">לבירור</h3>
      <table>
        <thead><tr><th>לקוח</th><th>סכום</th><th>סיבה</th></tr></thead>
        <tbody>
          ${reviews.map((item) => `<tr>
            <td>${escapeHtmlText(item.payerName || '')}</td>
            <td>${escapeHtmlText(formatMoney(item.amount))}</td>
            <td>${escapeHtmlText(item.reason || '')}</td>
          </tr>`).join('')}
        </tbody>
      </table>` : ''}
  </div>`;
}

export function yaelCommissionsViewHtml(backBarHtml, yaelState = createYaelCommissionsState()) {
  const monthOptions = buildYaelMonthOptions();
  const range = monthDateRange(yaelState.monthKey);
  const rows = Array.isArray(yaelState.rows) && yaelState.rows.length
    ? yaelState.rows
    : [{ payerKey: '', clientName: '', amount: 0 }];
  const totals = calculateYaelPaymentTotals({
    collectionsTotal: collectionsTotalFromRows(rows),
    paidAmount: yaelState.paidAmount,
    previousBalance: yaelState.previousBalance
  });
  const statusText = yaelState.loadError
    ? yaelState.loadError
    : (yaelState.loading ? 'טוען נתוני גבייה…' : (yaelState.message || ''));

  return `${backBarHtml('עמלות יעל')}
  <style>${YAEL_COMMISSION_STYLES}</style>
  <div class="yael-commissions-root" dir="rtl" data-yael-commissions-root>
    <div class="ds-commission-toolbar ds-fin-att-toolbar yael-no-print" role="toolbar" aria-label="פעולות עמלות יעל">
      <label class="ds-fin-att-field">חודש גבייה
        <select id="yaelMonthSelector" class="ds-input" aria-label="חודש גבייה">
          ${monthOptions.map((option) => `
            <option value="${escapeHtmlText(option.key)}" ${option.key === yaelState.monthKey ? 'selected' : ''}>
              ${escapeHtmlText(option.label)}
            </option>`).join('')}
        </select>
      </label>
      <button type="button" class="ds-btn ds-btn--sm" data-yael-refresh>עדכון נתוני גבייה</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-yael-import-excel title="${escapeHtmlText(EXCEL_IMPORT_HINT)}">ייבוא אקסל</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-yael-export-excel>ייצוא לאקסל</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-yael-print>הדפסה A4</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-yael-save-draft>שמירת טיוטה</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-yael-save-final>שמירת אישור סופי</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-yael-toggle-history>היסטוריה</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-yael-toggle-detail>פירוט תקבולים</button>
      <input type="file" id="yaelExcelFileInput" class="yael-file-input-hidden" accept=".xlsx,.xls" tabindex="-1" aria-hidden="true">
      <span class="yael-status ${yaelState.loadError ? 'is-error' : ''}" data-yael-status>${escapeHtmlText(statusText)}</span>
    </div>
    ${historyPanelHtml(yaelState)}
    ${detailPanelHtml(yaelState)}
    <div class="yael-workspace-doc">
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
    </div>
  </div>`;
}

function buildSavePayload(yaelState, status, { supersedeExisting = false } = {}) {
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
    supersedeExisting,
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
  yaelState.dirty = false;
  yaelState.message = doc.status === 'final'
    ? `נטען אישור סופי גרסה ${doc.version}.`
    : 'נטענה טיוטה שמורה.';
  return yaelState;
}

async function loadYaelMonth(api, yaelState, { forceConfirm = false, root } = {}) {
  if (yaelState.dirty && forceConfirm !== true) {
    const ok = window.confirm('יש שינויים שלא נשמרו. לטעון מחדש את נתוני הגבייה ולדרוס את השינויים הידניים?');
    if (!ok) return false;
  }
  yaelState.loading = true;
  yaelState.loadError = '';
  try {
    const parsed = parseMonthKey(yaelState.monthKey);
    const context = await api.financeYaelCommissionContext(`${parsed.year}-${String(parsed.month).padStart(2, '0')}-01`);
    if (!context || !Array.isArray(context.receipts) || !Array.isArray(context.allocations)) {
      throw new Error('תשובת השרת אינה תקינה');
    }
    applyYaelContextToState(yaelState, context, { preserveManual: false });
    if (typeof api.financeYaelCommissionDocuments === 'function') {
      yaelState.history = await api.financeYaelCommissionDocuments();
    }
    return true;
  } catch (error) {
    yaelState.loadError = error?.message || 'טעינת תקבולים נכשלה. לא מוצגים נתוני אפס.';
    yaelState.message = '';
    // Keep previous rows; do not zero them on failure.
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

async function importExcel(file, yaelState) {
  const XLSX = await import('xlsx');
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(new Uint8Array(buffer), { type: 'array' });
  const worksheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
  const imported = [];
  rows.forEach((row, index) => {
    const clientName = row[0];
    const amount = row[1];
    const isHeader = index === 0 && (
      String(clientName).includes('שם') || String(amount).includes('סכום')
    );
    if (isHeader) return;
    const hasClient = String(clientName).trim() !== '';
    const hasAmount = String(amount).trim() !== '';
    if (!hasClient && !hasAmount) return;
    imported.push({
      payerKey: '',
      clientName: hasClient ? String(clientName).trim() : '',
      amount: parseMoney(amount),
      source: false,
      details: []
    });
  });
  if (!imported.length) throw new Error('לא נמצאו נתונים תקינים באקסל.');
  yaelState.rows = imported;
  yaelState.dirty = true;
  yaelState.message = `נטענו בהצלחה ${imported.length} שורות מהאקסל.`;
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

export function bindYaelCommissions({ root, data, api, refresh }) {
  const host = root?.querySelector?.('[data-yael-commissions-root]');
  if (!host || !data) return;
  if (!data.yaelCommissions) data.yaelCommissions = createYaelCommissionsState();
  const yaelState = data.yaelCommissions;

  if (yaelState.focusNewClientRow) {
    yaelState.focusNewClientRow = false;
    queueMicrotask(() => {
      const inputs = host.querySelectorAll('[data-yael-client]');
      const last = inputs[inputs.length - 1];
      last?.focus?.();
    });
  }

  const markDirty = () => {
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
      yaelState.showOptionalPayment = !!target.checked;
      host.querySelector('#yaelOptionalPaymentBox')?.classList.toggle('hidden', !target.checked);
      yaelState.dirty = true;
      return;
    }
    if (target?.id === 'yaelMonthSelector') {
      syncStateFromDom(host, yaelState);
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
      return;
    }
    if (target?.id === 'yaelExcelFileInput' && target.files?.[0]) {
      try {
        await importExcel(target.files[0], yaelState);
        refresh?.();
      } catch (error) {
        window.alert(error?.message || 'אירעה שגיאה בקריאת קובץ האקסל.');
      } finally {
        target.value = '';
      }
    }
  });

  host.addEventListener('click', async (event) => {
    const addBtn = event.target.closest('[data-yael-add-row]');
    if (addBtn) {
      syncStateFromDom(host, yaelState);
      yaelState.rows.push({ payerKey: '', clientName: '', amount: 0, source: false, details: [] });
      yaelState.dirty = true;
      yaelState.focusNewClientRow = true;
      refresh?.();
      return;
    }
    const removeBtn = event.target.closest('[data-yael-remove-row]');
    if (removeBtn) {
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

    if (event.target.closest('[data-yael-import-excel]')) {
      const status = host.querySelector('[data-yael-status]');
      if (status && !yaelState.loadError) {
        status.textContent = `ייבוא אקסל: ${EXCEL_IMPORT_HINT}`;
        status.classList.remove('is-error');
      }
      host.querySelector('#yaelExcelFileInput')?.click();
      return;
    }

    if (event.target.closest('[data-yael-toggle-history]')) {
      yaelState.historyOpen = !yaelState.historyOpen;
      if (yaelState.historyOpen && api.financeYaelCommissionDocuments) {
        try { yaelState.history = await api.financeYaelCommissionDocuments(); }
        catch (error) { yaelState.loadError = error?.message || 'טעינת היסטוריה נכשלה'; }
      }
      refresh?.();
      return;
    }
    if (event.target.closest('[data-yael-toggle-detail]')) {
      yaelState.detailOpen = !yaelState.detailOpen;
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
          title: 'יעל אביב - אישור ביצוע'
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
    if (event.target.closest('[data-yael-refresh]')) {
      syncStateFromDom(host, yaelState);
      await loadYaelMonth(api, yaelState, { forceConfirm: false, root: host });
      refresh?.();
      return;
    }

    const historyBtn = event.target.closest('[data-yael-open-history]');
    if (historyBtn) {
      const id = historyBtn.getAttribute('data-yael-open-history');
      const doc = (yaelState.history || []).find((item) => String(item.id) === String(id));
      if (!doc) return;
      if (yaelState.dirty && !window.confirm('יש שינויים שלא נשמרו. לפתוח מסמך מההיסטוריה?')) return;
      applySavedDocument(yaelState, doc);
      refresh?.();
      return;
    }

    if (event.target.closest('[data-yael-save-draft]')) {
      syncStateFromDom(host, yaelState);
      try {
        const saved = await api.financeYaelSaveCommissionDocument(buildSavePayload(yaelState, 'draft'));
        applySavedDocument(yaelState, saved);
        yaelState.history = await api.financeYaelCommissionDocuments();
        yaelState.message = 'הטיוטה נשמרה.';
      } catch (error) {
        yaelState.loadError = error?.message || 'שמירת טיוטה נכשלה';
      }
      refresh?.();
      return;
    }

    if (event.target.closest('[data-yael-save-final]')) {
      syncStateFromDom(host, yaelState);
      let supersedeExisting = false;
      try {
        const saved = await api.financeYaelSaveCommissionDocument(buildSavePayload(yaelState, 'final', { supersedeExisting }));
        applySavedDocument(yaelState, saved);
        yaelState.history = await api.financeYaelCommissionDocuments();
        yaelState.message = `אישור סופי נשמר (גרסה ${saved.version}).`;
      } catch (error) {
        if (String(error?.message || '').includes('yael_commission_final_exists')) {
          const ok = window.confirm('כבר קיים אישור סופי לחודש זה. לשמור גרסה חדשה ולהחליף את הפעיל?');
          if (!ok) return;
          try {
            const saved = await api.financeYaelSaveCommissionDocument(buildSavePayload(yaelState, 'final', { supersedeExisting: true }));
            applySavedDocument(yaelState, saved);
            yaelState.history = await api.financeYaelCommissionDocuments();
            yaelState.message = `אישור סופי חדש נשמר (גרסה ${saved.version}).`;
          } catch (inner) {
            yaelState.loadError = inner?.message || 'שמירת אישור סופי נכשלה';
          }
        } else {
          yaelState.loadError = error?.message || 'שמירת אישור סופי נכשלה';
        }
      }
      refresh?.();
    }
  });
}

export async function ensureYaelCommissionsLoaded(data, api, { force = false } = {}) {
  if (!data.yaelCommissions) data.yaelCommissions = createYaelCommissionsState();
  const yaelState = data.yaelCommissions;
  if (!force && yaelState.lastLoadedFingerprint && !yaelState.loadError && !yaelState.dirty) return yaelState;
  await loadYaelMonth(api, yaelState, { forceConfirm: true });
  return yaelState;
}
