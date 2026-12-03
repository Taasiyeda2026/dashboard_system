-- Consecutive activities at the same institution on the same day form one work-hours
-- sequence. The gap between them is not travel: no time cancellation, kilometers or fare.
-- Travel between different institutions is unchanged. No stored rows are rewritten:
-- the rule lives in the calculation, so open-month reports are evaluated by it on read,
-- save and review. Approved, corrected, signed and locked rows keep their stored values.
set local lock_timeout = '3s';

create or replace function private.av2_daily_travel_same_institution(p_from uuid, p_to uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce((
    select (prev_a.school_id is not null and prev_a.school_id = next_a.school_id)
      or (
        coalesce(nullif(lower(btrim(prev_a.destination_address_snapshot)),''),
          nullif(lower(btrim(prev_school.route_verified_address)),''),
          nullif(lower(btrim(prev_a.school_name_snapshot)),''),
          nullif(lower(btrim(prev_a.authority_name_snapshot)),''),
          '#') =
        coalesce(nullif(lower(btrim(next_a.destination_address_snapshot)),''),
          nullif(lower(btrim(next_school.route_verified_address)),''),
          nullif(lower(btrim(next_a.school_name_snapshot)),''),
          nullif(lower(btrim(next_a.authority_name_snapshot)),''),
          '##')
      )
    from public.attendance_records prev_a
    join public.attendance_records next_a on next_a.id = p_to
    left join public.schools prev_school on prev_school.id = prev_a.school_id
    left join public.schools next_school on next_school.id = next_a.school_id
    where prev_a.id = p_from
  ), false);
$function$;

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
        v_leg := v_leg || jsonb_build_object(
          'sameLocation', true, 'minutes', 0, 'kilometers', 0, 'mode', 'car', 'transportCost', 0);
      end if;
    end if;
    v_out := v_out || jsonb_build_array(v_leg);
  end loop;
  return v_out;
end $function$;

create or replace function private.av2_daily_travel_effective_report(p_row public.attendance_daily_travel_reports)
returns table(legs jsonb, total_km numeric, cancellation_minutes integer, public_transport_cost numeric)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_leg jsonb;
  v_kind text;
  v_minutes numeric;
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
    v_kind := v_leg->>'kind';
    v_minutes := coalesce(nullif(v_leg->>'minutes', '')::numeric, 0);
    total_km := total_km + coalesce(nullif(v_leg->>'kilometers', '')::numeric, 0);
    public_transport_cost := public_transport_cost + coalesce(nullif(v_leg->>'transportCost', '')::numeric, 0);
    cancellation_minutes := cancellation_minutes + (case
      when v_kind = 'between' then v_minutes
      else greatest(0, v_minutes - 45) end)::integer;
  end loop;
  return next;
end $function$;

revoke all on function private.av2_daily_travel_same_institution(uuid, uuid) from public, anon, authenticated;
revoke all on function private.av2_daily_travel_effective_legs(jsonb) from public, anon, authenticated;
revoke all on function private.av2_daily_travel_effective_report(public.attendance_daily_travel_reports) from public, anon, authenticated;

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
      v_item:=p_legs->i;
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
        p_legs:=jsonb_set(p_legs,array[i::text],v_item,true);
      end if;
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
      v_cancellation:=v_cancellation+
        case when v_kind='between' then v_minutes else greatest(0,v_minutes-45) end;
    end loop;
  end if;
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
    'gapMinutes',seg.gap_minutes,'sameLocation',seg.same_location,
    'kilometers',case when seg.kind='between' and seg.same_location then 0 else null end,
    'cachedMinutes',route.duration_minutes
  ) order by seg.seq),'[]'::jsonb)
  into v_result
  from segments seg
  left join lateral public.scheduling_cached_travel_route(
    seg.origin_address,seg.destination_address
  ) route on seg.origin_address is not null and seg.destination_address is not null
    and seg.origin_address <> '' and seg.destination_address <> '';
  return v_result;
end $function$;

