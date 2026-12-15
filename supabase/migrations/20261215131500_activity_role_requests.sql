-- Role grants apply only to activity operations. Never grant access to the
-- private schema through PostgREST. Existing module-specific permissions stay intact.
create schema activity_workflow;
revoke all on schema activity_workflow from public, anon, authenticated;

create function public.activity_role_allows(p_role text, p_key text)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(case p_key
    when 'view_activities' then p_role in ('admin','operation_manager','business_development_manager','activities_manager','domain_manager','finance','authorized_user')
    when 'can_edit_direct' then p_role in ('admin','operation_manager','business_development_manager')
    when 'can_add_activity' then p_role in ('admin','operation_manager')
    when 'can_request_edit' then p_role in ('admin','activities_manager','domain_manager','finance')
    when 'can_request_create_activity' then p_role in ('admin','business_development_manager','activities_manager','domain_manager')
    when 'can_review_requests' then p_role in ('admin','operation_manager')
    when 'can_delete_activity' then p_role in ('admin','operation_manager')
    when 'can_request_delete_activity' then p_role in ('admin','operation_manager','business_development_manager','activities_manager','domain_manager','finance')
    when 'can_approve_delete_activity' then p_role='admin'
    when 'manage_activity_archive' then p_role='admin'
    else false end,false)
$$;

create function public.activity_allowed(p_key text) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and public.activity_role_allows(public.app_current_role(), p_key)
$$;

-- Add a parallel, row-scoped policy. The existing helpers, grants, triggers
-- and permissive policies remain authoritative outside school_2027.
create policy activity_create_2027 on public.activities for insert to authenticated
  with check (activity_season='school_2027' and public.activity_allowed('can_add_activity'));
create policy activity_create_matrix on public.activities as restrictive for insert to authenticated
  with check (activity_season is distinct from 'school_2027' or public.activity_allowed('can_add_activity'));
create policy activity_edit_2027 on public.activities for update to authenticated
  using (activity_season='school_2027' and public.activity_allowed('can_edit_direct'))
  with check (activity_season='school_2027' and public.activity_allowed('can_edit_direct'));
create policy activity_update_matrix on public.activities as restrictive for update to authenticated
  using (activity_season is distinct from 'school_2027' or public.activity_allowed('can_edit_direct'))
  with check (activity_season is distinct from 'school_2027' or public.activity_allowed('can_edit_direct'));

-- Linked tables have separate read policies. Do not change SELECT visibility.
do $linked$
declare item record; active text; op text; rule text; policy text;
begin
  for item in select * from (values ('activity_meetings','source_row_id','row_id'),
    ('activity_schools','activity_id','id'),('activity_funding_sources','activity_id','id')) v(tbl,col,ref) loop
    active:=format('exists(select from public.activities a where a.%I=%I.%I and a.activity_season=''school_2027'')',item.ref,item.tbl,item.col);
    foreach op in array array['insert','update','delete'] loop
      if op='delete' and item.tbl='activity_meetings' then continue; end if;
      foreach policy in array array['permissive','restrictive'] loop
        rule:='('||case when policy='permissive' then active||' and ' else 'not '||active||' or ' end||
          'public.activity_allowed(''can_edit_direct''))';
        execute format('create policy %I on public.%I as %s for %s to authenticated %s %s',
          'school_2027_'||op||'_'||policy,item.tbl,policy,op,
          case when op='insert' then '' else 'using '||rule end,
          case when op='delete' then '' else 'with check '||rule end);
      end loop;
    end loop;
  end loop;
end $linked$;

-- Match the original activity for edits and the proposed season for creation.
-- A direct writer cannot relabel a 2027 edit as a legacy creation or vice versa.
create function public.legacy_activity_request(kind text,src text,payload jsonb)
returns boolean language sql stable security definer set search_path='' as $$
  select case when kind='create_activity' then
    payload->>'activity_season' in ('regular','summer_2026') and
    not exists(select from public.activities where row_id=src and activity_season='school_2027')
  when coalesce(kind,'edit_activity')='edit_activity' then
    exists(select from public.activities where row_id=src and activity_season in ('regular','summer_2026'))
  else false end
$$;
create policy activity_request_insert_scope on public.edit_requests as restrictive for insert to authenticated
  with check (public.legacy_activity_request(request_type,source_row_id,requested_payload));
create policy activity_request_update_scope on public.edit_requests as restrictive for update to authenticated
  using (public.legacy_activity_request(request_type,source_row_id,requested_payload))
  with check (public.legacy_activity_request(request_type,source_row_id,requested_payload));
