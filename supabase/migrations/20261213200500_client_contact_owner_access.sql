create or replace function public.can_manage_client_contacts() returns boolean language sql stable security invoker set search_path = '' as $$ select coalesce(auth.uid() in ('e9ca304a-4e66-4774-830e-14f1318c4908'::uuid,'aa746ea4-d93e-4df6-bee8-28a87241b68b'::uuid),false) $$;
revoke all on function public.can_manage_client_contacts() from public;
grant execute on function public.can_manage_client_contacts() to authenticated;
create policy client_contact_owners_insert on public.contacts_schools as restrictive for INSERT to authenticated  with check (public.can_manage_client_contacts());
create policy client_contact_owner_allow_insert on public.contacts_schools for INSERT to authenticated  with check (public.can_manage_client_contacts());
create policy client_contact_owners_update on public.contacts_schools as restrictive for UPDATE to authenticated using (public.can_manage_client_contacts()) with check (public.can_manage_client_contacts());
create policy client_contact_owner_allow_update on public.contacts_schools for UPDATE to authenticated using (public.can_manage_client_contacts()) with check (public.can_manage_client_contacts());
create policy client_contact_owners_delete on public.contacts_schools as restrictive for DELETE to authenticated using (public.can_manage_client_contacts()) ;
create policy client_contact_owner_allow_delete on public.contacts_schools for DELETE to authenticated using (public.can_manage_client_contacts()) ;
grant update (recipient_name,recipient_email,recipient_mobile), delete on public.finance_school_invoice_recipients to authenticated;
create policy client_recipient_owners_update on public.finance_school_invoice_recipients for update to authenticated using (public.can_manage_client_contacts()) with check (public.can_manage_client_contacts());
create policy client_recipient_owners_delete on public.finance_school_invoice_recipients for delete to authenticated using (public.can_manage_client_contacts());
create or replace function public.manage_client_invoice_recipient(p_school_id bigint,p_action text,p_name text default null,p_mobile text default null,p_email text default null) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_row public.finance_school_invoice_recipients%rowtype;
begin
 if not public.can_manage_client_contacts() then raise exception 'client_contact_write_not_allowed' using errcode='42501'; end if;
 if p_action='update' then
 if nullif(btrim(p_name),'') is null or nullif(btrim(p_email),'') is null then raise exception 'recipient_name_and_email_required'; end if;
 update public.finance_school_invoice_recipients set recipient_name=btrim(p_name),recipient_email=btrim(p_email),recipient_mobile=nullif(btrim(p_mobile),'') where school_id=p_school_id and contact_id is null returning * into v_row;
 elsif p_action='delete' then
 delete from public.finance_school_invoice_recipients where school_id=p_school_id and contact_id is null returning * into v_row;
 else raise exception 'unsupported_action'; end if;
 if not found then raise exception 'recipient_not_found_or_linked'; end if;
 return to_jsonb(v_row);
