-- Keep the public RPC and its typed input, concurrency and proposal checks.
-- Only a validated call can open a write in the private schema. The receipt
-- preserves linked changes (notes, funding, schools) and deduplicates retries.
create table activity_workflow.direct_writes (
  xid bigint not null default txid_current(),
  actor uuid not null default auth.uid(),
  user_id text not null,
  written_at timestamptz not null default clock_timestamp(),
  submission text,
  before_values jsonb not null,
  after_values jsonb not null,
  row_id text,
  unique(user_id,submission)
);
create unique index one_active_activity_write on activity_workflow.direct_writes(xid) where row_id is null;
revoke all on activity_workflow.direct_writes from public,anon,authenticated;

create or replace function public.app_can_delete_activity() returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and coalesce(public.app_current_role()='admin',false)
$$;

do $policy$
declare
  matrix text:=pg_get_functiondef('public.activity_role_allows(text,text)'::regprocedure);
  permissions text:=pg_get_functiondef('public.app_has_permission(text)'::regprocedure);
begin
  matrix:=regexp_replace(matrix,$rx$when 'can_(request_)?delete_activity' then [^\n]+$rx$,
    $new$when 'can_\1delete_activity' then p_role='admin'$new$,'g');
  execute matrix;
  if strpos(permissions,'case app_has_permission.flag')=0 then raise exception 'unexpected permission matrix'; end if;
  permissions:=replace(permissions,'select case when public.is_delegated_activity_operator() then',
    $new$select case when app_has_permission.flag in ('can_delete_activity','can_request_delete_activity','can_approve_delete_activity')
      then public.app_can_delete_activity() when public.is_delegated_activity_operator() then$new$);
  -- Keep legacy raw table / agent permissions separate from the scoped RPC.
  execute regexp_replace(permissions,$rx$when '(can_request_edit_2|can_request_edit|can_request_create_activity|can_request_delete_activity)' then true$rx$,$new$when '\1' then false$new$,'g');
end $policy$;

create or replace function public.activity_allowed(p_key text) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and case
    when p_key in ('can_delete_activity','can_request_delete_activity','can_approve_delete_activity')
      then public.app_can_delete_activity()
    when public.is_delegated_activity_operator() then
      p_key in ('view_activities','can_add_activity','can_edit_direct')
    else public.activity_role_allows(public.app_current_role(),p_key) end
$$;

-- Idea configuration has its own delegation rules. Preserve the limited
-- assignment path for 1500/5000, without enabling full configuration.
do $ideas$
declare fn regprocedure;
begin
  for fn in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace
    and proname in ('activity_idea_config_options','set_activity_idea_settings',
                    'get_activity_idea_settings','activity_ideas_access')
  loop
    execute replace(pg_get_functiondef(fn),$old$public.activity_allowed('can_edit_direct')$old$,
      $new$(not public.is_delegated_activity_operator() and public.activity_allowed('can_edit_direct'))$new$);
  end loop;
end $ideas$;

-- Independent of permissive RLS and legacy SECURITY DEFINER RPCs.
create or replace function activity_workflow.guard_delegated_activity_write()
returns trigger language plpgsql set search_path='' as $$
begin
  if tg_table_name='activities' then
    if tg_op='DELETE' or (new.status='נמחק' and (tg_op='INSERT' or old.status is distinct from new.status)) then
      if not public.app_can_delete_activity() then raise exception 'forbidden_delete_activity' using errcode='42501'; end if;
    end if;
  end if;
  if not public.is_delegated_activity_operator() then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  if current_user not in ('authenticated','anon') then
    if exists(select from activity_workflow.direct_writes where xid=txid_current() and actor=auth.uid() and row_id is null) then
      if tg_op='DELETE' then return old; end if;
      return new;
    end if;
    if tg_table_name='activities' and tg_op='UPDATE' then
      if new.activity_season='school_2027' and activity_workflow.scheduling_only_change(old,new) then return new; end if;
    end if;
  end if;
  raise exception 'use_activity_workflow' using errcode='42501';
end $$;

-- Keep old requests reviewable, including correction preview and three-way
-- comparisons. Never let a raw insert recreate the retired workflow.
do $guard$
declare src text:=pg_get_functiondef('activity_workflow.guard_delegated_request()'::regprocedure);
begin
  execute replace(src,$old$if tg_op='INSERT' then$old$,$new$if tg_op='INSERT' then
    if (new.request_type='delete_activity' and not public.app_can_delete_activity())
       or (public.is_delegated_activity_operator() and coalesce(new.request_type,'edit_activity')
         in ('create_activity','edit_activity','delete_activity')) then
      raise exception 'use_activity_workflow' using errcode='42501';
    end if;$new$);
end $guard$;

-- Reuse #3032's locked validation, conversion and allowlisted persistence block.
-- An in-memory composite supplies the validated input without an edit_requests
-- INSERT or any reviewer privileges. Fail closed on unexpected upstream drift.
do $shared$
declare
  fn regprocedure:='activity_workflow.review_impl(text,text,text,text,jsonb,jsonb,boolean)'::regprocedure;
  src text:=pg_get_functiondef(fn);
  submit text:=pg_get_functiondef('public.submit_activity_request(text,text,jsonb,jsonb,text,uuid,jsonb)'::regprocedure);
  start_at int:=strpos(src,'if not public.activity_allowed(''can_review_requests'')');
  stop_at int:=strpos(src,'select * into strict u from public.users');
