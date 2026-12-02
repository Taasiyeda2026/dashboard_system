-- Reuse attendance month and payroll locks for the approved review lifecycle.
create or replace function public.attendance_manager_month_allows_mutation(p_emp_id bigint,p_report_date date)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select p_emp_id is not null and p_report_date is not null
    and coalesce(public.attendance_manager_can_review_employee(p_emp_id),false)
    and not public.av2_attendance_month_is_closed(p_emp_id,p_report_date)
    and not exists (
      select from public.payroll_control_approvals
      where employee_id=p_emp_id::text and month_key=to_char(p_report_date,'YYYY-MM')
    )
    and (
      public.app_current_role() in ('admin','operation_manager')
      or exists (
        select from public.attendance_month_approvals
        where emp_id=p_emp_id and month_key=to_char(p_report_date,'YYYY-MM')
          and manager_approved_at is null
          and (status='submitted' or (status='reopened' and public.app_current_role()='activities_manager'))
      )
    );
$$;

do $migration$
declare
  definition text := pg_get_functiondef('public.attendance_manager_can_review_employee(bigint)'::regprocedure);
  anchor text := '  return lower(trim(coalesce(v_manager_name, ''''))) = lower(trim(coalesce(v_own_name, '''')));';
begin
  if strpos(definition,anchor)=0 then raise exception 'attendance_manager_scope_definition_changed'; end if;
  execute replace(definition,anchor,
    '  return nullif(trim(v_manager_name), '''') is not null and nullif(trim(v_own_name), '''') is not null'
    || chr(10) || '    and lower(trim(v_manager_name)) = lower(trim(v_own_name));');
end
$migration$;

-- Read the displayed row and its compare-and-swap token in one statement.
create or replace function public.get_attendance_review_records(p_employee_ids bigint[],p_from_date date,p_to_date date)
returns jsonb language sql stable security definer set search_path=pg_catalog,public as $$
  select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('record_updated_at',a.updated_at)
    order by r.attendance_date,r.start_time,r.record_id),'[]'::jsonb)
  from public.get_payroll_attendance_records(p_employee_ids,p_from_date,p_to_date) r
  left join public.attendance_records a on a.id=r.record_id
  where public.app_current_role() in ('admin','operation_manager','finance')
     or public.attendance_manager_can_review_employee(r.employee_id::bigint);
$$;
revoke all on function public.get_attendance_review_records(bigint[],date,date) from public,anon;
grant execute on function public.get_attendance_review_records(bigint[],date,date) to authenticated;

do $migration$
declare
  definition text := pg_get_functiondef('public.update_payroll_attendance_record(uuid,jsonb)'::regprocedure);
  anchor text := '  if p_fields ? ''sessionNumber'' then';
begin
  if strpos(definition,anchor)=0 then raise exception 'attendance_correction_definition_changed'; end if;
  execute replace(definition,anchor,$version$
  if p_fields->>'expectedUpdatedAt' is null
     or (p_fields->>'expectedUpdatedAt')::timestamptz is distinct from v_row.updated_at then
    raise exception 'attendance_record_changed' using errcode='55000';
  end if;

$version$ || anchor);
end
$migration$;

-- Keep historical archive rows across restore and subsequent deletion.
alter table private.attendance_manager_record_deletions
  add column deletion_id uuid not null default gen_random_uuid(),
  add column restored_at timestamptz,
  add column restored_by uuid;
alter table private.attendance_manager_record_deletions
  drop constraint attendance_manager_record_deletions_pkey,
  add primary key (deletion_id);
create unique index attendance_one_active_record_deletion
  on private.attendance_manager_record_deletions(record_id) where restored_at is null;
create index attendance_record_deletion_month
  on private.attendance_manager_record_deletions(report_date,deleted_at,deletion_id);

do $migration$
declare
  definition text := pg_get_functiondef('public.delete_manager_attendance_record(uuid)'::regprocedure);
