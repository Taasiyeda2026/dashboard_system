import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { deliverClaim, runAutomation } from '../supabase/functions/feedback-staff-automation/delivery.mjs';

// Disposable local PostgreSQL only. Graph is always a fake; no mail leaves.
// Applies the production chain of staff-delivery definitions (2026-10-29)
// followed by recovery and read optimizations.
const url = process.env.STAFF_DELIVERY_TEST_DATABASE_URL;
const ADMIN = '11111111-1111-1111-1111-111111111111';
// Thursday 19 Nov 2026, Israel winter time (UTC+2).
const prepareAt = '2026-11-19T05:59:00Z'; // 07:59
const dispatchAt = '2026-11-19T06:00:00Z'; // 08:00
const minutesAfter = (iso, n) => new Date(Date.parse(iso) + n * 60000).toISOString();
const file = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const LATER = ['20261029043000_feedback_educational_staff_three_stages',
  '20261029050000_feedback_staff_auto_three_stage_timing',
  '20261029060000_feedback_staff_manual_send_schedule',
  '20261029110000_feedback_staff_activity_week_buckets',
  '20261029111000_feedback_staff_week_batches_legacy_delivery_guards',
  '20261029203628_feedback_staff_bulk_manual_sent_marks_20261029',
  '20261216150000_feedback_staff_delivery_recovery'];

