begin;

-- A roster and initial proposal extend the existing poster identity. The
-- SpaceTech and central poster tables remain the owners of codes and sessions.
create table central_poster_private.research_groups (
  poster_id uuid primary key,
  program text not null,
  activity_row_id text not null,
  group_no integer not null check (group_no > 0),
  batch_id uuid,
  group_name text not null default '',
  members jsonb not null default '[]',
  proposal jsonb not null default '{}',
  version bigint not null default 0,
  portzot_card jsonb,
  portzot_step smallint check (portzot_step between 0 and 5),
  portzot_poster jsonb,
  portzot_poster_version bigint not null default 0,
  idea_id uuid unique references public.activity_ideas(id) on delete restrict,
  unique (activity_row_id, group_no)
);
create index research_groups_batch_idx on central_poster_private.research_groups(batch_id);
alter table central_poster_private.research_groups enable row level security;
revoke all on central_poster_private.research_groups from public, anon, authenticated;

create table central_poster_private.research_batches (
  id uuid primary key,
  actor_id uuid not null,
  program text not null,
  activity_row_id text not null,
  size integer not null
);
alter table central_poster_private.research_batches enable row level security;
revoke all on central_poster_private.research_batches from public, anon, authenticated;

-- Existing codes keep their values. Every future allocation has to reserve
-- the code across both poster stores in the same transaction.
lock table central_poster_private.issued_codes, poster_private.issued_codes in share row exclusive mode;
create table central_poster_private.shared_poster_codes (code text primary key);
insert into central_poster_private.shared_poster_codes
select code from central_poster_private.issued_codes union select code from poster_private.issued_codes;
alter table central_poster_private.shared_poster_codes enable row level security;
revoke all on central_poster_private.shared_poster_codes from public, anon, authenticated;

create function central_poster_private.reserve_shared_poster_code() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  insert into central_poster_private.shared_poster_codes values (new.code) on conflict do nothing;
  if found then return new; end if;
  return null;
end $$;
revoke all on function central_poster_private.reserve_shared_poster_code() from public, anon, authenticated;
create trigger reserve_research_code before insert on central_poster_private.issued_codes
for each row execute function central_poster_private.reserve_shared_poster_code();
create trigger reserve_research_code before insert on poster_private.issued_codes
for each row execute function central_poster_private.reserve_shared_poster_code();

create function central_poster_private.research_poster(program text, action text, args jsonb)
returns jsonb language plpgsql set search_path = pg_catalog as $$
begin
  if program = 'spacetech' then
    if action = 'staff_create' then return public.spacetech_group_entry(action,args); end if;
    return public.spacetech_poster(action,args);
  end if;
  return public.central_poster(action,args || jsonb_build_object('program',program));
end $$;

create function central_poster_private.research_idea_payload(
  group_data central_poster_private.research_groups, template_key text
) returns jsonb language sql stable set search_path = pg_catalog as $$
  select public.activity_idea_clean_payload(template_key, group_data.proposal || jsonb_build_object(
    'members', (select string_agg(name, ', ' order by pos)
                from jsonb_array_elements_text(group_data.members) with ordinality m(name,pos))
  ))
$$;

-- Lock the existing settings row before touching working ideas. Approvals
-- and submitted versions are still written exclusively by the Dashboard.
create function central_poster_private.sync_research_idea(group_id uuid, activity_id bigint)
returns void language plpgsql set search_path = pg_catalog as $$
declare
  settings public.activity_idea_settings;
  g central_poster_private.research_groups;
  idea uuid;
  draft_payload jsonb;
  idea_number integer;
