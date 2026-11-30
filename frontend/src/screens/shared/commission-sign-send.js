import { hasPermission } from '../../permission-policy.js';
import {
  COMMISSION_SIGNATURE_IMAGE_STYLE,
  buildCommissionCertificateHtml,
  commissionCertificateToPdfBlob,
  ensureCommissionPdfDocumentHtml
} from './commission-certificate-print.js';
import { extractCommissionCertificatePayloadFromDom } from './commission-certificate-pdf-payload.js';
import { escapeHtml } from './html.js';

/** Pre-trimmed stamp (ink near edges) so pdf-lib need not scan pixels on the Edge CPU budget. */
export const COMMISSION_SIGNATURE_IMAGE = 'proposals/signature-idan-nahum-commission.png';
export const COMMISSION_FINAL_PDF_BUCKET = 'commission-final-pdfs';
/** Same Site9 path used by commission-sharepoint Edge Function (עידן - טוני / עמלות - תשפז). */
export const COMMISSION_SHAREPOINT_FOLDER_URL =
  'https://think365orgil.sharepoint.com/Site9/Shared%20Documents/%D7%A2%D7%99%D7%93%D7%9F%20-%20%D7%98%D7%95%D7%A0%D7%99/%D7%A2%D7%9E%D7%9C%D7%95%D7%AA%20-%20%D7%AA%D7%A9%D7%A4%D7%96';
const COMMISSION_PUBLIC_BASE_FALLBACK = 'https://taasiyeda2026.github.io/dashboard_system/';

/** Orange folder shortcut identical to transaction accounts (`ds-fin-transaction-folder-link`). */
export function commissionFolderLinkHtml() {
  return `<a class="ds-fin-transaction-folder-link"
           href="${COMMISSION_SHAREPOINT_FOLDER_URL}" target="_blank" rel="noopener noreferrer"
           title="תיקיית עמלות ב-SharePoint"
           aria-label="פתיחת תיקיית עמלות ב-SharePoint">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false"><path d="M3.5 6.75A1.75 1.75 0 0 1 5.25 5h4.1c.46 0 .9.18 1.22.5l1.18 1.18c.33.33.77.52 1.24.52h5.76a1.75 1.75 0 0 1 1.75 1.75v7.8a2.25 2.25 0 0 1-2.25 2.25H5.75a2.25 2.25 0 0 1-2.25-2.25v-10Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M3.75 10h16.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </a>`;
}

function dashboardPublicBaseUrl() {
  try {
    const { origin, pathname } = window.location;
    if (String(pathname || '').includes('/dashboard_system')) {
      const root = pathname.slice(0, pathname.indexOf('/dashboard_system') + '/dashboard_system'.length);
      return `${origin}${root.endsWith('/') ? root : `${root}/`}`;
    }
    const base = String(import.meta.env?.BASE_URL || '/');
    return new URL(base, origin).href.replace(/\/?$/, '/');
  } catch {
    return COMMISSION_PUBLIC_BASE_FALLBACK;
  }
}

async function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('commission_signature_data_url_failed'));
    reader.readAsDataURL(blob);
  });
}

/** Embed signature as data URL so Chromium PDF needs no cross-origin image fetch. */
export async function resolveCommissionSignatureImageUrl(imagePath = COMMISSION_SIGNATURE_IMAGE) {
  const path = String(imagePath || COMMISSION_SIGNATURE_IMAGE).trim();
  if (!path) throw new Error('commission_signature_missing');
  if (path.startsWith('data:')) return path;
  const url = path.startsWith('http') ? path : new URL(path, dashboardPublicBaseUrl()).href;
  const response = await fetch(url, { cache: 'force-cache' });
  if (!response.ok) throw new Error(`commission_signature_fetch_failed_${response.status}`);
  return blobToDataUrl(await response.blob());
}

const OVERLAY_ID = 'commission-signature-overlay';

/** Same signer metadata shape used by proposal approval (Idan). */
export function createCommissionApprovalSignatureMeta(now = new Date()) {
  return {
    signer_name: 'עידן נחום, סמנכ״ל כספים',
    signed_at: now.toISOString(),
    signature: { image: COMMISSION_SIGNATURE_IMAGE }
  };
}

