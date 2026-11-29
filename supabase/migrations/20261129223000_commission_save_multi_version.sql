-- Multi-version safe save RPCs: transfer/sign by document id only.
-- Never hijack another pending row, never delete sibling drafts/versions,
-- never reset version or SharePoint metadata.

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
  if doc.status not in ('draft', 'pending_signature', 'final') then
    raise exception 'yael_commission_not_editable';
  end if;

  if status_text = 'pending_signature' and coalesce(html_snapshot, '') = '' then
    raise exception 'yael_commission_html_snapshot_required';
  end if;

  update finance_private.yael_commission_documents set
    status = status_text,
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
      when status_text = 'pending_signature' then coalesce(submitted_for_signature_at, now())
      else submitted_for_signature_at
    end,
    submitted_for_signature_by = case
      when status_text = 'pending_signature' then coalesce(submitted_for_signature_by, auth.uid())
      else submitted_for_signature_by
    end,
    updated_by = auth.uid(),
    updated_at = now()
  where id = doc.id
  returning * into doc;

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    case when status_text = 'pending_signature' then 'yael_commission_submitted_for_signature' else 'yael_commission_draft_saved' end,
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
  if doc.status not in ('draft', 'pending_signature', 'final') then
    raise exception 'israa_commission_not_editable';
  end if;

  if status_text = 'pending_signature' and coalesce(html_snapshot, '') = '' then
    raise exception 'israa_commission_html_snapshot_required';
  end if;

  update finance_private.israa_commission_documents set
    status = status_text,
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
      when status_text = 'pending_signature' then coalesce(submitted_for_signature_at, now())
      else submitted_for_signature_at
    end,
    submitted_for_signature_by = case
      when status_text = 'pending_signature' then coalesce(submitted_for_signature_by, auth.uid())
      else submitted_for_signature_by
    end,
    updated_by = auth.uid(),
    updated_at = now()
  where id = doc.id
  returning * into doc;

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    case when status_text = 'pending_signature' then 'israa_commission_submitted_for_signature' else 'israa_commission_draft_saved' end,
    auth.uid(),
    jsonb_build_object('id', doc.id, 'period', make_date(year_i, month_i, 1), 'status', doc.status, 'version', doc.version)
  );

  return to_jsonb(doc);
end;
$$;


