-- Both client file and activity drawer insert directly into the directory.
-- Keep import, proposal upsert, merge and lifecycle RPCs owner-only.
create function public.can_create_client_contacts() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.can_manage_client_contacts() or exists (
    select from public.users u
    where u.auth_user_id = auth.uid() and u.is_active
      and u.user_id = '6000' and u.role = 'operation_manager'
      and u.auth_user_id = '906c2fe3-be9e-4264-9ded-ab493482d2a8'::uuid
  )
$$;
revoke all on function public.can_create_client_contacts() from public, anon;
grant execute on function public.can_create_client_contacts() to authenticated;

alter policy client_owner_insert on public.contacts_schools
  with check (public.can_create_client_contacts());
alter policy client_owner_add on public.contacts_schools
  with check (public.can_create_client_contacts());

-- Narrow just the fallback permission check, retaining duplicate and archive checks.
do $migration$
declare
  d text := pg_get_functiondef('public.guard_contact_source()'::regprocedure);
  anchor constant text := 'elsif not public.can_manage_client_contacts() then';
begin
  if array_length(string_to_array(d, anchor), 1) is distinct from 2 then
    raise exception 'unexpected contact guard';
  end if;
  execute replace(d, anchor, $guard$elsif not (case
      when tg_op='INSERT' and tg_table_name='contacts_schools'
        then public.can_create_client_contacts()
      else public.can_manage_client_contacts() end) then$guard$);
end $migration$;
