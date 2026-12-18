-- Earlier archive events were all created by the deletion workflow. A regular
-- closure now gets its own event and uses the existing restore permission.
alter table activity_workflow.archives
  add column event_type text not null default 'delete' check (event_type in ('close','delete')),
  alter column reason drop not null,
  alter column impact drop not null,
  add constraint activity_archive_event_details check (
    (event_type='close' and reason is null and impact is null and request_id is null)
    or (event_type='delete' and nullif(btrim(reason),'') is not null and impact is not null)
  );

drop index activity_workflow.one_active_archive;
create unique index one_active_archive on activity_workflow.archives(activity_id)
  where event_type='close' and restored_at is null;

-- Modify the installed guard in place so the delegation and finance exceptions
-- added by earlier migrations continue to apply exactly as before.
do $guard$
declare
  definition text:=pg_get_functiondef('activity_workflow.guard_write()'::regprocedure);
  original_guard text:=$old$if new.status='נמחק' or (new.status in ('סגור','closed','inactive') and old.status is distinct from new.status
    and not exists(select from activity_workflow.transitions where xid=txid_current() and activity_id=new.id)) then raise exception 'use_activity_archive' using errcode='42501'; end if;$old$;
  end_guard text:=E'  return new;\nend ';
begin
  if strpos(definition,original_guard)=0 or strpos(definition,end_guard)=0 then
    raise exception 'Unexpected activity guard definition';
  end if;
  definition:=replace(definition,original_guard,$new$
  if new.status='נמחק' and (tg_op='INSERT' or
      (old.status is distinct from new.status and not exists(
        select from activity_workflow.transitions where xid=txid_current() and activity_id=new.id
      ))) then raise exception 'use_activity_deletion' using errcode='42501'; end if;
  if tg_op='UPDATE' and old.status='נמחק' then
    raise exception 'activity_deleted' using errcode='42501';
  end if;
  if new.status in ('closed','inactive') and (tg_op='INSERT' or old.status is distinct from new.status) then
    raise exception 'invalid_activity_status' using errcode='42501';
  end if;$new$);
  definition:=replace(definition,'where activity_id=old.id and restored_at is null',
    'where activity_id=old.id and event_type=''close'' and restored_at is null');
  definition:=replace(definition,end_guard,$new$
  if new.status='סגור' and old.status is distinct from new.status then
    insert into activity_workflow.archives(activity_id,row_id,snapshot,event_type)
      values(old.id,old.row_id,to_jsonb(old),'close');
  elsif old.status='סגור' and new.status is distinct from old.status then
    update activity_workflow.archives set restored_by=auth.uid(),restored_at=now()
      where activity_id=old.id and event_type='close' and restored_at is null;
  end if;
$new$||end_guard);
  execute definition;
end $guard$;

-- Preserve the legacy deletion permission and cleanup rules in earlier periods.
-- For school_2027 the matrix guard validates the protected transition instead.
do $legacy$
declare definition text;
begin
  if to_regprocedure('public.guard_activity_deleted_status()') is not null then
    definition:=replace(pg_get_functiondef('public.guard_activity_deleted_status()'::regprocedure),chr(13),'');
    if strpos(definition,E'begin\n')=0 then raise exception 'Unexpected legacy delete guard'; end if;
    execute replace(definition,E'begin\n',E'begin\n  if old.activity_season = ''school_2027'' then return new; end if;\n');
  end if;
  if exists(select from pg_trigger where tgrelid='public.activities'::regclass
      and tgname='trg_hard_delete_activity_after_deleted_status') then
    drop trigger trg_hard_delete_activity_after_deleted_status on public.activities;
    create trigger trg_hard_delete_activity_after_deleted_status
      after update of status on public.activities for each row
      when (old.status is distinct from new.status and new.status='נמחק'
        and new.activity_season is distinct from 'school_2027')
      execute function public.hard_delete_activity_after_deleted_status();
  end if;
end $legacy$;

-- Keep the existing RPC signature for clients already deployed and for request
-- approval. Its reason, approval and designated-reviewer checks stay in place.
do $remove$
declare
  definition text:=pg_get_functiondef('public.archive_activity(text,text,text)'::regprocedure);
  previous_update text:='update public.activities set status=''סגור'' where id=a.id;';
begin
  if strpos(definition,previous_update)=0 then raise exception 'Unexpected activity deletion definition'; end if;
  execute replace(definition,previous_update,'update public.activities set status=''נמחק'' where id=a.id;');
end $remove$;

do $restore$
declare
  definition text:=pg_get_functiondef('public.restore_activity(text)'::regprocedure);
  previous_audit text:='update activity_workflow.archives set restored_by=auth.uid(),restored_at=now() where activity_id=a.id and restored_at is null;';
