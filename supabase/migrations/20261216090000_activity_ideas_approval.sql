-- Student product idea approval (school_2027 only).
-- Small module on top of the existing activities, users and funding data:
--  * obligation is stored per activities.id; absence of a row = no obligation;
--  * every write goes through a SECURITY DEFINER RPC, tables are read-only for clients;
--  * RLS limits reads to the assigned instructor, the designated approver and admin;
--  * submissions, versions, decisions and a log are append-only history.
-- Requires public.activity_allowed (20261215131500) and schema activity_workflow.

create schema if not exists activity_workflow;
revoke all on schema activity_workflow from public, anon, authenticated;

-- ---------------------------------------------------------------- templates
create table public.activity_idea_templates (
  template_key text primary key,
  label text not null,
  name_patterns text[] not null default '{}',
  fields jsonb not null check (jsonb_typeof(fields) = 'array'),
  created_at timestamptz not null default now()
);

-- Extra mandatory topics derived from the funding source. A null template_key
-- applies to every template. Matching ignores spaces, quotes and punctuation.
create table public.activity_idea_topic_rules (
  id bigint generated always as identity primary key,
  template_key text references public.activity_idea_templates(template_key),
  funding_match text not null check (btrim(funding_match) <> ''),
  topic text not null check (btrim(topic) <> '')
);

insert into public.activity_idea_templates(template_key, label, name_patterns, fields) values
('ai', 'בינה מלאכותית', array['בינה מלאכותית'], $j$[
  {"key":"members","label":"שמות חברי הקבוצה","type":"textarea","required":true},
  {"key":"name","label":"שם המיזם","type":"text","required":true},
  {"key":"problem","label":"הבעיה או הצורך","type":"textarea","required":true},
  {"key":"audience","label":"קהל היעד","type":"text","required":true},
  {"key":"solution","label":"הפתרון המוצע","type":"textarea","required":true},
  {"key":"how_it_works","label":"אופן פעולת הפתרון","type":"textarea","required":true},
  {"key":"product_type","label":"סוג התוצר","type":"text","required":true},
  {"key":"topic_fit","label":"התאמה לנושא המחייב","type":"textarea","required":true,"conditional":"topic"}
]$j$::jsonb),
('biomimicry', 'ביומימיקרי', array['ביומימיקרי'], $j$[
  {"key":"members","label":"שמות חברי הקבוצה","type":"textarea","required":true},
  {"key":"name","label":"שם ההמצאה","type":"text","required":true},
  {"key":"problem","label":"הבעיה או הצורך","type":"textarea","required":true},
  {"key":"audience","label":"קהל היעד","type":"text","required":true},
  {"key":"organism","label":"שם האורגניזם","type":"text","required":true},
  {"key":"mechanism","label":"המאפיין או המנגנון הביולוגי","type":"textarea","required":true},
  {"key":"solution","label":"הפתרון המוצע","type":"textarea","required":true},
  {"key":"how_it_works","label":"אופן פעולת המוצר","type":"textarea","required":true},
  {"key":"inspiration","label":"יישום ההשראה מהטבע במוצר","type":"textarea","required":true},
  {"key":"topic_fit","label":"התאמה לנושא המחייב","type":"textarea","required":true,"conditional":"topic"}
]$j$::jsonb);

insert into public.activity_idea_topic_rules(template_key, funding_match, topic) values
  ('ai', 'רמי שני', 'בטיחות'),
  (null, 'עלבד', 'התאמה לתחומי הפעילות של החברה');