create policy activity_requests_read_scope on public.edit_requests as restrictive for select to authenticated using (
  request_type is distinct from 'delete_activity' or public.activity_allowed('can_approve_delete_activity')
  or requested_by_user_id=public.app_current_user_id()
);
alter table public.edit_requests add column request_note text, add column conflict_values jsonb,
  add column activity_submission_key text, add column proposal_conversion_item uuid;
create unique index one_pending_activity_removal on public.edit_requests(source_row_id)
  where request_type='delete_activity' and status='pending';
create unique index one_activity_submission on public.edit_requests(requested_by_user_id,activity_submission_key)
  where activity_submission_key is not null and status in ('pending','approved');
create unique index one_proposal_conversion on public.edit_requests(proposal_conversion_item)
  where proposal_conversion_item is not null and status='pending';

-- Store the original activity, actor and impact summary separately from the
-- live record. Existing activities_audit_log continues to track column diffs.
create table activity_workflow.archives (
  event_id bigint generated always as identity primary key,
  activity_id bigint not null, row_id text not null, snapshot jsonb not null,
  impact jsonb not null, reason text not null check(btrim(reason)<>''),
  archived_by uuid not null default auth.uid(), archived_at timestamptz not null default now(),
  restored_by uuid, restored_at timestamptz, request_id text
);
create unique index one_active_archive on activity_workflow.archives(activity_id) where restored_at is null;
alter table activity_workflow.archives enable row level security;

-- A protected transaction-local authorization record prevents a direct PATCH,
-- a definer RPC or a client-supplied session variable from acting as a restore.
create table activity_workflow.transitions (
  xid bigint, activity_id bigint, primary key(xid,activity_id)
);
alter table activity_workflow.transitions enable row level security;
create function activity_workflow.guard_write() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' and (old.activity_season is not distinct from 'school_2027') <>
     (new.activity_season is not distinct from 'school_2027') then
    raise exception 'activity_season_boundary' using errcode='42501';
  end if;
  if (case when tg_op='DELETE' then old.activity_season else new.activity_season end)
    is distinct from 'school_2027' then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  if tg_op='DELETE' then raise exception 'activity_physical_delete_disabled' using errcode='42501'; end if;
  if auth.uid() is null and current_setting('role',true) not in ('authenticated','anon') then return new; end if;
  if new.status='נמחק' or (new.status in ('סגור','closed','inactive') and old.status is distinct from new.status
    and not exists(select from activity_workflow.transitions where xid=txid_current() and activity_id=new.id)) then raise exception 'use_activity_archive' using errcode='42501'; end if;
  if tg_op='INSERT' then
    if not public.activity_allowed('can_add_activity') or new.status='סגור' then
      raise exception 'forbidden_add_activity' using errcode='42501';
    end if;
    return new;
  end if;
  if new.id is distinct from old.id or new.row_id is distinct from old.row_id then
    raise exception 'immutable_activity_identity' using errcode='42501';
  end if;
  if old.status in ('סגור','נמחק') and (new.status is distinct from old.status or
      exists(select from activity_workflow.archives where activity_id=old.id and restored_at is null))
     and not exists(select from activity_workflow.transitions where xid=txid_current() and activity_id=old.id) then
    raise exception 'use_activity_restore' using errcode='42501';
  end if;
  if not public.activity_allowed('can_edit_direct') then
    -- RLS denies generic PATCH. Preserve only the existing constrained finance
    -- completion operation, and automatic draft invalidation by nested triggers.
    if pg_trigger_depth()>1 and new.status is not distinct from old.status and
       (to_jsonb(new)-array['draft_emp_id','draft_instructor_name','draft_created_at','draft_created_by',
         'draft_proposed_meetings','instructor_assignment_status','updated_at']) =
       (to_jsonb(old)-array['draft_emp_id','draft_instructor_name','draft_created_at','draft_created_by',
         'draft_proposed_meetings','instructor_assignment_status','updated_at']) then return new; end if;
    if public.app_has_permission('manage_finance_transactions') and not exists(
      select from jsonb_each(to_jsonb(new)) e where e.value is distinct from to_jsonb(old)->e.key
        and e.key not in ('price','sessions','course_hourly_rate','course_hourly_rate_source','course_meeting_hours',
          'funding','is_gefen_funded','school_id','school','authority_id','authority','district','updated_at',
          'activity_no','gefen_number','start_time','end_time','contact_email','start_date','end_date')
        and e.key !~ '^date_([1-9]|[12][0-9]|3[0-5])$'
    ) then return new; end if;
    raise exception 'forbidden_save_activity' using errcode='42501';
  end if;
  return new;
