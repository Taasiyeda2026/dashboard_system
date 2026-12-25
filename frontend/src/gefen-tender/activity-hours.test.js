import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityHours, formatActivityHours } from './activity-hours.js';

test('90-minute school meetings have two academic hours', () => {
  for (const count of [5,8,10,11,12,14]) assert.deepEqual(activityHours(count,90), {clock:count*1.5,academic:count*2});
  assert.deepEqual(activityHours('14','90'), {clock:21,academic:28});
});
test('unknown or invalid scope does not invent hours', () => {
  for (const args of [[null,90],['',90],[0,90],[3,0],[3,''],[3,'abc'],[1.5,90]]) assert.equal(activityHours(...args),null);
  assert.equal(formatActivityHours(undefined),'—');
  assert.equal(formatActivityHours(16.5),'16.5');
});
