-- Read-only production audit of educational-staff feedback delivery.
-- Safe to run repeatedly in the SQL editor: SELECT statements only, no writes,
-- no personal data beyond activity row ids and contact ids.

-- 1. Outbox by stage / status / recorded cause.
select stage, status, coalesce(last_error, '-') as last_error,
       count(*) as rows, count(*) filter (where graph_started_at is null) as gate_never_opened
from public.feedback_staff_auto_outbox
group by 1, 2, 3
order by 1, 2, 3;

-- 2. Every interrupted send, with its evidence. gate_never_opened = true means
--    Microsoft Graph was provably never called for that claim.
select o.id, o.stage, o.activity_row_id, o.status, o.last_error, o.attempts,
       o.claimed_at at time zone 'Asia/Jerusalem' as claimed_il,
       o.graph_started_at is null as gate_never_opened,
       a.started_at at time zone 'Asia/Jerusalem' as attempt_started_il,
       a.finished_at at time zone 'Asia/Jerusalem' as attempt_finished_il,
       a.result as attempt_result, a.error as attempt_error
from public.feedback_staff_auto_outbox o
left join public.feedback_staff_auto_attempts a on a.outbox_id = o.id
where o.last_error like 'worker_lost%' or a.error like 'worker_lost%'
   or o.last_error in ('begin_send_response_lost', 'graph_http_429')
order by o.claimed_at, a.attempt_no;

-- 3. Dispatch run sizes per morning (many claims in one run = time-limit risk).
select (started_at at time zone 'Asia/Jerusalem')::date as day_il,
       count(*) as claims,
       min(started_at at time zone 'Asia/Jerusalem')::time as first_claim,
       max(started_at at time zone 'Asia/Jerusalem')::time as last_claim,
       count(*) filter (where result = 'accepted') as accepted,
       count(*) filter (where result in ('failed', 'unknown')) as not_accepted
from public.feedback_staff_auto_attempts
group by 1
order by 1 desc
limit 30;

-- 4. Duplicate-send check: more than one accepted email per activity and stage.
select m.row_id as activity_row_id, o.stage, count(*) as accepted_emails
from public.feedback_staff_auto_outbox o
cross join lateral unnest(o.member_row_ids) as m(row_id)
where o.status = 'accepted'
group by 1, 2
having count(*) > 1;

-- 5. Current selected-contact gaps for staff-feedback activities, by the same
--    rule the sender uses (activities.school_contact_id -> contacts_schools).
with staff_rows as (
  select distinct unnest(c.member_row_ids) as row_id, c.stage
  from public.feedback_staff_auto_candidates(now()) c
), live as (
  select s.row_id, s.stage, a.school_contact_id,
    case
      when a.school_contact_id is null or cs.id is null then 'missing_selected_contact'
      when nullif(btrim(cs.email), '') is null then 'missing_contact_email'
      when btrim(cs.email) !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+[.][A-Z]{2,}$' then 'invalid_contact_email'
    end as data_issue,
    exists(select 1 from public.feedback_staff_auto_outbox o
      where o.stage = s.stage and o.status = 'accepted'
        and (o.activity_row_id = s.row_id or s.row_id = any(o.member_row_ids))) as sent
  from staff_rows s
  join public.activities a on a.row_id = s.row_id
  left join public.contacts_schools cs on cs.id = a.school_contact_id
)
select stage, data_issue, count(*) as activities, count(*) filter (where not sent) as not_yet_sent
from live
where data_issue is not null
group by 1, 2
order by 1, 2;

-- 6. Selected contacts that the sender would use but the exceptions audit
--    flags (inactive contact). Informational: the sender does not block these.
select a.row_id, a.school_contact_id, cs.active
from public.activities a
join public.contacts_schools cs on cs.id = a.school_contact_id
where a.activity_season = 'school_2027' and btrim(coalesce(cs.active, '')) = 'לא פעיל'
  and a.row_id in (select unnest(member_row_ids) from public.feedback_staff_auto_candidates(now()));

-- 7. Applied staff-delivery migration and scheduled jobs.
select version, name from supabase_migrations.schema_migrations
where name like '%feedback_staff%' order by version desc limit 5;
select jobname, schedule, active from cron.job where jobname like 'feedback-staff-%' order by jobname;
