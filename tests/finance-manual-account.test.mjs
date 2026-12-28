import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { manualAccountViewHtml,prepareManualAccount,updateManualDraft,runManualAccount,manualFundingFilterOptions,manualFundingRouteOptions,manualSelectedFundingRoute,manualFilteredActivities,selectedManualActivityIds,toggleManualActivity,focusManualActivity,saveActiveManualDraft,previewSelectedManualAccounts,runSelectedManualAccounts,formatManualMoney,parseManualMoney,normalizeManualRecipientEmails,manualSelectedFundingSummary,manualSelectionSnapshot,updateManualConsolidatedField,manualPdfPreviewFilename,manualPdfReviewHtml,syncManualPdfPreviewDom,clearManualPdfPreviewUrls,activateManualPdfPreview,manualConsolidatedActivityRows,manualHourlyRate,setManualBillingScope,toggleAllVisibleManualActivities,syncManualActivitySelectionUi } from '../frontend/src/screens/finance-manual-account.js';
const data=()=>({manualFunderFilter:'authority:עיריית רחובות',collectionActivities:[{row_id:'a',school:'בית ספר',authority:'עיריית רחובות',activity_name:'קורס',activity_no:'123'}],transactionContext:{billingRows:[{activityRowId:'a',fundingSourceId:'r',funding:'רשות',payerName:'עיריית רחובות',period:'2026-09-01',institutionSymbol:'123',unbilledCount:2,issuableAmount:7000,eligible:true}]}});
test('Anglican Google AI course keeps 8000 as authoritative price and calculates hourly rate at full precision',()=>{
  const d={manualFunderFilter:'school:652',collectionActivities:[{row_id:'ai',school_id:652,school:'המשיח האנגליקאני',activity_name:'יישומי AI בשיתוף GOOGLE',activity_type:'course',price:8000,sessions:'10'}],
    transactionContext:{billingRows:[{activityRowId:'ai',activityType:'course',fundingSourceId:'independent',funding:'חוזה עצמאי',payerKey:'school:652',payerName:'המשיח האנגליקאני',institutionSymbol:'248724',period:null,manualMonth:'2026-11-01',plannedCount:10,fullFundingAmount:8000,fullFundingBlockedReason:'',customerEmail:'school@example.test',eligible:false}]}};
  const original=JSON.stringify(d.collectionActivities);prepareManualAccount(d,'ai');
  assert.equal(d.manualDraft.quantity,10);assert.equal(d.manualDraft.hours,15);assert.equal(d.manualDraft.amount,8000);
  assert.equal(manualHourlyRate(d.manualDraft),8000/15);
  let doc=new JSDOM(manualAccountViewHtml(d)).window.document;
  assert.equal(doc.querySelector('[data-finance-manual-hourly-rate]'),null);
  assert.equal(doc.querySelectorAll('.ds-fin-manual__billing-row > label').length,4);
  assert.deepEqual([...doc.querySelectorAll('.ds-fin-manual__billing-row > label')].map(x=>x.firstChild.textContent.trim()),
    ['מפגשים לחיוב | סה״כ מפגשים','שעות לחיוב | סה״כ שעות','מחיר הפעילות','סכום לחיוב']);
  const meetingRatio=doc.querySelectorAll('.ds-fin-manual__ratio')[0];
  const hoursRatio=doc.querySelectorAll('.ds-fin-manual__ratio')[1];
  assert.equal(meetingRatio.querySelector('[data-finance-manual-field="quantity"]').value,'10');
  assert.equal(meetingRatio.querySelector('output').textContent,'10');
  assert.equal(hoursRatio.querySelector('input').value,'15');
  assert.equal(hoursRatio.querySelector('output').textContent,'15');
  assert.doesNotMatch(manualAccountViewHtml(d),/מחיר למפגש|גורם מימון וחודש/);
  for(const [key,value] of [['quantity',9],['hours',12]])assert.equal(updateManualDraft(d,key,value),false);
  updateManualDraft(d,'amount','7,500.00');
  assert.equal(d.manualDraft.amount,7500);assert.equal(manualHourlyRate(d.manualDraft),8000/15);
  assert.equal(JSON.stringify(d.collectionActivities),original);
});
test('workshop and tour keep unit pricing when quantity or unit price changes',()=>{
  for(const activity_type of ['workshop','tour']){
    const d=data();d.collectionActivities[0].activity_type=activity_type;prepareManualAccount(d,'a');
    updateManualDraft(d,'quantity',3);assert.equal(d.manualDraft.amount,10500);assert.equal(d.manualDraft.hours,0);
    updateManualDraft(d,'unit_price','3,000.00');assert.equal(d.manualDraft.amount,9000);
    assert.doesNotMatch(manualAccountViewHtml(d),/data-finance-manual-hourly-rate/);assert.match(manualAccountViewHtml(d),/מחיר ליחידה/);
  }
});
test('payer-first selection separates Gefen schools and pre-fills permitted balances and payer recipients',()=>{
  const d={collectionActivities:[{row_id:'a',school_id:1,school:'א',activity_name:'קורס א'},{row_id:'b',school_id:2,school:'ב',activity_name:'קורס ב'}],transactionContext:{billingRows:[
    {activityRowId:'a',fundingSourceId:'g',funding:'גפן',gefenFunding:true,payerKey:'school:1',payerName:'א',period:'2026-10-01',plannedCount:10,fullFundingAmount:8000,fullFundingBlockedReason:'',customerEmail:'a@example.test'},
    {activityRowId:'b',fundingSourceId:'g',funding:'גפן',gefenFunding:true,payerKey:'school:2',payerName:'ב',period:'2026-10-01',plannedCount:10,fullFundingAmount:8000,fullFundingBlockedReason:'minimum',eligible:false}
  ]}};
  assert.deepEqual(manualFilteredActivities(d),[]);assert.deepEqual(manualFundingFilterOptions(d).map(x=>x.key),['school:1','school:2']);
  d.manualFunderFilter='school:1';assert.deepEqual(manualFilteredActivities(d).map(x=>x.row_id),['a']);toggleManualActivity(d,'a',true);
  assert.equal(d.manualDraft.billing_basis,'full_funding');assert.equal(d.manualDraft.amount,8000);assert.equal(d.manualDraft.customer_email,'a@example.test');
  const doc=new JSDOM(manualAccountViewHtml(d)).window.document;assert.ok([...doc.querySelectorAll('details')].every(x=>!x.open));
  const summary=doc.querySelector('[data-finance-manual-selection] > summary');summary.click();assert.equal(summary.parentElement.open,true);summary.click();assert.equal(summary.parentElement.open,false);
});
test('manual wizard selects existing activity/funder and edits document fields without touching source data',()=>{
  const d=data();const source=JSON.stringify(d.collectionActivities);prepareManualAccount(d,'a');
  assert.equal(d.manualDraft.amount,7000);assert.equal(d.manualDraft.quantity,2);assert.equal(d.manualFundingKey,'r|2026-09-01');
  updateManualDraft(d,'description','תיאור למסמך');updateManualDraft(d,'amount',6000);
  assert.equal(d.manualDraft.unit_price,3000);assert.equal(JSON.stringify(d.collectionActivities),source);
  const html=manualAccountViewHtml(d);assert.match(html,/הפקה עם עריכה/);assert.match(html,/תיאור למסמך/);assert.doesNotMatch(html,/data-finance-manual-confirm/);
  assert.match(html,/data-finance-manual-select-activity[^>]*value="a"[^>]*checked/);
  assert.doesNotMatch(html,/בית ספר · קורס · a/);
  assert.match(html,/ds-fin-manual__activity-grid|ds-fin-manual__grid/);
});
test('editing invalidates preview; only a reviewed PDF can be confirmed with its server revision',async()=>{
  const d=data();prepareManualAccount(d,'a');await assert.rejects(runManualAccount(d,{}),/מקדימה/);
  d.manualQuote={revision:'server-version'};d.manualPdf='base64';updateManualDraft(d,'amount',6000);assert.equal(d.manualQuote,null);
  d.manualQuote={revision:'server-version'};let payload;
  await runManualAccount(d,{reserveFinanceManualAccount:async p=>{payload=p;return{id:'x'};},dispatchFinanceTransactionAccount:async()=>({})});
  assert.equal(payload.activity,'a');assert.equal(payload.funder,'r');assert.equal(payload.revision,'server-version');
});

