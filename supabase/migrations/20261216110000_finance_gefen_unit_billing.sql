-- Preserve current RPC implementation, permissions, and source revisions.
do $migration$
declare def text; original text;
begin
  def:=pg_get_functiondef('public.finance_gefen_billing_quote(date,jsonb)'::regprocedure);
  original:=def;
  def:=replace(def,'remaining numeric; period date; range_end date;', 'remaining numeric; period date; range_end date; unit_billing boolean;');
  def:=replace(def,'if hours is null or hours not between 0.000001 and 1000000 or hours<>round(hours,6)', 'if hours is null or hours not between 0 and 1000000 or hours<>round(hours,6)');
  def:=replace(def,'amount:=round(hours*rate,2); if amount<=0 then raise exception ''invalid_gefen_billing_values''; end if;', '');
  def:=replace(def,'if not found then raise exception ''activity_not_found''; end if;', 'if not found then raise exception ''activity_not_found''; end if;
    unit_billing:=coalesce(lower(a.activity_type::text) in (''workshop'',''tour''),false);
    if not unit_billing and hours<=0 then raise exception ''invalid_gefen_billing_values''; end if;
    if unit_billing then hours:=0; end if;');
  def:=replace(def,'g:=jsonb_build_object(''activity'',a.row_id,', 'amount:=round((case when unit_billing then quantity else hours end)*rate,2);
    if amount<=0 then raise exception ''invalid_gefen_billing_values''; end if;
    g:=jsonb_build_object(''activity'',a.row_id,');
  def:=replace(def,'part_amount:=round(amount*cumulative/weight,2)-round(amount*previous/weight,2);', 'if unit_billing then
        part_amount:=round(part_count*rate,2);
      else
        part_amount:=round(amount*cumulative/weight,2)-round(amount*previous/weight,2);
      end if;');
  -- Allocate cent rounding consistently across periods by cumulative unit count.
  def:=replace(def,'part_amount:=round(part_count*rate,2);','part_amount:=round(rate*(select sum(jsonb_array_length(x->''unbilledSlots'')) from jsonb_array_elements(source_rows) x where x->>''period''<=r->>''period''),2)
          -round(rate*coalesce((select sum(jsonb_array_length(x->''unbilledSlots'')) from jsonb_array_elements(source_rows) x where x->>''period''<r->>''period''),0),2);');
  def:=replace(def,'''hourly_rate_snapshot'',rate,''unit_price_snapshot'',rate','''hourly_rate_snapshot'',case when unit_billing then null else rate end,''unit_price_snapshot'',rate');
  if def=original or position('unit_billing boolean' in def)=0 or position('if not unit_billing and hours<=0' in def)=0
    or position('case when unit_billing then quantity else hours end' in def)=0
    or position('if unit_billing then' in def)=0 or position('case when unit_billing then null else rate end' in def)=0
    or position('amount:=round(hours*rate,2)' in def)>0 then raise exception 'unexpected_gefen_quote_definition'; end if;
  execute def;
end $migration$;
notify pgrst,'reload schema';
