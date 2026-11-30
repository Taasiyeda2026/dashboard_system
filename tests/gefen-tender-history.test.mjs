import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('history migration is additive, private, and logs actual changes from the authenticated actor', async () => {
  const sql = await readFile('supabase/migrations/20261130140000_gefen_tender_change_history.sql', 'utf8');
  assert.match(sql, /alter table public\.gefen_tender_2027_history enable row level security/i);
  assert.match(sql, /grant select on public\.gefen_tender_2027_history to authenticated/i);
  assert.match(sql, /app_current_role\(\).*=\s*'admin'/s);
  assert.match(sql, /exists \(select 1 from public\.gefen_tender_2027 r where r\.id = record_id\)/);
  assert.match(sql, /old\.payload is distinct from new\.payload/);
  assert.match(sql, /auth\.uid\(\), new\.revision/);
  assert.match(sql, /unique \(record_id, revision, area\)/);
  assert.doesNotMatch(sql, /\b(?:delete from|truncate|drop table)\b/i);
  assert.doesNotMatch(sql, /alter table public\.gefen_tender_2027\s/i);
  assert.doesNotMatch(sql, /grant (?:insert|update|delete|all) on public\.gefen_tender_2027_history to authenticated/i);
});

test('history restoration keeps revision checking and routes through the existing secure save RPC', async () => {
  const sql = await readFile('supabase/migrations/20261130140000_gefen_tender_change_history.sql', 'utf8');
  const restore = sql.slice(sql.indexOf('create or replace function public.gefen_tender_2027_restore_history'));
  assert.match(restore, /auth\.uid\(\) is null or public\.app_current_role\(\) is distinct from 'admin'/);
  assert.match(restore, /for update/);
  assert.match(restore, /current_row\.revision is distinct from p_expected_revision/);
  assert.match(restore, /return public\.gefen_tender_2027_save/);
  assert.doesNotMatch(restore, /delete from .*history/i);
});
