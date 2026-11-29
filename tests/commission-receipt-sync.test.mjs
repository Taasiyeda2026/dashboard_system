import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLiveCommissionRows,
  commissionSyncMessageAfterReceipt,
  israaLiveGap,
  mergeManualCommissionRows,
  yaelLiveGap
} from '../frontend/src/screens/shared/commission-receipt-sync.js';

const context = {
  receipts: [
    { id: 'r1', received_date: '2026-11-18', amount: 1000, payer_name: 'A', voided_at: null },
    { id: 'r2', received_date: '2026-11-18', amount: 500, payer_name: 'B', voided_at: null }
  ],
  allocations: [
    { id: 'a1', receipt_id: 'r1', account_id: 'acc1', activity_row_id: 'act-y', amount: 1000, released_at: null },
    { id: 'a2', receipt_id: 'r2', account_id: 'acc2', activity_row_id: 'act-e', amount: 500, released_at: null }
  ],
  activities: [
    { row_id: 'act-y', activity_domain: 'Y' },
    { row_id: 'act-e', activity_domain: 'E' }
  ],
  accounts: [
    { id: 'acc1', transaction_account_number: 'Pl1', customer_name: 'לקוח יעל' },
    { id: 'acc2', transaction_account_number: 'Pl2', customer_name: 'לקוח איסראא' }
  ]
};

test('live commission rows respect marketer domains without double counting', () => {
  const yael = buildLiveCommissionRows(context, '2026-11', ['Y', 'EY'], ['E']);
  const israa = buildLiveCommissionRows(context, '2026-11', ['E', 'EY'], ['Y']);
  assert.equal(yael.total, 1000);
  assert.equal(israa.total, 500);
  assert.equal(yael.rows.length, 1);
  assert.equal(israa.rows.length, 1);
});

test('locked document gap is reported and manual rows are preserved on merge', () => {
  const gap = israaLiveGap({ status: 'pending_signature', total_collections: 100 }, context, '2026-11');
  assert.equal(gap.liveTotal, 500);
  assert.equal(gap.gap, 400);
  assert.equal(yaelLiveGap({ status: 'draft', total_collections: 0 }, context, '2026-11'), null);
  const merged = mergeManualCommissionRows(
    [{ clientName: 'ידני', amount: 50, source: false }, { clientName: 'ישן', amount: 9, source: true }],
    [{ clientName: 'חדש', amount: 10, source: true }]
  );
  assert.deepEqual(merged.map((r) => r.clientName), ['חדש', 'ידני']);
});

test('post-receipt sync message distinguishes allocated vs unassigned receipts', () => {
  assert.match(commissionSyncMessageAfterReceipt({ allocated: true, allocationCount: 2 }), /מקור נתוני העמלות/);
  assert.match(commissionSyncMessageAfterReceipt({ allocated: false }), /ללא שיוך/);
});
