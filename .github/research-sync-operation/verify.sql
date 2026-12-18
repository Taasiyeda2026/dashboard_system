select jsonb_build_object(
  'groupsByCourse',(select jsonb_object_agg(program,groups) from
    (select program,count(*) groups from central_poster_private.research_groups group by program) x),
  'ideasByCourse',(select jsonb_object_agg(program,ideas) from
    (select g.program,count(*) ideas from central_poster_private.research_groups g join public.activity_ideas i
      on i.id=g.idea_id group by g.program) x),
  'activity1592',(select jsonb_build_object('drafts',count(*),
    'organism',count(*) filter(where i.payload->>'organism' ~ '[^[:space:]]'),
    'members',count(*) filter(where i.payload->>'members' ~ '[^[:space:]]'),
    'mechanism',count(*) filter(where i.payload->>'mechanism' ~ '[^[:space:]]'))
    from public.activity_ideas i join central_poster_private.research_groups g on g.idea_id=i.id
    where i.activity_id=1592 and i.status='draft'),
  'run',(select min(run_id::text) from central_poster_private.research_sync_undo),
  'enabled',(select enabled from central_poster_private.research_sync_control),
  'migrationVersion',(select max(version) from supabase_migrations.schema_migrations where name='sync_existing_research_groups')
) report
