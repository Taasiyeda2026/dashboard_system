-- Systemic stabilization of the attendance module:
-- 1. Remove stale legacy RPC overloads that bypassed optimistic locking or returned months on delete.
-- 2. Harden contacts_instructors RLS and revoke anon/truncate/direct payroll-approval table privileges.
-- 3. Close CHECK constraint NULL holes and guard against new Nov+ manual travel writes.
-- 4. Fix Asia/Jerusalem calendar cutoff and allow explicit admin reopen & manager return past day 7.
-- 5. Standardize non-empty direct_manager checks across all manager review RPCs and storage policies.
-- 6. Add transaction advisory locks, cross-month move guards, and Nov+ cutover checks on manager writes.
-- 7. Fix daily travel 'correct' review after activity edits/deletions and align manager signoff with payroll gates.

-- ---------------------------------------------------------------------------
-- 1. Drop stale legacy RPC overloads
-- ---------------------------------------------------------------------------

drop function if exists public.delete_manager_attendance_record(uuid);
drop function if exists public.set_manager_attendance_record_review(uuid, boolean);

-- ---------------------------------------------------------------------------
-- 2. Tighten contacts_instructors RLS and attendance/payroll table grants
-- ---------------------------------------------------------------------------

drop policy if exists allow_dashboard_select on public.contacts_instructors;
drop policy if exists allow_dashboard_insert on public.contacts_instructors;
drop policy if exists allow_dashboard_update on public.contacts_instructors;
drop policy if exists allow_dashboard_delete on public.contacts_instructors;

revoke all on table public.contacts_instructors from public, anon;
grant select, insert, update, delete on table public.contacts_instructors to authenticated;

drop policy if exists contacts_instructors_select_self on public.contacts_instructors;
create policy contacts_instructors_select_self
on public.contacts_instructors
for select
to authenticated
using (
  exists (
    select 1
    from public.users u
    where u.auth_user_id = auth.uid()
      and u.is_active = true
      and btrim(coalesce(u.emp_id, '')) ~ '^[0-9]+$'
      and btrim(u.emp_id)::bigint = contacts_instructors.emp_id
  )
);

drop policy if exists contacts_instructors_select_exception_viewers on public.contacts_instructors;
create policy contacts_instructors_select_exception_viewers
on public.contacts_instructors
for select
to authenticated
using (
  public.app_has_permission('view_exceptions'::text)
  or public.app_has_permission('view_contacts_instructors'::text)
  or public.app_current_role() = any (array[
    'admin'::text,
    'operation_manager'::text,
    'authorized_user'::text,
    'finance'::text,
    'activities_manager'::text,
    'domain_manager'::text,
    'instructor_manager'::text,
    'business_development_manager'::text
  ])
);

revoke all on table public.attendance_records from public, anon;
revoke truncate on table public.attendance_records from authenticated;

revoke all on table public.attendance_month_approvals from public, anon;
revoke truncate on table public.attendance_month_approvals from authenticated;

revoke all on table public.attendance_record_attachments from public, anon;
revoke truncate on table public.attendance_record_attachments from authenticated;

revoke all on table public.attendance_operation_options from public, anon;
revoke truncate on table public.attendance_operation_options from authenticated;

revoke all on table public.attendance_travel_compensations from public, anon;
revoke truncate on table public.attendance_travel_compensations from authenticated;

revoke all on table public.attendance_daily_travel_reports from public, anon;
revoke truncate on table public.attendance_daily_travel_reports from authenticated;

revoke all on table public.attendance_expense_reports from public, anon;
revoke truncate on table public.attendance_expense_reports from authenticated;

revoke all on table public.attendance_expense_attachments from public, anon;
revoke truncate on table public.attendance_expense_attachments from authenticated;

revoke all on table public.payroll_attendance_dispatches from public, anon;
revoke truncate on table public.payroll_attendance_dispatches from authenticated;

revoke all on table public.payroll_attendance_dispatch_history from public, anon;
revoke truncate on table public.payroll_attendance_dispatch_history from authenticated;

revoke all on table public.payroll_control_approvals from public, anon;
revoke insert, update, delete, truncate on table public.payroll_control_approvals from authenticated;
grant select on table public.payroll_control_approvals to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Close CHECK constraint NULL holes and guard new Nov+ manual travel
-- ---------------------------------------------------------------------------

alter table public.attendance_records
  drop constraint if exists attendance_daily_travel_cutover_no_legacy_km;

alter table public.attendance_records
  add constraint attendance_daily_travel_cutover_no_legacy_km
  check (
    report_date < date '2026-11-01'
    or generation_kind is not distinct from 'daily_travel_cancellation'::text
    or (
      generation_kind is null
      and coalesce(roundtrip_km, 0::numeric) = 0::numeric
      and cancellation_before_minutes is null
      and cancellation_after_minutes is null
    )
    or public.av2_cutover_grandfathered(id, 'travel'::text)
  ) not valid;

alter table public.attendance_records
  drop constraint if exists attendance_records_single_travel_reimbursement;

alter table public.attendance_records
  add constraint attendance_records_single_travel_reimbursement
  check (
    public_transport_cost >= 0::numeric
    and roundtrip_km >= 0::numeric
    and (
      generation_kind is not distinct from 'daily_travel_cancellation'::text
      or (
        (not public_transport or roundtrip_km = 0::numeric)
        and (public_transport or public_transport_cost = 0::numeric)
      )
    )
  ) not valid;

create or replace function public.av2_guard_nov_cutover_manual_travel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.generation_kind is null
     and new.report_date >= date '2026-11-01'
     and not public.av2_cutover_grandfathered(new.id, 'travel'::text)
  then
    if tg_op = 'INSERT' then
      if coalesce(new.roundtrip_km, 0) > 0
         or coalesce(new.public_transport, false)
         or coalesce(new.public_transport_cost, 0) > 0
      then
        raise exception 'attendance_nov_cutover_legacy_travel_disabled' using errcode = '22023';
      end if;
    elsif tg_op = 'UPDATE' then
      if (old.report_date < date '2026-11-01'
          and (coalesce(new.roundtrip_km, 0) > 0
               or coalesce(new.public_transport, false)
               or coalesce(new.public_transport_cost, 0) > 0))
         or (new.roundtrip_km is distinct from old.roundtrip_km and coalesce(new.roundtrip_km, 0) > 0)
         or (new.public_transport is distinct from old.public_transport and coalesce(new.public_transport, false))
         or (new.public_transport_cost is distinct from old.public_transport_cost and coalesce(new.public_transport_cost, 0) > 0)
      then
        raise exception 'attendance_nov_cutover_legacy_travel_disabled' using errcode = '22023';
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists av2_guard_nov_cutover_manual_travel on public.attendance_records;
create trigger av2_guard_nov_cutover_manual_travel
before insert or update on public.attendance_records
for each row execute function public.av2_guard_nov_cutover_manual_travel();

revoke all on function public.av2_guard_nov_cutover_manual_travel() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Fix Asia/Jerusalem calendar cutoff & reopen/return past day 7
-- ---------------------------------------------------------------------------

create or replace function public.av2_can_write_month(p_report_date date)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_emp_id bigint;
  v_month_key text;
  v_status text;
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v_cur_year int := extract(year from v_today)::int;
  v_cur_month int := extract(month from v_today)::int;
  v_cur_day int := extract(day from v_today)::int;
  v_rec_year int := extract(year from p_report_date)::int;
  v_rec_month int := extract(month from p_report_date)::int;
  v_prev_year int;
  v_prev_month int;
