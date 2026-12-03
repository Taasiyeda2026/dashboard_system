import test from 'node:test';
import assert from 'node:assert/strict';
import { stemAssessment, collectStemCriteria, renderStemCriteria } from '../frontend/src/gefen-tender/stem-criteria.js';

const fixture = () => ({
  stem_criteria: [{ group: 'fixture group', source: 'https://example.test/official', minimum: 1, extra_group_field: 'keep', criteria: [
    { id: 31, label: 'fixture criterion', source: 'https://example.test/official', students: 'existing answer', educators: 'not applicable', verified: false, private_extra: 'keep' }
  ] }]
});

test('STEM fill, evidence, compliance and verified quota are separate states', () => {
  const payload = fixture();
  assert.equal(stemAssessment(payload).filled, 1);
  assert.equal(stemAssessment(payload).quotaMet, false);
  payload.stem_criteria[0].criteria[0].verified = true;
  assert.equal(stemAssessment(payload).groups[0].compliant, 0);
  payload.stem_criteria[0].criteria[0].evidence = 'stored program evidence';
  assert.equal(stemAssessment(payload).groups[0].compliant, 1);
  assert.equal(stemAssessment(payload).quotaMet, false);
  payload.stem_mapping = { verified: true, source_url: 'https://example.test/official' };
  assert.equal(stemAssessment(payload).quotaMet, true);
});

test('STEM edits preserve every existing group, identifier, answer, source and unknown property', () => {
  const payload = fixture();
  const result = collectStemCriteria(payload, [
    { dataset: { stemGroup: '0', stemCriterion: '0', stemField: 'students' }, value: 'edited answer' },
    { dataset: { stemGroup: '0', stemCriterion: '0', stemField: 'verified' }, value: 'false' },
    { dataset: { stemGroup: '0', stemCriterion: '0', stemField: 'source' }, value: 'must not overwrite official source' }
  ]);
  assert.equal(result[0].criteria[0].students, 'edited answer');
  assert.equal(payload.stem_criteria[0].criteria[0].students, 'existing answer');
  assert.equal(result[0].criteria[0].educators, 'not applicable');
  assert.equal(result[0].criteria[0].id, 31);
  assert.equal(result[0].criteria[0].source, 'https://example.test/official');
  assert.equal(result[0].criteria[0].private_extra, 'keep');
  assert.equal(result[0].extra_group_field, 'keep');
  assert.equal(result[0].criteria[0].verified, false);
});

test('STEM renderer shows saved criteria without inventing missing groups or adding verification controls', () => {
  const escape = (s) => String(s).replace(/</g, '&lt;');
  assert.match(renderStemCriteria({}, escape), /טרם הוזנו/);
  assert.doesNotMatch(renderStemCriteria({}, escape), /data-stem-field/);
  const html = renderStemCriteria(fixture(), escape);
  assert.match(html, /fixture criterion/);
  assert.doesNotMatch(html, /נדרשת בדיקה|לפחות שני קריטריונים|data-stem-field="verified"/);
});
