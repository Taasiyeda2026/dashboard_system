import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { buildBootstrapSql } from './helpers/av2-pg-bootstrap.mjs';

const PG_BIN = '/usr/lib/postgresql/16/bin';
const ADMIN_UID = '33333333-3333-4333-8333-333333333333';
const DB = 'attendance_meeting_numbers_test';
const MIGRATION = 'supabase/migrations/20261226040000_attendance_meeting_numbers_per_activity.sql';

const readRepoFile = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8');

let tmpRoot = '';
let pgDataDir = '';
let pgPort = 0;
let pgAvailable = false;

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

const psqlArgs = () => ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', '-d', DB, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'];

function psql(sqlText) {
  return execFileSync(`${PG_BIN}/psql`, psqlArgs(), {
    input: `SET request.jwt.claim.sub = '${ADMIN_UID}';\n${sqlText}`, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']
  }).trim();
}

const sessionNumbers = () => Object.fromEntries(psql(`
  select notes || '=' || session_number || '|' || work_hours
  from public.get_payroll_attendance_records(null, date '2026-12-01', date '2026-12-31')
  order by notes;
`).split('\n').filter(Boolean).map((line) => line.split('=')));

const source = (id, meetingNo, startTime, extra = {}) => ({
  id, row_id: `ACT-${id}`, meeting_no: meetingNo, start_time: startTime, activity_no: '6089', ...extra
});

before(async () => {
  try {
    execFileSync(`${PG_BIN}/psql`, ['--version'], { stdio: 'ignore' });
  } catch {
    return;
  }
  tmpRoot = mkdtempSync(path.join(tmpdir(), 'meeting-numbers-pg16-'));
  pgDataDir = path.join(tmpRoot, 'data');
  pgPort = await findFreePort();
  execFileSync(`${PG_BIN}/initdb`, ['-D', pgDataDir, '-U', 'postgres', '-A', 'trust'], { stdio: 'pipe' });
  execFileSync(`${PG_BIN}/pg_ctl`, ['-D', pgDataDir, '-l', path.join(tmpRoot, 'pg.log'), '-o', `-p ${pgPort} -h 127.0.0.1 -k ${tmpRoot}`, 'start'], { stdio: 'pipe' });
  execFileSync(`${PG_BIN}/createdb`, ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'postgres', DB], { stdio: 'pipe' });

  const systemicBToE = readRepoFile('supabase/migrations/20261105013000_attendance_systemic_b_through_e.sql');
  const deleteMig = readRepoFile('supabase/migrations/20261203141746_attendance_delete_no_return_and_duplicate_guard.sql');
  psql(buildBootstrapSql());
  psql(systemicBToE.match(/create or replace function public\.av2_month_has_double_cancellation[\s\S]*?\$\$;/i)[0]);
  psql(deleteMig.match(/CREATE OR REPLACE FUNCTION public\.delete_manager_attendance_record[\s\S]*?\$function\$;/)[0]);
  psql(deleteMig.match(/CREATE OR REPLACE FUNCTION public\.av2_mark_daily_travel_after_attendance_delete[\s\S]*?\$function\$;/)[0]);
  psql(readRepoFile('supabase/migrations/20261203213610_attendance_v2_canonical_nov_plus.sql'));
  psql(`
    INSERT INTO public.users (emp_id, auth_user_id, is_active, role, full_name)
    VALUES (301, '${ADMIN_UID}', true, 'admin', 'אדמין שכר');
    INSERT INTO public.contacts_instructors (emp_id, full_name, employment_type, direct_manager)
    VALUES (1502, 'אלדר מיכאל טייב', 'תעשיידע', 'מנהל פעילות');
  `);

  const rows = [
    ['a-eldar', null, [source(1690, 9, '09:45'), source(1476, 9, '11:30')]],
    ['b-three-same', null, [source(1, 5, '08:00'), source(2, 5, '09:45'), source(3, 5, '11:30')]],
    ['c-consecutive', null, [source(4, 4, '10:00'), source(4, 3, '08:00')]],
    ['d-stored-repeat', 9, [source(10, 9, '09:45'), source(11, 9, '11:30')]],
    ['e-manager-number', 12, [source(12, 9, '09:45'), source(13, 9, '11:30')]],
    ['f-single', 7, [source(14, 7, '09:45')]],
    ['g-repeated-source', null, [source(15, 6, '09:45'), source(15, 6, '09:45')]],
    ['h-no-sources', null, null],
    ['i-row-id-only', null, [{ row_id: 'R-1', meeting_no: 2 }, { row_id: 'R-2', meeting_no: 2 }]]
  ];
  psql(rows.map(([name, meetingNo, sources], index) => `
    INSERT INTO public.attendance_records (emp_id, report_date, start_time, end_time, total_hours, activity_type, notes, meeting_no, course_dashboard_sources)
    VALUES (1502, date '2026-12-16' + ${index}, '09:45', '13:00', 4, 'קורס', '${name}', ${meetingNo ?? 'null'},
      ${sources ? `'${JSON.stringify(sources)}'::jsonb` : 'null'});
  `).join('\n'));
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

test('payroll attendance RPC lists linked meetings per activity and meeting number', (t) => {
  if (!pgAvailable) return t.skip('PostgreSQL 16 binaries not available');
  const storedRows = () => psql(`select md5(string_agg(to_jsonb(ar)::text, '' order by id)) from public.attendance_records ar;`);
  const before = sessionNumbers();
  assert.equal(before['a-eldar'], '9|4');
  assert.equal(before['b-three-same'], '5|4');
  const storedBefore = storedRows();

  psql(readRepoFile(MIGRATION));

  assert.equal(storedRows(), storedBefore, 'stored attendance rows are not modified');
  assert.deepEqual(sessionNumbers(), {
    'a-eldar': '9, 9|4',
    'b-three-same': '5, 5, 5|4',
    'c-consecutive': '3, 4|4',
    'd-stored-repeat': '9, 9|4',
    'e-manager-number': '12|4',
    'f-single': '7|4',
    'g-repeated-source': '6|4',
    'h-no-sources': '|4',
    'i-row-id-only': '2, 2|4'
  });
});

test('meeting number migration refuses an unexpected function definition', (t) => {
  if (!pgAvailable) return t.skip('PostgreSQL 16 binaries not available');
  const res = spawnSync(`${PG_BIN}/psql`, psqlArgs(), { input: readRepoFile(MIGRATION), encoding: 'utf8' });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /payroll_attendance_meeting_numbers_definition_changed/);
});
