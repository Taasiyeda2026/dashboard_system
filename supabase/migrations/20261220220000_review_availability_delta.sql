begin;

-- Keep only scheduling facts, not private notes. A weekly form save can
-- upsert every weekday, so ignore changes to metadata alone.
create table activity_workflow.availability_history (
  id bigint generated always as identity primary key,
  changed_at timestamptz not null default clock_timestamp(),
  actor uuid default auth.uid(),
  source_table text not null,
  operation text not null,
  previous_value jsonb,
  next_value jsonb
);
alter table activity_workflow.availability_history enable row level security;
revoke all on activity_workflow.availability_history from public,anon,authenticated;

create function activity_workflow.record_availability_change()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  before_value jsonb;
  after_value jsonb;
begin
  if tg_op <> 'INSERT' then
    before_value:=to_jsonb(old) - array['id','notes','updated_at','updated_by'];
  end if;
  if tg_op <> 'DELETE' then
    after_value:=to_jsonb(new) - array['id','notes','updated_at','updated_by'];
  end if;
  if before_value is distinct from after_value then
    insert into activity_workflow.availability_history(source_table,operation,previous_value,next_value)
    values(tg_table_name,tg_op,before_value,after_value);
  end if;
  return null;
end $$;
revoke all on function activity_workflow.record_availability_change() from public,anon,authenticated;
create trigger record_availability_change after insert or update or delete on public.instructor_availability_rules
  for each row execute function activity_workflow.record_availability_change();
create trigger record_availability_change after insert or update or delete on public.instructor_availability_exceptions
  for each row execute function activity_workflow.record_availability_change();

-- Classify only warnings already emitted by checks(). Match by date within
-- this activity and instructor, never by slot number or total warning count.
create function activity_workflow.availability_change(
  instructor bigint, old_meetings jsonb, new_meetings jsonb, prior jsonb,
  w jsonb, material_change boolean, local_now timestamp
) returns jsonb language plpgsql stable set search_path='' as $$
declare
  d date:=(w->>'date')::date;
  st time:=(w->>'startTime')::time;
  en time:=(w->>'endTime')::time;
  old_st time;
  old_en time;
  old_count int;
  rule record;
  info jsonb;
  change text;
  early interval;
  late interval;
  old_early interval;
  old_late interval;
begin
  -- Same precedence and snapshot as scheduling_manual_private.checks.
  select * into rule from (
    select true special,e.available,e.start_time,e.end_time
      from public.instructor_availability_exceptions e
      where e.emp_id=instructor and e.exception_date=d
    union all
    select false,r.available,r.start_time,r.end_time
      from public.instructor_availability_rules r
      where r.emp_id=instructor and r.weekday=extract(dow from d)
  ) rules order by special desc limit 1;
  info:=jsonb_build_object('exception',rule.special,'available',rule.available,
    'availableStart',rule.start_time,'availableEnd',rule.end_time);
  if d is null or st is null or en is null or st>=en or (w->>'empId') is distinct from instructor::text
    or (select count(*) from jsonb_array_elements(new_meetings) m where m->>'date'=d::text)<>1
  then return info||jsonb_build_object('change','unverified'); end if;

  select count(*),min((m->>'start_time')::time),min((m->>'end_time')::time)
    into old_count,old_st,old_en from jsonb_array_elements(old_meetings) m where m->>'date'=d::text;
  if rule.available and rule.start_time<rule.end_time then
    early:=greatest(interval '0',least(en,rule.start_time)-st);
    late:=greatest(interval '0',en-greatest(st,rule.end_time));
    info:=info||jsonb_build_object('earlyMinutes',ceil(extract(epoch from early)/60),
      'lateMinutes',ceil(extract(epoch from late)/60));
  end if;
  if material_change then change:='recheck';
  elsif old_count=0 then change:='new';
  elsif old_count<>1 or old_st is null or old_en is null or old_st>=old_en then change:='unverified';
  elsif not exists(select from jsonb_array_elements(prior) p
      where p->>'code'=w->>'code' and p->>'date'=w->>'date' and p->>'empId'=w->>'empId'
        and (p->>'startTime')::time=old_st and (p->>'endTime')::time=old_en) then change:='new';
  elsif d+old_en<=local_now or d+en<=local_now then
    change:=case when (st,en)=(old_st,old_en) then 'historical' else 'retrospective' end;
  elsif rule.special or rule.available is not true or early is null or early+late=interval '0' then
    change:='restricted';
  elsif (st,en)=(old_st,old_en) then change:='unchanged';
  else
    old_early:=greatest(interval '0',least(old_en,rule.start_time)-old_st);
    old_late:=greatest(interval '0',old_en-greatest(old_st,rule.end_time));
    -- Never offset a worse start against a better finish, or shift an
    -- out-of-window segment into a different unavailable interval.
    change:=case
      when early>old_early or late>old_late then 'worsened'
      when early+late<old_early+old_late
        and (early=interval '0' or (st>=old_st and least(en,rule.start_time)<=least(old_en,rule.start_time)))
        and (late=interval '0' or (en<=old_en and greatest(st,rule.end_time)>=greatest(old_st,rule.end_time)))
        then 'reduced'
      else 'changed' end;
  end if;
  return info||jsonb_build_object('change',change);
end $$;
revoke all on function activity_workflow.availability_change(bigint,jsonb,jsonb,jsonb,jsonb,boolean,timestamp)
  from public,anon,authenticated;

-- STABLE keeps the two reads on one snapshot, after the RPC acquired
-- the planning and activity locks. Recompute even on confirmation.
create or replace function activity_workflow.validate_reviewed_schedule(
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
  historical_dates date[]:='{}';
  local_now timestamp:=statement_timestamp() at time zone 'Asia/Jerusalem';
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
    if not material_change and delegated ?| array['scheduling_conflict_detected','scheduling_instructor_unavailable'] then
      old_meetings:=public.scheduling_effective_meetings(a,instructor);
      prior:=scheduling_manual_private.checks(a,instructor,old_meetings,null)->'warnings';
    end if;
    for w in select value from jsonb_array_elements(checked->'warnings')
      where delegated ? (value->>'code')
      order by value->>'date',value->>'otherActivity',value
    loop
      code:=w->>'code';
      change:=null;
      if code='scheduling_instructor_unavailable' then
        w:=w||activity_workflow.availability_change(instructor,old_meetings,new_meetings,prior,w,material_change,local_now);
        change:=w->>'change';
        if change='historical' then
          if not ((w->>'date')::date=any(historical_dates)) then
            historical_dates:=array_append(historical_dates,(w->>'date')::date);
          end if;
          continue;
        end if;
      elsif code='scheduling_conflict_detected' then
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
      using detail=jsonb_build_object('scheduleBlockers',blockers,'scheduleWarnings',warnings,'historicalDates',historical_dates)::text;
  end if;
  if warnings<>'[]' and acknowledged is distinct from warnings then
    raise exception 'existing_schedule_conflicts'
      using detail=jsonb_build_object('scheduleWarnings',warnings,'historicalDates',historical_dates)::text;
  end if;
end $$;
revoke all on function activity_workflow.validate_reviewed_schedule(public.activities,jsonb,jsonb)
  from public,anon,authenticated;

commit;