end $$;
create trigger activity_matrix_write before insert or update or delete on public.activities
  for each row execute function activity_workflow.guard_write();

create function public.activity_removal_impact(p_row_id text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.activities; item record; found_link boolean; links text[]:='{}'; n int;
begin
  if not public.activity_allowed('can_request_delete_activity') then raise exception 'forbidden' using errcode='42501'; end if;
  select * into strict a from public.activities where row_id=p_row_id;
  if a.activity_season is distinct from 'school_2027' then raise exception 'activity_unavailable'; end if;
  -- Check actual FKs (including private schemas), plus historical logical keys.
  for item in
    select distinct c.conrelid::regclass as rel,k.attname as col, r.attname as target
    from pg_constraint c join pg_attribute k on k.attrelid=c.conrelid and k.attnum=c.conkey[1]
    join pg_attribute r on r.attrelid=c.confrelid and r.attnum=c.confkey[1]
    where c.confrelid='public.activities'::regclass and c.contype='f'
    union
    select t.oid::regclass,k.attname,case when k.attname='activity_id' then 'id' else 'row_id' end
    from pg_class t join pg_attribute k on k.attrelid=t.oid
    where t.relnamespace='public'::regnamespace and t.relkind in ('r','p') and not k.attisdropped
      and k.attname in ('activity_row_id','source_row_id','activity_id')
      and t.relname not like '%backup%' and t.relname not like '%tmp%' and t.relname not in ('activities_audit_log','edit_requests')
  loop
    execute format('select exists(select from %s where %I::text=$1)',item.rel,item.col)
      into found_link using to_jsonb(a)->>item.target;
    if found_link then links:=array_append(links,item.rel::text); end if;
  end loop;
  if a.proposal_agreement_id is not null or a.proposal_item_id is not null then links:=array_append(links,'proposals_agreements'); end if;
  if a.emp_id is not null or nullif(a.emp_id_2,'') is not null then links:=array_append(links,'instructor'); end if;
  select count(*) into n from jsonb_each_text(to_jsonb(a)) e where key ~ '^date_[0-9]+$' and case when key ~ '^date_[0-9]+$' then value::date<=current_date else false end;
  return jsonb_build_object('status',a.status,'past_dates',n,
    'reported_meetings',(select count(distinct (meeting_no,report_date)) from public.attendance_records
      where activity_id=a.id or activity_row_id=a.row_id),'links',links,'school',a.school,'activity_name',a.activity_name,'row_id',a.row_id);
end $$;

create function public.archive_activity(p_row_id text,p_reason text,p_request_id text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.activities; impact jsonb;
begin
  if not public.activity_allowed('can_delete_activity') or (p_request_id is not null and not public.activity_allowed('can_approve_delete_activity'))
    then raise exception 'forbidden_delete_activity' using errcode='42501'; end if;
  if p_request_id is not null and not exists(select from public.edit_requests
    where request_id=p_request_id and source_row_id=p_row_id and request_type='delete_activity'
      and status='pending' and request_note=p_reason) then raise exception 'invalid_removal_request'; end if;
  if nullif(btrim(p_reason),'') is null then raise exception 'removal_reason_required'; end if;
  select * into strict a from public.activities where row_id=p_row_id for update;
  if a.status in ('סגור','נמחק') or a.activity_season is distinct from 'school_2027' then raise exception 'activity_unavailable'; end if;
  impact:=public.activity_removal_impact(p_row_id);
  insert into activity_workflow.archives(activity_id,row_id,snapshot,impact,reason,request_id)
    values(a.id,p_row_id,to_jsonb(a),impact,btrim(p_reason),p_request_id);
  insert into activity_workflow.transitions values(txid_current(),a.id);
  update public.activities set status='סגור' where id=a.id;
  if not found then raise exception 'archive_failed'; end if;
  delete from activity_workflow.transitions where xid=txid_current() and activity_id=a.id;
  return impact;
end $$;

create function public.restore_activity(p_row_id text) returns void
language plpgsql security definer set search_path='' as $$
declare a public.activities; previous jsonb;
begin
  if not public.activity_allowed('manage_activity_archive') then raise exception 'forbidden_restore' using errcode='42501'; end if;
  select * into strict a from public.activities where row_id=p_row_id for update;
  if a.status is distinct from 'סגור' or a.activity_season is distinct from 'school_2027' then raise exception 'not_archived'; end if;
  select snapshot into previous from activity_workflow.archives where activity_id=a.id and restored_at is null for update;
  if exists(select from public.activities b where b.id<>a.id and b.status not in ('סגור','נמחק','בוטל')
     and (b.row_id=a.row_id or (a.proposal_item_id is not null and b.proposal_item_id=a.proposal_item_id and
        b.proposal_item_sequence is not distinct from a.proposal_item_sequence))) then raise exception 'restore_conflict'; end if;
  if exists(select from public.activities b where b.id<>a.id and b.status not in ('סגור','נמחק','בוטל')
    and array_remove(array[a.emp_id::text,nullif(a.emp_id_2,'')],null) &&
        array_remove(array[b.emp_id::text,nullif(b.emp_id_2,'')],null)
    and a.start_time<b.end_time and b.start_time<a.end_time and exists(
      select from jsonb_each_text(to_jsonb(a)) ad join jsonb_each_text(to_jsonb(b)) bd on bd.value=ad.value
      where ad.key ~ '^date_[0-9]+$' and bd.key ~ '^date_[0-9]+$' and ad.value<>'' ))
    then raise exception 'restore_assignment_conflict'; end if;
  insert into activity_workflow.transitions values(txid_current(),a.id);
  update public.activities set status=coalesce(previous->>'status','פתוח') where id=a.id;
  if not found then raise exception 'restore_failed'; end if;
  delete from activity_workflow.transitions where xid=txid_current() and activity_id=a.id;
  update activity_workflow.archives set restored_by=auth.uid(),restored_at=now() where activity_id=a.id and restored_at is null;
end $$;

-- The allowlist mirrors the activity editor, never arbitrary JSON keys.
create function activity_workflow.patch(a public.activities, payload jsonb, creating boolean)
returns jsonb language plpgsql set search_path='' as $$
declare field text; typed jsonb; result jsonb:='{}'; v jsonb;
begin
  if jsonb_typeof(payload) is distinct from 'object' then raise exception 'invalid_activity_payload'; end if;
  for field,v in select * from jsonb_each(payload) loop
    if field ~ '^meeting_note_([0-9]|[12][0-9]|3[0-4])$' then
      if jsonb_typeof(v) not in ('string','null') then raise exception 'invalid_meeting_note'; end if;
      continue;
    end if;
    if field in ('school_ids','funding_sources') then
      if jsonb_typeof(v)<>'array' or (field='school_ids' and not creating) then raise exception 'invalid_activity_links'; end if;
      continue;
    end if;
    if field='row_id' and creating then continue; end if;
    if field !~ '^date_([1-9]|[12][0-9]|3[0-5])$' and field not in (
      'activity_family','activity_manager','district','authority_id','school_id','authority','school','grade','class_group',
      'tour_location','activity_type','item_type','activity_season','activity_domain','activity_no','gefen_number',
      'activity_name','activity_name_override','sessions','price','course_hourly_rate','funding','exists_in_gefen',
      'start_time','end_time','emp_id','instructor_name','emp_id_2','instructor_name_2','start_date','end_date',
      'status','notes','finance_status','finance_notes','participants_count','school_contact_id','contact_name',
      'contact_phone','contact_email','instruction_language','required_instructor_gender'
    ) or jsonb_typeof(v) in ('array','object') then raise exception 'invalid_activity_field %',field; end if;
    if v='""' then payload:=jsonb_set(payload,array[field],'null'); end if;
  end loop;
  typed:=to_jsonb(jsonb_populate_record(a,payload-'row_id'));
  if typed->>'activity_season' is distinct from 'school_2027' or typed->>'status' in ('סגור','closed','inactive','נמחק') then
    raise exception 'activity_period_or_status_invalid';
  end if;
  if creating and (coalesce(typed->>'instruction_language','') not in ('he','ar')
      or nullif(btrim(typed->>'activity_name'),'') is null or typed->>'status'='סגור'
      or coalesce(typed->>'emp_id',typed->>'emp_id_2',typed->>'instructor_name',typed->>'instructor_name_2') is not null)
    then raise exception 'invalid_new_activity'; end if;
  if payload ? 'instruction_language' and coalesce(typed->>'instruction_language','') not in ('he','ar') then
    raise exception 'invalid_instruction_language'; end if;
  if payload ? 'required_instructor_gender' and coalesce(typed->>'required_instructor_gender','') not in ('male','female','any') then
    raise exception 'invalid_instructor_gender'; end if;
  if creating and (nullif(btrim(typed->>'school'),'') is null and typed->>'school_id' is null and
    coalesce(jsonb_array_length(payload->'school_ids'),0)=0) then raise exception 'missing_school'; end if;
  if typed->>'school_id' is not null and typed->>'authority_id' is not null and not exists(
    select from public.schools where id=(typed->>'school_id')::bigint and authority_id=(typed->>'authority_id')::bigint
  ) then raise exception 'school_authority_mismatch'; end if;
  for field in select jsonb_object_keys(payload-'row_id'-'funding_sources'-'school_ids') loop
    if field like 'meeting_note_%' then continue; end if;
    if creating or nullif(to_jsonb(a)->>field,'') is distinct from nullif(typed->>field,'') then
      result:=result||jsonb_build_object(field,typed->field);
    end if;
  end loop;
  return result;
end $$;

create function activity_workflow.funding(p_id bigint) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('funding_source_id',funding_source_id,'amount',amount)
    order by funding_source_id),'[]') from public.activity_funding_sources where activity_id=p_id
