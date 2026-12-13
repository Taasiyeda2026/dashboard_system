import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  completePendingInvoiceDrafts,
  invoiceDraftProgressMessage,
  summarizeInvoiceDraftResults
} from '../frontend/src/microsoft/finance-invoice-mail.js';
import {
  issuerOwnedOutlookAccounts,
  issuerOutlookDraftOpsHtml,
  microsoftMailStatusLabel
} from '../frontend/src/screens/finance-transaction-issuance.js';

const user = { auth_user_id: 'issuer', auth_email: 'toni@think.org.il', email: 'toni@think.org.il', role: 'admin', permissions: { manage_finance_transactions: 'yes', finance_access: 'yes' } };

test('microsoft connection labels cover connected disconnected and reconnect', () => {
  assert.equal(microsoftMailStatusLabel('connected'), 'מחובר');
  assert.equal(microsoftMailStatusLabel('disconnected'), 'לא מחובר');
  assert.equal(microsoftMailStatusLabel('reconnect_required'), 'נדרש חיבור מחדש');
});

test('issuer draft ops panel exposes connect complete and failed-only retry controls', () => {
  const html = issuerOutlookDraftOpsHtml({
    financeAuthUserId: 'issuer',
    microsoftMailStatus: 'disconnected',
    draftCompletionProgress: { ready: 2, waiting: 1, failed: 1, missing: 0 },
    transactionContext: {
      accounts: [
        { id: 'a', outlook_owner_id: 'issuer', document_status: 'issued', outlook_status: 'waiting_connection' },
        { id: 'b', outlook_owner_id: 'issuer', document_status: 'issued', outlook_status: 'failed' },
        { id: 'c', outlook_owner_id: 'other', document_status: 'issued', outlook_status: 'waiting_connection' }
      ]
    }
  });
  assert.match(html, /data-finance-microsoft-connect/);
  assert.match(html, /data-finance-complete-drafts/);
  assert.match(html, /data-finance-retry-failed-drafts/);
  assert.match(html, /לא מחובר/);
  assert.match(html, /הושלמו 2/);
  assert.equal(issuerOwnedOutlookAccounts({
    financeAuthUserId: 'issuer',
    transactionContext: { accounts: [
      { id: 'a', outlook_owner_id: 'issuer', document_status: 'issued', outlook_status: 'waiting_connection' },
      { id: 'b', outlook_owner_id: 'issuer', document_status: 'issued', outlook_status: 'failed' }
    ] }
  }).length, 2);
});

test('completePendingInvoiceDrafts drains multiple pending batches with one interactive token', async () => {
  let pendingCalls = 0;
  const dispatches = [];
  const api = {
    pendingFinanceDelegatedAccounts: async ({ reconnected }) => {
      pendingCalls += 1;
      if (pendingCalls === 1) {
        assert.equal(reconnected, true);
        return [{ id: 'a' }, { id: 'b' }];
      }
      if (pendingCalls === 2) {
        assert.equal(reconnected, false);
        return [{ id: 'c' }];
      }
      return [];
    },
    dispatchFinanceTransactionAccount: async (body, options) => {
      dispatches.push({ body, options });
      return { outlookStatus: 'draft_ready' };
    }
  };
  const interactions=[];
  const outcome = await completePendingInvoiceDrafts({
    user,
    api,
    interactive: true,
    tokenProvider: async (_hint, options) => {
      interactions.push(options.interactive);
      return 'token'+interactions.length;
    }
  });
  assert.deepEqual(interactions,[true,false,false]);
  assert.equal(outcome.connected, true);
  assert.equal(outcome.summary.ready, 3);
  assert.deepEqual(dispatches.map((row) => row.body.accountId), ['a', 'b', 'c']);
  assert.deepEqual(dispatches.map(row=>row.options.mailHeaders['x-microsoft-mail-token']),['token1','token2','token3']);
  assert.match(invoiceDraftProgressMessage(outcome.summary), /הושלמו 3/);
});

test('retry-failed path dispatches only selected account ids', async () => {
  const dispatches = [];
  const api = {
    pendingFinanceDelegatedAccounts: async () => [{ id: 'should-not-run' }],
    dispatchFinanceTransactionAccount: async (body) => {
      dispatches.push(body.accountId);
      return { outlookStatus: 'failed' };
    }
  };
  const outcome = await completePendingInvoiceDrafts({
    user,
    api,
    accountIds: ['fail-1', 'fail-2'],
    tokenProvider: async () => 'token'
  });
  assert.deepEqual(dispatches, ['fail-1', 'fail-2']);
  assert.equal(outcome.summary.failed, 2);
  assert.equal(summarizeInvoiceDraftResults(outcome.results).total, 2);
});

test('finance history wires microsoft connect complete and retry actions', async () => {
  const finance = await readFile(new URL('../frontend/src/screens/finance.js', import.meta.url), 'utf8');
  assert.match(finance, /data-finance-complete-drafts/);
  assert.match(finance, /data-finance-retry-failed-drafts/);
  assert.match(finance, /completePendingInvoiceDrafts/);
  assert.match(finance, /microsoftMailConnectionState/);
  assert.match(finance, /interactive: true/);
});
