import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client } from 'pg';

const connectionString = process.env.SCHEDULING_MANUAL_TEST_DATABASE_URL;
const actor = '00000000-0000-4000-8000-000000000001';

// This deliberately rebuilds only a named local disposable test database.
// Never use a Supabase/production URL, a forwarded remote host, or the postgres database.
function assertDisposable(url) {
  const parsed = new URL(url);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
    || !/^\/[a-z0-9_]+_test$/.test(parsed.pathname)) throw Error('disposable_local_test_database_required');
}
const columns = Array.from({ length: 35 }, (_, i) => 'date_' + (i + 1) + ' date').join(',');
const bootstrap = `
drop schema if exists scheduling_manual_private cascade;
drop schema if exists activity_workflow cascade;
drop schema public cascade;
create schema public;
create schema if not exists auth;
do $$ begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
end $$;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create table public.users(auth_user_id uuid primary key,is_active boolean,role text,emp_id text,full_name text,name text);
create table public.contacts_instructors(emp_id bigint primary key,full_name text,address text,active text);
create table public.activities(
  row_id text primary key,activity_season text,activity_type text,activity_no text,status text,
  school_id bigint,school text,authority_id bigint,authority text,
  instruction_language text,required_instructor_gender text,sessions text,
  emp_id bigint,emp_id_2 text,instructor_name text,instructor_name_2 text,
  instructor_assignment_locked boolean default false,instructor_assignment_status text,
  draft_emp_id text,draft_instructor_name text,draft_created_at timestamptz,draft_created_by uuid,
  draft_proposed_meetings jsonb,start_time time,end_time time,start_date date,end_date date,
  updated_at timestamptz default clock_timestamp(),notes text,${columns});
create table public.instructor_scheduling_profiles(
  emp_id bigint primary key,gender text,instruction_languages text[],course_restriction_mode text,
  course_ids text[],blocked_authorities text[],friday_allowed boolean);
create table public.instructor_availability_rules(emp_id bigint,weekday integer,available boolean,start_time time,end_time time);
create table public.instructor_availability_exceptions(emp_id bigint,exception_date date,available boolean,start_time time,end_time time);
create table public.course_meeting_cancellations(activity_id text,meeting_date date);
create table public.course_meeting_instructor_history(activity_id text,meeting_date date,emp_id text,instructor_name text,
  assignment_kind text default 'history',previous_emp_id text,reason text,recorded_by uuid,recorded_at timestamptz,availability_approval_id uuid,unique(activity_id,meeting_date));
create table public.activity_completion_approval_uploads(activity_row_id text,activity_date date,status text);
create table public.school_calendar(id bigserial,title text,is_active boolean,blocks_scheduling boolean,start_date date,end_date date,calendar_sector text,enforce_end_time boolean default false,school_day_end_time time);
create table public.scheduling_instructor_intents(activity_id text primary key,emp_id bigint,status text,version bigint,reason text,
  updated_at timestamptz,updated_by uuid);
create table public.instructor_assignment_audit(
  id uuid primary key default gen_random_uuid(),activity_id text,selected_emp_id text,selected_instructor_name text,
  decision_type text,reason text,selected_by uuid,created_at timestamptz default clock_timestamp(),
  previous_status text,new_status text,previous_emp_id text,previous_instructor_name text,
  meetings_completed_at_decision integer,effective_from date,decision_context jsonb);
create table public.edit_requests(request_type text,source_row_id text,status text,requested_payload jsonb);
create table public.scheduling_planning_workspaces(id uuid primary key,revision bigint,updated_at timestamptz);
create table public.scheduling_planning_rows(workspace_id uuid,activity_id text,locked_option jsonb,needs_recalc boolean,updated_at timestamptz);
create table public.fixture_routes(origin text,destination text,km numeric,minutes integer);
create function public.app_has_permission(text) returns boolean language sql stable as $$
 select exists(select 1 from public.users where auth_user_id=auth.uid() and is_active and role in ('admin','operation_manager'))
$$;
create function public.scheduling_lock_instructor_for_write(bigint) returns void language sql as $$
 select pg_advisory_xact_lock(hashtext('instructor'),hashtext($1::text))
$$;
create function public.scheduling_school_location(bigint,text,bigint,text) returns text language sql stable as $$
 select case when $1 is not null then 'school-'||$1::text else null end
$$;
create function public.scheduling_cached_travel_distance_km(text,text) returns numeric language sql stable as $$
 select km from public.fixture_routes where origin=$1 and destination=$2 limit 1
$$;
create function public.scheduling_cached_travel_minutes(text,text) returns integer language sql stable as $$
 select minutes from public.fixture_routes where origin=$1 and destination=$2 limit 1
$$;
create function public.scheduling_transition_buffer_minutes(numeric) returns integer language sql immutable as $$
 select case when $1 is not null and $1<=10 then 10 else 15 end
$$;
create function public.scheduling_authority_name_is_blocked(text[],text) returns boolean language sql immutable as $$
 select coalesce($2=any($1),false)
$$;
create function public.school_calendar_sector_for_school_id(bigint) returns text language sql immutable as $$ select 'jewish'::text $$;
create function public.school_calendar_sector_for_activity(text) returns text language sql stable as $$ select 'jewish'::text $$;
create function public.school_calendar_eden_20260930_request(date) returns boolean language sql stable as $$ select false $$;
create function public.school_calendar_activity_exception_exists(text,date) returns boolean language sql stable as $$ select false $$;
create function public.school_calendar_event_applies(text,text) returns boolean language sql immutable as $$ select $1 in ('general',$2) $$;
create function public.scheduling_effective_end_time(text,date,time) returns time language sql stable as $$ select $3 $$;
create function public.scheduling_activity_is_full_day_tour(public.activities) returns boolean language sql stable as $$
 select $1.activity_type='סיור'
$$;
create function public.scheduling_activity_official_meetings(public.activities) returns jsonb language sql stable as $$
 select coalesce(jsonb_agg(jsonb_build_object('date',d) order by d),'[]'::jsonb) from (
   select nullif(to_jsonb($1)->>('date_'||n),'')::date d from generate_series(1,35) n
 ) dates where d is not null
$$;
create function public.scheduling_effective_meetings(public.activities,bigint) returns jsonb language sql stable as $$
 select coalesce(jsonb_agg(jsonb_build_object('date',d,'start_time',$1.start_time,'end_time',$1.end_time) order by d),'[]'::jsonb)
 from (
  select (x->>'date')::date d from jsonb_array_elements($1.draft_proposed_meetings) x
    where $1.draft_emp_id=$2::text and $1.draft_proposed_meetings is not null
  union all select nullif(to_jsonb($1)->>('date_'||n),'')::date d from generate_series(1,35) n
    where not coalesce($1.draft_emp_id=$2::text and $1.draft_proposed_meetings is not null,false)
 ) dates where d is not null and not exists(
   select 1 from public.course_meeting_cancellations c where c.activity_id=$1.row_id and c.meeting_date=d)
$$;
create function public.scheduling_course_meetings_completed(text) returns integer language sql stable as $$
 select count(*)::integer from public.activities a,generate_series(1,35) n
 where a.row_id=$1 and nullif(to_jsonb(a)->>('date_'||n),'')::date<current_date
$$;
create function public.scheduling_course_instructor_violations(text,bigint,boolean) returns text[] language sql stable as $$
 select array['scheduling_home_route_unverified']::text[]
$$;
create function public.scheduling_manual_draft_requires_manager_approval(text,bigint,text) returns boolean language sql stable as $$ select true $$;
create function public.fixture_touch() returns trigger language plpgsql as $$ begin new.updated_at:=clock_timestamp();return new;end $$;
create trigger fixture_touch before update on public.activities for each row execute function public.fixture_touch();
`;

async function installManualScheduling(client) {
  await client.query(bootstrap);
  const source = await readFile(new URL('../services/scheduling-agent/manual-operations.sql', import.meta.url), 'utf8');
  await client.query(source);
  const migration = await readFile(new URL('../supabase/migrations/20261126142551_manual_scheduling_official_schedule.sql', import.meta.url), 'utf8');
  await client.query(migration);
  await client.query(await readFile(new URL('../supabase/migrations/20261220070000_manual_scheduling_neighbours.sql', import.meta.url), 'utf8'));
}

