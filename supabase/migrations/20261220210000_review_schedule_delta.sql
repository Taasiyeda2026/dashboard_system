begin;

-- Only a proven, one-to-one overlap can be acknowledged. The checker
-- deduplicates warnings, so ambiguous duplicate dates must stay blocking.
create function activity_workflow.overlap_change(
  old_meetings jsonb, new_meetings jsonb, warning jsonb
) returns text language sql immutable set search_path='' as $$
  with bounds as (
    select (warning->>'startTime')::time other_start, (warning->>'endTime')::time other_end,
      (o->>'start_time')::time old_start, (o->>'end_time')::time old_end,
      (n->>'start_time')::time new_start, (n->>'end_time')::time new_end
    from jsonb_array_elements(old_meetings) o cross join jsonb_array_elements(new_meetings) n
    where o->>'date'=warning->>'date' and n->>'date'=warning->>'date'
  ), spans as (
    select *, greatest(old_start,other_start) l1, least(old_end,other_end) r1,
      greatest(new_start,other_start) l2, least(new_end,other_end) r2
    from bounds
  )
  select case
    when (select count(*) from bounds)<>1 or other_start is null or other_end is null
      or old_start is null or old_end is null or new_start is null or new_end is null
      or l1>=r1 or l2>=r2 then 'unverified'
    when old_start=new_start and old_end=new_end then 'unchanged'
    when l2>=l1 and r2<=r1 and r2-l2<r1-l1 then 'reduced'
    when r2-l2>r1-l1 then 'worsened'
    else 'changed'
  end from spans limit 1
$$;
revoke all on function activity_workflow.overlap_change(jsonb,jsonb,jsonb) from public,anon,authenticated;

-- STABLE keeps the two reads on one snapshot, after the RPC acquired
-- the planning and activity locks. Recompute even on confirmation.
create function activity_workflow.validate_reviewed_schedule(
  a public.activities, patch jsonb, acknowledged jsonb
) returns void language plpgsql stable set search_path='' as $$
declare
  proposed public.activities;
  instructor bigint;
  prior jsonb;
  checked jsonb;
  delegated jsonb;
  old_meetings jsonb;
  new_meetings jsonb;
  code text;
  w jsonb;
  item jsonb;
  change text;
  blockers jsonb:='[]';
  warnings jsonb:='[]';
  material_change boolean;