-- ---------------------------------------------------------------- core tables
create table public.activity_idea_settings (
  activity_id bigint primary key references public.activities(id) on delete restrict,
  is_required boolean not null default false,
  due_date date,
  required_topic text,
  template_key text not null references public.activity_idea_templates(template_key),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

create table public.activity_ideas (
  id uuid primary key default gen_random_uuid(),
  activity_id bigint not null references public.activities(id) on delete restrict,
  group_no integer not null check (group_no > 0),
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'draft'
    check (status in ('draft','submitted','approved','needs_fix','rejected')),
  version_no integer not null default 0,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (activity_id, group_no)
);
create index activity_ideas_activity_idx on public.activity_ideas(activity_id, status);

create table public.activity_idea_versions (
  id bigint generated always as identity primary key,
  idea_id uuid not null references public.activity_ideas(id) on delete restrict,
  version_no integer not null,
  payload jsonb not null,
  submitted_by uuid default auth.uid(),
  submitted_by_name text,
  submitted_at timestamptz not null default now(),
  unique (idea_id, version_no)
);

create table public.activity_idea_decisions (
  id bigint generated always as identity primary key,
  idea_id uuid not null references public.activity_ideas(id) on delete restrict,
  version_no integer not null,
  decision text not null check (decision in ('approved','needs_fix','rejected')),
  reason text not null check (btrim(reason) <> ''),
  decided_by uuid not null default auth.uid(),
  decided_by_user_id text,
  decided_by_name text not null,
  decided_at timestamptz not null default now(),
  released_at timestamptz,
  unique (idea_id, version_no)
);

create table public.activity_idea_log (
  id bigint generated always as identity primary key,
  activity_id bigint not null references public.activities(id) on delete restrict,
  idea_id uuid,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  actor uuid default auth.uid(),
  actor_name text,
  created_at timestamptz not null default now()
);

create table public.activity_idea_events (
  id bigint generated always as identity primary key,
  activity_id bigint not null references public.activities(id) on delete restrict,
  kind text not null check (kind in ('submitted','resubmitted','decisions_sent')),
  summary jsonb not null default '{}'::jsonb,
  actor uuid default auth.uid(),
  actor_name text,
  created_at timestamptz not null default now()
);

-- One mail per event and recipient; never one per student group.
create table public.activity_idea_mail_queue (
  id bigint generated always as identity primary key,
  event_id bigint not null references public.activity_idea_events(id) on delete restrict,
  recipient_user_id text not null,
  requested_by uuid not null default auth.uid(),
  claimed_at timestamptz,
  sent_at timestamptz,
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  unique (event_id, recipient_user_id)
);
create index activity_idea_mail_pending_idx on public.activity_idea_mail_queue(requested_by) where sent_at is null;

-- Version and decision history is append-only; approved content never changes.
create function activity_workflow.idea_history_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  -- A saved decision may be revised or released only until it has been released.
  if tg_table_name = 'activity_idea_decisions' and tg_op = 'UPDATE' then
    if old.released_at is null and new.idea_id = old.idea_id and new.version_no = old.version_no then
      return new;
    end if;
  end if;
  raise exception 'activity_ideas_history_immutable' using errcode = '42501';
end $$;
create trigger idea_versions_immutable before update or delete on public.activity_idea_versions
  for each row execute function activity_workflow.idea_history_guard();
create trigger idea_decisions_guard before update or delete on public.activity_idea_decisions
  for each row execute function activity_workflow.idea_history_guard();
create trigger idea_log_immutable before update or delete on public.activity_idea_log
  for each row execute function activity_workflow.idea_history_guard();

create function activity_workflow.idea_lock_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op = 'DELETE' then
    if old.version_no > 0 then raise exception 'activity_ideas_history_immutable' using errcode='42501'; end if;
    return old;
  end if;
  if old.status = 'approved' and new.payload is distinct from old.payload then
    raise exception 'activity_ideas_locked' using errcode='42501';
  end if;
  return new;
end $$;
create trigger idea_lock before update or delete on public.activity_ideas
  for each row execute function activity_workflow.idea_lock_guard();

create function activity_workflow.idea_settings_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if not exists (select 1 from public.activities a
                 where a.id = new.activity_id and a.activity_season = 'school_2027') then
    raise exception 'activity_ideas_season_not_supported' using errcode='42501';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger idea_settings_season before insert or update on public.activity_idea_settings
  for each row execute function activity_workflow.idea_settings_guard();

-- ---------------------------------------------------------------- predicates
create function public.activity_idea_norm(t text) returns text
language sql immutable set search_path='' as $$
  select regexp_replace(lower(coalesce(t, '')), '[\s"''״׳`\-–.,]+', '', 'g')
$$;

create function public.activity_idea_is_admin() returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and coalesce(public.app_current_role() = 'admin', false)
$$;

create function public.activity_idea_assigned(p_activity_id bigint) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1
    from public.users u
    join public.activities a on a.id = p_activity_id
    where u.auth_user_id = auth.uid() and u.is_active and u.role = 'instructor'
      and (a.emp_id::text = any(array[u.user_id, nullif(u.emp_id, '')])
           or a.emp_id_2::text = any(array[u.user_id, nullif(u.emp_id, '')]))
  )
$$;

-- The actor is involved in the activity as staff: linked by employee id (any role) or named as its instructor.
create function public.activity_idea_involved(p_activity_id bigint, p_user_id text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.users u join public.activities a on a.id = p_activity_id
    where u.user_id = p_user_id
      and (a.emp_id::text = any(array[u.user_id, nullif(u.emp_id, '')])
           or a.emp_id_2::text = any(array[u.user_id, nullif(u.emp_id, '')])
           or (public.activity_idea_norm(coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.name), ''), nullif(btrim(u.username), ''))) <> ''
               and public.activity_idea_norm(coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.name), ''), nullif(btrim(u.username), '')))
                   in (public.activity_idea_norm(a.instructor_name), public.activity_idea_norm(a.instructor_name_2))))
  )
$$;

