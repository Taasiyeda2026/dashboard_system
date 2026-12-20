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
  await sql('drop schema if exists finance_private cascade; drop schema if exists activity_workflow cascade; drop schema if exists public cascade; drop schema if exists auth cascade; create schema public;');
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

test('a cancelled slot and its later makeup contribute exactly one billable meeting', {skip: !db}, async () => {
  await sql(`
    insert into schools values(20,'456');
    insert into authorities values(20,'רשות');
    insert into funding_sources values('22222222-2222-4222-8222-222222222222','מקור');
    insert into activities(id,row_id,school_id,authority_id,school,authority,funding,price,sessions,end_time,
      activity_name,activity_no,status,date_7,date_15)
      values(20,'makeup',20,20,'בית ספר','רשות','מקור',3000,'15','11:50','פעילות','456','פתוח','2026-12-02','2027-02-03');
    insert into activity_funding_sources values(20,'22222222-2222-4222-8222-222222222222',3000);
    update activities set billing_cancelled_meetings='{"7":"2026-12-02"}' where id=20;
  `);
  const rows = await sql(`select slot->>'slot' as meeting,slot->>'date' as date
    from activities a, jsonb_array_elements(finance_private.billing_source_rows(a,null,'2027-03-15')) item,
    jsonb_array_elements(item->'unbilledSlots') slot where a.id=20`);
  assert.deepEqual(rows, [{meeting:'15',date:'2027-02-03'}]);
});
