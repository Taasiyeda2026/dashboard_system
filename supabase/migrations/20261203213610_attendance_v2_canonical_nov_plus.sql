-- Systemic V2-only cutover for attendance travel & travel-time cancellation
-- from 2026-11-01 onwards (based on activity report_date / travel_date).
-- - Until 2026-10-31: Legacy attendance travel / compensation flow remains active.
-- - From 2026-11-01: V2 daily travel reports + daily_travel_cancellation are the
--   sole source of truth. Legacy fields, resolutions, and conflict blockers are
--   retired for Nov 2026+ while historical signed/locked snapshots remain untouched.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_payroll_attendance_records(
  p_employee_ids bigint[] DEFAULT NULL::bigint[],
  p_from_date date DEFAULT NULL::date,
  p_to_date date DEFAULT NULL::date
)
RETURNS TABLE(
  record_id uuid,
  employee_id text,
  employee_name text,
  employment_type text,
  team text,
  attendance_date date,
  start_time time without time zone,
  end_time time without time zone,
  work_hours numeric,
  activity_type text,
  school_name text,
  municipality text,
  program_name text,
  session_number text,
  total_expenses numeric,
  kilometers numeric,
  expenses_details text,
  notes text,
  activity_row_id text,
  activity_numeric_id bigint,
  activity_no text,
  activity_season text,
  authority_id bigint,
  school_id bigint,
  semel_mosad bigint,
  public_transport boolean,
  public_transport_cost numeric,
  attachments jsonb,
  training_mode text,
  generation_kind text
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  v_role text;
  v_own_name text;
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

  if v_role not in ('admin', 'operation_manager', 'activities_manager', 'finance', 'manager', 'instructor_manager') then
    raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
  end if;

  return query
  select
    ar.id,
    ar.emp_id::text,
    coalesce(ci.full_name, ar.emp_id::text),
    coalesce(ci.employment_type, ''),
    coalesce(ci.direct_manager, ''),
    ar.report_date,
    ar.start_time,
    ar.end_time,
    ar.total_hours,
    ar.activity_type,
    coalesce(ar.school_name_snapshot, ''),
    coalesce(ar.authority_name_snapshot, ''),
    coalesce(nullif(ar.program_name_snapshot, ''), nullif(ar.program_name, ''), nullif(ar.activity_name_snapshot, ''), ''),
    coalesce(ar.meeting_no::text, (
      select string_agg(number_text, ', ' order by number_text::numeric)
      from (
        select distinct item->>'meeting_no' as number_text
        from jsonb_array_elements(coalesce(ar.course_dashboard_sources, '[]'::jsonb)) item
        where jsonb_typeof(item->'meeting_no') = 'number'
      ) linked_meetings
    ), ''),
    coalesce(ar.expenses, 0),
    case
      when ar.generation_kind is null and ar.report_date >= date '2026-11-01'
      then 0::numeric
      else coalesce(ar.roundtrip_km, 0)
    end,
    coalesce(ar.expense_details, ''),
    coalesce(ar.notes, ''),
    coalesce(ar.activity_row_id, ''),
    ar.activity_id,
    coalesce(ar.activity_no, ''),
    coalesce(ar.activity_season, ''),
    ar.authority_id,
    ar.school_id,
    ar.semel_mosad,
    case
      when ar.generation_kind is null and ar.report_date >= date '2026-11-01'
      then false
      else coalesce(ar.public_transport, false)
    end,
    case
      when ar.generation_kind is null and ar.report_date >= date '2026-11-01'
      then 0::numeric
      else coalesce(ar.public_transport_cost, 0)
    end,
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', att.id,
          'fileName', att.file_name,
          'storagePath', att.storage_path,
          'fileType', att.file_type,
          'fileSize', att.file_size
        )
        order by att.file_name, att.id
      )
      from public.attendance_record_attachments att
      where att.record_id = ar.id
    ), '[]'::jsonb),
    ar.training_mode::text,
    ar.generation_kind::text
  from public.attendance_records ar
  left join public.contacts_instructors ci on ci.emp_id = ar.emp_id
  where (p_employee_ids is null or ar.emp_id = any (p_employee_ids))
    and (p_from_date is null or ar.report_date >= p_from_date)
    and (p_to_date is null or ar.report_date <= p_to_date)
    and (ar.report_date < date '2026-11-01' or ar.generation_kind is distinct from 'travel_time_cancellation')
    and (
      v_role in ('admin', 'operation_manager', 'finance')
      or (
        v_role in ('activities_manager', 'manager', 'instructor_manager')
        and nullif(trim(coalesce(ci.direct_manager, '')), '') is not null
        and nullif(trim(coalesce(v_own_name, '')), '') is not null
        and lower(trim(ci.direct_manager)) = lower(trim(v_own_name))
      )
    )
  order by ar.report_date, ar.start_time, ar.emp_id;

  return query
  select
    e.id, e.emp_id::text, coalesce(ci.full_name, e.emp_id::text),
    coalesce(ci.employment_type, ''), coalesce(ci.direct_manager, ''),
    e.expense_date, null::time, null::time, 0::numeric,
    'הוצאות'::text, ''::text, ''::text, 'הוצאות מדריך'::text, ''::text,
    coalesce(e.approved_amount, 0)::numeric, 0::numeric, e.details,
    ''::text, ''::text, null::bigint, ''::text, ''::text,
    null::bigint, null::bigint, null::bigint,
    false, 0::numeric,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', att.id, 'fileName', att.file_name,
        'storagePath', att.storage_path, 'fileType', att.file_type,
        'fileSize', att.file_size
      ) order by att.file_name, att.id)
      from public.attendance_expense_attachments att
      where att.expense_id = e.id
    ), '[]'::jsonb),
    null::text,
    'standalone_expense'::text
  from public.attendance_expense_reports e
  left join public.contacts_instructors ci on ci.emp_id = e.emp_id
  where e.review_status = 'approved'
    and e.expense_date >= date '2026-11-01'
    and (p_employee_ids is null or e.emp_id = any (p_employee_ids))
    and (p_from_date is null or e.expense_date >= p_from_date)
    and (p_to_date is null or e.expense_date <= p_to_date)
    and (
      v_role in ('admin', 'operation_manager', 'finance')
      or (
        v_role in ('activities_manager', 'manager', 'instructor_manager')
        and nullif(trim(coalesce(ci.direct_manager, '')), '') is not null
        and nullif(trim(coalesce(v_own_name, '')), '') is not null
        and lower(trim(ci.direct_manager)) = lower(trim(v_own_name))
      )
    )
  order by e.expense_date, e.emp_id;
