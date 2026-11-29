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
const payloadJs = await readFile(
  new URL('../frontend/src/screens/shared/commission-certificate-pdf-payload.js', import.meta.url),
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
const swJs = await readFile(new URL('../frontend/sw.js', import.meta.url), 'utf8');
const configJs = await readFile(new URL('../frontend/src/config.js', import.meta.url), 'utf8');

const {
  ensureCommissionPdfDocumentHtml,
  commissionCertificateHtmlToPdfBlob
} = await import('../frontend/src/screens/shared/commission-certificate-print.js');

const {
  buildYaelCertificatePayload,
  buildIsraaCertificatePayload,
  extractCommissionCertificatePayloadFromDom
} = await import('../frontend/src/screens/shared/commission-certificate-pdf-payload.js');

test('commission PDF uses server pdf-lib edge function, not canvas/toBlob or Browserless', async () => {
  assert.match(apiJs, /functions\.invoke\('commission-final-pdf'/);
  assert.match(apiJs, /requestCommissionFinalPdf/);
  assert.match(apiJs, /commission_pdf_missing_certificate/);
  assert.match(signJs, /requestCommissionFinalPdf/);
  assert.match(signJs, /resolveCommissionSignatureImageUrl/);
  assert.match(signJs, /extractCommissionCertificatePayloadFromDom|certificate:/);
  assert.match(pipelineJs, /certificate/);
  assert.doesNotMatch(printJs, /canvas\.toBlob|foreignObject|allowTaint|html2canvas/);
  assert.doesNotMatch(signJs, /canvas\.toBlob|foreignObject|allowTaint|html2canvas/);
  assert.match(printJs, /commission_pdf_use_server_pdf_lib/);
  await assert.rejects(
    () => commissionCertificateHtmlToPdfBlob('<html></html>'),
    /commission_pdf_use_server_pdf_lib/
  );
});

test('commission PDF worker uses in-process pdf-lib + Alef without Browserless', () => {
  assert.match(worker, /npm:pdf-lib@/);
  assert.match(worker, /npm:@pdf-lib\/fontkit/);
  assert.match(worker, /npm:bidi-js@/);
  assert.match(worker, /Alef-Regular\.ttf/);
  assert.match(worker, /Alef-Bold\.ttf/);
  assert.match(worker, /595\.28/);
  assert.match(worker, /841\.89/);
  assert.match(worker, /engine:\s*"pdf-lib"/);
  assert.match(worker, /approve_proposals_agreements/);
  assert.match(worker, /decode\(pdf\.slice\(0, 5\)\) !== "%PDF-"/);
  assert.doesNotMatch(worker, /BROWSERLESS_|\/pdf\?token=|requireBrowserlessConfig/);
  assert.doesNotMatch(worker, /window\.print|allowTaint|html2canvas/);
  assert.doesNotMatch(worker, /proposal-preview-area|proposal-header-logo/);
  // Proposal engine still intact and still uses Browserless
  assert.match(proposalWorker, /proposal-final-pdfs/);
  assert.match(proposalWorker, /printableDocument/);
  assert.match(proposalWorker, /browserless_not_configured|\/pdf\?token=/);
});

test('structured certificate payloads preserve Yael/Israa labels and versioning callers', () => {
  const yael = buildYaelCertificatePayload({
    monthKey: '2026-11',
    documentDate: '2026-11-30',
    rows: [{ clientName: 'לקוח א', amount: 1000 }],
    paidAmount: 0,
    previousBalance: 0,
    showOptionalPayment: false
  });
  assert.equal(yael.kind, 'yael');
  assert.match(yael.title, /יעל אביב/);
  assert.equal(yael.rows.length, 1);
  assert.ok(yael.summary.some((row) => /עמלה/.test(row.label)));
  assert.ok(yael.summary.some((row) => row.emphasize));

  const israa = buildIsraaCertificatePayload({
    monthKey: '2026-11',
    documentDate: '2026-11-30',
    rows: [{ clientName: 'לקוח ב', amount: 500 }]
  });
  assert.equal(israa.kind, 'israa');
  assert.match(israa.title, /איסראא/);
  assert.ok(israa.summary.some((row) => /10%/.test(row.label)));

  assert.match(yaelJs, /buildYaelCertificatePayload/);
  assert.match(israaJs, /buildIsraaCertificatePayload/);
  assert.match(payloadJs, /COMMISSION_ORG_LINES/);
  assert.match(yaelJs, /finalizeCommissionGeneration/);
  assert.match(israaJs, /finalizeCommissionGeneration/);
});

test('DOM extractor reads collection table client/amount columns', () => {
  const root = {
    querySelector(selector) {
      if (selector.includes('CollectionsTable')) {
        return {
          querySelectorAll() {
            return [{
              querySelectorAll() {
                return [
                  { classList: { contains: (name) => name === 'commission-actions-col' }, querySelector: () => null, textContent: '' },
                  { classList: { contains: () => false }, querySelector: () => ({ value: 'בית ספר', tagName: 'INPUT', textContent: '' }), textContent: 'בית ספר' },
                  { classList: { contains: () => false }, querySelector: () => ({ value: '1,234.00', tagName: 'INPUT', textContent: '' }), textContent: '1,234.00' }
                ];
              }
            }];
          }
        };
      }
      if (selector.includes('ManualDate')) return { value: '2026-11-15', textContent: '' };
      if (selector.includes('DateDisplay') || selector.includes('date-range')) {
        return { textContent: '01/11/2026 – 30/11/2026' };
      }
      return null;
    },
    querySelectorAll(selector) {
      if (selector.includes('summary-box')) {
        return [{
          closest: () => null,
          classList: { contains: (name) => name === 'total-row' },
          querySelectorAll() {
            return [
              { querySelector: () => null, textContent: 'סה"כ לתשלום:' },
              { querySelector: () => null, textContent: '100.00 ₪' }
            ];
          }
        }];
      }
      return [];
    }
  };
  const payload = extractCommissionCertificatePayloadFromDom(root, { kind: 'yael', title: 'יעל אביב - אישור ביצוע' });
  assert.equal(payload.rows[0].clientName, 'בית ספר');
  assert.match(payload.rows[0].amountLabel, /1,234\.00/);
  assert.equal(payload.documentDateLabel, '15/11/2026');
  assert.match(payload.dateRangeLabel, /01\/11\/2026/);
  assert.equal(payload.summary[0].emphasize, true);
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

test('generate UI maps PDF failures to a clear Hebrew message; SW/hotfix bumped', async () => {
  const { formatCommissionGenerateError } = await import(
    '../frontend/src/screens/shared/commission-generate-pipeline.js'
  );
  assert.match(
    formatCommissionGenerateError({ message: 'commission_pdf_missing_certificate' }),
    /חסרים נתוני אישור הביצוע/
  );
  assert.match(
    formatCommissionGenerateError({ message: 'Edge Function returned a non-2xx status code' }),
    /לוג commission-final-pdf/
  );
  assert.match(apiJs, /error\.context\?\.json/);
  assert.match(yaelJs, /formatCommissionGenerateError/);
  assert.match(israaJs, /formatCommissionGenerateError/);
  assert.match(swJs, /CACHE_VERSION = 2198/);
  assert.match(configJs, /commission-pdf-without-browserless-20261130-v1/);
});
