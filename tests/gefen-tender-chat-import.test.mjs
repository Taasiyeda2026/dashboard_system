import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChatImport, prepareChatImport, verifyChatImport } from '../frontend/src/gefen-tender/chat-import.js';

function program() {
  return {
    id: 'test', title: 'תוכנית לדוגמה', kind: 'program', revision: 7,
    payload: {
      number: 123,
      details: { summary: 'תקציר קיים' },
      final_answers: { 'association.0.0': { text: 'מאושר', token: 'approved' } },
      syllabus_documents: [{ id: 'keep-doc' }],
      syllabus_sessions: [{ id: 'existing', topic: 'קודם', source: 'מקור' }],
      associations: [{ code: 106, questions: [
        { id: '106.1', number: 1, label: 'מאושרת', answer: 'מאושר' },
        { id: '106.2', number: 2, label: 'טקסט', limit: 12, answer: 'קודם' },
        { id: '106.3', number: 3, label: 'בחירה', answer_type: 'multi_choice', choices: ['א', 'ב'] },
        { id: '106.4', number: 4, label: 'מילים', limit_words: 2 },
        { id: '106.5', number: 5, label: 'משלים', answer_type: 'yes_no_text', limit_applies_to: 'extra', limit: 3 }
      ] }]
    }
  };
}
const packet = (changes, id = 123) => JSON.stringify({ version: 1, program: id, changes });

test('one paste resolves stable question IDs, basket numbers and current fields', () => {
  const row = program();
  const plan = prepareChatImport('```json\n' + packet([
    { basket: '106', question: 2, value: 'חדש' },
    { question: '106.3', value: ['א', 'ב'] },
    { field: 'תקציר התוכנית', value: 'חדש' },
    { field: 'details.mode', value: ['פרונטלי'] }
  ]) + '\n```', [row]);
  assert.equal(plan.revision, 7);
  assert.ok(plan.entries.every((entry) => !entry.error));
  const next = applyChatImport(row.payload, plan.entries.slice(0, 2));
  assert.equal(next.details.summary, 'תקציר קיים');
  assert.equal(row.payload.associations[0].questions[1].answer, 'קודם');
  assert.ok(verifyChatImport(next, plan.entries.slice(0, 2)));
  assert.equal(verifyChatImport(row.payload, plan.entries.slice(0, 2)), false);
  assert.deepEqual(next.final_answers, row.payload.final_answers);
});

test('preview blocks approved fields, invalid limits and choices, duplicate targets and unknown fields', () => {
  const row = program();
  const { entries } = prepareChatImport(packet([
    { question: '106.1', value: 'שינוי אסור' },
    { question: '106.2', value: 'טקסט ארוך מאוד שחורג' },
    { question: '106.3', value: ['ג'] },
    { question: '106.4', value: 'שלוש מילים כאן' },
    { question: '106.5', value: 'כן', extra: 'ארוך' },
    { field: 'details.summary', value: 'אחד' },
    { field: 'תקציר התוכנית', value: 'שני' },
    { field: 'final_answers', value: 'לא' }
  ]), [row]);
  assert.ok(entries.every((entry) => entry.error));
  assert.match(entries[0].error, /אושרה/);
  assert.match(entries[1].error, /תווים/);
  assert.match(entries[3].error, /מילים/);
  assert.match(entries[4].error, /תווים/);
  assert.throws(() => prepareChatImport(packet([{ field: 'syllabus', value: 'טקסט' }]),
    [row, { ...row, id: 'another' }]), /חד־משמעי/);
});

test('full syllabus import preserves linked documents and matching session metadata', () => {
  const row = program();
  const { entries } = prepareChatImport(packet([{ field: 'syllabus_sessions', value: [
    { id: 'existing', topic: 'חדש', content: 'תוכן', meeting_from: 1, meeting_to: 2 },
    { topic: 'נוסף', content: 'תוכן נוסף', duration_minutes: 45 }
  ] }], row.title), [row]);
  assert.equal(entries[0].error, undefined);
  const next = applyChatImport(row.payload, entries);
  assert.equal(next.syllabus_sessions.length, 2);
  assert.equal(next.syllabus_sessions[0].source, 'מקור');
  assert.equal(next.syllabus_sessions[0].meeting_label, '1–2');
  assert.deepEqual(next.syllabus_documents, row.payload.syllabus_documents);
  assert.ok(verifyChatImport(JSON.parse(JSON.stringify(next)), entries));
});