export function canSignCommissionDocuments(user) {
  return hasPermission(user, 'approve_proposals_agreements');
}

export function hasSavedCommissionSignature(doc) {
  const meta = doc?.signature_meta && typeof doc.signature_meta === 'object'
    ? doc.signature_meta
    : {};
  const image = String(meta?.signature?.image || '').trim();
  const signedAt = String(meta?.signed_at || '').trim();
  return Boolean(image && signedAt);
}

export function commissionWorkflowFromDoc(doc) {
  const status = String(doc?.status || '').trim();
  if (status === 'pending_signature') return 'pending_signature';
  if (status === 'returned_for_changes') return 'returned_for_changes';
  if (status === 'final' && hasSavedCommissionSignature(doc)) return 'signed';
  return 'editable';
}

/**
 * Match proposals: signature image appears on the live document only after a
 * successful saved approval — never while pending, and never just because the
 * viewer is Idan/admin. Overlay previews pass showInPreview separately.
 */
export function shouldShowCommissionSignatureOnDocument(doc, { showInPreview = false } = {}) {
  if (showInPreview === true) return true;
  const status = String(doc?.status || '').trim();
  if (status !== 'final') return false;
  return hasSavedCommissionSignature(doc);
}

export function pickActiveCommissionDocument(docs = []) {
  const list = (Array.isArray(docs) ? docs : [])
    .filter((d) => {
      const status = String(d?.status || '');
      if (status === 'superseded') return false;
      // Failed generation attempts are archived from the working set.
      if (status === 'draft' && String(d?.sharepoint_status || '') === 'failed') return false;
      return true;
    })
    .slice()
    .sort((a, b) => Number(b?.version || 0) - Number(a?.version || 0));
  // Never auto-open a signed/final certificate — official PDF lives in SharePoint.
  return list.find((d) => d.status === 'pending_signature')
    || list.find((d) => d.status === 'returned_for_changes')
    || list.find((d) => d.status === 'draft' && d.sharepoint_status === 'stored')
    || list.find((d) => d.status === 'draft')
    || null;
}

/** Official SharePoint URL for a stored commission PDF (no regeneration). */
export function commissionSharepointPdfUrl(doc) {
  const url = String(doc?.sharepoint_web_url || '').trim();
  if (!url) return '';
  if (String(doc?.sharepoint_status || '').trim() !== 'stored') return '';
  return url;
}

/**
 * Open the stored SharePoint PDF in a new tab. Never regenerates the document.
 * @returns {{ ok: true, url: string } | { ok: false, error: string }}
 */
export function openCommissionSharepointPdf(doc) {
  const url = commissionSharepointPdfUrl(doc);
  if (!url) {
    return {
      ok: false,
      error: 'קובץ ה-PDF החתום לא נמצא ב-SharePoint או שהקישור אינו תקין.'
    };
  }
  window.open(url, '_blank', 'noopener');
  return { ok: true, url };
}

/** Internal editable/preview surface — not for signed SharePoint finals. */
export function shouldShowCommissionInternalDocument(doc, documentReady = false) {
  if (!documentReady) return false;
  return commissionWorkflowFromDoc(doc) !== 'signed';
}

/**
 * Mirror proposals: Tony transfers; Idan/admin can approve pending docs and also
 * approve directly on an editable document he prepared (no dead-end for canSign).
 */
