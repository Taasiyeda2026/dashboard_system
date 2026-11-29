begin;

-- Signature / PDF columns for Yael commission documents (extend existing table; no new management system).
alter table finance_private.yael_commission_documents
  drop constraint if exists yael_commission_documents_status_check;

alter table finance_private.yael_commission_documents
  add constraint yael_commission_documents_status_check
  check (status in ('draft', 'pending_signature', 'final', 'superseded'));

alter table finance_private.yael_commission_documents
  add column if not exists signature_meta jsonb not null default '{}'::jsonb,
  add column if not exists approved_by uuid,
  add column if not exists approved_at timestamptz,
  add column if not exists submitted_for_signature_at timestamptz,
  add column if not exists submitted_for_signature_by uuid,
  add column if not exists document_html_snapshot text,
  add column if not exists final_pdf_path text,
  add column if not exists final_pdf_file_name text;

drop index if exists finance_private.yael_commission_one_pending_per_month;
create unique index yael_commission_one_pending_per_month
  on finance_private.yael_commission_documents (period_year, period_month)
  where status = 'pending_signature';

-- Same for Israa.
alter table finance_private.israa_commission_documents
  drop constraint if exists israa_commission_documents_status_check;

alter table finance_private.israa_commission_documents
  add constraint israa_commission_documents_status_check
  check (status in ('draft', 'pending_signature', 'final', 'superseded'));

alter table finance_private.israa_commission_documents
  add column if not exists signature_meta jsonb not null default '{}'::jsonb,
  add column if not exists approved_by uuid,
  add column if not exists approved_at timestamptz,
  add column if not exists submitted_for_signature_at timestamptz,
  add column if not exists submitted_for_signature_by uuid,
  add column if not exists document_html_snapshot text,
  add column if not exists final_pdf_path text,
  add column if not exists final_pdf_file_name text;

drop index if exists finance_private.israa_commission_one_pending_per_month;
create unique index israa_commission_one_pending_per_month
  on finance_private.israa_commission_documents (period_year, period_month)
  where status = 'pending_signature';

create or replace function finance_private.can_sign_commission_documents()
returns boolean
language sql
stable
set search_path = ''
as $$
  select auth.uid() is not null
    and coalesce(
      public.app_current_role() = 'admin'
      or public.app_has_permission('approve_proposals_agreements'),
      false
    );
$$;

-- Storage for signed commission PDFs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'commission-final-pdfs',
  'commission-final-pdfs',
  false,
  15728640,
  array['application/pdf']::text[]
)
on conflict (id) do update
set
  name = excluded.name,
  public = false,
  file_size_limit = 15728640,
  allowed_mime_types = array['application/pdf']::text[];

drop policy if exists commission_final_pdfs_select on storage.objects;
create policy commission_final_pdfs_select
on storage.objects
for select
to authenticated
using (
  bucket_id = 'commission-final-pdfs'
  and (
    public.app_current_role() = 'admin'
    or public.app_has_permission('view_finance_yael_commissions')
    or public.app_has_permission('view_finance_israa_commissions')
    or public.app_has_permission('approve_proposals_agreements')
  )
);

drop policy if exists commission_final_pdfs_insert on storage.objects;
create policy commission_final_pdfs_insert
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'commission-final-pdfs'
  and finance_private.can_sign_commission_documents()
);

drop policy if exists commission_final_pdfs_update on storage.objects;
create policy commission_final_pdfs_update
on storage.objects
for update
to authenticated
using (
  bucket_id = 'commission-final-pdfs'
  and finance_private.can_sign_commission_documents()
)
with check (
  bucket_id = 'commission-final-pdfs'
  and finance_private.can_sign_commission_documents()
);

