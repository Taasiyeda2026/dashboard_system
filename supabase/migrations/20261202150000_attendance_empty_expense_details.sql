-- A payroll edit with zero expenses must store NULL detail, not an empty string.
-- Preserve the cutover constraint and keep the existing RPC and grants.
do $migration$
declare
  definition text := pg_get_functiondef('public.update_payroll_attendance_record(uuid,jsonb)'::regprocedure);
  old_clause constant text := $before$expense_details = case
      when p_fields ? 'totalExpenses'
        and coalesce(nullif(trim(coalesce(p_fields->>'totalExpenses', '')), '')::numeric, 0) <= 0
        then ''
      when p_fields ? 'expensesDetails' then trim(coalesce(p_fields->>'expensesDetails', ''))
      else ar.expense_details
    end,$before$;
  new_clause constant text := $after$expense_details = case
      when p_fields ? 'totalExpenses'
        and coalesce(nullif(trim(coalesce(p_fields->>'totalExpenses', '')), '')::numeric, 0) <= 0
        then null
      when p_fields ? 'expensesDetails' then nullif(btrim(p_fields->>'expensesDetails'), '')
      else ar.expense_details
    end,$after$;
begin
  if strpos(definition, new_clause) > 0 then return; end if;
  if strpos(definition, old_clause) = 0 then
    raise exception 'Unexpected update_payroll_attendance_record definition';
  end if;
  execute replace(definition, old_clause, new_clause);
end;
$migration$;
