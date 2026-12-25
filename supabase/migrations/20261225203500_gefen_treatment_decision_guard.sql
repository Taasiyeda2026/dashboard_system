-- Protect the planning choices in every update path, including legacy RPCs.
-- Authenticated role is resolved from the active application account, not client metadata.
create or replace function public.gefen_tender_decision_projection(p jsonb)
returns jsonb
language sql immutable
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'treatment', p->'treatment_type_2027',
    'scope', p->'recommended_scope_2027',
    'registration', p->'registration_decision_2027',
    'unscoped', p->'planning_decision_2027',
    'associations', coalesce((
      select jsonb_agg(
        jsonb_build_array(a->>'code', a->>'submission_decision', a->'submission_selected')
        order by a->>'code', a->>'submission_decision', a->>'submission_selected'
      )
      from jsonb_array_elements(coalesce(p->'associations','[]'::jsonb)) as t(a)
      where coalesce(a->>'submission_decision','') <> ''
         or a->'submission_selected' = 'true'::jsonb
    ),'[]'::jsonb)
  );
$$;

create or replace function public.gefen_tender_guard_decision()
returns trigger
language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  old_locked boolean := coalesce(old.payload->'decision_locked_2027' = 'true'::jsonb,false);
  new_locked boolean := coalesce(new.payload->'decision_locked_2027' = 'true'::jsonb,false);
  old_choices jsonb;
  new_choices jsonb;
  changed boolean;
begin
  if old.kind <> 'program' and new.kind <> 'program' then return new; end if;
  old_choices := public.gefen_tender_decision_projection(old.payload);
  new_choices := public.gefen_tender_decision_projection(new.payload);
  changed := old_choices is distinct from new_choices;
  if not changed and old.payload->'decision_locked_2027' is not distinct from new.payload->'decision_locked_2027' then
    return new;
  end if;
  if auth.uid() is null or not exists (
    select 1 from public.users u
    where u.auth_user_id=auth.uid() and u.is_active is true and u.role='admin'
  ) then
    raise exception 'gefen_decision_admin_required' using errcode='42501';
  end if;
  if new.payload ? 'decision_locked_2027' and jsonb_typeof(new.payload->'decision_locked_2027') <> 'boolean' then
    raise exception 'gefen_invalid_decision_lock' using errcode='22023';
  end if;
  if old_locked and changed then
    raise exception 'gefen_decision_locked_unlock_first' using errcode='42501';
  end if;
  if new.payload->'treatment_type_2027' is distinct from old.payload->'treatment_type_2027' then
    if coalesce(new.payload->>'treatment_type_2027','') not in
      ('הגשה חדשה','חידוש אישור','עדכון תוכן','החזרה לפעילות','עדכון אישור','שיפור אישור') then
      raise exception 'gefen_invalid_treatment_type' using errcode='22023';
    end if;
    if coalesce(nullif(new.payload->>'number',''),new.id) in ('2639','9546','9516','46226','14139','958')
      and new.payload->>'treatment_type_2027' not in ('עדכון אישור','שיפור אישור') then
      raise exception 'gefen_invalid_treatment_type' using errcode='22023';
    end if;
  end if;
  if new_locked and not old_locked and
      coalesce(new.payload->>'registration_decision_2027','') = '' and
      coalesce(new.payload->>'planning_decision_2027','') = '' and
      jsonb_array_length(new_choices->'associations') = 0 then
    raise exception 'gefen_decision_required_before_lock' using errcode='22023';
  end if;
  return new;
end;
$$;
revoke all on function public.gefen_tender_decision_projection(jsonb) from public, anon, authenticated;
revoke all on function public.gefen_tender_guard_decision() from public, anon, authenticated;

drop trigger if exists gefen_tender_decision_guard on public.gefen_tender_2027;
create trigger gefen_tender_decision_guard
before update on public.gefen_tender_2027
for each row execute function public.gefen_tender_guard_decision();