begin
  select s.* into settings from public.activity_idea_settings s where s.activity_id=$2 for update;
  if not found or not settings.is_required then return; end if;
  select r.* into strict g from central_poster_private.research_groups r where r.poster_id=group_id;
  draft_payload := central_poster_private.research_idea_payload(g, settings.template_key);
  if g.idea_id is null then
    idea_number := g.group_no;
    if exists (select 1 from public.activity_ideas i where i.activity_id=$2 and i.group_no=idea_number) then
      select greatest(idea_number,coalesce(max(i.group_no),0))+1 into idea_number
        from public.activity_ideas i where i.activity_id=$2;
    end if;
    insert into public.activity_ideas(activity_id,group_no,payload,created_by)
      values ($2,idea_number,draft_payload,auth.uid()) returning id into idea;
    update central_poster_private.research_groups set idea_id=idea where poster_id=group_id;
    perform activity_workflow.idea_log($2,idea,'created',jsonb_build_object('group_no',idea_number));
  else
    update public.activity_ideas i set payload=draft_payload, updated_at=now()
      where i.id=g.idea_id and i.activity_id=$2 and i.status in ('draft','needs_fix','rejected')
      and i.payload is distinct from draft_payload;
  end if;
end $$;

create function central_poster_private.refresh_research_idea_on_return() returns trigger
language plpgsql set search_path = pg_catalog as $$
declare g central_poster_private.research_groups;
begin
  select r.* into g from central_poster_private.research_groups r where r.idea_id=new.id;
  if found then
    new.payload := central_poster_private.research_idea_payload(g,
      (select s.template_key from public.activity_idea_settings s where s.activity_id=new.activity_id));
  end if;
  return new;
end $$;
create trigger refresh_research_idea_on_return before update of status on public.activity_ideas
  for each row when (old.status='submitted' and new.status in ('needs_fix','rejected'))
  execute function central_poster_private.refresh_research_idea_on_return();

revoke all on function central_poster_private.research_poster(text,text,jsonb),
  central_poster_private.research_idea_payload(central_poster_private.research_groups,text),
  central_poster_private.sync_research_idea(uuid,bigint),
  central_poster_private.refresh_research_idea_on_return() from public, anon, authenticated;

-- Older groups can be linked once their existing code/session has been
-- verified. An unlinked manual idea with no matching UUID needs a staff choice.
create function central_poster_private.link_research_identity(course text,loaded jsonb,session_token text)
returns void language plpgsql set search_path=pg_catalog as $$
declare
  activity public.activities;
  v_poster_id uuid := (loaded->>'id')::uuid;
  matched public.activity_ideas;
  next_no integer;
  roster jsonb;
