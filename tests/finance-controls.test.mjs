import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import {PDFDocument,rgb} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import {courseInstallmentHtml,manualRequest,updateManualDraft} from '../frontend/src/screens/finance-manual-account.js';

test('Hebrew partial editor reports eligible, billed and deferred, rejects odd partial, accepts final',()=>{
  const row={activityRowId:'a',fundingSourceId:'f',period:'2026-11-01',eligibleMeetings:7,billableMeetings:6};
  const data={manualActivityId:'a',manualFundingKey:'f|2026-11-01',transactionContext:{billingRows:[row]},
    manualDraft:{quantity:5,billing_basis:'performance'}};
  assert.match(courseInstallmentHtml(row),/זכאים: 7 · לחיוב: 6 · להעברה לחיוב הבא: 1/);
  assert.match(courseInstallmentHtml({...row,eligibleMeetings:3,billableMeetings:0}),/לפחות ארבעה/);
  assert.throws(()=>manualRequest(data),/זוגי/);
  assert.equal(updateManualDraft(data,'amount','3'),false);
  row.finished=true;row.billableMeetings=7;data.manualDraft.quantity=7;
  assert.equal(manualRequest(data).draft.quantity,7);
});

// Exercise the Edge renderer in-process. No network, production credentials or external mailbox.
const source=await readFile(new URL('../supabase/functions/finance-transaction-accounts/index.ts',import.meta.url),'utf8');
const render=stripTypeScriptTypes(source.slice(source.indexOf('const clean ='),source.indexOf('Deno.serve(')),{mode:'transform'});
const assets=async url=>{
  const name=url.split('/').pop();
  const path=name==='logo1.png'?new URL('../frontend/assets/logo1.png',import.meta.url)
    :process.env.FINANCE_TEST_FONT_DIR?process.env.FINANCE_TEST_FONT_DIR+'/'+name
    :new URL('../frontend/assets/fonts/'+name.replace('Assistant','Arimo'),import.meta.url);
  return new Response(await readFile(path));
};
const {buildPdf,draftContent,invoiceRenderRows}=new Function('PDFDocument','fontkit','rgb','fetch',
  render+';return {buildPdf,draftContent,invoiceRenderRows}')(PDFDocument,fontkit,rgb,assets);
const invoice={transaction_account_number:'Pl99999999',customer_name_snapshot:'רשות לדוגמה',issue_date:'2026-11-15',
  payment_due_date:'2026-12-30',total_amount:36864,finance_transaction_account_lines:Array.from({length:16},(_,i)=>({
    activity_row_id:String(i),activity_type_snapshot:'course',activity_name_snapshot:'מסלול',school_name_snapshot:'מוסד',
    funding_snapshot:'רשות',funding_amount_snapshot:2304,activity_price_snapshot:9104,amount:2304,quantity_snapshot:12,
    hourly_rate_snapshot:128,billed_hours:18,billing_coverage:'full_funding',planned_meeting_count_snapshot:i?12:13
  }))};
async function pdfText(account) {
  const bytes=await buildPdf(account);
  const doc=await PDFDocument.load(bytes);
  assert.ok(doc.getPageCount()>=1);
  assert.ok(doc.getTitle().includes(account.transaction_account_number));
  return execFileSync('pdftotext',['-layout','-','-'],{input:bytes,encoding:'utf8'}).replace(/[\u200e\u200f\u202a-\u202e]/g,'');
}
test('rendered revised PDF contains only the 16 funded courses at the approved amount',async()=>{
  const text=await pdfText(invoice);
  assert.match(text,/36,864.00/);
  assert.match(text,/2,304.00/);
  assert.match(text,/\b16\b/);
  assert.doesNotMatch(text,/36,800|19\.5/);
  assert.doesNotMatch(draftContent(invoice).body.content,/יתרות קודמות/);
});
test('previous balance is separate in real PDF and Outlook body, unit overrides keep service quantity',async()=>{
  const previousBalances=[{number:'Pl99999998',period:'10/2026',balance:668}];
  const line={...invoice.finance_transaction_account_lines[0],activity_type_snapshot:'tour',billing_override_snapshot:{},
    amount:384,billed_hours:0,quantity_snapshot:3,unit_price_snapshot:128};
  const account={...invoice,finance_transaction_account_lines:[line],total_amount:384,previousBalances};
  assert.equal(invoiceRenderRows([line]).services[0].quantity,3);
  const text=await pdfText(account),draft=draftContent(account);
  for(const output of [text,draft.body.content]){
    assert.equal(output.split('Pl99999998').length,2);
    assert.match(output,/10\/2026/);
    assert.match(output,/668.00/);
    assert.doesNotMatch(output,/1,052/);
  }
  assert.match(text,/384.00/);
  assert.match(draft.body.content,/אינן כלולות/);
  assert.equal(account.total_amount,384);
});
