import test from 'node:test';
import assert from 'node:assert/strict';
import {
  YAEL_COMMISSION_ELIGIBILITY_START,
  buildYaelCollectionFromReceipts,
  buildYaelMonthOptions,
  calculateYaelPaymentTotals,
  collectionsTotalFromRows,
  defaultYaelMonthKey,
  roundMoney
} from '../frontend/src/screens/yael-commissions/yael-commissions-logic.js';

test('yael payment formulas match the approved numeric example', () => {
  const totals = calculateYaelPaymentTotals({
    collectionsTotal: 100000,
    paidAmount: 5000,
    previousBalance: 2000
  });
  assert.equal(totals.commission, 6000);
  assert.equal(totals.baseSalary, 14000);
  assert.equal(totals.beforeVat, 20000);
  assert.equal(totals.vat, 3600);
  assert.equal(totals.totalWithVat, 23600);
  assert.equal(totals.optionalTotal, 20600);
});

test('Y and EY are fully included and E is excluded without splitting EY', () => {
  const built = buildYaelCollectionFromReceipts({
    monthKey: '2026-11',
    receipts: [
      { id: 'r1', payer_key: 'p1', payer_name: 'לקוח Y', amount: 20000, received_date: '2026-11-10', voided_at: null },
      { id: 'r2', payer_key: 'p2', payer_name: 'לקוח E', amount: 30000, received_date: '2026-11-10', voided_at: null },
      { id: 'r3', payer_key: 'p3', payer_name: 'לקוח EY', amount: 50000, received_date: '2026-11-10', voided_at: null }
    ],
    allocations: [
      { id: 'a1', receipt_id: 'r1', activity_row_id: 'act-y', amount: 20000, released_at: null },
      { id: 'a2', receipt_id: 'r2', activity_row_id: 'act-e', amount: 30000, released_at: null },
      { id: 'a3', receipt_id: 'r3', activity_row_id: 'act-ey', amount: 50000, released_at: null }
    ],
    activityDomainByRowId: new Map([['act-y', 'Y'], ['act-e', 'E'], ['act-ey', 'EY']])
  });
  assert.equal(collectionsTotalFromRows(built.rows), 70000);
  const totals = calculateYaelPaymentTotals({ collectionsTotal: 70000 });
  assert.equal(totals.commission, 4200);
  assert.deepEqual(built.rows.map((row) => row.payerKey).sort(), ['p1', 'p3']);
});

test('split allocations across domains count only Y/EY amounts', () => {
  const built = buildYaelCollectionFromReceipts({
    monthKey: '2026-11',
    receipts: [
      { id: 'r1', payer_key: 'school:1', payer_name: 'בית ספר', amount: 100000, received_date: '2026-11-15', voided_at: null }
    ],
    allocations: [
      { id: 'a1', receipt_id: 'r1', activity_row_id: 'y', amount: 40000, released_at: null },
      { id: 'a2', receipt_id: 'r1', activity_row_id: 'e', amount: 35000, released_at: null },
      { id: 'a3', receipt_id: 'r1', activity_row_id: 'ey', amount: 25000, released_at: null }
    ],
    activityDomainByRowId: new Map([['y', 'Y'], ['e', 'E'], ['ey', 'EY']])
  });
  assert.equal(built.rows.length, 1);
  assert.equal(built.rows[0].amount, 65000);
  assert.equal(calculateYaelPaymentTotals({ collectionsTotal: 65000 }).commission, 3900);
});

test('voided receipts and released allocations are ignored', () => {
  const built = buildYaelCollectionFromReceipts({
    monthKey: '2026-11',
    receipts: [
      { id: 'r1', payer_key: 'p1', payer_name: 'A', amount: 1000, received_date: '2026-11-01', voided_at: '2026-11-02' },
      { id: 'r2', payer_key: 'p2', payer_name: 'B', amount: 2000, received_date: '2026-11-01', voided_at: null }
    ],
    allocations: [
      { id: 'a1', receipt_id: 'r2', activity_row_id: 'y', amount: 2000, released_at: '2026-11-03' }
    ],
    activityDomainByRowId: new Map([['y', 'Y']])
  });
  assert.equal(built.rows.length, 0);
  assert.equal(collectionsTotalFromRows(built.rows), 0);
});

test('receipts before November 2026 and outside selected month are excluded', () => {
  const built = buildYaelCollectionFromReceipts({
    monthKey: '2026-11',
    receipts: [
      { id: 'r0', payer_key: 'p0', payer_name: 'ישן', amount: 999, received_date: '2026-10-31', voided_at: null, activity_row_id: 'y' },
      { id: 'r1', payer_key: 'p1', payer_name: 'נובמבר', amount: 1000, received_date: '2026-11-01', voided_at: null, activity_row_id: 'y' },
      { id: 'r2', payer_key: 'p2', payer_name: 'דצמבר', amount: 2000, received_date: '2026-12-01', voided_at: null, activity_row_id: 'y' }
    ],
    allocations: [],
    activityDomainByRowId: new Map([['y', 'Y']])
  });
  assert.equal(collectionsTotalFromRows(built.rows), 1000);
  assert.equal(YAEL_COMMISSION_ELIGIBILITY_START, '2026-11-01');
});