test('manual retry preserves the invoice request identity after an uncertain dispatch outcome',async()=>{
  const d=data();prepareManualAccount(d,'a');d.manualQuote={revision:'v1'};const keys=[];
  const api={reserveFinanceManualAccount:async p=>{keys.push(p.idempotencyKey);return{id:'existing'};},
    dispatchFinanceTransactionAccount:async()=>{throw Error('response lost');},cancelFinanceTransactionReservation:async()=>{throw Error('already issued');}};
  await assert.rejects(runManualAccount(d,api),/response lost/);await assert.rejects(runManualAccount(d,api),/response lost/);
  assert.equal(keys[0],keys[1]);
});
test('manual search includes school activity authority and stable identifier; no new activity input exists',()=>{
  const d=data();d.manualSearch='רחובות';assert.match(manualAccountViewHtml(d),/value="a"/);
  d.manualSearch='אין פעילות כזו';assert.doesNotMatch(manualAccountViewHtml(d),/value="a"/);
});
test('full funding before performance uses the selected financier budget and retains a separate basis',()=>{
  const d=data();Object.assign(d.transactionContext.billingRows[0],{eligible:false,period:null,manualMonth:'2026-12-01',plannedCount:4,unbilledCount:0,issuableAmount:0,fullFundingAmount:7000,fullFundingBlockedReason:''});
  prepareManualAccount(d,'a');assert.equal(d.manualDraft.billing_basis,'full_funding');assert.equal(d.manualDraft.amount,7000);assert.equal(d.manualDraft.quantity,4);assert.equal(d.manualFundingKey,'r|2026-12-01');
  assert.match(manualAccountViewHtml(d),/data-manual-fill="a"/);
  assert.doesNotMatch(manualAccountViewHtml(d),/data-finance-manual-scope/);
});

test('manual issuance filters by actual funder, not school; mixed funding selects the right share',()=>{
  const d={
    collectionActivities:[
      {row_id:'a',school:'אוסישקין',authority:'נהרייה',authority_id:11,activity_name:'ביומימיקרי',funding:'גפן + רשות'},
      {row_id:'b',school:'הרצל',authority:'עכו',authority_id:22,activity_name:'ביומימיקרי',funding:'רשות'},
      {row_id:'c',school:'אוסישקין',authority:'נהרייה',authority_id:11,activity_name:'חלל',funding:'גפן'},
      {row_id:'d',school:'גולדה',authority:'חיפה',authority_id:33,activity_name:'חלל',funding:'רמי שני'}
    ],
    transactionContext:{billingRows:[
      {activityRowId:'a',fundingSourceId:'g',funding:'גפ״ן',period:'2026-10-01',eligible:true,unbilledCount:2,issuableAmount:2000},
      {activityRowId:'a',fundingSourceId:'r',funding:'רשות',payerName:'נהרייה',period:'2027-02-01',eligible:true,unbilledCount:2,issuableAmount:3000},
      {activityRowId:'b',fundingSourceId:'r',funding:'רשות',payerName:'עכו',period:'2027-02-01',eligible:true,unbilledCount:2,issuableAmount:3000},
      {activityRowId:'c',fundingSourceId:'g',funding:'גפן',period:'2026-10-01',eligible:true,unbilledCount:2,issuableAmount:2000},
      {activityRowId:'d',fundingSourceId:'s',funding:'רמי שני',period:'2027-02-01',eligible:true,unbilledCount:2,issuableAmount:3000}
    ]}
  };
  const options=manualFundingFilterOptions(d);
  assert.ok(options.some(f=>f.label==='רמי שני'));
  assert.equal(options.filter(f=>f.key.startsWith('authority:')).length,2);
  const gefen=options.find(f=>f.key.startsWith('school:')&&f.label==='אוסישקין');
  d.manualFunderFilter=gefen.key;
  assert.deepEqual(manualFilteredActivities(d).map(a=>a.row_id),['a','c']);
  prepareManualAccount(d,'a');
  assert.equal(d.manualFundingKey,'g|2026-10-01');
  const authority=options.find(f=>f.label==='נהרייה');
  d.manualFunderFilter=authority.key;
  assert.deepEqual(manualFilteredActivities(d).map(a=>a.row_id),['a']);
  prepareManualAccount(d,'a');
  assert.equal(d.manualFundingKey,'r|2027-02-01');
  const html=manualAccountViewHtml(d);
  assert.match(html,/data-finance-manual-funder-filter/);
  assert.match(html,/נהרייה/);
  assert.doesNotMatch(html,/value="g\|2026-10-01"/);
  assert.match(html,/ביומימיקרי/);
  assert.doesNotMatch(html,/הרצל \| עכו \| ביומימיקרי/);
});
test('unresolved funding is not offered as a shared payer',()=>{
  const d={collectionActivities:[{row_id:'missing',school:'שקמה',funding:'גפן'}],transactionContext:{billingRows:[{activityRowId:'missing',fundingSourceId:null,funding:'גפן',blockedReason:'חסרה חלוקה'}]}};
  assert.deepEqual(manualFundingFilterOptions(d),[]);assert.deepEqual(manualFilteredActivities(d),[]);
});

