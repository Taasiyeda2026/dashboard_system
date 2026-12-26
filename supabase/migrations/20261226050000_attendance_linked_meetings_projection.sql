-- Extend the existing authorized payroll read projection with exact activity membership.
-- No attendance, approval, payroll, cancellation or scheduling rows are written.
-- Preserve the existing function body, security checks, ownership, grants and comment.
-- The return type changes, so DROP/CREATE is necessary; RESTRICT and all guards fail closed.
do $migration$
declare
  fn regprocedure := 'public.get_payroll_attendance_records(bigint[],date,date)'::regprocedure;
  definition text;
  old_comment text;
  old_owner oid;
  old_acl aclitem[];
  grant_role record;
  signature constant text := 'public.get_payroll_attendance_records(bigint[],date,date)';
  return_anchor constant text := 'training_mode text, generation_kind text)';
  return_replacement constant text := 'training_mode text, generation_kind text, linked_activity_meetings jsonb, linked_activity_row_ids text[])';
  row_anchor constant text := $anchor$    ar.generation_kind::text
  from public.attendance_records ar
  left join public.contacts_instructors ci on ci.emp_id = ar.emp_id
  where$anchor$;
  row_replacement constant text := $replacement$    ar.generation_kind::text,
    linked.meetings,
    linked.row_ids
  from public.attendance_records ar
  left join public.contacts_instructors ci on ci.emp_id = ar.emp_id
  left join lateral (
    select
      coalesce(jsonb_agg(jsonb_build_object(
        'activity_row_id', m.row_id,
        'activity_numeric_id', m.numeric_id,
        'meeting_no', m.meeting_no,
        'meeting_date', m.meeting_date
      ) order by m.row_id, m.meeting_no, m.numeric_id, m.meeting_date), '[]'::jsonb) as meetings,
      coalesce(array_agg(distinct m.row_id order by m.row_id)
        filter (where m.row_id is not null), array[]::text[]) as row_ids
    from (
      -- A bundled report owns its authoritative linked source meetings, not a
      -- representative activity or the aggregated session-number display.
      select distinct
        nullif(btrim(s->>'row_id'), '') as row_id,
        nullif(s->>'id', '') as numeric_id,
        nullif(s->>'meeting_no', '') as meeting_no,
        coalesce(nullif(s->>'report_date', ''), ar.report_date::text) as meeting_date
      from jsonb_array_elements(
        case when jsonb_typeof(ar.course_dashboard_sources) = 'array'
          then ar.course_dashboard_sources else '[]'::jsonb end
      ) s
      where ar.activity_type in ('course', 'קורס') and ar.generation_kind is null
      union
      -- Preserve existing direct activity links for legacy/non-bundled reports.
      select nullif(btrim(ar.activity_row_id), ''), ar.activity_id::text,
        ar.meeting_no::text, ar.report_date::text
      where ar.generation_kind is null and nullif(btrim(ar.activity_row_id), '') is not null
        and (ar.activity_type not in ('course', 'קורס')
          or case when jsonb_typeof(ar.course_dashboard_sources) = 'array'
            then jsonb_array_length(ar.course_dashboard_sources) = 0 else true end)
    ) m
  ) linked on true
  where$replacement$;
  expense_anchor constant text := $anchor$    'standalone_expense'::text
  from public.attendance_expense_reports e$anchor$;
  expense_replacement constant text := $replacement$    'standalone_expense'::text,
    '[]'::jsonb,
    array[]::text[]
  from public.attendance_expense_reports e$replacement$;
begin
  select pg_get_functiondef(p.oid), obj_description(p.oid, 'pg_proc'), p.proowner, p.proacl
    into definition, old_comment, old_owner, old_acl
  from pg_proc p where p.oid = fn;

  if strpos(definition, return_anchor) = 0
    or strpos(definition, row_anchor) = 0
    or strpos(definition, expense_anchor) = 0
    or strpos(definition, 'linked_activity_meetings') > 0
    or strpos(definition, 'SECURITY DEFINER') = 0
    or strpos(definition, 'group by coalesce(item->>''id'', item->>''row_id''), item->>''meeting_no''') = 0
  then
    raise exception 'attendance_linked_meetings_definition_changed';
  end if;

  -- Live ACL was explicitly postgres + authenticated (no PUBLIC/anon grants).
  -- Do not replace a function whose security contract has changed unexpectedly.
  if old_owner <> 'postgres'::regrole
    or old_acl is null
    or (select count(*) from aclexplode(old_acl)) <> 2
    or exists (
      select 1 from aclexplode(old_acl) a
      where a.grantor <> old_owner or a.privilege_type <> 'EXECUTE' or a.is_grantable
        or a.grantee not in (old_owner, 'authenticated'::regrole)
    )
    or not exists (select 1 from aclexplode(old_acl) a where a.grantee = 'authenticated'::regrole)
  then
    raise exception 'attendance_linked_meetings_acl_changed';
  end if;

  definition := replace(replace(replace(definition, return_anchor, return_replacement),
    row_anchor, row_replacement), expense_anchor, expense_replacement);

  execute 'drop function ' || signature || ' restrict';
  execute definition;
  execute 'alter function ' || signature || ' owner to postgres';

  -- Clear inherited default grants on the newly created function before restoring
  -- the exact previous ACL. All DDL is within the same transaction.
  for grant_role in
    select distinct a.grantee
    from pg_proc p
    cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where p.oid = to_regprocedure(signature) and a.grantee <> p.proowner
  loop
    execute 'revoke all on function ' || signature || ' from ' ||
      case when grant_role.grantee = 0 then 'PUBLIC'
        else quote_ident(pg_get_userbyid(grant_role.grantee)) end;
  end loop;
  execute 'grant execute on function ' || signature || ' to authenticated';
  if old_comment is not null then
    execute format('comment on function %s is %L', signature, old_comment);
  end if;
end
$migration$;

notify pgrst, 'reload schema';
