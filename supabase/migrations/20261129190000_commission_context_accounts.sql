begin;

-- Enrich marketer commission receipt context with transaction-account identity
-- so eligible collections can be unified one row per issued account.

create or replace function finance_private.commission_receipt_context(p_month date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  month_start date;
  month_end date;
  eligibility date := date '2026-11-01';
  from_date date;
begin
  if p_month is null then
    raise exception 'commission_month_required';
  end if;
  month_start := date_trunc('month', p_month)::date;
  month_end := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  if month_end < eligibility then
    return jsonb_build_object(
      'monthStart', month_start,
      'monthEnd', month_end,
      'fromDate', eligibility,
      'receipts', '[]'::jsonb,
      'allocations', '[]'::jsonb,
      'activities', '[]'::jsonb,
      'accounts', '[]'::jsonb
    );
  end if;
  from_date := greatest(month_start, eligibility);
  return jsonb_build_object(
    'monthStart', month_start,
    'monthEnd', month_end,
    'fromDate', from_date,
    'receipts', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.received_date, r.payer_name, r.id)
      from public.finance_receipts r
      where r.voided_at is null
        and r.received_date >= from_date
        and r.received_date <= month_end
    ), '[]'::jsonb),
    'allocations', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.receipt_id, a.id)
      from public.finance_receipt_allocations a
      where a.released_at is null
        and a.receipt_id in (
          select r.id from public.finance_receipts r
          where r.voided_at is null
            and r.received_date >= from_date
            and r.received_date <= month_end
        )
    ), '[]'::jsonb),
    'activities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'row_id', act.row_id,
        'activity_domain', act.activity_domain,
        'school', act.school,
        'activity_season', act.activity_season
      ) order by act.row_id)
      from public.activities act
      where act.row_id in (
        select distinct x.activity_row_id
        from (
          select a.activity_row_id
          from public.finance_receipt_allocations a
          join public.finance_receipts r on r.id = a.receipt_id
          where a.released_at is null
            and r.voided_at is null
            and r.received_date >= from_date
            and r.received_date <= month_end
            and nullif(btrim(a.activity_row_id), '') is not null
          union
          select r.activity_row_id
          from public.finance_receipts r
          where r.voided_at is null
            and r.received_date >= from_date
            and r.received_date <= month_end
            and nullif(btrim(r.activity_row_id), '') is not null
        ) x
      )
    ), '[]'::jsonb),
    'accounts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', acc.id,
        'transaction_account_number', acc.transaction_account_number,
        'customer_name', coalesce(nullif(btrim(acc.payer_identity_snapshot), ''), nullif(btrim(acc.customer_name_snapshot), '')),
        'payer_key', acc.payer_key_snapshot,
        'payer_identity_snapshot', acc.payer_identity_snapshot,
        'customer_name_snapshot', acc.customer_name_snapshot
      ) order by acc.transaction_account_number, acc.id)
      from public.finance_transaction_accounts acc
      where acc.id in (
        select distinct a.account_id
        from public.finance_receipt_allocations a
        join public.finance_receipts r on r.id = a.receipt_id
        where a.released_at is null
          and r.voided_at is null
          and r.received_date >= from_date
          and r.received_date <= month_end
          and a.account_id is not null
      )
    ), '[]'::jsonb)
  );
end;
$$;

commit;
