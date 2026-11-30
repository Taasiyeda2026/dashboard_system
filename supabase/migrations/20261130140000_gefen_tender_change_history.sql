-- Additive audit history for the existing tender table. No source rows are
-- backfilled/rewritten, and no existing policy or role grant is changed.
begin;

create table if not exists public.gefen_tender_2027_history (
  id bigint generated always as identity primary key,
  record_id text not null references public.gefen_tender_2027(id),
  area text not null,
  previous_value jsonb,
  next_value jsonb,
  previous_exists boolean not null,
  next_exists boolean not null,
  changed_at timestamptz not null default now(),
  changed_by uuid,
  revision bigint not null,
  unique (record_id, revision, area)
);

create index if not exists gefen_tender_history_record_time
  on public.gefen_tender_2027_history(record_id, changed_at desc);

alter table public.gefen_tender_2027_history enable row level security;
revoke all on public.gefen_tender_2027_history from public, anon, authenticated;
grant select on public.gefen_tender_2027_history to authenticated;

create policy gefen_tender_history_read on public.gefen_tender_2027_history
for select to authenticated using (
  (select public.app_current_role()) = 'admin'
  and exists (select 1 from public.gefen_tender_2027 r where r.id = record_id)
);

create or replace function public.gefen_tender_2027_capture_history()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  area_key text;
begin
  -- Record only actual changes, preserving explicit null vs absent keys.
  if old.payload is distinct from new.payload then
    for area_key in
      select k from jsonb_object_keys(old.payload || new.payload) as keys(k)
    loop
      if (old.payload -> area_key) is distinct from (new.payload -> area_key)
        or (old.payload ? area_key) is distinct from (new.payload ? area_key) then
        insert into public.gefen_tender_2027_history(
          record_id, area, previous_value, next_value, previous_exists,
          next_exists, changed_by, revision
        ) values (
          new.id, area_key, old.payload -> area_key, new.payload -> area_key,
          old.payload ? area_key, new.payload ? area_key, auth.uid(), new.revision
        );
      end if;
    end loop;
  end if;
  return new;
end;
$$;

revoke all on function public.gefen_tender_2027_capture_history() from public, anon, authenticated;
create trigger gefen_tender_2027_audit_update
after update of payload on public.gefen_tender_2027
for each row execute function public.gefen_tender_2027_capture_history();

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
  if auth.uid() is null or public.app_current_role() is distinct from 'admin' then
    raise exception 'admin_required' using errcode = '42501';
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

revoke all on function public.gefen_tender_2027_restore_history(bigint,bigint)
  from public, anon;
grant execute on function public.gefen_tender_2027_restore_history(bigint,bigint)
  to authenticated;

commit;
