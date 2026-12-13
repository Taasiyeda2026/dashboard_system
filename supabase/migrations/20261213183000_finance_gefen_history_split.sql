begin;
alter table public.finance_transaction_accounts add column gefen_source_id uuid references public.finance_transaction_accounts(id);
create index finance_gefen_source on public.finance_transaction_accounts(gefen_source_id) where gefen_source_id is not null;

-- Reservations are private and never participate in collections or billing.
create table finance_private.gefen_splits(
 source_id uuid primary key references public.finance_transaction_accounts(id),
 parts jsonb not null, snapshot jsonb not null, committed_at timestamptz,
 mail_group uuid, mail_started boolean not null default false, message_id text,
 lease uuid, expires timestamptz
);
revoke all on finance_private.gefen_splits from public,anon,authenticated;

create view finance_private.gefen_split_lines as
select l.*, finance_private.gefen_account_program(l.activity_row_id,l.activity_name_snapshot,l.gefen_number_snapshot) program,
 coalesce(a.activity_season='school_2027' and
 finance_private.gefen_account_program(a.row_id,a.activity_name,a.activity_no)=
 finance_private.gefen_account_program(l.activity_row_id,l.activity_name_snapshot,l.gefen_number_snapshot),false) current_program
from public.finance_transaction_account_lines l left join public.activities a on a.row_id=l.activity_row_id;

create function finance_private.gefen_plan(a public.finance_transaction_accounts)
returns jsonb language plpgsql stable set search_path=public,pg_temp as $$
declare parts jsonb; paid numeric; problem text;
begin
 if a.account_kind<>'regular' or a.deleted_at is not null or a.gefen_source_id is not null then return null; end if;
 select jsonb_agg(jsonb_build_object('program',program,'amount',amount,'lines',lines) order by program)
 into parts from (
   select program,sum(amount) amount,jsonb_agg(id order by id) lines
   from finance_private.gefen_split_lines where account_id=a.id group by program
 ) g;
 if coalesce(jsonb_array_length(parts),0)<2 or exists(
   select from finance_private.gefen_split_lines where account_id=a.id and
   (not public.finance_is_gefen_funding(funding_snapshot) or funding_snapshot like '%+%')
 ) then return null; end if;
 paid:=finance_private.account_paid(a.id);
 if exists(select from finance_private.gefen_split_lines where account_id=a.id and
   (not current_program or program is null or program !~ '^[0-9]+$' or amount<0))
   or (select sum(amount) from public.finance_transaction_account_lines where account_id=a.id)<>a.total_amount
 then problem:='program';
 elsif nullif(a.payer_key_snapshot,'') is null or a.outlook_owner_mailbox is null then problem:='owner';
 elsif paid>a.total_amount or (a.collection_status='paid' and paid<>a.total_amount)
   or (a.collection_status='partially_paid' and paid=0)
   or exists(
     select from public.finance_receipt_allocations r where r.account_id=a.id and released_at is null
     group by activity_row_id,funding_source_id
     having sum(amount)>coalesce((select sum(l.amount) from finance_private.gefen_split_lines l
       where l.account_id=a.id and l.activity_row_id=r.activity_row_id and l.funding_source_id is not distinct from r.funding_source_id),0)
   ) or exists(select from finance_private.gefen_split_lines where account_id=a.id
     group by activity_row_id,funding_source_id having count(distinct program)>1)
 then problem:='allocation';
 end if;
 return jsonb_build_object('id',a.id,'number',a.transaction_account_number,'customer',a.customer_name_snapshot,
  'payer',a.payer_key_snapshot,'total',a.total_amount,'paid',paid,'parts',parts,'problem',problem,'revision',a.document_revision);
end $$;
revoke all on function finance_private.gefen_plan(public.finance_transaction_accounts) from public,anon,authenticated;

create function public.finance_gefen_candidates() returns setof jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not public.finance_transaction_can_issue() then raise exception 'not_authorized'; end if;
 return query
 select (case when s.committed_at is null then p else s.snapshot->'plan' end) || jsonb_build_object('pending',s.committed_at is not null,'group',s.mail_group,
   'problem',case when a.outlook_owner_id is distinct from auth.uid() then 'owner'
     when s.committed_at is null then p->>'problem' end)
 from public.finance_transaction_accounts a left join finance_private.gefen_splits s on s.source_id=a.id
 cross join lateral (select finance_private.gefen_plan(a) p offset 0) plan
 where (a.document_status in ('issued','mail_draft_ready','sent') or (s.committed_at is not null and s.message_id is null))
 and p is not null order by a.transaction_account_number;
end $$;
revoke all on function public.finance_gefen_candidates() from public,anon;
grant execute on function public.finance_gefen_candidates() to authenticated;

