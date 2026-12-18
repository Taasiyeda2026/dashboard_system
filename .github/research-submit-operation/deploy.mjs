import { readFileSync } from 'node:fs';

const token = process.env.SUPABASE_ACCESS_TOKEN;
if (!token) throw Error('Existing Supabase token is unavailable');
const endpoint = 'https://api.supabase.com/v1/projects/szinlhjuwyiyszdpsdop/database/';
const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const migration = readFileSync('supabase/migrations/20261219120000_sync_research_before_idea_submission.sql','utf8');
const beforeLookup = migration.split('$old$')[1].replaceAll("'","''");
const version = '20261219120000';

async function post(path, payload, extra = {}) {
  const response = await fetch(endpoint + path, {
    method: 'POST', headers: { ...headers,...extra }, body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const missing = /Missing required permission\(s\): ([a-z_, ]+)/.exec(error.message || '')?.[1];
    console.log('::error title=Supabase result::HTTP '+response.status+(missing ? ' · '+missing : ' · '+path));
    throw Error('Supabase request was rejected');
  }
  if (path === 'query') return (await response.json())[0];
}

async function state() {
  return await post('query', { read_only: true, query: `
    select
      strpos(pg_get_functiondef('central_poster_private.research_sync_plan(bigint,uuid)'::regprocedure), '${beforeLookup}') > 0 as expected_source,
      to_regprocedure('public.submit_activity_idea_group(text,uuid,boolean)') is not null as deployed,
      to_regclass('cron.job') is not null as scheduler
  ` });
}

const before = await state();
if (!before?.deployed) {
  if (!before?.expected_source || !before?.scheduler)
    throw Error('Production research sync functions or scheduler differ from the reviewed migration');
  const body = migration.replace(/^begin;\s*/, '').replace(/\s*commit;\s*$/, '');
  await post('migrations', { name: 'sync_research_before_idea_submission',
    query: "set local lock_timeout='4s';\n"+body }, {'Idempotency-Key':version+'-research-submission-sync'});
}
if (!(await state())?.deployed) throw Error('Submission procedure unavailable after deployment');
console.log('::notice title=Supabase result::Submission migration verified');
