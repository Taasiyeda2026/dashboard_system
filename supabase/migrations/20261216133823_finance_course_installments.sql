begin;

-- Mark only new reservations, without changing historical snapshots, hashes or open revisions.
create table finance_private.issue_policy (
  account_id uuid primary key references public.finance_transaction_accounts(id) on delete cascade,
  version smallint not null default 2
);
alter table finance_private.issue_policy enable row level security;
revoke all on finance_private.issue_policy from public,anon,authenticated,service_role;
create function finance_private.mark_issue_policy() returns trigger language plpgsql set search_path='' as $$
begin
  insert into finance_private.issue_policy(account_id) values(new.id);
  return new;
end $$;
create trigger finance_issue_policy after insert on public.finance_transaction_accounts
for each row when (new.document_status='generating' and new.gefen_source_id is null)
execute function finance_private.mark_issue_policy();

-- Both the automatic maximum and an explicitly requested smaller installment use this rule.
create function finance_private.course_quantity(available integer,finished boolean,requested integer default null)
returns integer language plpgsql immutable set search_path='' as $$
declare maximum integer;
begin
  if available is null or finished is null or available<0 then raise exception 'course_installment_invalid'; end if;
  maximum:=case when finished then available when available<4 then 0 else available-mod(available,2) end;
  if requested is null then return maximum; end if;
  if requested<=0 or requested>maximum or
     (not (finished and requested=available) and (requested<4 or mod(requested,2)<>0)) then
    raise exception 'course_installment_invalid';
  end if;
  return requested;
end $$;

-- Preserve the deployed pricing engine, including optional order/scope rules.
-- The existing three-meeting floor remains intact for advance eligibility.
alter function finance_private.billing_rows(public.activities,uuid,timestamptz) rename to billing_source_rows;
create function finance_private.billing_rows(p_activity public.activities,p_ignore_account uuid default null,
  p_now timestamptz default now()) returns jsonb language plpgsql stable set search_path='' as $$
declare
  source jsonb:=finance_private.billing_source_rows(p_activity,p_ignore_account,p_now);
  result jsonb:='[]'; part jsonb; chosen jsonb; r jsonb; available integer; take integer;
  hrs numeric; charge numeric; budget numeric; source_limit numeric; anchor text; finished boolean; periods jsonb;
begin
  if lower(btrim(p_activity.activity_type)) is distinct from 'course'
    or (p_ignore_account is not null and not exists(
      select from finance_private.issue_policy i join public.finance_transaction_accounts a on a.id=i.account_id
      where i.account_id=p_ignore_account and a.document_status='generating' and i.version=2
    )) then return source; end if;

  for part in select jsonb_agg(x order by x->>'period') from jsonb_array_elements(source) x
              group by x->>'fundingSourceId',x->>'payerKey' order by x->>'fundingSourceId',x->>'payerKey' loop
    finished:=coalesce((part->0->>'finished')::boolean,false);
    -- The legacy threshold month repeats the first one/two slots in earlier waiting rows.
    -- Use actual eligible periods when available. Only the old minimum can be lifted at completion.
    with candidates as (
      select x from jsonb_array_elements(part) x
      where x->>'eligible'='true' or (x->>'eligibilityStatus'='waiting_three_meetings'
        and not exists(select from jsonb_array_elements(part) t where (t->>'completedCount')::int>=3))
    ), slots as (
      select distinct on (s->>'slot') s,x->>'period' period from candidates
        cross join lateral jsonb_array_elements(x->'unbilledSlots') s
        order by s->>'slot',x->>'period' desc
    )
    select count(*)::int,max(period),jsonb_agg(s order by s->>'date',(s->>'slot')::int),
           jsonb_agg(distinct period order by period)
      into available,anchor,chosen,periods from slots;
    if available=0 then result:=result||part; continue; end if;
    select sum((x->>'unbilledAmount')::numeric) into source_limit from jsonb_array_elements(part) x
      where x->>'eligible'='true' or (x->>'eligibilityStatus'='waiting_three_meetings'
        and not exists(select from jsonb_array_elements(part) t where (t->>'completedCount')::int>=3));
    take:=finance_private.course_quantity(available,finished);
    select coalesce(jsonb_agg(s order by ord),'[]'),coalesce(sum((s->>'remainingHours')::numeric),0),
           coalesce(sum((s->>'remainingAmount')::numeric),0)
      into chosen,hrs,charge from jsonb_array_elements(chosen) with ordinality t(s,ord) where ord<=take;
    -- A single performance selection across months also lets the custom editor claim
    -- carry-over. Each original date and slot is still persisted in account_meetings.
    for r in select value from jsonb_array_elements(part) loop
      if r->>'period'=anchor then
        budget:=(r->>'fullFundingAmount')::numeric;
        if charge>least(budget,source_limit) or (take>0 and (hrs<=0 or (r->>'hourlyRate')::numeric<=0)) then
          r:=r||jsonb_build_object('eligible',false,'blockedReason','נדרשת בדיקת יתרת המימון','issuableAmount',0);
        else
          r:=r||jsonb_build_object('eligible',take>0,'eligibleMeetings',available,'billableMeetings',take,
            'deferredMeetings',available-take,'billingPeriods',periods,
            'eligibilityStatus',case when take=0 then 'waiting_four_meetings' end,
            'blockedReason',case when take=0 then 'לחיוב חלקי נדרשים לפחות ארבעה מפגשים זכאים' else '' end,
            'unbilledCount',take,'unbilledSlots',chosen,'unbilledHours',hrs,
            'unbilledAmount',charge,'amount',charge,'issuableAmount',charge);
        end if;
      elsif r->>'eligible'='true' or r->>'eligibilityStatus'='waiting_three_meetings' then
        r:=r||jsonb_build_object('eligible',false,'blockedReason','','eligibilityStatus','carried_to_installment',
          'unbilledCount',0,'unbilledSlots','[]'::jsonb,'unbilledHours',0,'unbilledAmount',0,'issuableAmount',0,'amount',0);
      end if;
      result:=result||r;
    end loop;
  end loop;
  return result;