begin
  select emp_id::bigint
    into v_emp_id
  from public.users
  where auth_user_id = auth.uid()
    and is_active = true
  limit 1;

  if v_emp_id is null then
    return false;
  end if;

  v_month_key := to_char(p_report_date, 'YYYY-MM');

  select coalesce(nullif(trim(status), ''), 'open')
    into v_status
  from public.attendance_month_approvals
  where emp_id = v_emp_id
    and month_key = v_month_key
  limit 1;

  if exists (
    select 1
    from public.payroll_control_approvals pca
    where pca.employee_id = v_emp_id::text
      and pca.month_key = v_month_key
      and pca.status = 'approved_for_payroll'
  ) then
    return false;
  end if;

  if v_status in ('submitted', 'locked') then
    return false;
  end if;

  if v_status = 'reopened' then
    return true;
  end if;

  if v_rec_year = v_cur_year and v_rec_month = v_cur_month then
    return true;
  end if;

  if v_cur_month = 1 then
    v_prev_year := v_cur_year - 1;
    v_prev_month := 12;
  else
    v_prev_year := v_cur_year;
    v_prev_month := v_cur_month - 1;
  end if;

  if v_rec_year = v_prev_year
     and v_rec_month = v_prev_month
     and v_cur_day <= 2 then
    return true;
  end if;

  return false;
end;
$$;

revoke all on function public.av2_can_write_month(date) from public, anon;
grant execute on function public.av2_can_write_month(date) to authenticated;

create or replace function public.av2_guard_reopened_correction_window()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v_target_month date;
  v_current_month date := date_trunc('month', v_today)::date;
begin
  if new.status is distinct from 'reopened' or (tg_op = 'UPDATE' and old.status = 'reopened') then
    return new;
  end if;

  -- Explicit admin reopen may unlock any closed/past month regardless of day-7 cutoff.
  if coalesce(current_setting('app.av2_submission_override_emp_id', true), '') = new.emp_id::text then
    return new;
  end if;

  -- Explicit manager return of a submitted report for correction may happen after day 7.
  if tg_op = 'UPDATE' and old.status = 'submitted' and new.reopened_by_user_id is not null then
    return new;
  end if;

  v_target_month := to_date(new.month_key || '-01', 'YYYY-MM-DD');
  if v_target_month = v_current_month then
    return new;
  end if;
  if v_target_month = (v_current_month - interval '1 month')::date
     and extract(day from v_today)::int <= 7 then
    return new;
  end if;

  raise exception 'attendance_reopen_window_closed' using errcode = '22023';
end;
$$;

create or replace function public.admin_reopen_attendance_month_for_correction(
  p_employee_id text,
  p_month_key text,
  p_reason text default null::text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_emp_id bigint;
  v_role text;
  v_actor_name text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v_row public.attendance_month_approvals%rowtype;
begin
  if coalesce(trim(p_month_key), '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month_key' using errcode = '22023';
  end if;
  if coalesce(trim(p_employee_id), '') !~ '^[0-9]+$' then
    raise exception 'invalid_employee_id' using errcode = '22023';
  end if;
  if trim(p_month_key) > to_char(v_today, 'YYYY-MM') then
    raise exception 'attendance_future_month_not_allowed' using errcode = '22023';
  end if;

  v_emp_id := trim(p_employee_id)::bigint;

  select
    lower(trim(coalesce(u.role, ''))),
    coalesce(
      nullif(trim(coalesce(u.full_name, '')), ''),
      nullif(trim(coalesce(u.name, '')), ''),
      nullif(trim(coalesce(u.username, '')), ''),
      ''
    )
  into v_role, v_actor_name
  from public.users u
  where u.auth_user_id = auth.uid()
    and u.is_active = true
  limit 1;

  if v_role is null then
    raise exception 'payroll_attendance_auth_required' using errcode = '42501';
  end if;
  if v_role <> 'admin' then
    raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.users u
    where u.emp_id::text = trim(p_employee_id)
      and u.is_active = true
  ) then
    raise exception 'attendance_employee_login_required' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('av2-month|' || v_emp_id || '|' || trim(p_month_key), 0));

  perform 1 from public.attendance_month_approvals
  where emp_id = v_emp_id and month_key = trim(p_month_key)
  for update;

  -- Do not invalidate a payroll dispatch that has already been sent.
  if exists (
    select 1 from public.payroll_control_approvals
    where employee_id = trim(p_employee_id) and month_key = trim(p_month_key)
      and status = 'approved_for_payroll'
  ) then
    raise exception 'attendance_payroll_already_dispatched_correction_requires_review' using errcode = '55000';
  end if;

  perform set_config('app.av2_submission_override_emp_id', v_emp_id::text, true);

  insert into public.attendance_month_approvals (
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
    manager_approved_snapshot,
    locked_at,
    locked_by,
    released_at,
    released_by,
    reopened_at,
    reopened_by_user_id,
    reopened_by_name,
    reopen_reason,
    updated_at
  ) values (
    v_emp_id,
    trim(p_month_key),
    'reopened',
    null,
    null,
    false,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    '{}'::jsonb,
    null,
    null,
    now(),
    auth.uid(),
    now(),
    auth.uid(),
    nullif(v_actor_name, ''),
    v_reason,
    now()
  )
  on conflict (emp_id, month_key) do update
    set status = case when public.attendance_month_approvals.submitted_at is not null then 'submitted' else 'reopened' end,
        submitted_at = public.attendance_month_approvals.submitted_at,
        submitted_by_name = public.attendance_month_approvals.submitted_by_name,
        submitted_on_behalf = public.attendance_month_approvals.submitted_on_behalf,
        submitted_on_behalf_by_user_id = public.attendance_month_approvals.submitted_on_behalf_by_user_id,
        submitted_on_behalf_by_name = public.attendance_month_approvals.submitted_on_behalf_by_name,
        submitted_on_behalf_reason = public.attendance_month_approvals.submitted_on_behalf_reason,
        submitted_on_behalf_at = public.attendance_month_approvals.submitted_on_behalf_at,
        manager_approved_at = null,
        manager_approved_by_user_id = null,
        manager_approved_by_name = null,
        manager_pdf_sharepoint_url = null,
        manager_pdf_sharepoint_item_id = null,
        manager_pdf_file_name = null,
        manager_approved_snapshot = '{}'::jsonb,
        locked_at = null,
        locked_by = null,
        released_at = now(),
        released_by = auth.uid(),
        reopened_at = now(),
        reopened_by_user_id = auth.uid(),
        reopened_by_name = nullif(v_actor_name, ''),
        reopen_reason = v_reason,
        updated_at = now()
  returning * into v_row;

  perform set_config('app.av2_submission_override_emp_id', '', true);

  delete from public.payroll_control_approvals
  where employee_id = trim(p_employee_id)
    and month_key = trim(p_month_key)
    and status <> 'approved_for_payroll';

  return jsonb_build_object(
    'employee_id', trim(p_employee_id),
    'month_key', trim(p_month_key),
    'status', v_row.status,
    'reopened_at', v_row.reopened_at,
    'employee_must_submit', v_row.submitted_at is null
  );
end;
$$;