-- Only the authenticated Edge worker supplies verified SharePoint metadata.
create function public.finance_gefen_replace(p_id uuid,p_actor uuid,p_token uuid,p_plan jsonb,p_files jsonb default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 a public.finance_transaction_accounts; b public.finance_transaction_accounts;
 l public.finance_transaction_account_lines; m public.finance_transaction_account_meetings;
 s finance_private.gefen_splits; plan jsonb; part jsonb; f jsonb; lid uuid; old_line uuid;
 recipients jsonb; paid numeric; moved numeric:=0; parts jsonb:='[]'; snap jsonb;
begin
 if auth.role() is distinct from 'service_role' or p_actor is null then raise exception 'backend_only'; end if;
 perform set_config('request.jwt.claim.sub',p_actor::text,true);
 select * into strict a from public.finance_transaction_accounts where id=p_id for update;
 if a.outlook_owner_id is distinct from p_actor or a.document_status not in ('issued','mail_draft_ready','sent')
 or exists(select from finance_private.account_deletions where account_id=p_id)
 then raise exception 'unavailable'; end if;
 perform 1 from public.finance_receipt_allocations where account_id=p_id for update;
 plan:=finance_private.gefen_plan(a);
 if plan is null or plan->>'problem' is not null or plan is distinct from (p_plan-'pending'-'group') then raise exception 'stale_plan'; end if;
 recipients:=public.finance_transaction_recipients(p_id)->'recipients';
 if coalesce(jsonb_array_length(recipients),0)=0 then raise exception 'no_recipients'; end if;
 snap:=jsonb_build_object('plan',plan,'recipients',recipients,'hash',a.pdf_sha256,'message',a.outlook_message_id);
 select * into s from finance_private.gefen_splits where source_id=p_id for update;
 if found and s.committed_at is not null then raise exception 'stale_plan'; end if;
 if s.snapshot is distinct from snap and s.source_id is not null then
   if p_files is not null or s.snapshot->'plan'->'parts'<>plan->'parts' then raise exception 'stale_plan'; end if;
   update finance_private.gefen_splits set snapshot=snap where source_id=p_id;
 end if;
 if p_files is null then
   perform public.acquire_finance_dispatch(p_id,p_token);
   if s.source_id is null then
     for part in select * from jsonb_array_elements(plan->'parts') loop
       parts:=parts||jsonb_build_object('id',gen_random_uuid(),'number',finance_private.allocate_account_number('regular'));
     end loop;
     insert into finance_private.gefen_splits(source_id,parts,snapshot) values(p_id,parts,snap) returning * into s;
   end if;
   return jsonb_build_object('parts',s.parts,'recipients',recipients,'account',to_jsonb(a)||
     jsonb_build_object('finance_transaction_account_lines',(select jsonb_agg(to_jsonb(x)||jsonb_build_object(
     'finance_transaction_account_meetings',(select jsonb_agg(y order by meeting_slot) from public.finance_transaction_account_meetings y where account_line_id=x.id)) order by x.id)
     from public.finance_transaction_account_lines x where account_id=p_id)));
 end if;
 perform public.validate_finance_dispatch(p_id,p_token);
 if s.source_id is null or jsonb_array_length(p_files)<>jsonb_array_length(s.parts) then raise exception 'invalid_files'; end if;
 for i in 0..jsonb_array_length(s.parts)-1 loop
   part:=plan->'parts'->i; f:=p_files->i;
   b:=a; b.id:=(s.parts->i->>'id')::uuid; b.idempotency_key:=b.id;
   b.transaction_account_number:=s.parts->i->>'number'; b.total_amount:=(part->>'amount')::numeric;
   if (f->>'id') is distinct from b.id::text or coalesce(f->>'hash','') !~ '^[0-9a-f]{64}$'
     or nullif(f->>'item','') is null or nullif(f->>'url','') is null then raise exception 'invalid_files'; end if;
   b.gefen_source_id:=a.id; b.document_status:='issued'; b.generated_filename:=f->>'filename';
   b.pdf_sha256:=f->>'hash'; b.sharepoint_drive_id:=f->>'drive'; b.sharepoint_folder_item_id:=f->>'folder';
   b.sharepoint_item_id:=f->>'item'; b.sharepoint_web_url:=f->>'url';
   b.outlook_message_id:=null; b.outlook_status:='needs_review'; b.outlook_error:='gefen_group_pending';
   b.outlook_recipients:=recipients; b.outlook_creation_started_at:=null; b.outlook_attempted_at:=null;
   b.document_revision:=0; b.replaces_account_id:=null; b.replaced_by_account_id:=null;
   b.created_at:=now(); b.finalized_at:=now(); b.dispatch_upload_hash:=null; b.dispatch_number_reserved:=false;
   b.manual_draft:=null; b.collection_status:='awaiting_payment';
   insert into public.finance_transaction_accounts select b.*;
   for l in select * from public.finance_transaction_account_lines where account_id=p_id and (part->'lines') ? id::text loop
     old_line:=l.id; lid:=gen_random_uuid(); l.id:=lid; l.account_id:=b.id;
     insert into public.finance_transaction_account_lines select l.*;
     for m in select * from public.finance_transaction_account_meetings where account_line_id=old_line loop
       m.id:=gen_random_uuid(); m.account_line_id:=lid;
       insert into public.finance_transaction_account_meetings select m.*;
     end loop;
     update public.finance_billing_claims set account_id=b.id where account_id=p_id and activity_row_id=l.activity_row_id
       and funding_source_id is not distinct from l.funding_source_id;
     update public.finance_receipt_allocations set account_id=b.id where account_id=p_id and released_at is null
       and activity_row_id=l.activity_row_id and funding_source_id is not distinct from l.funding_source_id;
   end loop;
   paid:=finance_private.account_paid(b.id); moved:=moved+paid;
   if paid>b.total_amount or (select sum(amount) from public.finance_transaction_account_lines where account_id=b.id) is distinct from b.total_amount then raise exception 'allocation'; end if;
   update public.finance_transaction_accounts set collection_status=case when paid=total_amount then 'paid' when paid>0 then 'partially_paid' else 'awaiting_payment' end where id=b.id;
   insert into public.finance_audit_events(event_type,account_id,details) values('account_issued',b.id,jsonb_build_object('source',a.id,'paid',paid,'program',part->>'program'));
 end loop;
 if moved<>(plan->>'paid')::numeric or exists(select from public.finance_receipt_allocations where account_id=p_id and released_at is null)
 or exists(select from public.finance_billing_claims where account_id=p_id) then raise exception 'allocation'; end if;
 update public.finance_transaction_accounts set document_status='cancelled',cancelled_at=now(),cancelled_by=p_actor,
 cancellation_reason='פיצול גפ״ן — '||(select string_agg(x->>'number',', ') from jsonb_array_elements(s.parts) x) where id=p_id;
 update finance_private.gefen_splits set committed_at=now() where source_id=p_id;
 return s.parts;
end $$;
revoke all on function public.finance_gefen_replace(uuid,uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.finance_gefen_replace(uuid,uuid,uuid,jsonb,jsonb) to service_role;

-- Persist the exact set before a Graph POST. Lost responses reconcile by group ID.
create function public.finance_gefen_mail(p_ids uuid[],p_actor uuid,p_token uuid,p_action text,p_message text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 g uuid; payer text; recipients jsonb; mailbox text; started boolean; n int; docs jsonb;
begin
 if auth.role() is distinct from 'service_role' or p_actor is null then raise exception 'backend_only'; end if;
 perform 1 from finance_private.gefen_splits where source_id=any(p_ids) order by source_id for update;
 select count(*),min(s.mail_group::text)::uuid,min(a.payer_key_snapshot),min(a.outlook_owner_mailbox),
   min((s.snapshot->'recipients')::text)::jsonb,bool_or(s.mail_started)
 into n,g,payer,mailbox,recipients,started
 from finance_private.gefen_splits s join public.finance_transaction_accounts a on a.id=s.source_id
 where s.source_id=any(p_ids) and s.committed_at is not null and s.message_id is null and a.outlook_owner_id=p_actor
 having count(distinct a.payer_key_snapshot)=1 and count(distinct a.outlook_owner_mailbox)=1
 and count(distinct s.snapshot->'recipients')=1;
 if n is null or n<>cardinality(p_ids) or exists(select from finance_private.gefen_splits where
 (source_id=any(p_ids) and (mail_group is distinct from g or (expires>now() and lease<>p_token)))
 or (mail_group=g and not source_id=any(p_ids))) then raise exception 'mail_group_conflict'; end if;
 select jsonb_agg(jsonb_build_object('name',generated_filename,'hash',pdf_sha256,'drive',sharepoint_drive_id,
 'item',sharepoint_item_id,'customer',customer_name_snapshot,'number',transaction_account_number,'status',collection_status)
 order by transaction_account_number) into docs from public.finance_transaction_accounts where gefen_source_id=any(p_ids)
 and document_status='issued' and deleted_at is null and document_revision=0;
 if coalesce(jsonb_array_length(docs),0)<>(select sum(jsonb_array_length(parts)) from finance_private.gefen_splits where source_id=any(p_ids))
 then raise exception 'documents_changed'; end if;
 if p_action='claim' then
   g:=coalesce(g,gen_random_uuid());
   update finance_private.gefen_splits set mail_group=g,lease=p_token,expires=now()+interval '4 minutes' where source_id=any(p_ids);
   return jsonb_build_object('id',g,'docs',docs,'mailbox',mailbox,'recipients',recipients,'started',started);
 end if;
 if exists(select from finance_private.gefen_splits where source_id=any(p_ids) and (lease is distinct from p_token or expires<=now())) then raise exception 'lease_expired'; end if;
 if p_action='intent' and not started then
   update finance_private.gefen_splits set mail_started=true where source_id=any(p_ids);
 elsif p_action='done' and started and nullif(p_message,'') is not null then
   update public.finance_transaction_accounts set outlook_status='draft_ready',document_status='mail_draft_ready',
    outlook_mailbox=mailbox,outlook_message_id=p_message,outlook_error=null,outlook_attempted_at=now()
    where gefen_source_id=any(p_ids) and document_status='issued' and document_revision=0;
   get diagnostics n=row_count;
   if n<>jsonb_array_length(docs) then raise exception 'documents_changed'; end if;
   update finance_private.gefen_splits set message_id=p_message where source_id=any(p_ids);
 elsif p_action in ('release','rejected') then
   update finance_private.gefen_splits set lease=null,expires=null,mail_started=mail_started and p_action<>'rejected' where source_id=any(p_ids);
 else raise exception 'mail_state'; end if;
 return 'true';
end $$;
revoke all on function public.finance_gefen_mail(uuid[],uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.finance_gefen_mail(uuid[],uuid,uuid,text,text) to service_role;

-- Module-specific authority. Never change app_current_role or general admin grants.
update public.users set permissions=permissions||'{"finance_manager":"yes"}'::jsonb
 where emp_id::text='7000' and role='finance' and is_active and permissions->>'manage_finance_transactions'='yes';

create function public.finance_is_manager() returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(public.app_current_role()='admin' or (public.app_current_role()='finance' and
   public.finance_transaction_can_issue() and public.app_has_permission('finance_access') and
   public.app_has_permission('finance_manager')),false)
$$;
revoke all on function public.finance_is_manager() from public,anon;
grant execute on function public.finance_is_manager() to authenticated,service_role;

-- Preserve the accounting checks and audit code of each existing overload.
do $manager$
declare r record; def text;
begin
 for r in select p.oid,proname from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace
 where (ns.nspname='public' and proname in ('finance_invoice_revision_context','finance_request_invoice_revision',
 'finance_decide_invoice_revision','finance_withdraw_invoice_revision','finance_void_receipt','finance_cancel_issued_account',
 'finance_delete_transaction_draft','finance_transaction_drafts','finance_save_transaction_draft','finance_pending_pdf_uploads',
 'finance_configure_donation_numbering','begin_finance_account_deletion'))
 or (ns.nspname='finance_private' and proname='manual_quote')
 loop
   def:=replace(pg_get_functiondef(r.oid),'public.app_current_role() is distinct from ''admin''','not public.finance_is_manager()');
   def:=replace(def,'public.app_current_role()=''admin''','public.finance_is_manager()');
   if r.proname='begin_finance_account_deletion' then
     def:=replace(def,'public.app_current_role() = ''admin''','public.finance_is_manager()');
     def:=replace(def,'''driveId'',d.drive_id','''retainDocument'',true,''driveId'',d.drive_id');
     def:=replace(def,'if a.document_status=''generating''',
       'if exists(select from finance_private.gefen_splits where source_id=a.id and committed_at is not null)
        then raise exception ''preserve_split_original''; end if;
        if a.document_status=''generating''');
   end if;
   execute def;
 end loop;
end $manager$;
-- Do not reuse the number of an archived issued document.
do $archive$
declare def text;
begin
 def:=pg_get_functiondef('public.finish_finance_account_deletion(uuid,uuid)'::regprocedure);
 def:=replace(def,'deleted_at=now(),transaction_account_number=null','deleted_at=now()');
 def:=replace(def,'if d.account_number~','if a.transaction_account_number is null and d.account_number~');
 execute def;
end $archive$;

create policy finance_manager_archive on public.finance_transaction_accounts for select to authenticated
 using (deleted_at is not null and document_status='cancelled' and (select public.finance_is_manager()));

create function public.finance_operations_history(p_account uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not public.finance_is_manager() then raise exception 'not_authorized'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('event',event_type,'at',occurred_at,
   'actor',finance_private.invoice_actor_name(actor_id),'reason',details->>'reason') order by occurred_at desc)
   from public.finance_audit_events where account_id=p_account),'[]');
end $$;
revoke all on function public.finance_operations_history(uuid) from public,anon;
grant execute on function public.finance_operations_history(uuid) to authenticated;
commit;
