import {test} from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {completionDecision,financeBillingMissingReasons,financeBillingCompletionEditorHtml,
  completionPayload,syncCompletionForm} from '../frontend/src/screens/finance-billing-completion.js';
import {changeLineAmount,manualSelectedFundingSummary,previewSelectedManualAccounts,manualAccountViewHtml,
  toggleManualActivity,setLineBasis,manualRequest,manualLineTerms} from '../frontend/src/screens/finance-manual-account.js';
import {createFinanceVisitState,financeScreen} from '../frontend/src/screens/finance.js';

const course=(price,sessions)=>({row_id:'c',activity_type:'course',funding:'גפן',price,sessions,course_meeting_hours:1.5});
const gf=(amount,info={})=>({activityRowId:'c',fundingSourceId:'g',funding:'גפן',gefenFunding:true,fundingAmount:amount,completionEvidence:info});

for(const [id,price,n,expected] of [[1792,9000,10,600],[1793,9000,10,600],[1822,10000,11,606.06060606],[2295,9000,11,545.45454545]]){
  test('suggest without saving a computed rate '+id,()=>{
    const a=course(price,n);
    assert.equal(completionDecision(a,[gf(price)]).suggestion,expected);
    const form=new JSDOM(financeBillingCompletionEditorHtml({...a,activity_no:'6089',allocations:[{id:'g',name:'גפן',amount:price}],funding_options:[{id:'g',name:'גפן'}]})).window.document.querySelector('form');
    syncCompletionForm(form);
    assert.equal(form.querySelector('[data-accept-rate]').dataset.acceptRate,String(expected));
    assert.equal(completionPayload(form,a).rate,'');
    assert.equal(form.checkValidity(),false);
  });
}
test('1387 approved proposal count complements the verified order, no change to source',()=>{
  const a=course(12000,null);
  const row={...gf(12000,{sessions:14,proposalVerified:true,proposalRate:500}),approvedGefenRate:572};
  assert.deepEqual(financeBillingMissingReasons(a,[row]),[]);
  assert.equal(completionDecision(a,[row]).rate,572);
  assert.equal(a.sessions,null);
});
test('1562 and 1634 distinguish academic and clock hours without inferring a purchase',()=>{
  const d=completionDecision(course(8000,8),[gf(8000,{proposalHours:12.5,proposalVerified:true})]);
  assert.match(d.issues.join(' '),/12.5.*12 שעות.*640/);
  assert.equal(d.suggestion,undefined);
  const conflict=completionDecision(course(12600,12),[gf(12600,{proposalHours:24,proposalRate:525,schoolMismatch:true})]);
  assert.match(conflict.issues.join(' '),/המוסד.*24.*525.*45.*18.*60/);
  assert.equal(conflict.suggestion,undefined);
});
test('1885 and 2307/2308 retain exact shares and never divide the entire price by Gefen hours',()=>{
  const split=(amount,info)=>[gf(amount,info),{fundingSourceId:'r',fundingAmount:amount===8250?1250:9000}];
  const d=completionDecision(course(9500,11),split(8250,{proposalRate:515.1515,proposalHours:16.5,proposalPrice:8500,proposalVerified:true}));
  assert.match(d.issues.join(' '),/8,500.*9,500.*515.1515.*500.*8,250/);
  assert.equal(d.suggestion,undefined);
  assert.equal(completionDecision(course(10000,10),split(1000)).suggestion,66.66666667);
});
test('1685/1686 contract governs and the actual installment shortfall remains visible',()=>{
  const a={...course(9500,11),course_hourly_rate:575.7576,course_hourly_rate_source:'finance_contract'};
  const row={...gf(9500,{previousRate:594}),approvedGefenRate:594,billedAmount:2673,fullFundingAmount:6827,balanceCharge:3454.54,balanceLimit:3372.45,blockedReason:'נדרשת בדיקת יתרת המימון'};
  const reasons=financeBillingMissingReasons(a,[row]);
  assert.equal(reasons.length,1);
  assert.match(reasons[0],/575.7576.*594.*2,673.*6,827.*82.09/);
});
test('1461, 1651 and 1763 require reconciliation of a displaced payer before another invoice',()=>{
  for(const amount of [10000,9000,5500]){
    const d=completionDecision(course(10000,8),[gf(10000,{previousAmount:amount,previousFunding:'שותף'})]);
    assert.match(d.issues[0],/חיוב קודם.*שותף/);
    assert.equal(d.suggestion,undefined);
  }
});
test('2354/2355 distinguish missing and restored funders; 2357/2358 suppress derivative price alerts',()=>{
  const a={...course(12000,14),funding:'חברה'};
  const row={activityRowId:'c',gefenFunding:false,fundingSourceId:'t',fundingAmount:12000};
  assert.deepEqual(financeBillingMissingReasons(a,[row]),[]);
  assert.deepEqual(financeBillingMissingReasons(a,[{...row,fundingSourceId:null}]),['חסר — שיוך מממן תקין']);
  for(const r of [gf(0),row])assert.deepEqual(financeBillingMissingReasons(course(null,8),[{...r,blockedReason:'מחיר פעילות אינו תקין'}]),['חסר — מחיר כולל']);
});

