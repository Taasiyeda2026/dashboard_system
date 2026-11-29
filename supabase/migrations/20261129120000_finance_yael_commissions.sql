begin;

-- Dedicated Yael commissions permission (explicit grant only; admin bypasses via role).
create or replace function public.app_permission_parent(flag text)
returns text language sql immutable set search_path = public as $$
  select case
    when flag = 'manage_activity_archive' then 'view_activity_archive'
    when flag = any(array['view_activity_calendar','view_activity_exceptions','view_activity_end_dates','view_activity_archive','can_add_activity','can_edit_direct','can_request_edit','can_request_create_activity','can_review_requests','send_activity_coordination_approvals']) then 'view_activities'
    when flag = any(array['view_instructor_list','view_instructor_contacts','view_operations_scheduling','view_instructor_work_schedule','view_attendance_control','manage_instructor_maintenance','view_employee_files','manage_instructor_onboarding']) then 'view_instructors'
    when flag = 'view_workshop_stock_distributions' then 'view_workshop_stock'
    when flag = 'manage_catalog' then 'view_catalog'
    when flag = any(array['view_operations_schedule_overview','view_activity_approvals','view_workshop_stock','view_orders','view_catalog','view_certificates','manage_workshop_training','manage_course_training','manage_print_kits']) then 'view_operations_management'
    when flag = 'manage_proposals_agreements' then 'view_proposals_agreements'
    when flag = any(array['view_finance_payroll','view_finance_collection','manage_finance_transactions','view_finance_yael_commissions']) then 'finance_access'
    when flag = any(array['view_instructor_calendar','view_instructor_data','view_instructor_completion_approvals','view_instructor_guidelines']) then 'view_instructor_portal'
    when flag = 'personal_reports_manager' then 'can_access_personal_reports'
  end
$$;

create or replace function finance_private.can_view_yael_commissions()
returns boolean
language sql
stable
set search_path = ''
as $$
  select auth.uid() is not null
    and coalesce(
      public.app_current_role() = 'admin'
      or public.app_has_permission('view_finance_yael_commissions'),
      false
    );
$$;

create table if not exists finance_private.yael_commission_documents (
  id uuid primary key default gen_random_uuid(),
  period_year integer not null check (period_year >= 2026),
  period_month integer not null check (period_month between 1 and 12),
  document_date date not null,
  status text not null check (status in ('draft', 'final', 'superseded')),
  version integer not null default 1 check (version >= 1),
  snapshot jsonb not null default '{}'::jsonb,
  collection_rows jsonb not null default '[]'::jsonb,
  manual_adjustments jsonb not null default '[]'::jsonb,
  source_receipt_ids uuid[] not null default '{}',
  source_allocation_ids uuid[] not null default '{}',
  total_collections numeric(14,2) not null default 0,
  commission_rate numeric(8,6) not null default 0.06,
  commission_amount numeric(14,2) not null default 0,
  base_salary numeric(14,2) not null default 14000,
  vat_rate numeric(8,6) not null default 0.18,
  vat_amount numeric(14,2) not null default 0,
  total_before_vat numeric(14,2) not null default 0,
  total_with_vat numeric(14,2) not null default 0,
  show_optional_payment boolean not null default false,
  paid_amount numeric(14,2) not null default 0,
  paid_date date,
  previous_balance numeric(14,2) not null default 0,
  optional_total numeric(14,2) not null default 0,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finalized_at timestamptz,
  finalized_by uuid,
  constraint yael_commission_period_ok check (
    make_date(period_year, period_month, 1) >= date '2026-11-01'
  )
);

create unique index if not exists yael_commission_one_draft_per_month
  on finance_private.yael_commission_documents (period_year, period_month)
  where status = 'draft';

create unique index if not exists yael_commission_one_active_final_per_month
  on finance_private.yael_commission_documents (period_year, period_month)
  where status = 'final';

create unique index if not exists yael_commission_final_version_unique
  on finance_private.yael_commission_documents (period_year, period_month, version)
  where status in ('final', 'superseded');

create index if not exists yael_commission_documents_period_idx
  on finance_private.yael_commission_documents (period_year desc, period_month desc, updated_at desc);

alter table finance_private.yael_commission_documents enable row level security;
revoke all on table finance_private.yael_commission_documents from public, anon, authenticated, service_role;

