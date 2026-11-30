import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  buildCommissionPdfFileName,
  commissionHistoryDocs,
  commissionHistoryHtml,
  commissionMarketerCode,
  commissionMonthCode
} from '../frontend/src/screens/shared/commission-versioning.js';
import {
  createYaelCommissionsState,
  yaelCommissionsViewHtml
} from '../frontend/src/screens/yael-commissions/finance-yael-commissions.js';
import {
  createIsraaCommissionsState,
  israaCommissionsViewHtml
} from '../frontend/src/screens/israa-commissions/finance-israa-commissions.js';

const migration = await readFile(
  new URL('../supabase/migrations/20261129220000_commission_multi_version_sharepoint.sql', import.meta.url),
  'utf8'
);
const sharepointFn = await readFile(
  new URL('../supabase/functions/commission-sharepoint/index.ts', import.meta.url),
  'utf8'
);
const saveMigration = await readFile(
  new URL('../supabase/migrations/20261129223000_commission_save_multi_version.sql', import.meta.url),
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

const backBar = (title) => `<div class="ds-fin-backbar">${title}</div>`;

test('filename codes use YAEL/ESRAA and English month abbreviations', () => {
  assert.equal(commissionMarketerCode('yael'), 'YAEL');
  assert.equal(commissionMarketerCode('israa'), 'ESRAA');
  assert.equal(commissionMonthCode(12), 'DEC');
  assert.equal(buildCommissionPdfFileName({ kind: 'israa', year: 2026, month: 12, version: 1 }), 'ESRAA-DEC2026-1.pdf');
  assert.equal(buildCommissionPdfFileName({ kind: 'yael', year: 2026, month: 12, version: 2 }), 'YAEL-DEC2026-2.pdf');
  assert.equal(buildCommissionPdfFileName({ kind: 'israa', year: 2027, month: 1, version: 1 }), 'ESRAA-JAN2027-1.pdf');
});

test('generate button stays available for pending and signed documents', () => {
  const pending = createYaelCommissionsState(new Date('2026-11-15T12:00:00Z'));
  pending.documentReady = true;
  pending.workflow = 'pending_signature';
  pending.activeDocument = { status: 'pending_signature', version: 1 };
  pending.rows = [{ payerKey: 'a', clientName: 'לקוח', amount: 1000, source: true }];
  const pendingHtml = yaelCommissionsViewHtml(backBar, pending, { user: { role: 'finance' } });
  assert.match(pendingHtml, /data-yael-generate-certificate/);
  assert.doesNotMatch(pendingHtml, /disabled[^>]*data-yael-generate-certificate|data-yael-generate-certificate[^>]*disabled/);

  const signed = createIsraaCommissionsState(new Date('2026-11-15T12:00:00Z'));
  signed.documentReady = true;
  signed.workflow = 'signed';
  signed.activeDocument = {
    status: 'final',
    version: 1,
    sharepoint_web_url: 'https://example.test/file',
    sharepoint_status: 'stored',
    signature_meta: { signature: { image: 'x' }, signed_at: '2026-11-29T09:00:00Z' }
  };
  signed.rows = [{ payerKey: 'a', clientName: 'לקוח', amount: 5000, source: true }];
  const signedHtml = israaCommissionsViewHtml(backBar, signed, { user: { role: 'finance' } });
  assert.match(signedHtml, /data-israa-generate-certificate/);
});

test('history panel renders for selected month and redundant generate message is gone', () => {
  const state = createYaelCommissionsState(new Date('2026-12-01T12:00:00Z'));
  state.history = [{
    id: 'doc-1',
    version: 2,
    status: 'draft',
    final_pdf_file_name: 'YAEL-DEC2026-2.pdf',
    total_collections: 1000,
    commission_amount: 60,
    generated_at: '2026-12-01T10:00:00Z',
    sharepoint_status: 'stored',
    sharepoint_web_url: 'https://example.test/2'
  }];
  const html = yaelCommissionsViewHtml(backBar, state);
  assert.match(html, /data-yael-commission-history/);
  assert.match(html, /YAEL-DEC2026-2\.pdf/);
  assert.doesNotMatch(html, /אישור הביצוע הופק מנתוני הגבייה העדכניים/);
  assert.doesNotMatch(yaelJs, /אישור הביצוע הופק מנתוני הגבייה העדכניים/);
  assert.doesNotMatch(israaJs, /אישור הביצוע הופק מנתוני הגבייה העדכניים/);
  assert.match(commissionHistoryHtml({ prefix: 'yael', docs: state.history }), /data-yael-history-open/);
});

test('signed history rows expose SharePoint PDF only; drafts keep View', () => {
  const signed = {
    id: 'signed-1',
    version: 4,
    status: 'final',
    sharepoint_status: 'stored',
    sharepoint_web_url: 'https://example.test/ESRAA-NOV2026-4.pdf',
    final_pdf_file_name: 'ESRAA-NOV2026-4.pdf',
    total_collections: 1,
    commission_amount: 1,
    signature_meta: { signature: { image: 'x' }, signed_at: '2026-11-30T10:00:00Z' }
  };
  const draft = {
    id: 'draft-1',
    version: 5,
    status: 'draft',
    sharepoint_status: 'stored',
    sharepoint_web_url: 'https://example.test/ESRAA-NOV2026-5.pdf',
    final_pdf_file_name: 'ESRAA-NOV2026-5.pdf',
    total_collections: 1,
    commission_amount: 1
  };
  const signedHtml = commissionHistoryHtml({ prefix: 'israa', docs: [signed] });
  assert.match(signedHtml, /data-israa-history-pdf="signed-1"/);
  assert.match(signedHtml, /data-commission-sharepoint-url="https:\/\/example\.test\/ESRAA-NOV2026-4\.pdf"/);
  assert.doesNotMatch(signedHtml, /data-israa-history-open="signed-1"/);

  const draftHtml = commissionHistoryHtml({ prefix: 'israa', docs: [draft] });
  assert.match(draftHtml, /data-israa-history-open="draft-1"/);
  assert.match(draftHtml, /data-israa-history-pdf="draft-1"/);
});

test('history hides superseded and failed attempts; folder link is present', () => {
  const docs = [
    {
      id: 'ok',
      version: 4,
      status: 'final',
      sharepoint_status: 'stored',
      sharepoint_web_url: 'https://example.test/ESRAA-NOV2026-4.pdf',
      final_pdf_file_name: 'ESRAA-NOV2026-4.pdf',
      total_collections: 1,
      commission_amount: 1,
      signature_meta: { signature: { image: 'x' }, signed_at: '2026-11-30T10:00:00Z' }
    },
    { id: 'fail', version: 3, status: 'draft', sharepoint_status: 'failed', final_pdf_file_name: 'ESRAA-NOV2026-3.pdf', total_collections: 1, commission_amount: 1 },
    { id: 'old', version: 1, status: 'superseded', sharepoint_status: 'none', final_pdf_file_name: 'ESRAA-NOV2026-1.pdf', total_collections: 1, commission_amount: 1 }
  ];
  assert.deepEqual(commissionHistoryDocs(docs).map((d) => d.id), ['ok']);
  const historyHtml = commissionHistoryHtml({ prefix: 'israa', docs });
  assert.match(historyHtml, /ESRAA-NOV2026-4\.pdf/);
  assert.doesNotMatch(historyHtml, /ESRAA-NOV2026-3\.pdf|ESRAA-NOV2026-1\.pdf/);
  assert.doesNotMatch(historyHtml, /data-israa-history-sign="old"|data-israa-history-sign="fail"/);
  assert.doesNotMatch(historyHtml, /data-israa-history-open="ok"/);
  assert.match(historyHtml, /data-israa-history-pdf="ok"/);

  const state = createIsraaCommissionsState(new Date('2026-11-15T12:00:00Z'));
  state.documentReady = true;
  state.workflow = 'signed';
  state.activeDocument = docs[0];
  state.history = docs;
  state.rows = [{ payerKey: 'a', clientName: 'לקוח', amount: 100, source: true }];
  const view = israaCommissionsViewHtml(backBar, state, { user: { role: 'finance' } });
  assert.match(view, /ds-fin-transaction-folder-link/);
  assert.match(view, /עמלות%20-%20%D7%AA%D7%A9%D7%A4%D7%96|%D7%A2%D7%9E%D7%9C%D7%95%D7%AA%20-%20%D7%AA%D7%A9%D7%A4%D7%96/);
  assert.doesNotMatch(view, /data-israa-document/);
});

test('migration and SharePoint function enforce versioning and SharePoint-only storage', () => {
  assert.match(migration, /finance_yael_begin_commission_generation/);
  assert.match(migration, /finance_israa_begin_commission_generation/);
  assert.match(migration, /commission_pdf_file_name/);
  assert.match(migration, /yael_commission_version_unique/);
  assert.match(migration, /drop index if exists finance_private\.yael_commission_one_draft_per_month/);
  assert.match(migration, /sharepoint_item_id/);
  assert.match(sharepointFn, /עמלות - תשפז/);
  assert.match(sharepointFn, /conflictBehavior=fail/);
  assert.match(sharepointFn, /list_versions/);
  assert.match(sharepointFn, /YAEL\|ESRAA/);
  assert.doesNotMatch(sharepointFn, /commission-final-pdfs|storage\.from/);
  assert.match(apiJs, /uploadCommissionSharepointPdf/);
  assert.match(apiJs, /listCommissionSharepointVersions/);
  assert.match(apiJs, /functions\.invoke\('commission-sharepoint'/);
  assert.match(yaelJs, /financeYaelBeginCommissionGeneration/);
  assert.match(israaJs, /financeIsraaBeginCommissionGeneration/);
  assert.match(yaelJs, /sharepointMaxVersion/);
  assert.match(israaJs, /sharepointMaxVersion/);
  assert.match(yaelJs, /uploadCommissionSharepointPdf/);
  assert.match(israaJs, /uploadCommissionSharepointPdf/);
  assert.match(saveMigration, /yael_commission_document_id_required/);
  assert.doesNotMatch(saveMigration, /delete from finance_private\.yael_commission_documents/);
});
