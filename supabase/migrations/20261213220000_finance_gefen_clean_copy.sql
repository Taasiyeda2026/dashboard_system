-- Only drafts already recorded at rollout need a delegated Outlook check.
alter table finance_private.gefen_splits add column copy_checked_at timestamptz;
update finance_private.gefen_splits set copy_checked_at=now() where message_id is null;
alter table finance_private.gefen_splits alter column copy_checked_at set default now();

create function public.finance_gefen_copy_pending() returns boolean
language sql stable security definer set search_path='' as $$
 select public.finance_transaction_can_issue() and exists(
   select from finance_private.gefen_splits s join public.finance_transaction_accounts a
     on a.gefen_source_id=s.source_id and a.outlook_message_id=s.message_id
   where s.copy_checked_at is null and a.outlook_owner_id=auth.uid()
     and a.deleted_at is null and a.document_status='mail_draft_ready')
$$;
revoke all on function public.finance_gefen_copy_pending() from public,anon;
grant execute on function public.finance_gefen_copy_pending() to authenticated;

create function public.finance_gefen_copy_jobs(p_actor uuid,p_done text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if auth.role() is distinct from 'service_role' or p_actor is null then raise exception 'backend_only'; end if;
 if p_done is not null then
   update finance_private.gefen_splits s set copy_checked_at=now()
    where s.message_id=p_done and s.copy_checked_at is null and exists(
      select from public.finance_transaction_accounts a where a.gefen_source_id=s.source_id
      and a.outlook_message_id=p_done and a.outlook_owner_id=p_actor);
 end if;
 return (select coalesce(jsonb_agg(j),'[]'::jsonb) from (
   select s.message_id id,a.outlook_owner_mailbox mailbox,
     jsonb_agg(jsonb_build_object('name',a.generated_filename,'hash',a.pdf_sha256,'number',a.transaction_account_number)) docs
   from finance_private.gefen_splits s join public.finance_transaction_accounts a
     on a.gefen_source_id=s.source_id and a.outlook_message_id=s.message_id
   where s.copy_checked_at is null and a.outlook_owner_id=p_actor
     and a.deleted_at is null and a.document_status='mail_draft_ready'
   group by s.message_id,a.outlook_owner_mailbox
 ) j);
end $$;
revoke all on function public.finance_gefen_copy_jobs(uuid,text) from public,anon,authenticated;
grant execute on function public.finance_gefen_copy_jobs(uuid,text) to service_role;
