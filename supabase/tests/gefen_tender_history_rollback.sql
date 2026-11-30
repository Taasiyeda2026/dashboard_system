-- Manual authenticated contract check against the existing external database.
-- Every mutation, including audit rows, is rolled back. Never commit this transaction.
begin;
do $$
declare
  original public.gefen_tender_2027;
  saved public.gefen_tender_2027;
  restored public.gefen_tender_2027;
  expected_payload jsonb;
  actor uuid;
  entry_id bigint;
  before_count bigint;
  after_count bigint;
  stale_blocked boolean := false;
begin
  select auth_user_id into actor from public.users
  where role = 'admin' and is_active = true and auth_user_id is not null limit 1;
  if actor is null then raise exception 'test_admin_identity_missing'; end if;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'role', 'authenticated')::text, true);
  select * into original from public.gefen_tender_2027 where kind = 'program' order by id limit 1;
  -- The existing RPC canonically reconciles approval tokens on every normal
  -- save. Validate that exact contract, without exempting any content field.
  expected_payload := jsonb_set(original.payload, '{final_answers}',
    public.gefen_tender_2027_reconcile_final_answers(
      coalesce(original.payload->'final_answers', '{}'::jsonb),
      public.gefen_tender_2027_current_answers(original.payload)
    ), true);
  -- Reconciliation helpers are intentionally private; compute the expected
  -- value before switching role, then test every public operation as the user.
  set local role authenticated;
  if not exists(select 1 from public.gefen_tender_2027 where id = original.id)
    then raise exception 'rls_admin_record_missing'; end if;
  saved := public.gefen_tender_2027_save(original.id, original.revision, original.payload, 'save_payload');
  if saved.payload is distinct from expected_payload then raise exception 'existing_save_contract_mismatch'; end if;
  select count(*) into before_count from public.gefen_tender_2027_history where record_id = original.id;
  saved := public.gefen_tender_2027_save(saved.id, saved.revision,
    saved.payload || '{"__history_contract_probe":"temporary"}'::jsonb, 'save_payload');
  select id into entry_id from public.gefen_tender_2027_history
  where record_id = original.id and revision = saved.revision
    and area = '__history_contract_probe' and changed_by = actor;
  if entry_id is null then raise exception 'audit_actor_or_change_missing'; end if;
  restored := public.gefen_tender_2027_restore_history(entry_id, saved.revision);
  if restored.payload is distinct from expected_payload
    or restored.revision <> original.revision + 3 then raise exception 'restoration_contract_mismatch'; end if;
  saved := public.gefen_tender_2027_save(restored.id, restored.revision, restored.payload, 'save_payload');
  select count(*) into after_count from public.gefen_tender_2027_history where record_id = original.id;
  if after_count <> before_count + 2 then raise exception 'unchanged_payload_duplicate_history'; end if;
  begin
    perform public.gefen_tender_2027_save(original.id, original.revision, original.payload, 'save_payload');
  exception when serialization_failure then stale_blocked := true;
  end;
  if not stale_blocked then raise exception 'stale_revision_not_blocked'; end if;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
  select count(*) into after_count from public.gefen_tender_2027_history;
  if after_count <> 0 then raise exception 'unauthorized_history_visible'; end if;
  reset role;
end $$;
rollback;
