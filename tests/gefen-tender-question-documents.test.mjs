import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { unzipSync } from 'fflate';
import { SHAREPOINT_BASE } from '../frontend/src/gefen-tender/constants.js';
import { applyChatImport, parseChatImport, prepareChatImportPacket, resolveChatImportProgram, verifyChatImport } from '../frontend/src/gefen-tender/chat-import.js';
import { exportApprovedAnswersWorkbook, exportDraftPackage114, questionDocumentsWorkbook } from '../frontend/src/gefen-tender/excel-forms.js';
import { workspaceReadiness } from '../frontend/src/gefen-tender/workspace-readiness.js';

const file = (name, type) => ({ name, type, url: `${SHAREPOINT_BASE}/${name}?web=1` });
const existing = file('evaluation.pdf', 'מדדי הערכה');
const tools = file('tools.pdf', 'כלי הערכה');
const stem = file('stem.xlsx', 'טבלת קריטריוני STEM');
const draft = file('draft.pdf', 'מדדי הערכה');

function program(number, questions) {
  return { id: `p-${number}`, kind: 'program', title: 'תוכנית בדיקה', revision: 7, payload: {
    number, associations: questions.map(([code, question]) => ({
      code, status: 'להגיש', questions: [{ id: `${code}.${question}`, number: question, label: 'שאלה לדוגמה', answer: 'תשובה קיימת' }]
    })),
    final_answers: { 'association.0.0': { text: 'תשובה קיימת' } },
    documents: [{ id: 'legacy', url: 'https://example.com/legacy.pdf' }]
  } };
}

test('batch previews only new links, preserves existing documents and answers, and verifies a fresh read', () => {
  const first = program(13990, [[112, 21], [114, 13]]);
  const second = program(9545, [[706, 5]]);
  first.payload.question_documents = { 112: { '112.21': [existing] } };
  const batch = parseChatImport(JSON.stringify({ version: 1, programs: [
    { program: 13990, changes: [
      { basket: 112, question: 21, documents: [{ ...existing, type: 'שכתוב', url: existing.url + '&download=1' }, tools, tools] },
      { question: '114.13', documents: [draft] }
    ] },
    { program: 9545, changes: [{ basket: 706, question: 5, documents: [stem] }] }
  ] }));
  for (const item of batch.packets) {
    const packet = { version: 1, ...item };
    const row = resolveChatImportProgram(packet, [first, second], true);
    const { entries, revision } = prepareChatImportPacket(packet, row);
    assert.equal(revision, 7);
    assert.ok(entries.every((entry) => !entry.error && !entry.unchanged), JSON.stringify(entries));
    if (row === first) assert.deepEqual(entries[0].previewAfter.value, [tools]);
    const saved = applyChatImport(row.payload, entries);
    for (const field of ['associations', 'final_answers', 'documents']) {
      assert.deepEqual(saved[field], row.payload[field]);
    }
    const reloaded = JSON.parse(JSON.stringify(saved));
    assert.ok(verifyChatImport(reloaded, entries));
    assert.ok(!verifyChatImport(row.payload, entries));
    if (row === first) assert.deepEqual(saved.question_documents[112]['112.21'], [existing, tools]);
    const retry = prepareChatImportPacket(packet, { ...row, revision: 8, payload: reloaded });
    assert.ok(retry.entries.every((entry) => entry.unchanged));
  }
});

test('document import rejects missing targets, unsafe links, and verification and answer fields', () => {
  const row = program(13990, [[112, 21]]);
  for (const change of [
    { question: '112.6', documents: [tools] },
    { question: '112.21', basket: 706, documents: [tools] },
    { question: '112.21', documents: [{ ...tools, url: 'https://not-sharepoint.example/tools.pdf' }] },
    { question: '112.21', documents: [{ ...tools, url: tools.url.replace('tools.pdf', 'folder') }] },
    { question: '112.21', documents: [{ ...tools, name: 'another.pdf' }] },
    { question: '112.21', documents: [{ ...tools, verified: true }] },
    { question: '112.21', documents: [tools], value: 'שכתוב' },
    { field: 'details.summary', documents: [tools], value: 'שכתוב' }
  ]) assert.ok(prepareChatImportPacket({ changes: [change] }, row).entries[0].error);
});

test('completeness reports missing links and exported workbooks preserve links without certifying them', async () => {
  const row = program(13990, [[112, 21], [114, 13]]);
  const before = workspaceReadiness(row);
  assert.ok(before.gaps.some(({ label }) => label.includes('כלי הערכה')));
  row.payload.question_documents = { 112: { '112.21': [existing, tools] }, 114: { '114.13': [draft] } };
  const after = workspaceReadiness(row);
  assert.ok(!after.gaps.some(({ label }) => label.includes('כלי הערכה')));
  assert.equal(after.complianceVerified, before.complianceVerified);
  const sheet = (wb) => wb.Sheets['מסמכים משויכים'];
  const scoped = sheet(await exportApprovedAnswersWorkbook(XLSX, row, 112));
  assert.equal(scoped.G2.l.Target, existing.url);
  assert.equal(scoped.G3.l.Target, tools.url);
  assert.equal(scoped.G4, undefined);
  assert.equal(scoped.H2.v, 'שיוך בלבד');
  assert.equal(sheet(questionDocumentsWorkbook(XLSX, row)).G4.l.Target, draft.url);
  const zip = unzipSync(await exportDraftPackage114(XLSX, row, []));
  const exported = sheet(XLSX.read(zip['114-draft-answers.xlsx'], { type: 'array' }));
  assert.equal(exported.G2.l.Target, draft.url);
  assert.equal(exported.G3, undefined);
});
