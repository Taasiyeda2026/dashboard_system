import test from 'node:test';
import assert from 'node:assert/strict';
import { preparationRows, preparationAssociations, explicitSelection, explicitlySelected, exportScopes, currentApprovals, decisionState, setDecision, decisionCounts, decisionError, treatmentTypes, treatmentType, treatmentOptions, setTreatmentType, treatmentMetrics, programWorkTitle, registrationDecision, setRegistrationDecision, submissionChoice, submissionChoiceOptions, setSubmissionChoice, unscopedDecision, setUnscopedDecision, recommendedScopeGroups, recommendedScope, recommendedSubmissionCodes, setRecommendedScope, hasHistoricalStem, isDecisionLocked, canLockDecision, setDecisionLock, isHiddenTenderProgram } from './preparation-plan.js';
const row=(id,number,associations=[],archive_2027=false)=>({id,kind:'program',title:id,payload:{number,associations,archive_2027}});
test('working plan shows 18 distinct programs and three rights-only entries',()=>{
 const rows=preparationRows([]);
 assert.equal(rows.filter(x=>x.group!=='rights').length,18);
 assert.equal(rows.filter(x=>x.group==='rights').length,3);
 assert.equal(new Set(rows.map(x=>x.id)).size,21);
});
test('renaming and archive flags do not duplicate or substitute identities',()=>{
 const old=row('p-67861',67861), google=row('p-new-google-ai',null), bio=row('p-new-bio-advanced-innovation-lab',null,[],true);
 const active=preparationRows([old,google,bio]);
 assert.equal(active.find(x=>x.id==='3604').row,null);
 assert.equal(active.some(x=>x.id===google.id),false);
 assert.equal(isHiddenTenderProgram(google),true);
 assert.equal(active.some(x=>x.id===bio.id),false);
 assert.deepEqual(preparationRows([old,google,bio],true).map(x=>x.id),['67861']);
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
 assert.equal(decisionError(selected,sixth,105,'regular'),'');
 const eight=[...selected,...[75024,75030,75031].map(id=>row('p-'+id,id,[{code:105,submission_decision:'regular',submission_selected:true}]))];
 assert.equal(decisionCounts(eight).regular,8);
 assert.ok(decisionError(eight,row('p-3604',3604),112,'regular'));
 assert.equal(decisionError(eight,eight[5],105,'regular'),'');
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
 assert.deepEqual(treatmentMetrics(plan).map(x=>x.count),[7,3,5,2,3,1]);
 assert.equal(treatmentType(plan.find(x=>x.id==='3604')),'חידוש אישור');
 assert.equal(treatmentType(plan.find(x=>x.id==='p-new-innovation-lab')),'הגשה חדשה');
 assert.equal(treatmentType(plan.find(x=>x.id==='2639')),'עדכון אישור');
 assert.equal(treatmentType(preparationRows([archive,p],true)[0]),'');
 assert.equal(treatmentMetrics(plan).reduce((sum,x)=>sum+x.count,0),21);
 assert.deepEqual(treatmentMetrics(preparationRows([])),treatmentMetrics(plan));
});

