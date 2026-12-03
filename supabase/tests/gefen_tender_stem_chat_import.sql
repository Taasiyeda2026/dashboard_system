-- Run against an isolated local PostgreSQL/Supabase database.
begin;

insert into public.users (user_id, auth_user_id, role, is_active) values
  ('stem-import-admin', '00000000-0000-4000-8000-000000000111', 'admin', true),
  ('stem-import-viewer', '00000000-0000-4000-8000-000000000112', 'viewer', true);

with groups as (
  select idx, jsonb_build_object(
    'group', 'synthetic ' || idx, 'minimum', 1, 'source', 'https://example.test/151',
    'criteria', (
      select jsonb_agg(jsonb_build_object(
        'id', criterion_id, 'source', 'https://example.test/151', 'label', 'synthetic',
        'students', 'old', 'educators', 'preserve', 'verified', criterion_id = 2
      ) order by criterion_id)
      from generate_series(first_id, last_id) criterion_id
    )
  ) value
  from (values (0, 1, 4), (1, 5, 8), (2, 9, 13), (3, 14, 15), (4, 16, 18))
    as ranges(idx, first_id, last_id)
)
insert into public.gefen_tender_2027 (id, kind, title, payload)
select 'stem-import-fixture', 'program', 'Synthetic STEM program', jsonb_build_object(
  'stem_criteria', jsonb_agg(value order by idx),
  'stem_mapping', '{"verified":false,"notes":"preserve"}'::jsonb,
  'associations', '[{"code":"706","questions":[{"id":"706.5","number":5,"answer":"draft"}]}]'::jsonb,
  'final_answers', '{}'::jsonb
) from groups;

insert into public.gefen_tender_2027 (id, kind, title, payload)
select 'stem-import-other-basket', kind, title, jsonb_set(payload, '{associations,0,code}', '112')
from public.gefen_tender_2027 where id = 'stem-import-fixture';

set local role authenticated;
do $$
declare
  prior public.gefen_tender_2027;
  accepted public.gefen_tender_2027;
  actor uuid := '00000000-0000-4000-8000-000000000111';
  proposal jsonb;
  invalid record;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000112', true);
  begin
    perform public.gefen_tender_2027_import('stem-import-fixture', 0, '{}');
    raise exception 'viewer was allowed to import';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', actor::text, true);
  select * into strict prior from public.gefen_tender_2027 where id = 'stem-import-fixture';
  for invalid in select * from (values
    ('{stem_criteria,0,criteria,1,students}'::text[], '"tampered"'::jsonb, 'stem_criterion_protected'),
    ('{stem_criteria,0,criteria,0,verified}', 'true', 'invalid_stem_criteria'),
    ('{stem_criteria,0,criteria,0,id}', '18', 'invalid_stem_criteria'),
    ('{stem_criteria,0,criteria,0,students}', 'null', 'invalid_stem_criteria'),
    ('{stem_criteria,0,criteria}', '[]', 'invalid_stem_criteria'),
    ('{stem_mapping,verified}', 'true', 'invalid_stem_mapping'),
    ('{stem_mapping,source_url}', '"https://example.test/other"', 'invalid_stem_mapping')
  ) as cases(path, value, expected_error) loop
    begin
      perform public.gefen_tender_2027_import(prior.id, 0, jsonb_set(prior.payload, invalid.path, invalid.value));
      raise exception 'invalid change was saved %', invalid.path;
    exception when invalid_parameter_value then
      if sqlerrm <> invalid.expected_error then raise; end if;
    end;
  end loop;

  proposal := jsonb_set(prior.payload, '{stem_criteria,0,criteria,0,students}', '"תשובה للطلاب"');
  proposal := jsonb_set(proposal, '{stem_criteria,4,criteria,2,educators}', '"תשובה לצוותי חינוך"');
  proposal := jsonb_set(proposal, '{stem_mapping,source_url}', '"https://example.test/151"');

  begin
    perform public.gefen_tender_2027_import('stem-import-other-basket', 0, proposal);
    raise exception 'STEM import allowed for a program from another basket';
  exception when invalid_parameter_value then
    if sqlerrm <> 'stem_basket_required' then raise; end if;
  end;

  accepted := public.gefen_tender_2027_import(prior.id, 0, proposal);
  if accepted.revision <> 1 or accepted.payload is distinct from proposal
    or not exists (select from public.gefen_tender_2027 where id = prior.id and revision = 1 and payload = proposal) then
    raise exception 'STEM readback mismatch';
  end if;
  if (select count(*) from public.gefen_tender_2027_history
      where record_id = prior.id and revision = 1 and changed_by = actor
        and area in ('stem_criteria', 'stem_mapping')) <> 2 then
    raise exception 'STEM audit entries missing';
  end if;

  begin
    perform public.gefen_tender_2027_import(prior.id, 0, proposal);
    raise exception 'stale STEM import accepted';
  exception when sqlstate 'PT409' then null;
  end;

  proposal := jsonb_set(proposal, '{final_answers}', '{"association.0.0":{"text":"draft","token":"fixture-approval"}}');
  accepted := public.gefen_tender_2027_save(prior.id, 1, proposal, 'save_payload');
  begin
    perform public.gefen_tender_2027_import(prior.id, 2,
      jsonb_set(accepted.payload, '{stem_criteria,0,criteria,0,students}', '"changed after approval"'));
    raise exception 'approved STEM submission modified';
  exception when invalid_parameter_value then
    if sqlerrm <> 'final_answer_protected' then raise; end if;
  end;
end;
$$;
rollback;
