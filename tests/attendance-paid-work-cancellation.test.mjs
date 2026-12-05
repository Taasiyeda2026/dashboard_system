import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { dailyTravelCancellationMinutes, summarizeDailyTravel } from '../attendance/src/services/daily-travel.js';
import { buildMonthlySummaryItems } from '../attendance/src/components/monthly-report-summary.js';
import { buildAdminAttendanceTotals } from '../frontend/src/admin-attendance-totals.js';
import { buildCorrectedAttendanceWorkbook } from '../frontend/src/screens/attendance-control.js';
import * as XLSX from 'xlsx';

const engine = process.env.ATTENDANCE_PGLITE_MODULE;
const sqlTest = (name, fn) => test(name, { skip: !engine && 'Set ATTENDANCE_PGLITE_MODULE to a local PGlite module' }, fn);
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const migrationDir = new URL('../supabase/migrations/', import.meta.url);
const definition = (file, name) => {
  const pattern = new RegExp('create or replace function (?:private|public|attendance_private)\\.' +
    name + '\\([\\s\\S]*?\\bas\\s+(\\$\\w*\\$)[\\s\\S]*?\\1\\s*;', 'i');
  return read('supabase/migrations/' + file).match(pattern)[0];
};
let db;
const query = async (sql, params) => (await db.query(sql, params)).rows;
const value = async (sql, params) => Object.values((await query(sql, params))[0])[0];
const exec = sql => db.exec(sql);
const day = '2026-11-09';
const uid = '00000000-0000-0000-0000-000000000001';

before(async () => {
  if (!engine) return;
  const { PGlite } = await import(engine);
  db = new PGlite();
  await exec(read('tests/fixtures/attendance-paid-work-cancellation.sql'));
  await exec(definition('20261101161531_attendance_manager_course_and_cancellation_saves.sql', 'course_work'));
  await exec(definition('20261104001600_daily_travel_route_integrity.sql', 'av2_daily_travel_route_matches'));
  const sameSite = '20261203230031_attendance_same_institution_work_sequence.sql';
  for (const name of ['av2_daily_travel_same_institution','av2_daily_travel_effective_legs','av2_get_daily_travel']) {
    await exec(definition(sameSite, name));
  }
  const migration = readdirSync(migrationDir).find(name => name.endsWith('_attendance_paid_work_cancellation_guard.sql'));
  await exec(read('supabase/migrations/' + migration));
  await exec(`create trigger invalidate_work after insert or update or delete on attendance_records
    for each row execute function av2_invalidate_daily_travel_after_activity_change();`);
});

beforeEach(async () => {
  if (!db) return;
  await exec(`truncate attendance_daily_travel_reports, attendance_manager_record_reviews,
    attendance_records, attendance_month_approvals, attendance_daily_travel_audit, users, contacts_instructors;
    insert into users values (1,'${uid}','instructor','Fixture',null,null,true);
    insert into contacts_instructors values (1,'בית',null);`);
});
after(async () => { if (db) await db.close(); });

async function work(date, start, end, hours, { school = 1, sources, activity = 'קורס' } = {}) {
  return value(`insert into attendance_records (emp_id,report_date,start_time,end_time,total_hours,
    activity_type,school_id,school_name_snapshot,course_dashboard_sources)
    values (1,$1,$2,$3,$4,$5,$6,$6::bigint::text,$7) returning id`,
  [date,start,end,hours,activity,school,sources == null ? null : JSON.stringify(sources)]);
}

async function report(date, { outbound = 35, returning = 40, transit = false } = {}) {
  const legs = await value('select av2_preview_daily_travel($1)', [date]);
  const submitted = legs.map(leg => ({ ...leg,
    minutes: leg.kind === 'outbound' ? (transit ? 0 : outbound) : leg.kind === 'return' ? returning : leg.minutes,
    kilometers: leg.sameLocation || leg.kind === 'outbound' && transit ? 0 : 12,
    mode: leg.kind === 'outbound' && transit ? 'public_transport' : 'car',
    transportCost: leg.kind === 'outbound' && transit ? 15 : 0
  }));
  return value('select av2_save_daily_travel($1,$2::jsonb,false)', [date,JSON.stringify(submitted)]);
}

async function manager() { await exec("update users set role='admin'"); }
async function review(date, decision = 'approve', kilometers = null, minutes = null) {
  return value('select av2_review_daily_travel(1,$1,$2,$3,$4)', [date,decision,kilometers,minutes]);
}

