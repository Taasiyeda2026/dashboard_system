import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';

import { buildBootstrapSql } from './helpers/av2-pg-bootstrap.mjs';
import {
  buildWorkSequences,
  dailyTravelCancellationMinutes,
  isSameInstitutionLeg,
  summarizeDailyTravel,
} from '../attendance/src/services/daily-travel.js';
import { mergeDailyTravelLegValues } from '../attendance/src/services/daily-travel-leg-merge.js';
import { exportMonthToExcel } from '../attendance/src/services/excel.service.js';
import { buildCorrectedAttendanceWorkbook } from '../frontend/src/screens/attendance-control.js';

const PG_BIN = '/usr/lib/postgresql/16/bin';
const DB = 'av2_same_institution_test';
const INSTRUCTOR_UID = '11111111-1111-4111-8111-111111111111';
const MANAGER_UID = '22222222-2222-4222-8222-222222222222';
const ADMIN_UID = '33333333-3333-4333-8333-333333333333';
const MIGRATION = 'supabase/migrations/20261203230031_attendance_same_institution_work_sequence.sql';
const PAID_END_MIGRATION = 'supabase/migrations/20261205190012_attendance_cancellation_paid_teaching_end.sql';
const WAITING_MIGRATION = 'supabase/migrations/20261228211000_attendance_same_institution_waiting_gap.sql';

const readRepoFile = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

let tmpRoot = '';
let pgDataDir = '';
let pgPort = 0;
let pgAvailable = false;

const psqlArgs = () => ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '-d', DB, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'];

