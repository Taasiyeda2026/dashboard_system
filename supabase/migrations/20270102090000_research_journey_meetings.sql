-- Deployable research-space extension for the existing workspace RPC.
-- Additive tables and helpers only. Does not replace security checks, group
-- identity, historical answers, or program rollout flags.
begin;

create table if not exists central_poster_private.journey_meetings (
  activity text not null,
  meeting smallint not null,
  opened timestamptz not null default now(),
  actor uuid not null,
  primary key (activity, meeting),
  constraint journey_meetings_meeting_check check (
    meeting between 6 and 13
    or (meeting between 5 and 9 and activity like 'space:%')
    or (meeting between 7 and 11 and activity like 'bio:%')
  )
);
create table if not exists central_poster_private.journey_versions (
  poster uuid references central_poster_private.research_groups(poster_id),
  stage smallint check (stage between 7 and 14),
  version bigint not null,
  payload jsonb not null,
  source jsonb not null,
  saved timestamptz not null default now(),
  primary key (poster, stage, version)
);
create table if not exists central_poster_private.journey_assignments (
  activity text not null,
  reviewer uuid primary key references central_poster_private.research_groups(poster_id),
  recipient uuid unique not null references central_poster_private.research_groups(poster_id),
  snapshot jsonb not null,
  delivered jsonb,
  check (reviewer <> recipient)
);
create table if not exists central_poster_private.journey_finals (
  poster uuid references central_poster_private.research_groups(poster_id),
  revision bigint not null,
  request_id uuid not null,
  snapshot jsonb not null,
  checksum text not null,
  pdf bytea not null,
  created_at timestamptz not null default now(),
  primary key (poster, revision),
  unique (poster, request_id)
);
create table if not exists central_poster_private.journey_exceptions (
  poster uuid not null references central_poster_private.research_groups(poster_id),
  revision bigint not null,
  draft_version bigint not null,
  reason text not null,
  actor uuid not null,
  created_at timestamptz not null default now(),
  primary key (poster, revision, draft_version),
  check (btrim(reason) <> '' and length(reason) <= 500)
);

alter table central_poster_private.journey_meetings enable row level security;
alter table central_poster_private.journey_versions enable row level security;
alter table central_poster_private.journey_assignments enable row level security;
alter table central_poster_private.journey_finals enable row level security;
alter table central_poster_private.journey_exceptions enable row level security;
revoke all on central_poster_private.journey_meetings, central_poster_private.journey_versions,
  central_poster_private.journey_assignments, central_poster_private.journey_finals,
  central_poster_private.journey_exceptions from public, anon, authenticated;

create or replace function central_poster_private.journey_feedback_present(value jsonb)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select value is not null and value <> 'null'::jsonb
$$;

create or replace function central_poster_private.journey_state(pid uuid)
returns jsonb language plpgsql stable set search_path = pg_catalog, central_poster_private as $$
declare
  f journey_finals; g research_groups; m int; d jsonb; r jsonb; v jsonb;
  a journey_assignments; incoming jsonb; go_ok boolean; research_ok boolean;
  visual_ok boolean; base jsonb; result jsonb; complete_count int; excepted boolean;
