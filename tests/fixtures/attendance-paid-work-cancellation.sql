create role anon;
create role authenticated;
create schema private;
create schema attendance_private;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select '00000000-0000-0000-0000-000000000001'::uuid
$$;

create table public.attendance_records (
  id uuid primary key default gen_random_uuid(), emp_id bigint, report_date date,
  start_time time, end_time time, total_hours numeric(8,2) not null,
  activity_type text, generation_kind text, course_dashboard_sources jsonb,
  source_attendance_record_id uuid, school_id bigint, school_name_snapshot text,
  authority_id bigint, authority_name_snapshot text, activity_name_snapshot text,
  destination_address_snapshot text, training_mode text, operation_meeting_mode text,
  roundtrip_km numeric default 0, public_transport boolean, public_transport_cost numeric,
  expenses numeric, created_at timestamptz default now(), updated_at timestamptz default now()
);
create unique index fixture_payable_source on public.attendance_records (source_attendance_record_id)
where generation_kind = 'daily_travel_cancellation';

create table public.attendance_daily_travel_reports (
  id uuid primary key default gen_random_uuid(), emp_id bigint, travel_date date,
  legs jsonb not null, no_travel boolean not null default false, total_km numeric, cancellation_minutes integer,
  public_transport_cost numeric, review_status text, approved_km numeric, approved_cancellation_minutes integer,
  approved_public_transport_cost numeric, review_by uuid, review_at timestamptz, review_note text,
  reported_by uuid, reported_at timestamptz, updated_at timestamptz, context_fingerprint text,
  unique (emp_id, travel_date)
);
create table public.attendance_daily_travel_audit (
  emp_id bigint, travel_date date, previous_status text, previous_approved_km numeric,
  previous_approved_cancellation_minutes integer, previous_approved_public_transport_cost numeric, reason text, actor uuid
);
create table public.attendance_manager_record_reviews (
  record_id uuid primary key, status text, approved_record_updated_at timestamptz
);
create table public.attendance_month_approvals (emp_id bigint, month_key text, status text, manager_approved_at timestamptz, manager_approved_snapshot jsonb);
create table public.users (emp_id bigint, auth_user_id uuid, role text, full_name text, name text, username text, is_active boolean);
create table public.contacts_instructors (emp_id bigint, address text, direct_manager text);
create table public.schools (id bigint primary key, route_verified_address text);
create function public.av2_attendance_month_is_closed(bigint, date) returns boolean language sql stable as $$
  select exists (select 1 from public.attendance_month_approvals where emp_id = $1 and month_key = to_char($2,'YYYY-MM') and status='locked')
$$;
create function public.av2_can_write_month(date) returns boolean language sql stable as $$ select true $$;
create function public.scheduling_cached_travel_route(text,text) returns table(duration_minutes integer) language sql stable as $$ select 20 $$;
create function private.av2_daily_travel_context_fingerprint(bigint,date) returns text language sql stable as $$ select 'fixture' $$;
create function public.av2_travel_day_component_conflicts(bigint,date,numeric,numeric,numeric,boolean)
returns table(status text) language sql stable as $$ select null::text where false $$;
