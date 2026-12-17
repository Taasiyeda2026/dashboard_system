-- Existing numeric FKs remain authoritative. Only non-contacts_schools sources
-- need a qualified reference. No backfill, copy of the directory, or grants.
alter table public.activities add column client_contact_ref text,
  add constraint activity_contact_source check (client_contact_ref is null or school_contact_id is null);
alter table public.proposals_agreements add column client_contact_ref text,
  add constraint proposal_contact_source check (client_contact_ref is null or contact_school_id is null);
alter table public.feedback_recipients add column client_contact_ref text;
alter table public.feedback_staff_auto_outbox add column client_contact_ref text,
  alter column contact_id drop not null,
  add constraint outbox_contact_source check (num_nonnulls(contact_id,client_contact_ref)=1);
alter table public.feedback_staff_auto_attempts add column client_contact_ref text,
  alter column contact_id drop not null,
  add constraint attempt_contact_source check (num_nonnulls(contact_id,client_contact_ref)=1);

-- Retain the view's existing columns, owner, access and document snapshots.
do $$
declare src text := pg_get_viewdef('public.proposals_agreements_directory_view'::regclass);
begin
  if position(' AS has_approval_signature' in src)=0 then raise exception 'Unexpected proposal projection'; end if;
  execute 'create or replace view public.proposals_agreements_directory_view as ' ||
    replace(src,' AS has_approval_signature',' AS has_approval_signature, pa.client_contact_ref');
end $$;

-- Only existing privileged feedback routines consume this projection. Restrict
-- the rows before resolving details. Keep the primary path a simple keyed join.
create view private.activity_selected_contact with (security_invoker=true) as
with virtual as materialized (
  select row_id,client_contact_ref,school_id,authority_id,school,authority
  from public.activities where client_contact_ref is not null
), choices as (
  select a.row_id, a.school_contact_id id, a.client_contact_ref,
    'contacts_schools:'||c.id ref,c.contact_name,c.contact_role,c.phone,c.mobile,c.email
  from public.activities a join public.contacts_schools c on c.id=a.school_contact_id
  where lower(btrim(coalesce(c.active,'yes'))) not in ('לא פעיל','no','0','false')
    and (case when a.school_id is not null then c.school_id=a.school_id
      else nullif(btrim(a.authority),'')=btrim(c.authority)
        and coalesce(btrim(a.school),'')=coalesce(btrim(c.school),'') end)
  union all
  select a.row_id,null::bigint,a.client_contact_ref,a.client_contact_ref,
    s.principal_name,'מנהל/ת בית ספר',s.school_phone,null,null
  from virtual a join public.schools s on s.id=a.school_id
  where a.client_contact_ref='schools:'||s.id
    and lower(btrim(coalesce(s.active,'yes'))) not in ('לא פעיל','no','0','false')
  union all
  select a.row_id,null::bigint,a.client_contact_ref,a.client_contact_ref,
    p.contact_name,p.contact_role,p.phone,null,p.email
  from virtual a join public.proposals_agreements p
    on a.client_contact_ref='proposal_row:'||p.id
  where a.client_contact_ref is not null and p.archived_at is null
    and p.contact_school_id is null and p.client_contact_ref is null
    and (a.school_id=p.school_id or (a.school_id is null and p.school_id is null
      and a.authority_id=p.authority_id and nullif(btrim(a.authority),'')=btrim(p.client_authority)
      and coalesce(btrim(a.school),'')=coalesce(btrim(p.school_framework),'')))
  union all
  select a.row_id,null::bigint,a.client_contact_ref,a.client_contact_ref,
    r.recipient_name,'מנהלן/ית',null,r.recipient_mobile,r.recipient_email
  from virtual a join public.finance_school_invoice_recipients r on r.school_id=a.school_id
  where a.client_contact_ref='finance_school_invoice_recipients:'||r.school_id
    and (r.contact_id is null or not public.client_contact_archived('contacts_schools:'||r.contact_id))
)
select x.row_id,x.id,x.client_contact_ref,x.ref,
  coalesce(st.fields->>'contact_name',x.contact_name) contact_name,
  case when st.fields ? 'contact_role' then st.fields->>'contact_role' else x.contact_role end contact_role,
  case when st.fields ? 'phone' then st.fields->>'phone' else x.phone end phone,
  case when st.fields ? 'mobile' then st.fields->>'mobile' else x.mobile end mobile,
  case when st.fields ? 'email' then st.fields->>'email' else x.email end email
