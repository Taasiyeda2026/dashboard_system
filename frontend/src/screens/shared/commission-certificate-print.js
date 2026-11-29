/**
 * Isolated A4 print for finance commission certificates.
 * Opens a dedicated print window so dashboard chrome/sidebar/viewport never affect page size.
 */

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDateInputValue(value) {
  const raw = String(value || '').trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return raw;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function staticizeFields(clone) {
  clone.querySelectorAll('input, textarea, select').forEach((el) => {
    if (el.type === 'checkbox' || el.type === 'radio' || el.type === 'file' || el.type === 'hidden') {
      el.remove();
      return;
    }
    const span = clone.ownerDocument.createElement('span');
    span.className = 'commission-print-value';
    const value = el.type === 'date' ? formatDateInputValue(el.value) : (el.value || '');
    span.textContent = value;
    el.replaceWith(span);
  });
}

function stripChrome(clone, noPrintSelector) {
  clone.querySelectorAll(noPrintSelector).forEach((node) => node.remove());
  clone.querySelectorAll('[hidden], .hidden').forEach((node) => {
    if (node.classList?.contains('hidden') || node.hasAttribute('hidden')) node.remove();
  });
}

function buildPrintCss(documentStyles) {
  return `
${documentStyles}

@page {
  size: A4 portrait;
  margin: 0;
}

html, body {
  margin: 0 !important;
  padding: 0 !important;
  width: 210mm !important;
  background: #fff !important;
  color: #34495e !important;
  direction: rtl !important;
  -webkit-print-color-adjust: exact !important;
  print-color-adjust: exact !important;
}

body {
  font-family: Arial, "Segoe UI", system-ui, sans-serif !important;
}

.commission-print-shell {
  width: 210mm;
  min-height: 297mm;
  margin: 0 auto;
  background: #fff;
}

.yael-document-container,
.israa-document-container {
  width: 210mm !important;
  min-height: 297mm !important;
  max-width: none !important;
  margin: 0 !important;
  border-radius: 0 !important;
  overflow: visible !important;
  height: auto !important;
  box-sizing: border-box !important;
  page-break-after: auto;
  break-after: auto;
}

.yael-no-print,
.israa-no-print,
.ds-fin-backbar,
.ds-commission-toolbar,
.ds-commission-table-tools {
  display: none !important;
}

.commission-print-value {
  display: inline-block;
  min-height: 1em;
  border: none !important;
  background: transparent !important;
  padding: 0 !important;
  font: inherit;
  color: inherit;
  text-align: inherit;
  width: 100%;
  box-sizing: border-box;
}

#yaelCollectionsTable th:first-child,
#yaelCollectionsTable td:first-child,
#israaCollectionsTable th:first-child,
#israaCollectionsTable td:first-child {
  display: none !important;
}

#yaelCollectionsTable,
#israaCollectionsTable,
.yael-summary-box,
.israa-summary-box,
.yael-optional-payment-box,
.israa-optional-payment-box {
  width: 72% !important;
}

#yaelCollectionsTable thead,
#israaCollectionsTable thead {
  display: table-header-group !important;
}

#yaelCollectionsTable tr,
#israaCollectionsTable tr,
.yael-summary-box,
.israa-summary-box,
.yael-optional-payment-box,
.israa-optional-payment-box,
.yael-signature-block,
.israa-signature-block {
  page-break-inside: avoid;
  break-inside: avoid;
}

.yael-signature-block,
.israa-signature-block {
  position: relative !important;
  left: auto !important;
  bottom: auto !important;
  transform: none !important;
  margin: 18mm auto 8mm !important;
}

.yael-total-row td,
.israa-total-row td,
.yael-summary-box .total-row td,
.israa-summary-box .total-row td {
  -webkit-print-color-adjust: exact !important;
  print-color-adjust: exact !important;
}
`;
}

/**
 * @param {object} options
 * @param {Element} options.documentEl certificate DOM node
 * @param {string} options.rootClass e.g. yael-commissions-root
 * @param {string} options.styles scoped document CSS
 * @param {string} [options.noPrintSelector]
 * @param {string} [options.title]
 */
export function printCommissionCertificate({
  documentEl,
  rootClass,
  styles,
  noPrintSelector = '.yael-no-print, .israa-no-print',
  title = 'אישור ביצוע'
}) {
  if (!documentEl) throw new Error('commission_print_missing_document');

  const clone = documentEl.cloneNode(true);
  stripChrome(clone, noPrintSelector);
  staticizeFields(clone);

  const html = `<!doctype html>
<html lang="he" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>${buildPrintCss(styles)}</style>
</head>
<body>
  <div class="commission-print-shell">
    <div class="${escapeHtml(rootClass)}" dir="rtl">${clone.outerHTML}</div>
  </div>
</body>
</html>`;

  const name = `commission-print-${Date.now()}`;
  const printWindow = window.open('', name, 'popup=yes,width=920,height=1200');
  if (!printWindow) throw new Error('commission_print_popup_blocked');
  try { printWindow.opener = null; } catch { /* ignore */ }
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();

  const triggerPrint = () => {
    try { printWindow.focus(); } catch { /* ignore */ }
    try { printWindow.print(); } catch { /* ignore */ }
  };

  if (printWindow.document.readyState === 'complete') {
    setTimeout(triggerPrint, 120);
  } else {
    printWindow.addEventListener('load', () => setTimeout(triggerPrint, 120), { once: true });
  }
  return printWindow;
}

export const COMMISSION_PLUS_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