create or replace function public.manager_reopen_attendance_month_for_employee(
  p_employee_id text,
  p_month_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_emp_id bigint;
  v_role text;
  v_actor_name text;
  v_today date := (now() at time zone 'Asia/Jerusalem')::date;
  v_row public.attendance_month_approvals%rowtype;
begin
  if coalesce(trim(p_month_key), '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month_key' using errcode = '22023';
  end if;
  if coalesce(trim(p_employee_id), '') !~ '^[0-9]+$' then
    raise exception 'invalid_employee_id' using errcode = '22023';
  end if;
  if trim(p_month_key) > to_char(v_today, 'YYYY-MM') then
    raise exception 'attendance_future_month_not_allowed' using errcode = '22023';
  end if;

  v_emp_id := trim(p_employee_id)::bigint;

  select
    lower(trim(coalesce(u.role, ''))),
    coalesce(
      nullif(trim(coalesce(u.full_name, '')), ''),
      nullif(trim(coalesce(u.name, '')), ''),
      nullif(trim(coalesce(u.username, '')), ''),
      ''
    )
  into v_role, v_actor_name
  from public.users u
  where u.auth_user_id = auth.uid()
    and u.is_active = true
  limit 1;

  if v_role is null then
    raise exception 'payroll_attendance_auth_required' using errcode = '42501';
  end if;
  if v_role not in ('activities_manager', 'manager', 'instructor_manager') then
    raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
  end if;

  if not public.attendance_manager_can_review_employee(v_emp_id) then
    raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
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

  if coalesce(nullif(trim(v_row.status), ''), 'open') <> 'submitted'
     or v_row.manager_approved_at is not null then
    raise exception 'attendance_month_not_reopenable_by_manager' using errcode = '55000';
  end if;

  if exists (
    select 1
    from public.payroll_control_approvals pca
    where pca.employee_id = trim(p_employee_id)
      and pca.month_key = trim(p_month_key)
  ) then
    raise exception 'attendance_month_not_reopenable_by_manager' using errcode = '55000';
  end if;

  update public.attendance_month_approvals
  set
    status = 'reopened',
    submitted_at = null,
    submitted_by_name = null,
    submitted_on_behalf = false,
    submitted_on_behalf_by_user_id = null,
    submitted_on_behalf_by_name = null,
    submitted_on_behalf_reason = null,
    submitted_on_behalf_at = null,
    reopened_at = now(),
    reopened_by_user_id = auth.uid(),
    reopened_by_name = coalesce(v_actor_name, ''),
    reopen_reason = null,
    released_at = now(),
    released_by = auth.uid(),
    updated_at = now()
  where emp_id = v_emp_id
    and month_key = trim(p_month_key)
  returning *
  into v_row;

  return jsonb_build_object(
    'employee_id', trim(p_employee_id),
    'month_key', trim(p_month_key),
    'status', v_row.status,
    'reopened_at', v_row.reopened_at,
    'reopened_by_name', v_row.reopened_by_name,
    'employee_must_submit', true
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Standardize non-empty direct_manager checks across RPCs and storage
-- ---------------------------------------------------------------------------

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
                  and nullif(trim(coalesce(ci.direct_manager, '')), '') is not null
                  and nullif(trim(coalesce(
                    nullif(trim(coalesce(u.full_name, '')), ''),
                    nullif(trim(coalesce(u.name, '')), ''),
                    nullif(trim(coalesce(u.username, '')), '')
                  )), '') is not null
                  and lower(trim(ci.direct_manager)) = lower(trim(coalesce(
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

create or replace function public.get_payroll_attendance_records(
  p_employee_ids bigint[] default null::bigint[],
  p_from_date date default null::date,
  p_to_date date default null::date
)
returns table(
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
language plpgsql
stable security definer
set search_path = public
as $$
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
  with daily_canonical as (
    select d.emp_id, d.travel_date
    from public.attendance_daily_travel_reports d
    where d.review_status in ('approved', 'corrected')
      and d.travel_date >= date '2026-11-01'
      and (p_from_date is null or d.travel_date >= p_from_date)
      and (p_to_date is null or d.travel_date <= p_to_date)
      and (p_employee_ids is null or d.emp_id = any (p_employee_ids))
    union
    select g.emp_id, g.report_date
    from public.attendance_records g
    where g.generation_kind = 'daily_travel_cancellation'
      and g.report_date >= date '2026-11-01'
      and (p_from_date is null or g.report_date >= p_from_date)
      and (p_to_date is null or g.report_date <= p_to_date)
      and (p_employee_ids is null or g.emp_id = any (p_employee_ids))
  )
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
      when ar.generation_kind is null
        and ar.report_date >= date '2026-11-01'
        and exists (
          select 1 from daily_canonical dc
          where dc.emp_id = ar.emp_id and dc.travel_date = ar.report_date
        )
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
      when ar.generation_kind is null
        and ar.report_date >= date '2026-11-01'
        and exists (
          select 1 from daily_canonical dc
          where dc.emp_id = ar.emp_id and dc.travel_date = ar.report_date
        )
      then false
      else coalesce(ar.public_transport, false)
    end,
    case
      when ar.generation_kind is null
        and ar.report_date >= date '2026-11-01'
        and exists (
          select 1 from daily_canonical dc
          where dc.emp_id = ar.emp_id and dc.travel_date = ar.report_date
        )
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
$$;

create or replace function public.get_payroll_attendance_team_roster()
returns table(employee_id text, employee_name text, employment_type text, team text, role text)
language plpgsql
stable security definer
set search_path = public
as $$
declare
  v_role text;
  v_own_name text;
begin
  select
    lower(trim(coalesce(u.role, ''))),
    coalesce(
      nullif(trim(coalesce(u.full_name, '')), ''),
      nullif(trim(coalesce(u.name, '')), ''),
      nullif(trim(coalesce(u.username, '')), ''),
      ''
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

  return query
  select
    ci.emp_id::text,
    coalesce(nullif(trim(coalesce(ci.full_name, '')), ''), ci.emp_id::text),
    coalesce(ci.employment_type, ''),
    coalesce(ci.direct_manager, ''),
    'instructor'::text
  from public.contacts_instructors ci
  where lower(trim(coalesce(ci.active::text, ''))) not in ('no', 'false', '0', 'לא')
    and (
      v_role in ('admin', 'operation_manager', 'finance')
      or (
        v_role in ('activities_manager', 'manager', 'instructor_manager')
        and nullif(trim(coalesce(ci.direct_manager, '')), '') is not null
        and nullif(trim(coalesce(v_own_name, '')), '') is not null
        and lower(trim(ci.direct_manager)) = lower(trim(v_own_name))
      )
    )
  order by coalesce(ci.direct_manager, ''), coalesce(ci.full_name, ci.emp_id::text), ci.emp_id;
end;
$$;

create or replace function public.get_payroll_attendance_team_roster_for_month(p_month_key text)
returns table(employee_id text, employee_name text, employment_type text, team text, role text)
language plpgsql
stable security definer
set search_path = public
as $$
declare
  v_role text;
  v_own_name text;
  v_from date;
  v_to date;
begin
  if coalesce(trim(p_month_key), '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month_key' using errcode = '22023';
  end if;

  v_from := (trim(p_month_key) || '-01')::date;
  v_to := (v_from + interval '1 month - 1 day')::date;

  select
    lower(trim(coalesce(u.role, ''))),
    coalesce(
      nullif(trim(coalesce(u.full_name, '')), ''),
      nullif(trim(coalesce(u.name, '')), ''),
      nullif(trim(coalesce(u.username, '')), ''),
      ''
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

  return query
  select
    ci.emp_id::text,
    coalesce(nullif(trim(coalesce(ci.full_name, '')), ''), ci.emp_id::text),
    coalesce(ci.employment_type, ''),
    coalesce(ci.direct_manager, ''),
    'instructor'::text
  from public.contacts_instructors ci
  where (
      lower(trim(coalesce(ci.active::text, ''))) not in ('no', 'false', '0', 'לא')
      or exists (
        select 1
        from public.attendance_records ar
        where ar.emp_id = ci.emp_id
          and ar.report_date between v_from and v_to
      )
      or exists (
        select 1
        from public.attendance_month_approvals ama
        where ama.emp_id = ci.emp_id
          and ama.month_key = trim(p_month_key)
      )
      or exists (
        select 1
        from public.payroll_control_approvals pca
        where pca.employee_id = ci.emp_id::text
          and pca.month_key = trim(p_month_key)
      )
    )
    and (
      v_role in ('admin', 'operation_manager', 'finance')
      or (
        v_role in ('activities_manager', 'manager', 'instructor_manager')
        and nullif(trim(coalesce(ci.direct_manager, '')), '') is not null
        and nullif(trim(coalesce(v_own_name, '')), '') is not null
        and lower(trim(ci.direct_manager)) = lower(trim(v_own_name))
      )
    )
  order by coalesce(ci.direct_manager, ''), coalesce(ci.full_name, ci.emp_id::text), ci.emp_id;
end;
$$;

create or replace function public.get_payroll_attendance_month_statuses(
  p_month_key text,
  p_employee_ids text[] default null::text[]
)
returns table(
  employee_id text,
  month_key text,
  attendance_submission_status text,
  workflow_status text,
  submitted_at timestamp with time zone,
  submitted_by_name text,
  manager_approved_at timestamp with time zone,
  manager_approved_by_name text,
  manager_pdf_sharepoint_url text,
  manager_pdf_file_name text,
  payroll_approved_at timestamp with time zone,
  payroll_approved_by_name text,
  payroll_hold boolean,
  payroll_hold_reason text,
  payroll_hold_at timestamp with time zone
)
language plpgsql
stable security definer
set search_path = public
as $$
declare
  v_role text;
  v_own_name text;
begin
  if coalesce(trim(p_month_key), '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month_key' using errcode = '22023';
  end if;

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

  return query
  with requested as (
    select distinct trim(value) as employee_id
    from unnest(coalesce(p_employee_ids, array[]::text[])) as value
    where coalesce(trim(value), '') <> ''
  ),
  visible as (
    select r.employee_id
    from requested r
    left join public.contacts_instructors ci
      on ci.emp_id::text = r.employee_id
    where (
      v_role in ('admin', 'operation_manager', 'finance')
      or (
        v_role in ('activities_manager', 'manager', 'instructor_manager')
        and ci.emp_id is not null
        and nullif(trim(coalesce(ci.direct_manager, '')), '') is not null
        and nullif(trim(coalesce(v_own_name, '')), '') is not null
        and lower(trim(ci.direct_manager)) = lower(trim(v_own_name))
      )
    )
  )
  select
    v.employee_id,
    trim(p_month_key),
    coalesce(nullif(trim(ma.status), ''), 'open') as attendance_submission_status,
    case
      when pca.id is not null then 'approved'
      when coalesce(nullif(trim(ma.status), ''), 'open') = 'locked'
           and ma.manager_approved_at is not null then 'manager_approved'
      when coalesce(nullif(trim(ma.status), ''), 'open') in ('submitted', 'locked') then 'submitted'
      else 'not_submitted'
    end as workflow_status,
    ma.submitted_at,
    coalesce(nullif(trim(ma.submitted_by_name), ''), ''),
    ma.manager_approved_at,
    coalesce(nullif(trim(ma.manager_approved_by_name), ''), ''),
    coalesce(nullif(trim(ma.manager_pdf_sharepoint_url), ''), ''),
    coalesce(nullif(trim(ma.manager_pdf_file_name), ''), ''),
    pca.approved_at,
    coalesce(nullif(trim(pca.approved_by_name), ''), ''),
    coalesce(ma.payroll_hold, false),
    ma.payroll_hold_reason,
    ma.payroll_hold_at
  from visible v
  left join public.attendance_month_approvals ma
    on ma.emp_id::text = v.employee_id
   and ma.month_key = trim(p_month_key)
  left join public.payroll_control_approvals pca
    on pca.employee_id = v.employee_id
   and pca.month_key = trim(p_month_key)
   and pca.status in ('admin_approved', 'approved_for_payroll');
end;
$$;

do $snapshot_fix$
declare
  v_src text;
begin
  select pg_get_functiondef('public.get_manager_attendance_review_snapshot(bigint, text)'::regprocedure)
    into v_src;
  v_src := replace(
    v_src,
    'if lower(trim(coalesce(v_manager_name, ''''))) <> lower(trim(coalesce(v_own_name, ''''))) then',
    'if nullif(trim(coalesce(v_manager_name, '''')), '''') is null or nullif(trim(coalesce(v_own_name, '''')), '''') is null or lower(trim(v_manager_name)) <> lower(trim(v_own_name)) then'
  );
  execute v_src;
end;
$snapshot_fix$;

create or replace function public.av2_list_orphan_daily_travel_for_review(p_from_date date, p_to_date date)
returns jsonb
language plpgsql
stable security definer
set search_path = public
as $$
declare
  v_role text;
  v_name text;
  v_result jsonb;
begin
  select lower(coalesce(u.role, '')),
         coalesce(nullif(trim(u.full_name), ''), nullif(trim(u.name), ''), nullif(trim(u.username), ''), '')
  into v_role, v_name
  from public.users u
  where u.auth_user_id = auth.uid() and u.is_active = true
  limit 1;

  if v_role not in ('admin', 'operation_manager', 'manager', 'instructor_manager', 'activities_manager') then
    raise exception 'attendance_travel_read_denied' using errcode = '42501';
  end if;
  if p_from_date is null or p_to_date is null or p_to_date < p_from_date
     or p_to_date > p_from_date + interval '62 days' then
    raise exception 'attendance_travel_query_invalid' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'emp_id', d.emp_id,
    'employee_name', coalesce(ci.full_name, d.emp_id::text),
    'travel_date', d.travel_date,
    'total_km', d.total_km,
    'cancellation_minutes', d.cancellation_minutes,
    'public_transport_cost', d.public_transport_cost,
    'review_status', d.review_status,
    'can_delete', not public.av2_attendance_month_is_closed(d.emp_id, d.travel_date)
  ) order by ci.full_name, d.emp_id, d.travel_date), '[]'::jsonb)
  into v_result
  from public.attendance_daily_travel_reports d
  left join lateral (
    select c.full_name, c.direct_manager
    from public.contacts_instructors c
    where c.emp_id = d.emp_id
    limit 1
  ) ci on true
  where d.travel_date between p_from_date and p_to_date
    and (
      v_role in ('admin', 'operation_manager')
      or (
        nullif(trim(coalesce(ci.direct_manager, '')), '') is not null
        and nullif(trim(coalesce(v_name, '')), '') is not null
        and lower(trim(ci.direct_manager)) = lower(trim(v_name))
      )
    )
    and not exists (
      select 1
      from public.attendance_records a
      where a.emp_id = d.emp_id
        and a.report_date = d.travel_date
        and a.generation_kind is null
        and a.activity_type not in ('זום', 'ביטול זמן')
        and coalesce(a.training_mode::text, 'physical') <> 'online'
        and coalesce(a.operation_meeting_mode, 'physical') <> 'online'
    );
  return v_result;
end;
$$;

create or replace function public.av2_delete_orphan_daily_travel(p_emp_id bigint, p_date date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_name text;
  v_manager text;
  v_report public.attendance_daily_travel_reports%rowtype;
begin
  select lower(coalesce(u.role, '')),
         coalesce(nullif(trim(u.full_name), ''), nullif(trim(u.name), ''), nullif(trim(u.username), ''), '')
  into v_role, v_name
  from public.users u
  where u.auth_user_id = auth.uid() and u.is_active = true
  limit 1;

  if p_emp_id is null or p_date is null or p_date < date '2026-11-01' then
    raise exception 'attendance_travel_query_invalid' using errcode = '22023';
  end if;
  if v_role not in ('admin', 'operation_manager', 'manager', 'instructor_manager', 'activities_manager') then
    raise exception 'attendance_travel_delete_denied' using errcode = '42501';
  end if;
  if v_role not in ('admin', 'operation_manager') then
    select c.direct_manager into v_manager
    from public.contacts_instructors c
    where c.emp_id = p_emp_id
    limit 1;
    if nullif(trim(coalesce(v_manager, '')), '') is null
       or nullif(trim(coalesce(v_name, '')), '') is null
       or lower(trim(v_manager)) <> lower(trim(v_name)) then
      raise exception 'attendance_travel_delete_denied' using errcode = '42501';
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('av2-daily|' || p_emp_id || '|' || p_date, 0));

  if public.av2_attendance_month_is_closed(p_emp_id, p_date) then
    raise exception 'attendance_month_locked' using errcode = '55000';
  end if;

  select * into v_report
  from public.attendance_daily_travel_reports d
  where d.emp_id = p_emp_id and d.travel_date = p_date
  for update;
  if not found then
    raise exception 'attendance_travel_report_missing' using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.attendance_records a
    where a.emp_id = p_emp_id
      and a.report_date = p_date
      and a.generation_kind is null
      and a.activity_type not in ('זום', 'ביטול זמן')
      and coalesce(a.training_mode::text, 'physical') <> 'online'
      and coalesce(a.operation_meeting_mode, 'physical') <> 'online'
  ) then
    raise exception 'attendance_travel_has_attendance' using errcode = '22023';
  end if;

  insert into public.attendance_daily_travel_audit(
    emp_id, travel_date, previous_status, previous_approved_km,
    previous_approved_cancellation_minutes,
    previous_approved_public_transport_cost, reason, actor
  ) values (
    v_report.emp_id, v_report.travel_date, v_report.review_status,
    v_report.approved_km, v_report.approved_cancellation_minutes,
    v_report.approved_public_transport_cost,
    'orphan_daily_travel_deleted', auth.uid()
  );

  delete from public.attendance_daily_travel_reports d
  where d.id = v_report.id;

  perform set_config('app.av2_compensation_write', '1', true);
  delete from public.attendance_records a
  where a.emp_id = p_emp_id
    and a.report_date = p_date
    and (
      a.generation_kind = 'daily_travel_cancellation'
      or (a.generation_kind is null and a.activity_type = 'ביטול זמן')
    );

  return jsonb_build_object('deleted', true, 'emp_id', p_emp_id, 'travel_date', p_date);
end;
$$;

create or replace function public.av2_list_expenses(
  p_from date,
  p_to date,
  p_emp_ids bigint[] default null::bigint[]
)
returns jsonb
language plpgsql
stable security definer
set search_path = public
as $$
declare
  v_role text;
  v_emp bigint;
  v_name text;
  v_json jsonb;
begin
  select lower(coalesce(u.role, '')),
         u.emp_id::bigint,
         coalesce(nullif(trim(u.full_name), ''), nullif(trim(u.name), ''), nullif(trim(u.username), ''), '')
  into v_role, v_emp, v_name
  from public.users u
  where u.auth_user_id = auth.uid() and u.is_active = true
  limit 1;
  if v_role is null then
    raise exception 'expense_access_denied' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to > p_from + interval '93 days' then
    raise exception 'expense_date_range_invalid' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id,
    'emp_id', e.emp_id,
    'employee_name', coalesce(ci.full_name, e.emp_id::text),
    'employment_type', coalesce(ci.employment_type, ''),
    'team', coalesce(ci.direct_manager, ''),
    'expense_date', e.expense_date,
    'amount', e.amount,
    'details', e.details,
    'review_status', e.review_status,
    'approved_amount', e.approved_amount,
    'attachments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', att.id,
        'file_name', att.file_name,
        'storage_path', att.storage_path,
        'file_type', att.file_type,
        'file_size', att.file_size
      ) order by att.file_name)
      from public.attendance_expense_attachments att
      where att.expense_id = e.id
    ), '[]'::jsonb)
  ) order by e.expense_date desc, e.created_at desc), '[]'::jsonb)
  into v_json
  from public.attendance_expense_reports e
  left join public.contacts_instructors ci on ci.emp_id = e.emp_id
  where e.expense_date between p_from and p_to
    and (p_emp_ids is null or e.emp_id = any (p_emp_ids))
    and (
      (v_role = 'instructor' and e.emp_id = v_emp)
      or v_role in ('admin', 'operation_manager', 'finance')
      or (
        v_role in ('manager', 'instructor_manager', 'activities_manager')
        and nullif(trim(coalesce(ci.direct_manager, '')), '') is not null
        and nullif(trim(coalesce(v_name, '')), '') is not null
        and lower(trim(ci.direct_manager)) = lower(trim(v_name))
      )
    );
  return v_json;