begin
  material_change:=patch ?| array['status','emp_id','emp_id_2','school_id','school','authority_id','authority',
    'activity_type','activity_no','instruction_language','required_instructor_gender','tour_location',
    'grade','activity_name','activity_season','activity_domain','item_type'];
  if not material_change and not exists(select from jsonb_object_keys(patch) k
    where k in ('start_time','end_time','start_date','end_date','sessions')
      or k ~ '^date_([1-9]|[12][0-9]|3[0-5])$') then return; end if;
  proposed:=jsonb_populate_record(a,patch);
  if proposed.status not in ('פתוח','open') then return; end if;
  for instructor in select distinct id from unnest(array[proposed.emp_id,nullif(proposed.emp_id_2,'')::bigint]) id
    where id is not null order by id
  loop
    new_meetings:=public.scheduling_effective_meetings(proposed,instructor);
    checked:=scheduling_manual_private.checks(proposed,instructor,new_meetings,null);
    -- Direct blockers are never eligible for acknowledgement.
    if jsonb_array_length(checked->'blockers')>0 then
      raise exception '%',checked->'blockers'->>0;
    end if;
    delegated:=scheduling_manual_private.delegated_blockers(checked);
    if delegated='[]' then continue; end if;
    prior:='[]';
    old_meetings:='[]';
    if not material_change and delegated ? 'scheduling_conflict_detected' then
      old_meetings:=public.scheduling_effective_meetings(a,instructor);
      prior:=scheduling_manual_private.checks(a,instructor,old_meetings,null)->'warnings';
    end if;
    for w in select value from jsonb_array_elements(checked->'warnings')
      where delegated ? (value->>'code')
      order by value->>'date',value->>'otherActivity',value
    loop
      code:=w->>'code';
      change:=null;
      if code='scheduling_conflict_detected' then
        change:=case
          when material_change then 'recheck'
          when w->>'otherActivity' is null or (w->>'empId') is distinct from instructor::text then 'unverified'
          -- Exact match includes neighbour ID, date, employee, code and both neighbour times.
          when exists(select from jsonb_array_elements(prior) p where p=w)
            then coalesce(activity_workflow.overlap_change(old_meetings,new_meetings,w),'unverified')
          else 'new' end;
      end if;
      select w || jsonb_build_object('change',change,'activityName',b.activity_name,'school',b.school,
          'editedActivity',proposed.activity_name,'editedSchool',proposed.school,
          'instructor',case when instructor=proposed.emp_id then proposed.instructor_name else proposed.instructor_name_2 end)
        || case when code='scheduling_transition_insufficient' then
          coalesce((select jsonb_build_object('startTime',m->>'start_time','endTime',m->>'end_time')
            from jsonb_array_elements(public.scheduling_effective_meetings(b,instructor)) m
            where m->>'date'=w->>'date' limit 1),'{}'::jsonb)
          else '{}'::jsonb end
        || coalesce((select jsonb_build_object('editedStart',m->>'start_time','editedEnd',m->>'end_time')
          from jsonb_array_elements(new_meetings) m where m->>'date'=w->>'date' limit 1),'{}'::jsonb)
        || coalesce((select jsonb_build_object('previousStart',m->>'start_time','previousEnd',m->>'end_time')
          from jsonb_array_elements(old_meetings) m where m->>'date'=w->>'date' limit 1),'{}'::jsonb)
        into item from (select w->>'otherActivity' as other_id) ref
        left join public.activities b on b.row_id=ref.other_id;
      if change in ('unchanged','reduced') then
        warnings:=warnings||jsonb_build_array(item);
      else
        blockers:=blockers||jsonb_build_array(item);
      end if;
    end loop;
  end loop;
  if blockers<>'[]' then
    raise exception '%',blockers->0->>'code'
      using detail=jsonb_build_object('scheduleBlockers',blockers,'scheduleWarnings',warnings)::text;
  end if;
  if warnings<>'[]' and acknowledged is distinct from warnings then
    raise exception 'existing_schedule_conflicts'
      using detail=jsonb_build_object('scheduleWarnings',warnings)::text;
  end if;
end $$;
revoke all on function activity_workflow.validate_reviewed_schedule(public.activities,jsonb,jsonb)
  from public,anon,authenticated;

-- Keep the installed authorization, locking, optimistic concurrency and writes.
-- Replace the signature atomically, without an ambiguous PostgREST overload.
do $migration$
declare
  body text:=(select prosrc from pg_proc where oid='public.review_activity_request(text,text,text,text)'::regprocedure);
  anchor constant text:='perform activity_workflow.validate_reviewed_schedule(a,patch);';
begin
  if body is null or strpos(body,anchor)=0 or strpos(body,'for update')=0
    or strpos(body,'pg_advisory_xact_lock')=0 or strpos(body,'is_designated_reviewer()')=0 then
    raise exception 'unexpected_review_activity_request_definition';
  end if;
  drop function public.review_activity_request(text,text,text,text);
  execute format('create function public.review_activity_request(p_id text,p_decision text,
    p_note text default null,p_language text default null,p_schedule_ack jsonb default null)
    returns jsonb language plpgsql security definer set search_path='''' as %L',
    replace(body,anchor,'perform activity_workflow.validate_reviewed_schedule(a,patch,p_schedule_ack);'));
end $migration$;
revoke all on function public.review_activity_request(text,text,text,text,jsonb) from public,anon;
grant execute on function public.review_activity_request(text,text,text,text,jsonb) to authenticated;
drop function activity_workflow.validate_reviewed_schedule(public.activities,jsonb);
notify pgrst,'reload schema';
commit;
