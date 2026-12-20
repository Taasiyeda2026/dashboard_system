-- Preserve installed approval/permission checks and fail closed on definition drift.
do $migration$
declare
  fn text := pg_get_functiondef('scheduling_manual_private.checks(public.activities,bigint,jsonb,date)'::regprocedure);
  prior constant text := $prior$    for other in
      select b.*,b as activity,e.value meeting,h.emp_id history_emp
      from public.activities b
      cross join lateral jsonb_array_elements(public.scheduling_effective_meetings(b,p_emp_id)) e(value)
      left join public.course_meeting_instructor_history h on h.activity_id=b.row_id and h.meeting_date=d
      where b.row_id<>a.row_id and b.activity_season='school_2027'
        and lower(btrim(coalesce(b.status::text,''))) not in
          ('סגור','נמחק','בוטל','מבוטל','closed','deleted','cancelled','canceled','inactive','לא פעיל')
        and e.value->>'date'=d::text and (
          nullif(b.emp_id_2,'')=p_emp_id::text or b.draft_emp_id=p_emp_id::text
          or coalesce(h.emp_id,b.emp_id::text)=p_emp_id::text)
      order by (e.value->>'start_time')::time,b.row_id
$prior$;
  replacement constant text := $replacement$    -- Build once per instructor and snapshot. History may assign an otherwise
    -- unrelated instructor, or override the primary on a particular date.
    if neighbours_by_date is null then
      with candidates as materialized (
        select b as activity
        from public.activities b
        where b.row_id<>a.row_id and b.activity_season='school_2027'
          and lower(btrim(coalesce(b.status::text,''))) not in
            ('סגור','נמחק','בוטל','מבוטל','closed','deleted','cancelled','canceled','inactive','לא פעיל')
          and (b.emp_id=p_emp_id or nullif(b.emp_id_2,'')=p_emp_id::text
            or b.draft_emp_id=p_emp_id::text or b.row_id in (
              select h.activity_id from public.course_meeting_instructor_history h
              where h.emp_id=p_emp_id::text))
      ), expanded as materialized (
        select (c.activity).row_id, (c.activity).school, (c.activity).school_id,
          (c.activity).authority, (c.activity).authority_id,
          (c.activity).emp_id, (c.activity).emp_id_2, (c.activity).draft_emp_id,
          public.scheduling_activity_is_full_day_tour(c.activity) as full_day,
          e.value as meeting
        from candidates c
        cross join lateral jsonb_array_elements(
          public.scheduling_effective_meetings(c.activity,p_emp_id)) e(value)
      ), daily as (
        select x.meeting->>'date' as day_key, jsonb_agg(to_jsonb(x)
          order by (x.meeting->>'start_time')::time,x.row_id) as items
        from expanded x
        left join public.course_meeting_instructor_history h
          on h.activity_id=x.row_id and h.meeting_date=(x.meeting->>'date')::date
        where nullif(x.emp_id_2,'')=p_emp_id::text or x.draft_emp_id=p_emp_id::text
          or coalesce(h.emp_id,x.emp_id::text)=p_emp_id::text
        group by x.meeting->>'date'
      )
      select coalesce(jsonb_object_agg(day_key,items),'{}'::jsonb)
        into neighbours_by_date from daily;
    end if;
    for other in
      select * from jsonb_to_recordset(neighbours_by_date->d::text)
        as r(row_id text,school text,school_id text,authority text,authority_id text,
             full_day boolean,meeting jsonb)
$replacement$;
begin
  if strpos(fn,prior)=0 or strpos(fn,'m jsonb; other record;')=0
    or strpos(fn,'public.scheduling_activity_is_full_day_tour(other.activity)')=0 then
    raise exception 'Unexpected manual scheduling neighbour query';
  end if;
  fn := replace(fn,'m jsonb; other record;', 'neighbours_by_date jsonb; m jsonb; other record;');
  fn := replace(fn,prior,replacement);
  execute replace(fn,'public.scheduling_activity_is_full_day_tour(other.activity)','other.full_day');
end
$migration$;
