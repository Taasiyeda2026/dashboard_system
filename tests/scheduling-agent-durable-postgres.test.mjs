import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import pg from 'pg';

const url=process.env.SCHEDULING_TEST_DATABASE_URL;
const owner='11111111-1111-4111-8111-111111111111';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
test('durable queue on isolated PostgreSQL', {skip:!url},async t=>{
 const parsed=new URL(url);
 assert.ok(['127.0.0.1','localhost','[::1]'].includes(parsed.hostname),'Tests refuse non-local databases');
 const admin=new pg.Client({connectionString:url});await admin.connect();
 const db='scheduling_infra_'+randomUUID().replaceAll('-','');
 await admin.query('create database '+db);
 const local=new URL(url);local.pathname='/'+db;
 const pool=new pg.Pool({connectionString:local.href,max:8});
 const query=(q,p)=>pool.query(q,p);
 async function command(action,payload={},role='service_role'){
  const c=await pool.connect();
  try{await c.query('begin');await c.query("select set_config('request.jwt.claim.role',$1,true)",[role]);
   const r=await c.query('select scheduling_agent_worker_command($1,$2) result',[action,payload]);
   await c.query('commit');return r.rows[0].result;
  }catch(e){await c.query('rollback');throw e;}finally{c.release();}
 }
 async function wake(action,payload={}){
  const c=await pool.connect();try{await c.query('begin');await c.query("select set_config('request.jwt.claim.role','service_role',true)");
   const r=await c.query('select scheduling_agent_wakeup_command($1,$2) result',[action,payload]);await c.query('commit');return r.rows[0].result;
  }catch(e){await c.query('rollback');throw e;}finally{c.release();}
 }
 async function reset(){
  await query('truncate scheduling_agent_alerts,staff_messages,scheduling_agent_team_optimization_jobs,scheduling_agent_worker_audit,scheduling_planning_run_leases,fixture_saves,net.fixture_requests');
  await query('update scheduling_agent_worker_settings set enabled=true,autonomous_enabled=true,auto_enqueue_enabled=false');
  await query("update scheduling_agent_auto_enqueue_state set last_requested_source_revision=-1,last_requested_at=null,last_job_id=null");
  await query("update scheduling_planning_source_state set revision=7,updated_at=clock_timestamp()");
  await query('truncate scheduling_planning_rows');
  await query('update scheduling_planning_workspaces set revision=1,validated_source_revision=7');
  await query("update fixture_validation set dirty_count=0,engine_version='planning-v38-20261015-transition-30-45',reject_save=false");
 }
 async function enqueue(){return (await query("insert into scheduling_agent_team_optimization_jobs(created_by,mode) values($1,'incremental') returning id",[owner])).rows[0].id;}
 async function claimed(){const runId=randomUUID();const j=await command('claim',{runId});assert.equal(j.claimed,true);await command('lease',{jobId:j.jobId,runId});return {jobId:j.jobId,runId};}
 const payload=j=>({...j,mode:'incremental',sourceRevision:'7',workspaceRevision:'1',engineVersion:'planning-v38-20261015-transition-30-45',
  dataFingerprint:'synthetic',contextFingerprint:'synthetic',rows:[{activityId:'synthetic-course',row:{courseId:'synthetic-course'}}]});
 try{
  await query(read('./fixtures/scheduling-agent-infra.sql'));
  // The durable fixture predates the production source freshness columns.
  await query("alter table scheduling_planning_source_state add column updated_at timestamptz not null default clock_timestamp()");
  await query("alter table scheduling_planning_rows add column needs_recalc boolean not null default false");
  await query(read('../supabase/migrations/20261015121500_scheduling_agent_team_optimization_queue.sql'));
  await query(read('../supabase/migrations/20261015170000_scheduling_agent_worker_oidc_control.sql'));
  await query(read('../supabase/migrations/20261016000000_scheduling_agent_durable_wakeup.sql'));
  await query(read('../supabase/migrations/20261030172000_scheduling_agent_guarded_auto_enqueue.sql'));
  await query(read('../supabase/migrations/20261202075513_scheduling_agent_fast_request.sql'));
  await query('insert into users(auth_user_id,is_active,role) values($1,true,\'admin\');',[owner]);
  await query('insert into scheduling_agent_control values(true,$1)',[owner]);
  await query("insert into scheduling_planning_workspaces values(gen_random_uuid(),'year','',1)");
  await query('insert into scheduling_planning_source_state values(true,7)');
  await t.test('migration is inert until explicit activation',async()=>{
   assert.equal((await query('select autonomous_enabled from scheduling_agent_worker_settings')).rows[0].autonomous_enabled,false);
   assert.equal((await query('select active from cron.job')).rows[0].active,false);
   assert.equal((await command('probe')).atomicCompletion,true);
   assert.equal((await command('claim')).claimed,false);
  });
  async function request(mode='incremental') {
   const c=await pool.connect();
   try {
    await c.query('begin');
    await c.query("select set_config('request.jwt.claim.sub',$1,true)",[owner]);
    const r=await c.query("select scheduling_agent_team_request_optimization($1) result",[mode]);
    await c.query('commit');
    return r.rows[0].result;
   } catch(e) { await c.query('rollback'); throw e; } finally { c.release(); }
  }
  await t.test('current incremental returns no-op without a job, lease or dispatch',async()=>{
   await reset();
   const start=performance.now(), result=await request();
   assert.deepEqual(result,{status:'no_op',mode:'incremental',accepted:true,jobId:null,
    sourceRevision:'7',workspaceRevision:'1'});
   assert.equal((await query('select count(*)::int n from scheduling_agent_team_optimization_jobs')).rows[0].n,0);
   assert.equal((await query('select count(*)::int n from scheduling_planning_run_leases')).rows[0].n,0);
   assert.equal((await query('select count(*)::int n from net.fixture_requests')).rows[0].n,0);
   console.log('LOCAL_QUEUE_NOOP_MS',Math.round(100*(performance.now()-start))/100);
  });
  await t.test('source advance invalidates an otherwise clean incremental request',async()=>{
   await reset();
   await query('update scheduling_planning_source_state set revision=8');
   assert.equal((await request()).status,'queued');
  });
  await t.test('explicit full request stays a full queued request on a clean workspace',async()=>{
   await reset();
   const result=await request('full');
   assert.equal(result.status,'queued');
   assert.equal(result.mode,'full');
  });
  await t.test('an active lease is reported before waiting for the transaction advisory lock',async()=>{
   await reset();
   await enqueue();
   await claimed();
   const locker=await pool.connect();
   try {
    await locker.query('begin');
    await locker.query("select pg_advisory_xact_lock(hashtext('scheduling_planning_run'),hashtext('year|'))");
    const result=await Promise.race([request(),new Promise((_,reject)=>{
     setTimeout(()=>reject(Error('request waited for planning advisory lock')),300).unref();
    })]);
    assert.equal(result.status,'blocked');
    assert.equal(result.reason,'planning_run_locked');
    assert.ok(Date.parse(result.expiresAt)>Date.parse(result.serverTime));
   } finally { await locker.query('rollback'); locker.release(); }
  });
  await t.test('concurrent authenticated dirty requests reuse one durable job',async()=>{
   await reset();
   await query('update fixture_validation set dirty_count=1');
   const replies=await Promise.all(Array.from({length:8},()=>request()));
   assert.ok(replies.every(reply=>reply.jobId && reply.status==='queued'));
   assert.equal(new Set(replies.map(reply=>reply.jobId)).size,1);
  });
  await t.test('immediate wake is transactional and rolls back with enqueue',async()=>{
   await reset();await query("insert into vault.decrypted_secrets values('scheduling_agent_wakeup_secret',repeat('x',32))");
   const c=await pool.connect();try{await c.query('begin');await c.query("insert into scheduling_agent_team_optimization_jobs(created_by,mode) values($1,'incremental')",[owner]);await c.query('rollback');}finally{c.release();}
   assert.equal((await query('select count(*)::int n from net.fixture_requests')).rows[0].n,0);
   await enqueue();assert.equal((await query('select count(*)::int n from net.fixture_requests')).rows[0].n,1);
  });
  await t.test('duplicate wakeups reserve only one dispatch',async()=>{
   await reset();await enqueue();const r=await Promise.all([wake('reserve'),wake('reserve')]);
   assert.equal(r.filter(x=>x.reserved).length,1);
  });
  await t.test('lost dispatch response expires and is retried',async()=>{
   await reset();await enqueue();const first=await wake('reserve');
   await query("update scheduling_agent_team_optimization_jobs set dispatch_expires_at=now()-interval '1 second',dispatch_due_at=now()-interval '1 second'");
   const next=await wake('reserve');assert.equal(next.jobId,first.jobId);assert.notEqual(next.dispatchToken,first.dispatchToken);
   await assert.rejects(wake('ack',{...first,accepted:true}),/dispatch_reservation_lost/);
  });
  await t.test('unclaimed accepted dispatches stop after six attempts',async()=>{
   await reset();await enqueue();await query('update scheduling_agent_team_optimization_jobs set dispatch_attempts=6');
   assert.equal((await wake('reserve')).reserved,false);
   assert.equal((await query('select status from scheduling_agent_team_optimization_jobs')).rows[0].status,'failed');
  });
  await t.test('concurrent workers cannot claim the same or parallel national job',async()=>{
   await reset();await enqueue();const r=await Promise.all([command('claim',{runId:randomUUID()}),command('claim',{runId:randomUUID()})]);
   assert.equal(r.filter(x=>x.claimed).length,1);assert.ok(r.find(x=>x.claimed).runId);
  });
  await t.test('crash before lease recovers the same job and fences old attempt',async()=>{
   await reset();const id=await enqueue();const first=await command('claim',{runId:randomUUID()});
   await query("update scheduling_agent_team_optimization_jobs set worker_heartbeat_at=now()-interval '121 seconds'");
   await query('select scheduling_agent_recover_jobs()');
   await query("update scheduling_agent_team_optimization_jobs set next_attempt_at=now()-interval '1 second'");
   const next=await command('claim',{runId:randomUUID()});assert.equal(next.jobId,id);
   await assert.rejects(command('persist',payload({jobId:id,runId:first.runId})),/worker_job_ownership_lost/);
  });
  await t.test('active lease prevents stale heartbeat recovery',async()=>{
   await reset();await enqueue();await claimed();
   await query("update scheduling_agent_team_optimization_jobs set worker_heartbeat_at=now()-interval '121 seconds'");
   await query('select scheduling_agent_recover_jobs()');
   assert.equal((await query('select status from scheduling_agent_team_optimization_jobs')).rows[0].status,'running');
  });
  await t.test('transient failure retries but domain failure is terminal',async()=>{
   await reset();await enqueue();const j=await claimed();
   assert.equal((await command('finish',{...j,success:false,failureCode:'worker_transport_failed'})).status,'queued');
   await command('release',j);await query("update scheduling_agent_team_optimization_jobs set next_attempt_at=now()-interval '1 second'");
   const next=await claimed();assert.equal((await command('finish',{...next,success:false,failureCode:'P0001'})).status,'failed');
  });
  await t.test('third interrupted attempt exhausts retries',async()=>{
   await reset();await enqueue();await command('claim',{runId:randomUUID()});
   await query("update scheduling_agent_team_optimization_jobs set attempt_count=3,worker_heartbeat_at=now()-interval '121 seconds'");
   await query('select scheduling_agent_recover_jobs()');assert.equal((await query('select status from scheduling_agent_team_optimization_jobs')).rows[0].status,'failed');
  });
  await t.test('domain validator failure rolls back save and receipt together',async()=>{
   await reset();await enqueue();const j=await claimed();const p=payload(j);p.rows[0].row.invalid=true;
   await assert.rejects(command('persist',p),/fixture_domain_rejected/);
   assert.equal((await query('select count(*)::int n from fixture_saves')).rows[0].n,0);
   assert.equal((await query('select result_receipt from scheduling_agent_team_optimization_jobs')).rows[0].result_receipt,null);
   assert.equal((await query('select revision from scheduling_planning_workspaces')).rows[0].revision,'1');
  });
  await t.test('lost persist response and duplicate delivery apply exactly once',async()=>{
   await reset();await enqueue();const j=await claimed();const [a,b]=await Promise.all([command('persist',payload(j)),command('persist',payload(j))]);
   assert.deepEqual(a,b);assert.equal(a.status,'completed');
   assert.equal((await query('select count(*)::int n from fixture_saves')).rows[0].n,1);
   assert.deepEqual(await command('finish',{...j,success:false,failureCode:'worker_transport_failed'}),a);
   assert.equal((await command('claim',{runId:randomUUID()})).claimed,false);
  });
  await t.test('source change and locked row prevent writes',async()=>{
   await reset();await enqueue();const j=await claimed();let p=payload(j);p.sourceRevision='6';
   await assert.rejects(command('persist',p),/planning_source_revision_conflict/);
   await query("insert into scheduling_planning_rows select id,'synthetic-course','{\"protected\":true}','{}' from scheduling_planning_workspaces");
   await assert.rejects(command('persist',payload(j)),/worker_protected_row_mutation_denied/);
   await query('truncate scheduling_planning_rows');
  });
  await t.test('empty incremental patch validates through existing saver and returns atomic receipt',async()=>{
   await reset();await enqueue();const j=await claimed();const p={...payload(j),rows:[],validationOnly:true};
   const r=await command('persist',p);assert.equal(r.status,'completed');assert.equal(r.rowCount,0);
   assert.equal((await query('select count(*)::int n from fixture_saves')).rows[0].n,1);
   assert.deepEqual(await command('persist',p),r);
  });
  await t.test('empty patch without explicit validation flag is rejected',async()=>{
   await reset();await enqueue();const j=await claimed();
   await assert.rejects(command('persist',{...payload(j),rows:[]}),/worker_validation_only_not_allowed/);
  });
  await t.test('validation-only cannot certify dirty rows or outdated engine and rolls back validator failures',async()=>{
   await reset();await enqueue();const j=await claimed();const p={...payload(j),rows:[],validationOnly:true};
   await query('update fixture_validation set dirty_count=1');
   await assert.rejects(command('persist',p),/worker_validation_only_not_allowed/);
   await query("update fixture_validation set dirty_count=0,engine_version='old'");
   await assert.rejects(command('persist',p),/worker_validation_only_not_allowed/);
   await query("update fixture_validation set engine_version='planning-v38-20261015-transition-30-45',reject_save=true");
   await assert.rejects(command('persist',p),/fixture_domain_rejected/);
   assert.equal((await query('select count(*)::int n from fixture_saves')).rows[0].n,0);
   assert.equal((await query('select result_receipt from scheduling_agent_team_optimization_jobs')).rows[0].result_receipt,null);
  });
  await t.test('failed and overdue jobs alert only the active owner without duplicate popups',async()=>{
   await reset();await enqueue();await query("update scheduling_agent_team_optimization_jobs set created_at=now()-interval '16 minutes'");
   await Promise.all([query('select scheduling_agent_collect_alerts()'),query('select scheduling_agent_collect_alerts()')]);
   assert.equal((await query('select count(*)::int n from scheduling_agent_alerts')).rows[0].n,1);
   assert.deepEqual((await query('select audience,recipient_user_ids,importance from staff_messages')).rows[0],
    {audience:'selected_users',recipient_user_ids:[owner],importance:'critical'});
   await query("update scheduling_agent_team_optimization_jobs set status='failed'");
   await query('select scheduling_agent_wakeup_tick()');
   assert.equal((await query('select count(*)::int n from scheduling_agent_alerts')).rows[0].n,2);
  });
  await t.test('alert outbox coalesces concurrent sends and retries lost acknowledgements with stable ID',async()=>{
   await reset();await enqueue();await query("update scheduling_agent_team_optimization_jobs set status='failed'");
   async function alert(action,payload={}){
    const c=await pool.connect();try{await c.query('begin');await c.query("select set_config('request.jwt.claim.role','service_role',true)");
     const r=await c.query('select scheduling_agent_alert_command($1,$2) result',[action,payload]);await c.query('commit');return r.rows[0].result;
    }catch(e){await c.query('rollback');throw e;}finally{c.release();}
   }
   const reserved=await Promise.all([alert('reserve'),alert('reserve')]);const first=reserved.find(x=>x.reserved);
   assert.equal(reserved.filter(x=>x.reserved).length,1);
   await query("update scheduling_agent_alerts set delivery_expires_at=now()-interval '1 second',delivery_due_at=now()-interval '1 second'");
   const next=await alert('reserve');assert.equal(next.alertId,first.alertId);
   await assert.rejects(alert('ack',{...first,accepted:true}),/alert_reservation_lost/);
   await alert('begin_send',next);
   await alert('ack',{...next,accepted:true});assert.equal((await alert('reserve')).reserved,false);
   await reset();await enqueue();await query("update scheduling_agent_team_optimization_jobs set status='failed'");
   const send=await alert('reserve');await alert('begin_send',send);
   await query("update scheduling_agent_alerts set delivery_expires_at=now()-interval '1 second',delivery_due_at=now()-interval '1 second'");
   assert.equal((await alert('reserve')).reserved,false);
   assert.equal((await query('select delivery_unknown from scheduling_agent_alerts')).rows[0].delivery_unknown,true);
   assert.match((await query('select body from staff_messages')).rows[0].body,/מצב מסירת/);
  });
  await t.test('alert retries are bounded and disabled supervision creates no notifications',async()=>{
   await reset();await enqueue();await query("update scheduling_agent_team_optimization_jobs set status='failed'");
   await query('update scheduling_agent_worker_settings set autonomous_enabled=false');
   await query('select scheduling_agent_wakeup_tick()');
   assert.equal((await query('select count(*)::int n from scheduling_agent_alerts')).rows[0].n,0);
   await query('update scheduling_agent_worker_settings set autonomous_enabled=true');
   await query('select scheduling_agent_collect_alerts()');await query('update scheduling_agent_alerts set delivery_attempts=5');
   const c=await pool.connect();try{await c.query('begin');await c.query("select set_config('request.jwt.claim.role','service_role',true)");
    assert.equal((await c.query("select scheduling_agent_alert_command('reserve') result")).rows[0].result.reserved,false);await c.query('rollback');
   }finally{c.release();}
   assert.equal((await query("select has_table_privilege('authenticated','scheduling_agent_alerts','select') allowed")).rows[0].allowed,false);
  });
  await t.test('automatic admission is off by default and never enqueues a large stale plan by installing a migration',async()=>{
   await reset();
   await query("insert into scheduling_planning_rows(workspace_id,activity_id,row_data,needs_recalc) select id,'dirty-2027','{\"kind\":\"proposal\"}'::jsonb,true from scheduling_planning_workspaces");
   await query("update scheduling_planning_source_state set revision=8,updated_at=clock_timestamp()-interval '4 minutes'");
   await query('select scheduling_agent_wakeup_tick()');
   assert.equal((await query('select count(*)::int n from scheduling_agent_team_optimization_jobs')).rows[0].n,0);
   assert.equal((await query('select auto_enqueue_enabled from scheduling_agent_worker_settings')).rows[0].auto_enqueue_enabled,false);
   assert.equal((await query("select has_function_privilege('authenticated','scheduling_agent_enqueue_dirty_once()','execute') allowed")).rows[0].allowed,false);
  });
  await t.test('automatic admission merges changes and enqueues a single eligible incremental request',async()=>{
   await reset();
   await query("update scheduling_agent_worker_settings set auto_enqueue_enabled=true");
   await query("insert into scheduling_planning_rows(workspace_id,activity_id,row_data,needs_recalc) select id,'dirty-2027','{\"kind\":\"proposal\"}'::jsonb,true from scheduling_planning_workspaces");
   await query("update scheduling_planning_source_state set revision=8,updated_at=clock_timestamp()-interval '1 minute'");
   await query('select scheduling_agent_wakeup_tick()');
   assert.equal((await query('select count(*)::int n from scheduling_agent_team_optimization_jobs')).rows[0].n,0,'debounce source edits');

   await query("update scheduling_planning_source_state set updated_at=clock_timestamp()-interval '4 minutes'");
   await Promise.all([query('select scheduling_agent_wakeup_tick()'),query('select scheduling_agent_wakeup_tick()')]);
   const jobs=await query("select id,status,mode from scheduling_agent_team_optimization_jobs");
   assert.equal(jobs.rows.length,1,'no duplicate even with overlapping supervisor ticks');
   assert.equal(jobs.rows[0].status,'queued');
   assert.equal(jobs.rows[0].mode,'incremental');
   assert.equal((await query("select count(*)::int n from scheduling_agent_worker_audit where event_type='automatic_source_update_requested'")).rows[0].n,1);
   await query("update scheduling_agent_team_optimization_jobs set status='completed'");
   await query('select scheduling_agent_wakeup_tick()');
   assert.equal((await query('select count(*)::int n from scheduling_agent_team_optimization_jobs')).rows[0].n,1,'same source does not reenqueue');
  });
  await t.test('automatic plan stops on failed job rather than retrying every source revision',async()=>{
   await reset();
   await query('update scheduling_agent_worker_settings set auto_enqueue_enabled=true');
   await query("insert into scheduling_planning_rows(workspace_id,activity_id,row_data,needs_recalc) select id,'dirty-2027','{\"kind\":\"recruitment\"}'::jsonb,true from scheduling_planning_workspaces");
   await query("update scheduling_planning_source_state set revision=8,updated_at=clock_timestamp()-interval '4 minutes'");
   await query('select scheduling_agent_wakeup_tick()');
   await query("update scheduling_agent_team_optimization_jobs set status='failed',failure_code='planning_final_validation_failed'");
   await query("update scheduling_agent_auto_enqueue_state set last_requested_at=clock_timestamp()-interval '6 minutes'");
   await query("update scheduling_planning_source_state set revision=9,updated_at=clock_timestamp()-interval '4 minutes'");
   await query('select scheduling_agent_wakeup_tick()');
   assert.equal((await query('select count(*)::int n from scheduling_agent_team_optimization_jobs')).rows[0].n,1,'a failed automatic job disables further enqueue until human intervention');
  });
  await t.test('clean workspace and valid shared plan never enqueue an automatic run',async()=>{
   await reset();
   await query('update scheduling_agent_worker_settings set auto_enqueue_enabled=true');
   await query("update scheduling_planning_source_state set revision=8,updated_at=clock_timestamp()-interval '4 minutes'");
   await query('select scheduling_agent_wakeup_tick()');
   assert.equal((await query('select count(*)::int n from scheduling_agent_team_optimization_jobs')).rows[0].n,0,'no dirty planning rows');
   await query("insert into scheduling_planning_rows(workspace_id,activity_id,row_data,needs_recalc) select id,'test','{\"kind\":\"live\"}'::jsonb,true from scheduling_planning_workspaces");
   await query('update scheduling_planning_workspaces set validated_source_revision=8');
   await query('select scheduling_agent_wakeup_tick()');
   assert.equal((await query('select count(*)::int n from scheduling_agent_team_optimization_jobs')).rows[0].n,0,'already validated');
  });
  await t.test('human identities denied and success without receipt rejected',async()=>{
   await reset();await enqueue();await assert.rejects(command('claim',{},'authenticated'),/worker_machine_identity_required/);
   const j=await claimed();await assert.rejects(command('finish',{...j,success:true}),/worker_receipt_required/);
   const grants=await query("select has_function_privilege('authenticated','scheduling_agent_wakeup_command(text,jsonb)','execute') allowed");
   assert.equal(grants.rows[0].allowed,false);
  });
  await t.test('manual-only cutover closes worker admission and preserves operational and historical data',async()=>{
   await reset();
   await query("alter table cron.job add column jobname text default 'scheduling-agent-supervisor'");
   await query("update cron.job set active=true");
   const existing=await enqueue();
   const running=await claimed();
   const queued=await enqueue();
   await query("insert into scheduling_planning_rows values ((select id from scheduling_planning_workspaces),'synthetic','{}',null,false)");
   await query(`
    create function public.scheduling_agent_team_confirm_planning_option(text,integer,bigint,bigint,boolean) returns void language sql as $$select$$;
    create function public.save_scheduling_planning_checkpoint(text,text,text,text,text,integer,integer,jsonb,jsonb,uuid,bigint) returns void language sql as $$select$$;
    create function public.commit_scheduling_planning_checkpoint(text,text,text,text,text,bigint,uuid,bigint) returns void language sql as $$select$$;
    create function public.confirm_scheduling_planning_draft(text,text,text,bigint) returns void language sql as $$select$$;
    create function public.set_scheduling_planning_lock(text,text,text,jsonb,bigint) returns void language sql as $$select$$;
    create function public.get_scheduling_dashboard_candidates(text) returns void language sql as $$select$$;
    create function public.scheduling_agent_team_read_snapshot() returns boolean language plpgsql as $$
      declare preflight jsonb := '{"planningCurrent":true}'; can_recommend boolean;
      begin
        can_recommend := (preflight->>'planningCurrent')::boolean;
        return can_recommend;
      end $$;
    create function public.scheduling_dashboard_assignment(text,jsonb,p_expected_updated_at timestamptz,p_expected_source_revision bigint,p_expected_workspace_revision bigint)
    returns text language plpgsql as $$
    begin
     if p_expected_updated_at is null then raise exception 'scheduling_activity_revision_conflict'; end if;
     return 'manual_action_reached';
    end $$;
   `);
   await query(read('../supabase/migrations/20261126121317_manual_only_scheduling.sql'));
   await query(read('../supabase/migrations/20261202075513_scheduling_agent_fast_request.sql'));
   assert.equal(running.jobId,existing);
   const jobs=await query("select status,failure_code from scheduling_agent_team_optimization_jobs where id=any($1::uuid[])",[[existing,queued]]);
   assert.deepEqual(jobs.rows,Array.from({length:2},()=>({status:'failed',failure_code:'scheduling_manual_only'})));
   assert.deepEqual(await command('claim'),{claimed:false,disabled:true});
   await assert.rejects(command('persist',payload(running)),/worker_live_cutover_not_enabled/);
   await assert.rejects(query('update scheduling_agent_worker_settings set enabled=true'),/scheduling_agent_manual_only/);
   assert.equal((await query('select active from cron.job')).rows[0].active,false);
   assert.equal((await query('select count(*)::integer n from scheduling_planning_rows')).rows[0].n,1);
   assert.equal((await query("select has_function_privilege('authenticated','public.scheduling_agent_team_request_optimization(text)','execute') allowed")).rows[0].allowed,false);
   assert.equal((await query("select has_function_privilege('authenticated','public.confirm_scheduling_planning_draft(text,text,text,bigint)','execute') allowed")).rows[0].allowed,false);
   assert.equal((await query("select has_function_privilege('authenticated','public.scheduling_agent_team_optimization_status(uuid)','execute') allowed")).rows[0].allowed,true);
   assert.equal((await query("select public.scheduling_agent_team_read_snapshot() can_recommend")).rows[0].can_recommend,false);
   await assert.rejects(query("select public.scheduling_dashboard_assignment('test','{}',now(),7,null)"),/scheduling_manual_only/);
   await assert.rejects(query("select public.scheduling_dashboard_assignment('test','{}',null,null,null)"),/scheduling_activity_revision_conflict/);
   assert.equal((await query("select public.scheduling_dashboard_assignment('test','{}',now(),null,null) result")).rows[0].result,'manual_action_reached');
  });

 }finally{await pool.end();await admin.query('drop database '+db);await admin.end();}
});
