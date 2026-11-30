import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const require = createRequire(import.meta.url);
const { PDFDocument, rgb } = require('pdf-lib');
const fontkit = require('@pdf-lib/fontkit');
const { PNG } = require('pngjs');

const printJs = await readFile(
  new URL('../frontend/src/screens/shared/commission-certificate-print.js', import.meta.url),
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
const payloadJs = await readFile(
  new URL('../frontend/src/screens/shared/commission-certificate-pdf-payload.js', import.meta.url),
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
const embeddedAssets = await readFile(
  new URL('../supabase/functions/_shared/commission-pdf-embedded-assets.ts', import.meta.url),
  'utf8'
);
const sharedLayout = await readFile(
  new URL('../supabase/functions/_shared/commission-native-pdf.ts', import.meta.url),
  'utf8'
);
const workerIndex = await readFile(
  new URL('../supabase/functions/commission-final-pdf/index.ts', import.meta.url),
  'utf8'
);
const sharedWithoutAssetImport = sharedLayout.replace(
  /import\s*\{\s*ALEF_BOLD_BASE64[\s\S]*?\}\s*from\s*"\.\/commission-pdf-embedded-assets\.ts";\s*/,
  ''
);
const worker = `${embeddedAssets}\n${sharedWithoutAssetImport}\n${workerIndex.replace(
  /import\s*\{\s*buildCommissionNativePdf[\s\S]*?\}\s*from\s*"\.\.\/_shared\/commission-native-pdf\.ts";\s*/,
  ''
)}`;
const repairWorker = await readFile(
  new URL('../supabase/functions/commission-pdf-hebrew-repair/index.ts', import.meta.url),
  'utf8'
);
const transactionWorker = await readFile(
  new URL('../supabase/functions/finance-transaction-accounts/index.ts', import.meta.url),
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
  commissionToolbarActionsHtml,
  commissionWorkflowFromDoc
} = await import('../frontend/src/screens/shared/commission-sign-send.js');

const {
  buildYaelCertificatePayload,
  buildIsraaCertificatePayload
} = await import('../frontend/src/screens/shared/commission-certificate-pdf-payload.js');

test('commission PDF uses native pdf-lib path (no HTML raster / screenshot)', () => {
  assert.match(printJs, /commissionCertificateToPdfBlob/);
  assert.match(printJs, /requestCommissionFinalPdf/);
  assert.match(pipelineJs, /commissionCertificateToPdfBlob/);
  assert.match(pipelineJs, /certificate/);
  assert.match(signJs, /commissionCertificateToPdfBlob/);
  assert.match(signJs, /extractCommissionCertificatePayloadFromDom/);
  assert.match(yaelJs, /buildYaelCertificatePayload/);
  assert.match(israaJs, /buildIsraaCertificatePayload/);
  assert.doesNotMatch(printJs, /htmlDocumentToRasterPdfBlob|html-raster-pdf|html2canvas/);
  assert.doesNotMatch(pipelineJs, /commissionCertificateHtmlToPdfBlob|html-raster-pdf/);
  assert.doesNotMatch(signJs, /commissionCertificateHtmlToPdfBlob|html-raster-pdf|html2canvas/);
  assert.match(payloadJs, /logoDataUrl|COMMISSION_LOGO_DATA_URL/);
  assert.match(apiJs, /requestCommissionFinalPdf/);
});

test('commission server edge uses pdf-lib + Alef + drawLogicalRight like transaction accounts', () => {
  assert.match(worker, /npm:pdf-lib@1\.17\.1/);
  assert.match(worker, /npm:@pdf-lib\/fontkit/);
  assert.match(worker, /function drawLogicalRight/);
  assert.match(worker, /function logicalRuns/);
  assert.match(worker, /\[\^\(\)\]\{0,80\}/);
  assert.match(worker, /TABLE_CONTENT_W = \(RIGHT - LEFT\) \* 0\.5/);
  assert.match(worker, /SIGNATURE_LINE_GAP_PT/);
  assert.match(worker, /SIGNATURE_MAX_W = 240 \* 0\.8/);
  assert.match(worker, /drawLogicalCenteredInColumn/);
  assert.match(worker, /CELL_PAD = 8/);
  assert.match(worker, /signatureLooksPadded|SIGNATURE_CONTENT_BOX/);
  assert.match(worker, /ALEF_REGULAR_BASE64|commission-pdf-embedded-assets/);
  assert.match(worker, /ALEF_BOLD_BASE64/);
  assert.doesNotMatch(worker, /npm:pngjs|trimImageMargins|raw\.githubusercontent\.com.*Alef/);
  assert.match(worker, /mode:\s*"pdf-lib-native"/);
  assert.match(worker, /missing_certificate_payload/);
  assert.match(workerIndex, /_shared\/commission-native-pdf/);
  assert.match(repairWorker, /_shared\/commission-native-pdf/);
  assert.match(repairWorker, /buildCommissionNativePdf/);
  assert.doesNotMatch(worker, /\/screenshot\?token=/);
  assert.doesNotMatch(worker, /assembleJpegPagesToPdf|jpeg-raster|html2canvas/);
  assert.doesNotMatch(worker, /\/pdf\?token=/);
  assert.doesNotMatch(worker, /Array\.from\(visual\)\.reverse|split\(''\)\.reverse/);
  assert.match(transactionWorker, /function drawLogicalRight/);
  assert.match(apiJs, /requestCommissionFinalPdf/);
  assert.match(apiJs, /pdf-lib|drawLogicalRight|native vector/i);
  assert.match(signJs, /signature-idan-nahum-commission\.png/);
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

test('certificate payloads expose live rows/summary for native PDF', () => {
  const yael = buildYaelCertificatePayload({
    monthKey: '2026-11',
    documentDate: '2026-11-30',
    rows: [{ clientName: 'לקוח בדיקה', amount: 1000 }],
    paidAmount: 0,
    previousBalance: 0,
    showOptionalPayment: false
  });
  assert.equal(yael.kind, 'yael');
  assert.match(yael.rows[0].clientName, /לקוח/);
  assert.ok(yael.summary.some((row) => /עמלה/.test(row.label)));
  assert.ok(yael.logoDataUrl?.startsWith('data:image/'));

  const israa = buildIsraaCertificatePayload({
    monthKey: '2026-11',
    documentDate: '2026-11-30',
    rows: [{ clientName: 'בית ספר בדיקה', amount: 2500 }]
  });
  assert.equal(israa.kind, 'israa');
  assert.match(israa.title, /איסראא/);
  assert.ok(israa.summary.some((row) => /עמלת גבייה/.test(row.label)));
});

test('generate UI maps native PDF failures; SW/hotfix bumped for native vector PDF', async () => {
  const { formatCommissionGenerateError } = await import(
    '../frontend/src/screens/shared/commission-generate-pipeline.js'
  );
  assert.match(
    formatCommissionGenerateError({ message: 'missing_certificate_payload' }),
    /מטען מסמך מובנה|ווקטורית/
  );
  assert.match(
    formatCommissionGenerateError({ message: 'pdf_font_regular_load_failed_404' }),
    /גופן או לוגו/
  );
  assert.match(
    formatCommissionGenerateError({ message: 'browserless_not_configured:BROWSERLESS_URL' }),
    /Browserless אינו מוגדר/
  );
  assert.match(swJs, /CACHE_VERSION = 2209/);
  assert.match(configJs, /commission-pdf-align-sign-20261130-v1/);
  assert.match(configJs, /commission-pdf-cpu-fix-20261130-v1/);
  assert.match(configJs, /commission-pdf-layout-rtl-20261130-v1/);
  assert.match(configJs, /commission-signed-pdf-open-20261130-v1/);
  assert.match(configJs, /commission-pdf-native-vector-20261130-v1/);
});

test('native commission PDF embeds fonts, has selectable Hebrew text, no full-page JPEG', async () => {
  const script = stripTypeScriptTypes(
    worker.replace(/^import .*;\n/gm, ''),
    { mode: 'transform' }
  );
  const logoBytes = await readFile(
    new URL('../frontend/src/screens/yael-commissions/logo-data-url.js', import.meta.url),
    'utf8'
  ).then((src) => {
    const b64 = src.match(/data:image\/png;base64,([^']+)/)[1];
    return Buffer.from(b64, 'base64');
  });
  // Valid PNG required — corrupt logo data URLs hang pdf-lib embedPng (Edge CPU 546).
  assert.doesNotThrow(() => PNG.sync.read(logoBytes));
  const signatureBytes = await readFile(
    new URL('../frontend/public/proposals/signature-idan-nahum-commission.png', import.meta.url)
  );

  let handler;
  globalThis.__commissionPdfTestDeps = {
    PDFDocument,
    PDFFont: class {},
    PDFPage: class {},
    rgb,
    RGB: class {},
    fontkit,
    Buffer,
    createClient: () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }) },
      rpc: async () => ({ data: true, error: null })
    }),
    fetch: async (url) => {
      throw new Error(`unexpected_fetch:${url}`);
    },
    Response,
    Request,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    TextDecoder,
    TextEncoder,
    Uint8Array,
    console,
    Deno: {
      env: { get: () => 'x' },
      serve: (fn) => {
        handler = fn;
      }
    }
  };

  const injected =
    'const { PDFDocument, PDFFont, PDFPage, rgb, RGB, fontkit, Buffer, createClient, fetch, Response, Request, btoa, atob, TextDecoder, TextEncoder, Uint8Array, console, Deno } = globalThis.__commissionPdfTestDeps;\n'
    + script;
  await import(
    `data:text/javascript;base64,${Buffer.from(injected).toString('base64')}#${crypto.randomUUID()}`
  );
  delete globalThis.__commissionPdfTestDeps;
  assert.equal(typeof handler, 'function');

  const logoDataUrl = `data:image/png;base64,${logoBytes.toString('base64')}`;
  const signatureDataUrl = `data:image/png;base64,${signatureBytes.toString('base64')}`;
  const certificate = {
    kind: 'yael',
    title: 'יעל אביב - אישור ביצוע',
    orgLines: ['תעשיידע - תעשייה למען חינוך מתקדם', 'ע"ר 580210094'],
    documentDateLabel: '30/11/2026',
    dateRangeLabel: '01/11/2026 - 30/11/2026',
    rows: [
      { clientName: 'אחווה סמיע ע"ש ד"ר סלמאן פלאח', amountLabel: '10,374.00 ₪' },
      { clientName: 'רמי שני תשלום 2 מתוך 3', amountLabel: '105,000.00 ₪' }
    ],
    summary: [
      { label: 'סה"כ גבייה:', value: '139,040.30 ₪' },
      { label: 'עמלה (6%):', value: '8,342.42 ₪' },
      { label: 'סה"כ לתשלום:', value: '26,364.06 ₪', emphasize: true }
    ],
    signatureLabel: 'עידן נחום, סמנכ"ל כספים',
    signatureImageDataUrl: signatureDataUrl,
    logoDataUrl
  };

  const response = await handler(
    new Request('https://function.test', {
      method: 'POST',
      headers: { authorization: 'Bearer mock' },
      body: JSON.stringify({ certificate })
    })
  );
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.mode, 'pdf-lib-native');
  const pdf = Buffer.from(body.pdfBase64, 'base64');
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');

  const latin1 = pdf.toString('latin1');
  assert.match(latin1, /\/Type\s*\/Font/);
  assert.match(latin1, /\/ToUnicode/);
  assert.doesNotMatch(latin1, /ReversedChars|Skia\/PDF/);
  // Glyph-by-glyph drawLogicalRight inserts spaces between Hebrew letters in
  // pdf.js extraction; compact before asserting searchable client/title text.
  const pdfJs = await getDocument({ data: new Uint8Array(pdf), useSystemFonts: false }).promise;
  const pageText = (await (await pdfJs.getPage(1)).getTextContent()).items
    .map((item) => item.str || '')
    .join(' ');
  const compact = pageText.replace(/\s+/g, '');
  assert.match(compact, /יעלאביב|אישורביצוע/);
  assert.match(compact, /אחווה|סלמאן|פלאח/);
  assert.match(pageText, /139.?040|26.?364|8.?342/);
  assert.match(compact, /עידןנחום/);
  assert.match(compact, /סכוםגבייה\(₪\)|סכוםגבייה\s*\(₪\)/);
  assert.match(compact, /עמלה\(6%\)|עמלה\s*\(6%\)/);
  assert.doesNotMatch(compact, /\)₪\(/);
  assert.doesNotMatch(compact, /\)%\(?6|\)6%\(/);

  const outDir = join(tmpdir(), `commission-native-pdf-${Date.now()}`);
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'yael-native.pdf'), pdf);
  await writeFile('/opt/cursor/artifacts/yael-native-smoke.pdf', pdf);

  const loaded = await PDFDocument.load(pdf);
  assert.equal(loaded.getPageCount(), 1);
});
