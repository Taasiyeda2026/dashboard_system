-- Month-end travel days follow the approved attendance reporting window.
-- Manager review loads share one payroll-record read. No report, approval, rate, or payroll row is rewritten.


CREATE OR REPLACE FUNCTION public.av2_latest_report_date(p_today date DEFAULT NULL::date)
 RETURNS date
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select case
    when extract(day from d.today) >= extract(day from (date_trunc('month', d.today) + interval '1 month - 1 day')) - 4
      then (date_trunc('month', d.today) + interval '1 month - 1 day')::date
    else d.today
  end
  from (select coalesce(p_today, (now() at time zone 'Asia/Jerusalem')::date) as today) d;
$function$;

CREATE OR REPLACE FUNCTION public.av2_list_instructor_travel_days(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_emp bigint; v_result jsonb; v_from date; v_to date; v_latest date;
begin
  select u.emp_id::bigint into v_emp from public.users u
  where u.auth_user_id=auth.uid() and u.is_active=true and u.role='instructor'
  limit 1;
  if v_emp is null then
    raise exception 'attendance_travel_instructor_required' using errcode='42501';
  end if;
  v_latest := public.av2_latest_report_date();
  v_to:=least(coalesce(p_to, v_latest), v_latest);
  v_from:=greatest(coalesce(p_from,v_to - interval '62 days')::date,date '2026-11-01');
  if v_to < v_from or v_to > v_from+interval '125 days' then
    raise exception 'attendance_travel_day_range_invalid' using errcode='22023';
  end if;
  with assigned as (
    select distinct chosen.travel_date, a.activity_name as label
    from public.activities a
    cross join lateral (values
        (a.date_1),(a.date_2),(a.date_3),(a.date_4),(a.date_5),(a.date_6),(a.date_7),
        (a.date_8),(a.date_9),(a.date_10),(a.date_11),(a.date_12),(a.date_13),(a.date_14),
        (a.date_15),(a.date_16),(a.date_17),(a.date_18),(a.date_19),(a.date_20),(a.date_21),
        (a.date_22),(a.date_23),(a.date_24),(a.date_25),(a.date_26),(a.date_27),(a.date_28),
        (a.date_29),(a.date_30),(a.date_31),(a.date_32),(a.date_33),(a.date_34),(a.date_35)
    ) chosen(travel_date)
    left join public.course_meeting_instructor_history h
      on h.activity_id=a.row_id and h.meeting_date=chosen.travel_date
    where (btrim(coalesce(a.emp_id_2,''))=v_emp::text
      or coalesce(h.emp_id,a.emp_id::text)=v_emp::text)
      and chosen.travel_date between v_from and v_to
      and coalesce(a.activity_type,'') not in ('זום','ביטול זמן')
      and not exists (
        select 1 from public.course_meeting_cancellations cmc
        where cmc.activity_id=a.row_id and cmc.meeting_date=chosen.travel_date
      )
    union all
    select tr.training_date, coalesce(nullif(tr.course_name,''),'הכשרה')
    from public.instructor_training_schedule tr
    where tr.emp_id=v_emp and tr.training_date between v_from and v_to
      and coalesce(tr.is_online,false)=false
  ), recorded as (
    select ar.report_date travel_date,
      count(*)::integer physical_count,
      string_agg(distinct coalesce(nullif(ar.school_name_snapshot,''),nullif(ar.activity_name_snapshot,''),'פעילות'),', ') labels
    from public.attendance_records ar
    where ar.emp_id=v_emp and ar.report_date between v_from and v_to
      and ar.generation_kind is null
      and ar.activity_type not in ('זום','ביטול זמן')
      and coalesce(ar.training_mode::text,'physical')<>'online'
      and coalesce(ar.operation_meeting_mode,'physical')<>'online'
    group by ar.report_date
  ), days as (
    select travel_date from assigned
    union
    select travel_date from recorded
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'date', d.travel_date,
    'activity_count',coalesce(r.physical_count,0),
    'activities',coalesce(r.labels,(
      select string_agg(distinct nullif(btrim(a.label),''),', ') from assigned a
      where a.travel_date=d.travel_date
    ),'פעילות משויכת'),
    'ready',coalesce(r.physical_count,0)>0,
    'review_status',coalesce(t.review_status,'missing'),
    'no_travel',coalesce(t.no_travel,false)
  ) order by d.travel_date desc),'[]'::jsonb) into v_result
  from days d
  left join recorded r on r.travel_date=d.travel_date
  left join public.attendance_daily_travel_reports t
    on t.emp_id=v_emp and t.travel_date=d.travel_date;
  return coalesce(v_result,'[]'::jsonb);
