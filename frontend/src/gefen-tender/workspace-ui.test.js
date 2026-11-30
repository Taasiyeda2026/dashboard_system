import test from 'node:test';
import assert from 'node:assert/strict';
import { filterProgramRows, programWorkspaceStats } from './workspace-ui.js';

const makeProgram = (id, questions, extra = {}) => ({
  id,
  kind: 'program',
  payload: {
    associations: [{ code: 112, status: 'להגיש', questions }],
    ...extra
  }
});

test('workspace stats distinguish empty, partial, over-limit and fully filled responses', () => {
  const missing = programWorkspaceStats(makeProgram('missing', [{ answer: '' }]));
  const partial = programWorkspaceStats(makeProgram('partial', [{ answer: 'מענה' }, { answer: '' }]));
  const over = programWorkspaceStats(makeProgram('over', [{ answer: 'ארוך מדי', limit: 3 }]));
  const filled = programWorkspaceStats(makeProgram('filled', [{ answer: 'מענה' }]));

  assert.equal(missing.answerState, 'missing');
  assert.equal(partial.answerState, 'partial');
  assert.equal(over.over, 1);
  assert.equal(over.answerState, 'over');
  assert.equal(filled.answerState, 'filled');
  assert.equal(filled.verifiedEvidence, false, 'answer text is not proof of compliance');
});

test('readiness filters retain truthful empty/questionnaire and document states', () => {
  const missing = makeProgram('no-map', []);
  const partial = makeProgram('partial', [{ answer: 'מענה' }, { answer: '' }]);
  const documents = makeProgram('docs', [{ answer: 'מענה' }], { documents: [{ url: 'https://example.invalid/a.pdf' }] });

  assert.deepEqual(filterProgramRows([missing, partial, documents], 'missing').map((r) => r.id), ['no-map']);
  assert.deepEqual(filterProgramRows([missing, partial, documents], 'partial').map((r) => r.id), ['partial']);
  assert.deepEqual(filterProgramRows([missing, partial, documents], 'missing-documents').map((r) => r.id), ['no-map', 'partial']);
  assert.deepEqual(filterProgramRows([missing, partial, documents], 'filled').map((r) => r.id), ['docs']);
});