end;
$function$;

REVOKE ALL ON FUNCTION public.get_payroll_attendance_records(bigint[], date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_payroll_attendance_records(bigint[], date, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_payroll_attendance_travel_compensations(
  p_employee_ids bigint[] DEFAULT NULL::bigint[],
  p_from_date date DEFAULT NULL::date,
  p_to_date date DEFAULT NULL::date
)
RETURNS TABLE(
  generated_record_id uuid,
  source_record_id uuid,
  calculation_status text,
  failure_code text,
  outbound_travel_minutes integer,
  return_travel_minutes integer,
  calculated_cancellation_minutes integer,
  final_cancellation_minutes integer,
  approved_cancellation_minutes integer,
  review_status text,
  reported_outbound_minutes integer,
  reported_return_minutes integer,
  reported_before_cancellation_minutes integer,
  reported_after_cancellation_minutes integer,
  manually_overridden boolean,
  override_by_name text,
  override_at timestamp with time zone
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  with visible as (
    select record_id
    from public.get_payroll_attendance_records(p_employee_ids, p_from_date, p_to_date)
  )
  select
    c.generated_attendance_record_id,
    c.source_attendance_record_id,
    c.calculation_status,
    c.failure_code,
    c.outbound_travel_minutes,
    c.return_travel_minutes,
    c.calculated_cancellation_minutes,
    c.final_cancellation_minutes,
    c.approved_cancellation_minutes,
    c.review_status,
    c.reported_outbound_minutes,
    c.reported_return_minutes,
    s.cancellation_before_minutes,
    s.cancellation_after_minutes,
    c.manually_overridden,
    coalesce(
      nullif(btrim(u.full_name), ''),
      nullif(btrim(u.name), ''),
      nullif(btrim(u.username), ''),
      ''
    ),
    c.override_at
  from public.attendance_travel_compensations c
  join visible v on v.record_id = c.generated_attendance_record_id
     or v.record_id = c.source_attendance_record_id
  left join public.users u on u.auth_user_id = c.override_by
  left join public.attendance_records s on s.id = c.source_attendance_record_id
  left join public.attendance_records g on g.id = c.generated_attendance_record_id
  where coalesce(s.report_date, g.report_date) < date '2026-11-01';
$function$;

REVOKE ALL ON FUNCTION public.get_payroll_attendance_travel_compensations(bigint[], date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_payroll_attendance_travel_compensations(bigint[], date, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.av2_attendance_month_travel_issues(p_emp_id bigint, p_month_key text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare result jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'source_id',s.id,
    'date',s.report_date,
    'activity',coalesce(s.activity_name_snapshot,s.activity_type),
    'reason',case
      when c.source_attendance_record_id is null then 'missing'
      when c.calculation_status<>'resolved' then c.calculation_status
      when c.final_cancellation_minutes>0
        and (g.id is null or abs(g.total_hours-(c.final_cancellation_minutes/60.0))>0.0001)
        then 'generated_row_inconsistent'
      when c.final_cancellation_minutes=0 and g.id is not null then 'generated_zero_inconsistent'
      else 'stale'
    end
  )), '[]'::jsonb)
  into result
  from public.attendance_records s
  cross join lateral public.av2_attendance_travel_context(s.id,auth.uid()) ctx
  left join public.attendance_travel_compensations c on c.source_attendance_record_id=s.id
  left join public.attendance_records g on g.id=c.generated_attendance_record_id
    and g.generation_kind='travel_time_cancellation'
  where s.emp_id=p_emp_id
    and s.generation_kind is null
    and s.report_date < date '2026-11-01'
    and to_char(s.report_date,'YYYY-MM')=p_month_key
    and coalesce((ctx->>'eligible')::boolean,false)
    and (
      c.source_attendance_record_id is null
      or c.calculation_status<>'resolved'
      or c.route_context_fingerprint is distinct from (ctx->>'fingerprint')
      or (c.final_cancellation_minutes>0
        and (g.id is null or abs(g.total_hours-(c.final_cancellation_minutes/60.0))>0.0001))
      or (c.final_cancellation_minutes=0 and g.id is not null)
    );
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.av2_travel_day_component_conflicts(
  p_emp_id bigint,
  p_date date,
  p_daily_km numeric DEFAULT NULL::numeric,
  p_daily_pt numeric DEFAULT NULL::numeric,
  p_daily_cancel numeric DEFAULT NULL::numeric,
  p_no_travel boolean DEFAULT NULL::boolean
)
RETURNS TABLE(
  component text,
  legacy_value numeric,
  daily_value numeric,
  status text,
  resolution_id uuid,
  chosen_source text,
  approved_amount numeric
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
begin
  -- Legacy-vs-V2 comparison is retired from 2026-11-01 onwards; V2 is canonical.
  return;
end;
$function$;

REVOKE ALL ON FUNCTION public.av2_travel_day_component_conflicts(bigint, date, numeric, numeric, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.av2_travel_day_component_conflicts(bigint, date, numeric, numeric, numeric, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.av2_travel_day_has_unresolved_overlap(p_emp_id bigint, p_date date)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT false;
$function$;

REVOKE ALL ON FUNCTION public.av2_travel_day_has_unresolved_overlap(bigint, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.av2_november_travel_legacy_conflict(p_emp_id bigint, p_date date)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT false;
$function$;

REVOKE ALL ON FUNCTION public.av2_november_travel_legacy_conflict(bigint, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.av2_list_travel_payroll_overlaps(
  p_employee_ids bigint[] DEFAULT NULL::bigint[],
  p_from_date date DEFAULT NULL::date,
  p_to_date date DEFAULT NULL::date
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  v_role text;
begin
  select lower(trim(coalesce(u.role, '')))
  into v_role
  from public.users u
  where u.auth_user_id = auth.uid() and u.is_active = true
  limit 1;

  if v_role is null then
    raise exception 'attendance_auth_required' using errcode = '42501';
  end if;
  if v_role not in ('admin', 'operation_manager', 'finance', 'manager', 'instructor_manager', 'activities_manager') then
    raise exception 'attendance_permission_denied' using errcode = '42501';
  end if;

  return '[]'::jsonb;
end;
$function$;

REVOKE ALL ON FUNCTION public.av2_list_travel_payroll_overlaps(bigint[], date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.av2_list_travel_payroll_overlaps(bigint[], date, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.av2_resolve_travel_payroll_component(
  p_emp_id bigint,
  p_date date,
  p_component text,
  p_chosen_source text,
  p_approved_amount numeric,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_role text;
BEGIN
  SELECT lower(trim(coalesce(u.role, '')))
  INTO v_role
  FROM public.users u
  WHERE u.auth_user_id = auth.uid() AND u.is_active = true
  LIMIT 1;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'attendance_auth_required' USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('admin', 'operation_manager', 'manager', 'instructor_manager', 'activities_manager') THEN
    RAISE EXCEPTION 'attendance_travel_review_denied' USING ERRCODE = '42501';
  END IF;

  RAISE EXCEPTION 'attendance_travel_resolution_retired' USING ERRCODE = '0A000';
END;
$function$;

REVOKE ALL ON FUNCTION public.av2_resolve_travel_payroll_component(bigint, date, text, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.av2_resolve_travel_payroll_component(bigint, date, text, text, numeric, text) TO authenticated;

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
  v_cancel numeric := 0;
BEGIN
  IF p_date < date '2026-11-01' THEN
    RAISE EXCEPTION 'attendance_daily_travel_not_active' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('av2-daily-payable|' || p_emp_id || '|' || p_date, 0));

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

    INSERT INTO public.attendance_records (
      emp_id, report_date, start_time, end_time, total_hours, activity_type,
      activity_name_snapshot, roundtrip_km, public_transport, public_transport_cost,
      expenses, source_attendance_record_id, generation_kind, updated_at
    ) VALUES (
      p_emp_id, p_date, NULL, NULL, v_cancel / 60.0, 'ביטול זמן',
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
  ELSE
    DELETE FROM public.attendance_records
    WHERE emp_id = p_emp_id AND report_date = p_date
      AND generation_kind = 'daily_travel_cancellation';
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

REVOKE ALL ON FUNCTION public.av2_sync_daily_travel_payable(bigint, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.av2_review_daily_travel(
  p_emp_id bigint,
  p_date date,
  p_decision text,
  p_km numeric DEFAULT NULL::numeric,
  p_minutes integer DEFAULT NULL::integer
)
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

  update public.attendance_daily_travel_reports
  set context_fingerprint = private.av2_daily_travel_context_fingerprint(p_emp_id, p_date),
      no_travel = v_no_travel,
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
    'approved_cancellation_minutes', v_row.approved_cancellation_minutes,
    'review_at', v_row.review_at
  );
end;
$function$;

REVOKE ALL ON FUNCTION public.av2_review_daily_travel(bigint, date, text, numeric, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.av2_review_daily_travel(bigint, date, text, numeric, integer) TO authenticated;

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
      AND manual.generation_kind IS NULL
      AND manual.activity_type = 'ביטול זמן'
      AND coalesce(manual.total_hours, 0) > 0
      AND EXISTS (
        SELECT 1
        FROM public.attendance_records generated
        WHERE generated.emp_id = manual.emp_id
          AND generated.report_date = manual.report_date
          AND coalesce(generated.total_hours, 0) > 0
          AND (
            (manual.report_date < date '2026-11-01' AND generated.generation_kind = 'travel_time_cancellation')
            OR (manual.report_date >= date '2026-11-01' AND generated.generation_kind = 'daily_travel_cancellation')
          )
      )
  );
$function$;

REVOKE ALL ON FUNCTION public.av2_month_has_double_cancellation(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.av2_month_has_double_cancellation(bigint, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.av2_assert_payroll_travel_review_ready(
  p_emp_id bigint,
  p_month_key text,
  p_manager_approved_at timestamp with time zone
)
RETURNS void
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_role text;
  v_hold boolean;
BEGIN
  SELECT lower(btrim(coalesce(u.role, ''))) INTO v_role
  FROM public.users u
  WHERE u.auth_user_id = auth.uid() AND u.is_active = true
  LIMIT 1;
  IF v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'payroll_attendance_permission_denied' USING ERRCODE = '42501';
  END IF;
  IF p_manager_approved_at IS NULL THEN
    RAISE EXCEPTION 'attendance_month_manager_signature_missing' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(payroll_hold, false) INTO v_hold
  FROM public.attendance_month_approvals
  WHERE emp_id = p_emp_id AND month_key = p_month_key;
  IF coalesce(v_hold, false) THEN
    RAISE EXCEPTION 'attendance_payroll_hold_active' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.attendance_records a
    WHERE a.emp_id = p_emp_id
      AND to_char(a.report_date, 'YYYY-MM') = p_month_key
      AND a.generation_kind IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.attendance_manager_record_reviews r
        WHERE r.record_id = a.id
          AND r.status = 'approved'
          AND r.approved_record_updated_at = a.updated_at
          AND r.approved_at <= p_manager_approved_at
      )
  ) THEN
    RAISE EXCEPTION 'attendance_records_not_fully_approved' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.attendance_travel_compensations c
    JOIN public.attendance_records a ON a.id = c.source_attendance_record_id
    WHERE a.emp_id = p_emp_id
      AND to_char(a.report_date, 'YYYY-MM') = p_month_key
      AND a.report_date < date '2026-11-01'
      AND (
        c.review_status IN ('awaiting_report', 'auto_matched', 'pending_review')
        OR (
          c.review_status IN ('approved', 'corrected', 'rejected')
          AND (c.review_at IS NULL OR c.review_at > p_manager_approved_at)
        )
      )
  ) THEN
    RAISE EXCEPTION 'attendance_travel_reviews_pending' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.attendance_records g
    WHERE g.emp_id = p_emp_id
      AND to_char(g.report_date, 'YYYY-MM') = p_month_key
      AND (
        (g.report_date < date '2026-11-01' AND g.generation_kind = 'travel_time_cancellation')
        OR (g.report_date >= date '2026-11-01' AND g.generation_kind = 'daily_travel_cancellation')
      )
      AND (g.created_at > p_manager_approved_at OR g.updated_at > p_manager_approved_at)
  ) THEN
    RAISE EXCEPTION 'attendance_payable_changed_after_manager_approval' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.attendance_records a
    LEFT JOIN public.attendance_daily_travel_reports d
      ON d.emp_id = a.emp_id AND d.travel_date = a.report_date
    WHERE a.emp_id = p_emp_id
      AND to_char(a.report_date, 'YYYY-MM') = p_month_key
      AND a.report_date >= date '2026-11-01'
      AND a.generation_kind IS NULL
      AND a.activity_type NOT IN ('זום', 'ביטול זמן')
      AND coalesce(a.training_mode, 'physical') <> 'online'
      AND coalesce(a.operation_meeting_mode, 'physical') <> 'online'
      AND (
        d.id IS NULL
        OR NOT private.attendance_daily_travel_can_signoff(d)
        OR d.review_at IS NULL
        OR d.review_at > p_manager_approved_at
        OR d.reported_at IS NULL
        OR d.reported_at > d.review_at
      )
  ) THEN
    RAISE EXCEPTION 'attendance_daily_travel_reviews_pending' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.attendance_expense_reports e
    WHERE e.emp_id = p_emp_id
      AND to_char(e.expense_date, 'YYYY-MM') = p_month_key
      AND e.review_status = 'pending_review'
  ) THEN
    RAISE EXCEPTION 'attendance_expense_reviews_pending' USING ERRCODE = '22023';
  END IF;

  IF public.av2_month_has_double_cancellation(p_emp_id, p_month_key) THEN
    RAISE EXCEPTION 'attendance_double_cancellation_same_day' USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.av2_assert_payroll_travel_review_ready(bigint, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.av2_assert_payroll_travel_review_ready(bigint, text, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.manager_finalize_attendance_month_review(
  p_employee_id text,
  p_month_key text,
  p_manager_name text,
  p_manager_pdf_sharepoint_url text DEFAULT NULL::text,
  p_manager_pdf_sharepoint_item_id text DEFAULT NULL::text,
  p_manager_pdf_file_name text DEFAULT NULL::text,
  p_manager_pdf_version integer DEFAULT NULL::integer,
  p_manager_approved_snapshot jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  v_emp_id bigint;
  v_role text;
  v_actor_name text;
  v_row public.attendance_month_approvals%rowtype;
  v_pdf_url text := nullif(trim(coalesce(p_manager_pdf_sharepoint_url, '')), '');
  v_pdf_item_id text := nullif(trim(coalesce(p_manager_pdf_sharepoint_item_id, '')), '');
  v_pdf_file_name text := nullif(trim(coalesce(p_manager_pdf_file_name, '')), '');
  v_version integer;
  v_unapproved_count integer := 0;
  v_open_travel jsonb;
begin
  if coalesce(trim(p_month_key), '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month_key' using errcode = '22023';
  end if;
  if coalesce(trim(p_employee_id), '') !~ '^[0-9]+$' then
    raise exception 'invalid_employee_id' using errcode = '22023';
  end if;
  v_emp_id := trim(p_employee_id)::bigint;

  select
    lower(trim(coalesce(u.role, ''))),
    coalesce(
      nullif(trim(coalesce(u.full_name, '')), ''),
      nullif(trim(coalesce(u.name, '')), ''),
      nullif(trim(coalesce(u.username, '')), '')
    )
  into v_role, v_actor_name
  from public.users u
  where u.auth_user_id = auth.uid()
    and u.is_active = true
  limit 1;

  if v_role is null then
    raise exception 'payroll_attendance_auth_required' using errcode = '42501';
  end if;

  if v_role not in ('admin', 'operation_manager', 'activities_manager', 'manager', 'instructor_manager') then
    raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
  end if;

  if v_role in ('activities_manager', 'manager', 'instructor_manager') then
    if not public.attendance_manager_can_review_employee(v_emp_id) then
      raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
    end if;
  end if;

  if (v_pdf_url is null) <> (v_pdf_file_name is null) then
    raise exception 'manager_pdf_fields_incomplete' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('av2-month|' || v_emp_id || '|' || trim(p_month_key), 0));

  select *
  into v_row
  from public.attendance_month_approvals
  where emp_id = v_emp_id
    and month_key = trim(p_month_key)
  limit 1
  for update;

  if not found then
    raise exception 'attendance_month_submission_required' using errcode = '22023';
  end if;

  if coalesce(nullif(trim(v_row.status), ''), 'open') <> 'submitted' then
    raise exception 'attendance_month_not_submitted_for_manager_review' using errcode = '22023';
  end if;

  select count(*)::integer
  into v_unapproved_count
  from public.attendance_records ar
  where ar.emp_id = v_emp_id
    and to_char(ar.report_date, 'YYYY-MM') = trim(p_month_key)
    and ar.generation_kind is null
    and not exists (
      select 1
      from public.attendance_manager_record_reviews review
      where review.record_id = ar.id
        and review.status = 'approved'
        and review.approved_record_updated_at = ar.updated_at
    );

  if coalesce(v_unapproved_count, 0) > 0 then
    raise exception 'attendance_records_not_fully_approved' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.attendance_records ar
    where ar.emp_id = v_emp_id
      and to_char(ar.report_date, 'YYYY-MM') = trim(p_month_key)
      and ar.report_date >= date '2026-11-01'
      and ar.generation_kind is null
      and ar.activity_type not in ('זום', 'ביטול זמן')
      and coalesce(ar.training_mode::text, 'physical') <> 'online'
      and coalesce(ar.operation_meeting_mode, 'physical') <> 'online'
      and not exists (
        select 1 from public.attendance_daily_travel_reports d
        where d.emp_id = ar.emp_id and d.travel_date = ar.report_date
          and private.attendance_daily_travel_can_signoff(d)
      )
  ) then
    raise exception 'attendance_daily_travel_reviews_pending' using errcode = '22023';
  end if;

  v_open_travel := public.av2_month_open_travel_reviews(v_emp_id, trim(p_month_key));
  if jsonb_array_length(coalesce(v_open_travel, '[]'::jsonb)) > 0 then
    raise exception 'attendance_travel_reviews_pending:%', v_open_travel
      using errcode = '22023';
  end if;

  if exists (
    select 1 from public.attendance_expense_reports er
    where er.emp_id = v_emp_id
      and to_char(er.expense_date, 'YYYY-MM') = trim(p_month_key)
      and er.review_status = 'pending_review'
  ) then
    raise exception 'attendance_expense_reviews_pending' using errcode = '22023';
  end if;

  if public.av2_month_has_double_cancellation(v_emp_id, trim(p_month_key)) then
    raise exception 'attendance_double_cancellation_same_day' using errcode = '22023';
  end if;

  if v_pdf_url is not null then
    v_version := greatest(coalesce(p_manager_pdf_version, 0), coalesce(v_row.manager_pdf_version, 0) + 1);
  else
    v_version := coalesce(v_row.manager_pdf_version, 0);
  end if;

  update public.attendance_month_approvals
  set
    status = 'locked',
    manager_approved_at = now(),
    manager_approved_by_user_id = auth.uid(),
    manager_approved_by_name = coalesce(v_actor_name, ''),
    manager_pdf_sharepoint_url = coalesce(v_pdf_url, manager_pdf_sharepoint_url),
    manager_pdf_sharepoint_item_id = coalesce(v_pdf_item_id, manager_pdf_sharepoint_item_id),
    manager_pdf_file_name = coalesce(v_pdf_file_name, manager_pdf_file_name),
    manager_pdf_version = v_version,
    manager_approved_snapshot = coalesce(p_manager_approved_snapshot, '{}'::jsonb),
    updated_at = now()
  where emp_id = v_emp_id
    and month_key = trim(p_month_key)
  returning *
  into v_row;

  return jsonb_build_object(
    'employee_id', p_employee_id,
    'month_key', trim(p_month_key),
    'status', v_row.status,
    'manager_approved_at', v_row.manager_approved_at,
    'manager_approved_by_name', v_row.manager_approved_by_name,
    'manager_pdf_sharepoint_url', v_row.manager_pdf_sharepoint_url,
    'manager_pdf_sharepoint_item_id', v_row.manager_pdf_sharepoint_item_id,
    'manager_pdf_file_name', v_row.manager_pdf_file_name,
    'manager_pdf_version', v_row.manager_pdf_version
  );
end;
$function$;

REVOKE ALL ON FUNCTION public.manager_finalize_attendance_month_review(text, text, text, text, text, text, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manager_finalize_attendance_month_review(text, text, text, text, text, text, integer, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_payroll_attendance_record(
  p_record_id uuid,
  p_fields jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
  v_expenses numeric;
  v_expected_updated_at timestamptz;
  v_next_date date;
  v_effective_date date;
  v_next_start time;
  v_next_end time;
  v_old_month text;
  v_new_month text;
  v_lock_key text;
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
    v_allowed := nullif(trim(coalesce(v_manager_name, '')), '') is not null
      and nullif(trim(coalesce(v_own_name, '')), '') is not null
      and lower(trim(v_manager_name)) = lower(trim(v_own_name));
  end if;

  if not coalesce(v_allowed, false) then
    raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
  end if;

  v_next_date := nullif(trim(coalesce(p_fields->>'attendanceDate', '')), '')::date;
  v_effective_date := coalesce(v_next_date, v_row.report_date);
  v_old_month := to_char(v_row.report_date, 'YYYY-MM');
  v_new_month := to_char(v_effective_date, 'YYYY-MM');

  for v_lock_key in
    select distinct m from unnest(array[v_old_month, v_new_month]) as m order by m
  loop
    perform pg_advisory_xact_lock(hashtextextended('av2-month|' || v_row.emp_id || '|' || v_lock_key, 0));
  end loop;

  perform 1 from public.attendance_month_approvals
  where emp_id = v_row.emp_id
    and month_key in (v_old_month, v_new_month)
  order by month_key
  for update;

  select * into v_row
  from public.attendance_records
  where id = p_record_id
  for update;
  if not found then
    raise exception 'payroll_attendance_record_not_found' using errcode = '22023';
  end if;

  if not public.attendance_manager_month_allows_mutation(v_row.emp_id, v_row.report_date) then
    raise exception 'attendance_month_not_submitted_for_manager_mutation' using errcode = '22023';
  end if;
  if v_next_date is not null
     and v_next_date is distinct from v_row.report_date
     and not public.attendance_manager_month_allows_mutation(v_row.emp_id, v_next_date)
  then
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

  v_next_start := case when p_fields ? 'startTime' then (p_fields->>'startTime')::time else v_row.start_time end;
  v_next_end := case when p_fields ? 'endTime' then (p_fields->>'endTime')::time else v_row.end_time end;
  if v_row.generation_kind is null and (v_next_start is null or v_next_end is null or v_next_end <= v_next_start) then
    raise exception 'invalid_attendance_time_range' using errcode = '22023';
  end if;
  if p_fields ? 'workHours' and coalesce((p_fields->>'workHours')::numeric, 0) < 0 then
    raise exception 'invalid_attendance_hours' using errcode = '22023';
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
  v_expenses := case
    when p_fields ? 'totalExpenses' then coalesce(nullif(trim(coalesce(p_fields->>'totalExpenses', '')), '')::numeric, 0)
    else coalesce(v_row.expenses, 0)
  end;

  if v_kilometers < 0 or v_public_transport_cost < 0 or v_expenses < 0 then
    raise exception 'invalid_attendance_numeric_value' using errcode = '22023';
  end if;

  if v_row.generation_kind is distinct from 'daily_travel_cancellation' then
    if v_public_transport then
      v_kilometers := 0;
    else
      v_public_transport_cost := 0;
    end if;
    if coalesce(v_kilometers, 0) > 0 then
      v_public_transport := false;
      v_public_transport_cost := 0;
    end if;
  end if;

  if v_row.generation_kind is null and v_effective_date >= date '2026-11-01' then
    if (p_fields ? 'kilometers' and v_kilometers > 0)
       or (p_fields ? 'publicTransport' and v_public_transport)
       or (p_fields ? 'publicTransportCost' and v_public_transport_cost > 0)
    then
      raise exception 'attendance_nov_cutover_legacy_travel_disabled' using errcode = '22023';
    end if;
  end if;

  if v_row.generation_kind is null
     and v_effective_date >= date '2026-11-01'
     and not public.av2_cutover_grandfathered(v_row.id, 'expense'::text)
  then
    if (v_row.report_date < date '2026-11-01' and v_expenses > 0)
       or (v_expenses is distinct from coalesce(v_row.expenses, 0) and v_expenses > 0)
    then
      raise exception 'attendance_nov_cutover_legacy_expense_disabled' using errcode = '22023';
    end if;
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

  if v_row.generation_kind is null and v_next_date is not null and v_row.report_date < date '2026-11-01' then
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

REVOKE ALL ON FUNCTION public.update_payroll_attendance_record(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_payroll_attendance_record(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_correct_attendance_record(
  p_record_id uuid,
  p_patch jsonb DEFAULT '{}'::jsonb,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  v_role text;
  v_actor_name text;
  v_actor_id uuid := auth.uid();
  before_row public.attendance_records%rowtype;
  after_row public.attendance_records%rowtype;
  month_row public.attendance_month_approvals%rowtype;
  patch jsonb := coalesce(p_patch, '{}'::jsonb);
begin
  select
    lower(btrim(coalesce(u.role, ''))),
    coalesce(nullif(btrim(coalesce(u.full_name, '')), ''), nullif(btrim(coalesce(u.name, '')), ''), nullif(btrim(coalesce(u.username, '')), ''))
  into v_role, v_actor_name
  from public.users u
  where u.auth_user_id = v_actor_id and u.is_active = true
  limit 1;

  if v_role is null then
    raise exception 'attendance_auth_required' using errcode = '42501';
  end if;
  if v_role not in ('admin', 'operation_manager') then
    raise exception 'attendance_permission_denied' using errcode = '42501';
  end if;

  select * into before_row
  from public.attendance_records
  where id = p_record_id
  for update;
  if not found then
    raise exception 'attendance_record_not_found' using errcode = '22023';
  end if;

  perform 1 from public.attendance_month_approvals
  where emp_id=before_row.emp_id and month_key=to_char(before_row.report_date,'YYYY-MM')
  for update nowait;
  if not public.attendance_manager_month_allows_mutation(before_row.emp_id,before_row.report_date) then
    raise exception 'attendance_month_locked' using errcode='55000';
  end if;
  if patch->>'expectedUpdatedAt' is null
     or (patch->>'expectedUpdatedAt')::timestamptz is distinct from before_row.updated_at then
    raise exception 'attendance_record_changed' using errcode='55000';
  end if;

  if before_row.generation_kind is null and before_row.report_date >= date '2026-11-01' then
    if (patch ? 'roundtrip_km' and coalesce(nullif(patch->>'roundtrip_km', '')::numeric, 0) > 0)
       or (patch ? 'public_transport' and coalesce(nullif(patch->>'public_transport', '')::boolean, false))
       or (patch ? 'public_transport_cost' and coalesce(nullif(patch->>'public_transport_cost', '')::numeric, 0) > 0)
       or (patch ? 'cancellation_before_minutes' and coalesce(nullif(patch->>'cancellation_before_minutes', '')::integer, 0) > 0)
       or (patch ? 'cancellation_after_minutes' and coalesce(nullif(patch->>'cancellation_after_minutes', '')::integer, 0) > 0)
    then
      raise exception 'attendance_nov_cutover_legacy_travel_disabled' using errcode = '22023';
    end if;
  end if;

  update public.attendance_records
  set
    start_time = case when patch ? 'start_time' then nullif(patch->>'start_time', '')::time else start_time end,
    end_time = case when patch ? 'end_time' then nullif(patch->>'end_time', '')::time else end_time end,
    total_hours = case
      when patch ? 'total_hours' then nullif(patch->>'total_hours', '')::numeric
      else total_hours
    end,
    cancellation_before_minutes = case
      when patch ? 'cancellation_before_minutes'
        then nullif(patch->>'cancellation_before_minutes', '')::integer
      else cancellation_before_minutes
    end,
    cancellation_after_minutes = case
      when patch ? 'cancellation_after_minutes'
        then nullif(patch->>'cancellation_after_minutes', '')::integer
      else cancellation_after_minutes
    end,
    roundtrip_km = case
      when patch ? 'roundtrip_km' then nullif(patch->>'roundtrip_km', '')::numeric
      else roundtrip_km
    end,
    notes = case when patch ? 'notes' then patch->>'notes' else notes end,
    updated_at = now()
  where id = p_record_id
  returning * into after_row;

  insert into public.attendance_record_correction_audit (
    record_id, emp_id, month_key, actor_user_id, actor_name, reason, before_json, after_json
  ) values (
    after_row.id,
    after_row.emp_id,
    to_char(after_row.report_date, 'YYYY-MM'),
    v_actor_id,
    v_actor_name,
    nullif(btrim(coalesce(p_reason, '')), ''),
    to_jsonb(before_row),
    to_jsonb(after_row)
  );

  select * into month_row
  from public.attendance_month_approvals
  where emp_id = after_row.emp_id
    and month_key = to_char(after_row.report_date, 'YYYY-MM')
  for update;

  if found and coalesce(month_row.status, 'open') in ('locked', 'admin_approved') then
    update public.attendance_month_approvals
    set payroll_hold = true,
        payroll_hold_reason = coalesce(
          nullif(btrim(coalesce(p_reason, '')), ''),
          'תיקון נקודתי אדמין — יש לרענן דוח לפני העברה לשכר'
        ),
        payroll_hold_at = now(),
        payroll_hold_by_user_id = v_actor_id,
        updated_at = now()
    where emp_id = after_row.emp_id
      and month_key = to_char(after_row.report_date, 'YYYY-MM');
  end if;

  return jsonb_build_object(
    'record', to_jsonb(after_row),
    'payroll_hold', true,
    'actor_name', v_actor_name
  );
end;
$function$;

REVOKE ALL ON FUNCTION public.admin_correct_attendance_record(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_correct_attendance_record(uuid, jsonb, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.av2_month_open_travel_reviews(p_emp_id bigint, p_month_key text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  v_role text;
  result jsonb;
begin
  if p_emp_id is null then
    raise exception 'invalid_employee_id' using errcode = '22023';
  end if;
  if coalesce(trim(p_month_key), '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month_key' using errcode = '22023';
  end if;

  select lower(btrim(coalesce(u.role, '')))
  into v_role
  from public.users u
  where u.auth_user_id = auth.uid()
    and u.is_active = true
  limit 1;

  if v_role is null then
    raise exception 'attendance_auth_required' using errcode = '42501';
  end if;

  if v_role in ('admin', 'operation_manager', 'finance') then
    null;
  elsif v_role in ('activities_manager', 'manager', 'instructor_manager') then
    if not public.attendance_manager_can_review_employee(p_emp_id) then
      raise exception 'attendance_permission_denied' using errcode = '42501';
    end if;
  else
    raise exception 'attendance_permission_denied' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'source_id', c.source_attendance_record_id,
    'review_status', c.review_status,
    'report_date', s.report_date
  )), '[]'::jsonb)
  into result
  from public.attendance_travel_compensations c
  join public.attendance_records s on s.id = c.source_attendance_record_id
  where c.emp_id = p_emp_id
    and to_char(s.report_date, 'YYYY-MM') = p_month_key
    and s.report_date < date '2026-11-01'
    and c.review_status in ('awaiting_report', 'auto_matched', 'pending_review');

  return result;
end;
$function$;

REVOKE ALL ON FUNCTION public.av2_month_open_travel_reviews(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.av2_month_open_travel_reviews(bigint, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.av2_sync_travel_cancellation_payable(p_source_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  s public.attendance_records%rowtype;
  c public.attendance_travel_compensations%rowtype;
  child uuid;
  approved integer;
begin
  perform set_config('app.av2_compensation_write', '1', true);

  select * into s
  from public.attendance_records
  where id = p_source_id and generation_kind is null
  for update;
  if not found then
    raise exception 'attendance_source_not_found' using errcode = '22023';
  end if;
  if s.report_date >= date '2026-11-01' then
    return jsonb_build_object('status', 'daily_travel_only');
  end if;

  select * into c
  from public.attendance_travel_compensations
  where source_attendance_record_id = p_source_id
  for update;
  if not found then
    return jsonb_build_object('status', 'missing');
  end if;

  approved := case
    when c.review_status in ('approved', 'corrected')
      then greatest(0, coalesce(c.approved_cancellation_minutes, 0))
    else 0
  end;

  if approved > 0 then
    insert into public.attendance_records(
      emp_id, report_date, start_time, end_time, total_hours, activity_type,
      activity_name_snapshot, authority_id, authority_name_snapshot, school_id,
      school_name_snapshot, roundtrip_km, public_transport, public_transport_cost,
      expenses, expense_details, notes, source_attendance_record_id, generation_kind,
      updated_at
    ) values (
      s.emp_id, s.report_date, null, null, approved / 60.0, 'ביטול זמן',
      'ביטול זמן מאושר', s.authority_id, s.authority_name_snapshot, s.school_id,
      s.school_name_snapshot, 0, false, 0, 0, null, null, s.id,
      'travel_time_cancellation', now()
    )
    on conflict (source_attendance_record_id) where generation_kind = 'travel_time_cancellation'
    do update set
      report_date = excluded.report_date,
      total_hours = excluded.total_hours,
      activity_name_snapshot = excluded.activity_name_snapshot,
      school_id = excluded.school_id,
      school_name_snapshot = excluded.school_name_snapshot,
      authority_id = excluded.authority_id,
      authority_name_snapshot = excluded.authority_name_snapshot,
      updated_at = now()
    returning id into child;
  else
    if c.generated_attendance_record_id is not null then
      delete from public.attendance_records where id = c.generated_attendance_record_id;
    end if;
    child := null;
  end if;

  update public.attendance_travel_compensations
  set final_cancellation_minutes = approved,
      generated_attendance_record_id = child,
      manually_overridden = (review_status = 'corrected'),
      updated_at = now()
  where source_attendance_record_id = p_source_id
  returning * into c;

  return to_jsonb(c);
end;
$function$;

REVOKE ALL ON FUNCTION public.av2_sync_travel_cancellation_payable(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.av2_review_attendance_travel_compensation(
  p_source_id uuid,
  p_decision text,
  p_approved_minutes integer DEFAULT NULL::integer,
  p_note text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
  v_role text;
  v_name text;
  c public.attendance_travel_compensations%rowtype;
  s public.attendance_records%rowtype;
  before_json jsonb;
  decision text := lower(btrim(coalesce(p_decision, '')));
  approved integer;
  next_status text;
  requested integer;
begin
  if decision not in ('approve', 'correct', 'reject') then
    raise exception 'attendance_travel_decision_invalid' using errcode = '22023';
  end if;

  select
    lower(btrim(coalesce(u.role, ''))),
    coalesce(
      nullif(btrim(coalesce(u.full_name, '')), ''),
      nullif(btrim(coalesce(u.name, '')), ''),
      nullif(btrim(coalesce(u.username, '')), '')
    )
  into v_role, v_name
  from public.users u
  where u.auth_user_id = auth.uid() and u.is_active = true
  limit 1;

  if v_role is null then
    raise exception 'attendance_auth_required' using errcode = '42501';
  end if;
  if v_role not in (
    'admin', 'operation_manager', 'activities_manager', 'manager', 'instructor_manager'
  ) then
    raise exception 'attendance_permission_denied' using errcode = '42501';
  end if;

  select * into s
  from public.attendance_records
  where id = p_source_id and generation_kind is null
  for update;
  if not found then
    raise exception 'attendance_source_not_found' using errcode = '22023';
  end if;
  if s.report_date >= date '2026-11-01' then
    raise exception 'attendance_daily_travel_review_required' using errcode = '22023';
  end if;

  if v_role in ('activities_manager', 'manager', 'instructor_manager')
     and not public.attendance_manager_can_review_employee(s.emp_id) then
    raise exception 'attendance_permission_denied' using errcode = '42501';
  end if;

  select * into c
  from public.attendance_travel_compensations
  where source_attendance_record_id = p_source_id
  for update;
  if not found then
    raise exception 'attendance_travel_not_applicable' using errcode = '22023';
  end if;

  before_json := public.av2_travel_compensation_snapshot(c);
  requested := case
    when c.reported_outbound_minutes is not null and c.reported_return_minutes is not null
      then public.av2_travel_cancellation_minutes(c.reported_outbound_minutes, c.reported_return_minutes)
    else null
  end;

  if decision = 'reject' then
    approved := 0;
    next_status := 'rejected';
  elsif decision = 'correct' then
    if p_approved_minutes is null or p_approved_minutes < 0 or p_approved_minutes > 360 then
      raise exception 'attendance_travel_minutes_invalid' using errcode = '22023';
    end if;
    approved := p_approved_minutes;
    next_status := 'corrected';
  else
    if requested is null then
      raise exception 'attendance_travel_report_required' using errcode = '22023';
    end if;
    if requested > 360 then
      raise exception 'attendance_travel_minutes_exceeds_limit' using errcode = '22023';
    end if;
    approved := requested;
    next_status := 'approved';
  end if;

  update public.attendance_travel_compensations
  set review_status = next_status,
      approved_cancellation_minutes = approved,
      review_by = auth.uid(),
      review_at = now(),
      review_note = nullif(btrim(coalesce(p_note, '')), ''),
      override_by = case when next_status = 'corrected' then auth.uid() else null end,
      override_at = case when next_status = 'corrected' then now() else null end,
      manually_overridden = (next_status = 'corrected'),
      updated_at = now()
  where source_attendance_record_id = p_source_id
  returning * into c;

  perform public.av2_sync_travel_cancellation_payable(p_source_id);

  select * into c
  from public.attendance_travel_compensations
  where source_attendance_record_id = p_source_id;

  perform public.av2_append_travel_compensation_event(
    p_source_id, c.emp_id, next_status, before_json,
    public.av2_travel_compensation_snapshot(c), p_note
  );

  return to_jsonb(c);
end;
$function$;

REVOKE ALL ON FUNCTION public.av2_review_attendance_travel_compensation(uuid, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.av2_review_attendance_travel_compensation(uuid, text, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.av2_submit_attendance_month(
  p_month_key text,
  p_submitted_by_name text DEFAULT NULL::text
)
RETURNS public.attendance_month_approvals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private'
AS $function$
declare
  v_emp bigint;
  saved public.attendance_month_approvals%rowtype;
begin
  if coalesce(p_month_key, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month_key';
  end if;

  select emp_id::bigint
    into v_emp
  from public.users
  where auth_user_id = auth.uid()
    and is_active = true
  limit 1;

  if v_emp is null then
    raise exception 'attendance_auth_required' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('av2-month|' || v_emp || '|' || p_month_key, 0));
  select * into saved
  from public.attendance_month_approvals
  where emp_id = v_emp
    and month_key = p_month_key
  for update;

  if saved.manager_approved_at is not null
     or saved.status = 'locked'
     or exists (
       select 1 from public.payroll_control_approvals a
       where a.employee_id = v_emp::text and a.month_key = p_month_key
     ) then
    raise exception 'attendance_month_locked' using errcode = '55000';
  end if;
  if saved.status = 'submitted' then
    return saved;
  end if;
  if coalesce(saved.status, 'open') <> 'reopened'
     and not public.av2_can_write_month((p_month_key || '-01')::date) then
    raise exception 'attendance_month_not_open_for_submission' using errcode = '55000';
  end if;

  perform 1
  from public.attendance_records
  where emp_id = v_emp
    and to_char(report_date, 'YYYY-MM') = p_month_key
  for update;

  if exists (
    select 1 from public.attendance_records ar
    where ar.emp_id = v_emp
      and to_char(ar.report_date, 'YYYY-MM') = p_month_key
      and ar.report_date >= date '2026-11-01'
      and ar.generation_kind is null
      and ar.activity_type not in ('זום', 'ביטול זמן')
      and coalesce(ar.training_mode::text, 'physical') <> 'online'
      and coalesce(ar.operation_meeting_mode, 'physical') <> 'online'
      and not exists (
        select 1 from public.attendance_daily_travel_reports d
        where d.emp_id = ar.emp_id
          and d.travel_date = ar.report_date
          and (
            d.no_travel is true
            or public.av2_daily_travel_route_matches(d.emp_id, d.travel_date, d.legs)
            or (
              d.review_status in ('corrected', 'rejected')
              and d.context_fingerprint is not distinct from private.av2_daily_travel_context_fingerprint(d.emp_id, d.travel_date)
            )
          )
      )
  ) then
    raise exception 'attendance_daily_travel_reports_missing' using errcode = '22023';
  end if;

  insert into public.attendance_month_approvals(
    emp_id,
    month_key,
    status,
    submitted_at,
    submitted_by_name,
    submitted_on_behalf,
    submitted_on_behalf_by_user_id,
    submitted_on_behalf_by_name,
    submitted_on_behalf_reason,
    submitted_on_behalf_at,
    updated_at
  )
  values(
    v_emp,
    p_month_key,
    'submitted',
    now(),
    btrim(coalesce(p_submitted_by_name, '')),
    false,
    null,
    null,
    null,
    null,
    now()
  )
  on conflict(emp_id, month_key) do update
    set status = 'submitted',
        submitted_at = now(),
        submitted_by_name = excluded.submitted_by_name,
        submitted_on_behalf = false,
        submitted_on_behalf_by_user_id = null,
        submitted_on_behalf_by_name = null,
        submitted_on_behalf_reason = null,
        submitted_on_behalf_at = null,
        updated_at = now()
    where attendance_month_approvals.status in ('open', 'reopened')
      and attendance_month_approvals.manager_approved_at is null
  returning * into saved;

  if not found then
    perform pg_advisory_xact_lock(hashtextextended('av2-month|' || v_emp || '|' || p_month_key, 0));
    select * into saved
    from public.attendance_month_approvals
    where emp_id = v_emp
      and month_key = p_month_key
      and status = 'submitted'
      and manager_approved_at is null;
    if not found then
      raise exception 'attendance_month_locked' using errcode = '55000';
    end if;
  end if;

  return saved;
end;
$function$;

REVOKE ALL ON FUNCTION public.av2_submit_attendance_month(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.av2_submit_attendance_month(text, text) TO authenticated;

COMMIT;
