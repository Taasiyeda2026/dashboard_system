-- Module-specific denial; never change the user's global role.
create or replace function activity_workflow.idea_caller_allowed() returns boolean language sql stable security definer set search_path = '' as $$
 select auth.uid() is not null and exists (select 1 from public.users u where u.auth_user_id=auth.uid() and u.is_active and u.user_id <> '6000')
$$;
create or replace function activity_workflow.idea_manager_is_instructor(p_activity_id bigint) returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.activities a where a.id=p_activity_id and public.activity_idea_norm(a.activity_manager)<>'' and (public.activity_idea_norm(a.activity_manager) in (public.activity_idea_norm(a.instructor_name),public.activity_idea_norm(a.instructor_name_2)) or exists(select 1 from public.users u where public.activity_idea_norm(coalesce(nullif(btrim(u.full_name),''),nullif(btrim(u.name),''),u.username))=public.activity_idea_norm(a.activity_manager) and public.activity_idea_involved(a.id,u.user_id))))
$$;
revoke all on function activity_workflow.idea_caller_allowed() from public,anon;
revoke all on function activity_workflow.idea_manager_is_instructor(bigint) from public,anon;
grant execute on function activity_workflow.idea_caller_allowed() to authenticated;
grant execute on function activity_workflow.idea_manager_is_instructor(bigint) to authenticated;
CREATE OR REPLACE FUNCTION public.activity_idea_approver(p_activity_id bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select activity_workflow.idea_caller_allowed() and not activity_workflow.idea_manager_is_instructor(p_activity_id) and exists (select 1 from public.activity_idea_settings s where s.activity_id = p_activity_id and s.is_required)
    and public.app_current_user_id() in (select public.activity_idea_approver_ids(p_activity_id))
$function$;

CREATE OR REPLACE FUNCTION public.activity_idea_approver_ids(p_activity_id bigint)
 RETURNS SETOF text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with mgr as (
    select u.user_id from public.users u join public.activities a on a.id = p_activity_id
    where u.is_active and u.user_id <> '6000' and u.role in ('admin','activities_manager','domain_manager','operation_manager') and not activity_workflow.idea_manager_is_instructor(p_activity_id)
      and public.activity_idea_norm(a.activity_manager) <> ''
      and public.activity_idea_norm(coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.name), ''), nullif(btrim(u.username), '')))
          = public.activity_idea_norm(a.activity_manager)
      and not public.activity_idea_involved(p_activity_id, u.user_id)
  )
  select user_id from mgr
  union all
  select u.user_id from public.users u
  where u.is_active and u.user_id <> '6000' and u.role = 'operation_manager' and not activity_workflow.idea_manager_is_instructor(p_activity_id) and not exists (select 1 from mgr)
    and not public.activity_idea_involved(p_activity_id, u.user_id)
$function$;

