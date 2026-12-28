import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { manualAccountViewHtml, manualRequest, toggleAllVisibleManualActivities,
  manualActivityBillable, setManualBillingScope, syncManualActivitySelectionUi,
  prepareManualAccount, manualFilteredActivities } from '../frontend/src/screens/finance-manual-account.js';
import { financeScreen, createFinanceVisitState, ensureCollectionLoaded } from '../frontend/src/screens/finance.js';

const dom = new JSDOM('<main></main>', {url:'https://example.test/'});
const { window } = dom;
const { document } = window;
Object.assign(globalThis, {window, document, AbortController:window.AbortController,
  sessionStorage:window.sessionStorage, localStorage:window.localStorage, CustomEvent:window.CustomEvent});
const {bindActivityEditForm} = await import('../frontend/src/screens/shared/bind-activity-edit-form.js');
const {activityWorkDrawerHtml} = await import('../frontend/src/screens/shared/activity-detail-html.js');

const catalog = [{id:'a', name:'חברה'}, {id:'b', name:'גפן'}];
for (const scenario of ['late links','linked split','failed read','change funder']) {
  test('shared drawer saves only intended funding changes: '+scenario, async () => {
    const root=document.querySelector('main');
    const links=scenario==='linked split' ? [{...catalog[0],amount:600},{id:'c',name:'ותיק',amount:400}] : undefined;
    const row={RowID:'course',source_sheet:'activities',activity_type:'course',activity_name:'חלל',
      price:1000,activity_no:'123',activity_season:'school_2027',status:'פתוח',school:'בית ספר',school_id:1,
      authority:'עיר',authority_id:2,funding_sources:links};
    const settings={dropdown_options:{activity_names:[{label:'חלל',activity_no:'123',activity_type:'course'}]}};
    root.innerHTML=activityWorkDrawerHtml(row,{settings,canEdit:true,canDirectEdit:true});
    const saved=[];
    bindActivityEditForm(root,{api:{
      fundingSources:async()=>({rows:catalog}),
      activityFundingLinks:async()=>{if(scenario==='failed read')throw Error('offline');return [{...catalog[1],amount:1000}];},
      saveActivity:async payload=>{saved.push(payload);return {row};}
    },appState:{clientSettings:settings,user:{can_edit_direct:true}}});
    root.querySelector('[data-action="start-edit"]').click();
    await new Promise(resolve=>setImmediate(resolve));
    const fields=[...root.querySelectorAll('[data-funding-compact-select]')];
    if(scenario==='failed read') assert.ok(root.querySelector('[data-funding-pending]:disabled'));
    else {
      assert.deepEqual(fields.map(el=>el.value),links?['a','c']:['b']);
      assert.ok(fields[0].querySelector('option[value="a"]'));
      if(links) assert.deepEqual([...root.querySelectorAll('[data-funding-compact-amount]')].map(el=>el.value),['600','400']);
    }
    if (scenario==='change funder') {
      fields[0].value='a';
      fields[0].dispatchEvent(new window.Event('change',{bubbles:true}));
    } else root.querySelector('[name="status"]').value='סגור';
    root.querySelector('[data-action="save-edit"]').click();
    await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(saved.length,1);
    if (scenario==='change funder') assert.equal(saved[0].changes.funding_sources[0].funding_source_id,'a');
    else assert.equal(Object.hasOwn(saved[0].changes,'funding_sources'),false);
  });
}

function fixture() {
  const ids=['future','active','ended','split','paid'];
  const rows=ids.map(id=>({activityRowId:id,funding:'חברה',fundingSourceId:'a',
    fullFundingAmount:id==='paid'?0:id==='split'?400:1000,manualMonth:'2026-12-01',
    fullFundingBlockedReason:id==='paid'?'חלק המממן חויב במלואו':'',plannedCount:10,
    eligible:['active','ended'].includes(id),finished:id==='ended',issuableAmount:id==='active'?400:0,
    completedCount:id==='future'?0:4,blockedReason:id==='future'?'טרם בוצעו מפגשים':''}));
  rows.push({activityRowId:'split',funding:'גפן',fundingSourceId:'b',payerKey:'school:1',
    fullFundingAmount:600,fullFundingBlockedReason:'ממתין להשלמת שלושה מפגשים עד תאריך החתך'});
  return {manualFundingCategory:'source:חברה',manualFunderFilter:'route:source:חברה',
    collectionActivities:ids.map(id=>({row_id:id,activity_name:id,activity_type:'course',
      school:'בית ספר',activity_season:'school_2027',start_date:id==='future'?'2027-05-01':'2026-09-01'})),
    transactionContext:{billingRows:rows}};
}

