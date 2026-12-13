begin;

-- Cancelled originals remain available to audit, but have no receivable.
create or replace function public.finance_payment_context() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not finance_private.can_collect() and not public.finance_transaction_can_issue() then
    raise exception 'finance_collection_permission_denied' using errcode='42501';
  end if;
  return jsonb_build_object(
    'receipts',(select coalesce(jsonb_agg(to_jsonb(r) order by r.received_date desc,r.id),'[]') from public.finance_receipts r),
    'allocations',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from public.finance_receipt_allocations x),
    'balances',(select coalesce(jsonb_agg(jsonb_build_object('accountId',a.id,'paidAmount',finance_private.account_paid(a.id),
      'balance',greatest(0,a.total_amount-finance_private.account_paid(a.id)))),'[]')
      from public.finance_transaction_accounts a where a.document_status in ('issued','mail_draft_ready','sent') and a.deleted_at is null));
end $$;

create table finance_private.gefen_split_archive(
 source_id uuid not null references public.finance_transaction_accounts(id), operation jsonb not null,
 actor_id uuid not null, archived_at timestamptz not null default now()
);
revoke all on finance_private.gefen_split_archive from public,anon,authenticated;
create or replace function finance_private.gefen_plan(a public.finance_transaction_accounts)
returns jsonb language plpgsql stable set search_path=public,pg_temp as $$
declare
 parts jsonb; paid numeric; problem text; sources uuid[]; repair jsonb; children_total numeric; changed boolean;
begin
 if a.account_kind<>'regular' or a.deleted_at is not null or a.gefen_source_id is not null then return null; end if;
 if a.document_status='cancelled' then
   -- Only siblings linked to the same original can be corrected together.
   select array_agg(c.id order by c.id),sum(c.total_amount),
     jsonb_agg(jsonb_build_object('id',c.id,'number',c.transaction_account_number,'revision',c.document_revision) order by c.id),
     bool_or(c.outlook_owner_id is distinct from a.outlook_owner_id or c.payer_key_snapshot is distinct from a.payer_key_snapshot
       or c.customer_name_snapshot is distinct from a.customer_name_snapshot or c.payment_due_date is distinct from a.payment_due_date
       or c.document_revision<>0 or c.account_kind<>'regular')
   into sources,children_total,repair,changed from public.finance_transaction_accounts c
   where c.gefen_source_id=a.id and c.deleted_at is null and c.document_status in ('issued','mail_draft_ready','sent');
   if coalesce(cardinality(sources),0)<2 or not exists(
     select from finance_private.gefen_split_lines where account_id=any(sources)
     group by program having count(distinct account_id)>1
   ) then return null; end if;
   if changed or children_total<>a.total_amount then problem:='stale_plan'; end if;
 else
   sources:=array[a.id];
 end if;
 -- One closed partition by canonical program. Keep every snapshot row in
 -- the partition, including repeated classes, periods and meeting dates.
 select jsonb_agg(jsonb_build_object('program',program,'amount',amount,'lines',lines,'details',details) order by program)
 into parts from (
   select program,sum(amount) amount,jsonb_agg(id order by id) lines,
     jsonb_agg(jsonb_build_object('name',activity_name_snapshot,'period',performance_month,'amount',amount) order by id) details
   from finance_private.gefen_split_lines where account_id=any(sources) group by program
 ) g;
 if coalesce(jsonb_array_length(parts),0)<(case when repair is null then 2 else 1 end) or exists(
   select from finance_private.gefen_split_lines where account_id=any(sources) and
   (not public.finance_is_gefen_funding(funding_snapshot) or funding_snapshot like '%+%')
 ) then return null; end if;
 select sum(finance_private.account_paid(x)) into paid from unnest(sources) x;
 if exists(select from finance_private.gefen_split_lines where account_id=any(sources) and
   (not current_program or program is null or program !~ '^[0-9]+$' or amount<0))
   or (select sum(amount) from public.finance_transaction_account_lines where account_id=any(sources))<>a.total_amount
 then problem:='program';
 elsif nullif(a.payer_key_snapshot,'') is null or a.outlook_owner_mailbox is null then problem:='owner';
 elsif paid>a.total_amount or (repair is null and a.collection_status='paid' and paid<>a.total_amount)
   or (repair is null and a.collection_status='partially_paid' and paid=0)
   or exists(
     select from public.finance_receipt_allocations r where r.account_id=any(sources) and released_at is null
     group by activity_row_id,funding_source_id
     having sum(amount)>coalesce((select sum(l.amount) from finance_private.gefen_split_lines l
       where l.account_id=any(sources) and l.activity_row_id=r.activity_row_id and l.funding_source_id is not distinct from r.funding_source_id),0)
   ) or exists(select from finance_private.gefen_split_lines where account_id=any(sources)
     group by activity_row_id,funding_source_id having count(distinct program)>1)
 then problem:='allocation';
 end if;
 return jsonb_build_object('id',a.id,'number',a.transaction_account_number,'customer',a.customer_name_snapshot,
  'repair',repair,'payer',a.payer_key_snapshot,'total',a.total_amount,'paid',paid,'parts',parts,'problem',problem,'revision',a.document_revision);
