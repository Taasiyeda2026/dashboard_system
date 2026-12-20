begin;
alter table public.activities add column meeting_time_overrides jsonb not null default '{}'
  check (jsonb_typeof(meeting_time_overrides)='object');

create table activity_workflow.review_corrections (
  request_id text primary key,
  activity_id text not null,
  reviewer text not null,
  reviewed_at timestamptz not null default now(),
  original_request jsonb not null,
  correction jsonb not null,
  applied_patch jsonb not null,
  transaction_id bigint not null default txid_current()
);
revoke all on activity_workflow.review_corrections from public,anon,authenticated;

-- Direct activity updates cannot introduce hours outside the review transaction.
create function activity_workflow.guard_meeting_times() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' and new.meeting_time_overrides='{}' then return new; end if;
  if tg_op='UPDATE' and old.meeting_time_overrides=new.meeting_time_overrides then return new; end if;
  if not activity_workflow.is_designated_reviewer() or not exists(
    select from activity_workflow.review_corrections c where c.activity_id=new.row_id
      and c.transaction_id=txid_current() and c.applied_patch->'meeting_time_overrides'=new.meeting_time_overrides
  ) then raise exception 'designated_activity_reviewer_required' using errcode='42501'; end if;
  return new;
end $$;
revoke all on function activity_workflow.guard_meeting_times() from public,anon,authenticated;
create trigger guard_meeting_times before insert or update of meeting_time_overrides on public.activities
for each row execute function activity_workflow.guard_meeting_times();

-- Keep the original cancellation, substitution and shortened-day rules.
CREATE OR REPLACE FUNCTION public.scheduling_effective_meetings(p_activity activities, p_emp_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(item order by item->>'date'),'[]'::jsonb)
  from (
    select jsonb_build_object(
      'date',(value->>'date')::date,
      'start_time',coalesce((p_activity.meeting_time_overrides->(value->>'date')->>'start_time')::time,p_activity.start_time),
      'end_time',public.scheduling_effective_end_time(p_activity.row_id,(value->>'date')::date,coalesce((p_activity.meeting_time_overrides->(value->>'date')->>'end_time')::time,p_activity.end_time))
    ) item
    from jsonb_array_elements(public.scheduling_activity_official_meetings(p_activity)) proposed(value)
    where nullif(value->>'date','') is not null
      and not exists(select 1 from public.course_meeting_cancellations c
        where c.activity_id=p_activity.row_id and c.meeting_date=(value->>'date')::date)
      and not exists(select 1 from public.course_meeting_instructor_history h
        where h.activity_id=p_activity.row_id
          and h.meeting_date=(value->>'date')::date
          and h.assignment_kind='availability_blocked_pending'
          and h.emp_id='' and h.previous_emp_id=p_emp_id::text)
  ) effective
$function$;

-- Manual assignment builds its own canonical array before calling checks().
-- Reuse the same dated hours there without changing the course-wide arguments.
do $manual$
declare
  def text:=pg_get_functiondef('scheduling_manual_private.prepare(text,bigint,jsonb,time,time,text,date,timestamptz)'::regprocedure);
  draft text:=pg_get_functiondef('scheduling_manual_private.draft_matches_official(public.activities)'::regprocedure);
  original text:=$code$if shortened is not null and p_end_time>shortened then
      policy_warnings:=policy_warnings||jsonb_build_array(jsonb_build_object('code','manual_short_school_day',
        'date',d,'schoolEndTime',shortened,'endTime',p_end_time)); end if;
    effective_end:=p_end_time;
    if effective_end is null or effective_end<=p_start_time then raise exception 'scheduling_activity_hours_missing'; end if;
    canonical:=canonical||jsonb_build_array(jsonb_build_object('date',d,'start_time',p_start_time,'end_time',effective_end));$code$;
  clock_marker text:=$code$'start_time',a.start_time,'end_time',a.end_time$code$;
begin
  if strpos(def,original)=0 or strpos(def,'effective_end time;')=0 or strpos(draft,clock_marker)=0 then
    raise exception 'unexpected_manual_schedule_definition';
  end if;
  execute replace(replace(def,'effective_end time;','effective_start time; effective_end time;'),original,$code$
    effective_start:=coalesce((a.meeting_time_overrides->d::text->>'start_time')::time,p_start_time);
    effective_end:=coalesce((a.meeting_time_overrides->d::text->>'end_time')::time,p_end_time);
    if shortened is not null and effective_end>shortened then
      policy_warnings:=policy_warnings||jsonb_build_array(jsonb_build_object('code','manual_short_school_day',
        'date',d,'schoolEndTime',shortened,'endTime',effective_end)); end if;
    if effective_end is null or effective_end<=effective_start then raise exception 'scheduling_activity_hours_missing'; end if;
    canonical:=canonical||jsonb_build_array(jsonb_build_object('date',d,'start_time',effective_start,'end_time',effective_end));$code$);
  execute replace(draft,clock_marker,$code$
    'start_time',coalesce((a.meeting_time_overrides->(x->>'date')->>'start_time')::time,a.start_time),
    'end_time',coalesce((a.meeting_time_overrides->(x->>'date')->>'end_time')::time,a.end_time)$code$);
