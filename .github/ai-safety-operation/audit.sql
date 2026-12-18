with rami_activity as (
  select a.id
  from public.activities a
    join public.activity_idea_settings s on s.activity_id=a.id and s.is_required and s.template_key='ai'
  where exists (
    select 1 from public.activity_funding_sources x join public.funding_sources f on f.id=x.funding_source_id
    where x.activity_id=a.id and f.name in ('רמי שני','קרן רמי שני')
  )
  order by exists(select 1 from public.activity_ideas i where i.activity_id=a.id and i.status='draft') desc,
    (a.id=1515) desc,a.id
  limit 1
), selected as (
  select 1394::bigint as id,false as safety_required union all select id,true from rami_activity
), fields as (
  select f
  from public.activity_idea_templates t cross join lateral jsonb_array_elements(t.fields) f
  where t.template_key='ai' and f->>'key' not in ('technology','topic_fit') and (f->>'required')::boolean
)
select jsonb_build_object(
  'activity',a.id,'requires_safety',a.safety_required,
  'drafts',(select coalesce(jsonb_agg(jsonb_build_object(
      'requested_name',case when a.id=1394 then i.payload->>'name' end,
      'missing_under_new_rule',(select coalesce(jsonb_agg(f->>'key' order by f->>'key'),'[]') from fields
        where (f->>'key'<>'safety_fit' or a.safety_required)
          and (coalesce(i.payload->>(f->>'key'),'') !~ '[^[:space:]]'
            or (f->>'type'='select' and not exists(select 1 from jsonb_array_elements_text(f->'options') x where x=i.payload->>(f->>'key'))
              and not (f->>'key'='product_type' and i.payload->>'product_type' in ('מוצר חכם','מערכת דיגיטלית')
                and coalesce(g.synced_poster_fields->>'product_type','')=i.payload->>'product_type'))))
    ) order by i.group_no),'[]') from public.activity_ideas i
    left join central_poster_private.research_groups g on g.idea_id=i.id
    where i.activity_id=a.id and i.status='draft')
) result from selected a
