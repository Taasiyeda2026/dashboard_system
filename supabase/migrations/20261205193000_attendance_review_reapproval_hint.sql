-- Expose a display hint through the existing, manager-scoped review read.
create or replace function public.get_attendance_review_records(
  p_employee_ids bigint[], p_from_date date, p_to_date date
)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, public
as $$
  select coalesce(jsonb_agg(
    to_jsonb(r) || jsonb_build_object(
      'record_updated_at', a.updated_at,
      'review_requires_reapproval', exists (
        select 1
        from public.attendance_manager_record_reviews review
        where review.record_id = a.id
          and review.status = 'approved'
          and review.approved_record_updated_at is distinct from a.updated_at
      )
    )
    order by r.attendance_date, r.start_time, r.record_id
  ), '[]'::jsonb)
  from public.get_payroll_attendance_records(p_employee_ids, p_from_date, p_to_date) r
  left join public.attendance_records a on a.id = r.record_id
  where public.app_current_role() in ('admin', 'operation_manager', 'finance')
     or public.attendance_manager_can_review_employee(r.employee_id::bigint);
$$;

-- Instructors can see the review state of their own source reports.
create function public.av2_my_attendance_record_review_states(p_from_date date, p_to_date date)
returns table (record_id uuid, review_state text)
language sql stable security definer
set search_path = pg_catalog, public
as $$
  select a.id, case
    when review.approved_record_updated_at = a.updated_at then 'approved'
    when review.record_id is not null then 'reapproval'
    else 'pending'
  end
  from public.attendance_records a
  left join public.attendance_manager_record_reviews review
    on review.record_id = a.id and review.status = 'approved'
  where a.report_date between p_from_date and p_to_date
    and a.generation_kind is null
    and exists (
      select 1 from public.users u
      where u.emp_id::text = a.emp_id::text and u.auth_user_id = auth.uid() and u.is_active = true
    );
$$;
revoke all on function public.av2_my_attendance_record_review_states(date, date) from public, anon;
grant execute on function public.av2_my_attendance_record_review_states(date, date) to authenticated;