CREATE OR REPLACE FUNCTION public.av2_get_daily_travel(p_emp_id bigint, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp bigint;v_role text;v_name text;v_manager text;
begin
  select emp_id::bigint,lower(coalesce(role,'')),coalesce(full_name,name,username)
  into v_emp,v_role,v_name
  from public.users where auth_user_id=auth.uid() and is_active=true limit 1;
  if v_role is null then raise exception 'attendance_auth_required' using errcode='42501'; end if;
  if p_emp_id is null or p_from is null or p_to is null or p_to<p_from
    or p_to>p_from+interval '62 days' then
    raise exception 'attendance_travel_query_invalid' using errcode='22023';
  end if;
  if v_emp is distinct from p_emp_id and v_role not in ('admin','operation_manager','finance') then
    select direct_manager into v_manager from public.contacts_instructors where emp_id=p_emp_id limit 1;
    if nullif(trim(v_manager),'') is null or nullif(trim(v_name),'') is null or v_role not in ('manager','instructor_manager','activities_manager')
       or lower(trim(coalesce(v_manager,''))) <> lower(trim(coalesce(v_name,''))) then
      raise exception 'attendance_travel_read_denied' using errcode='42501';
    end if;
  end if;
  return (select coalesce(jsonb_agg(
    jsonb_build_object('travel_date',d.travel_date,'legs',e.legs,'no_travel',d.no_travel,
      'total_km',e.total_km,'public_transport_cost',e.public_transport_cost,'cancellation_minutes',e.cancellation_minutes,
      'review_status',d.review_status,'reported_at',d.reported_at,
      'approved_km',d.approved_km,'approved_public_transport_cost',d.approved_public_transport_cost,
      'approved_cancellation_minutes',d.approved_cancellation_minutes)
    order by d.travel_date),'[]'::jsonb)
    from public.attendance_daily_travel_reports d
    cross join lateral private.av2_daily_travel_effective_report(d) e
    where d.emp_id=p_emp_id and d.travel_date between p_from and p_to);
end $function$;

CREATE OR REPLACE FUNCTION public.av2_list_daily_travel_for_review(p_employee_ids bigint[] DEFAULT NULL::bigint[], p_from_date date DEFAULT NULL::date, p_to_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_result jsonb;
begin
  if p_from_date is null or p_to_date is null or p_to_date < p_from_date or p_to_date > p_from_date + interval '62 days'
  then raise exception 'attendance_travel_query_invalid' using errcode = '22023'; end if;
  with visible as materialized (
    select distinct a.employee_id::bigint emp_id
    from public.get_payroll_attendance_records(p_employee_ids, p_from_date, p_to_date) a
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'emp_id', d.emp_id,
    'travel_date', d.travel_date,
    'legs', e.legs,
    'no_travel', d.no_travel,
    'total_km', e.total_km,
    'public_transport_cost', e.public_transport_cost,
    'cancellation_minutes', e.cancellation_minutes,
    'review_status', d.review_status,
    'eligible_for_signoff', private.attendance_daily_travel_can_signoff(d),
    'context_changed', (
      d.review_status = 'pending_review' and (
        (d.context_fingerprint is not null
          and d.context_fingerprint is distinct from private.av2_daily_travel_context_fingerprint(d.emp_id, d.travel_date))
        or (d.context_fingerprint is null and exists (
          select 1 from public.attendance_records a
          where a.emp_id = d.emp_id and a.report_date = d.travel_date
            and a.generation_kind is null and a.activity_type not in ('זום', 'ביטול זמן')
            and coalesce(a.training_mode::text, 'physical') <> 'online'
            and coalesce(a.operation_meeting_mode, 'physical') <> 'online'
            and a.updated_at > d.reported_at
        ))
      )
    ),
    'approved_km', d.approved_km,
    'approved_public_transport_cost', d.approved_public_transport_cost,
    'approved_cancellation_minutes', d.approved_cancellation_minutes
  ) order by d.emp_id, d.travel_date), '[]'::jsonb)
  into v_result
  from public.attendance_daily_travel_reports d
  join visible v on v.emp_id = d.emp_id
  cross join lateral private.av2_daily_travel_effective_report(d) e
  where d.travel_date between p_from_date and p_to_date;
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.av2_review_daily_travel(p_emp_id bigint, p_date date, p_decision text, p_km numeric DEFAULT NULL::numeric, p_minutes integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role text;
  v_name text;
  v_manager text;
  v_row public.attendance_daily_travel_reports%rowtype;
  v_no_travel boolean;
  v_context_changed boolean := false;
  v_physical_count integer := 0;
  v_eff record;
begin
  select lower(coalesce(role, '')),
         coalesce(nullif(trim(full_name), ''), nullif(trim(name), ''), nullif(trim(username), ''), '')
  into v_role, v_name
  from public.users
  where auth_user_id = auth.uid() and is_active = true
  limit 1;

  if v_role is null or v_role not in ('admin', 'operation_manager', 'manager', 'instructor_manager', 'activities_manager') then
    raise exception 'attendance_travel_review_denied' using errcode = '42501';
  end if;
  if v_role in ('manager', 'instructor_manager', 'activities_manager') then
    select direct_manager into v_manager
    from public.contacts_instructors
    where emp_id = p_emp_id
    limit 1;
    if nullif(trim(v_name), '') is null or nullif(trim(v_manager), '') is null
       or lower(trim(v_name)) <> lower(trim(v_manager)) then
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

  select count(*)::integer into v_physical_count
  from public.attendance_records a
  where a.emp_id = p_emp_id and a.report_date = p_date
    and a.generation_kind is null and a.activity_type not in ('זום', 'ביטול זמן')
    and coalesce(a.training_mode::text, 'physical') <> 'online'
    and coalesce(a.operation_meeting_mode, 'physical') <> 'online';

  if p_decision in ('approve', 'correct') and v_physical_count = 0 then
    raise exception 'attendance_travel_route_changed' using errcode = '22023';
  end if;

  if p_decision = 'approve' then
    if v_context_changed then
      raise exception 'attendance_travel_route_changed' using errcode = '22023';
    end if;
    if not v_row.no_travel and not public.av2_daily_travel_route_matches(p_emp_id, p_date, v_row.legs) then
      raise exception 'attendance_travel_route_changed' using errcode = '22023';
    end if;
  end if;

  v_no_travel := case
    when p_decision = 'correct' then (v_row.no_travel and coalesce(p_km, 0) = 0 and coalesce(p_minutes, 0) = 0 and coalesce(v_row.public_transport_cost, 0) = 0)
    else v_row.no_travel
  end;

  select * into v_eff from private.av2_daily_travel_effective_report(v_row);

  update public.attendance_daily_travel_reports
  set context_fingerprint = private.av2_daily_travel_context_fingerprint(p_emp_id, p_date),
      no_travel = v_no_travel,
      review_status = case p_decision
        when 'approve' then 'approved'
        when 'correct' then 'corrected'
        else 'rejected'
      end,
      approved_public_transport_cost = case when p_decision in ('approve', 'correct') then v_eff.public_transport_cost else null end,
      approved_km = case p_decision when 'approve' then v_eff.total_km when 'correct' then p_km else null end,
      approved_cancellation_minutes = case p_decision when 'approve' then v_eff.cancellation_minutes when 'correct' then p_minutes else null end,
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
    'approved_cancellation_minutes', v_row.approved_cancellation_minutes,
    'review_at', v_row.review_at
  );
end;
$function$;

revoke all on function public.av2_save_daily_travel(date,jsonb,boolean) from public, anon;
grant execute on function public.av2_save_daily_travel(date,jsonb,boolean) to authenticated;
revoke all on function public.av2_preview_daily_travel(date) from public, anon;
grant execute on function public.av2_preview_daily_travel(date) to authenticated;
revoke all on function public.av2_get_daily_travel(bigint,date,date) from public, anon;
grant execute on function public.av2_get_daily_travel(bigint,date,date) to authenticated;
revoke all on function public.av2_list_daily_travel_for_review(bigint[],date,date) from public, anon;
grant execute on function public.av2_list_daily_travel_for_review(bigint[],date,date) to authenticated;
revoke all on function public.av2_review_daily_travel(bigint,date,text,numeric,integer) from public, anon;
grant execute on function public.av2_review_daily_travel(bigint,date,text,numeric,integer) to authenticated;
