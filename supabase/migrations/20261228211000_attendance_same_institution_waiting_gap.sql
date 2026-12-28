-- Same-institution transitions stay outside travel: no kilometers and no fare.
-- A gap after paid work hours and before the next activity is waiting time,
-- calculated with the existing paid-end rule, whether or not the institution is the same.
-- Consecutive paid hours produce a zero gap. Closed, approved and corrected rows stay stored.
-- Open pending and rejected reports are re-evaluated on read; stored rows are not rewritten.
set local lock_timeout = '3s';

create or replace function private.av2_daily_travel_effective_legs(p_legs jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_out jsonb := '[]'::jsonb;
  v_leg jsonb;
  v_same boolean;
  v_wait integer;
begin
  if p_legs is null or jsonb_typeof(p_legs) <> 'array' then
    return coalesce(p_legs, '[]'::jsonb);
  end if;
  for v_leg in select e.value from jsonb_array_elements(p_legs) with ordinality e(value, ord) order by e.ord loop
    if jsonb_typeof(v_leg) = 'object' and v_leg->>'kind' = 'between' then
      v_same := null;
      if v_leg->>'fromRecordId' is not null and v_leg->>'toRecordId' is not null
         and exists (select 1 from public.attendance_records r where r.id = (v_leg->>'fromRecordId')::uuid)
         and exists (select 1 from public.attendance_records r where r.id = (v_leg->>'toRecordId')::uuid) then
        v_same := private.av2_daily_travel_same_institution(
          (v_leg->>'fromRecordId')::uuid, (v_leg->>'toRecordId')::uuid);
      end if;
      v_same := coalesce(v_same, v_leg->>'sameLocation' = 'true', false);
      if v_same then
        v_wait := null;
        if v_leg->>'fromRecordId' is not null and v_leg->>'toRecordId' is not null then
          select private.av2_inter_activity_cancellation_gap(prev_a, next_a.start_time)
            into v_wait
          from public.attendance_records prev_a
          join public.attendance_records next_a on next_a.id = (v_leg->>'toRecordId')::uuid
          where prev_a.id = (v_leg->>'fromRecordId')::uuid;
        end if;
        v_wait := greatest(0, coalesce(v_wait, nullif(v_leg->>'gapMinutes', '')::integer, 0));
        v_leg := v_leg || jsonb_build_object(
          'sameLocation', true, 'gapMinutes', v_wait, 'minutes', v_wait,
          'kilometers', 0, 'mode', 'car', 'transportCost', 0);
      end if;
    end if;
    v_out := v_out || jsonb_build_array(v_leg);
  end loop;
  return v_out;
end $function$;

revoke all on function private.av2_daily_travel_effective_legs(jsonb) from public, anon, authenticated;

do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.av2_save_daily_travel(date,jsonb,boolean)'::regprocedure);
  v_old := $old$        if coalesce(v_same_location,false) then
          v_item:=v_item||jsonb_build_object('minutes',0,'kilometers',0,'mode','car','transportCost',0);
        else
          v_item:=jsonb_set(v_item,'{minutes}',to_jsonb(v_gap_minutes),true);
        end if;$old$;
  v_new := $new$        v_item:=jsonb_set(v_item,'{minutes}',to_jsonb(v_gap_minutes),true);
        if coalesce(v_same_location,false) then
          v_item:=v_item||jsonb_build_object('kilometers',0,'mode','car','transportCost',0);
        end if;$new$;
  if strpos(v_def, v_old) = 0 then raise exception 'Unexpected daily travel save same-institution calculation'; end if;
  execute replace(v_def, v_old, v_new);

  v_def := pg_get_functiondef('public.av2_preview_daily_travel(date)'::regprocedure);
  v_old := '''minutes'',case when seg.kind=''between'' then (case when seg.same_location then 0 else seg.gap_minutes end) else null end';
  v_new := '''minutes'',case when seg.kind=''between'' then seg.gap_minutes else null end';
  if strpos(v_def, v_old) = 0 then raise exception 'Unexpected daily travel preview same-institution calculation'; end if;
  execute replace(v_def, v_old, v_new);
end;
$migration$;
