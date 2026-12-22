-- Keep the existing submission, validation and review transaction. Only a
-- request for deletion goes to the queue for the three direct editors.
do $migration$
declare
  submit text:=pg_get_functiondef('public.submit_activity_request(text,text,jsonb,jsonb,text,uuid,jsonb)'::regprocedure);
  apply_fn text:=pg_get_functiondef('activity_workflow.apply_activity(public.edit_requests,text,text,text,text,jsonb,jsonb,boolean)'::regprocedure);
  guard text:=pg_get_functiondef('activity_workflow.guard_delegated_request()'::regprocedure);
  archive_fn text:=pg_get_functiondef('public.archive_activity(text,text,text)'::regprocedure);
  allowed text:=pg_get_functiondef('public.activity_allowed(text)'::regprocedure);
  perms text:=pg_get_functiondef('public.app_has_permission(text)'::regprocedure);
begin
  allowed:=replace(allowed,$q$when p_key in ('can_delete_activity',$q$,
    $q$when p_key='can_request_delete_activity' then public.app_can_delete_activity() or public.is_delegated_activity_operator()
    when p_key in ('can_delete_activity',$q$);
  perms:=replace(perms,'select case when app_has_permission.flag in (',
    $q$select case when app_has_permission.flag='can_request_delete_activity' then public.activity_allowed('can_request_delete_activity')
    when app_has_permission.flag in ($q$);
  submit:=replace(submit,'if public.is_delegated_activity_operator() then',
    $q$if (public.is_delegated_activity_operator() and p_type is distinct from 'delete_activity')
      or (p_type='create_activity' and p_proposal_item is not null and p_original ? 'workshop_list_id'
          and public.app_current_role()='admin') then$q$);
  apply_fn:=replace(apply_fn,'if not public.is_delegated_activity_operator() or incoming.request_type not in',
    $q$if not (public.is_delegated_activity_operator() or (coalesce(public.app_current_role()='admin',false)
       and incoming.request_type='create_activity' and incoming.proposal_conversion_item is not null))
       or incoming.request_type not in$q$);
  guard:=replace(guard,$q$if (new.request_type='delete_activity' and not public.app_can_delete_activity())$q$,
    $q$if (new.request_type='delete_activity' and not public.activity_allowed('can_request_delete_activity'))$q$);
  guard:=replace(guard,$q$in ('create_activity','edit_activity','delete_activity')$q$,$q$in ('create_activity','edit_activity')$q$);
  guard:=replace(guard,$q$if coalesce(old.request_type,'edit_activity')=any(scoped)$q$,
    $q$if old.request_type='delete_activity' and public.app_can_delete_activity() then
      if tg_op='DELETE' then return old; end if;
      return new;
    end if;
    if tg_op='UPDATE' and old.status='pending' and new.status='already_applied'
      and old.request_type='create_activity' and old.proposal_conversion_item is not null
      and old.requested_by_user_id=actor and exists(
        select from activity_workflow.direct_writes w where w.xid=txid_current() and w.actor=auth.uid()
          and w.row_id=new.source_row_id and w.submission=old.activity_submission_key)
      then return new; end if;
    if coalesce(old.request_type,'edit_activity')=any(scoped)$q$);
  apply_fn:=replace(apply_fn,$q$if r.requested_by_user_id in ('1500','5000','6000') and not activity_workflow.is_designated_reviewer()$q$,
    $q$if r.request_type is distinct from 'delete_activity' and r.requested_by_user_id in ('1500','5000','6000') and not activity_workflow.is_designated_reviewer()$q$);
  archive_fn:=replace(archive_fn,'if p_request_id is not null and not activity_workflow.is_designated_reviewer()',
    'if p_request_id is not null and not public.app_can_delete_activity()');

  -- Reconcile only the same actor's identical pre-direct proposal request.
  -- Preserve all other pending requests and the converter's row locks.
  submit:=replace(submit,$q$if found and public.is_delegated_activity_operator() then raise exception 'existing_activity_submission'; end if;
      if found then return$q$,
    $q$if found and public.is_delegated_activity_operator() then
        if p_proposal_item is null or not exists(select from public.edit_requests e
          where e.request_id=existing and e.status='pending' and e.request_type='create_activity'
            and e.proposal_conversion_item=p_proposal_item and e.requested_payload=patch for update)
          then raise exception 'existing_activity_submission'; end if;
      elsif found then return$q$);
  submit:=replace(submit,'and ((not creating and e.source_row_id=a.row_id',
    'and e.request_id is distinct from existing and ((not creating and e.source_row_id=a.row_id');
  submit:=replace(submit,'select row_id into existing from activity_workflow.direct_writes','perform 1 from activity_workflow.direct_writes');
  submit:=replace(submit,'return activity_workflow.apply_activity(incoming,','v:=activity_workflow.apply_activity(incoming,');
  submit:=replace(submit,$q$case when not creating then p_original->'schedule_correction' end,false);$q$,
    $q$case when not creating then p_original->'schedule_correction' end,false);
      if existing is not null then
        update public.edit_requests set status='already_applied',source_row_id=v->>'row_id',
          reviewed_at=now()::text,review_note='נוצר ישירות מתוך ההצעה'
          where request_id=existing and status='pending';
        if not found then raise exception 'proposal_changed'; end if;
      end if;
      return v;$q$);

  -- A new series clock applies from today. Snapshot only inherited hours of
  -- unchanged past dates. Explicit overrides and moved dates stay validated.
  apply_fn:=replace(apply_fn,'perform activity_workflow.validate_reviewed_schedule(a,patch,p_schedule_ack,p_preview);',
    $q$if incoming.request_type='edit_activity' and patch ?| array['start_time','end_time']
          and a.start_time is not null and a.end_time is not null then
          declare
            prior jsonb:=to_jsonb(a);
            proposed jsonb:=prior||patch;
            clocks jsonb:=coalesce(patch->'meeting_time_overrides',a.meeting_time_overrides,'{}');
            today date:=(statement_timestamp() at time zone 'Asia/Jerusalem')::date;
            d text;
          begin
            for i in 1..35 loop
              d:=prior->>('date_'||i);
              if d::date<today and proposed->>('date_'||i)=d and not (clocks ? d) then
                clocks:=clocks||jsonb_build_object(d,jsonb_build_object(
                  'start_time',to_char(a.start_time,'HH24:MI'),'end_time',to_char(a.end_time,'HH24:MI')));
              end if;
            end loop;
            if clocks is distinct from a.meeting_time_overrides then
              patch:=patch||jsonb_build_object('meeting_time_overrides',clocks);
            end if;
          end;
        end if;
        perform activity_workflow.validate_reviewed_schedule(a,patch,p_schedule_ack,p_preview);
        if incoming.request_type='edit_activity' and patch ? 'meeting_time_overrides' then
          update activity_workflow.direct_writes set after_values=after_values||patch
            where xid=txid_current() and actor=auth.uid() and row_id is null;
        end if;$q$);
  -- A proposal's commercial text remains unchanged. Carry the explicit
  -- operational workshop selection on the direct conversion receipt.
  submit:=replace(submit,'values(u.user_id,submission,old_values,patch);',
    $q$values(u.user_id,submission,case when creating then old_values
        else old_values||jsonb_build_object('row_id',a.row_id) end,case when p_proposal_item is not null and p_original ? 'workshop_list_id'
        then patch||jsonb_build_object('workshop_list_id',(p_original->>'workshop_list_id')::bigint,
          'proposal_item_id',p_proposal_item) else patch end);$q$);
  if strpos(submit,'old_values||jsonb_build_object(''row_id''')=0 or strpos(submit,'perform 1 from activity_workflow.direct_writes')=0
    or strpos(apply_fn,'incoming.proposal_conversion_item is not null')=0
    or strpos(submit,'e.requested_payload=patch')=0 or strpos(submit,'v:=activity_workflow.apply_activity')=0
    or strpos(submit,'return v;')=0 or strpos(submit,'distinct from existing')=0
    or strpos(apply_fn,'clocks:=clocks')=0 or strpos(guard,'w.submission=')=0
    or strpos(allowed,'or public.is_delegated_activity_operator()')=0 then raise exception 'unexpected_activity_workflow';end if;
  execute allowed;
  execute perms;
  execute guard;
  execute submit;
  execute apply_fn;
  execute archive_fn;
end $migration$;

create or replace function public.activity_request_delegation_visible(p_type text,p_requester text)
returns boolean language sql stable security definer set search_path='' as $$
  select case when p_type='delete_activity' then public.app_can_delete_activity() or p_requester=public.app_current_user_id()
    when coalesce(p_type,'edit_activity') in ('edit_activity','create_activity','course_assignment_exception','course_meeting_substitution')
    and (p_requester in ('1500','5000','6000') or public.is_delegated_activity_operator())
    then coalesce(p_requester=public.app_current_user_id() or activity_workflow.is_designated_reviewer(),false)
    else true end
$$;

create or replace function activity_workflow.guard_meeting_times() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' and new.meeting_time_overrides='{}' then return new; end if;
  if tg_op='UPDATE' and old.meeting_time_overrides=new.meeting_time_overrides then return new; end if;
  if tg_op='UPDATE' and public.is_delegated_activity_operator() and exists(
    select from activity_workflow.direct_writes w where w.xid=txid_current() and w.actor=auth.uid()
      and w.row_id is null and w.submission is null and w.before_values->>'row_id'=new.row_id
      and w.after_values->'meeting_time_overrides'=new.meeting_time_overrides
  ) then return new; end if;
  if not activity_workflow.is_designated_reviewer() or not exists(
    select from activity_workflow.review_corrections c where c.activity_id=new.row_id
      and c.transaction_id=txid_current() and c.applied_patch->'meeting_time_overrides'=new.meeting_time_overrides
  ) then raise exception 'designated_activity_reviewer_required' using errcode='42501'; end if;
  return new;
end $$;

-- Enrich the already authorised neighbouring meetings once, before hashing the preview.
do $migration$
declare
  src text:=pg_get_functiondef('scheduling_manual_private.prepare(text,bigint,jsonb,time,time,text,date,timestamptz)'::regprocedure);
  marker text:='return result||jsonb_build_object';
begin
  if strpos(src,marker)=0 then raise exception 'unexpected_scheduling_preview'; end if;
  execute replace(src,marker,$patch$
    if jsonb_array_length(result->'warnings')>0 then
      select jsonb_set(result,'{warnings}',jsonb_agg(case when b.row_id is null then w
        else w||jsonb_strip_nulls(jsonb_build_object('activityName',b.activity_name,'school',b.school)) end order by ord))
      into result from jsonb_array_elements(result->'warnings') with ordinality as entries(w,ord)
      left join public.activities b on b.row_id=w->>'otherActivity';
    end if;
    $patch$||marker);
end $migration$;
