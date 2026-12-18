begin;

-- Separate the full inventory from a poster lookup, even under a generic query plan.
do $$
declare
  source text := pg_get_functiondef('central_poster_private.research_sync_plan(bigint,uuid)'::regprocedure);
  old_inputs text := $old$
    select p.id,p.program,p.activity_id,p.state,false as separate
    from central_poster_private.posters p
    where p.archived_at is null and p.deleted_at is null and (target_poster is null or p.id=target_poster)
    union all
    select p.id,'spacetech',p.activity_id,p.state,true
    from poster_private.posters p
    where p.archived_at is null and p.deleted_at is null and (target_poster is null or p.id=target_poster)
$old$;
  scoped_inputs text := $scoped$
    select p.id,p.program,p.activity_id,p.state,false as separate
    from central_poster_private.posters p
    where target_poster is null and p.archived_at is null and p.deleted_at is null
    union all
    select p.id,p.program,p.activity_id,p.state,false
    from central_poster_private.posters p
    where p.id=target_poster and p.archived_at is null and p.deleted_at is null
    union all
    select p.id,'spacetech',p.activity_id,p.state,true
    from poster_private.posters p
    where target_poster is null and p.archived_at is null and p.deleted_at is null
    union all
    select p.id,'spacetech',p.activity_id,p.state,true
    from poster_private.posters p
    where p.id=target_poster and p.archived_at is null and p.deleted_at is null
$scoped$;
begin
  if strpos(source,old_inputs)=0 then raise exception 'Unexpected research sync poster lookup'; end if;
  execute replace(source,old_inputs,scoped_inputs);
end $$;

-- Keep the existing submission, versioning and notification logic private.
alter function public.submit_activity_idea_group(text,uuid) set schema activity_workflow;
alter function public.submit_activity_ideas(text) set schema activity_workflow;
revoke all on function activity_workflow.submit_activity_idea_group(text,uuid),
  activity_workflow.submit_activity_ideas(text) from public,anon,authenticated;

create function activity_workflow.submit_ideas_with_research(
  p_activity_row_id text,p_idea_id uuid,p_return_missing_fields boolean
) returns jsonb language plpgsql set search_path=pg_catalog as $$
declare
  a public.activities;
  s public.activity_idea_settings;
  target record;
  outcome text;
  missing text[];
  current_payload jsonb;
begin
  select * into a from public.activities where row_id=p_activity_row_id and activity_season='school_2027';
  if not found then raise exception 'activity_ideas_not_found'; end if;
  if not public.activity_idea_assigned(a.id) then
    raise exception 'activity_ideas_forbidden' using errcode='42501';
  end if;

  -- Use the research writers' lock order before looking up linked posters.
  perform pg_advisory_xact_lock(hashtextextended(a.row_id,65031));
  select * into s from public.activity_idea_settings where activity_id=a.id for update;
  if not found or not s.is_required then
    raise exception 'activity_ideas_forbidden' using errcode='42501';
  end if;
  if not exists (select 1 from public.activity_idea_approver_ids(a.id)) then
    raise exception 'activity_ideas_approver_required';
  end if;

  for target in
    select r.poster_id,r.activity_row_id
    from public.activity_ideas i
    join central_poster_private.research_groups r on r.idea_id=i.id
    where i.activity_id=a.id and (p_idea_id is null or i.id=p_idea_id)
      and i.status in ('draft','needs_fix','rejected')
    order by r.poster_id
  loop
    if target.activity_row_id is distinct from a.row_id then
      raise exception 'activity_ideas_sync_failed';
    end if;
    outcome := central_poster_private.sync_existing_research_group(target.poster_id);
    if outcome is null or outcome not in ('group_synced','draft_filled') then
      raise exception 'activity_ideas_sync_failed';
    end if;
  end loop;

  if p_idea_id is null then
    return activity_workflow.submit_activity_ideas(p_activity_row_id);
  end if;
  begin
    return activity_workflow.submit_activity_idea_group(p_activity_row_id,p_idea_id);
  exception when raise_exception then
    if not coalesce(p_return_missing_fields,false) or sqlerrm not like 'activity_ideas_incomplete:%' then
      raise;
    end if;
    select payload into strict current_payload from public.activity_ideas where id=p_idea_id and activity_id=a.id;
    missing := activity_workflow.research_idea_missing(p_idea_id,s.template_key,current_payload,
      array_length(public.activity_idea_topics(a.id),1)>0);
    return jsonb_build_object('submitted',0,'missing_fields',to_jsonb(missing),'payload',current_payload);
  end;
end $$;

create function public.submit_activity_idea_group(
  p_activity_row_id text,p_idea_id uuid,p_return_missing_fields boolean
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
begin
  if p_idea_id is null then
    return activity_workflow.submit_activity_idea_group(p_activity_row_id,p_idea_id);
  end if;
  return activity_workflow.submit_ideas_with_research(p_activity_row_id,p_idea_id,p_return_missing_fields);
end $$;

create function public.submit_activity_idea_group(p_activity_row_id text,p_idea_id uuid)
returns jsonb language sql security definer set search_path=pg_catalog as $$
  select public.submit_activity_idea_group(p_activity_row_id,p_idea_id,false)
$$;

create function public.submit_activity_ideas(p_activity_row_id text)
returns jsonb language sql security definer set search_path=pg_catalog as $$
  select activity_workflow.submit_ideas_with_research(p_activity_row_id,null,false)
$$;

revoke all on function activity_workflow.submit_ideas_with_research(text,uuid,boolean),
  public.submit_activity_idea_group(text,uuid,boolean),
  public.submit_activity_idea_group(text,uuid),public.submit_activity_ideas(text) from public,anon,authenticated;
grant execute on function public.submit_activity_idea_group(text,uuid,boolean),
  public.submit_activity_idea_group(text,uuid),public.submit_activity_ideas(text) to authenticated;

-- Update the same job, using the winter-time schedule in UTC.
do $$
declare
  sync_job bigint;
begin
  if to_regclass('cron.job') is not null then
    select jobid into sync_job from cron.job
      where jobname='research-group-sync' and schedule<>'0 5,8,11,14,17 * * *';
    if sync_job is not null then
      perform cron.alter_job(sync_job,schedule:='0 5,8,11,14,17 * * *');
    end if;
  end if;
end $$;

notify pgrst,'reload schema';
commit;