test('approved working names are independent from original titles and identifiers',()=>{
 const names={'57651':'ממציאים בחלל – SPIN OFF','6089':'ביומימיקרי – טכנולוגיה בהשראת הטבע','53828':'ביומימיקרי מתקדם – הנדסה בהשראת הטבע','13990':'התנסות בתעשייה – מהכיתה אל לב התעשייה','53819':'סוכני AI ויישומי הבינה בתעשיות המחר','9545':'יסודות הבינה המלאכותית ויישומי GOOGLE','3604':'פורצות דרך – יזמות, העצמה, טכנולוגיה','46091':'רוקחים עולם – יזמות בתחום הפרמצבטיקה','57646':'NEW SPACE – מדע וטכנולוגיות חלל','75028':'ממציאים עם מיקרוביט','67867':'מנהיגות ירוקה','75021':'מפתחים עם ארדואינו','75031':'יוצרים בסקראץ׳','75024':'סודות האור – מדע וטכנולוגיה','75030':'מעבדת האפליקציות – APP LAB','27342':'מעבדת המשחקים – GAME LAB','960':'יזמות בתעשייה הדור הבא'};
 for(const [id,name] of Object.entries(names)) {
   const p=row('p-'+id,+id); assert.equal(programWorkTitle(p),name); assert.equal(p.title,'p-'+id);
 }
 const green=row('p-67867',67867,[{code:112,questions:[{answer:'preserve'}]}],true);
 assert.equal(preparationRows([green]).find(x=>x.id==='67867').group,'new');
 assert.equal(preparationRows([green],true).length,0);
 assert.deepEqual(preparationAssociations(green),[]);
 assert.deepEqual(green.payload.associations[0].questions,[{answer:'preserve'}]);
});
test('9516 remains a separate registration with no LAB transfer or submission approval',()=>{
 const p=row('p-9516',9516,[{code:112,questions:[{answer:'historical'}]}]);
 const ai=row('p-new-ai-innovation-lab',null), space=row('p-new-space-innovation-lab',null), lab=row('p-new-innovation-lab',null);
 const plan=preparationRows([p,ai,space,lab]);
 assert.equal(plan.find(x=>x.id==='9516').title,'עתידולוגיה, מפצחים את אתגרי העתיד');
 assert.equal(plan.find(x=>x.id==='9516').group,'rights');
 assert.equal(plan.find(x=>x.id===lab.id).title,'INNOVATION LAB');
 assert.equal(plan.some(x=>x.id===ai.id||x.id===space.id),false);
 assert.equal(registrationDecision(p),'');
 for(const choice of ['convert','not_use','']) {
  const next={...p,payload:setRegistrationDecision(p,choice)};
  assert.equal(registrationDecision(next),choice);
  assert.deepEqual(next.payload.associations,p.payload.associations);
  assert.equal(next.payload.number,9516);
  assert.deepEqual(preparationAssociations(next),[]);
  assert.deepEqual(exportScopes(next,'selected'),[]);
 }
 assert.throws(()=>setRegistrationDecision(ai,'convert'));
 assert.throws(()=>setRegistrationDecision(p,'regular'));
});

test('submission choice is separate from execution status and preserves an existing exception approval',()=>{
 const p=row('p-960',960,[{code:112,questions:[{answer:'keep'}]}]);
 assert.deepEqual(submissionChoiceOptions([p],p,112).map(x=>x[1]),['טרם הוחלט','הגשה רגילה','הגשה בחריגה','עדכון פרטים בלבד','לא להגיש']);
 p.payload=setSubmissionChoice(p.payload,112,'exception');
 assert.equal(submissionChoice(p.payload.associations[0]),'exception');
 assert.equal(decisionState(p.payload.associations[0]),'exception_prepare');
 assert.equal(preparationAssociations(p).length,0);
 p.payload=setDecision(p.payload,112,'exception_approved');
 assert.equal(submissionChoice(p.payload.associations[0]),'exception');
 assert.deepEqual(setSubmissionChoice(p.payload,112,'exception'),p.payload);
 assert.equal(preparationAssociations(p).length,1);
 assert.equal(p.payload.associations[0].questions[0].answer,'keep');
 assert.equal(decisionCounts([p]).regular,0);
});
test('unscoped and registration-only choices do not open submission questionnaires',()=>{
 const p=row('p-9545',9545);
 p.payload=setUnscopedDecision(p,'not_submit');
 assert.equal(unscopedDecision(p),'not_submit');
 assert.deepEqual(preparationAssociations(p),[]);
 p.payload=setSubmissionChoice(p.payload,112,'regular');
 assert.equal(unscopedDecision(p),'');
 const r=row('p-2639',2639);
 r.payload=setRegistrationDecision(r,'convert');
 assert.equal(registrationDecision(r),'convert');
 assert.deepEqual(preparationAssociations(r),[]);
 const frame=row('p-57651',57651);
 assert.deepEqual(submissionChoiceOptions([frame],frame,709).map(x=>x[1]),['טרם הוחלט','הגשה למסגרת','עדכון פרטים בלבד','לא להגיש']);
});