end
$function$;

CREATE OR REPLACE FUNCTION public.attendance_review_travel_compensations_for_records(p_record_ids uuid[])
 RETURNS TABLE(generated_record_id uuid, source_record_id uuid, calculation_status text, failure_code text, outbound_travel_minutes integer, return_travel_minutes integer, calculated_cancellation_minutes integer, final_cancellation_minutes integer, approved_cancellation_minutes integer, review_status text, reported_outbound_minutes integer, reported_return_minutes integer, reported_before_cancellation_minutes integer, reported_after_cancellation_minutes integer, manually_overridden boolean, override_by_name text, override_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with visible as (
    select distinct record_id
    from unnest(coalesce(p_record_ids, '{}'::uuid[])) as record_id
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

CREATE OR REPLACE FUNCTION public.get_payroll_attendance_travel_compensations(p_employee_ids bigint[] DEFAULT NULL::bigint[], p_from_date date DEFAULT NULL::date, p_to_date date DEFAULT NULL::date)
 RETURNS TABLE(generated_record_id uuid, source_record_id uuid, calculation_status text, failure_code text, outbound_travel_minutes integer, return_travel_minutes integer, calculated_cancellation_minutes integer, final_cancellation_minutes integer, approved_cancellation_minutes integer, review_status text, reported_outbound_minutes integer, reported_return_minutes integer, reported_before_cancellation_minutes integer, reported_after_cancellation_minutes integer, manually_overridden boolean, override_by_name text, override_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select *
  from public.attendance_review_travel_compensations_for_records(coalesce((
    select array_agg(r.record_id)
    from public.get_payroll_attendance_records(p_employee_ids, p_from_date, p_to_date) r
  ), '{}'::uuid[]));
$function$;

CREATE OR REPLACE FUNCTION public.attendance_review_location_contexts_for_records(p_record_ids uuid[])
 RETURNS TABLE(record_id uuid, origin_address text, destination_address text, destination_entity_key text, destination_type text, is_remote boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  with visible as (
    select distinct record_id
    from unnest(coalesce(p_record_ids, '{}'::uuid[])) as record_id
  ),
  base as (
    select
      ar.id,
      nullif(btrim(ci.address), '') as origin_address,
      ar.school_id,
      ar.activity_type,
      ar.training_mode,
      ar.operation_meeting_mode,
      ar.activity_name_snapshot,
      ar.program_name,
      ar.school_name_snapshot,
      coalesce(nullif(btrim(ar.destination_address_snapshot), ''),
        case when ar.activity_type='הכשרה' and ar.training_mode='physical'
          and ar.training_schedule_id is null and ar.school_id is null
          then nullif(btrim(ar.authority_name_snapshot), '') end) as snapshot_address,
      attendance_private.school_travel_address(sc.id) as school_address,
      c.destination_entity_key
    from public.attendance_records ar
    join visible v on v.record_id = ar.id
    left join public.contacts_instructors ci on ci.emp_id = ar.emp_id
    left join public.schools sc on sc.id = ar.school_id
    left join public.attendance_travel_compensations c
      on c.source_attendance_record_id = ar.id
  )
  select
    b.id,
    b.origin_address,
    coalesce(b.snapshot_address, b.school_address) as destination_address,
    coalesce(
      nullif(btrim(b.destination_entity_key), ''),
      case
        when b.school_id is not null then 'school_id:' || b.school_id::text
        when coalesce(b.snapshot_address, '') <> '' then
          case
            when regexp_replace(lower(btrim(coalesce(b.activity_type,''))), '\s+', '', 'g') = 'הכשרה'
             and regexp_replace(lower(btrim(coalesce(b.activity_name_snapshot,''))), '\s+', '', 'g') = 'הכשרתבסיס'
              then 'training:base_training'
            when regexp_replace(lower(btrim(coalesce(b.activity_type,''))), '\s+', '', 'g') = 'תפעול'
              then 'operation:' || lower(btrim(coalesce(b.activity_name_snapshot,b.program_name,'תפעול')))
            when regexp_replace(lower(btrim(coalesce(b.activity_type,''))), '\s+', '', 'g') = 'הכשרה'
              then 'location:training:' ||
                   lower(regexp_replace(btrim(coalesce(b.activity_name_snapshot,b.program_name,b.school_name_snapshot,'הכשרה')), '\s+', ' ', 'g')) ||
                   ':' || lower(regexp_replace(b.snapshot_address, '\s+', ' ', 'g'))
            else
              'location:external:' ||
              lower(regexp_replace(btrim(coalesce(b.activity_name_snapshot,b.program_name,b.school_name_snapshot,'יעד חיצוני')), '\s+', ' ', 'g')) ||
              ':' || lower(regexp_replace(b.snapshot_address, '\s+', ' ', 'g'))
          end
        else null
      end
    ) as destination_entity_key,
    case
      when ((b.activity_type = 'הכשרה' and b.training_mode = 'online')
        or (b.activity_type = 'תפעול' and b.operation_meeting_mode = 'online')
        or lower(concat_ws(' ',coalesce(b.activity_type,''),coalesce(b.activity_name_snapshot,''),coalesce(b.program_name,''))) ~ '(zoom|זום)')
        then 'remote'
      when b.school_id is not null then 'school'
      when coalesce(b.snapshot_address,'') <> '' then 'location'
      else 'unknown'
    end as destination_type,
    ((b.activity_type = 'הכשרה' and b.training_mode = 'online')
        or (b.activity_type = 'תפעול' and b.operation_meeting_mode = 'online')
        or lower(concat_ws(' ',coalesce(b.activity_type,''),coalesce(b.activity_name_snapshot,''),coalesce(b.program_name,''))) ~ '(zoom|זום)') as is_remote
  from base b
$function$;

CREATE OR REPLACE FUNCTION public.get_payroll_attendance_location_contexts(p_employee_ids bigint[] DEFAULT NULL::bigint[], p_from_date date DEFAULT NULL::date, p_to_date date DEFAULT NULL::date)
 RETURNS TABLE(record_id uuid, origin_address text, destination_address text, destination_entity_key text, destination_type text, is_remote boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
  select *
  from public.attendance_review_location_contexts_for_records(coalesce((
    select array_agg(r.record_id)
    from public.get_payroll_attendance_records(p_employee_ids, p_from_date, p_to_date) r
  ), '{}'::uuid[]));
$function$;

CREATE OR REPLACE FUNCTION public.get_manager_attendance_review_snapshot(p_employee_id bigint, p_month_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_role text;
  v_own_name text;
  v_manager_name text;
  v_employee_active text;
  v_from date;
  v_to date;

  v_records jsonb := '[]'::jsonb;
  v_record_ids uuid[] := '{}'::uuid[];
  v_travel jsonb := '[]'::jsonb;
  v_locations jsonb := '[]'::jsonb;
  v_activities jsonb := '[]'::jsonb;
  v_contacts jsonb := '[]'::jsonb;
  v_travel_cache jsonb := '[]'::jsonb;
  v_expenses jsonb := '[]'::jsonb;
  v_approvals jsonb := '[]'::jsonb;
  v_workflow jsonb := '[]'::jsonb;
  v_schools jsonb := '[]'::jsonb;
  v_authorities jsonb := '[]'::jsonb;
  v_proposal_group_aliases jsonb := '[]'::jsonb;
  v_training_schedule jsonb := '[]'::jsonb;

  v_activity_school_ids bigint[] := '{}'::bigint[];
  v_activity_authority_ids bigint[] := '{}'::bigint[];
  v_attendance_school_ids bigint[] := '{}'::bigint[];
  v_attendance_authority_ids bigint[] := '{}'::bigint[];
  v_school_ids bigint[] := '{}'::bigint[];
  v_authority_ids bigint[] := '{}'::bigint[];
begin
  if p_employee_id is null or p_employee_id <= 0 then
    raise exception 'invalid_employee_id' using errcode = '22023';
  end if;

  if p_month_key is null or p_month_key !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month_key' using errcode = '22023';
  end if;

  v_from := (p_month_key || '-01')::date;
  v_to := (v_from + interval '1 month - 1 day')::date;

  select
    lower(trim(coalesce(u.role, ''))),
    coalesce(
      nullif(trim(coalesce(u.full_name, '')), ''),
      nullif(trim(coalesce(u.name, '')), ''),
      nullif(trim(coalesce(u.username, '')), '')
    )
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

  select
    coalesce(ci.direct_manager, ''),
    coalesce(ci.active, '')
  into v_manager_name, v_employee_active
  from public.contacts_instructors ci
  where ci.emp_id = p_employee_id
  limit 1;

  if not found then
    raise exception 'attendance_employee_not_found' using errcode = '22023';
  end if;

  if v_role in ('activities_manager', 'manager', 'instructor_manager') then
    if nullif(trim(coalesce(v_manager_name, '')), '') is null or nullif(trim(coalesce(v_own_name, '')), '') is null or lower(trim(v_manager_name)) <> lower(trim(v_own_name)) then
      raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
    end if;
  end if;

  select public.get_attendance_review_records(array[p_employee_id],v_from,v_to) into v_records;

  select coalesce(array_agg((item->>'record_id')::uuid), '{}'::uuid[])
  into v_record_ids
  from jsonb_array_elements(coalesce(v_records, '[]'::jsonb)) item
  where nullif(item->>'record_id', '') is not null;

  select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb)
  into v_travel
  from public.attendance_review_travel_compensations_for_records(v_record_ids) t;

  select coalesce(jsonb_agg(to_jsonb(l)), '[]'::jsonb)
  into v_locations
  from public.attendance_review_location_contexts_for_records(v_record_ids) l;

  with scoped as (
    select a.*
    from public.activities a
    where (a.emp_id = p_employee_id or trim(coalesce(a.emp_id_2, '')) = p_employee_id::text)
      and (
        (
          a.start_date is not null
          and a.start_date <= v_to
          and coalesce(a.end_date, a.start_date) >= v_from
        )
        or exists (
          select 1
          from jsonb_each_text(to_jsonb(a)) kv
          where kv.key ~ '^date_([1-9]|[12][0-9]|3[0-5])$'
            and kv.value ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$'
            and kv.value::date between v_from and v_to
        )
      )
  )
  select
    coalesce(jsonb_agg(to_jsonb(s) order by s.start_date nulls last, s.row_id), '[]'::jsonb),
    coalesce(array_agg(distinct s.school_id) filter (where s.school_id is not null), '{}'::bigint[]),
    coalesce(array_agg(distinct s.authority_id) filter (where s.authority_id is not null), '{}'::bigint[])
  into v_activities, v_activity_school_ids, v_activity_authority_ids
  from scoped s;

  select
    coalesce(array_agg(distinct ar.school_id) filter (where ar.school_id is not null), '{}'::bigint[]),
    coalesce(array_agg(distinct ar.authority_id) filter (where ar.authority_id is not null), '{}'::bigint[])
  into v_attendance_school_ids, v_attendance_authority_ids
  from public.attendance_records ar
  where ar.emp_id = p_employee_id
    and ar.report_date between v_from and v_to;

  select coalesce(array_agg(distinct x), '{}'::bigint[])
  into v_school_ids
  from unnest(v_activity_school_ids || v_attendance_school_ids) x
  where x is not null;

  select coalesce(array_agg(distinct x), '{}'::bigint[])
  into v_authority_ids
  from unnest(v_activity_authority_ids || v_attendance_authority_ids) x
  where x is not null;

  select coalesce(jsonb_agg(to_jsonb(ci)), '[]'::jsonb)
  into v_contacts
  from (
    select emp_id, full_name, address, employment_type, active
    from public.contacts_instructors
    where emp_id = p_employee_id
  ) ci;

  select public.get_payroll_attendance_route_cache(array[p_employee_id],v_from,v_to)
  into v_travel_cache;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'report_id', ee.report_id,
        'employee_id', ee.employee_id,
        'expense_date', ee.expense_date,
        'amount', ee.amount,
        'description', ee.description,
        'notes', ee.notes,
        'emp_id', p_employee_id::text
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
  where trim(coalesce(u.emp_id, '')) = p_employee_id::text
    and ee.expense_date between v_from and v_to;

  select coalesce(jsonb_agg(to_jsonb(ts) order by ts.training_date, ts.start_time, ts.course_name), '[]'::jsonb)
  into v_training_schedule
  from public.instructor_training_schedule ts
  where ts.is_active = true
    and ts.training_date between v_from and v_to
    and (ts.emp_id = p_employee_id or ts.participant_scope = 'open');

  select coalesce(jsonb_agg(to_jsonb(pa) order by pa.approved_at desc), '[]'::jsonb)
  into v_approvals
  from public.payroll_control_approvals pa
  where pa.employee_id = p_employee_id::text
    and pa.month_key = p_month_key
    and pa.status in ('admin_approved', 'approved_for_payroll');

  select coalesce(jsonb_agg(to_jsonb(w)), '[]'::jsonb)
  into v_workflow
  from public.get_payroll_attendance_month_statuses(p_month_key, array[p_employee_id::text]) w;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'semel_mosad', s.semel_mosad,
        'school_name', s.school_name,
        'authority', s.authority,
        'authority_id', s.authority_id,
        'district', s.district,
        'city', s.city,
        'institution_address', s.institution_address,
        'active', s.active
      )
    ),
    '[]'::jsonb
  )
  into v_schools
  from public.schools s
  where cardinality(v_school_ids) > 0
    and s.id = any(v_school_ids);

  select coalesce(array_agg(distinct x), '{}'::bigint[])
  into v_authority_ids
  from (
    select unnest(v_authority_ids) as x
    union
    select s.authority_id
    from public.schools s
    where cardinality(v_school_ids) > 0
      and s.id = any(v_school_ids)
      and s.authority_id is not null
  ) ids
  where x is not null;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'authority_name', a.authority_name,
        'authority_code', a.authority_code,
        'authority_type', a.authority_type,
        'long_name', a.long_name,
        'district', a.district,
        'active', a.active
      )
    ),
    '[]'::jsonb
  )
  into v_authorities
  from public.authorities a
  where cardinality(v_authority_ids) > 0
    and a.id = any(v_authority_ids);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'alias_name', pga.alias_name,
        'group_key', pga.group_key,
        'is_active', pga.is_active
      )
    ),
    '[]'::jsonb
  )
  into v_proposal_group_aliases
  from public.proposal_group_aliases pga
  where pga.is_active = true;

  return jsonb_build_object(
    'employee_id', p_employee_id::text,
    'month_key', p_month_key,
    'records', v_records,
    'travel_compensations', v_travel,
    'locations', v_locations,
    'activities', v_activities,
    'course_activities', public.get_payroll_attendance_course_activities(array[p_employee_id],v_from,v_to),
    'contacts', v_contacts,
    'travel_cache', v_travel_cache,
    'expenses', v_expenses,
    'approvals', v_approvals,
    'workflow', v_workflow,
    'schools', v_schools,
    'authorities', v_authorities,
    'proposal_group_aliases', v_proposal_group_aliases,
    'training_schedule', v_training_schedule
  );
