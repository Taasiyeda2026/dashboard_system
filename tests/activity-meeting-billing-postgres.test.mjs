import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const url = process.env.FINANCE_TEST_DATABASE_URL;
if (url) {
  const parsed = new URL(url);
  if (!['127.0.0.1', 'localhost'].includes(parsed.hostname) || parsed.pathname !== '/codex_finance_test') {
    throw new Error('Use a disposable localhost codex_finance_test database');
  }
}
const db = url && new pg.Client({ connectionString: url });
const read = (file) => readFile(new URL(file, import.meta.url), 'utf8');
let date;
async function sql(query) {
  return (await db.query(query)).rows;
}
async function billing() {
  return (await sql("select finance_private.billing_source_rows(a) as rows from public.activities a where row_id='a'"))[0].rows[0];
}

before(async () => {
  if (!db) return;
  await db.connect();
  await sql('drop schema if exists scheduling_manual_private cascade; drop schema if exists attendance_private cascade; drop schema if exists finance_private cascade; drop schema if exists activity_workflow cascade; drop schema if exists public cascade; drop schema if exists auth cascade; create schema public;');
  await sql(await read('./fixtures/finance-billing-schema.sql'));
  const migrate = async (name) => sql(await read(`../supabase/migrations/${name}.sql`));
  await migrate('20260821190000_finance_transaction_accounts');
  await migrate('20260821203000_finance_transaction_issuance_modes');
  await sql('alter function reserve_finance_transaction_account(uuid,date,text,text,text,jsonb) rename to reserve_finance_transaction_account_legacy_impl');
  await migrate('20261029222210_finance_funder_billing');
  await migrate('20261029224142_finance_receipts_manual_accounts');
  await sql('alter function finance_private.billing_rows(public.activities,uuid,timestamptz) rename to billing_source_rows');
  await sql(`create function finance_private.billing_rows(a public.activities, ignored uuid default null, at_time timestamptz default now())
    returns jsonb language sql stable as $$select finance_private.billing_source_rows(a,ignored,at_time)$$`);
  await sql('create schema activity_workflow');
  const workflow = await read('../supabase/migrations/20261215131500_activity_role_requests.sql');
  const patch = workflow.match(/create function activity_workflow\.patch[\s\S]*?end \$\$;/i)?.[0];
  assert.ok(patch);
  await sql(patch);
  await migrate('20261217190000_activity_meeting_billing_cancellation');
  date = (await sql("select (date_trunc('month',now())::date-2)::text as date"))[0].date;
});
after(async () => { if (db) await db.end(); });

