begin;
-- Keep the customer-facing program aliases already used by Gefen invoices.
create function finance_private.gefen_account_program(p_row text,p_name text,p_code text)
returns text language sql immutable set search_path='' as $$
  select case
    when p_row in ('ACT-868f7688-a8a5-42d3-939f-0523b159dfe1','ACT-bcedf1c6-d586-452b-8c5a-30283702fae4') then '6089'
    when coalesce(p_name,'') ~ 'רוקחים[[:space:]]*עולם' then '46091'
    when btrim(p_code)='3604' then '52279'
    else nullif(btrim(p_code),'')
  end
$$;
revoke all on function finance_private.gefen_account_program(text,text,text) from public,anon,authenticated,service_role;

-- Check the authoritative source identity, not a user-editable draft description.
create function finance_private.assert_single_gefen_program(p_account uuid)
returns void language plpgsql set search_path='' as $$
declare
  programs integer; missing integer;
begin
  select count(distinct finance_private.gefen_account_program(a.row_id,a.activity_name,a.activity_no)),
    count(*) filter (where finance_private.gefen_account_program(a.row_id,a.activity_name,a.activity_no) is null)
  into programs,missing
  from public.finance_transaction_account_lines l
  left join public.activities a on a.row_id=l.activity_row_id
  where l.account_id=p_account and public.finance_is_gefen_funding(l.funding_snapshot);
  if missing>0 then raise exception 'missing_gefen_program'; end if;
  if programs>1 then raise exception 'mixed_gefen_programs'; end if;
end $$;
revoke all on function finance_private.assert_single_gefen_program(uuid) from public,anon,authenticated,service_role;

-- Enforce the rule when new lines are reserved, including older clients.
create function finance_private.enforce_gefen_program_on_line()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.finance_transaction_accounts h where h.id=new.account_id for update;
  perform finance_private.assert_single_gefen_program(new.account_id);
  return new;
end $$;
revoke all on function finance_private.enforce_gefen_program_on_line() from public,anon,authenticated,service_role;
create trigger finance_single_gefen_program_line
after insert on public.finance_transaction_account_lines
for each row execute function finance_private.enforce_gefen_program_on_line();

-- A reservation started before deployment cannot finalize a mixed-program account.
create function finance_private.enforce_gefen_program_on_issue()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.document_status='generating' and new.document_status in ('issued','mail_draft_ready','sent') then
    perform finance_private.assert_single_gefen_program(new.id);
  end if;
  return new;
end $$;
revoke all on function finance_private.enforce_gefen_program_on_issue() from public,anon,authenticated,service_role;
create trigger finance_single_gefen_program_issue
before update of document_status on public.finance_transaction_accounts
for each row execute function finance_private.enforce_gefen_program_on_issue();

-- Reject an invalid mixed-program preview before any reservation or PDF generation.
do $$
declare def text;
begin
  def:=pg_get_functiondef('public.finance_gefen_billing_quote(date,jsonb)'::regprocedure);
  if position('  return result||jsonb_build_object(' in def)=0 then
    raise exception 'unexpected_gefen_quote_definition';
  end if;
  execute replace(def,'  return result||jsonb_build_object(',$check$
  if exists (select 1 from jsonb_array_elements(lines) l
    left join public.activities a on a.row_id=l->>'activity_row_id'
    where finance_private.gefen_account_program(a.row_id,a.activity_name,a.activity_no) is null) then
    raise exception 'missing_gefen_program';
  end if;
  if (select count(distinct finance_private.gefen_account_program(a.row_id,a.activity_name,a.activity_no))
    from jsonb_array_elements(lines) l join public.activities a on a.row_id=l->>'activity_row_id')>1 then
    raise exception 'mixed_gefen_programs';
  end if;
  return result||jsonb_build_object($check$);
end $$;
notify pgrst,'reload schema';
commit;
