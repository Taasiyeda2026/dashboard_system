-- Attendance cancellation eligibility. Schema only: existing approvals and payables are
-- reviewed separately. Historical same-site legs keep their recorded eligibility policy.
create or replace function private.av2_paid_record_windows(a public.attendance_records)
returns tsmultirange
language sql stable set search_path = ''
as $$
  with sources as (
    select distinct (item->>'start_time')::time as starts,
      (item->>'end_time')::time as ends, item
    from jsonb_array_elements(
      case when a.activity_type = 'קורס' and jsonb_typeof(a.course_dashboard_sources) = 'array'
        then a.course_dashboard_sources else '[]'::jsonb end
    ) item
  ), ordered as (
    select *, max(ends) over (order by starts, ends, item
      rows between unbounded preceding and 1 preceding) as previous_end
    from sources
  ), grouped as (
    select *, sum(case when previous_end is null or starts >= previous_end then 1 else 0 end)
      over (order by starts, ends, item) as session
    from ordered
  ), sessions as (
    select min(starts) as starts, max(ends) as ends,
      (attendance_private.course_work(jsonb_agg(item))->>'paid_minutes')::integer as paid
    from grouped group by session
  ), resolved as (
    select count(*) as entries, count(paid) as verified, sum(paid) as paid,
      range_agg(tsrange(a.report_date + starts, greatest(a.report_date + ends,
        a.report_date + starts + make_interval(mins => paid)))) as windows
    from sessions where starts is not null and ends > starts
  )
  select case
    when entries > 0 and entries = verified and abs(paid - a.total_hours * 60) <= 0.3
      then windows
    when exists (select 1 from sources)
      then null -- the aggregate hours cannot safely be assigned to individual sessions
    when a.start_time is not null and a.end_time > a.start_time and a.total_hours > 0
      then tsmultirange(tsrange(a.report_date + a.start_time,
        greatest(a.report_date + a.end_time,
          a.report_date + a.start_time + make_interval(mins => round(a.total_hours * 60)::integer))))
  end
  from resolved;
$$;

create or replace function private.av2_paid_day_windows(p_emp bigint, p_date date)
returns tsmultirange
language sql stable set search_path = ''
as $$
  with work as (
    select private.av2_paid_record_windows(a) as windows
    from public.attendance_records a
    where a.emp_id = p_emp and a.report_date = p_date and a.generation_kind is null
      and a.activity_type is distinct from 'ביטול זמן' and a.total_hours > 0
  )
  select case when count(*) = count(windows)
    then coalesce(range_agg(windows), '{}'::tsmultirange) end
  from work;
$$;

create or replace function private.av2_cancellation_leg_window(p_date date, p_leg jsonb)
returns tsmultirange
language sql stable set search_path = ''
as $$
  with times as (
    select p_date + prev.end_time as prev_end, p_date + next.start_time as next_start,
      coalesce((p_leg->>'minutes')::integer, 0) as minutes, p_leg->>'kind' as kind,
      coalesce((p_leg->>'sameLocation')::boolean, false) as same_location
    from (values (1)) seed(n)
    left join public.attendance_records prev on prev.id = (p_leg->>'fromRecordId')::uuid
    left join public.attendance_records next on next.id = (p_leg->>'toRecordId')::uuid
  )
  select case
    when kind = 'between' and next_start > prev_end and (not same_location or minutes > 0)
      then tsmultirange(tsrange(prev_end, case when same_location
        then least(next_start, prev_end + make_interval(mins => minutes)) else next_start end))
    when kind = 'outbound' and minutes > 45 and next_start is not null
      then tsmultirange(tsrange(next_start - make_interval(mins => minutes), next_start - interval '45 min'))
    when kind = 'return' and minutes > 45 and prev_end is not null
      then tsmultirange(tsrange(prev_end + interval '45 min', prev_end + make_interval(mins => minutes)))
    else '{}'::tsmultirange
  end
  from times;
$$;

create or replace function private.av2_whole_cancellation_minutes(p_windows tsmultirange)
returns integer
language sql immutable strict set search_path = ''
as $$
  select coalesce(sum(floor(extract(epoch from (upper(w) - lower(w))) / 60)), 0)::integer
  from unnest(p_windows) w;
$$;

create or replace function private.av2_daily_cancellation_windows(p_emp bigint, p_date date, p_legs jsonb)
returns tsmultirange
language sql stable set search_path = ''
as $$
  with route as (
    select coalesce(range_agg(private.av2_cancellation_leg_window(p_date, l)), '{}'::tsmultirange) as windows
    from jsonb_array_elements(p_legs) l
  )
  select case when isempty(windows) then windows
    else windows - private.av2_paid_day_windows(p_emp, p_date) end
  from route;
$$;

create or replace function private.av2_manual_cancellation_window(a public.attendance_records)
returns tsrange
language sql immutable set search_path = ''
as $$
  select case when a.start_time is not null and a.end_time > a.start_time
    then tsrange(a.report_date + a.start_time, a.report_date + a.end_time) end;
$$;

create or replace function private.av2_manual_cancellation_conflict(a public.attendance_records, p_check_daily boolean)
returns boolean
language sql stable set search_path = ''
as $$
  with context as (
    select private.av2_manual_cancellation_window(a) as requested,
      private.av2_paid_day_windows(a.emp_id, a.report_date) as paid
  )
  select requested is null or paid is null
    or round(a.total_hours * 60) > private.av2_whole_cancellation_minutes(tsmultirange(requested))
    or tsmultirange(requested) && paid
    or exists (
      select 1 from public.attendance_records other
      where other.emp_id = a.emp_id and other.report_date = a.report_date and other.id <> a.id
        and other.generation_kind is null and other.activity_type = 'ביטול זמן' and other.total_hours > 0
        and requested && private.av2_manual_cancellation_window(other)
    )
    or (p_check_daily and exists (
      select 1 from public.attendance_daily_travel_reports d
      where d.emp_id = a.emp_id and d.travel_date = a.report_date
        and d.review_status in ('approved','corrected') and d.approved_cancellation_minutes > 0
        and tsmultirange(requested) && private.av2_daily_cancellation_windows(a.emp_id, a.report_date, d.legs)
    ))
  from context;
