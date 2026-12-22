import test from 'node:test';
import assert from 'node:assert/strict';
import { activityKeys, effectiveActivityUser } from '../frontend/src/activity-policy.js';
import { canAddActivityDirect, canEditDirect, canRequestEdit } from '../frontend/src/permissions.js';

const keys = ['view_activities','can_edit_direct','can_add_activity','can_request_edit',
  'can_request_create_activity','can_review_requests','can_delete_activity',
  'can_request_delete_activity','can_approve_delete_activity','manage_activity_archive'];
for (const [role,bits] of Object.entries({
  admin:'1111111111',operation_manager:'1110010000',business_development_manager:'1100100000',
  activities_manager:'1001100000',domain_manager:'1001100000',finance:'1001000000',
  authorized_user:'1000000000',instructor:'0000000000'
})) test('effective activity permissions for '+role, () => {
  assert.deepEqual([...activityKeys].sort(), [...keys].sort());
  const permissions = Object.fromEntries(keys.map((key,i)=>[key,bits[i]==='1'?'no':'yes']));
  if (role === 'instructor') permissions.view_activities='no';
  const user = effectiveActivityUser({role,permissions,can_edit_direct:true,can_request_edit_2:true});
  assert.equal(keys.map(k=>Number(user.permissions[k]==='yes')).join(''),bits);
  [canEditDirect,canAddActivityDirect,canRequestEdit].forEach((fn,i)=>assert.equal(fn(user),bits[i+1]==='1'));
  assert.equal(user.can_request_edit_2,user.can_request_edit);
  assert.equal(user.can_review_requests_2,user.can_review_requests);
});

test('historical views retain stored flags when the 2027 role policy differs', async () => {
  const { activityUserForPeriod } = await import('../frontend/src/activity-policy.js');
  const { hasPermission } = await import('../frontend/src/permission-policy.js');
  for (const [role, stored] of [['business_development_manager','no'], ['finance','yes']]) {
    const user = effectiveActivityUser({role,permissions:{view_activities:'yes',can_edit_direct:stored}});
    assert.equal(hasPermission(user,'can_edit_direct'),stored==='no');
    for (const season of ['regular','summer_2026']) {
      assert.equal(hasPermission(activityUserForPeriod(user,season),'can_edit_direct'),stored==='yes');
    }
  }
});
