begin;

-- Grant the existing user permission flag only to the active finance employee.
do $$
declare
  affected integer;
begin
  update public.users
  set permissions = coalesce(permissions, '{}'::jsonb)
    || '{"delete_finance_transaction_accounts":"yes"}'::jsonb
  where emp_id::text = '7000' and role = 'finance' and is_active and auth_user_id is not null;
  get diagnostics affected = row_count;
  if affected > 1 then
    raise exception 'finance_deletion_employee_not_unique';
  end if;
end $$;

-- Preserve the existing RPC signature, grants, audit actor and deletion flow.
create or replace function public.begin_finance_account_deletion(p_account_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.finance_transaction_accounts; d finance_private.account_deletions;
begin
  if auth.uid() is null or not coalesce(
    public.app_current_role() = 'admin' or (
      public.app_current_role() = 'finance'
      and public.app_has_permission('finance_access')
      and public.app_has_permission('delete_finance_transaction_accounts')
      and exists (
        select 1 from public.users u
        where u.auth_user_id = auth.uid() and u.is_active and u.emp_id::text = '7000'
      )
    ), false
  ) then
    raise exception 'finance_transactions_permission_denied' using errcode='42501';
  end if;
  select * into a from public.finance_transaction_accounts where id=p_account_id for update;
  select * into d from finance_private.account_deletions where account_id=p_account_id;
  if not found then
    if a.id is null or a.deleted_at is not null then raise exception 'account_not_found';end if;
    if a.document_status='generating'
      or exists(select 1 from finance_private.dispatch_leases where account_id=a.id and expires_at>now())

      then raise exception 'dispatch_in_progress';end if;
    if (nullif(a.sharepoint_drive_id,'') is null) <> (nullif(a.sharepoint_item_id,'') is null)
      then raise exception 'finance_pdf_identifier_missing';end if;
    insert into finance_private.account_deletions(account_id,account_number,actor_id,drive_id,item_id)
      values(a.id,a.transaction_account_number,auth.uid(),nullif(a.sharepoint_drive_id,''),nullif(a.sharepoint_item_id,''))
      returning * into d;
  end if;
  return jsonb_build_object('operationId',d.operation_id,'completed',d.completed_at is not null,
    'driveId',d.drive_id,'itemId',d.item_id);
end $$;

commit;