test('recommended basket dropdown matches the requested list without authorizing submission',()=>{
 assert.deepEqual(recommendedScopeGroups.flatMap(g=>g.options.map(x=>x[0])),['112','105','114','106','708','709','stem','706']);
 const p=row('p-960',960,[{code:112,status:'היסטורי',questions:[{answer:'keep'}]}]);
 const item=()=>preparationRows([p]).find(x=>x.id==='960');
 assert.equal(recommendedScope(item()),'112');
 assert.deepEqual(recommendedSubmissionCodes(item()),[112]);
 const original=structuredClone(p.payload.associations);
 for(const value of ['114','stem','']) {
   p.payload=setRecommendedScope(p,value);
   assert.equal(recommendedScope(item()),value);
   assert.deepEqual(recommendedSubmissionCodes(item()),value==='114'?[114]:[]);
   assert.deepEqual(p.payload.associations,original);
   assert.deepEqual(preparationAssociations(p),[]);
 }
 assert.throws(()=>setRecommendedScope(p,'116'));
 assert.throws(()=>setRecommendedScope(p,'706'));
 const existing=row('p-57651',57651,[{code:706,status:'בתוקף'}]);
 assert.equal(hasHistoricalStem(existing),true);
 existing.payload=setRecommendedScope(existing,'706');
 assert.deepEqual(recommendedSubmissionCodes(preparationRows([existing]).find(x=>x.id==='57651')),[]);
 assert.deepEqual(preparationAssociations(existing),[]);
 const r=row('p-9516',9516);
 assert.throws(()=>setRecommendedScope(r,'112'));
 const old=row('p-3604',3604,[{code:116,submission_selected:true}]);
 assert.equal(recommendedScope(preparationRows([old]).find(x=>x.id==='3604')),'112');
 assert.deepEqual(preparationAssociations(old).map(a=>a.code),[116]);
});

test('lock snapshots the recommendation and prevents changing any decision until explicit unlock',()=>{
 const p=row('p-960',960);
 assert.equal(canLockDecision(p),false);
 assert.throws(()=>setDecisionLock(p,true));
 p.payload=setSubmissionChoice(p.payload,112,'exception');
 assert.equal(canLockDecision(p),true);
 p.payload=setDecisionLock(p,true);
 assert.equal(isDecisionLocked(p),true);
 assert.equal(p.payload.recommended_scope_2027,'112');
 assert.throws(()=>setRecommendedScope(p,'114'));
 assert.throws(()=>setSubmissionChoice(p.payload,112,'not_submit'));
 assert.throws(()=>setDecision(p.payload,112,'exception_sent'));
 assert.deepEqual(preparationAssociations(p),[]);
 p.payload=setDecisionLock(p,false);
 assert.equal(isDecisionLocked(p),false);
 p.payload=setDecision(p.payload,112,'exception_sent');
 assert.equal(decisionState(p.payload.associations[0]),'exception_sent');
});
test('registration and unscoped decisions respect lock and do not create submission records',()=>{
 const r=row('p-9516',9516);
 assert.equal(canLockDecision(r),false);
 r.payload=setRegistrationDecision(r,'convert');
 r.payload=setDecisionLock(r,true);
 assert.throws(()=>setRegistrationDecision(r,'not_use'));
 assert.deepEqual(preparationAssociations(r),[]);
 const p=row('p-9545',9545);
 p.payload=setUnscopedDecision(p,'not_submit');
 p.payload=setDecisionLock(p,true);
 assert.throws(()=>setUnscopedDecision(p,''));
 assert.equal(isDecisionLocked(p),true);
});