end;
$$;

create or replace function public.av2_review_expense(
  p_expense_id uuid,
  p_decision text,
  p_amount numeric default null::numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_name text;
  v_manager text;
  v_row public.attendance_expense_reports%rowtype;
  v_month_key text;
begin
  select lower(coalesce(role, '')),
         coalesce(nullif(trim(full_name), ''), nullif(trim(name), ''), nullif(trim(username), ''), '')
  into v_role, v_name
  from public.users
  where auth_user_id = auth.uid() and is_active = true
  limit 1;
  if v_role not in ('admin', 'operation_manager', 'finance', 'manager', 'instructor_manager', 'activities_manager') then
    raise exception 'expense_review_denied' using errcode = '42501';
  end if;
  if p_decision not in ('approve', 'reject', 'correct')
     or (p_decision = 'correct' and (p_amount is null or p_amount < 0 or p_amount > 100000)) then
    raise exception 'expense_review_invalid' using errcode = '22023';
  end if;

  select * into v_row
  from public.attendance_expense_reports
  where id = p_expense_id
  for update;
  if not found or v_row.review_status <> 'pending_review' then
    raise exception 'expense_not_pending' using errcode = '42501';
  end if;

  v_month_key := to_char(v_row.expense_date, 'YYYY-MM');
  perform pg_advisory_xact_lock(hashtextextended('av2-month|' || v_row.emp_id || '|' || v_month_key, 0));

  perform 1 from public.attendance_month_approvals
  where emp_id = v_row.emp_id and month_key = v_month_key
  for update;

  if exists (
    select 1 from public.attendance_month_approvals a
    where a.emp_id = v_row.emp_id
      and a.month_key = v_month_key
      and a.status in ('locked', 'approved_for_payroll')
  ) then
    raise exception 'expense_month_approved' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.payroll_control_approvals a
    where a.employee_id = v_row.emp_id::text
      and a.month_key = v_month_key
      and a.status = 'approved_for_payroll'
  ) then
    raise exception 'expense_payroll_locked' using errcode = '42501';
  end if;
  if v_role in ('manager', 'instructor_manager', 'activities_manager') then
    select direct_manager into v_manager
    from public.contacts_instructors
    where emp_id = v_row.emp_id
    limit 1;
    if nullif(trim(coalesce(v_manager, '')), '') is null
       or nullif(trim(coalesce(v_name, '')), '') is null
       or lower(trim(v_manager)) <> lower(trim(v_name)) then
      raise exception 'expense_review_denied' using errcode = '42501';
    end if;
  end if;

  update public.attendance_expense_reports
  set review_status = case when p_decision = 'reject' then 'rejected' else 'approved' end,
      approved_amount = case p_decision when 'approve' then amount when 'correct' then p_amount else null end,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  where id = p_expense_id
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'review_status', v_row.review_status,
    'approved_amount', v_row.approved_amount
  );
