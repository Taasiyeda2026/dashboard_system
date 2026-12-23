import test from 'node:test';
import assert from 'node:assert/strict';
import { toggleSubmission, selectedCodes, visibleEntries, questionState, revise } from '../frontend/src/gefen-tender/ministry-records.js';
import { renderMinistry } from '../frontend/src/gefen-tender/ministry-ui.js';
import { packageFiles } from '../frontend/src/gefen-tender/ministry-export.js';

test('only selected questionnaires appear and switching does not discard data', () => {
  for (const code of [105,112,114,708,709]) {
    const p = { associations: [{code, status:'בתוקף', questions:[{id:'old',answer:'keep'}]}], final_answers:{approved:true} };
    const render = payload => renderMinistry({payload}, [], code, String);
    assert.equal(render(p), '');
    const active = toggleSubmission(p, code);
    const q = visibleEntries(active, code)[0];
    const draft = revise(active, q, {answer:'תשובה'});
    assert.match(render(draft), /data-legend/);
    assert.equal((render(draft).match(/data-jump=/g)||[]).length,visibleEntries(draft,code).length);
    const off = toggleSubmission(draft,code);
    assert.equal(render(off),'');
    assert.equal(off.associations[0].status,'בתוקף');
    assert.deepEqual(off.associations[0].questions,p.associations[0].questions);
    assert.deepEqual(off.final_answers,p.final_answers);
    assert.deepEqual(toggleSubmission(off,code),draft);
    assert.equal(draft.associations[0].status,'בתוקף');
    assert.equal(draft.associations[0].validity,p.associations[0].validity);
  }
});
test('historical STEM does not select 709 or consume quota',async () => {
  const payload = {associations:[{code:706,status:'להגיש'}]};
  assert.deepEqual(selectedCodes(payload),[]);
  const files = await packageFiles([{kind:'program',id:'p',title:'בדיקה',payload}]);
  assert.ok(Object.keys(files).every(k=>!k.includes('מסגרות')));
  assert.equal(visibleEntries(payload,'stem').length,19);
  assert.equal(new Set(visibleEntries(payload,'stem').map(q=>q.chapter)).size,6);
});
test('question status distinguishes missing evidence, drafts and approvals',()=>{
  const q = {required:true, answer:'',evidence:''};
  assert.equal(questionState(q),'חסרה');
  assert.equal(questionState({...q, answer:'x',gap:'חריגה'}),'חלקית');
  assert.equal(questionState({...q, answer:'x'}),'מלאה');
  assert.equal(questionState({...q, answer:'x',attachment:'חובה'}),'מסמך חסר');
  assert.equal(questionState({...q, answer:'x',approved:true}),'מאושרת');
});

test('deselecting an existing renewal keeps its original status and validity', () => {
  const p={associations:[{code:112,status:'חידוש / תוכנית חדשה',validity:'תשפ״ז',questions:[]}]};
  const off=toggleSubmission(p,112);
  assert.deepEqual(selectedCodes(off),[]);
  assert.equal(off.associations[0].status,p.associations[0].status);
  assert.equal(off.associations[0].validity,p.associations[0].validity);
  assert.deepEqual(selectedCodes(toggleSubmission(off,112)),[112]);
});