begin
  if (select md5(prosrc) from pg_proc where oid=fn)<>'d1254ae309e56609d941542aff81d66d'
    or start_at=0 or stop_at<=start_at or strpos(submit,'insert into public.edit_requests(')=0
    then raise exception 'activity_workflow_changed'; end if;
  src:=left(src,start_at-1)||$direct$
  if incoming.request_type is not null then
    if not public.is_delegated_activity_operator() or incoming.request_type not in ('edit_activity','create_activity')
      or incoming.requested_by_user_id is distinct from public.app_current_user_id()
      then raise exception 'forbidden_save_activity' using errcode='42501'; end if;
    r:=incoming;
  else
  $direct$||substr(src,start_at,stop_at-start_at)||'end if; '||substr(src,stop_at);
  src:=replace(src,'activity_workflow.review_impl(p_id text','activity_workflow.apply_activity(incoming public.edit_requests, p_id text');
  src:=replace(src,'select c.comparison into strict diff from public.activity_edit_comparisons(array[p_id]) c;',
    $direct$if incoming.request_type is not null then
          diff:=jsonb_build_object('conflicts','{}'::jsonb,'remaining',patch);
        else
          select c.comparison into strict diff from public.activity_edit_comparisons(array[p_id]) c;
        end if;$direct$);
  src:=replace(src,'if corrected is not null then
          if p_preview','if corrected is not null and incoming.request_type is null then
          if p_preview');
  src:=replace(src,'if r.request_type=''edit_activity'' then
    insert into activity_workflow.edit_review_history',
    $direct$if incoming.request_type is not null then
    if new_id is not null then select * into strict a from public.activities where row_id=new_id; end if;
    update activity_workflow.direct_writes set row_id=a.row_id,
      after_values=after_values||coalesce(corrected,'{}')
      where xid=txid_current() and actor=auth.uid() and row_id is null;
    if not found or a.row_id is null then raise exception 'activity_write_failed'; end if;
    return coalesce(result,'{}')||jsonb_build_object('status','saved','row_id',a.row_id,'row',to_jsonb(a));
  end if;
  if r.request_type='edit_activity' then
    insert into activity_workflow.edit_review_history$direct$);
  if strpos(src,'activity_write_failed')=0 or strpos(src,'apply_activity(incoming')=0 then raise exception 'missing direct path'; end if;
  execute src;
  revoke all on function activity_workflow.apply_activity(public.edit_requests,text,text,text,text,jsonb,jsonb,boolean) from public,anon,authenticated;

  submit:=replace(submit,'if not public.activity_allowed(case p_type',
    $direct$if public.is_delegated_activity_operator() then
    if p_type is null or p_type not in ('create_activity','edit_activity') then
      raise exception 'forbidden_request' using errcode='42501';
    end if;
    if not creating then
      perform pg_advisory_xact_lock(hashtext('scheduling_planning_run'),hashtext('year|'));
    end if;
  elsif not public.activity_allowed(case p_type$direct$);
  submit:=replace(submit,'if found then return jsonb_build_object(''request_id'',existing',
    $direct$if found and public.is_delegated_activity_operator() then raise exception 'existing_activity_submission'; end if;
      if found then return jsonb_build_object('request_id',existing$direct$);
  submit:=replace(submit,'insert into public.edit_requests(',$direct$if public.is_delegated_activity_operator() then
    declare incoming public.edit_requests; submission_key text:=submission;
    begin
      if p_original ? 'schedule_correction' and
        (creating or p_original->'schedule_correction'->'fields' is distinct from '{}'::jsonb) then
        raise exception 'invalid_schedule_correction';
      end if;
      if exists(select from public.edit_requests e where e.status in ('pending','conflict')
        and ((not creating and e.source_row_id=a.row_id and e.request_type='edit_activity'
              and e.requested_values::jsonb ?| array(select jsonb_object_keys(patch)))
          or (creating and e.request_type='create_activity' and
            (e.activity_submission_key=submission or e.proposal_conversion_item=p_proposal_item
              or (p_group is not null and e.group_ref-'digest'=p_group-'digest'))))) then
        raise exception 'pending_activity_overlap';
      end if;
      if creating then
        select row_id into existing from activity_workflow.direct_writes
          where user_id=u.user_id and direct_writes.submission=submission_key;
        if found then raise exception 'existing_activity_submission'; end if;
      end if;
      incoming.request_type:=p_type;
      incoming.requested_by_user_id:=u.user_id;
      incoming.source_row_id:=a.row_id;
      incoming.requested_values:=patch::text;
      incoming.requested_payload:=patch;
      incoming.group_ref:=p_group;
      incoming.proposal_conversion_item:=p_proposal_item;
      insert into activity_workflow.direct_writes(user_id,submission,before_values,after_values)
        values(u.user_id,submission,old_values,patch);
      return activity_workflow.apply_activity(incoming,null,'approved',null,null,p_original->'schedule_ack',
        case when not creating then p_original->'schedule_correction' end,false);
    end;
  end if;
  insert into public.edit_requests($direct$);
  if strpos(submit,'elsif not public.activity_allowed(case p_type')=0 then raise exception 'unexpected submit'; end if;
  execute submit;
end $shared$;

create or replace function activity_workflow.review_impl(p_id text,p_decision text,p_note text,p_language text,
  p_schedule_ack jsonb,p_correction jsonb,p_preview boolean)
returns jsonb language sql set search_path='' as $$
  select activity_workflow.apply_activity(null,p_id,p_decision,p_note,p_language,p_schedule_ack,p_correction,p_preview)
$$;
