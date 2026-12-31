begin;

-- Only a linked, approved, current item for this institution and program can
-- supply missing terms. Catalog prices and calculated suggestions never enter billing.
create function finance_private.completion_evidence(a public.activities)
returns jsonb language sql stable set search_path='' as $$
with item as (
  select i.*, coalesce(p.id=a.proposal_agreement_id and p.school_id=a.school_id
    and nullif(btrim(i.activity_no),'')=btrim(a.activity_no)
    and p.approved_at is not null and p.archived_at is null
    and p.status in ('approved','sent','signed')
    and not exists(select from public.proposals_agreements v
      where v.supersedes_proposal_id=p.id and v.approved_at is not null),false) verified,
    p.school_id is distinct from a.school_id wrong_school, p.gfen_signed_or_ordered signed_order
  from public.proposal_agreement_items i join public.proposals_agreements p on p.id=i.proposal_agreement_id
  where i.id=coalesce(a.proposal_item_id,a.israa_source_item_id)
), funding as materialized (
  select * from finance_private.resolved_funding_rows(a)
), history as (
  select sum(l.amount) filter(where displaced) other_amount,
    string_agg(distinct l.funding_snapshot, ' + ') filter(where displaced) other_names,
    max(l.hourly_rate_snapshot) filter(where public.finance_is_gefen_funding(l.funding_snapshot)) old_rate,
    bool_or(l.planned_meeting_count_snapshot is distinct from i.meetings_count) different_count,
    count(*) prior_count
  from (select t.*, not exists(select from funding f where f.funding_source_id=t.funding_source_id) displaced
    from public.finance_transaction_account_lines t where t.activity_row_id=a.row_id) l
  join public.finance_transaction_accounts h on h.id=l.account_id
  left join item i on true
  where h.deleted_at is null and h.document_status in ('issued','mail_draft_ready','sent')
), terms as (
  select i.verified,i.wrong_school,i.signed_order,i.meetings_count,i.hours_count,i.hourly_price,i.unit_price,
    i.total_price,i.quantity,h.*,g.hourly_rate approved,
    case when btrim(a.sessions) ~ '^[1-9][0-9]?$' then btrim(a.sessions)::int
      when nullif(btrim(a.sessions),'') is null and i.verified
        and i.meetings_count=trunc(i.meetings_count) and i.meetings_count between 1 and 35
        and not coalesce(h.different_count,false)
        and not exists(select from generate_series(1,35) s where s>i.meetings_count
          and nullif(to_jsonb(a)->>('date_'||s),'') is not null)
        then i.meetings_count::int end n
  from history h left join item i on true
  left join finance_private.gefen_approved_order_rates g on g.activity_row_id=a.row_id
    and g.activity_school_id=a.school_id and g.activity_no=a.activity_no
), basis as (
  select t.*, n*coalesce(nullif(a.course_meeting_hours,0),1.5) hours,
    (select count(*)=1 and bool_and(public.finance_is_gefen_funding(f.name) and f.amount=a.price)
       from funding f) and a.price>0 and position('+' in coalesce(a.funding,''))=0 single_gefen
  from terms t
)
select jsonb_strip_nulls(jsonb_build_object(
  'sessions',case when nullif(btrim(a.sessions),'') is null
    and (b.approved is not null or m.activity_row_id is null or m.order_total=a.price) then b.n end,
  'proposalVerified',b.verified,'schoolMismatch',b.wrong_school,
  'proposalHours',b.hours_count,'proposalRate',b.hourly_price,'proposalPrice',b.unit_price,
  'proposalSessions',b.meetings_count,'previousRate',b.old_rate,
  'previousFunding',b.other_names,'previousAmount',b.other_amount,
  'resolvedRate',case when b.single_gefen and b.n between 1 and 35 and b.prior_count=0
      and b.approved is null and a.course_hourly_rate is null then
    case when m.order_hours=b.hours and m.order_total=a.price and btrim(a.funding)='גפן'
        and m.program_code=case when a.activity_no='3604' then '52279' else a.activity_no end
        and round(m.order_hourly_rate*b.hours,2)=a.price then m.order_hourly_rate
      when m.activity_row_id is null and b.verified and b.signed_order
        and b.meetings_count=b.n and b.hours_count=b.hours and b.unit_price=a.price
        and b.quantity>0 and b.total_price=b.unit_price*b.quantity
        and b.hourly_price>0 and round(b.hourly_price*b.hours,2)=a.price
        and (a.course_proposal_hours is null or a.course_proposal_hours=b.hours)
        then b.hourly_price end end
)) from basis b left join finance_private.gefen_order_billing_matches m on m.activity_row_id=a.row_id
$$;
revoke all on function finance_private.completion_evidence(public.activities) from public,anon,authenticated;

