select jsonb_build_object(
  'drafts', (select count(*) from public.activity_ideas where activity_id=1394 and status='draft'),
  'deleted_draft_events',(select count(*) from public.activity_idea_log where activity_id=1394 and action='draft_deleted'),
  'created_ideas_total',(select count(*) from public.activity_idea_log where activity_id=1394 and action='created'),
  'unlinked_poster_with_answers',(select count(*) from public.activities a
    join central_poster_private.posters p on p.activity_id=a.row_id
    where a.id=1394 and p.deleted_at is null and p.archived_at is null
      and not exists (select 1 from central_poster_private.research_groups g where g.poster_id=p.id)
      and exists (select 1 from jsonb_each_text(coalesce(p.state->'values','{}')) v
        where v.key not in ('poster-school','poster-class','poster-students','poster-instructor') and v.value ~ '[^[:space:]]')),
  'unlinked_poster_has_project_title',(select count(*) from public.activities a
    join central_poster_private.posters p on p.activity_id=a.row_id
    where a.id=1394 and p.deleted_at is null and p.archived_at is null
      and not exists (select 1 from central_poster_private.research_groups g where g.poster_id=p.id)
      and p.state#>>'{values,poster-project}' ~ '[^[:space:]]'),
  'unlinked_working_drafts',(select count(*) from public.activity_ideas i
    where i.activity_id=1394 and i.status='draft'
      and not exists (select 1 from central_poster_private.research_groups g where g.idea_id=i.id))
) result
