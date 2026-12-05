-- Source meetings are rebuilt by the existing assignment trigger before this check runs.
create function private.attendance_course_source_keys(p_record public.attendance_records)
returns text[]
language sql immutable
set search_path = pg_catalog
as $$
  select coalesce(
    array_agg(distinct concat(item->>'row_id', '#', item->>'meeting_no'))
      filter (where nullif(btrim(item->>'row_id'), '') is not null
                and item->>'meeting_no' ~ '^[0-9]+$'),
    case when nullif(btrim(p_record.activity_row_id), '') is not null and p_record.meeting_no is not null
      then array[concat(p_record.activity_row_id, '#', p_record.meeting_no)]
      else array[]::text[] end
  )
  from jsonb_array_elements(coalesce(p_record.course_dashboard_sources, '[]'::jsonb)) item;
$$;

create function private.attendance_has_duplicate_record(p_record public.attendance_records)
returns boolean
language sql stable
set search_path = pg_catalog, public
as $$
  select p_record.report_date >= date '2026-12-01'
    and p_record.generation_kind is null
    and exists (
      select 1 from public.attendance_records other
      where other.emp_id = p_record.emp_id and other.report_date = p_record.report_date
        and other.generation_kind is null and other.id <> p_record.id
        and other.activity_type is not distinct from p_record.activity_type
        and (
          (p_record.activity_type = 'קורס'
            and private.attendance_course_source_keys(other) && private.attendance_course_source_keys(p_record))
          or (
            coalesce(other.start_time, time '00:00') = coalesce(p_record.start_time, time '00:00')
            and coalesce(other.end_time, time '00:00') = coalesce(p_record.end_time, time '00:00')
            and coalesce(other.activity_row_id, '') = coalesce(p_record.activity_row_id, '')
            and coalesce(other.school_id, -1) = coalesce(p_record.school_id, -1)
            and coalesce(other.course_business_identity::text, '') = coalesce(p_record.course_business_identity::text, '')
            and coalesce(btrim(other.activity_name_snapshot), '') = coalesce(btrim(p_record.activity_name_snapshot), '')
          )
        )
    );
$$;

create function private.attendance_reject_duplicate_course_source()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  source_keys text[];
begin
  if new.report_date < date '2026-12-01' or new.generation_kind is not null
     or new.activity_type is distinct from 'קורס' then
    return new;
  end if;

  source_keys := private.attendance_course_source_keys(new);
  if cardinality(source_keys) = 0 then return new; end if;
  if tg_op = 'UPDATE' and new.emp_id = old.emp_id and new.report_date = old.report_date
     and old.generation_kind is null and old.activity_type = 'קורס'
     and source_keys @> private.attendance_course_source_keys(old)
     and source_keys <@ private.attendance_course_source_keys(old) then
    return new;
  end if;

  -- The daily attendance trigger already serializes writes to one day.
  -- Do not wait for a month transition that may in turn need that day lock.
  if not pg_try_advisory_xact_lock(hashtextextended('av2-month|' || new.emp_id || '|' || to_char(new.report_date, 'YYYY-MM'), 0)) then
    raise exception 'attendance_record_changed' using errcode = '55P03';
  end if;
  if private.attendance_has_duplicate_record(new) then
    raise exception 'attendance_duplicate_course_source' using errcode = '23505';
  end if;
  return new;
end;
$$;

create trigger zz_reject_duplicate_attendance_course_source
  before insert or update on public.attendance_records
  for each row execute function private.attendance_reject_duplicate_course_source();

create function private.attendance_reject_duplicate_month_approval()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  month_start date;
begin
  if new.month_key < '2026-12' or (new.status is distinct from 'locked' and new.manager_approved_at is null) then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.status is not distinct from old.status
    and new.manager_approved_at is not distinct from old.manager_approved_at then
    return new;
  end if;

  if not pg_try_advisory_xact_lock(hashtextextended('av2-month|' || new.emp_id || '|' || new.month_key, 0)) then
    raise exception 'attendance_record_changed' using errcode = '55P03';
  end if;
  month_start := (new.month_key || '-01')::date;
  if exists (
    select 1 from public.attendance_records a
    where a.emp_id = new.emp_id and a.report_date >= month_start
      and a.report_date < month_start + interval '1 month'
      and a.generation_kind is null
      and private.attendance_has_duplicate_record(a)
  ) then
    raise exception 'attendance_duplicate_records_in_month' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger zz_reject_duplicate_attendance_month_approval
  before insert or update of status, manager_approved_at on public.attendance_month_approvals
  for each row execute function private.attendance_reject_duplicate_month_approval();

revoke all on function private.attendance_course_source_keys(public.attendance_records) from public, anon, authenticated;
revoke all on function private.attendance_has_duplicate_record(public.attendance_records) from public, anon, authenticated;
revoke all on function private.attendance_reject_duplicate_course_source() from public, anon, authenticated;
revoke all on function private.attendance_reject_duplicate_month_approval() from public, anon, authenticated;

-- Add the duplicate flag to the existing scoped manager read.
create or replace function public.get_attendance_review_records(
  p_employee_ids bigint[], p_from_date date, p_to_date date
)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, public
as $$
  select coalesce(jsonb_agg(
    to_jsonb(r) || jsonb_build_object(
      'record_updated_at', a.updated_at,
      'duplicate_attendance_record', coalesce(private.attendance_has_duplicate_record(a), false),
      'review_requires_reapproval', exists (
        select 1
        from public.attendance_manager_record_reviews review
        where review.record_id = a.id
          and review.status = 'approved'
          and review.approved_record_updated_at is distinct from a.updated_at
      )
    )
    order by r.attendance_date, r.start_time, r.record_id
  ), '[]'::jsonb)
  from public.get_payroll_attendance_records(p_employee_ids, p_from_date, p_to_date) r
  left join public.attendance_records a on a.id = r.record_id
  where public.app_current_role() in ('admin', 'operation_manager', 'finance')
     or public.attendance_manager_can_review_employee(r.employee_id::bigint);
$$;