end;
$$;

create or replace function public.av2_list_travel_payroll_overlaps(
  p_employee_ids bigint[] default null::bigint[],
  p_from_date date default null::date,
  p_to_date date default null::date
)
returns jsonb
language plpgsql
stable security definer
set search_path = public
as $$
declare
  v_role text;
  v_name text;
begin
  select lower(trim(coalesce(u.role, ''))),
         coalesce(nullif(trim(coalesce(u.full_name, '')), ''), nullif(trim(coalesce(u.name, '')), ''), nullif(trim(coalesce(u.username, '')), ''))
  into v_role, v_name
  from public.users u
  where u.auth_user_id = auth.uid() and u.is_active = true
  limit 1;

  if v_role is null then
    raise exception 'attendance_auth_required' using errcode = '42501';
  end if;
  if v_role not in ('admin', 'operation_manager', 'finance', 'manager', 'instructor_manager', 'activities_manager') then
    raise exception 'attendance_permission_denied' using errcode = '42501';
  end if;

  return (
    select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.emp_id, x.travel_date, x.component), '[]'::jsonb)
    from (
      select
        d.emp_id,
        coalesce(ci.full_name, d.emp_id::text) as employee_name,
        d.travel_date,
        c.component,
        c.legacy_value,
        c.daily_value,
        (c.daily_value - c.legacy_value) as delta,
        c.status,
        d.review_status as daily_review_status,
        d.no_travel,
        c.resolution_id,
        c.chosen_source,
        c.approved_amount,
        r.reason,
        r.resolved_by_name,
        r.resolved_at
      from public.attendance_daily_travel_reports d
      join lateral public.av2_travel_day_component_conflicts(d.emp_id, d.travel_date) c on true
      left join public.attendance_travel_payroll_resolutions r on r.id = c.resolution_id
      left join public.contacts_instructors ci on ci.emp_id = d.emp_id
      where d.travel_date >= date '2026-11-01'
        and (p_from_date is null or d.travel_date >= p_from_date)
        and (p_to_date is null or d.travel_date <= p_to_date)
        and (p_employee_ids is null or d.emp_id = any (p_employee_ids))
        and (
          v_role in ('admin', 'operation_manager', 'finance')
          or (
            nullif(trim(coalesce(ci.direct_manager, '')), '') is not null
            and nullif(trim(coalesce(v_name, '')), '') is not null
            and lower(trim(ci.direct_manager)) = lower(trim(v_name))
          )
        )
        and c.status in (
          'conflict', 'no_travel_vs_legacy', 'legacy_only_with_daily_zero',
          'compatible', 'resolved'
        )
    ) x
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Concurrency locks, cross-month move safety, and Nov+ cutover checks
-- ---------------------------------------------------------------------------

