import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {gefenBillingGroups,gefenBillingValues,gefenBillingRequest,updateGefenBillingValue} from '../frontend/src/screens/finance-gefen-billing-overrides.js';
import {transactionAccountsViewHtml,transactionPreviewForVisit,syncGefenBillingInput,runTransactionIssuance,previewTransactionAccountGroup,transactionAccountPreviewKey} from '../frontend/src/screens/finance-transaction-issuance.js';
const row=(x={})=>({activityRowId:'a',fundingSourceId:'g',activityName:'ביומימיקרי',gefenNumber:'6089',gefenFunding:true,eligible:true,period:'2026-10-01',institutionSymbol:'123',customerName:'בית הספר',payerName:'בית הספר',payerKey:'school:1',customerEmail:'test@example.test',unbilledCount:3,unbilledHours:4.5,issuableAmount:2137.5,hourlyRate:475,unbilledSlots:[{slot:1},{slot:2},{slot:3}],billingCutoff:'2026-11-14',nextBillingUpdate:'2026-12-01',billingSourceRevision:'revision-1',...x});
const data=()=>({collectionPeriod:'school_2027',transactionMonths:{automatic:'2026-11'},transactionContext:{billingRows:[row(),row({period:'2026-11-01',billingSourceRevision:'revision-2',unbilledCount:2,unbilledHours:3,issuableAmount:1425,unbilledSlots:[{slot:4},{slot:5}]})]},financeCanComplete:true,billingCompletion:{row_id:'a'},collectionActivities:[{row_id:'a',class_group:'קבוצה 1'}]});
test('Gefen edits are independent, account-scoped, immediate, and leave source immutable',()=>{
 const d=data(),source=structuredClone(d.transactionContext);const group=gefenBillingGroups(source.billingRows)[0];
 assert.equal(updateGefenBillingValue(d,source.billingRows,group.key,'meetings','11'),false);
 assert.equal(gefenBillingValues(d,group).hours,7.5);
 updateGefenBillingValue(d,source.billingRows,group.key,'hours','4.25');
 updateGefenBillingValue(d,source.billingRows,group.key,'rate','500');
 const p=transactionPreviewForVisit(d);assert.equal(p.totals.meetings,5);assert.equal(p.totals.hours,4.25);assert.equal(p.totals.amount,2125);
 assert.deepEqual(d.transactionContext,source);
 const dom=new JSDOM(transactionAccountsViewHtml(d,()=>''));const doc=dom.window.document;
 assert.equal(doc.querySelectorAll('[data-gefen-billing-row]').length,1);assert.equal(doc.querySelectorAll('[data-gefen-billing-field]').length,2);
 assert.equal(doc.querySelector('[data-finance-completion-form]'),null);assert.equal(doc.querySelector('[data-finance-complete-open]'),null);
 const input=doc.querySelector('[data-gefen-billing-field="hours"]');input.closest('details').open=true;input.value='8.5';syncGefenBillingInput(doc,d,input);
 assert.equal(input.closest('details').open,true);assert.match(doc.querySelector('[data-gefen-billing-amount]').textContent,/4,250/);
 assert.match(doc.querySelector('[data-gefen-billing-summary]').textContent,/4,250/);assert.equal(doc.querySelector('[data-gefen-billing-field="meetings"]'),null);assert.equal(doc.querySelector('[data-gefen-billing-meetings]').textContent,'5');assert.equal(doc.querySelector('[data-finance-transaction-month]'),null);
 dom.window.close();
});
test('changed source revisions discard stale edits and invalid values cannot be issued',()=>{
 const d=data(),g=gefenBillingGroups(d.transactionContext.billingRows)[0];updateGefenBillingValue(d,g.rows,g.key,'hours','-2');
 assert.throws(()=>gefenBillingRequest(d,transactionPreviewForVisit(d).accounts[0],'2026-11-14'),/יש להזין/);
 d.transactionContext.billingRows[0].billingSourceRevision='changed';assert.equal(gefenBillingValues(d,gefenBillingGroups(d.transactionContext.billingRows)[0]).hours,7.5);
});
test('single and bulk issuance plus PDF preview use the same edited groups and preserve retry IDs',async()=>{
 const d=data();d.transactionContext.billingRows.push(row({activityRowId:'b',institutionSymbol:'456',payerKey:'school:2'}));
 const first=transactionPreviewForVisit(d).accounts[0],key=transactionAccountPreviewKey(first);const g=gefenBillingGroups(first.lines)[0];
 assert.equal(updateGefenBillingValue(d,first.lines,g.key,'meetings','11'),false);updateGefenBillingValue(d,first.lines,g.key,'hours','4.25');
 const requests=[],ids=[],dispatches=[];const api={quoteFinanceGefenBillingAccount:async p=>{requests.push(p);return{revision:'q'};},reserveFinanceGefenBillingAccount:async p=>{ids.push(p.idempotencyKey);assert.equal(p.revision,'q');return{id:'account'};},dispatchFinanceTransactionAccount:async(...args)=>{dispatches.push(args);return {outlookStatus:'draft_ready'};},previewFinanceGefenBillingAccount:async p=>{requests.push(p);return{pdfBase64:'pdf'};}};
 await previewTransactionAccountGroup(d,api,'automatic',key);
 assert.equal((await runTransactionIssuance(d,api,'automatic','2026-11',key,{'x-microsoft-mail-token':'approved-token'})).length,1);
 assert.deepEqual(dispatches[0][1],{mailHeaders:{'x-microsoft-mail-token':'approved-token'}});
 assert.deepEqual(requests[0],requests[1]);assert.equal(requests[1].groups[0].meetings,5);assert.equal(requests[1].groups[0].hours,4.25);
 await runTransactionIssuance(d,api,'automatic','2026-11',key);assert.equal(ids[0],ids[1]);
 assert.equal((await runTransactionIssuance(d,api,'automatic')).length,2);
});
test('non-Gefen payer issuance remains on the original reservation API',async()=>{
 const d=data();d.transactionContext.billingRows=[row({gefenFunding:false})];d.transactionMonths.manual='2026-10';let called=false;
 const result=await runTransactionIssuance(d,{reserveFinanceTransactionAccount:async()=>{called=true;return{id:'m'};},dispatchFinanceTransactionAccount:async()=>({outlookStatus:'draft_ready'})},'manual');
 assert.equal(called,true);assert.equal(result[0].error,undefined);
});

