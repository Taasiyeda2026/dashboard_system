begin;

-- The approval templates omit technology. AI has one conditional safety question.
update public.activity_idea_templates t
set fields = (
  select jsonb_agg(case when t.template_key='ai' and f->>'key'='safety_fit'
    then f || '{"conditional":"topic"}' else f end order by pos)
  from jsonb_array_elements(t.fields) with ordinality as fields(f,pos)
  where f->>'key'<>'technology' and (t.template_key<>'ai' or f->>'key'<>'topic_fit')
)
where t.fields @> '[{"key":"technology"}]' or t.template_key='ai';

create or replace function public.activity_idea_topics(p_activity_id bigint) returns text[]
language sql stable security definer set search_path='' as $$
  with s as (
    select settings.template_key, settings.required_topic, a.funding,
      coalesce(settings.template_key='ai',false) or coalesce(a.gefen_number in ('9545','53819'),false) as is_ai,
      array(
        select f.name from public.activity_funding_sources x
        join public.funding_sources f on f.id=x.funding_source_id
        where x.activity_id=a.id and nullif(btrim(f.name),'') is not null
      ) as sources
    from public.activities a
    left join public.activity_idea_settings settings on settings.activity_id=a.id
    where a.id=p_activity_id
  ), topics as (
    select 'בטיחות' t, 1 ord
    from s where s.is_ai and exists (
      select 1 from unnest(case when cardinality(s.sources)>0 then s.sources
        else regexp_split_to_array(s.funding,E'[+,;/·|\\n\\r]+') end) f(name)
      where public.activity_idea_norm(f.name) in ('רמישני','קרןרמישני')
    )
    union all
    select r.topic, 1
    from public.activity_idea_topic_rules r cross join s
    where not s.is_ai and s.template_key is not null
      and (r.template_key is null or r.template_key=s.template_key)
      and public.activity_idea_norm(concat_ws(' ',s.funding,array_to_string(s.sources,' ')))
        like '%' || public.activity_idea_norm(r.funding_match) || '%'
    union all
    select btrim(s.required_topic), 2 from s
    where not s.is_ai and nullif(btrim(s.required_topic),'') is not null
  )
  select coalesce(array_agg(t order by ord,t),'{}') from (
    select distinct on (t) t,ord from topics order by t,ord
  ) q
$$;

-- Existing material may still supply technology and previously used approval fields.
create or replace function public.activity_idea_clean_payload(p_template text,p_payload jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(k,to_jsonb(left(btrim(coalesce(p_payload->>k,'')),2000))),'{}'::jsonb)
  from (
    select f->>'key' k from public.activity_idea_templates t cross join lateral jsonb_array_elements(t.fields) f
      where t.template_key=p_template
    union
    select k from unnest(array['problem','mechanism','how_it_works','technology']) k where p_payload ? k
    union
    select 'topic_fit' where p_template='ai' and p_payload ? 'topic_fit'
  ) keys
$$;

-- Preserve hidden answers when a client saves just the fields it can see.
create function activity_workflow.keep_hidden_idea_answers(previous jsonb,incoming jsonb,is_ai boolean)
returns jsonb language sql immutable set search_path=pg_catalog as $$
  select coalesce(incoming,'{}') || coalesce(jsonb_object_agg(key,previous->key),'{}')
  from unnest(array['technology','safety_fit','topic_fit']) keys(key)
  where (key='technology' or is_ai) and previous->>key ~ '[^[:space:]]'
    and coalesce(incoming->>key,'') !~ '[^[:space:]]'
$$;

create function activity_workflow.retain_hidden_idea_answers()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
  new.payload := activity_workflow.keep_hidden_idea_answers(old.payload,new.payload,
    exists (select 1 from public.activity_idea_settings s
      where s.activity_id=new.activity_id and s.template_key='ai'));
  return new;
end $$;

create trigger retain_hidden_idea_answers before update on public.activity_ideas
for each row when (
  old.payload ?| array['technology','safety_fit','topic_fit']
  and old.payload is distinct from new.payload
)
execute function activity_workflow.retain_hidden_idea_answers();

revoke all on function activity_workflow.keep_hidden_idea_answers(jsonb,jsonb,boolean),
  activity_workflow.retain_hidden_idea_answers() from public,anon,authenticated;

-- The research workspace returns the same topics, including activities without idea approval.
do $$
declare
  source text := pg_get_functiondef('public.research_group_workspace(text,jsonb)'::regprocedure);
  old_proposal text := 'then r.proposal else changes end, version=r.version+1';
  old_topics text := E'    topics := public.activity_idea_topics(activity.id);\n  end if;';
begin
  if strpos(source,old_proposal)=0 or strpos(source,old_topics)=0 then
    raise exception 'Unexpected research workspace proposal or topic handling';
  end if;
  source := replace(source,old_proposal,
    'then r.proposal else activity_workflow.keep_hidden_idea_answers(r.proposal,changes,
      course in (''artificial-intelligence'',''applied-ai'')) end, version=r.version+1');
  execute replace(source,old_topics,E'  end if;\n  topics := public.activity_idea_topics(activity.id);');
end $$;

notify pgrst,'reload schema';
commit;
