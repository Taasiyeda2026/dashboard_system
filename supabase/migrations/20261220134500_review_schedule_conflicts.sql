begin;

-- Preserve the official slots for editing, billing and audit. A cancellation
-- applies only to the exact slot/date pair, including when dates repeat.
create function activity_workflow.active_dates(a public.activities)
returns setof date language sql immutable set search_path='' as $$
  select d
  from unnest(array[
    a.date_1,a.date_2,a.date_3,a.date_4,a.date_5,a.date_6,a.date_7,
    a.date_8,a.date_9,a.date_10,a.date_11,a.date_12,a.date_13,a.date_14,
    a.date_15,a.date_16,a.date_17,a.date_18,a.date_19,a.date_20,a.date_21,
    a.date_22,a.date_23,a.date_24,a.date_25,a.date_26,a.date_27,a.date_28,
    a.date_29,a.date_30,a.date_31,a.date_32,a.date_33,a.date_34,a.date_35
  ]) with ordinality slots(d,n)
  where d is not null and (a.billing_cancelled_meetings->n::text) is distinct from to_jsonb(d)
$$;
revoke all on function activity_workflow.active_dates(public.activities) from public,anon,authenticated;

-- Neighbours retain effective end times, operational cancellations and history.
CREATE OR REPLACE FUNCTION public.scheduling_effective_meetings(p_activity public.activities, p_emp_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(item order by item->>'date'),'[]'::jsonb)
  from (
    select jsonb_build_object(
      'date',proposed.d,
      'start_time',p_activity.start_time,
      'end_time',public.scheduling_effective_end_time(p_activity.row_id,proposed.d,p_activity.end_time)
    ) item
    from activity_workflow.active_dates(p_activity) proposed(d)
    where not exists(select 1 from public.course_meeting_cancellations c
        where c.activity_id=p_activity.row_id and c.meeting_date=proposed.d)
      and not exists(select 1 from public.course_meeting_instructor_history h
        where h.activity_id=p_activity.row_id
          and h.meeting_date=proposed.d
          and h.assignment_kind='availability_blocked_pending'
          and h.emp_id='' and h.previous_emp_id=p_emp_id::text)
  ) effective
$function$;

