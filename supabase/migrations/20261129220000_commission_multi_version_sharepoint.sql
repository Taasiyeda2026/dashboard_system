-- Multi-version commission certificates with SharePoint-only PDF storage.
-- Version is allocated at generate time; signing keeps the same version.
-- Multiple drafts/pending/finals allowed per month; prior signatures are never cancelled by a new generate.

alter table finance_private.yael_commission_documents
  add column if not exists sharepoint_drive_id text,
  add column if not exists sharepoint_item_id text,
  add column if not exists sharepoint_web_url text,
  add column if not exists sharepoint_status text not null default 'none'
    check (sharepoint_status in ('none', 'pending', 'stored', 'failed')),
  add column if not exists generated_at timestamptz,
  add column if not exists generated_by uuid,
  add column if not exists sharepoint_error text;

alter table finance_private.israa_commission_documents
  add column if not exists sharepoint_drive_id text,
  add column if not exists sharepoint_item_id text,
  add column if not exists sharepoint_web_url text,
  add column if not exists sharepoint_status text not null default 'none'
    check (sharepoint_status in ('none', 'pending', 'stored', 'failed')),
  add column if not exists generated_at timestamptz,
  add column if not exists generated_by uuid,
  add column if not exists sharepoint_error text;

-- Allow multiple versions / workflows in the same month.
drop index if exists finance_private.yael_commission_one_draft_per_month;
drop index if exists finance_private.yael_commission_one_active_final_per_month;
drop index if exists finance_private.yael_commission_one_pending_per_month;
drop index if exists finance_private.yael_commission_final_version_unique;

drop index if exists finance_private.israa_commission_one_draft_per_month;
drop index if exists finance_private.israa_commission_one_active_final_per_month;
drop index if exists finance_private.israa_commission_one_pending_per_month;
drop index if exists finance_private.israa_commission_final_version_unique;

create unique index if not exists yael_commission_version_unique
  on finance_private.yael_commission_documents (period_year, period_month, version);

create unique index if not exists israa_commission_version_unique
  on finance_private.israa_commission_documents (period_year, period_month, version);

create or replace function finance_private.commission_file_month_code(p_month integer)
returns text
language sql
immutable
as $$
  select case p_month
    when 1 then 'JAN' when 2 then 'FEB' when 3 then 'MAR' when 4 then 'APR'
    when 5 then 'MAY' when 6 then 'JUN' when 7 then 'JUL' when 8 then 'AUG'
    when 9 then 'SEP' when 10 then 'OCT' when 11 then 'NOV' when 12 then 'DEC'
    else null
  end;
$$;

create or replace function finance_private.commission_pdf_file_name(
  p_marketer text,
  p_year integer,
  p_month integer,
  p_version integer
) returns text
language sql
immutable
as $$
  select upper(trim(p_marketer))
    || '-'
    || finance_private.commission_file_month_code(p_month)
    || p_year::text
    || '-'
    || greatest(p_version, 1)::text
    || '.pdf';
$$;

-- Atomic begin-generate: allocate next version and insert draft row (SharePoint pending).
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

  select coalesce(max(version), 0) + 1 into next_version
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