end $manual$;

do $migration$
declare
  validation text:=pg_get_functiondef('activity_workflow.validate_reviewed_schedule(public.activities,jsonb,jsonb)'::regprocedure);
  attendance text:=pg_get_functiondef('private.av2_get_instructor_resolved_meetings(bigint,date,date)'::regprocedure);
begin
  if strpos(validation,'where k in (''start_time''')=0 or strpos(attendance,'adv.start_time')=0
    or strpos(attendance,'adv.end_time')=0 then raise exception 'unexpected_meeting_source'; end if;
  execute replace(validation,'where k in (''start_time''','where k in (''meeting_time_overrides'',''start_time''');
  execute replace(replace(attendance,'adv.start_time',
    $s$coalesce((a.meeting_time_overrides->d.meeting_date::text->>'start_time')::time,adv.start_time)$s$),
    'adv.end_time',$s$coalesce((a.meeting_time_overrides->d.meeting_date::text->>'end_time')::time,adv.end_time)$s$);
end $migration$;

create function activity_workflow.correct_schedule(a public.activities, wanted jsonb, correction jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
  fields jsonb:=correction->'fields';
  times jsonb:=correction->'times';
  snapshot jsonb;
  proposed jsonb;
  clocks jsonb:='{}';
  slot text;
  d text;
  prev text;
  clock jsonb;
  today date:=(statement_timestamp() at time zone 'Asia/Jerusalem')::date;
begin
  select jsonb_object_agg(key,value) into snapshot from jsonb_each(to_jsonb(a))
    where key in ('start_time','end_time','start_date','end_date','meeting_time_overrides')
      or key ~ '^date_([1-9]|[12][0-9]|3[0-5])$';
  if correction->'snapshot' is distinct from snapshot then raise exception 'activity_edit_preview_changed'; end if;
  if jsonb_typeof(fields) is distinct from 'object' or jsonb_typeof(times) is distinct from 'object'
    or (fields='{}' and times='{}') then raise exception 'invalid_schedule_correction'; end if;
  for slot,d in select * from jsonb_each_text(fields) loop
    if d is null or (case when slot in ('start_time','end_time') then
        not (wanted ? slot) or d !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      else (slot !~ '^date_([1-9]|[12][0-9]|3[0-5])$' and not (slot in ('start_date','end_date') and wanted ? slot))
        or d !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' end)
    then raise exception 'invalid_schedule_field'; end if;
  end loop;
  proposed:=to_jsonb(jsonb_populate_record(a,wanted||fields));
  if (proposed->>'start_time')::time >= (proposed->>'end_time')::time then raise exception 'invalid_meeting_hours'; end if;
  for i in 1..35 loop
    slot:='date_'||i;
    d:=proposed->>slot;
    if (fields ? slot or times ? slot) and (d is null or (snapshot||wanted)->>slot is null
      or d::date not between date '2026-09-01' and date '2027-08-31' or d::date<today or (snapshot->>slot)::date<today) then raise exception 'invalid_meeting_date'; end if;
    continue when d is null;
    if fields ? slot and (snapshot->>slot) is distinct from d
      and (to_jsonb(a)->'billing_cancelled_meetings'->>i::text) = snapshot->>slot
      then raise exception 'invalid_activity_meeting_cancellation'; end if;
    if prev>=d or d::date<(proposed->>'start_date')::date or d::date>(proposed->>'end_date')::date
      then raise exception 'invalid_meeting_order'; end if;
    prev:=d;
    clock:=coalesce(times->slot,a.meeting_time_overrides->(snapshot->>slot));
    if clock is not null then
      if jsonb_typeof(clock)<>'object' or clock-'start_time'-'end_time'<>'{}'
        or coalesce(clock->>'start_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or coalesce(clock->>'end_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or clock->>'start_time'>=clock->>'end_time' then raise exception 'invalid_meeting_hours'; end if;
      clocks:=clocks||jsonb_build_object(d,clock);
    end if;
    times:=times-slot;
  end loop;
  if times<>'{}' then raise exception 'invalid_meeting_slot'; end if;
  return fields||jsonb_build_object('meeting_time_overrides',clocks);
end $$;
revoke all on function activity_workflow.correct_schedule(public.activities,jsonb,jsonb) from public,anon,authenticated;

-- One implementation for both endpoints. Keep the established RPC signature and
-- grants. Only the new endpoint passes a correction, never a decision or actor.
do $migration$
declare
  body text:=(select prosrc from pg_proc where oid='public.review_activity_request(text,text,text,text,jsonb)'::regprocedure);
  lock_marker text:='select * into strict r from public.edit_requests where request_id=p_id for update;';
  diff_marker text:='patch:=diff->''remaining'';';
  typed_marker text:='else activity_workflow.patch(a,patch,creating) end;';
  verify_marker text:='perform activity_workflow.validate_reviewed_schedule(a,patch,p_schedule_ack);';
begin
  if strpos(body,lock_marker)=0 or strpos(body,diff_marker)=0 or strpos(body,typed_marker)=0
    or strpos(body,verify_marker)=0 or strpos(body,'declare')=0 then
    raise exception 'unexpected_review_activity_definition';
  end if;
  body:=replace(body,'declare','declare corrected jsonb;');
  body:=replace(body,lock_marker,lock_marker||$guard$
    if p_correction is not null then
      if not activity_workflow.is_designated_reviewer() or r.request_type is distinct from 'edit_activity'
        or p_decision is distinct from 'approved' or r.status is distinct from 'pending'
        then raise exception 'designated_activity_reviewer_required' using errcode='42501'; end if;
      perform pg_advisory_xact_lock(hashtext('scheduling_planning_run'),hashtext('year|'));
    end if;
  $guard$);
  body:=replace(body,diff_marker,diff_marker||$merge$
    if p_correction is not null then
      if conflicts<>'{}' or patch='{}' then raise exception 'activity_edit_preview_changed'; end if;
      corrected:=activity_workflow.correct_schedule(a,r.requested_values::jsonb,p_correction);
      patch:=patch||(corrected-'meeting_time_overrides');
    end if;
  $merge$);
  body:=replace(body,typed_marker,typed_marker||$review$
    if corrected is not null then
      patch:=patch||jsonb_build_object('meeting_time_overrides',corrected->'meeting_time_overrides');
      perform activity_workflow.validate_reviewed_schedule(a,patch,p_schedule_ack);
      if p_preview then return jsonb_build_object('status','validated'); end if;
      insert into activity_workflow.review_corrections(request_id,activity_id,reviewer,original_request,correction,applied_patch)
        values(p_id,a.row_id,u.user_id,to_jsonb(r),p_correction,patch);
      diff:=jsonb_set(diff,'{remaining}',original||patch);
    end if;
  $review$);
  -- The guarded branch above already validated the typed correction.
  body:=replace(body,$old$if r.requested_by_user_id in ('1500','5000','6000') then
      perform activity_workflow.validate_reviewed_schedule$old$,
    $new$if corrected is null and r.requested_by_user_id in ('1500','5000','6000') then
      perform activity_workflow.validate_reviewed_schedule$new$);
  execute format('create function activity_workflow.review_impl(p_id text,p_decision text,p_note text,
    p_language text,p_schedule_ack jsonb,p_correction jsonb,p_preview boolean)
    returns jsonb language plpgsql set search_path='''' as %L',body);
end $migration$;
revoke all on function activity_workflow.review_impl(text,text,text,text,jsonb,jsonb,boolean) from public,anon,authenticated;

create or replace function public.review_activity_request(p_id text,p_decision text,p_note text default null,
  p_language text default null,p_schedule_ack jsonb default null)
returns jsonb language sql security definer set search_path='' as $$
  select activity_workflow.review_impl(p_id,p_decision,p_note,p_language,p_schedule_ack,null,false)
$$;

create function public.review_corrected_activity_request(p_id text,p_correction jsonb,p_preview boolean default true,
  p_schedule_ack jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_correction is null or p_preview is null or not activity_workflow.is_designated_reviewer()
    then raise exception 'designated_activity_reviewer_required' using errcode='42501'; end if;
  return activity_workflow.review_impl(p_id,'approved',null,null,p_schedule_ack,p_correction,p_preview);
end $$;
revoke all on function public.review_corrected_activity_request(text,jsonb,boolean,jsonb) from public,anon;
grant execute on function public.review_corrected_activity_request(text,jsonb,boolean,jsonb) to authenticated;
commit;