-- Also consider SharePoint max version when allocating the next number.
create or replace function public.finance_yael_begin_commission_generation(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  year_i int;
  month_i int;
  next_version int;
  file_name text;
  doc finance_private.yael_commission_documents;
  actor uuid := auth.uid();
begin
  if not (
    public.app_has_permission('view_finance_yael_commissions')
    or public.app_has_permission('approve_proposals_agreements')
  ) then
    raise exception 'yael_commission_generate_forbidden' using errcode = '42501';
  end if;

  year_i := nullif(p_payload->>'periodYear', '')::int;
  month_i := nullif(p_payload->>'periodMonth', '')::int;
  if year_i is null or month_i is null or month_i < 1 or month_i > 12 then
    raise exception 'yael_commission_period_required';
  end if;

  perform pg_advisory_xact_lock(hashtext('yael_commission_gen:' || year_i::text || ':' || month_i::text));

  select greatest(
    coalesce(max(version), 0),
    coalesce(nullif(p_payload->>'sharepointMaxVersion', '')::int, 0)
  ) + 1 into next_version
  from finance_private.yael_commission_documents
  where period_year = year_i and period_month = month_i;
  if next_version < 1 then next_version := 1; end if;

  file_name := finance_private.commission_pdf_file_name('YAEL', year_i, month_i, next_version);

  insert into finance_private.yael_commission_documents (
    period_year, period_month, document_date, status, version, snapshot,
    collection_rows, manual_adjustments, source_receipt_ids, source_allocation_ids,
    total_collections, commission_rate, commission_amount,
    base_salary, vat_rate, vat_amount, total_before_vat, total_with_vat,
    show_optional_payment, paid_amount, paid_date, previous_balance, optional_total,
    document_html_snapshot, final_pdf_file_name,
    sharepoint_status, generated_at, generated_by, created_by, updated_by
  ) values (
    year_i, month_i,
    coalesce(nullif(p_payload->>'documentDate', '')::date, current_date),
    'draft', next_version,
    coalesce(p_payload->'snapshot', '{}'::jsonb),
    coalesce(p_payload->'collectionRows', '[]'::jsonb),
    coalesce(p_payload->'manualAdjustments', '[]'::jsonb),
    coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceReceiptIds', '[]'::jsonb)) t(x)), '{}'::uuid[]),
    coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceAllocationIds', '[]'::jsonb)) t(x)), '{}'::uuid[]),
    coalesce((p_payload->>'totalCollections')::numeric, 0),
    coalesce((p_payload->>'commissionRate')::numeric, 0.06),
    coalesce((p_payload->>'commissionAmount')::numeric, 0),
    coalesce((p_payload->>'baseSalary')::numeric, 14000),
    coalesce((p_payload->>'vatRate')::numeric, 0.18),
    coalesce((p_payload->>'vatAmount')::numeric, 0),
    coalesce((p_payload->>'totalBeforeVat')::numeric, 0),
    coalesce((p_payload->>'totalWithVat')::numeric, 0),
    coalesce((p_payload->>'showOptionalPayment')::boolean, false),
    coalesce((p_payload->>'paidAmount')::numeric, 0),
    nullif(p_payload->>'paidDate', '')::date,
    coalesce((p_payload->>'previousBalance')::numeric, 0),
    coalesce((p_payload->>'optionalTotal')::numeric, 0),
    nullif(p_payload->>'documentHtmlSnapshot', ''),
    file_name,
    'pending', now(), actor, actor, actor
  )
  returning * into doc;

  return to_jsonb(doc);
end;
$$;

create or replace function public.finance_israa_begin_commission_generation(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  year_i int;
  month_i int;
  next_version int;
  file_name text;
  doc finance_private.israa_commission_documents;
  actor uuid := auth.uid();
begin
  if not (
    public.app_has_permission('view_finance_israa_commissions')
    or public.app_has_permission('approve_proposals_agreements')
  ) then
    raise exception 'israa_commission_generate_forbidden' using errcode = '42501';
  end if;

  year_i := nullif(p_payload->>'periodYear', '')::int;
  month_i := nullif(p_payload->>'periodMonth', '')::int;
  if year_i is null or month_i is null or month_i < 1 or month_i > 12 then
    raise exception 'israa_commission_period_required';
  end if;

  perform pg_advisory_xact_lock(hashtext('israa_commission_gen:' || year_i::text || ':' || month_i::text));

  select greatest(
    coalesce(max(version), 0),
    coalesce(nullif(p_payload->>'sharepointMaxVersion', '')::int, 0)
  ) + 1 into next_version
  from finance_private.israa_commission_documents
  where period_year = year_i and period_month = month_i;
  if next_version < 1 then next_version := 1; end if;

  file_name := finance_private.commission_pdf_file_name('ESRAA', year_i, month_i, next_version);

  insert into finance_private.israa_commission_documents (
    period_year, period_month, document_date, status, version, snapshot,
    collection_rows, manual_adjustments, source_receipt_ids, source_allocation_ids,
    total_collections, commission_rate, commission_amount,
    document_html_snapshot, final_pdf_file_name,
    sharepoint_status, generated_at, generated_by, created_by, updated_by
  ) values (
    year_i, month_i,
    coalesce(nullif(p_payload->>'documentDate', '')::date, current_date),
    'draft', next_version,
    coalesce(p_payload->'snapshot', '{}'::jsonb),
    coalesce(p_payload->'collectionRows', '[]'::jsonb),
    coalesce(p_payload->'manualAdjustments', '[]'::jsonb),
    coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceReceiptIds', '[]'::jsonb)) t(x)), '{}'::uuid[]),
    coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceAllocationIds', '[]'::jsonb)) t(x)), '{}'::uuid[]),
    coalesce((p_payload->>'totalCollections')::numeric, 0),
    coalesce((p_payload->>'commissionRate')::numeric, 0.10),
    coalesce((p_payload->>'commissionAmount')::numeric, 0),
    nullif(p_payload->>'documentHtmlSnapshot', ''),
    file_name,
    'pending', now(), actor, actor, actor
  )
  returning * into doc;

  return to_jsonb(doc);
end;
$$;
