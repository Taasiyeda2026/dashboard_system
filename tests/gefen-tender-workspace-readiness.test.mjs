import { PROGRAM_DETAIL_FIELDS } from '../frontend/src/gefen-tender/constants.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { questionnaireAssessment, workspaceMetrics, workspaceReadiness, programDetailsProgress } from '../frontend/src/gefen-tender/workspace-readiness.js';
import { normalizeExperienceRecords, normalizeRecommendationRecords, normalizeSyllabusSessions,
  normalizePersonExperienceRecords, normalizePersonRecommenders } from '../frontend/src/gefen-tender/program-records.js';
import { ensureAssociationQuestions } from '../frontend/src/gefen-tender/questionnaires.js';

test('readiness separates content, mapped documents and verified tender compliance without approvals', () => {
  const association = { code: 106, status: 'להגיש', mapping_verified: true,
    questions: [{ id: 'test-1', answer_type: 'text', answer: 'filled', required_documents: ['e1'] }] };
  assert.equal(questionnaireAssessment(association).missingDocuments, 1);
  assert.equal(questionnaireAssessment(association, { documents: [{ id: 'e1' }] }).complete, true);
  const program = { id: 'p1', kind: 'program', payload: { associations: [association], documents: [{ id: 'e1' }], final_answers: {} } };
  const result = workspaceReadiness(program, [program]);
  assert.equal(result.contentPct, 100);
  assert.equal(result.complianceVerified, false);
  assert.ok(result.reviews.some((review) => review.label === 'תנאי סף'));
  assert.ok(result.gaps.some((gap) => gap.id === 'administrative'));
  assert.ok(![...result.gaps, ...result.reviews].some((item) => item.field === 'forms'));
});

test('limits for non-112 question 2 do not accidentally inspect an unrelated complementary answer', () => {
  const association = { code: 706, questions: [{ number: 2, answer: 'long answer', answer_type: 'text', limit: 3 }] };
  assert.equal(questionnaireAssessment(association).over, 1);
  const extra = { code: 112, questions: [{ number: 2, answer: 'כן', answer_extra: 'long answer', answer_type: 'yes_no_text', limit: 3 }] };
  assert.equal(questionnaireAssessment(extra).over, 1);
  extra.questions[0].answer_extra = '';
  assert.equal(questionnaireAssessment(extra).partial, 1);
});

test('workspace metrics count unique programs separately from required basket submissions', () => {
  const rows = [
    { id: 'p1', kind: 'program', payload: { associations: [
      { code: 106, status: 'להגיש', questions: [{ answer: 'filled' }] },
      { code: 706, status: 'להגיש', questions: [{ answer: '' }] }
    ] } },
    { id: 'p2', kind: 'program', payload: { associations: [{ code: 112, status: 'בתוקף' }] } },
    { id: 'p3', kind: 'program', payload: {} },
    { id: 'person', kind: 'operator', payload: {} }
  ];
  const result = workspaceMetrics(rows);
  assert.deepEqual({ programs: result.programs, requiredPrograms: result.requiredPrograms, required: result.required,
    completed: result.completed, inProgress: result.inProgress, gaps: result.gaps },
  { programs: 3, requiredPrograms: 1, required: 1, completed: 0, inProgress: 1, gaps: 1 });
});

test('all structured editors and non-112 question normalization retain unrecognized source fields', () => {
  for (const normalize of [normalizeExperienceRecords, normalizeRecommendationRecords, normalizeSyllabusSessions,
    normalizePersonExperienceRecords, normalizePersonRecommenders]) {
    const result = normalize([{ id: 'existing-id', original_source_metadata: { preserve: true } }]);
    assert.equal(result[0].id, 'existing-id');
    assert.deepEqual(result[0].original_source_metadata, { preserve: true });
  }
  const question = { id: '706.existing', label: 'fixture only', answer: 'existing answer', required_documents: ['doc1'],
    original_source_metadata: { preserve: true } };
  const normalized = ensureAssociationQuestions({ code: 706, questions: [question] }).questions[0];
  assert.equal(normalized.answer, 'existing answer');
  assert.deepEqual(normalized.required_documents, ['doc1']);
  assert.deepEqual(normalized.original_source_metadata, { preserve: true });
});