-- Approver = the activity manager already stored on the activity (no second definition).
-- When that manager is also staffed on the activity, or no active user matches the name, the approval
-- moves to the active operation managers who are not involved in it. Admins can always decide.
create function public.activity_idea_approver_ids(p_activity_id bigint) returns setof text
language sql stable security definer set search_path='' as $$
  with mgr as (
    select u.user_id from public.users u join public.activities a on a.id = p_activity_id
    where u.is_active and u.role <> 'instructor'
      and public.activity_idea_norm(a.activity_manager) <> ''
      and public.activity_idea_norm(coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.name), ''), nullif(btrim(u.username), '')))
          = public.activity_idea_norm(a.activity_manager)
      and not public.activity_idea_involved(p_activity_id, u.user_id)
  )
  select user_id from mgr
  union all
  select u.user_id from public.users u
  where u.is_active and u.role = 'operation_manager' and not exists (select 1 from mgr)
    and not public.activity_idea_involved(p_activity_id, u.user_id)
$$;

create function public.activity_idea_approver_names(p_activity_id bigint) returns text
language sql stable security definer set search_path='' as $$
  select string_agg(coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.name), ''), u.username, u.user_id), ' · ' order by u.user_id)
  from public.users u where u.user_id in (select public.activity_idea_approver_ids(p_activity_id))
$$;

create function public.activity_idea_approver(p_activity_id bigint) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.activity_idea_settings s where s.activity_id = p_activity_id and s.is_required)
    and public.app_current_user_id() in (select public.activity_idea_approver_ids(p_activity_id))
$$;

create function public.activity_idea_reviewer(p_activity_id bigint) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (select 1 from public.activity_idea_settings s where s.activity_id = p_activity_id)
    and (public.activity_idea_is_admin() or public.activity_idea_approver(p_activity_id))
$$;

create function public.activity_idea_can_read(p_activity_id bigint) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.activity_idea_settings s
    join public.activities a on a.id = s.activity_id
    where s.activity_id = p_activity_id and a.activity_season = 'school_2027'
  ) and (
    public.activity_idea_is_admin()
    or (exists (select 1 from public.activity_idea_settings s where s.activity_id = p_activity_id and s.is_required)
        and (public.activity_idea_approver(p_activity_id) or public.activity_idea_assigned(p_activity_id)))
  )
$$;

create function public.activity_idea_activity_of(p_idea_id uuid) returns bigint
language sql stable security definer set search_path='' as $$
  select activity_id from public.activity_ideas where id = p_idea_id
$$;

create function public.activity_idea_actor_name() returns text
language sql stable security definer set search_path='' as $$
  select coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.name), ''), nullif(btrim(u.username), ''), u.user_id)
  from public.users u where u.auth_user_id = auth.uid() and u.is_active limit 1
$$;

-- ---------------------------------------------------------------- RLS (read only)
alter table public.activity_idea_templates enable row level security;
alter table public.activity_idea_topic_rules enable row level security;
alter table public.activity_idea_settings enable row level security;
alter table public.activity_ideas enable row level security;
alter table public.activity_idea_versions enable row level security;
alter table public.activity_idea_decisions enable row level security;
alter table public.activity_idea_log enable row level security;
alter table public.activity_idea_events enable row level security;
alter table public.activity_idea_mail_queue enable row level security;

create policy idea_templates_read on public.activity_idea_templates for select to authenticated using (true);
create policy idea_settings_read on public.activity_idea_settings for select to authenticated
  using (public.activity_idea_can_read(activity_id) or public.activity_allowed('can_edit_direct'));
-- Working copies (including unsubmitted edits) are visible to the assigned instructor only.
-- Reviewers read submitted versions through activity_idea_versions and the RPCs.
create policy idea_ideas_read on public.activity_ideas for select to authenticated
  using (public.activity_idea_can_read(activity_id) and public.activity_idea_assigned(activity_id));
create policy idea_versions_read on public.activity_idea_versions for select to authenticated
  using (public.activity_idea_can_read(public.activity_idea_activity_of(idea_id)));
create policy idea_decisions_read on public.activity_idea_decisions for select to authenticated
  using (public.activity_idea_can_read(public.activity_idea_activity_of(idea_id))
         and (released_at is not null or public.activity_idea_reviewer(public.activity_idea_activity_of(idea_id))));
create policy idea_log_read on public.activity_idea_log for select to authenticated
  using (public.activity_idea_reviewer(activity_id));

revoke all on public.activity_idea_templates, public.activity_idea_topic_rules, public.activity_idea_settings,
  public.activity_ideas, public.activity_idea_versions, public.activity_idea_decisions,
  public.activity_idea_log, public.activity_idea_events, public.activity_idea_mail_queue
  from public, anon, authenticated;
grant select on public.activity_idea_templates, public.activity_idea_settings, public.activity_ideas,
  public.activity_idea_versions, public.activity_idea_decisions, public.activity_idea_log to authenticated;
grant all on public.activity_idea_templates, public.activity_idea_topic_rules, public.activity_idea_settings,
  public.activity_ideas, public.activity_idea_versions, public.activity_idea_decisions,
  public.activity_idea_log, public.activity_idea_events, public.activity_idea_mail_queue to service_role;

