-- Reuse feedback reads within each statement. No persistent cache or delivery writes.
CREATE OR REPLACE FUNCTION public.feedback_staff_auto_candidates(p_now timestamp with time zone DEFAULT now())
 RETURNS TABLE(group_key text, cohort text, representative_row_id text, member_row_ids text[], program_key text, school text, contact_name text, contact_id bigint, contact_email text, stage text, eligibility_at timestamp with time zone, status text, scheduled_count integer, total_meetings integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
with base as (
 select
   a.row_id,
   a.start_date,
   a.end_date,
   a.school,
   a.sessions,
   array[
     a.date_1, a.date_2, a.date_3, a.date_4, a.date_5, a.date_6, a.date_7,
     a.date_8, a.date_9, a.date_10, a.date_11, a.date_12, a.date_13, a.date_14,
     a.date_15, a.date_16, a.date_17, a.date_18, a.date_19, a.date_20, a.date_21,
     a.date_22, a.date_23, a.date_24, a.date_25, a.date_26, a.date_27, a.date_28,
     a.date_29, a.date_30, a.date_31, a.date_32, a.date_33, a.date_34, a.date_35
   ] as meeting_dates,
   a.end_time,
   a.school_contact_id,
   coalesce(cs.contact_name,a.contact_name,'') as contact_name,
   nullif(btrim(cs.email),'') as contact_email,
   r.program_key,
   coalesce(r.excluded,false) as excluded,
   case when a.start_date >= date '2027-01-01' then 'second' else 'first' end as cohort,
   (
     select count(distinct c.stage)::int
     from public.feedback_campaigns c
     where c.activity_row_id = a.row_id
       and c.audience = 'educational_staff'
       and c.stage in ('pre','mid','final')
   ) as staff_coverage,
   exists(select 1 from public.feedback_campaigns c where c.activity_row_id=a.row_id) as has_campaign
 from public.activities a
 left join public.contacts_schools cs on cs.id=a.school_contact_id
 left join lateral (
   select program_key, excluded, source
   from private.feedback_activity_program(to_jsonb(a)) limit 1
 ) r on true
 where a.activity_season = 'school_2027'
   and a.start_date between date '2026-09-01' and date '2027-06-30'
   -- Educational-staff end feedback belongs to courses only (never tours
   -- or workshops), regardless of administrative activity.status.
   and private.feedback_is_course_activity(to_jsonb(a))
   -- Match feedback_admin_groups: do not send staff surveys for unassigned,
   -- unlocked activities that are intentionally hidden from feedback UI.
   and a.instructor_assignment_locked is true
   and (a.emp_id is not null or nullif(btrim(a.emp_id_2),'') is not null)
),
keyed as (
 select b.*,md5(jsonb_build_array(b.cohort,b.program_key,
   lower(btrim(regexp_replace(b.contact_name,'[[:space:]]+',' ','g'))),
   lower(btrim(regexp_replace(b.school,'[[:space:]]+',' ','g'))),
   b.school_contact_id)::text) as base_key
 from base b where not b.excluded
),
-- Keep slot order for same-day meetings. Count only non-cancelled slots,
-- including meetings with a NULL effective time, just like row_number().
meeting_summary as (
 select s.row_id, count(*)::int as active_scheduled,
   array_agg(v.ends_at order by m.meeting_date,m.slot) as ends,
   max(v.ends_at) as after_last
 from keyed s
 cross join lateral unnest(s.meeting_dates) with ordinality m(meeting_date,slot)
 cross join lateral (
   select (m.meeting_date + public.scheduling_effective_end_time(
     s.row_id,m.meeting_date,s.end_time)) at time zone 'Asia/Jerusalem' as ends_at
   offset 0
 ) v
 where m.meeting_date is not null and not exists (
   select 1 from public.course_meeting_cancellations x
   where x.activity_id=s.row_id and x.meeting_date=m.meeting_date
 )
 group by s.row_id
),
counts as (
 select s.row_id, coalesce(m.active_scheduled,0) as active_scheduled,
    m.ends[greatest(1,ceil((case when s.sessions ~ '^[0-9]{1,2}$'
      then s.sessions::int else coalesce(m.active_scheduled,0) end)/2.0)::int)] as after_half,
    m.after_last,
    case when s.sessions ~ '^[0-9]{1,2}$' then s.sessions::int end as expected_count
 from keyed s left join meeting_summary m on m.row_id=s.row_id
),
expanded as (
 select s.*,x.stage,
   case when x.stage='pre' then (s.start_date::timestamp at time zone 'Asia/Jerusalem')
        when x.stage='mid' then c.after_half
        -- Only an actually finished course is final-feedback eligible:
        -- its official end date is past, all expected ACTIVE meetings have
        -- happened (cancelled sessions need a replacement), and neither the
        -- final meeting nor the declared end date lies in the future.
        -- Waiting until midnight after end_date avoids premature 05:00 sends.
        when c.expected_count is not null and c.expected_count>0
          and c.active_scheduled>=c.expected_count
          and s.end_date is not null and c.after_last is not null
          then greatest(c.after_last,
            (s.end_date + 1)::timestamp at time zone 'Asia/Jerusalem')
   end as due_at,
   c.active_scheduled,c.expected_count
 from keyed s
 join counts c on c.row_id=s.row_id
 cross join (values('pre'),('mid'),('final')) x(stage)

),
stage_batches as (
 select e.*,
   md5(jsonb_build_array(e.base_key,e.stage,
    coalesce(
     (case
       when e.stage='pre' then e.start_date+((4-extract(dow from e.start_date)::int+7)%7)
       when e.stage='mid' and e.due_at is not null then
          (e.due_at at time zone 'Asia/Jerusalem')::date+
          ((4-extract(dow from (e.due_at at time zone 'Asia/Jerusalem')::date)::int+7)%7)
       when e.stage='final' and e.due_at is not null then
          (e.due_at at time zone 'Asia/Jerusalem')::date
      end)::text,
      'unscheduled:'||e.row_id))::text) as batch_key,
   exists(select 1 from public.feedback_responses r
     join public.feedback_campaigns fc on fc.id=r.campaign_id
     where fc.activity_row_id=e.row_id and fc.audience='educational_staff'
       and fc.stage=e.stage) as already_answered
 from expanded e
),
ranked_batches as (
 select b.*,row_number() over(partition by b.batch_key
   order by b.already_answered asc,b.staff_coverage desc,b.has_campaign desc,
   b.end_date desc nulls last,b.start_date,b.row_id) as batch_rank
 from stage_batches b
),
summarized as (
 select batch_key,array_agg(row_id order by row_id) member_row_ids,
   case when bool_and(due_at is not null) then max(due_at) end eligibility_at,
   max(active_scheduled) active_scheduled,max(expected_count) expected_count
 from stage_batches group by batch_key
),
selected_batches as (
 select r.*,s.member_row_ids,s.eligibility_at,s.active_scheduled group_active,
    s.expected_count group_expected
 from ranked_batches r join summarized s on s.batch_key=r.batch_key
 where r.batch_rank=1
)
select
 e.batch_key,e.cohort,e.row_id,e.member_row_ids,e.program_key,e.school,
 e.contact_name,e.school_contact_id,e.contact_email,e.stage,e.eligibility_at,
 case
   -- The supplemental completed-course final check starts on Nov 20, 2026.
   -- The pre-feedback channel is unchanged. The status of the activity
   -- ('פתוח'/'סגור') is deliberately NOT a filter.
   -- Weekly opening cohort: Friday through Thursday, never before the activity start.
   -- A rolling seven-day cohort avoids losing Friday/Saturday course starts.
   when e.stage in ('pre','mid')
     and extract(isodow from p_now at time zone 'Asia/Jerusalem')<>4
     then 'not_due'
   when e.stage='pre' and (
      e.start_date < ((p_now at time zone 'Asia/Jerusalem')::date - 6)
      or e.start_date > (p_now at time zone 'Asia/Jerusalem')::date
   ) then 'not_due'
   when e.stage='final' and (p_now at time zone 'Asia/Jerusalem')::date < date '2026-11-20'
     then 'not_due'
   when e.program_key is null then 'unresolved_program'
   when e.school_contact_id is null
     or not exists(select 1 from public.contacts_schools cs where cs.id=e.school_contact_id)
     then 'missing_selected_contact'
   when e.contact_email is null
     or e.contact_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+[.][A-Z]{2,}$'
     then 'missing_contact_email'
   when e.stage <> 'pre' and e.end_time is null then 'missing_end_time'
   when e.eligibility_at is null then 'unscheduled'
   when greatest(e.eligibility_at,coalesce((
     select (sc.send_on+time '08:00') at time zone 'Asia/Jerusalem'
     from public.feedback_staff_send_schedules sc
     where sc.group_key=e.batch_key and sc.stage=e.stage
   ),e.eligibility_at)) > p_now then 'not_due'
   else 'eligible'
 end as status,
 e.group_active,e.group_expected
from selected_batches e
order by e.cohort,e.row_id,e.stage
$function$;

CREATE OR REPLACE FUNCTION public.feedback_staff_auto_status()
 RETURNS TABLE(activity_row_id text, stage text, status text, reason text, data_issue text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NOT private.feedback_can_view_results() THEN
    RAISE EXCEPTION 'feedback_forbidden' USING ERRCODE='42501';
  END IF;

  RETURN QUERY
  WITH answers AS (
    SELECT DISTINCT fc.activity_row_id, fc.stage
    FROM public.feedback_campaigns fc
    WHERE fc.audience='educational_staff'
      AND EXISTS (SELECT 1 FROM public.feedback_responses r WHERE r.campaign_id=fc.id)
  ),
  individual AS (
    SELECT
      member.row_id AS activity_row_id,
      batch.stage, batch.status AS candidate_status,
      a.start_date,
      -- The live selection on THIS activity, exactly as the sender reads it.
      CASE
        WHEN a.school_contact_id IS NULL OR cs.id IS NULL THEN 'missing_selected_contact'
        WHEN nullif(btrim(cs.email),'') IS NULL THEN 'missing_contact_email'
        WHEN btrim(cs.email) !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+[.][A-Z]{2,}$' THEN 'invalid_contact_email'
      END AS data_issue,
      -- A questionnaire already answered (e.g. after a manual share) needs no
      -- further invitation and must not raise contact or delivery alerts.
      ans.activity_row_id IS NOT NULL AS answered
    FROM public.feedback_staff_auto_candidates(now()) batch
    CROSS JOIN LATERAL unnest(batch.member_row_ids) AS member(row_id)
    JOIN public.activities a ON a.row_id=member.row_id
    LEFT JOIN answers ans ON ans.activity_row_id=member.row_id AND ans.stage=batch.stage
    LEFT JOIN public.contacts_schools cs ON cs.id=a.school_contact_id
  ),
  -- Expand historical membership once. A representative can also occur in
  -- member_row_ids. Rank before joining so it never duplicates a result.
  history AS (
    SELECT DISTINCT ON (m.row_id,o.stage) m.row_id,o.stage,o.status,o.last_error
    FROM public.feedback_staff_auto_outbox o
    CROSS JOIN LATERAL unnest(array_prepend(o.activity_row_id,o.member_row_ids)) m(row_id)
    JOIN public.activities a ON a.row_id=m.row_id
    WHERE (o.status <> 'accepted' OR
      (o.accepted_at IS NOT NULL AND
       (o.accepted_at AT TIME ZONE 'Asia/Jerusalem')::date >= a.start_date))
      AND NOT (o.status IN ('cancelled','needs_attention') AND coalesce(o.last_error,'') IN
        ('source_changed','source_changed_before_graph','selected_contact_changed'))
    ORDER BY m.row_id,o.stage,
      CASE o.status WHEN 'accepted' THEN 0 WHEN 'unknown' THEN 1
           WHEN 'sending' THEN 2 ELSE 3 END,
      o.updated_at DESC, o.id
  ),
  evidence AS (
    SELECT i.*, h.status AS recorded_status, h.last_error AS recorded_error
    FROM individual i
    LEFT JOIN history h ON h.row_id=i.activity_row_id AND h.stage=i.stage
  ),
  flagged AS (
    SELECT e.*,
      mark.activity_row_id IS NOT NULL AS manually_marked,
      e.stage='pre' AND e.start_date < ((now() AT TIME ZONE 'Asia/Jerusalem')::date - 6) AS opening_elapsed
    FROM evidence e
    LEFT JOIN private.feedback_staff_manual_sent_marks mark
      ON mark.activity_row_id=e.activity_row_id AND mark.stage=e.stage
  )
  SELECT f.activity_row_id,f.stage,
    CASE
      WHEN f.recorded_status='accepted' THEN 'sent'
      WHEN f.manually_marked THEN 'sent'
      WHEN f.answered THEN 'answered'
      WHEN f.recorded_status='failed' THEN 'failed'
      WHEN f.recorded_status IN ('unknown','cancelled','needs_attention') THEN 'needs_attention'
      WHEN f.recorded_status='sending' THEN 'pending'
      WHEN f.data_issue IS NOT NULL THEN 'needs_attention'
      WHEN f.candidate_status NOT IN ('eligible','not_due','unscheduled') THEN 'needs_attention'
      WHEN f.recorded_status='pending' THEN 'pending'
      WHEN f.opening_elapsed THEN 'needs_attention'
      WHEN f.candidate_status='eligible' AND f.stage IN ('pre','mid')
        AND extract(isodow FROM now() AT TIME ZONE 'Asia/Jerusalem')=4
        AND extract(hour FROM now() AT TIME ZONE 'Asia/Jerusalem')<8 THEN 'scheduled'
      WHEN f.candidate_status='eligible' THEN 'needs_attention'
      ELSE 'not_due'
    END::text AS status,
    CASE
      WHEN f.recorded_status='accepted' THEN coalesce(f.recorded_error,f.recorded_status)
      WHEN f.manually_marked THEN 'manually_marked_sent_without_dispatch'
      WHEN f.answered THEN 'already_answered'
      WHEN f.recorded_status IN ('failed','unknown','cancelled','needs_attention','sending')
        THEN coalesce(f.recorded_error,f.recorded_status)
      WHEN f.data_issue IS NOT NULL AND f.opening_elapsed THEN f.data_issue||'_after_deadline'
      WHEN f.data_issue IS NOT NULL THEN f.data_issue
      WHEN f.candidate_status NOT IN ('eligible','not_due','unscheduled') THEN f.candidate_status
      WHEN f.recorded_status='pending' THEN coalesce(f.recorded_error,f.recorded_status)
      WHEN f.opening_elapsed THEN 'opening_window_elapsed'
      WHEN f.candidate_status='eligible'
        AND extract(isodow FROM now() AT TIME ZONE 'Asia/Jerusalem')=4
        AND extract(hour FROM now() AT TIME ZONE 'Asia/Jerusalem')>=8
        THEN 'dispatch_window_elapsed'
      WHEN f.candidate_status='eligible' THEN 'awaiting_dispatch'
      ELSE f.candidate_status
    END::text AS reason,
    f.data_issue::text
  FROM flagged f;
END
$function$;

CREATE OR REPLACE FUNCTION public.feedback_admin_groups(p_academic_year text DEFAULT NULL::text, p_activity_row_id text DEFAULT NULL::text)
 RETURNS TABLE(row_id text, program_key text, program_source text, feedback_excluded boolean, gefen_number text, activity_name text, activity_type text, academic_year text, authority text, school text, grade text, class_group text, age_band text, instructor_emp_id text, instructor_name text, activity_manager text, has_contact boolean, contact_name text, start_date text, end_date text, activity_status text, campaigns jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if not private.feedback_can_view_results() then raise exception 'feedback_forbidden' using errcode = '42501'; end if;
  return query
  with acts as materialized (
    select to_jsonb(x) as j from public.activities x
    where x.start_date is not null and x.instructor_assignment_locked is true and (x.emp_id is not null or nullif(btrim(x.emp_id_2), '') is not null)
      and (p_activity_row_id is null or x.row_id = p_activity_row_id)
      and (
        p_academic_year is null
        or coalesce(nullif(x.activity_season, ''), 'regular') = p_academic_year
        or exists (
          select 1 from public.feedback_campaigns c
          where c.activity_row_id = x.row_id and c.academic_year = p_academic_year
        )
      )
  ),
  shaped as (
    select
      j->>'row_id' as row_id,
      res.program_key,
      res.source as program_source,
      coalesce(res.excluded, false) as excluded,
      j
    from acts
    left join lateral (select * from private.feedback_activity_program(acts.j) limit 1) res on true
  )
  select
    s.row_id,
    s.program_key,
    s.program_source,
    s.excluded,
    nullif(btrim(coalesce(s.j->>'gefen_number', '')), ''),
    coalesce(s.j->>'activity_name', ''),
    coalesce(s.j->>'activity_type', ''),
    coalesce(nullif(s.j->>'activity_season', ''), 'regular'),
    coalesce(s.j->>'authority', ''),
    coalesce(s.j->>'school', ''),
    coalesce(s.j->>'grade', ''),
    coalesce(s.j->>'class_group', ''),
    coalesce(private.feedback_age_band(s.j->>'grade'), (select p.default_age_band from public.feedback_programs p where p.key = s.program_key)),
    nullif(btrim(coalesce(s.j->>'emp_id', '')), ''),
    coalesce(s.j->>'instructor_name', ''),
    coalesce(s.j->>'activity_manager', ''),
    (coalesce(s.j->>'school_contact_id', '') <> '' or coalesce(btrim(s.j->>'contact_name'), '') <> ''
      or coalesce(btrim(s.j->>'contact_phone'), '') <> '' or coalesce(btrim(s.j->>'contact_email'), '') <> ''),
    coalesce(
      (select cs.contact_name from public.contacts_schools cs
        where coalesce(s.j->>'school_contact_id', '') ~ '^[0-9]+$' and cs.id = (s.j->>'school_contact_id')::bigint),
      s.j->>'contact_name', ''),
    coalesce(left(s.j->>'start_date', 10), ''),
    coalesce(left(s.j->>'end_date', 10), ''),
    coalesce(s.j->>'status', ''),
    coalesce((
      select jsonb_agg(
        case
          when c.audience = 'student'
            and not (
              (select private.feedback_is_admin())
              or private.feedback_can_share_staff_activity(s.row_id)
            )
          then private.feedback_campaign_json(c.id) - 'public_token'
          else private.feedback_campaign_json(c.id)
        end
        order by c.audience, c.stage
      )
      from public.feedback_campaigns c where c.activity_row_id = s.row_id
    ), '[]'::jsonb)
  from shaped s
  where s.program_key is not null or s.program_source is not null or private.feedback_is_course_activity(s.j);
end $function$;

CREATE OR REPLACE FUNCTION public.feedback_admin_instructor_assignments(p_academic_year text DEFAULT NULL::text)
 RETURNS TABLE(instructor_emp_id text, instructor_name text, program_key text, academic_year text, activity_managers text[], assignment_count integer, school_count integer, first_start_date date, first_course_end_date date, last_end_date date, pre_campaign jsonb, final_campaign jsonb, campaign jsonb, last_end_a date, last_end_b date, final_b_campaign jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  if not private.feedback_can_view_results() then
    raise exception 'feedback_forbidden' using errcode = '42501';
  end if;

  return query
  with acts as materialized (
    select to_jsonb(a) as j
    from public.activities a
    where a.start_date is not null and coalesce(a.instructor_assignment_locked, false)
      and (
        p_academic_year is null
        or coalesce(nullif(a.activity_season, ''), 'regular') = p_academic_year
      )
  ),
  shaped as (
    select
      a.j,
      r.program_key as resolved_program_key,
      coalesce(r.excluded, false) as excluded
    from acts a
    left join lateral (
      select * from private.feedback_activity_program(a.j) limit 1
    ) r on true
  ),
  assigned as (
    select
      nullif(btrim(coalesce(s.j->>'emp_id', '')), '') as emp_id,
      nullif(btrim(coalesce(s.j->>'instructor_name', '')), '') as assigned_name,
      s.resolved_program_key as program_key,
      coalesce(nullif(s.j->>'activity_season', ''), 'regular') as year_key,
      nullif(btrim(coalesce(s.j->>'activity_manager', '')), '') as activity_manager,
      s.j->>'row_id' as row_id,
      coalesce(nullif(s.j->>'school_id', ''), nullif(s.j->>'school', ''), s.j->>'row_id') as school_key,
      case when coalesce(s.j->>'start_date', '') ~ '^\d{4}-\d{2}-\d{2}' then left(s.j->>'start_date', 10)::date end as start_date,
      case when coalesce(s.j->>'end_date', '') ~ '^\d{4}-\d{2}-\d{2}' then left(s.j->>'end_date', 10)::date end as end_date
    from shaped s
    where s.resolved_program_key is not null
      and not s.excluded
      and nullif(btrim(coalesce(s.j->>'emp_id', '')), '') is not null

    union all

    select
      nullif(btrim(coalesce(s.j->>'emp_id_2', '')), '') as emp_id,
      nullif(btrim(coalesce(s.j->>'instructor_name_2', '')), '') as assigned_name,
      s.resolved_program_key as program_key,
      coalesce(nullif(s.j->>'activity_season', ''), 'regular') as year_key,
      nullif(btrim(coalesce(s.j->>'activity_manager', '')), '') as activity_manager,
      s.j->>'row_id' as row_id,
      coalesce(nullif(s.j->>'school_id', ''), nullif(s.j->>'school', ''), s.j->>'row_id') as school_key,
      case when coalesce(s.j->>'start_date', '') ~ '^\d{4}-\d{2}-\d{2}' then left(s.j->>'start_date', 10)::date end as start_date,
      case when coalesce(s.j->>'end_date', '') ~ '^\d{4}-\d{2}-\d{2}' then left(s.j->>'end_date', 10)::date end as end_date
    from shaped s
    where s.resolved_program_key is not null
      and not s.excluded
      and nullif(btrim(coalesce(s.j->>'emp_id_2', '')), '') is not null
  ),
  grouped as (
    select
      a.emp_id,
      a.program_key,
      a.year_key,
      max(a.assigned_name) filter (where a.assigned_name is not null) as assigned_name,
      coalesce(
        array_agg(distinct a.activity_manager order by a.activity_manager)
          filter (where a.activity_manager is not null),
        array[]::text[]
      ) as managers,
      count(distinct a.row_id)::integer as assignments,
      count(distinct a.school_key)::integer as schools,
      min(a.start_date) as first_date,
      min(a.end_date) as first_course_end_date,
      max(a.end_date) filter (where a.start_date >= date '2026-09-01'
        and a.start_date < date '2027-01-31') as last_end_a,
      max(a.end_date) filter (where a.start_date >= date '2027-01-31'
        and a.start_date <= date '2027-06-30') as last_end_b
    from assigned a
    group by a.emp_id, a.program_key, a.year_key
    having min(a.start_date) is not null
  ),
  grouped_with_half_last as (
    select g.*, case when g.first_date >= date '2027-01-31'
      then g.last_end_b else g.last_end_a end as last_end_in_half
    from grouped g
  )
  select
    g.emp_id,
    coalesce(nullif(btrim(ci.full_name), ''), g.assigned_name, g.emp_id),
    g.program_key,
    g.year_key,
    g.managers,
    g.assignments,
    g.schools,
    g.first_date,
    g.first_course_end_date,
    g.last_end_in_half,
    case when pre_c.id is null then null else private.feedback_campaign_json(pre_c.id) end,
    final_c.payload,
    final_c.payload,
    g.last_end_a,
    g.last_end_b,
    case when final_b_c.id is null then null else private.feedback_campaign_json(final_b_c.id) end
  from grouped_with_half_last g
  left join public.contacts_instructors ci on ci.emp_id::text = g.emp_id
  left join lateral (
    select fc.id
    from public.feedback_campaigns fc
    where fc.audience = 'instructor'
      and fc.stage = 'pre'
      and fc.instructor_emp_id = g.emp_id
      and fc.program_key = g.program_key
      and fc.academic_year = g.year_key
    order by fc.created_at
    limit 1
  ) pre_c on true
  left join lateral (
    select private.feedback_campaign_json(fc.id) as payload
    from public.feedback_campaigns fc
    where fc.audience = 'instructor'
      and fc.stage = 'final'
      and fc.instructor_emp_id = g.emp_id
      and fc.program_key = g.program_key
      and fc.academic_year = g.year_key
    order by fc.created_at
    limit 1
  ) final_c on true
  left join lateral (
    select fc.id
    from public.feedback_campaigns fc
    where fc.audience = 'instructor'
      and fc.stage = 'final_b'
      and fc.instructor_emp_id = g.emp_id
      and fc.program_key = g.program_key
      and fc.academic_year = g.year_key
    order by fc.created_at
    limit 1
  ) final_b_c on true
  order by
    g.first_date asc,
    g.last_end_in_half asc nulls last,
    coalesce(nullif(btrim(ci.full_name), ''), g.assigned_name, g.emp_id),
    g.program_key;
end $function$;
