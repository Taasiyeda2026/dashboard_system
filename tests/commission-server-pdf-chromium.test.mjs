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

const {
  ensureCommissionPdfDocumentHtml,
  commissionCertificateHtmlToPdfBlob
} = await import('../frontend/src/screens/shared/commission-certificate-print.js');

test('commission PDF uses server Chromium edge function, not canvas/toBlob', async () => {
  assert.match(apiJs, /functions\.invoke\('commission-final-pdf'/);
  assert.match(apiJs, /requestCommissionFinalPdf/);
  assert.match(signJs, /requestCommissionFinalPdf/);
  assert.match(signJs, /resolveCommissionSignatureImageUrl/);
  assert.doesNotMatch(printJs, /canvas\.toBlob|foreignObject|pdf-lib|allowTaint/);
  assert.doesNotMatch(signJs, /canvas\.toBlob|foreignObject|allowTaint/);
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
  assert.match(worker, /DASHBOARD_PUBLIC_BASE_URL/);
  assert.match(worker, /https:\/\/taasiyeda2026\.github\.io\/dashboard_system\//);
  assert.match(worker, /browserless_not_configured/);
  assert.match(worker, /requireBrowserlessConfig/);
  assert.doesNotMatch(worker, /canvas|jpeg|screenshot|window\.print|allowTaint/);
  assert.doesNotMatch(worker, /proposal-preview-area|proposal-header-logo/);
  // Proposal engine still intact and also validates Browserless env
  assert.match(proposalWorker, /proposal-final-pdfs/);
  assert.match(proposalWorker, /printableDocument/);
  assert.match(proposalWorker, /browserless_not_configured/);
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

test('generate UI maps Browserless config failures to a clear Hebrew message', async () => {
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
  assert.match(yaelJs, /formatCommissionGenerateError/);
  assert.match(israaJs, /formatCommissionGenerateError/);
});