$$;

-- The manager can retain a manual report for review, but cannot approve an overlapping
-- interval. This trigger also covers bulk approval and subsequent edits to a signed row.
create or replace function private.av2_guard_manual_cancellation_review()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare a public.attendance_records;
begin
  if new.status = 'approved' then
    select * into a from public.attendance_records where id = new.record_id;
    if a.report_date >= date '2026-11-01' and a.generation_kind is null
       and a.activity_type = 'ביטול זמן' and a.total_hours > 0 then
      perform pg_advisory_xact_lock(hashtextextended('av2-daily|' || a.emp_id || '|' || a.report_date, 0));
      if private.av2_manual_cancellation_conflict(a, true) then
        raise exception 'attendance_cancellation_exceeds_unpaid_time' using errcode = '22023';
      end if;
    end if;
  end if;
  return new;
end;
$$;

create trigger av2_guard_manual_cancellation_review
before insert or update on public.attendance_manager_record_reviews
for each row execute function private.av2_guard_manual_cancellation_review();

create or replace function private.av2_approved_manual_windows(p_emp bigint, p_date date)
returns tsmultirange
language sql stable set search_path = ''
as $$
  select coalesce(range_agg(private.av2_manual_cancellation_window(a)), '{}'::tsmultirange)
  from public.attendance_records a
  join public.attendance_manager_record_reviews r on r.record_id = a.id
    and r.status = 'approved' and r.approved_record_updated_at = a.updated_at
  where a.emp_id = p_emp and a.report_date = p_date and a.generation_kind is null
    and a.activity_type = 'ביטול זמן' and a.total_hours > 0
    and not private.av2_manual_cancellation_conflict(a, false);
$$;

create or replace function private.av2_daily_cancellation_cap(p_emp bigint, p_date date, p_legs jsonb)
returns integer
language sql stable set search_path = ''
as $$
  select case when p_legs = '[]'::jsonb then 0
    else private.av2_whole_cancellation_minutes(
      private.av2_daily_cancellation_windows(p_emp, p_date, p_legs)
      - private.av2_approved_manual_windows(p_emp, p_date)) end;
$$;

create or replace function private.av2_daily_payable_mismatch(d public.attendance_daily_travel_reports)
returns boolean
language sql stable set search_path = ''
as $$
  select count(*) <> case when d.review_status in ('approved','corrected') and not d.no_travel
    and greatest(coalesce(d.approved_cancellation_minutes, 0), coalesce(d.approved_km, 0),
      coalesce(d.approved_public_transport_cost, 0)) > 0 then 1 else 0 end
    or coalesce(sum(round(g.total_hours * 60)), 0) <> case
      when d.review_status in ('approved','corrected') and not d.no_travel
      then coalesce(d.approved_cancellation_minutes, 0) else 0 end
  from public.attendance_records g
  where g.emp_id = d.emp_id and g.report_date = d.travel_date and g.generation_kind = 'daily_travel_cancellation';
$$;

revoke all on function private.av2_paid_record_windows(public.attendance_records),
  private.av2_paid_day_windows(bigint,date), private.av2_cancellation_leg_window(date,jsonb),
  private.av2_whole_cancellation_minutes(tsmultirange), private.av2_daily_cancellation_windows(bigint,date,jsonb),
  private.av2_manual_cancellation_window(public.attendance_records),
  private.av2_manual_cancellation_conflict(public.attendance_records,boolean),
  private.av2_guard_manual_cancellation_review(),
  private.av2_daily_payable_mismatch(public.attendance_daily_travel_reports),
  private.av2_approved_manual_windows(bigint,date), private.av2_daily_cancellation_cap(bigint,date,jsonb)
from public, anon, authenticated;

create or replace function private.av2_daily_travel_effective_report(p_row public.attendance_daily_travel_reports)
returns table(legs jsonb, total_km numeric, cancellation_minutes integer, public_transport_cost numeric)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_leg jsonb;
begin
  if p_row.review_status not in ('pending_review', 'rejected')
     or p_row.no_travel is true
     or p_row.legs is null or jsonb_typeof(p_row.legs) <> 'array' or jsonb_array_length(p_row.legs) = 0
     or public.av2_attendance_month_is_closed(p_row.emp_id, p_row.travel_date) then
    legs := p_row.legs;
    total_km := p_row.total_km;
    cancellation_minutes := p_row.cancellation_minutes;
    public_transport_cost := p_row.public_transport_cost;
    return next;
    return;
  end if;
  legs := private.av2_daily_travel_effective_legs(p_row.legs);
  total_km := 0; cancellation_minutes := 0; public_transport_cost := 0;
  for v_leg in select e.value from jsonb_array_elements(legs) e(value) loop
    total_km := total_km + coalesce(nullif(v_leg->>'kilometers', '')::numeric, 0);
    public_transport_cost := public_transport_cost + coalesce(nullif(v_leg->>'transportCost', '')::numeric, 0);

  end loop;
  cancellation_minutes := private.av2_daily_cancellation_cap(p_row.emp_id, p_row.travel_date, p_row.legs);
  return next;
end $function$;

