begin;

alter table central_poster_private.research_groups
  add column synced_poster_fields jsonb not null default '{}';

-- Empty source fields never erase an answer. Values from unfamiliar keys or
-- from a different question are not used as a substitute.
create function central_poster_private.nonempty_idea_fields(payload jsonb)
returns jsonb language sql immutable set search_path=pg_catalog as $$
  select coalesce(jsonb_object_agg(key,value),'{}')
  from jsonb_each(case when jsonb_typeof(payload)='object' then payload else '{}' end)
  where jsonb_typeof(value)='string' and value #>> '{}' ~ '[^[:space:]]'
$$;

create function central_poster_private.poster_idea_fields(course text, state jsonb)
returns jsonb language sql immutable set search_path=pg_catalog as $$
  with source as (
    select coalesce(state->'values','{}') as v,
      coalesce(state#>'{modules,product,state}',state#>'{modules,product}','{}') as product,
      coalesce(state#>'{modules,research,state}',state#>'{modules,research}','{}') as research,
      case when state->>'language'='ar' then 'ar' else 'he' end as language
  ), project_answers as (
    select source.*, case when course='biomimicry-elementary' then (
      select case when count(*)=1 then (jsonb_agg(i.item)->0) end
      from jsonb_array_elements(case when jsonb_typeof(coalesce(product->'ideas',research->'ideas'))='array'
        then coalesce(product->'ideas',research->'ideas') else '[]' end) i(item)
      where i.item->>'id'=coalesce(product->>'finalIdeaId',research->>'selectedIdea')
    ) end as selected_idea
    from source
  ), extracted as (
    select jsonb_build_object(
      'name', case when course='portzot-derech' then v->'projectName'
        else coalesce(nullif(v->'poster-project','""'),product->'name') end,
      'product_type', case coalesce(nullif(v->>'solution-type',''),nullif(v->>'productType',''),
        nullif(product->>'productType',''),state->>'productType')
        when 'physical' then 'מוצר פיזי'
        when 'app' then 'אפליקציה'
        when 'web' then 'אתר אינטרנט'
        when 'website' then 'אתר אינטרנט'
        when 'smart' then 'מוצר חכם'
        when 'digital' then case when course='portzot-derech' then 'מוצר דיגיטלי' else 'מערכת דיגיטלית' end
        else null end,
      'audience', case when course='portzot-derech' then v->'audience'
        else coalesce(nullif(v->'target','""'),nullif(v->'c-target','""'),nullif(v->'audience','""'),product->'audience') end,
      'solution', case when course='rokhim-olam'
        then coalesce(nullif(v->'sol','""'),v->'c-sol')
        when course='biomimicry-elementary'
        then coalesce(nullif(v->'short-desc','""'),nullif(product->'ideaUpdate','""'),
          nullif(selected_idea->'idea','""'),product->'function')
        else coalesce(nullif(v->'solution','""'),nullif(v->'c-solution','""'),v->'short-desc') end,
      'technology', coalesce(nullif(v->'technology','""'),product->'technology'),
      'organism', case when course in ('biomimicry-elementary','biomimicry-middle')
        then coalesce(nullif(v->'organism','""'),nullif(v->'c-organism','""'),
          research#>array['organism','name',language],
          research#>'{organism,name}',research->'organism') end,
      'inspiration', case when course='biomimicry-elementary'
        then coalesce(nullif(v->'solution','""'),nullif(v->'c-solution','""'),nullif(product->'natureLink','""'),
          product#>array['choiceLabels','natureLink',language])
        when course='biomimicry-middle' then coalesce(nullif(v->'inspiration','""'),product->'natureLink') end,
      'mechanism', coalesce(nullif(v->'mechanism','""'),nullif(v->'c-mechanism','""'),
        case when course in ('biomimicry-elementary','biomimicry-middle') then research->'mechanism' end),
      'problem', coalesce(nullif(v->'problem','""'),nullif(v->'c-problem','""'),nullif(v->'prob','""'),
        nullif(v->'c-prob','""'),nullif(product->'problem','""'),selected_idea->'problem'),
      'how_it_works', coalesce(nullif(v->'how-it-works','""'),nullif(v->'c-how-it-works','""'),
        nullif(product->'howWorks','""'),product->'physicalMechanism'),
      'ai_application', case when course in ('artificial-intelligence','applied-ai')
        then coalesce(nullif(v->'ai-integration','""'),v->'c-ai-integration') end,
      'safety_fit', v->'safety_fit', 'spinoff', v->'spinoff', 'topic_fit', v->'topic_fit'
    ) as proposal, coalesce(nullif(v->'groupName','""'),nullif(v->'group_name','""'),state->'groupName') as group_name
    from project_answers
  ), names as (
    select coalesce(jsonb_agg(name order by first_seen),'[]') as members from (
      select btrim(name) as name,min(array[pos,person_pos,part]) as first_seen
      from source cross join lateral jsonb_array_elements(case when state->'rosterEdited'='true'::jsonb then
        jsonb_build_array(coalesce(nullif(v->'poster-students','null'),state->'participants'))
        else jsonb_build_array(state->'participants')
        || jsonb_build_array(v->'poster-students',v->'students',v->'studentNames')
        || coalesce((select jsonb_agg(value order by length(key),key) from jsonb_each_text(v)
          where key ~ '^student[0-9]+$'),'[]') end
      ) with ordinality as raw(value,pos)
      cross join lateral jsonb_array_elements(case when jsonb_typeof(raw.value)='array'
        then raw.value else jsonb_build_array(raw.value) end) with ordinality as person(value,person_pos)
      cross join lateral regexp_split_to_table(case jsonb_typeof(person.value)
        when 'string' then person.value #>> '{}'
        when 'object' then coalesce(person.value->>'name',person.value->>'fullName') end,E'[,،;\n]+')
        with ordinality as parts(name,part)
      where btrim(name) ~ '[^[:space:]]'
      group by btrim(name)
    ) roster
  )
  select jsonb_build_object('proposal',central_poster_private.nonempty_idea_fields(extracted.proposal),
    'members',names.members,'groupName',
    case when jsonb_typeof(extracted.group_name)='string' then btrim(extracted.group_name #>> '{}') else '' end)
  from extracted cross join names
$$;

-- Only the assigned instructor can complete missing fields in a linked
-- draft. Preserve answers that were filled meanwhile and leave the poster alone.
create or replace function public.save_activity_idea(p_activity_row_id text,p_idea_id uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  a public.activities;
  s public.activity_idea_settings;
  r central_poster_private.research_groups;
  idea public.activity_ideas;
  additions jsonb;
  names jsonb;
begin
  if not exists (select 1 from central_poster_private.research_groups g
    where g.idea_id=p_idea_id and g.activity_row_id=p_activity_row_id) then
    return activity_workflow.save_manual_activity_idea(p_activity_row_id,p_idea_id,p_payload);
  end if;
  select * into a from public.activities where row_id=p_activity_row_id and activity_season='school_2027';
  if a.id is null or not activity_workflow.idea_caller_allowed() or not public.activity_idea_assigned(a.id)
    then raise exception 'activity_ideas_forbidden' using errcode='42501'; end if;
  select * into s from public.activity_idea_settings where activity_id=a.id for update;
  if not found or not s.is_required then raise exception 'activity_ideas_forbidden' using errcode='42501'; end if;
  select * into r from central_poster_private.research_groups where idea_id=p_idea_id
    and activity_row_id=p_activity_row_id for update;
  select * into idea from public.activity_ideas where id=p_idea_id and activity_id=a.id for update;
  if not found or idea.status not in ('draft','needs_fix','rejected')
    then raise exception 'activity_ideas_locked' using errcode='42501'; end if;
  select coalesce(jsonb_object_agg(f.key,f.value),'{}') into additions
    from jsonb_each(central_poster_private.nonempty_idea_fields(
      public.activity_idea_clean_payload(s.template_key,coalesce(p_payload,'{}')))) f
    where not central_poster_private.nonempty_idea_fields(idea.payload) ? f.key;
  if exists (
    select 1 from public.activity_idea_templates t cross join lateral jsonb_array_elements(t.fields) f
    where t.template_key=s.template_key and f->>'type'='select' and additions ? (f->>'key')
      and not exists (select 1 from jsonb_array_elements_text(f->'options') option
        where option=additions->>(f->>'key'))
      and not (r.portzot_card is not null and f->>'key'='product_type'
        and additions->>'product_type' in ('מוצר פיזי חכם','מוצר דיגיטלי','מוצר משולב'))
  ) then raise exception 'activity_ideas_incomplete'; end if;
  if additions ? 'members' and r.members='[]' then
    select coalesce(jsonb_agg(btrim(name) order by pos),'[]') into names
      from regexp_split_to_table(additions->>'members',E'[,،;\n]+') with ordinality as list(name,pos)
      where btrim(name)~'[^[:space:]]';
    if jsonb_array_length(names)>8 or exists (select 1 from jsonb_array_elements_text(names) n where length(n)>80)
      then raise exception 'activity_ideas_incomplete'; end if;
  else
    additions := additions-'members';
  end if;
  if additions<>'{}' then
    update central_poster_private.research_groups g set
      proposal=coalesce(g.proposal,'{}') || (additions-'members'),
      members=coalesce(names,g.members),version=g.version+1
      where g.poster_id=r.poster_id;
    update public.activity_ideas i set payload=i.payload||additions, updated_at=now() where i.id=idea.id;
  end if;
  return jsonb_build_object('id',idea.id,'group_no',idea.group_no,'status',idea.status);
end $$;

create or replace function activity_workflow.research_idea_missing(
  idea_id uuid,template_key text,payload jsonb,has_topic boolean
) returns text[] language sql stable set search_path=pg_catalog as $$
  select case when exists (
    select 1 from central_poster_private.research_groups r
    where r.idea_id=research_idea_missing.idea_id and (
      (r.program='portzot-derech' and payload->>'product_type' in ('מוצר פיזי חכם','מוצר דיגיטלי','מוצר משולב'))
      or (payload->>'product_type' in ('מוצר חכם','מערכת דיגיטלית')
        and payload->>'product_type'=r.synced_poster_fields->>'product_type')
    )
  ) then array_remove(public.activity_idea_missing(template_key,payload,has_topic),'product_type')
    else public.activity_idea_missing(template_key,payload,has_topic) end
$$;

-- Read-only inventory. A UUID is the only automatic link to a manual idea.
-- Names, order, and team numbers are never treated as identity.
create function central_poster_private.research_sync_plan(target_activity bigint default null,target_poster uuid default null)
returns table(poster_id uuid, program text, activity_id bigint, activity_row_id text, required boolean,
  idea_id uuid, decision text, sources jsonb)
language sql stable set search_path=pg_catalog as $$
  with native as (
    select p.id,p.program,p.activity_id,p.state,false as separate
    from central_poster_private.posters p
    where p.archived_at is null and p.deleted_at is null and (target_poster is null or p.id=target_poster)
    union all
    select p.id,'spacetech',p.activity_id,p.state,true
    from poster_private.posters p
    where p.archived_at is null and p.deleted_at is null and (target_poster is null or p.id=target_poster)
  ), scoped as (
    select n.*,a.id as aid,coalesce(s.is_required,false) as required,s.template_key,
      central_poster_private.activity_in_scope(a,n.program) as in_scope,
      r.poster_id is not null as linked,r.program as linked_program,r.activity_row_id as linked_activity,
      coalesce(r.idea_id,exact.id) as idea_id,
      central_poster_private.poster_idea_fields(n.program,n.state) as sources,
      r.members,r.group_name,r.proposal,r.portzot_card,r.idea_id as linked_idea,
      (select count(*) from public.activity_ideas i where i.activity_id=a.id and i.id<>n.id and not exists
        (select 1 from central_poster_private.research_groups other where other.idea_id=i.id)) as manual_candidates
    from native n
    left join public.activities a on n.activity_id=a.row_id
    left join public.activity_idea_settings s on s.activity_id=a.id
    left join central_poster_private.research_groups r on r.poster_id=n.id
    left join public.activity_ideas exact on exact.activity_id=a.id and exact.id=n.id
      and not exists (select 1 from central_poster_private.research_groups other where other.idea_id=exact.id)
    where target_activity is null or a.id=target_activity
  )
  select s.id,s.program,s.aid,s.activity_id,s.required,s.idea_id,
    case
      when exists (select 1 from native other where other.id=s.id and (other.separate<>s.separate or other.program<>s.program))
        then 'duplicate_identity'
      when s.program='spacetech' and not s.separate then 'alternate_spacetech_store'
      when s.aid is null or s.in_scope is not true then 'activity_out_of_scope'
      when s.linked and (s.linked_program,s.linked_activity) is distinct from (s.program,s.activity_id) then 'group_scope_conflict'
      when i.id is not null and i.activity_id is distinct from s.aid then 'idea_scope_conflict'
      when exists (select 1 from central_poster_private.research_groups other
        where other.idea_id=s.id and other.poster_id<>s.id) then 'idea_identity_conflict'
      when s.idea_id is not null and s.linked_idea is null and exists (
        select 1 from central_poster_private.research_groups other
        where other.activity_row_id=s.activity_id and other.group_no=i.group_no and other.poster_id<>s.id
      ) then 'group_number_conflict'
      when (s.idea_id is null and s.required and s.manual_candidates>0) then 'manual_idea_requires_match'
      when not s.linked and s.idea_id is null and s.sources->'members'='[]' and s.sources->'proposal'='{}'
        then 'no_authored_content'
      else 'eligible'
    end,
    s.sources || jsonb_build_object('template',s.template_key,
      'group',jsonb_build_object('members',s.members,'name',s.group_name,'proposal',s.proposal,
        'card',s.portzot_card is not null,'idea',s.linked_idea),
      'ideaStatus',i.status,'ideaVersion',i.version_no,'ideaPayload',i.payload)
  from scoped s left join public.activity_ideas i on i.id=s.idea_id
$$;

create function central_poster_private.sync_existing_research_group(target uuid)
returns text language plpgsql set search_path=pg_catalog as $$
declare
  plan record;
  g central_poster_private.research_groups;
  idea public.activity_ideas;
  answers jsonb;
  roster jsonb;
  idea_roster jsonb;
  next_no integer;
  v_group_name text;
  source_fields jsonb;
  saved_fields jsonb;
  previous_source jsonb;
  new_source jsonb;
  writable_fields jsonb;
begin
  select * into plan from central_poster_private.research_sync_plan(null,target) limit 1;
  if not found then return 'unavailable'; end if;
  if plan.decision<>'eligible' then return plan.decision; end if;
  -- Use the same lock order as instructor create/adopt and student save.
  perform pg_advisory_xact_lock(hashtextextended(plan.activity_row_id,65031));
  perform 1 from public.activity_idea_settings s where s.activity_id=plan.activity_id for update;
  select * into plan from central_poster_private.research_sync_plan(null,target) limit 1;
  if not found then return 'unavailable'; end if;
  if plan.decision<>'eligible' then return plan.decision; end if;
  select r.* into g from central_poster_private.research_groups r where r.poster_id=target for update;
  select i.* into idea from public.activity_ideas i where i.id=plan.idea_id and i.activity_id=plan.activity_id for update;
  if idea.id is not null and g.idea_id is null and exists (
    select 1 from central_poster_private.research_groups r
    where r.activity_row_id=plan.activity_row_id and r.group_no=idea.group_no and r.poster_id<>target
  ) then return 'group_number_conflict'; end if;

  source_fields := case when g.portzot_card is null then plan.sources->'proposal' else '{}'::jsonb end;
  saved_fields := central_poster_private.nonempty_idea_fields(idea.payload-'members')
    || central_poster_private.nonempty_idea_fields(g.proposal);
  previous_source := coalesce(g.synced_poster_fields,'{}');
  -- Refresh a value only while both copies still match the last import.
  -- A value entered independently in either interface retains ownership.
  select coalesce(jsonb_object_agg(f.key,f.value),'{}') into writable_fields
  from jsonb_each(source_fields) f
  where (not saved_fields ? f.key or saved_fields->f.key=previous_source->f.key)
    and (not central_poster_private.nonempty_idea_fields(idea.payload) ? f.key
      or idea.payload->f.key=previous_source->f.key);
  answers := saved_fields || writable_fields;
  select coalesce(jsonb_object_agg(f.key,f.value),'{}') into new_source
  from jsonb_each(previous_source || writable_fields) f where answers->f.key=f.value;
  select jsonb_agg(btrim(name) order by pos) into idea_roster
    from regexp_split_to_table(idea.payload->>'members',E'[,،;\n]+')
    with ordinality as names(name,pos) where btrim(name)<>'';
  roster := coalesce(nullif(g.members,'[]'),idea_roster,'[]');
  if plan.sources->'members'<>'[]' and (roster='[]' or (roster=previous_source->'_members'
    and (idea_roster is null or idea_roster=roster))) then
    roster := plan.sources->'members';
    new_source := new_source || jsonb_build_object('_members',roster);
  end if;
  v_group_name := coalesce(g.group_name,'');
  if plan.sources->>'groupName'<>'' and (v_group_name='' or v_group_name=previous_source->>'_group_name') then
    v_group_name := plan.sources->>'groupName';
    new_source := new_source || jsonb_build_object('_group_name',v_group_name);
  end if;
  if g.poster_id is null then
    select greatest(
      coalesce((select max(r.group_no) from central_poster_private.research_groups r where r.activity_row_id=plan.activity_row_id),0),
      coalesce((select max(i.group_no) from public.activity_ideas i where i.activity_id=plan.activity_id),0)
    )+1 into next_no;
    insert into central_poster_private.research_groups(poster_id,program,activity_row_id,group_no,group_name,members,proposal,idea_id,synced_poster_fields)
      values (target,plan.program,plan.activity_row_id,coalesce(idea.group_no,next_no),v_group_name,roster,answers,idea.id,new_source);
  else
    update central_poster_private.research_groups r set
      group_name=v_group_name,members=roster,proposal=answers,synced_poster_fields=new_source,
      idea_id=coalesce(r.idea_id,idea.id),version=r.version+1
      where r.poster_id=target and (r.group_name,r.members,r.proposal,r.idea_id,r.synced_poster_fields)
        is distinct from (v_group_name,roster,answers,coalesce(r.idea_id,idea.id),new_source);
  end if;
  if plan.required then
    if idea.id is null then
      perform central_poster_private.sync_research_idea(target,plan.activity_id);
      return 'draft_created';
    end if;
    if idea.status in ('draft','needs_fix','rejected') then
      select r.* into strict g from central_poster_private.research_groups r where r.poster_id=target;
      answers := central_poster_private.research_idea_payload(g,plan.sources->>'template');
      -- Keep the working idea intact except for blank values and unchanged imports.
      select coalesce(jsonb_object_agg(f.key,f.value),'{}') into writable_fields
      from jsonb_each(central_poster_private.nonempty_idea_fields(answers)) f
      where not central_poster_private.nonempty_idea_fields(idea.payload) ? f.key
        or (idea.payload->f.key=previous_source->f.key and new_source->f.key=f.value)
        or (f.key='members' and idea_roster=previous_source->'_members' and roster=new_source->'_members');
      answers := idea.payload || writable_fields;
      update public.activity_ideas i set payload=answers,updated_at=now()
        where i.id=idea.id and i.payload is distinct from answers;
      if plan.sources#>>'{group,idea}' is null and idea.id is not null then return 'idea_linked'; end if;
      if found then return 'draft_filled'; end if;
    end if;
  end if;
  return case when plan.sources#>>'{group,idea}' is null and idea.id is not null then 'idea_linked'
    else 'group_synced' end;
end $$;

-- The organizer reviews aggregate counts and a content fingerprint without
-- fetching pupil names, draft text or entry codes. The writer is operations-only.
create function public.research_sync_preview(target_activity bigint default null)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
  with plan as materialized (select * from central_poster_private.research_sync_plan(target_activity)),
  summary as (select program,decision,count(*) as groups,
    count(*) filter (where required and idea_id is null and decision='eligible') as new_drafts,
    count(*) filter (where required and idea_id is not null and decision='eligible') as existing_ideas,
    count(*) filter (where required and idea_id is not null and decision='eligible'
      and sources#>>'{group,idea}' is null) as new_links
    from plan group by program,decision)
  select jsonb_build_object('fingerprint',encode(sha256(convert_to(
      coalesce((select jsonb_agg(to_jsonb(p) order by p.poster_id,p.program,p.sources::text)::text from plan p),'[]'),'UTF8')),'hex'),
    'groups',coalesce((select jsonb_agg(to_jsonb(s) order by s.program,s.decision) from summary s),'[]'))
$$;

create table central_poster_private.research_sync_control (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false
);
insert into central_poster_private.research_sync_control default values;
create table central_poster_private.research_sync_queue (
  poster_id uuid primary key,
  enqueued_at timestamptz not null default clock_timestamp()
);
alter table central_poster_private.research_sync_control enable row level security;
alter table central_poster_private.research_sync_queue enable row level security;

-- Store only the changed fields needed for undo; never copy media or codes.
-- Whole-row hashes make undo skip a group or idea changed after the backfill.
create table central_poster_private.research_sync_undo (
  run_id uuid not null,
  poster_id uuid not null,
  activity_id bigint not null,
  activity_row_id text not null,
  before_group jsonb,
  after_group_hash bytea not null,
  before_idea_id uuid,
  before_idea_payload jsonb,
  after_idea_id uuid,
  after_idea_hash bytea,
  primary key (run_id,poster_id)
);
alter table central_poster_private.research_sync_undo enable row level security;
revoke all on central_poster_private.research_sync_undo from public,anon,authenticated;

create function public.apply_research_sync(expected_fingerprint text,target_activity bigint default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $$
declare
  entry record;
  outcome text;
  counts jsonb := '{}'::jsonb;
  summary jsonb;
  run uuid := gen_random_uuid();
  before_group central_poster_private.research_groups;
  after_group central_poster_private.research_groups;
  before_idea public.activity_ideas;
  after_idea public.activity_ideas;
begin
  perform pg_advisory_xact_lock(610731042);
  summary := public.research_sync_preview(target_activity);
  if expected_fingerprint is null or summary->>'fingerprint' is distinct from expected_fingerprint then
    raise exception 'research_sync_preview_changed';
  end if;
  for entry in select p.* from central_poster_private.research_sync_plan(target_activity) p
    where p.decision='eligible' order by p.activity_id,p.poster_id loop
    perform pg_advisory_xact_lock(hashtextextended(entry.activity_row_id,65031));
    perform 1 from public.activity_idea_settings s where s.activity_id=entry.activity_id for update;
    select r.* into before_group from central_poster_private.research_groups r where r.poster_id=entry.poster_id for update;
    select i.* into before_idea from public.activity_ideas i
      where i.id=coalesce(before_group.idea_id,entry.idea_id) and i.activity_id=entry.activity_id for update;
    outcome := central_poster_private.sync_existing_research_group(entry.poster_id);
    select r.* into after_group from central_poster_private.research_groups r where r.poster_id=entry.poster_id;
    select i.* into after_idea from public.activity_ideas i where i.id=after_group.idea_id;
    if after_group.poster_id is not null and (before_group is distinct from after_group
      or before_idea is distinct from after_idea) then
      insert into central_poster_private.research_sync_undo values (run,entry.poster_id,entry.activity_id,entry.activity_row_id,
        case when before_group.poster_id is not null then jsonb_build_object('group_name',before_group.group_name,
          'members',before_group.members,'proposal',before_group.proposal,'idea_id',before_group.idea_id,
          'synced_poster_fields',before_group.synced_poster_fields) end,
        sha256(convert_to(to_jsonb(after_group)::text,'UTF8')),before_idea.id,before_idea.payload,after_idea.id,
        case when after_idea.id is not null then sha256(convert_to(to_jsonb(after_idea)::text,'UTF8')) end);
    end if;
    if not counts ? entry.program then counts := jsonb_set(counts,array[entry.program],'{}'); end if;
    counts := jsonb_set(counts,array[entry.program,outcome],to_jsonb(coalesce((counts#>>array[entry.program,outcome])::integer,0)+1));
  end loop;
  if target_activity is null then
    update central_poster_private.research_sync_control set enabled=true where singleton;
  end if;
  return jsonb_build_object('run',run,'preview',summary,'applied',counts);
end $$;

create function public.revert_research_sync(run uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $$
declare
  entry central_poster_private.research_sync_undo;
  current_group central_poster_private.research_groups;
  current_idea public.activity_ideas;
  restored integer := 0;
  changed integer := 0;
begin
  perform pg_advisory_xact_lock(610731042);
  if not exists (select 1 from central_poster_private.research_sync_undo u where u.run_id=run)
    then return jsonb_build_object('restored',0,'changed',0); end if;
  update central_poster_private.research_sync_control set enabled=false where singleton;
  for entry in select * from central_poster_private.research_sync_undo u
    where u.run_id=run order by u.activity_id,u.poster_id loop
    perform pg_advisory_xact_lock(hashtextextended(entry.activity_row_id,65031));
    perform 1 from public.activity_idea_settings s where s.activity_id=entry.activity_id for update;
    select r.* into current_group from central_poster_private.research_groups r where r.poster_id=entry.poster_id for update;
    select i.* into current_idea from public.activity_ideas i where i.id=entry.after_idea_id for update;
    if current_group.poster_id is null
      or sha256(convert_to(to_jsonb(current_group)::text,'UTF8')) is distinct from entry.after_group_hash
      or (case when current_idea.id is not null then sha256(convert_to(to_jsonb(current_idea)::text,'UTF8')) end)
        is distinct from entry.after_idea_hash then
      changed := changed+1;
      continue;
    end if;
    if entry.before_group is null then
      delete from central_poster_private.research_groups r where r.poster_id=entry.poster_id;
    else
      update central_poster_private.research_groups r set
        group_name=entry.before_group->>'group_name',members=entry.before_group->'members',
        proposal=entry.before_group->'proposal',idea_id=(entry.before_group->>'idea_id')::uuid,
        synced_poster_fields=entry.before_group->'synced_poster_fields',version=r.version+1
        where r.poster_id=entry.poster_id;
    end if;
    if entry.before_idea_id is null and current_idea.id is not null then
      delete from public.activity_ideas i where i.id=current_idea.id;
    elsif current_idea.payload is distinct from entry.before_idea_payload then
      update public.activity_ideas i set payload=entry.before_idea_payload,updated_at=now()
        where i.id=entry.before_idea_id;
    end if;
    delete from central_poster_private.research_sync_undo u where u.run_id=run and u.poster_id=entry.poster_id;
    restored := restored+1;
  end loop;
  return jsonb_build_object('restored',restored,'changed',changed);
end $$;

create function central_poster_private.queue_research_poster()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if exists (select 1 from central_poster_private.research_sync_control where enabled) then
    insert into central_poster_private.research_sync_queue(poster_id) values (new.id)
      on conflict (poster_id) do update set enqueued_at=excluded.enqueued_at;
  end if;
  return new;
end $$;
create trigger enqueue_research_poster_insert after insert on central_poster_private.posters
for each row when (new.archived_at is null and new.deleted_at is null)
execute function central_poster_private.queue_research_poster();
create trigger enqueue_research_poster_update after update of state,archived_at,deleted_at on central_poster_private.posters
for each row when (new.archived_at is null and new.deleted_at is null
  and (new.state,new.archived_at,new.deleted_at) is distinct from (old.state,old.archived_at,old.deleted_at))
execute function central_poster_private.queue_research_poster();
create trigger enqueue_research_poster_insert after insert on poster_private.posters
for each row when (new.archived_at is null and new.deleted_at is null)
execute function central_poster_private.queue_research_poster();
create trigger enqueue_research_poster_update after update of state,archived_at,deleted_at on poster_private.posters
for each row when (new.archived_at is null and new.deleted_at is null
  and (new.state,new.archived_at,new.deleted_at) is distinct from (old.state,old.archived_at,old.deleted_at))
execute function central_poster_private.queue_research_poster();

create function central_poster_private.queue_research_settings()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if new.is_required and exists (select 1 from central_poster_private.research_sync_control where enabled) then
    insert into central_poster_private.research_sync_queue(poster_id)
      select p.id from central_poster_private.posters p join public.activities a on p.activity_id=a.row_id
        where a.id=new.activity_id and p.archived_at is null and p.deleted_at is null
      union
      select p.id from poster_private.posters p join public.activities a on p.activity_id=a.row_id
        where a.id=new.activity_id and p.archived_at is null and p.deleted_at is null
      on conflict (poster_id) do update set enqueued_at=excluded.enqueued_at;
  end if;
  return new;
end $$;
create trigger enqueue_research_settings after insert or update of is_required,template_key on public.activity_idea_settings
for each row execute function central_poster_private.queue_research_settings();

create function central_poster_private.queue_research_link()
returns trigger language plpgsql security definer set search_path=pg_catalog as $$
begin
  if exists (select 1 from central_poster_private.research_sync_control where enabled) then
    insert into central_poster_private.research_sync_queue(poster_id) values (new.poster_id)
      on conflict (poster_id) do update set enqueued_at=excluded.enqueued_at;
  end if;
  return new;
end $$;
create trigger enqueue_research_group_insert after insert
on central_poster_private.research_groups for each row
execute function central_poster_private.queue_research_link();
create trigger enqueue_research_group_link after update of idea_id
on central_poster_private.research_groups for each row
when (old.idea_id is distinct from new.idea_id)
execute function central_poster_private.queue_research_link();

create function central_poster_private.drain_research_sync()
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare item record;
begin
  if not pg_try_advisory_xact_lock(610731042) or not exists
    (select 1 from central_poster_private.research_sync_control where enabled) then return; end if;
  for item in select * from central_poster_private.research_sync_queue
    order by enqueued_at,poster_id limit 100 loop
    perform central_poster_private.sync_existing_research_group(item.poster_id);
    -- A write during processing leaves its newer queue entry intact.
    delete from central_poster_private.research_sync_queue q
      where q.poster_id=item.poster_id and q.enqueued_at=item.enqueued_at;
  end loop;
end $$;

revoke all on central_poster_private.research_sync_control,central_poster_private.research_sync_queue
  from public,anon,authenticated;
revoke all on function central_poster_private.nonempty_idea_fields(jsonb),
  central_poster_private.poster_idea_fields(text,jsonb),central_poster_private.research_sync_plan(bigint,uuid),
  central_poster_private.sync_existing_research_group(uuid),central_poster_private.queue_research_poster(),
  central_poster_private.queue_research_settings(),central_poster_private.queue_research_link(),
  central_poster_private.drain_research_sync(),
  public.research_sync_preview(bigint),public.apply_research_sync(text,bigint),public.revert_research_sync(uuid) from public,anon,authenticated;
grant execute on function public.research_sync_preview(bigint),public.apply_research_sync(text,bigint),public.revert_research_sync(uuid) to service_role;

-- Every 15 minutes (96 runs/day, UTC). An empty queue does no poster work.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('research-group-sync','*/15 * * * *','select central_poster_private.drain_research_sync()');
  end if;
end $$;
do $$
declare source text := pg_get_functiondef('public.research_group_workspace(text,jsonb)'::regprocedure);
  original text := '''portzotCard'',r.program=''portzot-derech'' and r.portzot_card is not null';
begin
  if strpos(source,original)=0 then raise exception 'Unexpected research approvals projection'; end if;
  execute replace(source,original,original || ',''importedProductType'',r.synced_poster_fields->>''product_type''');
end $$;
notify pgrst,'reload schema';
commit;