create or replace function public.finance_yael_complete_commission_generation(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.yael_commission_documents;
  ok boolean;
begin
  if not (
    public.app_has_permission('view_finance_yael_commissions')
    or public.app_has_permission('approve_proposals_agreements')
  ) then
    raise exception 'yael_commission_generate_forbidden' using errcode = '42501';
  end if;

  select * into doc
  from finance_private.yael_commission_documents
  where id = nullif(p_payload->>'id', '')::uuid
  for update;
  if doc.id is null then
    raise exception 'yael_commission_document_not_found';
  end if;

  ok := coalesce((p_payload->>'ok')::boolean, false);
  if ok then
    if coalesce(nullif(p_payload->>'sharepointItemId', ''), '') = ''
       or coalesce(nullif(p_payload->>'sharepointWebUrl', ''), '') = '' then
      raise exception 'yael_commission_sharepoint_meta_required';
    end if;
    update finance_private.yael_commission_documents
    set
      sharepoint_drive_id = nullif(p_payload->>'sharepointDriveId', ''),
      sharepoint_item_id = nullif(p_payload->>'sharepointItemId', ''),
      sharepoint_web_url = nullif(p_payload->>'sharepointWebUrl', ''),
      sharepoint_status = 'stored',
      sharepoint_error = null,
      final_pdf_file_name = coalesce(nullif(p_payload->>'finalPdfFileName', ''), final_pdf_file_name),
      document_html_snapshot = coalesce(nullif(p_payload->>'documentHtmlSnapshot', ''), document_html_snapshot),
      updated_by = auth.uid(),
      updated_at = now()
    where id = doc.id
    returning * into doc;
  else
    update finance_private.yael_commission_documents
    set
      sharepoint_status = 'failed',
      sharepoint_error = left(coalesce(p_payload->>'error', 'sharepoint_upload_failed'), 1000),
      updated_by = auth.uid(),
      updated_at = now()
    where id = doc.id
    returning * into doc;
  end if;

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

  select coalesce(max(version), 0) + 1 into next_version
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

create or replace function public.finance_israa_complete_commission_generation(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.israa_commission_documents;
  ok boolean;
begin
  if not (
    public.app_has_permission('view_finance_israa_commissions')
    or public.app_has_permission('approve_proposals_agreements')
  ) then
    raise exception 'israa_commission_generate_forbidden' using errcode = '42501';
  end if;

  select * into doc
  from finance_private.israa_commission_documents
  where id = nullif(p_payload->>'id', '')::uuid
  for update;
  if doc.id is null then
    raise exception 'israa_commission_document_not_found';
  end if;

  ok := coalesce((p_payload->>'ok')::boolean, false);
  if ok then
    if coalesce(nullif(p_payload->>'sharepointItemId', ''), '') = ''
       or coalesce(nullif(p_payload->>'sharepointWebUrl', ''), '') = '' then
      raise exception 'israa_commission_sharepoint_meta_required';
    end if;
    update finance_private.israa_commission_documents
    set
      sharepoint_drive_id = nullif(p_payload->>'sharepointDriveId', ''),
      sharepoint_item_id = nullif(p_payload->>'sharepointItemId', ''),
      sharepoint_web_url = nullif(p_payload->>'sharepointWebUrl', ''),
      sharepoint_status = 'stored',
      sharepoint_error = null,
      final_pdf_file_name = coalesce(nullif(p_payload->>'finalPdfFileName', ''), final_pdf_file_name),
      document_html_snapshot = coalesce(nullif(p_payload->>'documentHtmlSnapshot', ''), document_html_snapshot),
      updated_by = auth.uid(),
      updated_at = now()
    where id = doc.id
    returning * into doc;
  else
    update finance_private.israa_commission_documents
    set
      sharepoint_status = 'failed',
      sharepoint_error = left(coalesce(p_payload->>'error', 'sharepoint_upload_failed'), 1000),
      updated_by = auth.uid(),
      updated_at = now()
    where id = doc.id
    returning * into doc;
  end if;

  return to_jsonb(doc);
end;
$$;

-- Sign keeps the same version and does not supersede other signed versions.
create or replace function public.finance_yael_sign_commission_document(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.yael_commission_documents;
  sig jsonb;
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
  if coalesce(nullif(p_payload->>'sharepointItemId', ''), doc.sharepoint_item_id, '') = '' then
    raise exception 'yael_commission_signed_pdf_required';
  end if;

  update finance_private.yael_commission_documents
  set
    status = 'final',
    signature_meta = sig,
    approved_by = auth.uid(),
    approved_at = now(),
    finalized_at = now(),
    finalized_by = auth.uid(),
    sharepoint_drive_id = coalesce(nullif(p_payload->>'sharepointDriveId', ''), sharepoint_drive_id),
    sharepoint_item_id = coalesce(nullif(p_payload->>'sharepointItemId', ''), sharepoint_item_id),
    sharepoint_web_url = coalesce(nullif(p_payload->>'sharepointWebUrl', ''), sharepoint_web_url),
    sharepoint_status = 'stored',
    final_pdf_file_name = coalesce(nullif(p_payload->>'finalPdfFileName', ''), final_pdf_file_name),
    final_pdf_path = null,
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

create or replace function public.finance_israa_sign_commission_document(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.israa_commission_documents;
  sig jsonb;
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
  if coalesce(nullif(p_payload->>'sharepointItemId', ''), doc.sharepoint_item_id, '') = '' then
    raise exception 'israa_commission_signed_pdf_required';
  end if;

  update finance_private.israa_commission_documents
  set
    status = 'final',
    signature_meta = sig,
    approved_by = auth.uid(),
    approved_at = now(),
    finalized_at = now(),
    finalized_by = auth.uid(),
    sharepoint_drive_id = coalesce(nullif(p_payload->>'sharepointDriveId', ''), sharepoint_drive_id),
    sharepoint_item_id = coalesce(nullif(p_payload->>'sharepointItemId', ''), sharepoint_item_id),
    sharepoint_web_url = coalesce(nullif(p_payload->>'sharepointWebUrl', ''), sharepoint_web_url),
    sharepoint_status = 'stored',
    final_pdf_file_name = coalesce(nullif(p_payload->>'finalPdfFileName', ''), final_pdf_file_name),
    final_pdf_path = null,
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

revoke all on function public.finance_yael_begin_commission_generation(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.finance_yael_complete_commission_generation(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.finance_israa_begin_commission_generation(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.finance_israa_complete_commission_generation(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.finance_yael_sign_commission_document(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.finance_israa_sign_commission_document(jsonb) from public, anon, authenticated, service_role;

grant execute on function public.finance_yael_begin_commission_generation(jsonb) to authenticated;
grant execute on function public.finance_yael_complete_commission_generation(jsonb) to authenticated;
grant execute on function public.finance_israa_begin_commission_generation(jsonb) to authenticated;
grant execute on function public.finance_israa_complete_commission_generation(jsonb) to authenticated;
grant execute on function public.finance_yael_sign_commission_document(jsonb) to authenticated;
grant execute on function public.finance_israa_sign_commission_document(jsonb) to authenticated;
