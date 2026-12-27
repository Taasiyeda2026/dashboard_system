-- Run in the disposable activity-role-requests fixture with -v lifecycle_test=1.
insert into users(user_id,role)
select role,role from unnest(array['admin','operation_manager','business_development_manager',
  'activities_manager','domain_manager','finance','authorized_user','instructor']) role;
create function qa_actor(actor text) returns void language sql as $$
  select set_config('qa.uid',(select auth_user_id::text from users where user_id=actor),true)
$$;

create table operations_private_notes(source_sheet text,source_row_id text,note_text text,
  updated_at timestamptz,updated_by text,active text,primary key(source_sheet,source_row_id));
grant select,insert,update on operations_private_notes to authenticated;
alter table activity_meetings enable row level security;
alter table activity_schools enable row level security;
alter table activity_funding_sources enable row level security;
create policy legacy_fixture_access on activity_meetings for all to authenticated using (true);
create policy legacy_fixture_access on activity_schools for all to authenticated using (true);
create policy legacy_fixture_access on activity_funding_sources for all to authenticated using (true);
create table qa_deleted_trigger_hits(row_id text);
create function hard_delete_activity_after_deleted_status() returns trigger language plpgsql as $$
begin
  insert into qa_deleted_trigger_hits values(new.row_id);
  return new;
end
$$;
drop trigger trg_hard_delete_activity_after_deleted_status on activities;
create trigger trg_hard_delete_activity_after_deleted_status after update of status on activities
  for each row when (old.status is distinct from new.status and new.status='נמחק')
  execute function hard_delete_activity_after_deleted_status();
create function guard_activity_deleted_status() returns trigger language plpgsql as $$
begin
  if new.status='נמחק' and not public.activity_allowed('can_delete_activity') then
    raise exception 'legacy deletion permission' using errcode='42501';
  end if;
  return new;
end
$$;
drop trigger trg_guard_activity_deleted_status on activities;
create trigger trg_guard_activity_deleted_status before update on activities
  for each row execute function guard_activity_deleted_status();
create view activities_directory_view as select row_id,activity_season,status from activities;
grant select on activities_directory_view to authenticated;

insert into schools values (244,271);
insert into activities(id,row_id,activity_season,status,school_id,authority_id,notes)
values (100,'qa-close','school_2027','פתוח',244,271,'original'),
  (101,'qa-delete','school_2027','פתוח',244,271,'original'),
  (102,'qa-old-delete','school_2027','פתוח',244,271,'old deletion'),
  (103,'qa-role','school_2027','פתוח',244,271,'role check'),
  (104,'qa-old-close','school_2027','סגור',244,271,'old close');

update activities set emp_id=42,instructor_assignment_status='locked' where id=100;
insert into activity_meetings values ('qa-close','1','original meeting'),('qa-delete','1','kept meeting');
insert into attendance_records values (100,'qa-close',1,'2026-12-10'),(101,'qa-delete',1,'2026-12-10');
insert into activity_schools values (100,244),(101,244);
insert into funding_sources values ('10000000-0000-4000-8000-000000000001','Test source');
insert into activity_funding_sources values (100,'10000000-0000-4000-8000-000000000001',120),
  (101,'10000000-0000-4000-8000-000000000001',130);
create temp table qa_unchanged as select to_jsonb(a) row_value from activities a where row_id in ('existing','legacy-A','qa-old-close');
set local role authenticated;
select qa_actor('admin');
select archive_activity('qa-old-delete','previous deletion');
reset role;
select set_config('qa.uid','',true);

\ir ../../supabase/migrations/20261218125946_separate_activity_closure_and_deletion.sql

-- Exercise the deployed trigger function against the workflow guard. Record
-- calls instead of depending on the entire instructor availability schema.
create temp table qa_revalidations(row_id text);
create function scheduling_assignment_sensitive_changed(activities, activities)
returns boolean language sql as $$
  select ($1).status is distinct from ($2).status or ($1).start_time is distinct from ($2).start_time
$$;
create function scheduling_apply_course_assignment_revalidation(text,text)
returns text language sql as $$
  insert into qa_revalidations values ($1) returning row_id
$$;
\ir ../../supabase/migrations/20261227170000_skip_assignment_revalidation_on_close.sql
create trigger activities_revalidate_locked_assignment after update on activities
for each row execute function scheduling_revalidate_assignment_after_activity_change();
grant select on qa_revalidations to authenticated;
-- A status-only close must preserve all existing linked records.
create temp view qa_close_history as
  select (select jsonb_agg(to_jsonb(m)) from activity_meetings m where source_row_id='qa-close') meetings,
         (select jsonb_agg(to_jsonb(a)) from attendance_records a where activity_id=100) attendance,
         (select jsonb_agg(to_jsonb(f)) from activity_funding_sources f where activity_id=100) funding;
do $$
declare
  before_close qa_close_history;
begin
  select * into strict before_close from qa_close_history;
  begin
    set local role authenticated;
    perform qa_actor('operation_manager');
    perform save_and_close_activity('qa-close','{"status":"סגור"}');
    reset role;
    assert (select status='סגור' and emp_id=42 and instructor_assignment_status='locked'
            from activities where id=100);
    assert not exists(select from qa_revalidations where row_id='qa-close');
    assert (select h is not distinct from before_close from qa_close_history h);
    raise exception sqlstate 'ZX001';
  exception when sqlstate 'ZX001' then null; end;