-- Change only the reviewed points of the deployed engines. Fail closed on drift.
do $migration$
declare body text; marker text;
begin
  body:=pg_get_functiondef('finance_private.billing_rows(public.activities,uuid,timestamptz)'::regprocedure);
  marker:='source jsonb:=finance_private.billing_source_rows(p_activity,p_ignore_account,p_now);';
  if strpos(body,marker)=0 or strpos(body,'if charge>least(budget,source_limit)')=0 then
    raise exception 'unexpected billing_rows definition'; end if;
  body:=replace(body,marker,'source jsonb; evidence jsonb;');
  body:=replace(body,E'\nbegin\n', $patch$
begin
  if p_activity.activity_season='school_2027' and p_activity.activity_type='course' then
    evidence:=finance_private.completion_evidence(p_activity);
    -- Local composite only. Do not change stored terms or historical lines.
    if evidence ? 'sessions' then p_activity.sessions:=evidence->>'sessions'; end if;
    if evidence ? 'resolvedRate' then
      p_activity.course_hourly_rate:=(evidence->>'resolvedRate')::numeric;
      p_activity.course_hourly_rate_source:='proposal';
    end if;
  end if;
  source:=finance_private.billing_source_rows(p_activity,p_ignore_account,p_now);
  -- Per-funder subtraction alone misses a past invoice after a payer replacement.
  if (evidence->>'previousAmount')::numeric>0 then
    select coalesce(jsonb_agg(x||jsonb_build_object(
      'eligible',false,'issuableAmount',0,'eligibilityStatus','previous_payer',
      'blockedReason','קיים חיוב למממן שאינו בחלוקה הנוכחית',
      'fullFundingBlockedReason','קיים חיוב למממן שאינו בחלוקה הנוכחית') order by ord),'[]')
      into result from jsonb_array_elements(source) with ordinality s(x,ord);
    return result;
  end if;
$patch$);
  if strpos(body,'previous_payer')=0 then raise exception 'billing_rows patch failed'; end if;
  body:=replace(body,'''blockedReason'',''נדרשת בדיקת יתרת המימון''',
    '''balanceCharge'',charge,''balanceLimit'',least(budget,source_limit),''blockedReason'',''נדרשת בדיקת יתרת המימון''');
  if strpos(body,'balanceCharge')=0 then raise exception 'missing balance guard'; end if;
  execute body;

  -- Append diagnostics after computing the source revision. No extra access for collection viewers.
  body:=pg_get_functiondef('public.finance_billing_preview(text[])'::regprocedure);
  marker:='return preview;';
  if strpos(body,marker)=0 or strpos(body,'manualDisplayOnly')=0 then raise exception 'unexpected preview definition'; end if;
  execute replace(body,marker,$patch$
  if public.app_current_role()='admin' or public.app_has_permission('manage_finance_transactions') then
    with facts as materialized (
      select a.row_id,finance_private.completion_evidence(a) info
      from public.activities a where a.row_id=any(p_activity_ids)
        and a.activity_season='school_2027' and a.activity_type='course'
    )
    select coalesce(jsonb_agg(case when facts.info is null then x
      else x||jsonb_build_object('completionEvidence',facts.info) end order by ord),'[]')
    into preview from jsonb_array_elements(preview) with ordinality r(x,ord)
    left join facts on facts.row_id=x->>'activityRowId';
  end if;
  return preview;
$patch$);

  body:=pg_get_functiondef('public.finance_billing_completion_context(text)'::regprocedure);
  marker:='''row_id'', a.row_id,';
  if strpos(body,marker)=0 then raise exception 'unexpected completion context'; end if;
  execute replace(body,marker,marker||$patch$
    'completionEvidence', case when a.activity_type='course' then finance_private.completion_evidence(a) end,
$patch$);

  -- Missing schedule dates are permitted for advances, never a reason to
  -- bypass the generating-account lock or a missing payer identity.
  body:=pg_get_functiondef('finance_private.billing_source_rows(public.activities,uuid,timestamptz)'::regprocedure);
  marker:='if source_reason='''' and exists(select 1 from public.finance_transaction_account_lines l join public.finance_transaction_accounts h';
  if strpos(body,marker)=0 then raise exception 'unexpected reservation guard'; end if;
  body:=replace(body,marker,replace(marker,'source_reason=''''','source_reason in ('''',''חסרים מועדי מפגשים מתוכננים'')'));
  marker:='    for period in';
  if strpos(body,marker)=0 then raise exception 'unexpected period guard'; end if;
  execute replace(body,marker,$patch$
    if school_funding and not exists(select from public.schools where id=p_activity.school_id)
      or coalesce(base->>'payerName','')='' or nullif(base->>'payerKey','') is null then
      base:=base||jsonb_build_object('fullFundingBlockedReason',
        coalesce(nullif(base->>'fullFundingBlockedReason',''),'חסר שיוך לגורם משלם'));
    end if;
    for period in$patch$);

  -- Both single and consolidated reservations re-run manual_quote under lock.
  -- full_funding denotes the funding-balance basis, not a claim on performed slots.
  body:=pg_get_functiondef('finance_private.manual_quote(text,uuid,date,jsonb)'::regprocedure);
  marker:='  return q;';
  if strpos(body,marker)=0 or strpos(body,'course_quantity')=0 then raise exception 'unexpected manual_quote'; end if;
  execute replace(body,marker,$patch$
  if q->>'billing_basis'='full_funding' then
    amount:=coalesce(nullif(p_draft->>'amount','')::numeric,(q->>'total_amount')::numeric);
    if amount is null or amount<=0 or amount<>round(amount,2) or amount>1000000000
       or amount is distinct from (q->>'total_amount')::numeric
       or (r->>'fullFundingAmount')::numeric is null or amount>(r->>'fullFundingAmount')::numeric
       or nullif(r->>'fullFundingBlockedReason','') is not null
       or (coalesce((r->>'gefenFunding')::boolean,true) and amount<>(r->>'fullFundingAmount')::numeric)
       or jsonb_array_length(q->'selected_slots')<>0 then
      raise exception 'סכום החיוב מראש אינו תקין או חורג מהיתרה הזמינה';
    end if;
  end if;
  return q;
$patch$);
end $migration$;
commit;