-- Attendance choices, course source validation and payroll share this resolver.
create or replace function attendance_private.instructor_rows_for_date(
  p_emp_id bigint,
  p_date date
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_result jsonb;
begin
  select jsonb_agg(
    jsonb_build_object(
      'id',                  adv.id,
      'row_id',              a.row_id,
      'activity_no',         adv.activity_no,
      'activity_name',       adv.activity_name,
      'activity_type',       adv.activity_type,
      'activity_season',     adv.activity_season,
      'program_name',        adv.program_name,
      'start_time',          to_char(adv.start_time,'HH24:MI'),
      'end_time',            to_char(adv.end_time,'HH24:MI'),
      'authority_id',        adv.authority_id,
      'authority_name',      adv.authority_name,
      'school_link_status',  adv.school_link_status,
      'single_school_id',    adv.single_school_id,
      'single_semel_mosad',  adv.single_semel_mosad,
      'single_school_name',  adv.single_school_name,
      'linked_schools_json', adv.linked_schools_json,
      'meeting_no', (
        select count(*)::int + 1
        from activity_workflow.active_dates(a) sq(d)
        where sq.d < p_date
          and not exists (
            select 1 from public.course_meeting_cancellations cmc
            where cmc.activity_id = a.row_id and cmc.meeting_date = sq.d
          )
      )
    )
  )
  into v_result
  from public.activities a
  join public.activities_directory_view adv on adv.id = a.id
  left join public.course_meeting_instructor_history h
    on h.activity_id = a.row_id
   and h.meeting_date = p_date
  where (
      btrim(coalesce(a.emp_id_2, '')) = p_emp_id::text
      or coalesce(h.emp_id, a.emp_id::text) = p_emp_id::text
    )
    and p_date in (select activity_workflow.active_dates(a))
    and not exists (
      select 1 from public.course_meeting_cancellations cmc
      where cmc.activity_id = a.row_id and cmc.meeting_date = p_date
    );

  return coalesce(v_result, '[]'::jsonb);
end
$$;

create or replace function activity_workflow.validate_reviewed_schedule(a public.activities, patch jsonb)
returns void language plpgsql set search_path='' as $$
declare
  proposed public.activities;
  meetings jsonb;
  instructor bigint;
  checked jsonb;
  conflicts jsonb;
  blocker text;
begin
  if not exists(select from jsonb_object_keys(patch) k
    where k in ('emp_id','emp_id_2','billing_cancelled_meetings','status','start_time','end_time','start_date','end_date','school_id',
      'authority_id','sessions','activity_type','activity_no','instruction_language','required_instructor_gender')
      or k ~ '^date_([1-9]|[12][0-9]|3[0-5])$') then return; end if;
  proposed:=jsonb_populate_record(a,patch);
  -- Never silently invalidate a submitted single or consolidated report.
  if patch ? 'billing_cancelled_meetings' and exists (
    select from jsonb_each_text(proposed.billing_cancelled_meetings) c
    join public.attendance_records r on r.report_date=c.value::date
    where (a.billing_cancelled_meetings->>c.key) is distinct from c.value
      and (r.activity_row_id=a.row_id or r.activity_id=a.id
        or r.course_dashboard_sources @> jsonb_build_array(jsonb_build_object('row_id',a.row_id)))
  ) then raise exception 'meeting_attendance_already_reported'; end if;
  if proposed.status not in ('פתוח','open') or (proposed.emp_id is null and nullif(proposed.emp_id_2,'') is null) then return; end if;
  select coalesce(jsonb_agg(jsonb_build_object('date',d,'start_time',proposed.start_time,'end_time',proposed.end_time)),'[]'::jsonb)
    into meetings from activity_workflow.active_dates(proposed) dates(d);
  for instructor in select distinct id from unnest(array[proposed.emp_id,nullif(proposed.emp_id_2,'')::bigint]) id
    where id is not null order by id
  loop
    checked:=scheduling_manual_private.checks(proposed,instructor,meetings,null);
    checked:=jsonb_set(checked,'{blockers}',(checked->'blockers')||scheduling_manual_private.delegated_blockers(checked));
    blocker:=checked->'blockers'->>0;
    if blocker is not null then
      select jsonb_agg(jsonb_build_object(
        'code',w->>'code','date',w->>'date','rowId',w->>'otherActivity',
        'activity',b.activity_name,'school',b.school,
        'startTime',coalesce(w->>'startTime',b.start_time::text),
        'endTime',coalesce(w->>'endTime',b.end_time::text),
        'gap',w->>'gapMinutes','required',w->>'requiredMinutes'
      ) order by w->>'date',b.row_id) into conflicts
      from jsonb_array_elements(checked->'warnings') w
      join public.activities b on b.row_id=w->>'otherActivity'
      where (checked->'blockers') ? (w->>'code');
      raise exception using message=blocker, detail=coalesce(conflicts,'[]'::jsonb)::text;
    end if;
  end loop;
end $$;

-- Apply the same lock order and validation to every edit approval. Preserve
-- the RPC's reviewer permissions, field allowlists and optimistic checks.
do $migration$
declare
  def text:=pg_get_functiondef('public.review_activity_request(text,text,text,text)'::regprocedure);
  lock_call text:=$q$perform pg_advisory_xact_lock(hashtext('scheduling_planning_run'),hashtext('year|'));$q$;
  check_call text:='perform activity_workflow.validate_reviewed_schedule(a,patch);';
  call_sql text;
  guarded text;
begin
  foreach call_sql in array array[lock_call,check_call] loop
    guarded:=$q$if r.requested_by_user_id in ('1500','5000','6000') then
      $q$||call_sql||$q$
    end if;$q$;
    if strpos(def,guarded)=0 then raise exception 'unexpected_review_schedule_guard'; end if;
    def:=replace(def,guarded,call_sql);
  end loop;
  execute def;
end $migration$;

commit;
