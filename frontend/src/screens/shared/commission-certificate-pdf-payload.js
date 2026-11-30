/**
 * Structured certificate payload for server-side pdf-lib rendering.
 * Keeps on-screen HTML print templates unchanged; PDF uses the same numbers/labels.
 */
import {
  YAEL_COMMISSION_RATE,
  YAEL_VAT_RATE,
  calculateYaelPaymentTotals,
  collectionsTotalFromRows,
  formatDisplayDate,
  formatMoney,
  monthDateRange
} from '../yael-commissions/yael-commissions-logic.js';
import {
  ISRAA_COMMISSION_RATE,
  calculateIsraaCommissionTotals
} from '../israa-commissions/israa-commissions-logic.js';

import { YAEL_COMMISSION_LOGO_DATA_URL } from '../yael-commissions/logo-data-url.js';

export const COMMISSION_ORG_LINES = Object.freeze([
  'תעשיידע - תעשייה למען חינוך מתקדם',
  'ע"ר 580210094'
]);

export const COMMISSION_SIGNATURE_LABEL = 'עידן נחום, סמנכ"ל כספים';
export const COMMISSION_LOGO_DATA_URL = YAEL_COMMISSION_LOGO_DATA_URL;

function rowPayload(rows = []) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    clientName: String(row?.clientName || row?.client_name || '').trim() || '—',
    amountLabel: formatMoney(row?.amount)
  }));
}

function dateRangeLabel(monthKey) {
  const range = monthDateRange(monthKey);
  if (!range) return '';
  return `${formatDisplayDate(range.start)} – ${formatDisplayDate(range.end)}`;
}

export function buildYaelCertificatePayload(yaelState = {}, { signatureImageDataUrl = '' } = {}) {
  const totals = calculateYaelPaymentTotals({
    collectionsTotal: collectionsTotalFromRows(yaelState.rows),
    paidAmount: yaelState.paidAmount,
    previousBalance: yaelState.previousBalance
  });
  const summary = [
    { label: 'סה"כ גבייה:', value: formatMoney(totals.totalCollections) },
    { label: `עמלה (${Math.round(YAEL_COMMISSION_RATE * 100)}%):`, value: formatMoney(totals.commission) },
    { label: 'שכר בסיס:', value: formatMoney(totals.baseSalary) },
    { label: 'סה"כ לפני מע"מ:', value: formatMoney(totals.beforeVat) },
    { label: `מע"מ (${Math.round(YAEL_VAT_RATE * 100)}%):`, value: formatMoney(totals.vat) },
    { label: 'סה"כ לתשלום:', value: formatMoney(totals.totalWithVat), emphasize: true }
  ];
  if (yaelState.showOptionalPayment) {
    summary.push(
      { label: 'שולם:', value: formatMoney(totals.paidAmount) },
      { label: 'יתרה קודמת:', value: formatMoney(totals.previousBalance) },
      { label: 'סה"כ לתשלום:', value: formatMoney(totals.optionalTotal), emphasize: true }
    );
  }
  return {
    kind: 'yael',
    title: 'יעל אביב - אישור ביצוע',
    orgLines: [...COMMISSION_ORG_LINES],
    documentDateLabel: formatDisplayDate(yaelState.documentDate),
    dateRangeLabel: dateRangeLabel(yaelState.monthKey),
    rows: rowPayload(yaelState.rows),
    summary,
    signatureLabel: COMMISSION_SIGNATURE_LABEL,
    signatureImageDataUrl: String(signatureImageDataUrl || '').trim() || undefined,
    logoDataUrl: COMMISSION_LOGO_DATA_URL
  };
}

