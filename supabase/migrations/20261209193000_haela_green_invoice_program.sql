begin;

-- Customer invoice identity for two האלה green-leadership activities.
-- Operational activity_name / activity_no stay מנהיגות ירוקה / 67867.
create or replace function finance_private.customer_invoice_program(p_row_id text, p_name text, p_gefen text)
returns table(name text, gefen text)
language sql
immutable
as $$
  select case
    when p_row_id in (
      'ACT-868f7688-a8a5-42d3-939f-0523b159dfe1',
      'ACT-bcedf1c6-d586-452b-8c5a-30283702fae4'
    ) then 'ביומימיקרי'
    else p_name
  end,
  case
    when p_row_id in (
      'ACT-868f7688-a8a5-42d3-939f-0523b159dfe1',
      'ACT-bcedf1c6-d586-452b-8c5a-30283702fae4'
    ) then '6089'
    else p_gefen
  end;
$$;

revoke all on function finance_private.customer_invoice_program(text, text, text) from public, anon;

create or replace function finance_private.apply_customer_invoice_program()
returns trigger
language plpgsql
as $$
declare
  shown_name text;
  shown_gefen text;
begin
  select name, gefen into shown_name, shown_gefen
  from finance_private.customer_invoice_program(new.activity_row_id, new.activity_name_snapshot, new.gefen_number_snapshot);
  if shown_name is distinct from new.activity_name_snapshot
    or shown_gefen is distinct from new.gefen_number_snapshot then
    if new.service_description_snapshot is null
      or new.service_description_snapshot = new.activity_name_snapshot then
      new.service_description_snapshot := shown_name;
    end if;
    new.activity_name_snapshot := shown_name;
    new.gefen_number_snapshot := shown_gefen;
  end if;
  return new;
end;
$$;

drop trigger if exists finance_customer_invoice_program on public.finance_transaction_account_lines;
create trigger finance_customer_invoice_program
before insert or update of activity_name_snapshot, gefen_number_snapshot, service_description_snapshot, activity_row_id
on public.finance_transaction_account_lines
for each row execute function finance_private.apply_customer_invoice_program();

-- Preview quotes are built before insert, so they must use the same identity.
do $$
declare
  def text;
  old_quote text := $q$'activity_name_snapshot',a.activity_name,
        'school_name_snapshot',a.school,'service_description_snapshot',a.activity_name,'gefen_number_snapshot',a.activity_no$q$;
  new_quote text := $q$'activity_name_snapshot',(select name from finance_private.customer_invoice_program(a.row_id,a.activity_name,a.activity_no)),
        'school_name_snapshot',a.school,'service_description_snapshot',(select name from finance_private.customer_invoice_program(a.row_id,a.activity_name,a.activity_no)),'gefen_number_snapshot',(select gefen from finance_private.customer_invoice_program(a.row_id,a.activity_name,a.activity_no))$q$;
  old_manual_name text := $q$'activity_name_snapshot',a.activity_name$q$;
  new_manual_name text := $q$'activity_name_snapshot',(select name from finance_private.customer_invoice_program(a.row_id,a.activity_name,coalesce(p_draft->>'program_number',a.activity_no)))$q$;
  old_manual_gefen text := $q$'gefen_number_snapshot',coalesce(p_draft->>'program_number',a.activity_no)$q$;
  new_manual_gefen text := $q$'gefen_number_snapshot',(select gefen from finance_private.customer_invoice_program(a.row_id,a.activity_name,coalesce(p_draft->>'program_number',a.activity_no)))$q$;
  old_reserve text := $q$a.activity_name,a.activity_no,row->>'funding'$q$;
  new_reserve text := $q$(select name from finance_private.customer_invoice_program(a.row_id,a.activity_name,a.activity_no)),(select gefen from finance_private.customer_invoice_program(a.row_id,a.activity_name,a.activity_no)),row->>'funding'$q$;
begin
  def := pg_get_functiondef('public.finance_gefen_billing_quote(date,jsonb)'::regprocedure);
  if position(old_quote in def) = 0 then raise exception 'unexpected_gefen_quote_identity'; end if;
  def := replace(def, old_quote, new_quote);
  execute def;

  def := pg_get_functiondef('finance_private.manual_quote(text,uuid,date,jsonb)'::regprocedure);
  if position(old_manual_name in def) = 0 or position(old_manual_gefen in def) = 0 then
    raise exception 'unexpected_manual_quote_identity';
  end if;
  def := replace(def, old_manual_name, new_manual_name);
  def := replace(def, old_manual_gefen, new_manual_gefen);
  if position('''service_description_snapshot'',a.activity_name' in def) > 0 then
    def := replace(def, '''service_description_snapshot'',a.activity_name',
      '''service_description_snapshot'',(select name from finance_private.customer_invoice_program(a.row_id,a.activity_name,coalesce(p_draft->>''program_number'',a.activity_no)))');
  end if;
  execute def;

  def := pg_get_functiondef('public.reserve_finance_transaction_account(uuid,date,text,text,text,jsonb)'::regprocedure);
  if position(old_reserve in def) = 0 then raise exception 'unexpected_reserve_identity'; end if;
  execute replace(def, old_reserve, new_reserve);
end $$;

update public.activities
set course_meeting_hours = 2,
    course_hourly_rate = 475,
    course_hourly_rate_source = 'finance_contract',
    price = 9500,
    sessions = '10'
where row_id in (
  'ACT-868f7688-a8a5-42d3-939f-0523b159dfe1',
  'ACT-bcedf1c6-d586-452b-8c5a-30283702fae4'
);

update public.activity_funding_sources af
set amount = 9500
from public.activities a
join public.funding_sources f on public.finance_is_gefen_funding(f.name)
where af.activity_id = a.id
  and af.funding_source_id = f.id
  and a.row_id in (
    'ACT-868f7688-a8a5-42d3-939f-0523b159dfe1',
    'ACT-bcedf1c6-d586-452b-8c5a-30283702fae4'
  );

notify pgrst, 'reload schema';
commit;