function visit() {
  const ids=['future','active','ended'];
  return {...createFinanceVisitState(),view:'transactions',transactionTab:'editable',manualFundingCategory:'source:חברה',
    manualFunderFilter:'route:source:חברה',manualSelectionExpanded:true,
    collectionActivities:ids.map(id=>({row_id:id,activity_name:id,activity_type:'course',school:'school'})),
    transactionContext:{accounts:[],billingRows:ids.map(id=>({activityRowId:id,activityType:'course',fundingSourceId:'a',
      funding:'חברה',gefenFunding:false,plannedCount:10,manualMonth:'2026-12-01',fundingAmount:1000,billedAmount:250,
      fullFundingAmount:750,finished:id==='ended',eligible:id==='ended',completedCount:id==='future'?0:4}))}};
}
test('individual advance amounts feed one consolidated quote, reject overages and invalidate stale previews',async()=>{
  const d=visit();
  for(const id of ['future','active','ended'])toggleManualActivity(d,id,true);
  assert.equal(changeLineAmount(d,'future',250.25),true);
  assert.equal(changeLineAmount(d,'active',100),true);
  assert.equal(manualSelectedFundingSummary(d).amount,1100.25);
  await previewSelectedManualAccounts(d,{previewFinanceFunderBatchAccount:async items=>{
    assert.deepEqual(items.map(x=>x.draft.amount),[250.25,100,750]);
    assert.ok(items.every(x=>x.draft.billing_basis==='full_funding'));
    return {quote:{revision:'v'},pdfBase64:'QQ=='};
  }});
  assert.ok(d.manualConsolidatedPreview);
  for(const value of [751,0,-1,0.001,''])assert.equal(changeLineAmount(d,'active',value),false);
  assert.equal(d.manualConsolidatedPreview,null);
  await assert.rejects(previewSelectedManualAccounts(d,{}),/יתרה/);
});
test('manual UI updates total on input and restores the available amount with one click',t=>{
  const d=visit(),dom=new JSDOM('<main></main>'),root=dom.window.document.querySelector('main'),state={user:{role:'admin'}};
  const previous=globalThis.window;globalThis.window=dom.window;
  t.after(()=>{root._financeUnbind?.();globalThis.window=previous;dom.window.close();});
  const refresh=()=>{root.innerHTML=financeScreen.render(d,{state});};refresh();
  financeScreen.bind({root,data:d,state,api:{},rerender:refresh});
  assert.equal(root.querySelector('[data-finance-manual-scope]'),null);
  for(const id of ['future','active'])root.querySelector('[data-finance-manual-select-activity][value="'+id+'"]').click();
  const input=root.querySelector('[data-finance-manual-line-amount="future"]');
  input.focus();input.value='49.50';input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  assert.match(root.querySelector('[data-manual-total]').textContent,/799.50/);
  input.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  root.querySelector('[data-manual-fill="future"]').click();
  assert.match(root.querySelector('[data-manual-total]').textContent,/1,500.00/);
});
test('Gefen basis is selected per line only after selection; repeated months count once',()=>{
  const d=visit();d.manualFundingCategory='gefen';d.manualFunderFilter='school:1';
  const row={...gf(1000),activityRowId:'future',payerKey:'school:1',period:'2026-10-01',plannedCount:10,billedAmount:250,fullFundingAmount:750};
  d.transactionContext.billingRows=[row,{...row,period:'2026-11-01',eligible:true,issuableAmount:400,unbilledCount:4,eligibleMeetings:4,billableMeetings:4}];
  assert.equal(manualLineTerms(d,d.collectionActivities[0]).funding,1000);
  assert.doesNotMatch(manualAccountViewHtml(d),/data-manual-basis/);
  toggleManualActivity(d,'future',true);
  assert.match(manualAccountViewHtml(d),/data-manual-basis/);
  assert.equal(changeLineAmount(d,'future',20),false);
  setLineBasis(d,'future','performance');assert.equal(manualRequest(d).draft.amount,400);
  setLineBasis(d,'future','full_funding');assert.equal(manualRequest(d).draft.amount,750);
});

test('an edit during preview cannot restore an obsolete quote',async()=>{
  const d=visit();
  toggleManualActivity(d,'future',true);
  await assert.rejects(previewSelectedManualAccounts(d,{previewFinanceManualAccount:async()=>{
    changeLineAmount(d,'future',100);
    return {quote:{revision:'v'},pdfBase64:'QQ=='};
  }}),/השתנו/);
  assert.ok(!d.manualQuote);
});
