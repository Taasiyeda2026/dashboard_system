-- Tony: grant Yael/Israa commission view (no signing / no admin).
-- Return-for-revision: pending_signature → returned_for_changes (signer only).
-- Save/resubmit from returned_for_changes without creating a conflicting draft.

begin;

update public.users
set permissions = coalesce(permissions, '{}'::jsonb)
  || jsonb_build_object(
    'view_finance_yael_commissions', 'yes',
    'view_finance_israa_commissions', 'yes'
  ),
  updated_at = now()
where user_id = '7000'
  and coalesce(name, '') = 'טוני נעים';

-- Expand status checks
alter table finance_private.yael_commission_documents
  drop constraint if exists yael_commission_documents_status_check;
alter table finance_private.yael_commission_documents
  add constraint yael_commission_documents_status_check
  check (status in ('draft', 'pending_signature', 'returned_for_changes', 'final', 'superseded'));

alter table finance_private.israa_commission_documents
  drop constraint if exists israa_commission_documents_status_check;
alter table finance_private.israa_commission_documents
  add constraint israa_commission_documents_status_check
  check (status in ('draft', 'pending_signature', 'returned_for_changes', 'final', 'superseded'));

create or replace function public.finance_yael_return_commission_document(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.yael_commission_documents;
  payload_id uuid;
  note_text text;
begin
  if not finance_private.can_sign_commission_documents() then
    raise exception 'yael_commission_return_forbidden' using errcode = '42501';
  end if;
  payload_id := nullif(p_payload->>'id', '')::uuid;
  if payload_id is null then
    raise exception 'yael_commission_document_id_required';
  end if;
  note_text := nullif(trim(coalesce(p_payload->>'note', '')), '');

  select * into doc
  from finance_private.yael_commission_documents
  where id = payload_id
  for update;
  if doc.id is null then
    raise exception 'yael_commission_document_not_found';
  end if;
  if doc.status is distinct from 'pending_signature' then
    raise exception 'yael_commission_not_pending_signature';
  end if;

  update finance_private.yael_commission_documents set
    status = 'returned_for_changes',
    snapshot = coalesce(snapshot, '{}'::jsonb)
      || jsonb_build_object(
        'return_note', note_text,
        'returned_at', now(),
        'returned_by', auth.uid()
      ),
    submitted_for_signature_at = null,
    submitted_for_signature_by = null,
    updated_by = auth.uid(),
    updated_at = now()
  where id = doc.id
  returning * into doc;

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    'yael_commission_returned_for_changes',
    auth.uid(),
    jsonb_build_object('id', doc.id, 'version', doc.version, 'note', note_text)
  );

  return to_jsonb(doc);
end;
$$;

create or replace function public.finance_israa_return_commission_document(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.israa_commission_documents;
  payload_id uuid;
  note_text text;
begin
  if not finance_private.can_sign_commission_documents() then
    raise exception 'israa_commission_return_forbidden' using errcode = '42501';
  end if;
  payload_id := nullif(p_payload->>'id', '')::uuid;
  if payload_id is null then
    raise exception 'israa_commission_document_id_required';
  end if;
  note_text := nullif(trim(coalesce(p_payload->>'note', '')), '');

  select * into doc
  from finance_private.israa_commission_documents
  where id = payload_id
  for update;
  if doc.id is null then
    raise exception 'israa_commission_document_not_found';
  end if;
  if doc.status is distinct from 'pending_signature' then
    raise exception 'israa_commission_not_pending_signature';
  end if;

  update finance_private.israa_commission_documents set
    status = 'returned_for_changes',
    snapshot = coalesce(snapshot, '{}'::jsonb)
      || jsonb_build_object(
        'return_note', note_text,
        'returned_at', now(),
        'returned_by', auth.uid()
      ),
    submitted_for_signature_at = null,
    submitted_for_signature_by = null,
    updated_by = auth.uid(),
    updated_at = now()
  where id = doc.id
  returning * into doc;

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    'israa_commission_returned_for_changes',
    auth.uid(),
    jsonb_build_object('id', doc.id, 'version', doc.version, 'note', note_text)
  );

  return to_jsonb(doc);
end;
$$;

