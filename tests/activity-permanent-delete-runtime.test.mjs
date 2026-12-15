import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { removeActivity, describeImpact } from '../frontend/src/activity-removal.js';

test('direct removal requires confirmation and sends the reason to the reversible archive', async () => {
  const calls = [];
  const api = {
    activityRemovalImpact: async () => ({links:['attendance_records']}),
    deleteActivity: async (...args) => calls.push(args)
  };
  const button = {};
  const previous = globalThis.window;
  try {
    globalThis.window = {prompt:()=> ' reason ',confirm:()=>false};
    assert.equal(await removeActivity({api,button,rowId:'A'}),false);
    assert.deepEqual(calls,[]);
    window.confirm=()=>true;
    assert.equal(await removeActivity({api,button,rowId:'A'}),true);
    assert.deepEqual(calls,[['A','reason']]);
  } finally { globalThis.window=previous; }
});

test('read-only historical activities continue to use the existing mutation guard', async () => {
  const source = await readFile(new URL('../frontend/src/screens/shared/bind-activity-edit-form.js',import.meta.url),'utf8');
  assert.match(source,/isActivityMutationBlocked\(\{[\s\S]*activityPeriod:[\s\S]*activitySeason:/);
  assert.match(source,/if \(removalButton\)[\s\S]*if \(blockReadOnlyActivityMutation\(form, appState\)\) return;[\s\S]*removeActivity\(/);
});

test('removal warns that sent coordination and approvals remain available for audit', () => {
  const message=describeImpact({links:['finance_transaction_account_lines','activity_coordination_dispatch_items']});
  assert.match(message,/אישורים, נוכחות ונתוני כספים קיימים יישמרו/);
  assert.match(message,/מסמכי תיאום והיסטוריית השליחה יישמרו/);
  assert.match(message,/אינה מבטלת הודעה שכבר נשלחה לבית הספר/);
  assert.match(message,/חשבונות עסקה/);
});
