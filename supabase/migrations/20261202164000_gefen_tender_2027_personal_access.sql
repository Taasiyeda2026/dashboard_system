-- Resolve the module grant from the active application account linked to auth.uid().
create or replace function public.gefen_tender_2027_can_access()
returns boolean
language sql stable security definer
set search_path = pg_catalog
as $$
  select exists (
    select 1
    from public.users u
    where u.auth_user_id = (select auth.uid())
      and u.is_active is true
      and (u.role = 'admin' or (
        u.user_id = '3030' and u.role = 'business_development_manager'
      ))
  );
$$;

revoke all on function public.gefen_tender_2027_can_access() from public, anon;
grant execute on function public.gefen_tender_2027_can_access() to authenticated, service_role;

alter policy gefen_tender_admin_read on public.gefen_tender_2027
  using ((select public.gefen_tender_2027_can_access()));
-- Interactive edits use the revision-checked RPC. Keep legacy direct writes admin-only.

alter policy gefen_tender_history_read on public.gefen_tender_2027_history
  using (
    (select public.gefen_tender_2027_can_access())
    and exists (select 1 from public.gefen_tender_2027 r where r.id = record_id)
  );

-- Resolve only authors of existing history for this tender record.
create or replace function public.gefen_tender_2027_history_actors(p_record_id text, p_actor_ids uuid[])
returns table (auth_user_id uuid, full_name text, name text)
language sql stable security definer
set search_path = pg_catalog
as $$
  select u.auth_user_id, u.full_name::text, u.name::text
  from public.users u
  where (select public.gefen_tender_2027_can_access())
    and u.auth_user_id = any(p_actor_ids)
    and exists (
      select 1 from public.gefen_tender_2027_history h
      where h.record_id = p_record_id and h.changed_by = u.auth_user_id
    );
$$;

revoke all on function public.gefen_tender_2027_history_actors(text, uuid[]) from public, anon;
grant execute on function public.gefen_tender_2027_history_actors(text, uuid[]) to authenticated;

create or replace function public.gefen_tender_2027_save(
  p_id text,
  p_expected_revision bigint,
  p_payload jsonb,
  p_mode text default 'save_payload'
) returns public.gefen_tender_2027
language plpgsql
security definer
set search_path = public
as $$
declare
  current_row public.gefen_tender_2027;
  next_payload jsonb;
  existing_items jsonb;
  incoming_items jsonb;
  merged_items jsonb;
  item jsonb;
  seen jsonb := '{}'::jsonb;
  current_answers jsonb;
  hist_key text;
begin
  if auth.uid() is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if not public.gefen_tender_2027_can_access() then
    raise exception 'gefen_tender_access_required' using errcode = '42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;
  if p_mode not in ('save_payload', 'set_answers', 'append_knowledge', 'append_historical') then
    raise exception 'invalid_mode' using errcode = '22023';
  end if;

  select * into current_row
  from public.gefen_tender_2027
  where id = p_id
  for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if current_row.revision is distinct from p_expected_revision then
    raise exception 'revision_conflict' using errcode = '40001';
  end if;

  if p_mode = 'append_knowledge' then
    hist_key := 'knowledge_items';
    existing_items := coalesce(current_row.payload->hist_key, '[]'::jsonb);
    incoming_items := coalesce(p_payload->hist_key, '[]'::jsonb);
    merged_items := '[]'::jsonb;
    for item in select * from jsonb_array_elements(existing_items)
    loop
      merged_items := merged_items || jsonb_build_array(item);
      if item ? 'id' then
        seen := seen || jsonb_build_object(item->>'id', true);
      end if;
    end loop;
    for item in select * from jsonb_array_elements(incoming_items)
    loop
      if coalesce(item->>'content', '') = '' then
        continue;
      end if;
      if item ? 'id' and (seen->>(item->>'id')) = 'true' then
        continue;
      end if;
      merged_items := merged_items || jsonb_build_array(item);
      if item ? 'id' then
        seen := seen || jsonb_build_object(item->>'id', true);
      end if;
    end loop;
    next_payload := current_row.payload || jsonb_build_object(hist_key, merged_items);
    next_payload := next_payload || (p_payload - hist_key - 'final_answers');
    next_payload := jsonb_set(next_payload, '{final_answers}', coalesce(current_row.payload->'final_answers', '{}'::jsonb), true);

  elsif p_mode = 'append_historical' then
    hist_key := 'historical_answers';
    existing_items := coalesce(current_row.payload->hist_key, '[]'::jsonb);
    incoming_items := coalesce(p_payload->hist_key, '[]'::jsonb);
    merged_items := '[]'::jsonb;
    for item in select * from jsonb_array_elements(existing_items)
    loop
      merged_items := merged_items || jsonb_build_array(item);
      if item ? 'id' then
        seen := seen || jsonb_build_object(item->>'id', true);
      end if;
    end loop;
    for item in select * from jsonb_array_elements(incoming_items)
    loop
      if coalesce(item->>'answer', '') = '' then
        continue;
      end if;
      if item ? 'id' and (seen->>(item->>'id')) = 'true' then
        continue;
      end if;
      merged_items := merged_items || jsonb_build_array(item);
      if item ? 'id' then
        seen := seen || jsonb_build_object(item->>'id', true);
      end if;
    end loop;
    next_payload := current_row.payload || jsonb_build_object(hist_key, merged_items);
    next_payload := next_payload || (p_payload - hist_key - 'final_answers');
    next_payload := jsonb_set(next_payload, '{final_answers}', coalesce(current_row.payload->'final_answers', '{}'::jsonb), true);

  else
    next_payload := p_payload;
    current_answers := public.gefen_tender_2027_current_answers(next_payload);
    next_payload := jsonb_set(
      next_payload,
      '{final_answers}',
      public.gefen_tender_2027_reconcile_final_answers(
        coalesce(next_payload->'final_answers', '{}'::jsonb),
        current_answers
      ),
      true
    );
  end if;

  update public.gefen_tender_2027
  set
    payload = next_payload,
    revision = current_row.revision + 1,
    updated_at = timezone('utc', now())
  where id = p_id
  returning * into current_row;

  return current_row;
end;
$$;

create or replace function public.gefen_tender_2027_restore_history(
  p_history_id bigint,
  p_expected_revision bigint
) returns public.gefen_tender_2027
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  entry public.gefen_tender_2027_history;
  current_row public.gefen_tender_2027;
  next_payload jsonb;
begin
  if not public.gefen_tender_2027_can_access() then
    raise exception 'gefen_tender_access_required' using errcode = '42501';
  end if;
  select * into entry from public.gefen_tender_2027_history where id = p_history_id;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into current_row from public.gefen_tender_2027 where id = entry.record_id for update;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if current_row.revision is distinct from p_expected_revision then
    raise exception 'revision_conflict' using errcode = '40001';
  end if;
  next_payload := current_row.payload;
  if entry.previous_exists then
    next_payload := jsonb_set(next_payload, array[entry.area], entry.previous_value, true);
  else
    next_payload := next_payload - entry.area;
  end if;
  -- Use the existing revision/auth/answer reconciliation contract. The update
  -- trigger records the restoration as a new revision, never deleting history.
  return public.gefen_tender_2027_save(
    current_row.id, current_row.revision, next_payload, 'save_payload'
  );
end;
$$;

comment on function public.gefen_tender_2027_save(text, bigint, jsonb, text) is
  'Gefen tender save with module authorization, revision checks and approved-answer reconciliation.';
