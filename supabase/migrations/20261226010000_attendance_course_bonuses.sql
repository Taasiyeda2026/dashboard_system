-- Course midpoint/end bonuses inside the existing attendance review and payroll flow.
-- Terms are admin-only. Decisions are made by the reviewing manager. Instructors have
-- no table or RPC access. Candidates start with December 2026 meetings only.

create schema if not exists attendance_private;
revoke all on schema attendance_private from public, anon, authenticated;

create table if not exists public.instructor_bonus_terms (
  emp_id bigint primary key,
  mid_eligible boolean not null default false,
  mid_amount numeric(10,2),
  end_eligible boolean not null default false,
  end_amount numeric(10,2),
  updated_by_user_id uuid,
  updated_by_name text not null default '',
  updated_at timestamptz not null default now(),
  constraint instructor_bonus_terms_mid_check
    check ((mid_eligible and mid_amount > 0) or (not mid_eligible and mid_amount is null)),
  constraint instructor_bonus_terms_end_check
    check ((end_eligible and end_amount > 0) or (not end_eligible and end_amount is null))
);

create table if not exists public.attendance_course_bonuses (
  id uuid primary key default gen_random_uuid(),
  activity_id text not null,
  bonus_kind text not null check (bonus_kind in ('mid', 'end')),
  emp_id bigint not null,
  month_key text not null check (month_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  meeting_date date not null,
  decision text not null check (decision in ('approved', 'rejected')),
  amount numeric(10,2),
  school_name text not null default '',
  course_name text not null default '',
  class_group text not null default '',
  note text,
  decided_by_user_id uuid,
  decided_by_name text not null default '',
  decided_at timestamptz not null default now(),
  payroll_approval_id uuid,
  constraint attendance_course_bonuses_amount_check
    check ((decision = 'approved' and amount > 0) or (decision = 'rejected' and amount is null)),
  unique (activity_id, bonus_kind, emp_id)
);

-- One paid bonus of each kind per activity group, whoever receives it.
create unique index if not exists attendance_course_bonuses_one_approved
  on public.attendance_course_bonuses (activity_id, bonus_kind) where decision = 'approved';
create index if not exists attendance_course_bonuses_emp_month_idx
  on public.attendance_course_bonuses (emp_id, month_key);

alter table public.instructor_bonus_terms enable row level security;
alter table public.attendance_course_bonuses enable row level security;
revoke all on table public.instructor_bonus_terms from public, anon, authenticated;
revoke all on table public.attendance_course_bonuses from public, anon, authenticated;

create or replace function attendance_private.bonus_actor()
returns table (role text, emp_id bigint, name text)
language sql
stable
security definer
set search_path = public
as $$
  select
    lower(btrim(coalesce(u.role, ''))),
    case when btrim(coalesce(u.emp_id, '')) ~ '^[0-9]+$' then btrim(u.emp_id)::bigint end,
    coalesce(nullif(btrim(coalesce(u.full_name, '')), ''), nullif(btrim(coalesce(u.name, '')), ''),
             nullif(btrim(coalesce(u.username, '')), ''), '')
  from public.users u
  where u.auth_user_id = auth.uid() and u.is_active = true
  limit 1
$$;

-- Planned meetings that were not cancelled, in date order. Postponed meetings
-- follow their edited date_N value.
create or replace function attendance_private.bonus_course_meetings(a public.activities)
returns table (slot integer, meeting_date date, ordinal integer, total integer)
language sql
stable
set search_path = public
as $$
  with slots as (
    select u.n::integer as slot, u.d as meeting_date
    from unnest(array[
      a.date_1, a.date_2, a.date_3, a.date_4, a.date_5, a.date_6, a.date_7,
      a.date_8, a.date_9, a.date_10, a.date_11, a.date_12, a.date_13, a.date_14,
      a.date_15, a.date_16, a.date_17, a.date_18, a.date_19, a.date_20, a.date_21,
      a.date_22, a.date_23, a.date_24, a.date_25, a.date_26, a.date_27, a.date_28,
      a.date_29, a.date_30, a.date_31, a.date_32, a.date_33, a.date_34, a.date_35
    ]::date[]) with ordinality u(d, n)
    where u.d is not null
      and coalesce(a.billing_cancelled_meetings ->> u.n::text, '') <> u.d::text
      and not exists (
        select 1 from public.course_meeting_cancellations c
        where c.activity_id = a.row_id and c.meeting_date = u.d
      )
  )
  select s.slot, s.meeting_date,
         (row_number() over (order by s.meeting_date, s.slot))::integer,
         (count(*) over ())::integer
  from slots s
$$;

-- Every eligible (group, bonus kind, instructor) whose qualifying meeting falls in
-- the month and has an attendance report. Midpoint is meeting ceil(N/2) of N
-- remaining planned meetings; end is meeting N.
create or replace function attendance_private.bonus_candidates(p_month_key text)
returns table (
  activity_id text,
  bonus_kind text,
  emp_id bigint,
  meeting_date date,
  meeting_ordinal integer,
  total_meetings integer,
  is_substitution boolean,
  delivered_by bigint[],
  school_name text,
  course_name text,
  class_group text,
  amount numeric
)
language sql
stable
set search_path = public
as $$
  with bounds as (
    select greatest(to_date(p_month_key || '-01', 'YYYY-MM-DD'), date '2026-12-01') as m_start,
           (to_date(p_month_key || '-01', 'YYYY-MM-DD') + interval '1 month')::date as m_end
  ),
  points as (
    select a.row_id, a.emp_id as permanent_emp_id, a.emp_id_2,
           coalesce(a.school, '') as school_name, coalesce(a.activity_name, '') as course_name,
           btrim(concat_ws(' ', nullif(btrim(coalesce(a.grade, '')), ''), nullif(btrim(coalesce(a.class_group, '')), ''))) as class_group,
           k.kind, m.meeting_date, m.ordinal, m.total
    from public.activities a
    cross join bounds b
    cross join lateral attendance_private.bonus_course_meetings(a) m
    cross join lateral (values
      ('mid', case when m.total >= 2 then (m.total + 1) / 2 end),
      ('end', m.total)
    ) k(kind, target)
    where a.activity_type in ('course', 'קורס')
      and coalesce(a.start_date, b.m_start) < b.m_end
      and coalesce(a.end_date, b.m_start) >= b.m_start
      and m.ordinal = k.target
      and m.meeting_date >= b.m_start
      and m.meeting_date < b.m_end
  ),
  held as (
    select p.*, d.delivered_by
    from points p
    cross join lateral (
      select array_agg(distinct r.emp_id order by r.emp_id) as delivered_by
      from public.attendance_records r
      where r.report_date = p.meeting_date
        and r.generation_kind is null
        and r.course_dashboard_sources @> jsonb_build_array(jsonb_build_object('row_id', p.row_id))
    ) d
    where d.delivered_by is not null
  ),
  involved as (
    select h.*, i.emp_ids
    from held h
    cross join lateral (
      select array_agg(distinct x.id order by x.id) as emp_ids
      from (
        select h.permanent_emp_id as id
        union all select unnest(h.delivered_by)
        union all select case when btrim(coalesce(h.emp_id_2, '')) ~ '^[0-9]+$' then btrim(h.emp_id_2)::bigint end
        union all
        select case when btrim(v) ~ '^[0-9]+$' then btrim(v)::bigint end
        from public.course_meeting_instructor_history ih
        cross join lateral (values (ih.emp_id), (ih.previous_emp_id)) e(v)
        where ih.activity_id = h.row_id
          and ih.assignment_kind in ('history', 'single_meeting_substitution')
      ) x
      where x.id is not null
    ) i
  )
  select v.row_id, v.kind, e.id, v.meeting_date, v.ordinal, v.total,
         cardinality(v.emp_ids) > 1, v.delivered_by,
         v.school_name, v.course_name, v.class_group,
         case v.kind when 'mid' then t.mid_amount else t.end_amount end
  from involved v
  cross join lateral unnest(v.emp_ids) e(id)
  join public.instructor_bonus_terms t on t.emp_id = e.id
  where (v.kind = 'mid' and t.mid_eligible) or (v.kind = 'end' and t.end_eligible)
$$;

create or replace function attendance_private.bonus_month_dispatched(p_emp_id bigint, p_month_key text)
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (
    select 1 from public.payroll_control_approvals p
    where p.employee_id = p_emp_id::text and p.month_key = p_month_key
      and p.status = 'approved_for_payroll'
  )
$$;

create or replace function attendance_private.bonus_pending_count(p_emp_id bigint, p_month_key text)
returns integer
language sql
stable
set search_path = public
as $$
  select count(*)::integer
  from attendance_private.bonus_candidates(p_month_key) c
  where c.emp_id = p_emp_id
    and not exists (
      select 1 from public.attendance_course_bonuses b
      where b.activity_id = c.activity_id and b.bonus_kind = c.bonus_kind
        and (b.emp_id = c.emp_id or b.decision = 'approved')
    )
$$;

create or replace function attendance_private.assert_no_pending_bonuses(p_emp_id bigint, p_month_key text)
returns void
language plpgsql
stable
set search_path = public
as $$
begin
  if p_emp_id is null or coalesce(p_month_key, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or p_month_key < '2026-12' then
    return;
  end if;
  if attendance_private.bonus_pending_count(p_emp_id, p_month_key) > 0 then
    raise exception 'attendance_bonus_decisions_pending' using errcode = '22023';
  end if;
end;
$$;

revoke all on function attendance_private.bonus_actor() from public, anon, authenticated;
revoke all on function attendance_private.bonus_course_meetings(public.activities) from public, anon, authenticated;
revoke all on function attendance_private.bonus_candidates(text) from public, anon, authenticated;
revoke all on function attendance_private.bonus_month_dispatched(bigint, text) from public, anon, authenticated;
revoke all on function attendance_private.bonus_pending_count(bigint, text) from public, anon, authenticated;
revoke all on function attendance_private.assert_no_pending_bonuses(bigint, text) from public, anon, authenticated;

-- Manager signature locks the month. It is blocked while a bonus awaits a decision.
create or replace function attendance_private.bonus_month_lock_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'locked' and old.status is distinct from 'locked' then
    perform attendance_private.assert_no_pending_bonuses(new.emp_id::bigint, new.month_key);
  end if;
  return new;
end;
$$;

drop trigger if exists attendance_month_bonus_lock_guard on public.attendance_month_approvals;
create trigger attendance_month_bonus_lock_guard
before update of status on public.attendance_month_approvals
for each row execute function attendance_private.bonus_month_lock_guard();

-- Admin approval and payroll dispatch are blocked while a bonus awaits a decision.
create or replace function attendance_private.bonus_payroll_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status in ('admin_approved', 'approved_for_payroll')
     and (tg_op = 'INSERT' or old.status is distinct from 'approved_for_payroll')
     and btrim(new.employee_id) ~ '^[0-9]+$' then
    perform attendance_private.assert_no_pending_bonuses(btrim(new.employee_id)::bigint, new.month_key);
  end if;
  return new;
end;
$$;

drop trigger if exists payroll_control_bonus_guard on public.payroll_control_approvals;
create trigger payroll_control_bonus_guard
before insert or update on public.payroll_control_approvals
for each row execute function attendance_private.bonus_payroll_guard();

-- Dispatch carries the month's approved bonuses with it, once.
create or replace function attendance_private.bonus_payroll_link()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'approved_for_payroll'
     and (tg_op = 'INSERT' or old.status is distinct from 'approved_for_payroll')
     and btrim(new.employee_id) ~ '^[0-9]+$' then
    update public.attendance_course_bonuses b
    set payroll_approval_id = new.id
    where b.emp_id = btrim(new.employee_id)::bigint
      and b.month_key = new.month_key
      and b.payroll_approval_id is null;
  end if;
  return new;
end;
$$;

drop trigger if exists payroll_control_bonus_link on public.payroll_control_approvals;
create trigger payroll_control_bonus_link
after insert or update on public.payroll_control_approvals
for each row execute function attendance_private.bonus_payroll_link();

-- Decisions of a month sent to payroll are final.
create or replace function attendance_private.bonus_dispatched_immutable()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.payroll_approval_id is not null then
    raise exception 'attendance_bonus_month_closed' using errcode = '55000';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists attendance_course_bonuses_immutable on public.attendance_course_bonuses;
create trigger attendance_course_bonuses_immutable
before update or delete on public.attendance_course_bonuses
for each row execute function attendance_private.bonus_dispatched_immutable();

revoke all on function attendance_private.bonus_month_lock_guard() from public, anon, authenticated;
revoke all on function attendance_private.bonus_payroll_guard() from public, anon, authenticated;
revoke all on function attendance_private.bonus_payroll_link() from public, anon, authenticated;
revoke all on function attendance_private.bonus_dispatched_immutable() from public, anon, authenticated;

create or replace function public.admin_get_instructor_bonus_terms(p_employee_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
  v_row public.instructor_bonus_terms%rowtype;
begin
  select a.role into v_role from attendance_private.bonus_actor() a;
  if v_role is distinct from 'admin' then
    raise exception 'attendance_bonus_permission_denied' using errcode = '42501';
  end if;
  if coalesce(btrim(p_employee_id), '') !~ '^[0-9]+$' then
    raise exception 'invalid_employee_id' using errcode = '22023';
  end if;
  select * into v_row from public.instructor_bonus_terms t where t.emp_id = btrim(p_employee_id)::bigint;
  if not found then
    return jsonb_build_object('emp_id', btrim(p_employee_id), 'mid_eligible', false, 'mid_amount', null,
                              'end_eligible', false, 'end_amount', null);
  end if;
  return jsonb_build_object('emp_id', v_row.emp_id::text, 'mid_eligible', v_row.mid_eligible,
    'mid_amount', v_row.mid_amount, 'end_eligible', v_row.end_eligible, 'end_amount', v_row.end_amount,
    'updated_by_name', v_row.updated_by_name, 'updated_at', v_row.updated_at);
end;
$$;

create or replace function public.admin_set_instructor_bonus_terms(
  p_employee_id text,
  p_mid_eligible boolean,
  p_mid_amount numeric,
  p_end_eligible boolean,
  p_end_amount numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_name text;
  v_emp_id bigint;
begin
  select a.role, a.name into v_role, v_name from attendance_private.bonus_actor() a;
  if v_role is distinct from 'admin' then
    raise exception 'attendance_bonus_permission_denied' using errcode = '42501';
  end if;
  if coalesce(btrim(p_employee_id), '') !~ '^[0-9]+$' then
    raise exception 'invalid_employee_id' using errcode = '22023';
  end if;
  v_emp_id := btrim(p_employee_id)::bigint;
  if not exists (select 1 from public.contacts_instructors ci where ci.emp_id = v_emp_id) then
    raise exception 'invalid_employee_id' using errcode = '22023';
  end if;
  if (coalesce(p_mid_eligible, false) and coalesce(p_mid_amount, 0) <= 0)
     or (coalesce(p_end_eligible, false) and coalesce(p_end_amount, 0) <= 0) then
    raise exception 'attendance_bonus_amount_required' using errcode = '22023';
  end if;

  insert into public.instructor_bonus_terms as t (
    emp_id, mid_eligible, mid_amount, end_eligible, end_amount,
    updated_by_user_id, updated_by_name, updated_at
  ) values (
    v_emp_id, coalesce(p_mid_eligible, false),
    case when coalesce(p_mid_eligible, false) then round(p_mid_amount, 2) end,
    coalesce(p_end_eligible, false),
    case when coalesce(p_end_eligible, false) then round(p_end_amount, 2) end,
    auth.uid(), coalesce(v_name, ''), now()
  )
  on conflict (emp_id) do update set
    mid_eligible = excluded.mid_eligible,
    mid_amount = excluded.mid_amount,
    end_eligible = excluded.end_eligible,
    end_amount = excluded.end_amount,
    updated_by_user_id = excluded.updated_by_user_id,
    updated_by_name = excluded.updated_by_name,
    updated_at = excluded.updated_at;

  return public.admin_get_instructor_bonus_terms(v_emp_id::text);
end;
$$;

create or replace function public.get_attendance_course_bonuses(p_employee_id text, p_month_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
  v_emp_id bigint;
  v_closed boolean;
  v_locked boolean;
  v_rows jsonb;
begin
  select a.role into v_role from attendance_private.bonus_actor() a;
  if v_role is null or v_role not in ('admin', 'operation_manager', 'activities_manager', 'manager', 'instructor_manager') then
    raise exception 'attendance_bonus_permission_denied' using errcode = '42501';
  end if;
  if coalesce(btrim(p_employee_id), '') !~ '^[0-9]+$' then
    raise exception 'invalid_employee_id' using errcode = '22023';
  end if;
  if coalesce(btrim(p_month_key), '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month_key' using errcode = '22023';
  end if;
  v_emp_id := btrim(p_employee_id)::bigint;
  if not public.attendance_manager_can_review_employee(v_emp_id) then
    raise exception 'attendance_bonus_permission_denied' using errcode = '42501';
  end if;

  v_closed := attendance_private.bonus_month_dispatched(v_emp_id, btrim(p_month_key));
  select coalesce(m.status = 'locked', false) into v_locked
  from public.attendance_month_approvals m
  where m.emp_id = v_emp_id and m.month_key = btrim(p_month_key)
  limit 1;

  with candidates as (
    select c.*
    from attendance_private.bonus_candidates(btrim(p_month_key)) c
    where c.emp_id = v_emp_id
      and not exists (
        select 1 from public.attendance_course_bonuses o
        where o.activity_id = c.activity_id and o.bonus_kind = c.bonus_kind
          and o.decision = 'approved' and o.emp_id <> v_emp_id
      )
  ),
  merged as (
    select
      coalesce(c.activity_id, b.activity_id) as activity_id,
      coalesce(c.bonus_kind, b.bonus_kind) as bonus_kind,
      coalesce(c.meeting_date, b.meeting_date) as meeting_date,
      coalesce(c.school_name, b.school_name) as school_name,
      coalesce(c.course_name, b.course_name) as course_name,
      coalesce(c.class_group, b.class_group) as class_group,
      case when b.decision is null then c.amount else b.amount end as amount,
      coalesce(c.is_substitution, false) as is_substitution,
      c.delivered_by,
      b.decision, b.note, b.decided_by_name, b.decided_at
    from candidates c
    full join (
      select * from public.attendance_course_bonuses x
      where x.emp_id = v_emp_id and x.month_key = btrim(p_month_key)
    ) b on b.activity_id = c.activity_id and b.bonus_kind = c.bonus_kind
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'activity_id', m.activity_id,
      'bonus_kind', m.bonus_kind,
      'meeting_date', m.meeting_date,
      'school_name', m.school_name,
      'course_name', m.course_name,
      'class_group', m.class_group,
      'amount', m.amount,
      'is_substitution', m.is_substitution,
      'delivered_by_names', (
        select coalesce(jsonb_agg(coalesce(nullif(btrim(ci.full_name), ''), d.id::text) order by d.id), '[]'::jsonb)
        from unnest(coalesce(m.delivered_by, '{}'::bigint[])) d(id)
        left join public.contacts_instructors ci on ci.emp_id = d.id
      ),
      'decision', m.decision,
      'note', m.note,
      'decided_by_name', m.decided_by_name,
      'decided_at', m.decided_at
    ) order by m.meeting_date, m.course_name, m.bonus_kind), '[]'::jsonb)
  into v_rows
  from merged m;

  return jsonb_build_object(
    'employee_id', v_emp_id::text,
    'month_key', btrim(p_month_key),
    'editable', not v_closed and (v_role = 'admin' or not coalesce(v_locked, false)),
    'closed', v_closed,
    'rows', v_rows
  );
end;
$$;

create or replace function public.decide_attendance_course_bonus(
  p_employee_id text,
  p_month_key text,
  p_activity_id text,
  p_bonus_kind text,
  p_decision text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_actor_emp bigint;
  v_name text;
  v_emp_id bigint;
  v_month text := btrim(coalesce(p_month_key, ''));
  v_candidate record;
  v_existing public.attendance_course_bonuses%rowtype;
  v_amount numeric;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select a.role, a.emp_id, a.name into v_role, v_actor_emp, v_name from attendance_private.bonus_actor() a;
  if v_role is null or v_role not in ('admin', 'operation_manager', 'activities_manager', 'manager', 'instructor_manager') then
    raise exception 'attendance_bonus_permission_denied' using errcode = '42501';
  end if;
  if coalesce(btrim(p_employee_id), '') !~ '^[0-9]+$' then
    raise exception 'invalid_employee_id' using errcode = '22023';
  end if;
  if v_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month_key' using errcode = '22023';
  end if;
  if p_bonus_kind not in ('mid', 'end') or p_decision not in ('approved', 'rejected') then
    raise exception 'attendance_bonus_invalid_decision' using errcode = '22023';
  end if;
  if length(coalesce(v_note, '')) > 500 then
    raise exception 'attendance_bonus_note_too_long' using errcode = '22023';
  end if;
  v_emp_id := btrim(p_employee_id)::bigint;
  if not public.attendance_manager_can_review_employee(v_emp_id) then
    raise exception 'attendance_bonus_permission_denied' using errcode = '42501';
  end if;
  if v_role <> 'admin' and v_actor_emp = v_emp_id then
    raise exception 'attendance_bonus_self_decision_forbidden' using errcode = '42501';
  end if;
  if attendance_private.bonus_month_dispatched(v_emp_id, v_month) then
    raise exception 'attendance_bonus_month_closed' using errcode = '55000';
  end if;
  if v_role <> 'admin' and exists (
    select 1 from public.attendance_month_approvals m
    where m.emp_id = v_emp_id and m.month_key = v_month and m.status = 'locked'
  ) then
    raise exception 'attendance_bonus_month_locked' using errcode = '55000';
  end if;

  select * into v_existing from public.attendance_course_bonuses b
  where b.activity_id = p_activity_id and b.bonus_kind = p_bonus_kind and b.emp_id = v_emp_id
  for update;

  select * into v_candidate from attendance_private.bonus_candidates(v_month) c
  where c.activity_id = p_activity_id and c.bonus_kind = p_bonus_kind and c.emp_id = v_emp_id
  limit 1;

  if v_candidate.activity_id is null and (v_existing.id is null or v_existing.month_key <> v_month) then
    raise exception 'attendance_bonus_not_found' using errcode = '22023';
  end if;

  if p_decision = 'approved' then
    select case p_bonus_kind when 'mid' then t.mid_amount else t.end_amount end into v_amount
    from public.instructor_bonus_terms t
    where t.emp_id = v_emp_id
      and case p_bonus_kind when 'mid' then t.mid_eligible else t.end_eligible end;
    if coalesce(v_amount, 0) <= 0 then
      raise exception 'attendance_bonus_not_eligible' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.attendance_course_bonuses o
      where o.activity_id = p_activity_id and o.bonus_kind = p_bonus_kind
        and o.decision = 'approved' and o.emp_id <> v_emp_id
    ) then
      raise exception 'attendance_bonus_already_approved' using errcode = '23505';
    end if;
  end if;

  insert into public.attendance_course_bonuses as b (
    activity_id, bonus_kind, emp_id, month_key, meeting_date, decision, amount,
    school_name, course_name, class_group, note, decided_by_user_id, decided_by_name, decided_at
  ) values (
    p_activity_id, p_bonus_kind, v_emp_id, v_month,
    coalesce(v_candidate.meeting_date, v_existing.meeting_date),
    p_decision, case when p_decision = 'approved' then v_amount end,
    coalesce(v_candidate.school_name, v_existing.school_name, ''),
    coalesce(v_candidate.course_name, v_existing.course_name, ''),
    coalesce(v_candidate.class_group, v_existing.class_group, ''),
    v_note, auth.uid(), coalesce(v_name, ''), now()
  )
  on conflict (activity_id, bonus_kind, emp_id) do update set
    decision = excluded.decision,
    amount = excluded.amount,
    note = excluded.note,
    decided_by_user_id = excluded.decided_by_user_id,
    decided_by_name = excluded.decided_by_name,
    decided_at = excluded.decided_at;

  return public.get_attendance_course_bonuses(v_emp_id::text, v_month);
end;
$$;

create or replace function public.get_payroll_attendance_course_bonuses(p_month_key text)
returns table (
  employee_id text,
  employee_name text,
  month_key text,
  bonus_kind text,
  amount numeric,
  meeting_date date,
  school_name text,
  course_name text,
  class_group text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.app_can_read_payroll_control_approvals() then
    raise exception 'payroll_attendance_permission_denied' using errcode = '42501';
  end if;
  if coalesce(btrim(p_month_key), '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'invalid_month_key' using errcode = '22023';
  end if;
  return query
  select b.emp_id::text, coalesce(nullif(btrim(ci.full_name), ''), b.emp_id::text), b.month_key,
         b.bonus_kind, b.amount, b.meeting_date, b.school_name, b.course_name, b.class_group
  from public.attendance_course_bonuses b
  join public.payroll_control_approvals p on p.id = b.payroll_approval_id and p.status = 'approved_for_payroll'
  left join public.contacts_instructors ci on ci.emp_id = b.emp_id
  where b.month_key = btrim(p_month_key) and b.decision = 'approved'
  order by 2, b.meeting_date, b.course_name, b.bonus_kind;
end;
$$;

revoke all on function public.admin_get_instructor_bonus_terms(text) from public, anon;
revoke all on function public.admin_set_instructor_bonus_terms(text, boolean, numeric, boolean, numeric) from public, anon;
revoke all on function public.get_attendance_course_bonuses(text, text) from public, anon;
revoke all on function public.decide_attendance_course_bonus(text, text, text, text, text, text) from public, anon;
revoke all on function public.get_payroll_attendance_course_bonuses(text) from public, anon;
grant execute on function public.admin_get_instructor_bonus_terms(text) to authenticated;
grant execute on function public.admin_set_instructor_bonus_terms(text, boolean, numeric, boolean, numeric) to authenticated;
grant execute on function public.get_attendance_course_bonuses(text, text) to authenticated;
grant execute on function public.decide_attendance_course_bonus(text, text, text, text, text, text) to authenticated;
grant execute on function public.get_payroll_attendance_course_bonuses(text) to authenticated;
