-- Normalize existing active clients once. Contact IDs, details and historical
-- activities remain untouched. No activity, proposal or contact is inserted.
do $$
begin
  -- Serialize against concurrent catalog edits for the duration of this repair.
  lock table public.contacts_schools, public.schools in share row exclusive mode;

  create temporary table client_institution_links on commit drop as
  with aliases(alias, canonical) as (values
    ('ינוח-ג''ת','יאנוח-ג''ת'), ('מג''ד אלכרום','מג''ד אל-כרום'),
    ('מע''אר','מגאר'), ('נהריה','נהרייה'), ('קרית שמונה','קריית שמונה')
  ), candidates as (
    select c.id contact_id, c.semel_mosad, btrim(c.school) school_name,
           a.id authority_id, a.authority_name
    from public.contacts_schools c
    join public.contacts_unified_view v on v.source_table='contacts_schools'
      and v.source_id=c.id::text and v.client_type='school'
    left join aliases x on x.alias=btrim(c.authority)
    join public.authorities a on a.active='yes' and
      (a.id=c.authority_id or (c.authority_id is null and a.authority_name=coalesce(x.canonical,btrim(c.authority))))
    where c.school_id is null and c.semel_mosad between 100000 and 999999
      and nullif(btrim(c.school),'') is not null
      and not public.client_contact_archived('contacts_schools:'||c.id)
  )
  select distinct c.* from candidates c
  where not exists (select from candidates d where d.semel_mosad=c.semel_mosad
    and (d.authority_id,d.school_name) is distinct from (c.authority_id,c.school_name))
    and not exists (select from public.schools s where s.authority_id=c.authority_id
      and btrim(s.school_name)=c.school_name and s.semel_mosad<>c.semel_mosad);

  -- Only the missing catalog identity is materialized. Reuse an existing
  -- institution by its unique ministry code, never by display name.
  insert into public.schools(semel_mosad,school_name,authority_id,authority,active)
    select distinct semel_mosad,school_name,authority_id,authority_name,'yes'
    from client_institution_links l
    where not exists (select from public.schools s where s.semel_mosad=l.semel_mosad)
    on conflict (semel_mosad) do nothing;

  if exists (select from client_institution_links) then
    update public.contacts_schools c set school_id=s.id, authority_id=s.authority_id
    from client_institution_links l join public.schools s
      on s.semel_mosad=l.semel_mosad and s.authority_id=l.authority_id and s.active='yes'
    where c.id=l.contact_id and c.school_id is null and c.semel_mosad=s.semel_mosad;
    if exists (select from client_institution_links l join public.contacts_schools c on c.id=l.contact_id
      left join public.schools s on s.id=c.school_id and s.semel_mosad=l.semel_mosad and s.authority_id=l.authority_id
      where s.id is null) then
      raise exception 'incomplete_client_institution_link';
    end if;
  end if;
  drop table client_institution_links;
end $$;
