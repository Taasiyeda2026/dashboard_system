-- Scope the alias change to the final program checks. Earlier a references are the activity record.
do $fix$
declare
  original text := pg_get_functiondef('public.finance_gefen_billing_quote(date,jsonb)'::regprocedure);
  start_at integer := strpos(original,'if exists (select 1 from jsonb_array_elements(lines) l');
  checks text;
begin
  if start_at = 0 then raise exception 'unexpected_gefen_quote_definition'; end if;
  checks := substr(original,start_at);
  if regexp_count(checks,'join public[.]activities a on a[.]row_id') <> 2
     or regexp_count(checks,'gefen_account_program[(]a[.]row_id') <> 2 then
    raise exception 'unexpected_gefen_program_checks';
  end if;
  checks := replace(checks,'join public.activities a on','join public.activities program_activity on');
  execute left(original,start_at-1) || regexp_replace(checks,'\ma[.]','program_activity.','g');
end $fix$;