-- ---------------------------------------------------------------- helpers
create function public.activity_idea_topics(p_activity_id bigint) returns text[]
language sql stable security definer set search_path='' as $$
  with s as (
    select s.template_key, s.required_topic,
      public.activity_idea_norm(concat_ws(' ', a.funding,
        (select string_agg(f.name, ' ') from public.activity_funding_sources x
           join public.funding_sources f on f.id = x.funding_source_id where x.activity_id = a.id))) funding_norm
    from public.activity_idea_settings s join public.activities a on a.id = s.activity_id
    where s.activity_id = p_activity_id
  ), topics as (
    select r.topic t, 1 ord
    from public.activity_idea_topic_rules r cross join s
    where (r.template_key is null or r.template_key = s.template_key)
      and s.funding_norm like '%' || public.activity_idea_norm(r.funding_match) || '%'
    union all
    select btrim(s.required_topic), 2 from s where nullif(btrim(s.required_topic), '') is not null
  )
  select coalesce(array_agg(t order by ord, t), '{}') from (select distinct on (t) t, ord from topics order by t, ord) q
$$;

create function public.activity_idea_clean_payload(p_template text, p_payload jsonb) returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(f->>'key', to_jsonb(left(btrim(coalesce(p_payload->>(f->>'key'), '')), 2000))), '{}'::jsonb)
  from public.activity_idea_templates t, jsonb_array_elements(t.fields) f
  where t.template_key = p_template
$$;

create function public.activity_idea_missing(p_template text, p_payload jsonb, p_has_topic boolean) returns text[]
language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(f->>'key'), '{}')
  from public.activity_idea_templates t, jsonb_array_elements(t.fields) f
  where t.template_key = p_template
    and coalesce((f->>'required')::boolean, false)
    and (f->>'conditional' is distinct from 'topic' or p_has_topic)
    and btrim(coalesce(p_payload->>(f->>'key'), '')) = ''
$$;

create function activity_workflow.idea_log(p_activity bigint, p_idea uuid, p_action text, p_detail jsonb default '{}')
returns void language sql security definer set search_path='' as $$
  insert into public.activity_idea_log(activity_id, idea_id, action, detail, actor_name)
  values (p_activity, p_idea, p_action, coalesce(p_detail, '{}'), public.activity_idea_actor_name())
$$;

-- ---------------------------------------------------------------- settings
-- Owner-only core: also used by the reviewed one-off phase-1 assignment script.
create function activity_workflow.apply_idea_settings(p_row_ids text[], p_changes jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  ids text[] := (select coalesce(array_agg(distinct btrim(x)), '{}') from unnest(p_row_ids) x where nullif(btrim(x), '') is not null);
  found_ids text[];
  bad text[];
  a record;
  cur public.activity_idea_settings;
  nxt_required boolean; nxt_due date; nxt_topic text; nxt_template text;
  n integer := 0;
  unresolved text[] := '{}';
begin
  if coalesce(array_length(ids, 1), 0) = 0 then raise exception 'activity_ideas_no_activities'; end if;
  if array_length(ids, 1) > 300 then raise exception 'activity_ideas_too_many'; end if;
  select array_agg(row_id) into found_ids from public.activities where row_id = any(ids);
  select array_agg(x) into bad from unnest(ids) x where x <> all(coalesce(found_ids, '{}'));
  if bad is not null then raise exception 'activity_ideas_not_found:%', array_to_string(bad, ','); end if;
  select array_agg(row_id) into bad from public.activities
    where row_id = any(ids) and activity_season is distinct from 'school_2027';
  if bad is not null then raise exception 'activity_ideas_season_not_supported:%', array_to_string(bad, ','); end if;
  if p_changes ? 'template_key' and nullif(p_changes->>'template_key', '') is not null
     and not exists (select 1 from public.activity_idea_templates where template_key = p_changes->>'template_key') then
    raise exception 'activity_ideas_template_invalid';
  end if;

  for a in select id, row_id, activity_name from public.activities where row_id = any(ids) order by id loop
    select * into cur from public.activity_idea_settings where activity_id = a.id;
    nxt_required := case when p_changes ? 'is_required' then coalesce((p_changes->>'is_required')::boolean, false) else coalesce(cur.is_required, false) end;
    nxt_due := case when p_changes ? 'due_date' then nullif(p_changes->>'due_date', '')::date else cur.due_date end;
    nxt_topic := case when p_changes ? 'required_topic' then nullif(btrim(p_changes->>'required_topic'), '') else cur.required_topic end;
    nxt_template := coalesce(
      case when p_changes ? 'template_key' then nullif(p_changes->>'template_key', '') else null end,
      cur.template_key,
      (select t.template_key from public.activity_idea_templates t, unnest(t.name_patterns) p
        where public.activity_idea_norm(a.activity_name) like '%' || public.activity_idea_norm(p) || '%'
        order by length(p) desc limit 1));
    if nxt_template is null then unresolved := array_append(unresolved, a.row_id); continue; end if;
    insert into public.activity_idea_settings(activity_id, is_required, due_date, required_topic, template_key, updated_by)
      values (a.id, nxt_required, nxt_due, nxt_topic, nxt_template, auth.uid())
    on conflict (activity_id) do update set is_required = excluded.is_required, due_date = excluded.due_date,
      required_topic = excluded.required_topic,
      template_key = excluded.template_key, updated_by = auth.uid();
    n := n + 1;
  end loop;
  if array_length(unresolved, 1) > 0 then
    raise exception 'activity_ideas_template_unresolved:%', array_to_string(unresolved, ',');
  end if;
  return jsonb_build_object('updated', n);
end $$;
revoke all on function activity_workflow.apply_idea_settings(text[], jsonb) from public, anon, authenticated;

create function public.set_activity_idea_settings(p_row_ids text[], p_changes jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not public.activity_allowed('can_edit_direct') then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  return activity_workflow.apply_idea_settings(p_row_ids, coalesce(p_changes, '{}'));
end $$;

create function public.get_activity_idea_settings(p_row_ids text[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.activity_allowed('can_edit_direct') then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'row_id', a.row_id, 'is_required', coalesce(s.is_required, false), 'due_date', s.due_date,
      'approver_name', public.activity_idea_approver_names(a.id), 'required_topic', s.required_topic, 'template_key', s.template_key,
      'has_ideas', exists (select 1 from public.activity_ideas i where i.activity_id = a.id)) order by a.id)
    from public.activities a left join public.activity_idea_settings s on s.activity_id = a.id
    where a.row_id = any(p_row_ids) and a.activity_season = 'school_2027'), '[]'::jsonb);