test('manual operations gateway on isolated local PostgreSQL', { skip: !connectionString }, async t => {
  assertDisposable(connectionString);
  const client = new Client({ connectionString });
  await client.connect();
  try {
    assert.match((await client.query('select current_database() as db')).rows[0].db, /_test$/);
    await installManualScheduling(client);
    // Exercise the actual promotion guard and actual locked revalidation function.
    await client.query(`
      create trigger calendar_guard before update of date_1,date_2,start_date,end_time on public.activities
        for each row execute function public.enforce_school_calendar_on_activity();
      create trigger tour_guard before update of emp_id,draft_emp_id,draft_proposed_meetings,date_1,date_2 on public.activities
        for each row execute function public.scheduling_guard_full_day_tour_conflicts();
      create trigger manual_approval before update of emp_id,draft_emp_id,instructor_assignment_locked on public.activities
        for each row execute function public.scheduling_guard_manual_exception_approval();
      create function public.fixture_revalidate() returns trigger language plpgsql as $$
      declare reason text;
      begin
        if pg_trigger_depth()>1 or new.emp_id is null then return new;end if;
        reason:=public.scheduling_locked_course_validation_reason(new.row_id);
        if reason is not null then update public.activities set instructor_assignment_status='נדרש טיפול' where row_id=new.row_id;end if;
        return new;
      end $$;
      create trigger fixture_revalidate after update on public.activities for each row execute function public.fixture_revalidate();
    `);
    const reset = async () => {
      await client.query(`
        truncate public.activities,public.contacts_instructors,public.instructor_scheduling_profiles,
          public.instructor_availability_rules,public.instructor_availability_exceptions,
          public.course_meeting_instructor_history,public.course_meeting_cancellations,
          public.activity_completion_approval_uploads,public.scheduling_instructor_intents,
          public.instructor_assignment_audit,public.fixture_routes,public.users,public.school_calendar,
          scheduling_manual_private.decisions,public.scheduling_planning_rows,public.scheduling_planning_workspaces;
        insert into public.users(auth_user_id,is_active,role) values('${actor}',true,'operation_manager');
        insert into public.contacts_instructors values(1507,'מדריך א','home-a','yes'),(1508,'מדריך ב','home-b','yes');
        insert into public.instructor_scheduling_profiles values
          (1507,'male',array['he'],'all','{}','{}',true),(1508,'male',array['he'],'all','{}','{}',true);
        insert into public.instructor_availability_rules
          select emp,day,true,time '08:00',time '20:00' from unnest(array[1507,1508]) emp,generate_series(0,6) day;
        insert into public.activities(row_id,activity_season,activity_type,status,school_id,school,authority,
          instruction_language,required_instructor_gender,sessions,start_time,end_time,date_1,date_2,start_date,end_date)
          values('manual-a','school_2027','קורס','פתוח',10,'בדיקה','רשות','he','any','2',
            '08:15','09:45','2027-05-05','2027-05-12','2027-05-05','2027-05-12');
        select set_config('request.jwt.claim.sub','${actor}',false);
      `);
    };
    const params = async (changes = {}) => ({
      p_activity_id: 'manual-a',p_emp_id: 1507,
      p_meetings: [{ date: '2027-05-05' },{ date: '2027-05-12' }],
      p_start_time: '08:15',p_end_time: '09:45',p_action: 'confirm',p_effective_from: null,
      p_expected_updated_at: (await client.query("select updated_at::text as updated_at from public.activities where row_id='manual-a'")).rows[0].updated_at,
      ...changes
    });
    const rpc = async (name, args, composite = false) => {
      const entries = Object.entries(args);
      const call = 'public.'+name+'('+entries.map(([key],index) => key+' => $'+(index+1)).join(',')+')';
      const query = 'select '+(composite ? 'to_jsonb('+call+')' : call)+' as result';
      return (await client.query(query,entries.map(([,value]) => Array.isArray(value) ? JSON.stringify(value) : value))).rows[0].result;
    };
    const preview = args => rpc('get_scheduling_manual_assignment_preview',args);
    const commit = (args,p,extra={}) => rpc('commit_scheduling_manual_assignment',{
      ...args,p_preview_hash:p.previewHash,p_acknowledge_warnings:true,p_reason:'נבדק ידנית',...extra });

    await t.test('operator can acknowledge missing route and retain a valid locked assignment', async () => {
      await reset();const args=await params();const p=await preview(args);
      assert.equal(p.blockers.length,0);
      assert.ok(p.warnings.some(w=>w.code==='manual_home_route_unknown'));
      await assert.rejects(commit(args,p,{p_acknowledge_warnings:false}),/scheduling_manual_acknowledgement_required/);
      await commit(args,p);
      assert.equal((await client.query("select instructor_assignment_status from public.activities where row_id='manual-a'")).rows[0].instructor_assignment_status,'שובץ');
      assert.equal((await client.query('select count(*)::int n from scheduling_manual_private.decisions')).rows[0].n,1);
    });

    await t.test('anonymous inactive and non-operator callers are denied', async () => {
      await reset();const args=await params();
      await client.query("select set_config('request.jwt.claim.sub','',false)");
      await assert.rejects(preview(args),/scheduling_permission_denied/);
      await client.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);
      await client.query("update public.users set role='instructor'");
      await assert.rejects(preview(args),/scheduling_permission_denied/);
      await client.query("update public.users set role='admin',is_active=false");
      await assert.rejects(preview(args),/scheduling_permission_denied/);
    });

    await t.test('activity change after preview rejects the stale save', async () => {
      await reset();const args=await params();const p=await preview(args);
      await client.query("update public.activities set notes='changed' where row_id='manual-a'");
      await assert.rejects(commit(args,p),/scheduling_activity_revision_conflict/);
    });

    await t.test('new overlap after preview is checked again inside commit', async () => {
      await reset();const args=await params();const p=await preview(args);
      await client.query(`insert into public.activities(row_id,activity_season,status,activity_type,emp_id,date_1,start_time,end_time)
        values('overlap','school_2027','פתוח','קורס',1507,'2027-05-05','09:00','10:00')`);
      await assert.rejects(commit(args,p),/scheduling_manual_preview_changed/);
      const current=await preview(args);assert.ok(current.warnings.some(w=>w.code==='scheduling_conflict_detected'));
      await commit(args,current);
      assert.equal((await client.query("select emp_id from public.activities where row_id='manual-a'")).rows[0].emp_id,'1507');
    });

    await t.test('known insufficient transition is explicit and requires operator acknowledgement', async () => {
      await reset();
      await client.query(`insert into public.activities(row_id,activity_season,status,activity_type,emp_id,school_id,date_1,start_time,end_time)
        values('next','school_2027','פתוח','קורס',1507,11,'2027-05-05','10:00','11:00');
        insert into public.fixture_routes values('school-10','school-11',10,25)`);
      const args=await params();const p=await preview(args);
      assert.ok(p.warnings.some(w=>w.code==='scheduling_transition_insufficient'));
      await assert.rejects(commit(args,p,{p_acknowledge_warnings:false}),/scheduling_manual_acknowledgement_required/);
      await commit(args,p);
    });

    await t.test('replacing an instructor preserves attribution before the effective date', async () => {
      await reset();
      await client.query("update public.activities set emp_id=1507,instructor_name='מדריך א',instructor_assignment_locked=true where row_id='manual-a'");
      const args=await params({p_emp_id:1508,p_effective_from:'2027-05-12'});const p=await preview(args);
      await commit(args,p);
      const h=(await client.query("select * from public.course_meeting_instructor_history where activity_id='manual-a'")).rows;
      assert.equal(h.length,1);assert.equal(h[0].emp_id,'1507');
      assert.equal((await client.query("select emp_id from public.activities where row_id='manual-a'")).rows[0].emp_id,'1508');
    });

    await t.test('protected history cannot be moved or retimed', async () => {
      await reset();
      await client.query("insert into public.course_meeting_instructor_history(activity_id,meeting_date,emp_id,instructor_name,assignment_kind) values('manual-a','2027-05-05','1507','מדריך א','history')");
      const args=await params({p_start_time:'08:30'});
      await assert.rejects(preview(args),/scheduling_official_schedule_read_only/);
    });

    await t.test('a different intended instructor requires acknowledgement and is explicitly released', async () => {
      await reset();
      await client.query("insert into public.scheduling_instructor_intents(activity_id,emp_id,status,version,reason) values('manual-a',1508,'active',1,'בחירה קודמת')");
      const args=await params();const p=await preview(args);
      assert.ok(p.warnings.some(w=>w.code==='manual_intended_instructor_changed'));
      await commit(args,p);
      assert.equal((await client.query("select status from public.scheduling_instructor_intents where activity_id='manual-a'")).rows[0].status,'released');
    });

    await t.test('unavailable inactive language and calendar limitations are warning-only for the operator', async () => {
      await reset();
      await client.query("update public.contacts_instructors set active='no' where emp_id=1507");
      await client.query("update public.instructor_scheduling_profiles set instruction_languages=array['ar'] where emp_id=1507");
      await client.query("update public.instructor_availability_rules set available=false where emp_id=1507");
      await client.query("insert into public.school_calendar(is_active,blocks_scheduling,start_date,end_date,calendar_sector,title) values(true,true,'2027-05-05','2027-05-05','general','בדיקה')");
      const args=await params();const p=await preview(args);
      for(const code of ['instructor_inactive','scheduling_language_mismatch','scheduling_instructor_unavailable','scheduling_school_calendar_blocked'])
        assert.ok(p.warnings.some(w=>w.code===code),code);
      assert.equal(p.blockers.length,0);await commit(args,p);
      assert.equal((await client.query("select instructor_assignment_status from public.activities where row_id='manual-a'")).rows[0].instructor_assignment_status,'שובץ');
    });

    await t.test('draft and confirmation use official dates and hours only', async () => {
      await reset(); let args=await params({p_action:'draft',p_meetings:null,p_start_time:null,p_end_time:null});
      await commit(args,await preview(args));
      let a=(await client.query("select * from public.activities where row_id='manual-a'")).rows[0];
      assert.equal(a.start_time,'08:15:00'); assert.equal(a.draft_proposed_meetings[0].start_time,'08:15:00');
      args=await params({p_action:'confirm',p_meetings:null,p_start_time:null,p_end_time:null});
      await commit(args,await preview(args));
      a=(await client.query("select * from public.activities where row_id='manual-a'")).rows[0];
      assert.equal(a.start_time,'08:15:00'); assert.equal(a.draft_emp_id,null);
      assert.equal((await client.query("select date_1::text d from public.activities where row_id='manual-a'")).rows[0].d,'2027-05-05');
    });

    await t.test('legacy clients cannot change official times or dates through either RPC', async () => {
      for (const changes of [{p_start_time:'10:00'}, {p_end_time:'11:30'},
        {p_meetings:[{date:'2027-05-06'},{date:'2027-05-13'}]}]) {
        await reset(); const original=await params(); const p=await preview(original); const args={...original,...changes};
        await assert.rejects(preview(args),/scheduling_official_schedule_read_only/);
        await assert.rejects(commit(args,p),/scheduling_official_schedule_read_only/);
        assert.equal((await client.query('select count(*)::int n from public.instructor_assignment_audit')).rows[0].n,0);
      }
    });

    await t.test('stale draft is retained until explicit fresh warning acknowledgement and archived on save', async () => {
      await reset();
      const old=[{date:'2027-06-02',start_time:'10:00',end_time:'11:00'},{date:'2027-06-09',start_time:'10:00',end_time:'11:00'}];
      await client.query("update public.activities set draft_emp_id='1507',draft_proposed_meetings=$1",[JSON.stringify(old)]);
      const args=await params({p_meetings:null,p_start_time:null,p_end_time:null}); const p=await preview(args);
      assert.ok(p.warnings.some(w=>w.code==='manual_draft_schedule_changed'));
      assert.equal(p.meetings[0].date,'2027-05-05');
      const before=(await client.query('select draft_proposed_meetings from public.activities')).rows[0].draft_proposed_meetings;
      assert.deepEqual(before,old);
      const occupancy=(await client.query('select public.scheduling_effective_meetings(a,1507) m from public.activities a')).rows[0].m;
      assert.equal(occupancy[0].date,'2027-05-05'); assert.equal(occupancy[0].start_time,'08:15:00');
      await assert.rejects(commit(args,p,{p_acknowledge_warnings:false}),/scheduling_manual_acknowledgement_required/);
      await commit(args,p);
      const audit=(await client.query('select decision_context from public.instructor_assignment_audit')).rows[0].decision_context;
      assert.deepEqual(audit.previousDraft,old);
    });

    await t.test('legacy calendar setter cannot create or move dates while normal activity editing stays available', async () => {
      await reset();
      await assert.rejects(client.query("select public.scheduling_set_activity_meetings('manual-a','[{\"date\":\"2027-06-01\"}]')"),/scheduling_official_schedule_read_only/);
      await client.query("update public.activities set date_2='2027-05-19',end_date='2027-05-19' where row_id='manual-a'");
      const args=await params({p_meetings:null,p_start_time:null,p_end_time:null});
      assert.equal((await preview(args)).meetings[1].date,'2027-05-19');
    });

    await t.test('missing dates hours sessions and positional gaps fail closed', async () => {
      for (const patch of ["date_1=null", "start_time=null", "sessions=null", "date_3=date_2,date_2=null"]) {
        await reset(); await client.query("update public.activities set "+patch);
        await assert.rejects(preview(await params({p_meetings:null,p_start_time:null,p_end_time:null})),/scheduling_/);
      }
    });

    await t.test('short school day can be explicitly acknowledged without silently shortening the chosen time', async () => {
      await reset();
      await client.query("insert into public.school_calendar(is_active,blocks_scheduling,enforce_end_time,school_day_end_time,start_date,end_date,calendar_sector,title) values(true,false,true,'09:00','2027-05-05','2027-05-05','general','יום קצר')");
      const args=await params();const p=await preview(args);
      assert.ok(p.warnings.some(w=>w.code==='manual_short_school_day'));await commit(args,p);
      const m=(await client.query("select public.scheduling_effective_meetings(a,1507) as m from public.activities a where row_id='manual-a'")).rows[0].m;
      assert.equal(m[0].end_time,'09:45:00');
    });


    await t.test('an obsolete proposal lock is released only for the saved activity', async () => {
      await reset();
      await client.query("insert into public.scheduling_planning_workspaces values('00000000-0000-4000-8000-000000000003',10,now())");
      await client.query("insert into public.scheduling_planning_rows values('00000000-0000-4000-8000-000000000003','manual-a','{}',false,now()),('00000000-0000-4000-8000-000000000003','other','{}',false,now())");
      const args=await params();await commit(args,await preview(args));
      const rows=(await client.query("select activity_id,locked_option,needs_recalc from public.scheduling_planning_rows order by activity_id")).rows;
      assert.equal(rows[0].locked_option,null);assert.equal(rows[0].needs_recalc,true);
      assert.deepEqual(rows[1].locked_option,{});assert.equal(rows[1].needs_recalc,false);
      assert.equal((await client.query('select revision from public.scheduling_planning_workspaces')).rows[0].revision,'11');
    });

    await t.test('parallel saves serialize and create exactly one assignment decision', async () => {
      await reset(); const args=await params(); const p=await preview(args);
      const other=new Client({connectionString}); await other.connect();
      try {
        await other.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);
        const entries=Object.entries({...args,p_preview_hash:p.previewHash,p_acknowledge_warnings:true,p_reason:'parallel'});
        const query='select public.commit_scheduling_manual_assignment('+entries.map(([key],index)=>key+' => $'+(index+1)).join(',')+')';
        const results=await Promise.allSettled([commit(args,p), other.query(query,entries.map(([,value])=>Array.isArray(value)?JSON.stringify(value):value))]);
        assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
        assert.match(results.find(r=>r.status==='rejected').reason.message,/scheduling_activity_revision_conflict/);
        assert.equal((await client.query('select count(*)::int n from public.instructor_assignment_audit')).rows[0].n,1);
      } finally { await other.end(); }
    });

    await t.test('manager instructor draft remains allowed and final approval remains admin-only', async () => {
      await reset();
      await client.query("insert into public.contacts_instructors values(1500,'מנהלת','home-manager','no'); insert into public.users(auth_user_id,is_active,role,emp_id,full_name) values('00000000-0000-4000-8000-000000000002',true,'activities_manager','1500','מנהלת')");
      let args=await params({p_emp_id:1500,p_action:'draft'}); let p=await preview(args);
      assert.equal(p.blockers.length,0); assert.equal(p.reasonRequired,true); await commit(args,p);
      args=await params({p_emp_id:1500}); p=await preview(args);
      assert.ok(p.blockers.includes('scheduling_manager_instructor_admin_approval_required'));
      await assert.rejects(commit(args,p),/scheduling_manager_instructor_admin_approval_required/);
      await client.query("update public.users set role='admin' where auth_user_id=$1",[actor]);
      p=await preview(args); assert.equal(p.blockers.length,0); await commit(args,p);
    });

    await t.test('private decision receipts are inaccessible to client roles', async () => {
      await reset();
      const row=(await client.query("select has_schema_privilege('authenticated','scheduling_manual_private','USAGE') s,has_table_privilege('authenticated','scheduling_manual_private.decisions','INSERT') i")).rows[0];
      assert.equal(row.s,false);assert.equal(row.i,false);
    });

    await t.test('delegated assignment uses the manual gateway but cannot acknowledge a real overlap', async () => {
      await reset();
      await client.query(`
        alter table public.users add column user_id text;
        alter table public.edit_requests
          add column id bigserial primary key,add column request_id text unique,add column source_sheet text,
          add column activity_name text,add column school text,add column authority text,
          add column requested_by_user_id text,add column requested_by_name text,add column requested_at text,
          add column active text,add column request_note text,add column reviewer_user_id text,add column reviewed_by text,
          add column reviewed_at text,add column review_note text,add column created_at timestamptz default now();
        alter table public.activities add column activity_name text;
        create schema activity_workflow;
        create function public.app_current_user_id() returns text language sql stable as $$
          select user_id from public.users where auth_user_id=auth.uid() and is_active
        $$;
        create function public.app_current_role() returns text language sql stable as $$
          select role from public.users where auth_user_id=auth.uid() and is_active
        $$;
        create function activity_workflow.is_designated_reviewer() returns boolean language sql stable as $$
          select public.app_current_user_id()='8000' and public.app_current_role()='admin'
        $$;
        create function public.is_delegated_activity_operator() returns boolean language sql stable as $$
          select exists(select from public.users where auth_user_id=auth.uid() and user_id in ('1500','5000','6000'))
        $$;
        create or replace function public.scheduling_manual_draft_requires_manager_approval(text,bigint,text)
          returns boolean language sql stable as $$select false$$;
        update public.users set user_id='1500';
        create or replace function public.app_has_permission(text) returns boolean language sql stable as $$
          select public.app_current_role() in ('admin','operation_manager') or
            ($1='view_operations_scheduling' and public.is_delegated_activity_operator())
        $$;
        insert into public.fixture_routes values('home-a','school-10',10,20);
      `);
      const delegation = await readFile(new URL('../supabase/migrations/20261218121000_delegated_activity_operations.sql', import.meta.url), 'utf8');
      const start = delegation.indexOf('create or replace function scheduling_manual_private.assert_operator(');
      const anchor = 'end $manual_review$;';
      const end = delegation.indexOf(anchor, start) + anchor.length;
      const approval = await readFile(new URL('../supabase/migrations/20260907232146_scheduling_approvals_admin_only.sql', import.meta.url), 'utf8');
      await client.query(approval);
      assert.ok(start >= 0 && end > start);
      await client.query(delegation.slice(start, end));

      const args = await params();
      for (const [id, role] of [['6000','operation_manager'],['1500','activities_manager'],['5000','activities_manager']]) {
        await client.query('begin');
        try {
          await client.query('update public.users set user_id=$1,role=$2 where auth_user_id=$3',[id,role,actor]);
          // Disposable bootstrap recreates public without its standard schema access.
          await client.query('grant usage on schema public to authenticated');
          await client.query('set local role authenticated');
          const result = await preview(args);
          assert.deepEqual(result.blockers, [], id);
          await commit(args, result);
          await client.query('reset role');
          assert.equal((await client.query("select emp_id from public.activities where row_id='manual-a'")).rows[0].emp_id,'1507',id);
        } finally {
          await client.query('rollback');
        }
      }

      const clean = await preview(args);
      assert.deepEqual(clean.blockers, []);
      await client.query(`
        insert into public.activities(row_id,activity_season,status,activity_type,emp_id,date_1,start_time,end_time)
        values('delegated-overlap','school_2027','פתוח','קורס',1507,'2027-05-05','09:00','10:00')
      `);
      // A history-only assignment must be visible on its own date, even
      // when the primary instructor is different.
      await client.query(`
        update public.activities set emp_id=1508,date_2='2027-05-12' where row_id='delegated-overlap';
        insert into public.course_meeting_instructor_history(activity_id,meeting_date,emp_id)
          values('delegated-overlap','2027-05-12','1507')
      `);
      const historical = await preview(args);
      assert.deepEqual(historical.warnings.filter(w=>w.code==='scheduling_conflict_detected').map(w=>w.date),['2027-05-12']);
      await client.query(`
        delete from public.course_meeting_instructor_history where activity_id='delegated-overlap';
        update public.activities set emp_id=1507,date_2=null where row_id='delegated-overlap'
      `);
      const conflicting = await preview(args);
      assert.ok(conflicting.blockers.includes('scheduling_conflict_detected'));
      await assert.rejects(commit(args, conflicting), /scheduling_conflict_detected/);
      const pending = await client.query("select emp_id from public.activities where row_id='manual-a'");
      assert.equal(pending.rows[0].emp_id, null);

      await client.query("delete from public.activities where row_id='delegated-overlap'");
      const fresh = await preview(args);
      await commit(args, fresh);
      const confirmed = await client.query("select emp_id,instructor_assignment_status from public.activities where row_id='manual-a'");
      assert.equal(confirmed.rows[0].emp_id, '1507');
      assert.equal(confirmed.rows[0].instructor_assignment_status, 'שובץ');
    });


    await t.test('eight Sundays: delegated preview and final write use the same travel facts', async () => {
      await reset();
      await client.query(`
        update users set user_id='6000';
        update activities set sessions='8',start_time='11:00',end_time='12:30',
          start_date='2027-01-10',end_date='2027-02-28',date_1='2027-01-10',date_2='2027-01-17',
          date_3='2027-01-24',date_4='2027-01-31',date_5='2027-02-07',date_6='2027-02-14',
          date_7='2027-02-21',date_8='2027-02-28' where row_id='manual-a';
        insert into fixture_routes values('home-a','school-10',43.508,50);
        insert into activities(row_id,activity_season,status,activity_type,emp_id,school_id,
          date_1,date_2,date_3,date_4,start_time,end_time)
        values('earlier','school_2027','פתוח','קורס',1507,11,'2027-01-10','2027-01-17',
          '2027-02-14','2027-02-28','08:45','10:15');
        create function public.scheduling_agent_team_draft_policy_applies(text,bigint)
          returns boolean language sql stable as $$select false$$;
        create function public.scheduling_agent_team_draft_approval_details(text,bigint)
          returns jsonb language sql stable as $$select '{"approval_required":true}'::jsonb$$;
        create or replace function public.scheduling_manual_draft_requires_manager_approval(text,bigint,text)
          returns boolean language plpgsql stable as $$begin raise exception 'scheduling_transition_unverified'; end$$;
      `);
      const args=await params({p_meetings:null,p_start_time:null,p_end_time:null});
      await assert.rejects(preview(args),/scheduling_transition_unverified/);
      await client.query(await readFile(new URL('../supabase/migrations/20261222144500_manual_transition_approval.sql',import.meta.url),'utf8'));
      // Install the actual snapshot dispatcher and numbered meeting resolver used by
      // the live gateway. The independent review suite installs the entire review chain.
      const migration=name=>readFile(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
      const snapshot=await migration('20261221093000_review_schedule_snapshot');
      await client.query(`do $$ declare checks_fn text:=pg_get_functiondef(
        'scheduling_manual_private.checks(public.activities,bigint,jsonb,date)'::regprocedure);
        begin ${snapshot.slice(snapshot.indexOf('checks_fn:=replace'),snapshot.indexOf('review:=replace'))}
        end $$; ${snapshot.slice(snapshot.indexOf('create or replace function scheduling_manual_private.checks('))}
        alter table activities add meeting_time_overrides jsonb default '{}';`);
      const numbered=await migration('20261221101500_review_numbered_meetings');
      await client.query(numbered.slice(numbered.indexOf('create function activity_workflow.slot_clock'),
        numbered.indexOf('create or replace function activity_workflow.correct_schedule')));
      const transfer=await migration('20261015120500_scheduling_transfer_30_45_guard_and_engine_v38');
      await client.query(transfer.match(/create or replace function public\.scheduling_transition_distance_cap_applies[\s\S]*?\$fn\$;/)[0]);
      await client.query(await migration('20261027164130_optimize_manual_assignment_approval_checks'));
      // Both legacy wrappers must resolve the same pair through the real route policy.
      const base=await migration('20260730160000_course_scheduling_execution_hardening');
      const contract=await migration('20261006172932_planning_correctness_contract');
      const routes=await migration('20261110212300_attendance_travel_integrity_bundle');
      await client.query(`create view scheduling_travel_cache as
        select origin origin_key,destination destination_key,km distance_km,minutes duration_minutes,
          false location_suspect,null::bigint origin_school_id,null::bigint destination_school_id,
          null::text provider,null::text origin_type,null::text destination_type,now() calculated_at
          from fixture_routes;
        create table scheduling_route_missing_queue(origin_key text,destination_key text,status text,failure_reason text);
        create table scheduling_route_approved_points(entity_key text,approval_source text,latitude float,longitude float);`);
      await client.query(base.match(/create or replace function public\.scheduling_normalize_location[\s\S]*?\$\$;/)[0]);
      await client.query(contract.slice(0,contract.indexOf('create or replace function public.scheduling_cached_travel_route')));
      await client.query(routes.match(/CREATE OR REPLACE FUNCTION public\.scheduling_cached_travel_route[\s\S]*?\$function\$;/)[0]);
      await client.query(contract.slice(contract.indexOf('create or replace function public.scheduling_cached_travel_distance_km'),
        contract.indexOf('revoke all on function public.scheduling_locations_same_place')));
      const strict=()=>client.query("select public.scheduling_manual_assignment_hard_violations('manual-a',1507) as codes");
      const matrix=async()=>{
        const results=[];
        await assert.rejects(strict(),/scheduling_transition_unverified/);
        for(const km of [10,20,20.1,30,30.1,45,45.1]){
          await client.query("insert into fixture_routes values('school-11','school-10',$1,30)",[km]);
          const checked=await preview(args);
          assert.equal(Boolean(checked.delegatedApprovalReason),km>20);
          const {rows:[{codes}]}=await strict();
          assert.equal(codes.includes('scheduling_transition_distance_exceeded'),km>30);
          assert.equal(codes.includes('scheduling_transition_distance_forbidden'),km>45);
          results.push([checked,codes]);
          await client.query("delete from fixture_routes where origin='school-11'");
        }
        return results;
      };
      const baseline=await matrix();
      async function measure(label){
        if(!process.env.MEASURE_OPERATIONS)return;
        const samples={preview:[],save:[],strict:[]};
        await client.query("insert into fixture_routes values('school-11','school-10',10,20)");
        for(let i=-5;i<60;i++){
          if(i===0)await client.query('select pg_stat_force_next_flush()');
          await client.query('begin');
          try{
            const start=performance.now();
            await strict();
            const ready=performance.now();
            const checked=await preview(args);
            const save=performance.now();
            await commit(args,checked);
            const done=performance.now();
            if(i===0){
              const stats=await client.query(`select f.funcname,f.calls,f.total_time
                from pg_stat_xact_user_functions f
                where f.calls>0 and (f.funcname='scheduling_cached_travel_route' or exists(
                  select from pg_trigger g where g.tgfoid=f.funcid and g.tgrelid='activities'::regclass))`);
              t.diagnostic(label+' '+JSON.stringify(stats.rows));
            }
            if(i>=0){
              samples.strict.push(ready-start);
              samples.preview.push(save-ready);
              samples.save.push(done-save);
            }
          }finally{await client.query('rollback');}
        }
        for(const [name,values] of Object.entries(samples)){
          values.sort((a,b)=>a-b);
          t.diagnostic([label,name,...[values.reduce((a,b)=>a+b)/60,(values[29]+values[30])/2,values[56],values[59]].map(n=>n.toFixed(3))].join(' '));
        }
        await client.query("delete from fixture_routes where origin='school-11'");
      }
      await measure('before');
      await client.query(await migration('20261222160000_shared_transition_facts'));
      assert.deepEqual(await matrix(),baseline);
      await measure('after');
      await client.query("insert into fixture_routes values('school-11','school-10',10,20); insert into scheduling_route_missing_queue values('school-11','school-10','pending','location_resolution_conflict')");
      await assert.rejects(strict(),/scheduling_transition_unverified/);
      assert.ok((await preview(args)).warnings.some(w=>w.code==='manual_transition_unknown'));
      await client.query("truncate scheduling_route_missing_queue; delete from fixture_routes where origin='school-11'");
      const plan=await preview(args);
      assert.deepEqual(plan.blockers,[]);
      assert.equal(plan.delegatedApprovalReason,null);
      assert.equal(plan.warnings.filter(w=>w.code==='manual_transition_unknown' && w.gapMinutes===45).length,4);
      await assert.rejects(commit(args,plan,{p_acknowledge_warnings:false}),/acknowledgement_required/);
      await assert.rejects(commit(args,plan,{p_reason:null}),/reason_required/);
      await client.query("insert into fixture_routes values('school-11','school-10',8,50)");
      assert.ok((await preview(args)).blockers.includes('scheduling_transition_insufficient'));
      await assert.rejects(commit(args,plan),/scheduling_transition_insufficient/);
      await client.query("update fixture_routes set minutes=10 where km=8");
      await assert.rejects(commit(args,plan),/scheduling_manual_preview_changed/);
      await client.query("delete from fixture_routes where km=8");
      await client.query("create or replace function public.scheduling_agent_team_draft_policy_applies(text,bigint) returns boolean language sql stable as $$select true$$");
      assert.ok((await preview(args)).delegatedApprovalReason);
      await assert.rejects(commit(args,plan),/manager_approval_required/);
      await client.query("create or replace function public.scheduling_agent_team_draft_policy_applies(text,bigint) returns boolean language sql stable as $$select false$$");
      if (process.env.REVIEW_CHROMIUM) {
        const {chromium}=await import('playwright');
        const {build}=await import('esbuild');
        const bundle=await build({entryPoints:['frontend/src/screens/course-scheduling-manual-operations.js'],
          format:'iife',globalName:'Manual',bundle:true,write:false});
        const browser=await chromium.launch({executablePath:process.env.REVIEW_CHROMIUM});
        try {
          for (const width of [390,1366]) {
            await client.query('begin');
            const page=await browser.newPage({viewport:{width,height:800}});
            try {
              page.setDefaultTimeout(4000);
              const activity=(await client.query("select to_jsonb(a) a from activities a where row_id='manual-a'")).rows[0].a;
              await client.query('grant usage on schema public to authenticated; grant select on activities to authenticated; set local role authenticated');
              const calls=[];
              await page.exposeFunction('send',async(name,body)=>{
                calls.push(name);
                assert.equal(body.p_action,'confirm');
                assert.equal(body.p_emp_id,1507);
                assert.equal(body.p_expected_updated_at,activity.updated_at);
                if(name==='get_scheduling_manual_assignment_preview') return {data:await preview(args)};
                assert.equal(name,'commit_scheduling_manual_assignment');
                assert.equal(body.p_acknowledge_warnings,true);
                assert.equal(body.p_reason,'בדיקת מעבר');
                assert.equal(body.p_preview_hash,plan.previewHash);
                return {data:await rpc(name,{...args,p_preview_hash:body.p_preview_hash,
                  p_acknowledge_warnings:body.p_acknowledge_warnings,p_reason:body.p_reason},true)};
              });
              await page.setContent('<main dir="rtl"></main>');
              await page.addScriptTag({content:bundle.outputFiles[0].text});
              await page.evaluate(row=>{
                const state={},root=document.querySelector('main');
                const controller=Manual.createManualOperationsController({state,rpc:window.send,
                  onChange(){root.innerHTML=Manual.manualOperationsDialogHtml(state);Manual.bindManualOperationsEditor(root,state,controller);},
                  onSaved(saved){window.saved=saved;}});
                controller.open(row,[{emp_id:'1507',full_name:'מדריך א'}]);
              },activity);
              await page.selectOption('[data-manual-operation-field=empId]','1507');
              await page.selectOption('[data-manual-operation-field=action]','confirm');
              await page.click('[data-manual-operation-save]');
              await page.waitForSelector('[role=alertdialog]');
              assert.equal(await page.locator('[data-manual-operation-preview] summary').count(),1);
              assert.ok(await page.isDisabled('[data-manual-operation-save]'));
              await page.fill('textarea','בדיקת מעבר');
              await page.click('[data-manual-operation-save]');
              await page.waitForFunction(()=>window.saved?.instructor_assignment_locked===true);
              assert.equal(await page.evaluate(()=>window.saved.instructor_assignment_status),'שובץ');
              assert.equal(calls.length,2);
              assert.equal((await client.query("select emp_id from activities where row_id='manual-a'")).rows[0].emp_id,'1507');
            } finally {await client.query('rollback');await page.close();}
          }
        } finally {await browser.close();}
      }
      await commit(args,plan);
      const {rows:[saved]}=await client.query("select * from activities where row_id='manual-a'");
      assert.equal(saved.emp_id,'1507');
      assert.equal(saved.instructor_assignment_status,'שובץ');
      assert.equal(saved.instructor_assignment_locked,true);
      const {rows:[receipt]}=await client.query('select warnings from scheduling_manual_private.decisions');
      assert.deepEqual(receipt.warnings,plan.warnings);
    });

    await t.test('a delegated manager exception stays pending until Idan approves through the existing queue', async () => {
      const idan = '00000000-0000-4000-8000-000000000008';
      const anotherAdmin = '00000000-0000-4000-8000-000000000009';
      const auth = actorId => client.query("select set_config('request.jwt.claim.sub',$1,false)", [actorId]);
      await reset();
      await client.query(`update public.users set user_id='1500';
        insert into public.users(auth_user_id,is_active,role,emp_id,full_name,user_id) values
          ('${idan}',true,'admin',null,'עידן','8000'),('${anotherAdmin}',true,'admin',null,'אדמין נוסף','9000'),
          ('00000000-0000-4000-8000-000000000010',true,'activities_manager','5000','מדריך מנהל','5000');
        insert into public.contacts_instructors values(5000,'מדריך מנהל','home-c','yes');
        insert into public.fixture_routes values('home-c','school-10',10,20);
        insert into public.instructor_scheduling_profiles values(5000,'male',array['he'],'all','{}','{}',true);
        insert into public.instructor_availability_rules select 5000,day,true,time '08:00',time '20:00' from generate_series(0,6) day;
      `);
      const args = await params({p_emp_id:5000});
      const plan = await preview(args);
      assert.equal(plan.reasonRequired,true);
      assert.ok(plan.delegatedApprovalReason);
      assert.deepEqual(plan.blockers,[]);
      await assert.rejects(commit(args,plan),/scheduling_manager_approval_required/);
      const queue = () => rpc('submit_delegated_scheduling_exception',{
        ...args,p_preview_hash:plan.previewHash,p_acknowledge_warnings:true,p_reason:'שיבוץ במסגרת התוכנית'
      },true);
      const queued = await queue();
      const duplicate = await queue();
      assert.equal(duplicate.request_id,queued.request_id);
      assert.equal(queued.status,'pending');
      const assignment = async () => (await client.query("select emp_id from public.activities where row_id='manual-a'")).rows[0].emp_id;
      assert.equal(await assignment(),null);
      const review = () => rpc('review_course_assignment_manager_approval',{p_request_id:queued.request_id,p_status:'approved'},true);
      await assert.rejects(review(),/scheduling_permission_denied/);
      await auth(anotherAdmin);
      await assert.rejects(review(),/designated_activity_reviewer_required/);
      assert.equal(await assignment(),null);
      await auth(idan);
      assert.equal((await review()).status,'approved');
      assert.equal(await assignment(),'5000');
    });

    await t.test('a verified 25 km transition requires approval without being treated as a time conflict', async () => {
      await reset();
      await client.query(`
        update public.users set user_id='1500';
        insert into public.fixture_routes values('home-a','school-10',10,20),('school-10','school-11',25,35);
        insert into public.activities(row_id,activity_season,status,activity_type,emp_id,school_id,date_1,start_time,end_time)
        values('next-school','school_2027','פתוח','קורס',1507,11,'2027-05-05','11:30','12:30');
      `);
      const args = await params();
      const result = await preview(args);
      assert.ok(result.delegatedApprovalReason);
      assert.deepEqual(result.blockers,[]);
      await assert.rejects(commit(args,result),/scheduling_manager_approval_required/);
    });

  } finally { await client.end(); }
});

