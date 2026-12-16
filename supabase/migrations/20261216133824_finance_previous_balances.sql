begin;

-- A display-only snapshot. No join to this table is needed for collection, totals or claims.
alter table finance_private.issue_policy add column previous_balances jsonb;

create function finance_private.previous_balances(q jsonb) returns jsonb
language sql stable set search_path='' as $$
  with wanted as (
    select distinct x->>'activity_row_id' activity, (x->>'funding_source_id')::uuid funder
    from jsonb_array_elements(q->'finance_transaction_account_lines') x
  ), charges as (
    select a.id,a.transaction_account_number as number, a.issue_date,
           w.activity,w.funder,sum(l.amount) as billed,
           min(coalesce(d.first_date,l.performance_month,a.issue_date)) as starts,
           max(coalesce(d.last_date,l.performance_month,a.issue_date)) as ends
    from wanted w join public.finance_transaction_account_lines l
      on l.activity_row_id=w.activity and l.funding_source_id=w.funder
    join public.finance_transaction_accounts a on a.id=l.account_id
    left join lateral (
      select min(m.meeting_date) first_date,max(m.meeting_date) last_date
      from public.finance_transaction_account_meetings m where m.account_line_id=l.id
    ) d on true
    where a.payer_key_snapshot=nullif(btrim(q->>'payer_key_snapshot'),'')
      and a.id is distinct from (q->>'id')::uuid and a.transaction_account_number is not null
      and a.document_status in ('issued','mail_draft_ready','sent') and a.collection_status is distinct from 'paid'
      and a.deleted_at is null and a.replaced_by_account_id is null
      and a.issue_date<=coalesce((q->>'issue_date')::date,(now() at time zone 'Asia/Jerusalem')::date)
      and not exists(select from finance_private.account_deletions d where d.account_id=a.id)
      and finance_private.account_paid(a.id)<a.total_amount
    group by a.id,w.activity,w.funder
  ), outstanding as (
    select c.*,c.billed-coalesce((
      select sum(x.amount) from public.finance_receipt_allocations x
      join public.finance_receipts r on r.id=x.receipt_id
      where x.account_id=c.id and x.activity_row_id=c.activity and x.funding_source_id=c.funder
        and x.released_at is null and r.voided_at is null
    ),0) as balance from charges c
  ), reminders as (
    select id,number,issue_date,sum(balance) balance,
      to_char(min(starts),'MM/YYYY') first_month,to_char(max(ends),'MM/YYYY') last_month
    from outstanding where balance>0 group by id,number,issue_date
  )
  select coalesce(jsonb_agg(jsonb_build_object('number',number,'balance',balance,
    'period',case when first_month=last_month then first_month else first_month||'–'||last_month end)
    order by issue_date,number),'[]'::jsonb) from reminders;
$$;

-- Only the Edge service passes a server-validated preview. For issued invoices and retries
-- always use the first rendering snapshot, even if payments have since been received.
create function public.finance_invoice_reminders(p_quote jsonb default null,p_account uuid default null)
returns jsonb language plpgsql security definer stable set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'permission_denied'; end if;
  if p_account is not null then
    return coalesce((select previous_balances from finance_private.issue_policy where account_id=p_account),'[]');
  end if;
  return finance_private.previous_balances(p_quote);
end $$;

alter function public.prepare_finance_dispatch(uuid,uuid) set schema finance_private;
create function public.prepare_finance_dispatch(p_account_id uuid,p_token uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare prepared jsonb; reminders jsonb;
begin
  prepared:=finance_private.prepare_finance_dispatch(p_account_id,p_token);
  update finance_private.issue_policy set previous_balances=coalesce(previous_balances,
     finance_private.previous_balances(finance_private.invoice_snapshot(p_account_id)))
    where account_id=p_account_id returning previous_balances into reminders;
  return prepared||jsonb_build_object('previousBalances',coalesce(reminders,'[]'));
end $$;

alter function finance_private.revision_quote(uuid) rename to revision_without_reminders;
create function finance_private.revision_quote(p_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select finance_private.revision_without_reminders(p_id) || coalesce((
    select jsonb_build_object('previousBalances',p.previous_balances)
    from finance_private.invoice_revisions r join finance_private.issue_policy p on p.account_id=r.account_id
    where r.id=p_id and p.previous_balances is not null
  ),'{}');
$$;
revoke all on function finance_private.previous_balances(jsonb),finance_private.prepare_finance_dispatch(uuid,uuid),
  finance_private.revision_without_reminders(uuid),finance_private.revision_quote(uuid)
  from public,anon,authenticated,service_role;
revoke all on function public.finance_invoice_reminders(jsonb,uuid),public.prepare_finance_dispatch(uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.finance_invoice_reminders(jsonb,uuid),public.prepare_finance_dispatch(uuid,uuid)
  to service_role;
commit;
