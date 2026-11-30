import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMISSION_SIGNATURE_IMAGE_STYLE,
  COMMISSION_SIGNATURE_MAX_HEIGHT_PX,
  COMMISSION_SIGNATURE_MAX_WIDTH_PX
} from '../frontend/src/screens/shared/commission-certificate-print.js';
import {
  canSignCommissionDocuments,
  commissionToolbarActionsHtml,
  commissionWorkflowFromDoc,
  hasSavedCommissionSignature,
  pickActiveCommissionDocument,
  shouldShowCommissionSignatureOnDocument
} from '../frontend/src/screens/shared/commission-sign-send.js';

test('only Idan/admin can sign commissions (approve_proposals is admin-only)', () => {
  assert.equal(canSignCommissionDocuments({ role: 'admin' }), true);
  assert.equal(canSignCommissionDocuments({ approve_proposals_agreements: 'yes' }), false);
  assert.equal(canSignCommissionDocuments({ view_finance_yael_commissions: 'yes' }), false);
  assert.equal(canSignCommissionDocuments({ role: 'operation_manager' }), false);
});

test('workflow maps pending and signed/unsigned final statuses', () => {
  assert.equal(commissionWorkflowFromDoc({ status: 'pending_signature' }), 'pending_signature');
  assert.equal(commissionWorkflowFromDoc({ status: 'final' }), 'editable');
  assert.equal(commissionWorkflowFromDoc({
    status: 'final',
    signature_meta: { signature: { image: 'proposals/signature-idan-nahum.png' }, signed_at: '2026-11-29T09:00:00Z' }
  }), 'signed');
  assert.equal(commissionWorkflowFromDoc({ status: 'draft' }), 'editable');
  assert.equal(commissionWorkflowFromDoc(null), 'editable');
});

test('pickActiveCommissionDocument prefers pending then returned then final then draft', () => {
  const docs = [
    { id: 'd', status: 'draft' },
    { id: 'f', status: 'final' },
    { id: 'r', status: 'returned_for_changes' },
    { id: 'p', status: 'pending_signature' }
  ];
  assert.equal(pickActiveCommissionDocument(docs).id, 'p');
  assert.equal(pickActiveCommissionDocument([
    { id: 'f', status: 'final' },
    { id: 'r', status: 'returned_for_changes' },
    { id: 'd', status: 'draft' }
  ]).id, 'r');
  assert.equal(pickActiveCommissionDocument([{ id: 'f', status: 'final' }, { id: 'd', status: 'draft' }]).id, 'd');
  assert.equal(pickActiveCommissionDocument([{ id: 'f', status: 'final' }]).id, 'f');
});

test('Tony toolbar before transfer includes save draft + transfer and excludes sign/history/import', () => {
  const html = commissionToolbarActionsHtml({
    prefix: 'yael',
    workflow: 'editable',
    canSign: false,
    hasPdf: false,
    locked: false
  });
  assert.match(html, /data-yael-transfer-sign/);
  assert.match(html, /data-yael-save-draft/);
  assert.match(html, /data-yael-export-excel/);
  assert.match(html, /data-yael-print/);
  assert.doesNotMatch(html, /data-yael-approve-sign/);
  assert.doesNotMatch(html, /היסטוריה|ייבוא|פירוט|עדכון נתוני גבייה/);
});

test('Tony sees waiting hint while pending; Idan sees approve and return', () => {
  const tony = commissionToolbarActionsHtml({
    prefix: 'israa',
    workflow: 'pending_signature',
    canSign: false,
    hasPdf: false,
    locked: true
  });
  assert.match(tony, /המסמך ממתין לחתימה/);
  assert.doesNotMatch(tony, /data-israa-approve-sign/);
  assert.doesNotMatch(tony, /data-israa-transfer-sign/);
  assert.doesNotMatch(tony, /data-israa-return-revision/);

  const idan = commissionToolbarActionsHtml({
    prefix: 'israa',
    workflow: 'pending_signature',
    canSign: true,
    hasPdf: false,
    locked: true
  });
  assert.match(idan, /data-israa-approve-sign/);
  assert.match(idan, /data-israa-return-revision/);
  assert.doesNotMatch(idan, /המסמך ממתין לחתימה/);
});

test('Idan/admin can approve directly on editable docs like proposals (no dead-end)', () => {
  const idanEditable = commissionToolbarActionsHtml({
    prefix: 'yael',
    workflow: 'editable',
    canSign: true,
    hasPdf: false,
    locked: false
  });
  assert.match(idanEditable, /data-yael-approve-sign/);
  assert.doesNotMatch(idanEditable, /data-yael-transfer-sign/);
  assert.doesNotMatch(idanEditable, /המסמך ממתין לחתימה/);
});

test('Tony signed toolbar exposes open PDF and email only', () => {
  const html = commissionToolbarActionsHtml({
    prefix: 'yael',
    workflow: 'signed',
    canSign: false,
    hasPdf: true,
    locked: true
  });
  assert.match(html, /data-yael-open-pdf/);
  assert.match(html, /data-yael-send-mail/);
  assert.doesNotMatch(html, /data-yael-transfer-sign|data-yael-approve-sign/);
});

test('commission signature box is 1.5x the previous 160x64 size for screen and print', () => {
  assert.equal(COMMISSION_SIGNATURE_MAX_WIDTH_PX, 240);
  assert.equal(COMMISSION_SIGNATURE_MAX_HEIGHT_PX, 96);
  assert.match(COMMISSION_SIGNATURE_IMAGE_STYLE, /max-width:240px/);
  assert.match(COMMISSION_SIGNATURE_IMAGE_STYLE, /max-height:96px/);
});

test('signature image on document only after saved final approval, never while pending', () => {
  assert.equal(shouldShowCommissionSignatureOnDocument({
    status: 'pending_signature',
    signature_meta: { signature: { image: 'proposals/signature-idan-nahum.png' } }
  }), false);
  assert.equal(shouldShowCommissionSignatureOnDocument({ status: 'draft' }), false);
  assert.equal(shouldShowCommissionSignatureOnDocument({ status: 'final' }), false);
  assert.equal(shouldShowCommissionSignatureOnDocument({
    status: 'final',
    signature_meta: { signature: { image: 'proposals/signature-idan-nahum.png' }, signed_at: '2026-11-29T09:00:00Z' }
  }), true);
  assert.equal(shouldShowCommissionSignatureOnDocument(
    { status: 'pending_signature' },
    { showInPreview: true }
  ), true);
});

test('saved signature requires both image and signed_at metadata', () => {
  assert.equal(hasSavedCommissionSignature({ status: 'final' }), false);
  assert.equal(hasSavedCommissionSignature({
    status: 'final',
    signature_meta: { signature: { image: 'proposals/signature-idan-nahum.png' } }
  }), false);
  assert.equal(hasSavedCommissionSignature({
    status: 'final',
    signature_meta: { signed_at: '2026-11-29T09:00:00Z' }
  }), false);
  assert.equal(hasSavedCommissionSignature({
    status: 'final',
    signature_meta: { signature: { image: 'proposals/signature-idan-nahum.png' }, signed_at: '2026-11-29T09:00:00Z' }
  }), true);
});