export function buildIsraaCertificatePayload(israaState = {}, { signatureImageDataUrl = '' } = {}) {
  const totals = calculateIsraaCommissionTotals({
    collectionsTotal: collectionsTotalFromRows(israaState.rows)
  });
  return {
    kind: 'israa',
    title: 'איסראא – אישור ביצוע',
    orgLines: [...COMMISSION_ORG_LINES],
    documentDateLabel: formatDisplayDate(israaState.documentDate),
    dateRangeLabel: dateRangeLabel(israaState.monthKey),
    rows: rowPayload(israaState.rows),
    summary: [
      { label: 'סה"כ גבייה:', value: formatMoney(totals.totalCollections) },
      {
        label: `סה"כ עמלת גבייה (${Math.round(ISRAA_COMMISSION_RATE * 100)}%):`,
        value: formatMoney(totals.commission),
        emphasize: true
      }
    ],
    signatureLabel: COMMISSION_SIGNATURE_LABEL,
    signatureImageDataUrl: String(signatureImageDataUrl || '').trim() || undefined,
    logoDataUrl: COMMISSION_LOGO_DATA_URL
  };
}

function cellText(cell) {
  if (!cell) return '';
  const input = cell.querySelector?.('input, textarea, select, .commission-print-value');
  if (input) {
    if (input.tagName === 'INPUT' || input.tagName === 'TEXTAREA' || input.tagName === 'SELECT') {
      return String(input.value || '').trim();
    }
    return String(input.textContent || '').trim();
  }
  return String(cell.textContent || '').trim();
}

/**
 * Extract printable rows + summary from the live certificate DOM (sign/mail path).
 * Collection tables have an actions column + client + amount.
 */
export function extractCommissionCertificatePayloadFromDom(documentEl, {
  kind = 'yael',
  title = '',
  documentDateLabel = '',
  dateRangeLabel: rangeLabel = '',
  signatureImageDataUrl = ''
} = {}) {
  const root = documentEl;
  if (!root) throw new Error('commission_pdf_dom_missing');

  const table = root.querySelector('#yaelCollectionsTable, #israaCollectionsTable');
  const rows = [];
  table?.querySelectorAll('tbody tr').forEach((tr) => {
    const cells = [...tr.querySelectorAll('td')].filter(
      (td) => !td.classList.contains('commission-actions-col')
    );
    if (cells.length < 2) return;
    const clientName = cellText(cells[0]);
    const amountRaw = cellText(cells[1]);
    if (!clientName && !amountRaw) return;
    rows.push({
      clientName: clientName || '—',
      amountLabel: amountRaw.includes('₪') ? amountRaw : (amountRaw ? `${amountRaw} ₪` : '0.00 ₪')
    });
  });

  const summary = [];
  root.querySelectorAll('.yael-summary-box tr, .israa-summary-box tr').forEach((tr) => {
    if (tr.closest('.hidden, [hidden]')) return;
    const cells = tr.querySelectorAll('td');
    if (cells.length < 2) return;
    summary.push({
      label: cellText(cells[0]) || '—',
      value: cellText(cells[1]) || '—',
      emphasize: tr.classList.contains('total-row')
    });
  });

  const dateEl = root.querySelector('#yaelManualDate, #israaManualDate');
  const dateText = documentDateLabel
    || formatDisplayDate(dateEl?.value)
    || cellText(dateEl);

  const rangeEl = root.querySelector('#yaelDateDisplay, #israaDateDisplay, .yael-date-range, .israa-date-range');
  const resolvedRange = rangeLabel || String(rangeEl?.textContent || '').trim();

  return {
    kind: kind === 'israa' ? 'israa' : 'yael',
    title: title || (kind === 'israa' ? 'איסראא – אישור ביצוע' : 'יעל אביב - אישור ביצוע'),
    orgLines: [...COMMISSION_ORG_LINES],
    documentDateLabel: dateText,
    dateRangeLabel: resolvedRange,
    rows: rows.length ? rows : [{ clientName: '—', amountLabel: '0.00 ₪' }],
    summary,
    signatureLabel: COMMISSION_SIGNATURE_LABEL,
    signatureImageDataUrl: String(signatureImageDataUrl || '').trim() || undefined,
    logoDataUrl: COMMISSION_LOGO_DATA_URL
  };
}
