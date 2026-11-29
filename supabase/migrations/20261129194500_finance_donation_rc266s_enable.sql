begin;

-- Owner-approved donation numbering series:
-- first issued donation account must be RC266s50000022 (lowercase s).
-- Independent of the regular Pl series.

alter table finance_private.account_numbering_series
  drop constraint if exists account_numbering_series_prefix_check;

alter table finance_private.account_numbering_series
  add constraint account_numbering_series_prefix_check
  check (prefix ~ '^[A-Za-z][A-Za-z0-9]{0,11}$');

create or replace function finance_private.allocate_account_number(p_kind text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  series finance_private.account_numbering_series;
  allocated bigint;
  candidate text;
  kind text := coalesce(nullif(btrim(p_kind), ''), 'regular');
  attempt int := 0;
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
      using message = format('סדרת מספור %s אינה פעילה.', kind);
  end if;

  loop
    attempt := attempt + 1;
    if attempt > 100 then
      raise exception 'account_number_allocation_exhausted'
        using message = format('לא ניתן להקצות מספר ייחודי לסדרת %s', kind);
    end if;

    update finance_private.account_numbering_series
      set next_number = next_number + 1,
          updated_at = now()
    where series_key = kind
    returning next_number - 1 into allocated;

    candidate := series.prefix || allocated::text;

    -- Unique index on transaction_account_number prevents duplicates; skip collisions.
    if not exists (
      select 1
      from public.finance_transaction_accounts a
      where a.transaction_account_number = candidate
    ) then
      if kind = 'regular' then
        update finance_private.account_numbering
          set next_number = allocated + 1
        where singleton;
      end if;
      return candidate;
    end if;
  end loop;
end;
$$;

revoke all on function finance_private.allocate_account_number(text)
  from public, anon, authenticated, service_role;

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
  if prefix is null or prefix !~ '^[A-Za-z][A-Za-z0-9]{0,11}$' then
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

-- Replace provisional PID seed with the approved RC266s series and enable it.
-- Do not touch the regular Pl counter.
update finance_private.account_numbering_series
set
  prefix = 'RC266s',
  next_number = 50000022,
  enabled = true,
  updated_at = now()
where series_key = 'donation';

-- Soften donation-kind gate message now that the series is live.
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
      using message = 'סדרת חשבונות התרומה אינה פעילה.';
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

revoke all on function public.finance_set_transaction_account_kind(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.finance_set_transaction_account_kind(uuid, text) to authenticated;

commit;