create or replace function public.finance_yael_commission_context(p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  month_start date;
  month_end date;
  eligibility date := date '2026-11-01';
  from_date date;
begin
  if not finance_private.can_view_yael_commissions() then
    raise exception 'finance_yael_commissions_permission_denied' using errcode = '42501';
  end if;
  if p_month is null then
    raise exception 'yael_commission_month_required';
  end if;
  month_start := date_trunc('month', p_month)::date;
  month_end := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  if month_end < eligibility then
    return jsonb_build_object(
      'monthStart', month_start,
      'monthEnd', month_end,
      'fromDate', eligibility,
      'receipts', '[]'::jsonb,
      'allocations', '[]'::jsonb,
      'activities', '[]'::jsonb
    );
  end if;
  from_date := greatest(month_start, eligibility);

  return jsonb_build_object(
    'monthStart', month_start,
    'monthEnd', month_end,
    'fromDate', from_date,
    'receipts', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.received_date, r.payer_name, r.id)
      from public.finance_receipts r
      where r.voided_at is null
        and r.received_date >= from_date
        and r.received_date <= month_end
    ), '[]'::jsonb),
    'allocations', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.receipt_id, a.id)
      from public.finance_receipt_allocations a
      where a.released_at is null
        and a.receipt_id in (
          select r.id from public.finance_receipts r
          where r.voided_at is null
            and r.received_date >= from_date
            and r.received_date <= month_end
        )
    ), '[]'::jsonb),
    'activities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'row_id', act.row_id,
        'activity_domain', act.activity_domain,
        'school', act.school,
        'activity_season', act.activity_season
      ) order by act.row_id)
      from public.activities act
      where act.row_id in (
        select distinct x.activity_row_id
        from (
          select a.activity_row_id
          from public.finance_receipt_allocations a
          join public.finance_receipts r on r.id = a.receipt_id
          where a.released_at is null
            and r.voided_at is null
            and r.received_date >= from_date
            and r.received_date <= month_end
            and nullif(btrim(a.activity_row_id), '') is not null
          union
          select r.activity_row_id
          from public.finance_receipts r
          where r.voided_at is null
            and r.received_date >= from_date
            and r.received_date <= month_end
            and nullif(btrim(r.activity_row_id), '') is not null
        ) x
      )
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.finance_yael_commission_documents(p_month date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not finance_private.can_view_yael_commissions() then
    raise exception 'finance_yael_commissions_permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(d) order by d.period_year desc, d.period_month desc, d.version desc, d.updated_at desc)
    from finance_private.yael_commission_documents d
    where p_month is null
      or (d.period_year = extract(year from p_month)::int
          and d.period_month = extract(month from p_month)::int)
  ), '[]'::jsonb);
end;
$$;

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
  next_version int;
  status_text text;
  existing_final finance_private.yael_commission_documents;
begin
  if not finance_private.can_view_yael_commissions() or auth.uid() is null then
    raise exception 'finance_yael_commissions_permission_denied' using errcode = '42501';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'invalid_yael_commission_payload';
  end if;
  if octet_length(p_payload::text) > 1048576 then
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
  if status_text not in ('draft', 'final') then
    raise exception 'invalid_yael_commission_status';
  end if;

  if status_text = 'final' then
    doc_id := gen_random_uuid();
    select * into existing_final
    from finance_private.yael_commission_documents
    where period_year = year_i and period_month = month_i and status = 'final'
    for update;
    if existing_final.id is not null and coalesce((p_payload->>'supersedeExisting')::boolean, false) is not true then
      raise exception 'yael_commission_final_exists';
    end if;
    if existing_final.id is not null then
      update finance_private.yael_commission_documents
        set status = 'superseded', updated_at = now(), updated_by = auth.uid()
      where id = existing_final.id;
      next_version := existing_final.version + 1;
    else
      select coalesce(max(version), 0) + 1 into next_version
      from finance_private.yael_commission_documents
      where period_year = year_i and period_month = month_i;
    end if;

    insert into finance_private.yael_commission_documents (
      id, period_year, period_month, document_date, status, version, snapshot,
      collection_rows, manual_adjustments, source_receipt_ids, source_allocation_ids,
      total_collections, commission_rate, commission_amount, base_salary, vat_rate, vat_amount,
      total_before_vat, total_with_vat, show_optional_payment, paid_amount, paid_date,
      previous_balance, optional_total, created_by, updated_by, finalized_at, finalized_by
    ) values (
      doc_id, year_i, month_i,
      coalesce(nullif(p_payload->>'documentDate', '')::date, (now() at time zone 'Asia/Jerusalem')::date),
      'final', next_version,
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
      auth.uid(), auth.uid(), now(), auth.uid()
    )
    returning * into doc;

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
    case when status_text = 'final' then 'yael_commission_finalized' else 'yael_commission_draft_saved' end,
    auth.uid(),
    jsonb_build_object('id', doc.id, 'period', make_date(year_i, month_i, 1), 'status', doc.status, 'version', doc.version)
  );

  return to_jsonb(doc);
end;
$$;

revoke all on function public.finance_yael_commission_context(date) from public, anon, authenticated, service_role;
revoke all on function public.finance_yael_commission_documents(date) from public, anon, authenticated, service_role;
revoke all on function public.finance_yael_save_commission_document(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.finance_yael_commission_context(date) to authenticated;
grant execute on function public.finance_yael_commission_documents(date) to authenticated;
grant execute on function public.finance_yael_save_commission_document(jsonb) to authenticated;

commit;