test('multiple activities for one financer issue exactly one account with all lines', async () => {
  const d=data();
  d.collectionActivities.push({...d.collectionActivities[0],row_id:'b',school:'בית ספר שני'});
  d.transactionContext.billingRows.push({...d.transactionContext.billingRows[0],activityRowId:'b',issuableAmount:4300});
  d.manualFunderFilter='authority:עיריית רחובות';
  toggleManualActivity(d,'a',true);
  toggleManualActivity(d,'b',true);
  updateManualDraft(d,'amount',4000);
  saveActiveManualDraft(d);
  const requests=[];
  const api={
    previewFinanceFunderBatchAccount:async items=>{
      requests.push(items);
      return {quote:{revision:'combined-rev',total_amount:11300,finance_transaction_account_lines:[{},{}]},pdfBase64:'COMBINEDPDF'};
    },
    reserveFinanceFunderBatchAccount:async request=>({id:'one-account',total_amount:11300,request}),
    dispatchFinanceTransactionAccount:async payload=>({document:'issued',id:payload.accountId})
  };
  const previews=await previewSelectedManualAccounts(d,api);
  assert.equal(previews.length,1);
  assert.equal(requests.length,1);
  assert.deepEqual(requests[0].map(item=>item.activity),['a','b']);
  assert.equal(requests[0][0].draft.amount,7000);
  assert.equal(requests[0][1].draft.amount,4000);
  const view=manualAccountViewHtml(d);
  assert.match(view,/אישור והפקה/);
  assert.match(view,/חשבון מרוכז לבדיקה/);
  assert.doesNotMatch(view,/data-finance-manual-pdf-open="consolidated"/);
  assert.match(view,/data-finance-manual-pdf-download="consolidated"/);
  assert.doesNotMatch(view,/<iframe/,'PDF extension cannot hijack an embedded viewer');
  assert.doesNotMatch(view,/COMBINEDPDF/,'base64 must not be embedded into HTML');
  assert.doesNotMatch(view,/אישור והפקת 2 חשבונות/);
  const issued=await runSelectedManualAccounts(d,api);
  assert.equal(issued.length,1);
  assert.equal(issued[0].reserved.id,'one-account');
  assert.equal(issued[0].reserved.request.revision,'combined-rev');
});
test('multi-activity preview requires a financer, invalidates on edit, and cancels failed dispatch',async()=>{
  const d=data();
  d.collectionActivities.push({...d.collectionActivities[0],row_id:'b'});
  d.transactionContext.billingRows.push({...d.transactionContext.billingRows[0],activityRowId:'b'});
  toggleManualActivity(d,'a',true);
  toggleManualActivity(d,'b',true);
  d.manualFunderFilter='';
  await assert.rejects(previewSelectedManualAccounts(d,{}),/גורם מימון/);
  d.manualFunderFilter='authority:עיריית רחובות';
  const api={previewFinanceFunderBatchAccount:async()=>({quote:{revision:'r1'},pdfBase64:'pdf'})};
  await previewSelectedManualAccounts(d,api);
  updateManualDraft(d,'description','edited');
  assert.equal(d.manualConsolidatedPreview,null);
  await previewSelectedManualAccounts(d,api);
  let cancelled='';
  await assert.rejects(runSelectedManualAccounts(d,{
    reserveFinanceFunderBatchAccount:async()=>({id:'one'}),
    dispatchFinanceTransactionAccount:async()=>{throw Error('dispatch failed');},
    cancelFinanceTransactionReservation:async id=>{cancelled=id}
  }),/dispatch failed/);
  assert.equal(cancelled,'one');
});
test('non-school payer does not inherit a school semel or invent a customer number',()=>{
  const d=data();d.transactionContext.billingRows[0].gefenFunding=false;
  d.transactionContext.billingRows[0].institutionSymbol='211466';
  prepareManualAccount(d,'a');
  assert.equal(d.manualDraft.institution_symbol,'');
  const html=manualAccountViewHtml(d);
  assert.match(html,/מספר לקוח \(אם קיים\)/);
  assert.match(html,/בדיקת החשבון/);
  assert.doesNotMatch(html,/סמל מוסד \/ מספר לקוח/);
});
test('Gefen payer retains school institution symbol',()=>{
  const d=data();d.manualFunderFilter='school:בית ספר';d.transactionContext.billingRows[0].gefenFunding=true;
  d.transactionContext.billingRows[0].institutionSymbol='211466';
  prepareManualAccount(d,'a');
  assert.equal(d.manualDraft.institution_symbol,'211466');
  assert.match(manualAccountViewHtml(d),/סמל מוסד/);
});

test('manual invoice displays grouped payer amounts and keeps numeric values in the draft',()=>{
  assert.equal(formatManualMoney(17500),'17,500.00');
  assert.equal(formatManualMoney(4500),'4,500.00');
  assert.equal(parseManualMoney('17,500.00'),17500);
  assert.equal(parseManualMoney('1,250.75'),1250.75);
  assert.equal(parseManualMoney('1250.75'),1250.75);
  assert.ok(Number.isNaN(parseManualMoney('1,25.00')));
  const d=data();prepareManualAccount(d,'a');
  const html=manualAccountViewHtml(d);
  assert.match(html,/7,000\.00 ₪/);
  assert.match(html,/data-finance-manual-field="amount" value="7,000\.00"/);
  // Authority funding keeps amounts only; hourly rate is Gefen-only in the editor.
  assert.doesNotMatch(html,/data-finance-manual-hourly-rate/);
  assert.equal(manualHourlyRate(d.manualDraft),7000/3);
  updateManualDraft(d,'amount','6,500.50');
  assert.equal(updateManualDraft(d,'unit_price','1,250.00'),false);
  assert.equal(d.manualDraft.amount,6500.5);
  assert.ok(Number.isFinite(d.manualDraft.amount));
});
test('money input formatting retains enough unit-price precision for server amount validation',()=>{
  const d=data();d.transactionContext.billingRows[0].unbilledCount=11;d.transactionContext.billingRows[0].issuableAmount=2500;
  prepareManualAccount(d,'a');
  const shown=formatManualMoney(d.manualDraft.unit_price,{unitPrice:true});
  const parsed=parseManualMoney(shown);
  assert.equal(Math.round(parsed*11*100)/100,2500);
  assert.match(shown,/^227\.2727/);
});


test('email recipient field supports multiple comma-separated addresses and normalizes legacy semicolons', () => {
  const d=data();
  d.transactionContext.billingRows[0].customerEmail='finance@example.com;manager@example.com';
  prepareManualAccount(d,'a');
  assert.equal(d.manualDraft.customer_email,'finance@example.com, manager@example.com');
  const dom=new JSDOM(manualAccountViewHtml(d));
  const input=dom.window.document.querySelector('[data-finance-manual-field="customer_email"]');
  assert.equal(input.type,'email');
  assert.equal(input.multiple,true,'native HTML multi-recipient validation must be enabled');
  assert.equal(normalizeManualRecipientEmails(input.value),'finance@example.com, manager@example.com');
  assert.equal(input.checkValidity(),true,'both recipients are valid');
  assert.equal(normalizeManualRecipientEmails('first@example.com; second@example.com, third@example.com'),
    'first@example.com, second@example.com, third@example.com');
  assert.equal(updateManualDraft(d,'customer_email','one@example.com;two@example.com'),undefined);
  assert.equal(d.manualDraft.customer_email,'one@example.com, two@example.com');
  input.value='one@example.com, invalid-email';
  assert.equal(input.checkValidity(),false,'an invalid recipient must still be rejected');
  dom.window.close();
});

