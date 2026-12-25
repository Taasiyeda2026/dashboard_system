import test from 'node:test';
import assert from 'node:assert/strict';
import { preparationRows, preparationAssociations, explicitSelection, explicitlySelected, exportScopes, currentApprovals, decisionState, setDecision, decisionCounts, decisionError, treatmentTypes, treatmentType, treatmentMetrics } from './preparation-plan.js';
const row=(id,number,associations=[],archive_2027=false)=>({id,kind:'program',title:id,payload:{number,associations,archive_2027}});
test('approved plan has 19 distinct programs and six rights-only entries',()=>{
 const rows=preparationRows([]);
 assert.equal(rows.filter(x=>x.group!=='rights').length,19);
 assert.equal(rows.filter(x=>x.group==='rights').length,6);
 assert.equal(new Set(rows.map(x=>x.id)).size,25);
});
test('renaming and archive flags do not duplicate or substitute identities',()=>{
 const old=row('p-67861',67861), google=row('p-new-google-ai',null), bio=row('p-new-bio-advanced-innovation-lab',null,[],true);
 const active=preparationRows([old,google,bio]);
 assert.equal(active.find(x=>x.id==='3604').row,null);
 assert.equal(active.find(x=>x.id===google.id).row,google);
 assert.equal(active.some(x=>x.id===bio.id),false);
 assert.deepEqual(preparationRows([old,google,bio],true).map(x=>x.id),['67861',bio.id]);
});
test('preparation does not mark proposed or old statuses selected',()=>{
 const p=row('p-960',960,[{code:112,status:'חידוש / תוכנית חדשה',questions:[{answer:'existing'}]}]);
 const scopes=preparationAssociations(p);
 assert.equal(scopes.length,0);
 const next=explicitSelection(p.payload,112);
 assert.equal(next.associations[0].submission_selected,true);
 assert.deepEqual(next.associations[0].questions,p.payload.associations[0].questions);
 assert.equal(explicitlySelected(explicitSelection(next,112).associations[0]),false);
 assert.equal(p.payload.associations[0].submission_selected,undefined);
});
test('bulk export excludes legacy selections, archived duplicates and unsupported templates',()=>{
 const p=row('p-960',960,[{code:112,status:'להגיש'},{code:114,submission_selected:true},{code:706,submission_selected:true},{code:116,submission_selected:true}]);
 assert.deepEqual(exportScopes(p,'selected'),[114]);
 assert.deepEqual(exportScopes(p,'draft'),[114]);
 assert.deepEqual(exportScopes(p,'selected',112),[]);
 assert.deepEqual(exportScopes(p,'draft',112),[]);
 assert.deepEqual(exportScopes(row('p-67861',67861,[{code:112,submission_selected:true}]),'selected'),[]);
 assert.deepEqual(exportScopes(row('p-2639',2639,[{code:112,submission_selected:true}]),'draft'),[]);
});

test('verified approvals are independent of submission choices',()=>{
 const p=row('p-13990',13990,[{code:112,status:'חידוש / תוכנית חדשה',validity:'תשפ״ז',questions:[{answer:'preserved'}]}]);
 p.payload.verified_current_approvals={items:[{code:112,validity:'תשפ״ז'}]};
 assert.deepEqual(currentApprovals(p),[{code:112,validity:'תשפ״ז'}]);
 assert.equal(preparationAssociations(p).length,0);
 assert.equal(p.payload.associations[0].questions[0].answer,'preserved');
});
test('recommendations do not grant approval or generate draft scopes',()=>{
 const p=row('p-960',960,[{code:112,status:'להגיש',questions:[{answer:'existing'}]}]);
 const entry=preparationRows([p]).find(x=>x.id==='960');
 assert.deepEqual(entry.codes,[112]);
 assert.equal(entry.route,'חריגה בעדיפות');
 assert.deepEqual(preparationAssociations(p),[]);
 assert.deepEqual(exportScopes(p,'draft'),[]);
});

test('exception preparation and sent status do not open questionnaires or consume regular quota',()=>{
 const p=row('p-960',960,[{code:112,status:'היסטורי',questions:[{answer:'keep'}]}]);
 for(const decision of ['exception_prepare','exception_sent','exception_approved','not_submit','']) {
   p.payload=setDecision(p.payload,112,decision);
   assert.equal(decisionState(p.payload.associations[0]),decision);
   assert.equal(preparationAssociations(p).length,decision==='exception_approved'?1:0);
   assert.equal(decisionCounts([p]).regular,0);
   assert.equal(p.payload.associations[0].questions[0].answer,'keep');
 }
});
test('regular quota counts proposals, excludes exceptions and respects changes to existing choices',()=>{
 const ids=[960,46091,13990,75021,75028];
 const selected=ids.map(id=>row('p-'+id,id,[{code:112,submission_selected:true}]));
 const sixth=row('p-75024',75024);
 assert.equal(decisionCounts(selected).regular,5);
 assert.ok(decisionError(selected,sixth,105,'regular'));
 assert.equal(decisionError(selected,selected[0],112,'regular'),'');
 assert.equal(decisionError(selected,selected[0],112,'exception_prepare'),'');
 const p=row('p-960',960,[{code:112,submission_decision:'exception_sent',submission_selected:false}]);
 assert.ok(decisionError([p],p,112,'regular'));
 assert.ok(decisionError([],sixth,105,'exception_prepare'));
});
test('frame decision counts unique frame codes without consuming regular quota',()=>{
 const a=row('p-57651',57651,[{code:709,submission_decision:'frame',submission_selected:true}]);
 const b=row('p-53828',53828);
 assert.equal(decisionCounts([a]).regular,0);
 assert.equal(decisionCounts([a]).frames,1);
 assert.equal(decisionError([a],b,709,'frame'),'');
 assert.ok(decisionError([a],b,708,'frame'));
});

test('six treatment counters classify each candidate once, without including archives or submission decisions',()=>{
 const archive=row('p-52279',52279);
 const p=row('p-960',960,[{code:112,submission_selected:true}]);
 const plan=preparationRows([archive,p]);
 assert.deepEqual(treatmentMetrics(plan).map(x=>x.label),treatmentTypes);
 assert.deepEqual(treatmentMetrics(plan).map(x=>x.count),[8,3,6,2,6,0]);
 assert.equal(treatmentType(plan.find(x=>x.id==='3604')),'חידוש אישור');
 assert.equal(treatmentType(plan.find(x=>x.id==='p-new-ai-innovation-lab')),'הגשה חדשה');
 assert.equal(treatmentType(plan.find(x=>x.id==='2639')),'עדכון אישור');
 assert.equal(treatmentType(preparationRows([archive,p],true)[0]),'');
 assert.equal(treatmentMetrics(plan).reduce((sum,x)=>sum+x.count,0),25);
 assert.deepEqual(treatmentMetrics(preparationRows([])),treatmentMetrics(plan));
});
