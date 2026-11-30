import {
  buildCommissionCertificateHtml,
  commissionCertificateToPdfBlob,
  ensureCommissionPdfDocumentHtml
} from './commission-certificate-print.js';

/** Map Edge/RPC failure codes to operator-facing Hebrew messages. */
export function formatCommissionGenerateError(error) {
  const raw = String(error?.message || error || '').trim();
  if (!raw) return 'הפקת אישור הביצוע נכשלה.';
  if (/missing_certificate|invalid_certificate|commission_pdf_missing_certificate/i.test(raw)) {
    return 'יצירת ה-PDF נכשלה: חסר מטען מסמך מובנה להפקה וקטורית.';
  }
  if (/pdf_font_|pdf_logo_|embedFont|fontkit/i.test(raw)) {
    return 'יצירת ה-PDF נכשלה בטעינת גופן או לוגו בשרת.';
  }
  if (raw.startsWith('browserless_not_configured')) {
    return 'יצירת ה-PDF נכשלה: שירות Browserless אינו מוגדר בשרת (חסר BROWSERLESS_URL או BROWSERLESS_TOKEN).';
  }
  if (/chromium_pdf_http_|html_raster_pdf_/i.test(raw)) {
    return 'יצירת ה-PDF נכשלה במנגנון ישן. רעננו את הדף ונסו שוב.';
  }
  if (/chromium_pdf_invalid|commission_pdf_invalid/i.test(raw)) {
    return 'יצירת ה-PDF נכשלה: התקבל קובץ שאינו PDF תקין.';
  }
  if (/commission_pdf_missing_html/i.test(raw)) {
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
 * End-to-end generate: native pdf-lib A4 PDF → SharePoint → DB complete.
 * Begin RPC must already have allocated version + draft row.
 */
export async function finalizeCommissionGeneration({
  api,
  kind,
  beginDoc,
  documentHtml,
  certificate,
  completeRpc
}) {
  const fileName = String(beginDoc?.final_pdf_file_name || '').trim();
  if (!beginDoc?.id || !fileName) throw new Error('commission_generate_begin_incomplete');

  const html = ensureCommissionPdfDocumentHtml(documentHtml);
  let pdfBlob;
  try {
    pdfBlob = await commissionCertificateToPdfBlob(certificate);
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
