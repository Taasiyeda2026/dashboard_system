with activities as (
  select a.id,a.row_id,a.gefen_number,a.funding,s.template_key,s.is_required,
    array(select f.name from public.activity_funding_sources x
      join public.funding_sources f on f.id=x.funding_source_id where x.activity_id=a.id) as funding_sources
  from public.activities a left join public.activity_idea_settings s on s.activity_id=a.id
  where a.id in (1394,1728)
)
select jsonb_build_object(
  'activities',(select jsonb_agg(jsonb_build_object(
    'id',a.id,'code',a.gefen_number,'funding',a.funding,'funding_sources',a.funding_sources,'needs_review',a.is_required,
    'active_groups',(select count(*) from central_poster_private.research_groups g join central_poster_private.posters p on p.id=g.poster_id
      where g.activity_row_id=a.row_id and p.deleted_at is null and p.archived_at is null),
    'unlinked_posters',(select count(*) from central_poster_private.posters p where p.activity_id=a.row_id
      and p.deleted_at is null and p.archived_at is null
      and not exists (select 1 from central_poster_private.research_groups g where g.poster_id=p.id)),
    'members',(select coalesce(sum(jsonb_array_length(g.members)),0) from central_poster_private.research_groups g
      join central_poster_private.posters p on p.id=g.poster_id where g.activity_row_id=a.row_id and p.deleted_at is null and p.archived_at is null),
    'unique_codes',(select count(distinct code) from central_poster_private.posters p
      where p.activity_id=a.row_id and p.deleted_at is null and p.archived_at is null),
    'ideas',(select coalesce(jsonb_agg(jsonb_build_object('draft',i.status='draft','linked',g.poster_id is not null,
      'name',case when a.id=1394 then i.payload->>'name' end,'ai_application_saved',coalesce(i.payload->>'ai_application','')<>'')),'[]')
      from public.activity_ideas i left join central_poster_private.research_groups g on g.idea_id=i.id where i.activity_id=a.id)
  ) order by a.id) from activities a),
  'aliases',(select jsonb_agg(gefen_number order by gefen_number) from central_poster_private.program_activities
    where program='portzot-derech' and season='school_2027'),
  'tech_fields',(select count(*) from public.activity_idea_templates where fields @> '[{"key":"technology"}]'),
  'safety_conditional',(select fields @> '[{"key":"safety_fit","conditional":"topic"}]' from public.activity_idea_templates where template_key='ai'),
  'scoped_refresh',to_regprocedure('public.activity_ideas_workspace(text,text)') is not null,
  'on_submit',to_regprocedure('public.submit_activity_idea_group(text,uuid,boolean)') is not null
) result