CREATE OR REPLACE FUNCTION public.av2_save_daily_travel(p_date date, p_legs jsonb, p_no_travel boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_emp bigint; v_role text; v_count integer; v_expected integer;
  v_item jsonb; v_kind text; v_minutes integer; v_km numeric;
  v_gap_minutes integer; v_same_location boolean;
  v_total_km numeric:=0; v_cancellation integer:=0; v_total_fare numeric:=0; v_fare numeric; v_mode text;
  v_row public.attendance_daily_travel_reports%rowtype; v_context text;
begin
  select emp_id::bigint,lower(coalesce(role,'')) into v_emp,v_role
    from public.users where auth_user_id=auth.uid() and is_active=true limit 1;
  if v_emp is null or v_role not in ('instructor','מדריך') then
    raise exception 'attendance_travel_instructor_required' using errcode='42501';
  end if;
  if p_date is null or p_date < date '2026-11-01'
     or not public.av2_can_write_month(p_date) then
    raise exception 'attendance_month_locked' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('av2-daily|'||v_emp||'|'||p_date,0));
  v_context:=private.av2_daily_travel_context_fingerprint(v_emp,p_date);
  select count(*) into v_expected from public.attendance_records a
  where a.emp_id=v_emp and a.report_date=p_date and a.generation_kind is null
    and a.activity_type not in ('זום','ביטול זמן')
    and coalesce(a.training_mode,'physical') <> 'online'
    and coalesce(a.operation_meeting_mode,'physical') <> 'online';
  if v_expected=0 then
    raise exception 'attendance_travel_day_without_physical_activity' using errcode='22023';
  end if;
  p_no_travel := coalesce(p_no_travel,false);
  if p_no_travel then
    if v_expected>1 then
      raise exception 'attendance_between_activities_requires_report' using errcode='22023';
    end if;
    p_legs:='[]'::jsonb;
  else
    if p_legs is null or jsonb_typeof(p_legs)<>'array' then
      raise exception 'attendance_travel_legs_required' using errcode='22023';
    end if;
    v_count:=jsonb_array_length(p_legs);
    if v_count <> v_expected+1 or v_count<2 or v_count>26 then
      raise exception 'attendance_travel_legs_count_mismatch' using errcode='22023';
    end if;
    if not public.av2_daily_travel_route_matches(v_emp,p_date,p_legs) then
      raise exception 'attendance_travel_route_changed' using errcode='22023';
    end if;
    for i in 0..v_count-1 loop
      v_item := (p_legs->i) - 'paidCoverage' - 'anchorSecond' - 'eligibleMinutes';
      if jsonb_typeof(v_item) is distinct from 'object'
        or jsonb_typeof(v_item->'kind') is distinct from 'string'
        or jsonb_typeof(v_item->'minutes') is distinct from 'number'
        or jsonb_typeof(v_item->'kilometers') is distinct from 'number'
        or jsonb_typeof(v_item->'from') is distinct from 'string'
        or jsonb_typeof(v_item->'to') is distinct from 'string'
        or (v_item ? 'transportCost' and jsonb_typeof(v_item->'transportCost') is distinct from 'number')
        or (v_item ? 'mode' and jsonb_typeof(v_item->'mode') is distinct from 'string') then
        raise exception 'attendance_travel_leg_incomplete' using errcode='22023';
      end if;
      if (v_item->>'contextFingerprint') is distinct from v_context then
        raise exception 'attendance_travel_route_changed' using errcode='22023';
      end if;
      if (v_item->>'minutes')::numeric<>trunc((v_item->>'minutes')::numeric)
        or (v_item->>'minutes')::numeric not between 0 and 1440
        or (v_item->>'kilometers')::numeric not between 0 and 2000 then
        raise exception 'attendance_travel_leg_value_invalid' using errcode='22023';
      end if;
      v_kind:=v_item->>'kind';
      if v_kind='between' then
        select greatest(0,(extract(epoch from (next_a.start_time-prev_a.end_time))/60)::integer),
          private.av2_daily_travel_same_institution(prev_a.id,next_a.id)
        into v_gap_minutes,v_same_location
        from public.attendance_records prev_a
        join public.attendance_records next_a on next_a.id=(v_item->>'toRecordId')::uuid
        left join public.schools prev_school on prev_school.id=prev_a.school_id
        left join public.schools next_school on next_school.id=next_a.school_id
        where prev_a.id=(v_item->>'fromRecordId')::uuid
          and prev_a.emp_id=v_emp and next_a.emp_id=v_emp
          and prev_a.report_date=p_date and next_a.report_date=p_date;
        if v_gap_minutes is null then
          raise exception 'attendance_between_activities_missing_times' using errcode='22023';
        end if;
        v_item:=jsonb_set(v_item,'{gapMinutes}',to_jsonb(v_gap_minutes),true);
        v_item:=jsonb_set(v_item,'{sameLocation}',to_jsonb(coalesce(v_same_location,false)),true);
        if coalesce(v_same_location,false) then
          v_item:=v_item||jsonb_build_object('minutes',0,'kilometers',0,'mode','car','transportCost',0);
        else
          v_item:=jsonb_set(v_item,'{minutes}',to_jsonb(v_gap_minutes),true);
        end if;
      end if;
      p_legs := jsonb_set(p_legs, array[i::text], v_item, true);
      if (i=0 and v_kind<>'outbound')
        or (i=v_count-1 and v_kind<>'return')
        or (i>0 and i<v_count-1 and v_kind<>'between') then
        raise exception 'attendance_travel_leg_sequence_invalid' using errcode='22023';
      end if;
      if jsonb_typeof(v_item->'minutes') is distinct from 'number'
        or jsonb_typeof(v_item->'kilometers') is distinct from 'number' then
        raise exception 'attendance_travel_leg_incomplete' using errcode='22023';
      end if;
      v_minutes:=(v_item->>'minutes')::integer;
      v_km:=(v_item->>'kilometers')::numeric;
      v_mode:=coalesce(v_item->>'mode','car');
      v_fare:=coalesce((v_item->>'transportCost')::numeric,0);
      if v_mode not in ('car','public_transport') or v_fare<0 or v_fare>10000
        or (v_mode='public_transport' and v_km<>0)
        or (v_mode='public_transport' and v_kind in ('outbound','return') and v_minutes<>0)
        or (v_mode='car' and v_fare<>0) then
        raise exception 'attendance_travel_leg_transport_invalid' using errcode='22023'; end if;
      if v_minutes<0 or v_minutes>1440 or v_km<0 or v_km>2000 then
        raise exception 'attendance_travel_leg_value_invalid' using errcode='22023';
      end if;
      if nullif(btrim(coalesce(v_item->>'from','')),'') is null
        or nullif(btrim(coalesce(v_item->>'to','')),'') is null then
        raise exception 'attendance_travel_leg_location_required' using errcode='22023';
      end if;
      v_total_km:=v_total_km+v_km;
      v_total_fare:=v_total_fare+v_fare;

    end loop;
  end if;
  v_cancellation := private.av2_daily_cancellation_cap(v_emp, p_date, p_legs);
  select * into v_row from public.attendance_daily_travel_reports
    where emp_id=v_emp and travel_date=p_date for update;
  -- Allow editing a manager-reviewed report while the month remains open.
  -- Preserve the prior approval and retract the old generated payroll entry;
  -- the updated report requires a fresh independent manager review.
  if found and v_row.review_status in ('approved','corrected') then
    insert into public.attendance_daily_travel_audit(
      emp_id,travel_date,previous_status,previous_approved_km,
      previous_approved_cancellation_minutes,previous_approved_public_transport_cost,
      reason,actor)
    values(v_emp,p_date,v_row.review_status,v_row.approved_km,
      v_row.approved_cancellation_minutes,v_row.approved_public_transport_cost,
      'instructor_updated_report',auth.uid());
    perform set_config('app.av2_compensation_write','1',true);
    delete from public.attendance_records
      where emp_id=v_emp and report_date=p_date and generation_kind='daily_travel_cancellation';
  end if;
  insert into public.attendance_daily_travel_reports(
    emp_id,travel_date,legs,no_travel,total_km,cancellation_minutes,public_transport_cost,
    review_status,reported_by,reported_at,updated_at,context_fingerprint)
  values(v_emp,p_date,p_legs,coalesce(p_no_travel,false),
    case when p_no_travel then 0 else v_total_km end,
    case when p_no_travel then 0 else v_cancellation end,
    case when p_no_travel then 0 else v_total_fare end,
    'pending_review',auth.uid(),now(),now(),v_context)
  on conflict(emp_id,travel_date) do update
  set context_fingerprint=excluded.context_fingerprint,legs=excluded.legs,no_travel=excluded.no_travel,
    total_km=excluded.total_km,cancellation_minutes=excluded.cancellation_minutes,
    public_transport_cost=excluded.public_transport_cost,approved_public_transport_cost=null,
    review_status='pending_review',approved_km=null,approved_cancellation_minutes=null,
    review_by=null,review_at=null,review_note=null,
    reported_by=excluded.reported_by,reported_at=now(),updated_at=now()
  returning * into v_row;
  return jsonb_build_object(
    'travel_date',v_row.travel_date,'legs',v_row.legs,'no_travel',v_row.no_travel,
    'total_km',v_row.total_km,'public_transport_cost',v_row.public_transport_cost,'cancellation_minutes',v_row.cancellation_minutes,
    'review_status',v_row.review_status,'reported_at',v_row.reported_at);
