with scope as (
  select a.id,a.activity_name,a.funding,a.gefen_number,
    s.template_key,s.is_required,s.required_topic,
    array(select f.name from public.activity_funding_sources x
      join public.funding_sources f on f.id=x.funding_source_id where x.activity_id=a.id order by f.name) linked_funding
  from public.activities a
  left join public.activity_idea_settings s on s.activity_id=a.id
  where a.id=1394 or (a.activity_season='school_2027' and a.gefen_number in ('9545','53819'))
)
select jsonb_build_object(
  'activity1394',(select to_jsonb(scope) from scope where id=1394),
  'ideas1394',(select jsonb_agg(jsonb_build_object('name',payload->>'name','status',status) order by group_no)
    from public.activity_ideas where activity_id=1394),
  'funding',(select jsonb_agg(to_jsonb(f)) from
    (select funding,linked_funding,count(*) as n,min(id) as sample_id from scope group by funding,linked_funding
      order by funding nulls first) f),
  'immediate_sync',to_regprocedure('public.submit_activity_idea_group(text,uuid,boolean)') is not null,
  'safety_fields',(select jsonb_agg(f) from public.activity_idea_templates t cross join lateral jsonb_array_elements(t.fields) f
    where t.template_key='ai' and f->>'key' in ('safety_fit','topic_fit'))
) result
