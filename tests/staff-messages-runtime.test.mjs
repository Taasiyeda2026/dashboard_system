import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const popupRuntime = await readFile(new URL('../frontend/src/staff-message-popup-runtime.js', import.meta.url), 'utf8');
const priorityRuntime = await readFile(new URL('../frontend/src/popup-priority-runtime.js', import.meta.url), 'utf8');
const adminRuntime = await readFile(new URL('../frontend/src/admin-messages-runtime.js', import.meta.url), 'utf8');
const cardRuntime = await readFile(new URL('../frontend/src/admin-messages-card-runtime.js', import.meta.url), 'utf8');
const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const sw = await readFile(new URL('../frontend/sw.js', import.meta.url), 'utf8');
const migration = await readFile(new URL('../supabase/migrations/20260823061500_add_staff_messages.sql', import.meta.url), 'utf8');
const recipientMigration = await readFile(new URL('../supabase/migrations/20260823064000_add_staff_message_recipient_selection.sql', import.meta.url), 'utf8');

test('admin management hub gets a Messages card that is admin-only', () => {
  assert.match(cardRuntime, /<strong>הודעות<\/strong>/);
  assert.match(cardRuntime, /יצירה ותזמון הודעות לעובדים/);
  assert.match(cardRuntime, /toLowerCase\(\) === 'admin'/);
  assert.match(cardRuntime, /admin-management-grid/);
  assert.match(cardRuntime, /openAdminMessagesManager/);
});

test('admin message form stays simple and supports selected employees', () => {
  assert.match(adminRuntime, /כותרת/);
  assert.match(adminRuntime, /תוכן ההודעה/);
  assert.match(adminRuntime, /חד־פעמית/);
  assert.match(adminRuntime, /כל חודש/);
  assert.match(adminRuntime, /שעה/);
  assert.match(adminRuntime, /חשיבות/);
  assert.match(adminRuntime, />כל העובדים ללא מדריכים<\/option>/);
  assert.match(adminRuntime, />בחירת עובדים<\/option>/);
  assert.match(adminRuntime, /from\(PROFILE_TABLE\)/);
  assert.match(adminRuntime, /\.neq\('role', 'instructor'\)/);
  assert.match(adminRuntime, /recipient_user_ids/);
  assert.match(adminRuntime, /יש לבחור לפחות עובד אחד/);
  assert.match(adminRuntime, /רגילה/);
  assert.match(adminRuntime, /חשובה/);
  assert.match(adminRuntime, /קריטית/);
});

test('employees only see title, body and an approval button', () => {
  assert.match(popupRuntime, /staff-message-popup-title/);
  assert.match(popupRuntime, /staff-message-popup-text/);
  assert.match(popupRuntime, />אישור<\/button>/);
  assert.doesNotMatch(popupRuntime, /data-message-edit/);
  assert.match(popupRuntime, /role !== 'instructor'/);
});

test('selected employee messages are filtered for the signed-in user', () => {
  assert.match(popupRuntime, /function messageTargetsUser/);
  assert.match(popupRuntime, /audience === 'all_non_instructors'/);
  assert.match(popupRuntime, /audience !== 'selected_users'/);
  assert.match(popupRuntime, /recipient_user_ids/);
  assert.match(popupRuntime, /filter\(\(message\) => messageTargetsUser\(message, authUserId\)\)/);
  assert.match(recipientMigration, /recipient_user_ids uuid\[\]/i);
  assert.match(recipientMigration, /audience in \('all_non_instructors', 'selected_users'\)/i);
  assert.match(recipientMigration, /auth\.uid\(\)\) = any\(recipient_user_ids\)/i);
});

test('overdue messages queue in priority then scheduled-time order', () => {
  assert.match(popupRuntime, /IMPORTANCE_RANK/);
  assert.match(popupRuntime, /importanceDiff/);
  assert.match(popupRuntime, /a\.dueAt\.localeCompare\(b\.dueAt\)/);
  assert.match(popupRuntime, /for \(const item of pending\)/);
  assert.match(popupRuntime, /messageOccurrenceDates/);
  assert.match(popupRuntime, /scheduleType !== 'monthly'/);
});

test('acknowledgements are per user, message and occurrence', () => {
  assert.match(migration, /primary key \(message_id, user_id, occurrence_date\)/i);
  assert.match(popupRuntime, /message_id: item\.message\.id/);
  assert.match(popupRuntime, /user_id: authUserId/);
  assert.match(popupRuntime, /occurrence_date: item\.occurrenceDate/);
});

test('Supabase tables use RLS and explicit Data API grants', () => {
  assert.match(migration, /alter table public\.staff_messages enable row level security/i);
  assert.match(migration, /alter table public\.staff_message_acknowledgements enable row level security/i);
  assert.match(migration, /grant select, insert, update, delete on table public\.staff_messages to authenticated/i);
  assert.match(migration, /grant select, insert on table public\.staff_message_acknowledgements to authenticated/i);
  assert.match(recipientMigration, /create policy "staff messages read"/i);
  assert.match(recipientMigration, /not in \('', 'instructor'\)/);
});

