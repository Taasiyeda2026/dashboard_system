create or replace function public.can_manage_client_contacts() returns boolean
language sql stable security definer set search_path = '' as $$
 select exists(select from public.users u where u.auth_user_id=auth.uid() and u.is_active and
   (u.user_id::text,u.auth_user_id) in (
   ('8000','e9ca304a-4e66-4774-830e-14f1318c4908'::uuid),
   ('7000','aa746ea4-d93e-4df6-bee8-28a87241b68b'::uuid)))
$$;
revoke all on function public.can_manage_client_contacts() from public;
grant execute on function public.can_manage_client_contacts() to authenticated;
-- Contact state is independent of historical proposal, dispatch and invoice snapshots.
create table public.client_contact_state (
  ref text primary key,
  school_id bigint, authority_id bigint, scope_name text,
  archived boolean not null default false,
  merged_into text references public.client_contact_state(ref),
  fields jsonb not null default '{}',
  channels jsonb not null default '[]',
  previous_active text,
  changed_by uuid not null default auth.uid(),
  changed_at timestamptz not null default now()
);
create index client_contact_scope on public.client_contact_state(school_id,authority_id);
alter table public.client_contact_state enable row level security;
revoke all on public.client_contact_state from public,anon,authenticated;
grant select on public.client_contact_state to authenticated;
create policy client_state_read on public.client_contact_state for select to authenticated using (
 public.can_manage_client_contacts() or (not archived and case split_part(ref,':',1)
 when 'contacts_schools' then exists(select from public.contacts_schools c where c.id=split_part(ref,':',2)::bigint)
 when 'schools' then exists(select from public.schools s where s.id=split_part(ref,':',2)::bigint)
 when 'proposal_row' then exists(select from public.proposals_agreements p where p.id=split_part(ref,':',2)::uuid)
 when 'finance_school_invoice_recipients' then exists(select from public.finance_school_invoice_recipients r where r.school_id=split_part(ref,':',2)::bigint)
 else false end));

-- Only expose a boolean tombstone, including for proposal snapshots.
create function public.client_contact_archived(p_ref text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.client_contact_state where ref=p_ref and archived)
$$;
revoke all on function public.client_contact_archived(text) from public,anon;
grant execute on function public.client_contact_archived(text) to authenticated,service_role;

do $$
declare t text;
begin
 foreach t in array array['contacts_schools','contact_emails','finance_school_invoice_recipients'] loop
   execute format('revoke delete,truncate on public.%I from authenticated,anon',t);
   execute format('create policy client_owner_insert on public.%I as restrictive for insert to authenticated with check(public.can_manage_client_contacts())',t);
   execute format('create policy client_owner_update on public.%I as restrictive for update to authenticated using(public.can_manage_client_contacts()) with check(public.can_manage_client_contacts())',t);
   execute format('create policy client_no_delete on public.%I as restrictive for delete to authenticated using(false)',t);
 end loop;
end $$;
create policy client_owner_add on public.contacts_schools for insert to authenticated with check(public.can_manage_client_contacts());
create policy client_owner_edit on public.contacts_schools for update to authenticated using(public.can_manage_client_contacts());
grant insert,update on public.contacts_schools to authenticated;
create policy client_owner_email on public.contact_emails for update to authenticated using(public.can_manage_client_contacts());
grant update(is_primary) on public.contact_emails to authenticated;
-- Restrict the added column-level read grant to the two owners.
create policy client_email_read on public.contact_emails as restrictive for select to authenticated using(public.can_manage_client_contacts());
grant select(id,is_primary) on public.contact_emails to authenticated;

create policy client_active_recipient on public.finance_school_invoice_recipients as restrictive for select to authenticated
 using (not public.client_contact_archived('finance_school_invoice_recipients:'||school_id)
 and (contact_id is null or not public.client_contact_archived('contacts_schools:'||contact_id)));