export function commissionToolbarActionsHtml({
  prefix,
  workflow,
  canSign,
  hasPdf,
  locked,
  showInternalDocument = true
}) {
  const parts = [];
  // Signed SharePoint finals are opened from the history PDF button only.
  if (workflow === 'signed') {
    parts.push(commissionFolderLinkHtml());
    return parts.join('\n      ');
  }

  parts.push(`<button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-${prefix}-export-excel>ייצוא לאקסל</button>`);
  if (showInternalDocument) {
    parts.push(`<button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-${prefix}-print>הדפסה A4</button>`);
  }

  if (workflow === 'editable' && !canSign) {
    parts.push(`<button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-${prefix}-save-draft>שמור טיוטה</button>`);
    parts.push(`<button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-${prefix}-transfer-sign>העברה לחתימה</button>`);
  }
  if (workflow === 'returned_for_changes' && !canSign) {
    parts.push(`<button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-${prefix}-save-draft>שמור טיוטה</button>`);
    parts.push(`<button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-${prefix}-transfer-sign>הגשה מחדש לחתימה</button>`);
  }
  if (canSign && (workflow === 'editable' || workflow === 'pending_signature')) {
    parts.push(`<button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-${prefix}-approve-sign>אישור וחתימה</button>`);
  }
  if (canSign && workflow === 'pending_signature') {
    parts.push(`<button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-${prefix}-return-revision>החזרה לתיקון</button>`);
  }
  // Folder immediately left of approve/transfer (RTL: after those actions in DOM).
  parts.push(commissionFolderLinkHtml());
  if (workflow === 'pending_signature' && !canSign) {
    parts.push('<span class="commission-waiting-hint" data-commission-waiting>המסמך ממתין לחתימה</span>');
  }
  if (workflow === 'returned_for_changes' && !canSign) {
    parts.push('<span class="commission-waiting-hint" data-commission-returned>הוחזר לתיקון — ניתן לערוך ולהגיש מחדש</span>');
  }
  if (locked) {
    parts.push('<span class="commission-locked-hint" hidden></span>');
  }
  void hasPdf;
  return parts.join('\n      ');
}

export function extractCommissionPreviewBody(fullHtml) {
  return String(fullHtml || '')
    .replace(/^[\s\S]*<body[^>]*>/i, '')
    .replace(/<\/body>[\s\S]*$/i, '');
}

export function commissionStatusHint(workflow, { canSign = false, loadError = '', loading = false } = {}) {
  if (loadError) return loadError;
  if (loading) return 'טוען…';
  if (workflow === 'pending_signature' && !canSign) return 'המסמך ממתין לחתימה';
  if (workflow === 'returned_for_changes' && !canSign) return 'הוחזר לתיקון — ניתן לערוך ולהגיש מחדש';
  if (workflow === 'returned_for_changes' && canSign) return 'המסמך הוחזר לתיקון';
  if (workflow === 'signed') return '';
  return '';
}

export function applySignatureImageToDocument(documentEl, show) {
  if (!documentEl) return;
  documentEl.querySelectorAll('img[data-commission-signature]').forEach((node) => node.remove());
  if (!show) return;
  const block = documentEl.querySelector('.yael-signature-block, .israa-signature-block');
  if (!block) return;
  const img = document.createElement('img');
  img.setAttribute('data-commission-signature', '1');
  img.src = COMMISSION_SIGNATURE_IMAGE;
  img.alt = 'חתימה';
  img.style.cssText = COMMISSION_SIGNATURE_IMAGE_STYLE;
  block.insertBefore(img, block.firstChild);
}

export function setCommissionDocumentLocked(root, locked) {
  if (!root) return;
  root.querySelectorAll('input, textarea, select, button[data-yael-add-row], button[data-israa-add-row], button[data-yael-remove-row], button[data-israa-remove-row]')
    .forEach((el) => {
      if (el.closest?.('.ds-commission-toolbar')) return;
      if (el.id?.endsWith('MonthSelector') || el.matches?.('[id$="MonthSelector"]')) return;
      el.disabled = !!locked;
      if (el.tagName === 'BUTTON') el.hidden = !!locked;
    });
  root.querySelectorAll('.ds-commission-table-tools').forEach((el) => {
    el.hidden = !!locked;
  });
}

function removeOverlay(overlay, previousOverflow) {
  overlay?.remove();
  document.body.classList.remove('is-print-preview');
  document.body.style.overflow = previousOverflow || '';
}

