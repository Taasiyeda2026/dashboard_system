import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { removeActivity, describeImpact } from '../frontend/src/activity-removal.js';

test('one explicit deletion per drawer action, with a required reason', async () => {
  const calls = [];
  const api = {
    activityRemovalImpact: async () => ({links:['attendance_records']}),
    deleteActivity: async (...args) => calls.push(args)
  };
  const button = {};
  const previous = globalThis.document;
  let close;
  const input = {}, submit = {};
  const dialog = {
    style:{}, setAttribute(){}, showModal(){}, remove(){},
    querySelector: selector => selector === 'textarea' ? input : selector === 'p' ? {} : submit,
    addEventListener: (_,fn) => { close = fn; }
  };
  const remove = () => removeActivity({api,button,rowId:'A'});
  try {
    globalThis.document = {createElement:()=>dialog,body:{append(){}}};
    for (const action of ['cancel','','delete']) {
      const result = remove();
      assert.equal(await remove(),false);
      input.value = '   ';
      input.oninput();
      assert.equal(submit.disabled,true);
      input.value = ' reason ';
      input.oninput();
      assert.equal(submit.disabled,false);
      assert.deepEqual(calls,[]);
      dialog.returnValue = action;
      close();
      assert.equal(await result,action==='delete');
      assert.equal(button.disabled,false);
    }
    assert.deepEqual(calls,[['A','reason']]);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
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
