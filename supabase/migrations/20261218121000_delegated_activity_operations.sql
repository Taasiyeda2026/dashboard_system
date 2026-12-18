-- Operational access is tied to the active application identity. Stored roles
-- and permissions in other workspaces are unchanged.
create function public.is_delegated_activity_operator()
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.app_current_user_id() in ('1500','5000','6000'), false)
$$;
revoke all on function public.is_delegated_activity_operator() from public, anon;
grant execute on function public.is_delegated_activity_operator() to authenticated;

create function activity_workflow.is_designated_reviewer()
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.app_current_user_id()='8000' and public.app_current_role()='admin',false)
$$;
revoke all on function activity_workflow.is_designated_reviewer() from public, anon, authenticated;

create or replace function public.activity_allowed(p_key text)
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and public.activity_role_allows(
    case when public.is_delegated_activity_operator() then 'activities_manager' else public.app_current_role() end,
    p_key)
$$;

-- Extend the shared permission contract without changing its parent chain or
-- redefining generic roles. Legacy callers must see the same scoped result.
do $permissions$
declare
  def text := pg_get_functiondef('public.app_has_permission(text)'::regprocedure);
  original constant text := 'select coalesce(bool_or(role = ''admin'') or bool_and(lower(coalesce(value,'''')) in (''yes'',''true'',''1'')), false)';
begin
  if strpos(def,original)=0 then raise exception 'Unexpected app_has_permission definition'; end if;
  execute replace(def,original,$new$
  select case when public.is_delegated_activity_operator() then
    case app_has_permission.flag
      when 'view_activities' then true
      when 'can_add_activity' then false
      when 'can_edit_direct' then false
      when 'can_delete_activity' then false
      when 'can_approve_delete_activity' then false
      when 'manage_activity_archive' then false
      when 'can_review_requests' then false
      when 'can_review_requests_2' then false
      when 'can_request_edit' then true
      when 'can_request_edit_2' then true
      when 'can_request_create_activity' then true
      when 'can_request_delete_activity' then true
      when 'view_operations_scheduling' then true
      when 'send_activity_coordination_approvals' then true
      else coalesce(bool_or(role = 'admin') or bool_and(lower(coalesce(value,'')) in ('yes','true','1')),false)
    end
    else coalesce(bool_or(role = 'admin') or bool_and(lower(coalesce(value,'')) in ('yes','true','1')),false)
  end$new$);
end $permissions$;

-- The existing coordination helper is used by all dispatch transitions,
-- the status view and the photo attachment function.
create or replace function public.activity_coordination_is_admin()
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.app_current_role()='admin' or public.app_has_permission('send_activity_coordination_approvals'),false)
$$;

-- A trusted scheduling RPC may update scheduling-owned columns. An activity
-- form or another workflow may not use that permission to edit an activity.
create table activity_workflow.scheduling_writes (
  xid bigint primary key
);
alter table activity_workflow.scheduling_writes enable row level security;
revoke all on activity_workflow.scheduling_writes from public,anon,authenticated;

create function activity_workflow.scheduling_only_change(before_row public.activities, after_row public.activities)
returns boolean language sql stable security definer set search_path='' as $$
  select before_row.activity_season='school_2027'
     and exists(select from activity_workflow.scheduling_writes where xid=txid_current())
     and not exists (
       select from jsonb_each(to_jsonb(after_row)) x
       where x.value is distinct from to_jsonb(before_row)->x.key
         and x.key not in ('emp_id','emp_id_2','instructor_name','instructor_name_2',
           'instructor_assignment_status','instructor_assignment_locked',
           'draft_emp_id','draft_instructor_name','draft_created_by','draft_created_at','draft_proposed_meetings',
           'start_time','end_time','start_date','end_date','updated_at')
         and x.key !~ '^date_([1-9]|[12][0-9]|3[0-5])$'
     )
$$;
revoke all on function activity_workflow.scheduling_only_change(public.activities,public.activities) from public, anon, authenticated;

create function activity_workflow.guard_delegated_activity_write()
returns trigger language plpgsql set search_path='' as $$
begin
  if not public.is_delegated_activity_operator() then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  if tg_table_name='activities' and tg_op='UPDATE'
     and current_user not in ('authenticated','anon')
     then
    if new.activity_season='school_2027' then return new; end if;
    -- The existing matrix trigger verifies the exact scheduling scope here.
  end if;
  raise exception 'activity_approval_required' using errcode='42501';
end $$;
revoke all on function activity_workflow.guard_delegated_activity_write() from public, anon, authenticated;

do $table_guards$
declare tbl text;
begin
  foreach tbl in array array['activities','activity_meetings','activity_schools','activity_funding_sources'] loop
    execute format('create trigger activity_delegation_write before insert or update or delete on public.%I
      for each row execute function activity_workflow.guard_delegated_activity_write()',tbl);
  end loop;
end $table_guards$;

do $scheduling_scope$
declare
  fn regprocedure;
  source text;
  updated text;
  def text := pg_get_functiondef('activity_workflow.guard_write()'::regprocedure);
  mark constant text := 'if not public.activity_allowed(''can_edit_direct'') then';
begin
  if strpos(def,mark)=0 then raise exception 'Unexpected activity write guard'; end if;
  execute replace(def,mark,
    'if public.is_delegated_activity_operator() and activity_workflow.scheduling_only_change(old,new) then return new; end if; '||mark);
  for fn in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace='public'::regnamespace and p.prosecdef and p.proname in (
      'commit_scheduling_manual_assignment',
      'assign_activity_instructor','assign_activity_instructor_with_dates',
      'cancel_confirmed_course_assignment','cancel_course_assignment_draft',
      'reassign_locked_course_instructor','replace_locked_course_instructor',
      'reject_activity_instructor_suggestion','revalidate_course_instructor_assignment',
      'save_course_assignment_draft','save_course_assignment_draft_with_dates','save_course_assignment_manual_draft',
      'scheduling_agent_team_stage_schedule_batch'
    )
  loop
    source:=pg_get_functiondef(fn);
    if not source ~* (chr(10)||$pattern$[[:blank:]]*begin\M$pattern$) then
      raise exception 'Expected a PL/pgSQL scheduling body in %',fn;
    end if;
    updated:=regexp_replace(source,chr(10)||$pattern$([[:blank:]]*begin)\M$pattern$,
      E'\n\\1\n  if public.is_delegated_activity_operator() then
'
      ||'    delete from activity_workflow.scheduling_writes where xid < txid_snapshot_xmin(txid_current_snapshot());
'
      ||'    insert into activity_workflow.scheduling_writes(xid) values(txid_current()) on conflict do nothing;
'
      ||'  end if;', 'i');
    if source=updated then raise exception 'Unexpected scheduling definition: %',fn; end if;
    execute updated;
  end loop;
end $scheduling_scope$;

-- Batch scheduling uses the team gateway. Extend the existing operational
-- entry points without granting the rest of the team API or manager review.
do $delegated_group_scheduling$
declare
  fn regprocedure;
  definition text;
  membership constant text := 'perform public.scheduling_agent_team_assert_member();';
begin
  for fn in
    select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and prosecdef
      and proname in ('scheduling_agent_team_identity','scheduling_agent_team_planning_status',
        'scheduling_agent_team_read_snapshot','scheduling_agent_team_read_staged_schedule',
        'scheduling_agent_team_stage_schedule_batch','scheduling_agent_team_confirm_schedule_batch',
        'scheduling_agent_team_confirm_own_draft','scheduling_agent_team_manager_approval_state',
        'scheduling_agent_team_submit_manager_approval')
  loop
    definition:=pg_get_functiondef(fn);
    if strpos(definition,membership)=0 then raise exception 'Unexpected scheduling membership check in %',fn; end if;
    execute replace(definition,membership,
      'if not public.is_delegated_activity_operator() then '||membership||' end if;');
  end loop;
end $delegated_group_scheduling$;

create or replace function scheduling_manual_private.assert_operator()
returns void language plpgsql stable security definer set search_path='' as $$
begin
  if not public.app_has_permission('view_operations_scheduling')
     or not (public.is_delegated_activity_operator() or coalesce(public.app_current_role() in ('admin','operation_manager'),false))
  then raise exception 'scheduling_permission_denied' using errcode='42501'; end if;
end $$;

-- The current manual operations UI shows several previously non-overridable
-- feasibility results as acknowledged warnings. Delegated operators cannot
-- use acknowledgment to waive a conflict or an explicitly blocked match.
create function scheduling_manual_private.delegated_blockers(checked jsonb)
returns jsonb language sql immutable set search_path='' as $$
  select coalesce(jsonb_agg(distinct w->>'code' order by w->>'code'),'[]'::jsonb)
  from jsonb_array_elements(checked->'warnings') w
  where w->>'code' in (
    'scheduling_conflict_detected','scheduling_full_day_tour_conflict','scheduling_transition_insufficient',
    'scheduling_school_calendar_blocked','scheduling_saturday_blocked','scheduling_friday_not_allowed',
    'scheduling_instructor_unavailable','scheduling_course_blocked','scheduling_authority_blocked',
    'scheduling_language_mismatch','scheduling_gender_mismatch','instructor_inactive','scheduling_activity_not_open'
  )
$$;
revoke all on function scheduling_manual_private.delegated_blockers(jsonb) from public,anon,authenticated;

-- The existing manual policy treats manager instructors, home travel from
-- 60 km and a verified transition beyond 20 km as manager decisions.
create function scheduling_manual_private.delegated_exception(a public.activities,p_emp_id bigint,checked jsonb)
returns text language plpgsql stable set search_path='' as $$
begin
  if (checked->>'managementInstructor')::boolean then return 'שיבוץ מדריך בתפקיד ניהולי'; end if;
  if exists(select from jsonb_array_elements(checked->'warnings') w
    where w->>'code'='manual_home_distance' and (w->>'km')::numeric>=60)
  then return 'מרחק הנסיעה לבית הספר מחייב אישור'; end if;
  if not coalesce(a.instructor_assignment_locked,false) and a.emp_id is null
     and public.scheduling_manual_draft_requires_manager_approval(a.row_id,p_emp_id,'בחירה ידנית') then
    return 'מרחק המעבר בין פעילויות מחייב אישור';
  end if;
  if coalesce((checked->>'transitionApprovalRequired')::boolean,false) then
    return 'מרחק המעבר בין פעילויות מחייב אישור';
  end if;
  return null;
end $$;
revoke all on function scheduling_manual_private.delegated_exception(public.activities,bigint,jsonb) from public,anon,authenticated;

do $manual_preview$
declare
  def text:=pg_get_functiondef('scheduling_manual_private.prepare(text,bigint,jsonb,time,time,text,date,timestamptz)'::regprocedure);
  checks_def text:=pg_get_functiondef('scheduling_manual_private.checks(public.activities,bigint,jsonb,date)'::regprocedure);
  mark constant text:='return result||jsonb_build_object';
  distance constant text:='if km>30 then warnings:=';
  checks_result constant text:='return jsonb_build_object(''blockers'',blockers,''warnings'',warnings);';
  secondary_result constant text:='''warnings'',(result->''warnings'')||(secondary->''warnings''));';