end $$;

set local role authenticated;
do $$
declare
  actor text;
  request_id text;
  saved activities;
begin
  foreach actor in array array['admin','operation_manager','business_development_manager',
    'activities_manager','domain_manager','finance','authorized_user','instructor'] loop
    perform qa_actor(actor);
    begin
      update activities set status='סגור' where row_id='qa-role';
      assert found=activity_allowed('can_edit_direct'),actor;
      raise exception sqlstate 'ZX001';
    exception when sqlstate 'ZX001' then null; end;
    begin
      perform save_and_close_activity('qa-role','{"status":"סגור","notes":"edit"}');
      assert activity_allowed('can_edit_direct'), actor;
      raise exception sqlstate 'ZX001';
    exception when sqlstate 'ZX001' then null;
      when insufficient_privilege then assert not public.activity_allowed('can_edit_direct'),actor;
    end;
    begin
      perform archive_activity('qa-role','test role');
      assert activity_allowed('can_delete_activity'),actor;
      raise exception sqlstate 'ZX001';
    exception when sqlstate 'ZX001' then null;
      when insufficient_privilege then assert not public.activity_allowed('can_delete_activity'),actor;
    end;
  end loop;

  perform qa_actor('operation_manager');
  begin
    perform save_and_close_activity('qa-close','{"status":"סגור","notes":"must roll back"}',
      '{"0":"failed note"}','[{"funding_source_id":"10000000-0000-4000-8000-000000000099"}]');
    raise exception 'unexpected success';
  exception when raise_exception then assert sqlerrm='funding_source_not_found'; end;
  assert (select status='פתוח' and notes='original' from activities where row_id='qa-close');

  saved:=save_and_close_activity('qa-close','{"status":"סגור","notes":"updated","date_1":"2026-12-10"}',
    '{"1":"updated meeting"}',p_private_note=>'private note');
  assert saved.status='סגור' and saved.date_1='2026-12-10' and saved.notes='updated';
  assert saved.school_id=244 and saved.authority_id=271;
  assert not exists(select from qa_revalidations where row_id='qa-close');
  assert saved.emp_id=42 and saved.instructor_assignment_status='locked';
  assert exists(select from activities_directory_view where row_id='qa-close' and status='סגור');
  assert exists(select from activity_meetings where source_row_id='qa-close' and notes='updated meeting');
  assert exists(select from operations_private_notes where source_row_id='qa-close' and note_text='private note');
  begin
    perform restore_activity('qa-close');
    raise exception 'non-admin restored';
  exception when insufficient_privilege then null; end;
  begin
    update activities set status='פתוח' where row_id='qa-close';
    raise exception 'direct restore accepted';
  exception when insufficient_privilege then null; end;
  begin
    update activities set status='נמחק' where row_id='qa-delete';
    raise exception 'direct deletion accepted';
  exception when insufficient_privilege then null; end;

  perform qa_actor('admin');
  perform restore_activity('qa-close');
  assert (select status='פתוח' and notes='updated' from activities where row_id='qa-close');
  assert (select count(*)=1 from qa_revalidations where row_id='qa-close');
  update activities set start_time='09:30' where row_id='qa-close';
  assert (select count(*)=2 from qa_revalidations where row_id='qa-close');
  perform qa_actor('activities_manager');
  request_id:=submit_activity_request('delete_activity','qa-delete',p_note=>'test approval')->>'request_id';
  perform qa_actor('operation_manager');
  begin
    perform review_activity_request(request_id,'approved');
    raise exception 'operations approved deletion';
  exception when insufficient_privilege then null; end;
  perform qa_actor('admin');
  perform review_activity_request(request_id,'approved');
  assert not exists(select from activities where row_id in ('qa-delete','qa-old-delete'));
  assert not exists(select from activities_directory_view where row_id in ('qa-delete','qa-old-delete'));
  update activity_meetings set notes='must not change' where source_row_id='qa-delete';
  assert not found;
  delete from activity_funding_sources where activity_id=101;
  assert not found;
  delete from activity_schools where activity_id=101;
  assert not found;
  begin
    perform restore_activity('qa-delete');
    raise exception 'deleted row restored';
  exception when raise_exception then assert sqlerrm='not_archived'; end;
end
$$;
reset role;
do $$begin
  assert exists(select from activities where row_id='qa-delete' and status='נמחק');
  assert exists(select from activity_workflow.archives where row_id='qa-delete' and event_type='delete' and reason='test approval');
  assert exists(select from activity_workflow.archives where row_id='qa-close' and event_type='close' and reason is null and restored_at is not null);
  assert not exists(select from qa_deleted_trigger_hits);
  assert (select count(*)=2 from attendance_records where activity_id in (100,101));
  assert (select count(*)=2 from activity_schools where activity_id in (100,101));
  assert (select count(*)=2 from activity_funding_sources where activity_id in (100,101));
  assert exists(select from activity_meetings where source_row_id='qa-delete' and notes='kept meeting');
  assert not exists(select row_value from qa_unchanged except select to_jsonb(a) from activities a);
end$$;
rollback;