begin
  if strpos(definition,previous_audit)=0 then raise exception 'Unexpected activity restore definition'; end if;
  definition:=replace(definition,previous_audit,'');
  execute replace(definition,'where activity_id=a.id and restored_at is null',
    'where activity_id=a.id and event_type=''close'' and restored_at is null');
end $restore$;

-- A delegated operator can still request reopening. Its designated reviewer
-- remains the only approver, and the approved transition updates the archive.
do $delegation$
declare
  previous_archive_lookup text:='where activity_id=a.id and restored_at is null';
  deletion_lookup text:='where activity_id=a.id and event_type=''delete'' and restored_at is null';
  previous_cleanup text:=$cleanup$if r.requested_by_user_id in ('1500','5000','6000') and patch ? 'status' then
      delete from activity_workflow.transitions where xid=txid_current() and activity_id=a.id;
    end if;$cleanup$;
  review_end text:='update public.edit_requests set status=decision';
  definition text;
begin
  if to_regprocedure('activity_workflow.delegated_patch(public.activities,jsonb,boolean)') is not null then
    definition:=pg_get_functiondef('public.submit_activity_request(text,text,jsonb,jsonb,text,uuid,jsonb)'::regprocedure);
    if strpos(definition,previous_archive_lookup)=0 then raise exception 'Unexpected delegated submission definition'; end if;
    execute replace(definition,previous_archive_lookup,deletion_lookup);

    definition:=pg_get_functiondef('public.review_activity_request(text,text,text,text)'::regprocedure);
    if strpos(definition,previous_archive_lookup)=0 or strpos(definition,previous_cleanup)=0 or strpos(definition,review_end)=0
      then raise exception 'Unexpected delegated review definition'; end if;
    definition:=replace(definition,previous_archive_lookup,deletion_lookup);
    definition:=replace(definition,previous_cleanup,'');
    execute replace(definition,review_end,previous_cleanup||E'\n  '||review_end);
  end if;
end $delegation$;

-- Correct old, still-effective deletions. Restored events are kept as history.
update public.activities a set status='נמחק'
where a.activity_season='school_2027' and a.status='סגור' and exists (
  select from activity_workflow.archives h
  where h.activity_id=a.id and h.event_type='delete' and h.restored_at is null
);

-- Activity searches and detail reads share this table. Keep deleted activities
-- available to the audited server workflows that need their historical links.
do $directory$
declare definition text;
begin
  if to_regclass('public.activities_directory_view') is not null then
    definition:=rtrim(btrim(pg_get_viewdef('public.activities_directory_view'::regclass)),';');
    execute 'create or replace view public.activities_directory_view as select d.* from ('||definition||
      ') d where d.activity_season is distinct from ''school_2027'' or d.status is distinct from ''נמחק''';
  end if;
end $directory$;

create policy hide_deleted_school_2027_activity on public.activities as restrictive for select to authenticated
  using (activity_season is distinct from 'school_2027' or status is distinct from 'נמחק');

-- The existing linked-table checks use an activity lookup under RLS.
-- A hidden row must not be treated as a legacy activity for linked writes.
create function activity_workflow.is_deleted_activity(p_row_id text,p_id bigint) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.activities a
    where a.activity_season='school_2027' and a.status='נמחק'
      and (a.row_id=p_row_id or a.id=p_id))
$$;
revoke all on function activity_workflow.is_deleted_activity(text,bigint) from public,anon;
grant execute on function activity_workflow.is_deleted_activity(text,bigint) to authenticated;

create policy preserve_deleted_activity_meetings on public.activity_meetings
  as restrictive for insert to authenticated
  with check (not activity_workflow.is_deleted_activity(source_row_id,null));
create policy preserve_deleted_activity_meetings_update on public.activity_meetings
  as restrictive for update to authenticated
  using (not activity_workflow.is_deleted_activity(source_row_id,null))
  with check (not activity_workflow.is_deleted_activity(source_row_id,null));
create policy preserve_deleted_activity_meetings_delete on public.activity_meetings
  as restrictive for delete to authenticated
  using (not activity_workflow.is_deleted_activity(source_row_id,null));

