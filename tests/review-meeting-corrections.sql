-- Run on a disposable database after the review_meeting_corrections migration.
-- Use a local clock within the school_2027 season, before the last six weeks.
begin;
do $test$
declare
  a public.activities;
  first_day date:=greatest(current_date+1,date '2026-09-01');
  last_day date:=first_day+7;
  snapshot jsonb;
  draft jsonb;
  wanted jsonb;
  patch jsonb;
  meetings jsonb;
begin
  a.row_id:='test-clock';
  a.start_time:='08:00'; a.end_time:='10:00';
  a.date_11:=first_day; a.date_12:=last_day; a.end_date:=last_day;
  a.meeting_time_overrides:='{}';
  select jsonb_object_agg(key,value) into snapshot from jsonb_each(to_jsonb(a))
    where key in ('start_time','end_time','start_date','end_date','meeting_time_overrides')
      or key ~ '^date_([1-9]|[12][0-9]|3[0-5])$';
  wanted:=jsonb_build_object('date_12',last_day+7,'end_date',last_day+7);
  draft:=jsonb_build_object('snapshot',snapshot,'fields','{}'::jsonb,
    'times','{"date_12":{"start_time":"11:30","end_time":"13:30"}}'::jsonb);
  patch:=activity_workflow.correct_schedule(a,wanted,draft);
  meetings:=public.scheduling_effective_meetings(jsonb_populate_record(a,wanted||patch),-1);
  if jsonb_array_length(meetings)<>2 or (meetings->0->>'start_time')::time is distinct from time '08:00'
    or (meetings->1->>'start_time')::time is distinct from time '11:30'
    or (meetings->1->>'end_time')::time is distinct from time '13:30'
    then raise exception 'unexpected effective times %',meetings; end if;
  begin
    perform activity_workflow.correct_schedule(a,wanted,jsonb_set(draft,'{fields}','{"emp_id":42}'));
    raise exception 'accepted instructor override';
  exception when raise_exception then if sqlerrm<>'invalid_schedule_field' then raise; end if; end;
  begin
    perform activity_workflow.correct_schedule(a,wanted,jsonb_set(draft,'{times,date_12,end_time}','"11:00"'));
    raise exception 'accepted inverted range';
  exception when raise_exception then if sqlerrm<>'invalid_meeting_hours' then raise; end if; end;
  begin
    perform activity_workflow.correct_schedule(a,wanted,draft-'snapshot');
    raise exception 'accepted stale correction';
  exception when raise_exception then if sqlerrm<>'activity_edit_preview_changed' then raise; end if; end;
  if has_function_privilege('authenticated','activity_workflow.review_impl(text,text,text,text,jsonb,jsonb,boolean)','execute')
    or has_function_privilege('anon','public.review_corrected_activity_request(text,jsonb,boolean,jsonb)','execute')
    or has_table_privilege('authenticated','activity_workflow.review_corrections','insert')
    then raise exception 'unexpected grants'; end if;
end $test$;
rollback;
