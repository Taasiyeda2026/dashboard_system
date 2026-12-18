do $production$
declare
  result jsonb;
  old_ideas jsonb;
  old_versions bigint;
  acceptance_count int;
  expected_groups int := __GROUPS__;
  expected_drafts int := __DRAFTS__;
  expected_mechanisms int := __MECHANISMS__;
begin
  if not exists (select 1 from cron.job where jobname='research-group-sync' and active)
    then raise exception 'Research sync scheduler is unavailable'; end if;
  select coalesce(jsonb_object_agg(i.id,to_jsonb(i)),'{}') into old_ideas from public.activity_ideas i;
  select count(*) into old_versions from public.activity_idea_versions;
  select count(*) into acceptance_count from central_poster_private.research_sync_plan(1592) p
    where required and decision='eligible' and p.idea_id is null
      and p.sources->'members'<>'[]' and p.sources->'proposal' ? 'organism';
  if acceptance_count<>6 or exists (select 1 from public.activity_ideas where activity_id=1592)
    then raise exception 'Activity 1592 changed since the production review'; end if;
  result := public.apply_research_sync('__FINGERPRINT__');
  if (select count(*) from central_poster_private.research_sync_undo where run_id=(result->>'run')::uuid)<>expected_groups
    then raise exception 'Unexpected number of groups changed by research sync'; end if;
  if (select count(*) from public.activity_ideas)<>(select count(*) from jsonb_each(old_ideas))+expected_drafts
    then raise exception 'Unexpected number of drafts created by research sync'; end if;
  if exists (select 1 from jsonb_each(old_ideas) old
    left join public.activity_ideas i on i.id=old.key::uuid where to_jsonb(i) is distinct from old.value)
    or (select count(*) from public.activity_idea_versions)<>old_versions
    then raise exception 'Existing ideas or versions were changed'; end if;
  if (select count(*) from public.activity_ideas i
    join central_poster_private.research_groups g on g.idea_id=i.id
    join central_poster_private.posters p on p.id=g.poster_id
    where i.activity_id=1592 and i.status='draft' and i.version_no=0 and p.deleted_at is null and p.archived_at is null
    and i.payload->>'members' ~ '[^[:space:]]' and i.payload->>'organism' ~ '[^[:space:]]')<>6
    then raise exception 'Activity 1592 did not receive six populated drafts'; end if;
  if (select count(*) from public.activity_ideas i where i.activity_id=1592
    and i.payload->>'mechanism' ~ '[^[:space:]]')<>expected_mechanisms
    then raise exception 'Some existing mechanism answers were not copied'; end if;
end
$production$;
