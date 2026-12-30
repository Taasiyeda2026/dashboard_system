CREATE OR REPLACE FUNCTION central_poster_private.activity_in_scope(a activities, program_slug text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select a.activity_season = central_poster_private.active_activity_season()
    and exists (
      select 1
      from central_poster_private.program_activities m
      where m.program = program_slug
        and m.gefen_number = coalesce(nullif(btrim(a.gefen_number), ''), nullif(btrim(a.activity_no::text), ''))
        and m.season = a.activity_season
    );
$function$;

CREATE OR REPLACE FUNCTION central_poster_private.activity_program(a activities, p_programs text[])
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select m.program
  from central_poster_private.program_activities m
  where a.activity_season = central_poster_private.active_activity_season()
    and m.gefen_number = coalesce(nullif(btrim(a.gefen_number), ''), nullif(btrim(a.activity_no::text), ''))
    and m.season = a.activity_season
    and m.program = any(p_programs)
  order by array_position(p_programs, m.program)
  limit 1
$function$;

CREATE OR REPLACE FUNCTION public.poster_instructor_codes(p_action text DEFAULT 'list'::text, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  actor public.users;
  v_season text := central_poster_private.active_activity_season();
  v_instructors jsonb;
begin
  if auth.uid() is null then
    return jsonb_build_object('error', 'denied');
  end if;
  if p_action is distinct from 'list' or jsonb_typeof(p) is distinct from 'object' or octet_length(p::text) > 2048 then
    return jsonb_build_object('error', 'invalid');
  end if;

  select u.* into actor
  from public.users u
  where u.auth_user_id = auth.uid()
    and u.is_active is true
    and u.role::text in ('admin', 'activities_manager')
    and (select count(*) from public.users linked where linked.auth_user_id = auth.uid()) = 1;

  if actor.user_id is null then
    return jsonb_build_object('error', 'denied');
  end if;

  if actor.role::text = 'activities_manager' and exists (
    select 1 from public.users u
    where u.is_active is true
      and u.role::text = 'activities_manager'
      and u.user_id is distinct from actor.user_id
      and central_poster_private.activity_manager_key(central_poster_private.manager_name(u)) =
          central_poster_private.activity_manager_key(central_poster_private.manager_name(actor))
  ) then
    return jsonb_build_object('role', actor.role::text, 'season', v_season, 'instructors', '[]'::jsonb);
  end if;

  with active_programs as (
    select pa.program, pa.gefen_number, pa.season
    from central_poster_private.program_activities pa
    where pa.season = v_season
      and (
        pa.program = 'spacetech'
        or exists (
          select 1 from central_poster_private.program_rollout r
          where r.program = pa.program
            and r.cloud_enabled is true
            and r.modules->>'poster' = 'true'
        )
      )
  ),
  scoped_instructors as (
    select
      u.user_id::text as user_id,
      u.emp_id::text as emp_id,
      coalesce(
        nullif(btrim(to_jsonb(u)->>'full_name'), ''),
        nullif(btrim(to_jsonb(u)->>'name'), ''),
        nullif(btrim(to_jsonb(u)->>'username'), ''),
        u.user_id::text
      ) as display_name
    from public.users u
    where u.is_active is true
      and u.role::text = 'instructor'
      and (
        actor.role::text = 'admin'
        or exists (
          select 1
          from public.contacts_instructors ci
          where nullif(btrim(u.emp_id::text), '') is not null
            and btrim(ci.emp_id::text) = btrim(u.emp_id::text)
            and lower(btrim(ci.direct_manager)) = lower(central_poster_private.manager_name(actor))
            and lower(btrim(coalesce(ci.active::text, ''))) not in ('no', 'false', '0', 'לא')
        )
      )
  ),
  enriched as (
    select
      si.user_id,
      si.display_name,
      central_poster_private.ensure_instructor_code(si.user_id) as code,
      (
        select count(distinct ap.program)
        from public.activities a
        join active_programs ap
          on ap.gefen_number = coalesce(nullif(btrim(a.gefen_number), ''), nullif(btrim(a.activity_no::text), ''))
         and ap.season = a.activity_season
        where a.activity_season = v_season
          and central_poster_private.activity_member(a, si.emp_id)
          and (actor.role::text = 'admin' or central_poster_private.can_manage_activity(a, actor))
      )::integer as course_count,
      (
        select count(distinct a.row_id)
        from public.activities a
        join active_programs ap
          on ap.gefen_number = coalesce(nullif(btrim(a.gefen_number), ''), nullif(btrim(a.activity_no::text), ''))
         and ap.season = a.activity_season
        where a.activity_season = v_season
          and central_poster_private.activity_member(a, si.emp_id)
          and (actor.role::text = 'admin' or central_poster_private.can_manage_activity(a, actor))
      )::integer as activity_count
    from scoped_instructors si
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'userId', e.user_id,
      'name', e.display_name,
      'code', e.code,
      'courseCount', e.course_count,
      'activityCount', e.activity_count
    )
    order by e.display_name, e.user_id
  ), '[]'::jsonb)
  into v_instructors
  from enriched e;

  return jsonb_build_object(
    'role', actor.role::text,
    'season', v_season,
    'instructors', v_instructors
  );
end
$function$;
