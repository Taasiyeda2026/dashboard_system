import {
  buildCommissionCertificateHtml,
  commissionCertificateHtmlToPdfBlob,
  ensureCommissionPdfDocumentHtml
} from './commission-certificate-print.js';

/** Map Edge/RPC failure codes to operator-facing Hebrew messages. */
export function formatCommissionGenerateError(error) {
  const raw = String(error?.message || error || '').trim();
  if (!raw) return 'הפקת אישור הביצוע נכשלה.';
  if (/html_raster_pdf_|tainted-canvas|SecurityError/i.test(raw)) {
    return 'יצירת ה-PDF נכשלה במנגנון הרסטריזציה (כמו הצעות מחיר). בדקו לוגו/חתימה כ־data URL.';
  }
  if (raw.startsWith('browserless_not_configured')) {
    return 'יצירת ה-PDF נכשלה: שירות Browserless אינו מוגדר בשרת (חסר BROWSERLESS_URL או BROWSERLESS_TOKEN).';
  }
  if (raw.startsWith('browserless_url_invalid')) {
    return 'יצירת ה-PDF נכשלה: כתובת Browserless אינה תקינה.';
  }
  if (/chromium_pdf_http_/i.test(raw)) {
    return `יצירת ה-PDF נכשלה בשרת Chromium (${raw.replace(/^chromium_pdf_http_/, 'HTTP ')}).`;
  }
  if (/chromium_pdf_invalid|commission_pdf_invalid|html_raster_pdf_signature_invalid/i.test(raw)) {
    return 'יצירת ה-PDF נכשלה: התקבל קובץ שאינו PDF תקין.';
  }
  if (/commission_pdf_missing_html|html_raster_pdf_missing_html/i.test(raw)) {
    return 'יצירת ה-PDF נכשלה: חסר מסמך HTML להדפסה.';
  }
  if (/commission_pdf_connection_failed|Failed to send a request to the Edge Function/i.test(raw)) {
    return 'יצירת ה-PDF נכשלה: אין חיבור לפונקציית השרת.';
  }
  if (/commission_sharepoint|sharepoint_/i.test(raw)) {
    return `שמירה ב-SharePoint נכשלה: ${raw}`;
  }
  if (/Edge Function returned a non-2xx status code/i.test(raw)) {
    return 'יצירת ה-PDF נכשלה בפונקציית השרת. בדקו את לוג commission-final-pdf.';
  }
  return raw;
}

/**
 * End-to-end generate: Chromium A4 PDF (same engine as proposals) → SharePoint → DB complete.
 * Begin RPC must already have allocated version + draft row.
 */
export async function finalizeCommissionGeneration({
  api,
  kind,
  beginDoc,
  documentHtml,
  completeRpc
}) {
  const fileName = String(beginDoc?.final_pdf_file_name || '').trim();
  if (!beginDoc?.id || !fileName) throw new Error('commission_generate_begin_incomplete');

  const html = ensureCommissionPdfDocumentHtml(documentHtml);
  let pdfBlob;
  try {
    // Same Acrobat-safe JPEG-page pipeline as proposal final PDFs (not Chromium text PDF).
    pdfBlob = await commissionCertificateHtmlToPdfBlob(html, {
      contextId: `${kind || 'commission'}-${fileName}`
    });
  } catch (error) {
    await completeRpc({
      id: beginDoc.id,
      ok: false,
      error: error?.message || 'commission_pdf_failed'
    }).catch(() => {});
    throw error;
  }

  let uploaded;
  try {
    uploaded = await api.uploadCommissionSharepointPdf({
      pdfBlob,
      fileName,
      mode: 'create'
    });
  } catch (error) {
    await completeRpc({
      id: beginDoc.id,
      ok: false,
      error: error?.message || 'commission_sharepoint_failed'
    }).catch(() => {});
    throw error;
  }

  const completed = await completeRpc({
    id: beginDoc.id,
    ok: true,
    sharepointDriveId: uploaded.sharepointDriveId,
    sharepointItemId: uploaded.sharepointItemId,
    sharepointWebUrl: uploaded.sharepointWebUrl,
    finalPdfFileName: fileName,
    documentHtmlSnapshot: html
  });

  if (String(completed?.sharepoint_status || '') !== 'stored') {
    throw new Error(completed?.sharepoint_error || 'commission_sharepoint_not_stored');
  }
  return { doc: completed, html, pdfBlob };
}

export function buildUnsignedCertificateHtml({
  documentEl,
  rootClass,
  styles,
  noPrintSelector,
  title
}) {
  return buildCommissionCertificateHtml({
    documentEl,
    rootClass,
    styles,
    noPrintSelector,
    title,
    signatureImageUrl: ''
  });
}
