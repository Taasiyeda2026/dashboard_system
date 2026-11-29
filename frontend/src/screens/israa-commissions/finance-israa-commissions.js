import { YAEL_COMMISSION_LOGO_DATA_URL } from '../yael-commissions/logo-data-url.js';
import { ISRAA_COMMISSION_STYLES } from './israa-commissions-styles.js';
import {
  COMMISSION_PLUS_ICON,
  printCommissionCertificate
} from '../shared/commission-certificate-print.js';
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

const EXCEL_IMPORT_HINT = 'עמודת A = שם לקוח, עמודת B = סכום גבייה';

function emptyDraftState(now = new Date()) {
  const today = israelDateParts(now).ymd;
  return {
    monthKey: defaultYaelMonthKey(now),
    documentDate: today,
    rows: [{ payerKey: '', clientName: '', amount: 0, source: true, details: [] }],
    autoRows: [],
    reviewItems: [],
    sourceLines: [],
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

export function applyIsraaContextToState(israaState, context) {
  const built = buildIsraaCollectionFromReceipts({
    receipts: context?.receipts || [],
    allocations: context?.allocations || [],
    activityDomainByRowId: activityDomainMap(context?.activities || []),
    monthKey: israaState.monthKey
  });
  const autoRows = (built.rows || []).map((row) => ({
    payerKey: row.payerKey,
    clientName: row.payerName || row.clientName || '',
    amount: roundMoney(row.amount),
    source: true,
    details: row.details || []
  }));
  israaState.rows = autoRows.length
    ? autoRows
    : [{ payerKey: '', clientName: '', amount: 0, source: true, details: [] }];
  israaState.autoRows = autoRows;
  israaState.reviewItems = built.reviewItems || [];
  israaState.sourceLines = built.sourceLines || [];
  israaState.dirty = false;
  israaState.loadedFromHistory = false;
  israaState.lastLoadedFingerprint = fingerprintRows(israaState.rows);
  israaState.loadError = '';
  israaState.message = autoRows.length
    ? `נטענו ${autoRows.length} לקוחות מחודש הגבייה.`
    : 'לא נמצאו תקבולים מזכים בחודש שנבחר.';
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

function historyPanelHtml(israaState) {
  if (!israaState.historyOpen) return '';
  const items = Array.isArray(israaState.history) ? israaState.history : [];
  return `<div class="israa-side-panel israa-no-print">
    <h3>היסטוריית אישורי ביצוע</h3>
    ${items.length ? `<ul class="israa-history-list">
      ${items.map((doc) => {
        const period = `${String(doc.period_month).padStart(2, '0')}/${doc.period_year}`;
        const status = doc.status === 'final' ? 'סופי' : doc.status === 'draft' ? 'טיוטה' : 'הוחלף';
        return `<li><button type="button" data-israa-open-history="${escapeHtmlText(doc.id)}">
          ${escapeHtmlText(period)} · ${escapeHtmlText(status)} · גרסה ${escapeHtmlText(doc.version)}
        </button></li>`;
      }).join('')}
    </ul>` : '<div class="israa-hint-text">אין מסמכים שמורים עדיין.</div>'}
  </div>`;
}

function detailPanelHtml(israaState) {
  if (!israaState.detailOpen) return '';
  const lines = Array.isArray(israaState.sourceLines) ? israaState.sourceLines : [];
  const reviews = Array.isArray(israaState.reviewItems) ? israaState.reviewItems : [];
  return `<div class="israa-side-panel israa-no-print">
    <h3>פירוט תקבולים מזכים (לא מודפס)</h3>
    ${lines.length ? `<table>
      <thead><tr><th>לקוח</th><th>סכום</th><th>תחום</th><th>תאריך</th></tr></thead>
      <tbody>
        ${lines.map((line) => `<tr>
          <td>${escapeHtmlText(line.payerName || '')}</td>
          <td>${escapeHtmlText(formatMoney(line.amount))}</td>
          <td>${escapeHtmlText(line.activityDomain || '—')}</td>
          <td>${escapeHtmlText(formatDisplayDate(line.receivedDate))}</td>
        </tr>`).join('')}
      </tbody>
    </table>` : '<div class="israa-hint-text">אין פירוט תקבולים לחודש זה.</div>'}
    ${reviews.length ? `<h3 style="margin-top:12px">לבירור</h3>
      <table><thead><tr><th>לקוח</th><th>סכום</th><th>סיבה</th></tr></thead>
      <tbody>${reviews.map((item) => `<tr>
        <td>${escapeHtmlText(item.payerName || '')}</td>
        <td>${escapeHtmlText(formatMoney(item.amount))}</td>
        <td>${escapeHtmlText(item.reason || '')}</td>
      </tr>`).join('')}</tbody></table>` : ''}
  </div>`;
}

export function israaCommissionsViewHtml(backBarHtml, israaState = createIsraaCommissionsState()) {
  const monthOptions = buildYaelMonthOptions();
  const range = monthDateRange(israaState.monthKey);
  const rows = Array.isArray(israaState.rows) && israaState.rows.length
    ? israaState.rows
    : [{ payerKey: '', clientName: '', amount: 0 }];
  const totals = calculateIsraaCommissionTotals({
    collectionsTotal: collectionsTotalFromRows(rows)
  });
  const statusText = israaState.loadError
    ? israaState.loadError
    : (israaState.loading ? 'טוען נתוני גבייה…' : (israaState.message || ''));

  return `${backBarHtml('עמלות איסראא')}
  <style>${ISRAA_COMMISSION_STYLES}</style>
  <div class="israa-commissions-root" dir="rtl" data-israa-commissions-root>
    <div class="ds-commission-toolbar ds-fin-att-toolbar israa-no-print" role="toolbar" aria-label="פעולות עמלות איסראא">
      <label class="ds-fin-att-field">חודש גבייה
        <select id="israaMonthSelector" class="ds-input" aria-label="חודש גבייה">
          ${monthOptions.map((option) => `
            <option value="${escapeHtmlText(option.key)}" ${option.key === israaState.monthKey ? 'selected' : ''}>
              ${escapeHtmlText(option.label)}
            </option>`).join('')}
        </select>
      </label>
      <button type="button" class="ds-btn ds-btn--sm" data-israa-refresh>עדכון נתוני גבייה</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-israa-import-excel title="${escapeHtmlText(EXCEL_IMPORT_HINT)}">ייבוא אקסל</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-israa-export-excel>ייצוא לאקסל</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-israa-print>הדפסה A4</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-israa-save-draft>שמירת טיוטה</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-israa-save-final>שמירת אישור סופי</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-israa-toggle-history>היסטוריה</button>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-israa-toggle-detail>פירוט תקבולים</button>
      <input type="file" id="israaExcelFileInput" class="israa-file-input-hidden" accept=".xlsx,.xls" tabindex="-1" aria-hidden="true">
      <span class="israa-status ${israaState.loadError ? 'is-error' : ''}" data-israa-status>${escapeHtmlText(statusText)}</span>
    </div>
    ${historyPanelHtml(israaState)}
    ${detailPanelHtml(israaState)}
    <div class="israa-workspace-doc">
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
    </div>
  </div>`;
}

function buildSavePayload(israaState, status, { supersedeExisting = false } = {}) {
  const parsed = parseMonthKey(israaState.monthKey);
  const totals = calculateIsraaCommissionTotals({
    collectionsTotal: collectionsTotalFromRows(israaState.rows)
  });
  return {
    id: israaState.activeDocument?.id || undefined,
    periodMonth: `${parsed.year}-${String(parsed.month).padStart(2, '0')}-01`,
    documentDate: israaState.documentDate,
    status,
    supersedeExisting,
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
  israaState.dirty = false;
  israaState.message = doc.status === 'final'
    ? `נטען אישור סופי גרסה ${doc.version}.`
    : 'נטענה טיוטה שמורה.';
  return israaState;
}

async function loadIsraaMonth(api, israaState, { forceConfirm = false } = {}) {
  if (israaState.dirty && forceConfirm !== true) {
    const ok = window.confirm('יש שינויים שלא נשמרו. לטעון מחדש את נתוני הגבייה ולדרוס את השינויים הידניים?');
    if (!ok) return false;
  }
  israaState.loading = true;
  israaState.loadError = '';
  try {
    const parsed = parseMonthKey(israaState.monthKey);
    const context = await api.financeIsraaCommissionContext(`${parsed.year}-${String(parsed.month).padStart(2, '0')}-01`);
    if (!context || !Array.isArray(context.receipts) || !Array.isArray(context.allocations)) {
      throw new Error('תשובת השרת אינה תקינה');
    }
    applyIsraaContextToState(israaState, context);
    if (typeof api.financeIsraaCommissionDocuments === 'function') {
      israaState.history = await api.financeIsraaCommissionDocuments();
    }
    return true;
  } catch (error) {
    israaState.loadError = error?.message || 'טעינת תקבולים נכשלה. לא מוצגים נתוני אפס.';
    israaState.message = '';
    return false;
  } finally {
    israaState.loading = false;
  }
}

async function importExcel(file, israaState) {
  const XLSX = await import('xlsx');
  const workbook = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { header: 1, defval: '' });
  const imported = [];
  rows.forEach((row, index) => {
    const clientName = row[0];
    const amount = row[1];
    const isHeader = index === 0 && (String(clientName).includes('שם') || String(amount).includes('סכום'));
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
  israaState.rows = imported;
  israaState.dirty = true;
  israaState.message = `נטענו בהצלחה ${imported.length} שורות מהאקסל.`;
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

export function bindIsraaCommissions({ root, data, api, refresh }) {
  const host = root?.querySelector?.('[data-israa-commissions-root]');
  if (!host || !data) return;
  if (!data.israaCommissions) data.israaCommissions = createIsraaCommissionsState();
  const israaState = data.israaCommissions;

  if (israaState.focusNewClientRow) {
    israaState.focusNewClientRow = false;
    queueMicrotask(() => {
      const inputs = host.querySelectorAll('[data-israa-client]');
      inputs[inputs.length - 1]?.focus?.();
    });
  }

  const markDirty = () => {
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
      syncStateFromDom(host, israaState);
      if (israaState.dirty) {
        const ok = window.confirm('יש שינויים שלא נשמרו בחודש הנוכחי. להחליף חודש ולדרוס אותם?');
        if (!ok) { target.value = israaState.monthKey; return; }
      }
      israaState.monthKey = target.value;
      israaState.dirty = false;
      israaState.activeDocument = null;
      await loadIsraaMonth(api, israaState, { forceConfirm: true });
      refresh?.();
      return;
    }
    if (target?.id === 'israaExcelFileInput' && target.files?.[0]) {
      try {
        await importExcel(target.files[0], israaState);
        refresh?.();
      } catch (error) {
        window.alert(error?.message || 'אירעה שגיאה בקריאת קובץ האקסל.');
      } finally {
        target.value = '';
      }
    }
  });

  host.addEventListener('click', async (event) => {
    if (event.target.closest('[data-israa-add-row]')) {
      syncStateFromDom(host, israaState);
      israaState.rows.push({ payerKey: '', clientName: '', amount: 0, source: false, details: [] });
      israaState.dirty = true;
      israaState.focusNewClientRow = true;
      refresh?.();
      return;
    }
    if (event.target.closest('[data-israa-remove-row]')) {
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
    if (event.target.closest('[data-israa-import-excel]')) {
      const status = host.querySelector('[data-israa-status]');
      if (status && !israaState.loadError) {
        status.textContent = `ייבוא אקסל: ${EXCEL_IMPORT_HINT}`;
        status.classList.remove('is-error');
      }
      host.querySelector('#israaExcelFileInput')?.click();
      return;
    }
    if (event.target.closest('[data-israa-toggle-history]')) {
      israaState.historyOpen = !israaState.historyOpen;
      if (israaState.historyOpen && api.financeIsraaCommissionDocuments) {
        try { israaState.history = await api.financeIsraaCommissionDocuments(); }
        catch (error) { israaState.loadError = error?.message || 'טעינת היסטוריה נכשלה'; }
      }
      refresh?.();
      return;
    }
    if (event.target.closest('[data-israa-toggle-detail]')) {
      israaState.detailOpen = !israaState.detailOpen;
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
          title: 'איסראא – אישור ביצוע'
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
    if (event.target.closest('[data-israa-refresh]')) {
      syncStateFromDom(host, israaState);
      await loadIsraaMonth(api, israaState, { forceConfirm: false });
      refresh?.();
      return;
    }
    const historyBtn = event.target.closest('[data-israa-open-history]');
    if (historyBtn) {
      const doc = (israaState.history || []).find((item) => String(item.id) === String(historyBtn.getAttribute('data-israa-open-history')));
      if (!doc) return;
      if (israaState.dirty && !window.confirm('יש שינויים שלא נשמרו. לפתוח מסמך מההיסטוריה?')) return;
      applySavedDocument(israaState, doc);
      refresh?.();
      return;
    }
    if (event.target.closest('[data-israa-save-draft]')) {
      syncStateFromDom(host, israaState);
      try {
        const saved = await api.financeIsraaSaveCommissionDocument(buildSavePayload(israaState, 'draft'));
        applySavedDocument(israaState, saved);
        israaState.history = await api.financeIsraaCommissionDocuments();
        israaState.message = 'הטיוטה נשמרה.';
      } catch (error) {
        israaState.loadError = error?.message || 'שמירת טיוטה נכשלה';
      }
      refresh?.();
      return;
    }
    if (event.target.closest('[data-israa-save-final]')) {
      syncStateFromDom(host, israaState);
      try {
        const saved = await api.financeIsraaSaveCommissionDocument(buildSavePayload(israaState, 'final'));
        applySavedDocument(israaState, saved);
        israaState.history = await api.financeIsraaCommissionDocuments();
        israaState.message = `אישור סופי נשמר (גרסה ${saved.version}).`;
      } catch (error) {
        if (String(error?.message || '').includes('israa_commission_final_exists')) {
          const ok = window.confirm('כבר קיים אישור סופי לחודש זה. לשמור גרסה חדשה ולהחליף את הפעיל?');
          if (!ok) return;
          try {
            const saved = await api.financeIsraaSaveCommissionDocument(buildSavePayload(israaState, 'final', { supersedeExisting: true }));
            applySavedDocument(israaState, saved);
            israaState.history = await api.financeIsraaCommissionDocuments();
            israaState.message = `אישור סופי חדש נשמר (גרסה ${saved.version}).`;
          } catch (inner) {
            israaState.loadError = inner?.message || 'שמירת אישור סופי נכשלה';
          }
        } else {
          israaState.loadError = error?.message || 'שמירת אישור סופי נכשלה';
        }
      }
      refresh?.();
    }
  });
}

export async function ensureIsraaCommissionsLoaded(data, api, { force = false } = {}) {
  if (!data.israaCommissions) data.israaCommissions = createIsraaCommissionsState();
  const israaState = data.israaCommissions;
  if (!force && israaState.lastLoadedFingerprint && !israaState.loadError && !israaState.dirty) return israaState;
  await loadIsraaMonth(api, israaState, { forceConfirm: true });
  return israaState;
}
