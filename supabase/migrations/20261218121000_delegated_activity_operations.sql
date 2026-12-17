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
      'save_course_assignment_draft','save_course_assignment_draft_with_dates','save_course_assignment_manual_draft'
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
    'scheduling_language_mismatch','scheduling_gender_mismatch','instructor_inactive'
  )
$$;
revoke all on function scheduling_manual_private.delegated_blockers(jsonb) from public,anon,authenticated;

do $manual_preview$
declare
  fn regprocedure:=to_regprocedure('scheduling_manual_private.prepare(text,bigint,jsonb,time,time,text,date,timestamptz)');
  def text;
  mark constant text:='return result||jsonb_build_object';
begin
  if fn is null then raise exception 'Expected manual scheduling preparation function'; end if;
  def:=pg_get_functiondef(fn);
  if strpos(def,mark)=0 then raise exception 'Unexpected manual scheduling result'; end if;
  execute replace(def,mark,$patch$
    if public.is_delegated_activity_operator() then
      result:=jsonb_set(result,'{blockers}',(result->'blockers')||scheduling_manual_private.delegated_blockers(result));
    end if;
    $patch$||mark);
end $manual_preview$;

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
begin
  if strpos(def,mark)=0 then raise exception 'Unexpected scheduling request list'; end if;
  execute replace(def,mark,mark||' and public.activity_request_delegation_visible(er.request_type,er.requested_by_user_id)');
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