test('old edited meeting counts are ignored and dates and period stay read-only',()=>{
 const d=data(),g=gefenBillingGroups(d.transactionContext.billingRows)[0];
 d.gefenBillingOverrides={[g.key]:{sourceKey:gefenBillingValues(d,g).sourceKey,values:{meetings:99,hours:4,rate:100}}};
 const v=gefenBillingValues(d,g);assert.equal(v.meetings,5);assert.equal(v.hours,4);assert.equal(v.rate,100);
 const html=transactionAccountsViewHtml(d,()=>''),doc=new JSDOM(html).window.document;
 assert.equal(doc.querySelectorAll('[data-gefen-billing-field]').length,2);
 assert.equal(doc.querySelector('input[type="date"],input[type="month"]'),null);
 assert.equal(doc.querySelector('[data-finance-transaction-period-readonly]')!==null,true);
});

test('billing display rounds only presentation, preserving exact quote values',()=>{
 const d=data();d.transactionContext.billingRows=[row({hourlyRate:null,unbilledHours:3.000000001,unbilledCount:2,issuableAmount:1636.36})];
 const p=transactionPreviewForVisit(d);const doc=new JSDOM(transactionAccountsViewHtml(d,()=>'' )).window.document;
 assert.equal(doc.querySelector('[data-gefen-billing-field="hours"]').value,'3');
 assert.equal(doc.querySelector('[data-gefen-billing-field="rate"]').value,'545.45');
 assert.equal(p.totals.hours,3.000000001);assert.equal(p.totals.amount,1636.36);
 const request=gefenBillingRequest(d,p.accounts[0],'2026-11-14');assert.equal(request.groups[0].hours,3.000000001);
});

