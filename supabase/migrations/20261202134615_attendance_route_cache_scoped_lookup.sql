set local lock_timeout = '3s';

-- Let the planner combine indexes for scoped route lookups.
create index if not exists attendance_route_cache_origin_address_idx
  on public.scheduling_travel_cache (lower(regexp_replace(btrim(origin_address),'\s+',' ','g')));
create index if not exists attendance_route_cache_destination_address_idx
  on public.scheduling_travel_cache (lower(regexp_replace(btrim(destination_address),'\s+',' ','g')));

do $migration$
declare
  definition text := pg_get_functiondef('public.get_payroll_attendance_route_cache(bigint[],date,date)'::regprocedure);
  old_routes constant text := $old$  ), routes as (
    select c.*,coalesce(c.origin_school_id,o.school_id) resolved_origin_school_id,
      coalesce(c.destination_school_id,d.school_id) resolved_destination_school_id
    from public.scheduling_travel_cache c
    left join unique_aliases o on o.address=lower(regexp_replace(btrim(c.origin_address),'\s+',' ','g'))
    left join unique_aliases d on d.address=lower(regexp_replace(btrim(c.destination_address),'\s+',' ','g'))
    where c.origin_instructor_emp_id in(select emp_id from reports)
      or (c.origin_school_id in(select school_id from scope_schools)
        and c.destination_school_id in(select school_id from scope_schools))
      or lower(regexp_replace(btrim(c.origin_address),'\s+',' ','g')) in(select address from personal_addresses)
      or lower(regexp_replace(btrim(c.destination_address),'\s+',' ','g')) in(select address from personal_addresses)
      or (lower(regexp_replace(btrim(c.origin_address),'\s+',' ','g')) in(select address from location_addresses)
        and lower(regexp_replace(btrim(c.destination_address),'\s+',' ','g')) in(select address from location_addresses))
  )$old$;
  new_routes constant text := $new$  ), routes as (
    select c.*,coalesce(c.origin_school_id,o.school_id) resolved_origin_school_id,
      coalesce(c.destination_school_id,d.school_id) resolved_destination_school_id
    from public.scheduling_travel_cache c
    left join unique_aliases o on o.address=lower(regexp_replace(btrim(c.origin_address),'\s+',' ','g'))
    left join unique_aliases d on d.address=lower(regexp_replace(btrim(c.destination_address),'\s+',' ','g'))
    where c.origin_instructor_emp_id = any(array(select emp_id from reports))
      or (c.origin_school_id = any(array(select school_id from scope_schools))
        and c.destination_school_id = any(array(select school_id from scope_schools)))
      or lower(regexp_replace(btrim(c.origin_address),'\s+',' ','g')) = any(array(select address from personal_addresses))
      or lower(regexp_replace(btrim(c.destination_address),'\s+',' ','g')) = any(array(select address from personal_addresses))
      or (lower(regexp_replace(btrim(c.origin_address),'\s+',' ','g')) = any(array(select address from location_addresses))
        and lower(regexp_replace(btrim(c.destination_address),'\s+',' ','g')) = any(array(select address from location_addresses)))
  )$new$;
begin
  if strpos(definition,new_routes)>0 then return; end if;
  if strpos(definition,old_routes)=0 then
    raise exception 'Unexpected get_payroll_attendance_route_cache definition';
  end if;
  execute replace(definition,old_routes,new_routes);
end;
$migration$;