sqlTest('November 9 retains the original course hours and refunds and removes only the two ineligible legs', async () => {
  await work(day,'08:00','10:00',2);
  await work(day,'10:05','11:35',2);
  await work(day,'12:00','13:30',2,{school:2});
  const initial = await report(day);
  assert.equal(initial.cancellation_minutes, 0);
  assert.equal(initial.total_km, 36);
  assert.equal(await value("select sum(total_hours)::int from attendance_records where activity_type='קורס'"), 6);
  await manager();
  await assert.rejects(review(day,'correct',36,25), /attendance_cancellation_exceeds_unpaid_time/);
  assert.equal((await review(day)).approved_cancellation_minutes, 0);
  const payable = (await query("select total_hours,roundtrip_km from attendance_records where generation_kind='daily_travel_cancellation'"))[0];
  assert.deepEqual(payable,{total_hours:'0.00',roundtrip_km:'36'});
});

sqlTest('historical positive same-site time is capped by paid coverage and new work sequences still have no automatic travel', async () => {
  const first = await work(day,'08:00','10:00',2);
  const second = await work(day,'10:05','11:35',2);
  const third = await work(day,'12:00','13:30',2,{school:2});
  const legs = [
    {kind:'between',fromRecordId:first,toRecordId:second,sameLocation:true,minutes:5},
    {kind:'between',fromRecordId:second,toRecordId:third,sameLocation:false,minutes:25}
  ];
  assert.equal(await value('select private.av2_daily_cancellation_cap(1,$1,$2::jsonb)',[day,JSON.stringify(legs)]),5);
  assert.equal((await report(day)).cancellation_minutes,0);
});

sqlTest('November 1 synchronizes 90 authorized minutes from a stale 3-hour row on every retry', async () => {
  const date = '2026-11-01';
  const source = await work(date,'09:00','10:30',2);
  const initial = await report(date,{outbound:105,returning:75});
  assert.equal(initial.cancellation_minutes,90);
  await manager();
  await review(date);
  await exec("update attendance_records set total_hours=3 where generation_kind='daily_travel_cancellation'");
  assert.equal(await value("select av2_month_has_double_cancellation(1,'2026-11')"),true);
  for (let i = 0; i < 2; i++) await value('select av2_sync_daily_travel_payable(1,$1)',[date]);
  assert.equal(await value("select count(*)::int from attendance_records where generation_kind='daily_travel_cancellation'"),1);
  assert.deepEqual((await query("select total_hours,roundtrip_km,source_attendance_record_id from attendance_records where generation_kind='daily_travel_cancellation'"))[0],
    {total_hours:'1.50',roundtrip_km:'24',source_attendance_record_id:source});
  assert.equal(await value("select av2_month_has_double_cancellation(1,'2026-11')"),false);
});