test('consolidated funder displays the total of all selected activities, not only the active one',async()=>{
  const d={...data(),manualFunderFilter:'funding:s',collectionActivities:[],transactionContext:{billingRows:[]}};
  for(const [id,amount,school] of [['a',10000,'א'],['b',7000,'ב'],['c',5000,'ג']]){
    d.collectionActivities.push({row_id:id,school,activity_name:'בינה מלאכותית',activity_no:'9545',funding:'רמי שני'});
    d.transactionContext.billingRows.push({
      activityRowId:id,fundingSourceId:'s',funding:'רמי שני',payerName:'רמי שני',
      customerEmail:'finance@sponsor.example',period:'2026-11-01',manualMonth:'2026-11-01',
      plannedCount:8,eligible:false,fullFundingAmount:amount,fullFundingBlockedReason:'',issuableAmount:0,
      gefenFunding:false
    });
    toggleManualActivity(d,id,true);
  }
  assert.equal(manualSelectedFundingSummary(d).amount,22000);
  const html=manualAccountViewHtml(d);
  assert.match(html,/3 פעילויות/);
  assert.match(html,/22,000\.00 ₪/);
  assert.match(html,/בדיקה והפקה/);
  assert.doesNotMatch(html,/בית ספר בפעילות הנערכת|סכום פעילות זו/);
  assert.doesNotMatch(html,/חשבון מרוכז — ללא בית ספר יחיד/);
  assert.match(html,/data-finance-manual-field="customer_email"/);
  assert.match(html,/data-finance-manual-preview/);
  assert.doesNotMatch(html,/סכום החשבון/);
  assert.equal(d.manualDraft.customer_email,'finance@sponsor.example','payer recipients arrive from the authoritative billing row');

  updateManualDraft(d,'customer_email','payer@example.com;finance@example.com');
  saveActiveManualDraft(d);
  assert.equal(d.manualFunderRecipientEmail,'payer@example.com, finance@example.com');
  const requests=[];
  await previewSelectedManualAccounts(d,{previewFinanceFunderBatchAccount:async items=>{
    requests.push(items);
    return {quote:{revision:'sponsor-revision',total_amount:22000},pdfBase64:'PDF'};
  }});
  assert.equal(requests.length,1);
  assert.equal(requests[0].length,3);
  assert.deepEqual(requests[0].map(item=>item.draft.amount),[10000,7000,5000]);
  assert.deepEqual(requests[0].map(item=>item.draft.customer_email),Array(3).fill('payer@example.com, finance@example.com'));
  assert.equal(requests[0].every(item=>item.draft.customer_name==='רמי שני'),true);
  assert.match(manualAccountViewHtml(d),/22,000\.00 ₪/);

  // When editing a different activity, the financer recipient remains common.
  toggleManualActivity(d,'b',true);
  assert.equal(d.manualDraft.customer_email,'payer@example.com, finance@example.com');
  assert.equal(manualSelectionSnapshot(d,'a').draft.customer_email,'payer@example.com, finance@example.com');
});

test('Gefen manual invoice keeps its original school recipients',()=>{
  const d=data();
  d.transactionContext.billingRows[0].customerEmail='school@example.com;principal@example.com';
  d.transactionContext.billingRows[0].gefenFunding=true;d.manualFunderFilter='school:בית ספר';
  prepareManualAccount(d,'a');
  assert.equal(d.manualDraft.customer_email,'school@example.com, principal@example.com');
});

test('consolidated invoice previews use Blob URLs and download under a descriptive filename',()=>{
  const d=data();
  prepareManualAccount(d,'a');
  const pdfBase64=Buffer.from('%PDF-1.4\\nminimal sample').toString('base64');
  d.manualConsolidatedPreview={
    items:Array.from({length:29},(_,i)=>({activity:'activity'+i})),
    quote:{customer_name_snapshot:'רמי שני',issue_date:'2026-10-30',total_amount:265750},
    pdfBase64
  };
  const html=manualAccountViewHtml(d);
  assert.equal(html.includes('data:application/pdf;base64'),false);
  assert.doesNotMatch(html,/%PDF-1.4|minimal sample/);
  const dom=new JSDOM(html);
  const root=dom.window.document.body;
  const revoked=[];
  let count=0;
  const scope={
    URL:{
      createObjectURL:()=>`blob:invoice-preview-${++count}`,
      revokeObjectURL:(url)=>revoked.push(url)
    },
    atob:(value)=>Buffer.from(value,'base64').toString('binary')
  };
  syncManualPdfPreviewDom(root,d,scope);
  assert.equal(root.querySelector('iframe'),null);
  assert.equal(root.querySelector('[data-finance-manual-pdf-open="consolidated"]'),null);
  assert.ok(root.querySelector('[data-finance-manual-pdf-download="consolidated"]'));
  const opens=[];
  const clicked=[];
  const originalClick=dom.window.HTMLAnchorElement.prototype.click;
  dom.window.HTMLAnchorElement.prototype.click=function(){
    clicked.push({href:this.getAttribute('href'),filename:this.download});
  };
  assert.equal(activateManualPdfPreview(root,'consolidated','open',{open:(...args)=>opens.push(args)}),true);
  assert.deepEqual(opens,[['blob:invoice-preview-1','_blank','noopener']]);
  assert.equal(activateManualPdfPreview(root,'consolidated','download',scope),true);
  assert.deepEqual(clicked,[{
    href:'blob:invoice-preview-1',
    filename:'טיוטת חשבון עסקה - רמי שני - 29 פעילויות - 30.10.2026.pdf'
  }]);
  dom.window.HTMLAnchorElement.prototype.click=originalClick;
  syncManualPdfPreviewDom(root,d,scope);
  assert.equal(count,1,'re-render with the same PDF must reuse its Blob URL');
  d.manualConsolidatedPreview=null;
  syncManualPdfPreviewDom(root,d,scope);
  assert.deepEqual(revoked,['blob:invoice-preview-1']);
  clearManualPdfPreviewUrls(root,scope.URL);
  assert.equal(manualPdfPreviewFilename({customer_name_snapshot:'רמי/שני',issue_date:'2026-10-30'}),
    'טיוטת חשבון עסקה - רמי שני - 30.10.2026.pdf');
  dom.window.close();
});

test('single-invoice PDF preview also provides a named download rather than inline base64',()=>{
  const d=data();prepareManualAccount(d,'a');
  d.manualQuote={customer_name_snapshot:'עיריית רחובות',issue_date:'2026-10-30'};
  d.manualPdf='JVBERi0=';
  const html=manualAccountViewHtml(d);
  assert.match(html,/data-finance-manual-pdf-download="single"/);
  assert.doesNotMatch(html,/data-finance-manual-pdf-open="single"/);
  assert.doesNotMatch(html,/<iframe/);
  assert.equal(html.includes('data:application/pdf;base64'),false);
});

test('consolidated invoice shows every school, not only the school of the active activity',()=>{
  const d={
    manualFundingCategory:'source:רמי שני',
    manualFunderFilter:'route:source:רמי שני',
    collectionActivities:Array.from({length:29},(_,i)=>({
      row_id:'act'+i, school:'בית ספר '+(i+1),activity_name:'קורס '+(i+1),authority:'עכו'
    })),
    transactionContext:{billingRows:Array.from({length:29},(_,i)=>({
      activityRowId:'act'+i,fundingSourceId:'s',funding:'רמי שני',payerName:'רמי שני',payerKey:'funding:s',
      fullFundingAmount:i===28?5750:10000,plannedCount:10
    }))},
    manualActivityId:'act0',
    manualSelectedActivityIds:Array.from({length:29},(_,i)=>'act'+i),
    manualDraft:{amount:10000},
    manualActivityDrafts:Object.fromEntries(Array.from({length:29},(_,i)=>['act'+i,{
      draft:{amount:i===28?5750:10000}, fundingKey:'s|2026-11-01'
    }]))
  };
  // Exercise a large mixed-amount consolidated selection.
  assert.equal(manualConsolidatedActivityRows(d).length,29);
  const html=manualAccountViewHtml(d);
  const document=new JSDOM(html).window.document;
  assert.match(html,/29 פעילויות/);
  assert.match(html,/285,750\.00 ₪/);
  const table=document.querySelector('.ds-fin-manual__selected-schools table');
  assert.ok(table,'a consolidated invoice must list the schools');
  assert.equal(table.querySelectorAll('tbody tr').length,29);
  assert.ok(table.textContent.includes('בית ספר 29'));
  assert.ok(table.textContent.includes('קורס 29'));
  assert.doesNotMatch(html,/חשבון מרוכז — ללא בית ספר יחיד/);
  assert.match(html,/בדיקה והפקה/);
  assert.doesNotMatch(html,/בית ספר בפעילות הנערכת|סכום פעילות זו/);
  assert.equal(document.querySelector('[data-finance-manual-activity]').value,'');
  assert.equal(document.querySelector('[data-finance-manual-field="customer_name"]').value,'');
  assert.equal(document.querySelector('.ds-fin-manual__selected-schools').open,false);
});

