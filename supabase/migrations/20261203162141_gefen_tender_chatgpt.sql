-- OAuth credentials are scoped to the tender gateway and are stored as digests.
create schema gefen_tender_connector;
revoke all on schema gefen_tender_connector from public, anon, authenticated;
create table gefen_tender_connector.grants (
  code_digest bytea primary key,
  actor uuid not null,
  challenge text not null,
  redirect_uri text not null,
  code_expires_at timestamptz not null,
  token_digest bytea unique,
  token_expires_at timestamptz
);
alter table gefen_tender_connector.grants enable row level security;
create index on gefen_tender_connector.grants (actor);

create function gefen_tender_connector.allowed_redirect(uri text) returns boolean
language sql immutable set search_path = pg_catalog as $$
  select coalesce(uri in (
    'https://chatgpt.com/connector_platform_oauth_redirect',
    'https://chat.openai.com/connector_platform_oauth_redirect'
  ), false)
$$;

create function gefen_tender_connector.can_access(actor uuid) returns boolean
language sql stable security definer set search_path = pg_catalog as $$
  select exists (
    select 1 from public.users u
    where u.auth_user_id = actor and u.is_active is true
      and (u.role = 'admin' or (u.user_id = '3030' and u.role = 'business_development_manager'))
  )
$$;

create function public.gefen_tender_connector_authorize(p_challenge text, p_redirect_uri text)
returns text language plpgsql security definer set search_path = pg_catalog as $$
declare
  code text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  if auth.uid() is null or auth.jwt()->>'client_id' is not null
      or not public.gefen_tender_2027_can_access() then
    raise exception 'tender_human_session_required' using errcode = '42501';
  end if;
  if p_challenge is null or p_challenge !~ '^[A-Za-z0-9_-]{43}$'
      or not gefen_tender_connector.allowed_redirect(p_redirect_uri) then
    raise exception 'invalid_authorization_request' using errcode = '22023';
  end if;
  delete from gefen_tender_connector.grants
    where actor = auth.uid()
      and coalesce(token_expires_at, code_expires_at) <= now();
  insert into gefen_tender_connector.grants
    (code_digest, actor, challenge, redirect_uri, code_expires_at)
  values (extensions.digest(code, 'sha256'), auth.uid(), p_challenge, p_redirect_uri, now() + interval '2 minutes');
  return code;
end
$$;

create function public.gefen_tender_connector_revoke()
returns void language plpgsql security definer set search_path = pg_catalog as $$
begin
  if auth.uid() is null or auth.jwt()->>'client_id' is not null then
    raise exception 'tender_human_session_required' using errcode = '42501';
  end if;
  delete from gefen_tender_connector.grants where actor = auth.uid();
end
$$;

create function public.gefen_tender_connector_exchange(p_code text, p_verifier text, p_redirect_uri text)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  token text := 'gft_' || encode(extensions.gen_random_bytes(32), 'hex');
begin
  if p_code is null or p_code !~ '^[a-f0-9]{64}$'
    or p_verifier is null or p_verifier !~ '^[A-Za-z0-9._~-]{43,128}$'
    or not gefen_tender_connector.allowed_redirect(p_redirect_uri) then
    raise exception 'invalid_grant' using errcode = '22023';
  end if;
  update gefen_tender_connector.grants g
    set token_digest = extensions.digest(token, 'sha256'), token_expires_at = now() + interval '8 hours'
    where code_digest = extensions.digest(p_code, 'sha256')
      and g.redirect_uri = p_redirect_uri and g.token_digest is null and g.code_expires_at > now()
      and g.challenge = rtrim(translate(encode(extensions.digest(p_verifier, 'sha256'), 'base64'), '+/', '-_'), '=')
      and gefen_tender_connector.can_access(g.actor);
  if not found then raise exception 'invalid_grant' using errcode = '22023'; end if;
  return jsonb_build_object('access_token', token, 'token_type', 'Bearer', 'expires_in', 28800, 'scope', 'tender');
end
$$;

create function gefen_tender_connector.actor_for_token(token text)
returns uuid language plpgsql security definer set search_path = pg_catalog as $$
declare
  authorized_actor uuid;
begin
  if token is not null and token ~ '^gft_[a-f0-9]{64}$' then
    select g.actor into authorized_actor from gefen_tender_connector.grants g
    where token_digest = extensions.digest(token, 'sha256') and token_expires_at > now()
      and gefen_tender_connector.can_access(g.actor)
    for share;
  end if;
  if authorized_actor is null then
    raise exception 'invalid_tender_token' using errcode = '42501';
  end if;
  return authorized_actor;
end
$$;

-- A non-login, non-BYPASSRLS role can touch only this tender table. Gateway
-- functions validate the credential before setting the actor for RLS and audit.
create role gefen_tender_connector_runtime nologin noinherit nobypassrls;
grant gefen_tender_connector_runtime to postgres;
grant usage on schema public, gefen_tender_connector to gefen_tender_connector_runtime;
grant execute on function gefen_tender_connector.actor_for_token(text) to gefen_tender_connector_runtime;
grant select, update (payload, revision, updated_at) on public.gefen_tender_2027 to gefen_tender_connector_runtime;
create policy gefen_connector_read on public.gefen_tender_2027 for select to gefen_tender_connector_runtime
  using (nullif(current_setting('gefen_tender_connector.actor', true), '') is not null);
