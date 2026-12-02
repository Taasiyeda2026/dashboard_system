-- Application clients already submit through the guarded RPC.
revoke insert, update, delete, truncate on public.attendance_month_approvals
  from public, anon, authenticated;

do $migration$
declare
  definition text := pg_get_functiondef('public.av2_submit_attendance_month(text,text)'::regprocedure);
  before_read constant text := '  perform 1
  from public.attendance_records';
  guarded_read constant text := $guard$
  select * into saved from public.attendance_month_approvals
  where emp_id=v_emp and month_key=p_month_key
  for update;

  if saved.manager_approved_at is not null or saved.status = 'locked'
     or exists (
       select 1 from public.payroll_control_approvals a
       where a.employee_id=v_emp::text and a.month_key=p_month_key
     ) then
    raise exception 'attendance_month_locked' using errcode='55000';
  end if;
  if saved.status = 'submitted' then return saved; end if;
  if not public.av2_can_write_month((p_month_key || '-01')::date) then
    raise exception 'attendance_month_not_open_for_submission' using errcode='55000';
  end if;

  perform 1
  from public.attendance_records$guard$;
  before_return constant text := '        updated_at=now()
  returning * into saved;';
  guarded_return constant text := $guard$        updated_at=now()
    where attendance_month_approvals.status in ('open','reopened')
      and attendance_month_approvals.manager_approved_at is null
  returning * into saved;

  if not found then
    select * into saved from public.attendance_month_approvals
    where emp_id=v_emp and month_key=p_month_key and status='submitted'
      and manager_approved_at is null;
    if not found then
      raise exception 'attendance_month_locked' using errcode='55000';
    end if;
  end if;$guard$;
begin
  if strpos(definition,before_read)=0 or strpos(definition,before_return)=0 then
    raise exception 'attendance_submission_definition_changed';
  end if;
  execute replace(replace(definition,before_read,guarded_read),before_return,guarded_return);
end
$migration$;

do $migration$
declare
  definition text := pg_get_functiondef('public.delete_manager_attendance_record(uuid)'::regprocedure);
  old_check constant text := $old$where record_id=p_record_id and status='approved')$old$;
  new_check constant text := $new$where record_id=p_record_id and status='approved'
         and approved_record_updated_at = v_record.updated_at)$new$;
begin
  if strpos(definition,old_check)=0 then
    raise exception 'attendance_delete_definition_changed';
  end if;
  execute replace(definition,old_check,new_check);
end
$migration$;

-- Match the month-then-record lock order used by deletion and monthly signoff.
do $migration$
declare
  definition text := pg_get_functiondef('public.set_manager_attendance_record_review(uuid,boolean)'::regprocedure);
  anchor constant text := '  if not public.attendance_manager_month_allows_mutation(v_row.emp_id, v_row.report_date) then';
  locks constant text := $locks$  perform 1 from public.attendance_month_approvals
  where emp_id=v_row.emp_id and month_key=to_char(v_row.report_date,'YYYY-MM') for update;
  select * into v_row from public.attendance_records ar
  where ar.id=p_record_id and ar.emp_id=v_row.emp_id and ar.report_date=v_row.report_date
  for update;
  if not found then
    raise exception 'attendance_record_changed' using errcode='55000';
  end if;

$locks$;
begin
  if strpos(definition,anchor)=0 then raise exception 'attendance_review_definition_changed'; end if;
  execute replace(definition,anchor,locks || anchor);
end
$migration$;

-- Serialize scoped corrections against review/signoff. A date correction
-- must also pass the existing month gate for its destination.
do $migration$
declare
  definition text := pg_get_functiondef('public.update_payroll_attendance_record(uuid,jsonb)'::regprocedure);
  anchor constant text := '  if not public.attendance_manager_month_allows_mutation(v_row.emp_id, v_row.report_date) then';
  locks constant text := $locks$  if v_role in ('activities_manager','manager','instructor_manager') then
    perform 1 from public.attendance_month_approvals
    where emp_id=v_row.emp_id and month_key in (
      to_char(v_row.report_date,'YYYY-MM'),
      to_char((p_fields->>'attendanceDate')::date,'YYYY-MM')
    )
    order by month_key for update;
    if p_fields ? 'attendanceDate' and not public.attendance_manager_month_allows_mutation(
      v_row.emp_id,(p_fields->>'attendanceDate')::date
    ) then
      raise exception 'attendance_month_not_submitted_for_manager_mutation' using errcode='22023';
    end if;
  end if;

$locks$;
  before_update constant text := '  where ar.id = p_record_id
  returning * into v_row;';
  guarded_update constant text := $guard$  where ar.id = p_record_id and ar.updated_at is not distinct from v_row.updated_at
  returning * into v_row;
  if not found then
    raise exception 'attendance_record_changed' using errcode='55000';
  end if;$guard$;
begin
  if strpos(definition,anchor)=0 or strpos(definition,before_update)=0 then
    raise exception 'attendance_correction_definition_changed';
  end if;
  execute replace(replace(definition,anchor,locks || anchor),before_update,guarded_update);
end
$migration$;

-- Reuse the signature RPC's route predicate when displaying its blockers.
do $migration$
declare
  definition text := pg_get_functiondef('public.av2_list_daily_travel_for_review(bigint[],date,date)'::regprocedure);
  anchor constant text := $field$    'approved_km',d.approved_km,$field$;
  readiness constant text := $field$    'eligible_for_signoff',d.review_status in ('approved','corrected')
      and (d.no_travel is true or public.av2_daily_travel_route_matches(d.emp_id,d.travel_date,d.legs)),
$field$;
begin
  if strpos(definition,anchor)=0 then raise exception 'attendance_travel_list_definition_changed'; end if;
  execute replace(definition,anchor,readiness || anchor);
end
$migration$;