test('bulk payer fields update every selected activity and preserve per-school financial allocation',()=>{
  const d=data();
  d.manualFunderFilter='authority:עיריית רחובות';
  d.collectionActivities.push({...d.collectionActivities[0],row_id:'b',school:'בית ספר שני'});
  d.transactionContext.billingRows.push({...d.transactionContext.billingRows[0],activityRowId:'b',issuableAmount:4300});
  toggleManualActivity(d,'a',true);
  toggleManualActivity(d,'b',true);
  const original=manualSelectedFundingSummary(d).amount;
  assert.equal(d.manualBulkEditingActivityId,'');
  updateManualConsolidatedField(d,'customer_email','account@example.com;backup@example.com');
  updateManualConsolidatedField(d,'customer_name','עיריית רחובות');
  updateManualConsolidatedField(d,'institution_symbol','123');
  const requests=['a','b'].map(id=>manualSelectionSnapshot(d,id));
  assert.deepEqual(requests.map(row=>row.draft.customer_email),Array(2).fill('account@example.com, backup@example.com'));
  assert.deepEqual(requests.map(row=>row.draft.customer_name),Array(2).fill('עיריית רחובות'));
  assert.deepEqual(requests.map(row=>row.draft.institution_symbol),Array(2).fill('123'));
  assert.equal(manualSelectedFundingSummary(d).amount,original,'editing payer cannot change per-activity amounts');
  const first=manualAccountViewHtml(d);
  assert.match(first,/בדיקה והפקה/);
  assert.doesNotMatch(first,/בית ספר בפעילות הנערכת/);
  d.manualBulkEditingActivityId='b';
  focusManualActivity(d,'b');
  const second=manualAccountViewHtml(d);
  assert.match(second,/<option value="b" selected>/);
  assert.equal(new JSDOM(second).window.document.querySelectorAll('.ds-fin-manual__selected-schools tbody tr').length,2);
  assert.match(second,/data-finance-manual-preview/);
  d.manualBulkEditingActivityId='';
  assert.doesNotMatch(manualAccountViewHtml(d),/בית ספר בפעילות הנערכת/);
});

test('manual course performance separates the 8000 activity price from 2400 billed for 3 of 10 meetings',()=>{
  const d={
    manualFundingCategory:'gefen',
    manualFunderFilter:'school:בית ספר',
    collectionActivities:[{row_id:'a',school:'בית ספר',authority:'עיריית רחובות',activity_name:'קורס',activity_no:'123',price:8000}],
    transactionContext:{billingRows:[{activityRowId:'a',fundingSourceId:'g',funding:'גפ״ן',gefenFunding:true,payerKey:'school:בית ספר',payerName:'בית ספר',period:'2026-09-01',eligible:true,plannedCount:10,plannedHours:15,activityPrice:8000,fundingAmount:8000,unbilledCount:3,unbilledHours:4.5,issuableAmount:2400,fullFundingAmount:8000,fullFundingBlockedReason:'',unbilledSlots:[1,2,3].map(slot=>({slot,date:`2026-10-0${slot}`,remainingAmount:800,remainingHours:1.5}))}]}
  };
  const row=d.transactionContext.billingRows[0];
  toggleManualActivity(d,'a',true);assert.equal(d.manualDraft.amount,8000);setManualBillingScope(d,'partial');
  assert.equal(d.manualDraft.amount,2400);assert.equal(d.manualDraft.hours,4.5);assert.equal(d.manualDraft.planned_hours,15);assert.equal(d.manualDraft.activity_price,8000);assert.equal(manualHourlyRate(d.manualDraft),8000/15);
  const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
  assert.deepEqual([...doc.querySelectorAll('.ds-fin-manual__billing-row input')].map(x=>x.value),['3','4.5','8,000.00','533.33','2,400.00']);
  assert.match(doc.querySelector('[data-finance-manual-hourly-rate]').value,/533.33/);
  updateManualDraft(d,'quantity',2);assert.equal(d.manualDraft.hours,3);assert.equal(d.manualDraft.amount,1600);
  assert.equal(updateManualDraft(d,'amount',100),false);assert.equal(updateManualDraft(d,'hours',1),false);
  setManualBillingScope(d,'full');assert.equal(d.manualDraft.amount,8000);assert.equal(d.manualDraft.hours,15);assert.equal(d.collectionActivities[0].price,8000);
  assert.equal(row.fundingAmount,8000);
});

test('course selection sums currency cents without floating point overbilling',()=>{
  const d=data();Object.assign(d.transactionContext.billingRows[0],{unbilledCount:3,issuableAmount:0.3,unbilledSlots:[1,2,3].map(slot=>({slot,remainingAmount:0.1,remainingHours:1.5}))});
  prepareManualAccount(d,'a');updateManualDraft(d,'quantity',3);assert.equal(d.manualDraft.amount,0.3);assert.equal(d.manualDraft.hours,4.5);
});

test('manual issuance asks for funding route first, then schools for Gefen or authorities for municipality funding',()=>{
  const d={collectionActivities:[
    {row_id:'g1',school_id:1,school:'בית ספר א',activity_name:'ביומימיקרי'},
    {row_id:'g2',school_id:2,school:'בית ספר ב',activity_name:'חלל'},
    {row_id:'r1',authority_id:5,authority:'עיריית רחובות',school:'בית ספר ג',activity_name:'הכשרה'}
  ],transactionContext:{billingRows:[
    {activityRowId:'g1',fundingSourceId:'g',funding:'גפ״ן',gefenFunding:true,payerKey:'school:1',payerName:'בית ספר א'},
    {activityRowId:'g2',fundingSourceId:'g',funding:'גפן',gefenFunding:true,payerKey:'school:2',payerName:'בית ספר ב'},
    {activityRowId:'r1',fundingSourceId:'r',funding:'רשות',payerKey:'authority:5',payerName:'עיריית רחובות'}
  ]}};
  assert.deepEqual(manualFundingRouteOptions(d).map(r=>r.key),['gefen','authority']);
  const first=new JSDOM(manualAccountViewHtml(d)).window.document;
  assert.ok(first.querySelector('[data-finance-manual-funding-category]'));
  assert.equal(first.querySelector('[data-finance-manual-funder-filter]'),null);
  d.manualFundingCategory='gefen';
  let doc=new JSDOM(manualAccountViewHtml(d)).window.document;
  assert.match(doc.querySelector('[data-finance-manual-funder-filter]').parentElement.textContent,/בית ספר/);
  assert.deepEqual([...doc.querySelectorAll('[data-finance-manual-funder-filter] option')].slice(1).map(o=>o.textContent),['בית ספר א · רשות: לא משויכת','בית ספר ב · רשות: לא משויכת']);
  d.manualFundingCategory='authority';
  doc=new JSDOM(manualAccountViewHtml(d)).window.document;
  assert.match(doc.querySelector('[data-finance-manual-funder-filter]').parentElement.textContent,/רשות/);
  assert.deepEqual([...doc.querySelectorAll('[data-finance-manual-funder-filter] option')].slice(1).map(o=>o.textContent),['עיריית רחובות · רשות']);
  assert.equal(manualSelectedFundingRoute({...d,manualFundingCategory:'',manualFunderFilter:'school:1'}),'gefen');
});

