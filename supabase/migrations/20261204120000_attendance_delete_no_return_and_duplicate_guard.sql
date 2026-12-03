-- Manager deletion removes the record without returning the month to the instructor,
-- and exact duplicate attendance records are rejected at the database level.
-- The duplicate check covers every report date (including existing November rows) and never modifies or removes existing rows.

CREATE OR REPLACE FUNCTION public.delete_manager_attendance_record(p_record_id uuid, p_expected_updated_at timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_record public.attendance_records%rowtype;
  v_month public.attendance_month_approvals%rowtype;
  v_month_key text;
  v_physical boolean;
begin
  if auth.uid() is null or coalesce(public.app_current_role(),'') not in ('activities_manager','admin') then
    raise exception 'attendance_manager_delete_denied' using errcode='42501';
  end if;
  select * into v_record from public.attendance_records where id=p_record_id;
  if not found or not public.attendance_manager_can_review_employee(v_record.emp_id) then
    raise exception 'attendance_manager_delete_denied' using errcode='42501';
  end if;
  v_month_key := to_char(v_record.report_date,'YYYY-MM');
  perform pg_advisory_xact_lock(hashtextextended('av2-month|'||v_record.emp_id||'|'||v_month_key,0));
  select * into v_month from public.attendance_month_approvals
    where emp_id=v_record.emp_id and month_key=v_month_key for update;
  if (public.app_current_role() <> 'admin' and (v_month.status is null or v_month.status not in ('submitted','reopened')))
     or coalesce(v_month.status,'open') = 'locked'
     or v_month.manager_approved_at is not null
     or public.av2_attendance_month_is_closed(v_record.emp_id,v_record.report_date)
     or exists (select 1 from public.payroll_control_approvals
       where employee_id=v_record.emp_id::text and month_key=v_month_key) then
    raise exception 'attendance_manager_delete_month_protected' using errcode='55000';
  end if;
  -- Recheck after taking locks; never delete a changed or generated record.
  perform 1 from public.attendance_records
    where id=p_record_id and emp_id=v_record.emp_id
      and report_date=v_record.report_date and updated_at = p_expected_updated_at
      and updated_at is not distinct from v_record.updated_at
    for update;
  if not found then
    raise exception 'attendance_manager_delete_record_changed' using errcode='55000';
  end if;
  if v_record.generation_kind is not null or v_record.source_attendance_record_id is not null
     or v_record.activity_type='הוצאות'
     or exists (select 1 from public.attendance_manager_record_reviews
       where record_id=p_record_id and status='approved'
         and approved_record_updated_at = v_record.updated_at) then
    raise exception 'attendance_manager_delete_record_protected' using errcode='55000';
  end if;
  v_physical := v_record.report_date >= date '2026-11-01'
    and v_record.activity_type not in ('זום','ביטול זמן')
    and coalesce(v_record.training_mode::text,'physical')<>'online'
    and coalesce(v_record.operation_meeting_mode,'physical')<>'online';
  insert into private.attendance_manager_record_deletions
    (record_id,employee_id,report_date,deleted_by,snapshot)
    values (p_record_id,v_record.emp_id,v_record.report_date,auth.uid(),
      jsonb_build_object('record',to_jsonb(v_record),
        'attachments',(select coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb) from public.attendance_record_attachments a where a.record_id=p_record_id),
        'corrections',(select coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb) from public.attendance_record_correction_audit a where a.record_id=p_record_id),
        'linked_records',(select coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb) from public.attendance_records a where a.source_attendance_record_id=p_record_id or (v_physical and a.emp_id=v_record.emp_id and a.report_date=v_record.report_date and a.generation_kind='daily_travel_cancellation')),
        'travel',(select to_jsonb(d) from public.attendance_daily_travel_reports d where v_physical and d.emp_id=v_record.emp_id and d.travel_date=v_record.report_date),
        'travel_compensation',(select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) from public.attendance_travel_compensations t where t.source_attendance_record_id=p_record_id)));
  perform set_config('app.av2_manager_delete_keep_travel','1',true);
  delete from public.attendance_records where id=p_record_id;
  perform set_config('app.av2_manager_delete_keep_travel','',true);
  if not found then raise exception 'attendance_manager_delete_record_changed' using errcode='55000'; end if;
  return jsonb_build_object('deleted',true,'recordId',p_record_id,'reopened',false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.av2_mark_daily_travel_after_attendance_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF OLD.generation_kind IS NOT NULL
     OR OLD.report_date < DATE '2026-11-01'
     OR OLD.activity_type IN ('זום','ביטול זמן')
     OR COALESCE(OLD.training_mode::text,'physical')='online'
     OR COALESCE(OLD.operation_meeting_mode,'physical')='online'
  THEN
    RETURN OLD;
  END IF;

  -- A manager deletion never sends the month back to the instructor. When
  -- other physical reports remain on the day, keep the (already retracted,
  -- pending-review) travel report so the manager can review it explicitly.
  IF COALESCE(current_setting('app.av2_manager_delete_keep_travel', true), '') = '1'
     AND EXISTS (
       SELECT 1 FROM public.attendance_records a
       WHERE a.emp_id = OLD.emp_id AND a.report_date = OLD.report_date
         AND a.generation_kind IS NULL AND a.activity_type NOT IN ('זום','ביטול זמן')
         AND COALESCE(a.training_mode::text,'physical') <> 'online'
         AND COALESCE(a.operation_meeting_mode,'physical') <> 'online'
     )
  THEN
    RETURN OLD;
  END IF;

  -- The existing attendance-change trigger first retracts approved travel.
  -- Keep an audit trace of deletion, but never keep the obsolete trip in reports.
  INSERT INTO public.attendance_daily_travel_audit (
    emp_id,travel_date,previous_status,previous_approved_km,
    previous_approved_cancellation_minutes,
    previous_approved_public_transport_cost,reason,actor
  )
  SELECT d.emp_id,d.travel_date,d.review_status,d.approved_km,
    d.approved_cancellation_minutes,d.approved_public_transport_cost,
    'attendance_deleted_travel_removed',auth.uid()
  FROM public.attendance_daily_travel_reports d
  WHERE d.emp_id=OLD.emp_id AND d.travel_date=OLD.report_date;

  DELETE FROM public.attendance_daily_travel_reports d
  WHERE d.emp_id=OLD.emp_id AND d.travel_date=OLD.report_date;

  PERFORM set_config('app.av2_compensation_write','1',true);

  -- Prevent an orphaned day-level approved payable from being counted in wages.
  DELETE FROM public.attendance_records a
  WHERE a.emp_id=OLD.emp_id AND a.report_date=OLD.report_date
    AND a.generation_kind='daily_travel_cancellation';

  -- Independent/manual attendance is not linked to this daily chain.
  -- Source-linked legacy compensation is removed by the existing FK cascade.
  -- Do not delete another attendance record merely because its date matches.

  RETURN OLD;
END;
$function$;

create or replace function public.av2_reject_exact_duplicate_attendance_record()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_key text;
begin
  if new.generation_kind is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' and (
    new.emp_id is not distinct from old.emp_id
    and new.report_date is not distinct from old.report_date
    and new.start_time is not distinct from old.start_time
    and new.end_time is not distinct from old.end_time
    and new.activity_type is not distinct from old.activity_type
    and new.activity_row_id is not distinct from old.activity_row_id
    and new.school_id is not distinct from old.school_id
    and new.course_business_identity is not distinct from old.course_business_identity
    and new.activity_name_snapshot is not distinct from old.activity_name_snapshot
    and old.generation_kind is null
  ) then
    return new;
  end if;
  v_key := concat_ws('|', new.emp_id, new.report_date,
    coalesce(new.start_time, time '00:00'), coalesce(new.end_time, time '00:00'),
    coalesce(new.activity_type, ''), coalesce(new.activity_row_id, ''), coalesce(new.school_id, -1),
    coalesce(new.course_business_identity::text, ''), coalesce(btrim(new.activity_name_snapshot), ''));
  perform pg_advisory_xact_lock(hashtextextended('av2-attendance-exact-duplicate|' || v_key, 0));
  if exists (
    select 1 from public.attendance_records r
    where r.id is distinct from new.id
      and r.generation_kind is null
      and r.emp_id is not distinct from new.emp_id
      and r.report_date is not distinct from new.report_date
      and coalesce(r.start_time, time '00:00') = coalesce(new.start_time, time '00:00')
      and coalesce(r.end_time, time '00:00') = coalesce(new.end_time, time '00:00')
      and coalesce(r.activity_type, '') = coalesce(new.activity_type, '')
      and coalesce(r.activity_row_id, '') = coalesce(new.activity_row_id, '')
      and coalesce(r.school_id, -1) = coalesce(new.school_id, -1)
      and coalesce(r.course_business_identity::text, '') = coalesce(new.course_business_identity::text, '')
      and coalesce(btrim(r.activity_name_snapshot), '') = coalesce(btrim(new.activity_name_snapshot), '')
  ) then
    raise exception 'duplicate key value violates unique constraint "attendance_records_no_exact_duplicate_v1"'
      using errcode = '23505', detail = 'An identical attendance record already exists.';
  end if;
  return new;
end;
$$;

revoke all on function public.av2_reject_exact_duplicate_attendance_record() from public, anon, authenticated;

drop trigger if exists zy_reject_exact_duplicate_attendance_record on public.attendance_records;
create trigger zy_reject_exact_duplicate_attendance_record
  before insert or update on public.attendance_records
  for each row execute function public.av2_reject_exact_duplicate_attendance_record();