revoke all on function public.finance_yael_return_commission_document(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.finance_israa_return_commission_document(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.finance_yael_return_commission_document(jsonb) to authenticated;
grant execute on function public.finance_israa_return_commission_document(jsonb) to authenticated;

-- Allow save/resubmit from returned_for_changes. Draft save while returned keeps that status
-- so we never collide with the unique one-draft-per-month index.
create or replace function public.finance_yael_save_commission_document(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.yael_commission_documents;
  period date;
  year_i int;
  month_i int;
  status_text text;
  html_snapshot text;
  payload_id uuid;
  next_status text;
begin
  if not finance_private.can_view_yael_commissions() or auth.uid() is null then
    raise exception 'finance_yael_commissions_permission_denied' using errcode = '42501';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'invalid_yael_commission_payload';
  end if;
  if octet_length(p_payload::text) > 2097152 then
    raise exception 'yael_commission_payload_too_large';
  end if;

  period := nullif(p_payload->>'periodMonth', '')::date;
  if period is null then
    raise exception 'yael_commission_month_required';
  end if;
  year_i := extract(year from period)::int;
  month_i := extract(month from period)::int;
  if make_date(year_i, month_i, 1) < date '2026-11-01' then
    raise exception 'yael_commission_before_eligibility';
  end if;

  status_text := coalesce(nullif(p_payload->>'status', ''), 'draft');
  if status_text not in ('draft', 'pending_signature') then
    raise exception 'invalid_yael_commission_status';
  end if;
  html_snapshot := nullif(p_payload->>'documentHtmlSnapshot', '');
  payload_id := nullif(p_payload->>'id', '')::uuid;

  if payload_id is null then
    raise exception 'yael_commission_document_id_required';
  end if;

  select * into doc
  from finance_private.yael_commission_documents
  where id = payload_id
  for update;
  if doc.id is null then
    raise exception 'yael_commission_document_not_found';
  end if;
  if doc.period_year <> year_i or doc.period_month <> month_i then
    raise exception 'yael_commission_id_month_mismatch';
  end if;
  if doc.status = 'final' and (
    coalesce(doc.signature_meta->'signature'->>'image', '') <> ''
    or coalesce(doc.signature_meta->>'signed_at', '') <> ''
  ) then
    raise exception 'yael_commission_already_signed';
  end if;
  if doc.status not in ('draft', 'pending_signature', 'returned_for_changes', 'final') then
    raise exception 'yael_commission_not_editable';
  end if;

  if status_text = 'pending_signature' and coalesce(html_snapshot, '') = '' then
    raise exception 'yael_commission_html_snapshot_required';
  end if;

  next_status := case
    when status_text = 'pending_signature' then 'pending_signature'
    when doc.status = 'returned_for_changes' and status_text = 'draft' then 'returned_for_changes'
    else status_text
  end;

  update finance_private.yael_commission_documents set
    status = next_status,
    document_date = coalesce(nullif(p_payload->>'documentDate', '')::date, document_date),
    snapshot = coalesce(p_payload->'snapshot', snapshot),
    collection_rows = coalesce(p_payload->'collectionRows', collection_rows),
    manual_adjustments = coalesce(p_payload->'manualAdjustments', manual_adjustments),
    source_receipt_ids = coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceReceiptIds', '[]'::jsonb)) value), source_receipt_ids),
    source_allocation_ids = coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceAllocationIds', '[]'::jsonb)) value), source_allocation_ids),
    total_collections = coalesce((p_payload->>'totalCollections')::numeric, total_collections),
    commission_rate = coalesce((p_payload->>'commissionRate')::numeric, commission_rate),
    commission_amount = coalesce((p_payload->>'commissionAmount')::numeric, commission_amount),
    base_salary = coalesce((p_payload->>'baseSalary')::numeric, base_salary),
    vat_rate = coalesce((p_payload->>'vatRate')::numeric, vat_rate),
    vat_amount = coalesce((p_payload->>'vatAmount')::numeric, vat_amount),
    total_before_vat = coalesce((p_payload->>'totalBeforeVat')::numeric, total_before_vat),
    total_with_vat = coalesce((p_payload->>'totalWithVat')::numeric, total_with_vat),
    show_optional_payment = coalesce((p_payload->>'showOptionalPayment')::boolean, show_optional_payment),
    paid_amount = coalesce((p_payload->>'paidAmount')::numeric, paid_amount),
    paid_date = nullif(p_payload->>'paidDate', '')::date,
    previous_balance = coalesce((p_payload->>'previousBalance')::numeric, previous_balance),
    optional_total = coalesce((p_payload->>'optionalTotal')::numeric, optional_total),
    document_html_snapshot = coalesce(html_snapshot, document_html_snapshot),
    submitted_for_signature_at = case
      when next_status = 'pending_signature' then coalesce(submitted_for_signature_at, now())
      else submitted_for_signature_at
    end,
    submitted_for_signature_by = case
      when next_status = 'pending_signature' then coalesce(submitted_for_signature_by, auth.uid())
      else submitted_for_signature_by
    end,
    updated_by = auth.uid(),
    updated_at = now()
  where id = doc.id
  returning * into doc;

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    case when next_status = 'pending_signature' then 'yael_commission_submitted_for_signature' else 'yael_commission_draft_saved' end,
    auth.uid(),
    jsonb_build_object('id', doc.id, 'period', make_date(year_i, month_i, 1), 'status', doc.status, 'version', doc.version)
  );

  return to_jsonb(doc);
end;
$$;

create or replace function public.finance_israa_save_commission_document(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.israa_commission_documents;
  period date;
  year_i int;
  month_i int;
  status_text text;
  html_snapshot text;
  payload_id uuid;
  next_status text;
begin
  if not finance_private.can_view_israa_commissions() or auth.uid() is null then
    raise exception 'finance_israa_commissions_permission_denied' using errcode = '42501';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'invalid_israa_commission_payload';
  end if;
  if octet_length(p_payload::text) > 2097152 then
    raise exception 'israa_commission_payload_too_large';
  end if;

  period := nullif(p_payload->>'periodMonth', '')::date;
  if period is null then
    raise exception 'israa_commission_month_required';
  end if;
  year_i := extract(year from period)::int;
  month_i := extract(month from period)::int;
  if make_date(year_i, month_i, 1) < date '2026-11-01' then
    raise exception 'israa_commission_before_eligibility';
  end if;

  status_text := coalesce(nullif(p_payload->>'status', ''), 'draft');
  if status_text not in ('draft', 'pending_signature') then
    raise exception 'invalid_israa_commission_status';
  end if;
  html_snapshot := nullif(p_payload->>'documentHtmlSnapshot', '');
  payload_id := nullif(p_payload->>'id', '')::uuid;

  if payload_id is null then
    raise exception 'israa_commission_document_id_required';
  end if;

  select * into doc
  from finance_private.israa_commission_documents
  where id = payload_id
  for update;
  if doc.id is null then
    raise exception 'israa_commission_document_not_found';
  end if;
  if doc.period_year <> year_i or doc.period_month <> month_i then
    raise exception 'israa_commission_id_month_mismatch';
  end if;
  if doc.status = 'final' and (
    coalesce(doc.signature_meta->'signature'->>'image', '') <> ''
    or coalesce(doc.signature_meta->>'signed_at', '') <> ''
  ) then
    raise exception 'israa_commission_already_signed';
  end if;
  if doc.status not in ('draft', 'pending_signature', 'returned_for_changes', 'final') then
    raise exception 'israa_commission_not_editable';
  end if;

  if status_text = 'pending_signature' and coalesce(html_snapshot, '') = '' then
    raise exception 'israa_commission_html_snapshot_required';
  end if;

  next_status := case
    when status_text = 'pending_signature' then 'pending_signature'
    when doc.status = 'returned_for_changes' and status_text = 'draft' then 'returned_for_changes'
    else status_text
  end;

  update finance_private.israa_commission_documents set
    status = next_status,
    document_date = coalesce(nullif(p_payload->>'documentDate', '')::date, document_date),
    snapshot = coalesce(p_payload->'snapshot', snapshot),
    collection_rows = coalesce(p_payload->'collectionRows', collection_rows),
    manual_adjustments = coalesce(p_payload->'manualAdjustments', manual_adjustments),
    source_receipt_ids = coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceReceiptIds', '[]'::jsonb)) value), source_receipt_ids),
    source_allocation_ids = coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceAllocationIds', '[]'::jsonb)) value), source_allocation_ids),
    total_collections = coalesce((p_payload->>'totalCollections')::numeric, total_collections),
    commission_rate = coalesce((p_payload->>'commissionRate')::numeric, commission_rate),
    commission_amount = coalesce((p_payload->>'commissionAmount')::numeric, commission_amount),
    document_html_snapshot = coalesce(html_snapshot, document_html_snapshot),
    submitted_for_signature_at = case
      when next_status = 'pending_signature' then coalesce(submitted_for_signature_at, now())
      else submitted_for_signature_at
    end,
    submitted_for_signature_by = case
      when next_status = 'pending_signature' then coalesce(submitted_for_signature_by, auth.uid())
      else submitted_for_signature_by
    end,
    updated_by = auth.uid(),
    updated_at = now()
  where id = doc.id
  returning * into doc;

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    case when next_status = 'pending_signature' then 'israa_commission_submitted_for_signature' else 'israa_commission_draft_saved' end,
    auth.uid(),
    jsonb_build_object('id', doc.id, 'period', make_date(year_i, month_i, 1), 'status', doc.status, 'version', doc.version)
  );

  return to_jsonb(doc);
end;
$$;

commit;
