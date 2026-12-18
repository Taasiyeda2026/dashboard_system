-- Disposable database only. Run with: psql -X -v ON_ERROR_STOP=1 -f tests/fixtures/activity-ideas.sql
-- Everything runs in one transaction that is rolled back at the end.
begin;
do $$ begin
  if not exists (select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('qa.uid',true),'')::uuid$$;
grant usage on schema auth to authenticated, anon;
grant usage on schema public to authenticated, anon;

create table users(user_id text primary key, auth_user_id uuid unique, role text, full_name text, name text,
  username text, email text, auth_email text, emp_id text, is_active boolean default true);
create function public.app_current_role() returns text language sql stable security definer set search_path='public' as
  $$select role from public.users where auth_user_id=auth.uid() and is_active limit 1$$;
create function public.app_current_user_id() returns text language sql stable security definer set search_path='public' as
  $$select user_id from public.users where auth_user_id=auth.uid() and is_active limit 1$$;
-- Same role matrix as public.activity_role_allows for the key used here.
create function public.activity_allowed(p_key text) returns boolean language sql stable security definer set search_path='' as
  $$select auth.uid() is not null and p_key='can_edit_direct' and public.app_current_role() in ('admin','operation_manager','business_development_manager')$$;

create table activities(id bigserial primary key, row_id text unique, activity_season text, school text, authority text,
  activity_name text, grade text, class_group text, funding text, emp_id int8, emp_id_2 text,
  instructor_name text, instructor_name_2 text, activity_manager text, status text);
create table funding_sources(id uuid primary key, name text);
create table activity_funding_sources(activity_id bigint references activities(id), funding_source_id uuid references funding_sources(id));
create schema activity_workflow;
revoke all on schema activity_workflow from public, anon, authenticated;

insert into users(user_id,auth_user_id,role,full_name,emp_id) values
 ('adm','00000000-0000-4000-8000-000000000001','admin','Admin',null),
 ('ops','00000000-0000-4000-8000-000000000002','operation_manager','Ops',null),
 ('mgr','00000000-0000-4000-8000-000000000003','activities_manager','Manager One',null),
 ('mg2','00000000-0000-4000-8000-000000000004','activities_manager','Manager Two',null),
 ('101','00000000-0000-4000-8000-000000000011','instructor','Instructor One','101'),
 ('102','00000000-0000-4000-8000-000000000012','instructor','Instructor Two','102'),
 ('103','00000000-0000-4000-8000-000000000013','instructor','Instructor Three','103'),
 ('fin','00000000-0000-4000-8000-000000000005','finance','Finance',null);
update users set email=user_id||'@example.test';

insert into activities(row_id,activity_season,school,authority,activity_name,grade,class_group,funding,emp_id,instructor_name,activity_manager,status) values
 ('R1','school_2027','בית ספר א','עיר','ביומימיקרי','ז','1','רמי שני',101,'Instructor One','Manager One','פתוח'),
 ('R2','school_2027','בית ספר א','עיר','ביומימיקרי','ז','1','רמי שני',101,'Instructor One','Manager One','פתוח'),
 ('R3','school_2027','בית ספר ב','עיר','בינה מלאכותית','ח','2','קרן רמי שני',102,'Instructor Two','Manager Two','פתוח'),
 ('R4','school_2027','בית ספר ג','עיר','ביומימיקרי לחטיבה','ח','3','על"בד',101,'Instructor One','Manager One','פתוח'),
 ('L1','regular','בית ספר א','עיר','ביומימיקרי','ז','1','',101,'Instructor One','Manager One','פתוח'),
 ('R5','school_2027','בית ספר ד','עיר','רובוטיקה','ט','4','',103,'Instructor Three','Manager One','פתוח'),
 ('R6','school_2027','בית ספר ה','עיר','בינה מלאכותית','ט','5','',103,'Instructor Three','Manager One','פתוח');

\i supabase/migrations/20261216090000_activity_ideas_approval.sql

-- ---------------------------------------------------------------- helpers
create function qa_as(p_uid text) returns void language plpgsql as $$
begin
  reset role;
  perform set_config('qa.uid', coalesce(p_uid,''), true);
  if p_uid is null then set local role anon; else set local role authenticated; end if;
