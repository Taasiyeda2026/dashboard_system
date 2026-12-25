import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const url=process.env.GEFEN_LOCK_TEST_DATABASE_URL;
test('decision guard enforces admin-only changes and separate unlock', {skip:!url}, async()=>{
 const client=new pg.Client({connectionString:url});
 await client.connect();
 try {
  await client.query('begin');
  await client.query(`
   drop schema if exists public cascade;
   drop schema if exists auth cascade;
   create schema public;
   create schema auth;
   do $$ begin
    if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
    if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
   end $$;
   create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('test.gefen_uid',true),'')::uuid $$;
   create table public.users(auth_user_id uuid, is_active boolean, role text);
   create table public.gefen_tender_2027(id text primary key,kind text,payload jsonb);
   insert into public.users values
    ('00000000-0000-0000-0000-000000000001',true,'admin'),
    ('00000000-0000-0000-0000-000000000002',true,'business_development_manager'),
    ('00000000-0000-0000-0000-000000000003',false,'admin');
   insert into public.gefen_tender_2027 values ('p-960','program','{"associations":[{"code":112,"questions":[]}]}');
  `);
  await client.query(await readFile(new URL('../supabase/migrations/20261225193000_gefen_decision_lock.sql',import.meta.url),'utf8'));
  await client.query(await readFile(new URL('../supabase/migrations/20261225203500_gefen_treatment_decision_guard.sql',import.meta.url),'utf8'));
  const actor=n=>client.query("select set_config('test.gefen_uid',$1,true)",[n?'00000000-0000-0000-0000-00000000000'+n:'']);
  const patch=p=>client.query("update public.gefen_tender_2027 set payload=payload || $1::jsonb where id='p-960' returning payload",[JSON.stringify(p)]);
  const denied=async(p,expected)=>{
   await client.query('savepoint denied_change');
   try { await assert.rejects(patch(p),e=>e.message===expected); }
   finally { await client.query('rollback to savepoint denied_change'); await client.query('release savepoint denied_change'); }
  };
  await actor(2);
  await denied({treatment_type_2027:'חידוש אישור'},'gefen_decision_admin_required');
  await denied({recommended_scope_2027:'112'},'gefen_decision_admin_required');
  await denied({decision_locked_2027:true},'gefen_decision_admin_required');
  await denied({associations:[{code:112,submission_selected:true}]},'gefen_decision_admin_required');
  await patch({notes:'unprotected content'});
  await actor(3);
  await denied({recommended_scope_2027:'112'},'gefen_decision_admin_required');
  await actor(1);
  await denied({decision_locked_2027:true},'gefen_decision_required_before_lock');
  await denied({treatment_type_2027:'invalid'},'gefen_invalid_treatment_type');
  await patch({treatment_type_2027:'החזרה לפעילות'});
  const a={code:112,submission_decision:'regular',submission_selected:true,questions:[]};
  await patch({recommended_scope_2027:'112',associations:[a]});
  await patch({decision_locked_2027:true});
  await denied({treatment_type_2027:'עדכון תוכן'},'gefen_decision_locked_unlock_first');
  await denied({decision_locked_2027:false,treatment_type_2027:'עדכון תוכן'},'gefen_decision_locked_unlock_first');
  await denied({recommended_scope_2027:'114'},'gefen_decision_locked_unlock_first');
  await denied({decision_locked_2027:false,recommended_scope_2027:'114'},'gefen_decision_locked_unlock_first');
  await denied({associations:[{...a,submission_decision:'not_submit',submission_selected:false}]},'gefen_decision_locked_unlock_first');
  await actor(2);
  await denied({decision_locked_2027:false},'gefen_decision_admin_required');
  const saved=await patch({associations:[{...a,questions:[{answer:'preserved'}]}]});
  assert.equal(saved.rows[0].payload.associations[0].questions[0].answer,'preserved');
  await actor(1);
  await patch({decision_locked_2027:false});
  const changed=await patch({recommended_scope_2027:'114',treatment_type_2027:'חידוש אישור'});
  assert.equal(changed.rows[0].payload.treatment_type_2027,'חידוש אישור');
  assert.equal(changed.rows[0].payload.recommended_scope_2027,'114');
  await actor(null);
  await denied({recommended_scope_2027:'105'},'gefen_decision_admin_required');
 } finally {
  await client.query('rollback').catch(()=>{});
  await client.end();
 }
});