CREATE OR REPLACE FUNCTION public.activity_idea_assigned(p_activity_id bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select activity_workflow.idea_caller_allowed() and not activity_workflow.idea_manager_is_instructor(p_activity_id) and exists (
    select 1
    from public.users u
    join public.activities a on a.id = p_activity_id
    where u.auth_user_id = auth.uid() and u.is_active and u.role = 'instructor'
      and (a.emp_id::text = any(array[u.user_id, nullif(u.emp_id, '')])
           or a.emp_id_2::text = any(array[u.user_id, nullif(u.emp_id, '')]))
  )
$function$;

CREATE OR REPLACE FUNCTION public.activity_idea_can_read(p_activity_id bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select activity_workflow.idea_caller_allowed() and not activity_workflow.idea_manager_is_instructor(p_activity_id) and exists (
    select 1 from public.activity_idea_settings s
    join public.activities a on a.id = s.activity_id
    where s.activity_id = p_activity_id and a.activity_season = 'school_2027'
  ) and (
    public.activity_idea_is_admin()
    or (exists (select 1 from public.activity_idea_settings s where s.activity_id = p_activity_id and s.is_required)
        and (public.activity_idea_approver(p_activity_id) or public.activity_idea_assigned(p_activity_id)))
  )
$function$;

CREATE OR REPLACE FUNCTION public.activity_idea_config_options()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not activity_workflow.idea_caller_allowed() or not public.activity_allowed('can_edit_direct') then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'templates', coalesce((select jsonb_agg(jsonb_build_object('template_key', template_key, 'label', label) order by label)
      from public.activity_idea_templates), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.activity_idea_reviewer(p_activity_id bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select activity_workflow.idea_caller_allowed() and not activity_workflow.idea_manager_is_instructor(p_activity_id) and exists (select 1 from public.activity_idea_settings s where s.activity_id = p_activity_id)
    and (public.activity_idea_is_admin() or public.activity_idea_approver(p_activity_id))
$function$;

CREATE OR REPLACE FUNCTION public.activity_ideas_access()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid := auth.uid(); is_admin boolean; v_role text;
begin
  if not activity_workflow.idea_caller_allowed() then return jsonb_build_object('instructor', false, 'approver', false, 'tracker', false, 'configurator', false, 'pending_mail', 0); end if;
  is_admin := public.activity_idea_is_admin();
  v_role := public.app_current_role();
  return jsonb_build_object(
    'instructor', exists (select 1 from public.activity_idea_settings s join public.activities a on a.id = s.activity_id
      where s.is_required and not activity_workflow.idea_manager_is_instructor(s.activity_id) and a.activity_season = 'school_2027' and public.activity_idea_assigned(s.activity_id)),
    'approver', exists (select 1 from public.activity_idea_settings s join public.activities a on a.id = s.activity_id
      where s.is_required and not activity_workflow.idea_manager_is_instructor(s.activity_id) and a.activity_season = 'school_2027'
        and (is_admin or public.activity_idea_approver(s.activity_id))),
    'tracker', is_admin or v_role = 'operation_manager' or exists (select 1 from public.activity_idea_settings s
      where s.is_required and public.activity_idea_approver(s.activity_id)),
    'configurator', public.activity_allowed('can_edit_direct'),
    'pending_mail', (select count(*) from public.activity_idea_mail_queue q
      where q.requested_by = uid and q.sent_at is null and q.attempts < 5));
end $function$;

CREATE OR REPLACE FUNCTION public.activity_ideas_tracking()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare wide boolean := public.activity_idea_is_admin() or public.app_current_role() = 'operation_manager';
begin
  if not activity_workflow.idea_caller_allowed() or not (wide or exists (select 1 from public.activity_idea_settings s
      where s.is_required and public.activity_idea_approver(s.activity_id))) then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'row_id', a.row_id, 'school', a.school, 'authority', a.authority, 'activity_name', a.activity_name,
      'grade', concat_ws(' ', nullif(btrim(a.grade), ''), nullif(btrim(a.class_group), '')),
      'instructors', concat_ws(' · ', nullif(btrim(a.instructor_name), ''), nullif(btrim(a.instructor_name_2), '')),
      'approver_name', public.activity_idea_approver_names(a.id),
      'funding', coalesce(nullif(btrim(concat_ws(' · ', a.funding, (select string_agg(f.name, ' · ') from public.activity_funding_sources x
                  join public.funding_sources f on f.id = x.funding_source_id where x.activity_id = a.id))), ''), ''),
      'due_date', s.due_date,
      'groups', c.groups, 'submitted', c.submitted, 'pending', c.pending, 'needs_fix', c.needs_fix,
      'approved', c.approved, 'rejected', c.rejected) order by a.school, a.activity_name, a.id)
    from public.activity_idea_settings s
    join public.activities a on a.id = s.activity_id and a.activity_season = 'school_2027'
    cross join lateral (
      select count(*) groups, count(*) filter (where i.version_no > 0) submitted,
        count(*) filter (where i.status = 'submitted') pending, count(*) filter (where i.status = 'needs_fix') needs_fix,
        count(*) filter (where i.status = 'approved') approved, count(*) filter (where i.status = 'rejected') rejected
      from public.activity_ideas i where i.activity_id = a.id) c
    where s.is_required and not activity_workflow.idea_manager_is_instructor(a.id) and (wide or public.activity_idea_approver(a.id))), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.activity_ideas_workspace(p_view text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare is_admin boolean := public.activity_idea_is_admin(); result jsonb;
begin
  if not activity_workflow.idea_caller_allowed() or p_view not in ('instructor', 'approver') then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(act order by act->>'school', act->>'activity_name', (act->>'id')::bigint), '[]'::jsonb) into result
  from (
    select jsonb_build_object(
      'id', a.id, 'row_id', a.row_id, 'school', a.school, 'authority', a.authority, 'activity_name', a.activity_name,
      'grade', a.grade, 'class_group', a.class_group, 'funding', a.funding,
      'instructors', concat_ws(' · ', nullif(btrim(a.instructor_name), ''), nullif(btrim(a.instructor_name_2), '')),
      'due_date', s.due_date, 'template_key', s.template_key,
      'template', jsonb_build_object('label', t.label, 'fields', t.fields),
      'topics', to_jsonb(public.activity_idea_topics(a.id)),
      'approver_name', public.activity_idea_approver_names(a.id),
      'ideas', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', i.id, 'group_no', i.group_no, 'status', i.status, 'version_no', i.version_no,
          'payload', case when p_view = 'approver' then coalesce(v.payload, '{}'::jsonb) else i.payload end,
          'submitted_at', v.submitted_at,
          'decision', case when d.id is null then null else jsonb_build_object(
            'decision', d.decision, 'reason', d.reason, 'decided_by_name', d.decided_by_name,
            'decided_at', d.decided_at, 'version_no', d.version_no, 'released', d.released_at is not null) end
        ) order by i.group_no)
        from public.activity_ideas i
        left join public.activity_idea_versions v on v.idea_id = i.id and v.version_no = i.version_no
        left join lateral (
          select d.* from public.activity_idea_decisions d where d.idea_id = i.id
            and (p_view = 'approver' or d.released_at is not null)
          order by d.version_no desc limit 1) d on true
        where i.activity_id = a.id and (p_view = 'instructor' or i.version_no > 0)), '[]'::jsonb)
    ) act
    from public.activity_idea_settings s
    join public.activities a on a.id = s.activity_id and a.activity_season = 'school_2027'
    join public.activity_idea_templates t on t.template_key = s.template_key
    where s.is_required and not activity_workflow.idea_manager_is_instructor(a.id)
      and case when p_view = 'instructor' then public.activity_idea_assigned(a.id)
               else (is_admin or public.activity_idea_approver(a.id)) end
  ) q;
  return jsonb_build_object('activities', result);
