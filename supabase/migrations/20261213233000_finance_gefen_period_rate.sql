-- A later settled slot consumes funding but not an earlier month's performance.
-- Keep the existing slot, cumulative performance and global funding caps.
do $migration$
declare
  definition text := pg_get_functiondef('finance_private.billing_rows(public.activities,uuid,timestamptz)'::regprocedure);
  marker text := 'if explicit_gefen_rate is null and finished and jsonb_array_length(scoped)=jsonb_array_length(unbilled) then';
begin
  if strpos(definition,marker)=0 or strpos(definition,'target-billed')=0
    or strpos(definition,'later_claim')>0 then
    raise exception 'unexpected_gefen_period_billing_definition';
  end if;
  execute replace(definition,marker,$patch$
      if course_monthly and billed>0 and period_done<done and jsonb_array_length(scoped)>0 then
        target := least(f.amount,target+least(billed,(
          select coalesce(sum(later_claim.claimed_amount),0)
          from public.finance_billing_claims later_claim
          join public.finance_transaction_accounts later_account on later_account.id=later_claim.account_id
          where later_claim.activity_row_id=p_activity.row_id
            and later_claim.funding_source_id=f.funding_source_id
            and (p_ignore_account is null or later_account.id<>p_ignore_account)
            and later_account.document_status<>'cancelled' and later_account.deleted_at is null
            and (later_account.document_status<>'generating' or later_account.created_at>p_now-interval '15 minutes')
            and exists(select from jsonb_array_elements(completed) later_slot
              where (later_slot->>'slot')::int=later_claim.meeting_slot
                and (later_slot->>'date')::date>=period+interval '1 month')
        )));
      end if;
      $patch$||marker);
end $migration$;
notify pgrst,'reload schema';
