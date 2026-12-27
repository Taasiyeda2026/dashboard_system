-- #3081. Active substitutions are not attendance history. Keep every actual
-- reporting, billing, cancellation and closed-month guard.
-- These internal functions inherit the caller's role. Existing RPC/trigger
-- authorization is unchanged; do not expose a new public endpoint.
create function activity_workflow.assert_future_substitute_schedule(
  a public.activities, holder bigint, days date[], preview boolean
) returns void language plpgsql set search_path='' as $function$
declare meetings jsonb; checked jsonb; warnings jsonb;
begin
  if holder is null or coalesce(cardinality(days),0)=0 then
    raise exception 'future_substitute_assignment_missing';
  end if;
  if not preview then perform public.scheduling_lock_instructor_for_write(holder); end if;
  meetings:=scheduling_manual_private.effective_on_days(days,a,holder);
  if jsonb_array_length(meetings) is distinct from cardinality(days) then
    raise exception 'future_substitute_date_change_requires_reconciliation';
  end if;
  checked:=scheduling_manual_private.checks_with_snapshot(
    scheduling_manual_private.review_neighbours(a,holder,days),a,holder,meetings,null);
  if coalesce(jsonb_array_length(checked->'blockers'),0)>0 then
    raise exception '%',checked->'blockers'->>0 using detail=checked::text;
  end if;
  warnings:=scheduling_manual_private.delegated_blockers(checked);
  if warnings<>'[]'::jsonb then
    raise exception '%',warnings->>0 using detail=checked::text;
  end if;
  -- Unlike the existing acknowledged-review path, a direct write must not
  -- implicitly approve an unknown/manager-only transition or missing availability.
  if checked->>'transitionApprovalRequired'='true' or exists(
    select from jsonb_array_elements(checked->'warnings') w
    where w->>'code' in ('manual_transition_unknown','manual_transition_distance',
      'manual_home_route_unknown','manual_home_distance','scheduling_availability_missing',
      'scheduling_instructor_profile_incomplete','scheduling_school_sector_missing','manual_short_school_day')
  ) then raise exception 'future_substitute_schedule_requires_review' using detail=checked::text; end if;
end $function$;
revoke all on function activity_workflow.assert_future_substitute_schedule(public.activities,bigint,date[],boolean) from public,anon,authenticated;

create function activity_workflow.assert_future_substitute_release(
  a public.activities, d date, substitute text
) returns void language plpgsql set search_path='' as $function$
declare holder bigint; month_day date:=date_trunc('month',d::timestamp)::date;
begin
  if a.emp_id is null or substitute is null or substitute !~ '^[0-9]+$' then
    raise exception 'future_substitute_assignment_missing';
  end if;
  for holder in select distinct v from unnest(array[a.emp_id,substitute::bigint]) v order by 1 loop
    if not pg_try_advisory_xact_lock(hashtextextended('av2-month|'||holder||'|'||to_char(month_day,'YYYY-MM'),0))
      then raise exception 'attendance_record_changed' using errcode='55P03'; end if;
    if public.av2_attendance_month_is_closed(holder,month_day)
      then raise exception 'attendance_month_locked' using errcode='55000'; end if;
  end loop;
  if exists(select from public.attendance_records r where r.report_date=d and
      (r.activity_id=a.id or r.activity_row_id=a.row_id or
       r.course_dashboard_sources @> jsonb_build_array(jsonb_build_object('row_id',a.row_id))))
    or exists(select from public.activity_completion_approval_uploads u where u.status='approved'
      and u.activity_date=d and a.row_id=any(string_to_array(u.activity_row_id,',')))
    or exists(select from public.course_meeting_cancellations c where c.activity_id=a.row_id and c.meeting_date=d)
    or exists(select from jsonb_each_text(coalesce(a.billing_cancelled_meetings,'{}'::jsonb)) e where e.value=d::text)
    or exists(select from public.finance_transaction_account_lines l
      join public.finance_transaction_accounts f on f.id=l.account_id
      where l.activity_row_id=a.row_id and f.document_status in ('generating','issued','mail_draft_ready','sent')
        and l.billing_coverage is distinct from 'full_funding'
        and (not exists(select from public.finance_transaction_account_meetings m where m.account_line_id=l.id)
          or exists(select from public.finance_transaction_account_meetings m
            where m.account_line_id=l.id and (to_jsonb(a)->>('date_'||m.meeting_slot))::date=d)))
    then raise exception 'meeting_already_reported'; end if;
end $function$;
revoke all on function activity_workflow.assert_future_substitute_release(public.activities,date,text) from public,anon,authenticated;