-- Yael: save supports draft + pending_signature (transfer). Finalization happens via sign RPC.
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
  doc_id uuid;
  status_text text;
  html_snapshot text;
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

  if status_text = 'pending_signature' then
    if coalesce(html_snapshot, '') = '' then
      raise exception 'yael_commission_html_snapshot_required';
    end if;
    select id into doc_id
    from finance_private.yael_commission_documents
    where period_year = year_i and period_month = month_i and status = 'pending_signature'
    for update;

    if doc_id is not null then
      update finance_private.yael_commission_documents set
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
        document_html_snapshot = html_snapshot,
        submitted_for_signature_at = now(),
        submitted_for_signature_by = auth.uid(),
        updated_by = auth.uid(),
        updated_at = now()
      where id = doc_id
      returning * into doc;
    else
      doc_id := coalesce(nullif(p_payload->>'id', '')::uuid, gen_random_uuid());
      insert into finance_private.yael_commission_documents (
        id, period_year, period_month, document_date, status, version, snapshot,
        collection_rows, manual_adjustments, source_receipt_ids, source_allocation_ids,
        total_collections, commission_rate, commission_amount, base_salary, vat_rate, vat_amount,
        total_before_vat, total_with_vat, show_optional_payment, paid_amount, paid_date,
        previous_balance, optional_total, created_by, updated_by,
        submitted_for_signature_at, submitted_for_signature_by, document_html_snapshot
      ) values (
        doc_id, year_i, month_i,
        coalesce(nullif(p_payload->>'documentDate', '')::date, (now() at time zone 'Asia/Jerusalem')::date),
        'pending_signature', 1,
        coalesce(p_payload->'snapshot', '{}'::jsonb),
        coalesce(p_payload->'collectionRows', '[]'::jsonb),
        coalesce(p_payload->'manualAdjustments', '[]'::jsonb),
        coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceReceiptIds', '[]'::jsonb)) value), '{}'),
        coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceAllocationIds', '[]'::jsonb)) value), '{}'),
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
        auth.uid(), auth.uid(),
        now(), auth.uid(), html_snapshot
      )
      returning * into doc;
    end if;

    delete from finance_private.yael_commission_documents
    where period_year = year_i and period_month = month_i and status = 'draft';
  else
    doc_id := coalesce(nullif(p_payload->>'id', '')::uuid, gen_random_uuid());
    insert into finance_private.yael_commission_documents (
      id, period_year, period_month, document_date, status, version, snapshot,
      collection_rows, manual_adjustments, source_receipt_ids, source_allocation_ids,
      total_collections, commission_rate, commission_amount, base_salary, vat_rate, vat_amount,
      total_before_vat, total_with_vat, show_optional_payment, paid_amount, paid_date,
      previous_balance, optional_total, created_by, updated_by
    ) values (
      doc_id, year_i, month_i,
      coalesce(nullif(p_payload->>'documentDate', '')::date, (now() at time zone 'Asia/Jerusalem')::date),
      'draft', 1,
      coalesce(p_payload->'snapshot', '{}'::jsonb),
      coalesce(p_payload->'collectionRows', '[]'::jsonb),
      coalesce(p_payload->'manualAdjustments', '[]'::jsonb),
      coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceReceiptIds', '[]'::jsonb)) value), '{}'),
      coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceAllocationIds', '[]'::jsonb)) value), '{}'),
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
      auth.uid(), auth.uid()
    )
    on conflict (period_year, period_month) where status = 'draft'
    do update set
      document_date = excluded.document_date,
      snapshot = excluded.snapshot,
      collection_rows = excluded.collection_rows,
      manual_adjustments = excluded.manual_adjustments,
      source_receipt_ids = excluded.source_receipt_ids,
      source_allocation_ids = excluded.source_allocation_ids,
      total_collections = excluded.total_collections,
      commission_rate = excluded.commission_rate,
      commission_amount = excluded.commission_amount,
      base_salary = excluded.base_salary,
      vat_rate = excluded.vat_rate,
      vat_amount = excluded.vat_amount,
      total_before_vat = excluded.total_before_vat,
      total_with_vat = excluded.total_with_vat,
      show_optional_payment = excluded.show_optional_payment,
      paid_amount = excluded.paid_amount,
      paid_date = excluded.paid_date,
      previous_balance = excluded.previous_balance,
      optional_total = excluded.optional_total,
      updated_by = auth.uid(),
      updated_at = now()
    returning * into doc;
  end if;

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    case when status_text = 'pending_signature' then 'yael_commission_submitted_for_signature' else 'yael_commission_draft_saved' end,
    auth.uid(),
    jsonb_build_object('id', doc.id, 'period', make_date(year_i, month_i, 1), 'status', doc.status, 'version', doc.version)
  );

  return to_jsonb(doc);