from choices x left join public.client_contact_state st on st.ref=x.ref
where not coalesce(st.archived,false) and nullif(btrim(coalesce(st.fields->>'contact_name',x.contact_name)),'') is not null;

CREATE OR REPLACE FUNCTION public.client_file_contacts(p_school bigint, p_authority bigint, p_proposals uuid[] DEFAULT '{}'::uuid[], p_label text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with sources as (
 select source_table||':'||source_id ref,contact_name,contact_role,phone,mobile,email,emails,null::bigint linked_id
 from public.contacts_unified_view v where
 not exists (select 1 from public.contacts_schools c where v.source_table='contacts_schools'
   and c.id::text=v.source_id and lower(btrim(c.active)) in ('לא פעיל','no','0','false')) and
 not exists (select 1 from public.schools s where v.source_table='schools'
   and s.id::text=v.source_id and lower(btrim(s.active)) in ('לא פעיל','no','0','false')) and nullif(btrim(contact_name),'') is not null and
 (case when p_school is not null then school_id=p_school else school_id is null and authority_id is not distinct from p_authority
   and (p_authority is not null and nullif(btrim(school),'') is null and client_type is distinct from 'other'
    or lower(btrim(coalesce(nullif(school,''),nullif(client_name,''),authority)))=lower(btrim(p_label))) end)
 union all
 select 'proposal_row:'||p.id,p.contact_name,p.contact_role,p.phone,null,p.email,'[]'::jsonb,null::bigint
 from public.proposals_agreements p where p.archived_at is null and p.client_contact_ref is null
 and ((p_school is not null and p.school_id=p_school)
    or (p_school is null and p.school_id is null and p.authority_id is not distinct from p_authority
      and (p.id=any(p_proposals) or (p_authority is not null and p.client_type='authority')
        or lower(btrim(coalesce(nullif(p.school_framework,''),nullif(p.client_name,''),p.client_authority)))=lower(btrim(p_label)))))
 and p.contact_school_id is null and
 nullif(btrim(p.contact_name),'') is not null and not public.client_contact_archived('proposal_row:'||p.id)
 union all
 select 'finance_school_invoice_recipients:'||r.school_id,r.recipient_name,'מנהלן/ית',null,r.recipient_mobile,r.recipient_email,'[]'::jsonb,r.contact_id
 from public.finance_school_invoice_recipients r where r.school_id=p_school and
 (r.contact_id is null or not public.client_contact_archived('contacts_schools:'||r.contact_id)) and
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
$function$;


-- Run on INSERT for every proposal conversion, including approvals and grouped
-- conversions. Never re-link on UPDATE. Ordinary edits preserve legacy links.
create or replace function public.check_new_activity_contact() returns trigger
language plpgsql set search_path='' as $$
declare proposal public.proposals_agreements; directory jsonb; chosen text;
begin
  if tg_op='INSERT' and new.proposal_agreement_id is not null
    and new.school_contact_id is null and new.client_contact_ref is null then
    select * into proposal from public.proposals_agreements where id=new.proposal_agreement_id;
    new.school_contact_id:=proposal.contact_school_id;
    new.client_contact_ref:=proposal.client_contact_ref;
    if new.school_contact_id is null and new.client_contact_ref is null
      and proposal.school_id=new.school_id and proposal.archived_at is null
      and nullif(btrim(proposal.contact_name),'') is not null
      and not public.client_contact_archived('proposal_row:'||proposal.id) then
      new.client_contact_ref:='proposal_row:'||proposal.id;
    end if;
  end if;
  if tg_op='UPDATE' and (new.school_contact_id,new.client_contact_ref)
    is not distinct from (old.school_contact_id,old.client_contact_ref) then return new; end if;
  chosen:=coalesce('contacts_schools:'||new.school_contact_id,new.client_contact_ref);
  if chosen is null then
    if tg_op='UPDATE' then
      new.contact_name:=null; new.contact_phone:=null; new.contact_email:=null;
    end if;
    return new;
  end if;
  if public.client_contact_archived(chosen) then raise exception 'archived_activity_contact'; end if;
  if new.client_contact_ref is not null and chosen !~ '^(schools|proposal_row|finance_school_invoice_recipients):' then
    raise exception 'invalid_contact_source';
  end if;
  if new.school_id is null and nullif(btrim(new.school),'') is not null then
    if new.school_contact_id is null or not exists (
      select from public.contacts_schools c where c.id=new.school_contact_id
      and btrim(c.school)=btrim(new.school) and nullif(btrim(c.authority),'')=btrim(new.authority)
      and lower(btrim(coalesce(c.active,'yes'))) not in ('לא פעיל','no','0','false')
    ) then raise exception 'activity_contact_scope_mismatch'; end if;
  else
    directory:=public.client_file_contacts(new.school_id,new.authority_id,'{}',coalesce(nullif(new.school,''),new.authority));
    if not exists(select from jsonb_array_elements(directory) item where item->>'ref'=chosen
      and not coalesce((item->>'archived')::boolean,false)) then
      raise exception 'activity_contact_scope_mismatch';
    end if;
  end if;
  return new;
end $$;
create trigger check_virtual_activity_contact before update of client_contact_ref on public.activities
  for each row when (new.school_contact_id is not distinct from old.school_contact_id)
  execute function public.check_new_activity_contact();

create function private.validate_proposal_contact_ref() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' and (new.contact_school_id,new.client_contact_ref)
     is not distinct from (old.contact_school_id,old.client_contact_ref) then return new; end if;
  if new.client_contact_ref is not null then
    if new.client_contact_ref='proposal_row:'||new.id or new.client_contact_ref !~ '^(schools|proposal_row|finance_school_invoice_recipients):'
      or not exists(select from jsonb_array_elements(public.client_file_contacts(new.school_id,new.authority_id,'{}',
        coalesce(nullif(new.school_framework,''),new.client_name))) item
        where item->>'ref'=new.client_contact_ref and not coalesce((item->>'archived')::boolean,false))
    then raise exception 'proposal_contact_scope_mismatch'; end if;
  elsif new.contact_school_id is not null and not exists (
    select from public.contacts_schools c where c.id=new.contact_school_id
     and not public.client_contact_archived('contacts_schools:'||c.id)
     and lower(btrim(coalesce(c.active,'yes'))) not in ('לא פעיל','no','0','false')
     and (new.school_id is null or c.school_id=new.school_id)
     and (new.authority_id is null or c.authority_id is null or c.authority_id=new.authority_id)
  ) then raise exception 'proposal_contact_scope_mismatch'; end if;
  return new;
end $$;
create trigger validate_proposal_contact before insert or update of client_contact_ref,contact_school_id
  on public.proposals_agreements for each row execute function private.validate_proposal_contact_ref();


-- Patch the deployed bodies in place, retaining signatures, owners and ACLs.
-- Abort atomically on drift instead of dropping or rebuilding any RPC.
do $links$
declare src text; needle text;
begin
  select pg_get_functiondef(p.oid) into strict src from pg_proc p where p.pronamespace='activity_workflow'::regnamespace and proname='patch';
  needle:=$old$'school_contact_id','contact_name'$old$;
  if position(needle in src)=0 then raise exception 'Unexpected patch definition'; end if;
  src:=replace(src,needle,$new$'school_contact_id','client_contact_ref','contact_name'$new$);
  execute src;

  select pg_get_functiondef(p.oid) into strict src from pg_proc p where p.pronamespace='public'::regnamespace and proname='feedback_staff_auto_candidates';
  needle:=$old$a.school_contact_id,
   coalesce(cs.contact_name,a.contact_name,'') as contact_name,$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_candidates definition'; end if;
  src:=replace(src,needle,$new$cs.id as school_contact_id, cs.client_contact_ref, cs.ref as selected_ref,
   coalesce(cs.contact_name,'') as contact_name,$new$);
  needle:=$old$left join public.contacts_schools cs on cs.id=a.school_contact_id$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_candidates definition'; end if;
  src:=replace(src,needle,$new$left join private.activity_selected_contact cs on cs.row_id=a.row_id$new$);
  needle:=$old$b.school_contact_id)::text) as base_key$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_candidates definition'; end if;
  src:=replace(src,needle,$new$coalesce(to_jsonb(b.school_contact_id),to_jsonb(b.client_contact_ref)))::text) as base_key$new$);
  needle:=$old$e.school_contact_id is null
     or not exists(select 1 from public.contacts_schools cs where cs.id=e.school_contact_id)$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_candidates definition'; end if;
  src:=replace(src,needle,$new$e.selected_ref is null$new$);
  needle:=$old$ left join lateral (
   select program_key, excluded, source
   from private.feedback_activity_program(to_jsonb(a)) limit 1$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_candidates definition'; end if;
  src:=replace(src,needle,$new$ cross join lateral (select to_jsonb(a) doc offset 0) payload
 left join lateral (
   select program_key, excluded, source
   from private.feedback_activity_program(payload.doc) limit 1$new$);
  needle:=$old$private.feedback_is_course_activity(to_jsonb(a))$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_candidates definition'; end if;
  src:=replace(src,needle,$new$private.feedback_is_course_activity(payload.doc)$new$);
  execute src;

  select pg_get_functiondef(p.oid) into strict src from pg_proc p where p.pronamespace='public'::regnamespace and proname='feedback_staff_auto_status';
  needle:=$old$      -- The live selection on THIS activity, exactly as the sender reads it.
      CASE
        WHEN a.school_contact_id IS NULL OR cs.id IS NULL THEN 'missing_selected_contact'
        WHEN nullif(btrim(cs.email),'') IS NULL THEN 'missing_contact_email'
        WHEN btrim(cs.email) !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+[.][A-Z]{2,}$' THEN 'invalid_contact_email'
$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_status definition'; end if;
  src:=replace(src,needle,$new$      -- The batch key includes the exact active contact reference and name.
      -- Reuse the resolved values, including for stages not yet due.
      CASE
        WHEN nullif(batch.contact_name,'') IS NULL THEN 'missing_selected_contact'
        WHEN batch.contact_email IS NULL THEN 'missing_contact_email'
        WHEN batch.contact_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+[.][A-Z]{2,}$' THEN 'invalid_contact_email'
$new$);
  needle:=$old$    LEFT JOIN public.contacts_schools cs ON cs.id=a.school_contact_id
$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_status definition'; end if;
  src:=replace(src,needle,$new$$new$);
  execute src;

  select pg_get_functiondef(p.oid) into strict src from pg_proc p where p.pronamespace='public'::regnamespace and proname='feedback_admin_groups';
  needle:=$old$    (coalesce(s.j->>'school_contact_id', '') <> '' or coalesce(btrim(s.j->>'contact_name'), '') <> ''
      or coalesce(btrim(s.j->>'contact_phone'), '') <> '' or coalesce(btrim(s.j->>'contact_email'), '') <> ''),
    coalesce(
      (select cs.contact_name from public.contacts_schools cs
        where coalesce(s.j->>'school_contact_id', '') ~ '^[0-9]+$' and cs.id = (s.j->>'school_contact_id')::bigint),
      s.j->>'contact_name', ''),
$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_admin_groups definition'; end if;
  src:=replace(src,needle,$new$    live.ref is not null,
    coalesce(live.contact_name,''),
$new$);
  needle:=$old$  from shaped s
  where$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_admin_groups definition'; end if;
  src:=replace(src,needle,$new$  from shaped s
  left join private.activity_selected_contact live on live.row_id=s.row_id
  where$new$);
  needle:=$old$          else private.feedback_campaign_json(c.id)$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_admin_groups definition'; end if;
  src:=replace(src,needle,$new$          when c.audience='educational_staff' and
              ((select private.feedback_is_admin()) or private.feedback_can_share_staff_activity(s.row_id)) then
            private.feedback_campaign_json(c.id) || jsonb_build_object('share_contact',
              case when live.ref is not null and
                (rc.contact_id,rc.client_contact_ref) is not distinct from (live.id,live.client_contact_ref)
              then jsonb_build_object('display_name',live.contact_name,'contact_role',live.contact_role,
                'phone',coalesce(nullif(live.mobile,''),live.phone,''),'email',coalesce(live.email,'')) end)
          else private.feedback_campaign_json(c.id)$new$);
  needle:=$old$from public.feedback_campaigns c where c.activity_row_id = s.row_id$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_admin_groups definition'; end if;
  src:=replace(src,needle,$new$from public.feedback_campaigns c
      left join public.feedback_recipients rc on c.audience='educational_staff' and rc.campaign_id=c.id
      where c.activity_row_id = s.row_id$new$);
  execute src;

  select pg_get_functiondef(p.oid) into strict src from pg_proc p where p.pronamespace='public'::regnamespace and proname='feedback_staff_auto_prepare';
  needle:=$old$declare c record;$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_prepare definition'; end if;
  src:=replace(src,needle,$new$declare selected_ref text; c record;$new$);
  needle:=$old$   select * into existing$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_prepare definition'; end if;
  src:=replace(src,needle,$new$   selected_ref:=null;
   if c.contact_id is null then
     select a.client_contact_ref into selected_ref from public.activities a where a.row_id=c.representative_row_id;
     if selected_ref is null then continue; end if;
   end if;
   select * into existing$new$);
  needle:=$old$contact_id=c.contact_id,recipient_email$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_prepare definition'; end if;
  src:=replace(src,needle,$new$contact_id=c.contact_id,client_contact_ref=selected_ref,recipient_email$new$);
  needle:=$old$program_key,contact_id,recipient_email$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_prepare definition'; end if;
  src:=replace(src,needle,$new$program_key,contact_id,client_contact_ref,recipient_email$new$);
  needle:=$old$c.program_key,c.contact_id,
       c.contact_email$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_prepare definition'; end if;
  src:=replace(src,needle,$new$c.program_key,c.contact_id,selected_ref,
       c.contact_email$new$);
  execute src;

  select pg_get_functiondef(p.oid) into strict src from pg_proc p where p.pronamespace='public'::regnamespace and proname='feedback_staff_auto_claim';
  needle:=$old$attempt_no,recipient_email,contact_id,$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_claim definition'; end if;
  src:=replace(src,needle,$new$attempt_no,recipient_email,contact_id,client_contact_ref,$new$);
  needle:=$old$o.recipient_email,o.contact_id,o.activity_row_id$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_claim definition'; end if;
  src:=replace(src,needle,$new$o.recipient_email,o.contact_id,o.client_contact_ref,o.activity_row_id$new$);
  needle:=$old$coalesce((select cs.contact_name from public.contacts_schools cs where cs.id=o.contact_id),'')$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_claim definition'; end if;
  src:=replace(src,needle,$new$coalesce(c.contact_name,'')$new$);
  execute src;

  select pg_get_functiondef(p.oid) into strict src from pg_proc p where p.pronamespace='private'::regnamespace and proname='feedback_staff_auto_link';
  needle:=$old$v_contact public.contacts_schools;$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_link definition'; end if;
  src:=replace(src,needle,$new$v_contact record;$new$);
  needle:=$old$ select * into v_contact from public.contacts_schools where id=a.school_contact_id for share;
 if a.school_contact_id is distinct from p_outbox.contact_id or$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_link definition'; end if;
  src:=replace(src,needle,$new$ if a.school_contact_id is not null then
   perform 1 from public.contacts_schools where id=a.school_contact_id for share;
 end if;
 select * into v_contact from private.activity_selected_contact where row_id=a.row_id;
 if not found or (v_contact.id,v_contact.client_contact_ref) is distinct from
      (p_outbox.contact_id,p_outbox.client_contact_ref) or$new$);
  needle:=$old$ if r.id is null then$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_link definition'; end if;
  src:=replace(src,needle,$new$ if r.id is not null and (r.last_shared_at is not null or exists(
   select from public.feedback_staff_auto_outbox prev where prev.recipient_id=r.id and prev.status in ('accepted','unknown')
 )) then
   if (r.contact_id,r.client_contact_ref,r.email) is distinct from
      (v_contact.id,v_contact.client_contact_ref,p_outbox.recipient_email) then
     return '{"error":"previously_shared_recipient"}'::jsonb;
   end if;
   return jsonb_build_object('campaign_id',c.id,'recipient_id',r.id,'token',r.token);
 end if;
 if r.id is null then$new$);
  needle:=$old$recipient_type,contact_id,display_name,email,token$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_link definition'; end if;
  src:=replace(src,needle,$new$recipient_type,contact_id,client_contact_ref,display_name,phone,email,token$new$);
  needle:=$old$v_contact.id,coalesce(v_contact.contact_name,''),p_outbox.recipient_email,$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_link definition'; end if;
  src:=replace(src,needle,$new$v_contact.id,v_contact.client_contact_ref,coalesce(v_contact.contact_name,''),coalesce(nullif(v_contact.mobile,''),v_contact.phone,''),p_outbox.recipient_email,$new$);
  needle:=$old$elsif r.contact_id is distinct from v_contact.id then$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_link definition'; end if;
  src:=replace(src,needle,$new$elsif (r.contact_id,r.client_contact_ref) is distinct from (v_contact.id,v_contact.client_contact_ref) then$new$);
  needle:=$old$set contact_id=v_contact.id,display_name$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_link definition'; end if;
  src:=replace(src,needle,$new$set contact_id=v_contact.id,client_contact_ref=v_contact.client_contact_ref,display_name$new$);
  needle:=$old$phone='',token=$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_link definition'; end if;
  src:=replace(src,needle,$new$phone=coalesce(nullif(v_contact.mobile,''),v_contact.phone,''),token=$new$);
  needle:=$old$set email=p_outbox.recipient_email where id=r.id$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_link definition'; end if;
  src:=replace(src,needle,$new$set email=p_outbox.recipient_email,display_name=v_contact.contact_name,phone=coalesce(nullif(v_contact.mobile,''),v_contact.phone,'') where id=r.id$new$);
  execute src;

  select pg_get_functiondef(p.oid) into strict src from pg_proc p where p.pronamespace='public'::regnamespace and proname='feedback_staff_auto_begin_send';
  needle:=$old$and r.contact_id=o.contact_id and r.email$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_staff_auto_begin_send definition'; end if;
  src:=replace(src,needle,$new$and (r.contact_id,r.client_contact_ref) is not distinct from (o.contact_id,o.client_contact_ref) and r.email$new$);
  execute src;

  select pg_get_functiondef(p.oid) into strict src from pg_proc p where p.pronamespace='public'::regnamespace and proname='feedback_admin_open_campaign';
  needle:=$old$  if v_contact_id is not null then$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_admin_open_campaign definition'; end if;
  src:=replace(src,needle,$new$  if p_audience='educational_staff' then
    select to_jsonb(cs) into v_contact from private.activity_selected_contact cs where cs.row_id=p_activity_row_id;
    if v_contact is null then raise exception 'feedback_contact_missing'; end if;
    v_contact_id:=(v_contact->>'id')::bigint;
  elsif v_contact_id is not null then$new$);
  needle:=$old$    v_name := coalesce(nullif(btrim(v_contact->>'contact_name'), ''), nullif(btrim(a->>'contact_name'), ''));
    v_phone := coalesce(nullif(btrim(v_contact->>'mobile'), ''), nullif(btrim(v_contact->>'phone'), ''), nullif(btrim(a->>'contact_phone'), ''), '');
    v_email := coalesce(nullif(btrim(v_contact->>'email'), ''), nullif(btrim(a->>'contact_email'), ''), '');
$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_admin_open_campaign definition'; end if;
  src:=replace(src,needle,$new$    v_name := nullif(btrim(v_contact->>'contact_name'),'');
    v_phone := coalesce(nullif(btrim(v_contact->>'mobile'),''),btrim(v_contact->>'phone'),'');
    v_email := coalesce(btrim(v_contact->>'email'),'');
$new$);
  needle:=$old$recipient_type, contact_id, display_name$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_admin_open_campaign definition'; end if;
  src:=replace(src,needle,$new$recipient_type, contact_id, client_contact_ref, display_name$new$);
  needle:=$old$'educational_staff', v_contact_id, coalesce(v_name$old$;
  if position(needle in src)=0 then raise exception 'Unexpected feedback_admin_open_campaign definition'; end if;
  src:=replace(src,needle,$new$'educational_staff', v_contact_id, v_contact->>'client_contact_ref', coalesce(v_name$new$);
  execute src;
end $links$;