-- Guard legacy SECURITY DEFINER entry points without copying or replacing their business rules.
do $$
declare f regprocedure; d text;
begin
 foreach f in array array['public.apply_contact_import_batch(uuid)'::regprocedure,
 'public.ensure_contact_school_from_proposal(text,text,text,text,text,text,text,text,text,text,text,bigint,bigint,bigint)'::regprocedure] loop
   d:=pg_get_functiondef(f);
   if d !~* E'\nbegin\n' then raise exception 'unexpected contact routine %',f; end if;
   execute regexp_replace(d,E'\nbegin\n', E'\nbegin\n if not public.can_manage_client_contacts() then raise exception ''client_contact_write_not_allowed'' using errcode=''42501''; end if;\n','i');
 end loop;
end $$;

create function public.guard_contact_source() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then raise exception 'archive_contact_instead' using errcode='42501'; end if;
 if tg_table_name='schools' then
   if tg_op='UPDATE' and (new.principal_name,new.school_phone) is not distinct from (old.principal_name,old.school_phone) then return new; end if;
   if tg_op='INSERT' and nullif(btrim(concat(new.principal_name,new.school_phone)),'') is null then return new; end if;
 end if;
 if (auth.uid() is not null or current_setting('role',true) in ('authenticated','anon','service_role')) and not public.can_manage_client_contacts() then
   raise exception 'client_contact_write_not_allowed' using errcode='42501';
 end if;
 if tg_table_name='contacts_schools' then
   if tg_op='INSERT' and nullif(btrim(new.contact_name),'') is not null and new.school_id is not null then
     perform pg_advisory_xact_lock(hashtextextended(new.school_id||':'||lower(btrim(new.contact_name)),0));
     if exists(select from public.contacts_schools c where c.school_id=new.school_id
       and lower(btrim(c.contact_name))=lower(btrim(new.contact_name))
       and (c.authority,c.school) is distinct from (new.authority,new.school)
       and (nullif(c.mobile,'')=new.mobile or lower(nullif(c.email,''))=lower(new.email))) then
       raise exception 'duplicate_school_contact' using errcode='23505';
     end if;
   end if;
   if public.client_contact_archived('contacts_schools:'||new.id) and new.active is distinct from 'לא פעיל' then
     raise exception 'restore_contact_first';
   end if;
 end if;
 return new;
end $$;
revoke all on function public.guard_contact_source() from public;
create trigger contact_guard before insert or update or delete on public.contacts_schools for each row execute function public.guard_contact_source();
create trigger recipient_guard before insert or update or delete on public.finance_school_invoice_recipients for each row execute function public.guard_contact_source();
create trigger school_contact_guard before insert or update of principal_name,school_phone on public.schools for each row execute function public.guard_contact_source();
create trigger email_guard before insert or update on public.contact_emails for each row execute function public.guard_contact_source();

-- Keep the current catalog projection and exclude archived sources in all pickers.
do $$
declare d text:=pg_get_viewdef('public.contacts_unified_view'::regclass,true);
begin
 execute 'create or replace view public.contacts_unified_view as select v.* from ('||rtrim(d,'; ')||
 ') v where not public.client_contact_archived(v.source_table||'':''||v.source_id)';
end $$;

-- Retain invoice mappings. Only future recipient resolution skips archived recipients.
do $$
declare d text:=pg_get_functiondef('finance_private.payer_recipients(text[],text,bigint,uuid,text)'::regprocedure);
 needle text:='from public.finance_school_invoice_recipients r';
begin
 if strpos(d,needle)=0 then raise exception 'unexpected recipient resolver'; end if;
 execute replace(d,needle,'from (select * from public.finance_school_invoice_recipients where not public.client_contact_archived(''finance_school_invoice_recipients:''||school_id)) r');
end $$;

