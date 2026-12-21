-- One date-scoped neighbour snapshot for both sides of a review.
-- Keep canonical effective-time, cancellation and history rules in one function.
do $migration$
declare
  effective text:=pg_get_functiondef('public.scheduling_effective_meetings(public.activities,bigint)'::regprocedure);
  checks_fn text:=pg_get_functiondef('scheduling_manual_private.checks(public.activities,bigint,jsonb,date)'::regprocedure);
  review text:=pg_get_functiondef('activity_workflow.validate_reviewed_schedule(public.activities,jsonb,jsonb)'::regprocedure);
  first_pos int:=strpos(checks_fn,'with candidates as materialized');
  last_pos int:=strpos(checks_fn,'into neighbours_by_date from daily;');
  neighbours text;
begin
  if first_pos=0 or last_pos<=first_pos or checks_fn not like '%neighbours_by_date jsonb;%'
    or effective not like '%jsonb_array_elements(public.scheduling_activity_official_meetings(p_activity)) proposed(value)%'
    or review not like '%checked:=scheduling_manual_private.checks(proposed,instructor,new_meetings,null);%'
    or review not like '%prior:=scheduling_manual_private.checks(a,instructor,old_meetings,null)%'
    or review not like '%prior jsonb;%' then raise exception 'review_schedule_definition_changed'; end if;

  effective:=replace(effective,'public.scheduling_effective_meetings(','scheduling_manual_private.effective_on_days(days date[], ');
  effective:=replace(effective,'jsonb_array_elements(public.scheduling_activity_official_meetings(p_activity)) proposed(value)',
    $slots$(select jsonb_build_object('date',slot) as value
      from unnest(array[p_activity.date_1,p_activity.date_2,p_activity.date_3,p_activity.date_4,p_activity.date_5,
        p_activity.date_6,p_activity.date_7,p_activity.date_8,p_activity.date_9,p_activity.date_10,
        p_activity.date_11,p_activity.date_12,p_activity.date_13,p_activity.date_14,p_activity.date_15,
        p_activity.date_16,p_activity.date_17,p_activity.date_18,p_activity.date_19,p_activity.date_20,
        p_activity.date_21,p_activity.date_22,p_activity.date_23,p_activity.date_24,p_activity.date_25,
        p_activity.date_26,p_activity.date_27,p_activity.date_28,p_activity.date_29,p_activity.date_30,
        p_activity.date_31,p_activity.date_32,p_activity.date_33,p_activity.date_34,p_activity.date_35]) slot
      where slot=any(days)) proposed$slots$);
  execute effective;

  neighbours:=substring(checks_fn from first_pos for last_pos-first_pos)||'from daily';
  neighbours:=replace(neighbours,'public.scheduling_effective_meetings(c.activity,p_emp_id)',
    'scheduling_manual_private.effective_on_days(days,c.activity,p_emp_id)');
  if neighbours not like '%effective_on_days%' then raise exception 'missing_date_filter'; end if;
  execute 'create function scheduling_manual_private.review_neighbours(a public.activities,p_emp_id bigint,days date[])
    returns jsonb language sql stable set search_path=public,pg_temp as '||quote_literal(neighbours);

  -- Both manual and review paths execute the same checks. Manual callers
  -- still build their own neighbours lazily, including draft meetings.
  checks_fn:=replace(checks_fn,'scheduling_manual_private.checks(','scheduling_manual_private.checks_with_snapshot(snapshot jsonb, ');
  checks_fn:=replace(checks_fn,'neighbours_by_date jsonb;','neighbours_by_date jsonb:=snapshot;');
  execute checks_fn;

  review:=replace(review,'prior jsonb;','prior jsonb; nearby jsonb;');
  review:=replace(review,'checked:=scheduling_manual_private.checks(proposed,instructor,new_meetings,null);',
    $body$nearby:=scheduling_manual_private.review_neighbours(proposed,instructor,array(
      select (value->>'date')::date from jsonb_array_elements(new_meetings)
      union select (value->>'date')::date from jsonb_array_elements(public.scheduling_activity_official_meetings(a))
      where not material_change));
    checked:=scheduling_manual_private.checks_with_snapshot(nearby,proposed,instructor,new_meetings,null);$body$);
  review:=replace(review,'prior:=scheduling_manual_private.checks(a,instructor,old_meetings,null)',
    'prior:=scheduling_manual_private.checks_with_snapshot(nearby,a,instructor,old_meetings,null)');
  review:=replace(review,'from jsonb_array_elements(public.scheduling_effective_meetings(b,instructor)) m',
    $lookup$from (select n->'meeting' as m from jsonb_array_elements(nearby->(w->>'date')) n
                  where n->>'row_id'=b.row_id) neighbour$lookup$);
  execute review;
end
$migration$;

revoke all on function scheduling_manual_private.effective_on_days(date[],public.activities,bigint),
  scheduling_manual_private.review_neighbours(public.activities,bigint,date[]),
  scheduling_manual_private.checks_with_snapshot(jsonb,public.activities,bigint,jsonb,date)
  from public,anon,authenticated;

create or replace function scheduling_manual_private.checks(a public.activities,p_emp_id bigint,p_meetings jsonb,p_effective_from date default null)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select scheduling_manual_private.checks_with_snapshot(null,a,p_emp_id,p_meetings,p_effective_from)
$$;