test('advance, active, ended, split and fully billed courses stay visible with scoped amounts',()=>{
  const d=fixture();
  assert.equal(manualFilteredActivities(d).length,5);
  const original=JSON.stringify(d.collectionActivities);
  prepareManualAccount(d,'future');
  assert.equal(manualRequest(d).draft.billing_basis,'full_funding');
  assert.equal(manualRequest(d).draft.amount,1000);
  prepareManualAccount(d,'split');
  assert.equal(manualRequest(d).draft.amount,400);
  toggleAllVisibleManualActivities(d,true);
  assert.deepEqual(d.manualSelectedActivityIds.sort(),['active','ended','future','split']);
  assert.match(manualAccountViewHtml(d),/חלק המממן חויב במלואו/);
  assert.equal(JSON.stringify(d.collectionActivities),original);
  const gefen={...fixture(),manualFundingCategory:'gefen',manualFunderFilter:'school:1'};
  assert.equal(manualActivityBillable(gefen,'split'),false);
  assert.match(manualAccountViewHtml(gefen),/ממתין להשלמת שלושה מפגשים/);
});

test('scope switching updates checkboxes and reasons even without a selected course',()=>{
  const d=fixture(),root=document.createElement('div');
  root.innerHTML=manualAccountViewHtml(d);
  const future=()=>root.querySelector('[value="future"]');
  setManualBillingScope(d,'partial');
  syncManualActivitySelectionUi(root,d);
  assert.equal(future().disabled,true);
  assert.match(future().closest('tr').querySelector('.ds-fin-manual__activity-price').textContent,/^0/);
  assert.match(future().closest('tr').textContent,/טרם בוצעו מפגשים/);
  setManualBillingScope(d,'full');
  syncManualActivitySelectionUi(root,d);
  assert.equal(future().disabled,false);
});

test('preview isolates external payments, unresolved funding and other seasons',async()=>{
  const d={...createFinanceVisitState(),view:'transactions',...fixture()};
  const rows=[...d.collectionActivities,{row_id:'old',activity_season:'school_2026'}];
  const preview=[...d.transactionContext.billingRows,
    {activityRowId:'future',fundingSourceId:'c',funding:'חוזה עצמאי',manualDisplayOnly:true,fullFundingBlockedReason:'שולם חיצונית'},
    {activityRowId:'ended',fundingSourceId:null,blockedReason:'חלוקה חסרה'}];
  await ensureCollectionLoaded(d,{listFinanceActivities:async()=>({rows}),financeTransactionContext:async()=>({accounts:[]}),
    financePaymentContext:async()=>({balances:[],receipts:[],allocations:[]}),
    financeBillingPreview:async ids=>{assert.ok(!ids.includes('old'));return preview;}},{force:true});
  assert.equal(d.transactionContext.billingRows.some(row=>row.manualDisplayOnly),false);
  for(const [key,reason] of [['חוזה עצמאי','שולם חיצונית'],['unassigned','חלוקה חסרה']]){
    d.manualFundingCategory='source:'+key;d.manualFunderFilter='route:'+d.manualFundingCategory;
    const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
    assert.equal(doc.querySelector('[data-finance-manual-select-activity]').disabled,true);
    assert.ok(doc.body.textContent.includes(reason));
  }
});

test('changing sponsor cancels a pending search from the previous payer',async()=>{
  const d={...createFinanceVisitState(),...fixture(),view:'transactions',transactionTab:'editable',manualSearch:'active'};
  d.transactionContext.accounts=[];
  const root=document.createElement('div'),state={user:{role:'admin'}};
  const refresh=()=>{root.innerHTML=financeScreen.render(d,{state});};
  refresh();
  financeScreen.bind({root,data:d,state,api:{},rerender:refresh});
  try {
    root.querySelector('[data-finance-manual-search]').dispatchEvent(new window.Event('input',{bubbles:true}));
    const route=root.querySelector('[data-finance-manual-funding-category]');
    route.value='gefen';route.dispatchEvent(new window.Event('change',{bubbles:true}));
    await new Promise(resolve=>setTimeout(resolve,230));
    assert.equal(d.manualSearch,'');
  } finally {root._financeUnbind();}
});