test('a syllabus with an unfinished meeting remains in the program gap list', () => {
  const row = { kind: 'program', payload: { associations: [{ code: 112, status: 'להגיש' }], syllabus_sessions: [
    { id: 'one', topic: 'Research', content: 'Preparing a question' },
    { id: 'two', topic: 'Presentation', content: '' }
  ] } };
  const syllabusState = () => workspaceReadiness(row).areas.find((area) => area.id === 'syllabus').state;
  assert.equal(syllabusState(), 'חלקי');
  row.payload.syllabus_sessions[1].content = 'Present findings';
  assert.equal(syllabusState(), 'מולא');
});

test('valid baskets add no submission work while shared requirements still apply to mixed programs', () => {
  const current = { code: 112, status: 'חידוש / תוכנית חדשה', eligibility_verified: true, mapping_verified: true };
  const validStem = { code: 706, status: 'בתוקף', validity: 'תשפ״ח', submitted_at: '2026-11-30',
    questions: [{ answer: 'retained response', limit: 1 }] };
  const validOnly = { kind: 'program', payload: { associations: [validStem] } };
  const mixed = { kind: 'program', payload: { associations: [validStem, current] } };
  const archived = workspaceReadiness(validOnly);
  assert.deepEqual([archived.areas, archived.gaps, archived.reviews, archived.stem], [[], [], [], null]);
  const readiness = workspaceReadiness(mixed);
  assert.deepEqual(readiness, workspaceReadiness({ ...mixed, payload: { associations: [current] } }));
  assert.ok(readiness.gaps.some(({ id }) => id === 'syllabus'));
  assert.deepEqual(workspaceMetrics([mixed, validOnly]), {
    programs: 2, requiredPrograms: 1, required: 1, completed: 0, inProgress: 0, gaps: 1
  });
});


test('evaluation research is optional even when no research documents are linked', () => {
  const details = Object.fromEntries(PROGRAM_DETAIL_FIELDS.filter(([key]) => key !== 'research')
    .map(([key, , , choices, multi]) => [key, multi ? choices.slice(0, key === 'skills' ? 2 : 1) : choices?.[0] || 'מולא']));
  const row = { kind: 'program', payload: { details, associations: [{ code: 112, status: 'להגיש' }] } };
  const readiness = workspaceReadiness(row);
  assert.equal(readiness.areas.find(({ id }) => id === 'details').state, 'מולא');
  assert.ok(!readiness.gaps.some(({ id }) => id === 'details'));
  assert.ok(readiness.gaps.some(({ id }) => id === 'research'));
});

test('common detail progress is independent of basket selection and excludes optional evaluation research', () => {
  const details = Object.fromEntries(PROGRAM_DETAIL_FIELDS.filter(([key]) => key !== 'research')
    .map(([key, , , choices, multi]) => [key, multi ? choices.slice(0, key === 'skills' ? 2 : 1) : choices?.[0] || 'מולא']));
  const payload = { details, associations: [] };
  assert.deepEqual(programDetailsProgress(payload), { total: 15, filled: 15, gaps: [] });
  assert.deepEqual(workspaceReadiness({kind:'program',payload}).gaps, []);
  details.type = '';
  details.sector = [];
  details.goal = 'א'.repeat(751);
  details.skills = [details.skills[0], details.skills[0]];
  const progress = programDetailsProgress(payload);
  assert.equal(progress.filled, 11);
  assert.deepEqual(progress.gaps.map(g => g.key), ['type','goal','sector','skills']);
  assert.deepEqual(progress, programDetailsProgress({...payload, associations:[{code:709,submission_selected:true}]}));
  details.topic = 'invalid topic';
  assert.equal(programDetailsProgress(payload).filled, 10);
});