create or replace function public.set_manager_attendance_record_review(
  p_record_id uuid,
  p_approved boolean,
  p_expected_updated_at timestamp with time zone
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.attendance_records%rowtype;
  v_name text;
  v_review public.attendance_manager_record_reviews%rowtype;
  v_month_key text;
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

  v_month_key := to_char(v_row.report_date, 'YYYY-MM');
  perform pg_advisory_xact_lock(hashtextextended('av2-month|' || v_row.emp_id || '|' || v_month_key, 0));

  perform 1 from public.attendance_month_approvals
  where emp_id = v_row.emp_id and month_key = v_month_key
  for update;

  select * into v_row
  from public.attendance_records ar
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
  ) values (
    p_record_id,
    v_row.emp_id,
    v_month_key,
    'approved',
    v_row.updated_at,
    auth.uid(),
    coalesce(v_name, ''),
    now(),
    now()
  )
  on conflict (record_id) do update
    set employee_id = excluded.employee_id,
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
    'recordId', p_record_id,
    'approved', true,
    'approvedAt', v_review.approved_at,
    'approvedByName', v_review.approved_by_name,
    'approvedRecordUpdatedAt', v_review.approved_record_updated_at
  );
end;
$$;

create or replace function public.create_manager_attendance_record(
  p_employee_id bigint,
  p_fields jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_report_date date;
  v_start_time time;
  v_end_time time;
  v_total_hours numeric;
  v_activity_type text;
  v_meeting_no integer;
  v_expenses numeric := 0;
  v_kilometers numeric := 0;
  v_public_transport boolean := false;
  v_public_transport_cost numeric := 0;
  v_record_id uuid;
  v_month_key text;
  v_manager_name text;
  v_status text;
begin
  if p_employee_id is null or p_employee_id <= 0 then
    raise exception 'invalid_employee_id' using errcode = '22023';
  end if;

  if coalesce(jsonb_typeof(p_fields), '') <> 'object' then
    raise exception 'invalid_attendance_fields' using errcode = '22023';
  end if;

  if not public.attendance_manager_can_review_employee(p_employee_id) then
    raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
  end if;

  if coalesce(trim(p_fields->>'attendanceDate'), '') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])-([0-2][0-9]|3[0-1])$' then
    raise exception 'invalid_attendance_date' using errcode = '22023';
  end if;
  v_report_date := trim(p_fields->>'attendanceDate')::date;
  v_month_key := to_char(v_report_date, 'YYYY-MM');

  perform pg_advisory_xact_lock(hashtextextended('av2-month|' || p_employee_id || '|' || v_month_key, 0));

  select coalesce(nullif(trim(ama.status), ''), 'open')
    into v_status
  from public.attendance_month_approvals ama
  where ama.emp_id = p_employee_id
    and ama.month_key = v_month_key
  limit 1
  for update;

  if not found or v_status not in ('submitted', 'reopened') then
    raise exception 'attendance_month_not_in_manager_review' using errcode = '55000';
  end if;

  if public.av2_attendance_month_is_closed(p_employee_id, v_report_date) then
    raise exception 'attendance_month_locked' using errcode = '55000';
  end if;

  if not public.attendance_manager_month_allows_mutation(p_employee_id, v_report_date) then
    raise exception 'attendance_month_not_in_manager_review' using errcode = '55000';
  end if;

  if coalesce(trim(p_fields->>'startTime'), '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     or coalesce(trim(p_fields->>'endTime'), '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'invalid_attendance_time' using errcode = '22023';
  end if;
  v_start_time := trim(p_fields->>'startTime')::time;
  v_end_time := trim(p_fields->>'endTime')::time;
  if v_end_time <= v_start_time then
    raise exception 'invalid_attendance_time_range' using errcode = '22023';
  end if;
  v_total_hours := round((extract(epoch from (v_end_time - v_start_time)) / 3600.0)::numeric, 2);

  v_activity_type := nullif(trim(coalesce(p_fields->>'activityType', '')), '');
  if v_activity_type is null then
    raise exception 'attendance_activity_type_required' using errcode = '22023';
  end if;

  if nullif(trim(coalesce(p_fields->>'sessionNumber', '')), '') is not null then
    if trim(p_fields->>'sessionNumber') !~ '^[1-9][0-9]*$' then
      raise exception 'invalid_attendance_session_number' using errcode = '22023';
    end if;
    v_meeting_no := trim(p_fields->>'sessionNumber')::integer;
  end if;

  if nullif(trim(coalesce(p_fields->>'totalExpenses', '')), '') is not null then
    if trim(p_fields->>'totalExpenses') !~ '^[0-9]+([.][0-9]+)?$' then
      raise exception 'invalid_attendance_expenses' using errcode = '22023';
    end if;
    v_expenses := trim(p_fields->>'totalExpenses')::numeric;
  end if;

  if nullif(trim(coalesce(p_fields->>'kilometers', '')), '') is not null then
    if trim(p_fields->>'kilometers') !~ '^[0-9]+([.][0-9]+)?$' then
      raise exception 'invalid_attendance_kilometers' using errcode = '22023';
    end if;
    v_kilometers := trim(p_fields->>'kilometers')::numeric;
  end if;

  if p_fields ? 'publicTransport' then
    if lower(trim(coalesce(p_fields->>'publicTransport', ''))) not in ('true', 'false') then
      raise exception 'invalid_attendance_public_transport' using errcode = '22023';
    end if;
    v_public_transport := lower(trim(p_fields->>'publicTransport')) = 'true';
  end if;

  if nullif(trim(coalesce(p_fields->>'publicTransportCost', '')), '') is not null then
    if trim(p_fields->>'publicTransportCost') !~ '^[0-9]+([.][0-9]+)?$' then
      raise exception 'invalid_attendance_public_transport_cost' using errcode = '22023';
    end if;
    v_public_transport_cost := trim(p_fields->>'publicTransportCost')::numeric;
  end if;

  if v_public_transport then
    v_kilometers := 0;
  else
    v_public_transport_cost := 0;
  end if;

  if v_activity_type in ('זום', 'מקוון') then
    v_public_transport := false;
    v_public_transport_cost := 0;
    v_kilometers := 0;
  end if;

  if v_report_date >= date '2026-11-01'
     and (coalesce(v_expenses, 0) > 0
          or coalesce(v_kilometers, 0) > 0
          or v_public_transport
          or coalesce(v_public_transport_cost, 0) > 0)
  then
    raise exception 'attendance_nov_cutover_legacy_travel_disabled' using errcode = '22023';
  end if;

  select coalesce(
    nullif(trim(coalesce(u.full_name, '')), ''),
    nullif(trim(coalesce(u.name, '')), ''),
    nullif(trim(coalesce(u.username, '')), ''),
    ''
  )
  into v_manager_name
  from public.users u
  where u.auth_user_id = auth.uid()
    and u.is_active = true
  limit 1;

  perform set_config('app.av2_manager_attendance_write', '1', true);

  insert into public.attendance_records (
    emp_id,
    report_date,
    start_time,
    end_time,
    total_hours,
    activity_type,
    meeting_no,
    authority_name_snapshot,
    school_name_snapshot,
    program_name,
    program_name_snapshot,
    roundtrip_km,
    public_transport,
    public_transport_cost,
    expenses,
    expense_details,
    notes,
    updated_at
  ) values (
    p_employee_id,
    v_report_date,
    v_start_time,
    v_end_time,
    v_total_hours,
    v_activity_type,
    v_meeting_no,
    nullif(trim(coalesce(p_fields->>'municipality', '')), ''),
    nullif(trim(coalesce(p_fields->>'schoolName', '')), ''),
    nullif(trim(coalesce(p_fields->>'programName', '')), ''),
    nullif(trim(coalesce(p_fields->>'programName', '')), ''),
    v_kilometers,
    v_public_transport,
    v_public_transport_cost,
    v_expenses,
    case when v_expenses > 0 then nullif(btrim(p_fields->>'expensesDetails'), '') else null end,
    nullif(trim(coalesce(p_fields->>'notes', '')), ''),
    now()
  )
  returning id into v_record_id;

  insert into public.attendance_manager_record_creates (
    record_id,
    employee_id,
    month_key,
    created_by_user_id,
    created_by_name
  ) values (
    v_record_id,
    p_employee_id,
    v_month_key,
    auth.uid(),
    coalesce(v_manager_name, '')
  );

  return jsonb_build_object(
    'success', true,
    'recordId', v_record_id,
    'employeeId', p_employee_id,
    'monthKey', v_month_key
  );
end;
$$;

create or replace function public.update_payroll_attendance_record(
  p_record_id uuid,
  p_fields jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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

  if v_row.generation_kind is null
     and v_effective_date >= date '2026-11-01'
     and not public.av2_cutover_grandfathered(v_row.id, 'travel'::text)
  then
    if (v_row.report_date < date '2026-11-01'
        and (v_kilometers > 0 or v_public_transport or v_public_transport_cost > 0))
       or (v_kilometers is distinct from coalesce(v_row.roundtrip_km, 0) and v_kilometers > 0)
       or (v_public_transport is distinct from coalesce(v_row.public_transport, false) and v_public_transport)
       or (v_public_transport_cost is distinct from coalesce(v_row.public_transport_cost, 0) and v_public_transport_cost > 0)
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
$$;

-- ---------------------------------------------------------------------------
-- 7. Daily travel 'correct' review fix & signoff/payroll gate alignment
-- ---------------------------------------------------------------------------

create or replace function private.attendance_daily_travel_can_signoff(r attendance_daily_travel_reports)
returns boolean
language sql
stable
set search_path = pg_catalog, public
as $$
  select case
    when r.review_status in ('approved', 'corrected', 'rejected')
         and (r.review_at is null or r.reported_at is null or r.reported_at > r.review_at)
      then false
    when r.review_status = 'rejected' then
      r.context_fingerprint is null
      or r.context_fingerprint is not distinct from private.av2_daily_travel_context_fingerprint(r.emp_id, r.travel_date)
    when r.review_status = 'approved' then
      (r.no_travel is true or public.av2_daily_travel_route_matches(r.emp_id, r.travel_date, r.legs))
      and (r.context_fingerprint is null
           or r.context_fingerprint is not distinct from private.av2_daily_travel_context_fingerprint(r.emp_id, r.travel_date))
    when r.review_status = 'corrected' then
      (r.no_travel is true or public.av2_daily_travel_route_matches(r.emp_id, r.travel_date, r.legs))
      or (r.context_fingerprint is not null
          and r.context_fingerprint is not distinct from private.av2_daily_travel_context_fingerprint(r.emp_id, r.travel_date))
    else false
  end;
$$;

create or replace function public.av2_travel_day_component_conflicts(
  p_emp_id bigint,
  p_date date,
  p_daily_km numeric default null::numeric,
  p_daily_pt numeric default null::numeric,
  p_daily_cancel numeric default null::numeric,
  p_no_travel boolean default null::boolean
)
returns table(
  component text,
  legacy_value numeric,
  daily_value numeric,
  status text,
  resolution_id uuid,
  chosen_source text,
  approved_amount numeric
)
language plpgsql
stable security definer
set search_path = public
as $$
declare
  v_legacy_km numeric := 0;
  v_legacy_pt numeric := 0;
  v_legacy_cancel numeric := 0;
  v_daily public.attendance_daily_travel_reports%rowtype;
  v_km numeric;
  v_pt numeric;
  v_cancel numeric;
  v_no_travel boolean;
  v_has_daily boolean := false;
begin
  if p_emp_id is null or p_date is null or p_date < date '2026-11-01' then
    return;
  end if;

  select legacy_km, legacy_pt, legacy_cancel_minutes
  into v_legacy_km, v_legacy_pt, v_legacy_cancel
  from public.av2_travel_day_legacy_totals(p_emp_id, p_date);

  select * into v_daily
  from public.attendance_daily_travel_reports d
  where d.emp_id = p_emp_id and d.travel_date = p_date;

  v_has_daily := found;
  if not v_has_daily and p_daily_km is null and p_daily_pt is null and p_daily_cancel is null and p_no_travel is null then
    return;
  end if;

  v_no_travel := coalesce(p_no_travel, v_daily.no_travel, false);
  if v_has_daily and v_daily.review_status in ('approved', 'corrected') then
    v_km := coalesce(p_daily_km, v_daily.approved_km, 0);
    v_pt := coalesce(p_daily_pt, v_daily.approved_public_transport_cost, 0);
    v_cancel := coalesce(p_daily_cancel, v_daily.approved_cancellation_minutes, 0);
  elsif v_has_daily and v_daily.review_status = 'rejected' then
    v_km := coalesce(p_daily_km, 0);
    v_pt := coalesce(p_daily_pt, 0);
    v_cancel := coalesce(p_daily_cancel, 0);
  elsif v_has_daily then
    v_km := coalesce(p_daily_km, case when v_no_travel then 0 else v_daily.total_km end, 0);
    v_pt := coalesce(p_daily_pt, case when v_no_travel then 0 else v_daily.public_transport_cost end, 0);
    v_cancel := coalesce(p_daily_cancel, case when v_no_travel then 0 else v_daily.cancellation_minutes end, 0);
  else
    v_km := coalesce(p_daily_km, 0);
    v_pt := coalesce(p_daily_pt, 0);
    v_cancel := coalesce(p_daily_cancel, 0);
  end if;

  if v_no_travel then
    v_km := 0;
    v_pt := 0;
    v_cancel := 0;
  end if;

  return query
  with comps as (
    select * from (values
      ('kilometers'::text, coalesce(v_legacy_km, 0), coalesce(v_km, 0)),
      ('public_transport', coalesce(v_legacy_pt, 0), coalesce(v_pt, 0)),
      ('cancellation', coalesce(v_legacy_cancel, 0), coalesce(v_cancel, 0))
    ) as t(component, legacy_value, daily_value)
  ),
  judged as (
    select
      c.component,
      c.legacy_value,
      c.daily_value,
      case
        when c.legacy_value <= 0.01 and c.daily_value <= 0.01 then 'none'
        when c.legacy_value > 0.01 and c.daily_value <= 0.01 and not v_no_travel then 'legacy_only_with_daily_zero'
        when c.legacy_value > 0.01 and v_no_travel then 'no_travel_vs_legacy'
        when c.legacy_value <= 0.01 and c.daily_value > 0.01 then 'daily_only'
        when public.av2_travel_amounts_compatible(c.legacy_value, c.daily_value) then 'compatible'
        else 'conflict'
      end as status
    from comps c
  )
  select
    j.component,
    j.legacy_value,
    j.daily_value,
    case
      when j.status in ('compatible', 'daily_only', 'none') then j.status
      when r.id is not null then 'resolved'
      else j.status
    end as status,
    r.id,
    r.chosen_source,
    r.approved_amount
  from judged j
  left join public.attendance_travel_payroll_resolutions r
    on r.emp_id = p_emp_id and r.travel_date = p_date and r.component = j.component
  where j.status not in ('none', 'daily_only')
     or r.id is not null;
end;
$$;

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
set search_path = public
as $$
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

  perform pg_advisory_xact_lock(hashtextextended('av2-month|' || p_emp_id || '|' || to_char(p_date, 'YYYY-MM'), 0));
  perform 1 from public.attendance_month_approvals
  where emp_id = p_emp_id and month_key = to_char(p_date, 'YYYY-MM')
  for update;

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

  select count(*)::integer into v_physical_count
  from public.attendance_records a
  where a.emp_id = p_emp_id
    and a.report_date = p_date
    and a.generation_kind is null
    and a.activity_type not in ('זום', 'ביטול זמן')
    and coalesce(a.training_mode::text, 'physical') <> 'online'
    and coalesce(a.operation_meeting_mode, 'physical') <> 'online';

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
$$;

create or replace function public.manager_finalize_attendance_month_review(
  p_employee_id text,
  p_month_key text,
  p_manager_name text,
  p_manager_pdf_sharepoint_url text default null::text,
  p_manager_pdf_sharepoint_item_id text default null::text,
  p_manager_pdf_file_name text default null::text,
  p_manager_pdf_version integer default null::integer,
  p_manager_approved_snapshot jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  v_from date;
  v_to date;
begin
  if coalesce(trim(p_month_key), '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month_key' using errcode = '22023';
  end if;
  if coalesce(trim(p_employee_id), '') !~ '^[0-9]+$' then
    raise exception 'invalid_employee_id' using errcode = '22023';
  end if;
  v_emp_id := trim(p_employee_id)::bigint;
  v_from := (trim(p_month_key) || '-01')::date;
  v_to := (v_from + interval '1 month - 1 day')::date;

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

  if exists (
    select 1
    from public.attendance_daily_travel_reports d
    where d.emp_id = v_emp_id
      and d.travel_date between v_from and v_to
      and public.av2_travel_day_has_unresolved_overlap(d.emp_id, d.travel_date)
  ) then
    raise exception 'attendance_travel_overlap_unresolved' using errcode = '22023';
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
$$;

-- Allow instructor resubmission when a manager previously corrected daily travel
-- (review_status = 'corrected' with current context_fingerprint) even after activities changed.
create or replace function public.av2_submit_attendance_month(
  p_month_key text,
  p_submitted_by_name text default null::text
)
returns public.attendance_month_approvals
language plpgsql
security definer
set search_path = public, private
as $$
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
              d.review_status = 'corrected'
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
$$;

revoke all on function public.av2_submit_attendance_month(text, text) from public, anon;
grant execute on function public.av2_submit_attendance_month(text, text) to authenticated;

