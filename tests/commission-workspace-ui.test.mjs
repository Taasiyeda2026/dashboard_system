import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  createYaelCommissionsState,
  yaelCommissionsViewHtml
} from '../frontend/src/screens/yael-commissions/finance-yael-commissions.js';
import {
  createIsraaCommissionsState,
  israaCommissionsViewHtml
} from '../frontend/src/screens/israa-commissions/finance-israa-commissions.js';
import { YAEL_COMMISSION_STYLES } from '../frontend/src/screens/yael-commissions/yael-commissions-styles.js';
import { ISRAA_COMMISSION_STYLES } from '../frontend/src/screens/israa-commissions/israa-commissions-styles.js';

const backBar = (title) => `<div class="ds-fin-backbar">${title}</div>`;
const rootDir = dirname(fileURLToPath(import.meta.url));

test('yael entry screen shows only month picker and generate button without a blank certificate', () => {
  const state = createYaelCommissionsState(new Date('2026-11-15T12:00:00Z'));
  const html = yaelCommissionsViewHtml(backBar, state);

  assert.match(html, /ds-commission-toolbar/);
  assert.match(html, /id="yaelMonthSelector"/);
  assert.match(html, /data-yael-generate-certificate/);
  assert.match(html, /הפקת אישור ביצוע/);
  assert.match(html, /ds-commission-generate-btn/);
  assert.match(html, /data-commission-document-ready="0"/);
  assert.doesNotMatch(html, /data-yael-document/);
  assert.doesNotMatch(html, /data-yael-transfer-sign|data-yael-print|data-yael-export-excel/);
  assert.doesNotMatch(html, /data-yael-import-excel|שמירת טיוטה|עדכון נתוני גבייה|פירוט תקבולים/);
  assert.match(html, /בחרו חודש גבייה והפיקו אישור ביצוע/);
  assert.match(html, /data-yael-commission-history/);
});

test('yael generated document keeps certificate layout and post-generate actions', () => {
  const state = createYaelCommissionsState(new Date('2026-11-15T12:00:00Z'));
  state.documentReady = true;
  state.rows = [
    { payerKey: 'a', clientName: 'לקוח א', amount: 1000, source: true },
    { payerKey: 'b', clientName: 'לקוח ב', amount: 2000, source: true }
  ];
  const html = yaelCommissionsViewHtml(backBar, state, { user: { role: 'finance' } });

  assert.match(html, /data-commission-document-ready="1"/);
  assert.match(html, /data-yael-document/);
  assert.match(html, /data-yael-generate-certificate/);
  assert.match(html, /data-yael-transfer-sign/);
  assert.match(html, /data-yael-print>הדפסה A4</);
  assert.match(html, /data-yael-export-excel/);
  assert.equal((html.match(/data-yael-add-row/g) || []).length, 1);
  assert.equal((html.match(/data-yael-remove-row/g) || []).length, 2);
  assert.doesNotMatch(html, /data-yael-import-excel|שמירת טיוטה|עדכון נתוני גבייה/);
  assert.match(html, /שכר בסיס|מע"מ|תיבת תשלום נוספת/);
  assert.match(html, /id="yaelDateDisplay"[^>]*dir="ltr"/);
});

test('pending months keep generate + internal preview; signed months hide internal document', () => {
  const pending = createYaelCommissionsState(new Date('2026-11-15T12:00:00Z'));
  pending.documentReady = true;
  pending.workflow = 'pending_signature';
  pending.activeDocument = { status: 'pending_signature' };
  pending.rows = [{ payerKey: 'a', clientName: 'לקוח', amount: 1000, source: true }];
  const pendingHtml = yaelCommissionsViewHtml(backBar, pending, { user: { role: 'finance' } });
  assert.match(pendingHtml, /data-yael-generate-certificate/);
  assert.match(pendingHtml, /המסמך ממתין לחתימה/);
  assert.match(pendingHtml, /data-yael-document/);
  assert.match(pendingHtml, /data-yael-print/);

  const signed = createIsraaCommissionsState(new Date('2026-11-15T12:00:00Z'));
  signed.documentReady = true;
  signed.workflow = 'signed';
  signed.activeDocument = {
    status: 'final',
    sharepoint_web_url: 'https://example.test/file',
    sharepoint_status: 'stored',
    signature_meta: { signature: { image: 'x' }, signed_at: '2026-11-29T09:00:00Z' }
  };
  signed.rows = [{ payerKey: 'a', clientName: 'לקוח', amount: 5000, source: true }];
  signed.history = [signed.activeDocument];
  const signedHtml = israaCommissionsViewHtml(backBar, signed, { user: { role: 'finance' } });
  assert.match(signedHtml, /data-israa-generate-certificate/);
  assert.doesNotMatch(signedHtml, /data-israa-document/);
  assert.doesNotMatch(signedHtml, /data-israa-open-pdf|data-israa-send-mail|data-israa-print/);
  assert.doesNotMatch(signedHtml, /data-israa-add-row|data-israa-remove-row/);
  assert.match(signedHtml, /data-commission-document-ready="0"/);
});

test('israa entry mirrors generate-first flow without salary settlement fields', () => {
  const state = createIsraaCommissionsState(new Date('2026-11-15T12:00:00Z'));
  const entry = israaCommissionsViewHtml(backBar, state);
  assert.match(entry, /data-israa-generate-certificate/);
  assert.doesNotMatch(entry, /data-israa-document/);

  state.documentReady = true;
  state.rows = [{ payerKey: 'a', clientName: 'לקוח', amount: 5000, source: true }];
  const html = israaCommissionsViewHtml(backBar, state, { user: { role: 'finance' } });
  assert.match(html, /data-israa-document/);
  assert.match(html, /הדפסה A4/);
  assert.equal((html.match(/data-israa-add-row/g) || []).length, 1);
  assert.doesNotMatch(html, /שכר בסיס|מע"מ|תיבת תשלום נוספת|סה"כ לתשלום/);
  assert.match(html, /סה"כ עמלת גבייה \(10%\)/);
  assert.doesNotMatch(html, /data-israa-import-excel|שמירת טיוטה/);
});

test('isolated print helper declares A4 page size and strips chrome selectors', () => {
  const printSrc = readFileSync(
    join(rootDir, '../frontend/src/screens/shared/commission-certificate-print.js'),
    'utf8'
  );
  assert.match(printSrc, /size:\s*A4 portrait/);
  assert.match(printSrc, /width:\s*210mm/);
  assert.match(printSrc, /min-height:\s*297mm/);
  assert.match(printSrc, /printCommissionCertificate/);
  assert.match(printSrc, /staticizeFields|commission-print-value/);
  assert.match(printSrc, /commission-actions-col/);
  assert.doesNotMatch(printSrc, /#israaCollectionsTable th:first-child|#yaelCollectionsTable th:first-child/);
  assert.match(YAEL_COMMISSION_STYLES, /@page\s*\{\s*size:\s*A4 portrait/);
  assert.match(ISRAA_COMMISSION_STYLES, /@page\s*\{\s*size:\s*A4 portrait/);
  assert.match(YAEL_COMMISSION_STYLES, /\.ds-commission-generate-btn/);
  assert.match(ISRAA_COMMISSION_STYLES, /\.ds-commission-generate-btn/);
});
