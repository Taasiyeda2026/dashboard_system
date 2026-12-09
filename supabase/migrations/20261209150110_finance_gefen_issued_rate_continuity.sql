begin;

-- Carry forward only an explicitly edited issued performance rate, per
-- activity AND funding source. Detection uses chosen.rate vs source.hourlyRate
-- from the override snapshot (not amount/hours, which can diverge under funding
-- clamps without any rate edit). Never rewrite issued documents.
create or replace function finance_private.gefen_prior_edited_rate(
  p_activity text,p_funder uuid,p_ignore_account uuid,p_now timestamptz
) returns numeric language sql stable set search_path='' as $$
  with candidates as (
    select h.id,coalesce(h.finalized_at,h.created_at) as issued_at,
      max(l.hourly_rate_snapshot) as rate
    from public.finance_transaction_account_lines l
    join public.finance_transaction_accounts h on h.id=l.account_id
    where l.activity_row_id=p_activity and l.funding_source_id=p_funder
      and l.billing_rule='monthly' and l.billing_coverage='performance'
      and h.document_status in ('issued','mail_draft_ready','sent')
      and h.deleted_at is null and h.issue_mode='automatic'
      and (p_ignore_account is null or h.id<>p_ignore_account)
      and coalesce(h.finalized_at,h.created_at)<=p_now
      and l.billing_override_snapshot is not null
      and l.hourly_rate_snapshot>0
      and (l.billing_override_snapshot->'chosen'->>'rate')::numeric
            is distinct from (l.billing_override_snapshot->'source'->>'hourlyRate')::numeric
      and l.hourly_rate_snapshot=(l.billing_override_snapshot->'chosen'->>'rate')::numeric
    group by h.id,h.finalized_at,h.created_at
    having min(l.hourly_rate_snapshot)=max(l.hourly_rate_snapshot)
      and bool_and(
        l.hourly_rate_snapshot=(l.billing_override_snapshot->'chosen'->>'rate')::numeric
        and (l.billing_override_snapshot->'chosen'->>'rate')::numeric
              is distinct from (l.billing_override_snapshot->'source'->>'hourlyRate')::numeric
      )
  )
  select c.rate from candidates c
  where not exists (
    select 1 from public.finance_audit_events e
    where e.event_type='billing_completion_saved'
      and e.details->>'activity_row_id'=p_activity
      and e.occurred_at>c.issued_at and e.occurred_at<=p_now
      and (e.details->'before'->'rate' is distinct from e.details->'after'->'rate'
        or e.details->'before'->'rate_source' is distinct from e.details->'after'->'rate_source')
  )
  order by c.issued_at desc,c.id desc limit 1
$$;
revoke all on function finance_private.gefen_prior_edited_rate(text,uuid,uuid,timestamptz) from public,anon,authenticated,service_role;

-- Patch the live billing_rows body. Permanent finance_contract rates, approved
-- performance-limit scopes, funding caps and historical snapshots stay intact.
do $$
declare
  def text;
  old_decl text := 'explicit_gefen_rate numeric;';
  old_scope text := 'if scope_valid and billing_scope.mode=''gefen_performance_limit'' then';
  old_proposal text := 'and approved.hourly_rate is null and p_activity.course_hourly_rate_source=''proposal''';
  old_guard text := 'and coalesce(p_activity.course_hourly_rate_source,'''') is distinct from ''finance_contract''';
  old_target text := 'amount := greatest(0,least(amount,f.amount-billed,target-billed));';
begin
  def:=pg_get_functiondef('finance_private.billing_rows(public.activities,uuid,timestamp with time zone)'::regprocedure);
  if position(old_decl in def)=0 or position(old_scope in def)=0 or position(old_proposal in def)=0
    or position(old_guard in def)=0 or position(old_target in def)=0 then
    raise exception 'unexpected_billing_rows_definition_for_prior_edited_rate';
  end if;
  if position('inherited_rate numeric;' in def)>0 then
    raise exception 'prior_edited_rate_already_applied';
  end if;
  def:=replace(def,old_decl,old_decl||' inherited_rate numeric;');
  def:=replace(def,old_scope,$branch$
    inherited_rate := null;
    if monthly and lower(btrim(coalesce(p_activity.activity_type,'')))='course'
      and coalesce(p_activity.course_hourly_rate_source,'') is distinct from 'finance_contract'
      and not coalesce(scope_valid and billing_scope.mode='gefen_performance_limit',false) then
      inherited_rate := finance_private.gefen_prior_edited_rate(p_activity.row_id,f.funding_source_id,p_ignore_account,p_now);
      if inherited_rate is not null then explicit_gefen_rate := inherited_rate; end if;
    end if;
    if scope_valid and billing_scope.mode='gefen_performance_limit' then$branch$);
  def:=replace(def,old_proposal,'and inherited_rate is null '||old_proposal);
  def:=replace(def,old_guard,'and inherited_rate is null '||old_guard);
  -- Keep funding-cap slot math. When inheriting, do not re-clamp remaining
  -- slots against a cumulative target built from a different historical rate.
  def:=replace(def,old_target,'if inherited_rate is not null then target := billed+amount; end if; '||old_target);
  execute def;
end $$;
notify pgrst,'reload schema';
commit;
