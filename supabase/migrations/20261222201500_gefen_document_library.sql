-- Immutable, content-addressed files. No API role receives access to tables or the schema.
create schema if not exists gefen_documents;
revoke all on schema gefen_documents from public, anon, authenticated, service_role;
create table gefen_documents.content (
  digest text primary key,
  bytes bytea not null,
  check (octet_length(bytes) between 1 and 7340032 and digest=encode(sha256(bytes),'hex'))
);
create table gefen_documents.library (
  edition text not null,
  path text not null check (path !~ '(^/|(^|/)\.\.(/|$)|[[:cntrl:]])'),
  digest text not null references gefen_documents.content(digest),
  program_ids text[] not null,
  question_ids text[] not null,
  status text not null,
  revisions jsonb not null,
  created_at timestamptz not null default now(),
  primary key(edition,path)
);
alter table gefen_documents.content enable row level security;
alter table gefen_documents.library enable row level security;
revoke all on all tables in schema gefen_documents from public, anon, authenticated, service_role;

create function public.gefen_tender_file_index()
returns table(edition text, path text, digest text, program_ids text[], question_ids text[],
              status text, revisions jsonb, created_at timestamptz, size_bytes integer)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or public.gefen_tender_2027_can_access() is not true then
    raise exception 'gefen_tender_access_required' using errcode='42501';
  end if;
  return query select l.edition,l.path,l.digest,l.program_ids,l.question_ids,l.status,
    l.revisions,l.created_at,octet_length(c.bytes)
    from gefen_documents.library l join gefen_documents.content c on c.digest=l.digest
    order by l.created_at desc,l.path;
end;
$$;
create function public.gefen_tender_file_download(p_digests text[])
returns table(digest text, body text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or public.gefen_tender_2027_can_access() is not true then
    raise exception 'gefen_tender_access_required' using errcode='42501';
  end if;
  if cardinality(p_digests) not between 1 and 12 then
    raise exception 'invalid_file_count' using errcode='22023';
  end if;
  return query select c.digest,replace(encode(c.bytes,'base64'),chr(10),'')
    from gefen_documents.content c where c.digest=any(p_digests)
    and exists(select 1 from gefen_documents.library l where l.digest=c.digest);
end;
$$;
revoke all on function public.gefen_tender_file_index(),public.gefen_tender_file_download(text[]) from public, anon;
grant execute on function public.gefen_tender_file_index(),public.gefen_tender_file_download(text[]) to authenticated;