test('manual activity selector uses compact rows with aligned labels and no nested expansion cards',()=>{
  const d=data();
  const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
  const group=doc.querySelector('[data-finance-manual-selection]');
  assert.ok(group);
  assert.equal(group.querySelectorAll('details').length,0);
  const rows=[...group.querySelectorAll('.ds-fin-manual__activity-row')];
  assert.equal(rows.length,1);
  assert.equal(rows[0].querySelectorAll('[data-finance-manual-select-activity]').length,1);
  assert.match(rows[0].querySelector('.ds-fin-manual__activity-title').textContent,/קורס/);
  assert.match(rows[0].querySelector('.ds-fin-manual__activity-price').textContent,/7,000/);
  assert.ok(group.querySelector('.ds-fin-manual__selection-toolbar [data-finance-manual-select-all]'));
});

test('payer options include authority context without changing payer identities',()=>{
  const d={manualFundingCategory:'gefen',collectionActivities:[
    {row_id:'a',school:'א',authority:'עכו',activity_name:'חלל'},
    {row_id:'b',school:'ב',authority:'נהרייה',activity_name:'חלל'}
  ],transactionContext:{billingRows:[
    {activityRowId:'a',fundingSourceId:'g',funding:'גפ״ן',gefenFunding:true,payerKey:'school:a',payerName:'א'},
    {activityRowId:'b',fundingSourceId:'g',funding:'גפ״ן',gefenFunding:true,payerKey:'school:b',payerName:'ב'}
  ]}};
  const options=manualFundingFilterOptions(d);
  assert.deepEqual(options.map(p=>p.key),['school:a','school:b']);
  assert.deepEqual(options.map(p=>p.displayLabel),['א · רשות: עכו','ב · רשות: נהרייה']);
  const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
  assert.deepEqual([...doc.querySelectorAll('[data-finance-manual-funder-filter] option')].slice(1).map(x=>x.textContent),options.map(p=>p.displayLabel));
});
test('manual activity editing is optional and initially collapsed while source invoice values remain visible',()=>{
  const d={collectionActivities:[{row_id:'a',school:'א',authority:'חיפה',activity_name:'חלל'},{row_id:'b',school:'ב',authority:'חיפה',activity_name:'ביומימיקרי'}],transactionContext:{billingRows:[
    {activityRowId:'a',fundingSourceId:'r',funding:'רשות',payerKey:'authority:1',payerName:'חיפה',fullFundingAmount:4000,plannedCount:4,plannedHours:6},
    {activityRowId:'b',fundingSourceId:'r',funding:'רשות',payerKey:'authority:1',payerName:'חיפה',fullFundingAmount:4000,plannedCount:4,plannedHours:6}
  ]},manualFunderFilter:'authority:1'};
  toggleManualActivity(d,'a',true);
  toggleManualActivity(d,'b',true);
  const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
  const disclosure=doc.querySelector('.ds-fin-manual__optional-edit');
  assert.ok(disclosure);
  assert.equal(disclosure.open,false);
  assert.ok(disclosure.querySelector('[data-finance-manual-activity]'));
  assert.equal(doc.querySelector('.ds-fin-manual__billing-row'),null,'bulk mode must not show one arbitrary activity');
  assert.match(doc.querySelector('[data-finance-manual-selection-summary]').textContent,/רשות/);
});

test('named sponsors are selected once as financing source with no duplicate payer field',()=>{
 const d={
   manualFundingCategory:'source:ויצו',manualFunderFilter:'route:source:ויצו',
   collectionActivities:[
    {row_id:'a',school:'בית ספר א',authority:'חדרה',activity_name:'ביומימיקרי',activity_no:'53828'},
    {row_id:'b',school:'בית ספר ב',authority:'עכו',activity_name:'חלל',activity_no:'57651'}
   ],
   transactionContext:{billingRows:[
    {activityRowId:'a',fundingSourceId:'w',funding:'ויצו',payerName:'ויצו',payerKey:'funding:w',fullFundingAmount:8000},
    {activityRowId:'b',fundingSourceId:'w',funding:'ויצו',payerName:'ויצו',payerKey:'funding:w',fullFundingAmount:9000}
   ]}
 };
 assert.deepEqual(manualFilteredActivities(d).map(a=>a.row_id),['a','b']);
 const html=manualAccountViewHtml(d);const doc=new JSDOM(html).window.document;
 assert.equal(doc.querySelectorAll('[data-finance-manual-funding-category]').length,1);
 assert.equal(doc.querySelectorAll('[data-finance-manual-funder-filter]').length,0);
 assert.equal(doc.querySelectorAll('.ds-fin-manual__selectors label').length,1);
 assert.match(doc.querySelector('[data-finance-manual-selection-summary]').textContent,/ויצו · 2 פעילויות/);
 assert.doesNotMatch(doc.querySelector('[data-finance-manual-selection-summary]').textContent,/חדרה, עכו/);
 assert.equal(doc.querySelector('.ds-fin-manual__activity-school').textContent,'בית ספר א');
 assert.equal(doc.querySelector('.ds-fin-manual__activity-authority').textContent,'חדרה');
 assert.equal(doc.querySelector('.ds-fin-manual__activity-gefen').textContent,'53828');
 toggleManualActivity(d,'a',true);toggleManualActivity(d,'b',true);
 assert.deepEqual(selectedManualActivityIds(d).sort(),['a','b']);
 assert.equal(d.manualDraft.customer_name,'ויצו');
});
test('municipal funding still requires authority, and Gefen still requires separate school selection',()=>{
 const d={collectionActivities:[
  {row_id:'a',school:'א',authority:'רחובות',activity_name:'חלל'},
  {row_id:'b',school:'ב',authority:'נהרייה',activity_name:'ביומימיקרי'}
 ],transactionContext:{billingRows:[
  {activityRowId:'a',fundingSourceId:'r',funding:'רשות',payerName:'רחובות',payerKey:'authority:1'},
  {activityRowId:'b',fundingSourceId:'g',funding:'גפ״ן',gefenFunding:true,payerName:'ב',payerKey:'school:2'}
 ]}};
 for(const [route,label] of [['authority','רשות'],['gefen','בית ספר']]){
  d.manualFundingCategory=route;d.manualFunderFilter='';
  const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
  assert.match(doc.querySelector('[data-finance-manual-funder-filter]').parentElement.textContent,new RegExp(label));
  assert.equal(doc.querySelector('[data-finance-manual-selection]'),null);
 }
});

test('manual invoice activities render school authority and Gefen code in separate table columns',()=>{
  const d={
    manualFundingCategory:'source:עלבד',manualFunderFilter:'route:source:עלבד',
    collectionActivities:[{row_id:'x',activity_name:'ביומימיקרי',school:'אזורי אבן שמואל',authority:'שפיר',activity_no:'6089'}],
    transactionContext:{billingRows:[{activityRowId:'x',fundingSourceId:'f',funding:'עלבד',payerName:'עלבד',payerKey:'funding:f',fullFundingAmount:10000,eligible:true,issuableAmount:10000}]}
  };
  const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
  const table=doc.querySelector('.ds-fin-manual__activity-table');
  assert.ok(table);
  assert.deepEqual([...table.querySelectorAll('thead th')].map(x=>x.textContent),['בחירה','בית ספר','רשות','פעילות','מספר גפ״ן','סכום לחיוב']);
  const cells=[...table.querySelectorAll('tbody tr td')];
  assert.equal(cells.length,6);
  assert.ok(cells[0].querySelector('[data-finance-manual-select-activity]'));
  assert.equal(cells[1].textContent,'אזורי אבן שמואל');
  assert.equal(cells[2].textContent,'שפיר');
  assert.match(cells[3].textContent,/ביומימיקרי/);
  assert.equal(cells[4].textContent,'6089');
  assert.match(cells[5].textContent,/10,000/);
  assert.equal(table.querySelectorAll('[data-finance-manual-select-activity]').length,1);
});