test('reviewed schedule reports the five existing overlaps and accepts operational cancellations', { skip: !connectionString }, async () => {
  assertDisposable(connectionString);
  const client = new Client({connectionString});
  await client.connect();
  try {
    await installManualScheduling(client);
    await client.query("insert into contacts_instructors values(1507,'Test instructor',null,'yes')");
    await client.query('begin');
    try {
      await client.query(`
        create schema if not exists activity_workflow;
        alter table activities add column activity_name text;
        alter table activities add column billing_cancelled_meetings jsonb default '{}';
        insert into activities(row_id,activity_season,status,emp_id,start_time,end_time,date_7,
          date_10,date_11,date_12,date_13,date_14)
        values('edited','school_2027','פתוח',1507,'10:10','11:50','2026-12-02',
          '2026-12-30','2027-01-06','2027-01-13','2027-01-20','2027-01-27');
        insert into activities(row_id,activity_name,school,activity_season,status,emp_id,start_time,end_time,
          date_1,date_2,date_3,date_4,date_5)
        values('other','Other course','Other school','school_2027','פתוח',1507,'10:05','11:45',
          '2026-12-30','2027-01-06','2027-01-13','2027-01-20','2027-01-27');
      `);
      const delegated = await readFile(new URL('../supabase/migrations/20261218121000_delegated_activity_operations.sql', import.meta.url), 'utf8');
      await client.query(delegated.match(/create function scheduling_manual_private\.delegated_blockers[\s\S]*?\$\$;/)[0]);
      await client.query(await readFile(new URL('../supabase/migrations/20261220190000_review_schedule_conflict_details.sql', import.meta.url), 'utf8'));
      const check = () => client.query(`select activity_workflow.validate_reviewed_schedule(a,$1)
        from activities a where row_id='edited'`, [{date_15:'2027-02-03',end_date:'2027-02-03',
        sessions:'15',billing_cancelled_meetings:{7:'2026-12-02'}}]);
      await client.query('savepoint before_review');
      await assert.rejects(check(), error => {
        assert.equal(error.message,'scheduling_conflict_detected');
        const conflicts = JSON.parse(error.detail).scheduleBlockers;
        assert.deepEqual(conflicts.map(w => w.date),
          ['2026-12-30','2027-01-06','2027-01-13','2027-01-20','2027-01-27']);
        assert.ok(conflicts.every(w => w.otherActivity === 'other' && w.activityName === 'Other course'
          && w.school === 'Other school' && w.startTime === '10:05:00' && w.endTime === '11:45:00'));
        return true;
      });
      await client.query('rollback to before_review');
      await client.query(`insert into course_meeting_cancellations
        select 'other',unnest(array[date '2026-12-30',date '2027-01-06',date '2027-01-13',date '2027-01-20']);
        insert into course_meeting_cancellations values('edited','2027-01-27')`);
      await check();
    } finally {
      await client.query('rollback');
    }
  } finally {
    await client.end();
  }
});