end $function$;

CREATE OR REPLACE FUNCTION public.get_activity_idea_settings(p_row_ids text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not activity_workflow.idea_caller_allowed() or not public.activity_allowed('can_edit_direct') then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'row_id', a.row_id, 'is_required', coalesce(s.is_required, false), 'due_date', s.due_date,
      'approver_name', public.activity_idea_approver_names(a.id), 'required_topic', s.required_topic, 'template_key', s.template_key,
      'has_ideas', exists (select 1 from public.activity_ideas i where i.activity_id = a.id)) order by a.id)
    from public.activities a left join public.activity_idea_settings s on s.activity_id = a.id
    where a.row_id = any(p_row_ids) and a.activity_season = 'school_2027'), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.set_activity_idea_settings(p_row_ids text[], p_changes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not activity_workflow.idea_caller_allowed() or not public.activity_allowed('can_edit_direct') then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  return activity_workflow.apply_idea_settings(p_row_ids, coalesce(p_changes, '{}'));
end $function$;

-- Prevent re-enabling self-managed courses, even via bulk settings.
create or replace function activity_workflow.idea_settings_exclusion_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if new.is_required and activity_workflow.idea_manager_is_instructor(new.activity_id) then new.is_required := false; end if;
 return new;
end $$;
revoke all on function activity_workflow.idea_settings_exclusion_guard() from public,anon,authenticated;
drop trigger if exists idea_settings_exclusion_guard on public.activity_idea_settings;
create trigger idea_settings_exclusion_guard before insert or update on public.activity_idea_settings for each row execute function activity_workflow.idea_settings_exclusion_guard();
update public.activity_idea_settings s set is_required=false where s.is_required and activity_workflow.idea_manager_is_instructor(s.activity_id);
-- Recheck when the source activity assignment changes, without touching source values.
create or replace function activity_workflow.idea_activity_exclusion_guard() returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if activity_workflow.idea_manager_is_instructor(new.id) then update public.activity_idea_settings set is_required=false where activity_id=new.id and is_required; end if;
 return new;
end $$;
revoke all on function activity_workflow.idea_activity_exclusion_guard() from public,anon,authenticated;
drop trigger if exists idea_activity_exclusion_guard on public.activities;
create trigger idea_activity_exclusion_guard after update of activity_manager,instructor_name,instructor_name_2,emp_id,emp_id_2 on public.activities for each row execute function activity_workflow.idea_activity_exclusion_guard();
drop policy if exists idea_module_caller_guard on public.activity_idea_settings;
create policy idea_module_caller_guard on public.activity_idea_settings as restrictive for all to authenticated using (activity_workflow.idea_caller_allowed()) with check (activity_workflow.idea_caller_allowed());
drop policy if exists idea_module_caller_guard on public.activity_idea_templates;
create policy idea_module_caller_guard on public.activity_idea_templates as restrictive for all to authenticated using (activity_workflow.idea_caller_allowed()) with check (activity_workflow.idea_caller_allowed());

-- Stop any outstanding notifications to or initiated by the excluded user, retaining audit records.
update public.activity_idea_mail_queue q set attempts=5, claimed_at=null,last_error='module_access_revoked' where q.sent_at is null and (q.recipient_user_id='6000' or q.requested_by in (select auth_user_id from public.users where user_id='6000'));