end $$;
revoke all on function public.manage_client_invoice_recipient(bigint,text,text,text,text) from public;
grant execute on function public.manage_client_invoice_recipient(bigint,text,text,text,text) to authenticated;
CREATE OR REPLACE FUNCTION public.apply_contact_import_batch(p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r public.contact_import_rows%rowtype;
  s public.schools%rowtype;
  c public.contacts_schools%rowtype;
  v_contact_id bigint;
  v_primary_email text;
  v_existing_contact_count integer;
  v_mobile_conflict boolean;
  v_email text;
  v_action text;
  v_created boolean;
  v_summary jsonb;
  v_school_found boolean;
  v_source_authority_id bigint;
  v_source_mobile text;
begin
  if not public.can_manage_client_contacts() then raise exception 'client_contact_write_not_allowed' using errcode = '42501'; end if;
  if not exists (
    select 1
    from public.contact_import_batches b
    where b.id = p_batch_id
  ) then
    raise exception 'contact import batch % not found', p_batch_id;
  end if;

  update public.contact_import_batches
  set status = 'applying'
  where id = p_batch_id;

  for r in
    select *
    from public.contact_import_rows
    where batch_id = p_batch_id
      and action = 'pending'
    order by source_row
  loop
    select *
    into s
    from public.schools
    where semel_mosad = r.semel_mosad
    order by id
    limit 1;

    v_school_found := found;
    v_primary_email := public.choose_contact_primary_email(
      r.source_emails,
      r.semel_mosad
    );
    v_source_mobile := nullif(
      btrim(split_part(coalesce(r.source_mobile, ''), '|', 1)),
      ''
    );
    v_created := false;
    v_mobile_conflict := false;
    v_contact_id := null;

    if v_school_found then
      select cs.*
      into c
      from public.contacts_schools cs
      where (cs.school_id = s.id or cs.semel_mosad = s.semel_mosad)
        and public.normalize_contact_name(cs.contact_name)
            = public.normalize_contact_name(r.source_contact_name)
      order by
        case
          when lower(btrim(coalesce(cs.active, 'yes')))
               in ('yes', 'פעיל', 'true', '1') then 0
          else 1
        end,
        (
          case when nullif(btrim(coalesce(cs.mobile, '')), '') is not null then 1 else 0 end
          + case when nullif(btrim(coalesce(cs.email, '')), '') is not null then 1 else 0 end
        ) desc,
        cs.id desc
      limit 1;
    else
      select cs.*
      into c
      from public.contacts_schools cs
      where cs.semel_mosad = r.semel_mosad
        and public.normalize_contact_name(cs.contact_name)
            = public.normalize_contact_name(r.source_contact_name)
      order by
        case
          when lower(btrim(coalesce(cs.active, 'yes')))
               in ('yes', 'פעיל', 'true', '1') then 0
          else 1
        end,
        (
          case when nullif(btrim(coalesce(cs.mobile, '')), '') is not null then 1 else 0 end
          + case when nullif(btrim(coalesce(cs.email, '')), '') is not null then 1 else 0 end
        ) desc,
        cs.id desc
      limit 1;
    end if;

    if found then
      v_contact_id := c.id;
      v_action := 'updated_existing';

      if nullif(btrim(coalesce(c.mobile, '')), '') is null
         and v_source_mobile is not null then
        update public.contacts_schools
        set mobile = v_source_mobile
        where id = v_contact_id;
      elsif nullif(btrim(coalesce(c.mobile, '')), '') is not null
         and v_source_mobile is not null
         and regexp_replace(c.mobile, '\D', '', 'g')
             is distinct from regexp_replace(v_source_mobile, '\D', '', 'g') then
        v_mobile_conflict := true;
      end if;

      if public.normalize_contact_email(c.email) = ''
         and coalesce(v_primary_email, '') <> '' then
        update public.contacts_schools
        set email = v_primary_email
        where id = v_contact_id;
      end if;

    elsif v_school_found
       and public.normalize_contact_name(s.principal_name) <> ''
       and public.normalize_contact_name(s.principal_name)
           = public.normalize_contact_name(r.source_contact_name) then
      insert into public.contacts_schools (
        authority,
        school,
        contact_name,
        contact_role,
        mobile,
        email,
        active,
        client_type,
        client_name,
        semel_mosad,
        school_id,
        authority_id
      )
      values (
        s.authority,
        s.school_name,
        s.principal_name,
        'מנהל/ת בית ספר',
        v_source_mobile,
        nullif(v_primary_email, ''),
        'yes',
        'school',
        s.school_name,
        s.semel_mosad,
        s.id,
        s.authority_id
      )
      on conflict (authority, school, contact_name)
      do update set
        school_id = excluded.school_id,
        authority_id = excluded.authority_id,
        semel_mosad = excluded.semel_mosad,
        mobile = coalesce(
          nullif(public.contacts_schools.mobile, ''),
          excluded.mobile
        ),
        email = coalesce(
          nullif(public.contacts_schools.email, ''),
          excluded.email
        ),
        active = coalesce(
          nullif(public.contacts_schools.active, ''),
          excluded.active
        )
      returning id into v_contact_id;

      v_action := 'created_from_principal';
      v_created := true;

    elsif v_school_found then
      select count(*)
      into v_existing_contact_count
      from public.contacts_schools cs
      where cs.school_id = s.id
         or cs.semel_mosad = s.semel_mosad;

      if v_existing_contact_count = 0 then
        insert into public.contacts_schools (
          authority,
          school,
          contact_name,
          contact_role,
          mobile,
          email,
          active,
          client_type,
          client_name,
          semel_mosad,
          school_id,
          authority_id
        )
        values (
          s.authority,
          s.school_name,
          r.source_contact_name,
          null,
          v_source_mobile,
          nullif(v_primary_email, ''),
          'yes',
          'school',
          s.school_name,
          s.semel_mosad,
          s.id,
          s.authority_id
        )
        on conflict (authority, school, contact_name)
        do update set
          school_id = excluded.school_id,
          authority_id = excluded.authority_id,
          semel_mosad = excluded.semel_mosad,
          mobile = coalesce(
            nullif(public.contacts_schools.mobile, ''),
            excluded.mobile
          ),
          email = coalesce(
            nullif(public.contacts_schools.email, ''),
            excluded.email
          ),
          active = coalesce(
            nullif(public.contacts_schools.active, ''),
            excluded.active
          )
        returning id into v_contact_id;

        v_action := 'created_from_file';
        v_created := true;
      else
        update public.contact_import_rows
        set action = 'review_existing_other_contact',
            details = jsonb_build_object(
              'reason', 'Other contact rows exist for this school but no name match',
              'existing_contact_count', v_existing_contact_count,
              'principal_name', s.principal_name
            )
        where id = r.id;
        continue;
      end if;

    else
      select count(*)
      into v_existing_contact_count
      from public.contacts_schools cs
      where cs.semel_mosad = r.semel_mosad;

      if v_existing_contact_count > 0 then
        update public.contact_import_rows
        set action = 'review_existing_other_contact',
            details = jsonb_build_object(
              'reason', 'Contact rows exist for this semel but no name match and no school record',
              'existing_contact_count', v_existing_contact_count,
              'source_authority', r.source_authority,
              'source_school_name', r.source_school_name
            )
        where id = r.id;
        continue;
      end if;

      if nullif(btrim(coalesce(r.source_school_name, '')), '') is null then
        update public.contact_import_rows
        set action = 'school_missing',
            details = jsonb_build_object(
              'reason', 'No school record and no source school name'
            )
        where id = r.id;
        continue;
      end if;

      select a.id
      into v_source_authority_id
      from public.authorities a
      where public.normalize_contact_name(a.authority_name)
            = public.normalize_contact_name(r.source_authority)
      order by a.id
      limit 1;

      insert into public.contacts_schools (
        authority,
        school,
        contact_name,
        contact_role,
        mobile,
        email,
        active,
        client_type,
        client_name,
        semel_mosad,
        school_id,
        authority_id
      )
      values (
        nullif(btrim(r.source_authority), ''),
        btrim(r.source_school_name),
        r.source_contact_name,
        null,
        v_source_mobile,
        nullif(v_primary_email, ''),
        'yes',
        'school',
        btrim(r.source_school_name),
        r.semel_mosad,
        null,
        v_source_authority_id
      )
      on conflict (authority, school, contact_name)
      do update set
        authority_id = coalesce(
          public.contacts_schools.authority_id,
          excluded.authority_id
        ),
        semel_mosad = excluded.semel_mosad,
        mobile = coalesce(
          nullif(public.contacts_schools.mobile, ''),
          excluded.mobile
        ),
        email = coalesce(
          nullif(public.contacts_schools.email, ''),
          excluded.email
        ),
        active = coalesce(
          nullif(public.contacts_schools.active, ''),
          excluded.active
        )
      returning id into v_contact_id;

      v_action := 'created_without_school_record';
      v_created := true;
    end if;

    foreach v_email in array coalesce(r.source_emails, '{}'::text[])
    loop
      v_email := public.normalize_contact_email(v_email);
      if v_email <> '' then
        insert into public.contact_emails (
          contact_id,
          email,
          is_primary,
          source,
          active
        )
        values (
          v_contact_id,
          v_email,
          (
            select public.normalize_contact_email(cs.email) = v_email
            from public.contacts_schools cs
            where cs.id = v_contact_id
          ),
          'אנשי קשר לעדכון.xlsx',
          true
        )
        on conflict (contact_id, lower(btrim(email)))
        do update set
          active = true,
          source = case
            when coalesce(public.contact_emails.source, '') = ''
              then excluded.source
            when position(excluded.source in public.contact_emails.source) = 0
              then public.contact_emails.source || ' | ' || excluded.source
            else public.contact_emails.source
          end,
          updated_at = now();
      end if;
    end loop;

    update public.contact_import_rows
    set action = v_action,
        contact_id = v_contact_id,
        details = jsonb_build_object(
          'created', v_created,
          'mobile_conflict', v_mobile_conflict,
          'system_name', (
            select cs.contact_name
            from public.contacts_schools cs
            where cs.id = v_contact_id
          ),
          'primary_email', (
            select cs.email
            from public.contacts_schools cs
            where cs.id = v_contact_id
          ),
          'email_count', (
            select count(*)
            from public.contact_emails ce
            where ce.contact_id = v_contact_id
              and ce.active
          )
        )
    where id = r.id;
  end loop;

  select jsonb_object_agg(action, action_count)
  into v_summary
  from (
    select action, count(*) as action_count
    from public.contact_import_rows
    where batch_id = p_batch_id
    group by action
  ) q;

  update public.contact_import_batches
  set status = case
        when exists (
          select 1
          from public.contact_import_rows
          where batch_id = p_batch_id
            and action in (
              'school_missing',
              'review_existing_other_contact',
              'pending'
            )
        ) then 'applied_with_review'
        else 'applied'
      end,
      applied_at = now(),
      summary = coalesce(v_summary, '{}'::jsonb)
  where id = p_batch_id;

  return coalesce(v_summary, '{}'::jsonb);
exception
  when others then
    update public.contact_import_batches
    set status = 'failed',
        summary = jsonb_build_object('error', sqlerrm)
    where id = p_batch_id;
    raise;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.ensure_contact_school_from_proposal(p_client_type text, p_client_name text, p_authority text, p_school text DEFAULT NULL::text, p_contact_name text DEFAULT NULL::text, p_contact_role text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_mobile text DEFAULT NULL::text, p_email text DEFAULT NULL::text, p_address text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_school_id bigint DEFAULT NULL::bigint, p_authority_id bigint DEFAULT NULL::bigint, p_semel_mosad bigint DEFAULT NULL::bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_client_type   text;
  v_client_name   text;
  v_authority     text;
  v_school        text;
  v_contact_name  text;
  v_contact_role  text;
  v_phone         text;
  v_mobile        text;
  v_email         text;
  v_address       text;
  v_notes         text;

  v_school_id     bigint;
  v_authority_id  bigint;
  v_semel_mosad   bigint;

  v_match_count   integer;
  v_existing_id   bigint;
begin
  if not public.can_manage_client_contacts() then raise exception 'client_contact_write_not_allowed' using errcode = '42501'; end if;
  IF auth.uid() IS NULL OR NOT public.app_can_manage_proposals_agreements() THEN
    RAISE EXCEPTION 'proposal_contact_upsert_forbidden' USING ERRCODE = '42501';
  END IF;
  v_client_type := lower(nullif(btrim(coalesce(p_client_type, '')), ''));
  v_client_name := nullif(btrim(coalesce(p_client_name, '')), '');
  v_authority := nullif(btrim(coalesce(p_authority, '')), '');
  v_school := nullif(btrim(coalesce(p_school, '')), '');
  v_contact_name := coalesce(nullif(btrim(coalesce(p_contact_name, '')), ''), '');
  v_contact_role := nullif(btrim(coalesce(p_contact_role, '')), '');
  v_phone := nullif(btrim(coalesce(p_phone, '')), '');
  v_mobile := nullif(btrim(coalesce(p_mobile, '')), '');
  v_email := nullif(btrim(coalesce(p_email, '')), '');
  v_address := nullif(btrim(coalesce(p_address, '')), '');
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');

  IF v_authority IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_client_type IS NULL OR v_client_type NOT IN ('school', 'authority', 'other') THEN
    v_client_type := CASE
      WHEN v_school IS NOT NULL AND v_school IS DISTINCT FROM v_authority THEN 'school'
      ELSE 'authority'
    END;
  END IF;

  IF v_client_name IS NULL THEN
    v_client_name := CASE
      WHEN v_client_type = 'school' THEN coalesce(v_school, v_authority)
      ELSE v_authority
    END;
  END IF;

  IF v_client_type = 'authority' THEN
    v_school := NULL;
  ELSIF v_client_type = 'school' AND v_school IS NULL THEN
    v_school := v_client_name;
  END IF;

  v_school_id := p_school_id;
  v_authority_id := p_authority_id;
  v_semel_mosad := p_semel_mosad;

  IF p_school_id IS NOT NULL THEN
    SELECT
      s.id,
      coalesce(s.authority_id, p_authority_id),
      coalesce(s.semel_mosad, p_semel_mosad)
    INTO v_school_id, v_authority_id, v_semel_mosad
    FROM public.schools s
    WHERE s.id = p_school_id
      AND coalesce(lower(btrim(coalesce(s.active::text, 'yes'))), 'yes') NOT IN ('no', '0', 'false')
    LIMIT 1;

    IF NOT FOUND THEN
      v_school_id := p_school_id;
      v_authority_id := coalesce(p_authority_id, v_authority_id);
      v_semel_mosad := coalesce(p_semel_mosad, v_semel_mosad);
    END IF;

  ELSIF v_client_type = 'school' AND v_school IS NOT NULL THEN
    SELECT count(*)::integer
      INTO v_match_count
    FROM public.schools s
    LEFT JOIN public.authorities a ON a.id = s.authority_id
    WHERE lower(btrim(coalesce(s.school_name, ''))) = lower(v_school)
      AND (
        lower(btrim(coalesce(s.authority, ''))) = lower(v_authority)
        OR lower(btrim(coalesce(a.authority_name, ''))) = lower(v_authority)
      )
      AND coalesce(lower(btrim(coalesce(s.active::text, 'yes'))), 'yes') NOT IN ('no', '0', 'false');

    IF v_match_count = 1 THEN
      SELECT
        s.id,
        coalesce(s.authority_id, p_authority_id),
        coalesce(s.semel_mosad, p_semel_mosad)
      INTO v_school_id, v_authority_id, v_semel_mosad
      FROM public.schools s
      LEFT JOIN public.authorities a ON a.id = s.authority_id
      WHERE lower(btrim(coalesce(s.school_name, ''))) = lower(v_school)
        AND (
          lower(btrim(coalesce(s.authority, ''))) = lower(v_authority)
          OR lower(btrim(coalesce(a.authority_name, ''))) = lower(v_authority)
        )
        AND coalesce(lower(btrim(coalesce(s.active::text, 'yes'))), 'yes') NOT IN ('no', '0', 'false')
      LIMIT 1;
    END IF;
  END IF;

  IF v_authority_id IS NULL AND p_authority_id IS NOT NULL THEN
    v_authority_id := p_authority_id;
  END IF;

  IF v_semel_mosad IS NULL AND p_semel_mosad IS NOT NULL THEN
    v_semel_mosad := p_semel_mosad;
  END IF;

  IF v_school_id IS NOT NULL THEN
    UPDATE public.contacts_schools cs
    SET
      school_id = v_school_id,
      authority_id = coalesce(v_authority_id, cs.authority_id),
      semel_mosad = coalesce(v_semel_mosad, cs.semel_mosad)
    WHERE (
      cs.school_id = v_school_id
      OR (
        cs.school_id IS NULL
        AND v_school IS NOT NULL
        AND lower(btrim(coalesce(cs.school, ''))) = lower(v_school)
        AND lower(btrim(coalesce(cs.authority, ''))) = lower(v_authority)
      )
    )
    AND coalesce(nullif(btrim(coalesce(cs.contact_name, '')), ''), '') = v_contact_name;
  END IF;

  SELECT cs.id
    INTO v_existing_id
  FROM public.contacts_schools cs
  WHERE lower(btrim(coalesce(cs.authority, ''))) = lower(v_authority)
    AND coalesce(nullif(btrim(coalesce(cs.school, '')), ''), '') = coalesce(v_school, '')
    AND coalesce(nullif(btrim(coalesce(cs.contact_name, '')), ''), '') = v_contact_name
  ORDER BY cs.id
  LIMIT 1;

  IF v_existing_id IS NULL AND v_school_id IS NOT NULL AND v_client_type = 'school' THEN
    SELECT cs.id
      INTO v_existing_id
    FROM public.contacts_schools cs
    WHERE cs.school_id = v_school_id
      AND coalesce(nullif(btrim(coalesce(cs.contact_name, '')), ''), '') = v_contact_name
    ORDER BY cs.id
    LIMIT 1;
  END IF;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.contacts_schools
    SET
      client_type = v_client_type,
      client_name = coalesce(v_client_name, client_name),
      authority = v_authority,
      school = coalesce(v_school, ''),
      authority_id = coalesce(v_authority_id, authority_id),
      school_id = CASE WHEN v_client_type = 'school' THEN coalesce(v_school_id, school_id) ELSE NULL END,
      semel_mosad = CASE WHEN v_client_type = 'school' THEN coalesce(v_semel_mosad, semel_mosad) ELSE semel_mosad END,
      contact_role = coalesce(v_contact_role, contact_role),
      phone = coalesce(v_phone, phone),
      mobile = coalesce(v_mobile, mobile),
      email = coalesce(v_email, email),
      address = coalesce(v_address, address),
      notes = coalesce(v_notes, notes),
      active = coalesce(active, 'פעיל')
    WHERE id = v_existing_id;

    RETURN v_existing_id;
  END IF;

  INSERT INTO public.contacts_schools (
    client_type,
    client_name,
    authority,
    school,
    contact_name,
    contact_role,
    phone,
    mobile,
    email,
    address,
    notes,
    authority_id,
    school_id,
    semel_mosad,
    active
  ) VALUES (
    v_client_type,
    v_client_name,
    v_authority,
    coalesce(v_school, ''),
    v_contact_name,
    coalesce(v_contact_role, ''),
    coalesce(v_phone, ''),
    coalesce(v_mobile, ''),
    coalesce(v_email, ''),
    coalesce(v_address, ''),
    coalesce(v_notes, ''),
    v_authority_id,
    CASE WHEN v_client_type = 'school' THEN v_school_id ELSE NULL END,
    CASE WHEN v_client_type = 'school' THEN v_semel_mosad ELSE NULL END,
    'פעיל'
  )
  ON CONFLICT ON CONSTRAINT contacts_schools_authority_school_contact_name_key
  DO UPDATE SET
    client_type = EXCLUDED.client_type,
    client_name = EXCLUDED.client_name,
    authority_id = coalesce(EXCLUDED.authority_id, contacts_schools.authority_id),
    school_id = coalesce(EXCLUDED.school_id, contacts_schools.school_id),
    semel_mosad = coalesce(EXCLUDED.semel_mosad, contacts_schools.semel_mosad),
    contact_role = coalesce(nullif(EXCLUDED.contact_role, ''), contacts_schools.contact_role),
    phone = coalesce(nullif(EXCLUDED.phone, ''), contacts_schools.phone),
    mobile = coalesce(nullif(EXCLUDED.mobile, ''), contacts_schools.mobile),
    email = coalesce(nullif(EXCLUDED.email, ''), contacts_schools.email),
    address = coalesce(nullif(EXCLUDED.address, ''), contacts_schools.address),
    notes = coalesce(nullif(EXCLUDED.notes, ''), contacts_schools.notes),
    active = coalesce(contacts_schools.active, 'פעיל')
  RETURNING id INTO v_existing_id;

  RETURN v_existing_id;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.save_client_file_contact(p_source_table text, p_source_id bigint, p_contact_name text, p_contact_role text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_mobile text DEFAULT NULL::text, p_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_allowed boolean := false;
  v_contact public.contacts_schools%rowtype;
  v_school public.schools%rowtype;
  v_contact_id bigint;
  v_name text := nullif(btrim(coalesce(p_contact_name, '')), '');
  v_role text := nullif(btrim(coalesce(p_contact_role, '')), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_mobile text := nullif(btrim(coalesce(p_mobile, '')), '');
  v_email text := nullif(btrim(coalesce(p_email, '')), '');
  v_school_phone text;
  v_old_contact_phone text;
begin
  if auth.uid() is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  select public.can_manage_client_contacts() into v_allowed;

  if not coalesce(v_allowed, false) then
    raise exception 'client_contact_update_not_allowed' using errcode = '42501';
  end if;

  if v_name is null then
    raise exception 'contact_name_required' using errcode = '22023';
  end if;

  if p_source_id is null then
    raise exception 'contact_source_id_required' using errcode = '22023';
  end if;

  v_school_phone := coalesce(v_mobile, v_phone);

  if p_source_table = 'contacts_schools' then
    select * into v_contact
    from public.contacts_schools
    where id = p_source_id
    for update;

    if not found then
      raise exception 'contact_source_not_found' using errcode = 'P0002';
    end if;

    update public.contacts_schools
    set contact_name = v_name,
        contact_role = v_role,
        phone = v_phone,
        mobile = v_mobile,
        email = v_email
    where id = p_source_id
    returning * into v_contact;

    if v_contact.school_id is not null then
      select coalesce(v_contact.mobile, v_contact.phone) into v_old_contact_phone;
      update public.schools s
      set principal_name = v_name,
          school_phone = v_school_phone
      where s.id = v_contact.school_id
        and (
          (nullif(btrim(coalesce(s.principal_name, '')), '') is not null
           and lower(btrim(s.principal_name)) = lower(btrim(coalesce(v_contact.contact_name, ''))))
          or
          (nullif(regexp_replace(coalesce(s.school_phone, ''), '\D', '', 'g'), '') is not null
           and regexp_replace(coalesce(s.school_phone, ''), '\D', '', 'g') = regexp_replace(coalesce(v_old_contact_phone, ''), '\D', '', 'g'))
        );
    end if;

    return jsonb_build_object(
      'source_table', 'contacts_schools',
      'source_id', v_contact.id,
      'school_id', v_contact.school_id,
      'contact_name', v_contact.contact_name,
      'contact_role', v_contact.contact_role,
      'phone', v_contact.phone,
      'mobile', v_contact.mobile,
      'email', v_contact.email
    );
  elsif p_source_table = 'schools' then
    select * into v_school
    from public.schools
    where id = p_source_id
    for update;

    if not found then
      raise exception 'school_source_not_found' using errcode = 'P0002';
    end if;

    select cs.id into v_contact_id
    from public.contacts_schools cs
    where cs.school_id = v_school.id
      and (
        (nullif(btrim(coalesce(v_school.principal_name, '')), '') is not null
         and lower(btrim(coalesce(cs.contact_name, ''))) = lower(btrim(v_school.principal_name)))
        or
        (nullif(regexp_replace(coalesce(v_school.school_phone, ''), '\D', '', 'g'), '') is not null
         and (
           regexp_replace(coalesce(cs.mobile, ''), '\D', '', 'g') = regexp_replace(v_school.school_phone, '\D', '', 'g')
           or regexp_replace(coalesce(cs.phone, ''), '\D', '', 'g') = regexp_replace(v_school.school_phone, '\D', '', 'g')
         ))
      )
    order by
      case when lower(btrim(coalesce(cs.contact_name, ''))) = lower(btrim(coalesce(v_school.principal_name, ''))) then 0 else 1 end,
      cs.id desc
    limit 1;

    update public.schools
    set principal_name = v_name,
        school_phone = v_school_phone
    where id = v_school.id
    returning * into v_school;

    if v_contact_id is not null then
      update public.contacts_schools
      set contact_name = v_name,
          contact_role = v_role,
          phone = v_phone,
          mobile = v_mobile,
          email = v_email,
          client_type = coalesce(nullif(client_type, ''), 'school'),
          client_name = coalesce(nullif(client_name, ''), v_school.school_name),
          authority_id = coalesce(authority_id, v_school.authority_id),
          school_id = v_school.id,
          semel_mosad = coalesce(semel_mosad, v_school.semel_mosad),
          authority = coalesce(nullif(authority, ''), v_school.authority),
          school = coalesce(nullif(school, ''), v_school.school_name),
          active = coalesce(nullif(active, ''), 'פעיל')
      where id = v_contact_id
      returning id into v_contact_id;
    else
      insert into public.contacts_schools (
        client_type,
        client_name,
        authority_id,
        school_id,
        semel_mosad,
        authority,
        school,
        contact_name,
        contact_role,
        phone,
        mobile,
        email,
        active
      ) values (
        'school',
        v_school.school_name,
        v_school.authority_id,
        v_school.id,
        v_school.semel_mosad,
        v_school.authority,
        v_school.school_name,
        v_name,
        v_role,
        v_phone,
        v_mobile,
        v_email,
        'פעיל'
      ) returning id into v_contact_id;
    end if;

    select * into v_contact
    from public.contacts_schools
    where id = v_contact_id;

    return jsonb_build_object(
      'source_table', 'contacts_schools',
      'source_id', v_contact.id,
      'school_id', v_school.id,
      'contact_name', v_contact.contact_name,
      'contact_role', v_contact.contact_role,
      'phone', v_contact.phone,
      'mobile', v_contact.mobile,
      'email', v_contact.email
    );
  else
    raise exception 'unsupported_contact_source' using errcode = '22023';
  end if;
end;
$function$
;