test('transaction account editing keeps bounded field groups without changing existing invoice data',()=>{
  const d=data();
  prepareManualAccount(d,'a');
  const original=JSON.stringify(d.manualDraft);
  const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
  assert.ok(doc.querySelector('.ds-fin-manual__selectors'));
  assert.equal(doc.querySelector('[data-finance-manual-scope]'),null);
  assert.ok(doc.querySelector('.ds-fin-manual__billing-row'));
  assert.ok(doc.querySelector('.ds-fin-manual__contact-summary'));
  assert.ok(doc.querySelector('.ds-fin-manual__extra .ds-fin-manual__grid'));
  assert.equal(JSON.stringify(d.manualDraft),original);
});

test('deselecting final invoice activity clears the entire editor, previews and selection',()=>{
 const d={
   manualFundingCategory:'source:עלבד',manualFunderFilter:'route:source:עלבד',
   collectionActivities:[{row_id:'x',activity_name:'ביומימיקרי',school:'אזורי אבן שמואל',authority:'שפיר',activity_no:'6089'}],
   transactionContext:{billingRows:[{activityRowId:'x',fundingSourceId:'f',funding:'עלבד',payerName:'עלבד',payerKey:'funding:f',plannedCount:10,fullFundingAmount:10000,eligible:true,issuableAmount:10000}]}
 };
 toggleManualActivity(d,'x',true);
 assert.deepEqual(selectedManualActivityIds(d),['x']);
 assert.ok(new JSDOM(manualAccountViewHtml(d)).window.document.querySelector('[data-finance-manual-form]'));
 d.manualPdf='fake-preview';d.manualQuote={revision:'fake'};
 toggleManualActivity(d,'x',false);
 assert.deepEqual(selectedManualActivityIds(d),[]);
 assert.equal(d.manualActivityId,'');
 assert.equal(d.manualDraft,null);
 assert.equal(d.manualPdf,'');
 const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
 assert.equal(doc.querySelector('[data-finance-manual-form]'),null);
 assert.equal(doc.querySelector('[data-finance-manual-preview]'),null);
 assert.equal(doc.querySelector('[data-finance-manual-selection-count]').textContent,'0 פעילויות נבחרו');
 assert.equal(doc.querySelector('[data-finance-manual-select-activity]').checked,false);
});

test('manual invoice for Gefen alone exposes a readonly hourly rate, without affecting fixed price',()=>{
  const d={manualFundingCategory:'gefen',manualFunderFilter:'school:1',
    collectionActivities:[{row_id:'g',school:'גפן בית ספר',activity_name:'חלל',activity_type:'course',price:12000,activity_no:'57651'}],
    transactionContext:{billingRows:[{activityRowId:'g',activityType:'course',fundingSourceId:'gf',funding:'גפן',gefenFunding:true,payerKey:'school:1',payerName:'גפן בית ספר',period:'2026-10-01',plannedCount:10,plannedHours:15,activityPrice:12000,fundingAmount:12000,fullFundingAmount:12000,fullFundingBlockedReason:'',eligible:true}]}};
 toggleManualActivity(d,'g',true);
 const originalAmount=d.manualDraft.amount;
 const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
 assert.equal(doc.querySelectorAll('.ds-fin-manual__billing-row > label').length,5);
 assert.equal(doc.querySelector('[data-finance-manual-hourly-rate]').readOnly,true);
 assert.match(doc.querySelector('[data-finance-manual-hourly-rate]').value,/800/);
 assert.equal(d.manualDraft.amount,originalAmount);
});

test('manual Gefen mixed funding shows the funder hourly share, not the full course rate',()=>{
  const d={manualFundingCategory:'gefen',manualFunderFilter:'school:1',
    collectionActivities:[{row_id:'m',school:'בית ספר',activity_name:'קורס משולב',activity_type:'course',price:12000,activity_no:'53819'}],
    transactionContext:{billingRows:[{activityRowId:'m',activityType:'course',fundingSourceId:'gf',funding:'גפן',gefenFunding:true,payerKey:'school:1',payerName:'בית ספר',period:'2026-10-01',plannedCount:10,plannedHours:15,activityPrice:12000,fundingAmount:6000,fullFundingAmount:6000,issuableAmount:1800,unbilledCount:3,unbilledHours:4.5,fullFundingBlockedReason:'',eligible:true,unbilledSlots:[1,2,3].map(slot=>({slot,date:`2026-10-0${slot}`,remainingAmount:600,remainingHours:1.5}))}]}};
  setManualBillingScope(d,'partial');
  toggleManualActivity(d,'m',true);
  assert.equal(d.manualDraft.funding_amount,6000);
  assert.equal(d.manualDraft.activity_price,12000);
  assert.equal(manualHourlyRate(d.manualDraft),400);
  const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
  assert.match(doc.querySelector('[data-finance-manual-hourly-rate]').value,/400/);
  assert.doesNotMatch(doc.querySelector('[data-finance-manual-hourly-rate]').value,/800/);
});

test('no manual activity selected means no invoice summary editor or PDF even with stale focus',()=>{
 const d={manualFundingCategory:'source:רמי שני',manualFunderFilter:'route:source:רמי שני',
   manualSelectedActivityIds:[],manualActivityId:'a',manualDraft:{amount:10000,planned_count:10,quantity:10},
   collectionActivities:[{row_id:'a',school:'בית ספר',activity_name:'חלל'}],
   transactionContext:{billingRows:[{activityRowId:'a',fundingSourceId:'s',funding:'רמי שני',payerName:'רמי שני',fullFundingAmount:10000}]}};
 const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
 assert.equal(doc.querySelector('[data-finance-manual-form]'),null);
 assert.equal(doc.querySelector('[data-finance-manual-batch-total]'),null);
 assert.equal(doc.querySelector('[data-finance-manual-preview]'),null);
 assert.equal(doc.querySelector('[data-finance-manual-selection-count]').textContent,'0 פעילויות נבחרו');
});

