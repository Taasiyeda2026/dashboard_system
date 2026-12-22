-- A stale by_slot key cannot prove membership. Resolve the physical date
-- on the same locked row, only for a numbered day.
create or replace function activity_workflow.guard_double_report() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  clocks jsonb;
  physical_day date;
  ref text;
  activity_key bigint;
  clock jsonb;
begin
  if (new.activity_row_id is null and new.activity_id is null) or new.generation_kind is not null then return new; end if;
  select a.row_id,a.id,a.meeting_time_overrides->new.report_date::text->'by_slot',
    case when a.meeting_time_overrides->new.report_date::text ? 'by_slot'
      then (to_jsonb(a)->>('date_'||new.meeting_no))::date end
    into strict ref,activity_key,clocks,physical_day from public.activities a
    where a.row_id=new.activity_row_id or a.id=new.activity_id for share;
  if clocks is null then return new; end if;
  if (new.activity_row_id is not null and new.activity_row_id<>ref)
    or (new.activity_id is not null and new.activity_id<>activity_key)
    then raise exception 'invalid_meeting_slot'; end if;
  if public.av2_attendance_month_is_closed(new.emp_id,new.report_date)
    then raise exception 'attendance_month_locked' using errcode='55000'; end if;
  clock:=clocks->new.meeting_no::text;
  if physical_day is distinct from new.report_date or clock is null or new.emp_id is null or new.start_time is distinct from (clock->>'start_time')::time
    or new.end_time is distinct from (clock->>'end_time')::time then raise exception 'invalid_meeting_slot'; end if;
  perform pg_advisory_xact_lock(hashtext(ref),hashtext(new.emp_id::text||':'||new.meeting_no));
  if exists(select from public.attendance_records r where (r.activity_row_id=ref or r.activity_id=activity_key)
    and r.emp_id=new.emp_id and r.report_date=new.report_date and r.generation_kind is null
    and r.id is distinct from new.id and (r.meeting_no=new.meeting_no or
      (r.start_time<new.end_time and new.start_time<r.end_time)))
    then raise exception 'meeting_already_reported'; end if;
  return new;
exception when no_data_found then return new;
end $$;

-- Derive historical clocks from the locked original row only. Explicit
-- per-slot clocks and moves remain subject to the normal review rules.
create function activity_workflow.series_patch(a public.activities,patch jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  original jsonb;
  clocks jsonb;
  today date:=(statement_timestamp() at time zone 'Asia/Jerusalem')::date;
  d text;
begin
  if a.start_time is null or a.end_time is null or not (patch ?| array['start_time','end_time'])
    or ((not (patch ? 'start_time') or (patch->>'start_time')::time is not distinct from a.start_time)
    and (not (patch ? 'end_time') or (patch->>'end_time')::time is not distinct from a.end_time))
    then return patch; end if;
  original:=to_jsonb(a);
  clocks:=coalesce(patch->'meeting_time_overrides',a.meeting_time_overrides,'{}');
  for i in 1..35 loop
    d:=original->>('date_'||i);
    if d::date<today and (not (patch ? ('date_'||i)) or patch->>('date_'||i)=d)
       and not (clocks ? d) then
      clocks:=clocks||jsonb_build_object(d,jsonb_build_object(
        'start_time',case when extract(second from a.start_time)=0 then to_char(a.start_time,'HH24:MI') else a.start_time::text end,'end_time',case when extract(second from a.end_time)=0 then to_char(a.end_time,'HH24:MI') else a.end_time::text end));
    end if;
  end loop;
  if clocks is distinct from a.meeting_time_overrides then
    return patch||jsonb_build_object('meeting_time_overrides',clocks);
  end if;
  return patch;
end $$;
revoke all on function activity_workflow.series_patch(public.activities,jsonb) from public,anon,authenticated;

do $upgrade$
declare
  apply_fn text:=pg_get_functiondef('activity_workflow.apply_activity(public.edit_requests,text,text,text,text,jsonb,jsonb,boolean)'::regprocedure);
  guard text:=pg_get_functiondef('activity_workflow.guard_write()'::regprocedure);
  first_pos int:=strpos(apply_fn,$mark$if incoming.request_type='edit_activity' and patch ?| array['start_time','end_time']$mark$);
  last_pos int:=strpos(apply_fn,'perform activity_workflow.validate_reviewed_schedule(a,patch,p_schedule_ack,p_preview);');
  marker constant text:=$mark$if new.status='סגור' and old.status is distinct from new.status then$mark$;
begin
  if first_pos=0 or last_pos<=first_pos or strpos(guard,marker)=0 or
    strpos(guard,'forbidden_save_activity')=0 then raise exception 'unexpected_series_contract'; end if;
  execute left(apply_fn,first_pos-1)||$patch$if incoming.request_type='edit_activity' then
          patch:=activity_workflow.series_patch(a,patch);
        end if;
        $patch$||substr(apply_fn,last_pos);
  -- Direct admin edits have no request envelope. The role and year checks
  -- above still apply. Only derive inherited clocks; never authorize a supplied override.
  execute replace(guard,marker,$patch$
  if (new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time
     or row(new.date_1,new.date_2,new.date_3,new.date_4,new.date_5,
        new.date_6,new.date_7,new.date_8,new.date_9,new.date_10,
        new.date_11,new.date_12,new.date_13,new.date_14,new.date_15,
        new.date_16,new.date_17,new.date_18,new.date_19,new.date_20,
        new.date_21,new.date_22,new.date_23,new.date_24,new.date_25,
        new.date_26,new.date_27,new.date_28,new.date_29,new.date_30,
        new.date_31,new.date_32,new.date_33,new.date_34,new.date_35)
        is distinct from row(old.date_1,old.date_2,old.date_3,old.date_4,old.date_5,
        old.date_6,old.date_7,old.date_8,old.date_9,old.date_10,
        old.date_11,old.date_12,old.date_13,old.date_14,old.date_15,
        old.date_16,old.date_17,old.date_18,old.date_19,old.date_20,
        old.date_21,old.date_22,old.date_23,old.date_24,old.date_25,
        old.date_26,old.date_27,old.date_28,old.date_29,old.date_30,
        old.date_31,old.date_32,old.date_33,old.date_34,old.date_35))
     and new.meeting_time_overrides is not distinct from old.meeting_time_overrides
     and public.app_current_role()='admin' then
    declare delta jsonb; prior jsonb:=to_jsonb(old);
    begin
      select jsonb_object_agg(key,value) into delta from jsonb_each(to_jsonb(new))
        where (key in ('start_time','end_time','sessions','billing_cancelled_meetings') or key ~ '^date_[0-9]+$')
          and value is distinct from prior->key;
      -- A planned count on an undated course is not a meeting edit.
      if delta ? 'sessions' and not exists(select from jsonb_object_keys(delta) k where k ~ '^date_')
        and not exists(select from jsonb_each_text(prior) e where e.key ~ '^date_[0-9]+$' and e.value is not null)
      then delta:=delta-'sessions'; end if;
      delta:=activity_workflow.series_patch(old,delta);
      perform activity_workflow.check_numbered_review(old,delta,false);
      if delta ? 'meeting_time_overrides' then
        new.meeting_time_overrides:=delta->'meeting_time_overrides';
      end if;
    end;
  end if;
  $patch$||marker);
end $upgrade$;
