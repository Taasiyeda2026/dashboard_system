import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { displayGefenProgramNumber, invoiceCustomerActivityName } from '../frontend/src/screens/finance-transaction-issuance.js';

const pdf = readFileSync(new URL('../supabase/functions/finance-transaction-accounts/index.ts', import.meta.url), 'utf8');
const ids = [
  'ACT-868f7688-a8a5-42d3-939f-0523b159dfe1',
  'ACT-bcedf1c6-d586-452b-8c5a-30283702fae4'
];

test('האלה green leadership keeps operational identity and invoices as biomimicry 6089', () => {
  for (const activityRowId of ids) {
    assert.equal(invoiceCustomerActivityName({ activityRowId, activityName: 'מנהיגות ירוקה' }), 'ביומימיקרי');
    assert.equal(displayGefenProgramNumber({ activityRowId, activityName: 'מנהיגות ירוקה', gefenNumber: '67867', activityNo: '67867' }), '6089');
  }
  assert.equal(invoiceCustomerActivityName({ activityRowId: 'school_2027_067', activityName: 'מנהיגות ירוקה' }), 'מנהיגות ירוקה');
  assert.equal(displayGefenProgramNumber({ activityName: 'מנהיגות ירוקה', gefenNumber: '67867', activityNo: '67867' }), '67867');
  assert.match(pdf, /HAELA_GREEN_INVOICE_IDS/);
  assert.match(pdf, /return \{name: 'ביומימיקרי', gefen: '6089'\}/);
});
