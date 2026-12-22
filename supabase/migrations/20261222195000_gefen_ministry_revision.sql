-- Keep the old answers and their approvals outside the write set.
create or replace function public.gefen_tender_2027_save_ministry(
  p_id text, p_expected_revision bigint, p_payload jsonb
) returns public.gefen_tender_2027
language plpgsql security definer set search_path = ''
as $$
declare
  r public.gefen_tender_2027;
  prior jsonb;
  incoming jsonb := p_payload->'ministry_20261222';
  k text;
  v jsonb;
begin
  if auth.uid() is null or public.gefen_tender_2027_can_access() is not true then
    raise exception 'gefen_tender_access_required' using errcode='42501';
  end if;
  select * into strict r from public.gefen_tender_2027 where id=p_id and kind='program' for update;
  if r.revision is distinct from p_expected_revision then
    raise exception 'revision_conflict' using errcode='40001';
  end if;
  prior := coalesce(r.payload->'ministry_20261222','{}'::jsonb);
  if jsonb_typeof(incoming) is distinct from 'object' or
     not (incoming ?& array(select jsonb_object_keys(prior))) then
    raise exception 'missing_ministry_records';
  end if;
  for k,v in select * from jsonb_each(incoming) loop
    if k !~ '^(105|112|114|708|709|stem)[.][1-9][0-9]?$'
      or jsonb_typeof(v->'answer') is distinct from 'string'
      or jsonb_typeof(v->'history') is distinct from 'array'
      or not ((v->'history') @> coalesce(prior->k->'history','[]'::jsonb)) then
      raise exception 'invalid_ministry_record';
    end if;
    if prior->k->>'approvedAt' is not null and prior->k is distinct from v and
       (v->>'approvedAt' is not null or not ((v->'history') @> jsonb_build_array((prior->k)-'history'))) then
      raise exception 'approved_version_must_be_preserved';
    end if;
  end loop;
  update public.gefen_tender_2027
    set payload=jsonb_set(r.payload,'{ministry_20261222}',incoming),
        revision=r.revision+1, updated_at=now()
    where id=p_id returning * into r;
  return r;
end;
$$;
revoke all on function public.gefen_tender_2027_save_ministry(text,bigint,jsonb) from public,anon;
grant execute on function public.gefen_tender_2027_save_ministry(text,bigint,jsonb) to authenticated;
