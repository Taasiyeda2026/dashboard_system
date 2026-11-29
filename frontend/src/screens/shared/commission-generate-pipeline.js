import {
  buildCommissionCertificateHtml,
  ensureCommissionPdfDocumentHtml
} from './commission-certificate-print.js';

/**
 * End-to-end generate: Chromium PDF → SharePoint upload → DB complete.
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
    pdfBlob = await api.requestCommissionFinalPdf({ documentHtml: html });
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