end;
$$;

create or replace function public.finance_yael_sign_commission_document(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.yael_commission_documents;
  existing_final finance_private.yael_commission_documents;
  next_version int;
  sig jsonb;
  pdf_path text;
  pdf_name text;
begin
  if not finance_private.can_sign_commission_documents() then
    raise exception 'yael_commission_sign_forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'invalid_yael_commission_sign_payload';
  end if;

  select * into doc
  from finance_private.yael_commission_documents
  where id = nullif(p_payload->>'id', '')::uuid
  for update;
  if doc.id is null then
    raise exception 'yael_commission_document_not_found';
  end if;
  if doc.status is distinct from 'pending_signature' then
    raise exception 'yael_commission_not_pending_signature';
  end if;

  sig := coalesce(p_payload->'signatureMeta', '{}'::jsonb);
  if coalesce(sig->>'signer_name', '') = '' or coalesce(sig->>'signed_at', '') = '' then
    raise exception 'yael_commission_signature_meta_required';
  end if;
  pdf_path := nullif(p_payload->>'finalPdfPath', '');
  pdf_name := nullif(p_payload->>'finalPdfFileName', '');
  if coalesce(pdf_path, '') = '' then
    raise exception 'yael_commission_signed_pdf_required';
  end if;

  select * into existing_final
  from finance_private.yael_commission_documents
  where period_year = doc.period_year and period_month = doc.period_month and status = 'final'
  for update;
  if existing_final.id is not null then
    update finance_private.yael_commission_documents
      set status = 'superseded', updated_at = now(), updated_by = auth.uid()
    where id = existing_final.id;
    next_version := existing_final.version + 1;
  else
    select coalesce(max(version), 0) + 1 into next_version
    from finance_private.yael_commission_documents
    where period_year = doc.period_year and period_month = doc.period_month
      and status in ('final', 'superseded');
    if next_version < 1 then next_version := 1; end if;
  end if;

  update finance_private.yael_commission_documents
  set
    status = 'final',
    version = next_version,
    signature_meta = sig,
    approved_by = auth.uid(),
    approved_at = now(),
    finalized_at = now(),
    finalized_by = auth.uid(),
    final_pdf_path = pdf_path,
    final_pdf_file_name = coalesce(pdf_name, 'commission-signed.pdf'),
    updated_by = auth.uid(),
    updated_at = now()
  where id = doc.id
  returning * into doc;

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    'yael_commission_signed',
    auth.uid(),
    jsonb_build_object('id', doc.id, 'period', make_date(doc.period_year, doc.period_month, 1), 'version', doc.version)
  );

  return to_jsonb(doc);
end;
$$;

