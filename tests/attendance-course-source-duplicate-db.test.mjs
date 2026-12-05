import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { promisify } from 'node:util';

const run = promisify(execFile);

test('December course duplicates are blocked across database sessions and at monthly approval', {
  skip: process.env.ATTENDANCE_DUPLICATE_DB_TEST !== '1'
}, async () => {
  const container = execFileSync('docker', [
    'run', '--rm', '-d', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:16-alpine'
  ], { encoding: 'utf8' }).trim();
  const psql = ['exec', '-i', container, 'psql', '-X', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'];
  const sql = input => execFileSync('docker', psql, { input, encoding: 'utf8' });
  const insert = (id, row, start, date = '2026-12-08', employee = 1, meeting = 2) => `
    insert into attendance_records (id, emp_id, report_date, activity_type, start_time, course_dashboard_sources)
    values (${id}, ${employee}, '${date}', 'קורס', '${start}',
      '[{"row_id":"${row}","meeting_no":${meeting}}]');
  `;
  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await run('docker', ['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']);
        break;
      } catch (error) {
        if (attempt === 19) throw error;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }

    sql(`
      create role anon;
      create role authenticated;
      create schema private;
      create table attendance_records (
        id integer primary key, emp_id bigint, report_date date, activity_type text,
        generation_kind text, start_time time, end_time time, activity_row_id text, meeting_no integer,
        school_id bigint, course_business_identity jsonb, course_dashboard_sources jsonb,
        activity_name_snapshot text, updated_at timestamptz default now()
      );
      create table attendance_manager_record_reviews (
        record_id integer, status text, approved_record_updated_at timestamptz
      );
      create table attendance_month_approvals (
        emp_id bigint, month_key text, status text, manager_approved_at timestamptz
      );
      create function get_payroll_attendance_records(bigint[],date,date)
      returns table(record_id integer, employee_id bigint, attendance_date date, start_time time)
      language sql as $$ select id, emp_id, report_date, start_time from attendance_records $$;
      create function app_current_role() returns text language sql as $$ select 'admin'::text $$;
      create function attendance_manager_can_review_employee(bigint) returns boolean
      language sql as $$ select false $$;
      ${insert(1, 'old', '09:00', '2026-11-08')}
      ${insert(2, 'old', '10:00', '2026-11-08')}
      ${insert(3, 'existing', '09:00')}
      ${insert(4, 'existing', '10:00')}
      insert into attendance_month_approvals values (1,'2026-11','submitted'),(1,'2026-12','submitted');
    `);
    const dailyMigration = readFileSync(new URL('../supabase/migrations/20261110212300_attendance_travel_integrity_bundle.sql', import.meta.url), 'utf8');
    const dailyLockStart = dailyMigration.indexOf('create or replace function private.av2_lock_daily_travel_attendance()');
    const dailyLockEnd = dailyMigration.indexOf('for each row execute function private.av2_lock_daily_travel_attendance();', dailyLockStart);
    assert.ok(dailyLockStart >= 0 && dailyLockEnd > dailyLockStart);
    sql(dailyMigration.slice(dailyLockStart, dailyLockEnd) + 'for each row execute function private.av2_lock_daily_travel_attendance();');
    sql(readFileSync(new URL('../supabase/migrations/20261205210000_attendance_course_source_duplicate_guard.sql', import.meta.url), 'utf8'));

    sql(`
      update attendance_month_approvals set status='locked' where month_key='2026-11';
      update attendance_records set activity_name_snapshot='corrected' where id=3;
      do $$
      begin
        if not (select private.attendance_has_duplicate_record(a) from attendance_records a where id=3) then
          raise exception 'existing duplicate must be flagged';
        end if;
        begin
          update attendance_month_approvals set status='locked' where month_key='2026-12';
          raise exception 'duplicate month was approved';
        exception when check_violation then
          if sqlerrm <> 'attendance_duplicate_records_in_month' then raise; end if;
        end;
      end $$;
    `);

    // Two separate connections represent separate devices with different request identifiers.
    const first = run('docker', [...psql, '-c', `begin; ${insert(5, 'new', '09:00')} select pg_sleep(1); commit;`]);
    const second = run('docker', [...psql, '-c', insert(6, 'new', '11:00')]);
    const outcomes = await Promise.allSettled([first, second]);
    assert.equal(outcomes.filter(outcome => outcome.status === 'fulfilled').length, 1);
    assert.match(outcomes.find(outcome => outcome.status === 'rejected').reason.stderr, /attendance_duplicate_course_source/);
    await assert.rejects(run('docker', [...psql, '-c', insert(7, 'new', '12:00')]), error => /attendance_duplicate_course_source/.test(error.stderr));
    sql(`
      ${insert(8, 'new', '11:00', '2026-12-08', 2)}
      ${insert(9, 'new', '12:00', '2026-12-08', 1, 3)}
      delete from attendance_records where id=4;
      update attendance_month_approvals set status='locked' where month_key='2026-12';
    `);
  } finally {
    await run('docker', ['stop', container]);
  }
});