begin
  if strpos(def,mark)=0 or strpos(checks_def,distance)=0 or strpos(checks_def,checks_result)=0
    or strpos(def,secondary_result)=0 then raise exception 'Unexpected manual scheduling checks'; end if;
  checks_def:=replace(checks_def,'blockers text[] :=', 'transition_approval boolean:=false; blockers text[] :=');
  checks_def:=replace(checks_def,distance,'if km>20 then transition_approval:=true; end if; '||distance);
  checks_def:=replace(checks_def,checks_result,
    'return jsonb_build_object(''blockers'',blockers,''warnings'',warnings,''transitionApprovalRequired'',transition_approval);');
  execute checks_def;
  def:=replace(def,secondary_result,$patch$
    'warnings',(result->'warnings')||(secondary->'warnings'),
    'transitionApprovalRequired',coalesce((result->>'transitionApprovalRequired')::boolean,false)
      or coalesce((secondary->>'transitionApprovalRequired')::boolean,false));$patch$);
  if strpos(def,'''reasonRequired'',scheduling_manual_private.is_management_employee(p_emp_id)')>0 then
    def:=replace(def,'''reasonRequired'',scheduling_manual_private.is_management_employee(p_emp_id)',
      '''reasonRequired'',result->>''delegatedApprovalReason'' is not null or scheduling_manual_private.is_management_employee(p_emp_id)');
  end if;
  execute replace(def,mark,$patch$
    if public.is_delegated_activity_operator() then
      result:=jsonb_set(result,'{blockers}',(result->'blockers')||scheduling_manual_private.delegated_blockers(result));
      -- A manager-only confirmation is handled by the existing approval queue.
      if p_action='confirm' and jsonb_array_length((result->'blockers')-'scheduling_manager_instructor_admin_approval_required')=0 then
        result:=jsonb_set(result,'{blockers}',(result->'blockers')-'scheduling_manager_instructor_admin_approval_required')
          ||jsonb_build_object('delegatedApprovalReason',scheduling_manual_private.delegated_exception(a,p_emp_id,
            result||jsonb_build_object('managementInstructor',scheduling_manual_private.is_management_employee(p_emp_id))));
      end if;
    end if;
    $patch$||mark);
end $manual_preview$;

-- Store a protected preview in the existing scheduling approval queue. The
-- confirmation itself still runs through the normal scheduling gateway.
create function public.submit_delegated_scheduling_exception(
  p_activity_id text,p_emp_id bigint,p_meetings jsonb,p_start_time time,p_end_time time,
  p_action text,p_effective_from date,p_expected_updated_at timestamptz,p_preview_hash text,
  p_acknowledge_warnings boolean default false,p_reason text default null)
returns public.edit_requests language plpgsql security definer set search_path='' as $$
declare
  a public.activities;
  u public.users;
  preview jsonb;
  existing public.edit_requests;
  result public.edit_requests;
  payload jsonb;
begin
  if not public.is_delegated_activity_operator() or p_action is distinct from 'confirm' then
    raise exception 'scheduling_permission_denied' using errcode='42501';
  end if;
  select * into strict a from public.activities where row_id=p_activity_id for update;
  preview:=scheduling_manual_private.prepare(p_activity_id,p_emp_id,p_meetings,p_start_time,p_end_time,
    p_action,p_effective_from,p_expected_updated_at);
  if jsonb_array_length(preview->'blockers')>0 then raise exception '%',preview->'blockers'->>0; end if;
  if preview->>'delegatedApprovalReason' is null then raise exception 'scheduling_manager_approval_not_required'; end if;
  if p_preview_hash is distinct from md5(preview::text) then
    raise exception 'scheduling_manual_preview_changed' using errcode='PT409';
  end if;
  if jsonb_array_length(preview->'warnings')>0 and p_acknowledge_warnings is distinct from true then
    raise exception 'scheduling_manual_acknowledgement_required';
  end if;
  if nullif(btrim(p_reason),'') is null then raise exception 'scheduling_reason_required'; end if;
  select * into strict u from public.users where auth_user_id=auth.uid() and is_active;
  payload:=jsonb_build_object('manual_approval_version',1,'draft_emp_id',p_emp_id,'draft_instructor_name',preview->>'instructorName',
    'draft_proposed_meetings',preview->'meetings','activity_id',a.row_id,
    'previous_instructor_name',preview->>'previousInstructorName',
    'exception_reason',preview->>'delegatedApprovalReason','effective_from',preview->'effectiveFrom',
    'expected_updated_at',a.updated_at,'warnings',preview->'warnings');
  select * into existing from public.edit_requests
    where request_type='course_assignment_exception' and source_row_id=a.row_id and status='pending'
      and requested_by_user_id=u.user_id and requested_payload=payload;
  if found then return existing; end if;
  insert into public.edit_requests(request_id,request_type,source_sheet,source_row_id,activity_name,school,authority,
    requested_by_user_id,requested_by_name,requested_at,status,active,request_note,requested_payload)
  values(gen_random_uuid()::text,'course_assignment_exception','activities',a.row_id,a.activity_name,a.school,a.authority,
    u.user_id,coalesce(u.full_name,u.name),now()::text,'pending','yes',btrim(p_reason),payload)
  returning * into result;
  return result;
end $$;
revoke all on function public.submit_delegated_scheduling_exception(text,bigint,jsonb,time,time,text,date,timestamptz,text,boolean,text)
  from public,anon;
grant execute on function public.submit_delegated_scheduling_exception(text,bigint,jsonb,time,time,text,date,timestamptz,text,boolean,text)
  to authenticated;

create function activity_workflow.review_manual_scheduling_exception(r public.edit_requests,decision text)
returns public.edit_requests language plpgsql set search_path='' as $$
declare
  a public.activities;
  u public.users;
  preview jsonb;
  result public.edit_requests;
  person bigint := (r.requested_payload->>'draft_emp_id')::bigint;
  revision timestamptz := (r.requested_payload->>'expected_updated_at')::timestamptz;
  effective date := (r.requested_payload->>'effective_from')::date;
begin
  if not activity_workflow.is_designated_reviewer() or r.status is distinct from 'pending'
    or r.requested_by_user_id not in ('1500','5000','6000') then
    raise exception 'designated_activity_reviewer_required' using errcode='42501';
  end if;
  select * into strict u from public.users where auth_user_id=auth.uid() and is_active;
  if decision='approved' then
    begin
      perform pg_advisory_xact_lock(hashtext('scheduling_planning_run'),hashtext('year|'));
      perform public.scheduling_lock_instructor_for_write(person);
      select * into strict a from public.activities where row_id=r.source_row_id for update;
      preview:=scheduling_manual_private.prepare(a.row_id,person,null,null,null,'confirm',effective,revision);
      if preview->'warnings' is distinct from r.requested_payload->'warnings'
        or (preview->'blockers')||scheduling_manual_private.delegated_blockers(preview)<>'[]'::jsonb
        or preview->'meetings' is distinct from r.requested_payload->'draft_proposed_meetings'
        or scheduling_manual_private.delegated_exception(a,person,preview) is null then
        raise exception 'scheduling_manual_preview_changed' using errcode='PT409';
      end if;
      perform public.commit_scheduling_manual_assignment(a.row_id,person,null,null,null,'confirm',effective,revision,
        md5(preview::text),true,r.request_note);
    exception when sqlstate 'PT409' then
      decision:='conflict';
    end;
  end if;
  update public.edit_requests set status=decision,reviewer_user_id=u.user_id,
    reviewed_by=coalesce(u.full_name,u.name),reviewed_at=now()::text
    where id=r.id and status='pending' returning * into strict result;
  return result;
end $$;
revoke all on function activity_workflow.review_manual_scheduling_exception(public.edit_requests,text)
  from public,anon,authenticated;

do $manual_review$
declare
  def text:=pg_get_functiondef('public.review_course_assignment_manager_approval(text,text)'::regprocedure);
  find_request constant text:='if not found then raise exception ''edit_request_not_found''; end if;';
  commit_def text:=pg_get_functiondef('public.commit_scheduling_manual_assignment(text,bigint,jsonb,time,time,text,date,timestamptz,text,boolean,text)'::regprocedure);
  commit_guard constant text:='if p_preview_hash is null or md5(preview::text) is distinct from p_preview_hash then';
begin
  if strpos(def,find_request)=0 or strpos(commit_def,commit_guard)=0 then raise exception 'Unexpected manual approval gateway'; end if;
  execute replace(def,find_request,find_request||$patch$
    if request_row.requested_payload->>'manual_approval_version'='1' then
      return activity_workflow.review_manual_scheduling_exception(request_row,next_status);
    end if;$patch$);
  execute replace(commit_def,commit_guard,$patch$
    if p_action='confirm' and public.is_delegated_activity_operator() and preview->>'delegatedApprovalReason' is not null then
      raise exception 'scheduling_manager_approval_required' using errcode='42501';
    end if;
    $patch$||commit_guard);
end $manual_review$;

-- Existing single-meeting RPCs retain their own availability, overlap and
-- attendance checks. Extend only the operator check on their mutation paths.
do $direct_substitution$
declare
  fn regprocedure;
  def text;
  mark constant text:='if not public.app_is_admin_or_operation_manager()';
begin
  for fn in select p.oid::regprocedure from pg_proc p where p.pronamespace='public'::regnamespace
    and p.proname in ('set_course_meeting_substitute','clear_course_meeting_substitute')
  loop
    def:=pg_get_functiondef(fn);
    if strpos(def,mark)=0 then raise exception 'Unexpected single-meeting authorization in %',fn; end if;
    execute replace(def,mark,'if not (public.app_is_admin_or_operation_manager() or public.is_delegated_activity_operator())');
  end loop;
end $direct_substitution$;

-- Request ownership is checked independently of the caller's default role and
-- also covers security-definer approval functions.
create function activity_workflow.guard_delegated_request()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  actor text := public.app_current_user_id();
  scoped text[] := array['edit_activity','create_activity','delete_activity','course_assignment_exception','course_meeting_substitution'];
begin
  if tg_op='INSERT' then
    if public.is_delegated_activity_operator() and coalesce(new.request_type,'edit_activity')=any(scoped) and
      (new.requested_by_user_id is distinct from actor or new.status is distinct from 'pending'
        or new.reviewer_user_id is not null) then
      raise exception 'invalid_activity_request_actor' using errcode='42501';
    end if;
    return new;
  end if;
  if coalesce(old.request_type,'edit_activity')=any(scoped) and (
    public.is_delegated_activity_operator() or
    (old.requested_by_user_id in ('1500','5000','6000') and not activity_workflow.is_designated_reviewer())
  ) then
    raise exception 'designated_activity_reviewer_required' using errcode='42501';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function activity_workflow.guard_delegated_request() from public, anon, authenticated;
create trigger activity_delegation_request before insert or update or delete on public.edit_requests
  for each row execute function activity_workflow.guard_delegated_request();

create function public.activity_request_delegation_visible(p_type text,p_requester text)
returns boolean language sql stable security definer set search_path='' as $$
  select case when coalesce(p_type,'edit_activity') in
    ('edit_activity','create_activity','delete_activity','course_assignment_exception','course_meeting_substitution')
    and (p_requester in ('1500','5000','6000') or public.is_delegated_activity_operator())
    then coalesce(p_requester=public.app_current_user_id() or activity_workflow.is_designated_reviewer(),false)
    else true end
$$;
revoke all on function public.activity_request_delegation_visible(text,text) from public, anon;
grant execute on function public.activity_request_delegation_visible(text,text) to authenticated;

create policy activity_request_delegation_read on public.edit_requests as restrictive for select to authenticated
  using (public.activity_request_delegation_visible(request_type,requested_by_user_id));

-- Scheduling review can read request rows through a SECURITY DEFINER RPC.
do $scheduling_review$
declare
  def text:=pg_get_functiondef('public.course_assignment_manager_approval_requests()'::regprocedure);
  mark constant text:='where er.request_type=''course_assignment_exception''';
  substitute_def text:=pg_get_functiondef('public.course_meeting_substitute_requests()'::regprocedure);
  substitute_mark constant text:='where er.request_type=''course_meeting_substitution''';
begin
  if strpos(def,mark)=0 then raise exception 'Unexpected scheduling request list'; end if;
  execute replace(def,mark,mark||' and public.activity_request_delegation_visible(er.request_type,er.requested_by_user_id)');
  if strpos(substitute_def,substitute_mark)=0 then raise exception 'Unexpected substitution request list'; end if;
  execute replace(substitute_def,substitute_mark,substitute_mark
    ||' and public.activity_request_delegation_visible(er.request_type,er.requested_by_user_id)');
end $scheduling_review$;

-- Request forms reuse the activity validator. Only the authorized review
-- transaction may use the existing status-transition guard.
create function activity_workflow.delegated_patch(a public.activities,payload jsonb,creating boolean)
returns jsonb language plpgsql set search_path='' as $$
declare
  patch jsonb;
  next_status text := payload->>'status';
begin
  if payload ?| array['emp_id','emp_id_2','instructor_name','instructor_name_2'] then
    raise exception 'use_scheduling_for_instructor_assignment' using errcode='42501';
  end if;
  if payload ? 'status' and coalesce(next_status,'') not in ('פתוח','סגור') then
    raise exception 'activity_period_or_status_invalid';
  end if;
  if next_status='סגור' and not creating then
    patch:=activity_workflow.patch(a,payload-'status',creating);
    if a.status is distinct from next_status then patch:=patch||jsonb_build_object('status',next_status); end if;
    return patch;
  end if;
  return activity_workflow.patch(a,payload,creating);
end $$;
revoke all on function activity_workflow.delegated_patch(public.activities,jsonb,boolean) from public,anon,authenticated;

-- Activity date/time requests intentionally write via the activity review
-- path, so validate the resulting assigned schedule with the same read-only
-- checker used by the manual assignment workflow.
create function activity_workflow.validate_reviewed_schedule(a public.activities, patch jsonb)
returns void language plpgsql set search_path='' as $$
declare
  proposed public.activities;
  meetings jsonb;
  instructor bigint;
  checked jsonb;
begin
  if not exists(select from jsonb_object_keys(patch) k
    where k in ('status','start_time','end_time','start_date','end_date','school_id',
      'authority_id','sessions','activity_type','activity_no','instruction_language','required_instructor_gender')
      or k ~ '^date_([1-9]|[12][0-9]|3[0-5])$') then return; end if;
  proposed:=jsonb_populate_record(a,patch);
  if proposed.status not in ('פתוח','open') or (proposed.emp_id is null and nullif(proposed.emp_id_2,'') is null) then return; end if;
  select coalesce(jsonb_agg(value||jsonb_build_object('start_time',proposed.start_time,'end_time',proposed.end_time)),'[]'::jsonb)
    into meetings from jsonb_array_elements(public.scheduling_activity_official_meetings(proposed));
  for instructor in select distinct id from unnest(array[proposed.emp_id,nullif(proposed.emp_id_2,'')::bigint]) id
    where id is not null order by id
  loop
    checked:=scheduling_manual_private.checks(proposed,instructor,meetings,null);
    checked:=jsonb_set(checked,'{blockers}',(checked->'blockers')||scheduling_manual_private.delegated_blockers(checked));
    if jsonb_array_length(checked->'blockers')>0 then raise exception '%',checked->'blockers'->>0; end if;
  end loop;
end $$;
revoke all on function activity_workflow.validate_reviewed_schedule(public.activities,jsonb) from public,anon,authenticated;

do $activity_workflow_definitions$
declare
  submit text:=pg_get_functiondef('public.submit_activity_request(text,text,jsonb,jsonb,text,uuid,jsonb)'::regprocedure);
  review text:=pg_get_functiondef('public.review_activity_request(text,text,text,text)'::regprocedure);
  submit_availability constant text:='or a.status in (''סגור'',''נמחק'')';
  review_availability constant text:='if a.status in (''סגור'',''נמחק'') or a.activity_season';
  original_patch constant text:='patch:=activity_workflow.patch(a,patch,creating);';
  submit_patch constant text:='patch:=activity_workflow.patch(a,p_values,creating);';
  request_lock constant text:='select * into strict r from public.edit_requests where request_id=p_id for update;';
  update_activity constant text:='elsif cols is not null then';
  activity_updated constant text:='into strict a using patch,a.id;';
  lock_activity constant text:='select * into strict a from public.activities where row_id=r.source_row_id for update;';
  archive text:=pg_get_functiondef('public.archive_activity(text,text,text)'::regprocedure);
  archive_request constant text:='if p_request_id is not null and not exists';
begin
  if strpos(submit,submit_availability)=0 or strpos(submit,submit_patch)=0 or
    strpos(review,review_availability)=0 or strpos(review,original_patch)=0 or
    strpos(review,request_lock)=0 or strpos(review,update_activity)=0 or strpos(review,activity_updated)=0
    or strpos(archive,archive_request)=0 or strpos(review,lock_activity)=0 then
    raise exception 'Unexpected activity request definitions';
  end if;
  submit:=replace(submit,submit_availability,$new$
    or a.status='נמחק' or (a.status='סגור' and not (
      public.is_delegated_activity_operator() and p_type='edit_activity' and coalesce(p_values->>'status','')='פתוח'
      and not exists(select from activity_workflow.archives where activity_id=a.id and restored_at is null)
    ))$new$);
  submit:=replace(submit,submit_patch,$new$
    patch:=case when public.is_delegated_activity_operator()
      then activity_workflow.delegated_patch(a,p_values,creating)
      else activity_workflow.patch(a,p_values,creating) end;$new$);
  review:=replace(review,request_lock,request_lock||$new$
  if r.requested_by_user_id in ('1500','5000','6000') and not activity_workflow.is_designated_reviewer() then
    raise exception 'designated_activity_reviewer_required' using errcode='42501';
  end if;$new$);
  review:=replace(review,lock_activity,$new$
    if r.requested_by_user_id in ('1500','5000','6000') then
      perform pg_advisory_xact_lock(hashtext('scheduling_planning_run'),hashtext('year|'));
    end if;
    $new$||lock_activity);
  review:=replace(review,review_availability,$new$
    if a.status='נמחק' or (a.status='סגור' and not (
      r.requested_by_user_id in ('1500','5000','6000') and coalesce(r.requested_values::jsonb->>'status','')='פתוח'
      and not exists(select from activity_workflow.archives where activity_id=a.id and restored_at is null)
    )) or a.activity_season$new$);
  review:=replace(review,original_patch,$new$
    patch:=case when r.requested_by_user_id in ('1500','5000','6000')
      then activity_workflow.delegated_patch(a,patch,creating)
      else activity_workflow.patch(a,patch,creating) end;$new$);
  review:=replace(review,update_activity,update_activity||$new$
    if r.requested_by_user_id in ('1500','5000','6000') then
      perform activity_workflow.validate_reviewed_schedule(a,patch);
    end if;
    if r.requested_by_user_id in ('1500','5000','6000') and patch ? 'status' then
      insert into activity_workflow.transitions(xid,activity_id) values(txid_current(),a.id) on conflict do nothing;
    end if;$new$);
  review:=replace(review,activity_updated,activity_updated||$new$
    if r.requested_by_user_id in ('1500','5000','6000') and patch ? 'status' then
      delete from activity_workflow.transitions where xid=txid_current() and activity_id=a.id;
    end if;$new$);
  archive:=replace(archive,archive_request,$new$
    if p_request_id is not null and not activity_workflow.is_designated_reviewer() and exists(
      select from public.edit_requests where request_id=p_request_id and requested_by_user_id in ('1500','5000','6000')
    ) then raise exception 'designated_activity_reviewer_required' using errcode='42501'; end if;
    $new$||archive_request);
  execute submit;
  execute review;
  execute archive;
end $activity_workflow_definitions$;

notify pgrst,'reload schema';