end $function$;

CREATE OR REPLACE FUNCTION public.av2_preview_daily_travel(p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp bigint;v_home text;v_result jsonb;
begin
  select u.emp_id::bigint into v_emp from public.users u
  where u.auth_user_id=auth.uid() and u.is_active=true and u.role='instructor' limit 1;
  if v_emp is null then raise exception 'attendance_instructor_required' using errcode='42501'; end if;
  select nullif(btrim(ci.address),'') into v_home
    from public.contacts_instructors ci where ci.emp_id=v_emp limit 1;
  with day as (
    select a.id,a.start_time,a.end_time,a.school_id,
      coalesce(nullif(btrim(a.destination_address_snapshot),''),
        nullif(btrim(s.route_verified_address),''),
        nullif(btrim(a.school_name_snapshot),''),
        nullif(btrim(a.authority_name_snapshot),''),'') address,
      coalesce(nullif(btrim(a.school_name_snapshot),''),
        nullif(btrim(a.authority_name_snapshot),''),
        nullif(btrim(a.activity_name_snapshot),''),'פעילות') label,
      row_number() over(order by a.start_time,a.id) n,
      count(*) over() cnt
    from public.attendance_records a
    left join public.schools s on s.id=a.school_id
    where a.emp_id=v_emp and a.report_date=p_date and a.generation_kind is null
      and a.activity_type not in ('זום','ביטול זמן')
      and coalesce(a.training_mode::text,'physical')<>'online'
      and coalesce(a.operation_meeting_mode,'physical')<>'online'
  ), segments as (
    select 0 seq,'outbound' kind,'בית' origin_label,d.label destination_label,
      v_home origin_address,d.address destination_address,
      null::uuid from_id,d.id to_id,
      null::integer gap_minutes,false same_location
    from day d where d.n=1
    union all
    select d.n-1,'between',prior.label,d.label,
      prior.address,d.address,prior.id,d.id,
      greatest(0,(extract(epoch from (d.start_time-prior.end_time))/60)::integer) gap_minutes,
      private.av2_daily_travel_same_institution(prior.id,d.id) same_location
    from day d join day prior on prior.n=d.n-1 where d.n>1
    union all
    select d.cnt,'return',d.label,'בית',
      d.address,v_home,d.id,null::uuid,
      null::integer gap_minutes,false same_location
    from day d where d.n=d.cnt
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'contextFingerprint',private.av2_daily_travel_context_fingerprint(v_emp,p_date),
    'kind',seg.kind,'from',seg.origin_label,'to',seg.destination_label,
    'fromRecordId',seg.from_id,'toRecordId',seg.to_id,
    'minutes',case when seg.kind='between' then (case when seg.same_location then 0 else seg.gap_minutes end) else null end,

    'anchorSecond',case when seg.kind = 'outbound' then extract(epoch from next.start_time)
      when seg.kind = 'return' then extract(epoch from prev.end_time) end,
    'paidCoverage',case when seg.kind <> 'between' then coverage.windows end,
    'gapMinutes',seg.gap_minutes,'sameLocation',seg.same_location,
    'eligibleMinutes',case when seg.kind = 'between' then
      private.av2_daily_cancellation_cap(v_emp, p_date, jsonb_build_array(jsonb_build_object(
        'kind',seg.kind,'fromRecordId',seg.from_id,'toRecordId',seg.to_id,
        'sameLocation',seg.same_location,'minutes',case when seg.same_location then 0 else seg.gap_minutes end)))
      end,
    'kilometers',case when seg.kind='between' and seg.same_location then 0 else null end,
    'cachedMinutes',route.duration_minutes
  ) order by seg.seq),'[]'::jsonb)
  into v_result
  from segments seg
  left join day prev on prev.id = seg.from_id
  left join day next on next.id = seg.to_id
  cross join (
    select case when paid is null then null else coalesce((
      select jsonb_agg(jsonb_build_array(extract(epoch from lower(w) - p_date::timestamp),
        extract(epoch from upper(w) - p_date::timestamp)) order by lower(w))
      from unnest(paid + private.av2_approved_manual_windows(v_emp, p_date)) w
    ), '[]'::jsonb) end as windows
    from (select private.av2_paid_day_windows(v_emp, p_date) as paid) context
  ) coverage
  left join lateral public.scheduling_cached_travel_route(
    seg.origin_address,seg.destination_address
  ) route on seg.origin_address is not null and seg.destination_address is not null
    and seg.origin_address <> '' and seg.destination_address <> '';
  return v_result;
