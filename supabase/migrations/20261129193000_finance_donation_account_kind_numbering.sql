begin;

-- Donation vs regular transaction accounts: independent numbering series.
-- Donation series stays disabled until the owner approves a final prefix.

alter table public.finance_transaction_accounts
  add column if not exists account_kind text not null default 'regular';

alter table public.finance_transaction_accounts
  drop constraint if exists finance_transaction_accounts_account_kind_check;

alter table public.finance_transaction_accounts
  add constraint finance_transaction_accounts_account_kind_check
  check (account_kind in ('regular', 'donation'));

comment on column public.finance_transaction_accounts.account_kind is
  'regular = standard transaction account; donation = contribution account with a separate number series';

create table if not exists finance_private.account_numbering_series (
  series_key text primary key check (series_key in ('regular', 'donation')),
  prefix text not null check (prefix ~ '^[A-Za-z]{1,8}$'),
  next_number bigint not null check (next_number > 0),
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table finance_private.account_numbering_series enable row level security;
revoke all on table finance_private.account_numbering_series from public, anon, authenticated, service_role;

-- Seed regular series from the live Pl counter; keep donation disabled pending prefix approval.
insert into finance_private.account_numbering_series(series_key, prefix, next_number, enabled)
select
  'regular',
  'Pl',
  coalesce((select next_number from finance_private.account_numbering where singleton), 26000204),
  true
on conflict (series_key) do nothing;

insert into finance_private.account_numbering_series(series_key, prefix, next_number, enabled)
values ('donation', 'PID', 26000001, false)
on conflict (series_key) do nothing;

create or replace function finance_private.allocate_account_number(p_kind text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  series finance_private.account_numbering_series;
  allocated bigint;
  kind text := coalesce(nullif(btrim(p_kind), ''), 'regular');
begin
  if kind not in ('regular', 'donation') then
    raise exception 'invalid_account_kind';
  end if;

  select * into series
  from finance_private.account_numbering_series
  where series_key = kind
  for update;

  if not found then
    raise exception 'account_number_series_missing';
  end if;
  if not series.enabled then
    raise exception 'account_number_series_disabled'
      using message = format('סדרת מספור %s אינה פעילה. יש לאשר קידומת סופית לפני הפעלה.', kind);
  end if;

  update finance_private.account_numbering_series
    set next_number = next_number + 1,
        updated_at = now()
  where series_key = kind
  returning next_number - 1 into allocated;

  -- Keep legacy singleton counter aligned for regular numbers only.
  if kind = 'regular' then
    update finance_private.account_numbering
      set next_number = allocated + 1
    where singleton;
  end if;

  return series.prefix || allocated::text;
end;
$$;

revoke all on function finance_private.allocate_account_number(text) from public, anon, authenticated, service_role;

create or replace function public.finance_set_transaction_account_kind(p_account_id uuid, p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.finance_transaction_accounts;
  kind text := coalesce(nullif(btrim(p_kind), ''), 'regular');
begin
  if auth.uid() is null or not public.app_can_access_finance() then
    raise exception 'finance_transactions_permission_denied' using errcode = '42501';
  end if;
  if kind not in ('regular', 'donation') then
    raise exception 'invalid_account_kind';
  end if;

  select * into account
  from public.finance_transaction_accounts
  where id = p_account_id
  for update;

  if account.id is null then
    raise exception 'account_not_found';
  end if;
  if account.document_status <> 'generating' then
    raise exception 'account_kind_immutable_after_issue';
  end if;
  if account.transaction_account_number is not null then
    raise exception 'account_number_already_assigned';
  end if;

  if kind = 'donation'
     and not exists (
       select 1 from finance_private.account_numbering_series s
       where s.series_key = 'donation' and s.enabled
     ) then
    raise exception 'account_number_series_disabled'
      using message = 'סדרת חשבונות התרומה עדיין אינה פעילה — ממתין לאישור קידומת סופית.';
  end if;

  update public.finance_transaction_accounts
    set account_kind = kind
  where id = p_account_id
  returning * into account;

  insert into public.finance_audit_events(event_type, actor_id, account_id, details)
  values (
    'account_kind_set',
    auth.uid(),
    account.id,
    jsonb_build_object('account_kind', account.account_kind)
  );

  return jsonb_build_object('id', account.id, 'accountKind', account.account_kind);
end;
$$;

revoke all on function public.finance_set_transaction_account_kind(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.finance_set_transaction_account_kind(uuid, text) to authenticated;

create or replace function public.finance_account_numbering_series_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.app_can_access_finance() then
    raise exception 'finance_transactions_permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'seriesKey', s.series_key,
      'prefix', s.prefix,
      'nextNumber', s.next_number,
      'enabled', s.enabled
    ) order by s.series_key)
    from finance_private.account_numbering_series s
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.finance_account_numbering_series_status() from public, anon, authenticated, service_role;
grant execute on function public.finance_account_numbering_series_status() to authenticated;

create or replace function public.prepare_finance_dispatch(p_account_id uuid, p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  account public.finance_transaction_accounts;
  recipients jsonb;
  allocated_number text;
begin
  perform public.validate_finance_dispatch(p_account_id, p_token);
  select * into strict account from public.finance_transaction_accounts where id = p_account_id for update;
  if account.document_status <> 'generating' then
    raise exception 'account_not_dispatchable';
  end if;
  recipients := public.finance_transaction_recipients(p_account_id);
  if jsonb_array_length(recipients->'recipients') = 0 then
    raise exception 'no_valid_payer_email';
  end if;
  if account.transaction_account_number is null then
    allocated_number := finance_private.allocate_account_number(coalesce(account.account_kind, 'regular'));
    update public.finance_transaction_accounts
      set transaction_account_number = allocated_number,
          dispatch_number_reserved = true
      where id = p_account_id
      returning * into account;
  end if;
  return recipients || jsonb_build_object(
    'accountNumber', account.transaction_account_number,
    'accountKind', coalesce(account.account_kind, 'regular')
  );
end;
$$;

-- Admin-only: enable/update donation prefix after explicit owner approval.
create or replace function public.finance_configure_donation_numbering(
  p_prefix text,
  p_enabled boolean default false,
  p_next_number bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  prefix text := nullif(btrim(p_prefix), '');
  series finance_private.account_numbering_series;
begin
  if auth.uid() is null or public.app_current_role() is distinct from 'admin' then
    raise exception 'finance_transactions_permission_denied' using errcode = '42501';
  end if;
  if prefix is null or prefix !~ '^[A-Za-z]{1,8}$' then
    raise exception 'invalid_donation_prefix';
  end if;
  if p_next_number is not null and p_next_number <= 0 then
    raise exception 'invalid_donation_next_number';
  end if;

  update finance_private.account_numbering_series
    set prefix = prefix,
        enabled = coalesce(p_enabled, false),
        next_number = coalesce(p_next_number, next_number),
        updated_at = now()
  where series_key = 'donation'
  returning * into series;

  if not found then
    raise exception 'donation_series_missing';
  end if;

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    'donation_numbering_configured',
    auth.uid(),
    jsonb_build_object(
      'prefix', series.prefix,
      'enabled', series.enabled,
      'next_number', series.next_number
    )
  );

  return jsonb_build_object(
    'seriesKey', series.series_key,
    'prefix', series.prefix,
    'enabled', series.enabled,
    'nextNumber', series.next_number
  );
end;
$$;

revoke all on function public.finance_configure_donation_numbering(text, boolean, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.finance_configure_donation_numbering(text, boolean, bigint) to authenticated;

-- Gap health helper for commission sync diagnostics (read-only).
create or replace function public.finance_commission_collection_health(p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  month_start date;
  month_end date;
  ctx jsonb;
begin
  if auth.uid() is null or not public.app_can_access_finance() then
    raise exception 'finance_tools_permission_denied' using errcode = '42501';
  end if;
  if p_month is null then
    raise exception 'commission_month_required';
  end if;
  month_start := date_trunc('month', p_month)::date;
  month_end := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  ctx := finance_private.commission_receipt_context(month_start);

  return jsonb_build_object(
    'monthStart', month_start,
    'monthEnd', month_end,
    'receiptCount', jsonb_array_length(coalesce(ctx->'receipts', '[]'::jsonb)),
    'allocationCount', jsonb_array_length(coalesce(ctx->'allocations', '[]'::jsonb)),
    'unallocatedReceipts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'payerName', r.payer_name,
        'amount', r.amount,
        'receivedDate', r.received_date,
        'reference', r.reference
      ) order by r.received_date, r.id)
      from public.finance_receipts r
      where r.voided_at is null
        and r.received_date between month_start and month_end
        and not exists (
          select 1 from public.finance_receipt_allocations a
          where a.receipt_id = r.id and a.released_at is null
        )
    ), '[]'::jsonb),
    'yaelDocuments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id,
        'status', d.status,
        'totalCollections', d.total_collections,
        'updatedAt', d.updated_at
      ) order by d.updated_at desc)
      from finance_private.yael_commission_documents d
      where d.period_year = extract(year from month_start)::int
        and d.period_month = extract(month from month_start)::int
        and d.status in ('draft', 'pending_signature', 'final')
    ), '[]'::jsonb),
    'israaDocuments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id,
        'status', d.status,
        'totalCollections', d.total_collections,
        'updatedAt', d.updated_at
      ) order by d.updated_at desc)
      from finance_private.israa_commission_documents d
      where d.period_year = extract(year from month_start)::int
        and d.period_month = extract(month from month_start)::int
        and d.status in ('draft', 'pending_signature', 'final')
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.finance_commission_collection_health(date)
  from public, anon, authenticated, service_role;
grant execute on function public.finance_commission_collection_health(date) to authenticated;

commit;
