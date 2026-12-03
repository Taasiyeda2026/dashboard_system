-- Keep batch imports on the interactive account, revision and history path.
create function public.gefen_tender_2027_import(
  p_id text, p_expected_revision bigint, p_payload jsonb
)
returns public.gefen_tender_2027
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  existing public.gefen_tender_2027;
  saved public.gefen_tender_2027;
  approved jsonb;
  answer_key text;
  parts text[];
  path text[];
begin
  if auth.uid() is null or not public.gefen_tender_2027_can_access() then
    raise exception 'gefen_tender_access_required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;

  select * into existing from public.gefen_tender_2027
  where id = p_id and kind = 'program' for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if existing.revision is distinct from p_expected_revision then
    -- A stale approval cannot be recovered by PostgREST retrying the transaction.
    raise exception 'revision_conflict' using errcode = 'PT409';
  end if;

  approved := coalesce(existing.payload->'final_answers', '{}'::jsonb);
  if (p_payload->'final_answers') is distinct from (existing.payload->'final_answers') then
    raise exception 'final_answer_protected' using errcode = '22023';
  end if;
  for answer_key in select jsonb_object_keys(approved) loop
    parts := string_to_array(answer_key, '.');
    path := case
      when answer_key ~ '^association\.[0-9]+\.placeholder$'
        then array['associations', parts[2], 'answers']
      when answer_key ~ '^association\.[0-9]+\.[0-9]+$'
        then array['associations', parts[2], 'questions', parts[3]]
      else parts
    end;
    if (existing.payload #> path) is distinct from (p_payload #> path)
      or (answer_key = 'syllabus' and
        (existing.payload->'syllabus_sessions') is distinct from (p_payload->'syllabus_sessions')) then
      raise exception 'final_answer_protected' using errcode = '22023';
    end if;
  end loop;

  saved := public.gefen_tender_2027_save(p_id, p_expected_revision, p_payload, 'save_payload');
  if exists (
    select from jsonb_object_keys(approved) as keys(key)
    where not (coalesce(saved.payload->'final_answers', '{}'::jsonb) ? keys.key)
  ) then
    raise exception 'final_answer_protected' using errcode = '22023';
  end if;
  return saved;
end;
$$;

revoke all on function public.gefen_tender_2027_import(text, bigint, jsonb) from public, anon;
grant execute on function public.gefen_tender_2027_import(text, bigint, jsonb) to authenticated;