$$;

create function public.pending_activity_deletions() returns table(source_row_id text)
language sql stable security definer set search_path='' as $$
  select r.source_row_id from public.edit_requests r where public.activity_allowed('can_request_delete_activity')
    and r.request_type='delete_activity' and r.status='pending'
$$;

-- Keep the existing group conversion and all its validations private to review.
-- Abort on upstream signature or authorization changes.
do $copy$
declare src text:=pg_get_functiondef('public.share_israa_activity_group(uuid,uuid,integer)'::regprocedure);
begin
  if position('if not public.app_can_manage_israa() then' in src)=0 then raise exception 'unexpected group converter'; end if;
  execute replace(replace(src,'FUNCTION public.share_israa_activity_group(','FUNCTION activity_workflow.convert_group('),
    'if not public.app_can_manage_israa() then','if not public.activity_allowed(''can_review_requests'') then');
end $copy$;
alter table public.edit_requests add column group_ref jsonb;
create function activity_workflow.group_values(ref jsonb) returns jsonb language plpgsql set search_path='' as $$
declare t public.israa_program_tracking; draft jsonb; n integer:=(ref->>'number')::integer;
begin
  select * into strict t from public.israa_program_tracking where id=(ref->>'tracking')::uuid for update;
  select value into strict draft from jsonb_array_elements(t.selected_activity_drafts)
    where value->>'proposal_item_id'=ref->>'item';
  if n is null or n<1 or not exists(select from jsonb_array_elements(t.proposal_items) where value->>'proposal_item_id'=ref->>'item')
    or exists(select from public.activities where israa_tracking_id=t.id and israa_source_item_id=(ref->>'item')::uuid and israa_group_number=n)
    then raise exception 'invalid_or_shared_group'; end if;
  return (draft-'group_overrides')||coalesce(draft->'group_overrides'->n::text,'{}');
