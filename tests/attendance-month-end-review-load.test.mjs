import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { latestReportDate } from '../attendance/src/services/month-gate.service.js';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20261229120000_attendance_month_end_travel_and_review_load.sql');
const bridge = read('frontend/src/payroll-attendance-v2-bridge.js');
const workspace = read('frontend/src/manager-board-workspace-runtime.js');
const control = read('frontend/src/screens/attendance-control.js');
const api = read('frontend/src/api.js');
const activity = read('frontend/src/screens/shared/activity-management-data.js');

test('travel day list uses the shared latest-report-date rule', () => {
  assert.match(migration, /create or replace function public\.av2_latest_report_date/i);
  assert.match(migration, /v_latest := public\.av2_latest_report_date\(\)/);
  assert.match(migration, /v_to:=least\(coalesce\(p_to, v_latest\), v_latest\)/);
  assert.doesNotMatch(migration, /least\(coalesce\(p_to,\(now\(\) at time zone 'Asia\/Jerusalem'\)::date\)/);
  assert.doesNotMatch(migration, /create or replace function public\.av2_save_daily_travel/i);
});

test('review load shares one payroll-record result and keeps permission scope', () => {
  assert.match(migration, /get_attendance_review_bundle/);
  assert.match(migration, /attendance_review_travel_compensations_for_records/);
  assert.match(migration, /attendance_review_location_contexts_for_records/);
  assert.match(bridge, /get_attendance_review_bundle/);
  assert.match(control, /employeeIds: selectedInstructorId \? \[selectedInstructorId\] : rosterEmployeeIds/);
  assert.match(api, /\['activities_manager', 'manager', 'instructor_manager'\]\.includes\(role\)\) compactScope = true/);
  assert.match(activity, /get_payroll_attendance_records_for_activity_rows/);
  assert.match(workspace, /throw failure/);
});

test('latest report date matches the attendance month-end window, including year rollover', () => {
  const cases = [
    ['2026-12-26', '2026-12-26'],
    ['2026-12-27', '2026-12-31'],
    ['2026-12-29', '2026-12-31'],
    ['2026-12-31', '2026-12-31'],
    ['2027-01-01', '2027-01-01'],
    ['2028-02-25', '2028-02-29'],
    ['2026-11-25', '2026-11-25'],
    ['2026-11-26', '2026-11-30']
  ];
  for (const [today, expected] of cases) {
    const [year, month, day] = today.split('-').map(Number);
    assert.equal(latestReportDate(new Date(year, month - 1, day, 12)), expected, today);
  }
});