test('finance filters the exact cancelled slot, preserves the activity dates and restores eligibility on unmark', {skip: !db}, async () => {
  await sql(`
    insert into schools values(1,'123');
    insert into authorities values(1,'רשות א');
    insert into funding_sources values('11111111-1111-4111-8111-111111111111','גפ״ן');
    insert into activities(id,row_id,school_id,authority_id,school,authority,funding,price,sessions,end_time,activity_name,activity_no,status,date_1,date_2)
      values(1,'a',1,1,'בית ספר','רשות א','גפ״ן',5000,'2','12:00','פעילות','123','פתוח','${date}','${date}');
    insert into activity_funding_sources values(1,'11111111-1111-4111-8111-111111111111',5000);
  `);
  const original = await billing();
  assert.deepEqual(original.unbilledSlots.map(row=>row.slot), [1, 2]);
  await sql(`update activities set billing_cancelled_meetings='{"2":"${date}"}' where row_id='a'`);
  const cancelled = await billing();
  assert.deepEqual(cancelled.unbilledSlots.map(row=>row.slot), [1]);
  assert.equal(cancelled.issuableAmount, 2500);
  assert.ok(cancelled.fullFundingBlockedReason);
  assert.deepEqual(await sql("select date_1::text, date_2::text, sessions from activities where row_id='a'"), [{ date_1: date, date_2: date, sessions: '2' }]);
  assert.deepEqual(await sql('select * from course_meeting_cancellations'), []);
  await assert.rejects(sql("update activities set billing_cancelled_meetings='{\"2\":\"2000-01-01\"}'"), /invalid_activity_meeting_cancellation/);
  await sql("update activities set billing_cancelled_meetings='{}' where row_id='a'");
  assert.deepEqual((await billing()).unbilledSlots.map(row=>row.slot), [1, 2]);

  await sql("select set_config('test.uid','44444444-4444-4444-8444-444444444444',false),set_config('test.app_role','admin',false),set_config('test.role','authenticated',false)");
  await sql(`update activities set billing_cancelled_meetings='{"2":"${date}"}'`);
  const line = { activity_row_id:'a', funding_source_id:cancelled.fundingSourceId, performance_month:cancelled.period,
    expected_amount:cancelled.issuableAmount, meeting_slots:[1,2], issue_mode:'automatic' };
  const reserve = async (lines) => db.query("select (reserve_finance_transaction_account($1,$2,'123','ignored',null,$3)).id",
    [crypto.randomUUID(), (await sql("select (date_trunc('month',now() at time zone 'Asia/Jerusalem')::date-1)::text as cutoff"))[0].cutoff, JSON.stringify(lines)]);
  await assert.rejects(reserve([line]), /billing_changed|stale|eligible/i);
  line.meeting_slots = [1];
  const id = (await reserve([line])).rows[0].id;
  await assert.rejects(reserve([line]), /billing_blocked|stale|eligible/i);
  await sql(`select set_config('test.role','service_role',false);
    select acquire_finance_dispatch('${id}','33333333-3333-4333-8333-333333333333');
    select finalize_finance_billing('${id}','33333333-3333-4333-8333-333333333333','test.pdf','hash','drive','folder','item','url');`);
  await assert.rejects(sql(`update activities set billing_cancelled_meetings='{"1":"${date}","2":"${date}"}'`), /activity_meeting_already_billed/);
  assert.deepEqual(await sql(`select document_status,total_amount::int as total_amount from finance_transaction_accounts where id='${id}'`),
    [{ document_status:'issued', total_amount:2500 }]);
});