async function installReviewDelta(client, freezeReviewTime = false, legacy = false) {
  await installManualScheduling(client);
  const migration = name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');
  const workflow = await migration('20261215131500_activity_role_requests');
  const delegated = await migration('20261218121000_delegated_activity_operations');
  const install = async (src, start, end='end $$;') => {
    const pos = src.indexOf(start);
    const last = src.indexOf(end, pos);
    assert.ok(pos >= 0 && last > pos, start);
    await client.query(src.slice(pos, last + end.length));
  };
  await client.query(`
    create schema activity_workflow;
    grant usage on schema public to authenticated,anon;
    alter table users add user_id text;
    insert into users(auth_user_id,is_active,role,user_id) values('${actor}',true,'admin','8000');
    select set_config('request.jwt.claim.sub','${actor}',false);
    create or replace function public.app_current_user_id() returns text language sql stable as $$
      select user_id from public.users where auth_user_id=auth.uid() and is_active $$;
    create or replace function public.app_current_role() returns text language sql stable as $$
      select role from public.users where auth_user_id=auth.uid() and is_active $$;
    create function public.activity_allowed(text) returns boolean language sql stable as $$select public.app_has_permission($1)$$;
    create table schools(id bigint,authority_id bigint);
    create table activity_workflow.archives(activity_id bigint,restored_at timestamptz,event_type text);
    create table activity_meetings(source_row_id text, meeting_no text, notes text,unique(source_row_id,meeting_no));
    alter table activities add id bigserial, add activity_name text, add billing_cancelled_meetings jsonb default '{}';
    alter table edit_requests add request_id text primary key, add requested_by_user_id text, add requested_values text,
      add original_values text, add group_ref jsonb, add proposal_conversion_item uuid, add reviewed_at text,
      add reviewed_by text, add reviewer_user_id text, add review_note text, add conflict_values jsonb;
    insert into contacts_instructors values(1507,'Test instructor',null,'yes'),(1508,'Second',null,'yes');
    insert into activities(row_id,activity_season,status,activity_type,emp_id,start_time,end_time,school_id,sessions,
      end_date,date_1,date_2,date_3,date_4,date_5,date_6,date_7,date_8,date_9,date_10,date_11,date_12,date_13,date_14)
    values('edited','school_2027','פתוח','course',1507,'10:10','11:50',10,'14','2027-01-27',
      '2026-10-21','2026-10-28','2026-11-04','2026-11-11','2026-11-18','2026-11-25','2026-12-02',
      '2026-12-16','2026-12-23','2026-12-30','2027-01-06','2027-01-13','2027-01-20','2027-01-27');
    insert into activities(row_id,activity_name,school,school_id,activity_season,status,emp_id,start_time,end_time,
      date_1,date_2,date_3,date_4,date_5)
    values('other','Other course','Other school',20,'school_2027','פתוח',1507,'10:05','11:45',
      '2026-12-30','2027-01-06','2027-01-13','2027-01-20','2027-01-27');
    insert into edit_requests(request_id,request_type,status,source_row_id,requested_by_user_id,requested_values,original_values)
    values('req','edit_activity','pending','edited','1500',
      '{"date_15":"2027-02-03","end_date":"2027-02-03","sessions":"15","meeting_note_6":"cancelled","billing_cancelled_meetings":{"7":"2026-12-02"}}',
      '{"date_15":null,"end_date":"2027-01-27","sessions":"14","meeting_note_6":null,"billing_cancelled_meetings":{}}');
  `);
  for (const name of ['submit_activity_request','archive_activity','review_activity_request']) {
    await install(workflow,'create function public.' + name);
  }
  // Apply only the field allowlist part of the finance migration in this scheduling fixture.
  const billing = await migration('20261217190000_activity_meeting_billing_cancellation');
  const replacement = billing.split('$replacement$')[1];
  await install(workflow.replace("'school_contact_id','contact_name'","'school_contact_id','client_contact_ref','contact_name'").replace("if field in ('school_ids','funding_sources') then",replacement),'create function activity_workflow.patch');
  if (legacy) return;
  await install(delegated,'create function activity_workflow.is_designated_reviewer','$$;');
  await install(delegated,'create function scheduling_manual_private.delegated_blockers','$$;');
  await install(delegated,'create function activity_workflow.delegated_patch');
  await install(delegated,'do $activity_workflow_definitions$','end $activity_workflow_definitions$;');
  await install(await migration('20261218125946_separate_activity_closure_and_deletion'),'do $delegation$','end $delegation$;');
  await client.query(await migration('20261220190000_review_schedule_conflict_details'));
  await client.query(await migration('20261220210000_review_schedule_delta'));
  const availability = await migration('20261220220000_review_availability_delta');
  // Freeze only the clock in the historical replay. The #3026 cases install the exact migration.
  await client.query(freezeReviewTime
    ? availability.replace('statement_timestamp()', "timestamptz '2026-12-20 12:00:00+02'")
    : availability);
  await client.query(`
    create table public.activity_funding_sources(activity_id bigint,funding_source_id uuid,amount numeric,
      primary key(activity_id,funding_source_id));
    grant select on edit_requests,activities,activity_meetings,activity_funding_sources to authenticated;
  `);
  await client.query(await migration('20261220230000_activity_edit_three_way'));
}

test('review delta on isolated PostgreSQL', {skip: !connectionString}, async t => {
  assertDisposable(connectionString);
  const client = new Client({connectionString});
  await client.connect();
  const sql = (s,args) => client.query(s,args);
  const patch = {date_15:'2027-02-03',sessions:'15',end_date:'2027-02-03'};
  const check = (changes,ack) => sql("select activity_workflow.validate_reviewed_schedule(a,$1,$2) from activities a where row_id='edited'",
    [changes,JSON.stringify(ack)]);
  const review = ack => ack
    ? sql("select review_activity_request('req','approved',null,null,$1) result",[JSON.stringify(ack)])
    : sql("select review_activity_request('req','approved') result");
  async function failure(call,message) {
    try { await call(); } catch (err) {
      assert.equal(err.message,message);
      return JSON.parse(err.detail);
    }
    assert.fail('expected failure: '+message);
  }
  const conflict = 'scheduling_conflict_detected';
  const warning = 'existing_schedule_conflicts';
  try {
    await installReviewDelta(client);
    const {scheduleWarnings: five} = await failure(review,warning);
    await t.test('five existing overlaps require exact confirmation, without partial writes', async () => {
      assert.deepEqual(five.map(x=>x.date),['2026-12-30','2027-01-06','2027-01-13','2027-01-20','2027-01-27']);
      assert.ok(five.every(x=>x.change==='unchanged' && x.otherActivity==='other' && x.editedStart==='10:10:00'));
      await failure(()=>review(five.slice(1)),warning);
      assert.deepEqual((await sql(`select r.status,date_15,sessions,billing_cancelled_meetings,
        (select count(*)::int from activity_meetings) notes from activities a join edit_requests r on r.source_row_id=a.row_id`)).rows,
        [{status:'pending',date_15:null,sessions:'14',billing_cancelled_meetings:{},notes:0}]);
    });
    await t.test('new, replaced, duplicated, longer and moved overlaps cannot be acknowledged',async () => {
      for (const changes of [{start_time:'10:05'},{start_time:'10:15',end_time:'11:55',school_id:30},
        {date_15:'2027-01-27'}, {activity_type:'workshop'}]) {
        assert.ok((await failure(()=>check(changes,five),conflict)).scheduleBlockers.length);
      }
      const shorter = {start_time:'10:20'};
      const reduced = (await failure(()=>check(shorter,five),warning)).scheduleWarnings;
      assert.ok(reduced.every(w=>w.change==='reduced'));
      await check(shorter,reduced);
      await sql("update activities set date_6='2027-02-03' where row_id='other'");
      for (const changes of [patch,{...patch,date_10:null}]) {
        const report = await failure(()=>check(changes,five),conflict);
        assert.deepEqual(report.scheduleBlockers.map(w=>[w.date,w.change]),[['2027-02-03','new']]);
      }
      await sql("update activities set date_6=null where row_id='other'");
    });
    await t.test('calendar, availability, tour, travel and second instructor remain blocking',async () => {
      await sql("insert into school_calendar(is_active,blocks_scheduling,start_date,calendar_sector) values(true,true,'2027-02-03','general')");
      await failure(()=>check(patch,five),'scheduling_school_calendar_blocked');
      await sql("delete from school_calendar; insert into instructor_availability_exceptions values(1507,'2027-02-03',false,null,null)");
      await failure(()=>check(patch,five),'scheduling_instructor_unavailable');
      await sql("delete from instructor_availability_exceptions");
      await failure(()=>check({activity_type:'סיור'},five),'scheduling_full_day_tour_conflict');
      await sql(`insert into activities(row_id,activity_season,school_id,status,emp_id,date_1,start_time,end_time)
        values('next','school_2027',30,'פתוח',1507,'2027-02-03','12:00','13:00');
        insert into fixture_routes values('school-10','school-30',15,25)`);
      await failure(()=>check(patch,five),'scheduling_transition_insufficient');
      await sql("update activities set emp_id_2='1508' where row_id='edited'; update activities set emp_id=1508,start_time='11:00' where row_id='next'");
      const report = await failure(()=>check(patch,five),conflict);
      assert.equal(report.scheduleBlockers[0].empId,1508);
      await sql("delete from activities where row_id='next'; update activities set emp_id_2=null where row_id='edited'");
    });
    await t.test('another transaction changing the neighbour invalidates the warning before confirmation',async () => {
      const other = new Client({connectionString});
      await other.connect();
      try { await other.query("update activities set date_6='2027-02-03' where row_id='other'"); }
      finally { await other.end(); }
      await failure(()=>review(five),conflict);
      await sql("update activities set date_6=null,start_time='10:00' where row_id='other'");
      await failure(()=>review(five),warning);
      await sql("update activities set start_time='10:05' where row_id='other'");
    });
    await t.test('permissions, rollback after late failure, confirmed approval and no duplicate writes',async () => {
      await sql("set role anon");
      await assert.rejects(review(five),/permission denied/);
      await sql("reset role; update users set user_id='other'");
      await assert.rejects(review(five),/designated_activity_reviewer_required/);
      await sql("update users set user_id='8000'; alter table edit_requests add constraint late_failure check(status='pending')");
      await assert.rejects(review(five),/late_failure/);
      assert.equal((await sql("select date_15 from activities where row_id='edited'")).rows[0].date_15,null);
      assert.equal((await sql("select * from activity_meetings")).rowCount,0);
      await sql("alter table edit_requests drop constraint late_failure; set role authenticated");
      assert.equal((await review(five)).rows[0].result.status,'approved');
      await assert.rejects(review(five),/edit_request_already_reviewed/);
      await sql('reset role');
      assert.deepEqual((await sql(`select date_15::text,sessions,billing_cancelled_meetings,meeting_no
        from activities join activity_meetings on source_row_id=row_id where row_id='edited'`)).rows,
        [{date_15:'2027-02-03',sessions:'15',billing_cancelled_meetings:{7:'2026-12-02'},meeting_no:'7'}]);
    });
    await t.test('the same overlap policy applies across activity types, even without a change to session count',async () => {
      for (const type of ['סדנה','הרצאה','אירוע','קורס']) {
        await sql("update activities set activity_type=$1 where row_id='edited'",[type]);
        const changes = {date_15:'2027-02-10'};
        const {scheduleWarnings} = await failure(()=>check(changes),warning);
        assert.equal(scheduleWarnings.length,5);
        await check(changes,scheduleWarnings);
      }
      await sql("update activities set activity_type='course' where row_id='edited'");
    });
    await t.test('operational cancellations remove conflicts and allow a clean edit',async () => {
      await sql(`insert into course_meeting_cancellations select 'other',unnest(array[date '2026-12-30',
        date '2027-01-06',date '2027-01-13',date '2027-01-20']); insert into course_meeting_cancellations values('edited','2027-01-27')`);
      await check({date_16:'2027-02-10'});
    });
  } finally { await client.end(); }
});

test('availability delta on isolated PostgreSQL', {skip: !connectionString}, async t => {
  assertDisposable(connectionString);
  const client = new Client({connectionString});
  await client.connect();
  const sql = (s,args) => client.query(s,args);
  const patch = {date_8:'2027-01-11',date_9:'2027-01-18',date_10:'2027-02-01',date_11:'2027-02-08',
    date_12:'2027-02-15',end_date:'2027-02-15'};
  const check = (change,ack) => sql("select activity_workflow.validate_reviewed_schedule(a,$1,$2) from activities a where row_id='edited'",
    [change,JSON.stringify(ack)]);
  const approve = ack => sql("select review_activity_request('req','approved',null,null,$1) result",[JSON.stringify(ack)]);
  async function report(call,code='scheduling_instructor_unavailable') {
    try { await call(); } catch (err) {
      assert.equal(err.message,code);
      return JSON.parse(err.detail);
    }
    assert.fail('expected '+code);
  }
  try {
    await installReviewDelta(client,true);
    await sql(`
      update activities set emp_id=1508 where row_id='other';
      update activities set start_time='08:00',end_time='10:00',sessions='12',end_date='2027-02-08',
        date_1='2026-11-02',date_2='2026-11-09',date_3='2026-11-16',date_4='2026-11-23',
        date_5='2026-11-30',date_6='2026-12-07',date_7='2026-12-14',date_8='2026-12-21',
        date_9='2027-01-11',date_10='2027-01-18',date_11='2027-02-01',date_12='2027-02-08',
        date_13=null,date_14=null where row_id='edited';
      insert into instructor_availability_rules values(1507,1,true,'08:15','16:00');
      insert into activities(row_id,activity_season,school_id,status,emp_id,start_time,end_time,date_1)
        values('next','school_2027',10,'פתוח',1507,'10:00','11:30','2027-02-15');
    `);
    await sql(`update edit_requests set requested_values=$1,original_values='{"date_8":"2026-12-21",
      "date_9":"2027-01-11","date_10":"2027-01-18","date_11":"2027-02-01","date_12":"2027-02-08","end_date":"2027-02-08"}'`,[JSON.stringify(patch)]);
    await t.test('seven finished, four renumbered and one new Monday despite equal totals',async () => {
      const r = await report(()=>approve());
      assert.deepEqual(r.historicalDates,['2026-11-02','2026-11-09','2026-11-16','2026-11-23','2026-11-30','2026-12-07','2026-12-14']);
      assert.deepEqual(r.scheduleWarnings.map(w=>w.date),['2027-01-11','2027-01-18','2027-02-01','2027-02-08']);
      assert.ok(r.scheduleWarnings.every(w=>w.change==='unchanged'));
      assert.deepEqual(r.scheduleBlockers.map(w=>[w.date,w.change,w.availableStart,w.availableEnd,w.earlyMinutes,w.lateMinutes]),
        [['2027-02-15','new','08:15:00','16:00:00',15,0]]);
      await report(()=>approve([...r.scheduleWarnings,...r.scheduleBlockers]));
      assert.equal((await sql("select status from edit_requests where request_id='req'")).rows[0].status,'pending');
      assert.equal((await sql("select date_8::text from activities where row_id='edited'")).rows[0].date_8,'2026-12-21');
    });
    await t.test('past edits and material changes do not inherit the history exemption',async () => {
      const r = await report(()=>check({start_time:'08:05'}));
      assert.equal(r.scheduleBlockers.filter(w=>w.change==='retrospective').length,7);
      assert.ok(r.scheduleWarnings.every(w=>w.change==='reduced' && w.earlyMinutes===10));
      const full = await report(()=>check({school_id:25}));
      assert.equal(full.scheduleBlockers.length,12);
      assert.deepEqual(full.historicalDates,[]);
      await check({start_time:'08:15'});
    });
    await t.test('removing a date is safe, but worsened, duplicated, explicit and shifted conflicts block',async () => {
      const removed = {date_8:null};
      const r = await report(()=>check(removed),'existing_schedule_conflicts');
      await check(removed,r.scheduleWarnings);
      const worse = await report(()=>check({start_time:'07:55'},r.scheduleWarnings));
      assert.equal(worse.scheduleBlockers.filter(w=>w.change==='worsened' && w.earlyMinutes===20).length,5);
      const duplicate = await report(()=>check({date_8:'2027-01-11'}));
      assert.equal(duplicate.scheduleBlockers[0].change,'unverified');
      await sql("insert into instructor_availability_exceptions values(1507,'2027-01-11',false,null,null)");
      const explicit = await report(()=>check(removed,r.scheduleWarnings));
      assert.equal(explicit.scheduleBlockers[0].change,'restricted');
      assert.equal(explicit.scheduleBlockers[0].exception,true);
      await sql("delete from instructor_availability_exceptions");
      const overlap = await report(()=>check({...patch,start_time:'08:15',end_time:'10:15'}),'scheduling_conflict_detected');
      assert.equal(overlap.scheduleBlockers[0].otherActivity,'next');
    });
    await t.test('the end time in Jerusalem determines when an unchanged meeting becomes historical',async () => {
      const meetings = [{date:'2026-12-21',start_time:'08:00',end_time:'10:00'}];
      const w = {code:'scheduling_instructor_unavailable',empId:1507,date:'2026-12-21',startTime:'08:00',endTime:'10:00'};
      const rows = (await sql(`select activity_workflow.availability_change(1507,$1,$1,$2,$3,false,local_time)->>'change' change
        from (values(timestamp '2026-12-21 09:59:59'),(timestamp '2026-12-21 10:00')) v(local_time) order by local_time`,
        [JSON.stringify(meetings),JSON.stringify([w]),w])).rows;
      assert.deepEqual(rows.map(r=>r.change),['unchanged','historical']);
    });
    await t.test('a valid exception clears only the new blocker and a rule change forces fresh confirmation',async () => {
      await sql("insert into instructor_availability_exceptions values(1507,'2027-02-15',true,'08:00','16:00')");
      const r = await report(()=>approve(),'existing_schedule_conflicts');
      assert.equal(r.scheduleWarnings.length,4);
      await sql("update instructor_availability_rules set start_time='08:20'");
      const fresh = await report(()=>approve(r.scheduleWarnings),'existing_schedule_conflicts');
      assert.ok(fresh.scheduleWarnings.every(w=>w.earlyMinutes===20));
      assert.equal((await approve(fresh.scheduleWarnings)).rows[0].result.status,'approved');
      assert.equal((await sql("select date_12::text from activities where row_id='edited'")).rows[0].date_12,'2027-02-15');
    });
    await t.test('private audit captures actual changes, not no-op saves',async () => {
      await sql("update instructor_availability_rules set start_time=start_time");
      const rows = (await sql(`select actor,previous_value->>'start_time' previous,next_value->>'start_time' current
        from activity_workflow.availability_history where operation='UPDATE'`)).rows;
      assert.deepEqual(rows,[{actor,previous:'08:15:00',current:'08:20:00'}]);
      await sql('set role authenticated');
      await assert.rejects(sql('select * from activity_workflow.availability_history'),/permission denied/);
    });
  } finally { await client.end(); }
});

