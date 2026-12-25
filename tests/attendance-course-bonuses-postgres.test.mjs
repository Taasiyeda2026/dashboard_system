import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const url = process.env.ATTENDANCE_BONUS_TEST_DATABASE_URL;
const ADMIN = '00000000-0000-0000-0000-000000000001';
const MANAGER = '00000000-0000-0000-0000-000000000002';
const INSTRUCTOR = '00000000-0000-0000-0000-000000000003';
const FINANCE = '00000000-0000-0000-0000-000000000004';
const SELF_MANAGER = '00000000-0000-0000-0000-000000000005';
const ALEX = 101; // midpoint + end
const BOB = 102; // end only
const CARL = 103; // not eligible
const SELF = 104; // activities manager who also teaches

const dateCols = Array.from({ length: 35 }, (_, i) => `date_${i + 1} date`).join(', ');

async function setupSchema(client) {
  await client.query(`
    drop schema if exists public cascade;
    drop schema if exists auth cascade;
    drop schema if exists attendance_private cascade;
    create schema public;
    create schema auth;
    do $$ begin
      if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
      if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
    end $$;
    grant usage on schema public to authenticated, anon;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create table public.users(auth_user_id uuid, is_active boolean, role text, emp_id text,
      full_name text, name text, username text);
    create table public.contacts_instructors(emp_id bigint primary key, full_name text, direct_manager text, active text);
    create table public.activities(row_id text primary key, activity_type text, school text, grade text,
      class_group text, activity_name text, emp_id bigint, emp_id_2 text, start_date date, end_date date,
      ${dateCols}, billing_cancelled_meetings jsonb not null default '{}'::jsonb);
    create table public.course_meeting_cancellations(activity_id text, meeting_date date);
    create table public.course_meeting_instructor_history(activity_id text, meeting_date date, emp_id text,
      previous_emp_id text, assignment_kind text);
    create table public.attendance_records(id uuid primary key default gen_random_uuid(), emp_id bigint,
      report_date date, generation_kind text, course_dashboard_sources jsonb);
    create table public.attendance_month_approvals(emp_id bigint, month_key text, status text);
    create table public.payroll_control_approvals(id uuid primary key default gen_random_uuid(),
      employee_id text, month_key text, status text, unique(employee_id, month_key));
    create function public.attendance_manager_can_review_employee(p_employee_id bigint) returns boolean
    language sql stable as $$
      select coalesce((select case when u.role in ('admin','operation_manager') then true
        when u.role in ('activities_manager','manager','instructor_manager') then
          exists(select 1 from public.contacts_instructors ci where ci.emp_id=p_employee_id and ci.direct_manager=u.full_name)
        else false end from public.users u where u.auth_user_id=auth.uid() and u.is_active), false)
    $$;
    create function public.app_can_read_payroll_control_approvals() returns boolean language sql stable as $$
      select coalesce((select u.role in ('admin','finance') from public.users u where u.auth_user_id=auth.uid()), false)
    $$;
    insert into public.users values
      ('${ADMIN}', true, 'admin', null, 'אדמין', null, null),
      ('${MANAGER}', true, 'activities_manager', null, 'מנהלת', null, null),
      ('${INSTRUCTOR}', true, 'instructor', '${ALEX}', 'אלכס', null, null),
      ('${FINANCE}', true, 'finance', null, 'כספים', null, null),
      ('${SELF_MANAGER}', true, 'activities_manager', '${SELF}', 'מנהל מדריך', null, null);
    insert into public.contacts_instructors values
      (${ALEX}, 'אלכס', 'מנהלת', 'yes'), (${BOB}, 'בוב', 'מנהלת', 'yes'),
      (${CARL}, 'כרמל', 'מנהלת', 'yes'), (${SELF}, 'מנהל מדריך', 'מנהל מדריך', 'yes');
  `);
}

async function addCourse(client, rowId, empId, dates, extra = {}) {
  const cols = ['row_id', 'activity_type', 'school', 'grade', 'class_group', 'activity_name', 'emp_id', 'start_date', 'end_date'];
  const values = [rowId, 'course', `בית ספר ${rowId}`, 'ה', '1', `קורס ${rowId}`, empId, dates[0], dates[dates.length - 1]];
  dates.forEach((date, i) => { cols.push(`date_${i + 1}`); values.push(date); });
  Object.entries(extra).forEach(([k, v]) => { cols.push(k); values.push(v); });
  await client.query(`insert into public.activities(${cols.join(',')}) values (${values.map((_, i) => `$${i + 1}`).join(',')})`, values);
}