test('review reproduces five overlaps, rolls back and counts the replacement once for payroll and billing', {skip: !db}, async () => {
  const migration = name => read(`../supabase/migrations/${name}.sql`);
  const workflow = await migration('20261215131500_activity_role_requests');
  const delegated = await migration('20261218121000_delegated_activity_operations');
  const install = async (source, start, end = 'end $$;') => {
    const pos = source.indexOf(start);
    const last = source.indexOf(end, pos);
    assert.ok(pos >= 0 && last > pos, start);
    await sql(source.slice(pos, last + end.length));
  };
  await sql(await read('./fixtures/review-schedule.sql'));
  for (const name of ['submit_activity_request','archive_activity','review_activity_request']) {
    await install(workflow, 'create function public.' + name);
  }
  await install(await migration('20260807120000_course_scheduling_proposed_dates'),
    'create or replace function public.scheduling_activity_official_meetings','$$;');
  await install(await migration('20261126142551_manual_scheduling_official_schedule'),
    'CREATE OR REPLACE FUNCTION public.scheduling_effective_meetings','$function$;');
  await install(await migration('20261114223000_management_course_instructors_admin_approval'),
    'create or replace function scheduling_manual_private.checks');
  await sql(await migration('20261220070000_manual_scheduling_neighbours'));
  await install(delegated, 'create function scheduling_manual_private.delegated_blockers','$$;');
  await install(delegated, 'create function activity_workflow.delegated_patch');
  await install(delegated, 'create function activity_workflow.validate_reviewed_schedule');
  await install(delegated, 'do $activity_workflow_definitions$', 'end $activity_workflow_definitions$;');
  const approve = () => sql("select review_activity_request('request','approved') result");
  await sql("set test.permission='true'; set test.app_role='admin'");
  await assert.rejects(approve(), /scheduling_conflict_detected/);
  await sql(await migration('20261220134500_review_schedule_conflicts'));
  await sql("set test.permission='false'");
  await assert.rejects(approve(), /forbidden_review/);
  await sql("set test.permission='true'; set test.app_role='operator'");
  await assert.rejects(approve(), /designated_activity_reviewer_required/);
  await sql("set test.app_role='admin'");
  await assert.rejects(approve(), err => {
    assert.equal(err.message, 'scheduling_conflict_detected');
    const rows = JSON.parse(err.detail);
    assert.deepEqual(rows.map(r => r.date), ['2026-12-30','2027-01-06','2027-01-13','2027-01-20','2027-01-27']);
    return rows.every(r => r.rowId === 'other' && r.activity === 'AI' && r.startTime === '10:05:00' && r.endTime === '11:45:00');
  });
  assert.deepEqual(await sql(`select r.status, a.date_15, a.sessions, a.billing_cancelled_meetings,
    (select count(*)::int from activity_meetings) notes from activities a join edit_requests r on r.source_row_id=a.row_id`),
    [{status:'pending',date_15:null,sessions:'14',billing_cancelled_meetings:{},notes:0}]);
  await sql(`update activities set date_1='2026-12-02',date_2='2027-02-03',date_3=null,date_4=null,date_5=null
    where row_id='other'; update edit_requests set requested_by_user_id='regular'`);
  await assert.rejects(approve(), err => JSON.parse(err.detail).map(r => r.date).join() === '2027-02-03');
  await sql(`update activities set billing_cancelled_meetings='{"2":"2027-02-03"}' where row_id='other';
    insert into attendance_records values('2026-12-02',null,null,'[{"row_id":"edited"}]')`);
  await assert.rejects(approve(), /meeting_attendance_already_reported/);
  await sql("delete from attendance_records; update edit_requests set requested_by_user_id='1500'");
  // Force a late failure after the activity and note writes.
  await sql("alter table edit_requests add constraint fail_review check (status <> 'approved')");
  await assert.rejects(approve(), /fail_review/);
  assert.deepEqual(await sql(`select date_15,sessions,billing_cancelled_meetings,
    (select count(*)::int from activity_meetings) notes from activities where row_id='edited'`),
    [{date_15:null,sessions:'14',billing_cancelled_meetings:{},notes:0}]);
  await sql("alter table edit_requests drop constraint fail_review");
  assert.equal((await approve())[0].result.status, 'approved');
  assert.deepEqual(await sql(`select date_15::text,sessions,billing_cancelled_meetings,notes
    from activities join activity_meetings on source_row_id=row_id where row_id='edited' and meeting_no='7'`),
    [{date_15:'2027-02-03',sessions:'15',billing_cancelled_meetings:{7:'2026-12-02'},notes:'cancelled'}]);
  const choices = async date => (await sql(`select attendance_private.instructor_rows_for_date(55,'${date}') items`))[0].items;
  assert.deepEqual((await choices('2026-12-02')).map(x=>x.row_id), ['other']);
  assert.deepEqual((await choices('2027-02-03')).map(x=>[x.row_id,x.meeting_no]), [['edited',14]]);
  await assert.rejects(approve(), /edit_request_already_reviewed/);
  await sql(`insert into schools(id,semel_mosad) values(101,'123');
    insert into funding_sources values('22222222-2222-4222-8222-222222222222','גפ״ן');
    update activities set price=1500,school_id=101,school='test' where row_id='edited';
    insert into activity_funding_sources values(101,'22222222-2222-4222-8222-222222222222',1500)`);
  const [{rows}] = await sql(`select finance_private.billing_source_rows(a,null,'2027-03-01') as rows
    from activities a where row_id='edited'`);
  assert.deepEqual(rows.flatMap(r => r.unbilledSlots.map(s => s.slot)), [1,2,3,4,5,6,8,9,10,11,12,13,14,15]);
  // Removing a cancellation alone must revalidate the restored meeting.
  await assert.rejects(sql(`select activity_workflow.validate_reviewed_schedule(a,'{"billing_cancelled_meetings":{}}')
    from activities a where row_id='edited'`), /scheduling_conflict_detected/);
});
