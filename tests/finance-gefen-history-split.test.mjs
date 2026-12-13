import test from 'node:test';
import assert from 'node:assert/strict';
import { historicalGefenSplit, historicalGefenSplitHtml } from '../frontend/src/screens/finance-gefen-history-split.js';
const line=(code,amount,funding='גפ״ן')=>({gefen_number_snapshot:code,amount,funding_snapshot:funding,activity_name_snapshot:'test'});
const account=(lines,total='10.01',extra={})=>({document_status:'issued',collection_status:'awaiting_payment',transaction_account_number:'TEST',total_amount:total,finance_transaction_account_lines:lines,...extra});
test('historical split reconciles exact cents and preserves original lines',()=>{
 const a=account([line('6089','3.33'),line('9545','3.34'),line('6089','3.34')]);
 const before=structuredClone(a),p=historicalGefenSplit(a);
 assert.equal(p.total,1001);assert.deepEqual(p.parts.map(g=>[g.program,g.amount]),[['6089',667],['9545',334]]);
 assert.deepEqual(a,before);assert.equal(p.paid,false);
});
test('customer-facing aliases remain grouped',()=>{
 assert.equal(historicalGefenSplit(account([line('3604','5.00'),line('52279','5.01')])),null);
});
test('mixed funding, missing codes, cancelled and deleted documents excluded',()=>{
 const lines=[line('6089','5'),line('9545','5.01')];
 assert.equal(historicalGefenSplit(account([lines[0],line('9545','5.01','other')])),null);
 assert.equal(historicalGefenSplit(account([lines[0],line('','5.01')])),null);
 assert.equal(historicalGefenSplit(account(lines,'10.01',{document_status:'cancelled'})),null);
 assert.equal(historicalGefenSplit(account(lines,'10.01',{deleted_at:'2026-12-13'})),null);
});
test('mismatched or fractional-cent amounts fail closed',()=>{
 assert.throws(()=>historicalGefenSplit(account([line('6089','5'),line('9545','5') ])),/split_total_mismatch/);
 assert.throws(()=>historicalGefenSplit(account([line('6089','5.001'),line('9545','5.01')])),/invalid_split_amount/);
});
test('paid and partially paid accounts require controlled allocation',()=>{
 for(const status of ['paid','partially_paid']){
 const a=account([line('6089','5'),line('9545','5.01')],'10.01',{collection_status:status});
 assert.equal(historicalGefenSplit(a).paid,true);
 assert.match(historicalGefenSplitHtml(a),/נדרש אישור כספים/);
 }
});