test('blocking popup order is birthday then Gefen then admin messages', () => {
  assert.match(priorityRuntime, /POPUP_PRIORITY = Object\.freeze\(\['birthday', 'gefen', 'admin'\]\)/);
  assert.match(priorityRuntime, /ensureBirthdayTurnFinished/);
  assert.match(priorityRuntime, /ensureGefenTurnFinished/);
  assert.match(priorityRuntime, /import\('\.\/birthday-popup\.js'\)/);
  assert.match(priorityRuntime, /gefen_start_reminder_acknowledgements/);
  assert.match(priorityRuntime, /\.gefen-start-reminder-overlay/);
  assert.match(priorityRuntime, /\.staff-message-popup-overlay/);
  assert.match(priorityRuntime, /const GEFEN_SEASON = 'school_2027'/);
  assert.match(priorityRuntime, /\.eq\('activity_season', GEFEN_SEASON\)/);
  assert.doesNotMatch(priorityRuntime, /startDate\.startsWith/);

  const coordinatorIndex = indexHtml.indexOf('popup-priority-runtime.js?v=');
  const gefenIndex = indexHtml.indexOf('gefen-start-reminder-runtime.js?v=');
  const staffIndex = indexHtml.indexOf('staff-message-popup-runtime.js?v=');
  assert.ok(coordinatorIndex >= 0 && coordinatorIndex < gefenIndex);
  assert.ok(gefenIndex >= 0 && gefenIndex < staffIndex);
});

test('staff message polling pauses in hidden tabs and resumes on focus', () => {
  assert.match(popupRuntime, /if \(document\.visibilityState === 'hidden'\) return null/);
  assert.match(popupRuntime, /setInterval\(\(\) => checkStaffMessages\(\)/);
  assert.match(popupRuntime, /visibilitychange/);
  assert.match(popupRuntime, /addEventListener\('focus', scheduleCheck\)/);
});

test('staff message runtimes are loaded and cache is bumped', () => {
  assert.match(indexHtml, /admin-messages-card-runtime\.js\?v=/);
  assert.match(cardRuntime, /admin-messages-runtime\.js\?v=20260823-v2/);
  assert.match(indexHtml, /popup-priority-runtime\.js\?v=/);
  assert.match(indexHtml, /staff-message-popup-runtime\.js\?v=20261230-due-bodies-v1/);
  assert.ok(Number(sw.match(/const CACHE_VERSION = (\d+)/)?.[1]) >= 2355);
});

test('popup reads bodies only for due messages and rechecks receipts before display', async () => {
  const { runInNewContext } = await import('node:vm');
  const calls = [];
  const owner = 'staff-a';
  const message = { id: 'm1', schedule_type: 'once', scheduled_date: '2020-01-01', receipts: [] };
  const ack = { occurrence_date: '2020-01-01' };
  let rows = [];
  const supabase = { from(table) {
    assert.equal(table, 'staff_messages');
    const read = { data: rows.shift(), select(fields) { calls.push(fields); return this; },
      eq(field, value) { if (field === 'receipts.user_id') assert.equal(value, owner); return this; },
      in(field, ids) { assert.equal(field, 'id'); assert.deepEqual([...ids], ['m1']); return this; } };
    return read;
  } };
  const load = runInNewContext(popupRuntime.slice(popupRuntime.indexOf('const MESSAGE_TABLE'), popupRuntime.indexOf('async function checkStaffMessages')) + '\nloadPendingMessages', { supabase });
  const received = { ...message, receipts: [ack] };
  rows = [[received, { ...message, id: 'other', audience: 'selected_users', recipient_user_ids: ['staff-b'] }]];
  assert.equal((await load(owner)).length, 0);
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0], /body|title/);
  rows = [[message], [received]];
  assert.equal((await load(owner)).length, 0);
  assert.match(calls.at(-1), /title,body/);
  rows = [[message], [{ ...message, body: 'current' }]];
  assert.equal((await load(owner))[0].message.body, 'current');
});

test('archived summer 2026 navigation installs no polling or subscriptions', async () => {
  const { runInNewContext } = await import('node:vm');
  const src = await readFile(new URL('../frontend/src/summer-feedback-instructor-card.js', import.meta.url), 'utf8');
  const deny = () => assert.fail('archived cycle must stay idle');
  runInNewContext(src.replace(/^import .*$/gm, '').replaceAll('export function', 'function'), {
    document: { getElementById: () => true, addEventListener: deny }, window: { setInterval: deny },
    MutationObserver: class { observe() { deny(); } }, supabase: { from: deny, auth: { onAuthStateChange: deny } }
  });
});