end $$;

create function public.activity_idea_config_options() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.activity_allowed('can_edit_direct') then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'templates', coalesce((select jsonb_agg(jsonb_build_object('template_key', template_key, 'label', label) order by label)
      from public.activity_idea_templates), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- access
create function public.activity_ideas_access() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid := auth.uid(); is_admin boolean; v_role text;
begin
  if uid is null then return jsonb_build_object('instructor', false, 'approver', false, 'tracker', false, 'configurator', false, 'pending_mail', 0); end if;
  is_admin := public.activity_idea_is_admin();
  v_role := public.app_current_role();
  return jsonb_build_object(
    'instructor', exists (select 1 from public.activity_idea_settings s join public.activities a on a.id = s.activity_id
      where s.is_required and a.activity_season = 'school_2027' and public.activity_idea_assigned(s.activity_id)),
    'approver', exists (select 1 from public.activity_idea_settings s join public.activities a on a.id = s.activity_id
      where s.is_required and a.activity_season = 'school_2027'
        and (is_admin or public.activity_idea_approver(s.activity_id))),
    'tracker', is_admin or v_role = 'operation_manager' or exists (select 1 from public.activity_idea_settings s
      where s.is_required and public.activity_idea_approver(s.activity_id)),
    'configurator', public.activity_allowed('can_edit_direct'),
    'pending_mail', (select count(*) from public.activity_idea_mail_queue q
      where q.requested_by = uid and q.sent_at is null and q.attempts < 5));
end $$;

-- ---------------------------------------------------------------- workspace read
create function public.activity_ideas_workspace(p_view text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare is_admin boolean := public.activity_idea_is_admin(); result jsonb;
begin
  if auth.uid() is null or p_view not in ('instructor', 'approver') then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(act order by act->>'school', act->>'activity_name', (act->>'id')::bigint), '[]'::jsonb) into result
  from (
    select jsonb_build_object(
      'id', a.id, 'row_id', a.row_id, 'school', a.school, 'authority', a.authority, 'activity_name', a.activity_name,
      'grade', a.grade, 'class_group', a.class_group, 'funding', a.funding,
      'instructors', concat_ws(' · ', nullif(btrim(a.instructor_name), ''), nullif(btrim(a.instructor_name_2), '')),
      'due_date', s.due_date, 'template_key', s.template_key,
      'template', jsonb_build_object('label', t.label, 'fields', t.fields),
      'topics', to_jsonb(public.activity_idea_topics(a.id)),
      'approver_name', public.activity_idea_approver_names(a.id),
      'ideas', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', i.id, 'group_no', i.group_no, 'status', i.status, 'version_no', i.version_no,
          'payload', case when p_view = 'approver' then coalesce(v.payload, '{}'::jsonb) else i.payload end,
          'submitted_at', v.submitted_at,
          'decision', case when d.id is null then null else jsonb_build_object(
            'decision', d.decision, 'reason', d.reason, 'decided_by_name', d.decided_by_name,
            'decided_at', d.decided_at, 'version_no', d.version_no, 'released', d.released_at is not null) end
        ) order by i.group_no)
        from public.activity_ideas i
        left join public.activity_idea_versions v on v.idea_id = i.id and v.version_no = i.version_no
        left join lateral (
          select d.* from public.activity_idea_decisions d where d.idea_id = i.id
            and (p_view = 'approver' or d.released_at is not null)
          order by d.version_no desc limit 1) d on true
        where i.activity_id = a.id and (p_view = 'instructor' or i.version_no > 0)), '[]'::jsonb)
    ) act
    from public.activity_idea_settings s
    join public.activities a on a.id = s.activity_id and a.activity_season = 'school_2027'
    join public.activity_idea_templates t on t.template_key = s.template_key
    where s.is_required
      and case when p_view = 'instructor' then public.activity_idea_assigned(a.id)
               else (is_admin or public.activity_idea_approver(a.id)) end
  ) q;
  return jsonb_build_object('activities', result);