test('hidden registrations are excluded from both list views and 57651 is an approval improvement only',()=>{
 const hidden=[958,14139,46226].map(n=>row('p-'+n,n,[{code:112,questions:[{answer:'preserve'}]}]));
 const space=row('p-57651',57651,[{code:112,status:'בתוקף'},{code:706,status:'בתוקף'}]);
 const records=[...hidden,space];
 const before=structuredClone(records);
 assert.ok(hidden.every(isHiddenTenderProgram));
 for(const archive of [false,true]) assert.ok(preparationRows(records,archive).every(item=>!hidden.some(r=>String(r.payload.number)===item.id)));
 const item=preparationRows(records).find(x=>x.id==='57651');
 assert.equal(treatmentType(item),'שיפור אישור');
 assert.deepEqual(item.codes,[709]);
 assert.deepEqual(preparationAssociations(space),[]);
 assert.deepEqual(currentApprovals(space).map(a=>a.code),[112,706]);
 assert.deepEqual(records,before);
});

test('removed Google AI record is only a nonselectable technical source, not a proposal',()=>{
 const source=row('p-new-google-ai',null,[{code:112,submission_decision:'regular',submission_selected:true},{code:706,questions:[{id:'706.1',label:'template'}]}]);
 const before=structuredClone(source);
 assert.ok(isHiddenTenderProgram(source));
 for (const archive of [false,true]) assert.ok(preparationRows([source],archive).every(item=>item.id!==source.id));
 assert.deepEqual(preparationAssociations(source),[]);
 assert.deepEqual(exportScopes(source,'selected'),[]);
 assert.equal(decisionCounts([source]).regular,0);
 assert.equal(canLockDecision(source),false);
 assert.throws(()=>setRecommendedScope(source,'112'));
 assert.deepEqual(source,before);
});

test('one Innovation Lab program contains four tracks, source drafts cannot become independent proposals',()=>{
 const sources=['ai','space','bio','bio-advanced'].map(key=>row('p-new-'+key+'-innovation-lab',null,[{code:112,submission_selected:true,submission_decision:'regular'}]));
 const lab=row('p-new-innovation-lab',null);
 lab.payload.innovation_tracks=['BIO','BIO ADVANCED','SPACE','AI'].map(name=>({name}));
 const before=structuredClone(sources);
 const list=preparationRows([...sources,lab]);
 assert.equal(list.filter(x=>x.group==='lab').length,1);
 assert.equal(list.find(x=>x.group==='lab').row,lab);
 assert.deepEqual(preparationRows(sources,true),[]);
 assert.ok(sources.every(isHiddenTenderProgram));
 assert.equal(decisionCounts([...sources,lab]).regular,0);
 assert.equal(recommendedScope(list.find(x=>x.id===lab.id)),'');
 assert.deepEqual(preparationAssociations(lab),[]);
 assert.deepEqual(sources,before);
 assert.ok(list.some(x=>x.id==='6089'));
 assert.ok(list.some(x=>x.id==='53828'));
});

test('editable treatment changes the counters but not decisions and is frozen by the shared lock',()=>{
 const p=row('p-960',960);
 const item=()=>preparationRows([p]).find(x=>x.id==='960');
 assert.deepEqual(treatmentOptions(item()),treatmentTypes);
 assert.equal(treatmentType(item()),'החזרה לפעילות');
 const before=structuredClone(p.payload);
 const metricsBefore=treatmentMetrics(preparationRows([p]));
 p.payload=setTreatmentType(p,'חידוש אישור');
 assert.equal(treatmentType(item()),'חידוש אישור');
 assert.deepEqual(p.payload.associations,before.associations);
 assert.equal(decisionCounts([p]).regular,0);
 const metricsAfter=treatmentMetrics(preparationRows([p]));
 assert.equal(metricsAfter[1].count,metricsBefore[1].count+1);
 assert.equal(metricsAfter[3].count,metricsBefore[3].count-1);
 assert.throws(()=>setTreatmentType(p,'invalid'));
 p.payload=setSubmissionChoice(p.payload,112,'regular');
 p.payload=setDecisionLock(p,true);
 assert.equal(p.payload.treatment_type_2027,'חידוש אישור');
 assert.throws(()=>setTreatmentType(p,'עדכון תוכן'));
 p.payload=setDecisionLock(p,false);
 p.payload=setTreatmentType(p,'עדכון תוכן');
 assert.equal(treatmentType(item()),'עדכון תוכן');
 const r=row('p-9516',9516);
 assert.deepEqual(treatmentOptions(preparationRows([r]).find(x=>x.id==='9516')),['עדכון אישור','שיפור אישור']);
 assert.throws(()=>setTreatmentType(r,'עדכון תוכן'));
 r.payload=setTreatmentType(r,'שיפור אישור');
 r.payload=setRegistrationDecision(r,'convert');
 r.payload=setDecisionLock(r,true);
 assert.throws(()=>setTreatmentType(r,'עדכון אישור'));
 assert.throws(()=>setTreatmentType(row('p-52279',52279),'הגשה חדשה'));
 const existing=row('p-57651',57651);
 existing.payload=setSubmissionChoice(existing.payload,709,'frame');
 existing.payload=setDecisionLock(existing,true);
 assert.equal(existing.payload.treatment_type_2027,'שיפור אישור');
});

