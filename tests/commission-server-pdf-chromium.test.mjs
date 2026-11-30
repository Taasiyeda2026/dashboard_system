import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const printJs = await readFile(
  new URL('../frontend/src/screens/shared/commission-certificate-print.js', import.meta.url),
  'utf8'
);
const rasterJs = await readFile(
  new URL('../frontend/src/screens/shared/html-raster-pdf.js', import.meta.url),
  'utf8'
);
const signJs = await readFile(
  new URL('../frontend/src/screens/shared/commission-sign-send.js', import.meta.url),
  'utf8'
);
const pipelineJs = await readFile(
  new URL('../frontend/src/screens/shared/commission-generate-pipeline.js', import.meta.url),
  'utf8'
);
const apiJs = await readFile(new URL('../frontend/src/api.js', import.meta.url), 'utf8');
const yaelJs = await readFile(
  new URL('../frontend/src/screens/yael-commissions/finance-yael-commissions.js', import.meta.url),
  'utf8'
);
const israaJs = await readFile(
  new URL('../frontend/src/screens/israa-commissions/finance-israa-commissions.js', import.meta.url),
  'utf8'
);
const worker = await readFile(
  new URL('../supabase/functions/commission-final-pdf/index.ts', import.meta.url),
  'utf8'
);
const proposalWorker = await readFile(
  new URL('../supabase/functions/proposal-final-pdf/index.ts', import.meta.url),
  'utf8'
);
const migration = await readFile(
  new URL('../supabase/migrations/20261130120000_commission_tony_perms_return_revision.sql', import.meta.url),
  'utf8'
);
const swJs = await readFile(new URL('../frontend/sw.js', import.meta.url), 'utf8');
const configJs = await readFile(new URL('../frontend/src/config.js', import.meta.url), 'utf8');

const {
  ensureCommissionPdfDocumentHtml
} = await import('../frontend/src/screens/shared/commission-certificate-print.js');

const {
  assembleJpegPagesToPdfBlob
} = await import('../frontend/src/screens/shared/html-raster-pdf.js');

const {
  commissionToolbarActionsHtml,
  commissionWorkflowFromDoc
} = await import('../frontend/src/screens/shared/commission-sign-send.js');

test('commission PDF uses shared proposal JPEG-raster pipeline (no Chromium text /ReversedChars path)', () => {
  assert.match(printJs, /htmlDocumentToRasterPdfBlob|html-raster-pdf/);
  assert.match(printJs, /commissionCertificateHtmlToPdfBlob/);
  assert.match(pipelineJs, /commissionCertificateHtmlToPdfBlob/);
  assert.match(signJs, /commissionCertificateHtmlToPdfBlob/);
  assert.match(rasterJs, /assembleJpegPagesToPdfBlob/);
  assert.match(rasterJs, /foreignObject/);
  assert.match(rasterJs, /image\/jpeg/);
  assert.match(rasterJs, /%PDF-1.4/);
  assert.doesNotMatch(rasterJs, /Array\.from\(.*\)\.reverse|split\(''\)\.reverse/);
  assert.doesNotMatch(printJs, /Array\.from\(.*\)\.reverse|split\(''\)\.reverse/);
  assert.doesNotMatch(signJs, /requestCommissionFinalPdf/);
  assert.doesNotMatch(pipelineJs, /requestCommissionFinalPdf/);
});

test('shared JPEG page assembler builds image-only PDF matching proposal structure', async () => {
  // Minimal valid JPEG (1x1 pixel)
  const jpeg = Uint8Array.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
    0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08,
    0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12,
    0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20, 0x24, 0x2e, 0x27, 0x20,
    0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29, 0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27,
    0x39, 0x3d, 0x38, 0x32, 0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
    0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x14, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03, 0xff, 0xc4, 0x00, 0x14,
    0x10, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x7f, 0xff, 0xd9
  ]);
  const blob = assembleJpegPagesToPdfBlob([jpeg]);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const text = new TextDecoder('latin1').decode(bytes);
  assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
  assert.match(text, /\/Subtype \/Image/);
  assert.match(text, /\/Filter \/DCTDecode/);
  assert.doesNotMatch(text, /ReversedChars/);
  assert.equal(text.includes('/Type /Font'), false);
});

test('commission server fallback uses Browserless screenshot JPEG-raster, not text /pdf', () => {
  assert.match(worker, /\/screenshot\?token=/);
  assert.match(worker, /assembleJpegPagesToPdf/);
  assert.match(worker, /type:\s*"jpeg"/);
  assert.match(worker, /mode:\s*"jpeg-raster"|jpeg-raster/);
  assert.match(worker, /AbortController/);
  assert.match(worker, /approve_proposals_agreements/);
  assert.match(worker, /browserless_not_configured/);
  assert.doesNotMatch(worker, /\/pdf\?token=/);
  assert.doesNotMatch(worker, /npm:pdf-lib|@pdf-lib\/fontkit|bidi-js/);
  assert.doesNotMatch(worker, /Array\.from\(visual\)\.reverse|split\(''\)\.reverse/);
  assert.doesNotMatch(worker, /proposal-preview-area|proposal-header-logo/);
  assert.match(proposalWorker, /proposal-final-pdfs/);
  assert.match(proposalWorker, /printableDocument/);
  assert.match(apiJs, /requestCommissionFinalPdf/);
  assert.match(apiJs, /jpeg-page PDF|html-raster-pdf/);
});