do $numbered_substitute$
declare src text:=pg_get_functiondef('activity_workflow.check_numbered_review(public.activities,jsonb,boolean)'::regprocedure);
  old_0 text:=$old0$or exists(select from public.course_meeting_instructor_history h where h.activity_id=a.row_id
          and h.meeting_date in (old_d::date,d::date))$old0$;
  new_0 text:=$new0$or exists(select from public.course_meeting_instructor_history h where h.activity_id=a.row_id
          and h.meeting_date in (old_d::date,d::date)
          and not coalesce((d=old_d and h.meeting_date=old_d::date
            and h.meeting_date>(statement_timestamp() at time zone 'Asia/Jerusalem')::date
            and h.assignment_kind='single_meeting_substitution'
            and h.availability_approval_id is null
            and h.emp_id ~ '^[0-9]+$'
            and (select count(*) from generate_series(1,35) s where old_data->>('date_'||s)=old_d)=1
            and (select count(*) from generate_series(1,35) s where proposed->>('date_'||s)=d)=1),false))$new0$;
  old_1 text:=$old1$if d is not null then touched:=array_append(touched,d::date); end if;$old1$;
  new_1 text:=$new1$-- A replacement is keyed by date, not by numbered slot. Require explicit
      -- reconciliation rather than moving it silently or treating it as a report.
      if d is distinct from old_d and exists(
        select from public.course_meeting_instructor_history h where h.activity_id=a.row_id
          and h.meeting_date in (old_d::date,d::date)
          and h.meeting_date>(statement_timestamp() at time zone 'Asia/Jerusalem')::date
          and h.assignment_kind='single_meeting_substitution'
          and h.availability_approval_id is null) then
        raise exception 'future_substitute_date_change_requires_reconciliation';
      end if;
      if d is not null then touched:=array_append(touched,d::date); end if;$new1$;
  old_2 text:=$old2$from unnest(array[a.emp_id,nullif(a.emp_id_2,'')::bigint]) emp
    cross join unnest(touched) day where emp is not null order by 1,2$old2$;
  new_2 text:=$new2$from (
      select emp,day from unnest(array[a.emp_id,nullif(a.emp_id_2,'')::bigint]) emp
        cross join unnest(touched) day
      union
      select h.emp_id::bigint,h.meeting_date
        from public.course_meeting_instructor_history h where h.activity_id=a.row_id
          and h.meeting_date=any(touched) and h.assignment_kind='single_meeting_substitution'
          and h.emp_id ~ '^[0-9]+$'
    ) owners(emp,day) where emp is not null order by 1,2$new2$;
  old_3 text:=$old3$  return touched;
end$old3$;
  new_3 text:=$new3$  -- Both direct admin writes and reviewed edits call this function. Validate
  -- the *actual* substitute, not just the course's permanent instructor.
  for owner_id in select distinct h.emp_id::bigint
    from public.course_meeting_instructor_history h
    where h.activity_id=a.row_id and h.meeting_date=any(touched)
      and h.meeting_date>(statement_timestamp() at time zone 'Asia/Jerusalem')::date
      and h.assignment_kind='single_meeting_substitution' and h.availability_approval_id is null
      and h.emp_id ~ '^[0-9]+$' order by 1
  loop
    perform activity_workflow.assert_future_substitute_schedule(
      jsonb_populate_record(a,patch),owner_id,
      array(select h.meeting_date from public.course_meeting_instructor_history h
        where h.activity_id=a.row_id and h.emp_id=owner_id::text
          and h.meeting_date=any(touched)
          and h.meeting_date>(statement_timestamp() at time zone 'Asia/Jerusalem')::date
          and h.assignment_kind='single_meeting_substitution' and h.availability_approval_id is null
        order by h.meeting_date),preview);
  end loop;
  return touched;
end$new3$;
begin
  if (length(src)-length(replace(src,old_0,'')))<>length(old_0) then raise exception 'numbered_substitute_precondition_0'; end if;
  src:=replace(src,old_0,new_0);
  if (length(src)-length(replace(src,old_1,'')))<>length(old_1) then raise exception 'numbered_substitute_precondition_1'; end if;
  src:=replace(src,old_1,new_1);
  if (length(src)-length(replace(src,old_2,'')))<>length(old_2) then raise exception 'numbered_substitute_precondition_2'; end if;
  src:=replace(src,old_2,new_2);
  if (length(src)-length(replace(src,old_3,'')))<>length(old_3) then raise exception 'numbered_substitute_precondition_3'; end if;
  src:=replace(src,old_3,new_3);
  execute src;
end $numbered_substitute$;

do $clear_substitute$
declare src text:=pg_get_functiondef('public.clear_course_meeting_substitute(text,date)'::regprocedure);
  old_0 text:=$old0$or (
      nullif(btrim(coalesce(v_existing.previous_emp_id, '')), '') is not null
      and v_existing.previous_emp_id is distinct from v_activity.emp_id::text
    );$old0$;
  new_0 text:=$new0$or (
      p_meeting_date <= (statement_timestamp() at time zone 'Asia/Jerusalem')::date
      and nullif(btrim(coalesce(v_existing.previous_emp_id, '')), '') is not null
      and v_existing.previous_emp_id is distinct from v_activity.emp_id::text
    );$new0$;
  old_1 text:=$old1$    delete from public.course_meeting_instructor_history
    where id = v_existing.id;$old1$;
  new_1 text:=$new1$    if p_meeting_date > (statement_timestamp() at time zone 'Asia/Jerusalem')::date then
      perform activity_workflow.assert_future_substitute_release(v_activity,p_meeting_date,v_existing.emp_id);
    end if;
    delete from public.course_meeting_instructor_history
    where id = v_existing.id;
    if p_meeting_date > (statement_timestamp() at time zone 'Asia/Jerusalem')::date then
      -- Check after removal: the scheduling checker deliberately skips dates
      -- owned by a different instructor while the override still exists.
      perform activity_workflow.assert_future_substitute_schedule(
        v_activity,v_activity.emp_id,array[p_meeting_date],false);
    end if;$new1$;
begin
  if (length(src)-length(replace(src,old_0,'')))<>length(old_0) then raise exception 'clear_substitute_precondition_0'; end if;
  src:=replace(src,old_0,new_0);
  if (length(src)-length(replace(src,old_1,'')))<>length(old_1) then raise exception 'clear_substitute_precondition_1'; end if;
  src:=replace(src,old_1,new_1);
  execute src;
end $clear_substitute$;
