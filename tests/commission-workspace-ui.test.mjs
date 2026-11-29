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

test('yael workspace uses dashboard toolbar, single add-row control, and date range only in document', () => {
  const state = createYaelCommissionsState(new Date('2026-11-15T12:00:00Z'));
  state.rows = [
    { payerKey: 'a', clientName: 'לקוח א', amount: 1000, source: true },
    { payerKey: 'b', clientName: 'לקוח ב', amount: 2000, source: true }
  ];
  const html = yaelCommissionsViewHtml(backBar, state);

  assert.match(html, /ds-commission-toolbar/);
  assert.match(html, /class="ds-btn ds-btn--sm"/);
  assert.match(html, /data-yael-import-excel/);
  assert.match(html, /data-yael-print>הדפסה A4</);
  assert.match(html, /yael-file-input-hidden/);
  assert.match(html, /הוספת שורה/);
  assert.equal((html.match(/data-yael-add-row/g) || []).length, 1);
  assert.equal((html.match(/data-yael-remove-row/g) || []).length, 2);
  assert.doesNotMatch(html, /plus-btn/);
  assert.doesNotMatch(html, /🖨️|📊/);
  assert.match(html, /ds-commission-toolbar[\s\S]*id="yaelMonthSelector"/);
  assert.match(html, /id="yaelDateDisplay"[^>]*dir="ltr"/);
  assert.match(html, /commission-actions-col/);
  assert.match(html, /commission-col-client/);
  assert.doesNotMatch(html, /<div class="yael-date-range">[\s\S]*?<select/);
  assert.doesNotMatch(html, /טעינת אקסל: עמודה A/);
  assert.match(html, /שכר בסיס|מע"מ|תיבת תשלום נוספת/);
});

test('israa workspace mirrors toolbar/print ops without salary settlement fields', () => {
  const state = createIsraaCommissionsState(new Date('2026-11-15T12:00:00Z'));
  state.rows = [{ payerKey: 'a', clientName: 'לקוח', amount: 5000, source: true }];
  const html = israaCommissionsViewHtml(backBar, state);

  assert.match(html, /ds-commission-toolbar/);
  assert.match(html, /data-israa-import-excel/);
  assert.match(html, /הדפסה A4/);
  assert.equal((html.match(/data-israa-add-row/g) || []).length, 1);
  assert.equal((html.match(/data-israa-remove-row/g) || []).length, 1);
  assert.match(html, /commission-actions-col/);
  assert.match(html, /id="israaDateDisplay"[^>]*dir="ltr"/);
  assert.doesNotMatch(html, /plus-btn|🖨️|📊/);
  assert.doesNotMatch(html, /שכר בסיס|מע"מ|תיבת תשלום נוספת|סה"כ לתשלום/);
  assert.match(html, /סה"כ עמלת גבייה \(10%\)/);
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
  assert.match(ISRAA_COMMISSION_STYLES, /padding:\s*12mm/);
  assert.match(ISRAA_COMMISSION_STYLES, /width:\s*85%/);
  assert.doesNotMatch(ISRAA_COMMISSION_STYLES, /#israaCollectionsTable th:first-child\s*\{[^}]*display:\s*none/);
  assert.doesNotMatch(YAEL_COMMISSION_STYLES, /#yaelCollectionsTable th:first-child\s*\{[^}]*display:\s*none/);
});
