begin;

-- Only a successfully issued, explicitly edited performance rate carries
-- forward, per activity AND funding source. Never infer a rate from an old
-- invoice without its source snapshot, and never change an issued document.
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
    group by h.id,h.finalized_at,h.created_at
    having min(l.hourly_rate_snapshot)=max(l.hourly_rate_snapshot)
      and bool_and(l.hourly_rate_snapshot=(l.billing_override_snapshot->'chosen'->>'rate')::numeric)
      and abs(max(l.hourly_rate_snapshot)-round(
        sum((l.billing_override_snapshot->'source'->>'issuableAmount')::numeric)
        /nullif(sum((l.billing_override_snapshot->'source'->>'unbilledHours')::numeric),0),6))>0.000001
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

-- Reuse the canonical billing calculation used by preview, reservation and
-- dispatch. The existing funding ceiling, immutable meeting slots, approved
-- performance-limit scopes and all historical snapshots remain intact.
do $$
declare
  def text;
  old_decl text := 'explicit_gefen_rate numeric;';
  old_scope text := 'if scope_valid and billing_scope.mode=''gefen_performance_limit'' then';
  old_proposal text := 'and approved.hourly_rate is null and p_activity.course_hourly_rate_source=''proposal''';
  old_guard text := 'and coalesce(p_activity.course_hourly_rate_source,'''') is distinct from ''finance_contract''';
  old_slot text := 'round(least(f.amount,explicit_gefen_rate*1.5*ordinality),2)-round(least(f.amount,explicit_gefen_rate*1.5*(ordinality-1)),2)';
  old_target text := 'amount := greatest(0,least(amount,f.amount-billed,target-billed));';
begin
  def:=pg_get_functiondef('finance_private.billing_rows(public.activities,uuid,timestamp with time zone)'::regprocedure);
  if position(old_decl in def)=0 or position(old_scope in def)=0 or position(old_proposal in def)=0
    or position(old_guard in def)=0 or position(old_slot in def)=0 or position(old_target in def)=0 then
    raise exception 'unexpected_billing_rows_definition_for_prior_edited_rate';
  end if;
  def:=replace(def,old_decl,old_decl||' inherited_rate numeric;');
  def:=replace(def,old_scope,$branch$
    inherited_rate := null;
    if monthly and lower(btrim(coalesce(p_activity.activity_type,'')))='course'
      and not coalesce(scope_valid and billing_scope.mode='gefen_performance_limit',false) then
      inherited_rate := finance_private.gefen_prior_edited_rate(p_activity.row_id,f.funding_source_id,p_ignore_account,p_now);
      if inherited_rate is not null then explicit_gefen_rate := inherited_rate; end if;
    end if;
    if scope_valid and billing_scope.mode='gefen_performance_limit' then$branch$);
  def:=replace(def,old_proposal,'and inherited_rate is null '||old_proposal);
  def:=replace(def,old_guard,'and inherited_rate is null '||old_guard);
  -- A new rate applies only to unpaid slots; don't recalculate the target
  -- for slots already settled at a different rate. Keep the total funding cap.
  def:=replace(def,old_slot,'case when inherited_rate is not null then round(explicit_gefen_rate*1.5*ordinality,2)-round(explicit_gefen_rate*1.5*(ordinality-1),2) else '||old_slot||' end');
  def:=replace(def,old_target,'if inherited_rate is not null then target := billed+amount; end if; '||old_target);
  execute def;
end $$;
notify pgrst,'reload schema';
commit;
