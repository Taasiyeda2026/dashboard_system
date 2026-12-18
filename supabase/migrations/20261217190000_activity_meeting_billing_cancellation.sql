begin;

-- Activity edit and finance only. The operational cancellation table also changes
-- scheduling and attendance, so it remains reserved for its existing workflow.
alter table public.activities
  add column billing_cancelled_meetings jsonb not null default '{}'::jsonb
  check (jsonb_typeof(billing_cancelled_meetings) = 'object');

create function finance_private.guard_activity_meeting_billing_cancellation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  entry record;
  activity jsonb := to_jsonb(new);
  conflict_status text;
begin
  if tg_op = 'INSERT' then
    if new.billing_cancelled_meetings <> '{}'::jsonb then raise exception 'invalid_activity_meeting_cancellation'; end if;
    return new;
  end if;
  if new.billing_cancelled_meetings is not distinct from old.billing_cancelled_meetings then return new; end if;
  if jsonb_typeof(new.billing_cancelled_meetings) is distinct from 'object' then
    raise exception 'invalid_activity_meeting_cancellation';
  end if;

  for entry in select key, value from jsonb_each_text(new.billing_cancelled_meetings) loop
    if entry.key !~ '^([1-9]|[12][0-9]|3[0-5])$' or entry.value is null
      or entry.value is distinct from activity->>('date_' || entry.key) then
      raise exception 'invalid_activity_meeting_cancellation';
    end if;

    if old.billing_cancelled_meetings->>entry.key is not distinct from entry.value then continue; end if;
    -- The activities UPDATE holds the same row lock as issuing a reservation.
    select a.document_status into conflict_status
    from public.finance_transaction_account_lines l
    join public.finance_transaction_accounts a on a.id = l.account_id
    where l.activity_row_id = old.row_id
      and (a.document_status in ('issued', 'mail_draft_ready', 'sent')
        or (a.document_status = 'generating' and a.created_at > now() - interval '15 minutes'))
      and (l.billing_coverage = 'full_funding'
        or not exists (select 1 from public.finance_transaction_account_meetings m where m.account_line_id = l.id)
        or exists (select 1 from public.finance_transaction_account_meetings m
          where m.account_line_id = l.id and m.meeting_slot = entry.key::smallint))
    order by (a.document_status = 'generating')
    limit 1;

    if conflict_status = 'generating' then raise exception 'activity_meeting_billing_in_progress'; end if;
    if conflict_status is not null then raise exception 'activity_meeting_already_billed'; end if;
  end loop;
  return new;
end $$;

revoke all on function finance_private.guard_activity_meeting_billing_cancellation()
  from public, anon, authenticated, service_role;

create trigger activity_meeting_billing_cancellation_guard
before insert or update of billing_cancelled_meetings on public.activities
for each row execute function finance_private.guard_activity_meeting_billing_cancellation();

create function finance_private.meeting_cancelled_for_billing(a public.activities, slot jsonb)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(a.billing_cancelled_meetings->>(slot->>'slot') = slot->>'date', false)
    or exists (select 1 from public.course_meeting_cancellations c
      where c.activity_id = a.row_id and c.meeting_date = (slot->>'date')::date)
$$;

revoke all on function finance_private.meeting_cancelled_for_billing(public.activities, jsonb)
  from public, anon, authenticated, service_role;

-- The shared source drives preview, automatic and manual reservation, and
-- finalization. Preserve its rates, funding limits, and double-billing checks.
do $migration$
declare
  definition text;
  slot_predicate constant text := $predicate$exists(select 1 from public.course_meeting_cancellations c where c.activity_id=p_activity.row_id and c.meeting_date=(s->>'date')::date)$predicate$;
  count_predicate constant text := $predicate$exists(select 1 from public.course_meeting_cancellations c where c.activity_id=p_activity.row_id and c.meeting_date=(cancelled_slot->>'date')::date)$predicate$;
  request_anchor constant text := $anchor$if field in ('school_ids','funding_sources') then$anchor$;
begin
  definition := pg_get_functiondef('finance_private.billing_source_rows(public.activities,uuid,timestamptz)'::regprocedure);
  if position(slot_predicate in definition) = 0 or position(count_predicate in definition) = 0 then
    raise exception 'unexpected_finance_billing_cancellation_predicates';
  end if;
  definition := replace(definition, slot_predicate, 'finance_private.meeting_cancelled_for_billing(p_activity,s)');
  definition := replace(definition, count_predicate, 'finance_private.meeting_cancelled_for_billing(p_activity,cancelled_slot)');
  if position('course_meeting_cancellations' in definition) > 0 then
    raise exception 'unhandled_finance_billing_cancellation_predicate';
  end if;
  execute definition;

  definition := pg_get_functiondef('activity_workflow.patch(public.activities,jsonb,boolean)'::regprocedure);
  if position(request_anchor in definition) = 0 then raise exception 'unexpected_activity_request_patch'; end if;
  execute replace(definition, request_anchor, $replacement$
    if field = 'billing_cancelled_meetings' and not creating and jsonb_typeof(v) = 'object' then
      continue;
    end if;
    if field in ('school_ids','funding_sources') then$replacement$);
end $migration$;

commit;
