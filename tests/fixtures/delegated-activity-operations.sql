-- Run through activity-role-requests.sql with -v delegated_test=1 in a disposable database.
create schema scheduling_manual_private;
create function scheduling_manual_private.prepare(p_activity_id text,p_emp_id bigint,p_meetings jsonb,
  p_start_time time,p_end_time time,p_action text,p_effective_from date,p_expected_updated_at timestamptz)
returns jsonb language plpgsql security definer as $$
declare result jsonb; a public.activities; secondary jsonb;
begin
  result:='{"blockers":[],"warnings":[{"code":"scheduling_conflict_detected"},{"code":"manual_home_distance"}]}';
  if false then
    result:=jsonb_build_object('warnings',(result->'warnings')||(secondary->'warnings'));
  end if;
  return result||jsonb_build_object('fixture',true);
end $$;
create function scheduling_manual_private.checks(public.activities,bigint,jsonb,date)
returns jsonb language plpgsql as $$
declare blockers text[] := '{}'; warnings jsonb:='[]'; km numeric:=0;
begin
  if km>30 then warnings:=warnings||'[]'::jsonb; end if;
  return jsonb_build_object('blockers',blockers,'warnings',warnings);
end $$;
create function scheduling_manual_private.assert_operator() returns void language sql as $$select null::void$$;
create function public.activity_coordination_is_admin() returns boolean language sql as $$select false$$;
create function public.course_assignment_manager_approval_requests()
returns setof public.edit_requests language sql security definer as $$
  select er.* from public.edit_requests er where er.request_type='course_assignment_exception'
$$;
create function public.course_meeting_substitute_requests()
returns setof public.edit_requests language sql security definer as $$
  select er.* from public.edit_requests er where er.request_type='course_meeting_substitution'
$$;
create function public.review_course_assignment_manager_approval(p_request_id text,p_status text)
returns public.edit_requests language plpgsql security definer as $$
declare request_row public.edit_requests; next_status text:=p_status;
begin
  select * into request_row from public.edit_requests where request_id=p_request_id for update;
  if not found then raise exception 'edit_request_not_found'; end if;
  return request_row;
end $$;
create function public.commit_scheduling_manual_assignment(p_activity_id text,p_emp_id bigint,p_meetings jsonb,p_start_time time,p_end_time time,
  p_action text,p_effective_from date,p_expected_updated_at timestamptz,p_preview_hash text,p_acknowledge_warnings boolean,p_reason text)
returns public.activities language plpgsql security definer as $$
declare a public.activities; preview jsonb;
begin
  if p_preview_hash is null or md5(preview::text) is distinct from p_preview_hash then raise exception 'fixture'; end if;
  return a;
end $$;
create function public.cancel_course_assignment_draft(p_id text)
returns void language plpgsql security definer as $$
begin
 update public.activities set draft_emp_id=null where row_id=p_id;
end $$;
\ir ../../supabase/migrations/20261218121000_delegated_activity_operations.sql
insert into users(user_id,role,permissions) values
 ('1500','activities_manager','{}'),('5000','activities_manager','{}'),
 ('6000','operation_manager','{"can_add_activity":"yes","can_edit_direct":"yes","can_review_requests":"yes","view_operations_management":"yes"}'),
 ('8000','admin','{}'),('8010','admin','{}');
insert into activities(row_id,activity_season,status,activity_name,school,notes)
values ('DELEGATED','school_2027','פתוח','Fixture','Test school','official');
create function qa_actor(actor text) returns void language sql as $$
  select set_config('qa.uid',(select auth_user_id::text from users where user_id=actor),true)
$$;
create function qa_preview() returns jsonb language sql security definer as $$
  select scheduling_manual_private.prepare('DELEGATED',100,'[]',null,null,'confirm',null,null)