end $$;

create function public.submit_activity_request(p_type text,p_row_id text,p_values jsonb default '{}',
  p_original jsonb default '{}',p_note text default null,p_proposal_item uuid default null,p_group jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  a public.activities; u public.users; patch jsonb:='{}'; old_values jsonb:='{}'; key text;
  rid text:='REQ-'||gen_random_uuid(); submission text; existing text; v jsonb; orig jsonb;
  creating boolean:=p_type='create_activity'; proposal_name text; proposal_school text;
begin
  if not public.activity_allowed(case p_type when 'edit_activity' then 'can_request_edit'
    when 'create_activity' then 'can_request_create_activity' when 'delete_activity' then 'can_request_delete_activity' end)
    then raise exception 'forbidden_request' using errcode='42501'; end if;
  select * into strict u from public.users where auth_user_id=auth.uid() and is_active;
  if not creating then
    select * into strict a from public.activities where row_id=p_row_id for update;
    if a.activity_season is distinct from 'school_2027' or a.status in ('סגור','נמחק') then raise exception 'activity_unavailable'; end if;
  end if;
  if p_group is not null then
    if not creating or p_proposal_item is not null or not coalesce(public.app_can_manage_israa(),false)
      then raise exception 'group_forbidden' using errcode='42501'; end if;
    p_group:=jsonb_build_object('tracking',(p_group->>'tracking')::uuid,'item',(p_group->>'item')::uuid,'number',(p_group->>'number')::int);
    v:=activity_workflow.group_values(p_group);
    p_group:=p_group||jsonb_build_object('digest',md5(v::text));
    select jsonb_object_agg(e.key,e.value) into patch from jsonb_each(v) e where e.key in
      ('school','authority','activity_name','activity_type','start_date','end_date','start_time','end_time','sessions','price','instruction_language','notes','grade','class_group');
    if coalesce(patch->>'instruction_language','') not in ('he','ar') then raise exception 'invalid_instruction_language'; end if;
    patch:=patch||jsonb_build_object('group_number',p_group->'number','activity_season','school_2027','activity_domain','E');
    p_values:='{}';
  elsif p_proposal_item is not null then
    if not creating or not coalesce(public.app_can_manage_proposals_agreements(),false)
      then raise exception 'proposal_forbidden' using errcode='42501'; end if;
    -- Only the dedicated 2027 converter may create the linked rows.
    select i.item_name,p.school_framework into strict proposal_name,proposal_school
      from public.proposal_agreement_items i join public.proposals_agreements p on p.id=i.proposal_agreement_id
      where i.id=p_proposal_item and p.archived_at is null
        and upper(btrim(p.proposal_domain))='Y'
        and lower(btrim(coalesce(i.proposal_group,''))) not in ('summer','קיץ','קיץ תשפ"ו','קיץ תשפ״ו')
        and lower(btrim(p.status)) in ('approved','sent','מאושר','מאושר וחתום','נשלח');
    p_values:=jsonb_build_object('instruction_language',p_values->>'instruction_language',
      'activity_name',proposal_name,'school',proposal_school,'activity_season','school_2027');
  end if;
  if p_type='delete_activity' then
    if nullif(btrim(p_note),'') is null then raise exception 'removal_reason_required'; end if;
    if exists(select from public.edit_requests where source_row_id=p_row_id and request_type=p_type and status='pending')
      then raise exception 'duplicate_removal_request'; end if;
  else
    if p_group is null then patch:=activity_workflow.patch(a,p_values,creating); end if;
    for key,v in select * from jsonb_each(p_values) where jsonb_each.key ~ '^meeting_note_[0-9]+$' loop
      select to_jsonb(m.notes) into orig from public.activity_meetings m where m.source_row_id=a.row_id
        and m.meeting_no=((substr(key,14))::int+1)::text for update;
      if coalesce(orig#>>'{}','')<>coalesce(v#>>'{}','') then
        patch:=patch||jsonb_build_object(key,v);
        old_values:=old_values||jsonb_build_object(key,orig);
      end if;
    end loop;
    if p_values ? 'school_ids' then patch:=patch||jsonb_build_object('school_ids',p_values->'school_ids'); end if;
    if p_values ? 'funding_sources' then
      select coalesce(jsonb_agg(jsonb_build_object('funding_source_id',funding_source_id,'amount',amount)
        order by funding_source_id),'[]') into v from jsonb_to_recordset(p_values->'funding_sources') as f(funding_source_id uuid,amount numeric);
      if creating or v<>activity_workflow.funding(a.id) then patch:=patch||jsonb_build_object('funding_sources',v); end if;
    end if;
    if patch='{}' then raise exception 'no_activity_changes_to_request'; end if;
    if not creating then
      for key in select jsonb_object_keys(patch) loop
        orig:=case when key like 'meeting_note_%' then old_values->key when key='funding_sources' then activity_workflow.funding(a.id) else to_jsonb(a)->key end;
        if p_original ? key and (case
          when key='funding_sources' then p_original->key is distinct from orig
          when jsonb_typeof(orig)='number' then nullif(p_original->>key,'')::numeric is distinct from (orig#>>'{}')::numeric
          when p_original->>key ~ '^[0-9]{2}:[0-9]{2}$' and orig#>>'{}'=(p_original->>key)||':00' then false
          else nullif(p_original->>key,'') is distinct from nullif(orig#>>'{}','') end) then
          raise exception 'stale_activity_form';
        end if;
        old_values:=old_values||jsonb_build_object(key,orig);
      end loop;
    else
      submission:=md5(patch::text||coalesce(p_proposal_item::text,p_group::text,''));
      perform pg_advisory_xact_lock(hashtextextended(submission,0));
      select request_id into existing from public.edit_requests
        where requested_by_user_id=u.user_id::text and activity_submission_key=submission and status in ('pending','approved');
      if found then return jsonb_build_object('request_id',existing,'duplicate',true); end if;
    end if;
  end if;
  insert into public.edit_requests(request_id,request_type,source_sheet,source_row_id,activity_name,school,authority,
    requested_by_user_id,requested_by_name,requested_at,status,active,request_note,
    changed_fields,original_values,requested_values,requested_payload,activity_submission_key,proposal_conversion_item,group_ref)
  values(rid,p_type,'activities',coalesce(a.row_id,''),coalesce(a.activity_name,patch->>'activity_name'),
    coalesce(a.school,patch->>'school'),coalesce(a.authority,patch->>'authority'),u.user_id,coalesce(u.full_name,u.name),
    now()::text,'pending','yes',nullif(btrim(p_note),''),
    coalesce((select jsonb_agg(k order by k)::text from jsonb_object_keys(patch) k where not creating),'[]'),
    old_values::text,case when creating then '{}' else patch::text end,case when creating then patch end,submission,p_proposal_item,p_group);
  return jsonb_build_object('request_id',rid,'request_type',p_type,'status','pending');
end $$;

create function public.review_activity_request(p_id text,p_decision text,p_note text default null,p_language text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r public.edit_requests; u public.users; a public.activities; patch jsonb; original jsonb; current_values jsonb;
  conflicts jsonb:='{}'; key text; cols text; vals text; creating boolean; funding_list jsonb; schools jsonb;
  new_id text; result jsonb; decision text:=p_decision;
begin
  if not public.activity_allowed('can_review_requests') then raise exception 'forbidden_review' using errcode='42501'; end if;
  if decision is null or decision not in ('approved','rejected') then raise exception 'invalid_decision'; end if;
  select * into strict r from public.edit_requests where request_id=p_id for update;
  if r.request_type is null or r.request_type not in ('create_activity','edit_activity','delete_activity')
    or (r.request_type='delete_activity' and not public.activity_allowed('can_approve_delete_activity'))
    then raise exception 'forbidden_review_type' using errcode='42501'; end if;
  if (r.request_type='create_activity' and r.requested_payload->>'activity_season' is distinct from 'school_2027')
    or (r.request_type<>'create_activity' and not exists(select from public.activities
      where row_id=r.source_row_id and activity_season='school_2027')) then
    raise exception 'activity_unavailable';
  end if;
  if r.status is distinct from 'pending' and not (r.request_type='edit_activity' and r.status='conflict' and decision='rejected')
    then raise exception 'edit_request_already_reviewed'; end if;
  select * into strict u from public.users where auth_user_id=auth.uid() and is_active;
  creating:=r.request_type='create_activity';
  if decision='approved' then
    if r.request_type='delete_activity' then
      perform public.archive_activity(r.source_row_id,r.request_note,r.request_id);
    elsif creating and r.group_ref is not null then
      if md5(activity_workflow.group_values(r.group_ref)::text) is distinct from r.group_ref->>'digest'
        then raise exception 'group_draft_changed'; end if;
      result:=activity_workflow.convert_group((r.group_ref->>'tracking')::uuid,(r.group_ref->>'item')::uuid,(r.group_ref->>'number')::int);
      new_id:=result->'activity'->>'row_id';
      if new_id is null then raise exception 'group_not_created'; end if;
    elsif r.proposal_conversion_item is not null and creating then
      perform 1 from public.proposal_agreement_items i join public.proposals_agreements p
        on p.id=i.proposal_agreement_id where i.id=r.proposal_conversion_item
        and p.archived_at is null and upper(btrim(p.proposal_domain))='Y'
        and i.item_name is not distinct from r.requested_payload->>'activity_name'
        and p.school_framework is not distinct from r.requested_payload->>'school' for update of i,p;
      if not found then raise exception 'proposal_changed'; end if;
      result:=public.create_activity_from_proposal_item_with_language(r.proposal_conversion_item,r.requested_payload->>'instruction_language');
      if coalesce((result->>'created_count')::int,0)<1 then raise exception 'proposal_already_converted'; end if;
      new_id:=result->'activity'->>'row_id';
    else
      if creating then
        patch:=r.requested_payload;
        if coalesce(patch->>'instruction_language','') not in ('he','ar') then
          patch:=patch||jsonb_build_object('instruction_language',p_language);
        end if;
      else
        select * into strict a from public.activities where row_id=r.source_row_id for update;
        if a.status in ('סגור','נמחק') or a.activity_season is distinct from 'school_2027' then raise exception 'activity_unavailable'; end if;
        patch:=r.requested_values::jsonb;
        original:=r.original_values::jsonb;
        current_values:=to_jsonb(a);
        if patch ? 'funding_sources' then
          perform 1 from public.activity_funding_sources where activity_id=a.id for update;
          current_values:=current_values||jsonb_build_object('funding_sources',activity_workflow.funding(a.id));
        end if;
        for key in select jsonb_object_keys(patch) loop
          if key like 'meeting_note_%' then
            select to_jsonb(m.notes) into result from public.activity_meetings m where m.source_row_id=a.row_id
              and m.meeting_no=((substr(key,14))::int+1)::text for update;
            current_values:=current_values||jsonb_build_object(key,result);
          end if;
          if (original ? key) is not true or nullif(current_values->>key,'') is distinct from nullif(original->>key,'') then
            conflicts:=conflicts||jsonb_build_object(key,current_values->key);
          end if;
        end loop;
        if conflicts<>'{}' then decision:='conflict'; end if;
      end if;
      if decision='approved' then
        funding_list:=patch->'funding_sources'; schools:=patch->'school_ids';
        original:=patch;
        patch:=activity_workflow.patch(a,patch,creating);
        -- Only allowlisted, quoted columns are assigned. Omitted fields keep
        -- their database defaults on insert and concurrent values on update.
        select string_agg(format('%I',k),',' order by k),string_agg(format('x.%I',k),',' order by k)
          into cols,vals from jsonb_object_keys(patch) k;
        if creating then
          new_id:='ACT-'||gen_random_uuid();
          execute format('insert into public.activities(row_id,%s) select $2,%s from jsonb_populate_record(null::public.activities,$1) x returning *',cols,vals)
            into strict a using patch,new_id;
        elsif cols is not null then
          execute format('update public.activities a set (%s)=(select %s from jsonb_populate_record(null::public.activities,$1) x) where a.id=$2 returning a.*',cols,vals)
            into strict a using patch,a.id;
        elsif funding_list is null and not exists(select from jsonb_object_keys(original) k where k like 'meeting_note_%')
          then raise exception 'empty_change'; end if;
        for key in select jsonb_object_keys(original) loop
          if key ~ '^meeting_note_[0-9]+$' then
            insert into public.activity_meetings(source_row_id,meeting_no,notes)
              values(a.row_id,((substr(key,14))::int+1)::text,coalesce(original->>key,''))
              on conflict(source_row_id,meeting_no) do update set notes=excluded.notes;
          end if;
        end loop;
        if creating or patch ? 'school_id' then
          insert into public.activity_schools(activity_id,school_id)
            select a.id,sid from (select value::bigint sid from jsonb_array_elements_text(schools)
              union select a.school_id) s where sid is not null on conflict(activity_id,school_id) do nothing;
        end if;
        if funding_list is not null then
          if exists(select from jsonb_array_elements(funding_list) j where not exists(
            select from public.funding_sources where id=(j->>'funding_source_id')::uuid)) then raise exception 'funding_source_not_found'; end if;
          delete from public.activity_funding_sources f where f.activity_id=a.id and not exists(
            select from jsonb_array_elements(funding_list) x where (x->>'funding_source_id')::uuid=f.funding_source_id);
          insert into public.activity_funding_sources(activity_id,funding_source_id,amount)
            select a.id,funding_source_id,amount from jsonb_to_recordset(funding_list) x(funding_source_id uuid,amount numeric)
            on conflict(activity_id,funding_source_id) do update set amount=excluded.amount;
          update public.activities set funding=(select string_agg(f.name,' + ' order by j.ord)
            from jsonb_array_elements(funding_list) with ordinality j(v,ord)
            join public.funding_sources f on f.id=(j.v->>'funding_source_id')::uuid) where id=a.id;
        end if;
      end if;
    end if;
  end if;
  update public.edit_requests set status=decision,reviewed_at=now()::text,reviewed_by=coalesce(u.full_name,u.name),
    reviewer_user_id=u.user_id,review_note=nullif(btrim(p_note),''),conflict_values=nullif(conflicts,'{}'),
    source_row_id=coalesce(new_id,r.source_row_id) where request_id=p_id;
  if not found then raise exception 'review_failed'; end if;
  return jsonb_build_object('request_id',p_id,'status',decision,'row_id',coalesce(new_id,r.source_row_id));
end $$;

revoke all on all functions in schema activity_workflow from public,anon,authenticated;
do $grants$
declare fn regprocedure;
begin
  foreach fn in array array['public.activity_removal_impact(text)'::regprocedure,'public.archive_activity(text,text,text)'::regprocedure,
    'public.activity_allowed(text)'::regprocedure,
    'public.legacy_activity_request(text,text,jsonb)'::regprocedure,
    'public.restore_activity(text)'::regprocedure,'public.pending_activity_deletions()'::regprocedure,
    'public.submit_activity_request(text,text,jsonb,jsonb,text,uuid,jsonb)'::regprocedure,
    'public.review_activity_request(text,text,text,text)'::regprocedure] loop
    execute format('revoke all on function %s from public,anon',fn);
    execute format('grant execute on function %s to authenticated',fn);
  end loop;
end $grants$;
notify pgrst,'reload schema';
