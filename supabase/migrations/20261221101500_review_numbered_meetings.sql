begin;
-- Preserve legacy day clocks for single dates. Use the physical date_N number,
-- including gaps and cancelled slots, whenever a date has two meetings.
create function activity_workflow.slot_clock(clocks jsonb,day_key text,n bigint)
returns jsonb language sql immutable strict set search_path='' as $$
  select case when clocks->day_key ? 'by_slot' then clocks->day_key->'by_slot'->n::text
              else clocks->day_key end
$$;
revoke all on function activity_workflow.slot_clock(jsonb,text,bigint) from public,anon,authenticated;

create or replace function scheduling_manual_private.effective_on_days(days date[], p_activity public.activities, p_emp_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(item order by item->>'date',item->>'start_time'),'[]'::jsonb)
  from (
    select jsonb_build_object(
      'date',(value->>'date')::date,
      'start_time',coalesce((activity_workflow.slot_clock(p_activity.meeting_time_overrides,value->>'date',n)->>'start_time')::time,p_activity.start_time),
      'end_time',public.scheduling_effective_end_time(p_activity.row_id,(value->>'date')::date,coalesce((activity_workflow.slot_clock(p_activity.meeting_time_overrides,value->>'date',n)->>'end_time')::time,p_activity.end_time))
    ) item
    from (select jsonb_build_object('date',d) as value,n
      from unnest(array[
      p_activity.date_1,p_activity.date_2,p_activity.date_3,p_activity.date_4,p_activity.date_5,
      p_activity.date_6,p_activity.date_7,p_activity.date_8,p_activity.date_9,p_activity.date_10,
      p_activity.date_11,p_activity.date_12,p_activity.date_13,p_activity.date_14,p_activity.date_15,
      p_activity.date_16,p_activity.date_17,p_activity.date_18,p_activity.date_19,p_activity.date_20,
      p_activity.date_21,p_activity.date_22,p_activity.date_23,p_activity.date_24,p_activity.date_25,
      p_activity.date_26,p_activity.date_27,p_activity.date_28,p_activity.date_29,p_activity.date_30,
      p_activity.date_31,p_activity.date_32,p_activity.date_33,p_activity.date_34,p_activity.date_35]) with ordinality u(d,n)
      where d is not null and (days is null or d=any(days))) proposed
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

create or replace function public.scheduling_effective_meetings(p_activity public.activities,p_emp_id bigint)
returns jsonb language sql stable security definer set search_path='' as $$
  select scheduling_manual_private.effective_on_days(null,p_activity,p_emp_id)
$$;

create or replace function activity_workflow.correct_schedule(a public.activities, wanted jsonb, correction jsonb)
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
  prev_no int;
  prev_clock jsonb;
  actual jsonb;
  old_day text;
  requested_pair boolean;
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
    -- A proposed historical pair needs explicit hours for both slots.
    -- An unchanged past date remains immutable. Evidence is checked below.
    if fields ? slot or times ? slot then
      requested_pair:=times ? slot and not (fields ? slot)
        and (snapshot||wanted)->>slot=d and exists(
          select from jsonb_each_text(snapshot||wanted) pair(k,v)
          where k ~ '^date_([1-9]|[12][0-9]|3[0-5])$' and k<>slot and v=d
            and proposed->>k=d and (wanted ? k or wanted ? slot));
      if d is null or (snapshot||wanted)->>slot is null
        or d::date not between date '2026-09-01' and date '2027-08-31'
        or (not requested_pair and (d::date<today or ((snapshot->>slot)::date<today
          and wanted->>slot is not distinct from snapshot->>slot)))
      then raise exception 'invalid_meeting_date'; end if;
    end if;
    continue when d is null;
    if fields ? slot and (snapshot->>slot) is distinct from d
      and (to_jsonb(a)->'billing_cancelled_meetings'->>i::text) = snapshot->>slot
      then raise exception 'invalid_activity_meeting_cancellation'; end if;
    if prev>d or d::date<(proposed->>'start_date')::date or d::date>(proposed->>'end_date')::date
      then raise exception 'invalid_meeting_order'; end if;
    old_day:=snapshot->>slot;
    clock:=coalesce(times->slot,activity_workflow.slot_clock(a.meeting_time_overrides,old_day,i));
    if clock is not null then
      if jsonb_typeof(clock)<>'object' or clock-'start_time'-'end_time'<>'{}'
        or coalesce(clock->>'start_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or coalesce(clock->>'end_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or clock->>'start_time'>=clock->>'end_time' then raise exception 'invalid_meeting_hours'; end if;
    end if;
    actual:=coalesce(clock,jsonb_build_object('start_time',left(proposed->>'start_time',5),
                                               'end_time',left(proposed->>'end_time',5)));
    if prev=d then
      if clocks->d ? 'by_slot' or (prev_clock->>'end_time')::time > (actual->>'start_time')::time
        or (prev_clock->>'start_time') is null or (actual->>'end_time') is null
        or not ((times ? slot and (correction->'times') ? ('date_'||prev_no))
          or coalesce((a.meeting_time_overrides->d->'by_slot') ?& array[prev_no::text,i::text],false))
      then raise exception 'double_meeting_hours_required'; end if;
      clocks:=clocks||jsonb_build_object(d,jsonb_build_object('by_slot',
        jsonb_build_object(prev_no::text,prev_clock,i::text,actual)));
    elsif clock is not null then
      clocks:=clocks||jsonb_build_object(d,clock);
    end if;
    prev:=d;
    prev_no:=i;
    prev_clock:=actual;
    times:=times-slot;
  end loop;
  if times<>'{}' then raise exception 'invalid_meeting_slot'; end if;
  return fields||jsonb_build_object('meeting_time_overrides',clocks);
end $$;
create index attendance_review_row_slot_idx on public.attendance_records(activity_row_id,meeting_no)
  where activity_row_id is not null;
create index attendance_review_id_slot_idx on public.attendance_records(activity_id,meeting_no)
  where activity_id is not null;

-- A catalogue price is not proof of purchase. Lock the linked order item for
-- the same transaction as approval. Existing slots count even if non-billable.
create function activity_workflow.check_numbered_review(a public.activities, patch jsonb)
returns void language plpgsql set search_path='' as $$
declare
  old_data jsonb:=to_jsonb(a);
  proposed jsonb:=to_jsonb(jsonb_populate_record(a,patch));
  clocks jsonb:=proposed->'meeting_time_overrides';
  d text; old_d text; prev text; n int:=0; prior_count int:=0; billable int:=0; prior_billable int:=0;
  purchased numeric; purchased_hours numeric; total_hours numeric:=0;
  st time; en time; prev_end time; clock jsonb; prior_clock jsonb;
  doubled boolean:=false;
begin
  if not exists(select from jsonb_object_keys(patch) k where k ~ '^date_[0-9]+$'
    or k in ('sessions','meeting_time_overrides','start_time','end_time')) then return; end if;
  for i in 1..35 loop
    old_d:=old_data->>('date_'||i);
    d:=proposed->>('date_'||i);
    prior_count:=prior_count+(old_d is not null)::int;
    if old_d is not null and (a.billing_cancelled_meetings->>i::text) is distinct from old_d then
      prior_billable:=prior_billable+1;
    end if;
    prior_clock:=activity_workflow.slot_clock(a.meeting_time_overrides,old_d,i);
    clock:=activity_workflow.slot_clock(clocks,d,i);
    st:=coalesce((clock->>'start_time')::time,(proposed->>'start_time')::time);
    en:=coalesce((clock->>'end_time')::time,(proposed->>'end_time')::time);
    if (a.meeting_time_overrides->old_d ? 'by_slot') and d is distinct from old_d
       and not (patch ? 'meeting_time_overrides') then raise exception 'double_meeting_hours_required'; end if;
    if d is distinct from old_d or (d is not null and
      (st is distinct from coalesce((prior_clock->>'start_time')::time,a.start_time)
       or en is distinct from coalesce((prior_clock->>'end_time')::time,a.end_time))) then
      if (a.billing_cancelled_meetings->>i::text)=old_d or exists(
        select from public.attendance_records r where (r.activity_row_id=a.row_id or r.activity_id=a.id)
          and (r.meeting_no=i or r.report_date=old_d::date or
            (r.report_date=d::date and r.meeting_no is null)))
        or exists(select from public.activity_completion_approval_uploads u where u.status='approved'
          and u.activity_date in (old_d::date,d::date) and a.row_id=any(string_to_array(u.activity_row_id,',')))
        or exists(select from public.course_meeting_instructor_history h where h.activity_id=a.row_id
          and h.meeting_date in (old_d::date,d::date))
        or exists(select from public.course_meeting_cancellations c where c.activity_id=a.row_id
          and c.meeting_date in (d::date,old_d::date))
        or exists(select from public.finance_transaction_account_lines l
          join public.finance_transaction_accounts f on f.id=l.account_id
          where l.activity_row_id=a.row_id and f.document_status in ('generating','issued','mail_draft_ready','sent')
          and (l.billing_coverage='full_funding'
            or not exists(select from public.finance_transaction_account_meetings m where m.account_line_id=l.id)
            or exists(select from public.finance_transaction_account_meetings m where m.account_line_id=l.id and m.meeting_slot=i)))
      then raise exception 'meeting_already_reported'; end if;
    end if;
    continue when d is null;
    n:=n+1;
    if prev>d then raise exception 'invalid_meeting_order'; end if;
    if prev=d then
      doubled:=true;
      if clock is null or not (clocks->d ? 'by_slot') or prev_end is null or st<prev_end
        or st is null or en is null or en<=st then raise exception 'double_meeting_hours_required'; end if;
    end if;
    if (proposed->'billing_cancelled_meetings'->>i::text) is distinct from d then
      billable:=billable+1;
      total_hours:=total_hours+extract(epoch from en-st)/3600;
    end if;
    prev:=d;
    prev_end:=en;
  end loop;
  if doubled or patch ? 'sessions' or n<>prior_count then
    if coalesce(proposed->>'sessions','') !~ '^[0-9]+$' or (proposed->>'sessions')::int<>n
      then raise exception 'meeting_count_mismatch'; end if;
    if doubled or (billable>prior_billable and n>prior_count) then
      select p.meetings_count,p.hours_count into purchased,purchased_hours
        from public.proposal_agreement_items p
        join public.proposals_agreements agreement on agreement.id=p.proposal_agreement_id
        where p.id=a.proposal_item_id and agreement.gfen_signed_or_ordered is true
          and agreement.status in ('sent','approved')
          and p.gefen_number::text=a.gefen_number::text
          and p.proposal_agreement_id=a.proposal_agreement_id for share;
      if purchased is null or purchased<billable or total_hours is null
          or (purchased_hours is not null and total_hours>purchased_hours)
        then raise exception 'meeting_purchase_unverified'; end if;
    end if;
  end if;
end $$;
revoke all on function activity_workflow.check_numbered_review(public.activities,jsonb) from public,anon,authenticated;

-- Both the plain and corrected RPC must pass the same guard before validation.
do $migration$
declare
  body text:=pg_get_functiondef('activity_workflow.review_impl(text,text,text,text,jsonb,jsonb,boolean)'::regprocedure);
  marker text:='else activity_workflow.patch(a,patch,creating) end;';
  resolver text:=pg_get_functiondef('private.av2_get_instructor_resolved_meetings(bigint,date,date)'::regprocedure);
  first_pos int:=strpos(resolver,'''meeting_no'', (');
  last_pos int:=strpos(resolver,'''start_time'', case');
begin
  if strpos(body,marker)=0 or first_pos=0 or last_pos<=first_pos
    or strpos(resolver,']) d(meeting_date)')=0 or strpos(resolver,'a.meeting_time_overrides->d.meeting_date::text')=0
    then raise exception 'unexpected_numbered_meeting_definition'; end if;
  execute replace(body,marker,marker||$guard$
    if not creating and r.request_type='edit_activity' then
      perform activity_workflow.check_numbered_review(a,patch||coalesce(corrected,'{}'::jsonb));
    end if;
  $guard$);
  resolver:=overlay(resolver placing $slot$'meeting_no', d.slot_no, $slot$ from first_pos for last_pos-first_pos);
  resolver:=replace(resolver,']) d(meeting_date)',']) with ordinality d(meeting_date,slot_no)');
  execute replace(resolver,'a.meeting_time_overrides->d.meeting_date::text',
    'activity_workflow.slot_clock(a.meeting_time_overrides,d.meeting_date::text,d.slot_no)');
end $migration$;

-- Serialize reports for the same double session. Generated travel records
-- remain under their existing independent source and payroll guards.
create function activity_workflow.guard_double_report() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  clocks jsonb;
  ref text;
  activity_key bigint;
  clock jsonb;
begin
  if (new.activity_row_id is null and new.activity_id is null) or new.generation_kind is not null then return new; end if;
  select a.row_id,a.id,a.meeting_time_overrides->new.report_date::text->'by_slot'
    into strict ref,activity_key,clocks from public.activities a
    where a.row_id=new.activity_row_id or a.id=new.activity_id for share;
  if clocks is null then return new; end if;
  if (new.activity_row_id is not null and new.activity_row_id<>ref)
    or (new.activity_id is not null and new.activity_id<>activity_key)
    then raise exception 'invalid_meeting_slot'; end if;
  clock:=clocks->new.meeting_no::text;
  if clock is null or new.emp_id is null or new.start_time is distinct from (clock->>'start_time')::time
    or new.end_time is distinct from (clock->>'end_time')::time then raise exception 'invalid_meeting_slot'; end if;
  perform pg_advisory_xact_lock(hashtext(ref),hashtext(new.emp_id::text||':'||new.meeting_no));
  if exists(select from public.attendance_records r where (r.activity_row_id=ref or r.activity_id=activity_key)
    and r.emp_id=new.emp_id and r.report_date=new.report_date and r.generation_kind is null
    and r.id is distinct from new.id and (r.meeting_no=new.meeting_no or
      (r.start_time<new.end_time and new.start_time<r.end_time)))
    then raise exception 'meeting_already_reported'; end if;
  return new;
exception when no_data_found then return new;
end $$;
revoke all on function activity_workflow.guard_double_report() from public,anon,authenticated;
create trigger guard_double_report before insert or update of activity_id,activity_row_id,emp_id,report_date,meeting_no,start_time,end_time,generation_kind
on public.attendance_records for each row execute function activity_workflow.guard_double_report();
-- A manual assignment may reuse a reviewed pair. It may not invent one,
-- reorder it, or assign both meetings the course-wide default hours.
do $manual$
declare
  prep text:=pg_get_functiondef('scheduling_manual_private.prepare(text,bigint,jsonb,time,time,text,date,timestamptz)'::regprocedure);
  draft text:=pg_get_functiondef('scheduling_manual_private.draft_matches_official(public.activities)'::regprocedure);
begin
  if strpos(prep,'(prior is not null and d<=prior)')=0 or strpos(prep,'a.meeting_time_overrides->d::text')=0
    or strpos(draft,$key$a.meeting_time_overrides->(x->>'date')$key$)=0 then
    raise exception 'unexpected_manual_slot_definition';
  end if;
  prep:=replace(prep,'(prior is not null and d<=prior)', $check$(prior is not null and
    (d<prior or (d=prior and (
      (a.meeting_time_overrides->d::text->'by_slot' ? n::text) is not true
      or (a.meeting_time_overrides->d::text->'by_slot' ? (n-1)::text) is not true
      or (to_jsonb(a)->>('date_'||n)) is distinct from d::text
      or (to_jsonb(a)->>('date_'||(n-1))) is distinct from d::text
    ))))$check$);
  prep:=replace(prep,'(a.meeting_time_overrides->d::text->>','(activity_workflow.slot_clock(a.meeting_time_overrides,d::text,n)->>');
  execute prep;
  execute replace(draft,$key$a.meeting_time_overrides->(x->>'date')$key$,
    $clock$activity_workflow.slot_clock(a.meeting_time_overrides,x->>'date',ord)$clock$);
end $manual$;
commit;