end $$;

-- Existing manual quote supplies the authorization, identity, hours and funding caps.
-- Preserve advance and unit pricing. Performance cannot use a free amount to settle extra slots.
alter function finance_private.manual_quote(text,uuid,date,jsonb) rename to original_manual_quote;
create function finance_private.manual_quote(p_activity text,p_funder uuid,p_month date,p_draft jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare q jsonb; r jsonb; l jsonb; qty integer; amount numeric;
begin
  q:=finance_private.original_manual_quote(p_activity,p_funder,p_month,p_draft);
  r:=q->'source'; l:=q->'finance_transaction_account_lines'->0;
  if q->>'billing_basis'='performance' and lower(r->>'activityType')='course' then
    qty:=(l->>'quantity_snapshot')::integer;
    perform finance_private.course_quantity((r->>'eligibleMeetings')::int,(r->>'finished')::boolean,qty);
    select sum((s->>'remainingAmount')::numeric) into amount from jsonb_array_elements(q->'selected_slots') s;
    if (q->>'total_amount')::numeric is distinct from amount then raise exception 'course_performance_mismatch'; end if;
  end if;
  return q;
end $$;

-- The custom reservation used the previous month even after the 15th.
-- Use the same cutoff as the reviewed selection. Keep oldest-date order on partial selection.
do $patch$
declare def text;
begin
  def:=pg_get_functiondef('public.reserve_finance_manual_account(uuid,text,uuid,date,jsonb,text)'::regprocedure);
  def:=replace(def,$old$date_trunc('month',now() at time zone 'Asia/Jerusalem')::date-1$old$,
    $new$(r->>'billingCutoff')::date$new$);
  if position('billingCutoff' in def)=0 and position('gefen_cycle_cutoff' in def)=0 then
    raise exception 'unexpected_manual_cutoff'; end if;
  execute def;
  def:=pg_get_functiondef('finance_private.original_manual_quote(text,uuid,date,jsonb)'::regprocedure);
  def:=replace(def,$old$order by (value->>'slot')::int limit quantity$old$,
    $new$order by case when not service_activity then value->>'date' end,(value->>'slot')::int limit quantity$new$);
  if position('when not service_activity then value' in def)=0 then raise exception 'unexpected_manual_selection'; end if;
  execute def;

  def:=pg_get_functiondef('public.finance_gefen_billing_quote(date,jsonb)'::regprocedure);
  def:=replace(def,'if amount>remaining then', $new$
    if not unit_billing and lower(a.activity_type)='course' then
      perform finance_private.course_quantity((source_rows->0->>'eligibleMeetings')::int,
        (source_rows->0->>'finished')::boolean,quantity::integer);
      if hours>round((source_rows->0->>'unbilledHours')::numeric,6) then raise exception 'course_installment_hours'; end if;
    end if;
    if amount>remaining then$new$);
  if position('course_installment_hours' in def)=0 or position('unit_billing boolean' in def)=0 then
    raise exception 'unexpected_gefen_installment_quote'; end if;
  execute def;
end $patch$;

revoke all on function finance_private.mark_issue_policy(),finance_private.course_quantity(integer,boolean,integer),
  finance_private.billing_source_rows(public.activities,uuid,timestamptz),
  finance_private.billing_rows(public.activities,uuid,timestamptz),
  finance_private.original_manual_quote(text,uuid,date,jsonb),finance_private.manual_quote(text,uuid,date,jsonb)
  from public,anon,authenticated,service_role;
commit;
