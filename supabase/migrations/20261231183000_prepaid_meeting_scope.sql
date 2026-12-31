-- Preserve the installed report identity and substitute checks, including ACLs.
do $migration$
declare
  src text := pg_get_functiondef('activity_workflow.check_numbered_review(public.activities,jsonb,boolean)'::regprocedure);
  direct text := pg_get_functiondef('activity_workflow.guard_write()'::regprocedure);
  direct_marker text := 'if (new.start_time is distinct from old.start_time or new.end_time is distinct from old.end_time';
  old_guard text := $old$if duration_changed and exists(
    select from public.finance_transaction_account_lines l
    join public.finance_transaction_accounts f on f.id=l.account_id
    where l.activity_row_id=a.row_id and l.billing_coverage='full_funding'
    and f.document_status in ('generating','issued','mail_draft_ready','sent'))
  then raise exception 'meeting_already_reported'; end if;$old$;
  new_guard text := $new$if duration_changed or patch ? 'sessions' then
    -- Compare each active snapshot independently. Payment does not change scope.
    for invoice in
      select l.planned_meeting_count_snapshot as meetings,l.billed_hours as hours
      from public.finance_transaction_account_lines l
      join public.finance_transaction_accounts f on f.id=l.account_id
      where l.activity_row_id=a.row_id and l.billing_coverage='full_funding'
        and f.document_status in ('generating','issued','mail_draft_ready','sent')
    loop
      if invoice.meetings is null or invoice.meetings<=0 or invoice.hours is null or invoice.hours<=0
        then raise exception 'meeting_purchase_unverified'; end if;
      if billable<>invoice.meetings or scheduled_seconds is distinct from invoice.hours*3600
        then raise exception 'meeting_prepaid_scope_mismatch'; end if;
    end loop;
  end if;$new$;
begin
  if strpos(src,old_guard)=0 or strpos(src,'duration_changed boolean:=false;')=0
    or strpos(src,'total_hours:=total_hours+extract(epoch from en-st)/3600;')=0
    or strpos(src,'or exists(select from public.finance_transaction_account_lines l')=0
  then raise exception 'unexpected numbered review definition'; end if;
  src:=replace(src,'duration_changed boolean:=false;',
    'duration_changed boolean:=false; invoice record; scheduled_seconds numeric:=0;');
  src:=replace(src,'total_hours:=total_hours+extract(epoch from en-st)/3600;',
    'scheduled_seconds:=scheduled_seconds+extract(epoch from en-st);
      total_hours:=scheduled_seconds/3600;');
  src:=replace(src,old_guard,new_guard);
  src:=replace(src,'or exists(select from public.finance_transaction_account_lines l',
    'then raise exception ''meeting_already_reported''; end if;
        if exists(select from public.finance_transaction_account_lines l');
  src:=replace(src,'m.meeting_slot=i)))
      then raise exception ''meeting_already_reported'';',
    'm.meeting_slot=i)))
      then raise exception ''meeting_individually_billed'';');
  if strpos(src,'meeting_individually_billed')=0 then raise exception 'unexpected billing guard'; end if;
  -- The direct admin trigger normally runs only for dates and clocks. A count-only
  -- edit must not change the purchased plan, even on a still undated course.
  if strpos(direct,direct_marker)=0 or strpos(direct,'activity_workflow.check_numbered_review(old,delta,false)')=0
    then raise exception 'unexpected direct review definition'; end if;
  execute replace(direct,direct_marker,$count$
  if new.sessions is distinct from old.sessions and exists(
    select from public.finance_transaction_account_lines l
    join public.finance_transaction_accounts f on f.id=l.account_id
    where l.activity_row_id=old.row_id and l.billing_coverage='full_funding'
      and f.document_status in ('generating','issued','mail_draft_ready','sent')
      and (l.planned_meeting_count_snapshot is null or l.planned_meeting_count_snapshot<=0
        or l.planned_meeting_count_snapshot is distinct from
          case when new.sessions::text ~ '^[0-9]+$' then new.sessions::numeric end))
  then raise exception 'meeting_prepaid_scope_mismatch'; end if;
  $count$||direct_marker);
  execute src;
end $migration$;