-- Israa save + sign (mirror).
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
  doc_id uuid;
  status_text text;
  html_snapshot text;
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

  if status_text = 'pending_signature' then
    if coalesce(html_snapshot, '') = '' then
      raise exception 'israa_commission_html_snapshot_required';
    end if;
    select id into doc_id
    from finance_private.israa_commission_documents
    where period_year = year_i and period_month = month_i and status = 'pending_signature'
    for update;

    if doc_id is not null then
      update finance_private.israa_commission_documents set
        document_date = coalesce(nullif(p_payload->>'documentDate', '')::date, document_date),
        snapshot = coalesce(p_payload->'snapshot', snapshot),
        collection_rows = coalesce(p_payload->'collectionRows', collection_rows),
        manual_adjustments = coalesce(p_payload->'manualAdjustments', manual_adjustments),
        source_receipt_ids = coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceReceiptIds', '[]'::jsonb)) value), source_receipt_ids),
        source_allocation_ids = coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceAllocationIds', '[]'::jsonb)) value), source_allocation_ids),
        total_collections = coalesce((p_payload->>'totalCollections')::numeric, total_collections),
        commission_rate = coalesce((p_payload->>'commissionRate')::numeric, commission_rate),
        commission_amount = coalesce((p_payload->>'commissionAmount')::numeric, commission_amount),
        document_html_snapshot = html_snapshot,
        submitted_for_signature_at = now(),
        submitted_for_signature_by = auth.uid(),
        updated_by = auth.uid(),
        updated_at = now()
      where id = doc_id
      returning * into doc;
    else
      doc_id := coalesce(nullif(p_payload->>'id', '')::uuid, gen_random_uuid());
      insert into finance_private.israa_commission_documents (
        id, period_year, period_month, document_date, status, version, snapshot,
        collection_rows, manual_adjustments, source_receipt_ids, source_allocation_ids,
        total_collections, commission_rate, commission_amount,
        created_by, updated_by,
        submitted_for_signature_at, submitted_for_signature_by, document_html_snapshot
      ) values (
        doc_id, year_i, month_i,
        coalesce(nullif(p_payload->>'documentDate', '')::date, (now() at time zone 'Asia/Jerusalem')::date),
        'pending_signature', 1,
        coalesce(p_payload->'snapshot', '{}'::jsonb),
        coalesce(p_payload->'collectionRows', '[]'::jsonb),
        coalesce(p_payload->'manualAdjustments', '[]'::jsonb),
        coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceReceiptIds', '[]'::jsonb)) value), '{}'),
        coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceAllocationIds', '[]'::jsonb)) value), '{}'),
        coalesce((p_payload->>'totalCollections')::numeric, 0),
        coalesce((p_payload->>'commissionRate')::numeric, 0.10),
        coalesce((p_payload->>'commissionAmount')::numeric, 0),
        auth.uid(), auth.uid(),
        now(), auth.uid(), html_snapshot
      )
      returning * into doc;
    end if;

    delete from finance_private.israa_commission_documents
    where period_year = year_i and period_month = month_i and status = 'draft';
  else
    doc_id := coalesce(nullif(p_payload->>'id', '')::uuid, gen_random_uuid());
    insert into finance_private.israa_commission_documents (
      id, period_year, period_month, document_date, status, version, snapshot,
      collection_rows, manual_adjustments, source_receipt_ids, source_allocation_ids,
      total_collections, commission_rate, commission_amount,
      created_by, updated_by
    ) values (
      doc_id, year_i, month_i,
      coalesce(nullif(p_payload->>'documentDate', '')::date, (now() at time zone 'Asia/Jerusalem')::date),
      'draft', 1,
      coalesce(p_payload->'snapshot', '{}'::jsonb),
      coalesce(p_payload->'collectionRows', '[]'::jsonb),
      coalesce(p_payload->'manualAdjustments', '[]'::jsonb),
      coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceReceiptIds', '[]'::jsonb)) value), '{}'),
      coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(p_payload->'sourceAllocationIds', '[]'::jsonb)) value), '{}'),
      coalesce((p_payload->>'totalCollections')::numeric, 0),
      coalesce((p_payload->>'commissionRate')::numeric, 0.10),
      coalesce((p_payload->>'commissionAmount')::numeric, 0),
      auth.uid(), auth.uid()
    )
    on conflict (period_year, period_month) where status = 'draft'
    do update set
      document_date = excluded.document_date,
      snapshot = excluded.snapshot,
      collection_rows = excluded.collection_rows,
      manual_adjustments = excluded.manual_adjustments,
      source_receipt_ids = excluded.source_receipt_ids,
      source_allocation_ids = excluded.source_allocation_ids,
      total_collections = excluded.total_collections,
      commission_rate = excluded.commission_rate,
      commission_amount = excluded.commission_amount,
      updated_by = auth.uid(),
      updated_at = now()
    returning * into doc;
  end if;

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    case when status_text = 'pending_signature' then 'israa_commission_submitted_for_signature' else 'israa_commission_draft_saved' end,
    auth.uid(),
    jsonb_build_object('id', doc.id, 'period', make_date(year_i, month_i, 1), 'status', doc.status, 'version', doc.version)
  );

  return to_jsonb(doc);