end
$function$;


CREATE OR REPLACE FUNCTION public.get_attendance_review_bundle(p_employee_ids bigint[] DEFAULT NULL::bigint[], p_from_date date DEFAULT NULL::date, p_to_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_records jsonb;
  v_record_ids uuid[];
begin
  v_records := public.get_attendance_review_records(p_employee_ids, p_from_date, p_to_date);
  select coalesce(array_agg((item->>'record_id')::uuid), '{}'::uuid[])
    into v_record_ids
  from jsonb_array_elements(coalesce(v_records, '[]'::jsonb)) item
  where nullif(item->>'record_id', '') is not null;
  return jsonb_build_object(
    'records', coalesce(v_records, '[]'::jsonb),
    'travel_compensations', coalesce((
      select jsonb_agg(to_jsonb(t))
      from public.attendance_review_travel_compensations_for_records(v_record_ids) t
    ), '[]'::jsonb),
    'locations', coalesce((
      select jsonb_agg(to_jsonb(l))
      from public.attendance_review_location_contexts_for_records(v_record_ids) l
    ), '[]'::jsonb)
  );
end
$function$;


CREATE OR REPLACE FUNCTION public.get_payroll_attendance_records_for_activity_rows(p_row_ids text[])
 RETURNS TABLE(
  record_id uuid, employee_id text, employee_name text, employment_type text, team text,
  attendance_date date, start_time time without time zone, end_time time without time zone,
  work_hours numeric, activity_type text, school_name text, municipality text, program_name text,
  session_number text, total_expenses numeric, kilometers numeric, expenses_details text, notes text,
  activity_row_id text, activity_numeric_id bigint, activity_no text, activity_season text,
  authority_id bigint, school_id bigint, semel_mosad bigint, public_transport boolean,
  public_transport_cost numeric, attachments jsonb, training_mode text, generation_kind text,
  linked_activity_meetings jsonb, linked_activity_row_ids text[]
 )
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select r.*
  from public.get_payroll_attendance_records(null, null, null) r
  where coalesce(p_row_ids, '{}'::text[]) <> '{}'::text[]
    and r.linked_activity_row_ids && p_row_ids;
$function$;


revoke all on function public.av2_latest_report_date(date) from public, anon;
grant execute on function public.av2_latest_report_date(date) to authenticated;
revoke all on function public.av2_list_instructor_travel_days(date, date) from public, anon;
grant execute on function public.av2_list_instructor_travel_days(date, date) to authenticated;
revoke all on function public.attendance_review_travel_compensations_for_records(uuid[]) from public, anon, authenticated;
revoke all on function public.attendance_review_location_contexts_for_records(uuid[]) from public, anon, authenticated;
revoke all on function public.get_payroll_attendance_travel_compensations(bigint[], date, date) from public, anon;
grant execute on function public.get_payroll_attendance_travel_compensations(bigint[], date, date) to authenticated;
revoke all on function public.get_payroll_attendance_location_contexts(bigint[], date, date) from public, anon;
grant execute on function public.get_payroll_attendance_location_contexts(bigint[], date, date) to authenticated;
revoke all on function public.get_manager_attendance_review_snapshot(bigint, text) from public, anon;
grant execute on function public.get_manager_attendance_review_snapshot(bigint, text) to authenticated;
revoke all on function public.get_attendance_review_bundle(bigint[], date, date) from public, anon;
grant execute on function public.get_attendance_review_bundle(bigint[], date, date) to authenticated;
revoke all on function public.get_payroll_attendance_records_for_activity_rows(text[]) from public, anon;
grant execute on function public.get_payroll_attendance_records_for_activity_rows(text[]) to authenticated;
