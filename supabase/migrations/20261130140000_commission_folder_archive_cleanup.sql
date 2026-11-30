-- Commission SharePoint folder archive cleanup:
-- 1) Soft-archive (status=superseded) failed / orphaned attempts when an official
--    final+stored document exists for the same marketer/month.
-- 2) On successful generate complete / sign: archive older failed attempts;
--    on sign: supersede prior finals in the same period (keep version numbers).
-- 3) Retry SharePoint store for an already-signed final without re-signing.
-- No physical deletes; no Supabase Storage; document numbers/versions preserved.

begin;

-- ── Helpers ──────────────────────────────────────────────────────────────────

create or replace function finance_private.archive_commission_attempts_yael(
  p_year int,
  p_month int,
  p_keep_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  has_official boolean;
begin
  select exists (
    select 1
    from finance_private.yael_commission_documents
    where period_year = p_year
      and period_month = p_month
      and status = 'final'
      and sharepoint_status = 'stored'
  ) into has_official;

  -- Archive failed drafts always; archive orphan pendings / incomplete drafts when an official exists.
  update finance_private.yael_commission_documents d
  set
    status = 'superseded',
    snapshot = coalesce(d.snapshot, '{}'::jsonb) || jsonb_build_object(
      'archived_at', now(),
      'archived_reason', case
        when d.sharepoint_status = 'failed' then 'failed_generation'
        when d.status = 'pending_signature' then 'orphan_pending_superseded'
        else 'superseded_attempt'
      end,
      'archived_by_keep_id', p_keep_id
    ),
    updated_at = now()
  where d.period_year = p_year
    and d.period_month = p_month
    and d.id is distinct from p_keep_id
    and d.status is distinct from 'superseded'
    and d.status is distinct from 'final'
    and (
      d.sharepoint_status = 'failed'
      or (d.status = 'pending_signature' and coalesce(d.sharepoint_status, 'none') in ('none', 'failed') and has_official)
      or (d.status = 'draft' and has_official and d.sharepoint_status is distinct from 'stored')
    );
end;
$$;

create or replace function finance_private.archive_commission_attempts_israa(
  p_year int,
  p_month int,
  p_keep_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  has_official boolean;
begin
  select exists (
    select 1
    from finance_private.israa_commission_documents
    where period_year = p_year
      and period_month = p_month
      and status = 'final'
      and sharepoint_status = 'stored'
  ) into has_official;

  update finance_private.israa_commission_documents d
  set
    status = 'superseded',
    snapshot = coalesce(d.snapshot, '{}'::jsonb) || jsonb_build_object(
      'archived_at', now(),
      'archived_reason', case
        when d.sharepoint_status = 'failed' then 'failed_generation'
        when d.status = 'pending_signature' then 'orphan_pending_superseded'
        else 'superseded_attempt'
      end,
      'archived_by_keep_id', p_keep_id
    ),
    updated_at = now()
  where d.period_year = p_year
    and d.period_month = p_month
    and d.id is distinct from p_keep_id
    and d.status is distinct from 'superseded'
    and d.status is distinct from 'final'
    and (
      d.sharepoint_status = 'failed'
      or (d.status = 'pending_signature' and coalesce(d.sharepoint_status, 'none') in ('none', 'failed') and has_official)
      or (d.status = 'draft' and has_official and d.sharepoint_status is distinct from 'stored')
    );
end;
$$;

-- ── Complete generation: archive older failed attempts after successful store ─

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
  if doc.status = 'superseded' then
    raise exception 'yael_commission_document_archived';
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

    perform finance_private.archive_commission_attempts_yael(
      doc.period_year, doc.period_month, doc.id
    );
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
  if doc.status = 'superseded' then
    raise exception 'israa_commission_document_archived';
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

    perform finance_private.archive_commission_attempts_israa(
      doc.period_year, doc.period_month, doc.id
    );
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

-- ── Sign: block superseded; supersede prior finals; archive failed attempts ───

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
  if doc.status = 'superseded' then
    raise exception 'yael_commission_document_archived';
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

  -- Keep prior official until replacement is signed; then archive it (version preserved).
  update finance_private.yael_commission_documents prev
  set
    status = 'superseded',
    snapshot = coalesce(prev.snapshot, '{}'::jsonb) || jsonb_build_object(
      'archived_at', now(),
      'archived_reason', 'replaced_by_signed_version',
      'replaced_by_id', doc.id,
      'replaced_by_version', doc.version
    ),
    updated_by = auth.uid(),
    updated_at = now()
  where prev.period_year = doc.period_year
    and prev.period_month = doc.period_month
    and prev.id is distinct from doc.id
    and prev.status = 'final';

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
    sharepoint_error = null,
    final_pdf_file_name = coalesce(nullif(p_payload->>'finalPdfFileName', ''), final_pdf_file_name),
    final_pdf_path = null,
    updated_by = auth.uid(),
    updated_at = now()
  where id = doc.id
  returning * into doc;

  perform finance_private.archive_commission_attempts_yael(
    doc.period_year, doc.period_month, doc.id
  );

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
  if doc.status = 'superseded' then
    raise exception 'israa_commission_document_archived';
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

  update finance_private.israa_commission_documents prev
  set
    status = 'superseded',
    snapshot = coalesce(prev.snapshot, '{}'::jsonb) || jsonb_build_object(
      'archived_at', now(),
      'archived_reason', 'replaced_by_signed_version',
      'replaced_by_id', doc.id,
      'replaced_by_version', doc.version
    ),
    updated_by = auth.uid(),
    updated_at = now()
  where prev.period_year = doc.period_year
    and prev.period_month = doc.period_month
    and prev.id is distinct from doc.id
    and prev.status = 'final';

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
    sharepoint_error = null,
    final_pdf_file_name = coalesce(nullif(p_payload->>'finalPdfFileName', ''), final_pdf_file_name),
    final_pdf_path = null,
    updated_by = auth.uid(),
    updated_at = now()
  where id = doc.id
  returning * into doc;

  perform finance_private.archive_commission_attempts_israa(
    doc.period_year, doc.period_month, doc.id
  );

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    'israa_commission_signed',
    auth.uid(),
    jsonb_build_object('id', doc.id, 'period', make_date(doc.period_year, doc.period_month, 1), 'version', doc.version)
  );

  return to_jsonb(doc);
end;
$$;

-- ── Retry SharePoint metadata for signed finals (no re-sign) ─────────────────

create or replace function public.finance_yael_retry_commission_sharepoint(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.yael_commission_documents;
begin
  if not (
    public.app_has_permission('view_finance_yael_commissions')
    or public.app_has_permission('approve_proposals_agreements')
  ) then
    raise exception 'yael_commission_retry_forbidden' using errcode = '42501';
  end if;

  select * into doc
  from finance_private.yael_commission_documents
  where id = nullif(p_payload->>'id', '')::uuid
  for update;
  if doc.id is null then
    raise exception 'yael_commission_document_not_found';
  end if;
  if doc.status = 'superseded' then
    raise exception 'yael_commission_document_archived';
  end if;
  if doc.status is distinct from 'final'
     or coalesce(doc.signature_meta->>'signed_at', '') = '' then
    raise exception 'yael_commission_retry_requires_signed_final';
  end if;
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
    updated_by = auth.uid(),
    updated_at = now()
  where id = doc.id
  returning * into doc;

  perform finance_private.archive_commission_attempts_yael(
    doc.period_year, doc.period_month, doc.id
  );

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    'yael_commission_sharepoint_retry',
    auth.uid(),
    jsonb_build_object('id', doc.id, 'version', doc.version)
  );

  return to_jsonb(doc);
end;
$$;

create or replace function public.finance_israa_retry_commission_sharepoint(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  doc finance_private.israa_commission_documents;
begin
  if not (
    public.app_has_permission('view_finance_israa_commissions')
    or public.app_has_permission('approve_proposals_agreements')
  ) then
    raise exception 'israa_commission_retry_forbidden' using errcode = '42501';
  end if;

  select * into doc
  from finance_private.israa_commission_documents
  where id = nullif(p_payload->>'id', '')::uuid
  for update;
  if doc.id is null then
    raise exception 'israa_commission_document_not_found';
  end if;
  if doc.status = 'superseded' then
    raise exception 'israa_commission_document_archived';
  end if;
  if doc.status is distinct from 'final'
     or coalesce(doc.signature_meta->>'signed_at', '') = '' then
    raise exception 'israa_commission_retry_requires_signed_final';
  end if;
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
    updated_by = auth.uid(),
    updated_at = now()
  where id = doc.id
  returning * into doc;

  perform finance_private.archive_commission_attempts_israa(
    doc.period_year, doc.period_month, doc.id
  );

  insert into public.finance_audit_events(event_type, actor_id, details)
  values (
    'israa_commission_sharepoint_retry',
    auth.uid(),
    jsonb_build_object('id', doc.id, 'version', doc.version)
  );

  return to_jsonb(doc);
end;
$$;

revoke all on function public.finance_yael_retry_commission_sharepoint(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.finance_israa_retry_commission_sharepoint(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.finance_yael_retry_commission_sharepoint(jsonb) to authenticated;
grant execute on function public.finance_israa_retry_commission_sharepoint(jsonb) to authenticated;

-- Keep grants on replaced complete/sign functions
revoke all on function public.finance_yael_complete_commission_generation(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.finance_israa_complete_commission_generation(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.finance_yael_sign_commission_document(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.finance_israa_sign_commission_document(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.finance_yael_complete_commission_generation(jsonb) to authenticated;
grant execute on function public.finance_israa_complete_commission_generation(jsonb) to authenticated;
grant execute on function public.finance_yael_sign_commission_document(jsonb) to authenticated;
grant execute on function public.finance_israa_sign_commission_document(jsonb) to authenticated;

-- ── Retroactive archive (Israa Nov 2026 failed/orphan attempts) ───────────────

update finance_private.israa_commission_documents d
set
  status = 'superseded',
  snapshot = coalesce(d.snapshot, '{}'::jsonb) || jsonb_build_object(
    'archived_at', now(),
    'archived_reason', case
      when d.sharepoint_status = 'failed' then 'failed_generation'
      when d.status = 'pending_signature' then 'orphan_pending_superseded'
      else 'retroactive_archive'
    end,
    'archived_by_keep_id', '656368dc-1e3a-4792-91b1-941beab965a7'::uuid
  ),
  updated_at = now()
where d.period_year = 2026
  and d.period_month = 11
  and d.id <> '656368dc-1e3a-4792-91b1-941beab965a7'::uuid
  and d.status is distinct from 'superseded'
  and exists (
    select 1
    from finance_private.israa_commission_documents o
    where o.id = '656368dc-1e3a-4792-91b1-941beab965a7'::uuid
      and o.status = 'final'
      and o.sharepoint_status = 'stored'
  );

-- Generic pass: any month where an official final+stored exists, archive failed/orphan peers.
do $$
declare
  r record;
begin
  for r in
    select period_year, period_month, id
    from finance_private.yael_commission_documents
    where status = 'final' and sharepoint_status = 'stored'
  loop
    perform finance_private.archive_commission_attempts_yael(r.period_year, r.period_month, r.id);
  end loop;
  for r in
    select period_year, period_month, id
    from finance_private.israa_commission_documents
    where status = 'final' and sharepoint_status = 'stored'
  loop
    perform finance_private.archive_commission_attempts_israa(r.period_year, r.period_month, r.id);
  end loop;
end $$;

commit;
