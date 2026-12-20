-- Extend the disposable billing fixture. Stub external directory, calendar,
-- travel and identity inputs, leaving the scheduling checks and RPC intact.
create schema scheduling_manual_private;
create schema attendance_private;
alter table schools add authority_id bigint;
alter table activities add activity_season text default 'school_2027', add emp_id bigint,
  add emp_id_2 text, add draft_emp_id text, add activity_type text default 'course',
  add instruction_language text, add required_instructor_gender text, add start_time time, add end_date date;
create view activities_directory_view as select a.*, null::text program_name, authority authority_name,
  null::text school_link_status, school_id single_school_id, null::text single_semel_mosad,
  school single_school_name, '[]'::jsonb linked_schools_json from activities a;
create table attendance_records(report_date date,activity_row_id text,activity_id bigint,course_dashboard_sources jsonb);
create table activity_workflow.archives(activity_id bigint,restored_at timestamptz);
create table users(auth_user_id uuid,is_active boolean,user_id text,full_name text,name text);
create table edit_requests(request_id text primary key, request_type text, status text, source_row_id text,
  requested_by_user_id text, requested_values text, original_values text, requested_payload jsonb,
  group_ref jsonb, proposal_conversion_item uuid, reviewed_at text, reviewed_by text,
  reviewer_user_id text, review_note text, conflict_values jsonb);
create table activity_meetings(source_row_id text, meeting_no text, notes text,unique(source_row_id,meeting_no));
create table course_meeting_instructor_history(activity_id text,meeting_date date,emp_id text,previous_emp_id text,assignment_kind text);
create table contacts_instructors(emp_id bigint,active boolean,address text);
create table instructor_scheduling_profiles(emp_id bigint,instruction_languages text[],gender text,
  course_restriction_mode text,course_ids text[],blocked_authorities text[],friday_allowed boolean);
create table instructor_availability_exceptions(emp_id bigint,exception_date date,available boolean,start_time time,end_time time);
create table instructor_availability_rules(emp_id bigint,weekday int,available boolean,start_time time,end_time time);
create table school_calendar(is_active boolean,blocks_scheduling boolean,start_date date,end_date date,
  calendar_sector text,school_day_end_time time,enforce_end_time boolean);
create function activity_allowed(text) returns boolean language sql as $$select public.app_has_permission($1)$$;
create function activity_workflow.is_designated_reviewer() returns boolean language sql as $$select public.app_current_role()='admin'$$;
create function scheduling_manual_private.resolve_instructor(bigint) returns contacts_instructors language sql as $$select $1,true,null::text$$;
create function scheduling_authority_name_is_blocked(text[],text) returns boolean language sql as $$select false$$;
create function school_calendar_sector_for_school_id(bigint) returns text language sql as $$select 'general'$$;
create function school_calendar_activity_exception_exists(text,date) returns boolean language sql as $$select false$$;
create function school_calendar_event_applies(text,text) returns boolean language sql as $$select true$$;
create function scheduling_activity_is_full_day_tour(activities) returns boolean language sql as $$select $1.activity_type='tour'$$;
create function scheduling_school_location(bigint,text,bigint,text) returns text language sql as $$select $2$$;
create function scheduling_cached_travel_distance_km(text,text) returns numeric language sql as $$select null::numeric$$;
create function scheduling_effective_end_time(text,date,time) returns time language sql as $$select $3$$;
select set_config('test.uid','44444444-4444-4444-8444-444444444444',false),set_config('test.role','authenticated',false);
insert into users values(auth.uid(),true,'reviewer','test','test');
insert into activities(id,row_id,emp_id,status,start_time,end_time,sessions,end_date,
  date_1,date_2,date_3,date_4,date_5,date_6,date_7,date_8,date_9,date_10,date_11,date_12,date_13,date_14)
values (101,'edited',55,'פתוח','10:10','11:50','14','2027-01-27',
  '2026-10-21','2026-10-28','2026-11-04','2026-11-11','2026-11-18','2026-11-25','2026-12-02',
  '2026-12-16','2026-12-23','2026-12-30','2027-01-06','2027-01-13','2027-01-20','2027-01-27');
insert into activities(id,row_id,emp_id,status,start_time,end_time,activity_name,school,date_1,date_2,date_3,date_4,date_5)
values (102,'other',55,'פתוח','10:05','11:45','AI','school','2026-12-30','2027-01-06','2027-01-13','2027-01-20','2027-01-27');
insert into edit_requests values('request','edit_activity','pending','edited','1500',
  '{"date_15":"2027-02-03","end_date":"2027-02-03","sessions":"15","meeting_note_6":"cancelled","billing_cancelled_meetings":{"7":"2026-12-02"}}',
  '{"date_15":null,"end_date":"2027-01-27","sessions":"14","meeting_note_6":null,"billing_cancelled_meetings":{}}');
