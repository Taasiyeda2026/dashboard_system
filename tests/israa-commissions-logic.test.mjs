import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIsraaCollectionFromReceipts,
  calculateIsraaCommissionTotals,
  collectionsTotalFromRows
} from '../frontend/src/screens/israa-commissions/israa-commissions-logic.js';
import {
  buildYaelCollectionFromReceipts,
  calculateYaelPaymentTotals,
  collectionsTotalFromRows as yaelCollectionsTotal
} from '../frontend/src/screens/yael-commissions/yael-commissions-logic.js';

test('israa commission formulas use 10% with no salary or VAT path', () => {
  const totals = calculateIsraaCommissionTotals({ collectionsTotal: 100000 });
  assert.equal(totals.commission, 10000);
  assert.equal(totals.commissionRate, 0.1);
  assert.equal(Object.prototype.hasOwnProperty.call(totals, 'baseSalary'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(totals, 'vat'), false);
});

test('E and EY are fully included for Israa while Y is excluded', () => {
  const built = buildIsraaCollectionFromReceipts({
    monthKey: '2026-11',
    receipts: [
      { id: 'r1', payer_key: 'p1', payer_name: 'E', amount: 40000, received_date: '2026-11-10', voided_at: null },
      { id: 'r2', payer_key: 'p2', payer_name: 'Y', amount: 30000, received_date: '2026-11-10', voided_at: null },
      { id: 'r3', payer_key: 'p3', payer_name: 'EY', amount: 60000, received_date: '2026-11-10', voided_at: null }
    ],
    allocations: [
      { id: 'a1', receipt_id: 'r1', activity_row_id: 'e', amount: 40000, released_at: null },
      { id: 'a2', receipt_id: 'r2', activity_row_id: 'y', amount: 30000, released_at: null },
      { id: 'a3', receipt_id: 'r3', activity_row_id: 'ey', amount: 60000, released_at: null }
    ],
    activityDomainByRowId: new Map([['e', 'E'], ['y', 'Y'], ['ey', 'EY']])
  });
  assert.equal(collectionsTotalFromRows(built.rows), 100000);
  assert.equal(calculateIsraaCommissionTotals({ collectionsTotal: 100000 }).commission, 10000);
  assert.deepEqual(built.rows.map((row) => row.payerKey).sort(), ['p1', 'p3']);
});

test('EY remains fully included independently for Yael and Israa', () => {
  const shared = {
    monthKey: '2026-11',
    receipts: [
      { id: 'r1', payer_key: 'p1', payer_name: 'משותף', amount: 50000, received_date: '2026-11-05', voided_at: null }
    ],
    allocations: [
      { id: 'a1', receipt_id: 'r1', activity_row_id: 'ey', amount: 50000, released_at: null }
    ],
    activityDomainByRowId: new Map([['ey', 'EY']])
  };
  const israa = buildIsraaCollectionFromReceipts(shared);
  const yael = buildYaelCollectionFromReceipts(shared);
  assert.equal(collectionsTotalFromRows(israa.rows), 50000);
  assert.equal(yaelCollectionsTotal(yael.rows), 50000);
  assert.equal(calculateIsraaCommissionTotals({ collectionsTotal: 50000 }).commission, 5000);
  assert.equal(calculateYaelPaymentTotals({ collectionsTotal: 50000 }).commission, 3000);
});

test('voided and released amounts are ignored for Israa', () => {
  const built = buildIsraaCollectionFromReceipts({
    monthKey: '2026-11',
    receipts: [
      { id: 'r1', payer_key: 'p1', payer_name: 'A', amount: 1000, received_date: '2026-11-01', voided_at: '2026-11-02' },
      { id: 'r2', payer_key: 'p2', payer_name: 'B', amount: 2000, received_date: '2026-11-01', voided_at: null }
    ],
    allocations: [
      { id: 'a1', receipt_id: 'r2', activity_row_id: 'e', amount: 2000, released_at: '2026-11-03' }
    ],
    activityDomainByRowId: new Map([['e', 'E']])
  });
  assert.equal(built.rows.length, 0);
});

test('empty qualifying month yields zero collection and commission', () => {
  const totals = calculateIsraaCommissionTotals({ collectionsTotal: 0 });
  assert.equal(totals.totalCollections, 0);
  assert.equal(totals.commission, 0);
});

test('israa unifies partial account payments into one row per transaction account', () => {
  const built = buildIsraaCollectionFromReceipts({
    monthKey: '2026-11',
    receipts: [
      { id: 'r1', payer_key: 'school:2', payer_name: 'לקוח', amount: 3000, received_date: '2026-11-05', voided_at: null },
      { id: 'r2', payer_key: 'school:2', payer_name: 'לקוח', amount: 2000, received_date: '2026-11-25', voided_at: null }
    ],
    allocations: [
      { id: 'a1', receipt_id: 'r1', account_id: 'acc-e', activity_row_id: 'e1', amount: 3000, released_at: null },
      { id: 'a2', receipt_id: 'r2', account_id: 'acc-e', activity_row_id: 'e1', amount: 2000, released_at: null }
    ],
    accounts: [{ id: 'acc-e', customer_name: 'לקוח E', payer_key: 'school:2', transaction_account_number: 'Pl9' }],
    activityDomainByRowId: new Map([['e1', 'E']])
  });
  assert.equal(built.rows.length, 1);
  assert.equal(built.rows[0].amount, 5000);
  assert.equal(built.rows[0].accountId, 'acc-e');
  assert.equal(built.rows[0].clientName, 'לקוח E');
});

test('each linked activity overrides conflicting receipt and allocation domains for both commissions', () => {
  const options = {
    monthKey: '2026-12',
    receipts: [
      { id: 'r', payer_key: 'same', received_date: '2026-12-10', amount: 600, activity_domain: 'E' },
      { id: 'direct', payer_key: 'same', received_date: '2026-12-10', amount: 70, activity_row_id: 'y', activity_domain: 'E' }
    ],
    allocations: [
      { id: 'a1', receipt_id: 'r', account_id: 'same', activity_row_id: 'y', amount: 100, activity_domain: '' },
      { id: 'a2', receipt_id: 'r', account_id: 'same', activity_row_id: 'e', amount: 200, activity_domain: 'Y' },
      { id: 'a3', receipt_id: 'r', account_id: 'same', activity_row_id: 'ey', amount: 300, activity_domain: 'E' }
    ],
    activities: [
      { row_id: 'y', activity_domain: 'Y' },
      { row_id: 'e', activity_domain: 'E' },
      { row_id: 'ey', activity_domain: 'EY' }
    ]
  };
  assert.equal(yaelCollectionsTotal(buildYaelCollectionFromReceipts(options).rows), 470);
  assert.equal(collectionsTotalFromRows(buildIsraaCollectionFromReceipts(options).rows), 500);
});

test('a missing activity domain cannot be supplied by the receipt or allocation', () => {
  const options = {
    monthKey: '2026-12',
    receipts: [{ id: 'r', received_date: '2026-12-10', amount: 100 }],
    allocations: [{ id: 'a', receipt_id: 'r', activity_row_id: 'missing', amount: 100, activity_domain: 'EY' }],
    activities: [{ row_id: 'missing', activity_domain: null }]
  };
  for (const build of [buildYaelCollectionFromReceipts, buildIsraaCollectionFromReceipts]) {
    const result = build(options);
    assert.equal(result.rows.length, 0);
    assert.equal(result.reviewItems[0].reason, 'missing_domain');
  }
});
