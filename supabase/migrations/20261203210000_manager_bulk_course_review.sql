-- Exact single-meeting matches only. Reuse the existing individual write gate.
create function public.manager_bulk_course_review(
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
      and not exists (select from public.attendance_travel_compensations t
        where t.source_attendance_record_id = r.id and (t.generated_attendance_record_id is not null
          or t.calculation_status <> 'resolved' or coalesce(t.calculated_cancellation_minutes, 0) <> 0
          or coalesce(t.final_cancellation_minutes, 0) <> 0))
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
