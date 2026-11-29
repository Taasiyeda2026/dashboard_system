begin;

-- Prevent duplicate primary-key inserts when a client retries/signs from an
-- unsigned legacy final row and sends an existing id back into save payload.
-- The save flow stays draft|pending_signature only; finalization remains in sign RPCs.

create or replace function public.finance_yael_save_commission_document(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.yael_commission_documents;
  existing_pending finance_private.yael_commission_documents;
  existing_target finance_private.yael_commission_documents;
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

  if status_text = 'pending_signature' then
    if coalesce(html_snapshot, '') = '' then
      raise exception 'yael_commission_html_snapshot_required';
    end if;

    perform pg_advisory_xact_lock(61129, year_i * 100 + month_i);

    select *
    into existing_pending
    from finance_private.yael_commission_documents
    where period_year = year_i
      and period_month = month_i
      and status = 'pending_signature'
    order by updated_at desc, id desc
    limit 1
    for update;

    if existing_pending.id is not null then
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
      where id = existing_pending.id
      returning * into doc;
    else
      payload_id := nullif(p_payload->>'id', '')::uuid;

      if payload_id is not null then
        select *
        into existing_target
        from finance_private.yael_commission_documents
        where id = payload_id
        for update;
      end if;

      if existing_target.id is not null and (existing_target.period_year <> year_i or existing_target.period_month <> month_i) then
        raise exception 'yael_commission_id_month_mismatch';
      end if;

      if existing_target.id is not null and existing_target.status = 'final' and (
        coalesce(existing_target.signature_meta->'signature'->>'image', '') <> ''
        or coalesce(existing_target.signature_meta->>'signed_at', '') <> ''
        or coalesce(existing_target.final_pdf_path, '') <> ''
      ) then
        raise exception 'yael_commission_already_signed';
      end if;

      if existing_target.id is null then
        select *
        into existing_target
        from finance_private.yael_commission_documents
        where period_year = year_i
          and period_month = month_i
          and status = 'final'
          and coalesce(signature_meta->'signature'->>'image', '') = ''
          and coalesce(signature_meta->>'signed_at', '') = ''
          and coalesce(final_pdf_path, '') = ''
        order by updated_at desc, id desc
        limit 1
        for update;
      end if;

      if existing_target.id is not null and existing_target.status in ('draft', 'final') then
        update finance_private.yael_commission_documents set
          status = 'pending_signature',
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
        where id = existing_target.id
        returning * into doc;
      else
        insert into finance_private.yael_commission_documents (
          id, period_year, period_month, document_date, status, version, snapshot,
          collection_rows, manual_adjustments, source_receipt_ids, source_allocation_ids,
          total_collections, commission_rate, commission_amount, base_salary, vat_rate, vat_amount,
          total_before_vat, total_with_vat, show_optional_payment, paid_amount, paid_date,
          previous_balance, optional_total, created_by, updated_by,
          submitted_for_signature_at, submitted_for_signature_by, document_html_snapshot
        ) values (
          gen_random_uuid(), year_i, month_i,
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
    end if;

    delete from finance_private.yael_commission_documents
    where period_year = year_i and period_month = month_i and status = 'draft' and id <> doc.id;
  else
    insert into finance_private.yael_commission_documents (
      id, period_year, period_month, document_date, status, version, snapshot,
      collection_rows, manual_adjustments, source_receipt_ids, source_allocation_ids,
      total_collections, commission_rate, commission_amount, base_salary, vat_rate, vat_amount,
      total_before_vat, total_with_vat, show_optional_payment, paid_amount, paid_date,
      previous_balance, optional_total, created_by, updated_by
    ) values (
      coalesce(nullif(p_payload->>'id', '')::uuid, gen_random_uuid()), year_i, month_i,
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

create or replace function public.finance_israa_save_commission_document(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.israa_commission_documents;
  existing_pending finance_private.israa_commission_documents;
  existing_target finance_private.israa_commission_documents;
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

  if status_text = 'pending_signature' then
    if coalesce(html_snapshot, '') = '' then
      raise exception 'israa_commission_html_snapshot_required';
    end if;

    perform pg_advisory_xact_lock(62129, year_i * 100 + month_i);

    select *
    into existing_pending
    from finance_private.israa_commission_documents
    where period_year = year_i
      and period_month = month_i
      and status = 'pending_signature'
    order by updated_at desc, id desc
    limit 1
    for update;

    if existing_pending.id is not null then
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
      where id = existing_pending.id
      returning * into doc;
    else
      payload_id := nullif(p_payload->>'id', '')::uuid;

      if payload_id is not null then
        select *
        into existing_target
        from finance_private.israa_commission_documents
        where id = payload_id
        for update;
      end if;

      if existing_target.id is not null and (existing_target.period_year <> year_i or existing_target.period_month <> month_i) then
        raise exception 'israa_commission_id_month_mismatch';
      end if;

      if existing_target.id is not null and existing_target.status = 'final' and (
        coalesce(existing_target.signature_meta->'signature'->>'image', '') <> ''
        or coalesce(existing_target.signature_meta->>'signed_at', '') <> ''
        or coalesce(existing_target.final_pdf_path, '') <> ''
      ) then
        raise exception 'israa_commission_already_signed';
      end if;

      if existing_target.id is null then
        select *
        into existing_target
        from finance_private.israa_commission_documents
        where period_year = year_i
          and period_month = month_i
          and status = 'final'
          and coalesce(signature_meta->'signature'->>'image', '') = ''
          and coalesce(signature_meta->>'signed_at', '') = ''
          and coalesce(final_pdf_path, '') = ''
        order by updated_at desc, id desc
        limit 1
        for update;
      end if;

      if existing_target.id is not null and existing_target.status in ('draft', 'final') then
        update finance_private.israa_commission_documents set
          status = 'pending_signature',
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
        where id = existing_target.id
        returning * into doc;
      else
        insert into finance_private.israa_commission_documents (
          id, period_year, period_month, document_date, status, version, snapshot,
          collection_rows, manual_adjustments, source_receipt_ids, source_allocation_ids,
          total_collections, commission_rate, commission_amount,
          created_by, updated_by,
          submitted_for_signature_at, submitted_for_signature_by, document_html_snapshot
        ) values (
          gen_random_uuid(), year_i, month_i,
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
    end if;

    delete from finance_private.israa_commission_documents
    where period_year = year_i and period_month = month_i and status = 'draft' and id <> doc.id;
  else
    insert into finance_private.israa_commission_documents (
      id, period_year, period_month, document_date, status, version, snapshot,
      collection_rows, manual_adjustments, source_receipt_ids, source_allocation_ids,
      total_collections, commission_rate, commission_amount,
      created_by, updated_by
    ) values (
      coalesce(nullif(p_payload->>'id', '')::uuid, gen_random_uuid()), year_i, month_i,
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

grant execute on function public.finance_yael_save_commission_document(jsonb) to authenticated;
grant execute on function public.finance_israa_save_commission_document(jsonb) to authenticated;

commit;
