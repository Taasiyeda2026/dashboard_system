-- Historical worker maintenance. CREATE OR REPLACE preserves the manual-only
-- cutover ACLs; this migration changes neither grants nor worker settings.
-- Reuse the same permission-checked preflight, including time-sensitive
-- refresh and source invalidation. Read-only requests never claim a lease.
create or replace function public.scheduling_agent_team_request_optimization(p_mode text default 'incremental')
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  j public.scheduling_agent_team_optimization_jobs;
  facts jsonb;
  lease jsonb;
  attempt integer;
begin
  perform public.scheduling_agent_team_assert_member();
  if p_mode is null or p_mode not in ('incremental','full') then raise exception 'invalid_optimization_mode'; end if;
  if p_mode='full' and auth.uid() is distinct from
    (select approver_id from public.scheduling_agent_control where singleton)
  then raise exception 'full_optimization_requires_admin' using errcode='42501'; end if;
  -- Read before waiting for the lock. A busy save cannot delay the common
  -- read-only decision, and only actual queue admission needs serialization.
  for attempt in 1..2 loop
    facts := public.get_scheduling_planning_preflight('year','');
    lease := facts->'activeLease';
    if jsonb_typeof(lease) = 'object' then
      return jsonb_build_object('status','blocked','mode',p_mode,'accepted',false,
        'reason','planning_run_locked','expiresAt',lease->>'expires_at','serverTime',facts->>'serverTime');
    end if;
    if p_mode='incremental'
      and (facts->>'dirtyCount')::integer=0
      and facts->>'sourceRevision' is not null
      and facts->>'sourceRevision'=facts->'workspace'->>'validatedSourceRevision'
      and facts->'workspace'->>'engineVersion'='planning-v38-20261015-transition-30-45' then
      return jsonb_build_object('status','no_op','mode',p_mode,'accepted',true,'jobId',null,
        'sourceRevision',facts->>'sourceRevision','workspaceRevision',facts->'workspace'->>'revision');
    end if;
    if attempt=1 then
      perform pg_advisory_xact_lock(hashtext('scheduling_planning_run'),hashtext('year|'));
    end if;
  end loop;
  select * into j from public.scheduling_agent_team_optimization_jobs
    where status in ('queued','running') and mode=p_mode order by created_at,id limit 1;
  if not found then
    insert into public.scheduling_agent_team_optimization_jobs(created_by,mode)
      values(auth.uid(),p_mode) returning * into j;
  end if;
  return jsonb_build_object('jobId',j.id,'status',j.status,'mode',j.mode,
    'accepted',true,'execution','autonomous_github_agent_worker');
end $$;

-- A live lease still protects long jobs. If there is no lease, give a
-- claimed worker one full lease lifetime before allowing queue recovery.
create or replace function public.scheduling_agent_recover_jobs() returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare j public.scheduling_agent_team_optimization_jobs;
begin
  perform pg_advisory_xact_lock(hashtext('scheduling_planning_run'),hashtext('year|'));
  if not exists(select 1 from public.scheduling_agent_worker_settings
    where singleton and enabled and autonomous_enabled) then return; end if;
  if exists(select 1 from public.scheduling_planning_run_leases
    where period_key='year' and district='' and expires_at>clock_timestamp()) then return; end if;
  for j in select * from public.scheduling_agent_team_optimization_jobs
    where status='running' and claimed_by is null
      and coalesce(worker_heartbeat_at,claimed_at)<clock_timestamp()-interval '2 minutes'
    for update
  loop
    update public.scheduling_agent_team_optimization_jobs
      set status=case when attempt_count<3 then 'queued' else 'failed' end,
        failure_code=case when attempt_count<3 then 'worker_interrupted' else 'worker_attempts_exhausted' end,
        finished_at=case when attempt_count>=3 then clock_timestamp() else null end,
        worker_run_id=null,worker_heartbeat_at=null,claimed_at=null,
        next_attempt_at=clock_timestamp()+interval '1 minute',
        dispatch_due_at=clock_timestamp()+interval '1 minute',
        dispatch_token=null,dispatch_expires_at=null,dispatch_attempts=0
      where id=j.id and result_receipt is null;
    insert into public.scheduling_agent_worker_audit(job_id,run_id,event_type)
      values(j.id,j.worker_run_id,'interrupted_attempt_recovered');
  end loop;
end $$;