test('three-way activity edit review', {skip: !connectionString}, async t => {
  assertDisposable(connectionString);
  const client = new Client({connectionString});
  await client.connect();
  const sql = (s,args) => client.query(s,args);
  const preview = async id => (await sql('select comparison from activity_edit_comparisons(array[$1])',[id])).rows[0]?.comparison;
  const review = async (id,decision='approved') => (await sql('select review_activity_request($1,$2) result',[id,decision])).rows[0].result.status;
  const request = (id,original,requested) => sql(`insert into edit_requests(request_id,request_type,status,source_row_id,
    requested_by_user_id,original_values,requested_values) values($1,'edit_activity','pending','edited','1500',$2,$3)`,
    [id,JSON.stringify(original),JSON.stringify(requested)]);
  try {
    await installReviewDelta(client);
    await sql(`update activities set emp_id=1508 where row_id='other';
      update activities set date_4='2026-12-21' where row_id='edited';
      create table writes(kind text);
      create function capture_write() returns trigger language plpgsql as $$
        begin insert into public.writes values(tg_table_name); return new; end $$;
      create trigger count_activity after update on activities for each row execute function capture_write();
      create trigger count_note after insert or update on activity_meetings for each row execute function capture_write();
      create trigger count_funding after insert or update or delete on activity_funding_sources for each row execute function capture_write();
      alter table edit_requests enable row level security;
      create policy visible on edit_requests for select to authenticated using(request_id<>'hidden')`);
    const before = {date_4:'2026-12-21'}, after = {date_4:'2026-12-28'};
    await t.test('two matching requests: first updates, second closes with no activity write',async () => {
      for (const id of ['first','duplicate','legacy','hidden']) await request(id,before,after);
      assert.deepEqual((await preview('first')).remaining,after);
      assert.equal(await review('first'),'approved');
      await sql('set role authenticated');
      assert.equal(await preview('hidden'),undefined);
      assert.deepEqual((await preview('duplicate')).applied,['date_4']);
      assert.equal(await review('duplicate'),'already_applied');
      await sql('reset role');
      assert.deepEqual((await sql('select * from writes')).rows,[{kind:'activities'}]);
      await assert.rejects(review('duplicate'),/already_reviewed/);
    });
    await t.test('legacy conflict can close, keeping its review history and permission checks',async () => {
      await sql(`update edit_requests set status='conflict',reviewer_user_id='old',reviewed_at='previous',
        conflict_values='{"date_4":"2026-12-28"}' where request_id='legacy';
        update users set user_id='other'`);
      await assert.rejects(review('legacy','already_applied'),/designated_activity_reviewer_required/);
      await sql("update users set user_id='8000'");
      assert.equal(await review('legacy','already_applied'),'already_applied');
      const history=(await sql("select * from activity_workflow.edit_review_history where request_id='legacy'")).rows[0];
      assert.equal(history.previous_review.reviewer_user_id,'old');
      assert.deepEqual(history.previous_review.conflict_values,after);
      assert.deepEqual(history.written_fields,[]);
      assert.deepEqual(history.already_applied,['date_4']);
      assert.equal((await sql('select * from writes')).rowCount,1);
    });
    await t.test('concurrent third value prevents the entire edit, recheck applies only the remainder',async () => {
      await request('mixed',{...before,notes:null,meeting_note_3:null},{...after,notes:'new',meeting_note_3:'same'});
      await sql("insert into activity_meetings values('edited','4','same'); update activities set notes='third' where row_id='edited'; truncate writes");
      assert.equal(await review('mixed'),'conflict');
      assert.deepEqual((await sql("select conflict_values from edit_requests where request_id='mixed'")).rows[0].conflict_values,{notes:'third'});
      assert.equal((await sql('select * from writes')).rowCount,0);
      await sql("update activities set notes=null where row_id='edited'; truncate writes");
      const diff=await preview('mixed');
      assert.deepEqual(diff.remaining,{notes:'new'});
      assert.deepEqual(diff.applied.sort(),['date_4','meeting_note_3']);
      assert.equal(await review('mixed'),'approved');
      assert.deepEqual((await sql('select * from writes')).rows,[{kind:'activities'}]);
      assert.deepEqual((await sql("select written_fields from activity_workflow.edit_review_history where request_id='mixed' and decision='approved'")).rows[0].written_fields,['notes']);
    });
    await t.test('close-only intent cannot write when the value changes after preview',async () => {
      await request('stale',before,after);
      assert.deepEqual((await preview('stale')).applied,['date_4']);
      await sql("update activities set date_4='2026-12-21' where row_id='edited'; truncate writes");
      await assert.rejects(review('stale','already_applied'),/activity_edit_preview_changed/);
      assert.equal((await sql('select * from writes')).rowCount,0);
      assert.equal((await sql("select status from edit_requests where request_id='stale'")).rows[0].status,'pending');
    });
    await t.test('partial edit still blocks new availability violations and does not write notes',async () => {
      await request('blocked',{...after,date_15:null,meeting_note_5:null},{...before,date_15:'2027-02-03',meeting_note_5:'new'});
      await sql("insert into instructor_availability_exceptions values(1507,'2027-02-03',false,null,null)");
      await assert.rejects(review('blocked'),/scheduling_instructor_unavailable/);
      assert.equal((await sql('select * from writes')).rowCount,0);
      assert.equal((await sql("select status from edit_requests where request_id='blocked'")).rows[0].status,'pending');
    });
    await t.test('unchanged funding, JSON and empty notes do not trigger linked writes',async () => {
      const fund={funding_source_id:actor,amount:750};
      await sql(`insert into activity_funding_sources select id,'${actor}',750.00 from activities where row_id='edited'; truncate writes`);
      await request('links',{funding_sources:[],meeting_note_6:'old',billing_cancelled_meetings:{7:'2026-12-02'}},
        {funding_sources:[fund],meeting_note_6:'',billing_cancelled_meetings:{}});
      assert.equal(await review('links'),'already_applied');
      assert.equal((await sql('select * from writes')).rowCount,0);
    });
    await t.test('closed activities allow duplicate closure only, never an edit',async () => {
      await request('closed',{status:'פתוח'},{status:'סגור'});
      await request('closed-edit',before,after);
      await sql("update activities set status='סגור' where row_id='edited'; truncate writes");
      assert.equal(await review('closed','already_applied'),'already_applied');
      await assert.rejects(review('closed-edit'),/activity_unavailable/);
      await assert.rejects(review('closed-edit','already_applied'),/activity_edit_preview_changed/);
      assert.equal((await sql('select * from writes')).rowCount,0);
    });
  } finally { await client.end(); }
});

test('meeting 12 correction from normalized editor through preview and approval', {skip: !connectionString}, async () => {
  assertDisposable(connectionString);
  const client = new Client({connectionString});
  await client.connect();
  const sql = (s,args) => client.query(s,args);
  try {
    await installNumberedReview(client);
    await sql(`update activities set emp_id=1508 where row_id='other';
      update activities set date_12='2027-02-08',date_13=null,date_14=null,end_date='2027-02-08',
        sessions=12, start_time='08:00',end_time='10:00' where row_id='edited';
      update edit_requests set original_values='{"date_12":"2027-02-08","end_date":"2027-02-08"}',
        requested_values='{"date_12":"2027-02-15","end_date":"2027-02-15"}' where request_id='req'`);
    const current = async () => (await sql("select to_jsonb(a) a from activities a where row_id='edited'")).rows[0].a;
    const before = await current();
    const {JSDOM} = await import('jsdom');
    const {correctionEditor,readCorrection} = await import('../frontend/src/screens/review-correction.js');
    const activity = Object.fromEntries(Object.entries(before).map(([k,v])=>[k,v??'']));
    const editor = new JSDOM(correctionEditor({activity,fields:['date_12','end_date'].map(field_name=>({field_name,new_value:'2027-02-15'}))})).window.document.querySelector('details');
    const inputs = editor.querySelectorAll('[data-slot=date_12] input[type=time]');
    inputs[0].value='11:30';
    inputs[1].value='13:30';
    const correction = readCorrection(editor);
    const review = async preview => (await sql("select review_corrected_activity_request('req',$1,$2) r",[correction,preview])).rows[0].r.status;
    // A preview must work in a read-only transaction even when another
    // reviewer holds both the request row and planning mutex.
    const writer=new Client({connectionString});
    await writer.connect();
    try {
      await writer.query(`begin;
        select * from edit_requests where request_id='req' for update;
        select pg_advisory_xact_lock(hashtext('scheduling_planning_run'),hashtext('year|'));
        select * from activities where row_id='edited' for update`);
      await sql("begin read only; set local lock_timeout='200ms'");
      assert.equal(await review(true),'validated');
      await sql('rollback');
    } finally { await writer.query('rollback'); await writer.end(); }
    assert.deepEqual(await current(),before);
    await sql("insert into fixture_closed_months values(1507,'2027-02')");
    await assert.rejects(review(false),/attendance_month_locked/);
    await sql('delete from fixture_closed_months');
    await sql("update users set user_id='1234'");
    await assert.rejects(review(true),/designated_activity_reviewer_required/);
    await sql("update users set user_id='8000'");
    await sql("insert into instructor_availability_exceptions values(1507,'2026-10-21',false,null,null)");
    await sql("insert into activities(row_id,activity_season,status,emp_id,school_id,date_1,start_time,end_time) values('past','school_2027','פתוח',1507,90,'2026-10-21','10:01','11:00')");
    await sql("insert into fixture_routes values('school-10','school-90',12,30)");
    assert.equal(await review(true),'validated');
    await sql("update activities set date_1='2027-02-15',start_time='13:31',end_time='14:00' where row_id='past'");
    await assert.rejects(review(false),/scheduling_transition_insufficient/);
    await sql("update activities set start_time='12:00' where row_id='past'");
    await assert.rejects(review(false),/scheduling_conflict_detected/);
    await sql("delete from activities where row_id='past'");
    await sql("update activities set start_time='08:15' where row_id='edited'");
    await assert.rejects(review(false),/activity_edit_preview_changed/);
    await sql("update activities set start_time='08:00' where row_id='edited'");
    assert.equal(await review(false),'approved');
    const after = await current();
    for(let i=1;i<=35;i++) if(i!==12) assert.equal(after['date_'+i],before['date_'+i]);
    assert.equal(after.date_12,'2027-02-15');
    assert.deepEqual(after.meeting_time_overrides,{'2027-02-15':{start_time:'11:30',end_time:'13:30'}});
    for(const key of ['start_time','end_time','billing_cancelled_meetings','emp_id']) assert.deepEqual(after[key],before[key]);
  } finally { await client.end(); }
});