test('staff delivery recovery and current-data status on PostgreSQL, fake Graph only', async (t) => {
  assert.ok(url, 'STAFF_DELIVERY_TEST_DATABASE_URL is required; no silent DB skip');
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(url).hostname), 'disposable local Postgres only');
  const client = new pg.Client({ connectionString: url }); await client.connect();
  const q = async (sql, params = []) => (await client.query(sql, params)).rows;
  const call = async (name, args) => {
    const entries = Object.entries(args);
    const bindings = entries.map(([key], i) => `${key}:=$${i + 1}`).join(',');
    return (await q(`select public.${name}(${bindings}) result`, entries.map(([, v]) => v)))[0].result;
  };
  // Worker clock: claim and the Graph gate run at the frozen dispatch time.
  const rpcAt = (at) => (name, args = {}) => call(name,
    ['feedback_staff_auto_claim', 'feedback_staff_auto_begin_send'].includes(name) ? { ...args, p_now: at } : args);
  const graph = (statuses) => {
    const calls = [];
    return { calls, send: async (mail) => {
      calls.push(mail.toRecipients[0].emailAddress.address);
      return new Response(null, { status: statuses.shift() ?? 202, headers: { 'request-id': 'test-only' } });
    } };
  };
  const transport = (send) => ({ baseUrl: 'https://example.test/', getAccessToken: async () => 'test-only-token',
    send, finishRetryDelaysMs: [0, 0] });
  const activity = async (id, extra = {}) => {
    const data = { row_id: id, activity_season: 'school_2027', activity_type: 'course', activity_family: 'program',
      activity_name: 'פורצות דרך וצועדות קדימה', school: `School ${id}`, grade: 'ח', start_date: '2026-11-17',
      end_date: '2026-11-18', date_1: '2026-11-17', date_2: '2026-11-18', sessions: '2', end_time: '12:00',
      school_contact_id: 7, emp_id: '1501', instructor_assignment_locked: true, ...extra };
    const entries = Object.entries(data);
    await q(`insert into activities(${entries.map(([k]) => k).join(',')}) values(${entries.map((_, i) => `$${i + 1}`).join(',')})`,
      entries.map(([, v]) => v));
  };
  const reset = async () => {
    await q('reset role');
    await q('truncate feedback_staff_auto_attempts,feedback_staff_auto_outbox,feedback_responses,feedback_recipients,feedback_campaigns,course_meeting_cancellations,activities cascade');
    await q("update feedback_staff_auto_control set enabled=true,activation_at='2026-10-01T00:00Z'");
    await q("update contacts_schools set email='selected@school.test' where id=7");
  };
  const outbox = async () => q('select stage,status,last_error,attempts,graph_started_at from feedback_staff_auto_outbox order by stage');
  const status = async () => {
    await q("select set_config('test.uid',$1,false)", [ADMIN]);
    // Compare in the same statement so both paths see one Thursday cutoff.
    const [{ snapshot, original, plans }] = await q(`
      select feedback_staff_delivery_snapshot() snapshot,
        (select json_agg(s order by s.activity_row_id,s.stage) from feedback_staff_auto_status() s) original,
        (select json_agg(p) from feedback_staff_send_plan() p) plans`);
    const ordered = rows => rows.map(row => JSON.stringify(row)).sort();
    assert.deepEqual(ordered(snapshot.delivery), ordered(original || []));
    assert.deepEqual(ordered(snapshot.plan), ordered(plans || []));
    const selected = (original || []).slice(0, 2).map(row => row.activity_row_id);
    const actual = await q('select * from feedback_staff_attention($1::text[])', [selected]);
    assert.deepEqual(ordered(actual), ordered((original || []).filter(row =>
      selected.includes(row.activity_row_id) && ['failed','needs_attention'].includes(row.status))
      .map(({activity_row_id, stage, status}) => ({activity_row_id, stage, status}))));
    return original || [];
  };

  try {
    await q('drop schema if exists public cascade;drop schema if exists private cascade;drop schema if exists auth cascade;create schema public');
    await q(await file('./fixtures/impact-feedback-stub-schema.sql'));
    const original = await file('./impact-feedback-postgres.test.mjs');
    const paths = [...original.match(/const MIGRATIONS = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    for (const path of paths) await q(await file(path));
    for (const name of ['20261009162000_feedback_groups_activity_manager_filter', '20261010193000_feedback_admin_groups_perf',
      '20261010141000_feedback_bilingual_introductions', '20261011210500_feedback_admin_israa_readonly_access',
      '20261012192500_feedback_staff_pre_and_final', '20261012193000_feedback_staff_date_validation_fix',
      '20261012194000_feedback_staff_date_gate_portable_regex'])
      await q(await file(`../supabase/migrations/${name}.sql`));
    await q("alter table activities alter column start_date type date using nullif(start_date,'')::date,alter column end_date type date using nullif(end_date,'')::date");
    for (let n = 1; n <= 35; n++) await q(`alter table activities add column date_${n} date`);
    await q(`alter table activities add column sessions text,add column end_time time;
      create table course_meeting_cancellations(activity_id text,meeting_date date);
      create function public.scheduling_effective_end_time(text,date,time) returns time language sql as $$select $3$$;`);
    for (const name of ['20261012224500_feedback_staff_automation_dry_run_foundation', '20261012230000_feedback_staff_delivery_disabled',
      '20261013034500_feedback_staff_approved_personalized_email', '20261013061500_staff_final_course_completion_from_20261120'])
      await q(await file(`../supabase/migrations/${name}.sql`));
    // Viewer rule from 20261018154000, reduced to the admin path this fixture seeds.
    await q("create or replace function private.feedback_can_view_results() returns boolean language sql stable as 'select private.feedback_can_view()'");
    for (const name of LATER) await q(await file(`../supabase/migrations/${name}.sql`));
    await q("insert into users(user_id,auth_user_id,role,is_active) values('admin',$1,'admin',true)", [ADMIN]);
    await q("insert into contacts_schools(id,contact_name,email) values(7,'רונית','selected@school.test'),(8,'דנה','new@school.test'),(9,'ללא מייל',null),(10,'שגוי','not-an-email')");

    await t.test('optimized batches preserve every eligibility field across timing and grouping boundaries', async () => {
      await reset();
      await activity('A', { date_35: '2026-11-23', sessions: '3' });
      await activity('B', { school: 'School A', date_1: null, date_3: '2026-11-18', sessions: '?' });
      await activity('C', { date_1: null, date_2: null, sessions: '0' });
      await activity('D', { end_time: null, school_contact_id: 10 });
      await activity('E', { start_date: '2027-01-31', end_date: '2027-02-07',
        date_1: '2027-01-31', date_2: '2027-02-07' });
      await q("insert into course_meeting_cancellations values ('A','2026-11-18')");
      const batches = () => q(`select at_time, c.* from unnest(array[
          '2026-11-18 08:00', '2026-11-19 07:59', '2026-11-19 08:00',
          '2026-11-20 08:00', '2026-11-26 08:00', '2027-02-11 08:00'
        ]::timestamp[]) at_time cross join lateral
        feedback_staff_auto_candidates(at_time at time zone 'Asia/Jerusalem') c
        order by at_time, c.group_key, c.stage`);
      const before = await batches();
      assert.ok(before.some(row => row.member_row_ids.length > 1));
      assert.ok(before.some(row => row.status === 'eligible'));
      await q(await file('../supabase/migrations/20261217102117_feedback_read_efficiency.sql'));
      assert.deepEqual(await batches(), before);
      await q(await file('../supabase/migrations/20261230122000_feedback_delivery_snapshot.sql'));
      await q("select set_config('test.uid','',false)");
      await q('set role authenticated');
      await assert.rejects(q('select feedback_staff_delivery_snapshot()'), /feedback_forbidden/);
      await q('set role anon');
      await assert.rejects(q('select feedback_staff_delivery_snapshot()'), /permission denied/);
      await assert.rejects(q("select * from feedback_staff_attention(array['A'])"), /permission denied/);
      await q('reset role');
      await status();
    });

    await t.test('opening and midpoint are prepared and sent exactly once on Thursday 08:00', async () => {
      await reset(); await activity('A');
      assert.equal((await call('feedback_staff_auto_prepare', { p_now: prepareAt })).prepared, 2);
      const fake = graph([]);
      const counts = await runAutomation({ action: 'dispatch', now: new Date(dispatchAt), enabled: true,
        rpc: rpcAt(dispatchAt), transport: transport(fake.send) });
      assert.deepEqual(counts, { accepted: 2, failed: 0, unknown: 0, blocked: 0 });
      assert.equal(fake.calls.length, 2);
      assert.deepEqual((await outbox()).map((o) => o.status), ['accepted', 'accepted']);
      assert.deepEqual(await call('feedback_staff_auto_claim', { p_now: minutesAfter(dispatchAt, 30) }), {});
    });

    await t.test('worker lost BEFORE the Graph gate is provably unsent and is resent once in the same window', async () => {
      await reset(); await activity('A');
      await call('feedback_staff_auto_prepare', { p_now: prepareAt });
      const orphan = await rpcAt(dispatchAt)('feedback_staff_auto_claim'); // worker dies here
      assert.ok(orphan.id);
      // Not yet stale: a live worker may still hold the claim.
      const early = await rpcAt(minutesAfter(dispatchAt, 5))('feedback_staff_auto_claim');
      assert.notEqual(early.id, orphan.id);
      const fake = graph([]);
      assert.equal(await deliverClaim(early, { rpc: rpcAt(minutesAfter(dispatchAt, 5)), ...transport(fake.send) }), 'accepted');
      const later = minutesAfter(dispatchAt, 15);
      const retried = await rpcAt(later)('feedback_staff_auto_claim');
      assert.equal(retried.id, orphan.id);
      assert.notEqual(retried.claim_token, orphan.claim_token);
      assert.equal(await deliverClaim(retried, { rpc: rpcAt(later), ...transport(fake.send) }), 'accepted');
      assert.equal(fake.calls.length, 2); // one email per stage, never two for the orphan
      const history = await q('select result,error from feedback_staff_auto_attempts where outbox_id=$1 order by attempt_no', [orphan.id]);
      assert.deepEqual(history, [{ result: 'failed', error: 'worker_lost_before_graph' }, { result: 'accepted', error: null }]);
      // The old claim can no longer open the gate or record a result.
      assert.deepEqual(await rpcAt(later)('feedback_staff_auto_begin_send', { p_id: orphan.id, p_claim: orphan.claim_token, p_token: orphan.token }), { ready: false });
      assert.deepEqual(await call('feedback_staff_auto_finish', { p_id: orphan.id, p_claim: orphan.claim_token, p_result: 'failed' }), { recorded: false });
    });

    await t.test('worker lost AFTER the Graph gate is unknown and never resent automatically', async () => {
      await reset(); await activity('A');
      await call('feedback_staff_auto_prepare', { p_now: prepareAt });
      const claim = await rpcAt(dispatchAt)('feedback_staff_auto_claim');
      assert.deepEqual(await rpcAt(dispatchAt)('feedback_staff_auto_begin_send', { p_id: claim.id, p_claim: claim.claim_token, p_token: claim.token }), { ready: true });
      // Crash during the Graph call: the outcome cannot be verified.
      const later = minutesAfter(dispatchAt, 15);
      const next = await rpcAt(later)('feedback_staff_auto_claim');
      assert.notEqual(next.id, claim.id);
      const row = (await q('select status,last_error from feedback_staff_auto_outbox where id=$1', [claim.id]))[0];
      assert.deepEqual(row, { status: 'unknown', last_error: 'worker_lost' });
      const nextWeek = '2026-11-26T05:59:00Z';
      await call('feedback_staff_auto_prepare', { p_now: nextWeek });
      assert.equal((await q("select count(*)::int n from feedback_staff_auto_outbox where stage=$1 and status='pending'", [claim.stage]))[0].n, 0);
      assert.equal((await q("select count(*)::int n from feedback_staff_auto_outbox where id=$1 and status='unknown'", [claim.id]))[0].n, 1);
    });

    await t.test('an orphan found only after the window keeps its real failure cause, never "source changed"', async () => {
      await reset(); await activity('A');
      await call('feedback_staff_auto_prepare', { p_now: prepareAt });
      const orphan = await rpcAt(minutesAfter(dispatchAt, 55))('feedback_staff_auto_claim');
      const friday = '2026-11-20T06:20:00Z'; // weekly opening cohort is closed on Friday
      await rpcAt(friday)('feedback_staff_auto_claim');
      const row = (await q('select status,last_error from feedback_staff_auto_outbox where id=$1', [orphan.id]))[0];
      assert.deepEqual(row, { status: 'failed', last_error: 'worker_lost_before_graph' });
    });

    await t.test('Graph 429 is retried after five minutes, at most three claims, and is never a duplicate', async () => {
      await reset(); await activity('A', { date_2: null, sessions: '1' }); // opening only due
      await q("delete from activities where row_id<>'A'");
      await call('feedback_staff_auto_prepare', { p_now: prepareAt });
      await q("delete from feedback_staff_auto_outbox where stage<>'pre'");
      const fake = graph([429, 429, 429]);
      for (let attempt = 1; attempt <= 3; attempt++) {
        const at = minutesAfter(dispatchAt, attempt * 6);
        const claim = await rpcAt(at)('feedback_staff_auto_claim');
        assert.ok(claim.id, `claim ${attempt}`);
        assert.equal(await deliverClaim(claim, { rpc: rpcAt(at), ...transport(fake.send) }), 'failed');
        const row = (await q('select status,last_error,send_after>now() future from feedback_staff_auto_outbox where id=$1', [claim.id]))[0];
        if (attempt < 3) {
          assert.deepEqual(row, { status: 'pending', last_error: 'graph_http_429', future: true });
          // Fast-forward the fake clock past the 5-minute back-off.
          await q("update feedback_staff_auto_outbox set send_after=$2 where id=$1", [claim.id, at]);
        } else {
          assert.equal(row.status, 'failed');
        }
      }
      assert.equal(fake.calls.length, 3);
      assert.deepEqual(await rpcAt(minutesAfter(dispatchAt, 40))('feedback_staff_auto_claim'), {});
    });

    await t.test('a lost begin_send acknowledgement never calls Graph and is retried', async () => {
      await reset(); await activity('A');
      await call('feedback_staff_auto_prepare', { p_now: prepareAt });
      await q("delete from feedback_staff_auto_outbox where stage<>'pre'");
      const flaky = async (name, args = {}) => {
        const result = await rpcAt(dispatchAt)(name, args);
        if (name === 'feedback_staff_auto_begin_send') throw new Error('TimeoutError'); // committed, response lost
        return result;
      };
      const fake = graph([]);
      const claim = await rpcAt(dispatchAt)('feedback_staff_auto_claim');
      assert.equal(await deliverClaim(claim, { rpc: flaky, ...transport(fake.send) }), 'failed');
      assert.equal(fake.calls.length, 0);
      await q("update feedback_staff_auto_outbox set send_after=$1", [dispatchAt]);
      const retry = await rpcAt(minutesAfter(dispatchAt, 6))('feedback_staff_auto_claim');
      assert.equal(retry.id, claim.id);
      assert.equal(await deliverClaim(retry, { rpc: rpcAt(minutesAfter(dispatchAt, 6)), ...transport(fake.send) }), 'accepted');
      assert.equal(fake.calls.length, 1);
    });

    await t.test('a rejected recipient is retried only after its email is corrected', async () => {
      await reset(); await activity('A');
      await call('feedback_staff_auto_prepare', { p_now: prepareAt });
      await q("delete from feedback_staff_auto_outbox where stage<>'mid'");
      const fake = graph([400]);
      const claim = await rpcAt(dispatchAt)('feedback_staff_auto_claim');
      assert.equal(await deliverClaim(claim, { rpc: rpcAt(dispatchAt), ...transport(fake.send) }), 'failed');
      const nextWeek = '2026-11-26T05:59:00Z';
      await call('feedback_staff_auto_prepare', { p_now: nextWeek });
      assert.equal((await q("select status from feedback_staff_auto_outbox where id=$1", [claim.id]))[0].status, 'failed');
      await q("update contacts_schools set email='fixed@school.test' where id=7");
      await call('feedback_staff_auto_prepare', { p_now: nextWeek });
      const row = (await q("select status,recipient_email from feedback_staff_auto_outbox where id=$1", [claim.id]))[0];
      assert.deepEqual(row, { status: 'pending', recipient_email: 'fixed@school.test' });
    });

    await t.test('status separates current contact data from delivery history and drops corrected alerts', async () => {
      await reset();
      await activity('OK');
      await activity('NO_CONTACT', { school_contact_id: null, school: 'School NC' });
      await activity('NO_EMAIL', { school_contact_id: 9, school: 'School NE' });
      await activity('BAD_EMAIL', { school_contact_id: 10, school: 'School BE' });
      let rows = await status();
      const get = (id, stage) => rows.find((r) => r.activity_row_id === id && r.stage === stage);
      assert.deepEqual(get('NO_CONTACT', 'pre'), { activity_row_id: 'NO_CONTACT', stage: 'pre', status: 'needs_attention',
        reason: 'missing_selected_contact_after_deadline', data_issue: 'missing_selected_contact' });
      assert.equal(get('NO_EMAIL', 'mid').reason, 'missing_contact_email');
      assert.equal(get('BAD_EMAIL', 'mid').reason, 'invalid_contact_email');
      assert.equal(get('BAD_EMAIL', 'mid').data_issue, 'invalid_contact_email');
      assert.equal(get('OK', 'mid').data_issue, null);

      // A cancellation that only recorded a contact change is not a live alert
      // once the selected contact is corrected.
      await q(`insert into feedback_staff_auto_outbox(group_key,stage,activity_row_id,member_row_ids,program_key,contact_id,
        recipient_email,eligibility_at,send_after,status,last_error)
        select 'g-legacy','mid','NO_EMAIL',array['NO_EMAIL'],'p',9,'x@x.test',now(),now(),'cancelled','selected_contact_changed'`);
      await q("update contacts_schools set email='late@school.test' where id=9");
      await q("update activities set school_contact_id=8 where row_id='NO_CONTACT'");
      rows = await status();
      assert.equal(get('NO_EMAIL', 'mid').data_issue, null);
      assert.notEqual(get('NO_EMAIL', 'mid').reason, 'selected_contact_changed');
      assert.notEqual(get('NO_EMAIL', 'mid').reason, 'missing_contact_email');
      assert.equal(get('NO_CONTACT', 'pre').reason, 'opening_window_elapsed');

      // Real delivery history is preserved next to the current data.
      await q(`insert into feedback_staff_auto_outbox(group_key,stage,activity_row_id,member_row_ids,program_key,contact_id,
        recipient_email,eligibility_at,send_after,status,last_error,graph_started_at)
        values('g-unknown','mid','OK',array['OK'],'p',7,'selected@school.test',now(),now(),'unknown','worker_lost',now()),
              ('g-failed','mid','BAD_EMAIL',array['BAD_EMAIL'],'p',10,'not-an-email',now(),now(),'failed','graph_http_400',now())`);
      rows = await status();
      assert.deepEqual([get('OK', 'mid').status, get('OK', 'mid').reason], ['needs_attention', 'worker_lost']);
      assert.deepEqual([get('BAD_EMAIL', 'mid').status, get('BAD_EMAIL', 'mid').reason, get('BAD_EMAIL', 'mid').data_issue],
        ['failed', 'graph_http_400', 'invalid_contact_email']);
    });

    await t.test('an already answered stage is reported as answered, not as a contact alert', async () => {
      await reset(); await activity('ANSWERED');
      await call('feedback_staff_auto_prepare', { p_now: prepareAt });
      await q("delete from feedback_staff_auto_outbox where stage<>'pre'");
      const claim = await rpcAt(dispatchAt)('feedback_staff_auto_claim'); // creates the campaign and personal link
      assert.ok(claim.id);
      await call('feedback_staff_auto_finish', { p_id: claim.id, p_claim: claim.claim_token, p_result: 'failed',
        p_http_status: 403, p_error: 'graph_http_403' });
      const campaign = (await q("select id from feedback_campaigns where activity_row_id='ANSWERED' and stage='pre'"))[0];
      assert.ok(campaign?.id);
      // Answered after a manual share; the contact email was later removed.
      await q(`insert into feedback_responses(campaign_id,template_version_id,client_submission_id)
        select id,template_version_id,gen_random_uuid() from feedback_campaigns where id=$1`, [campaign.id]);
      await q("update activities set school_contact_id=9 where row_id='ANSWERED'");
      const row = (await status()).find((r) => r.activity_row_id === 'ANSWERED' && r.stage === 'pre');
      assert.deepEqual([row.status, row.reason], ['answered', 'already_answered']);
    });
  } finally {
    await client.end();
  }
});
