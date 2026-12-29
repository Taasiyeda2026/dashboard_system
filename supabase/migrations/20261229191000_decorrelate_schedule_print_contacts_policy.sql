-- Same access rule as 20261210032113, evaluated once per statement.
-- The correlated EXISTS rescanned public.activities, under its own RLS, for
-- every contact row and exceeded the statement timeout for instructors.
-- The activities lookup stays inside the policy so activities RLS still applies.
alter policy instructor_schedule_print_contacts_select_scoped
on public.instructor_schedule_print_contacts
using (
  (select exists (
    select 1
    from public.get_current_app_user() as actor
    where actor.is_active
      and (
        actor.role = 'admin'
        or (select public.app_has_permission('view_operations_management'))
      )
  ))
  or (
    instructor_schedule_print_contacts.active
    and instructor_schedule_print_contacts.season = 'summer_2026'
    and (
      lower(btrim(instructor_schedule_print_contacts.school)),
      lower(btrim(coalesce(instructor_schedule_print_contacts.authority, '')))
    ) in (
      select
        lower(btrim(activity.school)),
        lower(btrim(coalesce(activity.authority, '')))
      from public.get_current_app_user() as actor
      join public.activities as activity
        on (
          activity.emp_id::text = any(array[actor.user_id, nullif(actor.emp_id, '')])
          or activity.emp_id_2 = any(array[actor.user_id, nullif(actor.emp_id, '')])
        )
      where actor.is_active
        and actor.role = 'instructor'
        and activity.activity_season in ('summer_2026', 'summer')
        and lower(btrim(coalesce(activity.status, ''))) not in (
          'בוטל', 'מבוטל', 'נמחק', 'cancelled', 'canceled', 'deleted'
        )
    )
  )
);