test('details only leaves existing content and does not count as a proposal',()=>{
 const p=row('p-53828',53828,[{code:112,status:'בתוקף',questions:[{answer:'existing'}],submission_selected:true}]);
 p.payload=setSubmissionChoice(p.payload,112,'details_only');
 assert.equal(submissionChoice(p.payload.associations[0]),'details_only');
 assert.equal(p.payload.associations[0].status,'בתוקף');
 assert.deepEqual(p.payload.associations[0].questions,[{answer:'existing'}]);
 assert.deepEqual(preparationAssociations(p),[]);
 assert.deepEqual(exportScopes(p,'selected'),[]);
 assert.equal(decisionCounts([p]).regular,0);
 const u=row('p-9545',9545);
 u.payload=setUnscopedDecision(u,'details_only');
 assert.equal(unscopedDecision(u),'details_only');
 assert.deepEqual(u.payload.associations,[]);
 assert.equal(canLockDecision(u),true);
});

test('3604 historical 112 award allows preparation of an exception request without changing current 116 approval',()=>{
 const p=row('p-3604',3604,[{code:116,status:'בתוקף',validity:'תשפ״ז',submission_selected:false},{code:112,status:'טיוטה',submission_decision:'regular',submission_selected:true,questions:[{answer:'keep'}]}]);
 assert.ok(submissionChoiceOptions([p],p,112).some(([value])=>value==='exception'));
 assert.equal(decisionError([p],p,112,'exception_prepare'),'');
 p.payload=setSubmissionChoice(p.payload,112,'exception');
 assert.equal(decisionState(p.payload.associations[1]),'exception_prepare');
 assert.deepEqual(preparationAssociations(p),[]);
 assert.deepEqual(p.payload.associations[1].questions,[{answer:'keep'}]);
 assert.equal(currentApprovals(p)[0].code,116);
 assert.equal(decisionCounts([p]).regular,0);
 assert.equal(decisionCounts([p]).exceptionPrepare,1);
});

test('numbered consolidated Innovation Lab retains the active dossier, lock, answers and quota',()=>{
 const lab=row('p-new-innovation-lab','75661',[{code:112,submission_decision:'regular',submission_selected:true,questions:[{answer:'keep'}]}]);
 Object.assign(lab.payload,{recommended_scope_2027:'112',decision_locked_2027:true,innovation_tracks:['SPACE','AI','BIO','BIO ADVANCED'],ministry_20261222:{'112.13':{answer:'keep'}}});
 const before=structuredClone(lab);
 const list=preparationRows([lab]);
 const item=list.find(x=>x.group==='lab');
 assert.equal(item.row,lab);
 assert.equal(item.row.payload.number,'75661');
 assert.equal(recommendedScope(item),'112');
 assert.equal(isDecisionLocked(lab),true);
 assert.equal(canLockDecision(lab),true);
 assert.equal(decisionCounts([lab]).regular,1);
 assert.deepEqual(preparationAssociations(lab),lab.payload.associations);
 assert.deepEqual(exportScopes(lab,'selected'),[112]);
 assert.deepEqual(preparationRows([lab],true),[]);
 assert.deepEqual(lab,before);
});
