-- Extensions to the disposable attendance travel fixture.
create schema if not exists private;
alter table public.contacts_instructors add column active text default 'yes';
alter table public.attendance_month_approvals add column manager_approved_at timestamptz;
alter table public.attendance_records
  add column source_attendance_record_id uuid,
  add column updated_at timestamptz default now(),
  add column total_hours numeric,
  add column program_name text,
  add column program_name_snapshot text,
  add column meeting_no integer,
  add column expenses numeric,
  add column roundtrip_km numeric,
  add column public_transport boolean,
  add column public_transport_cost numeric,
  add column expense_details text,
  add column notes text,
  add constraint attendance_independent_expense_cutover check (
    report_date < date '2026-11-01' or generation_kind is not null
    or (coalesce(expenses,0)=0 and expense_details is null)
  );
create table public.attendance_record_attachments(record_id uuid);
create table public.attendance_record_correction_audit(record_id uuid);
create table public.attendance_travel_compensations(
  source_attendance_record_id uuid, generated_attendance_record_id uuid,
  final_cancellation_minutes integer, manually_overridden boolean, override_by uuid,
  override_at timestamptz, updated_at timestamptz, review_status text
);
