create or replace function activity_workflow.validate_reviewed_schedule(a public.activities, patch jsonb)
returns void language plpgsql set search_path='' as $$
declare
  proposed public.activities;
  details jsonb;
  instructor bigint;
  checked jsonb;
begin
  if not exists(select from jsonb_object_keys(patch) k
    where k in ('status','start_time','end_time','start_date','end_date','school_id',
      'authority_id','sessions','activity_type','activity_no','instruction_language','required_instructor_gender')
      or k ~ '^date_([1-9]|[12][0-9]|3[0-5])$') then return; end if;
  proposed:=jsonb_populate_record(a,patch);
  if proposed.status not in ('פתוח','open') or (proposed.emp_id is null and nullif(proposed.emp_id_2,'') is null) then return; end if;
  for instructor in select distinct id from unnest(array[proposed.emp_id,nullif(proposed.emp_id_2,'')::bigint]) id
    where id is not null order by id
  loop
    checked:=scheduling_manual_private.checks(proposed,instructor,
      public.scheduling_effective_meetings(proposed,instructor),null);
    checked:=jsonb_set(checked,'{blockers}',(checked->'blockers')||scheduling_manual_private.delegated_blockers(checked));
    if jsonb_array_length(checked->'blockers')>0 then
      select jsonb_agg(w || jsonb_build_object('activityName',b.activity_name,'school',b.school)
                       || case when w->>'code'='scheduling_transition_insufficient' then
                            coalesce((select jsonb_build_object('startTime',m->>'start_time','endTime',m->>'end_time')
                              from jsonb_array_elements(public.scheduling_effective_meetings(b,instructor)) m
                              where m->>'date'=w->>'date' limit 1),'{}'::jsonb)
                          else '{}'::jsonb end
                       order by w->>'date',w->>'otherActivity',w->>'code')
        into details
        from jsonb_array_elements(checked->'warnings') w
        left join public.activities b on b.row_id=w->>'otherActivity'
        where checked->'blockers' ? (w->>'code');
      raise exception '%',checked->'blockers'->>0
        using detail=jsonb_build_object('scheduleBlockers',coalesce(details,'[]'::jsonb))::text;
    end if;
  end loop;
end $$;
