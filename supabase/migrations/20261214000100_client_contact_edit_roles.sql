-- Editing existing records is independent of ownership. Creation/import and
-- archive/restore/merge still use the original owner checks.
create function public.can_update_client_contacts() returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select from public.users u where u.auth_user_id=auth.uid() and u.is_active
      and u.role in ('admin','finance','operation_manager','business_development_manager','activities_manager')
  )
$$;
revoke all on function public.can_update_client_contacts() from public,anon;
grant execute on function public.can_update_client_contacts() to authenticated;

-- The RPC writes recipient and school details and adds email rows.
-- Direct email updates still require the existing is_primary column grant.
-- Direct directory patches cannot change associations or status.
alter policy client_owner_update on public.contacts_schools
  using (public.can_update_client_contacts() and not public.client_contact_archived('contacts_schools:'||id))
  with check (public.can_update_client_contacts());
alter policy client_owner_edit on public.contacts_schools using (public.can_update_client_contacts());
alter policy client_email_read on public.contact_emails using (public.can_update_client_contacts());
alter policy client_owner_update on public.contact_emails
  using (public.can_update_client_contacts() and active and not public.client_contact_archived('contacts_schools:'||contact_id))
  with check (public.can_update_client_contacts() and active and is_primary);
alter policy client_owner_email on public.contact_emails using (public.can_update_client_contacts());

-- Retain the original duplicate, archive, locking and history rules. Fail
-- migration on drift instead of silently installing only part of the checks.
do $migration$
declare
  d text;
  owner_check constant text := 'if not public.can_manage_client_contacts() then';
  guard_check constant text := $old$and not public.can_manage_client_contacts() then
   raise exception 'client_contact_write_not_allowed' using errcode='42501';
 end if;$old$;
  anchor constant text := '-- For proposal-only contacts';
begin
  -- A direct primary switch first demotes the previous primary in a
  -- nested UPDATE. Repair only after the outer statement promotes its row.
  d := pg_get_functiondef('public.sync_contact_primary_email_from_contact_emails()'::regprocedure);
  if strpos(d,'if coalesce(current_setting(''app.skip_contact_primary_email_repair''')=0
    then raise exception 'unexpected email sync trigger'; end if;
  execute replace(d,'if coalesce(current_setting(''app.skip_contact_primary_email_repair''',
    $sync$if tg_op='UPDATE' and pg_trigger_depth()>1 and old.is_primary and not new.is_primary then
    return null;
  end if;
  if coalesce(current_setting('app.skip_contact_primary_email_repair'$sync$);

  d := pg_get_functiondef('public.guard_contact_source()'::regprocedure);
  if strpos(d,guard_check)=0 then raise exception 'unexpected contact guard'; end if;
  execute replace(d,guard_check,$guard$then
    if tg_op='UPDATE' and tg_table_name='contacts_schools' and
       (to_jsonb(new)-array['contact_name','contact_role','mobile','phone','email','address','notes','updated_at'])
       is not distinct from
       (to_jsonb(old)-array['contact_name','contact_role','mobile','phone','email','address','notes','updated_at']) then
      if not public.can_update_client_contacts() or public.client_contact_archived('contacts_schools:'||new.id)
        then raise exception 'contact_forbidden' using errcode='42501'; end if;
    elsif tg_table_name='contact_emails' and public.can_update_client_contacts() then
      if public.client_contact_archived('contacts_schools:'||new.contact_id) then
        raise exception 'restore_contact_first' using errcode='42501';
      end if;
    elsif tg_op='UPDATE' and tg_table_name in ('schools','finance_school_invoice_recipients')
      and public.can_update_client_contacts() then
      if public.client_contact_archived(tg_table_name||':'||coalesce(to_jsonb(new)->>'school_id',to_jsonb(new)->>'id')) then
        raise exception 'restore_contact_first' using errcode='42501';
      end if;
    elsif not public.can_manage_client_contacts() then
      raise exception 'client_contact_write_not_allowed' using errcode='42501';
    end if;
  end if;$guard$);

  d := pg_get_functiondef('public.client_contact_snapshot(text)'::regprocedure);
  if strpos(d,owner_check)=0 then raise exception 'unexpected contact snapshot'; end if;
  execute replace(d,owner_check,'if not (public.can_manage_client_contacts() or public.can_update_client_contacts()) then');

  d := pg_get_functiondef('public.manage_client_contact(text,text,jsonb,text)'::regprocedure);
  if strpos(d,owner_check)=0 or strpos(d,anchor)=0 then raise exception 'unexpected contact RPC'; end if;
  d := replace(d,owner_check,$permission$
  if not (case when p_action='edit' then public.can_update_client_contacts()
          else public.can_manage_client_contacts() end) then$permission$);
  execute replace(d,anchor,$edit$
  if t='contacts_schools' and p_action='edit' then
    if p_fields ? 'email' and e is not null and e is distinct from a->>'email'
      and e !~ '^[^[:space:]@,]+@[^[:space:]@,]+[.][^[:space:]@,]+$' then
      raise exception 'invalid_contact_email';
    end if;
    if p_fields ? 'address' or p_fields ? 'notes' then
      update public.contacts_schools set
        address=case when p_fields ? 'address' then nullif(btrim(p_fields->>'address'),'') else address end,
        notes=case when p_fields ? 'notes' then nullif(btrim(p_fields->>'notes'),'') else notes end
      where id=i::bigint;
    end if;
    -- Add only. Never delete or detach existing email history.
    for k in select distinct lower(btrim(value)) from jsonb_array_elements_text(p_fields->'additional_emails') loop
      if k is null or k !~ '^[^[:space:]@,]+@[^[:space:]@,]+[.][^[:space:]@,]+$' then
        raise exception 'invalid_contact_email';
      end if;
      insert into public.contact_emails(contact_id,email,is_primary,source,active)
        values(i::bigint,k,false,'dashboard',true)
        on conflict (contact_id,lower(btrim(email))) do nothing;
      if not found and exists(select from public.contact_emails ce
        where ce.contact_id=i::bigint and lower(btrim(ce.email))=k and not ce.active) then
        raise exception 'inactive_contact_email';
      end if;
    end loop;
  end if;
  $edit$ || anchor);
end
$migration$;
notify pgrst,'reload schema';