begin
  if v_poster_id is null or loaded->>'sandbox'='true' or loaded->>'archived'='true'
    or loaded->>'deleted'='true' or exists (
      select 1 from central_poster_private.research_groups r where r.poster_id=v_poster_id
    ) then return; end if;
  if not (case when course='spacetech' then exists (
    select 1 from poster_private.sessions s where s.poster_id=v_poster_id
      and s.token_hash=poster_private.token_hash(session_token) and s.expires_at>now()
  ) else exists (
    select 1 from central_poster_private.sessions s where s.poster_id=v_poster_id
      and s.token_hash=central_poster_private.token_hash(session_token) and s.expires_at>now()
  ) end) then return; end if;
  select a.* into activity from public.activities a where a.row_id=loaded->>'activityId';
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(activity.row_id,65031));
  if exists (select 1 from central_poster_private.research_groups r
    where r.poster_id=v_poster_id) then return; end if;
  perform 1 from public.activity_idea_settings s where s.activity_id=activity.id for update;
  select i.* into matched from public.activity_ideas i where i.activity_id=activity.id
    and i.id=v_poster_id and not exists (
      select 1 from central_poster_private.research_groups r where r.idea_id=i.id or
        (r.activity_row_id=activity.row_id and r.group_no=i.group_no)
    );
  if matched.id is null and exists (select 1 from public.activity_ideas i where i.activity_id=activity.id
    and not exists (select 1 from central_poster_private.research_groups r where r.idea_id=i.id))
    then return; end if;
  select greatest(
    coalesce((select max(r.group_no) from central_poster_private.research_groups r where r.activity_row_id=activity.row_id),0),
    coalesce((select max(i.group_no) from public.activity_ideas i where i.activity_id=activity.id),0)
  ) + 1 into next_no;
  if jsonb_typeof(loaded#>'{state,participants}')='array' and loaded#>'{state,participants}'<>'[]' then
    roster := loaded#>'{state,participants}';
  else
    select coalesce(jsonb_agg(btrim(u.name) order by u.pos),'[]') into roster
    from regexp_split_to_table(coalesce(nullif(loaded#>>'{state,values,poster-students}',''),
      matched.payload->>'members',''), E'[,،;\n]+') with ordinality u(name,pos)
    where btrim(u.name)<>'';
  end if;
  insert into central_poster_private.research_groups(poster_id,program,activity_row_id,group_no,members,idea_id,proposal)
    values (v_poster_id,course,activity.row_id,coalesce(matched.group_no,next_no),
      roster,matched.id,coalesce(matched.payload-'members','{}'));
end $$;

create function central_poster_private.portzot_card_valid(card jsonb)
returns boolean language sql immutable set search_path=pg_catalog as $$
  select not exists (
    select 1 from jsonb_each(card) f
    where case
      when f.key=any(array['tech_sensor','tech_camera','tech_gps','tech_app','tech_connect','tech_ai',
        'tech_components','tech_unsure','check_problem','check_features','check_flow','check_tech'])
        then jsonb_typeof(f.value)<>'boolean'
      when f.key='product_type' then f.value#>>'{}' not in ('','physical','digital','hybrid')
        or jsonb_typeof(f.value)<>'string'
      when f.key='friction_type' then f.value#>>'{}' not in ('','unclear','many_steps','repeat','hard','feedback','other')
        or jsonb_typeof(f.value)<>'string'
      when f.key=any(array['product_name','problem','audience','solution','type_reason','essential_1','essential_2',
        'essential_3','future_feature','flow_1','flow_2','flow_3','flow_4','flow_5','flow_6','friction_detail',
        'friction_fix','input_data','processing','output_data','tech_other','tech_to_check','unique_value','topic_fit'])
        then jsonb_typeof(f.value)<>'string' or length(f.value#>>'{}')>4000
      else true
    end
  )
$$;

create function central_poster_private.portzot_card_status(card jsonb)
returns text language sql immutable set search_path=pg_catalog as $$
  select case when card is null or not exists (
      select 1 from jsonb_each(card) f
      where f.value='true'::jsonb or (jsonb_typeof(f.value)='string' and btrim(f.value#>>'{}')<>'')
    ) then 'not_started'
    when not exists (select 1 from unnest(array['product_name','problem','audience','solution','product_type',
      'essential_1','essential_2','essential_3','flow_1','flow_2','flow_3','flow_4','friction_fix','input_data','processing','output_data',
      'check_problem','check_features','check_flow','check_tech']) as required(key)
      where case when required.key like 'check_%' then card->required.key is distinct from 'true'::jsonb
        else btrim(coalesce(card->>required.key,''))='' end)
    then 'completed' else 'in_progress' end
$$;

revoke all on function central_poster_private.link_research_identity(text,jsonb,text),
  central_poster_private.portzot_card_valid(jsonb),central_poster_private.portzot_card_status(jsonb)
  from public, anon, authenticated;

create function public.research_group_workspace(p_action text, p jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  course text := p->>'program';
  group_id uuid;
  activity public.activities;
  g central_poster_private.research_groups;
  batch central_poster_private.research_batches;
  loaded jsonb;
  candidate_count integer;
  next_no integer;
  batch_size integer;
  fields jsonb;
  topics text[];
  idea_status text;
  feedback text;
  manual_idea public.activity_ideas;
  roster jsonb;
  normalized jsonb;
  changes jsonb;
  card jsonb;
  stage smallint;
  saved_poster_version bigint;
  product text;
  technologies text;
  settings public.activity_idea_settings;
begin
  if jsonb_typeof(p) is distinct from 'object' or octet_length(p::text)>(case when p_action='portzot_poster_save' then 6000000 else 160000 end)
     or p_action is null then return jsonb_build_object('error','invalid'); end if;

  if p_action='available' then return jsonb_build_object('available',true); end if;

  if p_action='resume' then
    if coalesce(p->>'code','') !~ '^[1-9][0-9]{5}$'
       or coalesce(p->>'session','') !~ '^[0-9a-f]{64}$'
       then return jsonb_build_object('error','invalid'); end if;
    if not central_poster_private.code_failure_budget('research-resume')
      then return jsonb_build_object('error','rate_limit'); end if;
    select count(*),min(x.program) into candidate_count,course from (
      select q.program from central_poster_private.posters q
      where q.code=p->>'code' and q.deleted_at is null and q.archived_at is null
      union all
      select 'spacetech' from poster_private.posters q
      where q.code=p->>'code' and q.deleted_at is null and q.archived_at is null
    ) x;
    if candidate_count<>1 or (p ? 'program' and course is distinct from p->>'program') then
      perform central_poster_private.charge_code_failure('research-resume');
      return jsonb_build_object('error','code');
    end if;
    loaded := central_poster_private.research_poster(course,'resume',p);
    if loaded ? 'error' then return loaded; end if;
    perform central_poster_private.link_research_identity(course,loaded,p->>'session');
    return jsonb_build_object('program',course,'id',loaded->>'id','linked',exists (
      select 1 from central_poster_private.research_groups r
      where r.poster_id=(loaded->>'id')::uuid and r.program=course));
  end if;

  if p_action='approvals' then
    if auth.uid() is null or not activity_workflow.idea_caller_allowed()
      then return jsonb_build_object('error','denied'); end if;
    return coalesce((select jsonb_object_agg(r.idea_id,jsonb_build_object(
      'groupNo',r.group_no,'groupName',r.group_name,'posterId',r.poster_id,'portzotCard',r.program='portzot-derech' and r.portzot_card is not null))
      from central_poster_private.research_groups r
      join public.activity_ideas i on i.id=r.idea_id
      where public.activity_idea_assigned(i.activity_id)), '{}'::jsonb);
  end if;

  if course is null or course not in ('spacetech','premium','portzot-derech','rokhim-olam',
    'biomimicry-elementary','biomimicry-middle','artificial-intelligence','applied-ai')
    then return jsonb_build_object('error','invalid'); end if;

  if p_action in ('create','list','adopt') then
    if auth.uid() is null then return jsonb_build_object('error','denied'); end if;
    loaded := central_poster_private.research_poster(course,'manage','{}');
    if not exists (select 1 from jsonb_array_elements(coalesce(loaded->'activities','[]')) a
      where a->>'id'=p->>'activityId') then return jsonb_build_object('error','denied'); end if;
    select a.* into activity from public.activities a where a.row_id=p->>'activityId';
    if not found then return jsonb_build_object('error','denied'); end if;
    if p_action='list' then
      return jsonb_build_object(
        'groups',coalesce((select jsonb_object_agg(r.poster_id,jsonb_build_object(
          'number',r.group_no,'name',r.group_name,'members',r.members,
          'cardStatus',central_poster_private.portzot_card_status(r.portzot_card),'hasProposal',exists (select 1 from jsonb_each_text(r.proposal) f where btrim(f.value)<>''),
          'status',i.status)) from central_poster_private.research_groups r
          left join public.activity_ideas i on i.id=r.idea_id
          where r.activity_row_id=activity.row_id and r.program=course),'{}'::jsonb),
        'manual',coalesce((select jsonb_agg(jsonb_build_object(
          'id',i.id,'number',i.group_no,'name',i.payload->>'name') order by i.group_no)
          from public.activity_ideas i where i.activity_id=activity.id
          and public.activity_idea_assigned(activity.id)
          and not exists (select 1 from central_poster_private.research_groups r where r.idea_id=i.id)),'[]'::jsonb));
    end if;
    if loaded->>'code' is null then return jsonb_build_object('error','denied'); end if;

    perform pg_advisory_xact_lock(hashtextextended(activity.row_id,65031));
    perform 1 from public.activity_idea_settings s where s.activity_id=activity.id for update;
    select greatest(
      coalesce((select max(r.group_no) from central_poster_private.research_groups r where r.activity_row_id=activity.row_id),0),
      coalesce((select max(i.group_no) from public.activity_ideas i where i.activity_id=activity.id),0)
    ) + 1 into next_no;

    if p_action='create' then
      if coalesce(p->>'count','') !~ '^([1-9]|1[0-9]|20)$'
        or coalesce(p->>'requestId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then return jsonb_build_object('error','invalid'); end if;
      batch_size := (p->>'count')::integer;
      insert into central_poster_private.research_batches
        values ((p->>'requestId')::uuid,auth.uid(),course,activity.row_id,batch_size)
        on conflict do nothing;
      if not found then
        select b.* into batch from central_poster_private.research_batches b where b.id=(p->>'requestId')::uuid;
        if (batch.actor_id,batch.program,batch.activity_row_id,batch.size)
          is distinct from (auth.uid(),course,activity.row_id,batch_size)
          then return jsonb_build_object('error','denied'); end if;
        return jsonb_build_object('created',batch_size);
      end if;
      for slot in 0..batch_size-1 loop
        loaded := central_poster_private.research_poster(course,'staff_create',jsonb_build_object(
          'activityId',activity.row_id,'requestId',gen_random_uuid(),
          'ticket',replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
          'session',replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),'participants','[]'::jsonb));
        if loaded->>'id' is null then raise exception 'research_group_create_failed'; end if;
        group_id := (loaded->>'id')::uuid;
        insert into central_poster_private.research_groups(poster_id,program,activity_row_id,group_no,batch_id)
          values (group_id,course,activity.row_id,next_no+slot,(p->>'requestId')::uuid);
        perform central_poster_private.sync_research_idea(group_id,activity.id);
      end loop;
      return jsonb_build_object('created',batch_size);
    end if;

    if coalesce(p->>'id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      then return jsonb_build_object('error','invalid'); end if;
    loaded := central_poster_private.research_poster(course,'load',jsonb_build_object('id',p->>'id'));
    if loaded->>'activityId' is distinct from activity.row_id or loaded->>'archived'='true'
       or loaded->>'deleted'='true' or loaded->>'sandbox'='true'
      then return jsonb_build_object('error','denied'); end if;
    if p ? 'ideaId' then
      if not public.activity_idea_assigned(activity.id)
        or coalesce(p->>'ideaId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then return jsonb_build_object('error','denied'); end if;
      select i.* into manual_idea from public.activity_ideas i where i.id=(p->>'ideaId')::uuid
        and i.activity_id=activity.id and not exists (
          select 1 from central_poster_private.research_groups r where r.idea_id=i.id);
      if not found then return jsonb_build_object('error','denied'); end if;
      if exists (select 1 from central_poster_private.research_groups r
        where r.activity_row_id=activity.row_id and r.group_no=manual_idea.group_no)
        then return jsonb_build_object('error','conflict'); end if;
    elsif exists (select 1 from public.activity_ideas i where i.activity_id=activity.id and not exists
      (select 1 from central_poster_private.research_groups r where r.idea_id=i.id))
      then return jsonb_build_object('error','link_required'); end if;
    if jsonb_typeof(loaded#>'{state,participants}')='array' then
      roster := loaded#>'{state,participants}';
    else
      select coalesce(jsonb_agg(btrim(u.name) order by u.pos),'[]') into roster
      from regexp_split_to_table(coalesce(nullif(loaded#>>'{state,values,poster-students}',''),
        manual_idea.payload->>'members',''), '[,،;
]+') with ordinality u(name,pos)
      where btrim(u.name)<>'';
    end if;
    insert into central_poster_private.research_groups(poster_id,program,activity_row_id,group_no,members,idea_id,proposal)
      values ((p->>'id')::uuid,course,activity.row_id,coalesce(manual_idea.group_no,next_no),
        roster,manual_idea.id,coalesce(manual_idea.payload-'members','{}'))
      on conflict (poster_id) do nothing;
    return jsonb_build_object('linked',true);
  end if;

  if p_action not in ('load','save','portzot_card_load','portzot_card_save','portzot_poster_load','portzot_poster_save') or coalesce(p->>'id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    then return jsonb_build_object('error','invalid'); end if;
  if p_action like 'portzot\_%' and course<>'portzot-derech'
    then return jsonb_build_object('error','denied'); end if;
  group_id := (p->>'id')::uuid;
  loaded := central_poster_private.research_poster(course,'load',jsonb_build_object('id',group_id,'session',p->>'session'));
  if loaded->>'id' is distinct from group_id::text or loaded->>'archived'='true' or loaded->>'deleted'='true'
    then return jsonb_build_object('error','denied'); end if;
  select r.* into g from central_poster_private.research_groups r
    where r.poster_id=group_id and r.program=course and r.activity_row_id=loaded->>'activityId';
  if not found and p_action='load' and coalesce(p->>'session','') ~ '^[0-9a-f]{64}$' then
    perform central_poster_private.link_research_identity(course,loaded,p->>'session');
    select r.* into g from central_poster_private.research_groups r
      where r.poster_id=group_id and r.program=course and r.activity_row_id=loaded->>'activityId';
  end if;
  if g.poster_id is null then return jsonb_build_object('linked',false); end if;
  select a.* into strict activity from public.activities a where a.row_id=g.activity_row_id;
  if p_action in ('portzot_card_save','portzot_poster_save','portzot_poster_load') and not exists (
    select 1 from central_poster_private.sessions session
    where session.poster_id=group_id and session.expires_at>now()
      and session.token_hash=central_poster_private.token_hash(p->>'session')
  ) then return jsonb_build_object('error','denied'); end if;

  if p_action='portzot_poster_save' then
    if jsonb_typeof(p->'project') is distinct from 'object'
      or coalesce(p->>'version','') !~ '^[0-9]{1,15}$'
      or p#>>'{project,productType}' not in ('physical','app','website','digital')
      or p#>>'{project,productType}' is null
      or jsonb_typeof(p#>'{project,splitFlowState,research}') is distinct from 'object'
      then return jsonb_build_object('error','invalid'); end if;
    update central_poster_private.research_groups r set
      portzot_poster=(p->'project')-'submissionId'-'pitch_group_id'-'pitch_group_code',
      portzot_poster_version=r.portzot_poster_version+1
      where r.poster_id=group_id and r.portzot_poster_version=(p->>'version')::bigint
      returning r.portzot_poster_version into saved_poster_version;
    if not found then return jsonb_build_object('error','conflict'); end if;
    return jsonb_build_object('version',saved_poster_version);
  end if;

  if p_action='portzot_poster_load' then
    return jsonb_build_object('linked',true,'project',g.portzot_poster,'version',g.portzot_poster_version,
      'proposal',g.proposal,'problem',g.portzot_card->>'problem','cardProduct',g.portzot_card->>'product_type',
      'members',g.members,'school',activity.school,'className',coalesce(nullif(activity.class_group,''),activity.grade));
  end if;

  if p_action='portzot_card_save' then
    card := p->'card';
    if jsonb_typeof(card) is distinct from 'object'
      or coalesce(p->>'version','') !~ '^[0-9]{1,15}$'
      or coalesce(p->>'step','') !~ '^[0-5]$'
      or not central_poster_private.portzot_card_valid(card)
      then return jsonb_build_object('error','invalid'); end if;
    stage := (p->>'step')::smallint;
    product := case card->>'product_type' when 'physical' then 'מוצר פיזי חכם'
      when 'digital' then 'מוצר דיגיטלי' when 'hybrid' then 'מוצר משולב' else '' end;
    select string_agg(t.label,', ' order by t.ord) into technologies from (values
      ('tech_sensor','חיישנים',1),('tech_camera','מצלמה או זיהוי תמונה',2),('tech_gps','מיקום ו־GPS',3),
      ('tech_app','אפליקציה או אתר',4),('tech_connect','אינטרנט או תקשורת אלחוטית',5),
      ('tech_ai','בינה מלאכותית (AI)',6),('tech_components','רכיבים אלקטרוניים או מנגנון פיזי',7)
    ) t(key,label,ord) where card->t.key='true'::jsonb;
    changes := jsonb_build_object('name',coalesce(card->>'product_name',''),'product_type',product,
      'audience',coalesce(card->>'audience',''),'solution',coalesce(card->>'solution',''),
      'technology',concat_ws(', ',technologies,nullif(btrim(card->>'tech_other'),'')),
      'topic_fit',coalesce(card->>'topic_fit',''));
    perform 1 from public.activity_idea_settings s where s.activity_id=activity.id for update;
    update central_poster_private.research_groups r set
      portzot_card=card,portzot_step=stage,proposal=r.proposal||changes,version=r.version+1
      where r.poster_id=group_id and r.version=(p->>'version')::bigint returning * into g;
    if not found then return jsonb_build_object('error','conflict'); end if;
    perform central_poster_private.sync_research_idea(group_id,activity.id);
    select r.* into strict g from central_poster_private.research_groups r where r.poster_id=group_id;
  end if;

  if p_action='save' then
    if coalesce(p->>'session','') !~ '^[0-9a-f]{64}$'
      or coalesce(p->>'version','') !~ '^[0-9]{1,15}$'
      or jsonb_typeof(p->'members') is distinct from 'array'
      or jsonb_typeof(p->'proposal') is distinct from 'object'
      then return jsonb_build_object('error','invalid'); end if;
    if not (
      case when course='spacetech' then exists (select 1 from poster_private.sessions s
        where s.poster_id=group_id and s.token_hash=poster_private.token_hash(p->>'session') and s.expires_at>now())
      else exists (select 1 from central_poster_private.sessions s
        where s.poster_id=group_id and s.token_hash=central_poster_private.token_hash(p->>'session') and s.expires_at>now())
      end
    ) then return jsonb_build_object('error','denied'); end if;
    if jsonb_array_length(p->'members') not between 1 and 8
      or exists (select 1 from jsonb_array_elements(p->'members') u
        where jsonb_typeof(u)<>'string' or length(btrim(u#>>'{}')) not between 1 and 80)
      or length(coalesce(p->>'name',''))>80
      then return jsonb_build_object('error','invalid'); end if;
    select jsonb_agg(btrim(m.name) order by m.pos) into normalized
      from jsonb_array_elements_text(p->'members') with ordinality m(name,pos);
    select coalesce(jsonb_object_agg(k,to_jsonb(left(btrim(v#>>'{}'),2000))),'{}') into changes
      from jsonb_each(p->'proposal') a(k,v) where jsonb_typeof(v)='string'
      and k in ('name','product_type','audience','solution','technology','organism','inspiration',
        'safety_fit','ai_application','spinoff','topic_fit');
    perform 1 from public.activity_idea_settings s where s.activity_id=activity.id for update;
    update central_poster_private.research_groups r set members=normalized,
      group_name=btrim(coalesce(p->>'name','')),
      proposal=case when r.program='portzot-derech' and r.portzot_card is not null then r.proposal else changes end, version=r.version+1
      where r.poster_id=group_id and r.version=(p->>'version')::bigint
      returning * into g;
    if not found then return jsonb_build_object('error','conflict'); end if;
    perform central_poster_private.sync_research_idea(group_id,activity.id);
    select r.* into strict g from central_poster_private.research_groups r where r.poster_id=group_id;
  end if;

  select s.* into settings from public.activity_idea_settings s where s.activity_id=activity.id and s.is_required;
  if found then
    select t.fields into fields from public.activity_idea_templates t where t.template_key=settings.template_key;
    topics := public.activity_idea_topics(activity.id);
  end if;
  select i.status, (select d.reason from public.activity_idea_decisions d
    where d.idea_id=i.id and d.version_no=i.version_no and d.released_at is not null
    and d.decision in ('needs_fix','rejected'))
    into idea_status,feedback from public.activity_ideas i where i.id=g.idea_id;
  if p_action in ('portzot_card_load','portzot_card_save') then
    return jsonb_build_object('linked',true,'name',g.group_name,'number',g.group_no,'members',g.members,'version',g.version,
      'card',g.portzot_card,'step',coalesce(g.portzot_step,0),'proposal',g.proposal,
      'topics',coalesce(to_jsonb(topics),'[]'),'ideaStatus',idea_status,'feedback',feedback);
  end if;
  return jsonb_build_object('linked',true,'number',g.group_no,'name',g.group_name,'members',g.members,
    'proposal',g.proposal,'version',g.version,'ideaStatus',idea_status,'feedback',feedback,
    'fields',coalesce(fields,'[]'),'topics',coalesce(to_jsonb(topics),'[]'));
end $$;

revoke all on function public.research_group_workspace(text,jsonb) from public, anon, authenticated;
grant execute on function public.research_group_workspace(text,jsonb) to anon, authenticated;
-- Linked source fields stay in the student workspace. The existing manual
-- endpoint continues to serve activities and ideas without a group link.
alter function public.save_activity_idea(text,uuid,jsonb) rename to save_manual_activity_idea;
alter function public.save_manual_activity_idea(text,uuid,jsonb) set schema activity_workflow;
revoke all on function activity_workflow.save_manual_activity_idea(text,uuid,jsonb) from public, anon, authenticated;
create function public.save_activity_idea(p_activity_row_id text,p_idea_id uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
begin
  if exists (
    select 1 from central_poster_private.research_groups r
    where r.idea_id=p_idea_id and r.activity_row_id=p_activity_row_id
  ) then
    raise exception 'activity_ideas_locked' using errcode='42501';
  end if;
  return activity_workflow.save_manual_activity_idea(p_activity_row_id,p_idea_id,p_payload);
end $$;
revoke all on function public.save_activity_idea(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.save_activity_idea(text,uuid,jsonb) to authenticated;

create function activity_workflow.research_idea_missing(
  idea_id uuid,template_key text,payload jsonb,has_topic boolean
) returns text[] language sql stable set search_path = pg_catalog as $$
  select case when payload->>'product_type' in ('מוצר פיזי חכם','מוצר דיגיטלי','מוצר משולב')
    and exists (select 1 from central_poster_private.research_groups r
      where r.idea_id=research_idea_missing.idea_id and r.program='portzot-derech')
    then array_remove(public.activity_idea_missing(template_key,payload,has_topic),'product_type')
    else public.activity_idea_missing(template_key,payload,has_topic) end
$$;
revoke all on function activity_workflow.research_idea_missing(uuid,text,jsonb,boolean) from public, anon, authenticated;

do $$
declare
  target regprocedure;
  source text;
  old_check text := 'public.activity_idea_missing(s.template_key, i.payload, has_topic)';
begin
  foreach target in array array['public.submit_activity_idea_group(text,uuid)'::regprocedure,
                              'public.submit_activity_ideas(text)'::regprocedure] loop
    source := pg_get_functiondef(target);
    if strpos(source,old_check)=0 then
      raise exception 'Expected template validation missing in %',target;
    end if;
    execute replace(source,old_check,'activity_workflow.research_idea_missing(i.id, s.template_key, i.payload, has_topic)');
  end loop;
end $$;

update central_poster_private.program_rollout set cloud_enabled=true
where program='portzot-derech' and not cloud_enabled and modules->>'poster'='true';
notify pgrst,'reload schema';
commit;
