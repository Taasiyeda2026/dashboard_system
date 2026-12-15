import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const ROOT = new URL('../', import.meta.url);
const provenanceMigrationUrl = new URL('supabase/migrations/20260914105000_activity_operational_identity_and_soft_delete.sql', ROOT);
const permanentDeleteMigrationUrl = new URL('supabase/migrations/20260924101500_activity_delete_planning_meetings.sql', ROOT);
const israDeletePermissionMigrationUrl = new URL('supabase/migrations/20261006145905_grant_israa_activity_delete_permission.sql', ROOT);
const apiUrl = new URL('frontend/src/api.js', ROOT);

test('proposal linkage remains provenance after creation so operational catalog edits are not reverted', async () => {
  const migration = await readFile(provenanceMigrationUrl, 'utf8');

  assert.match(migration, /create or replace function public\.enforce_proposal_activity_catalog_identity\(\)/i);
  assert.match(migration, /if tg_op = 'UPDATE'[\s\S]*new\.proposal_item_id is not distinct from old\.proposal_item_id[\s\S]*return new;/i);
  assert.match(migration, /select \*[\s\S]*from public\.proposal_agreement_items[\s\S]*where id = new\.proposal_item_id/i);
  assert.match(migration, /new\.activity_no := v_canonical_no/i, 'creation/re-link must still canonicalize proposal-linked activities');
});

test('reversible archive supersedes the historical permanent delete trigger', async () => {
  const [migration, api] = await Promise.all([
    readFile(permanentDeleteMigrationUrl, 'utf8'),
    readFile(apiUrl, 'utf8')
  ]);

  assert.match(migration, /create or replace function public\.hard_delete_activity_after_deleted_status\(\)/i);
  assert.match(migration, /security definer/i);
  assert.match(migration, /app_can_delete_activity\(\)/i);
  assert.match(migration, /attendance_records/i);
  assert.match(migration, /activity_completion_approval_uploads/i);
  assert.match(migration, /activity_coordination_dispatch_items/i);
  assert.match(migration, /finance_collection_tracking/i);
  assert.match(migration, /finance_transaction_account_lines/i);
  assert.match(migration, /finance_transaction_account_meetings/i);
  assert.match(migration, /activity_meetings/i);
  assert.match(migration, /delete from public\.activity_meetings[\s\S]*where source_row_id = new\.row_id/i, 'planning meeting rows must be removed with the activity');
  assert.match(migration, /course_meeting_cancellations/i);
  assert.match(migration, /course_meeting_instructor_history/i);
  assert.match(migration, /delete from public\.activities[\s\S]*where id = new\.id[\s\S]*row_id = new\.row_id/i);
  assert.match(migration, /create trigger trg_hard_delete_activity_after_deleted_status[\s\S]*after update of status/i);
  assert.match(migration, /revoke delete on table public\.activities from authenticated/i, 'direct client DELETE must stay closed');
  assert.doesNotMatch(migration, /delete from public\.attendance_records/i, 'operational evidence must never be silently deleted');
  assert.doesNotMatch(migration, /delete from public\.finance_transaction_account_/i, 'finance evidence must never be silently deleted');
  const planningDeleteAt = migration.indexOf('delete from public.activity_meetings');
  const activityDeleteAt = migration.indexOf('delete from public.activities');
  assert.ok(planningDeleteAt > -1 && activityDeleteAt > planningDeleteAt, 'planning rows must be deleted before the activity row');

  const current = await readFile(new URL('../supabase/migrations/20261215131500_activity_role_requests.sql',import.meta.url),'utf8');
  assert.match(current,/drop trigger trg_hard_delete_activity_after_deleted_status/);
  assert.match(current,/revoke delete, truncate on public.activities/);
  assert.match(current,/activity_physical_delete_disabled/);
  assert.match(current,/insert into activity_workflow.archives/);
  assert.doesNotMatch(current,/delete from public\.(activities|activity_meetings|attendance_records|finance_transaction_)/i);
  assert.match(api,/deleteActivity:[\s\S]*?activityWorkflow\('archive_activity'/);
});

test('Israa receives only the explicit activity-delete capability', async () => {
  const migration = await readFile(israDeletePermissionMigrationUrl, 'utf8');

  assert.match(migration, /create or replace function public\.app_can_delete_activity\(\)/i);
  assert.match(migration, /public\.app_current_role\(\) in \('admin', 'operation_manager'\)/i);
  assert.match(migration, /public\.app_has_permission\('can_delete_activity'\)/i);
  assert.match(migration, /jsonb_set\([\s\S]*\{can_delete_activity\}[\s\S]*"yes"/i);
  assert.match(migration, /where emp_id = '3030'[\s\S]*username = 'esraaa'[\s\S]*is_active = true/i);
  assert.doesNotMatch(migration, /set\s+role\s*=/i, 'the migration must not broaden Israa by changing her application role');
});


test('admin-only soft removal retains sent coordination and all accounting/audit guards',async()=>{
  const migration=await readFile(new URL('supabase/migrations/20261022092000_admin_soft_remove_sent_coordination.sql',ROOT),'utf8');
  assert.match(migration,/public\.app_can_delete_activity\(\)/);
  assert.match(migration,/public\.app_current_role\(\) is distinct from 'admin'/);
  assert.match(migration,/sent_coordination_exists/);
  assert.match(migration,/return new/);
  assert.match(migration,/attendance_records/);
  assert.match(migration,/activity_completion_approval_uploads/);
  assert.match(migration,/finance_collection_tracking/);
  assert.match(migration,/finance_transaction_account_lines/);
  assert.match(migration,/finance_transaction_account_meetings/);
  assert.match(migration,/course_meeting_instructor_history/);
  assert.match(migration,/course_meeting_cancellations/);
  const returnForSent=migration.indexOf('if sent_coordination_exists then');
  const hardDelete=migration.indexOf('delete from public.activities');
  const accountingBlock=migration.indexOf('finance_transaction_account_meetings');
  assert.ok(accountingBlock>-1 && returnForSent>accountingBlock && hardDelete>returnForSent,
    'Sent coordination is preserved only after all evidence safeguards and before any cleanup');
  assert.doesNotMatch(migration,/delete from public\.activity_coordination_dispatches/);
  assert.doesNotMatch(migration,/delete from public\.attendance_records/);
});
