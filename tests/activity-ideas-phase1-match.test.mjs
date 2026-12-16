import test from 'node:test';
import assert from 'node:assert/strict';
import { PHASE1_EXPECTED, buildSql, formatReport, matchRows, parseRows, splitPhase1Rows } from '../scripts/activity-ideas-phase1-match.mjs';

const activity = (row_id, over = {}) => ({ row_id, school: 'בית ספר א', authority: 'עיר', activity_name: 'ביומימיקרי', grade: 'ז', class_group: '1', instructor_name: 'דנה', funding: 'עלבד', ...over });
const rowOf = (over = {}) => parseRows([{ 'בית ספר': 'בית ספר א', 'קורס': 'ביומימיקרי', 'מדריך': 'דנה', 'מנהל מאשר': 'm1', ...over }])[0];

test('identical rows map to distinct activities with the same identity and are never merged', () => {
  const rows = [rowOf(), rowOf(), rowOf({ 'קורס': 'בינה מלאכותית' })];
  const acts = [activity('A'), activity('B'), activity('C', { activity_name: 'בינה מלאכותית' }), activity('D', { school: 'אחר' })];
  const result = matchRows(rows, acts, { expected: { 'ביומימיקרי': 2, 'בינה מלאכותית': 1 } });
  assert.equal(result.matched.length, 3);
  assert.deepEqual(new Set(result.matched.map((m) => m.activity.row_id)), new Set(['A', 'B', 'C']));
  assert.equal(result.mismatches.length, 0);
  assert.equal(result.countsOk, true);
});

test('ambiguous or missing matches are reported, not guessed', () => {
  const result = matchRows([rowOf()], [activity('A'), activity('B')], { expected: {} });
  assert.equal(result.matched.length, 0);
  assert.match(result.mismatches[0].reason, /נמצאו 2 פעילויות עבור 1 שורות/);
  const none = matchRows([rowOf({ 'בית ספר': 'לא קיים' })], [activity('A')], { expected: {} });
  assert.equal(none.mismatches[0].reason, 'לא נמצאה פעילות');
  assert.match(formatReport(none), /שורה 2: לא נמצאה פעילות/);
});

test('phase-1 expectation is 22 + 2 + 6 and SQL is grouped per setting set', () => {
  assert.deepEqual(PHASE1_EXPECTED, { 'ביומימיקרי': 22, 'ביומימיקרי לחטיבה': 2, 'בינה מלאכותית': 6 });
  const result = matchRows([rowOf(), rowOf()], [activity('A'), activity('B')], { expected: {}, approverMap: { m1: 'u7' } });
  const sql = buildSql(result.matched);
  assert.match(sql, /apply_idea_settings\(array\['A', 'B'\]/);
  assert.match(sql, /"approver_user_id":"u7"/);
  assert.equal(matchRows([rowOf()], [activity('A')]).countsOk, false);
});

test('sheet headers "שם פעילות" are read and rows of other programs are set aside, not matched', () => {
  const rows = parseRows([
    { 'שם פעילות': 'ביומימיקרי', 'בית ספר': 'צאלון', 'מדריך': 'א', 'מימון': 'על-בד' },
    { 'שם פעילות': 'רוקחים עולם', 'בית ספר': 'צאלון', 'מדריך': 'א', 'מימון': 'גפן' }
  ]);
  const { inScope, outOfScope } = splitPhase1Rows(rows);
  assert.deepEqual(inScope.map((row) => row.course), ['ביומימיקרי']);
  assert.deepEqual(outOfScope.map((row) => row.course), ['רוקחים עולם']);
});