end $$;
revoke all on function finance_private.gefen_plan(public.finance_transaction_accounts) from public,anon,authenticated;

create or replace function public.finance_gefen_candidates() returns setof jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if not public.finance_transaction_can_issue() then raise exception 'not_authorized'; end if;
 return query
 select (case when p->'repair' is not null and p->'repair'<>'null' then p
   when s.committed_at is null then p else s.snapshot->'plan' end) || jsonb_build_object(
   'pending',s.committed_at is not null and s.message_id is null and p is null,
   'group',case when s.committed_at is not null and s.message_id is null and p is null then s.mail_group end,
   'problem',case when a.outlook_owner_id is distinct from auth.uid() then 'owner'
     when p is not null then p->>'problem' end)
 from public.finance_transaction_accounts a left join finance_private.gefen_splits s on s.source_id=a.id
 cross join lateral (select finance_private.gefen_plan(a) p offset 0) plan
 where (a.document_status in ('issued','mail_draft_ready','sent') or (a.document_status='cancelled' and exists(select from public.finance_transaction_accounts c where c.gefen_source_id=a.id)))
 and (p is not null or (s.committed_at is not null and s.message_id is null)) order by a.transaction_account_number;
end $$;
revoke all on function public.finance_gefen_candidates() from public,anon;
grant execute on function public.finance_gefen_candidates() to authenticated;