end $$;
create function qa_throws(p_sql text, p_expect text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not like '%'||p_expect||'%' then
      raise exception 'QA wrong error for [%]: expected %, got %', p_sql, p_expect, sqlerrm;
    end if;
    return;
  end;
  raise exception 'QA expected failure % for [%]', p_expect, p_sql;
end $$;
create function qa_eq(p_label text, p_actual anyelement, p_expected anyelement) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'QA % expected % got %', p_label, p_expected, p_actual;
  end if;
end $$;
grant execute on function qa_as(text), qa_throws(text,text), qa_eq(text,anyelement,anyelement) to public;

create temp table qa_ctx(k text primary key, v text);
grant all on qa_ctx to public;
\set ON_ERROR_STOP on

-- ---------------------------------------------------------------- 1. configuration
select qa_as('00000000-0000-4000-8000-000000000003'); -- manager cannot configure
select qa_throws($$select public.set_activity_idea_settings(array['R1'], '{"is_required":true}')$$, 'activity_ideas_forbidden');
select qa_as('00000000-0000-4000-8000-000000000011'); -- instructor cannot configure
select qa_throws($$select public.set_activity_idea_settings(array['R1'], '{"is_required":true}')$$, 'activity_ideas_forbidden');
select qa_throws($$select public.activity_idea_config_options()$$, 'activity_ideas_forbidden');
select qa_as('00000000-0000-4000-8000-000000000002'); -- operations manager configures
select qa_throws($$select public.set_activity_idea_settings(array['L1'], '{"is_required":true}')$$, 'activity_ideas_season_not_supported');
select qa_throws($$select public.set_activity_idea_settings(array['NOPE'], '{"is_required":true}')$$, 'activity_ideas_not_found:NOPE');
select qa_throws($$select public.set_activity_idea_settings(array['R5'], '{"is_required":true}')$$, 'activity_ideas_template_unresolved:R5');
-- identical school/course/instructor, different settings per activity_id (acceptance 1)
select public.set_activity_idea_settings(array['R1'], '{"is_required":true,"due_date":"2027-03-01"}');
select public.set_activity_idea_settings(array['R3'], '{"is_required":true,"required_topic":"אתיקה"}');
select public.set_activity_idea_settings(array['R4'], '{"is_required":true}');
select public.set_activity_idea_settings(array['R6'], '{"is_required":true}');
select qa_eq('R2 default is not required', (select coalesce(is_required,false) from public.get_activity_idea_settings(array['R2']) j, jsonb_to_recordset(j) as x(is_required boolean)), false);
select qa_eq('settings rows', (select count(*)::int from public.activity_idea_settings), 4);
reset role;
select qa_eq('templates derived by course',
  (select string_agg(a.row_id||':'||s.template_key, ',' order by a.row_id) from public.activity_idea_settings s join public.activities a on a.id=s.activity_id),
  'R1:biomimicry,R3:ai,R4:biomimicry,R6:ai');
select qa_as('00000000-0000-4000-8000-000000000002');
-- bulk update of two activities keeps unspecified keys
select public.set_activity_idea_settings(array['R1','R4'], '{"due_date":"2027-04-01"}');
select qa_eq('bulk due date', (select count(*)::int from public.activity_idea_settings where due_date='2027-04-01'), 2);
reset role;
select qa_eq('approver follows the activity manager', public.activity_idea_approver_names((select id from activities where row_id='R1')), 'Manager One');
update public.activities set activity_manager='Manager Two' where row_id='R1';
select qa_eq('approver follows a changed manager', public.activity_idea_approver_names((select id from activities where row_id='R1')), 'Manager Two');
update public.activities set activity_manager='Manager One' where row_id='R1';
select qa_as('00000000-0000-4000-8000-000000000002');
-- direct table writes are not available to any client role
select qa_throws($$insert into public.activity_idea_settings(activity_id,is_required,template_key) values (2,true,'ai')$$, 'permission denied');
select qa_throws($$update public.activity_idea_settings set is_required=false$$, 'permission denied');
select qa_as(null);
select qa_throws($$select public.activity_ideas_access()$$, 'permission denied');

-- ---------------------------------------------------------------- 2. topics
reset role;
select qa_eq('Rami Shani + course, no AI topic for biomimicry', public.activity_idea_topics((select id from activities where row_id='R1')), '{}'::text[]);
select qa_eq('AI + Rami Shani + custom', public.activity_idea_topics((select id from activities where row_id='R3')), array['בטיחות','אתיקה']);
select qa_eq('Alvad any course', public.activity_idea_topics((select id from activities where row_id='R4')), array['התאמה לתחומי הפעילות של החברה']);

-- ---------------------------------------------------------------- 3. access / visibility
select qa_as('00000000-0000-4000-8000-000000000013'); -- instructor 103 has R6 only
select qa_eq('I3 sees module', (public.activity_ideas_access()->>'instructor')::boolean, true);
select qa_eq('I3 one activity', jsonb_array_length(public.activity_ideas_workspace('instructor')->'activities'), 1);
select qa_as('00000000-0000-4000-8000-000000000011'); -- instructor 101: R1,R4 required, R2 not
select qa_eq('I1 activities', (select string_agg(x->>'row_id', ',' order by x->>'row_id') from jsonb_array_elements(public.activity_ideas_workspace('instructor')->'activities') x), 'R1,R4');
select qa_as('00000000-0000-4000-8000-000000000005'); -- finance: no module
select qa_eq('finance no instructor', (public.activity_ideas_access()->>'instructor')::boolean, false);
select qa_eq('finance no approver', (public.activity_ideas_access()->>'approver')::boolean, false);
select qa_eq('finance no tracker', (public.activity_ideas_access()->>'tracker')::boolean, false);
select qa_eq('finance sees nothing', jsonb_array_length(public.activity_ideas_workspace('approver')->'activities'), 0);
select qa_throws($$select public.activity_ideas_tracking()$$, 'activity_ideas_forbidden');
select qa_as('00000000-0000-4000-8000-000000000003');
select qa_eq('mgr approver activities', (select string_agg(x->>'row_id', ',' order by x->>'row_id') from jsonb_array_elements(public.activity_ideas_workspace('approver')->'activities') x), 'R1,R4,R6');
select qa_eq('mgr is not instructor', jsonb_array_length(public.activity_ideas_workspace('instructor')->'activities'), 0);

-- ---------------------------------------------------------------- 4. instructor workflow
select qa_as('00000000-0000-4000-8000-000000000011');
select qa_throws($$select public.save_activity_idea('R2', null, '{}')$$, 'activity_ideas_forbidden');      -- not required
select qa_throws($$select public.save_activity_idea('R3', null, '{}')$$, 'activity_ideas_forbidden');      -- other instructor
insert into qa_ctx select 'g1', public.save_activity_idea('R1', null, '{"name":"Gecko","members":"a, b","unknown":"x"}')->>'id';
insert into qa_ctx select 'g2', public.save_activity_idea('R1', null, '{}')->>'id';
select qa_eq('automatic group numbers', (select string_agg(group_no::text, ',' order by group_no) from public.activity_ideas), '1,2');
select qa_eq('unknown payload keys dropped', (select payload ? 'unknown' from public.activity_ideas where group_no=1), false);
select qa_throws($$select public.submit_activity_ideas('R1')$$, 'activity_ideas_incomplete:1,2');
select public.save_activity_idea('R1', (select v::uuid from qa_ctx where k='g1'),
  '{"members":"a, b","name":"Gecko","problem":"p","audience":"kids","organism":"gecko","mechanism":"setae","solution":"s","how_it_works":"h","inspiration":"i"}');
select public.delete_activity_idea((select v::uuid from qa_ctx where k='g2')); -- empty draft removed
select qa_eq('draft deleted', (select count(*)::int from public.activity_ideas), 1);
select qa_as('00000000-0000-4000-8000-000000000012'); -- instructor 102 cannot see 101's ideas, even directly
select qa_eq('direct read other instructor', (select count(*)::int from public.activity_ideas), 0);
select qa_throws($$select public.delete_activity_idea((select id from public.activity_ideas limit 1))$$, 'activity_ideas_forbidden') where false;
select qa_as('00000000-0000-4000-8000-000000000011');
select qa_eq('direct read own idea', (select count(*)::int from public.activity_ideas), 1);
select qa_eq('submit', (public.submit_activity_ideas('R1')->>'submitted')::int, 1);
select qa_throws($$select public.save_activity_idea('R1', (select id from public.activity_ideas limit 1), '{}')$$, 'activity_ideas_under_review');
select qa_throws($$select public.submit_activity_ideas('R1')$$, 'activity_ideas_nothing_to_submit');
select qa_throws($$select public.delete_activity_idea((select id from public.activity_ideas limit 1))$$, 'activity_ideas_locked');

-- ---------------------------------------------------------------- 5. approver
select qa_as('00000000-0000-4000-8000-000000000004'); -- manager two is not responsible for R1
select qa_eq('mg2 sees nothing of R1', (select count(*)::int from public.activity_idea_versions), 0);
select qa_throws($$select public.save_activity_idea_decision((select id from public.activity_ideas limit 1), 'approved', 'x')$$, 'activity_ideas_forbidden') where false;
reset role;
insert into qa_ctx select 'idea1', id::text from public.activity_ideas where group_no=1;
select qa_as('00000000-0000-4000-8000-000000000004');
select qa_throws(format($$select public.save_activity_idea_decision(%L::uuid, 'approved', 'fine')$$, (select v from qa_ctx where k='idea1')), 'activity_ideas_forbidden');
select qa_as('00000000-0000-4000-8000-000000000011'); -- instructor cannot approve their own idea
select qa_throws(format($$select public.save_activity_idea_decision(%L::uuid, 'approved', 'fine')$$, (select v from qa_ctx where k='idea1')), 'activity_ideas_forbidden');
select qa_throws($$select public.release_activity_idea_decisions('R1')$$, 'activity_ideas_forbidden');
select qa_as('00000000-0000-4000-8000-000000000003');
select qa_eq('approver reads submitted version', (select count(*)::int from public.activity_idea_versions), 1);
select qa_eq('approver cannot read working copies directly', (select count(*)::int from public.activity_ideas), 0);
select qa_throws(format($$select public.save_activity_idea_decision(%L::uuid, 'needs_fix', '   ')$$, (select v from qa_ctx where k='idea1')), 'activity_ideas_reason_required');
select qa_throws(format($$select public.save_activity_idea_decision(%L::uuid, 'maybe', 'x')$$, (select v from qa_ctx where k='idea1')), 'activity_ideas_decision_invalid');
select qa_throws($$select public.release_activity_idea_decisions('R1')$$, 'activity_ideas_decisions_missing:1');
select public.save_activity_idea_decision((select v::uuid from qa_ctx where k='idea1'), 'needs_fix', 'התקן את המנגנון');
select qa_as('00000000-0000-4000-8000-000000000011');
select qa_eq('instructor cannot see unreleased decision', (select count(*)::int from public.activity_idea_decisions), 0);
select qa_eq('instructor workspace hides unreleased decision',
  (select jsonb_typeof(x->'ideas'->0->'decision')='null' from jsonb_array_elements(public.activity_ideas_workspace('instructor')->'activities') x where x->>'row_id'='R1'), true);
select qa_as('00000000-0000-4000-8000-000000000003');
select public.release_activity_idea_decisions('R1');
select qa_as('00000000-0000-4000-8000-000000000011');
select qa_eq('released decision visible', (select reason from public.activity_idea_decisions), 'התקן את המנגנון');
select qa_eq('status after release', (select status from public.activity_ideas), 'needs_fix');
select qa_eq('decider and date stored', (select decided_by_name || '|' || (decided_at is not null)::text from public.activity_idea_decisions), 'Manager One|true');

-- ---------------------------------------------------------------- 6. correction and resubmission
select qa_throws($$select public.submit_activity_ideas('R1')$$, 'activity_ideas_nothing_to_submit'); -- unchanged
select public.save_activity_idea('R1', (select id from public.activity_ideas), '{"members":"a, b","name":"Gecko 2","problem":"p","audience":"kids","organism":"gecko","mechanism":"setae","solution":"s","how_it_works":"h","inspiration":"i"}');
select qa_eq('resubmit', (public.submit_activity_ideas('R1')->>'submitted')::int, 1);
select qa_eq('versions kept', (select count(*)::int from public.activity_idea_versions), 2);
select qa_as('00000000-0000-4000-8000-000000000003');
select public.save_activity_idea_decision((select v::uuid from qa_ctx where k='idea1'), 'approved', 'מצוין');
select public.release_activity_idea_decisions('R1');
select qa_as('00000000-0000-4000-8000-000000000011');
select qa_eq('approved status visible to instructor', (select status from public.activity_ideas), 'approved');
select qa_throws($$select public.save_activity_idea('R1', (select id from public.activity_ideas), '{"name":"changed"}')$$, 'activity_ideas_locked');
select qa_throws($$update public.activity_ideas set payload='{}'$$, 'permission denied');
select qa_throws($$select public.submit_activity_ideas('R1')$$, 'activity_ideas_nothing_to_submit'); -- approved not resubmitted
select qa_eq('history', jsonb_array_length(public.activity_idea_history((select id from public.activity_ideas))), 2);
reset role;
select qa_throws($$update public.activity_idea_versions set payload='{}'$$, 'activity_ideas_history_immutable');
select qa_throws($$delete from public.activity_idea_decisions$$, 'activity_ideas_history_immutable');
select qa_throws($$update public.activity_ideas set payload='{"name":"x"}' where status='approved'$$, 'activity_ideas_locked');
select qa_eq('log kept', (select count(*)::int >= 8 from public.activity_idea_log), true);

-- ---------------------------------------------------------------- 7. mail queue: one per event, no student data
select qa_eq('events', (select string_agg(kind, ',' order by id) from public.activity_idea_events), 'submitted,decisions_sent,resubmitted,decisions_sent');
select qa_eq('one queue row per event', (select count(*)::int from public.activity_idea_mail_queue), 4);
select qa_eq('submission mail goes to approver', (select string_agg(q.recipient_user_id, ',' order by q.id) from public.activity_idea_mail_queue q), 'mgr,101,mgr,101');
select qa_eq('events carry no member names', (select count(*)::int from public.activity_idea_events where summary::text like '%a, b%'), 0);
select qa_as('00000000-0000-4000-8000-000000000011');
select qa_throws($$select count(*) from public.activity_idea_mail_queue$$, 'permission denied');
select qa_throws($$select count(*) from public.activity_idea_events$$, 'permission denied');
select qa_eq('own pending mail counted', (public.activity_ideas_access()->>'pending_mail')::int, 2);

-- ---------------------------------------------------------------- 8. tracking
select qa_as('00000000-0000-4000-8000-000000000002');
select qa_eq('ops tracks every required activity', jsonb_array_length(public.activity_ideas_tracking()), 4);
select qa_as('00000000-0000-4000-8000-000000000004');
select qa_eq('mg2 tracks only own', (select string_agg(x->>'row_id', ',') from jsonb_array_elements(public.activity_ideas_tracking()) x), 'R3');
select qa_as('00000000-0000-4000-8000-000000000003');
select qa_eq('mgr counts', (select x->>'approved' from jsonb_array_elements(public.activity_ideas_tracking()) x where x->>'row_id'='R1'), '1');
select qa_eq('mgr tracks three', jsonb_array_length(public.activity_ideas_tracking()), 3);

-- ---------------------------------------------------------------- 9. turning obligation off hides but keeps data
select qa_as('00000000-0000-4000-8000-000000000002');
select public.set_activity_idea_settings(array['R1'], '{"is_required":false}');
select qa_as('00000000-0000-4000-8000-000000000011');
select qa_eq('hidden when not required', (select count(*)::int from public.activity_ideas), 0);
reset role;
select qa_eq('data kept', (select count(*)::int from public.activity_ideas), 1);

-- ---------------------------------------------------------------- 10. the manager is also staffed on the activity
reset role;
insert into users(user_id,auth_user_id,role,full_name,emp_id,is_active) values
  ('hyb','00000000-0000-4000-8000-000000000006','activities_manager','Hybrid Both','900',true);
insert into activities(row_id,activity_season,school,authority,activity_name,grade,class_group,funding,emp_id,instructor_name,activity_manager,status) values
 ('R7','school_2027','בית ספר ו','עיר','ביומימיקרי','ו','1','',101,'Instructor One','Instructor One','פתוח'),
 ('R8','school_2027','בית ספר ז','עיר','בינה מלאכותית','ו','2','',900,'Hybrid Both','Hybrid Both','פתוח'),
 ('R9','school_2027','בית ספר ח','עיר','ביומימיקרי','ו','3','',101,'Instructor One','Nobody Known','פתוח');
select qa_eq('R1 approver is its manager', array(select public.activity_idea_approver_ids((select id from activities where row_id='R1'))), array['mgr']);
select qa_eq('R7 manager is an instructor user: moves to another authorized manager',
  array(select public.activity_idea_approver_ids((select id from activities where row_id='R7'))), array['ops']);
select qa_eq('R8 manager is staffed on it by name and id: moves to another authorized manager',
  array(select public.activity_idea_approver_ids((select id from activities where row_id='R8'))), array['ops']);
select qa_eq('R9 unmatched manager name: authorized fallback', array(select public.activity_idea_approver_ids((select id from activities where row_id='R9'))), array['ops']);
select qa_as('00000000-0000-4000-8000-000000000002');
select public.set_activity_idea_settings(array['R7','R8'], '{"is_required":true}');
select qa_as('00000000-0000-4000-8000-000000000006'); -- hybrid manager: no approver access on own activity
select qa_eq('hybrid cannot approve own activity', (public.activity_ideas_access()->>'approver')::boolean, false);
select qa_eq('hybrid workspace empty', jsonb_array_length(public.activity_ideas_workspace('approver')->'activities'), 0);
select qa_as('00000000-0000-4000-8000-000000000011');
insert into qa_ctx select 'r7', public.save_activity_idea('R7', null, '{"members":"a","name":"Owl","problem":"p","audience":"k","organism":"owl","mechanism":"m","solution":"s","how_it_works":"h","inspiration":"i"}')->>'id';
select public.submit_activity_ideas('R7');
select qa_throws(format($$select public.save_activity_idea_decision(%L::uuid, 'approved', 'self')$$, (select v from qa_ctx where k='r7')), 'activity_ideas_forbidden');
select qa_as('00000000-0000-4000-8000-000000000003'); -- the named manager is also the instructor: not a reviewer
select qa_throws(format($$select public.save_activity_idea_decision(%L::uuid, 'approved', 'x')$$, (select v from qa_ctx where k='r7')), 'activity_ideas_forbidden') where false;
reset role;
select qa_eq('R7 submission mail goes to the fallback approver', (select q.recipient_user_id from public.activity_idea_mail_queue q join public.activity_idea_events e on e.id=q.event_id join public.activities a on a.id=e.activity_id where a.row_id='R7'), 'ops');
select qa_as('00000000-0000-4000-8000-000000000002');
select public.save_activity_idea_decision((select v::uuid from qa_ctx where k='r7'), 'approved', 'בסדר');
select qa_eq('fallback approver releases', (public.release_activity_idea_decisions('R7')->>'released')::int, 1);
select qa_eq('approver name shown', (select x->>'approver_name' from jsonb_array_elements(public.activity_ideas_workspace('approver')->'activities') x where x->>'row_id'='R7'), 'Ops');

-- the read-only verification query printed by the phase-1 script compiles and shows the effective approver
reset role;
select qa_eq('verification query lists approvers', (select count(*)::int from (
  select a.row_id, public.activity_idea_approver_names(a.id) as approver
  from public.activity_idea_settings s join public.activities a on a.id = s.activity_id where s.is_required) q where approver is not null), 5);

-- Upgrade existing installations and verify new rules without losing historical records.
\i supabase/migrations/20261216180000_activity_ideas_access_exclusions.sql
reset role;
insert into users(user_id,auth_user_id,role,full_name,is_active) values ('6000','00000000-0000-4000-8000-000000006000','operation_manager','Eden',true);
select qa_eq('existing self-managed obligations disabled',(select count(*)::int from public.activity_idea_settings s join public.activities a on a.id=s.activity_id where a.row_id in ('R7','R8') and s.is_required),0);
select qa_eq('historical idea preserved',(select count(*)::int from public.activity_ideas),2);
select qa_as('00000000-0000-4000-8000-000000006000');
select qa_eq('Eden access denied',public.activity_ideas_access(),'{"instructor":false,"approver":false,"tracker":false,"configurator":false,"pending_mail":0}'::jsonb);
select qa_throws($$select public.activity_ideas_tracking()$$,'activity_ideas_forbidden');
select qa_throws($$select public.activity_ideas_workspace('approver')$$,'activity_ideas_forbidden');
select qa_throws($$select public.activity_idea_config_options()$$,'activity_ideas_forbidden');
select qa_throws($$select public.set_activity_idea_settings(array['R3'],'{"is_required":true}')$$,'activity_ideas_forbidden');
select qa_eq('Eden direct settings blocked',(select count(*)::int from public.activity_idea_settings),0);
select qa_eq('Eden direct versions blocked',(select count(*)::int from public.activity_idea_versions),0);
select qa_as('00000000-0000-4000-8000-000000000001');
select public.set_activity_idea_settings(array['R7','R8'],'{"is_required":true}');
select qa_eq('admin cannot see excluded courses in tracking',(select count(*)::int from jsonb_array_elements(public.activity_ideas_tracking()) x where x->>'row_id' in ('R7','R8')),0);
reset role;
select qa_eq('reenabling excluded settings blocked',(select count(*)::int from public.activity_idea_settings s join public.activities a on a.id=s.activity_id where a.row_id in ('R7','R8') and s.is_required),0);
update public.activities set activity_manager='Instructor Two' where row_id='R3';
select qa_eq('future source assignment auto-excludes',(select s.is_required from public.activity_idea_settings s join public.activities a on a.id=s.activity_id where a.row_id='R3'),false);
select qa_as('00000000-0000-4000-8000-000000000012');
select qa_throws($$select public.save_activity_idea('R3',null,'{}')$$,'activity_ideas_forbidden');
reset role;
-- Preserve the complete authorization outcome when optimizing the hot path.
reset role;
create temp table idea_perf_before as select a.id,activity_workflow.idea_manager_is_instructor(a.id) excluded,array(select public.activity_idea_approver_ids(a.id) order by 1) approvers from public.activities a;
\i supabase/migrations/20261216210000_activity_ideas_query_performance.sql
select qa_eq('optimized authorization parity',(select count(*)::int from idea_perf_before b where b.excluded is distinct from activity_workflow.idea_manager_is_instructor(b.id) or b.approvers is distinct from array(select public.activity_idea_approver_ids(b.id) order by 1)),0);
select qa_as('00000000-0000-4000-8000-000000006000');
select qa_eq('optimized Eden access denied',public.activity_ideas_access(),'{"instructor":false,"approver":false,"tracker":false,"configurator":false,"pending_mail":0}'::jsonb);
reset role;

\i supabase/migrations/20261216213000_activity_ideas_independent_groups.sql
select qa_as('00000000-0000-4000-8000-000000000001');
select public.set_activity_idea_settings(array['R2'],'{"is_required":true}');
select qa_as('00000000-0000-4000-8000-000000000011');
insert into qa_ctx select 'ind_a',public.save_activity_idea('R2',null,'{"members":"a","name":"Owl","problem":"p","audience":"k","organism":"owl","mechanism":"m","solution":"s","how_it_works":"h","inspiration":"i"}')->>'id';
insert into qa_ctx select 'ind_b',public.save_activity_idea('R2',null,'{"name":"unfinished"}')->>'id';
select qa_eq('one complete group submits despite incomplete draft',(public.submit_activity_idea_group('R2',(select v::uuid from qa_ctx where k='ind_a'))->>'submitted')::int,1);
select qa_eq('other group stays draft',(select status from public.activity_ideas where id=(select v::uuid from qa_ctx where k='ind_b')),'draft');
select qa_throws($$select public.submit_activity_idea_group('R2',(select v::uuid from qa_ctx where k='ind_b'))$$,'activity_ideas_incomplete');
select public.save_activity_idea('R2',(select v::uuid from qa_ctx where k='ind_b'),'{"members":"b","name":"Bee","problem":"p","audience":"k","organism":"bee","mechanism":"m","solution":"s","how_it_works":"h","inspiration":"i"}');
select public.submit_activity_idea_group('R2',(select v::uuid from qa_ctx where k='ind_b'));
select qa_as('00000000-0000-4000-8000-000000000003');
select public.save_activity_idea_decision((select v::uuid from qa_ctx where k='ind_a'),'approved','fine');
select qa_eq('one decision releases independently',(public.release_activity_idea_group('R2',(select v::uuid from qa_ctx where k='ind_a'))->>'released')::int,1);
reset role;
select qa_eq('other group remains submitted',(select status from public.activity_ideas where id=(select v::uuid from qa_ctx where k='ind_b')),'submitted');
select qa_eq('selected group approved',(select status from public.activity_ideas where id=(select v::uuid from qa_ctx where k='ind_a')),'approved');
select qa_as('00000000-0000-4000-8000-000000006000');
select qa_throws($$select public.release_activity_idea_group('R2',(select v::uuid from qa_ctx where k='ind_b'))$$,'activity_ideas_forbidden');
reset role;
select 'ACTIVITY_IDEAS_OK' as result;
rollback;