test('bulk payer with 31 selected activities shows the full selection, not one activity billing fields',()=>{
 const d={manualFundingCategory:'source:ויצו',manualFunderFilter:'route:source:ויצו',
   collectionActivities:[],transactionContext:{billingRows:[]}};
 for(let i=0;i<31;i++){
   const id='course-'+i;
   d.collectionActivities.push({row_id:id,school:'בית ספר '+i,authority:'רשות '+i,activity_name:'קורס '+i});
   d.transactionContext.billingRows.push({activityRowId:id,fundingSourceId:'w',funding:'ויצו',payerName:'ויצו',
     fullFundingAmount:10000,plannedCount:10,plannedHours:15,fullFundingBlockedReason:'',eligible:true});
   toggleManualActivity(d,id,true);
 }
 let doc=new JSDOM(manualAccountViewHtml(d)).window.document;
 assert.match(doc.querySelector('[data-finance-manual-selection-summary]').textContent,/31 פעילויות זמינות · 31 נבחרו/);
 assert.equal(doc.querySelector('.ds-fin-manual__selected-schools').open,false);
 assert.equal(doc.querySelectorAll('.ds-fin-manual__selected-schools tbody tr').length,31);
 assert.equal(doc.querySelector('.ds-fin-manual__billing-row'),null);
 assert.equal(doc.querySelector('[data-finance-manual-activity]').value,'');
 d.manualBulkEditingActivityId=d.manualActivityId;
 doc=new JSDOM(manualAccountViewHtml(d)).window.document;
 assert.ok(doc.querySelector('.ds-fin-manual__billing-row'));
 assert.equal(doc.querySelectorAll('.ds-fin-manual__selected-schools tbody tr').length,31);
 d.manualSelectedActivityIds=[];
 doc=new JSDOM(manualAccountViewHtml(d)).window.document;
 assert.match(doc.querySelector('[data-finance-manual-selection-summary]').textContent,/31 פעילויות זמינות · 0 נבחרו/);
 assert.equal(doc.querySelector('[data-finance-manual-form]'),null);
 assert.equal(doc.querySelector('[data-finance-manual-batch-total]'),null);
});

test('bulk invoices list all selected activities without a default activity editing choice',()=>{
 const d=data();
 d.collectionActivities.push({...d.collectionActivities[0],row_id:'b',activity_name:'קורס ב'});
 d.transactionContext.billingRows.push({...d.transactionContext.billingRows[0],activityRowId:'b'});
 toggleManualActivity(d,'a',true);toggleManualActivity(d,'b',true);
 const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
 assert.equal(doc.querySelector('[data-finance-manual-activity]').value,'');
 assert.equal(doc.querySelector('.ds-fin-manual__billing-row'),null);
 assert.equal(doc.querySelectorAll('.ds-fin-manual__selected-schools tbody tr').length,2);
});

test('manual account detail editing looks like a compact action without expanding by default',()=>{
 const d=data();
 toggleManualActivity(d,'a',true);
 const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
 const extra=doc.querySelector('.ds-fin-manual__extra');
 assert.ok(extra);
 assert.equal(extra.open,false);
 assert.match(extra.querySelector('summary').className,/ds-btn/);
 assert.equal(extra.querySelector('summary').textContent,'עריכת נמען ופרטי חשבון');
 assert.equal(doc.querySelector('[data-finance-manual-preview]').textContent,'בדיקת החשבון');
});
test('after generating PDF only draft download and explicit issuance are shown',()=>{
 const doc=new JSDOM(manualPdfReviewHtml({key:'single',title:'חשבון לבדיקה',detail:'ויצו · 3 פעילויות · 22,000 ₪',confirmLabel:'אישור והפקה'})).window.document;
 assert.equal(doc.querySelectorAll('[data-finance-manual-pdf-open]').length,0);
 assert.equal(doc.querySelectorAll('[data-finance-manual-confirm]').length,1);
 assert.equal(doc.querySelector('[data-finance-manual-confirm]').textContent,'אישור והפקה');
 assert.equal(doc.querySelectorAll('[data-finance-manual-pdf-download]').length,1);
 assert.equal(doc.querySelector('[data-finance-manual-pdf-download]').textContent,'מסמך PDF');
 assert.equal(doc.querySelector('.ds-fin-manual__review-more'),null);
 assert.equal(doc.querySelectorAll('.ds-fin-manual__review-file').length,0);
 assert.doesNotMatch(doc.body.textContent,/טרם הופק חשבון עסקה|טיוטה לבדיקה בלבד/);
});

test('multiple separate PDF previews stay collapsed with a single issuance control',()=>{
 const d=data();
 toggleManualActivity(d,'a',true);
 d.manualBatchPreviews=[
  {activityId:'a',quote:{revision:'a'},pdfBase64:'JVBERi0='},
  {activityId:'b',quote:{revision:'b'},pdfBase64:'JVBERi0='}
 ];
 const doc=new JSDOM(manualAccountViewHtml(d)).window.document;
 const list=doc.querySelector('.ds-fin-manual__batch-preview-list');
 assert.ok(list);
 assert.equal(list.open,false);
 assert.equal(list.querySelectorAll('[data-finance-manual-pdf-open]').length,0);
 assert.equal(list.querySelectorAll('[data-finance-manual-pdf-download]').length,2);
 assert.equal(doc.querySelectorAll('.ds-fin-manual__batch-previews [data-finance-manual-confirm]').length,1);
 assert.match(doc.querySelector('.ds-fin-manual__batch-review-header').textContent,/2 חשבונות יופקו/);
 assert.match(doc.body.textContent,/טיוטות PDF לפי חשבון/);
 assert.doesNotMatch(doc.body.textContent,/צפייה בחשבונות בנפרד/);
});

test('select all selects every billable fixed-funding course, preserves drafts, and clears all on deselection',()=>{
 const d={manualFundingCategory:'source:ויצו',manualFunderFilter:'route:source:ויצו',manualScope:'full',manualSelectedActivityIds:[],collectionActivities:[{row_id:'a',school:'א',activity_name:'חלל',activity_type:'course'},{row_id:'b',school:'ב',activity_name:'ביומימיקרי',activity_type:'course'},{row_id:'c',school:'ג',activity_name:'חסום',activity_type:'course'}],transactionContext:{billingRows:[{activityRowId:'a',fundingSourceId:'v',funding:'ויצו',gefenFunding:false,payerKey:'funding:v',payerName:'ויצו',manualMonth:'2026-11-01',fullFundingAmount:5000,plannedCount:10},{activityRowId:'b',fundingSourceId:'v',funding:'ויצו',gefenFunding:false,payerKey:'funding:v',payerName:'ויצו',manualMonth:'2026-11-01',fullFundingAmount:4000,plannedCount:12},{activityRowId:'c',fundingSourceId:'v',funding:'ויצו',gefenFunding:false,payerKey:'funding:v',payerName:'ויצו',manualMonth:'2026-11-01',fullFundingAmount:0,fullFundingBlockedReason:'חויב'}]}};
 const dom=new JSDOM('<main>'+manualAccountViewHtml(d)+'</main>');const root=dom.window.document.querySelector('main');const detail=root.querySelector('[data-finance-manual-selection]');detail.open=true;
 toggleAllVisibleManualActivities(d,true);syncManualActivitySelectionUi(root,d);
 assert.deepEqual(selectedManualActivityIds(d),['a','b']);assert.equal(manualSelectedFundingSummary(d).amount,9000);assert.equal(root.querySelector('[data-finance-manual-select-all]').checked,true);assert.equal(root.querySelector('[data-finance-manual-selection]'),detail);assert.equal(detail.open,true);
 assert.equal(root.querySelector('[data-finance-manual-select-all-button]').textContent,'בטל סימון הכול');
 toggleAllVisibleManualActivities(d,false);syncManualActivitySelectionUi(root,d);assert.deepEqual(selectedManualActivityIds(d),[]);assert.equal(root.querySelector('[data-finance-manual-select-all]').checked,false);assert.equal(detail.open,true);
});
test('Gefen uses server hourly rate rather than dividing total funding by planned hours',()=>{assert.equal(manualHourlyRate({gefen_funding:true,hourly_rate:600,funding_amount:5000,planned_hours:15}),600);});
