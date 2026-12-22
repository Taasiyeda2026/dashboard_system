import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { ministryQuestions } from '../frontend/src/gefen-tender/ministry-forms.js';
import {
  entries,
  visibleEntries,
  revise,
  codes,
  selectedCodes,
  stemStatus,
} from '../frontend/src/gefen-tender/ministry-records.js';
import { groupAssessment } from '../frontend/src/gefen-tender/ministry-stem.js';
import { packageFiles, currentExcel } from '../frontend/src/gefen-tender/ministry-export.js';

test('144 source positions, hidden labels, limits and conditional STEM', () => {
  assert.deepEqual(
    codes.map((c) => ministryQuestions(c).length),
    [45, 42, 42, 6, 9],
  );
  assert.deepEqual(
    codes.flatMap((c) =>
      ministryQuestions(c)
        .filter((q) => q.unknown)
        .map((q) => q.id),
    ),
    ['105.39', '114.33'],
  );
  assert.deepEqual(
    entries({}, 709)
      .filter((q) => q.limit === 250)
      .map((q) => q.number),
    [2, 3, 6, 7, 8, 9],
  );
  for (const [code, n, target] of [
    [105, 1, 15],
    [114, 2, 13],
  ]) {
    assert.ok(!visibleEntries({}, code).some((q) => q.key === 'stem'));
    const p = revise({}, entries({}, code)[n - 1], { answer: 'STEM' });
    assert.equal(visibleEntries(p, code).find((q) => q.key === 'stem').number, target);
  }
  assert.ok(!entries({}, 112).some((q) => q.key === 'stem'));
});
test('quota checks distinct proven criteria and every mandatory group', () => {
  const pass = [1, 2, 3, 4, 6, 7, 8, 10, 11, 12, 15, 17, 18];
  assert.equal(groupAssessment(pass).passed, true);
  for (const missing of [1, 2, 3, 6, 10, 15, 17]) {
    const ids = pass.filter((n) => n !== missing).concat(5, 5);
    assert.equal(groupAssessment(ids).total, 13);
    assert.equal(groupAssessment(ids).passed, false);
  }
});
test('semantic migration, archived approvals and 706 preservation', () => {
  const p = {
    associations: [
      { code: 706, status: 'להגיש' },
      {
        code: 112,
        status: 'להגיש',
        questions: [{ id: 'old-10', label: 'המענה/התוכנית יועברו רק בשפת ההוראה בבית הספר', answer: 'כן' }],
      },
    ],
    final_answers: { legacy: 'כן' },
    stem_criteria: [
      {
        criteria: [
          { id: 6, label: 'נותנת מענה למגוון תלמידים', students: 'מקור', verified: true, evidence: 'מקור' },
        ],
      },
    ],
  };
  const copy = structuredClone(p);
  assert.deepEqual(selectedCodes(p), [112]);
  assert.equal(entries(p, 112)[8].origin, 'old-10');
  assert.equal(entries(p, 'stem')[7].origin, 6);
  assert.equal(entries(p, 'stem')[6].answer, '');
  assert.equal(stemStatus(p).total, 0);
  const a = revise(p, entries(p, 'stem')[7], {}, true);
  const b = revise(a, entries(a, 'stem')[7], { answer: 'עודכן' });
  assert.equal(stemStatus(a).total, 1);
  assert.equal(stemStatus(b).total, 0);
  assert.equal(b.ministry_20261222['stem.8'].history[0].answer, 'מקור');
  assert.deepEqual(p, copy);
});
test('character and word limits, required evidence and blocked approvals', () => {
  for (const [code, n, answer] of [
    [709, 6, 'א'.repeat(251)],
    [112, 20, 'מילה '.repeat(71)],
    [112, 16, 'סילבוס'],
  ]) {
    const p = revise({}, entries({}, code)[n - 1], { answer });
    const q = entries(p, code)[n - 1];
    assert.ok(q.gap);
    assert.throws(() => revise(p, q, {}, true));
  }
});
const source = (name) => readFile('frontend/public/gefen-2027/' + name);
test('official source structure and RTL documents preserve answer text without internal fields', async () => {
  const payload = {
    associations: [{ code: 112, status: 'להגיש' }],
    syllabus_sessions: [{ topic: 'חקר', content: 'ניסוי' }],
    developer_ids: ['o'],
    operator_ids: ['o'],
  };
  const row = {
    id: 'p',
    kind: 'program',
    title: 'תוכנית',
    payload: revise(payload, entries(payload, 112)[22], { answer: 'PRIVATE_TEST' }),
  };
  const rows = [row, { kind: 'operator', id: 'o', title: 'בדיקה', payload: {} }];
  for (const c of [159, 160, 174]) {
    const base = unzipSync(await source(c + '.xlsx'));
    const result = unzipSync(await currentExcel(c, row, rows, source));
    assert.deepEqual(Object.keys(result), Object.keys(base));
    assert.deepEqual(
      Object.keys(base).filter((k) => Buffer.compare(base[k], result[k])),
      ['xl/worksheets/sheet1.xml'],
    );
  }
  const files = await packageFiles(rows, source);
  const docs = Object.entries(files)
    .filter(([name]) => name.endsWith('.docx'))
    .map(([, bytes]) => strFromU8(unzipSync(bytes)['word/document.xml']));
  assert.ok(docs.some((x) => x.includes('استبيان')));
  assert.ok(docs.every((x) => x.includes('<w:bidi/>') && !x.includes('PRIVATE_TEST')));
});
test('709 proposals stay conditional with no claims of past implementation', () => {
  const p = {
    associations: [{ code: 706, status: 'להגיש' }],
    syllabus_sessions: [{ topic: 'חלל', content: 'תכנון לוויין' }],
  };
  const qs = entries(p, 709);
  assert.deepEqual(
    qs.filter((q) => q.proposal).map((q) => q.number),
    [2, 3, 5, 6, 7],
  );
  assert.ok(qs.every((q) => !q.approved && !q.over));
  assert.deepEqual(selectedCodes(p), []);
  assert.equal(qs[7].answer + qs[8].answer, '');
});
