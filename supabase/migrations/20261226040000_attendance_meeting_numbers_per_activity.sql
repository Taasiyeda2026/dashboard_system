-- Linked course meetings are listed per activity and meeting number, so two
-- activities that both hold meeting 9 on the same day read "9, 9".
-- A stored meeting number that only repeats one of the linked meetings does not
-- hide the others. Read projection only: stored attendance, approvals and
-- payroll hours are unchanged.
do $migration$
declare
  definition text := pg_get_functiondef('public.get_payroll_attendance_records(bigint[],date,date)'::regprocedure);
  anchor text := $anchor$    coalesce(ar.meeting_no::text, (
      select string_agg(number_text, ', ' order by number_text::numeric)
      from (
        select distinct item->>'meeting_no' as number_text
        from jsonb_array_elements(coalesce(ar.course_dashboard_sources, '[]'::jsonb)) item
        where jsonb_typeof(item->'meeting_no') = 'number'
      ) linked_meetings
    ), ''),$anchor$;
  replacement text := $replacement$    coalesce(
      case
        when ar.meeting_no is null
          or (jsonb_array_length(coalesce(ar.course_dashboard_sources, '[]'::jsonb)) > 1
            and ar.course_dashboard_sources @> jsonb_build_array(jsonb_build_object('meeting_no', ar.meeting_no)))
        then (
          select string_agg(number_text, ', ' order by number_text::numeric, start_text)
          from (
            select item->>'meeting_no' as number_text, min(item->>'start_time') as start_text
            from jsonb_array_elements(coalesce(ar.course_dashboard_sources, '[]'::jsonb)) item
            where jsonb_typeof(item->'meeting_no') = 'number'
            group by coalesce(item->>'id', item->>'row_id'), item->>'meeting_no'
          ) linked_meetings
        )
      end,
      ar.meeting_no::text,
      ''
    ),$replacement$;
begin
  if strpos(definition, anchor) = 0 then
    raise exception 'payroll_attendance_meeting_numbers_definition_changed';
  end if;
  execute replace(definition, anchor, replacement);
end
$migration$;