$$;
create function qa_assert(p boolean) returns void language plpgsql as $$begin if p is distinct from true then raise exception 'failed QA assertion'; end if; end$$;
\if :{?lifecycle_test}
drop trigger trg_hard_delete_activity_after_deleted_status on public.activities;
\ir ../../supabase/migrations/20261218125946_separate_activity_closure_and_deletion.sql
select set_config('qa.lifecycle','true',true);
\endif
\ir client-institution-links.sql
set local role authenticated;
do $$
declare actor text; rid text; result jsonb; new_row text;
begin
  foreach actor in array array['1500','5000','6000'] loop
    perform qa_actor(actor);
    perform qa_assert(public.activity_allowed('can_request_edit'));
    perform qa_assert(public.activity_allowed('can_request_create_activity'));
    perform qa_assert(public.activity_allowed('can_request_delete_activity'));
    perform qa_assert(not public.activity_allowed('can_edit_direct'));
    perform qa_assert(not public.app_has_permission('can_review_requests'));
    perform qa_assert(public.app_has_permission('view_operations_scheduling'));
    perform qa_assert(public.activity_coordination_is_admin());
    perform qa_assert(qa_preview()->'blockers'='["scheduling_conflict_detected"]'::jsonb);
    update activities set status='סגור' where row_id='DELEGATED';
    perform qa_assert(not found);
    perform cancel_course_assignment_draft('DELEGATED');
    select public.submit_activity_request('edit_activity','DELEGATED','{"status":"סגור"}') into result;
    rid:=result->>'request_id';
    perform qa_assert((select status='פתוח' from activities where row_id='DELEGATED'));
    perform qa_actor('6000');
    begin
      perform public.review_activity_request(rid,'approved');
      raise exception 'operator reviewed restricted request';
    exception when insufficient_privilege then null; end;
    perform qa_actor('8010');
    begin
      perform public.review_activity_request(rid,'approved');
      raise exception 'wrong admin reviewed restricted request';
    exception when insufficient_privilege then null; end;
    perform qa_actor('8000');
    perform qa_assert(qa_preview()->'blockers'='[]'::jsonb);
    perform public.review_activity_request(rid,'approved');
    perform qa_assert((select status='סגור' from activities where row_id='DELEGATED'));
    perform qa_actor(actor);
    result:=public.submit_activity_request('edit_activity','DELEGATED','{"status":"פתוח"}');
    perform qa_assert((select status='סגור' from activities where row_id='DELEGATED'));
    perform qa_actor('8000');
    perform public.review_activity_request(result->>'request_id','approved');
    perform qa_assert((select status='פתוח' from activities where row_id='DELEGATED'));

    perform qa_actor(actor);
    result:=public.submit_activity_request('edit_activity','DELEGATED','{"notes":"change requested","date_1":"2027-04-11"}');
    perform qa_assert((select notes='official' and date_1 is null from activities where row_id='DELEGATED'));
    perform qa_actor('8000');
    perform public.review_activity_request(result->>'request_id','rejected');
    perform qa_assert((select notes='official' and date_1 is null from activities where row_id='DELEGATED'));

    perform qa_actor(actor);
    result:=public.submit_activity_request('create_activity',null,
      jsonb_build_object('activity_name','New '||actor,'activity_season','school_2027',
        'instruction_language','he','status','פתוח','school','אייל','authority','עכו',
        'authority_id',341,'school_id',(select id from schools where semel_mosad=220038)));
    perform qa_assert(not exists(select from activities where activity_name='New '||actor));
    perform qa_actor('8000');
    new_row:=public.review_activity_request(result->>'request_id','approved')->>'row_id';
    perform qa_assert(exists(select from activities a
      join activity_schools l on l.activity_id=a.id and l.school_id=a.school_id
      join schools s on s.id=a.school_id and s.authority_id=a.authority_id
      join contacts_schools c on c.school_id=s.id and c.semel_mosad=s.semel_mosad
      where a.row_id=new_row and a.activity_name='New '||actor and s.semel_mosad=220038
        and a.school='אייל' and a.authority_id=341));

    perform qa_actor(actor);
    result:=public.submit_activity_request('edit_activity',new_row,'{"notes":"approved edit","date_1":"2027-04-11"}');
    perform qa_assert((select date_1 is null from activities where row_id=new_row));
    perform qa_actor('8000');
    perform public.review_activity_request(result->>'request_id','approved');
    perform qa_assert((select date_1='2027-04-11' and notes='approved edit' from activities where row_id=new_row));

    perform qa_actor(actor);
    result:=public.submit_activity_request('delete_activity',new_row,p_note=>'isolated test reason');
    perform qa_assert((select status='פתוח' from activities where row_id=new_row));
    perform qa_actor('8010');
    begin
      perform public.archive_activity(new_row,'isolated test reason',result->>'request_id');
      raise exception 'wrong admin archived restricted request';
    exception when insufficient_privilege then null; end;
    perform qa_actor('8000');
    perform public.review_activity_request(result->>'request_id','approved');
    if current_setting('qa.lifecycle',true)='true' then
      perform qa_assert(not exists(select from activities where row_id=new_row));
    else
      perform qa_assert((select status='סגור' from activities where row_id=new_row));
    end if;
  end loop;
  perform qa_actor('6000');
  perform qa_assert(public.app_has_permission('view_operations_management'));
end $$;
\if :{?lifecycle_test}
reset role;
do $$begin
  assert (select count(*)=3 from activity_workflow.archives
    where row_id='DELEGATED' and event_type='close' and restored_at is not null);
  assert (select count(*)=3 from activities where activity_name like 'New %' and status='נמחק');
end$$;
\endif
rollback;