-- Only the authenticated Edge worker supplies verified SharePoint metadata.
create or replace function public.finance_gefen_replace(p_id uuid,p_actor uuid,p_token uuid,p_plan jsonb,p_files jsonb default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 a public.finance_transaction_accounts; b public.finance_transaction_accounts;
 sources uuid[]; repairing boolean; previous jsonb;
 l public.finance_transaction_account_lines; m public.finance_transaction_account_meetings;
 s finance_private.gefen_splits; plan jsonb; part jsonb; f jsonb; lid uuid; old_line uuid;
 recipients jsonb; paid numeric; moved numeric:=0; parts jsonb:='[]'; snap jsonb;
begin
 if auth.role() is distinct from 'service_role' or p_actor is null then raise exception 'backend_only'; end if;
 perform set_config('request.jwt.claim.sub',p_actor::text,true);
 select * into strict a from public.finance_transaction_accounts where id=p_id for update;
 repairing:=a.document_status='cancelled';
 if a.outlook_owner_id is distinct from p_actor or a.document_status not in ('issued','mail_draft_ready','sent','cancelled')
 or exists(select from finance_private.account_deletions where account_id=p_id)
 then raise exception 'unavailable'; end if;
 if repairing then
   if p_plan->>'approveRepair' is distinct from 'true' then raise exception 'repair_consent_required'; end if;
   perform 1 from public.finance_transaction_accounts where gefen_source_id=p_id order by id for update;
   select array_agg(id order by id),jsonb_agg(jsonb_build_object('outlook_message_id',outlook_message_id,
    'pdf_sha256',pdf_sha256,'id',id,'transaction_account_number',transaction_account_number,'outlook_creation_started_at',outlook_creation_started_at))
   into sources,previous from public.finance_transaction_accounts
   where gefen_source_id=p_id and document_status in ('issued','mail_draft_ready','sent') and deleted_at is null;
   if exists(select from finance_private.account_deletions where account_id=any(sources))
    or exists(select from finance_private.dispatch_leases where account_id=any(sources) and expires_at>now())
    then raise exception 'dispatch_in_progress'; end if;
 else sources:=array[p_id]; end if;
 perform 1 from public.finance_receipt_allocations where account_id=any(sources) for update;
 plan:=finance_private.gefen_plan(a);
 if plan is null or plan->>'problem' is not null or plan is distinct from (p_plan-'pending'-'group'-'approveRepair') then raise exception 'stale_plan'; end if;
 recipients:=public.finance_transaction_recipients(p_id)->'recipients';
 if coalesce(jsonb_array_length(recipients),0)=0 then raise exception 'no_recipients'; end if;
 snap:=jsonb_build_object('plan',plan,'recipients',recipients,'hash',a.pdf_sha256,'message',a.outlook_message_id);
 select * into s from finance_private.gefen_splits where source_id=p_id for update;
 if found and s.committed_at is not null then
   if not repairing or p_files is not null or s.expires>now() and s.message_id is null then raise exception 'stale_plan'; end if;
   insert into finance_private.gefen_split_archive(source_id,operation,actor_id) values(p_id,to_jsonb(s),p_actor);
   delete from finance_private.gefen_splits where source_id=p_id;
   s:=null;
 end if;
 if s.snapshot is distinct from snap and s.source_id is not null then
   if p_files is not null or (select jsonb_agg(x-'details' order by ordinal) from jsonb_array_elements(s.snapshot->'plan'->'parts') with ordinality t(x,ordinal))
    is distinct from (select jsonb_agg(x-'details' order by ordinal) from jsonb_array_elements(plan->'parts') with ordinality t(x,ordinal)) then raise exception 'stale_plan'; end if;
   update finance_private.gefen_splits set snapshot=snap where source_id=p_id;
 end if;
 if p_files is null then
   if repairing then
     insert into finance_private.dispatch_leases values(p_id,p_token,now()+interval '10 minutes')
       on conflict(account_id) do update set token=p_token,expires_at=excluded.expires_at
       where finance_private.dispatch_leases.expires_at<now();
     if not found then raise exception 'dispatch_in_progress'; end if;
   else perform public.acquire_finance_dispatch(p_id,p_token); end if;
   if s.source_id is null then
     for part in select * from jsonb_array_elements(plan->'parts') loop
       parts:=parts||jsonb_build_object('id',gen_random_uuid(),'number',finance_private.allocate_account_number('regular'));
     end loop;
     insert into finance_private.gefen_splits(source_id,parts,snapshot) values(p_id,parts,snap) returning * into s;
   end if;
   return jsonb_build_object('previous',previous,'parts',s.parts,'recipients',recipients,'account',to_jsonb(a)||
     jsonb_build_object('finance_transaction_account_lines',(select jsonb_agg(to_jsonb(x)||jsonb_build_object(
     'finance_transaction_account_meetings',(select jsonb_agg(y order by meeting_slot) from public.finance_transaction_account_meetings y where account_line_id=x.id)) order by x.id)
     from public.finance_transaction_account_lines x where account_id=any(sources))));
 end if;
 perform public.validate_finance_dispatch(p_id,p_token);
 if s.source_id is null or jsonb_array_length(p_files)<>jsonb_array_length(s.parts) then raise exception 'invalid_files'; end if;
 for i in 0..jsonb_array_length(s.parts)-1 loop
   part:=plan->'parts'->i; f:=p_files->i;
   b:=a; b.id:=(s.parts->i->>'id')::uuid; b.idempotency_key:=b.id;
   b.transaction_account_number:=s.parts->i->>'number'; b.total_amount:=(part->>'amount')::numeric;
   if (f->>'filename') is distinct from ('חשבון עסקה '||b.transaction_account_number||' - גפן '||(part->>'program')||'.pdf') or (f->>'id') is distinct from b.id::text or coalesce(f->>'hash','') !~ '^[0-9a-f]{64}$'
     or nullif(f->>'item','') is null or nullif(f->>'url','') is null then raise exception 'invalid_files'; end if;
   b.cancelled_at:=null; b.cancelled_by:=null; b.cancellation_reason:=null; b.gefen_source_id:=a.id; b.document_status:='issued'; b.generated_filename:=f->>'filename';
   b.pdf_sha256:=f->>'hash'; b.sharepoint_drive_id:=f->>'drive'; b.sharepoint_folder_item_id:=f->>'folder';
   b.sharepoint_item_id:=f->>'item'; b.sharepoint_web_url:=f->>'url';
   b.outlook_message_id:=null; b.outlook_status:='needs_review'; b.outlook_error:='gefen_group_pending';
   b.outlook_recipients:=recipients; b.outlook_creation_started_at:=null; b.outlook_attempted_at:=null;
   b.document_revision:=0; b.replaces_account_id:=null; b.replaced_by_account_id:=null;
   b.created_at:=now(); b.finalized_at:=now(); b.dispatch_upload_hash:=null; b.dispatch_number_reserved:=false;
   b.manual_draft:=null; b.collection_status:='awaiting_payment';
   insert into public.finance_transaction_accounts select b.*;
   for l in select * from public.finance_transaction_account_lines where account_id=any(sources) and (part->'lines') ? id::text loop
     old_line:=l.id; lid:=gen_random_uuid(); l.id:=lid; l.account_id:=b.id;
     insert into public.finance_transaction_account_lines select l.*;
     for m in select * from public.finance_transaction_account_meetings where account_line_id=old_line loop
       m.id:=gen_random_uuid(); m.account_line_id:=lid;
       insert into public.finance_transaction_account_meetings select m.*;
     end loop;
     update public.finance_billing_claims set account_id=b.id where account_id=any(sources) and activity_row_id=l.activity_row_id
       and funding_source_id is not distinct from l.funding_source_id;
     update public.finance_receipt_allocations set account_id=b.id where account_id=any(sources) and released_at is null
       and activity_row_id=l.activity_row_id and funding_source_id is not distinct from l.funding_source_id;
   end loop;
   if exists(select from finance_private.gefen_split_lines where account_id=b.id and program is distinct from part->>'program')
     or (select count(*) from public.finance_transaction_account_lines where account_id=b.id)<>jsonb_array_length(part->'lines')
     then raise exception 'invalid_program_partition'; end if;
   paid:=finance_private.account_paid(b.id); moved:=moved+paid;
   if paid>b.total_amount or (select sum(amount) from public.finance_transaction_account_lines where account_id=b.id) is distinct from b.total_amount then raise exception 'allocation'; end if;
   update public.finance_transaction_accounts set collection_status=case when paid=total_amount then 'paid' when paid>0 then 'partially_paid' else 'awaiting_payment' end where id=b.id;
   insert into public.finance_audit_events(event_type,account_id,details) values('account_issued',b.id,jsonb_build_object('source',a.id,'paid',paid,'program',part->>'program'));
 end loop;
 if moved<>(plan->>'paid')::numeric or exists(select from public.finance_receipt_allocations where account_id=any(sources) and released_at is null)
 or exists(select from public.finance_billing_claims where account_id=any(sources)) then raise exception 'allocation'; end if;
 update public.finance_transaction_accounts set document_status='cancelled',cancelled_at=now(),cancelled_by=p_actor,
 cancellation_reason='פיצול גפ״ן — '||(select string_agg(x->>'number',', ') from jsonb_array_elements(s.parts) x) where id=any(sources);
 update finance_private.gefen_splits set committed_at=now() where source_id=p_id;
 return s.parts;
end $$;
revoke all on function public.finance_gefen_replace(uuid,uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.finance_gefen_replace(uuid,uuid,uuid,jsonb,jsonb) to service_role;

-- Read-only projection. Dismissing a preview cannot consume a number.
create function public.finance_gefen_numbers(p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  series finance_private.account_numbering_series;
  source uuid; a public.finance_transaction_accounts; saved jsonb; plan jsonb;
  result jsonb:='{}'; numbers jsonb; candidate text;
begin
  if auth.uid() is null or not public.finance_transaction_can_issue() then raise exception 'not_authorized'; end if;
  select * into strict series from finance_private.account_numbering_series where series_key='regular' and enabled;
  foreach source in array p_ids loop
    select * into a from public.finance_transaction_accounts where id=source and outlook_owner_id=auth.uid()
      and document_status in ('issued','mail_draft_ready','sent','cancelled');
    if not found or result ? source::text then raise exception 'stale_plan'; end if;
    plan:=finance_private.gefen_plan(a);
    if plan is null or plan->>'problem' is not null then raise exception 'stale_plan'; end if;
    select parts into saved from finance_private.gefen_splits where source_id=source and committed_at is null;
    numbers:='[]';
    for i in 0..jsonb_array_length(plan->'parts')-1 loop
      if saved is not null then
        candidate:=saved->i->>'number';
      else
        loop
          candidate:=series.prefix||series.next_number::text;
          series.next_number:=series.next_number+1;
          exit when not exists(select from public.finance_transaction_accounts where transaction_account_number=candidate);
        end loop;
      end if;
      numbers:=numbers||jsonb_build_array(candidate);
    end loop;
    result:=result||jsonb_build_object(source::text,numbers);
  end loop;
  return result;
end $$;
revoke all on function public.finance_gefen_numbers(uuid[]) from public,anon;
grant execute on function public.finance_gefen_numbers(uuid[]) to authenticated;

-- Confirm the full ordered selection under the same locks as ordinary issuance.
-- A mismatch rolls back *all* allocations before the worker can touch Graph.
create function public.finance_gefen_confirm(p_actor uuid,p_token uuid,p_plans jsonb,p_numbers jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  plan jsonb; source uuid; reserved jsonb; actual jsonb; seen jsonb:='{}';
begin
  if auth.role() is distinct from 'service_role' or p_actor is null or p_token is null then raise exception 'backend_only'; end if;
  perform 1 from public.finance_transaction_accounts where id in (
    select (x->>'id')::uuid from jsonb_array_elements(p_plans) x
  ) order by id for update;
  for plan in select * from jsonb_array_elements(p_plans) loop
    source:=(plan->>'id')::uuid;
    if seen ? source::text then raise exception 'stale_plan'; end if;
    reserved:=public.finance_gefen_replace(source,p_actor,p_token,plan,null);
    select jsonb_agg(x->>'number' order by pos) into actual
      from jsonb_array_elements(reserved->'parts') with ordinality as t(x,pos);
    if actual is distinct from p_numbers->(source::text) then raise exception 'numbers_changed'; end if;
    seen:=seen||jsonb_build_object(source::text,actual);
    perform public.release_finance_dispatch(source,p_token);
  end loop;
  return seen;
end $$;
revoke all on function public.finance_gefen_confirm(uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.finance_gefen_confirm(uuid,uuid,jsonb,jsonb) to service_role;

-- Individual PDF attempts may only resume the numbers already confirmed.
create function public.finance_gefen_resume(p_id uuid,p_actor uuid,p_token uuid,p_plan jsonb,p_numbers jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actual jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'backend_only'; end if;
  select jsonb_agg(x->>'number' order by pos) into actual from finance_private.gefen_splits s
    cross join lateral jsonb_array_elements(s.parts) with ordinality as t(x,pos)
    where source_id=p_id and committed_at is null;
  if actual is null or actual is distinct from p_numbers then raise exception 'numbers_changed'; end if;
  return public.finance_gefen_replace(p_id,p_actor,p_token,p_plan,null);
end $$;
revoke all on function public.finance_gefen_resume(uuid,uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.finance_gefen_resume(uuid,uuid,uuid,jsonb,jsonb) to service_role;
commit;
