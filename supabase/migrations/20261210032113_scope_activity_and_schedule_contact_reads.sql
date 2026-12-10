-- The dashboard and attendance clients read activities after authentication.
-- Public catalog and token-gated integrations use their own relations or RPCs.
drop policy if exists activities_select_public on public.activities;
revoke select on table public.activities from public, anon;

-- Keep the existing authenticated activity policies. This change only closes
-- the anonymous path, including any future column grant under those policies.
create policy activities_require_authenticated_reader
on public.activities
as restrictive
for select
to public
using ((select auth.uid()) is not null or current_user not in ('anon', 'authenticated'));

-- Operations needs the directory for schedule printing. Instructors only need
-- contacts for their own summer assignments, including secondary assignments.
drop policy if exists instructor_schedule_print_contacts_select_authenticated
on public.instructor_schedule_print_contacts;

create policy instructor_schedule_print_contacts_select_scoped
on public.instructor_schedule_print_contacts
for select
to authenticated
using (
  exists (
    select 1
    from public.get_current_app_user() as actor
    where actor.is_active
      and (
        actor.role = 'admin'
        or (select public.app_has_permission('view_operations_management'))
        or (
          actor.role = 'instructor'
          and instructor_schedule_print_contacts.active
          and instructor_schedule_print_contacts.season = 'summer_2026'
          and exists (
            select 1
            from public.activities as activity
            where activity.activity_season in ('summer_2026', 'summer')
              and lower(btrim(coalesce(activity.status, ''))) not in (
                'בוטל', 'מבוטל', 'נמחק', 'cancelled', 'canceled', 'deleted'
              )
              and (
                activity.emp_id::text = any(array[actor.user_id, nullif(actor.emp_id, '')])
                or activity.emp_id_2 = any(array[actor.user_id, nullif(actor.emp_id, '')])
              )
              and lower(btrim(activity.school)) = lower(btrim(instructor_schedule_print_contacts.school))
              and lower(btrim(coalesce(activity.authority, ''))) =
                lower(btrim(coalesce(instructor_schedule_print_contacts.authority, '')))
          )
        )
      )
  )
);