create policy gefen_connector_update on public.gefen_tender_2027 for update to gefen_tender_connector_runtime
  using (nullif(current_setting('gefen_tender_connector.actor', true), '') is not null)
  with check (nullif(current_setting('gefen_tender_connector.actor', true), '') is not null);

create function public.gefen_tender_connector_read(p_token text, p_id text default null, p_after text default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  result jsonb;
begin
  perform set_config('gefen_tender_connector.actor', gefen_tender_connector.actor_for_token(p_token)::text, true);
  if p_id is null then
    select coalesce(jsonb_agg(to_jsonb(r) order by r.id), '[]') into result
    from (select id, kind, title, revision, updated_at from public.gefen_tender_2027
          where p_after is null or id > p_after order by id limit 51) r;
    result := jsonb_build_object(
      'records', (select coalesce(jsonb_agg(value order by ord), '[]') from jsonb_array_elements(result)
                  with ordinality as records(value, ord) where ord <= 50),
      'nextCursor', case when jsonb_array_length(result) > 50 then result->49->>'id' end);
  else
    select to_jsonb(r) into result from public.gefen_tender_2027 r where id = p_id;
    if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  end if;
  perform set_config('gefen_tender_connector.actor', '', true);
  return result;
end
$$;

create function public.gefen_tender_connector_save(
  p_token text, p_id text, p_revision bigint, p_operation text, p_items jsonb
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  row_before public.gefen_tender_2027;
  row_after public.gefen_tender_2027;
  payload_next jsonb;
  item jsonb;
  key text;
  path text[];
  parts text[];
  field text;
  value jsonb;
  items jsonb;
  changed jsonb := '{}'::jsonb;
begin
  perform set_config('gefen_tender_connector.actor', gefen_tender_connector.actor_for_token(p_token)::text, true);
  if octet_length(p_items::text) > 262144 or jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  select * into row_before from public.gefen_tender_2027 where id = p_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if row_before.revision is distinct from p_revision then
    perform set_config('gefen_tender_connector.actor', '', true);
    -- PostgREST automatically retries SQLSTATE 40001. A stale client revision
    -- cannot become current on retry, so return an explicit business conflict.
    return jsonb_build_object('ok', false, 'error', 'revision_conflict',
      'currentRevision', row_before.revision);
  end if;
  payload_next := row_before.payload;
  if p_operation = 'drafts' and row_before.kind = 'program' then
    for item in select * from jsonb_array_elements(p_items) loop
      key := item->>'key';
      value := item->'answer';
      if jsonb_typeof(item) is distinct from 'object' or key is null or changed ? key
        or (item - 'key' - 'answer' - 'answer_extra') <> '{}'::jsonb
        or coalesce(jsonb_typeof(value), '') not in ('string', 'array')
        or (jsonb_typeof(value) = 'array' and exists (
          select from jsonb_array_elements(case when jsonb_typeof(value) = 'array' then value else '[]' end) v
          where jsonb_typeof(v) <> 'string'
        )) then
        raise exception 'invalid_draft' using errcode = '22023';
      end if;
      if coalesce(payload_next->'final_answers', '{}') ? key then
        raise exception 'final_answer_protected' using errcode = '22023', detail = key;
      end if;
      parts := string_to_array(key, '.');
      if key ~ '^details\.(name|domain|topic|secondary|audience|type|summary|goal|ministry|sector|supervision|education|emergency|mode|skills|research)$' then
        path := parts;
        if payload_next->'details' is null or payload_next->'details' = 'null'::jsonb then
          payload_next := jsonb_set(payload_next, '{details}', '{}'::jsonb);
        elsif jsonb_typeof(payload_next->'details') <> 'object' then
          raise exception 'invalid_details' using errcode = '22023';
        end if;
      elsif key in ('syllabus','experience','recommendations','developers','operators') then
        path := array[key];
        if jsonb_typeof(value) <> 'string' then raise exception 'invalid_draft' using errcode = '22023'; end if;
      elsif key ~ '^association\.(0|[1-9][0-9]{0,5})\.placeholder$' then
        path := array['associations', parts[2]];
        if jsonb_typeof(payload_next #> path) is distinct from 'object'
          or coalesce(jsonb_array_length(case when jsonb_typeof(payload_next #> (path || 'questions'::text)) = 'array'
            then payload_next #> (path || 'questions'::text) end), 0) <> 0
          or jsonb_typeof(value) <> 'string' or item ? 'answer_extra' then
          raise exception 'unknown_question' using errcode = '22023', detail = key;
        end if;
        path := path || 'answers'::text;
      elsif key ~ '^association\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$' then
        path := array['associations', parts[2], 'questions', parts[3]];
        if jsonb_typeof(payload_next #> path) is distinct from 'object' then
          raise exception 'unknown_question' using errcode = '22023', detail = key;
        end if;
        if item ? 'answer_extra' then
          if jsonb_typeof(item->'answer_extra') <> 'string' then raise exception 'invalid_draft' using errcode = '22023'; end if;
          payload_next := jsonb_set(payload_next, path || 'answer_extra'::text, item->'answer_extra');
        end if;
        path := path || 'answer'::text;
      else
        raise exception 'unknown_question' using errcode = '22023', detail = key;
      end if;
      if parts[1] <> 'association' and item ? 'answer_extra' then
        raise exception 'invalid_draft' using errcode = '22023';
      end if;
      payload_next := jsonb_set(payload_next, path, value);
      changed := changed || jsonb_build_object(key, item - 'key');
    end loop;
  elsif p_operation in ('knowledge', 'historical', 'unassigned_knowledge') then
    field := case p_operation when 'knowledge' then 'knowledge_items'
      when 'historical' then 'historical_answers' else 'unassigned_knowledge_items' end;
    if (p_operation = 'unassigned_knowledge' and row_before.kind <> 'administrative')
        or (p_operation <> 'unassigned_knowledge' and row_before.kind <> 'program') then
      raise exception 'invalid_record_kind' using errcode = '22023';
    end if;
    items := coalesce(payload_next->field, '[]');
    for item in select * from jsonb_array_elements(p_items) loop
      key := item->>'id';
      if jsonb_typeof(item) is distinct from 'object' or key is null or key !~ '^[A-Za-z0-9_-]{1,100}$'
        or (p_operation = 'historical' and (
          jsonb_typeof(item->'answer') is distinct from 'string' or coalesce(btrim(item->>'answer'), '') = ''
          or (coalesce(btrim(item->>'question_id'), '') = '' and coalesce(btrim(item->>'original_question'), '') = '')
        ))
        or (p_operation <> 'historical' and (
          jsonb_typeof(item->'content') is distinct from 'string' or coalesce(btrim(item->>'content'), '') = ''
        )) then
        raise exception 'invalid_append_item' using errcode = '22023';
      end if;
      if exists (select from jsonb_array_elements(items) existing where existing->>'id' = key) then
        if not exists (select from jsonb_array_elements(items) existing where existing = item) then
          raise exception 'duplicate_item_id' using errcode = '22023', detail = key;
        end if;
      else
        items := items || jsonb_build_array(item);
        changed := changed || jsonb_build_object(key, item);
      end if;
    end loop;
    if changed <> '{}'::jsonb then payload_next := jsonb_set(payload_next, array[field], items); end if;
  else
    raise exception 'invalid_operation' using errcode = '22023';
  end if;
  row_after := row_before;
  if payload_next is distinct from row_before.payload then
    update public.gefen_tender_2027 set payload = payload_next,
      revision = row_before.revision + 1, updated_at = now()
    where id = p_id returning * into row_after;
  end if;
  perform set_config('gefen_tender_connector.actor', '', true);
  return jsonb_build_object('ok', true, 'saved', row_after.revision <> row_before.revision,
    'id', row_after.id, 'revision', row_after.revision, 'updated_at', row_after.updated_at, 'values', changed);
end
$$;

-- Keep the existing history trigger and record the verified consenting user
-- for connector mutations and auth.uid() for dashboard mutations.
create or replace function public.gefen_tender_2027_capture_history()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  if old.payload is distinct from new.payload then
    insert into public.gefen_tender_2027_history(
      record_id, area, previous_value, next_value, previous_exists, next_exists, changed_by, revision
    )
    select new.id, key, old.payload->key, new.payload->key, old.payload ? key, new.payload ? key,
      coalesce(auth.uid(), nullif(current_setting('gefen_tender_connector.actor', true), '')::uuid), new.revision
    from jsonb_object_keys(old.payload || new.payload) keys(key)
    where (old.payload->key) is distinct from (new.payload->key)
      or (old.payload ? key) is distinct from (new.payload ? key);
  end if;
  return new;
end
$$;

grant create on schema public to gefen_tender_connector_runtime;
alter function public.gefen_tender_connector_read(text, text, text) owner to gefen_tender_connector_runtime;
alter function public.gefen_tender_connector_save(text, text, bigint, text, jsonb) owner to gefen_tender_connector_runtime;
revoke create on schema public from gefen_tender_connector_runtime;

revoke all on all functions in schema gefen_tender_connector from public, anon, authenticated;
revoke all on function public.gefen_tender_connector_authorize(text, text),
  public.gefen_tender_connector_revoke(), public.gefen_tender_connector_exchange(text, text, text),
  public.gefen_tender_connector_read(text, text, text),
  public.gefen_tender_connector_save(text, text, bigint, text, jsonb)
from public, anon, authenticated, service_role;
grant execute on function public.gefen_tender_connector_authorize(text, text),
  public.gefen_tender_connector_revoke() to authenticated;
-- These endpoints require proof of possession (one-time PKCE code or scoped
-- bearer). The anonymous role gains no direct table or human RPC access.
grant execute on function public.gefen_tender_connector_exchange(text, text, text),
  public.gefen_tender_connector_read(text, text, text),
  public.gefen_tender_connector_save(text, text, bigint, text, jsonb) to anon;
