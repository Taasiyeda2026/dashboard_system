import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const printJs = await readFile(
  new URL('../frontend/src/screens/shared/commission-certificate-print.js', import.meta.url),
  'utf8'
);
const signJs = await readFile(
  new URL('../frontend/src/screens/shared/commission-sign-send.js', import.meta.url),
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
  ensureCommissionPdfDocumentHtml,
  commissionCertificateHtmlToPdfBlob
} = await import('../frontend/src/screens/shared/commission-certificate-print.js');

const {
  commissionToolbarActionsHtml,
  commissionWorkflowFromDoc
} = await import('../frontend/src/screens/shared/commission-sign-send.js');

test('commission PDF uses server Chromium edge function, not canvas/toBlob or pdf-lib reverse', async () => {
  assert.match(apiJs, /functions\.invoke\('commission-final-pdf'/);
  assert.match(apiJs, /requestCommissionFinalPdf/);
  assert.match(apiJs, /commission_pdf_missing_html/);
  assert.match(signJs, /requestCommissionFinalPdf/);
  assert.match(signJs, /resolveCommissionSignatureImageUrl/);
  assert.doesNotMatch(printJs, /canvas\.toBlob|foreignObject|allowTaint|html2canvas/);
  assert.doesNotMatch(signJs, /canvas\.toBlob|foreignObject|allowTaint|html2canvas/);
  assert.doesNotMatch(worker, /Array\.from\(visual\)\.reverse|split\(''\)\.reverse/);
  await assert.rejects(
    () => commissionCertificateHtmlToPdfBlob('<html></html>'),
    /commission_pdf_use_server_chromium/
  );
});

test('commission Chromium worker mirrors proposal Browserless A4 engine without proposal template', () => {
  assert.match(worker, /\/pdf\?token=/);
  assert.match(worker, /format:\s*"A4"/);
  assert.match(worker, /printBackground:\s*true/);
  assert.match(worker, /preferCSSPageSize:\s*true/);
  assert.match(worker, /AbortController/);
  assert.match(worker, /decode\(pdf\.slice\(0, 5\)\) !== "%PDF-"/);
  assert.match(worker, /approve_proposals_agreements/);
  assert.match(worker, /browserless_not_configured/);
  assert.match(worker, /requireBrowserlessConfig/);
  assert.doesNotMatch(worker, /npm:pdf-lib|@pdf-lib\/fontkit|bidi-js/);
  assert.doesNotMatch(worker, /proposal-preview-area|proposal-header-logo/);
  assert.match(proposalWorker, /proposal-final-pdfs/);
  assert.match(proposalWorker, /printableDocument/);
  assert.match(proposalWorker, /browserless_not_configured|\/pdf\?token=/);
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

test('generate UI maps Browserless failures; SW/hotfix bumped', async () => {
  const { formatCommissionGenerateError } = await import(
    '../frontend/src/screens/shared/commission-generate-pipeline.js'
  );
  assert.match(
    formatCommissionGenerateError({ message: 'browserless_not_configured:BROWSERLESS_URL' }),
    /Browserless אינו מוגדר/
  );
  assert.match(
    formatCommissionGenerateError({ message: 'Edge Function returned a non-2xx status code' }),
    /לוג commission-final-pdf/
  );
  assert.match(apiJs, /error\.context\?\.json/);
  assert.match(swJs, /CACHE_VERSION = 2201/);
  assert.match(configJs, /commission-folder-archive-20261130-v1/);
  assert.match(configJs, /commission-pdf-hebrew-tony-perms-20261130-v1/);
});
