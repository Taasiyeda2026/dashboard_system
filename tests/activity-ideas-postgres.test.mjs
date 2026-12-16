import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Runs the whole SQL scenario (RLS, direct API denial, locking, history, mail queue) in one
// rolled-back transaction. Needs a DISPOSABLE database: ACTIVITY_IDEAS_TEST_DATABASE_URL.
const url = process.env.ACTIVITY_IDEAS_TEST_DATABASE_URL;
const root = fileURLToPath(new URL('..', import.meta.url));

test('activity ideas migration passes the SQL acceptance scenario', { skip: !url && 'ACTIVITY_IDEAS_TEST_DATABASE_URL is not set' }, () => {
  const run = spawnSync('psql', [url, '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-f', 'tests/fixtures/activity-ideas.sql'],
    { cwd: root, encoding: 'utf8' });
  assert.equal(run.status, 0, `${run.stderr}\n${run.stdout}`.slice(-2000));
  assert.match(run.stdout, /ACTIVITY_IDEAS_OK/);
});