sqlTest('paid intervals are per session; working online inside a gap or deducting home travel cannot leak minutes', async () => {
  const sources = [
    {start_time:'08:00',end_time:'09:30'},{start_time:'08:00',end_time:'09:30'},
    {start_time:'10:35',end_time:'11:20'}
  ];
  const record = await work(day,'08:00','11:20',3,{sources});
  assert.match(await value("select private.av2_paid_record_windows(a)::text from attendance_records a where id=$1",[record]),
    /10:00:00".*10:35:00".*11:35:00"/);
  await work(day,'11:38','11:44',0.1,{activity:'זום'});
  await work(day,'12:05','13:05',1,{school:2});
  const preview = await value('select av2_preview_daily_travel($1)',[day]);
  assert.equal(preview[1].eligibleMinutes,24);
  assert.equal((await report(day,{transit:true,returning:46})).cancellation_minutes,25);
  await manager();
  const approved = await review(day);
  assert.equal(approved.approved_cancellation_minutes,25);
  assert.equal(Number(approved.approved_public_transport_cost),15);
  assert.equal(Number(approved.approved_km),24);
});

sqlTest('manual same-site gaps can be approved; overlapping paid and duplicate intervals cannot', async () => {
  await work(day,'08:00','09:30',2);
  await work(day,'13:00','14:00',1);
  const approve = id => query(`insert into attendance_manager_record_reviews
    select id, 'approved', updated_at from attendance_records where id=$1`,[id]);
  const free = await work(day,'10:00','11:00',1,{activity:'ביטול זמן'});
  await approve(free);
  const overlap = await work(day,'09:45','10:00',0.25,{activity:'ביטול זמן'});
  await assert.rejects(approve(overlap), /attendance_cancellation_exceeds_unpaid_time/);
  const duplicate = await work(day,'10:30','11:15',0.75,{activity:'ביטול זמן'});
  await assert.rejects(approve(duplicate), /attendance_cancellation_exceeds_unpaid_time/);
});

sqlTest('a paid-hours-only change invalidates an approval; invalid snapshots and monthly locks stop signoff', async () => {
  const id = await work(day,'08:00','09:30',2);
  await work(day,'11:00','12:00',1,{school:2});
  await report(day);
  await manager();
  await review(day);
  await assert.rejects(exec(`insert into attendance_month_approvals values
    (1,'2026-11','locked',now(),'{"rows":[]}')`), /attendance_cancellation_payable_mismatch/);
  await query('update attendance_records set total_hours=2.25 where id=$1',[id]);
  assert.equal(await value('select review_status from attendance_daily_travel_reports'),'pending_review');
  await exec("insert into attendance_month_approvals(emp_id,month_key,status) values(1,'2026-11','locked')");
  await assert.rejects(review(day), /attendance_month_locked/);
});

sqlTest('a later meeting at the end of paid work, 30 minutes later, or 60 minutes later keeps the exact true gap', async () => {
  for (const [date, start, end, expected] of [
    ['2026-12-01','10:00','11:00',0],
    ['2026-12-02','10:30','11:30',30],
    ['2026-12-03','11:00','12:00',60]
  ]) {
    await work(date,'08:00','09:30',2);
    await work(date,start,end,1,{school:2});
    assert.equal((await report(date,{outbound:44,returning:45})).cancellation_minutes,expected);
  }
});

sqlTest('automatic approval uses the uncovered remainder after a valid manual payment; an overlapping manual approval is refused', async () => {
  await work(day,'08:00','09:30',2);
  await work(day,'11:00','12:00',1,{school:2});
  const manual = await work(day,'10:00','10:30',0.5,{activity:'ביטול זמן'});
  const approve = id => query(`insert into attendance_manager_record_reviews
    select id,'approved',updated_at from attendance_records where id=$1`,[id]);
  await approve(manual);
  assert.equal((await report(day)).cancellation_minutes,30);
  await manager();
  await assert.rejects(review(day,'correct',36,31), /attendance_cancellation_exceeds_unpaid_time/);
  assert.equal((await review(day)).approved_cancellation_minutes,30);
  const duplicateAuto = await work(day,'10:40','10:50',0.17,{activity:'ביטול זמן'});
  await assert.rejects(approve(duplicateAuto), /attendance_cancellation_exceeds_unpaid_time/);
});

test('browser preview uses the capped interval and preserves a save path for unresolved paid windows', () => {
  const legs = [
    { kind:'outbound',minutes:70,kilometers:10,anchorSecond:28800,paidCoverage:[[24800,25200]] },
    { kind:'between',minutes:25,gapMinutes:25,eligibleMinutes:0,kilometers:17 },
    { kind:'return',minutes:45,kilometers:18 }
  ];
  assert.equal(dailyTravelCancellationMinutes(legs),18);
  assert.equal(summarizeDailyTravel(legs).kilometers,45);
  legs[1].eligibleMinutes = null;
  assert.equal(summarizeDailyTravel(legs).complete,true);
  assert.equal(summarizeDailyTravel(legs).cancellationMinutes,null);
});

test('instructor approved summary, manager total and payroll export agree to the minute', () => {
  const generated = {recordId:'auto', employeeId:'1', date:day, activityType:'ביטול זמן',
    generationKind:'daily_travel_cancellation', workHours:0.07,kilometers:17,publicTransport:true,publicTransportCost:10};
  const instructor = buildMonthlySummaryItems([], [{
    travel_date:day,cancellation_minutes:6,approved_cancellation_minutes:4,total_km:17
  }]);
  assert.equal(instructor.find(row => row.key==='approved-daily-travel-cancellation').value,'0:04');
  const totals = buildAdminAttendanceTotals([generated],{monthKey:'2026-11',employeeIds:['1']});
  assert.equal(totals.hoursByType.get('ביטול זמן'),4 / 60);
  const workbook = buildCorrectedAttendanceWorkbook([{final:generated}],[{employeeId:'1',employmentType:'תעשיידע'}]);
  const [headers, values] = XLSX.utils.sheet_to_json(workbook.Sheets['סיכום חודשי'],{header:1});
  assert.equal(values[headers.indexOf('שעות ביטול זמן')],'0:04');
});