end $function$;

create or replace function public.av2_review_daily_travel(
  p_emp_id bigint,
  p_date date,
  p_decision text,
  p_km numeric default null::numeric,
  p_minutes integer default null::integer
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_role text;
  v_name text;
  v_manager text;
  v_row public.attendance_daily_travel_reports%rowtype;
  v_next_km numeric;
  v_next_pt numeric;
  v_next_cancel numeric;
  v_cap integer;
  v_no_travel boolean;
  v_context_changed boolean := false;
  v_physical_count integer := 0;
begin
  select lower(coalesce(role, '')), coalesce(full_name, name, username)
  into v_role, v_name
  from public.users
  where auth_user_id = auth.uid() and is_active = true
  limit 1;

  if v_role is null or v_role not in ('admin', 'operation_manager', 'manager', 'instructor_manager', 'activities_manager') then
    raise exception 'attendance_travel_review_denied' using errcode = '42501';
  end if;
  if v_role in ('manager', 'instructor_manager', 'activities_manager') then
    select direct_manager into v_manager from public.contacts_instructors where emp_id = p_emp_id limit 1;
    if nullif(trim(v_name), '') is null or nullif(trim(v_manager), '') is null
       or lower(trim(coalesce(v_name, ''))) <> lower(trim(coalesce(v_manager, ''))) then
      raise exception 'attendance_travel_review_denied' using errcode = '42501';
    end if;
  end if;

  if p_decision is null or p_decision not in ('approve', 'correct', 'reject')
     or (p_decision = 'correct' and (p_km is null or p_minutes is null))
     or (p_km is not null and (p_km < 0 or p_km > 10000))
     or (p_minutes is not null and (p_minutes < 0 or p_minutes > 1440)) then
    raise exception 'attendance_travel_review_invalid' using errcode = '22023';
  end if;
  if p_emp_id is null or p_date is null or p_date < date '2026-11-01' then
    raise exception 'attendance_travel_query_invalid' using errcode = '22023';
  end if;

  perform 1 from public.attendance_month_approvals
    where emp_id = p_emp_id and month_key = to_char(p_date, 'YYYY-MM') for update;

  perform pg_advisory_xact_lock(hashtextextended('av2-daily|' || p_emp_id || '|' || p_date, 0));

  if public.av2_attendance_month_is_closed(p_emp_id, p_date) then
    raise exception 'attendance_month_locked' using errcode = '55000';
  end if;

  select * into v_row
  from public.attendance_daily_travel_reports
  where emp_id = p_emp_id and travel_date = p_date
  for update;
  if not found or v_row.review_status <> 'pending_review' then
    raise exception 'attendance_travel_review_not_pending' using errcode = '42501';
  end if;

  v_context_changed :=
       (v_row.context_fingerprint is not null and v_row.context_fingerprint is distinct from
          private.av2_daily_travel_context_fingerprint(p_emp_id, p_date))
    or (v_row.context_fingerprint is null and exists (
          select 1 from public.attendance_records a
          where a.emp_id = p_emp_id and a.report_date = p_date
            and a.generation_kind is null and a.activity_type not in ('זום', 'ביטול זמן')
            and coalesce(a.training_mode::text, 'physical') <> 'online'
            and coalesce(a.operation_meeting_mode, 'physical') <> 'online'
            and a.updated_at > v_row.reported_at));

  if p_decision = 'approve' and v_context_changed then
    raise exception 'attendance_travel_route_changed' using errcode = '22023';
  end if;
  if p_decision in ('approve', 'correct') and not v_row.no_travel
     and not public.av2_daily_travel_route_matches(p_emp_id, p_date, v_row.legs) then
    raise exception 'attendance_travel_route_changed' using errcode = '22023';
  end if;
  if p_decision = 'correct' and v_row.no_travel then
    select count(*)::integer into v_physical_count
    from public.attendance_records a
    where a.emp_id = p_emp_id and a.report_date = p_date
      and a.generation_kind is null and a.activity_type not in ('זום', 'ביטול זמן')
      and coalesce(a.training_mode::text, 'physical') <> 'online'
      and coalesce(a.operation_meeting_mode, 'physical') <> 'online';
    if v_physical_count > 1 then
      raise exception 'attendance_travel_route_changed' using errcode = '22023';
    end if;
  end if;

  v_cap := private.av2_daily_cancellation_cap(p_emp_id, p_date, v_row.legs);
  if p_decision in ('approve', 'correct') and v_cap is null then
    raise exception 'attendance_cancellation_paid_windows_unverified' using errcode = '22023';
  end if;
  if p_decision = 'correct' and p_minutes > v_cap then
    raise exception 'attendance_cancellation_exceeds_unpaid_time' using errcode = '22023';
  end if;
  v_no_travel := v_row.no_travel and (p_decision <> 'correct'
    or (p_km = 0 and p_minutes = 0 and coalesce(v_row.public_transport_cost, 0) = 0));
  v_next_km := case p_decision when 'approve' then v_row.total_km when 'correct' then p_km else null end;
  v_next_pt := case when p_decision in ('approve', 'correct') then v_row.public_transport_cost else null end;
  v_next_cancel := case p_decision when 'approve' then v_cap when 'correct' then p_minutes else null end;

  if p_decision in ('approve', 'correct') then
    if exists (
      select 1
      from public.av2_travel_day_component_conflicts(
        p_emp_id, p_date, v_next_km, v_next_pt, v_next_cancel, v_no_travel
      ) c
      where c.status in ('conflict', 'no_travel_vs_legacy', 'legacy_only_with_daily_zero')
    ) then
      raise exception 'attendance_travel_overlap_unresolved' using errcode = '22023';
    end if;
  end if;

  update public.attendance_daily_travel_reports
  set context_fingerprint = case
        when p_decision = 'reject' then private.av2_daily_travel_context_fingerprint(p_emp_id, p_date)
        when p_decision = 'correct' and (v_row.context_fingerprint is not null or v_context_changed)
          then private.av2_daily_travel_context_fingerprint(p_emp_id, p_date)
        else context_fingerprint
      end,
      no_travel = v_no_travel,
      review_status = case p_decision
        when 'approve' then 'approved'
        when 'correct' then 'corrected'
        else 'rejected'
      end,
      approved_public_transport_cost = case when p_decision in ('approve', 'correct') then v_next_pt else null end,
      approved_km = v_next_km,
      approved_cancellation_minutes = v_next_cancel,
      review_by = auth.uid(),
      review_at = now(),
      updated_at = now()
  where id = v_row.id
  returning * into v_row;

  perform public.av2_sync_daily_travel_payable(p_emp_id, p_date);

  return jsonb_build_object(
    'review_status', v_row.review_status,
    'approved_km', v_row.approved_km,
    'approved_public_transport_cost', v_row.approved_public_transport_cost,
    'approved_cancellation_minutes', v_row.approved_cancellation_minutes
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.av2_sync_daily_travel_payable(p_emp_id bigint, p_date date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  d public.attendance_daily_travel_reports%ROWTYPE;
  v_source uuid;
  v_row uuid;
  v_km numeric := 0;
  v_pt numeric := 0;
  v_cancel integer := 0;
  v_cap integer;
BEGIN
  IF p_date < date '2026-11-01' THEN
    RAISE EXCEPTION 'attendance_daily_travel_not_active' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('av2-daily|' || p_emp_id || '|' || p_date, 0));

  SELECT * INTO d
  FROM public.attendance_daily_travel_reports
  WHERE emp_id = p_emp_id AND travel_date = p_date
  FOR UPDATE;
  IF NOT FOUND OR d.review_status NOT IN ('approved', 'corrected', 'rejected') THEN
    RAISE EXCEPTION 'attendance_daily_travel_not_reviewed' USING ERRCODE = '22023';
  END IF;

  IF d.review_status IN ('approved', 'corrected') AND NOT d.no_travel THEN
    v_km := greatest(coalesce(d.approved_km, 0), 0);
    v_pt := greatest(coalesce(d.approved_public_transport_cost, 0), 0);
    v_cancel := greatest(coalesce(d.approved_cancellation_minutes, 0), 0);
    v_cap := private.av2_daily_cancellation_cap(p_emp_id, p_date, d.legs);
    IF v_cancel > 0 AND (v_cap IS NULL OR v_cancel > v_cap) THEN
      RAISE EXCEPTION 'attendance_cancellation_exceeds_unpaid_time' USING ERRCODE = '22023';
    END IF;
  ELSE
    v_km := 0;
    v_pt := 0;
    v_cancel := 0;
  END IF;

  PERFORM set_config('app.av2_compensation_write', '1', true);

  IF d.review_status IN ('approved', 'corrected')
     AND (v_cancel > 0 OR v_km > 0 OR v_pt > 0) THEN
    SELECT id INTO v_source
    FROM public.attendance_records
    WHERE emp_id = p_emp_id AND report_date = p_date AND generation_kind IS NULL
      AND activity_type NOT IN ('זום', 'ביטול זמן')
      AND coalesce(training_mode::text, 'physical') <> 'online'
      AND coalesce(operation_meeting_mode, 'physical') <> 'online'
    ORDER BY start_time, id
    LIMIT 1
    FOR UPDATE;
    IF v_source IS NULL THEN
      RAISE EXCEPTION 'attendance_daily_travel_source_missing' USING ERRCODE = '22023';
    END IF;

    -- Match the canonical day even if a route changes its first activity.
    SELECT id INTO v_row FROM public.attendance_records
    WHERE emp_id = p_emp_id AND report_date = p_date AND generation_kind = 'daily_travel_cancellation'
    ORDER BY created_at, id LIMIT 1 FOR UPDATE;

    IF v_row IS NOT NULL THEN
      UPDATE public.attendance_records
      SET source_attendance_record_id = v_source, total_hours = round(v_cancel / 60.0, 2),
          roundtrip_km = v_km, public_transport = v_pt > 0, public_transport_cost = v_pt
      WHERE id = v_row;
    ELSE
      INSERT INTO public.attendance_records (
      emp_id, report_date, start_time, end_time, total_hours, activity_type,
      activity_name_snapshot, roundtrip_km, public_transport, public_transport_cost,
      expenses, source_attendance_record_id, generation_kind, updated_at
    ) VALUES (
      p_emp_id, p_date, NULL, NULL, round(v_cancel / 60.0, 2), 'ביטול זמן',
      'נסיעות וביטולים מאושרים', v_km, v_pt > 0, v_pt, 0,
      v_source, 'daily_travel_cancellation', now()
    )
    ON CONFLICT (source_attendance_record_id)
      WHERE generation_kind = 'daily_travel_cancellation'
    DO UPDATE SET
      report_date = EXCLUDED.report_date,
      total_hours = EXCLUDED.total_hours,
      roundtrip_km = EXCLUDED.roundtrip_km,
      public_transport = EXCLUDED.public_transport,
      public_transport_cost = EXCLUDED.public_transport_cost,
      updated_at = now()
    RETURNING id INTO v_row;
    END IF;
  ELSE
    DELETE FROM public.attendance_records
    WHERE emp_id = p_emp_id AND report_date = p_date
      AND generation_kind = 'daily_travel_cancellation';
  END IF;

  IF private.av2_daily_payable_mismatch(d) THEN
    RAISE EXCEPTION 'attendance_cancellation_payable_mismatch' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'record_id', v_row,
    'review_status', d.review_status,
    'approved_km', v_km,
    'approved_public_transport_cost', v_pt,
    'approved_cancellation_minutes', v_cancel
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.av2_invalidate_daily_travel_after_activity_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp bigint;v_date date;v_old public.attendance_daily_travel_reports%rowtype;
begin
  if tg_op='UPDATE' and old.generation_kind is null and new.generation_kind is null
    and old.emp_id is not distinct from new.emp_id
    and old.authority_id is not distinct from new.authority_id
    and old.authority_name_snapshot is not distinct from new.authority_name_snapshot
    and old.activity_name_snapshot is not distinct from new.activity_name_snapshot
    and old.report_date is not distinct from new.report_date
    and old.start_time is not distinct from new.start_time
    and old.end_time is not distinct from new.end_time
    and old.total_hours is not distinct from new.total_hours
    and old.course_dashboard_sources is not distinct from new.course_dashboard_sources
    and old.activity_type is not distinct from new.activity_type
    and old.school_id is not distinct from new.school_id
    and old.school_name_snapshot is not distinct from new.school_name_snapshot
    and old.destination_address_snapshot is not distinct from new.destination_address_snapshot
    and old.training_mode is not distinct from new.training_mode
    and old.operation_meeting_mode is not distinct from new.operation_meeting_mode
  then return new; end if;
  if tg_op='INSERT' and new.generation_kind is not null then return new; end if;
  if tg_op='DELETE' and old.generation_kind is not null then return old; end if;
  if tg_op='UPDATE' and (old.generation_kind is not null or new.generation_kind is not null)
    then return new; end if;

  if tg_op='INSERT' and new.activity_type = 'ביטול זמן' then return new; end if;
  if tg_op='DELETE' and old.activity_type = 'ביטול זמן' then return old; end if;
  for v_emp,v_date in
    select distinct x.emp,x.travel_day from (
      select case when tg_op<>'INSERT' then old.emp_id else null end emp,
             case when tg_op<>'INSERT' then old.report_date else null end travel_day
      union all
      select case when tg_op<>'DELETE' then new.emp_id else null end,
             case when tg_op<>'DELETE' then new.report_date else null end
    ) x where x.emp is not null and x.travel_day >= date '2026-11-01'
  loop
    select * into v_old from public.attendance_daily_travel_reports
      where emp_id=v_emp and travel_date=v_date
      for update;
    if found and tg_op = 'UPDATE' and old.activity_type = 'ביטול זמן'
      and new.activity_type = 'ביטול זמן' then continue; end if;
    if found then
      insert into public.attendance_daily_travel_audit(
        emp_id,travel_date,previous_status,previous_approved_km,
        previous_approved_cancellation_minutes,previous_approved_public_transport_cost,reason,actor)
      values(v_emp,v_date,v_old.review_status,v_old.approved_km,
        v_old.approved_cancellation_minutes,v_old.approved_public_transport_cost,'activity_changed',auth.uid());
      update public.attendance_daily_travel_reports
      set context_fingerprint=coalesce(context_fingerprint,'changed'),review_status='pending_review',approved_km=null,
        approved_cancellation_minutes=null,approved_public_transport_cost=null,review_by=null,review_at=null,updated_at=now()
      where id=v_old.id;
      perform set_config('app.av2_compensation_write','1',true);
      delete from public.attendance_records
      where emp_id=v_emp and report_date=v_date
        and generation_kind='daily_travel_cancellation';
    end if;
  end loop;
  return case when tg_op='DELETE' then old else new end;
end $function$;

-- Compare the signed cancellation rows with live records before accepting a signature
-- or allowing a previously signed snapshot to proceed to payroll.
create or replace function private.av2_cancellation_snapshot_matches(p_emp bigint, p_month text, p_snapshot jsonb)
returns boolean
language sql stable set search_path = ''
as $$
  with signed as (
    select r->>'recordId' as id, r->>'date' as day,
      case when jsonb_typeof(r->'workHours') = 'number' then round((r->>'workHours')::numeric * 60) end as minutes
    from jsonb_array_elements(case when jsonb_typeof(p_snapshot->'rows') = 'array'
      then p_snapshot->'rows' else '[]'::jsonb end) r
    where r->>'activityType' = 'ביטול זמן' or r->>'generationKind' = 'daily_travel_cancellation'
  ), live as (
    select id::text as id, report_date::text as day, round(total_hours * 60) as minutes
    from public.attendance_records
    where emp_id = p_emp and to_char(report_date, 'YYYY-MM') = p_month
      and activity_type = 'ביטול זמן' and (generation_kind is null or generation_kind = 'daily_travel_cancellation')
  )
  select not exists (
    select 1 from signed s left join live l using (id)
    where s.minutes is null or (s.minutes <> 0 and (s.day is distinct from l.day or s.minutes is distinct from l.minutes
      or (select count(*) from signed other where other.id = s.id) <> 1))
  ) and not exists (
    select 1 from live l where l.minutes > 0 and not exists (
      select 1 from signed s where s.id = l.id and s.day = l.day and s.minutes = l.minutes)
  );
$$;

create or replace function private.av2_check_cancellation_signature()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.month_key >= '2026-11' and new.status = 'locked' and new.manager_approved_at is not null then
    if not private.av2_cancellation_snapshot_matches(new.emp_id, new.month_key, new.manager_approved_snapshot) then
      raise exception 'attendance_cancellation_payable_mismatch' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;
create trigger av2_check_cancellation_signature
before insert or update of manager_approved_at, manager_approved_snapshot on public.attendance_month_approvals
for each row execute function private.av2_check_cancellation_signature();

revoke all on function private.av2_cancellation_snapshot_matches(bigint,text,jsonb),
  private.av2_check_cancellation_signature()
from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.av2_month_has_double_cancellation(p_emp_id bigint, p_month_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.attendance_records manual
    WHERE manual.emp_id = p_emp_id
      AND to_char(manual.report_date, 'YYYY-MM') = p_month_key
      AND manual.report_date < date '2026-11-01'
      AND manual.generation_kind IS NULL
      AND manual.activity_type = 'ביטול זמן'
      AND coalesce(manual.total_hours, 0) > 0
      AND EXISTS (
        SELECT 1
        FROM public.attendance_records generated
        WHERE generated.emp_id = manual.emp_id
          AND generated.report_date = manual.report_date
          AND coalesce(generated.total_hours, 0) > 0
          AND generated.generation_kind = 'travel_time_cancellation'
      )
  ) OR EXISTS (
    SELECT 1 FROM public.attendance_records a
    WHERE a.emp_id = p_emp_id AND to_char(a.report_date, 'YYYY-MM') = p_month_key
      AND a.report_date >= date '2026-11-01' AND a.generation_kind IS NULL
      AND a.activity_type = 'ביטול זמן' AND a.total_hours > 0
      AND private.av2_manual_cancellation_conflict(a, false)
  ) OR EXISTS (
    SELECT 1 FROM public.attendance_daily_travel_reports d
    WHERE d.emp_id = p_emp_id AND to_char(d.travel_date, 'YYYY-MM') = p_month_key
      AND d.travel_date >= date '2026-11-01'
      AND (private.av2_daily_payable_mismatch(d) OR (
        d.review_status IN ('approved', 'corrected') AND d.approved_cancellation_minutes > 0
        AND (d.no_travel OR NOT public.av2_daily_travel_route_matches(p_emp_id, d.travel_date, d.legs)
          OR d.approved_cancellation_minutes > coalesce(
            private.av2_daily_cancellation_cap(p_emp_id, d.travel_date, d.legs), -1))
      ))
  ) OR EXISTS (
    SELECT 1 FROM public.attendance_month_approvals m
    WHERE m.emp_id = p_emp_id AND m.month_key = p_month_key
      AND m.month_key >= '2026-11' AND m.status = 'locked' AND m.manager_approved_at IS NOT NULL
      AND NOT private.av2_cancellation_snapshot_matches(m.emp_id, m.month_key, m.manager_approved_snapshot)
  ) OR EXISTS (
    SELECT 1 FROM public.attendance_records g
    WHERE g.emp_id = p_emp_id AND to_char(g.report_date, 'YYYY-MM') = p_month_key
      AND g.generation_kind = 'daily_travel_cancellation' AND g.report_date >= date '2026-11-01'
      AND NOT EXISTS (SELECT 1 FROM public.attendance_daily_travel_reports d
        WHERE d.emp_id = g.emp_id AND d.travel_date = g.report_date)
  );
$function$;
