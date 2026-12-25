-- Service-only read for the payroll summary email: delivery state and the approved
-- bonuses total linked to this payroll transfer. Tables stay closed to direct reads.

create or replace function public.get_payroll_summary_context(
  p_dispatch_id uuid,
  p_employee_id text,
  p_month_key text
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'summary_mailed_at', d.summary_mailed_at,
    'bonus_total', coalesce((
      select sum(b.amount)
      from public.attendance_course_bonuses b
      where b.emp_id::text = d.employee_id
        and b.month_key = d.month_key
        and b.decision = 'approved'
        and b.payroll_approval_id = d.approval_id
    ), 0)
  )
  from public.payroll_attendance_dispatches d
  where d.id = p_dispatch_id
    and d.employee_id = p_employee_id
    and d.month_key = p_month_key;
$$;

revoke all on function public.get_payroll_summary_context(uuid, text, text) from public, anon, authenticated;
grant execute on function public.get_payroll_summary_context(uuid, text, text) to service_role;
