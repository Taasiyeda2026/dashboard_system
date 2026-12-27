-- Closing preserves the assignment. A second write would violate guard_write().
-- Restore still goes through the normal sensitive-change check.
create or replace function public.scheduling_revalidate_assignment_after_activity_change()
returns trigger
language plpgsql
security definer
set search_path=public
as $$
begin
  if pg_trigger_depth() > 1 then return new; end if;
  if new.status = 'סגור' then return new; end if;
  if not public.scheduling_assignment_sensitive_changed(old, new) then return new; end if;
  perform public.scheduling_apply_course_assignment_revalidation(new.row_id, 'activity_requirements_changed');
  return new;
end
$$;
