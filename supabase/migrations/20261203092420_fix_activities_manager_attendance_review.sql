set local lock_timeout = '3s';

-- 1. Legacy attendance_travel_compensations only governs dates < 2026-11-01.
--    Do not block record approval on >= 2026-11-01 rows when legacy rows remain open.
create or replace function public.set_manager_attendance_record_review(
  p_record_id uuid,
  p_approved boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_row public.attendance_records%rowtype;
  v_name text;
  v_review public.attendance_manager_record_reviews%rowtype;
begin
  if p_record_id is null then
    raise exception 'attendance_record_review_invalid_record' using errcode = '22023';
  end if;

  select * into v_row
  from public.attendance_records
  where id = p_record_id;

  if not found then
    raise exception 'payroll_attendance_record_not_found' using errcode = '22023';
  end if;

  if not public.attendance_manager_can_review_employee(v_row.emp_id) then
    raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
  end if;

  perform 1 from public.attendance_month_approvals
  where emp_id = v_row.emp_id and month_key = to_char(v_row.report_date, 'YYYY-MM') for update;
  select * into v_row from public.attendance_records ar
  where ar.id = p_record_id and ar.emp_id = v_row.emp_id and ar.report_date = v_row.report_date
  for update;
  if not found then
    raise exception 'attendance_record_changed' using errcode = '55000';
  end if;

  if not public.attendance_manager_month_allows_mutation(v_row.emp_id, v_row.report_date) then
    raise exception 'attendance_month_not_submitted_for_manager_mutation' using errcode = '22023';
  end if;

  select coalesce(
    nullif(trim(coalesce(u.full_name, '')), ''),
    nullif(trim(coalesce(u.name, '')), ''),
    nullif(trim(coalesce(u.username, '')), ''),
    ''
  )
  into v_name
  from public.users u
  where u.auth_user_id = auth.uid()
    and u.is_active = true
  limit 1;

  if not coalesce(p_approved, false) then
    delete from public.attendance_manager_record_reviews
    where record_id = p_record_id;
    return jsonb_build_object('success', true, 'recordId', p_record_id, 'approved', false);
  end if;

  if v_row.report_date < date '2026-11-01'
     and exists (
       select 1 from public.attendance_travel_compensations tc
       where tc.source_attendance_record_id = p_record_id
         and tc.review_status in ('awaiting_report', 'pending_review', 'auto_matched')
     ) then
    raise exception 'attendance_travel_review_pending_for_record' using errcode = '22023';
  end if;

  insert into public.attendance_manager_record_reviews (
    record_id,
    employee_id,
    month_key,
    status,
    approved_record_updated_at,
    approved_by_user_id,
    approved_by_name,
    approved_at,
    updated_at
  )
  values (
    v_row.id,
    v_row.emp_id,
    to_char(v_row.report_date, 'YYYY-MM'),
    'approved',
    v_row.updated_at,
    auth.uid(),
    coalesce(v_name, ''),
    now(),
    now()
  )
  on conflict (record_id) do update
  set
    employee_id = excluded.employee_id,
    month_key = excluded.month_key,
    status = 'approved',
    approved_record_updated_at = excluded.approved_record_updated_at,
    approved_by_user_id = excluded.approved_by_user_id,
    approved_by_name = excluded.approved_by_name,
    approved_at = excluded.approved_at,
    updated_at = now()
  returning * into v_review;

  return jsonb_build_object(
    'success', true,
    'approved', true,
    'recordId', v_review.record_id,
    'employeeId', v_review.employee_id,
    'monthKey', v_review.month_key,
    'approvedByName', v_review.approved_by_name,
    'approvedAt', v_review.approved_at,
    'recordUpdatedAt', v_review.approved_record_updated_at
  );
end;
$function$;

create or replace function public.set_manager_attendance_record_review(
  p_record_id uuid,
  p_approved boolean,
  p_expected_updated_at timestamp with time zone
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_row public.attendance_records%rowtype;
  v_name text;
  v_review public.attendance_manager_record_reviews%rowtype;
begin
  if p_record_id is null then
    raise exception 'attendance_record_review_invalid_record' using errcode = '22023';
  end if;

  select * into v_row
  from public.attendance_records
  where id = p_record_id;

  if not found then
    raise exception 'payroll_attendance_record_not_found' using errcode = '22023';
  end if;

  if not public.attendance_manager_can_review_employee(v_row.emp_id) then
    raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
  end if;

  perform 1 from public.attendance_month_approvals
  where emp_id = v_row.emp_id and month_key = to_char(v_row.report_date, 'YYYY-MM') for update;
  select * into v_row from public.attendance_records ar
  where ar.id = p_record_id and ar.emp_id = v_row.emp_id and ar.report_date = v_row.report_date
  for update;
  if not found then
    raise exception 'attendance_record_changed' using errcode = '55000';
  end if;

  if not public.attendance_manager_month_allows_mutation(v_row.emp_id, v_row.report_date) then
    raise exception 'attendance_month_not_submitted_for_manager_mutation' using errcode = '22023';
  end if;

  select coalesce(
    nullif(trim(coalesce(u.full_name, '')), ''),
    nullif(trim(coalesce(u.name, '')), ''),
    nullif(trim(coalesce(u.username, '')), ''),
    ''
  )
  into v_name
  from public.users u
  where u.auth_user_id = auth.uid()
    and u.is_active = true
  limit 1;

  if p_expected_updated_at is null or p_expected_updated_at is distinct from v_row.updated_at then
    raise exception 'attendance_record_changed' using errcode = '55000';
  end if;

  if not coalesce(p_approved, false) then
    delete from public.attendance_manager_record_reviews
    where record_id = p_record_id;
    return jsonb_build_object('success', true, 'recordId', p_record_id, 'approved', false);
  end if;

  if v_row.report_date < date '2026-11-01'
     and exists (
       select 1 from public.attendance_travel_compensations tc
       where tc.source_attendance_record_id = p_record_id
         and tc.review_status in ('awaiting_report', 'pending_review', 'auto_matched')
     ) then
    raise exception 'attendance_travel_review_pending_for_record' using errcode = '22023';
  end if;

  insert into public.attendance_manager_record_reviews (
    record_id,
    employee_id,
    month_key,
    status,
    approved_record_updated_at,
    approved_by_user_id,
    approved_by_name,
    approved_at,
    updated_at
  )
  values (
    v_row.id,
    v_row.emp_id,
    to_char(v_row.report_date, 'YYYY-MM'),
    'approved',
    v_row.updated_at,
    auth.uid(),
    coalesce(v_name, ''),
    now(),
    now()
  )
  on conflict (record_id) do update
  set
    employee_id = excluded.employee_id,
    month_key = excluded.month_key,
    status = 'approved',
    approved_record_updated_at = excluded.approved_record_updated_at,
    approved_by_user_id = excluded.approved_by_user_id,
    approved_by_name = excluded.approved_by_name,
    approved_at = excluded.approved_at,
    updated_at = now()
  returning * into v_review;

  return jsonb_build_object(
    'success', true,
    'approved', true,
    'recordId', v_review.record_id,
    'employeeId', v_review.employee_id,
    'monthKey', v_review.month_key,
    'approvedByName', v_review.approved_by_name,
    'approvedAt', v_review.approved_at,
    'recordUpdatedAt', v_review.approved_record_updated_at
  );
end;
$function$;

-- 2. manager_bulk_course_review already filters >= 2026-11-01; drop legacy travel compensation blocker.
create or replace function public.manager_bulk_course_review(
  p_employee_id bigint,
  p_month date,
  p_records jsonb,
  p_apply boolean
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_count integer;
  v_eligible jsonb;
  v_item jsonb;
  v_end date;
begin
  if auth.uid() is null or coalesce(public.app_current_role(), '') <> 'activities_manager'
    or not coalesce(public.attendance_manager_can_review_employee(p_employee_id), false) then
    raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
  end if;
  if p_month is null or extract(day from p_month) <> 1 or p_apply is null
    or jsonb_typeof(p_records) is distinct from 'array' then
    raise exception 'attendance_bulk_invalid_selection';
  end if;
  v_count := jsonb_array_length(p_records);
  if v_count < 1 or v_count > 100 then raise exception 'attendance_bulk_invalid_selection'; end if;

  select array_agg(distinct record_id) into v_ids
  from jsonb_to_recordset(p_records) as item(record_id uuid, updated_at timestamptz);
  if cardinality(v_ids) <> v_count or array_position(v_ids, null) is not null then
    raise exception 'attendance_bulk_invalid_selection';
  end if;
  v_end := (p_month + interval '1 month')::date;
  if p_apply then
    perform r.id from public.attendance_records r
      where r.id = any(v_ids) and r.emp_id = p_employee_id
        and r.report_date >= p_month and r.report_date < v_end
      order by r.id for update;
  end if;

  with meetings as materialized (
    select value as meeting
    from jsonb_array_elements(private.av2_get_instructor_resolved_meetings(p_employee_id, p_month, v_end - 1))
  ),
  eligible as (
    select r.id, r.updated_at
    from jsonb_to_recordset(p_records) as item(record_id uuid, updated_at timestamptz)
    join public.attendance_records r on r.id = item.record_id and r.updated_at = item.updated_at
    cross join lateral (
      select (array_agg(m.meeting))[1] as meeting
      from meetings m
      where m.meeting->>'row_id' = r.activity_row_id
        and m.meeting->>'meeting_date' = r.report_date::text
      having count(*) = 1
    ) match
    where r.emp_id = p_employee_id and r.report_date >= greatest(p_month, date '2026-11-01')
      and r.report_date < v_end
      and public.attendance_manager_month_allows_mutation(r.emp_id, r.report_date)
      and r.activity_type = 'קורס' and r.generation_kind is null and r.source_attendance_record_id is null
      and match.meeting->>'activity_type' in ('קורס', 'course')
      and r.meeting_no::text = match.meeting->>'meeting_no'
      and r.start_time = nullif(match.meeting->>'start_time', '')::time
      and r.end_time = nullif(match.meeting->>'end_time', '')::time
      and r.end_time > r.start_time
      and r.total_hours = (attendance_private.course_work(jsonb_build_array(match.meeting))->>'total_hours')::numeric
      and nullif(btrim(r.school_name_snapshot), '') = nullif(btrim(match.meeting->>'school'), '')
      and nullif(btrim(r.authority_name_snapshot), '') = nullif(btrim(match.meeting->>'authority'), '')
      and nullif(btrim(coalesce(nullif(r.program_name_snapshot, ''), r.program_name)), '') =
          nullif(btrim(coalesce(nullif(match.meeting->>'program_name', ''), match.meeting->>'activity_name')), '')
      and coalesce(r.expenses, 0) = 0 and nullif(btrim(r.expense_details), '') is null
      and coalesce(r.cancellation_before_minutes, 0) = 0 and coalesce(r.cancellation_after_minutes, 0) = 0
      and not exists (select from public.attendance_record_attachments a where a.record_id = r.id)
      and not exists (select from public.attendance_manager_record_reviews a
        where a.record_id = r.id and a.approved_record_updated_at = r.updated_at)
      and not exists (select from public.attendance_records duplicate
        where duplicate.emp_id = r.emp_id and duplicate.report_date = r.report_date and duplicate.id <> r.id
          and (duplicate.activity_row_id = r.activity_row_id or duplicate.source_attendance_record_id = r.id
            or duplicate.activity_type = 'ביטול זמן'))
      and exists (select from public.attendance_daily_travel_reports t
        where t.emp_id = r.emp_id and t.travel_date = r.report_date
          and private.attendance_daily_travel_can_signoff(t)
          and coalesce(t.cancellation_minutes, 0) = 0 and coalesce(t.approved_cancellation_minutes, 0) = 0)
  )
  select coalesce(jsonb_agg(jsonb_build_object('record_id', id, 'updated_at', updated_at) order by id), '[]')
  into v_eligible from eligible;

  if p_apply then
    if jsonb_array_length(v_eligible) <> v_count then raise exception 'attendance_bulk_selection_changed'; end if;
    for v_item in select value from jsonb_array_elements(v_eligible) loop
      perform public.set_manager_attendance_record_review(
        (v_item->>'record_id')::uuid, true, (v_item->>'updated_at')::timestamptz
      );
    end loop;
  end if;
  return v_eligible;
end;
$$;

revoke all on function public.manager_bulk_course_review(bigint,date,jsonb,boolean) from public, anon;
grant execute on function public.manager_bulk_course_review(bigint,date,jsonb,boolean) to authenticated;

-- 3. Allow managers to resolve stale-context daily travel via 'correct' when route legs still match,
--    while keeping 'approve' strict on context_fingerprint.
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

  v_no_travel := v_row.no_travel;
  v_next_km := case p_decision when 'approve' then v_row.total_km when 'correct' then p_km else null end;
  v_next_pt := case when p_decision in ('approve', 'correct') then v_row.public_transport_cost else null end;
  v_next_cancel := case p_decision when 'approve' then v_row.cancellation_minutes when 'correct' then p_minutes else null end;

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
      review_status = case p_decision
        when 'approve' then 'approved'
        when 'correct' then 'corrected'
        else 'rejected'
      end,
      approved_public_transport_cost = case when p_decision in ('approve', 'correct') then public_transport_cost else null end,
      approved_km = case p_decision when 'approve' then total_km when 'correct' then p_km else null end,
      approved_cancellation_minutes = case p_decision when 'approve' then cancellation_minutes when 'correct' then p_minutes else null end,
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

create or replace function public.av2_list_daily_travel_for_review(
  p_employee_ids bigint[] default null::bigint[],
  p_from_date date default null::date,
  p_to_date date default null::date
)
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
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
    'legs', d.legs,
    'no_travel', d.no_travel,
    'total_km', d.total_km,
    'public_transport_cost', d.public_transport_cost,
    'cancellation_minutes', d.cancellation_minutes,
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
  where d.travel_date between p_from_date and p_to_date;
  return v_result;
end;
$function$;

-- 4. Guard empty string timestamps/dates in update_payroll_attendance_record against SQLSTATE 22007.
create or replace function public.update_payroll_attendance_record(
  p_record_id uuid,
  p_fields jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_role text;
  v_own_name text;
  v_row public.attendance_records%rowtype;
  v_manager_name text;
  v_allowed boolean := false;
  v_meeting_text text;
  v_public_transport boolean;
  v_public_transport_cost numeric;
  v_kilometers numeric;
  v_expected_updated_at timestamptz;
  v_next_date date;
begin
  select
    lower(trim(coalesce(u.role, ''))),
    coalesce(nullif(trim(coalesce(u.full_name, '')), ''), nullif(trim(coalesce(u.name, '')), ''), nullif(trim(coalesce(u.username, '')), ''))
  into v_role, v_own_name
  from public.users u
  where u.auth_user_id = auth.uid()
    and u.is_active = true
  limit 1;

  if v_role is null then
    raise exception 'payroll_attendance_auth_required' using errcode = '42501';
  end if;

  select * into v_row
  from public.attendance_records
  where id = p_record_id;

  if not found then
    raise exception 'payroll_attendance_record_not_found' using errcode = '22023';
  end if;

  if v_role in ('admin', 'operation_manager') then
    v_allowed := true;
  elsif v_role in ('activities_manager', 'manager', 'instructor_manager') then
    select ci.direct_manager into v_manager_name
    from public.contacts_instructors ci
    where ci.emp_id = v_row.emp_id
    limit 1;
    v_allowed := lower(trim(coalesce(v_manager_name, ''))) = lower(trim(coalesce(v_own_name, '')));
  end if;

  if not coalesce(v_allowed, false) then
    raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
  end if;

  v_next_date := nullif(trim(coalesce(p_fields->>'attendanceDate', '')), '')::date;

  if v_role in ('activities_manager', 'manager', 'instructor_manager') then
    perform 1 from public.attendance_month_approvals
    where emp_id = v_row.emp_id and month_key in (
      to_char(v_row.report_date, 'YYYY-MM'),
      to_char(coalesce(v_next_date, v_row.report_date), 'YYYY-MM')
    )
    order by month_key for update;
    if v_next_date is not null and not public.attendance_manager_month_allows_mutation(
      v_row.emp_id, v_next_date
    ) then
      raise exception 'attendance_month_not_submitted_for_manager_mutation' using errcode = '22023';
    end if;
  end if;

  if not public.attendance_manager_month_allows_mutation(v_row.emp_id, v_row.report_date) then
    raise exception 'attendance_month_not_submitted_for_manager_mutation' using errcode = '22023';
  end if;

  v_expected_updated_at := nullif(trim(coalesce(p_fields->>'expectedUpdatedAt', '')), '')::timestamptz;
  if v_expected_updated_at is null
     or v_expected_updated_at is distinct from v_row.updated_at then
    raise exception 'attendance_record_changed' using errcode = '55000';
  end if;

  if p_fields ? 'sessionNumber' then
    v_meeting_text := trim(coalesce(p_fields->>'sessionNumber', ''));
    if v_meeting_text <> '' and v_meeting_text !~ '^[0-9]+$' then
      raise exception 'payroll_attendance_meeting_invalid' using errcode = '22023';
    end if;
  end if;

  if v_row.generation_kind = 'travel_time_cancellation' then
    perform set_config('app.av2_compensation_write', '1', true);
  end if;

  v_public_transport := case
    when p_fields ? 'publicTransport' then coalesce((p_fields->>'publicTransport')::boolean, false)
    else coalesce(v_row.public_transport, false)
  end;
  v_public_transport_cost := case
    when p_fields ? 'publicTransportCost' then coalesce(nullif(trim(coalesce(p_fields->>'publicTransportCost', '')), '')::numeric, 0)
    else coalesce(v_row.public_transport_cost, 0)
  end;
  v_kilometers := case
    when p_fields ? 'kilometers' then coalesce(nullif(trim(coalesce(p_fields->>'kilometers', '')), '')::numeric, 0)
    else coalesce(v_row.roundtrip_km, 0)
  end;

  if v_public_transport then
    v_kilometers := 0;
  else
    v_public_transport_cost := 0;
  end if;
  if coalesce(v_kilometers, 0) > 0 then
    v_public_transport := false;
    v_public_transport_cost := 0;
  end if;

  update public.attendance_records ar
  set
    report_date = coalesce(v_next_date, ar.report_date),
    start_time = case when p_fields ? 'startTime' then (p_fields->>'startTime')::time else ar.start_time end,
    end_time = case when p_fields ? 'endTime' then (p_fields->>'endTime')::time else ar.end_time end,
    total_hours = case when p_fields ? 'workHours' then (p_fields->>'workHours')::numeric else ar.total_hours end,
    activity_type = case when p_fields ? 'activityType' then coalesce(nullif(trim(p_fields->>'activityType'), ''), ar.activity_type) else ar.activity_type end,
    school_name_snapshot = case when p_fields ? 'schoolName' then trim(coalesce(p_fields->>'schoolName', '')) else ar.school_name_snapshot end,
    authority_name_snapshot = case when p_fields ? 'municipality' then trim(coalesce(p_fields->>'municipality', '')) else ar.authority_name_snapshot end,
    program_name = case when p_fields ? 'programName' then trim(coalesce(p_fields->>'programName', '')) else ar.program_name end,
    program_name_snapshot = case when p_fields ? 'programName' then trim(coalesce(p_fields->>'programName', '')) else ar.program_name_snapshot end,
    meeting_no = case when p_fields ? 'sessionNumber' then nullif(v_meeting_text, '')::integer else ar.meeting_no end,
    expenses = case when p_fields ? 'totalExpenses' then nullif(trim(coalesce(p_fields->>'totalExpenses', '')), '')::numeric else ar.expenses end,
    roundtrip_km = case
      when p_fields ? 'kilometers' or p_fields ? 'publicTransport' or p_fields ? 'publicTransportCost'
        then v_kilometers
      else ar.roundtrip_km
    end,
    public_transport = case
      when p_fields ? 'publicTransport' or p_fields ? 'publicTransportCost' or p_fields ? 'kilometers'
        then v_public_transport
      else ar.public_transport
    end,
    public_transport_cost = case
      when p_fields ? 'publicTransport' or p_fields ? 'publicTransportCost' or p_fields ? 'kilometers'
        then greatest(coalesce(v_public_transport_cost, 0), 0)
      else ar.public_transport_cost
    end,
    expense_details = case
      when p_fields ? 'totalExpenses'
        and coalesce(nullif(trim(coalesce(p_fields->>'totalExpenses', '')), '')::numeric, 0) <= 0
        then null
      when p_fields ? 'expensesDetails' then nullif(btrim(p_fields->>'expensesDetails'), '')
      else ar.expense_details
    end,
    notes = case when p_fields ? 'notes' then trim(coalesce(p_fields->>'notes', '')) else ar.notes end,
    updated_at = now()
  where ar.id = p_record_id and ar.updated_at is not distinct from v_row.updated_at
  returning * into v_row;
  if not found then
    raise exception 'attendance_record_changed' using errcode = '55000';
  end if;

  if v_row.generation_kind is null and v_next_date is not null then
    perform set_config('app.av2_compensation_write', '1', true);
    update public.attendance_records child
    set report_date = v_row.report_date,
        updated_at = now()
    where child.source_attendance_record_id = v_row.id
      and child.generation_kind = 'travel_time_cancellation';
  end if;

  if v_row.generation_kind = 'travel_time_cancellation' and p_fields ? 'workHours' then
    update public.attendance_travel_compensations c
    set final_cancellation_minutes = greatest(0, round(coalesce(v_row.total_hours, 0) * 60)::integer),
        manually_overridden = true,
        override_by = auth.uid(),
        override_at = now(),
        updated_at = now()
    where c.generated_attendance_record_id = v_row.id;
  end if;

  return jsonb_build_object(
    'success', true,
    'recordId', v_row.id,
    'employeeId', v_row.emp_id,
    'updatedAt', v_row.updated_at,
    'publicTransport', v_row.public_transport,
    'publicTransportCost', v_row.public_transport_cost,
    'kilometers', v_row.roundtrip_km
  );
end;
$function$;

-- 5. Include admin_approved alongside approved_for_payroll in get_manager_attendance_review_snapshot.
do $migration$
declare
  definition text := pg_get_functiondef('public.get_manager_attendance_review_snapshot(bigint,text)'::regprocedure);
  old_clause constant text := $old$where pa.employee_id = p_employee_id::text
    and pa.month_key = p_month_key
    and pa.status = 'approved_for_payroll';$old$;
  new_clause constant text := $new$where pa.employee_id = p_employee_id::text
    and pa.month_key = p_month_key
    and pa.status in ('admin_approved', 'approved_for_payroll');$new$;
begin
  if strpos(definition, new_clause) > 0 then return; end if;
  if strpos(definition, old_clause) = 0 then
    raise exception 'Unexpected get_manager_attendance_review_snapshot definition';
  end if;
  execute replace(definition, old_clause, new_clause);
end;
$migration$;

-- 6. Align manager_finalize_attendance_month_review authorization with attendance_manager_can_review_employee
--    so inactive instructors with historical submitted months can also be finalized by their direct manager.
do $migration$
declare
  definition text := pg_get_functiondef('public.manager_finalize_attendance_month_review(text,text,text,text,text,text,integer,jsonb)'::regprocedure);
  old_clause constant text := $old$  if v_role in ('activities_manager', 'manager', 'instructor_manager') then
    select exists (
      select 1
      from public.contacts_instructors ci
      where ci.emp_id = v_emp_id
        and lower(trim(coalesce(ci.direct_manager, ''))) = lower(trim(coalesce(v_actor_name, '')))
        and lower(trim(coalesce(ci.active::text, ''))) not in ('no', 'false', '0', 'לא')
    ) into v_is_direct_manager;

    if not coalesce(v_is_direct_manager, false) then
      raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
    end if;
  end if;$old$;
  new_clause constant text := $new$  if v_role in ('activities_manager', 'manager', 'instructor_manager') then
    if not public.attendance_manager_can_review_employee(v_emp_id) then
      raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
    end if;
  end if;$new$;
begin
  if strpos(definition, new_clause) > 0 then return; end if;
  if strpos(definition, old_clause) = 0 then
    raise exception 'Unexpected manager_finalize_attendance_month_review definition';
  end if;
  execute replace(definition, old_clause, new_clause);
end;
$migration$;

-- 7. Align attendance-attachments storage policy so managers can open historical receipts of inactive instructors.
do $migration$
begin
  if to_regclass('storage.objects') is null then return; end if;
  drop policy if exists attendance_attachments_storage_select_control on storage.objects;
  create policy attendance_attachments_storage_select_control
    on storage.objects
    for select
    to public
    using (
      bucket_id = 'attendance-attachments'
      and exists (
        select 1
        from public.users u
        where u.auth_user_id = auth.uid()
          and u.is_active = true
          and (
            lower(trim(coalesce(u.role, ''))) = any (array['admin', 'operation_manager', 'finance'])
            or (
              lower(trim(coalesce(u.role, ''))) = any (array['activities_manager', 'manager', 'instructor_manager'])
              and exists (
                select 1
                from public.contacts_instructors ci
                where ci.emp_id::text = (storage.foldername(objects.name))[1]
                  and lower(trim(coalesce(ci.direct_manager, ''))) = lower(trim(coalesce(
                    nullif(trim(coalesce(u.full_name, '')), ''),
                    nullif(trim(coalesce(u.name, '')), ''),
                    nullif(trim(coalesce(u.username, '')), '')
                  )))
              )
            )
          )
      )
    );
end;
$migration$;

-- 8. Team-scoped RPCs for activities_manager / manager / instructor_manager so post-mutation reloads
--    and standalone attendance control do not silently fail under payroll_control_approvals / users / attendance_records RLS.
create or replace function public.get_payroll_control_approvals_for_review(
  p_month_key text default null::text,
  p_employee_ids text[] default null::text[],
  p_statuses text[] default array['approved_for_payroll']::text[]
)
returns setof public.payroll_control_approvals
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_can_read_all boolean := false;
  v_statuses text[];
begin
  if auth.uid() is null then
    raise exception 'payroll_approvals_forbidden' using errcode = '42501';
  end if;

  v_role := lower(trim(coalesce(public.app_current_role(), '')));
  v_can_read_all := public.app_can_read_payroll_control_approvals()
    or v_role in ('admin', 'operation_manager', 'finance');

  if not v_can_read_all and v_role not in ('activities_manager', 'manager', 'instructor_manager') then
    raise exception 'payroll_approvals_forbidden' using errcode = '42501';
  end if;

  v_statuses := case
    when p_statuses is not null and cardinality(p_statuses) > 0 then p_statuses
    else array['approved_for_payroll']::text[]
  end;

  return query
  select pa.*
  from public.payroll_control_approvals pa
  where pa.status = any(v_statuses)
    and (nullif(trim(coalesce(p_month_key, '')), '') is null or pa.month_key = trim(p_month_key))
    and (p_employee_ids is null or cardinality(p_employee_ids) = 0 or pa.employee_id = any(p_employee_ids))
    and (
      v_can_read_all
      or (
        pa.employee_id ~ '^[0-9]+$'
        and public.attendance_manager_can_review_employee(pa.employee_id::bigint)
      )
    )
  order by pa.approved_at desc;
end;
$function$;

revoke all on function public.get_payroll_control_approvals_for_review(text, text[], text[]) from public, anon;
grant execute on function public.get_payroll_control_approvals_for_review(text, text[], text[]) to authenticated;

create or replace function public.get_attendance_review_dashboard_extras(
  p_employee_ids bigint[] default null::bigint[],
  p_from_date date default null::date,
  p_to_date date default null::date
)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_allowed_ids bigint[] := '{}'::bigint[];
  v_expenses jsonb := '[]'::jsonb;
  v_identities jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then
    raise exception 'payroll_attendance_auth_required' using errcode = '42501';
  end if;

  v_role := lower(trim(coalesce(public.app_current_role(), '')));
  if v_role not in ('admin', 'operation_manager', 'finance', 'activities_manager', 'manager', 'instructor_manager') then
    raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
  end if;

  if p_from_date is null or p_to_date is null or p_to_date < p_from_date or p_to_date > p_from_date + interval '62 days' then
    raise exception 'attendance_review_date_range_invalid' using errcode = '22023';
  end if;

  if p_employee_ids is not null and cardinality(p_employee_ids) > 0 then
    if v_role in ('admin', 'operation_manager', 'finance') then
      select coalesce(array_agg(distinct id), '{}'::bigint[])
      into v_allowed_ids
      from unnest(p_employee_ids) id
      where id is not null and id > 0;
    else
      select coalesce(array_agg(distinct id), '{}'::bigint[])
      into v_allowed_ids
      from unnest(p_employee_ids) id
      where id is not null and id > 0
        and public.attendance_manager_can_review_employee(id);
    end if;
  end if;

  if cardinality(v_allowed_ids) = 0 then
    return jsonb_build_object(
      'expenses', '[]'::jsonb,
      'attendance_identities', '[]'::jsonb,
      'expense_source_available', true
    );
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'report_id', ee.report_id,
        'employee_id', ee.employee_id,
        'expense_date', ee.expense_date,
        'amount', ee.amount,
        'description', ee.description,
        'notes', ee.notes,
        'emp_id', trim(coalesce(u.emp_id, ''))
      )
      order by ee.expense_date, ee.id
    ),
    '[]'::jsonb
  )
  into v_expenses
  from public.users u
  join public.personal_reports pr
    on pr.employee_id = u.auth_user_id
  join public.expense_entries ee
    on ee.report_id = pr.id
  where trim(coalesce(u.emp_id, '')) ~ '^[0-9]+$'
    and trim(u.emp_id)::bigint = any(v_allowed_ids)
    and ee.expense_date between p_from_date and p_to_date;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'school_id', ar.school_id,
        'authority_id', ar.authority_id,
        'semel_mosad', ar.semel_mosad,
        'school_name_snapshot', ar.school_name_snapshot,
        'authority_name_snapshot', ar.authority_name_snapshot,
        'destination_address_snapshot', ar.destination_address_snapshot
      )
    ),
    '[]'::jsonb
  )
  into v_identities
  from public.attendance_records ar
  where ar.emp_id = any(v_allowed_ids)
    and ar.report_date between p_from_date and p_to_date;

  return jsonb_build_object(
    'expenses', v_expenses,
    'attendance_identities', v_identities,
    'expense_source_available', true
  );
end;
$function$;

revoke all on function public.get_attendance_review_dashboard_extras(bigint[], date, date) from public, anon;
grant execute on function public.get_attendance_review_dashboard_extras(bigint[], date, date) to authenticated;