test('multiple receipts for the same payer are aggregated', () => {
  const built = buildYaelCollectionFromReceipts({
    monthKey: '2026-11',
    receipts: [
      { id: 'r1', payer_key: 'school:9', payer_name: 'אותו לקוח', amount: 100, received_date: '2026-11-02', voided_at: null },
      { id: 'r2', payer_key: 'school:9', payer_name: 'אותו לקוח', amount: 250, received_date: '2026-11-20', voided_at: null }
    ],
    allocations: [
      { id: 'a1', receipt_id: 'r1', activity_row_id: 'y', amount: 100, released_at: null },
      { id: 'a2', receipt_id: 'r2', activity_row_id: 'ey', amount: 250, released_at: null }
    ],
    activityDomainByRowId: new Map([['y', 'Y'], ['ey', 'EY']])
  });
  assert.equal(built.rows.length, 1);
  assert.equal(built.rows[0].amount, 350);
  assert.equal(built.rows[0].details.length, 2);
});

test('unknown domains are sent to review and not auto-included', () => {
  const built = buildYaelCollectionFromReceipts({
    monthKey: '2026-11',
    receipts: [
      { id: 'r1', payer_key: 'p1', payer_name: 'לא ידוע', amount: 500, received_date: '2026-11-05', voided_at: null }
    ],
    allocations: [
      { id: 'a1', receipt_id: 'r1', activity_row_id: 'mystery', amount: 500, released_at: null }
    ],
    activityDomainByRowId: new Map([['mystery', 'ZZ']])
  });
  assert.equal(built.rows.length, 0);
  assert.equal(built.reviewItems.length, 1);
  assert.equal(built.reviewItems[0].reason, 'unknown_domain');
});

test('month options start at November 2026 and default to current Israel month', () => {
  const now = new Date('2027-02-10T12:00:00Z');
  const options = buildYaelMonthOptions(now);
  assert.equal(options[0].key, '2026-11');
  assert.equal(options[0].label, 'נובמבר 2026');
  assert.ok(options.some((option) => option.key === '2027-02' && option.label === 'פברואר 2027'));
  assert.ok(!options.some((option) => option.key === '2026-10'));
  assert.equal(defaultYaelMonthKey(now), '2027-02');
  assert.equal(defaultYaelMonthKey(new Date('2026-10-15T12:00:00Z')), '2026-11');
});

test('empty qualifying month yields zero commission with base salary path', () => {
  const totals = calculateYaelPaymentTotals({ collectionsTotal: 0 });
  assert.equal(totals.commission, 0);
  assert.equal(totals.beforeVat, 14000);
  assert.equal(totals.vat, 2520);
  assert.equal(totals.totalWithVat, 16520);
  assert.equal(roundMoney(1.005 + 1.005), 2.01);
});

test('eligible allocations unify by transaction account, not allocation rows', () => {
  const built = buildYaelCollectionFromReceipts({
    monthKey: '2026-11',
    receipts: [
      { id: 'r1', payer_key: 'school:1', payer_name: 'בית ספר', amount: 10000, received_date: '2026-11-10', voided_at: null },
      { id: 'r2', payer_key: 'school:1', payer_name: 'בית ספר', amount: 4000, received_date: '2026-11-20', voided_at: null }
    ],
    allocations: [
      { id: 'a1', receipt_id: 'r1', account_id: 'acc-1', activity_row_id: 'y1', amount: 6000, released_at: null },
      { id: 'a2', receipt_id: 'r1', account_id: 'acc-1', activity_row_id: 'y2', amount: 4000, released_at: null },
      { id: 'a3', receipt_id: 'r2', account_id: 'acc-2', activity_row_id: 'y3', amount: 4000, released_at: null }
    ],
    accounts: [
      { id: 'acc-1', transaction_account_number: 'Pl1', customer_name: 'חשבון א', payer_key: 'school:1' },
      { id: 'acc-2', transaction_account_number: 'Pl2', customer_name: 'חשבון ב', payer_key: 'school:1' }
    ],
    activityDomainByRowId: new Map([['y1', 'Y'], ['y2', 'Y'], ['y3', 'EY']])
  });
  assert.equal(built.rows.length, 2);
  assert.equal(collectionsTotalFromRows(built.rows), 14000);
  assert.deepEqual(
    built.rows.map((row) => ({ accountId: row.accountId, amount: row.amount, clientName: row.clientName })),
    [
      { accountId: 'acc-1', amount: 10000, clientName: 'חשבון א' },
      { accountId: 'acc-2', amount: 4000, clientName: 'חשבון ב' }
    ]
  );
});

test('unassigned and voided receipts stay out of auto-generated certificate totals', () => {
  const built = buildYaelCollectionFromReceipts({
    monthKey: '2026-11',
    receipts: [
      { id: 'r1', payer_key: null, payer_name: 'גפן', amount: 4680, received_date: '2026-11-18', voided_at: null },
      { id: 'r2', payer_key: 'school:9', payer_name: 'שולם', amount: 1000, received_date: '2026-11-18', voided_at: null }
    ],
    allocations: [
      { id: 'a1', receipt_id: 'r2', account_id: 'acc-9', activity_row_id: 'y', amount: 1000, released_at: null }
    ],
    accounts: [{ id: 'acc-9', customer_name: 'שולם', payer_key: 'school:9' }],
    activityDomainByRowId: new Map([['y', 'Y']])
  });
  assert.equal(collectionsTotalFromRows(built.rows), 1000);
  assert.equal(built.reviewItems.length, 1);
  assert.equal(built.reviewItems[0].reason, 'unassigned_receipt');
});