do $links$
declare relation text;
begin
  foreach relation in array array['activity_schools','activity_funding_sources'] loop
    execute format('create policy preserve_deleted_activity_links on public.%I as restrictive for insert to authenticated
      with check (not activity_workflow.is_deleted_activity(null,activity_id))',relation);
    execute format('create policy preserve_deleted_activity_links_update on public.%I as restrictive for update to authenticated
      using (not activity_workflow.is_deleted_activity(null,activity_id))
      with check (not activity_workflow.is_deleted_activity(null,activity_id))',relation);
    execute format('create policy preserve_deleted_activity_links_delete on public.%I as restrictive for delete to authenticated
      using (not activity_workflow.is_deleted_activity(null,activity_id))',relation);
  end loop;
end $links$;

-- Only combined saves need this transaction. The regular status-only entry
-- point continues through the table with the normal permissions and triggers.
create function public.save_and_close_activity(
  p_row_id text, p_changes jsonb, p_meeting_notes jsonb default '{}',
  p_funding_sources jsonb default null, p_original_cancellations jsonb default null,
  p_private_note text default null
) returns public.activities
language plpgsql security invoker set search_path='' as $$
declare
  a public.activities;
  patch jsonb:=p_changes;
  columns text;
  values_sql text;
  funding_label text;
  funding_count int;
begin
  if not public.activity_allowed('can_edit_direct') then
    raise exception 'forbidden_save_activity' using errcode='42501';
  end if;
  if jsonb_typeof(patch) is distinct from 'object' or patch->>'status' is distinct from 'סגור'
     or exists(select from jsonb_object_keys(patch) k
       where k !~ '^date_([1-9]|[12][0-9]|3[0-5])$' and k not in (
         'billing_cancelled_meetings','activity_family','activity_manager','district','authority_id','school_id',
         'authority','school','grade','class_group','tour_location','activity_type','item_type','activity_domain',
         'activity_no','gefen_number','activity_name','activity_name_override','sessions','price','course_hourly_rate',
         'funding','exists_in_gefen','start_time','end_time','emp_id','instructor_name','emp_id_2','instructor_name_2',
         'start_date','end_date','status','notes','finance_status','finance_notes','participants_count',
         'school_contact_id','client_contact_ref','contact_name','contact_phone','contact_email',
         'instruction_language','required_instructor_gender'
       )) then
    raise exception 'invalid_activity_payload';
  end if;
  if jsonb_typeof(p_meeting_notes) is distinct from 'object' or exists (
    select from jsonb_each(p_meeting_notes) n
    where n.key !~ '^([0-9]|[12][0-9]|3[0-4])$' or jsonb_typeof(n.value)<>'string'
  ) then raise exception 'invalid_meeting_note'; end if;
  if p_funding_sources is not null then
    select string_agg(f.name,' + ' order by j.ord),count(*) into funding_label,funding_count
      from jsonb_array_elements(p_funding_sources) with ordinality j(v,ord)
      join public.funding_sources f on f.id=(j.v->>'funding_source_id')::uuid;
    if funding_count<>jsonb_array_length(p_funding_sources) then raise exception 'funding_source_not_found'; end if;
    patch:=patch||jsonb_build_object('funding',funding_label);
  end if;

  select string_agg(format('%I',k),',' order by k),string_agg(format('r.%I',k),',' order by k)
    into columns,values_sql from jsonb_object_keys(patch) k;
  execute format(
    'update public.activities a set (%s)=(select %s from jsonb_populate_record(null::public.activities,$1) r)
     where a.row_id=$2 and a.activity_season=''school_2027'' and a.status is distinct from ''סגור''
       and (not ($1 ? ''billing_cancelled_meetings'') or $3 is null
         or to_jsonb(a)->''billing_cancelled_meetings''=$3) returning a.*',columns,values_sql)
    into a using patch,p_row_id,p_original_cancellations;
  if a.id is null then
    if p_original_cancellations is not null then raise exception 'activity_meeting_cancellation_changed'; end if;
    raise exception 'activity_unavailable';
  end if;

  insert into public.activity_meetings(source_row_id,meeting_no,notes)
    select p_row_id,(n.key::int+1)::text,n.value from jsonb_each_text(p_meeting_notes) n
    on conflict(source_row_id,meeting_no) do update set notes=excluded.notes;

  if p_funding_sources is not null then
    delete from public.activity_funding_sources where activity_id=a.id;
    insert into public.activity_funding_sources(activity_id,funding_source_id,amount)
      select a.id,funding_source_id,amount
      from jsonb_to_recordset(p_funding_sources) x(funding_source_id uuid,amount numeric);
  end if;

  if p_private_note is not null then
    if public.app_current_role() is distinct from 'operation_manager' then
      raise exception 'forbidden_private_note' using errcode='42501';
    end if;
    insert into public.operations_private_notes(source_sheet,source_row_id,note_text,updated_at,updated_by,active)
      values('activities',p_row_id,p_private_note,now(),public.app_current_user_id(),'yes')
      on conflict(source_sheet,source_row_id) do update set note_text=excluded.note_text,
        updated_at=excluded.updated_at,updated_by=excluded.updated_by,active=excluded.active;
  end if;

  return a;
end $$;

revoke all on function public.save_and_close_activity(text,jsonb,jsonb,jsonb,jsonb,text) from public,anon;
grant execute on function public.save_and_close_activity(text,jsonb,jsonb,jsonb,jsonb,text) to authenticated;
notify pgrst,'reload schema';