begin
  if strpos(definition,'p_record_id uuid)')=0
     or strpos(definition,'v_month.status is distinct from ''submitted''')=0 then
    raise exception 'attendance_delete_definition_changed';
  end if;
  definition := replace(definition,'p_record_id uuid)','p_record_id uuid, p_expected_updated_at timestamptz)');
  definition := replace(definition,
    'coalesce(public.app_current_role(),'''') <> ''activities_manager''',
    'coalesce(public.app_current_role(),'''') not in (''activities_manager'',''admin'')');
  definition := replace(definition,
    'if not found or v_month.status is distinct from ''submitted''',
    'if (public.app_current_role() <> ''admin'' and (v_month.status is null or v_month.status not in (''submitted'',''reopened'')))
     or coalesce(v_month.status,''open'') = ''locked''');
  definition := replace(definition,
    'and report_date=v_record.report_date and updated_at is not distinct from v_record.updated_at',
    'and report_date=v_record.report_date and updated_at = p_expected_updated_at
      and updated_at is not distinct from v_record.updated_at');
  definition := replace(definition,
    '  select * into v_month from public.attendance_month_approvals',
    '  perform pg_advisory_xact_lock(hashtextextended(''av2-month|''||v_record.emp_id||''|''||v_month_key,0));'
     || chr(10) || '  select * into v_month from public.attendance_month_approvals');
  definition := replace(definition,
    'if v_physical and exists (',
    'if v_month.status = ''submitted'' and v_physical and exists (');
  -- Admin can use the existing admin reopen authority for a submitted month
  -- whose itinerary needs to be re-reported. The monthly gate above excludes payroll.
  definition := replace(definition,
    '    perform public.manager_return_attendance_month_for_correction(',
    '    if public.app_current_role() = ''admin'' then
      perform public.admin_reopen_attendance_month_for_correction(v_record.emp_id::text,v_month_key,null);
    else
      perform public.manager_return_attendance_month_for_correction(');
  definition := replace(definition,'    v_reopened := true;','    end if;
    v_reopened := true;');
  execute definition;
end
$migration$;
revoke all on function public.delete_manager_attendance_record(uuid) from public,anon,authenticated;
revoke all on function public.delete_manager_attendance_record(uuid,timestamptz) from public,anon;
grant execute on function public.delete_manager_attendance_record(uuid,timestamptz) to authenticated;

-- The review action must also use the version displayed to the reviewer.
do $migration$
declare
  definition text := pg_get_functiondef('public.set_manager_attendance_record_review(uuid,boolean)'::regprocedure);
  anchor text := '  if not coalesce(p_approved, false) then';
begin
  if strpos(definition,anchor)=0 or strpos(definition,'p_approved boolean DEFAULT true)')=0 then
    raise exception 'attendance_review_definition_changed';
  end if;
  definition := replace(definition,'p_approved boolean DEFAULT true)','p_approved boolean, p_expected_updated_at timestamptz)');
  execute replace(definition,anchor,$guard$
  if p_expected_updated_at is null or p_expected_updated_at is distinct from v_row.updated_at then
    raise exception 'attendance_record_changed' using errcode='55000';
  end if;

$guard$ || anchor);
end
$migration$;
revoke all on function public.set_manager_attendance_record_review(uuid,boolean) from public,anon,authenticated;
revoke all on function public.set_manager_attendance_record_review(uuid,boolean,timestamptz) from public,anon;
grant execute on function public.set_manager_attendance_record_review(uuid,boolean,timestamptz) to authenticated;

create function public.cancel_manager_attendance_signature(p_employee_id bigint,p_month_key text,p_expected_signed_at timestamptz)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  month_row public.attendance_month_approvals%rowtype;
begin
  if coalesce(public.app_current_role(),'') not in ('activities_manager','admin')
     or not coalesce(public.attendance_manager_can_review_employee(p_employee_id),false) then
    raise exception 'payroll_attendance_permission_denied' using errcode='42501';
  end if;
  select * into month_row from public.attendance_month_approvals
    where emp_id=p_employee_id and month_key=p_month_key for update;
  if not found or month_row.status <> 'locked' or month_row.manager_approved_at is null
     or month_row.manager_approved_at is distinct from p_expected_signed_at then
    raise exception 'attendance_signature_changed' using errcode='55000';
  end if;
  if exists (select from public.payroll_control_approvals
    where employee_id=p_employee_id::text and month_key=p_month_key) then
    raise exception 'attendance_month_locked' using errcode='55000';
  end if;
  update public.attendance_month_approvals set status='submitted',
    manager_approved_at=null, manager_approved_by_user_id=null, manager_approved_by_name=null,
    manager_pdf_sharepoint_url=null, manager_pdf_sharepoint_item_id=null, manager_pdf_file_name=null,
    manager_approved_snapshot='{}'::jsonb, updated_at=clock_timestamp()
    where emp_id=p_employee_id and month_key=p_month_key;
  return jsonb_build_object('status','submitted');
end;
$$;
revoke all on function public.cancel_manager_attendance_signature(bigint,text,timestamptz) from public,anon;
grant execute on function public.cancel_manager_attendance_signature(bigint,text,timestamptz) to authenticated;

create function public.list_attendance_record_deletions(p_month_key text,p_offset integer default 0)
returns table(deletion_id uuid, employee_id bigint, report_date date, deleted_at timestamptz,
  restored_at timestamptz, activity_type text, start_time text, end_time text)
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
  month_start date;
begin
  if coalesce(public.app_current_role(),'') not in ('activities_manager','admin') then
    raise exception 'payroll_attendance_permission_denied' using errcode='42501';
  end if;
  if coalesce(p_month_key,'') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or coalesce(p_offset,-1)<0 then
    raise exception 'invalid_month_key' using errcode='22023';
  end if;
  month_start := (p_month_key||'-01')::date;
  return query
    select a.deletion_id,a.employee_id,a.report_date,a.deleted_at,a.restored_at,
      a.snapshot->'record'->>'activity_type',a.snapshot->'record'->>'start_time',a.snapshot->'record'->>'end_time'
    from private.attendance_manager_record_deletions a
    where a.report_date>=month_start and a.report_date<month_start+interval '1 month'
      and public.attendance_manager_can_review_employee(a.employee_id)
    order by a.deleted_at desc,a.deletion_id limit 101 offset p_offset;
end;
$$;
revoke all on function public.list_attendance_record_deletions(text,integer) from public,anon;
grant execute on function public.list_attendance_record_deletions(text,integer) to authenticated;

create function public.restore_attendance_record(p_deletion_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  archived private.attendance_manager_record_deletions%rowtype;
  source public.attendance_records%rowtype;
begin
  if coalesce(public.app_current_role(),'') <> 'admin' then
    raise exception 'payroll_attendance_permission_denied' using errcode='42501';
  end if;
  select * into archived from private.attendance_manager_record_deletions where deletion_id=p_deletion_id;
  if not found then raise exception 'attendance_archive_not_found' using errcode='22023'; end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'av2-month|'||archived.employee_id||'|'||to_char(archived.report_date,'YYYY-MM'),0));
  perform 1 from public.attendance_month_approvals
    where emp_id=archived.employee_id and month_key=to_char(archived.report_date,'YYYY-MM') for update;
  select * into archived from private.attendance_manager_record_deletions
    where deletion_id=p_deletion_id and restored_at is null for update;
  if not found then raise exception 'attendance_archive_already_restored' using errcode='55000'; end if;
  if not public.attendance_manager_month_allows_mutation(archived.employee_id,archived.report_date)
     or exists (select from public.attendance_month_approvals
       where emp_id=archived.employee_id and month_key=to_char(archived.report_date,'YYYY-MM') and status='submitted') then
    raise exception 'attendance_restore_requires_open_month' using errcode='55000';
  end if;

  source := jsonb_populate_record(null::public.attendance_records,archived.snapshot->'record');
  if source.id is distinct from archived.record_id or source.emp_id is distinct from archived.employee_id
     or source.report_date is distinct from archived.report_date
     or source.generation_kind is not null or source.source_attendance_record_id is not null then
    raise exception 'attendance_archive_invalid_source' using errcode='55000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('av2-daily|'||source.emp_id||'|'||source.report_date,0));
  if exists (select from public.attendance_records a where a.id=source.id
    or (a.emp_id=source.emp_id and a.report_date=source.report_date and a.generation_kind is null
      and a.start_time is not distinct from source.start_time and a.end_time is not distinct from source.end_time)) then
    raise exception 'attendance_restore_duplicate' using errcode='55000';
  end if;
  source.updated_at := clock_timestamp();
  perform set_config('app.av2_manager_attendance_write','1',true);
  insert into public.attendance_records select (source).*;
  perform set_config('app.av2_manager_attendance_write','',true);
  if jsonb_array_length(coalesce(archived.snapshot->'attachments','[]'::jsonb)) > 0 then
    insert into public.attendance_record_attachments
    select attachment.* from jsonb_populate_recordset(null::public.attendance_record_attachments,
      archived.snapshot->'attachments') attachment
    where attachment.record_id=source.id and attachment.emp_id=source.emp_id
      and exists (select from storage.objects object
        where object.bucket_id='attendance-attachments' and object.name=attachment.storage_path)
    on conflict do nothing;
  end if;
  update private.attendance_manager_record_deletions set restored_at=clock_timestamp(),restored_by=auth.uid()
    where deletion_id=p_deletion_id;
  return jsonb_build_object('recordId',source.id,'restored',true);
end;
$$;
revoke all on function public.restore_attendance_record(uuid) from public,anon;
grant execute on function public.restore_attendance_record(uuid) to authenticated;

do $migration$
declare
  definition text := pg_get_functiondef('public.get_manager_attendance_review_snapshot(bigint,text)'::regprocedure);
  anchor text := $old$  select coalesce(jsonb_agg(to_jsonb(r) order by r.attendance_date, r.start_time, r.record_id), '[]'::jsonb)
  into v_records
  from public.get_payroll_attendance_records(array[p_employee_id], v_from, v_to) r;$old$;
begin
  if strpos(definition,anchor)=0 then raise exception 'attendance_employee_snapshot_definition_changed'; end if;
  execute replace(definition,anchor,
    '  select public.get_attendance_review_records(array[p_employee_id],v_from,v_to) into v_records;');
end
$migration$;

create function private.attendance_daily_travel_can_signoff(r public.attendance_daily_travel_reports)
returns boolean language sql stable security invoker set search_path=pg_catalog,public as $$
  select case
    when r.review_status='rejected' then r.context_fingerprint is null
      or r.context_fingerprint is not distinct from private.av2_daily_travel_context_fingerprint(r.emp_id,r.travel_date)
    when r.review_status in ('approved','corrected') then
      r.no_travel is true or public.av2_daily_travel_route_matches(r.emp_id,r.travel_date,r.legs)
    else false end;
$$;
revoke all on function private.attendance_daily_travel_can_signoff(public.attendance_daily_travel_reports)
  from public,anon,authenticated;

do $migration$
declare
  definition text := pg_get_functiondef('public.manager_finalize_attendance_month_review(text,text,text,text,text,text,integer,jsonb)'::regprocedure);
  anchor text := $old$          and d.review_status in ('approved','corrected')
          and (d.no_travel is true
               or public.av2_daily_travel_route_matches(d.emp_id,d.travel_date,d.legs))$old$;
begin
  if strpos(definition,anchor)=0 then raise exception 'attendance_signature_definition_changed'; end if;
  execute replace(definition,anchor,'          and private.attendance_daily_travel_can_signoff(d)');
  definition := pg_get_functiondef('public.av2_list_daily_travel_for_review(bigint[],date,date)'::regprocedure);
  anchor := $old$    'eligible_for_signoff',d.review_status in ('approved','corrected')
      and (d.no_travel is true or public.av2_daily_travel_route_matches(d.emp_id,d.travel_date,d.legs)),$old$;
  if strpos(definition,anchor)=0 then raise exception 'attendance_travel_list_definition_changed'; end if;
  execute replace(definition,anchor,'    ''eligible_for_signoff'',private.attendance_daily_travel_can_signoff(d),');
end
$migration$;

do $migration$
declare
  definition text := pg_get_functiondef('public.av2_review_daily_travel(bigint,date,text,numeric,integer)'::regprocedure);
  anchor text := '  IF NOT v_row.no_travel AND NOT public.av2_daily_travel_route_matches(p_emp_id, p_date, v_row.legs) THEN';
  lock_anchor text := '  PERFORM pg_advisory_xact_lock(';
  update_anchor text := '  SET review_status = CASE p_decision';
begin
  if strpos(definition,anchor)=0 or strpos(definition,lock_anchor)=0
     or strpos(definition,update_anchor)=0 then raise exception 'attendance_travel_review_definition_changed'; end if;
  definition := replace(definition,anchor,'  IF p_decision IN (''approve'',''correct'') AND ' || substr(anchor,6));
  definition := replace(definition,lock_anchor,$locks$
  perform 1 from public.attendance_month_approvals
    where emp_id=p_emp_id and month_key=to_char(p_date,'YYYY-MM') for update;

$locks$ || lock_anchor);
  execute replace(definition,update_anchor,$stamp$
  SET context_fingerprint = case when p_decision='reject'
    then private.av2_daily_travel_context_fingerprint(p_emp_id,p_date) else context_fingerprint end,
      review_status = CASE p_decision$stamp$);
end
$migration$;

-- Existing timestamps become server-owned version tokens. A change to the
-- timestamp by itself does not invalidate an otherwise unchanged approval.
create function private.version_attendance_record()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  if (to_jsonb(new)-'updated_at') is distinct from (to_jsonb(old)-'updated_at') then
    new.updated_at := greatest(clock_timestamp(),old.updated_at + interval '1 microsecond');
  else new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;
create trigger zz_version_attendance_record before update on public.attendance_records
  for each row execute function private.version_attendance_record();

create table private.attendance_lifecycle_events (
  event_id bigint generated always as identity primary key,
  relation_name text not null,
  operation text not null,
  actor_id uuid,
  occurred_at timestamptz not null default clock_timestamp(),
  previous_value jsonb,
  next_value jsonb
);
alter table private.attendance_lifecycle_events enable row level security;
revoke all on private.attendance_lifecycle_events from public,anon,authenticated;

create function private.audit_attendance_lifecycle()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if tg_op='UPDATE' and to_jsonb(old) is not distinct from to_jsonb(new) then return new; end if;
  insert into private.attendance_lifecycle_events(relation_name,operation,actor_id,previous_value,next_value)
  values (tg_table_name,tg_op,auth.uid(),case when tg_op<>'INSERT' then to_jsonb(old) end,
    case when tg_op<>'DELETE' then to_jsonb(new) end);
  return case when tg_op='DELETE' then old else new end;
end;
$$;
revoke all on function private.audit_attendance_lifecycle() from public,anon,authenticated;

do $audit$
declare target text;
begin
  foreach target in array array['attendance_records','attendance_manager_record_reviews','attendance_month_approvals',
    'attendance_daily_travel_reports','attendance_expense_reports','payroll_control_approvals']
  loop
    execute format('create trigger zz_audit_attendance_lifecycle after insert or update or delete on public.%I
      for each row execute function private.audit_attendance_lifecycle()',target);
  end loop;
end
$audit$;

-- Apply the same reviewed-day rule at final approval and dispatch. Keep the
-- existing chronology, hold, independent expense and duplicate-payment checks.
do $migration$
declare
  definition text := pg_get_functiondef('public.av2_assert_payroll_travel_review_ready(bigint,text,timestamptz)'::regprocedure);
  old_status text := 'OR d.review_status NOT IN (''approved'', ''corrected'')';
  old_route text := $old$        OR (
          NOT d.no_travel
          AND NOT public.av2_daily_travel_route_matches(d.emp_id, d.travel_date, d.legs)
        )$old$;
begin
  if strpos(definition,old_status)=0 or strpos(definition,old_route)=0 then
    raise exception 'attendance_payroll_readiness_definition_changed';
  end if;
  execute replace(replace(definition,old_status,'OR NOT private.attendance_daily_travel_can_signoff(d)'),old_route,'');
end
$migration$;

-- Serialize direct instructor writes with monthly submission. A NOWAIT month
-- lock is used because a direct table UPDATE already holds the attendance row.
create function private.guard_instructor_attendance_month_transition()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  affected record;
begin
  if coalesce(public.app_current_role(),'') not in ('instructor','מדריך')
    or (tg_op='DELETE' and old.generation_kind is not null)
    or (tg_op<>'DELETE' and new.generation_kind is not null) then
    return case when tg_op='DELETE' then old else new end;
  end if;

  for affected in
    select distinct fields.emp_id,fields.report_date
    from (values
      (case when tg_op<>'INSERT' then old.emp_id end,case when tg_op<>'INSERT' then old.report_date end),
      (case when tg_op<>'DELETE' then new.emp_id end,case when tg_op<>'DELETE' then new.report_date end)
    ) fields(emp_id,report_date)
    where fields.emp_id is not null and fields.report_date is not null
    order by fields.emp_id,fields.report_date
  loop
    if not pg_try_advisory_xact_lock(hashtextextended('av2-month|'||affected.emp_id||'|'||to_char(affected.report_date,'YYYY-MM'),0)) then
      raise exception 'attendance_record_changed' using errcode='55P03';
    end if;
    perform 1 from public.attendance_month_approvals
      where emp_id=affected.emp_id and month_key=to_char(affected.report_date,'YYYY-MM')
      for update nowait;
    if not public.av2_can_write_month(affected.report_date) then
      raise exception 'attendance_month_locked' using errcode='55000';
    end if;
  end loop;
  return case when tg_op='DELETE' then old else new end;
end;
$$;
revoke all on function private.guard_instructor_attendance_month_transition() from public,anon,authenticated;
-- z precedes the version trigger and runs after the employee ID mapper.
create trigger z_guard_instructor_attendance_month_transition before insert or update or delete
on public.attendance_records for each row execute function private.guard_instructor_attendance_month_transition();

do $migration$
declare
  definition text := pg_get_functiondef('public.av2_submit_attendance_month(text,text)'::regprocedure);
  anchor text := '  select * into saved from public.attendance_month_approvals';
begin
  if strpos(definition,anchor)=0 then raise exception 'attendance_submission_definition_changed'; end if;
  execute replace(definition,anchor,
    '  perform pg_advisory_xact_lock(hashtextextended(''av2-month|''||v_emp||''|''||p_month_key,0));'
    || chr(10) || anchor);
end
$migration$;

do $migration$
declare
  definition text := pg_get_functiondef('public.admin_reopen_attendance_month_for_correction(text,text,text)'::regprocedure);
  anchor text := '  -- Do not invalidate a payroll dispatch that has already been sent.';
begin
  if strpos(definition,anchor)=0 then raise exception 'attendance_admin_reopen_definition_changed'; end if;
  execute replace(definition,anchor,$lock$
  perform 1 from public.attendance_month_approvals
  where emp_id=v_emp_id and month_key=trim(p_month_key) for update;

$lock$||anchor);
end
$migration$;

do $migration$
declare
  definition text := pg_get_functiondef('public.av2_review_expense(uuid,text,numeric)'::regprocedure);
  anchor text := ' if exists(select 1 from public.attendance_month_approvals a';
begin
  if strpos(definition,anchor)=0 then raise exception 'attendance_expense_review_definition_changed'; end if;
  execute replace(definition,anchor,$lock$
 perform 1 from public.attendance_month_approvals
 where emp_id=v_row.emp_id and month_key=to_char(v_row.expense_date,'YYYY-MM') for update;

$lock$||anchor);
end
$migration$;

-- The existing administrator correction route must not bypass the same
-- version and financial locks.
do $migration$
declare
  definition text := pg_get_functiondef('public.admin_correct_attendance_record(uuid,jsonb,text)'::regprocedure);
  anchor text := '  update public.attendance_records';
begin
  if strpos(definition,anchor)=0 then raise exception 'attendance_admin_correction_definition_changed'; end if;
  execute replace(definition,anchor,$guard$
  perform 1 from public.attendance_month_approvals
  where emp_id=before_row.emp_id and month_key=to_char(before_row.report_date,'YYYY-MM')
  for update nowait;
  if not public.attendance_manager_month_allows_mutation(before_row.emp_id,before_row.report_date) then
    raise exception 'attendance_month_locked' using errcode='55000';
  end if;
  if patch->>'expectedUpdatedAt' is null
     or (patch->>'expectedUpdatedAt')::timestamptz is distinct from before_row.updated_at then
    raise exception 'attendance_record_changed' using errcode='55000';
  end if;

$guard$||anchor);
end
$migration$;

-- Uploads can finish after a month was reopened and signed again. Attach only
-- while the exact approval that supplied the rendered snapshot is still active.
create function public.store_manager_attendance_pdf_for_approval(
  p_employee_id text, p_month_key text, p_expected_signed_at timestamptz,
  p_manager_pdf_sharepoint_url text, p_manager_pdf_sharepoint_item_id text,
  p_manager_pdf_file_name text, p_manager_pdf_version integer, p_replace boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  perform 1
  from public.attendance_month_approvals
  where emp_id::text = p_employee_id and month_key = p_month_key
    and status = 'locked' and manager_approved_at = p_expected_signed_at
  for update;
  if not found then
    raise exception 'attendance_manager_signature_changed' using errcode = '55000';
  end if;
  if p_replace then
    return public.replace_manager_attendance_month_pdf(
      p_employee_id, p_month_key, p_manager_pdf_sharepoint_url,
      p_manager_pdf_sharepoint_item_id, p_manager_pdf_file_name, p_manager_pdf_version);
  end if;
  return public.attach_manager_attendance_month_pdf(
    p_employee_id, p_month_key, p_manager_pdf_sharepoint_url,
    p_manager_pdf_sharepoint_item_id, p_manager_pdf_file_name, p_manager_pdf_version);
end;
$$;
revoke all on function public.store_manager_attendance_pdf_for_approval(
  text, text, timestamptz, text, text, text, integer, boolean) from public, anon, authenticated;
grant execute on function public.store_manager_attendance_pdf_for_approval(
  text, text, timestamptz, text, text, text, integer, boolean) to service_role;
