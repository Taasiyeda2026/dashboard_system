-- Both direct writes and approvals use this guard. Legacy single-day reports
-- count preceding non-cancelled dates, while double sessions use physical slots.
do $migration$
declare
  src text:=pg_get_functiondef('activity_workflow.check_numbered_review(public.activities,jsonb,boolean)'::regprocedure);
  prior text:=$old$and (r.meeting_no=i or r.report_date=old_d::date or
            (r.report_date=d::date and r.meeting_no is null))$old$;
begin
  if strpos(src,prior)=0 then raise exception 'unexpected_review_report_guard'; end if;
  execute replace(src,prior,$new$and (
            -- A date-only source remains protected. Only an unambiguous
            -- numbered sibling with matching original hours can be excluded.
            (r.report_date=old_d::date and not coalesce(
              r.meeting_no<>i and old_data->>('date_'||r.meeting_no)=old_d
              and r.start_time=(a.meeting_time_overrides->old_d->'by_slot'->r.meeting_no::text->>'start_time')::time
              and r.end_time=(a.meeting_time_overrides->old_d->'by_slot'->r.meeting_no::text->>'end_time')::time,false))
            or (r.report_date=d::date and r.meeting_no is null)
            or (r.meeting_no=i and not exists(
              -- Keep the slot fallback for undated or inconsistent reports.
              select from generate_series(1,35) s
              where old_data->>('date_'||s)=r.report_date::text
                and proposed->>('date_'||s)=r.report_date::text
                and not coalesce(a.meeting_time_overrides->r.report_date::text ? 'by_slot',false)
                and r.meeting_no=1+(
                  select count(*) from generate_series(1,35) p
                  where (old_data->>('date_'||p))::date<r.report_date
                    and not exists(select from public.course_meeting_cancellations c
                      where c.activity_id=a.row_id and c.meeting_date=(old_data->>('date_'||p))::date)
                )
            ))
          )$new$);
end $migration$;