begin
  select * into strict g from research_groups where poster_id = pid and program = 'portzot-derech';
  select max(meeting) into m from journey_meetings where activity = g.activity_row_id;
  if m is null then return null; end if;
  select coalesce(jsonb_object_agg(stage, jsonb_build_object('data', payload, 'version', version, 'source', source)), '{}')
    into d from (select distinct on (stage) * from journey_versions where poster = pid order by stage, version desc) j;
  base := coalesce(g.portzot_card, '{}');
  go_ok := coalesce(portzot_card_status(base) = 'completed' and base->>'team_decision' = 'go'
    and base->>'decision_change' in ('keep', 'refine') and btrim(base->>'decision_reason') <> ''
    and (base->>'decision_change' = 'keep' or btrim(base->>'decision_change_note') <> '')
    and d#>'{7,data}' = base, false);
  r := d#>'{8,data}'; v := d#>'{9,data}';
  select count(*) into complete_count from generate_series(1, 3) i where r->>('status' || i) = 'done';
  research_ok := coalesce(go_ok and d#>'{8,source,card}' = base and r->>'approved' = 'yes'
    and btrim(r->>'question') <> '' and btrim(r->>'findings') <> '' and complete_count > 0 and not exists (
      select from generate_series(1, 3) i where not coalesce(case r->>('status' || i)
        when 'done' then btrim(r->>('action' || i)) <> '' and btrim(r->>('source' || i)) <> ''
        when 'missing' then btrim(r->>('reason' || i)) <> ''
        when 'not_done' then btrim(r->>('reason' || i)) <> '' else false end, false)), false);
  visual_ok := coalesce(research_ok and d#>'{9,source,card}' = base and d#>'{9,source,research}' = r
    and v->>'plan' = 'yes' and v->>'quality' = 'yes' and btrim(v->>'style') <> ''
    and case base->>'product_type' when 'digital' then v->>'route' in ('app', 'website')
      else v->>'route' = base->>'product_type' end
    and (v->>'route' <> 'website' or btrim(v->>'flow') <> '')
    and (v->>'route' <> 'hybrid' or v->>'interface' in ('app', 'website'))
    and not exists (select from generate_series(1, case when v->>'route' = 'physical' then 2 else 3 end) i
      where not coalesce(length(v->>('image' || i)) = 64 and btrim(v->>('prompt' || i)) <> '', false)), false);
  select * into a from journey_assignments where reviewer = pid;
  select delivered into incoming from journey_assignments where recipient = pid;
  select * into f from journey_finals where poster = pid order by revision desc limit 1;
  select exists (
    select 1 from journey_exceptions e
    where e.poster = pid and e.revision = g.version
      and e.draft_version = coalesce((d#>>'{13,version}')::bigint, -1)
  ) into excepted;
  result := jsonb_build_object(
    'final', case when f.poster is not null then jsonb_build_object(
      'revision', f.revision, 'fields', f.snapshot->'fields', 'locale', f.snapshot->'locale', 'checksum', f.checksum) end,
    'currentFinal', f.poster is not null
      and f.snapshot->'card' is not distinct from base
      and f.snapshot->'members' is not distinct from g.members
      and f.snapshot->'sources' is not distinct from (d - '14')
      and f.snapshot->'feedback' is not distinct from incoming
      and f.snapshot->>'draftVersion' is not distinct from d#>>'{13,version}',
    'meeting', m, 'drafts', d, 'go', go_ok, 'research', research_ok,
    'partial', research_ok and complete_count < 3, 'visual', visual_ok, 'snapshot', a.snapshot,
    'sent', a.delivered is not null, 'received', incoming, 'exception', excepted,
    'available', jsonb_build_array(m >= 8 and go_ok, m >= 8 and research_ok, m >= 9 and a.snapshot is not null,
      m >= 9 and journey_feedback_present(incoming), m >= 10 and go_ok, m >= 11 and go_ok, m >= 12));
  return result;
end $$;

create or replace function central_poster_private.journey_export(pid uuid, p jsonb)
returns jsonb language plpgsql set search_path = pg_catalog, central_poster_private as $$
declare
  g research_groups; j jsonb; f journey_finals; bytes bytea; fields jsonb := p->'fields';
  visual jsonb; brand jsonb; limits int[]; token uuid; src jsonb; route text; research jsonb;
  improvement jsonb; excepted boolean;
begin
  select * into strict g from research_groups where poster_id = pid and program = 'portzot-derech' for update;
  j := journey_state(pid);
  if j is null then return '{"error":"locked"}'; end if;
  select * into f from journey_finals where poster = pid order by revision desc limit 1;
  if p->>'mode' = 'read' then
    if f.poster is null or j->>'currentFinal' is distinct from 'true' then return '{"error":"stale"}'; end if;
    return jsonb_build_object('pdf', encode(f.pdf, 'base64'), 'checksum', f.checksum);
  end if;
  if coalesce(p->>'requestId', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return '{"error":"invalid"}'; end if;
  token := (p->>'requestId')::uuid;
  if f.request_id = token and f.checksum = p->>'checksum' then
    return jsonb_build_object('checksum', f.checksum, 'revision', f.revision);
  end if;
  if f.poster is not null then return '{"error":"locked"}'; end if;
  if g.version::text is distinct from p->>'version'
     or j#>>'{drafts,13,version}' is distinct from p->>'draftVersion'
    then return '{"error":"conflict"}'; end if;
  visual := j#>'{drafts,9,data}'; brand := j#>'{drafts,13,data}';
  route := visual->>'route'; research := j#>'{drafts,8,data}'; improvement := j#>'{drafts,11,data}';
  excepted := coalesce((j->>'exception') = 'true', false);
  if not coalesce((j->>'meeting')::int >= 11
    and (j->>'visual' = 'true' or excepted)
    and route in ('physical', 'website', 'app', 'hybrid')
    and brand->>'logo' <> '' and brand->>'slogan' <> ''
    and journey_feedback_present(j->'received')
    and p->>'opened' = 'yes' and p->>'locale' in ('he', 'ar'), false)
    then return '{"error":"incomplete"}'; end if;
  if jsonb_typeof(fields) is distinct from 'array' then return '{"error":"invalid"}'; end if;
  -- Hybrid keeps the existing 23 source fields. No approved character limits
  -- or poster template are introduced for that route.
  if route <> 'hybrid' then
    limits := case when route = 'app'
      then array[25,80,30,50,70,120,75,90,45,45,45,120,45,45,45,120,45,45,45,90,90,90,60]
      else array[20,80,30,50,75,130,75,90,42,42,42,110,42,42,42,130,42,42,42,110,110,110,60] end;
  end if;
  if jsonb_array_length(fields) <> 23 or exists (
      select from jsonb_array_elements(fields) with ordinality a(v, i)
      where jsonb_typeof(v) <> 'string' or btrim(v#>>'{}') = ''
        or (route <> 'hybrid' and length(v#>>'{}') > limits[i])
        or (route = 'hybrid' and length(v#>>'{}') > 5000))
    or fields->>0 is distinct from g.portzot_card->>'product_name'
    or fields->>22 is distinct from brand->>'slogan'
    or fields->>4 = fields->>15
    then return '{"error":"incomplete"}'; end if;
  if not excepted and (
      j->>'research' is distinct from 'true'
      or not exists (select from generate_series(1, 2) i
        where improvement->>('state' || i) = 'done' and btrim(improvement->>('change' || i)) <> '')
    ) then return '{"error":"incomplete"}'; end if;
  if coalesce(length(p->>'pdf'), 0) not between 1024 and 16000000 then return '{"error":"pdf"}'; end if;
  begin bytes := decode(p->>'pdf', 'base64'); exception when data_exception then return '{"error":"pdf"}'; end;
  if substring(bytes from 1 for 5) <> convert_to('%PDF-', 'UTF8')
    or position(convert_to('%%EOF', 'UTF8') in substring(bytes from length(bytes) - 32)) = 0
    or position(convert_to('/Type /Page', 'UTF8') in bytes) = 0
    or position(convert_to('startxref', 'UTF8') in bytes) = 0
    or encode(sha256(bytes), 'hex') is distinct from p->>'checksum' then return '{"error":"pdf"}'; end if;
  src := jsonb_build_object('fields', fields, 'locale', p->>'locale', 'members', g.members, 'card', g.portzot_card,
    'draftVersion', p->>'draftVersion', 'sources', (j->'drafts') - '14', 'route', route, 'feedback', j->'received',
    'research', research, 'exception', excepted);
  insert into journey_finals(poster, revision, request_id, snapshot, checksum, pdf)
    values (pid, g.version, token, src, p->>'checksum', bytes);
  update research_groups set version = version + 1 where poster_id = pid;
  return jsonb_build_object('checksum', p->>'checksum', 'revision', g.version);
end $$;

create or replace function central_poster_private.journey_manage(action text, p jsonb)
returns jsonb language plpgsql set search_path = pg_catalog, central_poster_private as $$
declare aid text := p->>'activityId'; authz jsonb; m int; t timestamptz; n int; g research_groups;
begin
  if auth.uid() is null or p->>'program' is distinct from 'portzot-derech' then return '{"error":"denied"}'; end if;
  authz := public.research_group_workspace('list', p);
  if authz is null or authz ? 'error' or not exists (
    select from research_groups where activity_row_id = aid and program = 'portzot-derech'
  ) then return '{"error":"denied"}'; end if;
  if action = 'journey_result' then
    return coalesce((select jsonb_build_object('pdf', encode(f.pdf, 'base64'), 'checksum', f.checksum,
      'pitch', case when j#>>'{drafts,14,source,finalized}' = 'true' then j#>'{drafts,14,data}' end,
      'members', g.members, 'name', f.snapshot#>>'{fields,0}')
      from research_groups g join journey_finals f on f.poster = g.poster_id
      cross join lateral journey_state(g.poster_id) j
      where g.activity_row_id = aid and g.program = 'portzot-derech' and g.group_no::text = p->>'number'
        and j->>'currentFinal' = 'true' and j#>>'{final,revision}' = f.revision::text), '{"error":"denied"}'::jsonb);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(aid, 0));
  if action = 'journey_open' then
    if coalesce(p->>'meeting', '') !~ '^([6-9]|1[0-3])$' then return '{"error":"invalid"}'; end if;
    insert into journey_meetings(activity, meeting, actor) values (aid, (p->>'meeting')::int, auth.uid())
      on conflict do nothing;
  end if;
  if action = 'journey_except' then
    if coalesce(p->>'number', '') !~ '^[0-9]{1,3}$' or btrim(coalesce(p->>'reason', '')) = ''
      or length(p->>'reason') > 500 then return '{"error":"invalid"}'; end if;
    select * into g from research_groups
      where activity_row_id = aid and program = 'portzot-derech' and group_no = (p->>'number')::int;
    if g.poster_id is null then return '{"error":"denied"}'; end if;
    insert into journey_exceptions(poster, revision, draft_version, reason, actor)
    values (
      g.poster_id, g.version,
      coalesce((journey_state(g.poster_id)#>>'{drafts,13,version}')::bigint, 0),
      btrim(p->>'reason'), auth.uid()
    ) on conflict do nothing;
  end if;
  select meeting, opened into m, t from journey_meetings where activity = aid order by meeting desc limit 1;
  if action = 'journey_assign' and not exists (select from journey_assignments where activity = aid) then
    if coalesce(m, 0) < 9 then return '{"error":"locked"}'; end if;
    with eligible as materialized (
      select poster_id, group_no, portzot_card c, journey_state(poster_id) j from research_groups
      where program = 'portzot-derech' and activity_row_id = aid and journey_state(poster_id)->>'visual' = 'true'
      order by group_no, poster_id for update
    ), ring as (
      select *, coalesce(lead(poster_id) over w, first_value(poster_id) over w) recipient
      from eligible window w as (order by group_no, poster_id)
    )
    insert into journey_assignments(activity, reviewer, recipient, snapshot)
    select aid, r.poster_id, e.poster_id, jsonb_build_object(
      'card', (select jsonb_object_agg(key, value) from jsonb_each(e.c)
        where key in ('product_name','problem','audience','solution','essential_1','essential_2','essential_3','flow_1','flow_2','flow_3','flow_4','flow_5','flow_6','input_data','processing','output_data')),
      'images', (select jsonb_agg(e.j->'drafts'->'9'->'data'->('image' || i) order by i)
        from generate_series(1, case when e.j#>>'{drafts,9,data,route}' = 'physical' then 2 else 3 end) i),
      'research', jsonb_build_object('question', e.j#>'{drafts,8,data,question}', 'findings', e.j#>'{drafts,8,data,findings}'),
      'version', e.j#>'{drafts,9,version}')
    from ring r join eligible e on e.poster_id = r.recipient where r.poster_id <> r.recipient;
    get diagnostics n = row_count;
    if n < 2 then return '{"error":"insufficient"}'; end if;
  end if;
  return jsonb_build_object('meeting', m, 'opened', t, 'groups', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'number', group_no, 'posterReady', j->'currentFinal',
      'pitchReady', j->>'currentFinal' = 'true' and j#>>'{drafts,14,source,finalized}' = 'true',
      'go', j->'go', 'research', j->'research', 'partial', j->'partial', 'visual', j->'visual',
      'assigned', j->'snapshot' is not null and j->'snapshot' <> 'null'::jsonb, 'sent', j->'sent',
      'exception', j->'exception'
    ) order by group_no), '[]')
    from (select group_no, journey_state(poster_id) j from research_groups
      where activity_row_id = aid and program = 'portzot-derech') q));
end $$;

create or replace function central_poster_private.journey_save(pid uuid, p jsonb)
returns jsonb language plpgsql set search_path = pg_catalog, central_poster_private as $$
declare
  g research_groups; j jsonb; step int; body jsonb := p->'data'; src jsonb; ref text; valid boolean; pattern text; units jsonb;
begin
  select * into strict g from research_groups where poster_id = pid and program = 'portzot-derech' for update;
  j := journey_state(pid);
  if j is null or coalesce(p->>'step', '') !~ '^([7-9]|1[0-4])$' then return '{"error":"locked"}'; end if;
  step := (p->>'step')::int;
  if step = 13 and j->'final' is not null and j->'final' <> 'null'::jsonb then return '{"error":"locked"}'; end if;
  if (step = 7 and (j->>'meeting')::int < 7) or (step > 7 and j->'available'->(step - 8) is distinct from 'true'::jsonb)
    then return '{"error":"locked"}'; end if;
  if step = 10 and j->>'sent' = 'true' and p->>'send' = 'yes' and body = j#>'{drafts,10,data}' then
    return jsonb_build_object('version', g.version, 'journey', j); end if;
  if step = 10 and j->>'sent' = 'true' then return '{"error":"locked"}'; end if;
  if step = 14 and j#>>'{drafts,14,source,finalized}' = 'true' and p->>'send' = 'yes' and body = j#>'{drafts,14,data}' then
    return jsonb_build_object('version', g.version, 'journey', j); end if;
  if g.version::text is distinct from p->>'version' then return '{"error":"conflict"}'; end if;
  pattern := case step
    when 7 then '^confirm$'
    when 8 then '^(question|approved|findings|(status|action|source|date|reason)[1-3])$'
    when 9 then '^(route|style|colors|flow|plan|quality|interface|visual[1-9]|(image|prompt|gap)[1-3])$'
    when 10 then '^(rating[1-6]|strength|gap|suggestion)$'
    when 11 then '^(decision|reason|task|owner|due|target|change|effect|state)[12]$'
    when 12 then '^(model|period|evidence|conclusion|source|vary|alternative|fixed|unit|produced|sold|price|users|paying|rate|months|service|funding)$'
    when 13 then '^(primary|secondary|logo|slogan|poster([1-9]|1[0-9]|2[0-3]))$'
    when 14 then '^((seen|practiced)[1-6]|groupPracticeConfirmed|part[1-5]|posterRef|locale|segments|requestId)$' end;
  if step = 14 and jsonb_typeof(body) = 'object' then
    if j#>>'{drafts,14,source,finalized}' = 'true' then
      if p->>'send' = 'yes' and body = j#>'{drafts,14,data}' then return jsonb_build_object('version', g.version, 'journey', j); end if;
      return '{"error":"locked"}';
    end if;
    if exists (select from jsonb_each_text(body) where key ~ '^(seen|practiced|groupPracticeConfirmed)' and value not in ('yes', 'no'))
      then return '{"error":"invalid"}'; end if;
    if body ? 'segments' or p->>'send' = 'yes' then
      if j->>'currentFinal' is distinct from 'true' or body->>'posterRef' is distinct from j#>>'{final,revision}'
        or body->>'locale' is distinct from j#>>'{final,locale}' then return '{"error":"stale"}'; end if;
      begin units := (body->>'segments')::jsonb; exception when data_exception then return '{"error":"invalid"}'; end;
      if jsonb_typeof(units) is distinct from 'array' then return '{"error":"invalid"}'; end if;
      if jsonb_array_length(units) not between 5 and 16 or exists (
        select from jsonb_array_elements(units) u where jsonb_typeof(u) <> 'object'
          or coalesce(u->>'section', '') !~ '^[1-5]$' or jsonb_typeof(u->'section') is distinct from 'number'
          or jsonb_typeof(u->'seconds') is distinct from 'number' or jsonb_typeof(u->'speaker') is distinct from 'string'
          or jsonb_typeof(u->'keywords') is distinct from 'string' or jsonb_typeof(u->'transition') is distinct from 'string'
          or length(u->>'keywords') > 130 or length(u->>'transition') > 130
      ) then return '{"error":"invalid"}'; end if;
      if p->>'send' = 'yes' then
        if body->>'groupPracticeConfirmed' is distinct from 'yes' or coalesce(body->>'requestId', '') !~ '^[0-9a-f-]{36}$'
          or exists (select from generate_series(1, 6) i where body->>('seen' || i) is distinct from 'yes')
          or not exists (select from generate_series(1, 6) i where body->>('practiced' || i) = 'yes')
          or exists (select from generate_series(1, 5) i where btrim(coalesce(body->>('part' || i), '')) = ''
            or not exists (select from jsonb_array_elements(units) u where u->>'section' = i::text))
          or exists (select from jsonb_array_elements(units) u where u->>'seconds' !~ '^[1-9][0-9]{0,2}$'
            or u->>'speaker' !~ '^[1-8]$' or btrim(u->>'transition') = ''
            or btrim(u->>'keywords') !~ '^\S+(\s+\S+){1,3}$')
          then return '{"error":"incomplete"}'; end if;
        if (select sum((u->>'seconds')::int) from jsonb_array_elements(units) u) <> 180
          or exists (select from jsonb_array_elements(units) u where (u->>'speaker')::int > jsonb_array_length(g.members))
          or exists (select from generate_series(1, jsonb_array_length(g.members)) i where not exists (
            select from jsonb_array_elements(units) u where u->>'speaker' = i::text))
          or exists (select from jsonb_array_elements(units) with ordinality x(u, i)
            where i > 1 and u->>'section' < units->(i::int - 2)->>'section')
          then return '{"error":"incomplete"}'; end if;
      end if;
    elsif exists (select from jsonb_object_keys(body) k where k ~ '^(part|locale|requestId|posterRef)') then
      return '{"error":"locked"}';
    end if;
  end if;
  if jsonb_typeof(body) is distinct from 'object' or octet_length(body::text) > 115000 then return '{"error":"invalid"}'; end if;
  if exists (select from jsonb_each(body) f where f.key !~ pattern or jsonb_typeof(f.value) <> 'string' or length(f.value#>>'{}') > 5000)
    then return '{"error":"invalid"}'; end if;
  if step = 7 then
    body := g.portzot_card;
    if not coalesce(body->>'team_decision' in ('go', 'no_go') and btrim(body->>'decision_reason') <> ''
      and (body->>'decision_change' = 'keep' or (body->>'decision_change' = 'refine' and btrim(body->>'decision_change_note') <> ''))
      and (body->>'team_decision' = 'no_go' or portzot_card_status(body) = 'completed'), false)
      then return '{"error":"incomplete"}'; end if;
  end if;
  if step in (9, 13) then
    for ref in select value from jsonb_each_text(body) where key ~ '^(image[1-3]|logo)$' and value <> '' loop
      if ref !~ '^[a-f0-9]{64}$' or to_regclass('storage.objects') is null then return '{"error":"asset"}'; end if;
      execute 'select exists(select from storage.objects where bucket_id=$1 and name=$2)' into valid
        using 'central-posters', pid::text || '/' || ref;
      if not valid then return '{"error":"asset"}'; end if;
    end loop;
  end if;
  if step = 10 and p->>'send' = 'yes' then
    if exists (select from generate_series(1, 6) i
        where coalesce(body->>('rating' || i), '') not in ('strength', 'improve_or_clarify', 'insufficient_information'))
      or exists (select from unnest(array['strength', 'gap', 'suggestion']) k where btrim(coalesce(body->>k, '')) = '')
      then return '{"error":"incomplete"}'; end if;
    update journey_assignments set delivered = body where reviewer = pid and delivered is null;
    if not found then return '{"error":"locked"}'; end if;
  end if;
  src := jsonb_build_object('card', g.portzot_card, 'revision', g.version);
  if step in (9, 13) then src := src || jsonb_build_object('research', j#>'{drafts,8,data}'); end if;
  if step in (11, 13) then src := src || jsonb_build_object('feedback', j->'received'); end if;
  if step = 14 and body ? 'segments' then
    src := src || jsonb_build_object('finalized', coalesce(p->>'send' = 'yes', false), 'members', g.members, 'poster', j#>>'{final,revision}');
  end if;
  insert into journey_versions values (pid, step, g.version + 1, body, src, now());
  update research_groups set version = version + 1 where poster_id = pid;
  return jsonb_build_object('version', g.version + 1, 'journey', journey_state(pid));
end $$;

create or replace function central_poster_private.space_meeting(aid text)
returns int language sql stable set search_path = pg_catalog, central_poster_private as $$
  select max(meeting)::int from journey_meetings where activity = 'space:' || aid
$$;

create or replace function central_poster_private.space_manage(op text, p jsonb)
returns jsonb language plpgsql set search_path = pg_catalog, central_poster_private as $$
declare aid text := p->>'activityId'; allowed jsonb; target int; current_meeting int; opened_at timestamptz;
begin
  if auth.uid() is null or p->>'program' is distinct from 'spacetech' then return '{"error":"denied"}'; end if;
  allowed := public.research_group_workspace('list', p);
  if allowed is null or allowed ? 'error' or not exists (
    select from research_groups where program = 'spacetech' and activity_row_id = aid
  ) then return '{"error":"denied"}'; end if;
  perform pg_advisory_xact_lock(hashtextextended('space:' || aid, 0));
  current_meeting := space_meeting(aid);
  if op = 'space_open' then
    if coalesce(p->>'meeting', '') !~ '^[5-9]$' then return '{"error":"invalid"}'; end if;
    target := (p->>'meeting')::int;
    if current_meeting is null and target < 9 and exists (
      select from poster_private.posters where activity_id = aid and (
        (state->'modules') ?| array['pitch', 'presentation'] or
        (target < 8 and ((state->'modules') ? 'prompt' or coalesce(state->'media', '{}') <> '{}' or
          exists (select from jsonb_each_text(coalesce(state->'values', '{}')) v
            where key not in ('poster-project', 'poster-students', 'poster-class', 'poster-school') and coalesce(value, '') <> ''))) or
        (target < 7 and exists (select from jsonb_object_keys(coalesce(state->'research', '{}')) k
          where k ~ '^q(1[6-9]|[2-9][0-9])-' or (target < 6 and k ~ '^q1[2-5]-') or
            (k ~ '^q' and state#>>'{research,__worksheet}' is distinct from '2')))
      )
    ) then return '{"error":"history"}'; end if;
    insert into journey_meetings(activity, meeting, actor) values ('space:' || aid, target, auth.uid()) on conflict do nothing;
    current_meeting := greatest(current_meeting, target);
  end if;
  select opened into opened_at from journey_meetings where activity = 'space:' || aid order by meeting desc limit 1;
  return jsonb_build_object('course', 'spacetech', 'meeting', current_meeting, 'opened', opened_at, 'groups',
    (select jsonb_agg(jsonb_build_object('number', group_no) order by group_no)
     from research_groups where program = 'spacetech' and activity_row_id = aid));
end $$;

create or replace function central_poster_private.space_station_guard()
returns trigger language plpgsql security definer set search_path = pg_catalog, central_poster_private as $$
declare m int; k text; q int; before_sheet jsonb; after_sheet jsonb;
begin
  if new.state is not distinct from old.state or not exists (
    select from research_groups where poster_id = new.id and program = 'spacetech' and activity_row_id = new.activity_id
  ) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('space:' || new.activity_id, 0));
  m := space_meeting(new.activity_id);
  if m is null or m >= 9 then return new; end if;
  if m < 8 and exists (
    select from jsonb_each_text(coalesce(new.state->'values', '{}') || coalesce(old.state->'values', '{}')) v
    where key not in ('poster-project', 'poster-students', 'poster-class', 'poster-school')
      and coalesce(new.state->'values'->>key, '') <> coalesce(old.state->'values'->>key, '')
  ) then raise exception 'Poster not open' using errcode = '42501'; end if;
  if new.state#>'{modules,pitch}' is distinct from old.state#>'{modules,pitch}'
    or new.state#>'{modules,presentation}' is distinct from old.state#>'{modules,presentation}'
    or (m < 8 and (new.state#>'{modules,prompt}' is distinct from old.state#>'{modules,prompt}'
      or coalesce(new.state->'media', '{}') <> coalesce(old.state->'media', '{}'))) then
    raise exception 'Station not open' using errcode = '42501';
  end if;
  before_sheet := coalesce(old.state->'research', '{}');
  after_sheet := coalesce(new.state->'research', '{}');
  if m < 7 and before_sheet <> after_sheet then
    for k in select jsonb_object_keys(before_sheet || after_sheet) loop
      if k ~ '^q[0-9]+-' and before_sheet->k is distinct from after_sheet->k then
        q := substring(k from '^q([0-9]+)-')::int;
        if q > 15 or (q > 11 and m < 6) or after_sheet->>'__worksheet' is distinct from '2' then
          raise exception 'Research meeting not open' using errcode = '42501';
        end if;
      end if;
    end loop;
  end if;
  return new;
end $$;

create or replace function central_poster_private.bio_meeting(aid text)
returns int language sql stable set search_path = pg_catalog, central_poster_private as $$
  select max(meeting)::int from journey_meetings where activity = 'bio:' || aid
$$;

create or replace function central_poster_private.bio_module_meeting(module_id text)
returns int language sql immutable set search_path = pg_catalog as $$
  select case module_id
    when 'research' then 7 when 'product' then 8 when 'prompt' then 8
    when 'poster' then 9 when 'pitch' then 10 when 'presentation' then 10
    else 11 end
$$;

create or replace function central_poster_private.bio_has_history(aid text, target int)
returns boolean language sql stable set search_path = pg_catalog, central_poster_private as $$
  select exists (
    select 1 from central_poster_private.posters p
    join research_groups g on g.poster_id = p.id and g.program = 'biomimicry-elementary' and g.activity_row_id = aid
    where p.activity_id = aid and p.program = 'biomimicry-elementary' and (
      (target < 10 and ((p.state->'modules') ? 'pitch' or (p.state->'modules') ? 'presentation'))
      or (target < 9 and (
        (p.state->'modules') ? 'poster'
        or exists (select from jsonb_each_text(coalesce(p.state->'values', '{}')) v
          where key not in ('poster-project', 'poster-students', 'poster-class', 'poster-school')
            and coalesce(value, '') <> '')
      ))
      or (target < 8 and ((p.state->'modules') ? 'product' or (p.state->'modules') ? 'prompt'
        or coalesce(p.state->'media', '{}') <> '{}'))
    )
  )
$$;

create or replace function central_poster_private.bio_manage(op text, p jsonb)
returns jsonb language plpgsql set search_path = pg_catalog, central_poster_private as $$
declare aid text := p->>'activityId'; allowed jsonb; target int; current_meeting int; opened_at timestamptz;
begin
  if auth.uid() is null or p->>'program' is distinct from 'biomimicry-elementary' then return '{"error":"denied"}'; end if;
  allowed := public.research_group_workspace('list', p);
  if allowed is null or allowed ? 'error' or not exists (
    select from research_groups where program = 'biomimicry-elementary' and activity_row_id = aid
  ) then return '{"error":"denied"}'; end if;
  perform pg_advisory_xact_lock(hashtextextended('bio:' || aid, 0));
  current_meeting := bio_meeting(aid);
  if op = 'bio_open' then
    if coalesce(p->>'meeting', '') !~ '^(7|8|9|10|11)$' then return '{"error":"invalid"}'; end if;
    target := (p->>'meeting')::int;
    if current_meeting is null and bio_has_history(aid, target) then return '{"error":"history"}'; end if;
    insert into journey_meetings(activity, meeting, actor) values ('bio:' || aid, target, auth.uid()) on conflict do nothing;
    current_meeting := greatest(current_meeting, target);
  end if;
  select opened into opened_at from journey_meetings where activity = 'bio:' || aid order by meeting desc limit 1;
  return jsonb_build_object('course', 'biomimicry-elementary', 'meeting', current_meeting, 'opened', opened_at, 'groups',
    (select jsonb_agg(jsonb_build_object('number', group_no) order by group_no)
     from research_groups where program = 'biomimicry-elementary' and activity_row_id = aid));
end $$;

create or replace function central_poster_private.bio_station_guard()
returns trigger language plpgsql security definer set search_path = pg_catalog, central_poster_private as $$
declare m int; module_id text;
begin
  if new.program is distinct from 'biomimicry-elementary' or new.state is not distinct from old.state then return new; end if;
  if not exists (
    select from research_groups where poster_id = new.id and program = 'biomimicry-elementary' and activity_row_id = new.activity_id
  ) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('bio:' || new.activity_id, 0));
  m := bio_meeting(new.activity_id);
  if m is null or m >= 11 then return new; end if;
  if m < 9 and (
    coalesce(new.state->'values', '{}') is distinct from coalesce(old.state->'values', '{}')
    or new.state#>'{modules,poster}' is distinct from old.state#>'{modules,poster}'
  ) then
    if exists (
      select from jsonb_each_text(coalesce(new.state->'values', '{}') || coalesce(old.state->'values', '{}')) v
      where key not in ('poster-project', 'poster-students', 'poster-class', 'poster-school')
        and coalesce(new.state->'values'->>key, '') <> coalesce(old.state->'values'->>key, '')
    ) or new.state#>'{modules,poster}' is distinct from old.state#>'{modules,poster}' then
      raise exception 'Poster not open' using errcode = '42501';
    end if;
  end if;
  foreach module_id in array array['research', 'product', 'prompt', 'pitch', 'presentation'] loop
    if new.state#>'{modules}'->module_id is distinct from old.state#>'{modules}'->module_id
      and m < bio_module_meeting(module_id) then
      raise exception 'Station not open' using errcode = '42501';
    end if;
  end loop;
  if m < 8 and coalesce(new.state->'media', '{}') <> coalesce(old.state->'media', '{}') then
    raise exception 'Station not open' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists space_station_guard on poster_private.posters;
create trigger space_station_guard before update of state on poster_private.posters
  for each row execute function central_poster_private.space_station_guard();
drop trigger if exists bio_station_guard on central_poster_private.posters;
create trigger bio_station_guard before update of state on central_poster_private.posters
  for each row execute function central_poster_private.bio_station_guard();

revoke all on function
  central_poster_private.journey_feedback_present(jsonb),
  central_poster_private.journey_state(uuid),
  central_poster_private.journey_export(uuid, jsonb),
  central_poster_private.journey_manage(text, jsonb),
  central_poster_private.journey_save(uuid, jsonb),
  central_poster_private.space_meeting(text),
  central_poster_private.space_manage(text, jsonb),
  central_poster_private.space_station_guard(),
  central_poster_private.bio_meeting(text),
  central_poster_private.bio_module_meeting(text),
  central_poster_private.bio_has_history(text, int),
  central_poster_private.bio_manage(text, jsonb),
  central_poster_private.bio_station_guard()
from public, anon, authenticated;

do $$
declare
  source text := pg_get_functiondef('public.research_group_workspace(text,jsonb)'::regprocedure);
begin
  if strpos(source, 'portzot_export') > 0 then
    raise exception 'research journey actions already installed';
  end if;
  if strpos(source, 'case when p_action=''portzot_poster_save'' then 6000000') = 0
     or strpos(source, 'if p_action=''available'' then') = 0
     or strpos(source, 'if p_action not in (''load'',''save'',''portzot_card_load''') = 0
     or strpos(source, 'if p_action in (''portzot_card_save'',''portzot_poster_save'',''portzot_poster_load'')') = 0
     or strpos(source, 'if p_action=''portzot_poster_save'' then') = 0
     or strpos(source, '''card'',g.portzot_card,''step'',') = 0
     or strpos(source, '''project'',g.portzot_poster,') = 0
     or strpos(source, '''linked'',true,''number'',g.group_no,''name'',g.group_name,') = 0 then
    raise exception 'Unexpected research_group_workspace definition';
  end if;

  source := replace(source,
    'case when p_action=''portzot_poster_save'' then 6000000',
    'case when p_action in (''portzot_poster_save'',''portzot_export'') then 6000000');
  source := replace(source, 'if p_action=''available'' then',
    $patch$if p_action in ('space_open','space_status') then
    return central_poster_private.space_manage(p_action, p);
  end if;
  if p_action in ('bio_open','bio_status') then
    return central_poster_private.bio_manage(p_action, p);
  end if;
  if p_action in ('journey_open','journey_status','journey_assign','journey_result','journey_except') then
    return central_poster_private.journey_manage(p_action, p);
  end if;
  if p_action='available' then$patch$);
  source := replace(source,
    'if p_action not in (''load'',''save'',''portzot_card_load''',
    'if p_action not in (''portzot_own_image'',''portzot_review_image'',''portzot_export'',''portzot_stage_save'',''load'',''save'',''portzot_card_load''');
  source := replace(source,
    'if p_action in (''portzot_card_save'',''portzot_poster_save'',''portzot_poster_load'')',
    'if p_action in (''portzot_own_image'',''portzot_review_image'',''portzot_export'',''portzot_stage_save'',''portzot_card_save'',''portzot_poster_save'',''portzot_poster_load'')');
  source := replace(source, 'if p_action=''portzot_poster_save'' then',
    $patch$if p_action in ('portzot_review_image','portzot_own_image') then
    if p->>'mode' is distinct from 'read' or coalesce(p->>'hash','') !~ '^[a-f0-9]{64}$' then
      return '{"allowed":false}';
    end if;
    if p_action='portzot_own_image' then
      return jsonb_build_object('allowed', exists(
        select from central_poster_private.journey_versions v
        where v.poster=group_id and ((v.stage=9 and p->>'hash' in
          (v.payload->>'image1',v.payload->>'image2',v.payload->>'image3'))
         or (v.stage=13 and v.payload->>'logo'=p->>'hash'))));
    end if;
    return coalesce((select jsonb_build_object('allowed',true,'sourceId',a.recipient)
       from central_poster_private.journey_assignments a
       join central_poster_private.research_groups recipient on recipient.poster_id=a.recipient
       where a.reviewer=group_id and a.activity=g.activity_row_id and a.activity=recipient.activity_row_id
         and recipient.program=course and a.snapshot->'images' ? (p->>'hash')), '{"allowed":false}'::jsonb);
  end if;
  if p_action='portzot_export' then
    return central_poster_private.journey_export(group_id, p);
  end if;
  if p_action='portzot_stage_save' then
    return central_poster_private.journey_save(group_id, p);
  end if;
  if p_action='portzot_poster_save' then$patch$);
  source := replace(source, '''card'',g.portzot_card,''step'',',
    '''journey'',central_poster_private.journey_state(group_id),''card'',g.portzot_card,''step'',');
  source := replace(source, '''project'',g.portzot_poster,',
    '''journey'',central_poster_private.journey_state(group_id),''project'',g.portzot_poster,');
  source := replace(source,
    '''journey'',central_poster_private.journey_state(group_id),''card'',g.portzot_card,',
    '''school'',activity.school,''className'',coalesce(nullif(activity.class_group,''''),activity.grade),''journey'',central_poster_private.journey_state(group_id),''card'',g.portzot_card,');
  source := replace(source,
    '''linked'',true,''number'',g.group_no,''name'',g.group_name,',
    '''linked'',true,''number'',g.group_no,''name'',g.group_name,''spaceMeeting'',case when course=''spacetech'' then central_poster_private.space_meeting(g.activity_row_id) end,''bioMeeting'',case when course=''biomimicry-elementary'' then central_poster_private.bio_meeting(g.activity_row_id) end,');
  execute source;
end $$;

notify pgrst, 'reload schema';
commit;