test('return-for-revision and Tony draft/save toolbar actions', () => {
  assert.equal(commissionWorkflowFromDoc({ status: 'returned_for_changes' }), 'returned_for_changes');
  const idanPending = commissionToolbarActionsHtml({
    prefix: 'yael',
    workflow: 'pending_signature',
    canSign: true,
    hasPdf: false,
    locked: true
  });
  assert.match(idanPending, /data-yael-approve-sign/);
  assert.match(idanPending, /data-yael-return-revision/);

  const tonyEditable = commissionToolbarActionsHtml({
    prefix: 'yael',
    workflow: 'editable',
    canSign: false,
    hasPdf: false,
    locked: false
  });
  assert.match(tonyEditable, /data-yael-save-draft/);
  assert.match(tonyEditable, /data-yael-transfer-sign/);
  assert.doesNotMatch(tonyEditable, /data-yael-approve-sign|data-yael-return-revision/);

  const tonyReturned = commissionToolbarActionsHtml({
    prefix: 'israa',
    workflow: 'returned_for_changes',
    canSign: false,
    hasPdf: false,
    locked: false
  });
  assert.match(tonyReturned, /data-israa-save-draft/);
  assert.match(tonyReturned, /הגשה מחדש לחתימה/);
  assert.match(tonyReturned, /הוחזר לתיקון/);
});

test('Tony permission grant and return RPCs are in migration; no admin/sign grant', () => {
  assert.match(migration, /view_finance_yael_commissions',\s*'yes'/);
  assert.match(migration, /view_finance_israa_commissions',\s*'yes'/);
  assert.match(migration, /user_id = '7000'/);
  assert.match(migration, /finance_yael_return_commission_document/);
  assert.match(migration, /finance_israa_return_commission_document/);
  assert.match(migration, /returned_for_changes/);
  assert.doesNotMatch(migration, /approve_proposals_agreements',\s*'yes'/);
  assert.doesNotMatch(migration, /role'\s*,\s*'admin'|role = 'admin'/);
  assert.match(apiJs, /financeYaelReturnCommissionDocument/);
  assert.match(apiJs, /financeIsraaReturnCommissionDocument/);
  assert.match(yaelJs, /data-yael-return-revision|financeYaelReturnCommissionDocument/);
  assert.match(israaJs, /data-israa-return-revision|financeIsraaReturnCommissionDocument/);
});

test('ensureCommissionPdfDocumentHtml injects base href once', () => {
  const withHead = ensureCommissionPdfDocumentHtml(
    '<!doctype html><html><head><meta charset="utf-8"></head><body>x</body></html>',
    'https://taasiyeda2026.github.io/dashboard_system'
  );
  assert.match(withHead, /<base href="https:\/\/taasiyeda2026\.github\.io\/dashboard_system\/">/);
  const again = ensureCommissionPdfDocumentHtml(withHead, 'https://example.com/');
  assert.equal(again, withHead);
});

test('approve/sign still uploads PDF then signs; PDF failure cannot mark signed', () => {
  for (const source of [yaelJs, israaJs]) {
    const onConfirm = source.slice(source.indexOf('onConfirm: async'), source.indexOf('if (signed)'));
    assert.match(onConfirm, /buildSignedCertificateArtifacts/);
    assert.match(onConfirm, /uploadCommissionSharepointPdf/);
    assert.match(onConfirm, /SignCommissionDocument/);
    const artifactsIdx = onConfirm.indexOf('buildSignedCertificateArtifacts');
    const uploadIdx = onConfirm.indexOf('uploadCommissionSharepointPdf');
    const signIdx = onConfirm.indexOf('SignCommissionDocument');
    assert.ok(artifactsIdx >= 0 && uploadIdx > artifactsIdx && signIdx > uploadIdx);
  }
  assert.match(signJs, /must not mark the document signed/);
});

test('generate UI maps raster failures; SW/hotfix bumped for hebrew raster fix', async () => {
  const { formatCommissionGenerateError } = await import(
    '../frontend/src/screens/shared/commission-generate-pipeline.js'
  );
  assert.match(
    formatCommissionGenerateError({ message: 'html_raster_pdf_external_asset_remaining' }),
    /רסטריזציה|הצעות מחיר/
  );
  assert.match(
    formatCommissionGenerateError({ message: 'browserless_not_configured:BROWSERLESS_URL' }),
    /Browserless אינו מוגדר/
  );
  assert.match(swJs, /CACHE_VERSION = 2203/);
  assert.match(configJs, /commission-pdf-hebrew-raster-20261130-v1/);
  assert.match(configJs, /commission-folder-archive-20261130-v1/);
});
