-- Opt-in document revision only. No activity, funding allocation or issued document backfill.
begin;

create function finance_private.activity_refresh_quote(p_account uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  snap jsonb := finance_private.invoice_snapshot(p_account);
  sources jsonb; old_line jsonb; updated_line jsonb; rows jsonb := '[]'; src jsonb; selected jsonb;
  a public.activities; qty integer; hours numeric; rate numeric; charge numeric;
  total numeric := 0; service boolean; full_cover boolean; changes jsonb := '[]';
  field text; result jsonb; paid numeric; funding numeric;
begin
  perform finance_private.assert_financial_correction(p_account);
  if nullif(snap->>'payer_key_snapshot','') is null or snap->>'replaced_by_account_id' is not null
     or snap->>'deleted_at' is not null or snap->>'gefen_source_id' is not null then
    raise exception 'revision_payer_identity_changed';
  end if;
  for old_line in select value from jsonb_array_elements(snap->'finance_transaction_account_lines') loop
    select * into strict a from public.activities where row_id=old_line->>'activity_row_id' and activity_season='school_2027';
    full_cover := old_line->>'billing_coverage'='full_funding';
    service := lower(a.activity_type) in ('workshop','tour');
    sources:=finance_private.billing_rows(a,p_account);
    select item into src from jsonb_array_elements(sources) item
      where item->>'fundingSourceId'=old_line->>'funding_source_id'
        and (full_cover or item->>'period'=old_line->>'performance_month')
      order by (coalesce(item->>'fullFundingBlockedReason','')='') desc,item->>'period' desc nulls last limit 1;
    if src is null or src->>'payerKey' is distinct from snap->>'payer_key_snapshot'
       or (src->>'gefenFunding'='true' and src->>'institutionSymbol' is distinct from snap->>'institution_symbol')
       or (src->>'gefenFunding'='true') is distinct from (old_line->>'billing_rule'='monthly') then
      raise exception 'revision_payer_identity_changed';
    end if;
    funding := (src->>'fundingAmount')::numeric;
    qty := coalesce((old_line->>'quantity_snapshot')::int,jsonb_array_length(old_line->'finance_transaction_account_meetings'));
    hours := (old_line->>'billed_hours')::numeric;
    selected := '[]';
    if qty<=0 or funding is null or funding<=0 or service is distinct from (hours=0)
       or qty>(src->>'plannedCount')::int then raise exception 'revision_billing_mismatch'; end if;
    if full_cover then
      -- An advance for only part of a contract must never turn into a full charge.
      if coalesce(src->>'fullFundingBlockedReason','')<>'' or
         (old_line->>'amount')::numeric is distinct from (old_line->>'funding_amount_snapshot')::numeric
         or (src->>'fullFundingAmount')::numeric is distinct from funding
         or (not service and (hours<=0 or hours>(src->>'plannedHours')::numeric)) then
        raise exception 'revision_billing_scope_review';
      end if;
      -- Approved billable hours and units belong to the document, not the course schedule.
      charge := round(funding,2);
      rate := charge/nullif(hours,0);
    else
      if src->>'eligible' is distinct from 'true' and not coalesce(
        src->>'finished'='true' and src->>'eligibilityStatus'='waiting_three_meetings',false)
        then raise exception 'revision_billing_not_eligible'; end if;
      -- Do not replace a billed meeting with another eligible one.
      select jsonb_agg(s order by (s->>'slot')::int),sum((s->>'remainingHours')::numeric),
             sum((s->>'remainingAmount')::numeric)
        into selected,hours,charge
        from (
          -- One installment can span multiple source months. Resolve only the
          -- already billed dates, never the next available installment.
          select distinct on (slot->>'slot') slot as s
          from jsonb_array_elements(sources) x cross join lateral jsonb_array_elements(x->'unbilledSlots') slot
          where x->>'fundingSourceId'=old_line->>'funding_source_id'
            and x->>'payerKey'=snap->>'payer_key_snapshot'
            and (x->>'eligible'='true' or (x->>'finished'='true' and x->>'eligibilityStatus'='waiting_three_meetings'))
          order by slot->>'slot',x->>'period' desc
        ) slots
        join jsonb_array_elements(old_line->'finance_transaction_account_meetings') m
          on m->>'meeting_slot'=s->>'slot' and m->>'meeting_date'=s->>'date';
      if selected is null or jsonb_array_length(selected)<>qty or
         jsonb_array_length(old_line->'finance_transaction_account_meetings')<>qty or
         exists(select from public.finance_billing_claims c where c.account_id=p_account
           and c.activity_row_id=a.row_id and c.funding_source_id=(old_line->>'funding_source_id')::uuid
           and not c.settles_meeting) then raise exception 'revision_billing_scope_review'; end if;
      rate := (src->>'hourlyRate')::numeric;
      if service then hours:=0; rate:=null;
      elsif rate is null or rate<=0 or abs(round(hours*rate,2)-charge)>0.01 then
        raise exception 'revision_billing_mismatch';
      end if;
      if charge>(select sum((x->>'unbilledAmount')::numeric) from jsonb_array_elements(sources) x
          where x->>'fundingSourceId'=old_line->>'funding_source_id' and x->>'payerKey'=snap->>'payer_key_snapshot'
          and (x->>'eligible'='true' or (x->>'finished'='true' and x->>'eligibilityStatus'='waiting_three_meetings')))
        then raise exception 'revision_billing_cap_exceeded'; end if;
    end if;
    if charge is null or charge<=0 then raise exception 'revision_billing_mismatch'; end if;
    updated_line := old_line||jsonb_build_object(
      'activity_price_snapshot', (src->>'activityPrice')::numeric,
      'planned_meeting_count_snapshot',(src->>'plannedCount')::integer,
      'funding_amount_snapshot',funding,'quantity_snapshot',qty,'billed_hours',hours,
      'unit_price_snapshot',charge/qty,'hourly_rate_snapshot',rate,'amount',charge,
      'revision_selected_slots',selected,'revision_cap',src->'fullFundingAmount');
    if not full_cover then
      updated_line := updated_line||jsonb_build_object('finance_transaction_account_meetings',
        (select jsonb_agg(jsonb_build_object('meeting_slot',s->'slot','meeting_date',s->'date',
          'hours',case when service then 1.5 else (s->>'remainingHours')::numeric end) order by (s->>'slot')::int)
         from jsonb_array_elements(selected) s));
    end if;
    foreach field in array array['activity_price_snapshot','planned_meeting_count_snapshot',
      'funding_amount_snapshot','quantity_snapshot','billed_hours','hourly_rate_snapshot','unit_price_snapshot','amount'] loop
      if updated_line->field is distinct from old_line->field then
        changes:=changes||jsonb_build_object('line',old_line->'id','field',field,
          'before',old_line->field,'after',updated_line->field);
      end if;
    end loop;
    total:=total+charge;
    rows:=rows||updated_line;
  end loop;
  if total<=0 or exists(
    select from jsonb_array_elements(rows) l
    group by l->>'activity_row_id',l->>'funding_source_id'
    having sum((l->>'amount')::numeric)>min((l->>'revision_cap')::numeric)
  ) then raise exception 'revision_billing_cap_exceeded'; end if;
  if exists(
    select from public.finance_receipt_allocations x join public.finance_receipts r on r.id=x.receipt_id
    where x.account_id=p_account and x.released_at is null and r.voided_at is null
    group by x.activity_row_id,x.funding_source_id
    having sum(x.amount)>coalesce((select sum((l->>'amount')::numeric) from jsonb_array_elements(rows) l
      where l->>'activity_row_id'=x.activity_row_id and l->>'funding_source_id'=x.funding_source_id::text),0)
  ) then raise exception 'revision_below_allocated_receipts'; end if;
  paid:=finance_private.account_paid(p_account);
  result:=snap||jsonb_build_object('finance_transaction_account_lines',rows,'total_amount',total,
    'refresh_changes',changes,'refresh_paid',paid,'refresh_source_hash',finance_private.invoice_source_hash(p_account),
    'revision_financial',true,'revision_keeps_account_number',true);
  return result||jsonb_build_object('revision',finance_private.invoice_hash(result));
end $$;

-- No client-supplied prices. First call is read-only. Only a reviewed fingerprint
-- can be turned into a pending PDF revision. The existing finish path owns writes.
create function public.finance_activity_refresh(p_account uuid,p_base_hash text,p_expected text default null,p_key uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare snap jsonb; q jsonb; r finance_private.invoice_revisions; actor text; draft jsonb;
begin
  perform finance_private.assert_revision_access(p_account);
  if p_expected is not null then
    if p_key is null then raise exception 'invalid_idempotency_key'; end if;
    perform 1 from public.finance_transaction_accounts where id=p_account for update;
    select * into r from finance_private.invoice_revisions where request_key=p_key;
    if found then
      if r.account_id<>p_account or r.requested_by<>auth.uid() or r.proposed->>'refresh_revision' is distinct from p_expected
        then raise exception 'revision_request_mismatch'; end if;
      return to_jsonb(r)-'dispatch_token';
    end if;
    if exists(select from finance_private.dispatch_leases where account_id=p_account and expires_at>now())
      then raise exception 'dispatch_in_progress'; end if;
  end if;
  snap:=finance_private.invoice_snapshot(p_account);
  if finance_private.invoice_hash(snap) is distinct from p_base_hash then raise exception 'invoice_revision_stale'; end if;
  q:=finance_private.activity_refresh_quote(p_account);
  if q->'refresh_changes'='[]' then raise exception 'invoice_revision_no_changes'; end if;
  draft:=jsonb_build_object('refresh_revision',q->'revision','refresh_paid',q->'refresh_paid',
    'customer_name_snapshot',snap->'customer_name_snapshot','customer_email_snapshot',snap->'customer_email_snapshot',
    'issue_date',snap->'issue_date','payment_due_date',snap->'payment_due_date',
    'total_amount',q->'total_amount','lines',q->'finance_transaction_account_lines');
  if p_expected is null then return draft; end if;
  if q->>'revision' is distinct from p_expected then raise exception 'invoice_revision_stale'; end if;
  actor:=finance_private.invoice_actor_name(auth.uid());
  insert into finance_private.invoice_versions(account_id,version,snapshot,actor_id,actor_name,created_at)
    values(p_account,(snap->>'document_revision')::int,snap,(snap->>'created_by')::uuid,
      finance_private.invoice_actor_name((snap->>'created_by')::uuid),coalesce((snap->>'finalized_at')::timestamptz,now()))
    on conflict do nothing;
  insert into finance_private.invoice_revisions(account_id,request_key,base_hash,source_hash,before_snapshot,
      proposed,changes,financial,status,requested_by,requested_name)
    values(p_account,p_key,p_base_hash,q->>'refresh_source_hash',snap,draft,q->'refresh_changes',true,'approved',auth.uid(),coalesce(actor,auth.uid()::text))
    returning * into r;
  insert into public.finance_audit_events(event_type,account_id,details) values('invoice_revision_requested',p_account,
    jsonb_build_object('revision_id',r.id,'financial',true,'activity_refresh',true,'changes',r.changes,'actor',auth.uid()));
  return to_jsonb(r)-'dispatch_token';
end $$;

alter function finance_private.revision_quote(uuid) rename to original_revision_quote;
create function finance_private.revision_quote(p_id uuid) returns jsonb
language plpgsql stable set search_path='' as $$
declare r finance_private.invoice_revisions; q jsonb;
begin
  select * into r from finance_private.invoice_revisions where id=p_id;
  if r.proposed->>'refresh_revision' is null then return finance_private.original_revision_quote(p_id); end if;
  if r.status not in ('approved','rendering') then raise exception 'revision_not_approved'; end if;
  q:=finance_private.activity_refresh_quote(r.account_id);
  if q->>'revision' is distinct from r.proposed->>'refresh_revision' or
     finance_private.invoice_hash(finance_private.invoice_snapshot(r.account_id)) is distinct from r.base_hash
    then raise exception 'invoice_revision_stale'; end if;
  return q||jsonb_build_object('revision_request_id',r.id);
end $$;
revoke all on function finance_private.activity_refresh_quote(uuid),finance_private.revision_quote(uuid),
  finance_private.original_revision_quote(uuid) from public,anon,authenticated,service_role;
revoke all on function public.finance_activity_refresh(uuid,text,text,uuid) from public,anon,service_role;
grant execute on function public.finance_activity_refresh(uuid,text,text,uuid) to authenticated;
commit;