async function report(client, empId, date, rowId) {
  await client.query(
    'insert into public.attendance_records(emp_id, report_date, course_dashboard_sources) values ($1, $2, $3)',
    [empId, date, JSON.stringify([{ row_id: rowId, meeting_no: 1 }])]
  );
}

test('course bonuses: eligibility, actual execution, decisions, payroll and isolation', { skip: !url }, async () => {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const as = (uid) => client.query("select set_config('test.uid', $1, true)", [uid || '']);
  const rpc = async (fn, args) => (await client.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) r`, args)).rows[0].r;
  const rejects = async (fn, expected) => {
    await client.query('savepoint s');
    try { await assert.rejects(fn, (e) => e.message === expected || e.message.includes(expected)); }
    finally { await client.query('rollback to savepoint s'); await client.query('release savepoint s'); }
  };
  const rows = async (emp, month = '2026-12') => (await rpc('get_attendance_course_bonuses', [String(emp), month])).rows;
  const decide = (emp, rowId, kind, decision, note = null) =>
    rpc('decide_attendance_course_bonus', [String(emp), '2026-12', rowId, kind, decision, note]);
  try {
    await client.query('begin');
    await setupSchema(client);
    await client.query(await readFile(new URL('../supabase/migrations/20261226010000_attendance_course_bonuses.sql', import.meta.url), 'utf8'));

    // Terms are admin-only.
    await as(MANAGER);
    await rejects(() => rpc('admin_set_instructor_bonus_terms', [String(ALEX), true, 200, true, 300]), 'attendance_bonus_permission_denied');
    await rejects(() => rpc('admin_get_instructor_bonus_terms', [String(ALEX)]), 'attendance_bonus_permission_denied');
    await as(ADMIN);
    await rejects(() => rpc('admin_set_instructor_bonus_terms', [String(BOB), false, null, true, 0]), 'attendance_bonus_amount_required');
    await rpc('admin_set_instructor_bonus_terms', [String(ALEX), true, 200, true, 300]);
    await rpc('admin_set_instructor_bonus_terms', [String(BOB), false, 999, true, 250]);
    await rpc('admin_set_instructor_bonus_terms', [String(CARL), false, null, false, null]);
    await rpc('admin_set_instructor_bonus_terms', [String(SELF), false, null, true, 150]);
    const bobTerms = await rpc('admin_get_instructor_bonus_terms', [String(BOB)]);
    assert.equal(bobTerms.mid_eligible, false);
    assert.equal(bobTerms.mid_amount, null);
    assert.equal(Number(bobTerms.end_amount), 250);

    // A: Alex, 10 meetings. Midpoint #5 (Dec 1) is held; end is in January.
    await addCourse(client, 'A', ALEX, ['2026-11-03', '2026-11-10', '2026-11-17', '2026-11-24', '2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22', '2026-12-29', '2027-01-05']);
    await report(client, ALEX, '2026-12-01', 'A');
    // E: Alex, midpoint in November (already paid outside the system), end on Dec 10.
    await addCourse(client, 'E', ALEX, ['2026-11-05', '2026-11-12', '2026-11-19', '2026-11-26', '2026-12-03', '2026-12-10']);
    await report(client, ALEX, '2026-11-19', 'E');
    await report(client, ALEX, '2026-12-10', 'E');
    // B: Bob, end only. Midpoint Dec 9 is ignored, end Dec 23 is held.
    await addCourse(client, 'B', BOB, ['2026-12-02', '2026-12-09', '2026-12-16', '2026-12-23']);
    await report(client, BOB, '2026-12-09', 'B');
    await report(client, BOB, '2026-12-23', 'B');
    // C: Bob, last planned meeting cancelled for billing; end becomes Dec 21.
    await addCourse(client, 'C', BOB, ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28'], { billing_cancelled_meetings: '{"4":"2026-12-28"}' });
    await report(client, BOB, '2026-12-21', 'C');
    // C2: Bob, cancellation table removes the last meeting; Dec 22 meeting was not held.
    await addCourse(client, 'C2', BOB, ['2026-12-08', '2026-12-15', '2026-12-22', '2026-12-29']);
    await client.query("insert into public.course_meeting_cancellations values ('C2','2026-12-29')");
    // D: Carl is not eligible.
    await addCourse(client, 'D', CARL, ['2026-12-04', '2026-12-11']);
    await report(client, CARL, '2026-12-11', 'D');
    // F: Bob is permanent; Alex substituted at the final meeting.
    await addCourse(client, 'F', BOB, ['2026-12-01', '2026-12-17']);
    await report(client, ALEX, '2026-12-17', 'F');
    await client.query("insert into public.course_meeting_instructor_history values ('F','2026-12-17','101','102','single_meeting_substitution')");
    // S: activities manager teaching his own group.
    await addCourse(client, 'S', SELF, ['2026-12-02', '2026-12-16']);
    await report(client, SELF, '2026-12-16', 'S');

    await as(MANAGER);
    const alex = await rows(ALEX);
    assert.deepEqual(alex.map((r) => `${r.activity_id}:${r.bonus_kind}:${r.meeting_date}:${Number(r.amount)}`).sort(),
      ['A:mid:2026-12-01:200', 'E:end:2026-12-10:300', 'F:end:2026-12-17:300']);
    assert.equal(alex.find((r) => r.activity_id === 'F').is_substitution, true);
    assert.deepEqual(alex.find((r) => r.activity_id === 'F').delivered_by_names, ['אלכס']);
    const bob = await rows(BOB);
    assert.deepEqual(bob.map((r) => `${r.activity_id}:${r.bonus_kind}:${r.meeting_date}`).sort(),
      ['B:end:2026-12-23', 'C:end:2026-12-21', 'F:end:2026-12-17']);
    assert.equal((await rows(CARL)).length, 0);
    assert.equal((await rows(ALEX, '2026-11')).length, 0);

    // The manager cannot sign Bob's month while bonuses wait for a decision.
    await client.query("insert into public.attendance_month_approvals values (102,'2026-12','submitted'),(101,'2026-12','submitted')");
    await rejects(() => client.query("update public.attendance_month_approvals set status='locked' where emp_id=102"), 'attendance_bonus_decisions_pending');

    // Substitution: approve for Alex; Bob's candidate is then resolved, not paid twice.
    await decide(ALEX, 'F', 'end', 'approved');
    await rejects(() => decide(BOB, 'F', 'end', 'approved'), 'attendance_bonus_already_approved');
    assert.equal((await rows(BOB)).some((r) => r.activity_id === 'F'), false);
    await decide(BOB, 'B', 'end', 'approved');
    await decide(BOB, 'C', 'end', 'rejected', 'הקורס לא הושלם');
    const bobDecided = await rows(BOB);
    assert.equal(bobDecided.find((r) => r.activity_id === 'C').decision, 'rejected');
    assert.equal(bobDecided.find((r) => r.activity_id === 'C').amount, null);
    // Midpoint bonus is not offered to an end-only instructor.
    await rejects(() => decide(BOB, 'B', 'mid', 'approved'), 'attendance_bonus_not_found');
    await client.query("update public.attendance_month_approvals set status='locked' where emp_id=102");
    await rejects(() => decide(BOB, 'C', 'end', 'approved'), 'attendance_bonus_month_locked');

    // Self decision by an activities manager is blocked; admin decides instead.
    await as(SELF_MANAGER);
    await rejects(() => decide(SELF, 'S', 'end', 'approved'), 'attendance_bonus_self_decision_forbidden');
    await as(ADMIN);
    await decide(SELF, 'S', 'end', 'approved');

    // Admin approval and dispatch are blocked while Alex has pending bonuses.
    await rejects(() => client.query("insert into public.payroll_control_approvals(employee_id, month_key, status) values ('101','2026-12','admin_approved')"), 'attendance_bonus_decisions_pending');
    await as(MANAGER);
    await decide(ALEX, 'A', 'mid', 'approved');
    await decide(ALEX, 'E', 'end', 'approved', 'נבדק');
    await client.query("update public.attendance_month_approvals set status='locked' where emp_id=101");
    await client.query("insert into public.payroll_control_approvals(employee_id, month_key, status) values ('101','2026-12','admin_approved'),('102','2026-12','admin_approved')");

    // Finance sees bonuses only after dispatch.
    await as(FINANCE);
    assert.equal((await client.query("select * from public.get_payroll_attendance_course_bonuses('2026-12')")).rowCount, 0);
    await client.query("update public.payroll_control_approvals set status='approved_for_payroll' where month_key='2026-12'");
    await client.query("update public.payroll_control_approvals set status='approved_for_payroll' where month_key='2026-12'");
    const paid = (await client.query("select * from public.get_payroll_attendance_course_bonuses('2026-12')")).rows;
    assert.deepEqual(paid.map((r) => `${r.employee_id}:${r.course_name}:${r.bonus_kind}:${Number(r.amount)}`).sort(),
      ['101:קורס A:mid:200', '101:קורס E:end:300', '101:קורס F:end:300', '102:קורס B:end:250']);
    assert.equal(paid.reduce((sum, r) => sum + Number(r.amount), 0), 1050);

    // A dispatched month is closed, even for admin and direct writes.
    await as(ADMIN);
    await rejects(() => decide(ALEX, 'A', 'mid', 'rejected'), 'attendance_bonus_month_closed');
    await rejects(() => client.query("update public.attendance_course_bonuses set amount=1 where activity_id='A'"), 'attendance_bonus_month_closed');
    await rejects(() => client.query("delete from public.attendance_course_bonuses where activity_id='A'"), 'attendance_bonus_month_closed');

    // A later schedule change does not create a second midpoint bonus for the group.
    await client.query("update public.activities set date_11='2027-01-12', date_12='2027-01-19' where row_id='A'");
    await report(client, ALEX, '2026-12-08', 'A');
    const moved = (await rows(ALEX, '2026-12')).filter((r) => r.activity_id === 'A');
    assert.equal(moved.length, 1);
    assert.equal(moved[0].decision, 'approved');
    await client.query("update public.attendance_month_approvals set status='submitted' where emp_id=101");
    await client.query("update public.attendance_month_approvals set status='locked' where emp_id=101");

    // Instructors and other roles have no access to terms, candidates or payroll bonuses.
    await as(INSTRUCTOR);
    await rejects(() => rows(ALEX), 'attendance_bonus_permission_denied');
    await rejects(() => client.query("select * from public.get_payroll_attendance_course_bonuses('2026-12')"), 'payroll_attendance_permission_denied');
    await as(MANAGER);
    await rejects(() => client.query("select * from public.get_payroll_attendance_course_bonuses('2026-12')"), 'payroll_attendance_permission_denied');
    await client.query('savepoint direct');
    await client.query('set local role authenticated');
    await assert.rejects(() => client.query('select * from public.instructor_bonus_terms'), /permission denied/);
    await client.query('rollback to savepoint direct');
    await client.query('set local role authenticated');
    await assert.rejects(() => client.query('select * from public.attendance_course_bonuses'), /permission denied/);
    await client.query('rollback to savepoint direct');
    await client.query('release savepoint direct');
  } finally {
    await client.query('rollback').catch(() => {});
    await client.end();
  }
});

test('payroll summary: requested once per December+ dispatch without blocking the dispatch', { skip: !url }, async () => {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const calls = async () => (await client.query('select body from net_calls order by n')).rows.map((r) => r.body);
  try {
    await client.query('begin');
    await setupSchema(client);
    await client.query(`
      do $$ begin
        if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
      end $$;
      drop schema if exists net cascade;
      drop schema if exists vault cascade;
      create schema net;
      create schema vault;
      create table public.net_calls(n serial, url text, headers jsonb, body jsonb);
      create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}',
        headers jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint
      language plpgsql as $$
      begin
        if body->>'employeeId' = 'boom' then raise exception 'pg_net unavailable'; end if;
        insert into public.net_calls(url, headers, body) values (url, headers, body);
        return 1;
      end $$;
      create table vault.decrypted_secrets(name text, decrypted_secret text);
      create table public.payroll_attendance_dispatches(id uuid primary key default gen_random_uuid(),
        approval_id uuid not null unique, employee_id text not null, month_key text not null,
        dispatched_at timestamptz not null default now());
      create table public.attendance_course_bonuses(emp_id bigint, month_key text, decision text,
        amount numeric, payroll_approval_id uuid);
    `);
    await client.query(await readFile(new URL('../supabase/migrations/20261226020000_attendance_payroll_summary_mail.sql', import.meta.url), 'utf8'));
    await client.query(await readFile(new URL('../supabase/migrations/20261226030000_attendance_payroll_summary_context.sql', import.meta.url), 'utf8'));
    const dispatch = async (emp, month) => (await client.query(
      'insert into public.payroll_attendance_dispatches(approval_id, employee_id, month_key) values (gen_random_uuid(), $1, $2) returning id',
      [emp, month])).rows[0].id;

    // Without the Vault secret the dispatch still succeeds and nothing is sent.
    const noSecret = await dispatch('101', '2026-12');
    assert.deepEqual(await calls(), []);
    await client.query("insert into vault.decrypted_secrets values ('av2_trigger_secret', 's3cret')");

    const dec = await dispatch('102', '2026-12');
    await dispatch('103', '2026-11');
    const sent = await calls();
    assert.equal(sent.length, 1, 'November keeps the existing signature-time email');
    assert.deepEqual(sent[0], { employeeId: '102', monthKey: '2026-12', dispatchId: dec, mode: 'payroll_summary', retry: true });
    const header = (await client.query('select headers from net_calls')).rows[0].headers;
    assert.equal(header['x-av2-trigger-secret'], 's3cret');

    // The summary counts only approved bonuses linked to this payroll transfer.
    const approval = (await client.query('select approval_id from public.payroll_attendance_dispatches where id=$1', [dec])).rows[0].approval_id;
    await client.query(`insert into public.attendance_course_bonuses values
      (102, '2026-12', 'approved', 200, $1), (102, '2026-12', 'approved', 150.5, $1),
      (102, '2026-12', 'rejected', null, $1), (102, '2026-12', 'approved', 999, gen_random_uuid())`, [approval]);
    const context = async (id, emp = '102') => (await client.query(
      "select public.get_payroll_summary_context($1, $2, '2026-12') c", [id, emp])).rows[0].c;
    assert.equal(Number((await context(dec)).bonus_total), 350.5);
    assert.equal(await context(dec, '101'), null);
    assert.equal(Number((await context(noSecret, '101')).bonus_total), 0);

    // A failing HTTP call never rolls back the payroll dispatch.
    const failed = await dispatch('boom', '2026-12');
    assert.ok(failed);

    // A recorded delivery is final; a failure keeps the error for retry.
    await client.query("select public.store_payroll_summary_result($1, null, 'https://sp/x.pdf', 'mail_send_failed:500')", [dec]);
    let row = (await client.query('select * from public.payroll_attendance_dispatches where id=$1', [dec])).rows[0];
    assert.equal(row.summary_mailed_at, null);
    assert.equal(row.summary_error, 'mail_send_failed:500');
    assert.equal(row.summary_attempts, 1);
    await client.query("select public.store_payroll_summary_result($1, now(), 'https://sp/y.pdf', null)", [dec]);
    row = (await client.query('select * from public.payroll_attendance_dispatches where id=$1', [dec])).rows[0];
    assert.ok(row.summary_mailed_at);
    assert.equal(row.summary_error, null);
    assert.equal(row.summary_pdf_sharepoint_url, 'https://sp/y.pdf');
    await client.query('select public.av2_request_payroll_summary($1)', [dec]);
    assert.equal((await calls()).length, 1, 'a mailed summary is never requested again');

    // Recovery picks only unmailed December+ dispatches whose last request is stale.
    await client.query("update public.payroll_attendance_dispatches set summary_requested_at = now() - interval '1 hour'");
    assert.equal((await client.query('select public.av2_retry_payroll_summaries() n')).rows[0].n, 1);
    assert.deepEqual((await calls()).slice(1).map((b) => b.dispatchId), [noSecret]);

    // Only service_role may request or store summaries.
    await client.query('savepoint p');
    await client.query('set local role authenticated');
    await assert.rejects(() => client.query('select public.store_payroll_summary_result($1, now(), null, null)', [dec]), /permission denied/);
    await client.query('rollback to savepoint p');
    await client.query('set local role authenticated');
    await assert.rejects(() => client.query('select public.av2_retry_payroll_summaries()'), /permission denied/);
    await client.query('rollback to savepoint p');
    await client.query('set local role authenticated');
    await assert.rejects(() => context(dec), /permission denied/);
    await client.query('rollback to savepoint p');
  } finally {
    await client.query('rollback').catch(() => {});
    await client.end();
  }
});
