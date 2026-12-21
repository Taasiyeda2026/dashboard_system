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
      'date',d, 'meeting_no',n,'meeting_id',p_activity.row_id||'#'||n,
      'start_time',coalesce((clock->>'start_time')::time,p_activity.start_time),
      'end_time',public.scheduling_effective_end_time(p_activity.row_id,d,
        coalesce((clock->>'end_time')::time,p_activity.end_time))
    ) item
    from unnest(array[
      p_activity.date_1,p_activity.date_2,p_activity.date_3,p_activity.date_4,p_activity.date_5,
      p_activity.date_6,p_activity.date_7,p_activity.date_8,p_activity.date_9,p_activity.date_10,
      p_activity.date_11,p_activity.date_12,p_activity.date_13,p_activity.date_14,p_activity.date_15,
      p_activity.date_16,p_activity.date_17,p_activity.date_18,p_activity.date_19,p_activity.date_20,
      p_activity.date_21,p_activity.date_22,p_activity.date_23,p_activity.date_24,p_activity.date_25,
      p_activity.date_26,p_activity.date_27,p_activity.date_28,p_activity.date_29,p_activity.date_30,
      p_activity.date_31,p_activity.date_32,p_activity.date_33,p_activity.date_34,p_activity.date_35]) with ordinality u(d,n)
    cross join lateral (select activity_workflow.slot_clock(
      p_activity.meeting_time_overrides,d::text,n) as clock offset 0) hours
    where d is not null and (days is null or d=any(days))
      and not exists(select 1 from public.course_meeting_cancellations c
        where c.activity_id=p_activity.row_id and c.meeting_date=d)
      and not exists(select 1 from public.course_meeting_instructor_history h
        where h.activity_id=p_activity.row_id and h.meeting_date=d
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
    if (prev>d and (old_day is distinct from prev or snapshot->>slot is distinct from d)) or d::date<(proposed->>'start_date')::date or d::date>(proposed->>'end_date')::date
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
    if prev=d and not (
      (snapshot->>('date_'||prev_no)) is not distinct from d and old_day is not distinct from d
      and not ((correction->'times') ?| array[slot,'date_'||prev_no])
      and not ((fields||wanted) ?| array['start_time','end_time'])
      and not coalesce(a.meeting_time_overrides->d ? 'by_slot',false)
    ) then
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
create function activity_workflow.check_numbered_review(a public.activities, patch jsonb, preview boolean)
returns date[] language plpgsql set search_path='' as $$
declare
  old_data jsonb:=to_jsonb(a);
  proposed jsonb:=to_jsonb(jsonb_populate_record(a,patch));
  clocks jsonb:=proposed->'meeting_time_overrides';
  d text; old_d text; prev text; n int:=0; prior_count int:=0; billable int:=0; prior_billable int:=0;
  purchased numeric; purchased_hours numeric; total_hours numeric:=0;
  st time; en time; prev_end time; clock jsonb; prior_clock jsonb;
  doubled boolean:=false;
  touched date[]:='{}';
  owner_id bigint;
  month_day date;
  duration_changed boolean:=false;
begin
  if not exists(select from jsonb_object_keys(patch) k where k ~ '^date_[0-9]+$'
    or k in ('sessions','meeting_time_overrides','start_time','end_time')) then return touched; end if;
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
      if d is not null and (st is null or en is null or st>=en)
        then raise exception 'invalid_meeting_hours'; end if;
      if d is not null then touched:=array_append(touched,d::date); end if;
      if old_d is not null then touched:=array_append(touched,old_d::date); end if;
      duration_changed:=duration_changed or (old_d is null or d is null or
        (en-st) is distinct from (coalesce((prior_clock->>'end_time')::time,a.end_time)
          - coalesce((prior_clock->>'start_time')::time,a.start_time)));
      if (a.billing_cancelled_meetings->>i::text)=old_d or exists(
        select from public.attendance_records r where (r.activity_row_id=a.row_id or r.activity_id=a.id
            or (r.report_date in (old_d::date,d::date) and r.course_dashboard_sources @>
                jsonb_build_array(jsonb_build_object('row_id',a.row_id))))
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
          and l.billing_coverage is distinct from 'full_funding'
          and (not exists(select from public.finance_transaction_account_meetings m where m.account_line_id=l.id)
            or exists(select from public.finance_transaction_account_meetings m where m.account_line_id=l.id and m.meeting_slot=i)))
      then raise exception 'meeting_already_reported'; end if;
    end if;
    continue when d is null;
    n:=n+1;
    if prev>d and (prev::date=any(touched) or d::date=any(touched)) then raise exception 'invalid_meeting_order'; end if;
    if prev=d and d::date=any(touched) then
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
  -- Whole-course invoices cover scope, not a particular weekday.
  if duration_changed and exists(
    select from public.finance_transaction_account_lines l
    join public.finance_transaction_accounts f on f.id=l.account_id
    where l.activity_row_id=a.row_id and l.billing_coverage='full_funding'
    and f.document_status in ('generating','issued','mail_draft_ready','sent'))
  then raise exception 'meeting_already_reported'; end if;

  -- The same month mutex is used by attendance approval. Never wait under
  -- the review lock for a concurrent month close. Preview takes no mutex.
  for owner_id,month_day in
    select distinct emp,date_trunc('month',day::timestamp)::date
    from unnest(array[a.emp_id,nullif(a.emp_id_2,'')::bigint]) emp
    cross join unnest(touched) day where emp is not null order by 1,2
  loop
    if not preview and not pg_try_advisory_xact_lock(hashtextextended(
      'av2-month|'||owner_id||'|'||to_char(month_day,'YYYY-MM'),0))
    then raise exception 'attendance_record_changed' using errcode='55P03'; end if;
    if public.av2_attendance_month_is_closed(owner_id,month_day)
      then raise exception 'attendance_month_locked' using errcode='55000'; end if;
  end loop;
  if doubled or patch ? 'sessions' or n<>prior_count then
    if coalesce(proposed->>'sessions','') !~ '^[0-9]+$' or (proposed->>'sessions')::int<>n
      then raise exception 'meeting_count_mismatch'; end if;
    if doubled or (billable>prior_billable and n>prior_count
       and n>case when a.sessions::text ~ '^[0-9]+$' then a.sessions::int else prior_count end) then
      if not preview then
        perform 1 from public.proposal_agreement_items p
          join public.proposals_agreements g on g.id=p.proposal_agreement_id
          where p.id=a.proposal_item_id for share of p,g;
      end if;
      select p.meetings_count,p.hours_count into purchased,purchased_hours
        from public.proposal_agreement_items p
        join public.proposals_agreements agreement on agreement.id=p.proposal_agreement_id
        where p.id=a.proposal_item_id and agreement.gfen_signed_or_ordered is true
          and agreement.archived_at is null and agreement.status in ('sent','approved')
          and p.gefen_number::text=a.gefen_number::text
          and p.proposal_agreement_id=a.proposal_agreement_id;
      if purchased is null or purchased<billable or total_hours is null
          or (purchased_hours is not null and total_hours>purchased_hours)
        then raise exception 'meeting_purchase_unverified'; end if;
    end if;
  end if;
  return touched;
end $$;
revoke all on function activity_workflow.check_numbered_review(public.activities,jsonb,boolean) from public,anon,authenticated;

-- Both the plain and corrected RPC must pass the same guard before validation.
do $migration$
declare
  resolver text:=pg_get_functiondef('private.av2_get_instructor_resolved_meetings(bigint,date,date)'::regprocedure);
  first_pos int:=strpos(resolver,'''meeting_no'', (');
  last_pos int:=strpos(resolver,'''start_time'', case');
begin
  if first_pos=0 or last_pos<=first_pos
    or strpos(resolver,']) d(meeting_date)')=0 or strpos(resolver,'a.meeting_time_overrides->d.meeting_date::text')=0
    then raise exception 'unexpected_numbered_meeting_definition'; end if;
  -- Preserve legacy attendance numbering after earlier cancellations. The
  -- source identity is always physical, even for existing numbered reports.
  resolver:=replace(resolver,$marker$'meeting_no', ($marker$,
    $slot$'meeting_id', a.row_id||'#'||d.slot_no,'slot',d.slot_no,
      'meeting_no',case when (a.meeting_time_overrides -> d.meeting_date::text) ? 'by_slot'
        then d.slot_no else ($slot$);
  resolver:=regexp_replace(resolver, $pattern$\),\s*'start_time', case$pattern$,
    $slot$) end, 'start_time', case$slot$);
  if strpos(resolver,$marker$) end, 'start_time', case$marker$)=0 then
    raise exception 'unexpected_resolver_numbering'; end if;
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
  if public.av2_attendance_month_is_closed(new.emp_id,new.report_date)
    then raise exception 'attendance_month_locked' using errcode='55000'; end if;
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
-- Replace the reviewed routines as complete definitions. Abort on drift
-- instead of silently dropping a concurrent permission or policy change.
do $$ begin
  if (select md5(prosrc) from pg_proc where oid='activity_workflow.validate_reviewed_schedule(public.activities,jsonb,jsonb)'::regprocedure)
    is distinct from '9cdc9ed54546f20ef758fbf6d33b136a' then raise exception 'schedule_validation_changed'; end if;
  if (select md5(prosrc) from pg_proc where oid='activity_workflow.review_impl(text,text,text,text,jsonb,jsonb,boolean)'::regprocedure)
    is distinct from '3cee972c616e823d2fb7ced46e53f38e' then raise exception 'review_impl_changed'; end if;
end $$;

CREATE OR REPLACE FUNCTION activity_workflow.validate_reviewed_schedule(a public.activities, patch jsonb, acknowledged jsonb, preview boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  proposed public.activities;
  touched date[];
  instructor bigint;
  prior jsonb; nearby jsonb;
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
  proposed:=jsonb_populate_record(a,patch);
  select exists(select from jsonb_each(patch) x(k,v)
    where to_jsonb(a)->k is distinct from to_jsonb(proposed)->k and k=any(array['status','emp_id','emp_id_2','school_id','school','authority_id','authority',
    'activity_type','activity_no','instruction_language','required_instructor_gender','tour_location',
    'activity_season','activity_domain','item_type'])) into material_change;
  if not material_change and not exists(select from jsonb_object_keys(patch) k
    where k in ('meeting_time_overrides','start_time','end_time','start_date','end_date','sessions')
      or k ~ '^date_([1-9]|[12][0-9]|3[0-5])$') then return; end if;
  touched:=activity_workflow.check_numbered_review(a,patch,preview);
  if not material_change and cardinality(touched)=0 then return; end if;
  if material_change then touched:=null; end if;
  if proposed.status not in ('פתוח','open') then return; end if;
  for instructor in select distinct id from unnest(array[proposed.emp_id,nullif(proposed.emp_id_2,'')::bigint]) id
    where id is not null order by id
  loop
    -- Compare effective intervals as multisets. Moving dates between positions
    -- does not create a new collision if the physical timetable is identical.
    new_meetings:=scheduling_manual_private.effective_on_days(touched,proposed,instructor);
    old_meetings:='[]';
    if not material_change then
      old_meetings:=scheduling_manual_private.effective_on_days(touched,a,instructor);
      with fresh as (
        select value-'meeting_no'-'meeting_id' as interval_data from jsonb_array_elements(new_meetings)
        except all
        select value-'meeting_no'-'meeting_id' from jsonb_array_elements(old_meetings)
      )
      select coalesce(jsonb_agg(m order by m->>'date',m->>'start_time'),'[]') into new_meetings
      from jsonb_array_elements(new_meetings) m
      where (m-'meeting_no'-'meeting_id') in (select interval_data from fresh);
      if new_meetings='[]' then continue; end if;
      select coalesce(jsonb_agg(m),'[]') into old_meetings from jsonb_array_elements(old_meetings) m
      where exists(select from jsonb_array_elements(new_meetings) n
        where n->>'date'=m->>'date' and n->>'meeting_id'=m->>'meeting_id');
    end if;
    nearby:=scheduling_manual_private.review_neighbours(proposed,instructor,array(
      select distinct (value->>'date')::date from jsonb_array_elements(new_meetings)));
    checked:=scheduling_manual_private.checks_with_snapshot(nearby,proposed,instructor,new_meetings,null);
    -- Direct blockers are never eligible for acknowledgement.
    if jsonb_array_length(checked->'blockers')>0 then
      raise exception '%',checked->'blockers'->>0;
    end if;
    delegated:=scheduling_manual_private.delegated_blockers(checked);
    if delegated='[]' then continue; end if;
    prior:='[]';
    if old_meetings<>'[]' and delegated ?| array['scheduling_conflict_detected','scheduling_instructor_unavailable'] then
      prior:=scheduling_manual_private.checks_with_snapshot(nearby,a,instructor,old_meetings,null)->'warnings';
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
            from (select n->'meeting' as m from jsonb_array_elements(nearby->(w->>'date')) n
                  where n->>'row_id'=b.row_id) neighbour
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
end $function$;
revoke all on function activity_workflow.validate_reviewed_schedule(public.activities,jsonb,jsonb,boolean) from public,anon,authenticated;
create or replace function activity_workflow.validate_reviewed_schedule(a public.activities,patch jsonb,acknowledged jsonb)
returns void language sql set search_path='' as $$
  select activity_workflow.validate_reviewed_schedule(a,patch,acknowledged,false)
$$;

CREATE OR REPLACE FUNCTION activity_workflow.review_impl(p_id text, p_decision text, p_note text, p_language text, p_schedule_ack jsonb, p_correction jsonb, p_preview boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare corrected jsonb;
  r public.edit_requests; u public.users; a public.activities; patch jsonb; original jsonb; diff jsonb;
  conflicts jsonb:='{}'; key text; cols text; vals text; creating boolean; funding_list jsonb; schools jsonb;
  new_id text; result jsonb; decision text:=p_decision;
begin
  if not public.activity_allowed('can_review_requests') then raise exception 'forbidden_review' using errcode='42501'; end if;
  if decision='already_applied' then decision:='approved'; end if;
  if decision is null or decision not in ('approved','rejected') then raise exception 'invalid_decision'; end if;
  if p_preview then
    if p_correction is null then raise exception 'invalid_schedule_correction'; end if;
    select * into strict r from public.edit_requests where request_id=p_id;
  else
    select * into strict r from public.edit_requests where request_id=p_id for update;
  end if;
  if p_correction is not null and (not activity_workflow.is_designated_reviewer()
    or r.request_type is distinct from 'edit_activity' or p_decision is distinct from 'approved'
    or r.status is distinct from 'pending') then
    raise exception 'designated_activity_reviewer_required' using errcode='42501';
  end if;

  if r.requested_by_user_id in ('1500','5000','6000') and not activity_workflow.is_designated_reviewer() then
    raise exception 'designated_activity_reviewer_required' using errcode='42501';
  end if;
  if p_decision='already_applied' and r.request_type is distinct from 'edit_activity' then
    raise exception 'invalid_decision';
  end if;
  if r.request_type is null or r.request_type not in ('create_activity','edit_activity','delete_activity')
    or (r.request_type='delete_activity' and not public.activity_allowed('can_approve_delete_activity'))
    then raise exception 'forbidden_review_type' using errcode='42501'; end if;
  if (r.request_type='create_activity' and r.requested_payload->>'activity_season' is distinct from 'school_2027')
    or (r.request_type<>'create_activity' and not exists(select from public.activities
      where row_id=r.source_row_id and activity_season='school_2027')) then
    raise exception 'activity_unavailable';
  end if;
  if r.status is distinct from 'pending' and not (r.request_type='edit_activity' and r.status='conflict')
    then raise exception 'edit_request_already_reviewed'; end if;
  select * into strict u from public.users where auth_user_id=auth.uid() and is_active;
  creating:=r.request_type='create_activity';
  if decision='approved' then
    if r.request_type='delete_activity' then
      perform public.archive_activity(r.source_row_id,r.request_note,r.request_id);
    elsif creating and r.group_ref is not null then
      if md5(activity_workflow.group_values(r.group_ref)::text) is distinct from r.group_ref->>'digest'
        then raise exception 'group_draft_changed'; end if;
      result:=activity_workflow.convert_group((r.group_ref->>'tracking')::uuid,(r.group_ref->>'item')::uuid,(r.group_ref->>'number')::int);
      new_id:=result->'activity'->>'row_id';
      if new_id is null then raise exception 'group_not_created'; end if;
    elsif r.proposal_conversion_item is not null and creating then
      perform 1 from public.proposal_agreement_items i join public.proposals_agreements p
        on p.id=i.proposal_agreement_id where i.id=r.proposal_conversion_item
        and p.archived_at is null and upper(btrim(p.proposal_domain))='Y'
        and i.item_name is not distinct from r.requested_payload->>'activity_name'
        and p.school_framework is not distinct from r.requested_payload->>'school' for update of i,p;
      if not found then raise exception 'proposal_changed'; end if;
      result:=public.create_activity_from_proposal_item_with_language(r.proposal_conversion_item,r.requested_payload->>'instruction_language');
      if coalesce((result->>'created_count')::int,0)<1 then raise exception 'proposal_already_converted'; end if;
      new_id:=result->'activity'->>'row_id';
    else
      if creating then
        patch:=r.requested_payload;
        if coalesce(patch->>'instruction_language','') not in ('he','ar') then
          patch:=patch||jsonb_build_object('instruction_language',p_language);
        end if;
      else

        if p_preview then
          select * into strict a from public.activities where row_id=r.source_row_id;
        else
          if p_correction is not null or r.requested_by_user_id in ('1500','5000','6000') then
            perform pg_advisory_xact_lock(hashtext('scheduling_planning_run'),hashtext('year|'));
          end if;
          select * into strict a from public.activities where row_id=r.source_row_id for update;
        end if;
        if a.status='נמחק' or (a.status='סגור' and p_decision<>'already_applied' and not (
      r.requested_by_user_id in ('1500','5000','6000') and coalesce(r.requested_values::jsonb->>'status','')='פתוח'
      and not exists(select from activity_workflow.archives where activity_id=a.id and event_type='delete' and restored_at is null)
    )) or a.activity_season is distinct from 'school_2027' then raise exception 'activity_unavailable'; end if;
        patch:=r.requested_values::jsonb;

        if not p_preview and patch ? 'funding_sources' then
          perform 1 from public.activity_funding_sources where activity_id=a.id for update;
        end if;
        for key in select k from jsonb_object_keys(patch) k where not p_preview and k ~ '^meeting_note_[0-9]+$' order by k loop
          perform 1 from public.activity_meetings m where m.source_row_id=a.row_id
            and m.meeting_no=((substr(key,14))::int+1)::text for update;
        end loop;
        select c.comparison into strict diff from public.activity_edit_comparisons(array[p_id]) c;
        conflicts:=diff->'conflicts';
        patch:=diff->'remaining';
        if p_correction is not null then
          if conflicts<>'{}' or patch='{}' then raise exception 'activity_edit_preview_changed'; end if;
          corrected:=activity_workflow.correct_schedule(a,r.requested_values::jsonb,p_correction);
          patch:=patch||(corrected-'meeting_time_overrides');
        end if;

        if conflicts<>'{}' then
          decision:='conflict';
        elsif patch='{}' then
          decision:='already_applied';
        elsif p_decision='already_applied' then
          -- A stale close button may never turn into permission to write.
          raise exception 'activity_edit_preview_changed';
        end if;

      end if;
      if decision='approved' then
        funding_list:=patch->'funding_sources'; schools:=patch->'school_ids';
        original:=patch;

        patch:=case when r.requested_by_user_id in ('1500','5000','6000')
          then activity_workflow.delegated_patch(a,patch,creating)
          else activity_workflow.patch(a,patch,creating) end;
        if corrected is not null then
          patch:=patch||jsonb_build_object('meeting_time_overrides',corrected->'meeting_time_overrides');
        end if;
        if not creating then
          if corrected is not null or r.requested_by_user_id in ('1500','5000','6000') then
            perform activity_workflow.validate_reviewed_schedule(a,patch,p_schedule_ack,p_preview);
          else
            perform activity_workflow.check_numbered_review(a,patch,false);
          end if;
        end if;
        if corrected is not null then
          if p_preview then return jsonb_build_object('status','validated'); end if;
          insert into activity_workflow.review_corrections(request_id,activity_id,reviewer,original_request,correction,applied_patch)
            values(p_id,a.row_id,u.user_id,to_jsonb(r),p_correction,patch);
          diff:=jsonb_set(diff,'{remaining}',original||patch);
        end if;

        -- Only allowlisted, quoted columns are assigned. Omitted fields keep
        -- their database defaults on insert and concurrent values on update.
        select string_agg(format('%I',k),',' order by k),string_agg(format('x.%I',k),',' order by k)
          into cols,vals from jsonb_object_keys(patch) k;
        if creating then
          new_id:='ACT-'||gen_random_uuid();
          execute format('insert into public.activities(row_id,%s) select $2,%s from jsonb_populate_record(null::public.activities,$1) x returning *',cols,vals)
            into strict a using patch,new_id;
        elsif cols is not null then
          if r.requested_by_user_id in ('1500','5000','6000') and patch ? 'status' then
            insert into activity_workflow.transitions(xid,activity_id) values(txid_current(),a.id) on conflict do nothing;
          end if;
          execute format('update public.activities a set (%s)=(select %s from jsonb_populate_record(null::public.activities,$1) x) where a.id=$2 returning a.*',cols,vals)
            into strict a using patch,a.id;

        elsif funding_list is null and not exists(select from jsonb_object_keys(original) k where k like 'meeting_note_%')
          then raise exception 'empty_change'; end if;
        for key in select jsonb_object_keys(original) loop
          if key ~ '^meeting_note_[0-9]+$' then
            insert into public.activity_meetings(source_row_id,meeting_no,notes)
              values(a.row_id,((substr(key,14))::int+1)::text,coalesce(original->>key,''))
              on conflict(source_row_id,meeting_no) do update set notes=excluded.notes;
          end if;
        end loop;
        if creating or patch ? 'school_id' then
          insert into public.activity_schools(activity_id,school_id)
            select a.id,sid from (select value::bigint sid from jsonb_array_elements_text(schools)
              union select a.school_id) s where sid is not null on conflict(activity_id,school_id) do nothing;
        end if;
        if funding_list is not null then
          if exists(select from jsonb_array_elements(funding_list) j where not exists(
            select from public.funding_sources where id=(j->>'funding_source_id')::uuid)) then raise exception 'funding_source_not_found'; end if;
          delete from public.activity_funding_sources f where f.activity_id=a.id and not exists(
            select from jsonb_array_elements(funding_list) x where (x->>'funding_source_id')::uuid=f.funding_source_id);
          insert into public.activity_funding_sources(activity_id,funding_source_id,amount)
            select a.id,funding_source_id,amount from jsonb_to_recordset(funding_list) x(funding_source_id uuid,amount numeric)
            on conflict(activity_id,funding_source_id) do update set amount=excluded.amount;
          update public.activities set funding=(select string_agg(f.name,' + ' order by j.ord)
            from jsonb_array_elements(funding_list) with ordinality j(v,ord)
            join public.funding_sources f on f.id=(j.v->>'funding_source_id')::uuid) where id=a.id;
        end if;
      end if;
    end if;
  end if;
  if r.requested_by_user_id in ('1500','5000','6000') and patch ? 'status' then
      delete from activity_workflow.transitions where xid=txid_current() and activity_id=a.id;
    end if;
  if r.request_type='edit_activity' then
    insert into activity_workflow.edit_review_history(
      request_id,previous_review,decision,reviewer_user_id,review_note,already_applied,written_fields,conflict_values)
    values(p_id,jsonb_build_object('status',r.status,'reviewed_at',r.reviewed_at,'reviewed_by',r.reviewed_by,
      'reviewer_user_id',r.reviewer_user_id,'review_note',r.review_note,'conflict_values',r.conflict_values),
      decision,u.user_id,nullif(btrim(p_note),''),diff->'applied',
      case when decision='approved' then (select jsonb_agg(k order by k) from jsonb_object_keys(diff->'remaining') k)
        else '[]'::jsonb end,nullif(conflicts,'{}'));
  end if;
  update public.edit_requests set status=decision,reviewed_at=now()::text,reviewed_by=coalesce(u.full_name,u.name),
    reviewer_user_id=u.user_id,review_note=nullif(btrim(p_note),''),conflict_values=nullif(conflicts,'{}'),
    source_row_id=coalesce(new_id,r.source_row_id) where request_id=p_id;
  if not found then raise exception 'review_failed'; end if;
  return jsonb_build_object('request_id',p_id,'status',decision,'row_id',coalesce(new_id,r.source_row_id));
end $function$;
commit;
