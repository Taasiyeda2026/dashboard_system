-- Adjust the inter-activity cancellation gap only. Keep the recorded clock times
-- and paid hours, same-location policy, deductibles, and finalized reports.
create function private.av2_inter_activity_cancellation_gap(
  p_prev public.attendance_records, p_next_start time
)
returns integer
language sql stable
set search_path = ''
as $$
  with source_times as (
    select distinct (s->>'start_time')::time starts, (s->>'end_time')::time ends, s
    from jsonb_array_elements(
      case when p_prev.activity_type = 'קורס'
             and jsonb_typeof(p_prev.course_dashboard_sources) = 'array'
        then p_prev.course_dashboard_sources else '[]'::jsonb end
    ) s
  ), ordered as (
    select *, max(ends) over (order by starts, ends, s
      rows between unbounded preceding and 1 preceding) as previous_end
    from source_times
    where ends > starts
  ), grouped as (
    select *, sum(case when previous_end is null or starts >= previous_end then 1 else 0 end)
      over (order by starts, ends, s) as session
    from ordered
  ), sessions as (
    select min(starts) starts,
      (attendance_private.course_work(jsonb_agg(s))->>'paid_minutes')::integer as paid
    from grouped group by session
  ), resolved as (
    select count(*) as sessions, sum(paid) as paid_minutes,
      max(p_prev.report_date + starts + make_interval(mins => paid)) as paid_end
    from sessions
  )
  select greatest(0, (extract(epoch from (p_prev.report_date + p_next_start - greatest(
    p_prev.report_date + p_prev.end_time,
    case
      -- A combined teaching row can contain multiple sessions separated by a gap.
      -- Reuse the course pay policy for each session instead of making one block.
      when abs(paid_minutes - p_prev.total_hours * 60) <= 0.3 then paid_end
      when sessions <= 1 and p_prev.end_time > p_prev.start_time
        then p_prev.report_date + p_prev.start_time
          + make_interval(mins => round(p_prev.total_hours * 60)::integer)
    end
  ))) / 60)::integer)
  from resolved;
$$;

revoke all on function private.av2_inter_activity_cancellation_gap(public.attendance_records,time)
from public, anon, authenticated;

-- Patch only the inter-activity calculation in the installed functions. Fail
-- rather than replacing an unrecognized function or changing its other behavior.
do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  v_def := pg_get_functiondef('public.av2_save_daily_travel(date,jsonb,boolean)'::regprocedure);
  v_old := 'greatest(0,(extract(epoch from (next_a.start_time-prev_a.end_time))/60)::integer)';
  v_new := 'private.av2_inter_activity_cancellation_gap(prev_a, next_a.start_time)';
  if strpos(v_def, v_old) = 0 then raise exception 'Unexpected daily travel save calculation'; end if;
  execute replace(v_def, v_old, v_new);

  v_def := pg_get_functiondef('public.av2_preview_daily_travel(date)'::regprocedure);
  v_old := 'greatest(0,(extract(epoch from (d.start_time-prior.end_time))/60)::integer)';
  v_new := 'private.av2_inter_activity_cancellation_gap((select a from public.attendance_records a where a.id = prior.id), d.start_time)';
  if strpos(v_def, v_old) = 0 then raise exception 'Unexpected daily travel preview calculation'; end if;
  execute replace(v_def, v_old, v_new);

  v_def := pg_get_functiondef('private.av2_daily_travel_effective_report(public.attendance_daily_travel_reports)'::regprocedure);
  v_old := $old$    v_minutes := coalesce(nullif(v_leg->>'minutes', '')::numeric, 0);$old$;
  v_new := $new$    v_minutes := coalesce(nullif(v_leg->>'minutes', '')::numeric, 0);
    -- Recalculate an unapproved saved leg without altering the stored report.
    if v_kind = 'between' and v_minutes > 0 then
      select least(v_minutes, private.av2_inter_activity_cancellation_gap(prev_a, next_a.start_time))
        into v_minutes
      from public.attendance_records prev_a
      join public.attendance_records next_a on next_a.id = (v_leg->>'toRecordId')::uuid
      where prev_a.id = (v_leg->>'fromRecordId')::uuid
        and prev_a.emp_id = p_row.emp_id and next_a.emp_id = p_row.emp_id
        and prev_a.report_date = p_row.travel_date and next_a.report_date = p_row.travel_date;
      v_minutes := coalesce(v_minutes, 0);
    end if;$new$;
  if strpos(v_def, v_old) = 0 then raise exception 'Unexpected pending daily travel calculation'; end if;
  execute replace(v_def, v_old, v_new);

  -- The live approval already uses the effective report. On installations
  -- whose approval still reads the saved total, wire only its minute value.
  v_def := pg_get_functiondef('public.av2_review_daily_travel(bigint,date,text,numeric,integer)'::regprocedure);
  if strpos(v_def, 'v_eff.cancellation_minutes') = 0 then
    v_old := 'when ''approve'' then v_row.cancellation_minutes when ''correct'' then p_minutes';
    v_new := 'when ''approve'' then (select e.cancellation_minutes from private.av2_daily_travel_effective_report(v_row) e) when ''correct'' then p_minutes';
    if strpos(v_def, v_old) = 0 then raise exception 'Unexpected daily travel approval calculation'; end if;
    v_def := replace(v_def, v_old, v_new);
    v_old := 'approved_cancellation_minutes = case p_decision when ''approve'' then cancellation_minutes when ''correct'' then p_minutes else null end';
    if strpos(v_def, v_old) = 0 then raise exception 'Unexpected daily travel approval assignment'; end if;
    execute replace(v_def, v_old, 'approved_cancellation_minutes = v_next_cancel');
  end if;
end;
$migration$;
