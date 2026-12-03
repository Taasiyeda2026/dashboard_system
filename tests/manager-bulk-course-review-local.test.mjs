import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Run against the disposable attendance-stability runtime only.
test('bulk approval rechecks the live meeting, travel, scope and version and commits atomically', {
  skip: !process.env.ATTENDANCE_STABILITY_STATUS
}, async () => {
  const { admin, anonymous, bootstrap, db, instructor, ok } = await import('./helpers/attendance-stability-local.mjs');
  const migration = name => readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8');
  try {
    await bootstrap();
    const reviews = await migration('20260927053500_attendance_manager_record_reviews.sql');
    const lifecycle = await migration('20261202131932_attendance_review_lifecycle.sql');
    const paidHours = await migration('20261101161531_attendance_manager_course_and_cancellation_saves.sql');
    await db.query(reviews.slice(0, reviews.indexOf('create or replace function public.get_manager_attendance_record_reviews')));
    await db.query(lifecycle.slice(lifecycle.indexOf('-- The review action'), lifecycle.indexOf('create function public.cancel_manager_attendance_signature')));
    await db.query('create schema if not exists attendance_private; create schema if not exists private');
    await db.query(paidHours.slice(0, paidHours.indexOf('create or replace function attendance_private.normalize_course_paid_hours')));
    await db.query(`
      alter table attendance_records add column source_attendance_record_id uuid;
      alter table contacts_instructors add column active boolean default true;
      alter table attendance_month_approvals add column manager_approved_at timestamptz,
        add column submitted_at timestamptz, add column submitted_by_name text,
        add column submitted_on_behalf boolean, add column submitted_on_behalf_by_user_id uuid,
        add column submitted_on_behalf_by_name text, add column submitted_on_behalf_reason text,
        add column submitted_on_behalf_at timestamptz, add column updated_at timestamptz;
      create table attendance_travel_compensations(source_attendance_record_id uuid, generated_attendance_record_id uuid,
        calculation_status text, calculated_cancellation_minutes int, final_cancellation_minutes int);
      create table bulk_fixture_meetings(emp_id bigint, meeting_date date, payload jsonb);
      create or replace function private.av2_get_instructor_resolved_meetings(bigint,date,date) returns jsonb language sql stable as
        $$ select coalesce(jsonb_agg(payload),'[]') from public.bulk_fixture_meetings where emp_id=$1 and meeting_date between $2 and $3 $$;
      create function public.app_current_role() returns text language sql stable as
        $$ select role from public.users where auth_user_id=auth.uid() $$;
      create or replace function private.attendance_daily_travel_can_signoff(public.attendance_daily_travel_reports)
        returns boolean language sql stable as $$ select $1.no_travel and $1.review_status='approved' $$;
    `);
    await db.query(lifecycle.slice(0, lifecycle.indexOf('do $migration$')));
    await db.query(reviews.slice(reviews.indexOf('create or replace function public.get_manager_attendance_record_reviews'),
      reviews.indexOf('comment on table public.attendance_manager_record_reviews')));
    await db.query(await migration('20261104001800_daily_travel_instructor_month_submit_guard.sql'));
    await db.query('revoke all on function public.av2_submit_attendance_month(text,text) from public,anon; grant execute on function public.av2_submit_attendance_month(text,text) to authenticated');
    await db.query(await migration('20261203210000_manager_bulk_course_review.sql'));
    const worker = await instructor(99061, null);
    await db.query("update contacts_instructors set direct_manager='Bulk QA manager' where emp_id=$1", [worker.emp]);
    const password = 'Fixture-only-password-99062';
    const email = 'travel-qa-99062@example.test';
    const actor = ok(await admin.auth.admin.createUser({email,password,email_confirm:true}), 'create manager fixture');
    await db.query("insert into users(user_id,auth_user_id,username,role,full_name,emp_id,auth_email) values('99062',$1,'99062','activities_manager','Bulk QA manager','99062',$2)", [actor.user.id,email]);
    const manager = anonymous();
    ok(await manager.auth.signInWithPassword({email,password}), 'manager sign-in');
    const adminEmail = 'travel-qa-99063@example.test';
    const adminActor = ok(await admin.auth.admin.createUser({email: adminEmail,password,email_confirm:true}), 'create admin fixture');
    await db.query("insert into users(user_id,auth_user_id,username,role,full_name,emp_id,auth_email) values('99063',$1,'99063','admin','QA admin','99063',$2)", [adminActor.user.id,adminEmail]);
    const qaAdmin = anonymous();
    ok(await qaAdmin.auth.signInWithPassword({email: adminEmail,password}), 'admin sign-in');
    await db.query("insert into attendance_month_approvals(emp_id,month_key,status) values($1,'2026-11','reopened')", [worker.emp]);
    for (const [day,end] of [[10,'10:00'],[11,'10:30'],[12,'10:00']]) {
      const date = `2026-11-${day}`;
      const meeting = {row_id: 'fixture-course', meeting_date: date, meeting_no: day, activity_type: 'קורס',
        start_time: '09:00', end_time: end, school: 'בית ספר בדיקה', authority: 'רשות בדיקה', program_name: 'קורס בדיקה'};
      await db.query('insert into bulk_fixture_meetings values($1,$2,$3)', [worker.emp,date,meeting]);
      ok(await worker.client.from('attendance_records').insert({
        emp_id: worker.emp, report_date: date, activity_type: 'קורס', activity_row_id: 'fixture-course',
        meeting_no: day, start_time: '09:00', end_time: '10:00', total_hours: 1,
        school_name_snapshot: 'בית ספר בדיקה', authority_name_snapshot: 'רשות בדיקה', program_name_snapshot: 'קורס בדיקה'
      }), 'instructor writes own attendance');
      await db.query("insert into attendance_daily_travel_reports(emp_id,travel_date,no_travel,review_status,cancellation_minutes) values($1,$2,true,'approved',$3)", [worker.emp,date,day === 12 ? 20 : 0]);
    }
    await db.query("notify pgrst, 'reload schema'");
    const submitted = ok(await worker.client.rpc('av2_submit_attendance_month', {
      p_month_key: '2026-11', p_submitted_by_name: 'מדריך בדיקה'
    }), 'instructor submits attendance');
    assert.equal(submitted.status, 'submitted');
    const { rows } = await db.query('select id as record_id, updated_at::text from attendance_records where emp_id=$1 order by report_date', [worker.emp]);
    const request = (client, records, apply = false) => client.rpc('manager_bulk_course_review', {
      p_employee_id: worker.emp, p_month: '2026-11-01', p_records: records, p_apply: apply
    });
    assert.deepEqual(ok(await request(manager, rows), 'eligible records').map(row => row.record_id), [rows[0].record_id]);
    for (const client of [worker.client, anonymous()]) assert.ok((await request(client, rows)).error);
    await db.query("update contacts_instructors set direct_manager='Another manager' where emp_id=$1", [worker.emp]);
    assert.equal((await request(manager, [rows[0]], true)).error.code, '42501');
    await db.query("update contacts_instructors set direct_manager='Bulk QA manager' where emp_id=$1", [worker.emp]);
    assert.match((await request(manager, rows, true)).error.message, /selection_changed/);
    assert.equal((await db.query('select count(*)::int as n from attendance_manager_record_reviews')).rows[0].n, 0);
    await db.query("update bulk_fixture_meetings set payload = jsonb_set(payload,'{end_time}','\"11:00\"') where meeting_date='2026-11-10'");
    assert.match((await request(manager, [rows[0]], true)).error.message, /selection_changed/);
    await db.query("update bulk_fixture_meetings set payload = jsonb_set(payload,'{end_time}','\"10:00\"') where meeting_date='2026-11-10'");
    assert.match((await request(manager, [{...rows[0],updated_at:'2020-01-01T00:00:00Z'}], true)).error.message, /selection_changed/);
    assert.equal(ok(await request(manager, [rows[0]], true), 'persist eligible record').length, 1);
    const readReviews = client => client.rpc('get_manager_attendance_record_reviews', {
      p_record_ids: rows.map(row => row.record_id)
    });
    assert.deepEqual(ok(await readReviews(qaAdmin), 'admin reads manager approval').map(row => row.record_id), [rows[0].record_id]);
    assert.deepEqual(ok(await readReviews(manager), 'manager reads approval').map(row => row.record_id), [rows[0].record_id]);

    await db.query('drop function public.manager_bulk_course_review(bigint,date,jsonb,boolean)');
    assert.equal((await db.query("select to_regprocedure('public.manager_bulk_course_review(bigint,date,jsonb,boolean)') as rpc")).rows[0].rpc, null);
    assert.deepEqual(ok(await readReviews(qaAdmin), 'admin reads approval after rollback').map(row => row.record_id), [rows[0].record_id]);
  } finally {
    await db.end();
  }
});
