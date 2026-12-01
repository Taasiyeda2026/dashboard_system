-- Allow an activities manager to delete a source attendance record in their own team.
-- Keep the existing month submission, payroll, record approval and travel lifecycle gates.
create table if not exists private.attendance_manager_record_deletions (
  record_id uuid primary key,
  employee_id bigint not null,
  report_date date not null,
  deleted_by uuid not null,
  deleted_at timestamptz not null default now(),
  snapshot jsonb not null
);
alter table private.attendance_manager_record_deletions enable row level security;
revoke all on private.attendance_manager_record_deletions from public, anon, authenticated;

create or replace function public.delete_manager_attendance_record(p_record_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_record public.attendance_records%rowtype;
  v_month public.attendance_month_approvals%rowtype;
  v_month_key text;
  v_reopened boolean := false;
  v_physical boolean;
begin
  if auth.uid() is null or coalesce(public.app_current_role(),'') <> 'activities_manager' then
    raise exception 'attendance_manager_delete_denied' using errcode='42501';
  end if;
  select * into v_record from public.attendance_records where id=p_record_id;
  if not found or not public.attendance_manager_can_review_employee(v_record.emp_id) then
    raise exception 'attendance_manager_delete_denied' using errcode='42501';
  end if;
  v_month_key := to_char(v_record.report_date,'YYYY-MM');
  select * into v_month from public.attendance_month_approvals
    where emp_id=v_record.emp_id and month_key=v_month_key for update;
  if not found or v_month.status is distinct from 'submitted'
     or v_month.manager_approved_at is not null
     or public.av2_attendance_month_is_closed(v_record.emp_id,v_record.report_date)
     or exists (select 1 from public.payroll_control_approvals
       where employee_id=v_record.emp_id::text and month_key=v_month_key) then
    raise exception 'attendance_manager_delete_month_protected' using errcode='55000';
  end if;
  -- Recheck after taking locks; never delete a changed or generated record.
  perform 1 from public.attendance_records
    where id=p_record_id and emp_id=v_record.emp_id
      and report_date=v_record.report_date and updated_at is not distinct from v_record.updated_at
    for update;
  if not found then
    raise exception 'attendance_manager_delete_record_changed' using errcode='55000';
  end if;
  if v_record.generation_kind is not null or v_record.source_attendance_record_id is not null
     or v_record.activity_type='הוצאות'
     or exists (select 1 from public.attendance_manager_record_reviews
       where record_id=p_record_id and status='approved') then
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
  delete from public.attendance_records where id=p_record_id;
  if not found then raise exception 'attendance_manager_delete_record_changed' using errcode='55000'; end if;
  -- The existing deletion triggers invalidate/remove daily travel. Return the
  -- month for correction only when physical reports remain on that day.
  if v_physical and exists (
    select 1 from public.attendance_records a where a.emp_id=v_record.emp_id
      and a.report_date=v_record.report_date and a.generation_kind is null
      and a.activity_type not in ('זום','ביטול זמן')
      and coalesce(a.training_mode::text,'physical')<>'online'
      and coalesce(a.operation_meeting_mode,'physical')<>'online'
  ) then
    perform public.manager_return_attendance_month_for_correction(
      v_record.emp_id::text,v_month_key,'מחיקת רשומת נוכחות – נדרש עדכון דיווח נסיעות ליום הפעילות');
    v_reopened := true;
  end if;
  return jsonb_build_object('deleted',true,'recordId',p_record_id,'reopened',v_reopened);
end;
$$;
revoke all on function public.delete_manager_attendance_record(uuid) from public, anon, authenticated;
grant execute on function public.delete_manager_attendance_record(uuid) to authenticated;
