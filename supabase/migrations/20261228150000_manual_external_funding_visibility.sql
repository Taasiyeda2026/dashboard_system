create or replace function public.finance_billing_preview(p_activity_ids text[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare preview jsonb;
begin
  if auth.uid() is null or not coalesce(public.app_current_role()='admin'
    or public.app_has_permission('view_finance_collection')
    or public.app_has_permission('manage_finance_transactions'),false) then
    raise exception 'finance_permission_denied' using errcode='42501'; end if;
  if cardinality(p_activity_ids)>10000 then raise exception 'too_many_activities'; end if;
  preview := (select coalesce(jsonb_agg(r.value || jsonb_build_object('billingSourceRevision',md5(r.value::text)) ||
    case when r.value->>'eligible'='true' and r.value->>'payerKey' is not null
      then jsonb_build_object('payerEmailMissing',coalesce(r.value->>'customerEmail','')='') else '{}'::jsonb end
    order by a.row_id,r.ordinality),'[]')
    from public.activities a cross join lateral jsonb_array_elements(finance_private.billing_rows(a)) with ordinality r
    where a.row_id=any(p_activity_ids) and a.activity_season='school_2027');

  -- billing_source_rows intentionally omits externally settled allocations.
  -- Report them only in the preview. Never add them to the quote/reservation source.
  if to_regclass('finance_private.activity_funding_billing_scope') is not null then
    preview := preview || (
      select coalesce(jsonb_agg(jsonb_build_object(
        'manualDisplayOnly',true,'activityRowId',a.row_id,'activityType',a.activity_type,
        'fundingSourceId',f.id,'funding',f.name,'eligible',false,
        'issuableAmount',0,'fullFundingAmount',0,
        'fullFundingBlockedReason','חלק המממן שולם מחוץ למערכת',
        'blockedReason','חלק המממן שולם מחוץ למערכת'
      ) order by a.row_id,f.id),'[]'::jsonb)
      from finance_private.activity_funding_billing_scope s
      join public.activities a on a.id=s.activity_id
      join public.activity_funding_sources af on af.activity_id=a.id
        and af.funding_source_id=s.funding_source_id and af.amount=s.amount
      join public.funding_sources f on f.id=s.funding_source_id
      where s.mode='external_paid' and not public.finance_is_gefen_funding(f.name)
        and a.row_id=any(p_activity_ids) and a.activity_season='school_2027'
        and lower(btrim(a.activity_type))='course'
        and lower(btrim(coalesce(a.status,''))) not in ('נמחק','בוטל','מבוטל','deleted','cancelled','canceled')
        and not exists (select from jsonb_array_elements(preview) r
          where r->>'activityRowId'=a.row_id and r->>'fundingSourceId'=f.id::text)
    );
  end if;
  return preview;
end $$;
