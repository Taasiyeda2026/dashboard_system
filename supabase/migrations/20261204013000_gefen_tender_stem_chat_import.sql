-- Constrain STEM edits on the existing revision-checked import RPC.
create or replace function public.gefen_tender_2027_import(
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
  group_index integer;
  criterion_index integer;
  criterion_id integer := 0;
  group_size integer;
  old_group jsonb;
  new_group jsonb;
  old_criterion jsonb;
  new_criterion jsonb;
  column_key text;
  old_mapping jsonb;
  new_mapping jsonb;
  mapping_source text;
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

  -- Validate changes against the locked original so direct RPC calls cannot bypass the preview.
  if (p_payload->'stem_criteria') is distinct from (existing.payload->'stem_criteria')
    or (p_payload->'stem_mapping') is distinct from (existing.payload->'stem_mapping') then
    if not (existing.payload @? '$.associations[*] ? (@.code == 706 || @.code == "706")')
      or not (p_payload @? '$.associations[*] ? (@.code == 706 || @.code == "706")') then
      raise exception 'stem_basket_required' using errcode = '22023';
    end if;
    if exists (select from jsonb_object_keys(approved) as keys(key)
      where key ~ '^(stem_criteria|stem_mapping)([.]|$)')
      or exists (
        select from jsonb_array_elements(existing.payload->'associations') with ordinality a(value, idx)
        cross join lateral jsonb_array_elements(coalesce(a.value->'questions', '[]')) with ordinality q(value, idx)
        where a.value->>'code' = '706' and (q.value->>'number' = '5' or q.value->>'id' = '706.5')
          and approved ? format('association.%s.%s', a.idx - 1, q.idx - 1)
      ) then
      raise exception 'final_answer_protected' using errcode = '22023';
    end if;

    if jsonb_typeof(existing.payload->'stem_criteria') is distinct from 'array'
      or jsonb_typeof(p_payload->'stem_criteria') is distinct from 'array' then
      raise exception 'invalid_stem_criteria' using errcode = '22023';
    end if;
    if jsonb_array_length(existing.payload->'stem_criteria') <> 5
      or jsonb_array_length(p_payload->'stem_criteria') <> 5 then
      raise exception 'invalid_stem_criteria' using errcode = '22023';
    end if;
    for group_index in 0..4 loop
      old_group := existing.payload->'stem_criteria'->group_index;
      new_group := p_payload->'stem_criteria'->group_index;
      group_size := (array[4, 4, 5, 2, 3])[group_index + 1];
      if (old_group - 'criteria') is distinct from (new_group - 'criteria')
        or jsonb_typeof(old_group->'criteria') is distinct from 'array'
        or jsonb_typeof(new_group->'criteria') is distinct from 'array' then
        raise exception 'invalid_stem_criteria' using errcode = '22023';
      end if;
      if jsonb_array_length(old_group->'criteria') <> group_size
        or jsonb_array_length(new_group->'criteria') <> group_size then
        raise exception 'invalid_stem_criteria' using errcode = '22023';
      end if;

      for criterion_index in 0..(group_size - 1) loop
        criterion_id := criterion_id + 1;
        old_criterion := old_group->'criteria'->criterion_index;
        new_criterion := new_group->'criteria'->criterion_index;
        if old_criterion->>'id' is distinct from criterion_id::text
          or jsonb_typeof(new_criterion) is distinct from 'object' then
          raise exception 'invalid_stem_criteria' using errcode = '22023';
        end if;
        if old_criterion is not distinct from new_criterion then continue; end if;
        if old_criterion->'verified' = 'true'::jsonb then
          raise exception 'stem_criterion_protected' using errcode = '22023';
        end if;
        if (old_criterion - array['students', 'educators'])
          is distinct from (new_criterion - array['students', 'educators']) then
          raise exception 'invalid_stem_criteria' using errcode = '22023';
        end if;
        foreach column_key in array array['students', 'educators'] loop
          if (old_criterion->column_key) is distinct from (new_criterion->column_key)
            and (jsonb_typeof(new_criterion->column_key) is distinct from 'string'
              or char_length(new_criterion->>column_key) > 32767
              or (new_criterion->>column_key) ~ ('[' || chr(1) || '-' || chr(8)
                || chr(11) || chr(12) || chr(14) || '-' || chr(31) || ']')) then
            raise exception 'invalid_stem_criteria' using errcode = '22023';
          end if;
        end loop;
      end loop;
    end loop;

    old_mapping := existing.payload->'stem_mapping';
    new_mapping := p_payload->'stem_mapping';
    if old_mapping is distinct from new_mapping then
      mapping_source := new_mapping->>'source_url';
      if jsonb_typeof(new_mapping) is distinct from 'object'
        or (old_mapping is not null and jsonb_typeof(old_mapping) not in ('object', 'null')) then
        raise exception 'invalid_stem_mapping' using errcode = '22023';
      end if;
      if old_mapping->'verified' = 'true'::jsonb
        or (coalesce(nullif(old_mapping, 'null'::jsonb), '{}'::jsonb) - 'source_url')
          is distinct from (new_mapping - 'source_url')
        or jsonb_typeof(new_mapping->'source_url') is distinct from 'string'
        or mapping_source !~* '^https?://[^[:space:]]+$'
        or exists (
          select from jsonb_array_elements(existing.payload->'stem_criteria') as g(value)
          cross join lateral jsonb_array_elements(g.value->'criteria') as c(value)
          where g.value->>'source' is distinct from mapping_source
            or c.value->>'source' is distinct from mapping_source
        ) then
        raise exception 'invalid_stem_mapping' using errcode = '22023';
      end if;
    end if;
  end if;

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
