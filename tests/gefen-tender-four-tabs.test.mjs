import test from 'node:test';
import assert from 'node:assert/strict';
import { toggleSubmission, selectedCodes, entries, visibleEntries, questionState, revise, progress } from '../frontend/src/gefen-tender/ministry-records.js';
import { renderMinistry } from '../frontend/src/gefen-tender/ministry-ui.js';
import { workspaceReadiness, requiresSubmission, currentAssessment } from '../frontend/src/gefen-tender/workspace-readiness.js';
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
    const expected = [105,114].includes(code) ? entries(draft,code) : visibleEntries(draft,code);
    assert.equal((render(draft).match(/data-jump=/g)||[]).length,expected.length);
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

test('submission decision is consistent in readiness and selection', () => {
  const p={associations:[{code:112,status:'בתוקף',validity:'תשפ״ח'}]};
  const on=toggleSubmission(p,112);
  assert.equal(requiresSubmission(on.associations[0]),true);
  assert.equal(requiresSubmission(toggleSubmission(on,112).associations[0]),false);
  assert.equal(workspaceReadiness({kind:'program',payload:on}).complianceVerified,false);
});
test('missing STEM mapping remains an explicit gap and does not block draft export',async()=>{
 const row={kind:'program',id:'p',title:'בדיקה',payload:{associations:[{code:706,status:'להגיש'}]}};
 const files=await packageFiles([row]);
 assert.ok(Object.keys(files).some(k=>k.includes('/STEM/')));
 assert.ok(Object.keys(files).some(k=>k.includes('דוח חוסרים')));
 assert.match(renderMinistry(row,[],'stem',String),/מיפוי לתבנית חדשה טרם אומת/);
});
test('explicitly excluded submission is not exported',async()=>{
 const row={kind:'program',id:'p',title:'בדיקה',payload:{associations:[{code:112,status:'להגיש',submission_selected:false}]}};
 await assert.rejects(packageFiles([row],undefined,'p',112),/אין הצעות שנבחרו/);
});

test('105 and 114 display every official question but only require STEM when selected', () => {
  for (const [code,total,required] of [[105,45,42],[114,42,39]]) {
    const p = toggleSubmission({},code);
    const association = p.associations[0];
    const qs = entries(p,code);
    assert.equal(qs.length,total);
    assert.equal((renderMinistry({payload:p},[],code,String).match(/data-jump=/g)||[]).length,total);
    assert.equal(progress(qs).total,required);
    assert.equal(currentAssessment(association,p).total,required);
    assert.equal(qs.find(q=>q.key==='stem').gap,'רשות');
    const selector = qs.find(q => ['domain','tech'].includes(q.key));
    assert.equal(selector.number,code===114 ? 2 : 1);
    const selected = revise(p,selector,{answer:'STEM'});
    assert.equal(progress(entries(selected,code)).total,required+1);
    assert.equal(currentAssessment(association,selected).total,required+1);
    assert.equal(entries(selected,code).find(q=>q.key==='stem').gap,'חסר');
    assert.equal(progress(entries(revise(selected,entries(selected,code).find(q=>q.id===selector.id),{answer:''}),code)).total,required);
  }
});
