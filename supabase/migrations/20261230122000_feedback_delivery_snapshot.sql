-- Same viewer gate and per-activity evidence as 20261217102117. Compute
-- candidate membership once for both the delivery status and the send plan.
CREATE OR REPLACE FUNCTION public.feedback_staff_delivery_snapshot()
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  IF private.feedback_can_view_results() IS NOT TRUE THEN
    RAISE EXCEPTION 'feedback_forbidden' USING ERRCODE='42501';
  END IF;
  RETURN (
  WITH candidates AS MATERIALIZED (
    -- No contact, recipient or campaign secrets in the shared projection.
    SELECT group_key, member_row_ids, stage, status, eligibility_at
    FROM public.feedback_staff_auto_candidates(now())
  ),
  plans AS (
    SELECT c.member_row_ids AS activity_row_ids, c.stage, c.eligibility_at AS automatic_due_at,
           s.send_on, c.status AS eligibility_status
    FROM candidates c
    LEFT JOIN public.feedback_staff_send_schedules s
      ON s.group_key=c.group_key AND s.stage=c.stage
  ),
  answers AS (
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
    FROM candidates batch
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
  ),
  delivery AS (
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
    f.data_issue::text AS data_issue
  FROM flagged f
  )
  SELECT json_build_object(
    'delivery', COALESCE((SELECT json_agg(d) FROM delivery d), '[]'::json),
    'plan', COALESCE((SELECT json_agg(p) FROM plans p), '[]'::json)
  ));
END
$function$;
REVOKE ALL ON FUNCTION public.feedback_staff_delivery_snapshot() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.feedback_staff_delivery_snapshot() TO authenticated;

-- The management drawer needs only exceptions for the visible activities.
-- Reuse the existing authorized status function. No per-row RPC calls.
CREATE OR REPLACE FUNCTION public.feedback_staff_attention(p_activity_ids text[])
RETURNS TABLE(activity_row_id text, stage text, status text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $function$
  SELECT s.activity_row_id, s.stage, s.status
  FROM public.feedback_staff_auto_status() s
  WHERE s.activity_row_id = ANY(p_activity_ids) AND s.status IN ('failed','needs_attention');
$function$;
REVOKE ALL ON FUNCTION public.feedback_staff_attention(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.feedback_staff_attention(text[]) TO authenticated;
