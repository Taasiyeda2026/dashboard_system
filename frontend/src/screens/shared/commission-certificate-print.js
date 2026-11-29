/**
 * Isolated A4 print for finance commission certificates.
 * Opens a dedicated print window so dashboard chrome/sidebar/viewport never affect page size.
 */

/** 1.5× previous commission signature box (was 160×64). Shared by screen + print/PDF. */
export const COMMISSION_SIGNATURE_MAX_WIDTH_PX = 240;
export const COMMISSION_SIGNATURE_MAX_HEIGHT_PX = 96;
export const COMMISSION_SIGNATURE_IMAGE_STYLE = `display:block;margin:0 auto 6px;max-width:${COMMISSION_SIGNATURE_MAX_WIDTH_PX}px;max-height:${COMMISSION_SIGNATURE_MAX_HEIGHT_PX}px;`;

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
  // Dedicated actions column must be removed as whole cells — never via :first-child.
  clone.querySelectorAll('.commission-actions-col').forEach((node) => node.remove());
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
.ds-commission-table-tools,
.commission-actions-col {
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
  overflow-wrap: anywhere;
  word-break: break-word;
  white-space: normal;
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
}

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
export function buildCommissionCertificateHtml({
  documentEl,
  rootClass,
  styles,
  noPrintSelector = '.yael-no-print, .israa-no-print',
  title = 'אישור ביצוע',
  signatureImageUrl = ''
}) {
  if (!documentEl) throw new Error('commission_print_missing_document');

  const clone = documentEl.cloneNode(true);
  stripChrome(clone, noPrintSelector);
  staticizeFields(clone);
  if (signatureImageUrl) {
    const block = clone.querySelector('.yael-signature-block, .israa-signature-block');
    if (block && !block.querySelector('img[data-commission-signature]')) {
      const img = clone.ownerDocument.createElement('img');
      img.setAttribute('data-commission-signature', '1');
      img.src = signatureImageUrl;
      img.alt = 'חתימה';
      img.style.cssText = COMMISSION_SIGNATURE_IMAGE_STYLE;
      block.insertBefore(img, block.firstChild);
    }
  }

  return `<!doctype html>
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
}

export function printCommissionCertificate(options) {
  const html = buildCommissionCertificateHtml(options);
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

/**
 * Render the frozen certificate HTML to a single/multi-page A4 PDF blob.
 * Uses canvas + pdf-lib so the signed file matches the transferred document.
 */
export async function commissionCertificateHtmlToPdfBlob(fullHtml) {
  const { PDFDocument } = await import('pdf-lib');
  const width = 794;
  const pageHeight = 1123;
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;right:-10000px;top:0;width:${width}px;background:#fff;z-index:-1`;
  document.body.appendChild(host);
  try {
    const parsed = new DOMParser().parseFromString(fullHtml, 'text/html');
    const shell = parsed.body?.querySelector('.commission-print-shell') || parsed.body;
    host.innerHTML = shell?.innerHTML || '';
    await document.fonts?.ready;
    await Promise.all(Array.from(host.querySelectorAll('img')).map((img) => {
      if (img.complete) return Promise.resolve();
      return new Promise((resolve) => {
        img.onload = () => resolve();
        img.onerror = () => resolve();
      });
    }));
    const height = Math.max(pageHeight, Math.ceil(host.scrollHeight));
    const pdf = await PDFDocument.create();
    for (let top = 0; top < height; top += pageHeight) {
      const canvas = document.createElement('canvas');
      canvas.width = width * 2;
      canvas.height = pageHeight * 2;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('commission_pdf_canvas_unavailable');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(2, 2);
      // html2canvas is unavailable; draw via SVG foreignObject of the host slice.
      const wrapper = document.createElement('div');
      wrapper.style.cssText = `width:${width}px;height:${pageHeight}px;overflow:hidden;background:#fff;direction:rtl`;
      const content = host.cloneNode(true);
      content.style.cssText = `position:relative;transform:translateY(-${top}px);width:${width}px;background:#fff;direction:rtl`;
      wrapper.appendChild(content);
      const serialized = new XMLSerializer().serializeToString(wrapper);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${pageHeight}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml">${serialized}</div></foreignObject></svg>`;
      const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
      try {
        const image = new Image();
        image.decoding = 'async';
        await new Promise((resolve, reject) => {
          image.onload = () => resolve();
          image.onerror = () => reject(new Error('commission_pdf_svg_load_failed'));
          image.src = url;
        });
        ctx.drawImage(image, 0, 0, width, pageHeight);
      } finally {
        URL.revokeObjectURL(url);
      }
      const jpegBytes = await new Promise((resolve, reject) => {
        canvas.toBlob(async (blob) => {
          if (!blob) return reject(new Error('commission_pdf_jpeg_empty'));
          resolve(new Uint8Array(await blob.arrayBuffer()));
        }, 'image/jpeg', 0.92);
      });
      const page = pdf.addPage([595.28, 841.89]);
      const embedded = await pdf.embedJpg(jpegBytes);
      page.drawImage(embedded, { x: 0, y: 0, width: 595.28, height: 841.89 });
    }
    const bytes = await pdf.save();
    return new Blob([bytes], { type: 'application/pdf' });
  } finally {
    host.remove();
  }
}

export const COMMISSION_PLUS_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