test('Gefen splits different program numbers at the same school, retaining all groups and periods',async()=>{
 const d=data();
 d.transactionContext.billingRows.push(row({activityRowId:'b'}),row({activityRowId:'c',activityName:'טכנולוגיות החלל',gefenNumber:'57651'}));
 const p=transactionPreviewForVisit(d);
 assert.equal(p.accounts.length,2);
 assert.equal(p.totals.schools,1);
 assert.equal(p.totals.activities,3);
 assert.equal(p.totals.amount,7837.5);
 assert.deepEqual([...new Set(p.accounts[0].lines.map(l=>l.activityRowId))],['a','b']);
 assert.equal(p.accounts[1].lines[0].activityRowId,'c');
 const requests=[];
 const api={quoteFinanceGefenBillingAccount:async p=>{requests.push(p);return{revision:'q'};},reserveFinanceGefenBillingAccount:async p=>({id:p.idempotencyKey}),dispatchFinanceTransactionAccount:async()=>({outlookStatus:'draft_ready'})};
 const result=await runTransactionIssuance(d,api,'automatic');
 assert.equal(result.length,2);assert.equal(requests.length,2);
 assert.deepEqual(requests.map(p=>p.groups.map(g=>g.activity)),[['c'],['a','b']]);
});
test('non-Gefen still combines different programs for the same payer and month',()=>{
 const d=data();d.transactionMonths.manual='2026-10';
 d.transactionContext.billingRows=[row({gefenFunding:false}),row({gefenFunding:false,activityRowId:'b',gefenNumber:'57651'})];
 assert.equal(transactionPreviewForVisit(d,'manual').accounts.length,1);
});

test('later split claims never dilute the source rate in preview, quote or reservation',async()=>{
 const d=data();
 d.transactionContext.billingRows=[
   row({hourlyRate:500,issuableAmount:750}),
   row({period:'2026-11-01',billingSourceRevision:'rev2',hourlyRate:500,issuableAmount:750,unbilledCount:1,unbilledHours:1.5,unbilledSlots:[{slot:4}]})
 ];
 const preview=transactionPreviewForVisit(d);
 assert.deepEqual([preview.totals.meetings,preview.totals.hours,preview.totals.amount],[4,6,3000]);
 const dom=new JSDOM(transactionAccountsViewHtml(d,()=>''));
 assert.equal(dom.window.document.querySelector('[data-gefen-billing-field="rate"]').value,'500');
 dom.window.close();
 const calls=[];
 const api={
   previewFinanceGefenBillingAccount:async p=>{calls.push(p.groups);return {pdfBase64:'pdf'};},
   quoteFinanceGefenBillingAccount:async p=>{calls.push(p.groups);return {revision:'verified'};},
   reserveFinanceGefenBillingAccount:async p=>{calls.push(p.groups);return {id:'test'};},
   dispatchFinanceTransactionAccount:async()=>({outlookStatus:'draft_ready'})
 };
 const key=transactionAccountPreviewKey(preview.accounts[0]);
 await previewTransactionAccountGroup(d,api,'automatic',key);
 await runTransactionIssuance(d,api,'automatic','2026-11',key);
 assert.equal(calls.length,3);
 for(const [g] of calls)assert.deepEqual([g.rate,g.hours,g.meetings],[500,6,4]);
});
test('distinct funders keep independent defaults and inconsistent period rates fail closed',()=>{
 const lines=[row({hourlyRate:500}),row({fundingSourceId:'other',hourlyRate:325})];
 assert.deepEqual(gefenBillingGroups(lines).map(g=>g.rate),[500,325]);
 assert.throws(()=>gefenBillingRequest({}, {lines:[...lines,row({hourlyRate:400})]},'2026-11-30'),/תעריפים שונים/);
});