end;
$$;

create or replace function public.finance_israa_sign_commission_document(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.israa_commission_documents;
  existing_final finance_private.israa_commission_documents;
  next_version int;
  sig jsonb;
  pdf_path text;
  pdf_name text;
begin
  if not finance_private.can_sign_commission_documents() then
    raise exception 'israa_commission_sign_forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'invalid_israa_commission_sign_payload';
  end if;

  select * into doc
  from finance_private.israa_commission_documents
  where id = nullif(p_payload->>'id', '')::uuid
  for update;
  if doc.id is null then
    raise exception 'israa_commission_document_not_found';
  end if;
  if doc.status is distinct from 'pending_signature' then
    raise exception 'israa_commission_not_pending_signature';
  end if;

  sig := coalesce(p_payload->'signatureMeta', '{}'::jsonb);
  if coalesce(sig->>'signer_name', '') = '' or coalesce(sig->>'signed_at', '') = '' then
    raise exception 'israa_commission_signature_meta_required';
  end if;
  pdf_path := nullif(p_payload->>'finalPdfPath', '');
  pdf_name := nullif(p_payload->>'finalPdfFileName', '');
  if coalesce(pdf_path, '') = '' then
    raise exception 'israa_commission_signed_pdf_required';
  end if;

  select * into existing_final
  from finance_private.israa_commission_documents
  where period_year = doc.period_year and period_month = doc.period_month and status = 'final'
  for update;
  if existing_final.id is not null then
    update finance_private.israa_commission_documents
      set status = 'superseded', updated_at = now(), updated_by = auth.uid()
    where id = existing_final.id;
    next_version := existing_final.version + 1;
  else
    select coalesce(max(version), 0) + 1 into next_version
    from finance_private.israa_commission_documents
    where period_year = doc.period_year and period_month = doc.period_month
      and status in ('final', 'superseded');
    if next_version < 1 then next_version := 1; end if;
  end if;

  update finance_private.israa_commission_documents
  set
    status = 'final',
    version = next_version,
    signature_meta = sig,
    approved_by = auth.uid(),
    approved_at = now(),
    finalized_at = now(),
    finalized_by = auth.uid(),
    final_pdf_path = pdf_path,
    final_pdf_file_name = coalesce(pdf_name, 'commission-signed.pdf'),
    updated_by = auth.uid(),
    updated_at = now()
  where id = doc.id
  returning * into doc;

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    'israa_commission_signed',
    auth.uid(),
    jsonb_build_object('id', doc.id, 'period', make_date(doc.period_year, doc.period_month, 1), 'version', doc.version)
  );

  return to_jsonb(doc);
end;
$$;

revoke all on function public.finance_yael_sign_commission_document(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.finance_israa_sign_commission_document(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.finance_yael_sign_commission_document(jsonb) to authenticated;
grant execute on function public.finance_israa_sign_commission_document(jsonb) to authenticated;
grant execute on function public.finance_yael_save_commission_document(jsonb) to authenticated;
grant execute on function public.finance_israa_save_commission_document(jsonb) to authenticated;

commit;