const psql = (sql, db = 'postgres') => execFileSync('sudo', ['-u', 'postgres', 'psql', '-d', db, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();

test('isolated database applies the date rule and counts one payroll read per review bundle', (t) => {
  try {
    psql('select 1');
  } catch {
    t.skip('local postgres is unavailable');
    return;
  }
  psql('drop database if exists attendance_review_load');
  psql('create database attendance_review_load');
  const db = (sql) => psql(sql, 'attendance_review_load');
  db(`
    create table payroll_calls(n int);
    insert into payroll_calls values (0);
    create function get_payroll_attendance_records(bigint[], date, date)
    returns table(record_id uuid) language plpgsql as $$
    begin
      update payroll_calls set n = n + 1;
      return query select '11111111-1111-4111-8111-111111111111'::uuid;
    end $$;
    create function get_attendance_review_records(bigint[], date, date)
    returns jsonb language sql as $$
      select coalesce(jsonb_agg(jsonb_build_object('record_id', record_id)), '[]'::jsonb)
      from get_payroll_attendance_records(null, null, null)
    $$;
    create function attendance_review_travel_compensations_for_records(uuid[])
    returns table(source_record_id uuid) language sql as $$
      select record_id from unnest($1) record_id
    $$;
    create function attendance_review_location_contexts_for_records(uuid[])
    returns table(record_id uuid) language sql as $$
      select record_id from unnest($1) record_id
    $$;
    create function get_payroll_attendance_travel_compensations(bigint[], date, date)
    returns table(source_record_id uuid) language sql as $$
      select record_id from get_payroll_attendance_records($1, $2, $3)
    $$;
    create function get_payroll_attendance_location_contexts(bigint[], date, date)
    returns table(record_id uuid) language sql as $$
      select record_id from get_payroll_attendance_records($1, $2, $3)
    $$;
  `);
  const before = db(`
    select get_attendance_review_records(null, '2026-12-01', '2026-12-31');
    select count(*) from get_payroll_attendance_travel_compensations(null, '2026-12-01', '2026-12-31');
    select count(*) from get_payroll_attendance_location_contexts(null, '2026-12-01', '2026-12-31');
    select n from payroll_calls;
  `).split('\n').at(-1);
  assert.equal(before, '3');

  const latestSql = migration.slice(
    migration.indexOf('CREATE OR REPLACE FUNCTION public.av2_latest_report_date'),
    migration.indexOf('CREATE OR REPLACE FUNCTION public.av2_list_instructor_travel_days')
  );
  const bundleSql = migration.slice(
    migration.indexOf('CREATE OR REPLACE FUNCTION public.get_attendance_review_bundle'),
    migration.indexOf('CREATE OR REPLACE FUNCTION public.get_payroll_attendance_records_for_activity_rows')
  );
  db(latestSql);
  db(bundleSql);
  db('update payroll_calls set n = 0');
  const after = db(`
    select public.get_attendance_review_bundle(null, '2026-12-01', '2026-12-31') is not null;
    select n from payroll_calls;
  `).split('\n').at(-1);
  assert.equal(after, '1');
  assert.equal(db(`select public.av2_latest_report_date('2026-12-29')`), '2026-12-31');
  assert.equal(db(`select public.av2_latest_report_date('2026-12-26')`), '2026-12-26');
  assert.equal(db(`select public.av2_latest_report_date('2026-12-31')`), '2026-12-31');
  assert.equal(db(`select public.av2_latest_report_date('2027-01-01')`), '2027-01-01');
  assert.equal(db(`select public.av2_latest_report_date('2028-02-25')`), '2028-02-29');
  assert.equal(db(`select public.av2_latest_report_date('2026-11-26')`), '2026-11-30');

  db(`
    create schema if not exists auth;
    create function auth.uid() returns uuid language sql as $$ select '11111111-1111-4111-8111-111111111111'::uuid $$;
    create table users(auth_user_id uuid, emp_id text, is_active boolean, role text);
    insert into users values ('11111111-1111-4111-8111-111111111111', '1506', true, 'instructor');
    create table activities(
      row_id bigint, emp_id bigint, emp_id_2 text, activity_name text, activity_type text,
      date_1 date, date_2 date, date_3 date, date_4 date, date_5 date, date_6 date, date_7 date,
      date_8 date, date_9 date, date_10 date, date_11 date, date_12 date, date_13 date, date_14 date,
      date_15 date, date_16 date, date_17 date, date_18 date, date_19 date, date_20 date, date_21 date,
      date_22 date, date_23 date, date_24 date, date_25 date, date_26 date, date_27 date, date_28 date,
      date_29 date, date_30 date, date_31 date, date_32 date, date_33 date, date_34 date, date_35 date
    );
    insert into activities(row_id, emp_id, activity_name, activity_type, date_1, date_2)
    values (1, 1506, 'פעילות', 'פרונטלי', '2026-12-30', '2026-12-31');
    create table course_meeting_instructor_history(activity_id bigint, meeting_date date, emp_id text);
    create table course_meeting_cancellations(activity_id bigint, meeting_date date);
    create table instructor_training_schedule(emp_id bigint, training_date date, course_name text, is_online boolean);
    create table attendance_records(
      emp_id bigint, report_date date, generation_kind text, activity_type text,
      training_mode text, operation_meeting_mode text, school_name_snapshot text, activity_name_snapshot text
    );
    create table attendance_daily_travel_reports(emp_id bigint, travel_date date, review_status text, no_travel boolean);
    create table attendance_month_approvals(emp_id bigint, month_key text, status text);
  `);
  const listSql = migration.slice(
    migration.indexOf('CREATE OR REPLACE FUNCTION public.av2_list_instructor_travel_days'),
    migration.indexOf('CREATE OR REPLACE FUNCTION public.attendance_review_travel_compensations_for_records')
  );
  db(listSql);
  const closedDays = JSON.parse(db(`select public.av2_list_instructor_travel_days('2026-12-01','2026-12-31')`));
  assert.deepEqual(closedDays.map((day) => day.date).sort(), ['2026-12-30', '2026-12-31']);
  assert.equal(closedDays.every((day) => day.ready === false), true);
  db(`insert into attendance_records values
    (1506, '2026-12-30', null, 'פרונטלי', 'physical', 'physical', 'בית ספר', 'פעילות'),
    (1506, '2026-12-31', null, 'פרונטלי', 'physical', 'physical', 'בית ספר', 'פעילות')`);
  const openDays = JSON.parse(db(`select public.av2_list_instructor_travel_days('2026-12-01','2026-12-31')`));
  assert.equal(openDays.every((day) => day.ready === true), true);
  db(`insert into attendance_month_approvals values (1506, '2026-12', 'locked')`);
  const lockedDays = JSON.parse(db(`select public.av2_list_instructor_travel_days('2026-12-01','2026-12-31')`));
  assert.equal(lockedDays.length, 2);
  db(`do $$ begin
    perform public.av2_list_instructor_travel_days('2027-01-01','2027-01-31');
    raise exception 'next_month_was_accepted';
  exception when invalid_parameter_value then
    null;
  end $$;`);
  psql('drop database attendance_review_load');
});
