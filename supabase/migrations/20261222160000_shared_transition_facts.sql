-- Same route facts for reviewed edits, manual confirmation and strict draft/agent checks.
-- Cache only the last directed pair inside one invocation. A fresh commit always
-- reads the current route. Gap, availability and approval remain per meeting.
create function scheduling_manual_private.route_facts(src text,dst text,
  out km numeric,out needed integer,out manager boolean,out distant boolean,out forbidden boolean)
language plpgsql stable set search_path='' as $$
declare minutes integer;
begin
  select r.distance_km,r.duration_minutes into km,minutes
    from public.scheduling_cached_travel_route(src,dst) r limit 1;
  if km is null or minutes is null then return; end if;
  needed:=minutes+public.scheduling_transition_buffer_minutes(km);
  manager:=km>20;
  distant:=km>30;
  forbidden:=km>45;
end $$;
revoke all on function scheduling_manual_private.route_facts(text,text) from public,anon,authenticated;

do $upgrade$
declare
  manual text:=pg_get_functiondef('scheduling_manual_private.checks_with_snapshot(jsonb,public.activities,bigint,jsonb,date)'::regprocedure);
  strict_fn text:=pg_get_functiondef('public.scheduling_manual_assignment_hard_violations(text,bigint)'::regprocedure);
  pair text;
  lookup text;
  vars constant text:='last_route text[]; trip record; ';
begin
  if strpos(manual,'transition_approval boolean:=false;')=0 or
     strpos(strict_fn,'required_km numeric;')=0 then raise exception 'unexpected_route_declarations'; end if;
  manual:=replace(manual,'transition_approval boolean:=false;',vars||'transition_approval boolean:=false;');
  manual:=replace(manual,$old$km:=public.scheduling_cached_travel_distance_km(route_from,route_to);
      mins:=public.scheduling_cached_travel_minutes(route_from,route_to);
      if km is null or mins is null then$old$,$new$if last_route is distinct from array[route_from,route_to] then
        select * into trip from scheduling_manual_private.route_facts(route_from,route_to);
        last_route:=array[route_from,route_to];
      end if;
      km:=trip.km;
      if trip.needed is null then$new$);
  manual:=replace(manual,'mins+public.scheduling_transition_buffer_minutes(km)','trip.needed');
  manual:=replace(manual,'if km>20 then transition_approval:=true; end if; if km>30 then',
    'if trip.manager then transition_approval:=true; end if; if trip.distant then');
  if strpos(manual,'if trip.needed is null')=0 or strpos(manual,'if trip.manager')=0
    or strpos(manual,'if gap<trip.needed')=0 or strpos(manual,'scheduling_cached_travel_minutes(')>0
    then raise exception 'unexpected_manual_route_policy'; end if;

  strict_fn:=replace(strict_fn,'required_km numeric;',vars);
  strict_fn:=replace(strict_fn,'required_minutes integer;','');
  foreach pair in array array['previous_location, target_location','target_location, next_location'] loop
    lookup:='required_km := public.scheduling_cached_travel_distance_km('||pair||');
      required_minutes := public.scheduling_cached_travel_minutes('||pair||');
      if required_km is null or required_minutes is null then';
    if strpos(strict_fn,lookup)=0 then raise exception 'unexpected_strict_lookup'; end if;
    strict_fn:=replace(strict_fn,lookup,format($new$if last_route is distinct from array[%1$s] then
        select * into trip from scheduling_manual_private.route_facts(%1$s);
        last_route:=array[%1$s];
      end if;
      if trip.needed is null then$new$,pair));
  end loop;
  strict_fn:=replace(strict_fn,'required_minutes + public.scheduling_transition_buffer_minutes(required_km)','trip.needed');
  strict_fn:=replace(strict_fn,'required_km > 45','trip.forbidden');
  strict_fn:=replace(strict_fn,'required_km > 30','trip.distant');
  if strict_fn ~ 'required_(km|minutes)' or strpos(strict_fn,'gap_minutes < trip.needed')=0
    or strpos(strict_fn,'and trip.forbidden')=0 or strpos(strict_fn,'and trip.distant')=0
    then raise exception 'unexpected_strict_route_policy'; end if;
  execute manual;
  execute strict_fn;
end $upgrade$;
