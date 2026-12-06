CREATE OR REPLACE FUNCTION public.admin_submit_attendance_month_on_behalf(p_employee_id text, p_month_key text, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
declare
  v_role text;
  v_admin_name text;
  v_emp bigint;
  v_employee_name text;
  v_reason text;
  v_existing_status text;
  v_saved public.attendance_month_approvals%rowtype;
begin
  if coalesce(btrim(p_employee_id), '') !~ '^[0-9]+$' then
    raise exception 'attendance_admin_submission_invalid_employee' using errcode = '22023';
  end if;
  if coalesce(btrim(p_month_key), '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month_key' using errcode = '22023';
  end if;

  v_reason := nullif(btrim(coalesce(p_reason, '')), '');
  if v_reason is null then
    raise exception 'attendance_admin_submission_reason_required' using errcode = '22023';
  end if;

  select
    lower(btrim(coalesce(u.role, ''))),
    coalesce(
      nullif(btrim(coalesce(u.full_name, '')), ''),
      nullif(btrim(coalesce(u.name, '')), ''),
      nullif(btrim(coalesce(u.username, '')), '')
    )
  into v_role, v_admin_name
  from public.users u
  where u.auth_user_id = auth.uid()
    and u.is_active = true
  limit 1;

  if v_role is null then
    raise exception 'attendance_auth_required' using errcode = '42501';
  end if;
  if v_role <> 'admin' then
    raise exception 'attendance_admin_submission_not_authorized' using errcode = '42501';
  end if;

  select
    u.emp_id::bigint,
    coalesce(
      nullif(btrim(coalesce(u.full_name, '')), ''),
      nullif(btrim(coalesce(u.name, '')), ''),
      nullif(btrim(coalesce(u.username, '')), ''),
      u.emp_id::text
    )
  into v_emp, v_employee_name
  from public.users u
  where u.emp_id::text = btrim(p_employee_id)
    and (u.is_active = true or p_month_key < to_char(current_timestamp at time zone 'Asia/Jerusalem', 'YYYY-MM'))
  limit 1;

  if v_emp is null then
    raise exception 'attendance_admin_submission_employee_not_found' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.attendance_records ar
    where ar.emp_id = v_emp
      and to_char(ar.report_date, 'YYYY-MM') = p_month_key
  ) then
    raise exception 'attendance_admin_submission_no_records' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('av2-month|' || v_emp || '|' || p_month_key, 0));
  if p_month_key > to_char(current_date, 'YYYY-MM') then
    raise exception 'invalid_month_key' using errcode = '22023';
  end if;
  if exists (select 1 from public.payroll_control_approvals a where a.employee_id = v_emp::text and a.month_key = p_month_key) or exists (select 1 from public.attendance_month_approvals a where a.emp_id = v_emp and a.month_key = p_month_key and (a.manager_approved_at is not null or a.status not in ('open','reopened'))) then
    raise exception 'attendance_month_locked' using errcode = '55000';
  end if;

  select coalesce(nullif(btrim(ama.status), ''), 'open')
  into v_existing_status
  from public.attendance_month_approvals ama
  where ama.emp_id = v_emp
    and ama.month_key = p_month_key
  limit 1;

  if v_existing_status in ('submitted', 'locked') then
    raise exception 'attendance_month_already_submitted' using errcode = '22023';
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

  perform set_config('app.av2_submission_override_emp_id', v_emp::text, true);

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
    manager_approved_at,
    manager_approved_by_user_id,
    manager_approved_by_name,
    manager_pdf_sharepoint_url,
    manager_pdf_sharepoint_item_id,
    manager_pdf_file_name,
    manager_pdf_version,
    manager_approved_snapshot,
    locked_at,
    locked_by,
    updated_at
  )
  values(
    v_emp,
    p_month_key,
    'submitted',
    now(),
    coalesce(v_admin_name, '') || ' (אדמין בשם ' || coalesce(v_employee_name, v_emp::text) || ')',
    true,
    auth.uid(),
    coalesce(v_admin_name, ''),
    v_reason,
    now(),
    null,
    null,
    null,
    null,
    null,
    null,
    0,
    '{}'::jsonb,
    null,
    null,
    now()
  )
  on conflict(emp_id,month_key) do update
    set status='submitted',
        submitted_at=now(),
        submitted_by_name=excluded.submitted_by_name,
        submitted_on_behalf=true,
        submitted_on_behalf_by_user_id=excluded.submitted_on_behalf_by_user_id,
        submitted_on_behalf_by_name=excluded.submitted_on_behalf_by_name,
        submitted_on_behalf_reason=excluded.submitted_on_behalf_reason,
        submitted_on_behalf_at=excluded.submitted_on_behalf_at,
        manager_approved_at=null,
        manager_approved_by_user_id=null,
        manager_approved_by_name=null,
        manager_pdf_sharepoint_url=null,
        manager_pdf_sharepoint_item_id=null,
        manager_pdf_file_name=null,
        manager_pdf_version=0,
        manager_approved_snapshot='{}'::jsonb,
        locked_at=null,
        locked_by=null,
        updated_at=now()
    where coalesce(nullif(btrim(public.attendance_month_approvals.status), ''), 'open') in ('open', 'reopened')
  returning * into v_saved;

  if v_saved.id is null then
    raise exception 'attendance_month_not_available_for_admin_submission' using errcode = '22023';
  end if;

  perform set_config('app.av2_submission_override_emp_id', '', true);

  return jsonb_build_object(
    'success', true,
    'employeeId', v_saved.emp_id,
    'monthKey', v_saved.month_key,
    'status', v_saved.status,
    'submittedAt', v_saved.submitted_at,
    'submittedByName', v_saved.submitted_by_name,
    'submittedOnBehalf', v_saved.submitted_on_behalf,
    'submittedOnBehalfByName', v_saved.submitted_on_behalf_by_name,
    'submittedOnBehalfReason', v_saved.submitted_on_behalf_reason
  );
end
$function$
;
revoke all on function public.admin_submit_attendance_month_on_behalf(text, text, text) from public, anon;
grant execute on function public.admin_submit_attendance_month_on_behalf(text, text, text) to authenticated;
comment on function public.admin_submit_attendance_month_on_behalf(text, text, text) is 'Admin-only audited submission, with current travel and payroll guards.';
