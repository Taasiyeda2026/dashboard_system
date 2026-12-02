-- Run against a disposable database with the four synthetic application accounts.
begin;

do $$
declare
  admin_id constant uuid := '00000000-0000-4000-8000-000000000001';
  personal_id constant uuid := '00000000-0000-4000-8000-000000000002';
  peer_id constant uuid := '00000000-0000-4000-8000-000000000003';
  staff_id constant uuid := '00000000-0000-4000-8000-000000000004';
  denied_id uuid;
  saved public.gefen_tender_2027;
  entry_id bigint;
begin
  insert into public.gefen_tender_2027 (id, kind, title)
  values ('personal-access-fixture','program','Synthetic tender fixture');

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  if not public.gefen_tender_2027_can_access() then raise exception 'admin access missing'; end if;
  saved := public.gefen_tender_2027_save('personal-access-fixture', 0, '{"notes":"admin"}');
  if saved.revision <> 1 then raise exception 'admin save failed'; end if;

  perform set_config('request.jwt.claim.sub', personal_id::text, true);
  if public.app_current_role() <> 'business_development_manager'
    or not public.gefen_tender_2027_can_access()
    or not exists (select 1 from public.gefen_tender_2027 where id = saved.id and payload->>'notes' = 'admin')
  then raise exception 'personal access, shared read or base role failed'; end if;

  begin
    perform public.gefen_tender_2027_save(saved.id, 0, '{"notes":"stale"}');
    raise exception 'stale revision accepted';
  exception when serialization_failure then null;
  end;
  saved := public.gefen_tender_2027_save(saved.id, saved.revision, '{"notes":"personal"}');
  select id into strict entry_id from public.gefen_tender_2027_history
    where record_id = saved.id and revision = saved.revision and area = 'notes' and changed_by = personal_id;
  if (select count(*) from public.gefen_tender_2027_history_actors(saved.id, array[admin_id, personal_id, peer_id])) <> 2
  then raise exception 'history actor names missing or leaked'; end if;
  saved := public.gefen_tender_2027_restore_history(entry_id, saved.revision);
  if saved.revision <> 3 or saved.payload->>'notes' <> 'admin' then raise exception 'restore failed'; end if;
  update public.gefen_tender_2027 set payload = '{}' where id = saved.id;
  if found then raise exception 'personal direct update bypassed revision checks'; end if;

  foreach denied_id in array array[peer_id, staff_id, null::uuid] loop
    perform set_config('request.jwt.claim.sub', coalesce(denied_id::text, ''), true);
    if public.gefen_tender_2027_can_access()
      or exists (select 1 from public.gefen_tender_2027)
      or exists (select 1 from public.gefen_tender_2027_history)
      or exists (select 1 from public.gefen_tender_2027_history_actors(saved.id, array[admin_id]))
    then raise exception 'unauthorized read'; end if;
    begin
      perform public.gefen_tender_2027_save(saved.id, saved.revision, '{}');
      raise exception 'unauthorized save';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.gefen_tender_2027_restore_history(entry_id, saved.revision);
      raise exception 'unauthorized restore';
    exception when insufficient_privilege then null;
    end;
  end loop;

  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  if not exists (select 1 from public.gefen_tender_2027_history
    where record_id = saved.id and revision = 3 and changed_by = personal_id)
  then raise exception 'admin cannot see personal restoration attribution'; end if;
  reset role;
end $$;

rollback;
