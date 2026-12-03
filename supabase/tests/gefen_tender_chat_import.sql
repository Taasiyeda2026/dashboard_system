-- Runs against the synthetic local tender fixture only.
begin;

insert into public.users (user_id, auth_user_id, role, is_active) values
  ('chat-import-admin', '00000000-0000-4000-8000-000000000101', 'admin', true),
  ('chat-import-viewer', '00000000-0000-4000-8000-000000000102', 'viewer', true);

insert into public.gefen_tender_2027 (id, kind, title, payload) values (
  'chat-import-fixture', 'program', 'Synthetic tender program',
  '{
    "details":{"summary":"old"},
    "associations":[{"code":106,"questions":[{"answer":"approved","answer_extra":"keep"},{"answer":"old draft"}]}],
    "final_answers":{"association.0.0":{"text":"approved","token":"fixture-token","legacy":false,"approved_at":"2026-12-01T00:00:00Z"}}
  }'
);

set local role authenticated;
do $$
declare
  row_before public.gefen_tender_2027;
  accepted public.gefen_tender_2027;
  payload_next jsonb;
  actor uuid := '00000000-0000-4000-8000-000000000101';
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000102', true);
  begin
    perform public.gefen_tender_2027_import('chat-import-fixture', 0, '{}');
    raise exception 'expected permission denial';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', actor::text, true);
  select * into strict row_before from public.gefen_tender_2027 where id = 'chat-import-fixture';

  begin
    perform public.gefen_tender_2027_import(row_before.id, 0,
      jsonb_set(row_before.payload, '{associations,0,questions,0,answer_extra}', '"changed"'));
    raise exception 'expected protection for approved supplementary text';
  exception when invalid_parameter_value then
    if sqlerrm <> 'final_answer_protected' then raise; end if;
  end;

  payload_next := jsonb_set(row_before.payload, '{associations,0,questions,1,answer}', '"new draft"');
  payload_next := jsonb_set(payload_next, '{details,summary}', '"new summary"');
  payload_next := jsonb_set(payload_next, '{syllabus_sessions}', '[{"topic":"Synthetic","content":"Meeting content"}]');
  accepted := public.gefen_tender_2027_import(row_before.id, 0, payload_next);
  if accepted.revision <> 1 or accepted.payload is distinct from payload_next then
    raise exception 'saved result does not match approved import';
  end if;
  if not exists (select from public.gefen_tender_2027
      where id = row_before.id and revision = 1 and payload = payload_next) then
    raise exception 'failed independent readback';
  end if;
  if (select count(*) from public.gefen_tender_2027_history
      where record_id = row_before.id and revision = 1 and changed_by = actor
        and area in ('details', 'associations', 'syllabus_sessions')) <> 3 then
    raise exception 'expected one history entry per changed area and authenticated actor';
  end if;
  begin
    perform public.gefen_tender_2027_import(row_before.id, 0, payload_next);
    raise exception 'expected revision conflict';
  exception when serialization_failure then null;
  end;
end;
$$;

rollback;
