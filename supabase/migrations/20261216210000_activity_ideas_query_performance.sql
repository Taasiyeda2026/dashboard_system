-- Evaluate eligibility once per activity, rather than once per candidate user.
create or replace function activity_workflow.idea_manager_is_instructor(p_activity_id bigint)
returns boolean language sql stable security definer set search_path='' as $$
select exists (
 select 1 from public.activities a
 cross join lateral (select public.activity_idea_norm(a.activity_manager) mgr, public.activity_idea_norm(a.instructor_name) i1, public.activity_idea_norm(a.instructor_name_2) i2) n
 where a.id=p_activity_id and n.mgr<>'' and
 (n.mgr in (n.i1,n.i2) or exists(select 1 from public.users u
 where public.activity_idea_norm(coalesce(nullif(btrim(u.full_name),''),nullif(btrim(u.name),''),u.username))=n.mgr
 and (a.emp_id::text=any(array[u.user_id,nullif(u.emp_id,'')]) or a.emp_id_2::text=any(array[u.user_id,nullif(u.emp_id,'')]))))
)
$$;
create or replace function public.activity_idea_approver_ids(p_activity_id bigint)
returns setof text language sql stable security definer set search_path='' as $$
with eligible as materialized (
 select a.* from public.activities a where a.id=p_activity_id and not activity_workflow.idea_manager_is_instructor(a.id)
), candidates as materialized (
 select u.user_id,u.role,public.activity_idea_norm(coalesce(nullif(btrim(u.full_name),''),nullif(btrim(u.name),''),nullif(btrim(u.username),''))) as nm
 from public.users u cross join eligible a
 where u.is_active and u.user_id<>'6000' and u.role in ('admin','activities_manager','domain_manager','operation_manager')
 and not coalesce(a.emp_id::text=any(array[u.user_id,nullif(u.emp_id,'')]),false)
 and not coalesce(a.emp_id_2::text=any(array[u.user_id,nullif(u.emp_id,'')]),false)
 and not (public.activity_idea_norm(coalesce(nullif(btrim(u.full_name),''),nullif(btrim(u.name),''),nullif(btrim(u.username),'')))<>'' and public.activity_idea_norm(coalesce(nullif(btrim(u.full_name),''),nullif(btrim(u.name),''),nullif(btrim(u.username),''))) in (public.activity_idea_norm(a.instructor_name),public.activity_idea_norm(a.instructor_name_2)))
), mgr as materialized (
 select c.user_id from candidates c cross join eligible a where public.activity_idea_norm(a.activity_manager)<>'' and c.nm=public.activity_idea_norm(a.activity_manager)
)
select user_id from mgr union all select user_id from candidates where role='operation_manager' and not exists(select 1 from mgr)
$$;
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
    'instructor', case when v_role='instructor' then exists (select 1 from public.activity_idea_settings s join public.activities a on a.id=s.activity_id where s.is_required and a.activity_season='school_2027' and public.activity_idea_assigned(s.activity_id)) else false end,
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
    from (select * from public.activity_idea_settings where is_required offset 0) s
    join lateral (select * from public.activities a where a.id=s.activity_id and a.activity_season='school_2027' offset 0) a on true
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
    from (select * from public.activity_idea_settings where is_required offset 0) s
    join lateral (select * from public.activities a where a.id=s.activity_id and a.activity_season='school_2027' offset 0) a on true
    join public.activity_idea_templates t on t.template_key = s.template_key
    where s.is_required and not activity_workflow.idea_manager_is_instructor(a.id)
      and case when p_view = 'instructor' then public.activity_idea_assigned(a.id)
               else (is_admin or public.activity_idea_approver(a.id)) end
  ) q;
  return jsonb_build_object('activities', result);
end $function$;