export function openCommissionSignatureOverlay({
  title = 'אישור ביצוע',
  previewHtml,
  onConfirm
}) {
  document.getElementById(OVERLAY_ID)?.remove();
  const overlay = document.createElement('div');
  overlay.id = OVERLAY_ID;
  overlay.className = 'proposal-preview-overlay commission-signature-overlay';
  overlay.innerHTML = `
    <div class="proposal-preview-toolbar no-print" data-commission-sign-toolbar>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-commission-sign-cancel>ביטול</button>
      <button type="button" class="ds-btn ds-btn--primary ds-btn--sm" data-commission-sign-confirm>אישור וחתימה</button>
      <span class="ds-pa-preview-client">${escapeHtml(title)}</span>
      <span role="alert" data-commission-sign-error style="display:none;color:#b91c1c;font-weight:700;margin-inline-start:auto"></span>
    </div>
    <div class="proposal-preview-area">${previewHtml}</div>`;
  document.body.appendChild(overlay);
  document.body.classList.add('is-print-preview');
  const previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  overlay.scrollTop = 0;

  return new Promise((resolve) => {
    let saving = false;
    const cancel = overlay.querySelector('[data-commission-sign-cancel]');
    const confirm = overlay.querySelector('[data-commission-sign-confirm]');
    const errorEl = overlay.querySelector('[data-commission-sign-error]');

    const close = (result) => {
      if (saving) return;
      removeOverlay(overlay, previousOverflow);
      resolve(result);
    };

    cancel?.addEventListener('click', () => close(null));
    overlay.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') close(null);
    });

    confirm?.addEventListener('click', async () => {
      if (saving) return;
      saving = true;
      confirm.disabled = true;
      cancel.disabled = true;
      confirm.textContent = 'שומר חתימה…';
      if (errorEl) {
        errorEl.style.display = 'none';
        errorEl.textContent = '';
      }
      try {
        const signatureMeta = createCommissionApprovalSignatureMeta();
        const result = await onConfirm(signatureMeta);
        saving = false;
        removeOverlay(overlay, previousOverflow);
        resolve(result);
      } catch (error) {
        const message = error?.message || 'שמירת החתימה נכשלה';
        if (errorEl) {
          errorEl.textContent = message;
          errorEl.style.display = 'inline';
        }
        saving = false;
        confirm.disabled = false;
        cancel.disabled = false;
        confirm.textContent = 'אישור וחתימה';
      }
    });
  });
}

export async function buildSignedCertificateArtifacts({
  documentEl,
  rootClass,
  styles,
  noPrintSelector,
  title
}) {
  const signatureImageUrl = await resolveCommissionSignatureImageUrl(COMMISSION_SIGNATURE_IMAGE);
  const rawHtml = buildCommissionCertificateHtml({
    documentEl,
    rootClass,
    styles,
    noPrintSelector,
    title,
    signatureImageUrl
  });
  const html = ensureCommissionPdfDocumentHtml(rawHtml, dashboardPublicBaseUrl());
  const kind = rootClass?.includes('israa') ? 'israa' : 'yael';
  const certificate = extractCommissionCertificatePayloadFromDom(documentEl, {
    kind,
    title,
    signatureImageDataUrl: signatureImageUrl
  });
  // Native vector pdf-lib (transaction-accounts Hebrew technique). On failure
  // callers must not mark the document signed or ready-to-send.
  const pdfBlob = await commissionCertificateToPdfBlob(certificate);
  if (!(pdfBlob instanceof Blob) || pdfBlob.size < 5) {
    throw new Error('commission_pdf_empty');
  }
  return { html, pdfBlob };
}

export async function blobToBase64(blob) {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function createCommissionMailDraft({
  user,
  subject,
  body,
  pdfBlob,
  fileName,
  to = []
}) {
  const { delegatedMailToken, createGraphDraft, addGraphFileAttachment } = await import('../../microsoft/graph-mail.js');
  const token = await delegatedMailToken(user?.auth_email || user?.email || '', { interactive: true });
  if (!token) throw new Error('נדרש חיבור ל-Microsoft 365 כדי לשלוח במייל');
  const recipients = (Array.isArray(to) ? to : []).map((item) => String(item || '').trim()).filter(Boolean);
  if (!recipients.length) {
    const prompted = window.prompt('כתובת מייל לנמען:', '');
    if (!prompted?.trim()) throw new Error('לא הוזנה כתובת מייל');
    recipients.push(prompted.trim());
  }
  const draft = await createGraphDraft({
    token,
    subject,
    body,
    to: recipients
  });
  const contentBytes = await blobToBase64(pdfBlob);
  await addGraphFileAttachment(token, draft.id, {
    name: fileName || 'commission-signed.pdf',
    contentType: 'application/pdf',
    contentBytes
  });
  return draft;
}
