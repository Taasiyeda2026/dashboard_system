import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PG_BIN = '/usr/lib/postgresql/16/bin';
const skip = !existsSync(`${PG_BIN}/initdb`) || process.getuid?.() === 0;
const read = (name) => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
let dir;

const psql = (sql) => execFileSync(`${PG_BIN}/psql`, ['-h', dir, '-U', 'postgres', '-X', '-Atq', '-v', 'ON_ERROR_STOP=1'], {
  input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']
}).trim();

// Reads as the given user and reports visible contacts plus activity RLS checks.
function visible(user) {
  psql('alter sequence rls_checks restart');
  const out = psql(`set test.uid = '${user}'; set role authenticated;
    select coalesce(string_agg(external_key, ',' order by external_key), '') from public.instructor_schedule_print_contacts;
    reset role; select case when is_called then last_value else 0 end from rls_checks;`);
  const lines = out.split('\n');
  return { keys: lines.length > 1 ? lines[0] : '', checks: Number(lines.at(-1)) };
}

const USERS = ['admin', 'ops', 'i1', 'i2', 'i3', 'idle', 'inactive', 'other', 'nobody'];
const snapshot = () => Object.fromEntries(USERS.map((user) => [user, visible(user)]));
let beforeFix;
let afterFix;

before(() => {
  if (skip) return;
  dir = mkdtempSync(path.join(tmpdir(), 'print-contacts-'));
  execFileSync(`${PG_BIN}/initdb`, ['-D', `${dir}/data`, '-U', 'postgres', '-A', 'trust'], { stdio: 'ignore' });
  execFileSync(`${PG_BIN}/pg_ctl`, ['-D', `${dir}/data`, '-o', `-k ${dir} -c listen_addresses= -c fsync=off`, '-l', `${dir}/log`, '-w', 'start'], { stdio: 'ignore' });
  const old = read('20261210032113_scope_activity_and_schedule_contact_reads.sql');
  psql(`
    create role anon; create role authenticated;
    create schema auth; create function auth.role() returns text language sql as $$ select current_user::text $$;
    create table app_users(uid text, user_id text, emp_id text, role text, is_active boolean, ops boolean);
    insert into app_users values
      ('admin','1','','admin',true,false), ('ops','2','','operation_manager',true,true),
      ('i1','10','100','instructor',true,false), ('i2','20','200','instructor',true,false),
      ('i3','30','','instructor',true,false), ('idle','40','400','instructor',true,false),
      ('inactive','50','100','instructor',false,true), ('other','60','100','finance',true,false);
    create function public.get_current_app_user() returns setof app_users language sql stable security definer
      as $$ select * from app_users where uid = current_setting('test.uid', true) $$;
    create function public.app_has_permission(flag text) returns boolean language sql stable security definer
      as $$ select coalesce((select ops from app_users where uid = current_setting('test.uid', true) and is_active), false) $$;
    create table public.activities(activity_season text, status text, emp_id bigint, emp_id_2 text, school text, authority text, hidden boolean default false);
    create sequence rls_checks;
    create function rls_probe(hidden boolean) returns boolean language plpgsql security definer
      as $$ begin perform nextval('rls_checks'); return not hidden; end $$;
    alter table public.activities enable row level security;
    create policy probe on public.activities for select to authenticated using (rls_probe(hidden));
    grant select on public.activities to authenticated;
    ${read('20260626120000_create_instructor_schedule_print_contacts.sql')}
    ${old.slice(old.indexOf('drop policy if exists instructor_schedule_print_contacts'))}
    insert into public.instructor_schedule_print_contacts(external_key, season, authority, school, active) values
      ('a','summer_2026','North','Alpha',true), ('b','summer_2026',null,'Beta',true),
      ('c','summer_2026','North','Gamma',true), ('d','summer_2026','North','Delta',true),
      ('e','summer_2026','North','Eps',false), ('f','summer_2025','North','Alpha',true),
      ('g','summer_2026','North','Hidden',true), ('h','summer_2026','North','Winter',true),
      ('i','summer_2026','South','Alpha',true);
    insert into public.activities(activity_season, status, emp_id, emp_id_2, school, authority) values
      ('summer_2026','פעיל',100,null,' alpha ','NORTH '), ('summer',null,999,'100','Beta',''),
      ('summer_2026',' בוטל ',100,null,'Gamma','North'), ('summer_2026','Cancelled',100,null,'Delta','North'),
      ('summer_2026',null,100,null,'Eps','North'), ('summer_2026',null,100,null,'Hidden','North'),
      ('school_2027',null,100,null,'Winter','North'), ('summer_2026',null,100,null,null,'North'),
      ('summer_2026',null,20,null,'Gamma','North'), ('summer_2026',null,30,null,'Delta','North'),
      ('summer_2026',null,999,'','Alpha','South');
    update public.activities set hidden = true where school = 'Hidden';
  `);
  beforeFix = snapshot();
  psql(read('20261229191000_decorrelate_schedule_print_contacts_policy.sql'));
  afterFix = snapshot();
});

after(() => {
  if (!dir) return;
  execFileSync(`${PG_BIN}/pg_ctl`, ['-D', `${dir}/data`, '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' });
  rmSync(dir, { recursive: true, force: true });
});

test('every user sees exactly the same contacts as before', { skip }, () => {
  for (const user of USERS) assert.equal(afterFix[user].keys, beforeFix[user].keys, user);
  assert.equal(afterFix.admin.keys, 'a,b,c,d,e,f,g,h,i');
  assert.equal(afterFix.ops.keys, 'a,b,c,d,e,f,g,h,i');
  assert.equal(afterFix.i1.keys, 'a,b');
  assert.equal(afterFix.i2.keys, 'c');
  assert.equal(afterFix.i3.keys, 'd');
  for (const user of ['idle', 'inactive', 'other', 'nobody']) assert.equal(afterFix[user].keys, '', user);
});

test('activities are scanned at most once per read', { skip }, () => {
  assert.ok(beforeFix.idle.checks > 11, `old policy rescanned: ${beforeFix.idle.checks}`);
  for (const user of USERS) assert.ok(afterFix[user].checks <= 11, `${user}: ${afterFix[user].checks}`);
});

test('the policy keeps its role and command, and anonymous reads stay denied', { skip }, () => {
  assert.equal(psql(`select policyname || roles::text || cmd || permissive from pg_policies where tablename = 'instructor_schedule_print_contacts'`),
    'instructor_schedule_print_contacts_select_scoped{authenticated}SELECTPERMISSIVE');
  assert.throws(() => psql('set role anon; select 1 from public.instructor_schedule_print_contacts;'), /permission denied/);
});