function psql(sqlText, actorUid = ADMIN_UID) {
  return execFileSync(`${PG_BIN}/psql`, psqlArgs(), {
    input: `SET request.jwt.claim.sub = '${actorUid}';\n${sqlText}`,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

function psqlJson(sqlText, actorUid = ADMIN_UID) {
  return JSON.parse(psql(sqlText, actorUid));
}

function psqlExpectError(sqlText, actorUid = ADMIN_UID) {
  const res = spawnSync(`${PG_BIN}/psql`, psqlArgs(), {
    input: `SET request.jwt.claim.sub = '${actorUid}';\n${sqlText}`,
    encoding: 'utf8',
  });
  assert.notEqual(res.status, 0, 'Expected SQL statement to raise an error');
  return `${res.stderr || ''}\n${res.stdout || ''}`;
}

before(async () => {
  try {
    execFileSync(`${PG_BIN}/psql`, ['--version'], { stdio: 'ignore' });
  } catch {
    return;
  }
  tmpRoot = mkdtempSync(path.join(tmpdir(), 'av2-seq-pg16-'));
  pgDataDir = path.join(tmpRoot, 'data');
  pgPort = await findFreePort();
  execFileSync(`${PG_BIN}/initdb`, ['-D', pgDataDir, '-U', 'postgres', '-A', 'trust'], { stdio: 'pipe' });
  execFileSync(
    `${PG_BIN}/pg_ctl`,
    ['-D', pgDataDir, '-l', path.join(tmpRoot, 'pg.log'), '-o', `-p ${pgPort} -h 127.0.0.1 -k ${tmpRoot}`, 'start'],
    { stdio: 'pipe' },
  );
  execFileSync(`${PG_BIN}/createdb`, ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', DB], { stdio: 'pipe' });

  const systemicBToE = readRepoFile('supabase/migrations/20261105013000_attendance_systemic_b_through_e.sql');
  const doubleCancelMatch = systemicBToE.match(/create or replace function public\.av2_month_has_double_cancellation[\s\S]*?\$\$;/i);
  assert.ok(doubleCancelMatch, 'Expected av2_month_has_double_cancellation definition');
  const deleteMig = readRepoFile('supabase/migrations/20261203141746_attendance_delete_no_return_and_duplicate_guard.sql');
  const deleteFnMatch = deleteMig.match(/CREATE OR REPLACE FUNCTION public\.delete_manager_attendance_record[\s\S]*?\$function\$;/);
  const afterDeleteFnMatch = deleteMig.match(/CREATE OR REPLACE FUNCTION public\.av2_mark_daily_travel_after_attendance_delete[\s\S]*?\$function\$;/);
  assert.ok(deleteFnMatch && afterDeleteFnMatch, 'Expected manager delete functions');

  psql(buildBootstrapSql());
  psql(doubleCancelMatch[0]);
  psql(deleteFnMatch[0]);
  psql(afterDeleteFnMatch[0]);
  psql(readRepoFile('supabase/migrations/20261203213610_attendance_v2_canonical_nov_plus.sql'));
  psql(readRepoFile(MIGRATION));
  psql(`
    CREATE SCHEMA IF NOT EXISTS attendance_private;
    CREATE OR REPLACE FUNCTION attendance_private.course_work(sources jsonb)
    RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$ SELECT '{"paid_minutes":0}'::jsonb $$;
  `);
  psql(readRepoFile(PAID_END_MIGRATION));
  psql(readRepoFile(WAITING_MIGRATION));
  pgAvailable = true;
});

after(() => {
  if (pgDataDir) {
    try {
      execFileSync(`${PG_BIN}/pg_ctl`, ['-D', pgDataDir, 'stop', '-m', 'immediate'], { stdio: 'ignore' });
    } catch {
      // ignore
    }
  }
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

beforeEach(() => {
  if (!pgAvailable) return;
  psql(`
    TRUNCATE public.attendance_records, public.attendance_travel_compensations,
      public.attendance_travel_compensation_events, public.attendance_daily_travel_reports,
      public.attendance_daily_travel_audit, public.attendance_travel_payroll_resolutions,
      public.attendance_expense_reports, public.attendance_month_approvals,
      public.attendance_manager_record_reviews, public.attendance_record_correction_audit,
      public.payroll_control_approvals, private.attendance_manager_record_deletions,
      public.users, public.contacts_instructors, public.schools
    CASCADE;
    INSERT INTO public.users (emp_id, auth_user_id, is_active, role, full_name) VALUES
      (101, '${INSTRUCTOR_UID}', true, 'instructor', 'מדריך בדיקה'),
      (201, '${MANAGER_UID}', true, 'activities_manager', 'מנהל פעילות'),
      (301, '${ADMIN_UID}', true, 'admin', 'אדמין שכר');
    INSERT INTO public.contacts_instructors (emp_id, full_name, employment_type, direct_manager, address) VALUES
      (101, 'מדריך בדיקה', 'שעתי', 'מנהל פעילות', 'תל אביב');
    INSERT INTO public.schools (id, institution_address, route_verified_address) VALUES
      (10, 'חיפה', 'חיפה'), (11, 'עכו', 'עכו'), (12, 'חיפה', 'חיפה');
  `);
});

function requirePg(t) {
  if (!pgAvailable) {
    t.skip('PostgreSQL 16 binaries not available');
    return false;
  }
  return true;
}

let recordCounter = 0;
const recordId = () => `aaaaaaaa-0000-4000-8000-${String(++recordCounter).padStart(12, '0')}`;

/** Inserts same-day activities: [{ start, end, school, address? }]. Returns the record ids. */
function seedDay(date, activities) {
  const ids = activities.map(() => recordId());
  const values = activities.map((a, i) => {
    const hours = (Number(a.end.slice(0, 2)) * 60 + Number(a.end.slice(3)) - Number(a.start.slice(0, 2)) * 60 - Number(a.start.slice(3))) / 60;
    const school = a.school == null ? 'NULL' : a.school;
    const address = a.address == null ? 'NULL' : `'${a.address}'`;
    const name = a.name == null ? `'בית ספר ${a.school}'` : `'${a.name}'`;
    return `('${ids[i]}', 101, '${date}', '${a.start}', '${a.end}', ${hours}, 'קורס', ${school}, ${name}, ${address})`;
  }).join(',\n');
  psql(`
    INSERT INTO public.attendance_records
      (id, emp_id, report_date, start_time, end_time, total_hours, activity_type, school_id, school_name_snapshot, destination_address_snapshot)
    VALUES ${values};
  `);
  return ids;
}

/** Builds the legs an instructor client sends; between-leg values are deliberately the old client behaviour. */
function clientLegs(date, ids, { outbound = 60, ret = 70, km = 10, betweenKm = 7, betweenMinutes = 40, tail = 'return' } = {}) {
  const fingerprint = psql(`SELECT private.av2_daily_travel_context_fingerprint(101, '${date}')`);
  const legs = [{
    kind: 'outbound', from: 'בית', to: 'מוסד', toRecordId: ids[0], minutes: outbound, kilometers: km,
    mode: 'car', transportCost: 0, contextFingerprint: fingerprint,
  }];
  for (let i = 0; i < ids.length - 1; i += 1) {
    legs.push({
      kind: 'between', from: 'מוסד', to: 'מוסד', fromRecordId: ids[i], toRecordId: ids[i + 1],
      minutes: betweenMinutes, kilometers: betweenKm, mode: 'car', transportCost: 0, contextFingerprint: fingerprint,
    });
  }
  legs.push({
    kind: tail, from: 'מוסד', to: 'בית', fromRecordId: ids.at(-1), minutes: ret, kilometers: km,
    mode: 'car', transportCost: 0, contextFingerprint: fingerprint,
  });
  return legs;
}

const sqlJson = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;

function saveAsInstructor(date, legs) {
  return psqlJson(`SELECT public.av2_save_daily_travel('${date}', ${sqlJson(legs)}, false)`, INSTRUCTOR_UID);
}

const between = (report) => report.legs.filter((leg) => leg.kind === 'between');

test('1. single activity: outbound and return keep the 45-minute deductible and kilometers', (t) => {
  if (!requirePg(t)) return;
  const ids = seedDay('2026-11-02', [{ start: '09:00', end: '11:00', school: 10 }]);
  const report = saveAsInstructor('2026-11-02', clientLegs('2026-11-02', ids, { outbound: 60, ret: 70, km: 15 }));
  assert.equal(report.legs.length, 2);
  assert.equal(Number(report.cancellation_minutes), 15 + 25);
  assert.equal(Number(report.total_km), 30);
});

test('2. two activities at the same institution: the gap is waiting time, not travel', (t) => {
  if (!requirePg(t)) return;
  const ids = seedDay('2026-11-03', [
    { start: '09:00', end: '10:00', school: 10 },
    { start: '10:40', end: '12:00', school: 10 },
  ]);
  const report = saveAsInstructor('2026-11-03', clientLegs('2026-11-03', ids, { outbound: 60, ret: 70, km: 10, betweenKm: 7, betweenMinutes: 40 }));
  const [gap] = between(report);
  assert.equal(gap.sameLocation, true);
  assert.equal(Number(gap.gapMinutes), 40);
  assert.equal(Number(gap.minutes), 40);
  assert.equal(Number(gap.kilometers), 0);
  assert.equal(gap.mode, 'car');
  assert.equal(Number(gap.transportCost), 0);
  assert.equal(Number(report.cancellation_minutes), 15 + 40 + 25);
  assert.equal(Number(report.total_km), 20, 'no kilometers for the same-institution gap');
  assert.equal(Number(report.public_transport_cost), 0);
});

test('3. three or more activities at the same institution: every gap is part of the sequence', (t) => {
  if (!requirePg(t)) return;
  const ids = seedDay('2026-11-04', [
    { start: '08:00', end: '09:00', school: 10 },
    { start: '09:30', end: '10:30', school: 10 },
    { start: '11:30', end: '12:30', school: 10 },
    { start: '13:00', end: '14:00', school: 10 },
  ]);
  const report = saveAsInstructor('2026-11-04', clientLegs('2026-11-04', ids, { outbound: 50, ret: 60, km: 9, betweenKm: 5, betweenMinutes: 30 }));
  assert.equal(between(report).length, 3);
  assert.deepEqual(between(report).map((gap) => Number(gap.minutes)), [30, 60, 30]);
  for (const gap of between(report)) {
    assert.equal(gap.sameLocation, true);
    assert.equal(Number(gap.kilometers), 0);
  }
  assert.equal(Number(report.cancellation_minutes), 5 + 30 + 60 + 30 + 15);
  assert.equal(Number(report.total_km), 18);
});

test('4. different institutions: travel between them is unchanged and paid in full', (t) => {
  if (!requirePg(t)) return;
  const ids = seedDay('2026-11-05', [
    { start: '09:00', end: '10:00', school: 10 },
    { start: '10:40', end: '12:00', school: 11 },
  ]);
  const report = saveAsInstructor('2026-11-05', clientLegs('2026-11-05', ids, { outbound: 60, ret: 70, km: 10, betweenKm: 7 }));
  const [gap] = between(report);
  assert.equal(gap.sameLocation, false);
  assert.equal(Number(gap.minutes), 40);
  assert.equal(Number(gap.kilometers), 7);
  assert.equal(Number(report.cancellation_minutes), 15 + 40 + 25);
  assert.equal(Number(report.total_km), 27);
});

test('5. same-institution sequence followed by a different institution', (t) => {
  if (!requirePg(t)) return;
  const ids = seedDay('2026-11-08', [
    { start: '08:00', end: '09:00', school: 10 },
    { start: '09:30', end: '10:30', school: 10 },
    { start: '10:55', end: '12:00', school: 11 },
  ]);
  const report = saveAsInstructor('2026-11-08', clientLegs('2026-11-08', ids, { outbound: 45, ret: 45, km: 10, betweenKm: 6, betweenMinutes: 25 }));
  const [first, second] = between(report);
  assert.equal(first.sameLocation, true);
  assert.equal(Number(first.minutes), 30);
  assert.equal(Number(first.kilometers), 0);
  assert.equal(second.sameLocation, false);
  assert.equal(Number(second.minutes), 25);
  assert.equal(Number(second.kilometers), 6);
  assert.equal(Number(report.cancellation_minutes), 55);
  assert.equal(Number(report.total_km), 26);
});

test('5b. institutions are matched by identity: same address counts, different school ids at one address too', (t) => {
  if (!requirePg(t)) return;
  const sameAddressIds = seedDay('2026-11-09', [
    { start: '09:00', end: '10:00', school: 10 },
    { start: '10:30', end: '11:30', school: 12 },
  ]);
  const report = saveAsInstructor('2026-11-09', clientLegs('2026-11-09', sameAddressIds));
  assert.equal(between(report)[0].sameLocation, true);

  const noSchoolIds = seedDay('2026-11-10', [
    { start: '09:00', end: '10:00', school: null, address: 'הרצל 1 חיפה', name: 'א' },
    { start: '10:30', end: '11:30', school: null, address: 'הרצל 1 חיפה', name: 'ב' },
    { start: '12:00', end: '13:00', school: null, address: 'ויצמן 5 עכו', name: 'ג' },
  ]);
  const second = saveAsInstructor('2026-11-10', clientLegs('2026-11-10', noSchoolIds, { betweenMinutes: 30 }));
  assert.deepEqual(between(second).map((leg) => leg.sameLocation), [true, false]);
  assert.equal(Number(between(second)[0].minutes), 30);
  assert.equal(Number(between(second)[1].minutes), 30);
  assert.equal(Number(between(second)[0].kilometers), 0);
});

test('6. no double hours: the gap never becomes cancellation hours on top of reported work hours', (t) => {
  if (!requirePg(t)) return;
  const ids = seedDay('2026-11-11', [
    { start: '09:00', end: '10:00', school: 10 },
    { start: '10:40', end: '12:00', school: 10 },
  ]);
  saveAsInstructor('2026-11-11', clientLegs('2026-11-11', ids, { outbound: 60, ret: 70, km: 10 }));
  const review = psqlJson(`SELECT public.av2_review_daily_travel(101, '2026-11-11', 'approve')`, MANAGER_UID);
  assert.equal(review.review_status, 'approved');
  assert.equal(Number(review.approved_cancellation_minutes), 80);
  assert.equal(Number(review.approved_km), 20);

  const rows = psqlJson(`
    SELECT jsonb_agg(r) FROM public.get_payroll_attendance_records(ARRAY[101]::bigint[], '2026-11-11', '2026-11-11') r
  `);
  const cancellation = rows.filter((row) => row.generation_kind === 'daily_travel_cancellation');
  const worked = rows.filter((row) => row.generation_kind !== 'daily_travel_cancellation');
  assert.equal(cancellation.length, 1);
  assert.ok(Math.abs(cancellation.reduce((sum, row) => sum + Number(row.work_hours), 0) - 80 / 60) < 0.01);
  assert.ok(Math.abs(worked.reduce((sum, row) => sum + Number(row.work_hours), 0) - (1 + 80 / 60)) < 0.01,
    'work hours are exactly the reported activity hours; the gap is paid once as cancellation');
});

test('7. existing open-month reports are corrected by the calculation, without any row update', (t) => {
  if (!requirePg(t)) return;
  const ids = seedDay('2026-11-12', [
    { start: '09:00', end: '10:00', school: 10 },
    { start: '10:40', end: '12:00', school: 10 },
  ]);
  const legacyLegs = clientLegs('2026-11-12', ids).map((leg) => (leg.kind === 'between'
    ? { ...leg, sameLocation: true, gapMinutes: 40, minutes: 0, kilometers: 0 }
    : leg));
  psql(`
    INSERT INTO public.attendance_daily_travel_reports
      (emp_id, travel_date, legs, no_travel, total_km, public_transport_cost, cancellation_minutes, review_status, reported_at, context_fingerprint)
    VALUES (101, '2026-11-12', ${sqlJson(legacyLegs)}, false, 20, 0, 40, 'pending_review', now() - interval '1 minute',
      private.av2_daily_travel_context_fingerprint(101, '2026-11-12'));
  `);
  const storedBefore = psql(`SELECT md5(r::text) FROM public.attendance_daily_travel_reports r WHERE emp_id = 101`);

  const fromReader = psqlJson(`SELECT public.av2_get_daily_travel(101, '2026-11-01', '2026-11-30')`, INSTRUCTOR_UID);
  assert.equal(Number(fromReader[0].cancellation_minutes), 80, 'instructor reader shows the corrected value');
  assert.equal(Number(between(fromReader[0])[0].minutes), 40);

  const fromManager = psqlJson(`SELECT public.av2_list_daily_travel_for_review(ARRAY[101]::bigint[], '2026-11-01', '2026-11-30')`, MANAGER_UID);
  assert.equal(Number(fromManager[0].cancellation_minutes), 80, 'manager and admin screens show the same value');
  assert.equal(Number(fromManager[0].total_km), 20);

  assert.equal(psql(`SELECT md5(r::text) FROM public.attendance_daily_travel_reports r WHERE emp_id = 101`), storedBefore,
    'reading must not rewrite the stored report');

  const review = psqlJson(`SELECT public.av2_review_daily_travel(101, '2026-11-12', 'approve')`, MANAGER_UID);
  assert.equal(Number(review.approved_cancellation_minutes), 80, 'payroll receives the calculated value, not the stale 40');
  assert.equal(Number(review.approved_km), 20);
});

test('8. approved, corrected, signed and locked reports keep their stored values', (t) => {
  if (!requirePg(t)) return;
  const approvedIds = seedDay('2026-11-13', [
    { start: '09:00', end: '10:00', school: 10 },
    { start: '10:40', end: '12:00', school: 10 },
  ]);
  const staleLegs = (date, ids) => clientLegs(date, ids).map((leg) => (leg.kind === 'between'
    ? { ...leg, sameLocation: true, gapMinutes: 40, minutes: 40, kilometers: 0 }
    : leg));
  const insert = (date, ids, status, minutes, km) => psql(`
    INSERT INTO public.attendance_daily_travel_reports
      (emp_id, travel_date, legs, no_travel, total_km, public_transport_cost, cancellation_minutes, review_status,
       approved_km, approved_cancellation_minutes, approved_public_transport_cost, reported_at, review_at, context_fingerprint)
    VALUES (101, '${date}', ${sqlJson(staleLegs(date, ids))}, false, ${km}, 0, 80, '${status}',
      ${km}, ${minutes}, 0, now() - interval '2 minutes', now() - interval '1 minute',
      private.av2_daily_travel_context_fingerprint(101, '${date}'));
  `);
  insert('2026-11-13', approvedIds, 'approved', 80, 20);
  const correctedIds = seedDay('2026-11-16', [
    { start: '09:00', end: '10:00', school: 10 },
    { start: '10:40', end: '12:00', school: 10 },
  ]);
  insert('2026-11-16', correctedIds, 'corrected', 65, 18);

  const lockedIds = seedDay('2026-12-02', [
    { start: '09:00', end: '10:00', school: 10 },
    { start: '10:40', end: '12:00', school: 10 },
  ]);
  psql(`
    INSERT INTO public.attendance_daily_travel_reports
      (emp_id, travel_date, legs, no_travel, total_km, public_transport_cost, cancellation_minutes, review_status, reported_at, context_fingerprint)
    VALUES (101, '2026-12-02', ${sqlJson(staleLegs('2026-12-02', lockedIds))}, false, 20, 0, 80, 'pending_review', now() - interval '1 minute',
      private.av2_daily_travel_context_fingerprint(101, '2026-12-02'));
    INSERT INTO public.attendance_month_approvals (emp_id, month_key, status, manager_approved_at) VALUES (101, '2026-12', 'locked', now());
  `);

  const rows = psqlJson(`SELECT public.av2_list_daily_travel_for_review(ARRAY[101]::bigint[], '2026-11-01', '2026-12-31')`, MANAGER_UID);
  const byDate = Object.fromEntries(rows.map((row) => [row.travel_date, row]));
  assert.equal(Number(byDate['2026-11-13'].cancellation_minutes), 80);
  assert.equal(Number(byDate['2026-11-13'].approved_cancellation_minutes), 80);
  assert.equal(Number(byDate['2026-11-16'].approved_cancellation_minutes), 65);
  assert.equal(Number(byDate['2026-12-02'].cancellation_minutes), 80, 'a locked month is never re-evaluated');
  assert.equal(Number(between(byDate['2026-12-02'])[0].minutes), 40);

  const err = psqlExpectError(`SELECT public.av2_review_daily_travel(101, '2026-12-02', 'approve')`, MANAGER_UID);
  assert.match(err, /attendance_month_locked/);
});

test('9. a rejected report is shown by the calculation too and stays rejected', (t) => {
  if (!requirePg(t)) return;
  const ids = seedDay('2026-11-17', [
    { start: '09:00', end: '10:00', school: 10 },
    { start: '10:40', end: '12:00', school: 10 },
  ]);
  const legs = clientLegs('2026-11-17', ids).map((leg) => (leg.kind === 'between'
    ? { ...leg, sameLocation: true, gapMinutes: 40, minutes: 0, kilometers: 0 }
    : leg));
  psql(`
    INSERT INTO public.attendance_daily_travel_reports
      (emp_id, travel_date, legs, no_travel, total_km, public_transport_cost, cancellation_minutes, review_status, reported_at, review_at, context_fingerprint)
    VALUES (101, '2026-11-17', ${sqlJson(legs)}, false, 20, 0, 40, 'rejected', now() - interval '2 minutes', now() - interval '1 minute',
      private.av2_daily_travel_context_fingerprint(101, '2026-11-17'));
  `);
  const [row] = psqlJson(`SELECT public.av2_list_daily_travel_for_review(ARRAY[101]::bigint[], '2026-11-01', '2026-11-30')`, MANAGER_UID);
  assert.equal(row.review_status, 'rejected');
  assert.equal(Number(row.cancellation_minutes), 80);
  assert.equal(psql(`SELECT cancellation_minutes FROM public.attendance_daily_travel_reports WHERE emp_id = 101`), '40');
});

test('10. client calculation matches the server for every scenario', () => {
  const same = { kind: 'between', sameLocation: true, gapMinutes: 40, minutes: 40, kilometers: 9, mode: 'public_transport', transportCost: 12 };
  const outbound = { kind: 'outbound', minutes: 60, kilometers: 10, mode: 'car' };
  const ret = { kind: 'return', minutes: 70, kilometers: 10, mode: 'car' };
  assert.equal(isSameInstitutionLeg(same), true);
  assert.equal(isSameInstitutionLeg({ ...same, kind: 'outbound' }), false);
  assert.equal(isSameInstitutionLeg({ ...same, sameLocation: false }), false);

  assert.deepEqual(summarizeDailyTravel([outbound, ret]), { complete: true, kilometers: 20, cancellationMinutes: 40 });
  assert.deepEqual(summarizeDailyTravel([outbound, same, ret]), { complete: true, kilometers: 20, cancellationMinutes: 80 });
  assert.deepEqual(summarizeDailyTravel([outbound, same, { ...same }, { ...same }, ret]),
    { complete: true, kilometers: 20, cancellationMinutes: 160 });
  const different = { kind: 'between', sameLocation: false, gapMinutes: 40, minutes: 40, kilometers: 7, mode: 'car' };
  assert.deepEqual(summarizeDailyTravel([outbound, different, ret]), { complete: true, kilometers: 27, cancellationMinutes: 80 });
  assert.deepEqual(summarizeDailyTravel([outbound, same, { ...different, gapMinutes: 25 }, ret]),
    { complete: true, kilometers: 27, cancellationMinutes: 105 });
  assert.equal(dailyTravelCancellationMinutes([outbound, { kind: 'between', sameLocation: true, gapMinutes: 0 }, ret]), 40,
    'a consecutive same-institution leg adds no waiting minutes');

  const merged = mergeDailyTravelLegValues(
    { kind: 'between', from: 'א', to: 'א', sameLocation: true, gapMinutes: 40, contextFingerprint: 'f' },
    { kind: 'between', from: 'א', to: 'א', sameLocation: true, kilometers: 12, minutes: 40, mode: 'public_transport', transportCost: 8, contextFingerprint: 'f' },
  );
  assert.deepEqual([merged.minutes, merged.kilometers, merged.mode, merged.transportCost], [40, 0, 'car', 0]);
});

test('11. work sequences group consecutive same-institution activities only', () => {
  const record = (start, end, school, extra = {}) => ({ school_id: school, start_time: start, end_time: end, school_name_snapshot: `ב${school}`, ...extra });
  assert.deepEqual(buildWorkSequences([record('09:00', '10:00', 1)]).map((s) => [s.start, s.end, s.count]), [['09:00', '10:00', 1]]);
  assert.deepEqual(buildWorkSequences([record('09:00', '10:00', 1), record('10:40', '12:00', 1)]).map((s) => [s.start, s.end, s.count]),
    [['09:00', '12:00', 2]]);
  assert.deepEqual(buildWorkSequences([
    record('09:00', '10:00', 1), record('10:30', '11:00', 1), record('11:30', '12:00', 1), record('12:30', '13:00', 1),
  ]).map((s) => [s.start, s.end, s.count]), [['09:00', '13:00', 4]]);
  assert.deepEqual(buildWorkSequences([record('09:00', '10:00', 1), record('10:30', '11:30', 2)]).map((s) => s.count), [1, 1]);
  assert.deepEqual(buildWorkSequences([
    record('09:00', '10:00', 1), record('10:30', '11:30', 1), record('12:00', '13:00', 2),
  ]).map((s) => [s.count, s.start, s.end]), [[2, '09:00', '11:30'], [1, '12:00', '13:00']]);
  assert.deepEqual(buildWorkSequences([
    record('09:00', '10:00', 1), record('10:30', '11:30', 2), record('12:00', '13:00', 1),
  ]).map((s) => s.count), [1, 1, 1], 'A, B, A is three separate places');
});

test('12. exports label a same-institution gap as waiting time with no kilometers or fare', () => {
  const report = {
    emp_id: 101, travel_date: '2026-11-03', review_status: 'pending_review', cancellation_minutes: 80,
    legs: [
      { kind: 'outbound', from: 'בית', to: 'מוסד', minutes: 60, kilometers: 10, mode: 'car' },
      { kind: 'between', from: 'מוסד', to: 'מוסד', sameLocation: true, gapMinutes: 40, minutes: 40, kilometers: 7, mode: 'car', transportCost: 5 },
      { kind: 'return', from: 'מוסד', to: 'בית', minutes: 70, kilometers: 10, mode: 'car' },
    ],
  };

  const managerWorkbook = buildCorrectedAttendanceWorkbook([], [], { dailyTravelReports: [report] });
  const managerRows = XLSX.utils.sheet_to_json(managerWorkbook.Sheets['נסיעות וביטולים']);
  const managerGap = managerRows.find((row) => row['מקטע'] === 'רצף באותו מוסד');
  assert.ok(managerGap, 'manager/admin export labels the gap as a work sequence');
  assert.deepEqual(
    [managerGap['זמן נסיעה (דקות)'], managerGap['קילומטרים'], managerGap['אמצעי נסיעה'], managerGap['עלות תחבורה ציבורית']],
    [40, 0, '—', 0],
  );
  assert.equal(managerRows.filter((row) => row['אמצעי נסיעה'] === 'רכב').length, 2);

  let instructorWorkbook = null;
  const previousWindow = globalThis.window;
  globalThis.window = { XLSX: { ...XLSX, writeFile: (workbook) => { instructorWorkbook = workbook; } } };
  try {
    exportMonthToExcel([], { name: 'מדריך', empId: 101 }, 2026, 11, [report]);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
  assert.ok(instructorWorkbook, 'instructor workbook generated');
  const instructorRows = XLSX.utils.sheet_to_json(instructorWorkbook.Sheets['נסיעות וביטולים']);
  const instructorGap = instructorRows.find((row) => row['סוג נסיעה'] === 'רצף באותו מוסד');
  assert.ok(instructorGap, 'instructor export labels the gap as a work sequence');
  assert.deepEqual(
    [instructorGap['זמן נסיעה (דקות)'], instructorGap['קילומטרים'], instructorGap['אמצעי נסיעה'], instructorGap['עלות תחבורה ציבורית (₪)']],
    [40, 0, '—', 0],
  );
});

test('13. the migration has no top-level data statements and keeps the closed-month guard', () => {
  const sql = readRepoFile(WAITING_MIGRATION);
  const outsideFunctions = sql.replace(/\$function\$[\s\S]*?\$function\$/g, '').replace(/\$migration\$[\s\S]*?\$migration\$/g, '');
  assert.doesNotMatch(outsideFunctions, /^\s*(update|delete\s+from|insert\s+into|truncate)\b/im);
  assert.match(readRepoFile(MIGRATION), /av2_attendance_month_is_closed\(p_row\.emp_id, p_row\.travel_date\)/);
});

test('14. the gap is neither added nor lost: reported training hours are paid once and stay untouched', (t) => {
  if (!requirePg(t)) return;
  const date = '2026-11-12';
  const ids = [recordId(), recordId()];
  psql(`
    INSERT INTO public.attendance_records
      (id, emp_id, report_date, start_time, end_time, total_hours, activity_type, school_id, school_name_snapshot)
    VALUES
      ('${ids[0]}', 101, '${date}', '09:00', '10:20', 1.5, 'קורס', 10, 'בית ספר 10'),
      ('${ids[1]}', 101, '${date}', '10:40', '12:00', 1.5, 'קורס', 10, 'בית ספר 10');
  `);
  const recordsDigest = () => psql(`SELECT md5(string_agg(r::text, '|' ORDER BY r.id)) FROM public.attendance_records r WHERE emp_id = 101 AND r.generation_kind IS NULL`);
  const payrollTotals = () => {
    const rows = psqlJson(`SELECT jsonb_agg(r) FROM public.get_payroll_attendance_records(ARRAY[101]::bigint[], '${date}', '${date}') r`);
    const sum = (list) => list.reduce((acc, row) => acc + Number(row.work_hours), 0);
    return {
      worked: sum(rows.filter((row) => row.generation_kind !== 'daily_travel_cancellation')),
      cancellation: sum(rows.filter((row) => row.generation_kind === 'daily_travel_cancellation')),
      workedRows: rows.filter((row) => row.generation_kind !== 'daily_travel_cancellation').map((row) => Number(row.work_hours)),
    };
  };

  const digestBefore = recordsDigest();
  saveAsInstructor(date, clientLegs(date, ids, { outbound: 60, ret: 70, km: 10, betweenMinutes: 20 }));
  psqlJson(`SELECT public.av2_review_daily_travel(101, '${date}', 'approve')`, MANAGER_UID);

  const first = payrollTotals();
  assert.deepEqual(first.workedRows.sort(), [1.5, 1.5], 'each reported activity keeps its own paid hours');
  assert.ok(Math.abs(first.worked - 3) < 0.001, 'the 20-minute gap is not added to worked hours');
  assert.ok(Math.abs(first.cancellation - 50 / 60) < 0.001, 'outbound, return and the 10-minute paid-end gap are paid as cancellation');
  assert.equal(recordsDigest(), digestBefore, 'saving and approving travel never changes the reported attendance records');

  psql(`SELECT public.av2_sync_daily_travel_payable(101, '${date}')`);
  psql(`SELECT public.av2_sync_daily_travel_payable(101, '${date}')`);
  const repeated = payrollTotals();
  assert.ok(Math.abs(repeated.worked - first.worked) < 0.001 && Math.abs(repeated.cancellation - first.cancellation) < 0.001,
    'repeated syncs do not pay anything twice');
});

test('15. no later migration redefines the functions this migration owns, except the documented historical file', () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const files = readdirSync(dir).filter((name) => name.endsWith('.sql')).sort();
  const own = path.basename(WAITING_MIGRATION);
  const owned = [...readRepoFile(WAITING_MIGRATION).matchAll(/create or replace function ((?:public|private)\.[a-z0-9_]+)\(/gi)]
    .map((match) => match[1].toLowerCase());
  assert.ok(owned.length >= 1, 'migration defines the calculation functions');
  assert.match(readRepoFile(WAITING_MIGRATION), /av2_save_daily_travel/);
  assert.match(readRepoFile(WAITING_MIGRATION), /av2_preview_daily_travel/);
  const knownHistoricalOrdering = new Map();
  assert.match(readRepoFile('docs/attendance-migration-order-hazard.md'), /20261203092420_fix_activities_manager_attendance_review/);
  assert.ok(files.includes('20261203092420_fix_activities_manager_attendance_review.sql'));
  assert.ok(!files.includes('20261204000000_fix_activities_manager_attendance_review.sql'));
  for (const file of files.filter((name) => name > own)) {
    const text = readFileSync(new URL(file, dir), 'utf8').toLowerCase();
    const allowed = knownHistoricalOrdering.get(file) || new Set();
    for (const fn of owned.filter((name) => !allowed.has(name))) {
      assert.ok(!text.includes(`create or replace function ${fn}(`), `${file} must not redefine ${fn}`);
    }
  }
});

test('16. acceptance: consecutive paid hours at one institution have no waiting cancellation', (t) => {
  if (!requirePg(t)) return;
  const ids = seedDay('2026-11-18', [
    { start: '08:00', end: '10:00', school: 10 },
    { start: '10:00', end: '12:00', school: 10 },
  ]);
  const report = saveAsInstructor('2026-11-18', clientLegs('2026-11-18', ids, { outbound: 45, ret: 45, km: 10 }));
  assert.equal(Number(between(report)[0].minutes), 0);
  assert.equal(Number(between(report)[0].kilometers), 0);
  assert.equal(Number(report.cancellation_minutes), 0);
});

test('17. acceptance: a 30-minute same-institution gap is waiting time', (t) => {
  if (!requirePg(t)) return;
  const ids = seedDay('2026-11-19', [
    { start: '08:00', end: '10:00', school: 10 },
    { start: '10:30', end: '12:30', school: 10 },
  ]);
  const report = saveAsInstructor('2026-11-19', clientLegs('2026-11-19', ids, { outbound: 45, ret: 45, km: 10 }));
  assert.equal(Number(between(report)[0].gapMinutes), 30);
  assert.equal(Number(between(report)[0].minutes), 30);
  assert.equal(Number(between(report)[0].kilometers), 0);
  assert.equal(Number(report.cancellation_minutes), 30);
  const review = psqlJson(`SELECT public.av2_review_daily_travel(101, '2026-11-19', 'approve')`, MANAGER_UID);
  assert.equal(Number(review.approved_cancellation_minutes), 30);
});

test('18. acceptance: paid teaching end leaves 150 waiting minutes', (t) => {
  if (!requirePg(t)) return;
  const ids = [recordId(), recordId()];
  psql(`
    INSERT INTO public.attendance_records
      (id, emp_id, report_date, start_time, end_time, total_hours, activity_type, school_id, school_name_snapshot)
    VALUES
      ('${ids[0]}', 101, '2026-12-28', '08:00', '09:45', 2, 'קורס', 10, 'בית ספר 10'),
      ('${ids[1]}', 101, '2026-12-28', '12:30', '14:10', 2, 'קורס', 10, 'בית ספר 10');
  `);
  const legs = clientLegs('2026-12-28', ids, { outbound: 0, ret: 0, km: 0, betweenKm: 0, betweenMinutes: 0 }).map((leg) => (
    leg.kind === 'between' ? leg : { ...leg, mode: 'public_transport', minutes: 0, kilometers: 0 }
  ));
  const report = saveAsInstructor('2026-12-28', legs);
  assert.equal(Number(between(report)[0].gapMinutes), 150);
  assert.equal(Number(between(report)[0].minutes), 150);
  assert.equal(Number(between(report)[0].kilometers), 0);
  assert.equal(Number(report.cancellation_minutes), 150);
  const listed = psqlJson(`SELECT public.av2_get_daily_travel(101, '2026-12-01', '2026-12-31')`, INSTRUCTOR_UID);
  assert.equal(Number(listed[0].cancellation_minutes), 150);
  const review = psqlJson(`SELECT public.av2_review_daily_travel(101, '2026-12-28', 'approve')`, MANAGER_UID);
  assert.equal(Number(review.approved_cancellation_minutes), 150);
  const rows = psqlJson(`SELECT jsonb_agg(r) FROM public.get_payroll_attendance_records(ARRAY[101]::bigint[], '2026-12-28', '2026-12-28') r`);
  const cancellation = rows.filter((row) => row.generation_kind === 'daily_travel_cancellation');
  const worked = rows.filter((row) => row.generation_kind !== 'daily_travel_cancellation');
  assert.equal(cancellation.length, 1);
  assert.ok(Math.abs(Number(cancellation[0].work_hours) - 2.5) < 0.001);
  assert.ok(Math.abs(worked.reduce((sum, row) => sum + Number(row.work_hours), 0) - 4) < 0.001);
});
