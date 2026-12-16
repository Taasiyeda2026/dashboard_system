-- Explicit, active-account access to assignment only; keep direct editing privileges unchanged.
create or replace function activity_workflow.idea_assignment_delegate()
returns boolean language sql stable security definer set search_path='' as $$
select auth.uid() is not null and exists (
 select 1 from public.users u where u.auth_user_id=auth.uid() and u.is_active and u.role='activities_manager' and u.user_id in ('1500','5000')
)
$$;
revoke all on function activity_workflow.idea_assignment_delegate() from public, anon, authenticated;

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
    'configurator', (public.activity_allowed('can_edit_direct') or activity_workflow.idea_assignment_delegate()),
    'pending_mail', (select count(*) from public.activity_idea_mail_queue q
      where q.requested_by = uid and q.sent_at is null and q.attempts < 5));
end $function$;

CREATE OR REPLACE FUNCTION public.get_activity_idea_settings(p_row_ids text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not activity_workflow.idea_caller_allowed() or not (public.activity_allowed('can_edit_direct') or activity_workflow.idea_assignment_delegate()) then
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
  if not activity_workflow.idea_caller_allowed() or not (public.activity_allowed('can_edit_direct') or activity_workflow.idea_assignment_delegate()) then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  if not public.activity_allowed('can_edit_direct') then
    if p_changes is null or jsonb_typeof(p_changes) <> 'object' or not (p_changes ? 'is_required')
       or jsonb_typeof(p_changes->'is_required') <> 'boolean' or (p_changes - 'is_required') <> '{}'::jsonb then
      raise exception 'activity_ideas_forbidden' using errcode = '42501';
    end if;
    if exists(select 1 from public.activities a where a.row_id=any(p_row_ids) and a.activity_type is distinct from 'course') then
      raise exception 'activity_ideas_forbidden' using errcode = '42501';
    end if;
  end if;
  return activity_workflow.apply_idea_settings(p_row_ids, coalesce(p_changes, '{}'));
end $function$;
