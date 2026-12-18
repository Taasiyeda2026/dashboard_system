-- Disposable database only. Run with psql -X -v ON_ERROR_STOP=1.
begin;
do $$begin
  if not exists(select from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists(select from pg_roles where rolname='anon') then create role anon; end if;
end$$;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('qa.uid',true),'')::uuid$$;
grant usage on schema auth to authenticated;
create table users(user_id text primary key,auth_user_id uuid unique default gen_random_uuid(),role text,full_name text,name text,is_active boolean default true,permissions jsonb default '{}');
create function app_permission_parent(text) returns text language sql as $$select null::text$$;
CREATE OR REPLACE FUNCTION public.app_current_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select u.role
  from public.users u
  where u.auth_user_id = auth.uid()
    and u.is_active = true
  limit 1
$function$
;
CREATE OR REPLACE FUNCTION public.app_current_user_id()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select u.user_id
  from public.users u
  where u.auth_user_id = auth.uid()
    and u.is_active = true
  limit 1
$function$
;
CREATE OR REPLACE FUNCTION public.app_has_permission(flag text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with recursive current_user_permissions as (
    select u.role, coalesce(u.permissions, '{}'::jsonb) permissions
    from public.users u where u.auth_user_id = auth.uid() and u.is_active = true limit 1
  ), chain(flag) as (
    select app_has_permission.flag
    union all select public.app_permission_parent(chain.flag) from chain where public.app_permission_parent(chain.flag) is not null
  ), evaluated as (
    select c.role, c.permissions, chain.flag,
      case chain.flag
        when 'can_request_edit' then coalesce(c.permissions->>chain.flag, c.permissions->>'can_request_edit_2')
        when 'can_review_requests' then coalesce(c.permissions->>chain.flag, c.permissions->>'can_review_requests_2')
        when 'view_workshop_stock' then coalesce(c.permissions->>chain.flag, c.permissions->>'view_inventory')
        when 'finance_access' then coalesce(c.permissions->>chain.flag, c.permissions->>'view_finance')
        else c.permissions->>chain.flag
      end value
    from current_user_permissions c cross join chain
  )
  select coalesce(bool_or(role = 'admin') or bool_and(lower(coalesce(value,'')) in ('yes','true','1')), false)
  from evaluated
$function$
;
create table activities (row_id text unique,
activity_family text,
activity_manager text,
authority text,
school text,
grade text,
class_group text,
activity_type text,
activity_no text,
activity_name text,
sessions text,
price int8,
funding text,
start_time time,
end_time time,
emp_id int8,
instructor_name text,
emp_id_2 text,
instructor_name_2 text,
start_date date,
end_date date,
date_1 date,
date_2 date,
date_3 date,
date_4 date,
date_5 date,
date_6 date,
date_7 date,
date_8 date,
date_9 date,
date_10 date,
date_11 date,
date_12 date,
date_13 date,
date_14 date,
date_15 date,
date_16 date,
date_17 date,
date_18 date,
date_19 date,
date_20 date,
date_21 date,
date_22 date,
date_23 date,
date_24 date,
date_25 date,
date_26 date,
date_27 date,
date_28 date,
date_29 date,
date_30 date,
date_31 date,
date_32 date,
date_33 date,
date_34 date,
date_35 date,
status text,
notes text,
finance_status text,
finance_notes text,
operations_private_notes text,
id bigserial primary key,
name text,
title text,
program_name text,
gefen_number text,
item_type text,
district text,
previous_activity_manager text,
activity_season text,
updated_at timestamptz,
created_at timestamptz,
catalog_slug text,
authority_id int8,
school_id int8,
participants_count int4,
school_contact_id int8,
contact_name text,
contact_phone text,
contact_email text,
proposal_agreement_id uuid,
proposal_item_id uuid,
is_gefen_funded bool,
exists_in_gefen bool,
gefen_order_number text,
proposal_item_sequence int4,
instruction_language text,
required_instructor_gender text,
education_level text,
blocked_instructor_ids text[],
allowed_instructor_ids text[],
scheduling_note text,
instructor_assignment_locked bool,
instructor_assignment_status text,
draft_emp_id text,
draft_instructor_name text,
draft_created_at timestamptz,
draft_created_by uuid,
draft_proposed_meetings jsonb,
activity_name_override bool,
activity_domain text,
israa_tracking_id uuid,
israa_source_item_id uuid,
israa_group_number int4,
israa_shared bool,
tour_location text,
marketing_stage bool,
course_hourly_rate numeric,
course_hourly_rate_source text,
course_proposal_hours numeric,
course_meeting_hours numeric);
create table edit_requests (id bigserial primary key,
request_id text unique,
source_sheet text,
source_row_id text,
activity_name text,
school text,
authority text,
requested_by_user_id text,
requested_by_name text,
requested_at text,
status text,
changed_fields text,
original_values text,
requested_values text,
reviewer_user_id text,
reviewed_by text,
reviewed_at text,
review_note text,
reviewer_notes text,
active text,
created_at timestamptz,
request_type text,
requested_payload jsonb);
create table schools(id bigint primary key,authority_id bigint);
create table attendance_records(activity_id bigint,activity_row_id text,meeting_no integer,report_date date);
create table activity_meetings(source_row_id text,meeting_no text,notes text,unique(source_row_id,meeting_no));
create table activity_schools(activity_id bigint references activities(id),school_id bigint,primary key(activity_id,school_id));
create table funding_sources(id uuid primary key,name text);
create table activity_funding_sources(activity_id bigint references activities(id),funding_source_id uuid references funding_sources(id),amount numeric,primary key(activity_id,funding_source_id));
create table israa_program_tracking(id uuid,selected_activity_drafts jsonb,proposal_items jsonb);
create function app_can_manage_israa() returns boolean language sql as $$select true$$;
create function share_israa_activity_group(uuid,uuid,integer) returns jsonb language plpgsql as $$
begin
  if not public.app_can_manage_israa() then raise exception 'forbidden'; end if;
  insert into public.activities(row_id,activity_season,israa_tracking_id,israa_source_item_id,israa_group_number)
    values('GROUP','school_2027',$1,$2,$3);
  return '{"activity":{"row_id":"GROUP"}}';
end $$;
create table proposals_agreements(id uuid,status text,school_framework text,proposal_domain text,archived_at timestamptz);
create table proposal_agreement_items(id uuid,item_name text,proposal_group text,proposal_agreement_id uuid);
create function app_can_manage_proposals_agreements() returns boolean language sql as $$select true$$;
create function create_activity_from_proposal_item_with_language(uuid,text) returns jsonb language plpgsql as $$
begin
 insert into activities(row_id,activity_season,activity_name,proposal_item_id,instruction_language) values('converted','school_2027','Converted',$1,$2);
 return '{"created_count":1}';
end $$;
create function soft_delete_activity(text) returns void language sql as $$select null::void$$;
create function qa_guard() returns trigger language plpgsql as $$begin
 if new.notes='fail' then raise exception 'business_rule'; end if; return new;
end$$;
create trigger trg_hard_delete_activity_after_deleted_status after update on activities for each row execute function qa_guard();
create trigger trg_guard_activity_deleted_status before update on activities for each row execute function qa_guard();
create trigger check_notes before update on activities for each row execute function qa_guard();
create policy edit_requests_insert_requesters on edit_requests for insert with check(true);
create policy edit_requests_update_reviewers on edit_requests for update using(true);
create policy read on edit_requests for select using(true);
alter table activities enable row level security;
alter table edit_requests enable row level security;
create policy rw on activities for all using(true);
grant select,insert,update,delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
-- Existing data must survive installation, including the pending date-only shape.
insert into activities(id,row_id,activity_season,status,date_3) values
  (-3,'legacy-A','regular','פתוח',null),(-2,'legacy-B','summer_2026','פתוח',null),
  (-1,'existing','school_2027','פתוח','2026-11-04');
insert into edit_requests(request_id,request_type,source_row_id,status,requested_values,original_values,changed_fields)
select 'old-'||i,case when i<=31 then 'course_assignment_exception' when i<=42 then 'create_activity' else 'edit_activity' end,
  case when i between 32 and 42 then '' when i between 43 and 46 then 'missing' else 'existing' end,
  case when i=256 then 'pending' when i between 28 and 30 then 'conflict' when i=31 or i between 250 and 255 then 'rejected' else 'approved' end,
  '{"date_3":"2026-11-11"}','{"date_3":"2026-11-04"}','["date_3"]' from generate_series(1,256) i;
create temp table qa_original as select to_jsonb(r) val from edit_requests r;
create temp table qa_history as select to_jsonb(a) val from activities a where id in (-2,-3);
\ir ../../supabase/migrations/20261215131500_activity_role_requests.sql
\if :{?delegated_test}
\ir delegated-activity-operations.sql
\elif :{?lifecycle_test}
\ir activity-closure-deletion.sql
\else
insert into users(user_id,role,permissions) select k,k,'{"can_edit_direct":"yes","can_review_requests_2":"yes","can_request_edit_2":"yes"}' from unnest(array['admin','operation_manager','activities_manager','domain_manager','finance','business_development_manager','authorized_user','instructor']) k;
insert into activities(row_id,activity_season,status,activity_name,notes,school,price) values('A','school_2027','פתוח','Program','first','School',120);
insert into activity_schools values(1,7);
create function qa_actor(actor text) returns void language sql as $$
  select set_config('qa.uid',(select auth_user_id::text from users where user_id=actor),true)
$$;
set local role authenticated;
select qa_actor('operation_manager');
savepoint compatibility;
select review_activity_request('old-256','approved');
do $$begin
  assert (select date_3='2026-11-11' from activities where row_id='existing');
  assert (select status='approved' from edit_requests where request_id='old-256');
end$$;
rollback to compatibility;
do $$declare target text; begin
  foreach target in array array['legacy-A','legacy-B'] loop
    begin
      perform archive_activity(target,'not in scope');
      raise exception 'legacy archive';
    exception when raise_exception then assert sqlerrm='activity_unavailable'; end;
    begin
      perform submit_activity_request('delete_activity',target,p_note=>'not in scope');
      raise exception 'legacy request';
    exception when raise_exception then assert sqlerrm='activity_unavailable'; end;
    begin
      update activities set activity_season='school_2027' where row_id=target;
      raise exception 'season transfer';
    exception when insufficient_privilege then null; end;
  end loop;
  update edit_requests set status='rejected' where request_id='old-256';
  assert not found;
end$$;
reset role;
-- The expected bit order is the order in the approved policy.
set local role authenticated;
do $$
declare r record; k text; bits text; decision text; rid text; allowed boolean; created text; i integer;
  keys constant text[]:=array['view_activities','can_edit_direct','can_add_activity','can_request_edit',
    'can_request_create_activity','can_review_requests','can_delete_activity','can_request_delete_activity',
    'can_approve_delete_activity','manage_activity_archive'];
begin
  for r in select * from (values ('admin','1111111111'),('operation_manager','1110011100'),
    ('business_development_manager','1100100100'),('activities_manager','1001100100'),('domain_manager','1001100100'),
    ('finance','1001000100'),('authorized_user','1000000000'),('instructor','0000000000')) m(actor,expected) loop
    perform qa_actor(r.actor);
    bits:='';
    foreach k in array keys loop
      bits:=bits||case when activity_allowed(k) then '1' else '0' end;
      assert activity_allowed(k)=activity_role_allows(r.actor,k), k;
    end loop;
    assert bits=r.expected,r.actor||bits;


    update activities set notes=r.actor where row_id='A';
    assert found=activity_allowed('can_edit_direct');
    begin
      insert into activities(row_id,activity_season,status) values('direct-'||r.actor,'school_2027','פתוח');
      assert activity_allowed('can_add_activity');
    exception when insufficient_privilege then assert not activity_allowed('can_add_activity'); end;
    begin
      perform create_activity_from_proposal_item_with_language(gen_random_uuid(),'he');
      assert activity_allowed('can_add_activity');
      raise exception sqlstate 'ZX001';
    exception when sqlstate 'ZX001' then null;
      when insufficient_privilege then assert not activity_allowed('can_add_activity'); end;
    foreach k in array array['edit_activity','create_activity','delete_activity'] loop
      allowed:=activity_allowed(case k when 'edit_activity' then 'can_request_edit' when 'create_activity' then 'can_request_create_activity' else 'can_request_delete_activity' end);
      begin
        rid:=submit_activity_request(k,'A',case when k='create_activity' then '{"activity_name":"Creation","school":"S","activity_season":"school_2027","instruction_language":"he"}'::jsonb else '{"notes":"request"}' end,'{}','reason')->>'request_id';
        assert allowed,k;
        raise exception sqlstate 'ZX001';
      exception when sqlstate 'ZX001' then null; when insufficient_privilege then assert not allowed,k; end;
    end loop;
    begin
      perform archive_activity('A','reason');
      assert activity_allowed('can_delete_activity');
      raise exception sqlstate 'ZX001';
    exception when sqlstate 'ZX001' then null; when insufficient_privilege then assert not activity_allowed('can_delete_activity'); end;
    begin
      update edit_requests set status='approved' where source_row_id='A';
      assert not found,'raw request write';
    exception when insufficient_privilege then null; end;
    begin
      delete from activities where row_id='A';
      raise exception 'hard delete';
    exception when insufficient_privilege then null; end;
  end loop;
  perform qa_actor('admin');
  update activities set date_1='2027-01-10',start_time='08:00' where row_id='A';
  rid:=submit_activity_request('edit_activity','A','{"date_1":null,"start_time":"09:00"}','{"date_1":"2027-01-10","start_time":"08:00"}')->>'request_id';
  perform review_activity_request(rid,'approved');
  assert (select date_1 is null and start_time='09:00' from activities where row_id='A');
  perform qa_actor('business_development_manager');
  begin
    update activities set status='סגור' where row_id='A';
    raise exception 'uncontrolled archive';
  exception when insufficient_privilege then null; end;
  insert into funding_sources values('10000000-0000-4000-8000-000000000001','Example');
  perform qa_actor('finance');
  rid:=submit_activity_request('edit_activity','A','{"funding_sources":[{"funding_source_id":"10000000-0000-4000-8000-000000000001","amount":120}]}','{"funding_sources":[]}')->>'request_id';
  perform qa_actor('operation_manager');
  perform review_activity_request(rid,'approved');
  assert exists(select from activity_funding_sources where activity_id=1 and amount=120);
  perform qa_actor('business_development_manager');
  insert into israa_program_tracking values(gen_random_uuid(),'[]','[]');
  update israa_program_tracking set selected_activity_drafts='[{"proposal_item_id":"10000000-0000-4000-8000-000000000001","instruction_language":"ar"}]';
  update israa_program_tracking set proposal_items=selected_activity_drafts;
  rid:=submit_activity_request('create_activity',null,p_group=>jsonb_build_object('tracking',(select id from israa_program_tracking),'item','10000000-0000-4000-8000-000000000001','number',1))->>'request_id';
  assert not exists(select from activities where row_id='GROUP');
  perform qa_actor('operation_manager');
  perform review_activity_request(rid,'approved');
  assert exists(select from activities where row_id='GROUP' and israa_group_number=1);
  perform qa_actor('finance');
  begin
    perform submit_activity_request('edit_activity','A','{"price":120}');
    raise exception 'accepted no-op';
  exception when raise_exception then assert sqlerrm='no_activity_changes_to_request',sqlerrm; end;
  begin
    perform submit_activity_request('edit_activity','A','{"id":1}');
    raise exception 'accepted internal field';
  exception when raise_exception then assert sqlerrm like 'invalid_activity_field%',sqlerrm; end;
  rid:=submit_activity_request('edit_activity','A','{"price":150,"school":"School","notes":"edited","meeting_note_0":"Lesson"}')->>'request_id';
  assert (select price=120 from activities where row_id='A');
  assert (select jsonb_array_length(changed_fields::jsonb)=3 and not (requested_values::jsonb ? 'school') from edit_requests where request_id=rid);
  begin
    perform review_activity_request(rid,'approved');
    raise exception 'allowed requester review';
  exception when insufficient_privilege then null; end;
  perform qa_actor('operation_manager');
  update activities set grade='parallel' where row_id='A';
  perform review_activity_request(rid,'approved');
  assert (select price=150 and notes='edited' and grade='parallel' from activities where row_id='A');
  assert exists(select from activity_meetings where meeting_no='1' and notes='Lesson');
  perform qa_actor('admin');
  rid:=submit_activity_request('edit_activity','A','{"price":200}')->>'request_id';
  update activities set price=300 where row_id='A';
  assert review_activity_request(rid,'approved')->>'status'='conflict';
  assert (select conflict_values->>'price'='300' and original_values::jsonb->>'price'='150' from edit_requests where request_id=rid);
  perform review_activity_request(rid,'rejected','revise');
  assert (select price=300 from activities where row_id='A');
  rid:=submit_activity_request('edit_activity','A','{"notes":"fail"}')->>'request_id';
  begin
    perform review_activity_request(rid,'approved');
    raise exception 'accepted invalid patch';
  exception when raise_exception then assert sqlerrm='business_rule',sqlerrm; end;
  assert (select status='pending' from edit_requests where request_id=rid);
  perform review_activity_request(rid,'rejected');
  perform qa_actor('domain_manager');
  rid:=submit_activity_request('create_activity',null,'{"activity_name":"Created","school":"S","activity_season":"school_2027","instruction_language":"he"}')->>'request_id';
  assert rid=submit_activity_request('create_activity',null,'{"activity_name":"Created","school":"S","activity_season":"school_2027","instruction_language":"he"}')->>'request_id';
  assert not exists(select from activities where activity_name='Created');
  perform qa_actor('operation_manager');
  created:=review_activity_request(rid,'approved')->>'row_id';
  assert exists(select from activities where row_id=created and activity_name='Created');
  begin
    perform review_activity_request(rid,'approved');
    raise exception 'double create';
  exception when raise_exception then assert sqlerrm='edit_request_already_reviewed'; end;
  perform archive_activity('A','direct');
  begin
    perform restore_activity('A');
    raise exception 'non-admin restore';
  exception when insufficient_privilege then null; end;
  begin
    update activities set status='פתוח' where row_id='A';
    raise exception 'raw restore';
  exception when insufficient_privilege then null; end;
  perform qa_actor('admin');
  perform restore_activity('A');
  foreach decision in array array['rejected','approved'] loop
    perform qa_actor('activities_manager');
    rid:=submit_activity_request('delete_activity','A','{}','{}','reason')->>'request_id';
    assert (select status='פתוח' from activities where row_id='A');
    begin
      perform submit_activity_request('delete_activity','A','{}','{}','reason');
      raise exception 'double delete';
    exception when raise_exception then assert sqlerrm='duplicate_removal_request'; end;
    perform qa_actor('operation_manager');
    begin
      perform review_activity_request(rid,decision);
      raise exception 'operations reviewed delete';
    exception when insufficient_privilege then null; end;
    perform qa_actor('admin');
    perform review_activity_request(rid,decision);
    assert (select status=case when decision='approved' then 'סגור' else 'פתוח' end from activities where row_id='A');
  end loop;
  perform restore_activity('A');
  assert exists(select from activity_funding_sources where activity_id=1 and amount=120);
  assert exists(select from activity_schools where activity_id=1 and school_id=7);
  assert (select count(*)=1 from activities where activity_name='Created');
end $$;
reset role;
do $$begin assert (select count(*)=2 from activity_workflow.archives where restored_at is not null and reason<>'' and restored_by is not null);end$$;
do $$begin
  assert (select count(*)=256 from edit_requests where request_id like 'old-%');
  assert not exists(select val from qa_original except select to_jsonb(r)-
    array['request_note','conflict_values','activity_submission_key','proposal_conversion_item','group_ref'] from edit_requests r);
  assert not exists(select val from qa_history except select to_jsonb(a) from activities a where id in (-2,-3));
end$$;
rollback;
\endif