async function installNumberedReview(client, version='candidate') {
  await installReviewDelta(client,false,version==='17');
  const migration = name => readFile(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
  await client.query(`create schema if not exists private;
    drop function if exists private.av2_get_instructor_resolved_meetings(bigint,date,date);
    alter table activities add grade text, add class_group text, add gefen_number text, add proposal_item_id uuid, add proposal_agreement_id uuid;
    create view activities_directory_view as select a.*,null::text program_name,null::text authority_name,
      null::text school_link_status,null::int single_school_id,null::text single_semel_mosad,
      null::text single_school_name,null::jsonb linked_schools_json from activities a;
    create table fixture_closed_months(emp_id bigint,month_key text);
    create function public.av2_attendance_month_is_closed(bigint,date) returns boolean language sql stable as $$
      select exists(select from public.fixture_closed_months where emp_id=$1 and month_key=to_char($2,'YYYY-MM')) $$;
    create table attendance_records(id bigserial,course_dashboard_sources jsonb,activity_id bigint,activity_row_id text,emp_id bigint,report_date date,
      meeting_no integer,start_time time,end_time time,generation_kind text);
    create table proposals_agreements(id uuid,status text,gfen_signed_or_ordered boolean,archived_at timestamptz);
    create table proposal_agreement_items(id uuid,proposal_agreement_id uuid,meetings_count numeric,hours_count numeric,gefen_number text);
    create table finance_transaction_account_lines(id int,account_id int,activity_row_id text,billing_coverage text);
    create table finance_transaction_accounts(id int,document_status text);
    create table finance_transaction_account_meetings(account_line_id int,meeting_slot int);`);
  if (version==='17') return;
  const resolver = await migration('20261005180000_instructor_resolved_meetings_sot');
  await client.query(resolver.slice(resolver.indexOf('create or replace function private.'),resolver.indexOf('revoke all on function private.')));
  for (const name of ['20261221090000_review_meeting_corrections','20261221093000_review_schedule_snapshot',
    ...(version==='candidate'?['20261221101500_review_numbered_meetings']:[])]) await client.query((await migration(name))
      .replaceAll('statement_timestamp()', "timestamptz '2026-12-21 11:11:00+02'"));
}

test('review 301 and 304: slot clocks, purchase, reporting, billing and retry', {skip: !connectionString}, async t => {
  assertDisposable(connectionString);
  const client = new Client({connectionString});
  await client.connect();
  const sql = (s,args) => client.query(s,args);
  try {
    await installNumberedReview(client);
    await installDirectPolicy(client);
    // 288: five unchanged overlaps outside the replacement date are out of scope.
    await sql('begin');
    assert.equal((await sql("select review_activity_request('req','approved') r")).rows[0].r.status,'approved');
    await sql('rollback');
    const {JSDOM} = await import('jsdom');
    const {correctionEditor,readCorrection} = await import('../frontend/src/screens/review-correction.js');
    const review = async (correction,preview=true) =>
      (await sql("select review_corrected_activity_request('req',$1,$2) r",[correction,preview])).rows[0].r.status;
    const getEditor = async wanted => {
      const activity=(await sql("select to_jsonb(a) a from activities a where row_id='edited'")).rows[0].a;
      const original=Object.fromEntries(Object.keys(wanted).map(k=>[k,activity[k]??null]));
      await sql("update edit_requests set original_values=$1,requested_values=$2 where request_id='req'",[original,wanted]);
      return new JSDOM(correctionEditor({activity,fields:Object.entries(wanted).map(([field_name,new_value])=>({field_name,new_value}))})).window.document.querySelector('details');
    };
    await sql("update activities set emp_id=1508 where row_id='other'");
    await sql('begin');
    await sql(`update activities set sessions='10',start_time='10:20',end_time='11:45',
      start_date='2026-11-11',end_date='2027-03-31',date_1='2026-11-11',date_2='2026-12-16',
      date_3='2027-01-06',date_4='2027-01-13',date_5='2027-02-17',date_6='2027-02-24',
      date_7='2027-03-03',date_8='2027-03-10',date_9='2027-03-17',date_10='2027-03-31',
      date_11=null,date_12=null,date_13=null,date_14=null where row_id='edited'`);
    const space=await getEditor({date_3:'2026-12-27',date_4:'2027-01-03',date_5:'2027-01-10',
      date_6:'2027-01-17',date_7:'2027-01-24',date_8:'2027-01-31'});
    space.querySelector('[data-slot=date_6] [data-key=start_time]').value='10:30';
    await sql(`insert into instructor_availability_exceptions
      select 1507,day::date,false,null,null from generate_series(date '2027-01-17',date '2027-01-31',interval '7 days') day`);
    await sql('savepoint busy');
    await assert.rejects(review(readCorrection(space)),error=>{
      assert.deepEqual(JSON.parse(error.detail).scheduleBlockers.map(b=>b.date),['2027-01-17','2027-01-24','2027-01-31']);
      return error.message==='scheduling_instructor_unavailable';
    });
    await sql('rollback to busy');
    await sql('delete from instructor_availability_exceptions');
    const start=performance.now();
    assert.equal(await review(readCorrection(space)),'validated');
    assert.equal(await review(readCorrection(space),false),'approved');
    t.diagnostic('304 isolated preview + approval ms: '+Math.round(performance.now()-start));
    await sql('rollback');
    await sql(`update activities set sessions='12',start_time='13:30',end_time='15:00',
      start_date='2026-10-06',end_date='2026-12-22',date_1='2026-10-06',date_2='2026-10-13',
      date_3='2026-10-20',date_4='2026-11-03',date_5='2026-11-10',date_6='2026-11-17',
      date_7='2026-11-24',date_8='2026-12-01',date_9='2026-12-08',date_10='2026-12-15',
      date_11='2026-12-20',date_12='2026-12-22',date_13=null,date_14=null,
      billing_cancelled_meetings='{"9":"2026-12-08"}' where row_id='edited';
      insert into finance_transaction_accounts values(1,'mail_draft_ready');
      insert into finance_transaction_account_lines values(1,1,'edited','performance');
      insert into finance_transaction_account_meetings select 1,generate_series(1,7);`);
    const editor=await getEditor({date_12:'2026-12-20',date_13:'2026-12-22',date_14:'2026-12-22',
      sessions:'14',meeting_note_11:'התקיים מפגש כפול'});
    await assert.rejects(sql("select review_activity_request('req','approved',null,null,null)"),/double_meeting_hours_required/);
    const hours=(i,st,en)=>{
      const fields=editor.querySelectorAll('[data-slot=date_'+i+'] input[type=time]');
      fields[0].value=st; fields[1].value=en;
    };
    // Synthetic intervals for the disposable database only.
    hours(11,'13:30','15:00');
    hours(13,'13:30','15:00');
    hours(12,'14:30','16:00');
    await assert.rejects(review(readCorrection(editor)),/double_meeting_hours_required/);
    hours(12,'15:00','16:30');
    hours(14,'15:00','16:30');
    const correction=readCorrection(editor);
    await assert.rejects(review(correction),/meeting_purchase_unverified/);
    await sql(`insert into proposal_agreement_items values(gen_random_uuid(),gen_random_uuid(),12,21,'52279');
      insert into proposals_agreements select proposal_agreement_id,'sent',false from proposal_agreement_items;
      update activities set gefen_number=p.gefen_number,proposal_item_id=p.id,proposal_agreement_id=p.proposal_agreement_id from proposal_agreement_items p where row_id='edited'`);
    await assert.rejects(review(correction),/meeting_purchase_unverified/);
    await sql('update proposal_agreement_items set meetings_count=14');
    await assert.rejects(review(correction),/meeting_purchase_unverified/);
    await sql('update proposals_agreements set gfen_signed_or_ordered=true');
    await sql('update proposal_agreement_items set meetings_count=12');
    await assert.rejects(review(correction),/meeting_purchase_unverified/);
    await sql('update proposal_agreement_items set meetings_count=14');
    await sql('insert into finance_transaction_account_meetings values(1,12)');
    await assert.rejects(review(correction),/meeting_already_reported/);
    await sql('delete from finance_transaction_account_meetings where meeting_slot=12');
    const report="insert into attendance_records(activity_row_id,emp_id,report_date,meeting_no,start_time,end_time) values('edited',1507,'2026-12-22',$1,$2,$3)";
    await sql(report,[12,'13:30','15:00']);
    await sql("update attendance_records set activity_id=(select id from activities where row_id='edited'),activity_row_id=null");
    await assert.rejects(review(correction),/meeting_already_reported/);
    await sql('delete from attendance_records where meeting_no=12');
    const started=performance.now();
    assert.equal(await review(correction),'validated');
    assert.equal(await review(correction,false),'approved');
    t.diagnostic('301 isolated preview + approval ms: '+Math.round(performance.now()-started));
    await assert.rejects(review(correction,false));
    const resolved=(await sql("select private.av2_get_instructor_resolved_meetings(1507,'2026-12-20','2026-12-22') m")).rows[0].m;
    assert.deepEqual(resolved.map(m=>[m.meeting_no,m.start_time]),[[11,'13:30'],[12,'15:00'],[13,'13:30'],[14,'15:00']]);
    assert.deepEqual(resolved.map(m=>m.meeting_id),['edited#11','edited#12','edited#13','edited#14']);
    const identity=await readFile(new URL('../supabase/migrations/20261222170000_activity_series_identity.sql',import.meta.url),'utf8');
    await sql(identity.slice(0,identity.indexOf('-- Derive historical clocks')));
    // An old double-day clock can survive a move. A matching clock alone
    // must never permit attendance for the old day.
    await sql('begin');
    try{
      await sql("update activities set date_14='2026-12-23' where row_id='edited'");
      await assert.rejects(sql(report,[14,'15:00','16:30']),/invalid_meeting_slot/);
    }finally{await sql('rollback');}
    await sql("insert into fixture_closed_months values(1507,'2026-12')");
    await assert.rejects(sql(report,[13,'13:30','15:00']),/attendance_month_locked/);
    await sql("delete from fixture_closed_months");
    await sql(report,[13,'13:30','15:00']);
    const checkPair=slot=>sql(`select activity_workflow.check_numbered_review(a,
      jsonb_build_object('meeting_time_overrides',jsonb_set(meeting_time_overrides,
        array['2026-12-22','by_slot',$1,'end_time'],to_jsonb($2::text))),true) from activities a where row_id='edited'`,
      [String(slot),slot===13?'14:55':'16:25']);
    await assert.rejects(checkPair(13),/meeting_already_reported/);
    await checkPair(14);
    await sql(report,[14,'15:00','16:30']);
    await assert.rejects(checkPair(14),/meeting_already_reported/);
    await assert.rejects(sql(report,[14,'15:00','16:30']),/meeting_already_reported/);
    await assert.rejects(sql(report,[13,'15:00','16:30']),/invalid_meeting_slot/);
    await assert.rejects(sql(`insert into attendance_records(activity_id,emp_id,report_date,meeting_no,start_time,end_time)
      select id,1507,'2026-12-22',13,'13:30','15:00' from activities where row_id='edited'`),/meeting_already_reported/);
    const effective=(await sql("select scheduling_effective_meetings(a,1507) m from activities a where row_id='edited'")).rows[0].m;
    assert.deepEqual(effective.slice(-4).map(m=>m.start_time),['13:30:00','15:00:00','13:30:00','15:00:00']);
  } finally { await client.end(); }
});

// Optional read-only export. Identifiers, free text and contact values are
// removed at source. Each replay resets its own local transaction.
test('isolated cohort across December 17, 3031 and candidate', {
  skip: !connectionString || !process.env.REVIEW_REPLAY_FILE
}, async t => {
  assertDisposable(connectionString);
  const cases=JSON.parse(await readFile(process.env.REVIEW_REPLAY_FILE,'utf8'));
  assert.equal(new Set(cases.map(x=>x.id)).size,29);
  const client=new Client({connectionString});
  await client.connect();
  const sql=(s,args)=>client.query(s,args);
  const results=[];
  try {
    for(const version of ['17','3031','candidate']) {
      await installNumberedReview(client,version);
      await sql(`create table activity_workflow.transitions(xid bigint,activity_id bigint,primary key(xid,activity_id));
        alter table activities add contact_name text,add contact_email text,add contact_phone text,
          add school_contact_id text,add client_contact_ref text;
        delete from activities;
        insert into instructor_scheduling_profiles(emp_id,friday_allowed) values(1507,true);`);
      for(const x of cases) {
        await sql('begin');
        const activity={...x.activity,...x.original,...x.correction?.snapshot,
          row_id:'edited',id:1,school_id:10,emp_id:x.assigned?1507:null,activity_season:'school_2027'};
        if(x.status==='already_applied') Object.assign(activity,x.wanted);
        await sql('insert into activities select * from jsonb_populate_record(null::activities,$1)',[activity]);
        for(const [k,v] of Object.entries(x.original)) if(k.startsWith('meeting_note_') && v)
          await sql("insert into activity_meetings values('edited',$1,$2)",[1+Number(k.slice(13)),v]);
        await sql('update edit_requests set requested_values=$1,original_values=$2',[x.wanted,x.original]);
        for(const rule of x.rules||[]) await sql('insert into instructor_availability_rules values(1507,$1,$2,$3,$4)',rule);
        for(const e of x.exceptions||[]) await sql('insert into instructor_availability_exceptions values(1507,$1,$2,$3,$4)',e);
        for(const day of x.cancelled||[]) await sql("insert into course_meeting_cancellations values('edited',$1)",[day]);
        for(const month of x.closed||[]) await sql('insert into fixture_closed_months values(1507,$1)',[month]);
        for(const r of x.reported||[]) await sql("insert into attendance_records(activity_row_id,report_date,meeting_no) values('edited',$1,$2)",r);
        if(x.billed) {
          await sql("insert into finance_transaction_accounts values(1,'issued')");
          await sql("insert into finance_transaction_account_lines values(1,1,'edited',$1)",[x.billed.includes(null)?'full_funding':'performance']);
          for(const slot of x.billed.filter(Boolean)) await sql('insert into finance_transaction_account_meetings values(1,$1)',[slot]);
        }
        for(const [i,[day,start,end,tour,same,km1,min1,km2,min2]] of (x.neighbours||[]).entries()) {
          const school=same?10:100+i;
          await sql(`insert into activities(row_id,activity_season,status,emp_id,school_id,activity_type,date_1,start_time,end_time)
            values($1,'school_2027','פתוח',1507,$2,$3,$4,$5,$6)`,['other'+i,school,tour==='true'?'סיור':'course',day,start,end]);
          await sql("insert into fixture_routes values('school-10',$1,$2,$3),($1,'school-10',$4,$5)",['school-'+school,km1,min1,km2,min2]);
        }
        const execute=async (correction,decision='approved')=>{
          await sql('savepoint trial');
          const start=performance.now();
          let outcome;
          try {
            const response=correction
              ? await sql("select review_corrected_activity_request('req',$1,false) r",[correction])
              : await sql("select review_activity_request('req',$1) r",[decision]);
            outcome=response.rows[0].r.status;
          } catch(e) {
            if(!['P0001','55000','42501'].includes(e.code)) throw e;
            outcome=e.message;
          }
          const elapsed=performance.now()-start;
          await sql('rollback to trial');
          return [outcome,Math.round(elapsed*100)/100];
        };
        const [result,cold]=await execute(null);
        const samples=[];
        for(let i=0;i<5;i++) {
          const [outcome,duration]=await execute(null);
          assert.equal(outcome,result);
          samples.push(duration);
        }
        const ms=samples.sort((a,b)=>a-b)[2];
        const corrected=x.correction && version!=='17' ? (await execute(x.correction))[0] : null;
        if(x.status==='rejected') assert.equal((await execute(null,'rejected'))[0],'rejected');
        const close=x.status==='already_applied' && version!=='17' ? (await execute(null,'already_applied'))[0] : null;
        results.push({id:x.id,version,result,ms,cold,samples,corrected,close});
        await sql('rollback');
      }
    }
    for(const x of cases) t.diagnostic(JSON.stringify(results.filter(r=>r.id===x.id)));
    assert.equal(results.length,87);
    const candidate=results.filter(r=>r.version==='candidate');
    assert.equal(candidate.find(r=>r.id===301).result,'double_meeting_hours_required');
    for(const id of [291,295,304]) assert.equal(candidate.find(r=>r.id===id).corrected,'approved');
    for(const id of [288,297,306]) assert.equal(candidate.find(r=>r.id===id).result,'approved');
    for(const id of [298,302]) assert.equal(candidate.find(r=>r.id===id).close,'already_applied');
  } finally { await client.end(); }
});

// Real Chromium and PostgreSQL. No external network or production sessions.
test('Chromium review to PostgreSQL: edit, preview, commit, attendance', {
  skip: !connectionString || !process.env.REVIEW_CHROMIUM, timeout:30000
}, async t=>{
  assertDisposable(connectionString);
  const {chromium}=await import('playwright');
  const {build}=await import('esbuild');
  const bundle=await build({entryPoints:['frontend/src/screens/edit-requests.js'],format:'iife',
    globalName:'Review',bundle:true,write:false,logLevel:'silent',define:{'import.meta.env':'{}'}});
  const db=new Client({connectionString});
  await db.connect();
  const browser=await chromium.launch({executablePath:process.env.REVIEW_CHROMIUM,headless:true});
  try {
    await installNumberedReview(db);
    await db.query(`update activities set emp_id=1508 where row_id='other';
      update activities set date_13=null,date_14=null,date_12='2027-02-08',sessions='12',
        end_date='2027-02-08',start_time='08:00',end_time='10:00' where row_id='edited';
      update edit_requests set original_values='{"date_12":"2027-02-08","end_date":"2027-02-08"}',
        requested_values='{"date_12":"2027-02-15","end_date":"2027-02-15"}'`);
    const {a,fields}=(await db.query(`select to_jsonb(a) a,r.requested_values::jsonb fields
      from activities a join edit_requests r on r.source_row_id=a.row_id`)).rows[0];
    const page=await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.route('**/*',route=>route.request().url()==='http://localhost/'
      ? route.fulfill({contentType:'text/html',body:'<main></main>'}):route.abort());
    await page.goto('http://localhost/');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const calls=[];
    await page.exposeFunction('reviewRPC',async(id,correction,preview)=>{
      const response=await db.query('select review_corrected_activity_request($1,$2,$3) r',[id,correction,preview]);
      calls.push(response.rows[0].r.status);
      return response.rows[0].r;
    });
    await page.evaluate(({a,fields})=>{
      const root=document.querySelector('main');
      root.innerHTML=Review.renderGroup({request_type:'edit_activity',request_id:'req',status:'pending',
        activity:a,fields:Object.entries(fields).map(([field_name,new_value])=>({field_name,new_value}))},true,{canCorrect:true});
      Review.editRequestsScreen.bind({root,api:{
        previewReviewCorrection:(id,c)=>window.reviewRPC(id,c,true),
        reviewEditRequest:(id,status,opts)=>window.reviewRPC(id,opts.correction,false)
      }});
    },{a,fields});
    await page.locator('[data-correction] summary').click();
    await page.locator('[data-slot=date_12] [data-key=start_time]').fill('11:30');
    const start=performance.now();
    await page.locator('[data-slot=date_12] [data-key=end_time]').fill('13:30');
    await page.getByText('בדיקת השיבוץ עברה בהצלחה').waitFor();
    const ready=performance.now();
    assert.equal((await db.query('select status from edit_requests')).rows[0].status,'pending');
    await page.locator('[data-action=approve]').click();
    await page.locator('[data-correction]').waitFor({state:'detached'});
    t.diagnostic('Chromium preview including debounce '+Math.round(ready-start)+'ms; approval '+Math.round(performance.now()-ready)+'ms');
    assert.deepEqual(calls,['validated','approved']);
    const record=(await db.query("select private.av2_get_instructor_resolved_meetings(1507,'2027-02-15','2027-02-15') m")).rows[0].m;
    assert.equal(record[0].meeting_id,'edited#12');
    assert.equal(record[0].start_time,'11:30');
  } finally { await browser.close(); await db.end(); }
});

test('impact delta preserves worsened conflicts, acknowledgements, closed evidence and original slots', {skip:!connectionString},async()=>{
  assertDisposable(connectionString);
  const db=new Client({connectionString});
  await db.connect();
  const sql=(s,args)=>db.query(s,args);
  try {
    await installNumberedReview(db);
    const check=(start,ack=null)=>sql(`select activity_workflow.validate_reviewed_schedule(a,$1,$2)
      from activities a where row_id='edited'`,[{meeting_time_overrides:{'2027-01-27':{
        start_time:start,end_time:'11:50'}}},JSON.stringify(ack)]);
    await assert.rejects(check('10:05'),e=>e.message==='scheduling_conflict_detected'
      && JSON.parse(e.detail).scheduleBlockers[0].change==='worsened');
    let warnings;
    await assert.rejects(check('10:25'),e=>{
      warnings=JSON.parse(e.detail).scheduleWarnings;
      return e.message==='existing_schedule_conflicts' && warnings.length===1 && warnings[0].change==='reduced';
    });
    await check('10:25',warnings);
    await assert.rejects(check('10:05',warnings),/scheduling_conflict_detected/);
    await sql("insert into course_meeting_cancellations values('edited','2026-10-21')");
    const record=(await sql("select private.av2_get_instructor_resolved_meetings(1507,'2026-10-28','2026-10-28') m")).rows[0].m;
    assert.equal(record[0].meeting_no,1);
    assert.equal(record[0].meeting_id,'edited#2');
    await sql(`insert into attendance_records(course_dashboard_sources,report_date)
      values('[{"row_id":"edited","meeting_no":14}]','2027-01-27')`);
    await assert.rejects(check('10:25',warnings),/meeting_already_reported/);
  } finally { await db.end(); }
});

async function installDirectPolicy(client) {
  const sql=q=>client.query(q);
  const migration=name=>readFile(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
  const delegated=await migration('20261218121000_delegated_activity_operations');
  const workflow=await migration('20261215131500_activity_role_requests');
  await sql(delegated.slice(delegated.indexOf('create function public.is_delegated_activity_operator'),delegated.indexOf('create function activity_workflow.is_designated_reviewer')));
  await sql(`
    create table activity_schools(activity_id bigint,school_id bigint,primary key(activity_id,school_id));
    alter table activities add activity_family text,add item_type text;
    create table activity_workflow.transitions(xid bigint,activity_id bigint,primary key(xid,activity_id));
    create table activity_workflow.scheduling_writes(xid bigint);
    alter table edit_requests add activity_submission_key text,add source_sheet text,add activity_name text,
      add school text,add authority text,add requested_by_name text,add requested_at text,add active text,
      add request_note text,add changed_fields text;
    grant usage on schema auth to authenticated;
    grant select on users to authenticated;
    grant update,delete on activities to authenticated;
    create or replace function public.app_has_permission(flag text) returns boolean language sql stable as $$
      select case when public.is_delegated_activity_operator() then
        case app_has_permission.flag when 'can_edit_direct' then false else false end
      else public.app_current_role()='admin' end $$;
  `);
  await sql(workflow.match(/create function public\.activity_role_allows[\s\S]*?\$\$;/)[0]);
  await sql(workflow.slice(workflow.indexOf('create function activity_workflow.funding'),workflow.indexOf('create function public.pending_activity_deletions')));
  await sql(delegated.slice(delegated.indexOf('create function activity_workflow.scheduling_only_change'),delegated.indexOf('do $scheduling_scope$')));
  await sql(delegated.match(/create function activity_workflow\.guard_delegated_request[\s\S]*?execute function activity_workflow\.guard_delegated_request\(\);/)[0]);
  await sql(await migration('20261222020000_direct_activity_management'));
  await sql(await migration('20261222120000_review_report_identity'));
  await sql((await migration('20261222133000_activity_operations')).replaceAll('statement_timestamp()', "timestamptz '2026-12-22 10:00:00+02'"));
}

test('direct activity policy with authenticated roles and numbered review', {skip:!connectionString}, async t=>{
  assertDisposable(connectionString);
  const client=new Client({connectionString});
  await client.connect();
  const sql=(q,args)=>client.query(q,args);
  try {
    await installNumberedReview(client);
    await installDirectPolicy(client);
    for(const [id,role] of [['1500','activities_manager'],['5000','activities_manager'],['6000','operation_manager'],['6001','operation_manager'],['8000','admin']]){
      await sql('update users set user_id=$1,role=$2 where auth_user_id=$3',[id,role,actor]);
      await sql('set role authenticated');
      const allowed=(await sql("select activity_allowed('can_delete_activity') ok")).rows[0].ok;
      assert.equal(allowed,id==='8000');
      if(!allowed){
        await assert.rejects(sql("select archive_activity('edited','test')"),/forbidden_delete_activity/);
        await assert.rejects(sql("update activities set status='נמחק' where row_id='edited'"),/forbidden_delete_activity/);
        await assert.rejects(sql("delete from activities where row_id='edited'"),/forbidden_delete_activity/);
      }
      if(['1500','5000','6000'].includes(id)){
        const save=async(type,row,values)=> (await sql('select submit_activity_request($1,$2,$3) result',[type,row,values])).rows[0].result;
        await assert.rejects(sql("update activities set notes='raw' where row_id='edited'"),/use_activity_workflow/);
        await assert.rejects(save('delete_activity','edited',{}),/removal_reason_required/);
        await assert.rejects(save('edit_activity','edited',{emp_id:1508}),/use_scheduling/);
        await assert.rejects(save('edit_activity','edited',{sessions:'15'}),/pending_activity_overlap/);
        const payload={activity_name:'Test '+id,school:'Test',status:'פתוח',instruction_language:'he',activity_season:'school_2027'};
        const created=await save('create_activity',null,payload);
        assert.equal(created.status,'saved');
        await assert.rejects(save('create_activity',null,payload),/existing_activity_submission/);
        const edited=await save('edit_activity','edited',{notes:id,meeting_note_1:id});
        assert.equal(edited.row.notes,id);
        assert.equal((await sql('select count(*)::int n from edit_requests')).rows[0].n,1);
      }
      await sql('reset role');
    }
    assert.equal((await sql('select count(*)::int n from activity_workflow.direct_writes where row_id is not null')).rows[0].n,6);
    if (process.env.REVIEW_CHROMIUM) await t.test('Chromium direct form permissions and API to PostgreSQL',async()=>{
      const {chromium}=await import('playwright');
      const {build}=await import('esbuild');
      const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
        export {api} from './frontend/src/api.js';
        export {state} from './frontend/src/state.js';
        export {effectiveActivityUser} from './frontend/src/activity-policy.js';
        export {activityWorkDrawerHtml} from './frontend/src/screens/shared/activity-detail-html.js';
        export {bindActivityEditForm} from './frontend/src/screens/shared/bind-activity-edit-form.js';
        export {renderGroup, editRequestsScreen, confirmDirectSchedule} from './frontend/src/screens/edit-requests.js';
        export {directPairHours} from './frontend/src/screens/review-correction.js';
      `},format:'iife',globalName:'App',bundle:true,write:false,logLevel:'silent',
        define:{'import.meta.env':JSON.stringify({VITE_SUPABASE_URL:'http://localhost',VITE_SUPABASE_ANON_KEY:'fixture'})}});
      const browser=await chromium.launch({executablePath:process.env.REVIEW_CHROMIUM});
      try {
        const page=await browser.newPage();
        page.setDefaultTimeout(4000);
        await page.route('**/*',async route=>{
          const url=new URL(route.request().url());
          if(url.origin!=='http://localhost') return route.abort();
          if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<main></main>'});
          if(url.pathname==='/rest/v1/activities' && route.request().method()==='GET'){
            const id=url.searchParams.get('row_id').slice(3);
            return route.fulfill({json:(await sql('select * from activities where row_id=$1',[id])).rows});
          }
          if(url.pathname==='/rest/v1/rpc/submit_activity_request'){
            const {p_type,p_row_id,p_values,p_original,p_note}=route.request().postDataJSON();
            try {
              const result=await sql('select submit_activity_request($1,$2,$3,$4,$5) v',[p_type,p_row_id,p_values||{},p_original||{},p_note]);
              return route.fulfill({json:result.rows[0].v});
            } catch(e){return route.fulfill({status:400,json:{message:e.message}});}
          }
          if(url.pathname==='/rest/v1/rpc/activity_removal_impact') return route.fulfill({json:{school:'School',links:[]}});
          if(url.pathname==='/rest/v1/rpc/review_activity_request'){
            const {p_id,p_decision,p_note}=route.request().postDataJSON();
            const {rows}=await sql('select review_activity_request($1,$2,$3) r',[p_id,p_decision,p_note]);
            return route.fulfill({json:rows[0].r});
          }
          return route.abort();
        });
        await page.goto('http://localhost/');
        await page.addScriptTag({content:bundle.outputFiles[0].text});
        for(const [id,role] of [['1500','activities_manager'],['5000','activities_manager'],['6000','operation_manager'],['8000','admin']]){
          await sql('update users set user_id=$1,role=$2 where auth_user_id=$3',[id,role,actor]);
          await sql('set role authenticated');
          const result=await page.evaluate(async({id,role})=>{
            const user=App.effectiveActivityUser({user_id:id,role,is_active:true});
            App.state.user=user;
            const payload={activity_name:'Browser '+id,activity_type:'course',school:'School',status:'פתוח',instruction_language:'he',activity_season:'school_2027'};
            const main=document.querySelector('main');
            main.innerHTML=App.activityWorkDrawerHtml({...payload,row_id:'fixture'},{
              user,canEdit:true,canDirectEdit:user.can_edit_direct,canRequestEdit:user.can_request_edit,canDeleteActivity:true});
            const buttons=[...main.querySelectorAll('.activity-drawer__edit-actions button')].map(b=>b.dataset.action);
            if(role!=='admin'){
              const {row_id}=await App.api.addActivity(payload);
              const saved=await App.api.saveActivity(row_id,{notes:id});
              if(saved.row.notes!==id) throw Error('browser_save_failed');
              await App.api.deleteActivity(row_id,'test').then(()=>{throw Error('unexpected_delete')},e=>{
                if(e.message!=='forbidden_delete_activity')throw e;
              });
            }
            return buttons;
          },{id,role});
          assert.deepEqual(result,role==='admin'?['save-edit','cancel-edit','request-delete','delete-activity']:['save-edit','cancel-edit','request-delete']);
          await sql('reset role');
        }
        assert.equal((await sql('select count(*)::int n from edit_requests')).rows[0].n,1);
        await sql("update users set user_id='6000',role='operation_manager';set role authenticated");
        await page.evaluate(()=>{
          const root=document.querySelector('main');
          const user=App.state.user=App.effectiveActivityUser({user_id:'6000',role:'operation_manager',is_active:true});
          root.innerHTML=App.activityWorkDrawerHtml({activity_name:'Test',school:'School',activity_type:'course',
            activity_season:'school_2027',status:'פתוח',row_id:'edited'},{user,canEdit:true,canDirectEdit:true});
          App.bindActivityEditForm(root,{api:App.api,appState:App.state});
          root.querySelector('[data-action="request-delete"]').click();
        });
        await page.fill('dialog textarea','duplicate');
        await page.click('dialog button[value=delete]');
        await page.waitForSelector('[data-action=request-delete]:disabled',{state:'attached'});
        await page.waitForFunction(()=>document.querySelector('[data-action=request-delete]').textContent.includes('ממתין'));
        await sql("reset role;update users set user_id='8000',role='admin';set role authenticated");
        const queue=(await sql("select * from edit_requests where request_type='delete_activity' and status='pending'")).rows;
        assert.equal(queue.length,1);
        assert.equal(queue[0].request_note,'duplicate');
        await page.evaluate(group=>{
          App.state.user=App.effectiveActivityUser({user_id:'8000',role:'admin',is_active:true});
          const root=document.querySelector('main');
          root.innerHTML=App.renderGroup({...group,can_approve:true,fields:[],removal_impact:{links:[]}},true);
          App.editRequestsScreen.bind({root,api:App.api});
        },queue[0]);
        page.once('dialog',d=>d.accept('keep'));
        await page.click('[data-action=reject]');
        await page.waitForSelector('[data-action=reject]',{state:'detached'});
        assert.equal((await sql("select status from edit_requests where request_type='delete_activity'")).rows[0].status,'rejected');
        await sql('reset role');
        for(const width of [390,1366]){
          await page.setViewportSize({width,height:760});
          const decision=page.evaluate(()=>App.confirmDirectSchedule({warnings:['2027-01-11','2027-01-18'].map(date=>({
            date,change:'unchanged',instructor:'מדריכה',school:'אלון',activityName:'חלל',otherActivity:'ACT-private'
          }))}));
          const dialog=page.locator('dialog');
          await dialog.waitFor();
          assert.equal(await dialog.locator('details').count(),1);
          assert.doesNotMatch(await dialog.innerText(),/ACT-|2027/);
          assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
          await dialog.locator('summary').click();
          assert.match(await dialog.innerText(),/11\/01\/2027/);
          await dialog.locator('[value=save]').click();
          assert.equal(await decision,true);
        }
        const pair=page.evaluate(()=>App.directPairHours({date_1:'2030-01-02',date_2:'2030-01-03'},{date_2:'2030-01-02'}));
        for(const [i,time] of ['09:00','10:00','10:15','11:15'].entries()) await page.locator('dialog input[type=time]').nth(i).fill(time);
        await page.locator('dialog button[value=save]').click();
        assert.equal((await pair).times.date_2.start_time,'10:15');
      }finally{await browser.close();}
    });
  } finally {await client.end();}
});

test('direct edit distinguishes legacy report numbers from physical slots', {skip:!connectionString}, async()=>{
  assertDisposable(connectionString);
  const client=new Client({connectionString});
  await client.connect();
  const sql=(q,args)=>client.query(q,args);
  try {
    await installNumberedReview(client);
    await installDirectPolicy(client);
    await sql(`update activities set emp_id=1508 where row_id='other';
      update users set user_id='1500',role='activities_manager';
      insert into course_meeting_cancellations values('edited','2026-10-21');
      insert into fixture_closed_months values(1507,'2026-10');
      insert into finance_transaction_accounts values(1,'issued');
      insert into finance_transaction_account_lines values(1,1,'edited','performance');
      insert into finance_transaction_account_meetings values(1,3);
      insert into attendance_records(activity_row_id,report_date,meeting_no,emp_id)
        values('edited','2027-01-27',13,1507);
      set role authenticated`);
    const save=async patch=>(await sql("select submit_activity_request('edit_activity','edited',$1) r",[patch])).rows[0].r;
    await assert.rejects(save({date_14:'2027-01-28'}),/meeting_already_reported/);
    await assert.rejects(save({date_3:'2026-11-05'}),/meeting_already_reported/);
    await assert.rejects(save({date_1:'2026-10-22'}),/meeting_already_reported/);
    await assert.rejects(save({date_2:'2026-10-29'}),/attendance_month_locked/);
    const result=await save({date_13:'2027-01-19',date_14:'2027-01-27',start_time:'10:10'});
    assert.equal(result.row.date_13,'2027-01-19');
    assert.equal(result.row.date_14,'2027-01-27');
  } finally { await client.end(); }
});

test('direct series edits preserve history and deletion requests are distinct from writes', {skip:!connectionString},async()=>{
  assertDisposable(connectionString);
  const client=new Client({connectionString});
  await client.connect();
  const sql=(q,args)=>client.query(q,args);
  try {
    await installNumberedReview(client);
    await installDirectPolicy(client);
    await sql(`update activities set emp_id=null where row_id='edited';
      insert into attendance_records(activity_row_id,report_date,meeting_no,emp_id)
        values('edited','2026-10-21',1,1507);
      update users set user_id='6000',role='operation_manager';
      set role authenticated`);
    const save=patch=>sql("select submit_activity_request('edit_activity','edited',$1) r",[patch]);
    const {row}= (await save({start_time:'10:15',end_time:'11:55'})).rows[0].r;
    assert.deepEqual(row.meeting_time_overrides['2026-10-21'],{start_time:'10:10',end_time:'11:50'});
    assert.equal(row.start_time,'10:15:00');
    assert.equal(row.meeting_time_overrides['2027-01-27'],undefined);
    await assert.rejects(save({date_1:'2026-10-22'}),/meeting_already_reported/);
    const request=()=>sql("select submit_activity_request('delete_activity','edited',p_note=>'duplicate') r");
    const {request_id,status}=(await request()).rows[0].r;
    assert.equal(status,'pending');
    await assert.rejects(request(),/duplicate_removal_request/);
    const review=()=>sql("select review_activity_request($1,'rejected','keep') r",[request_id]);
    await assert.rejects(review(),e=>e.code==='42501');
    await sql("reset role;update users set user_id='8000',role='admin';set role authenticated");
    assert.equal((await review()).rows[0].r.status,'rejected');
    assert.equal((await sql("select status from activities where row_id='edited'")).rows[0].status,'פתוח');
  } finally { await client.end(); }
});

test('admin and delegated series changes retain history and enforce physical meeting identity', {skip:!connectionString}, async t=>{
  assertDisposable(connectionString);
  const db=new Client({connectionString});
  await db.connect();
  const sql=(q,args)=>db.query(q,args);
  const migration=name=>readFile(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
  try{
    await installNumberedReview(db);
    await installDirectPolicy(db);
    const workflow=await migration('20261215131500_activity_role_requests');
    await sql(workflow.match(/create function activity_workflow\.guard_write[\s\S]*?execute function activity_workflow\.guard_write\(\);/)[0]);
    const closure=await migration('20261218125946_separate_activity_closure_and_deletion');
    await sql(closure.match(/do \$guard\$[\s\S]*?end \$guard\$;/)[0]);
    await sql(`update activities set emp_id=null where row_id='edited';
      insert into attendance_records(activity_row_id,report_date,meeting_no,emp_id)
      values('edited','2026-10-21',1,1507)`);
    async function measure(label){
      if(!process.env.MEASURE_OPERATIONS)return;
      const samples=[];
      for(let i=-5;i<60;i++){
        await sql('begin; set local role authenticated');
        try{
          const start=performance.now();
          await sql(change);
          if(i>=0)samples.push(performance.now()-start);
        }finally{await sql('rollback');}
      }
      samples.sort((a,b)=>a-b);
      t.diagnostic([label,'series',...[samples.reduce((a,b)=>a+b)/60,(samples[29]+samples[30])/2,samples[56],samples[59]].map(n=>n.toFixed(3))].join(' '));
    }
    const change="update activities set start_time='10:15',end_time='11:55' where row_id='edited'";
    await measure('before');
    await sql('begin; set local role authenticated');
    await sql(change);
    assert.deepEqual((await sql("select meeting_time_overrides from activities where row_id='edited'")).rows[0].meeting_time_overrides,{});
    await sql('rollback');
    await sql((await migration('20261222170000_activity_series_identity')).replaceAll('statement_timestamp()', "timestamptz '2026-12-22 10:00:00+02'"));
    await measure('after');
    await sql(`insert into activities(row_id,activity_season,status,sessions) values('undated','school_2027','פתוח','10');
      insert into fixture_closed_months values(1507,'2027-01');
      insert into finance_transaction_accounts values(1,'issued');
      insert into finance_transaction_account_lines values(1,1,'edited','performance');
      insert into finance_transaction_account_meetings values(1,3);
      set role authenticated;
      update activities set sessions='12',start_time='10:30',end_time='11:45' where row_id='undated'`);
    await assert.rejects(sql("update activities set date_3='2026-11-05' where row_id='edited'"),/meeting_already_reported/);
    await assert.rejects(sql("update activities set date_3='2027-01-14' where row_id='other'"),/attendance_month_locked/);
    await sql('reset role');
    await sql('set role authenticated');
    await assert.rejects(sql("update activities set date_1='2026-10-22' where row_id='edited'"),/meeting_already_reported/);
    await sql("update activities set date_1=date_1,start_time=start_time where row_id='edited'");
    assert.deepEqual((await sql("select meeting_time_overrides from activities where row_id='edited'")).rows[0].meeting_time_overrides,{});
    await sql('reset role');
    for(const [id,role] of [['8000','admin'],['6000','operation_manager'],['1500','activities_manager'],['5000','activities_manager']]){
      await sql('begin');
      try{
        await sql('update users set user_id=$1,role=$2',[id,role]);
        await sql('set local role authenticated');
        if(id==='8000')await sql(change);
        else await sql("select submit_activity_request('edit_activity','edited',$1)",[{start_time:'10:15',end_time:'11:55'}]);
        const result=(await sql("select meeting_time_overrides c,start_time from activities where row_id='edited'")).rows[0];
        assert.equal(result.start_time,'10:15:00');
        assert.equal(Object.keys(result.c).length,8);
        assert.deepEqual(result.c['2026-10-21'],{start_time:'10:10',end_time:'11:50'});
        assert.equal(result.c['2026-12-23'],undefined);
      }finally{await sql('rollback');}
    }
    await sql("insert into attendance_records(activity_row_id,report_date,meeting_no,emp_id) values('edited','2027-01-27',14,1507)");
    await sql('set role authenticated');
    await assert.rejects(sql(change),/meeting_already_reported/);
    await sql('reset role');
  }finally{await db.end();}
});

async function installSubstituteReview(db) {
  const sql=q=>db.query(q);
  const migration=name=>readFile(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
  await installNumberedReview(db);
  await installDirectPolicy(db);
  // Install the deployed clear RPC and the fields it expects in this fixture.
  await sql(`alter table course_meeting_instructor_history
    add column id uuid default gen_random_uuid(),
    add column previous_instructor_name text,
    add column replaces_history boolean not null default false;
    create or replace function public.app_is_admin_or_operation_manager() returns boolean
    language sql stable as $$ select public.app_current_role() in ('admin','operation_manager') $$;`);
  const base=await migration('20260922073500_course_meeting_substitute_permissions_requests');
  const clear=base.slice(base.indexOf('create or replace function public.clear_course_meeting_substitute('),
    base.indexOf('create or replace function public.submit_course_meeting_substitute_request('));
  assert.ok(clear.includes('v_restore_history :='));
  await sql(clear);
  const fix=await migration('20261227163000_future_substitute_integrity');
  await sql(fix);
}

test('#3081 future substitutes are not attendance; reconcile date changes and undo stale previous instructor', {skip:!connectionString}, async()=>{
  assertDisposable(connectionString);
  const db=new Client({connectionString});
  await db.connect();
  const sql=(q,args)=>db.query(q,args);
  try {
    await installSubstituteReview(db);
    const day='2099-01-05'; // Monday; deliberately outside historical fixture dates.
    await sql(`update contacts_instructors set address=case emp_id when 1507 then 'home-a' else 'home-b' end;
      insert into instructor_scheduling_profiles values
        (1507,'male',array['he'],'all','{}','{}',true),(1508,'male',array['he'],'all','{}','{}',true)
        on conflict (emp_id) do update set gender=excluded.gender,instruction_languages=excluded.instruction_languages,
          course_restriction_mode=excluded.course_restriction_mode,friday_allowed=excluded.friday_allowed;
      insert into instructor_availability_rules
        select emp,weekday,true,time '08:00',time '20:00' from unnest(array[1507,1508]) emp,generate_series(0,6) weekday;
      insert into fixture_routes values('home-a','school-10',5,10),('home-b','school-10',5,10);
      insert into activities(row_id,activity_season,status,activity_type,emp_id,instructor_name,school_id,
        start_time,end_time,sessions,date_1,date_2)
        values('future-sub','school_2027','פתוח','course',1507,'Current primary',10,'10:00','11:30','2','2026-11-11','2099-01-05');
      insert into course_meeting_instructor_history(activity_id,meeting_date,emp_id,assignment_kind,previous_emp_id,previous_instructor_name,replaces_history)
        values('future-sub','2099-01-05','1508','single_meeting_substitution','1558','Former primary',false),
          ('future-sub','2026-11-11','1507','history',null,null,false);`);
    const clocks={meeting_time_overrides:{[day]:{start_time:'10:15',end_time:'11:45'}}};
    const check=(patch,preview=true)=>sql("select activity_workflow.check_numbered_review(a,$1,$2) as dates from activities a where row_id='future-sub'",[patch,preview]);
    const state=async()=> (await sql("select emp_id,assignment_kind from course_meeting_instructor_history where activity_id='future-sub' and meeting_date=$1",[day])).rows;
    await check(clocks);
    await check(clocks,false);
    assert.deepEqual(await state(),[{emp_id:'1508',assignment_kind:'single_meeting_substitution'}]);
    await assert.rejects(check({date_2:'2099-01-06'}),/future_substitute_date_change_requires_reconciliation/);
    await assert.rejects(check({date_1:'2026-11-12'}),/meeting_already_reported/);
    await sql("insert into fixture_closed_months values(1508,'2099-01')");
    await assert.rejects(check(clocks),/attendance_month_locked/);
    await sql("delete from fixture_closed_months");
    await sql("insert into instructor_availability_exceptions values(1508,$1,false,null,null)",[day]);
    await assert.rejects(check(clocks),/scheduling_instructor_unavailable/);
    await sql("delete from instructor_availability_exceptions");
    await sql("insert into attendance_records(activity_row_id,report_date,meeting_no,emp_id) values('future-sub',$1,2,1508)",[day]);
    await assert.rejects(check(clocks),/meeting_already_reported/);
    await assert.rejects(sql("select public.clear_course_meeting_substitute('future-sub',$1)",[day]),/meeting_already_reported/);
    assert.equal((await state())[0].emp_id,'1508');
    await sql("delete from attendance_records");
    await sql("insert into finance_transaction_accounts values(1,'issued'); insert into finance_transaction_account_lines values(1,1,'future-sub','performance'); insert into finance_transaction_account_meetings values(1,2)");
    await assert.rejects(check(clocks),/meeting_already_reported/);
    await assert.rejects(sql("select public.clear_course_meeting_substitute('future-sub',$1)",[day]),/meeting_already_reported/);
    await sql("delete from finance_transaction_account_meetings; delete from finance_transaction_account_lines; delete from finance_transaction_accounts");
    await sql("insert into instructor_availability_exceptions values(1507,$1,false,null,null)",[day]);
    await assert.rejects(sql("select public.clear_course_meeting_substitute('future-sub',$1)",[day]),/scheduling_instructor_unavailable/);
    assert.equal((await state())[0].emp_id,'1508'); // Failed release is atomic.
    await sql("delete from instructor_availability_exceptions");
    assert.equal((await sql("select public.clear_course_meeting_substitute('future-sub',$1) ok",[day])).rows[0].ok,true);
    assert.deepEqual(await state(),[]);
    assert.equal((await sql("select emp_id from activities where row_id='future-sub'")).rows[0].emp_id.toString(),'1507');
    assert.equal((await sql("select count(*)::int n from course_meeting_instructor_history where activity_id='future-sub' and assignment_kind='history'")).rows[0].n,1);
    await check(clocks);
  } finally { await db.end(); }
});

test('#3081 activity save preserves wrapped business errors in Hebrew',async()=>{
  const {translateApiErrorForUser}=await import('../frontend/src/screens/shared/ui-hebrew.js');
  assert.match(translateApiErrorForUser('P0001 | meeting_prepaid_scope_mismatch'),/סך השעות/);
  assert.match(translateApiErrorForUser('P0001 | meeting_individually_billed'),/לפי ביצוע/);
  const raw='meeting_already_reported';
  assert.equal(translateApiErrorForUser('P0001 | '+raw),translateApiErrorForUser(raw));
  assert.equal(translateApiErrorForUser('P0001 | '+raw+' | פרטי שגיאה'),translateApiErrorForUser(raw));
  assert.equal(translateApiErrorForUser('55000 | attendance_month_locked'),translateApiErrorForUser('attendance_month_locked'));
  assert.match(translateApiErrorForUser('P0001 | future_substitute_date_change_requires_reconciliation'),/מדריך מחליף/);
  assert.match(translateApiErrorForUser('P0001 | future_substitute_schedule_requires_review'),/זמינות/);
  assert.equal(translateApiErrorForUser('P0001 | unknown_business_error'),translateApiErrorForUser('server_error'));
});

test('prepaid 1455 scope is independent of collection status', {skip:!connectionString}, async()=>{
  assertDisposable(connectionString);
  const db=new Client({connectionString});
  await db.connect();
  const sql=(q,args)=>db.query(q,args);
  try {
    await installSubstituteReview(db);
    await sql(`alter table finance_transaction_accounts add collection_status text;
      alter table finance_transaction_account_lines add planned_meeting_count_snapshot int,add billed_hours numeric;
      insert into activities(row_id,activity_season,status,activity_type,start_time,end_time,sessions)
        values('school_2027_080','school_2027','פתוח','course','08:00','09:50','8');
      insert into finance_transaction_accounts values(1,'issued','paid');
      insert into finance_transaction_account_lines values(1,1,'school_2027_080','full_funding',8,12)`);
    const dates=Object.fromEntries(Array.from({length:8},(_,i)=>['date_'+(i+1),'2099-01-'+(10+i)]));
    const patch={...dates,end_time:'09:30'};
    const check=(delta,preview=true)=>sql(`select cardinality(activity_workflow.check_numbered_review(a,$1,$2)) n
      from activities a where row_id='school_2027_080'`,[delta,preview]);
    await assert.rejects(check(patch),/meeting_already_reported/);
    const migration=name=>readFile(new URL('../supabase/migrations/'+name+'.sql',import.meta.url),'utf8');
    const workflow=await migration('20261215131500_activity_role_requests');
    await sql(workflow.match(/create function activity_workflow\.guard_write[\s\S]*?execute function activity_workflow\.guard_write\(\);/)[0]);
    const closure=await migration('20261218125946_separate_activity_closure_and_deletion');
    await sql(closure.match(/do \$guard\$[\s\S]*?end \$guard\$;/)[0]);
    await sql(await migration('20261222170000_activity_series_identity'));
    await sql(await readFile(new URL('../supabase/migrations/20261231183000_prepaid_meeting_scope.sql',import.meta.url),'utf8'));
    for(const status of ['awaiting_payment','paid']){
      await sql('update finance_transaction_accounts set collection_status=$1',[status]);
      for(const preview of [true,false]) assert.equal((await check(patch,preview)).rows[0].n,8);
      await assert.rejects(check(dates),/meeting_prepaid_scope_mismatch/);
      await assert.rejects(check({...patch,date_8:null,sessions:'7'}),/meeting_prepaid_scope_mismatch/);
      assert.equal((await sql('select collection_status from finance_transaction_accounts')).rows[0].collection_status,status);
    }
    await sql('set role authenticated');
    await sql(`update activities set end_time='09:30',${Object.entries(dates).map(([k,v])=>k+"='"+v+"'").join(',')}
      where row_id='school_2027_080'`);
    await assert.rejects(sql("update activities set end_time='10:00' where row_id='school_2027_080'"),/meeting_prepaid_scope_mismatch/);
    await assert.rejects(sql("update activities set sessions='9' where row_id='school_2027_080'"),/meeting_prepaid_scope_mismatch/);
    await sql('reset role');
    assert.equal((await sql("select date_8::text d from activities where row_id='school_2027_080'")).rows[0].d,dates.date_8);
    await sql("begin; insert into attendance_records(activity_row_id,report_date,meeting_no,emp_id) values('school_2027_080','2099-01-17',8,1507)");
    await assert.rejects(check({date_8:'2099-01-20'}),/meeting_already_reported/);
    await sql('rollback');
    await check({date_8:'2099-01-20',start_time:'10:00',end_time:'11:30'});
    await check({meeting_time_overrides:{'2099-01-10':{start_time:'08:00',end_time:'09:00'},
      '2099-01-11':{start_time:'08:00',end_time:'10:00'}}});
    await sql(`update activities set date_8='2099-01-20' where row_id='school_2027_080';
      insert into finance_transaction_account_lines values(2,1,'school_2027_080','performance',8,1.5);
      insert into finance_transaction_account_meetings values(2,8)`);
    await assert.rejects(check({date_8:'2099-01-21'}),/meeting_individually_billed/);
    await sql(`insert into attendance_records(activity_row_id,report_date,meeting_no,emp_id)
        values('school_2027_080','2099-01-10',1,1507);
      insert into course_meeting_cancellations(activity_id,meeting_date) values('school_2027_080','2099-01-11');
      set role authenticated`);
    const edit=changes=>sql('update activities set '+changes+" where row_id='school_2027_080' returning notes,date_1::text,date_2::text,date_7::text,date_8::text");
    assert.equal((await edit("notes='general'")).rows[0].notes,'general');
    // Move the future meeting to a free day without disturbing protected slots.
    assert.deepEqual((await edit("date_1='2099-01-10',date_7='2099-01-18'")).rows[0],{
      notes:'general',date_1:dates.date_1,date_2:dates.date_2,date_7:'2099-01-18',date_8:'2099-01-20'
    });
    await assert.rejects(edit("date_1='2099-01-09'"),/meeting_already_reported/);
    await assert.rejects(edit("date_2='2099-01-12'"),/meeting_already_reported/);
    await assert.rejects(edit("date_8='2099-01-21'"),/meeting_individually_billed/);
  } finally {await db.end();}
});
