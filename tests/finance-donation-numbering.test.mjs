import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const enableSql = readFileSync(
  join(root, 'supabase/migrations/20261129194500_finance_donation_rc266s_enable.sql'),
  'utf8'
);
const seedSql = readFileSync(
  join(root, 'supabase/migrations/20261129193000_finance_donation_account_kind_numbering.sql'),
  'utf8'
);
const edgePdf = readFileSync(
  join(root, 'supabase/functions/finance-transaction-accounts/index.ts'),
  'utf8'
);

test('donation enable migration replaces PID with approved RC266s50000022 series', () => {
  assert.match(enableSql, /prefix = 'RC266s'/);
  assert.match(enableSql, /next_number = 50000022/);
  assert.match(enableSql, /enabled = true/);
  assert.match(enableSql, /where series_key = 'donation'/);
  assert.doesNotMatch(enableSql, /series_key = 'regular'[\s\S]{0,80}next_number/);
  assert.match(enableSql, /prefix ~ '\^\[A-Za-z\]\[A-Za-z0-9\]\{0,11\}\$'/);
  assert.match(enableSql, /account_number_allocation_exhausted|transaction_account_number = candidate/);
});

test('donation seed migration keeps provisional PID disabled until owner approval migration', () => {
  assert.match(seedSql, /values \('donation', 'PID', 26000001, false\)/);
  assert.match(seedSql, /allocate_account_number/);
  assert.match(seedSql, /account_kind in \('regular', 'donation'\)/);
});

test('finance PDF edge function marks donation accounts with תרומה', () => {
  assert.match(edgePdf, /donationMarker/);
  assert.match(edgePdf, /\| תרומה/);
  assert.match(edgePdf, /account_kind/);
});
