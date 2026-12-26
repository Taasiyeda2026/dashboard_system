import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityHours, formatActivityHours, formatAcademicHours } from './activity-hours.js';

test('90-minute school meetings have two academic hours', () => {
  for (const count of [5,8,10,11,12,14]) assert.deepEqual(activityHours(count,90), {clock:count*1.5,academic:count*2});
  assert.deepEqual(activityHours('14','90'), {clock:21,academic:28});
});
test('unknown or invalid scope does not invent hours', () => {
  for (const args of [[null,90],['',90],[0,90],[3,0],[3,''],[3,'abc'],[1.5,90]]) assert.equal(activityHours(...args),null);
  assert.equal(formatActivityHours(undefined),'—');
  assert.equal(formatActivityHours(16.5),'16.5');
});

test('a longer final meeting replaces the ordinary final meeting rather than adding a sixth', () => {
  assert.deepEqual(activityHours(5,90,120), {clock:8,academic:480/45});
  assert.deepEqual(activityHours('5','90','120'), {clock:8,academic:480/45});
  assert.deepEqual(activityHours(5,90,''), {clock:7.5,academic:10});
  assert.deepEqual(activityHours(1,90,120), {clock:2,academic:120/45});
  assert.equal(activityHours(5,90,0),null);
  assert.equal(activityHours(5,90,'invalid'),null);
  assert.equal(formatAcademicHours(480/45),'10 + 30 דק׳');
  assert.equal(formatAcademicHours(20),'20');
  assert.equal(formatAcademicHours(null),'—');
});