-- Resolve each source by its own typed primary key. Never infer an id from a name.
create function public.client_contact_snapshot(k text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v jsonb; i text:=split_part(k,':',2); s public.client_contact_state;
begin
 if not public.can_manage_client_contacts() then raise exception 'contact_forbidden' using errcode='42501'; end if;
 case split_part(k,':',1)
 when 'contacts_schools' then
   select jsonb_build_object('ref','contacts_schools:'||c.id,'school_id',c.school_id,'authority_id',c.authority_id,
     'scope_name',lower(btrim(coalesce(nullif(c.school,''),nullif(c.client_name,''),c.authority))),
     'contact_name',c.contact_name,'contact_role',c.contact_role,'mobile',c.mobile,'phone',c.phone,'email',c.email,'active',c.active,
     'emails',(select jsonb_agg(e.email) from public.contact_emails e where e.contact_id=c.id and e.active))
     into v from public.contacts_schools c where c.id=i::bigint for update;
 when 'schools' then
   select jsonb_build_object('ref','schools:'||id,'school_id',id,'authority_id',authority_id,'contact_name',principal_name,
     'phone',school_phone,'contact_role','מנהל/ת בית ספר') into v from public.schools where id=i::bigint for update;
 when 'proposal_row' then
   select jsonb_build_object('ref','proposal_row:'||id,'school_id',school_id,'authority_id',authority_id,
     'scope_name',lower(btrim(coalesce(nullif(school_framework,''),nullif(client_name,''),client_authority))),'contact_name',contact_name,
     'contact_role',contact_role,'phone',phone,'email',email) into v from public.proposals_agreements
     where id=i::uuid and contact_school_id is null for update;
 when 'finance_school_invoice_recipients' then
   select jsonb_build_object('ref','finance_school_invoice_recipients:'||r.school_id,'school_id',r.school_id,'authority_id',sc.authority_id,
    'contact_name',r.recipient_name,'mobile',r.recipient_mobile,'email',r.recipient_email,'contact_role','מנהלן/ית')
    into v from public.finance_school_invoice_recipients r join public.schools sc on sc.id=r.school_id where r.school_id=i::bigint for update of r;
 else raise exception 'invalid_contact_source';
 end case;
 if v->>'ref' is distinct from k or v is null then raise exception 'contact_not_found'; end if;
 select * into s from public.client_contact_state where ref=k;
 return v||coalesce(s.fields,'{}')||jsonb_build_object('channels',coalesce(s.channels,'[]'));
end $$;
revoke all on function public.client_contact_snapshot(text) from public,anon,authenticated;
create function public.manage_client_contact(p_action text,p_ref text,p_fields jsonb default '{}',p_duplicate text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 a jsonb; b jsonb; f jsonb; k text; t text:=split_part(p_ref,':',1); i text:=split_part(p_ref,':',2);
 n text; m text; ph text; e text; role_name text; extras jsonb;
begin
 if not public.can_manage_client_contacts() then raise exception 'contact_forbidden' using errcode='42501'; end if;
 if p_action is null or p_action not in ('archive','restore','edit','merge') or p_ref is null then raise exception 'invalid_action'; end if;
 -- Serialize changes to the same pair in a deterministic order, including reversed merges.
 for k in select distinct x from unnest(array[p_ref,p_duplicate]) x where x is not null order by x loop
   perform pg_advisory_xact_lock(hashtextextended(k,0));
 end loop;
 a:=public.client_contact_snapshot(p_ref);
 if p_action='restore' then
   update public.client_contact_state set archived=false,merged_into=null,changed_at=now(),changed_by=auth.uid()
     where ref=p_ref and archived;
   if not found then raise exception 'not_archived'; end if;
   if t='contacts_schools' then
     update public.client_contact_state set fields=case when a->>'contact_name' is distinct from
       (select contact_name from public.contacts_schools where id=i::bigint)
       then jsonb_build_object('contact_name',a->>'contact_name') else '{}' end where ref=p_ref;
   end if;
   if t='contacts_schools' then
     update public.contacts_schools set active=(select previous_active from public.client_contact_state where ref=p_ref) where id=i::bigint;
   end if;
   return a;
 end if;
 if public.client_contact_archived(p_ref) then raise exception 'restore_contact_first'; end if;
 insert into public.client_contact_state(ref,school_id,authority_id)
   values(p_ref,(a->>'school_id')::bigint,(a->>'authority_id')::bigint) on conflict do nothing;
 if p_action='merge' then
   if p_duplicate is null or p_duplicate=p_ref or public.client_contact_archived(p_duplicate) then raise exception 'invalid_duplicate'; end if;
   b:=public.client_contact_snapshot(p_duplicate);
   if (a->>'school_id' is null and a->>'authority_id' is null and nullif(a->>'scope_name','') is null)
      or (a->>'school_id' is null and a->>'scope_name' is distinct from b->>'scope_name') or
      coalesce('s'||(a->>'school_id'),'a'||(a->>'authority_id')) is distinct from
      coalesce('s'||(b->>'school_id'),'a'||(b->>'authority_id')) then raise exception 'different_clients'; end if;
 elsif p_action='archive' then b:=a;
 end if;
 if b is not null then
   k:=b->>'ref';
   insert into public.client_contact_state(ref,school_id,authority_id,scope_name,archived,merged_into,previous_active,fields)
   values(k,(b->>'school_id')::bigint,(b->>'authority_id')::bigint,b->>'scope_name',true,
     case when p_action='merge' then p_ref end,b->>'active',b-'channels'-'ref'-'school_id'-'authority_id'-'active')
   on conflict(ref) do update set archived=true,scope_name=excluded.scope_name,merged_into=excluded.merged_into,previous_active=excluded.previous_active,
     fields=excluded.fields,changed_by=auth.uid(),changed_at=now();
   if split_part(k,':',1)='contacts_schools' then
     update public.contacts_schools set active='לא פעיל' where id=split_part(k,':',2)::bigint;
   end if;
   if p_action='archive' then return b; end if;
 end if;
 f:=a||coalesce(p_fields,'{}');
 n:=nullif(btrim(f->>'contact_name'),''); m:=nullif(btrim(f->>'mobile'),'');
 ph:=nullif(btrim(f->>'phone'),''); e:=nullif(btrim(f->>'email'),''); role_name:=nullif(btrim(f->>'contact_role'),'');
 if n is null then raise exception 'contact_name_required'; end if;
 if t='finance_school_invoice_recipients' and e is null then raise exception 'recipient_email_required'; end if;
 select coalesce(jsonb_agg(distinct val),'[]') into extras from jsonb_array_elements_text(
   coalesce(a->'channels','[]')||coalesce(b->'channels','[]')||
   coalesce(nullif(a->'emails','null'),'[]')||coalesce(nullif(b->'emails','null'),'[]')||
   jsonb_build_array(a->>'mobile',a->>'phone',a->>'email',b->>'mobile',b->>'phone',b->>'email')) val
   where nullif(btrim(val),'') is not null and val<>all(array[coalesce(m,''),coalesce(ph,''),coalesce(e,'')]);
 f:=jsonb_build_object('contact_name',n,'contact_role',role_name,'phone',ph,'mobile',m,'email',e);
 if t='contacts_schools' then
   -- The original (authority,school,name) unique key includes archived rows.
   -- Preserve that historical key if the chosen name belongs to the duplicate.
   if (p_action='edit' and n=a->>'contact_name' and
       (select contact_name is distinct from n from public.contacts_schools where id=i::bigint)) or
      (p_action='merge' and split_part(p_duplicate,':',1)='contacts_schools' and
      exists(select from public.contacts_schools c join public.contacts_schools d
        on c.authority=d.authority and c.school=d.school where c.id=i::bigint and
        d.id::text=split_part(p_duplicate,':',2) and d.contact_name=n)) then
     update public.contacts_schools set contact_role=role_name,mobile=m,phone=ph,email=e where id=i::bigint;
     f:=jsonb_build_object('contact_name',n);
   else
   update public.contacts_schools set contact_name=n,contact_role=role_name,mobile=m,phone=ph,email=e where id=i::bigint;
   f:='{}';
   end if;
 elsif t='schools' then
   update public.schools set principal_name=n,school_phone=coalesce(ph,m) where id=i::bigint;
   f:=f-'contact_name';
 elsif t='finance_school_invoice_recipients' then
   update public.finance_school_invoice_recipients set recipient_name=n,recipient_email=e,recipient_mobile=m,updated_at=now() where school_id=i::bigint;
   f:=f-'contact_name'-'email'-'mobile';
 end if;
 -- For proposal-only contacts the edited fields are an overlay on the immutable proposal.
 update public.client_contact_state set fields=f,channels=extras,changed_by=auth.uid(),changed_at=now() where ref=p_ref;
 return public.client_contact_snapshot(p_ref);
end $$;
revoke all on function public.manage_client_contact(text,text,jsonb,text) from public,anon;
grant execute on function public.manage_client_contact(text,text,jsonb,text) to authenticated;

create or replace function public.save_client_file_contact(p_source_table text,p_source_id bigint,p_contact_name text,
 p_contact_role text default null,p_phone text default null,p_mobile text default null,p_email text default null)
returns jsonb language sql security invoker set search_path='' as $$
 select public.manage_client_contact('edit',p_source_table||':'||p_source_id,
 jsonb_build_object('contact_name',p_contact_name,'contact_role',p_contact_role,'phone',p_phone,'mobile',p_mobile,'email',p_email))
$$;

-- Only read records visible to the caller. Preserve the catalog's existing access rules.
create function public.client_file_contacts(p_school bigint,p_authority bigint,p_proposals uuid[] default '{}',p_label text default null)
returns jsonb language sql stable security invoker set search_path='' as $$
 with sources as (
 select source_table||':'||source_id ref,contact_name,contact_role,phone,mobile,email,emails,null::bigint linked_id
 from public.contacts_unified_view where nullif(btrim(contact_name),'') is not null and
 (case when p_school is not null then school_id=p_school else school_id is null and authority_id is not distinct from p_authority
   and (p_authority is not null and nullif(btrim(school),'') is null and client_type is distinct from 'other'
    or lower(btrim(coalesce(nullif(school,''),nullif(client_name,''),authority)))=lower(btrim(p_label))) end)
 union all
 select 'proposal_row:'||p.id,p.contact_name,p.contact_role,p.phone,null,p.email,'[]'::jsonb,null::bigint
 from public.proposals_agreements p where p.id=any(p_proposals) and p.contact_school_id is null and
 nullif(btrim(p.contact_name),'') is not null and not public.client_contact_archived('proposal_row:'||p.id)
 union all
 select 'finance_school_invoice_recipients:'||r.school_id,r.recipient_name,'מנהלן/ית',null,r.recipient_mobile,r.recipient_email,'[]'::jsonb,r.contact_id
 from public.finance_school_invoice_recipients r where r.school_id=p_school and
 not public.client_contact_archived('finance_school_invoice_recipients:'||r.school_id)
 ), result as (
 select to_jsonb(s)||coalesce(st.fields,'{}')||jsonb_build_object('channels',coalesce(st.channels,'[]')) item
 from sources s left join public.client_contact_state st using(ref)
 union all
 select fields||jsonb_build_object('ref',ref,'archived',true,'channels',channels) from public.client_contact_state
 where archived and public.can_manage_client_contacts() and
 (case when p_school is not null then school_id=p_school else school_id is null and authority_id is not distinct from p_authority
   and (p_authority is not null or scope_name=lower(btrim(p_label))) end)
 )
 select coalesce(jsonb_agg(item order by item->>'contact_name',item->>'ref'),'[]') from result
$$;
revoke all on function public.client_file_contacts(bigint,bigint,uuid[],text) from public,anon;
grant execute on function public.client_file_contacts(bigint,bigint,uuid[],text) to authenticated;

-- Linked history can still be read and updated. Do not accept a new association to an archive.
create function public.check_new_activity_contact() returns trigger language plpgsql set search_path='' as $$
begin
 if new.school_contact_id is not null and (tg_op='INSERT' or new.school_contact_id is distinct from old.school_contact_id)
   and public.client_contact_archived('contacts_schools:'||new.school_contact_id) then
   raise exception 'archived_activity_contact';
 end if;
 return new;
end $$;
create trigger check_new_activity_contact before insert or update of school_contact_id on public.activities
 for each row execute function public.check_new_activity_contact();
notify pgrst,'reload schema';
