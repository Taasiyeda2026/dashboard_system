-- Staff feedback delivery: safe recovery and current-data status.
--
-- 1. worker_lost: a claim whose worker died BEFORE feedback_staff_auto_begin_send
--    opened the Graph gate (graph_started_at is null) is provably unsent. It is
--    requeued inside the same dispatch window (max 3 claims) instead of being
--    parked as a permanent failure. A claim that reached the gate stays
--    'unknown' and is never resent automatically.
-- 2. Graph 429 (throttled, not sent) and a lost begin_send acknowledgement
--    (transport never called) are retried after 5 minutes, max 3 claims.
-- 3. A Graph 400/404/422 rejection is retried by the next preparation only when
--    the selected recipient email has since been corrected.
-- 4. feedback_staff_auto_status reports the CURRENT selected-contact state in a
--    separate data_issue column and ignores cancellations that only recorded a
--    source/contact change, so corrected contacts stop raising alerts. Delivery
--    history (accepted / failed / unknown) and manual marks are unchanged; an
--    already answered stage is reported as 'answered' rather than as an alert.
-- Schedules, cohorts, eligibility and the candidates function are unchanged.

CREATE OR REPLACE FUNCTION public.feedback_staff_auto_claim(p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.feedback_staff_auto_outbox; c record; ctl public.feedback_staff_auto_control;
 link jsonb; claim uuid;
begin
 select * into ctl from public.feedback_staff_auto_control where singleton;
 if not coalesce(ctl.enabled,false) or ctl.activation_at is null then return '{"disabled":true}'::jsonb; end if;
 if extract(hour from p_now at time zone 'Asia/Jerusalem')<>8 then return '{"outside_window":true}'::jsonb; end if;
 perform pg_advisory_xact_lock(2027,805);
 -- The Edge worker is bounded by its wall-clock limit (< 7 minutes), so a claim
 -- older than 10 minutes has no live worker. A crash is never permission to
 -- resend once the Graph gate was opened.
 for o in select * from public.feedback_staff_auto_outbox where status='sending'
   and claimed_at<p_now-interval '10 minutes' for update loop
   if o.graph_started_at is null then
     update public.feedback_staff_auto_attempts set result='failed',error='worker_lost_before_graph',finished_at=p_now
       where id=o.claim_token;
     update public.feedback_staff_auto_outbox set
       status=case when o.attempts<3 then 'pending' else 'failed' end,
       last_error='worker_lost_before_graph',updated_at=p_now
     where id=o.id;
   else
     update public.feedback_staff_auto_outbox set status='unknown',last_error='worker_lost',updated_at=p_now where id=o.id;
     update public.feedback_staff_auto_attempts set result='unknown',error='worker_lost',finished_at=p_now where id=o.claim_token;
   end if;
 end loop;
 for o in select * from public.feedback_staff_auto_outbox where status='pending' and send_after<=p_now
   order by send_after,id for update skip locked loop
   select * into c from public.feedback_staff_auto_candidates(p_now) where group_key=o.group_key and stage=o.stage;
   if not found or c.status<>'eligible' or (c.eligibility_at<ctl.activation_at and o.stage<>'pre')
     or private.feedback_staff_auto_snapshot(to_jsonb(c))<>o.snapshot then
     -- A requeued technical failure that can no longer be sent keeps its real
     -- cause (provably not sent) instead of looking like a source change.
     update public.feedback_staff_auto_outbox set
       status=case when o.last_error in ('worker_lost_before_graph','begin_send_response_lost','graph_http_429')
         then 'failed' else 'cancelled' end,
       last_error=case when o.last_error in ('worker_lost_before_graph','begin_send_response_lost','graph_http_429')
         then o.last_error else 'source_changed' end,
       updated_at=p_now where id=o.id;
     continue;
   end if;
   if exists(select 1 from public.feedback_staff_auto_outbox x where x.id<>o.id and x.stage=o.stage
     and (x.group_key=o.group_key or x.activity_row_id=any(o.member_row_ids))
       and x.status in ('accepted','sending','unknown')) then
     update public.feedback_staff_auto_outbox set status='needs_attention',last_error='overlapping_delivery',updated_at=p_now where id=o.id;
     continue;
   end if;
   link:=private.feedback_staff_auto_link(o,p_now);
   if link ? 'error' then
     update public.feedback_staff_auto_outbox set status='needs_attention',last_error=link->>'error',updated_at=p_now where id=o.id;
     continue;
   end if;
   claim:=gen_random_uuid();
   update public.feedback_staff_auto_outbox set status='sending',claim_token=claim,claimed_at=p_now,
     graph_started_at=null,attempts=attempts+1,campaign_id=(link->>'campaign_id')::uuid,
     recipient_id=(link->>'recipient_id')::uuid,updated_at=p_now where id=o.id;
   insert into public.feedback_staff_auto_attempts(id,outbox_id,attempt_no,recipient_email,contact_id,
     activity_row_id,started_at,result) values(claim,o.id,o.attempts+1,o.recipient_email,o.contact_id,o.activity_row_id,p_now,'sending');
   return jsonb_build_object('id',o.id,'claim_token',claim,'recipient_email',o.recipient_email,'stage',o.stage,
     'token',link->>'token','contact_name',
      coalesce((select cs.contact_name from public.contacts_schools cs where cs.id=o.contact_id),''),
      'program_title',
     (select title from public.feedback_programs where key=o.program_key));
 end loop;
 return '{}'::jsonb;
end $function$;

CREATE OR REPLACE FUNCTION public.feedback_staff_auto_finish(p_id uuid,p_claim uuid,p_result text,
 p_http_status integer default null,p_graph_request_id text default null,p_error text default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.feedback_staff_auto_outbox; v_retry boolean;
begin
 if p_result not in ('accepted','failed','unknown') or (p_result='accepted' and p_http_status is distinct from 202) then
   raise exception 'invalid_delivery_result'; end if;
 select * into o from public.feedback_staff_auto_outbox where id=p_id for update;
 if o.status=p_result and o.claim_token=p_claim then return '{"recorded":true}'::jsonb; end if;
 if o.status is distinct from 'sending' or o.claim_token is distinct from p_claim then return '{"recorded":false}'::jsonb; end if;
 if p_result='accepted' and o.graph_started_at is null then raise exception 'graph_not_started'; end if;
 -- Retry only where it is certain that no message left the mailbox:
 -- the Graph gate never opened, the gate acknowledgement was lost before the
 -- transport was called, or Graph explicitly throttled the request (429).
 v_retry:=p_result='failed' and o.attempts<3 and (o.graph_started_at is null or p_http_status=429
   or (p_http_status is null and p_error='begin_send_response_lost'));
 update public.feedback_staff_auto_attempts set result=p_result,http_status=p_http_status,
   graph_request_id=left(p_graph_request_id,200),error=left(p_error,500),finished_at=now() where id=p_claim;
 if v_retry then
   update public.feedback_staff_auto_outbox set status='pending',graph_started_at=null,
     send_after=greatest(o.send_after,now()+interval '5 minutes'),last_http_status=p_http_status,
     graph_request_id=left(p_graph_request_id,200),last_error=left(p_error,500),updated_at=now()
   where id=o.id;
   return '{"recorded":true,"retry":true}'::jsonb;
 end if;
 update public.feedback_staff_auto_outbox set status=p_result,last_http_status=p_http_status,
   graph_request_id=left(p_graph_request_id,200),last_error=left(p_error,500),updated_at=now(),
   accepted_at=case when p_result='accepted' then now() end where id=o.id;
 if p_result='accepted' then
   update public.feedback_recipients set last_shared_at=now(),last_shared_channel='email' where id=o.recipient_id;
 end if;
 return '{"recorded":true}'::jsonb;
end $function$;

CREATE OR REPLACE FUNCTION public.feedback_staff_auto_prepare(p_now timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c record; ctl public.feedback_staff_auto_control; existing public.feedback_staff_auto_outbox;
 due timestamptz; n integer:=0;
begin
 select * into ctl from public.feedback_staff_auto_control where singleton;
 if not coalesce(ctl.enabled,false) or ctl.activation_at is null then return '{"disabled":true,"prepared":0}'::jsonb; end if;
 if extract(hour from p_now at time zone 'Asia/Jerusalem')<>7
    or extract(minute from p_now at time zone 'Asia/Jerusalem')<>59 then return '{"outside_window":true}'::jsonb; end if;
 perform pg_advisory_xact_lock(2027,805);
 due:=(((p_now at time zone 'Asia/Jerusalem')::date + time '08:00') at time zone 'Asia/Jerusalem');
 for c in select * from public.feedback_staff_auto_candidates(p_now)
   where status='eligible' and (eligibility_at>=ctl.activation_at or stage='pre') loop
   -- Accepted / ambiguous / in-flight deliveries block the entire merged row,
   -- including later renamed/split/merged groups sharing any historical member.
   if exists(select 1 from public.feedback_staff_auto_outbox o where o.stage=c.stage
     and (o.group_key=c.group_key or o.activity_row_id=any(c.member_row_ids))
     and o.status in ('accepted','unknown','sending')) then continue; end if;
   select * into existing from public.feedback_staff_auto_outbox o
     where o.stage=c.stage and o.group_key=c.group_key
     order by o.created_at limit 1 for update;
   if existing.id is not null then
     -- Recheck recoverable pre-send failures when source details are corrected.
     -- After a Graph attempt, only a definitive rejection is retried: throttling
     -- (429), or a rejected recipient (400/404/422) whose email was corrected.
     if existing.status in ('failed','needs_attention') and existing.graph_started_at is not null
       and not (existing.status='failed' and (existing.last_http_status=429
         or (existing.last_http_status in (400,404,422)
           and lower(existing.recipient_email) is distinct from lower(c.contact_email)))) then continue; end if;
     update public.feedback_staff_auto_outbox set
       group_key=c.group_key,activity_row_id=c.representative_row_id,
       member_row_ids=c.member_row_ids,
       program_key=c.program_key,contact_id=c.contact_id,recipient_email=c.contact_email,
       eligibility_at=c.eligibility_at,send_after=due,status='pending',last_error=null,
       graph_started_at=null,
       snapshot=private.feedback_staff_auto_snapshot(to_jsonb(c)),updated_at=p_now
     where id=existing.id;
   else
     insert into public.feedback_staff_auto_outbox(group_key,stage,activity_row_id,member_row_ids,
       program_key,contact_id,recipient_email,eligibility_at,send_after,snapshot)
     values(c.group_key,c.stage,c.representative_row_id,c.member_row_ids,c.program_key,c.contact_id,
       c.contact_email,c.eligibility_at,due,private.feedback_staff_auto_snapshot(to_jsonb(c)));
   end if;
   n:=n+1;
 end loop;
 return jsonb_build_object('prepared',n,'send_after',due);
end $function$;

-- Return type gains data_issue, so the function is recreated with its grants.
DROP FUNCTION IF EXISTS public.feedback_staff_auto_status();
CREATE FUNCTION public.feedback_staff_auto_status()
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
  WITH individual AS (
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
      EXISTS(SELECT 1 FROM public.feedback_responses r
        JOIN public.feedback_campaigns fc ON fc.id=r.campaign_id
        WHERE fc.activity_row_id=member.row_id AND fc.audience='educational_staff'
          AND fc.stage=batch.stage) AS answered
    FROM public.feedback_staff_auto_candidates(now()) batch
    CROSS JOIN LATERAL unnest(batch.member_row_ids) AS member(row_id)
    JOIN public.activities a ON a.row_id=member.row_id
    LEFT JOIN public.contacts_schools cs ON cs.id=a.school_contact_id
  ),
  evidence AS (
    SELECT
      i.*,
      history.status AS recorded_status,
      history.last_error AS recorded_error
    FROM individual i
    LEFT JOIN LATERAL (
      SELECT o.*
      FROM public.feedback_staff_auto_outbox o
      WHERE o.stage=i.stage
        AND (o.activity_row_id=i.activity_row_id OR i.activity_row_id=ANY(o.member_row_ids))
        -- Legacy aggregated mail records sometimes included future starts.
        -- They are not proof that a questionnaire was sent for a course
        -- that had not yet started when the email was accepted.
        AND (o.status <> 'accepted' OR
          (o.accepted_at IS NOT NULL AND
           (o.accepted_at AT TIME ZONE 'Asia/Jerusalem')::date >= i.start_date))
        -- A cancellation caused only by a later source/contact correction is
        -- superseded by the current data; it is history, not a live alert.
        AND NOT (o.status IN ('cancelled','needs_attention') AND coalesce(o.last_error,'') IN
          ('source_changed','source_changed_before_graph','selected_contact_changed'))
      ORDER BY
        CASE o.status WHEN 'accepted' THEN 0 WHEN 'unknown' THEN 1
             WHEN 'sending' THEN 2 ELSE 3 END,
        o.updated_at DESC, o.id
      LIMIT 1
    ) history ON TRUE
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
REVOKE ALL ON FUNCTION public.feedback_staff_auto_status() FROM public,anon;
GRANT EXECUTE ON FUNCTION public.feedback_staff_auto_status() TO authenticated;

REVOKE ALL ON FUNCTION public.feedback_staff_auto_prepare(timestamptz),
 public.feedback_staff_auto_claim(timestamptz),
 public.feedback_staff_auto_finish(uuid,uuid,text,integer,text,text) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.feedback_staff_auto_prepare(timestamptz),
 public.feedback_staff_auto_claim(timestamptz),
 public.feedback_staff_auto_finish(uuid,uuid,text,integer,text,text) TO service_role;

NOTIFY pgrst, 'reload schema';