end $$;

create function public.activity_idea_history(p_idea_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare act bigint := public.activity_idea_activity_of(p_idea_id); reviewer boolean;
begin
  if act is null or not public.activity_idea_can_read(act) then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  reviewer := public.activity_idea_reviewer(act);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'version_no', v.version_no, 'submitted_at', v.submitted_at, 'payload', v.payload,
      'decision', case when d.id is null then null else jsonb_build_object(
        'decision', d.decision, 'reason', d.reason, 'decided_by_name', d.decided_by_name,
        'decided_at', d.decided_at, 'released', d.released_at is not null) end) order by v.version_no desc)
    from public.activity_idea_versions v
    left join public.activity_idea_decisions d on d.idea_id = v.idea_id and d.version_no = v.version_no
      and (reviewer or d.released_at is not null)
    where v.idea_id = p_idea_id), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- instructor writes
create function public.save_activity_idea(p_activity_row_id text, p_idea_id uuid, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.activities; s public.activity_idea_settings; i public.activity_ideas; clean jsonb; next_no integer;
begin
  select * into a from public.activities where row_id = p_activity_row_id and activity_season = 'school_2027';
  if not found then raise exception 'activity_ideas_not_found'; end if;
  select * into s from public.activity_idea_settings where activity_id = a.id for update;
  if not found or not s.is_required or not public.activity_idea_assigned(a.id) then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  clean := public.activity_idea_clean_payload(s.template_key, coalesce(p_payload, '{}'));
  if p_idea_id is null then
    select coalesce(max(group_no), 0) + 1 into next_no from public.activity_ideas where activity_id = a.id;
    insert into public.activity_ideas(activity_id, group_no, payload) values (a.id, next_no, clean) returning * into i;
    perform activity_workflow.idea_log(a.id, i.id, 'created', jsonb_build_object('group_no', i.group_no));
  else
    select * into i from public.activity_ideas where id = p_idea_id and activity_id = a.id for update;
    if not found then raise exception 'activity_ideas_not_found'; end if;
    if i.status = 'approved' then raise exception 'activity_ideas_locked' using errcode = '42501'; end if;
    if i.status = 'submitted' then raise exception 'activity_ideas_under_review' using errcode = '42501'; end if;
    update public.activity_ideas set payload = clean, updated_at = now() where id = i.id returning * into i;
  end if;
  return jsonb_build_object('id', i.id, 'group_no', i.group_no, 'status', i.status);
end $$;

create function public.delete_activity_idea(p_idea_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare i public.activity_ideas;
begin
  select * into i from public.activity_ideas where id = p_idea_id for update;
  if not found or not public.activity_idea_can_read(i.activity_id) or not public.activity_idea_assigned(i.activity_id) then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  if i.status <> 'draft' or i.version_no > 0 then raise exception 'activity_ideas_locked' using errcode = '42501'; end if;
  perform activity_workflow.idea_log(i.activity_id, null, 'draft_deleted', jsonb_build_object('group_no', i.group_no));
  delete from public.activity_ideas where id = i.id;
end $$;

create function public.submit_activity_ideas(p_activity_row_id text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.activities; s public.activity_idea_settings; i record; has_topic boolean;
  incomplete integer[] := '{}'; ids uuid[] := '{}'; groups integer[] := '{}'; resubmit boolean := false;
  ev bigint; actor text := public.activity_idea_actor_name(); v integer;
begin
  select * into a from public.activities where row_id = p_activity_row_id and activity_season = 'school_2027';
  if not found then raise exception 'activity_ideas_not_found'; end if;
  select * into s from public.activity_idea_settings where activity_id = a.id for update;
  if not found or not s.is_required or not public.activity_idea_assigned(a.id) then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.activity_idea_approver_ids(a.id)) then raise exception 'activity_ideas_approver_required'; end if;
  has_topic := array_length(public.activity_idea_topics(a.id), 1) > 0;
  for i in
    select x.* from public.activity_ideas x
    where x.activity_id = a.id and x.status in ('draft', 'needs_fix', 'rejected')
      and (x.version_no = 0 or x.payload is distinct from
           (select vv.payload from public.activity_idea_versions vv where vv.idea_id = x.id and vv.version_no = x.version_no))
    order by x.group_no for update
  loop
    if array_length(public.activity_idea_missing(s.template_key, i.payload, has_topic), 1) > 0 then
      incomplete := array_append(incomplete, i.group_no);
    end if;
    ids := array_append(ids, i.id); groups := array_append(groups, i.group_no);
  end loop;
  if array_length(ids, 1) is null then raise exception 'activity_ideas_nothing_to_submit'; end if;
  if array_length(incomplete, 1) > 0 then
    raise exception 'activity_ideas_incomplete:%', array_to_string(incomplete, ',');
  end if;
  for i in select * from public.activity_ideas where id = any(ids) order by group_no loop
    v := i.version_no + 1;
    if v > 1 then resubmit := true; end if;
    insert into public.activity_idea_versions(idea_id, version_no, payload, submitted_by_name)
      values (i.id, v, i.payload, actor);
    update public.activity_ideas set version_no = v, status = 'submitted', updated_at = now() where id = i.id;
    perform activity_workflow.idea_log(a.id, i.id, case when v > 1 then 'resubmitted' else 'submitted' end,
      jsonb_build_object('version_no', v, 'group_no', i.group_no));
  end loop;
  insert into public.activity_idea_events(activity_id, kind, summary, actor_name)
    values (a.id, case when resubmit then 'resubmitted' else 'submitted' end,
            jsonb_build_object('count', array_length(ids, 1), 'groups', to_jsonb(groups)), actor)
    returning id into ev;
  insert into public.activity_idea_mail_queue(event_id, recipient_user_id)
    select ev, x from public.activity_idea_approver_ids(a.id) x on conflict do nothing;
  return jsonb_build_object('submitted', array_length(ids, 1), 'event_id', ev);
end $$;

-- ---------------------------------------------------------------- approver writes
create function public.save_activity_idea_decision(p_idea_id uuid, p_decision text, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare i public.activity_ideas; u public.users;
begin
  select * into i from public.activity_ideas where id = p_idea_id for update;
  if not found or not public.activity_idea_reviewer(i.activity_id) or public.activity_idea_assigned(i.activity_id)
     or public.activity_idea_involved(i.activity_id, public.app_current_user_id()) then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'needs_fix', 'rejected') then raise exception 'activity_ideas_decision_invalid'; end if;
  if nullif(btrim(p_reason), '') is null then raise exception 'activity_ideas_reason_required'; end if;
  if i.status <> 'submitted' then raise exception 'activity_ideas_not_pending'; end if;
  select * into u from public.users where auth_user_id = auth.uid() and is_active limit 1;
  insert into public.activity_idea_decisions(idea_id, version_no, decision, reason, decided_by_user_id, decided_by_name)
    values (i.id, i.version_no, p_decision, btrim(p_reason), u.user_id, public.activity_idea_actor_name())
  on conflict (idea_id, version_no) do update set decision = excluded.decision, reason = excluded.reason,
    decided_by = auth.uid(), decided_by_user_id = excluded.decided_by_user_id,
    decided_by_name = excluded.decided_by_name, decided_at = now()
    where public.activity_idea_decisions.released_at is null;
  perform activity_workflow.idea_log(i.activity_id, i.id, 'decision_saved',
    jsonb_build_object('version_no', i.version_no, 'decision', p_decision));
  return jsonb_build_object('idea_id', i.id, 'decision', p_decision);
end $$;

create function public.release_activity_idea_decisions(p_activity_row_id text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.activities; s public.activity_idea_settings; missing integer[]; ev bigint; n integer; summary jsonb; r record;
  actor text := public.activity_idea_actor_name();
begin
  select * into a from public.activities where row_id = p_activity_row_id and activity_season = 'school_2027';
  if not found then raise exception 'activity_ideas_not_found'; end if;
  select * into s from public.activity_idea_settings where activity_id = a.id for update;
  if not found or not public.activity_idea_reviewer(a.id) or public.activity_idea_assigned(a.id)
     or public.activity_idea_involved(a.id, public.app_current_user_id()) then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  select array_agg(i.group_no order by i.group_no) into missing
    from public.activity_ideas i
    left join public.activity_idea_decisions d on d.idea_id = i.id and d.version_no = i.version_no and d.released_at is null
    where i.activity_id = a.id and i.status = 'submitted' and d.id is null;
  if missing is not null then raise exception 'activity_ideas_decisions_missing:%', array_to_string(missing, ','); end if;
  select jsonb_agg(jsonb_build_object('group_no', i.group_no, 'name', i.payload->>'name',
      'decision', d.decision, 'reason', d.reason) order by i.group_no), count(*)
    into summary, n
    from public.activity_ideas i
    join public.activity_idea_decisions d on d.idea_id = i.id and d.version_no = i.version_no and d.released_at is null
    where i.activity_id = a.id and i.status = 'submitted';
  if n = 0 then raise exception 'activity_ideas_nothing_to_release'; end if;
  for r in select i.id, d.decision from public.activity_ideas i
    join public.activity_idea_decisions d on d.idea_id = i.id and d.version_no = i.version_no and d.released_at is null
    where i.activity_id = a.id and i.status = 'submitted' for update of i loop
    update public.activity_idea_decisions set released_at = now()
      where idea_id = r.id and version_no = (select version_no from public.activity_ideas where id = r.id);
    update public.activity_ideas set status = r.decision, updated_at = now() where id = r.id;
  end loop;
  perform activity_workflow.idea_log(a.id, null, 'decisions_released', jsonb_build_object('count', n));
  insert into public.activity_idea_events(activity_id, kind, summary, actor_name)
    values (a.id, 'decisions_sent', jsonb_build_object('count', n, 'items', summary), actor) returning id into ev;
  insert into public.activity_idea_mail_queue(event_id, recipient_user_id)
    select ev, u.user_id from public.users u
    where u.is_active and u.role = 'instructor'
      and (a.emp_id::text = any(array[u.user_id, nullif(u.emp_id, '')])
           or a.emp_id_2::text = any(array[u.user_id, nullif(u.emp_id, '')]))
    on conflict do nothing;
  return jsonb_build_object('released', n, 'event_id', ev);
end $$;

-- ---------------------------------------------------------------- tracking
create function public.activity_ideas_tracking() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare wide boolean := public.activity_idea_is_admin() or public.app_current_role() = 'operation_manager';
begin
  if auth.uid() is null or not (wide or exists (select 1 from public.activity_idea_settings s
      where s.is_required and public.activity_idea_approver(s.activity_id))) then
    raise exception 'activity_ideas_forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'row_id', a.row_id, 'school', a.school, 'authority', a.authority, 'activity_name', a.activity_name,
      'grade', concat_ws(' ', nullif(btrim(a.grade), ''), nullif(btrim(a.class_group), '')),
      'instructors', concat_ws(' · ', nullif(btrim(a.instructor_name), ''), nullif(btrim(a.instructor_name_2), '')),
      'approver_name', public.activity_idea_approver_names(a.id),
      'funding', coalesce(nullif(btrim(concat_ws(' · ', a.funding, (select string_agg(f.name, ' · ') from public.activity_funding_sources x
                  join public.funding_sources f on f.id = x.funding_source_id where x.activity_id = a.id))), ''), ''),
      'due_date', s.due_date,
      'groups', c.groups, 'submitted', c.submitted, 'pending', c.pending, 'needs_fix', c.needs_fix,
      'approved', c.approved, 'rejected', c.rejected) order by a.school, a.activity_name, a.id)
    from public.activity_idea_settings s
    join public.activities a on a.id = s.activity_id and a.activity_season = 'school_2027'
    cross join lateral (
      select count(*) groups, count(*) filter (where i.version_no > 0) submitted,
        count(*) filter (where i.status = 'submitted') pending, count(*) filter (where i.status = 'needs_fix') needs_fix,
        count(*) filter (where i.status = 'approved') approved, count(*) filter (where i.status = 'rejected') rejected
      from public.activity_ideas i where i.activity_id = a.id) c
    where s.is_required and (wide or public.activity_idea_approver(a.id))), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function
  public.activity_idea_involved(bigint, text), public.activity_idea_approver_ids(bigint), public.activity_idea_approver_names(bigint),
  public.activity_idea_norm(text), public.activity_idea_is_admin(), public.activity_idea_assigned(bigint),
  public.activity_idea_approver(bigint), public.activity_idea_reviewer(bigint), public.activity_idea_can_read(bigint),
  public.activity_idea_activity_of(uuid), public.activity_idea_actor_name(), public.activity_idea_topics(bigint),
  public.activity_idea_clean_payload(text, jsonb), public.activity_idea_missing(text, jsonb, boolean),
  public.set_activity_idea_settings(text[], jsonb), public.get_activity_idea_settings(text[]),
  public.activity_idea_config_options(), public.activity_ideas_access(), public.activity_ideas_workspace(text),
  public.activity_idea_history(uuid), public.save_activity_idea(text, uuid, jsonb), public.delete_activity_idea(uuid),
  public.submit_activity_ideas(text), public.save_activity_idea_decision(uuid, text, text),
  public.release_activity_idea_decisions(text), public.activity_ideas_tracking()
  from public, anon;
grant execute on function
  public.activity_idea_norm(text), public.activity_idea_is_admin(), public.activity_idea_assigned(bigint),
  public.activity_idea_approver(bigint), public.activity_idea_reviewer(bigint), public.activity_idea_can_read(bigint),
  public.activity_idea_activity_of(uuid), public.activity_idea_actor_name(),
  public.set_activity_idea_settings(text[], jsonb), public.get_activity_idea_settings(text[]),
  public.activity_idea_config_options(), public.activity_ideas_access(), public.activity_ideas_workspace(text),
  public.activity_idea_history(uuid), public.save_activity_idea(text, uuid, jsonb), public.delete_activity_idea(uuid),
  public.submit_activity_ideas(text), public.save_activity_idea_decision(uuid, text, text),
  public.release_activity_idea_decisions(text), public.activity_ideas_tracking()
  to authenticated;
