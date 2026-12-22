import test from 'node:test';
import assert from 'node:assert/strict';
import { activityGrant, activityUserForPeriod, effectiveActivityUser } from '../frontend/src/activity-policy.js';
import { hasPermission } from '../frontend/src/permission-policy.js';

const people = [
  { user_id: '1500', role: 'activities_manager' },
  { user_id: '5000', role: 'activities_manager' },
  { user_id: '6000', role: 'operation_manager' }
];

for (const user of people) {
  test(`delegated activity, scheduling and coordination permissions for fixture ${user.user_id}`, () => {
    const profile = effectiveActivityUser({ ...user, is_active: true, permissions: {
      can_edit_direct: 'yes', can_add_activity: 'yes', can_review_requests_2: 'yes',
      view_operations_management: 'yes'
    } });
    for (const key of [
      'view_activities', 'can_add_activity', 'can_edit_direct',
      'view_operations_scheduling', 'send_activity_coordination_approvals'
    ]) assert.equal(hasPermission(profile, key), true, key);
    for (const key of ['can_request_edit', 'can_request_create_activity', 'can_delete_activity', 'can_review_requests', 'can_review_requests_2']) {
      assert.equal(hasPermission(profile, key), false, key);
      assert.equal(hasPermission(activityUserForPeriod(profile, 'regular'), key), false, key);
    }
    assert.equal(hasPermission(profile,'can_request_delete_activity'),true);
    assert.equal(hasPermission(activityUserForPeriod(profile,'regular'),'can_request_delete_activity'),false);
    assert.equal(hasPermission(profile, 'view_operations_management'), true);
    assert.equal(activityGrant({ ...profile, is_active: false }, 'view_activities'), false);
  });
}

test('an unrelated operator keeps the existing activity and scheduling permission path', () => {
  const profile = effectiveActivityUser({ user_id: '6001', role: 'operation_manager', is_active: true });
  assert.equal(hasPermission(profile, 'can_edit_direct'), true);
  assert.equal(hasPermission(profile, 'can_review_requests'), true);
  assert.equal(hasPermission(profile, 'send_activity_coordination_approvals'), false);
  assert.equal(hasPermission(profile, 'view_operations_scheduling'), false);
});
