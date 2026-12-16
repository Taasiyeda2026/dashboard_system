import test from 'node:test';
import assert from 'node:assert/strict';
import {gefenBillingGroups,gefenBillingValues,gefenBillingAmount,gefenBillingRequest} from '../frontend/src/screens/finance-gefen-billing-overrides.js';
const workshop=(id)=>({activityRowId:id,fundingSourceId:'g',activityName:id,activityType:'workshop',unbilledCount:1,unbilledHours:0,issuableAmount:380,period:'2026-12-01',billingSourceRevision:'v1'});
test('Naret workshops: two unit charges total 760 with zero hours',()=>{
  const rows=[workshop('מערכת השמש'),workshop('אסטרונאוט על חוטים')];
  const groups=gefenBillingGroups(rows);
  assert.equal(groups.reduce((sum,g)=>sum+gefenBillingAmount(gefenBillingValues({},g)),0),760);
  for(const row of rows){const req=gefenBillingRequest({}, {lines:[row]},'2026-12-14');assert.equal(req.groups[0].hours,0);assert.equal(req.groups[0].rate,380);assert.equal(req.groups[0].meetings,1);}
  assert.equal(rows[0].unbilledHours,0);
});
test('courses still require positive hours',()=>{assert.throws(()=>gefenBillingRequest({}, {lines:[{...workshop('course'),activityType:'course'}]},'2026-12-14'),/שעות/);});
test('courses retain hourly calculation',()=>{const g=gefenBillingGroups([{...workshop('course'),activityType:'course',unbilledHours:1.5,hourlyRate:400}])[0];assert.equal(gefenBillingAmount(gefenBillingValues({},g)),600);});
