import test from 'node:test';
import { addBasketAssociation, availableBaskets } from '../frontend/src/gefen-tender/association-catalog.js';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { fillOfficialFormFile, OFFICIAL_HEADERS, rowsForForm } from '../frontend/src/gefen-tender/excel-templates.js';
import { applyChatImport, chatImportInstructions, parseChatImport, prepareChatImport, resolveChatImportProgram, verifyChatImport } from '../frontend/src/gefen-tender/chat-import.js';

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

test('recommendation JSON appends only new records and leaves existing verification intact', () => {
  const row = program();
  const url = 'https://think365orgil.sharepoint.com/sites/taasiyeda2027/Shared%20Documents/letter.pdf';
  const existing = { id: 'legacy', organization: 'מוסד קיים', document_url: url + '?web=1', status: 'אומת' };
  row.payload.recommendation_records = [existing];
  const fresh = { organization: 'מוסד חדש', institution_code: '012345', recommender: 'שם הממליץ',
    role: 'מנהל', contact: 'school@example.test', status: 'התקבל', notes: 'בדיקה ממתינה' };
  const input = packet([{ field: 'recommendation_records', value: [
    { organization: 'שם שונה', document_url: url }, fresh, { ...fresh, organization: 'שם חלופי' }
  ] }]);
  const { entries } = prepareChatImport(input, [row]);
  assert.equal(entries[0].error, undefined);
  const saved = applyChatImport(row.payload, entries);
  assert.equal(saved.recommendation_records.length, 2);
  assert.deepEqual(saved.recommendation_records[0], existing);
  assert.equal(saved.recommendation_records[1].institution_code, '012345');
  assert.equal(saved.recommendation_records[1].date, '');
  assert.ok(verifyChatImport(saved, entries));
  assert.ok(prepareChatImport(input, [{ ...row, payload: saved }]).entries[0].unchanged);
});

test('recommendation JSON rejects invalid dates, non-SharePoint links and automatic verification', () => {
  const invalid = [{ date: '2026-02-30' }, { document_url: 'https://example.test/letter.pdf' }, { status: 'אומת' }];
  for (const item of invalid) {
    const input = packet([{ field: 'recommendation_records', value: [{ organization: 'מוסד', ...item }] }]);
    assert.ok(prepareChatImport(input, [program()]).entries[0].error);
  }
});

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

const affectedTitles = [
  'MIT App Inventor', 'פורצות דרך', 'מנהיגות ירוקה', 'רוקחים עולם',
  'אופק לתעשייה', 'התנסות בתעשייה', 'הקורס לפיתוח ופיצוח משחקי לוח'
];

for (const title of affectedTitles) {
  test(`missing program name can be imported even when the display title is ${title}`, () => {
    const row = { ...program(), title };
    const input = packet([{ field: 'details.name', value: title }], title);
    const { entries, revision } = prepareChatImport(input, [row]);
    assert.equal(revision, row.revision);
    assert.equal(entries[0].error, undefined);
    assert.equal(entries[0].before.value, undefined);
    assert.equal(entries[0].unchanged, false);
    assert.equal(Object.hasOwn(row.payload.details, 'name'), false);
    const saved = { ...row, payload: applyChatImport(row.payload, entries) };
    assert.equal(saved.payload.details.name, title);
    assert.ok(verifyChatImport(saved.payload, entries));
    assert.equal(prepareChatImport(input, [saved]).entries[0].unchanged, true);
    saved.payload.final_answers['details.name'] = { text: title };
    assert.match(prepareChatImport(input, [saved]).entries[0].error, /אושרה/);
  });
}

test('missing and null fields remain distinct from empty display values', () => {
  const row = program();
  row.payload.details.goal = null;
  row.payload.details.mode = ['פרונטלי'];
  const { entries } = prepareChatImport(packet([
    { field: 'details.goal', value: '' },
    { field: 'details.summary', value: row.payload.details.summary },
    { field: 'details.mode', value: ['פרונטלי'] },
    { field: 'syllabus', value: '' }
  ]), [row]);
  assert.ok(entries.every((entry) => !entry.error));
  assert.deepEqual(entries.map(({ before }) => before.value), [null, 'תקציר קיים', ['פרונטלי'], undefined]);
  assert.deepEqual(entries.map(({ unchanged }) => unchanged), [false, true, true, false]);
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
  row.payload.syllabus_sessions.push({ id: 'known', topic: 'קודם', duration_minutes: 60 });
  const { entries } = prepareChatImport(packet([{ field: 'syllabus_sessions', value: [
    { id: 'existing', topic: 'חדש', content: 'תוכן', meeting_from: 1, meeting_to: 2 },
    { id: 'known', topic: 'משך קיים', content: 'תוכן' },
    { topic: 'נוסף', content: 'תוכן נוסף', duration_minutes: 45 },
    { topic: 'משך לא ידוע', content: 'תוכן נוסף' }
  ] }], row.title), [row]);
  assert.equal(entries[0].error, undefined);
  const next = applyChatImport(row.payload, entries);
  assert.equal(next.syllabus_sessions.length, 4);
  assert.equal(Object.hasOwn(next.syllabus_sessions[0], 'duration_minutes'), false);
  assert.equal(next.syllabus_sessions[1].duration_minutes, 60);
  assert.equal(next.syllabus_sessions[2].duration_minutes, 45);
  assert.equal(Object.hasOwn(next.syllabus_sessions[3], 'duration_minutes'), false);
  assert.equal(next.syllabus_sessions[0].source, 'מקור');
  assert.equal(next.syllabus_sessions[0].meeting_label, '1–2');
  assert.deepEqual(next.syllabus_documents, row.payload.syllabus_documents);
  assert.ok(verifyChatImport(JSON.parse(JSON.stringify(next)), entries));
});

test('numberless Arduino imports bilingual age-specific sessions and exports the same data to form 174', async () => {
  const row = program();
  row.id = 'p-new-arduino';
  row.title = 'Arduino';
  row.payload.number = null;
  row.payload.details.goal = 'יעד קודם';
  row.payload.syllabus_sessions = [{
    id: 'existing-school', age_stage: 'יסודי', meeting_number: 1,
    meeting_label: 'מפגש א', topic: 'ישן', source: 'מקור קיים', custom_metadata: { preserve: true }
  }];
  const arabic = {
    age_stage: 'المرحلة الإعدادية', meeting_number: 1, meeting_from: 1, meeting_to: 2,
    meeting_label: '١–٢', audience: 'طلاب الصف الثامن', topic: 'دوائر كهربائية',
    content: 'بناء دائرة & قياس الجهد', goals: 'فهم الجهد', methods: 'عمل جماعي', skills_values: 'تفكير نقدي',
    notes: 'ملاحظات', duration_minutes: 45, optional: true, catalog_only: false,
    catalog_item_number: '123', catalog_item_url: 'https://example.test/item',
    source: 'المصدر', source_group_id: 'group-2', source_page: 4
  };
  const { row: identified, entries } = prepareChatImport(packet([
    { basket: '١٠٦', question: '٢', value: 'إجابة חדשה' },
    { field: 'details.summary', value: 'ملخّص בעברית ובالعربية' },
    { field: 'syllabus_sessions', value: [
      { age_stage: 'יסודי', meeting_number: 1, topic: 'מעגלים', content: 'בניית מעגל', audience: 'כיתה ה׳' },
      arabic
    ] }
  ], row.id), [row]);
  assert.equal(identified.id, 'p-new-arduino');
  assert.ok(entries.every((entry) => !entry.error));
  const next = applyChatImport(row.payload, entries);
  assert.ok(verifyChatImport(next, entries));
  assert.equal(next.details.goal, 'יעד קודם');
  assert.equal(next.associations[0].questions[1].answer, 'إجابة חדשה');
  assert.deepEqual(next.associations[0].questions[2], row.payload.associations[0].questions[2]);
  assert.deepEqual(next.final_answers, row.payload.final_answers);
  assert.deepEqual(next.syllabus_sessions[0].custom_metadata, { preserve: true });
  assert.equal(next.syllabus_sessions[0].meeting_label, 'מפגש א');
  for (const [key, expected] of Object.entries(arabic)) assert.equal(next.syllabus_sessions[1][key], expected, key);

  const formRows = rowsForForm(174, { ...row, payload: next });
  assert.deepEqual(formRows.map(({ audience, topics }) => [audience, topics]), [
    ['יסודי · כיתה ה׳', 'מעגלים'],
    ['المرحلة الإعدادية · طلاب الصف الثامن', 'دوائر كهربائية']
  ]);
  const workbook = XLSX.utils.book_new();
  const headers = OFFICIAL_HEADERS[174];
  const sheet = XLSX.utils.aoa_to_sheet([
    [headers.A1], 'ABCDEFG'.split('').map((col) => headers[`${col}2`]),
    Array(7).fill(''), Array(7).fill('')
  ]);
  XLSX.utils.book_append_sheet(workbook, sheet, 'טבלה לסילבוס');
  const template = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
  const filled = await fillOfficialFormFile(XLSX, template, 174, formRows);
  const cells = XLSX.read(filled, { type: 'array' }).Sheets['טבלה לסילבוס'];
  assert.equal(cells.B3.v, formRows[0].audience);
  assert.equal(cells.A4.v, '١–٢');
  assert.equal(cells.B4.v, formRows[1].audience);
  assert.equal(cells.C4.v, arabic.topic);
  assert.equal(cells.D4.v, arabic.content);
  assert.equal(cells.E4.v, arabic.methods);
  assert.equal(cells.F4.v, arabic.skills_values);
  assert.equal(cells.G4.v, formRows[1].catalog_ref);
});

test('clipboard instructions use the internal ID and document every accepted syllabus field', () => {
  const row = { ...program(), id: 'p-new-arduino' };
  row.payload.number = null;
  const instructions = chatImportInstructions(row);
  assert.match(instructions, /"program": "p-new-arduino"/);
  for (const field of ['details.mode', 'details.research', 'experience', 'recommendations', 'developers',
    'operators', 'syllabus', 'syllabus_sessions', 'topic', 'content', 'age_stage', 'meeting_label',
    'audience', 'goals', 'methods', 'skills_values', 'notes', 'catalog_item_number', 'catalog_item_url',
    'meeting_number', 'meeting_from', 'meeting_to', 'duration_minutes', 'optional', 'catalog_only',
    'source', 'source_group_id', 'source_page', 'extra']) {
    assert.ok(instructions.includes(field), field);
  }
});

const stemSource = 'https://example.test/stem-151';
const stemGroups = ['תחום התוכן', 'תחום פדגוגי', 'תחום איכות והשפעה', 'תחום הערכה ומדידה', 'תחום יישום ותפעול'];
const stemRows = [3, 4, 5, 6, 9, 10, 11, 12, 15, 16, 17, 18, 19, 21, 22, 25, 26, 27];

function stemProgram() {
  const row = program();
  row.payload.associations.push({ code: '706', questions: [{ id: '706.5', number: 5 }] });
  let index = 0;
  row.payload.stem_criteria = [4, 4, 5, 2, 3].map((size, group) => ({
    group: stemGroups[group], minimum: [2, 3, 3, 1, 2][group], source: stemSource,
    criteria: Array.from({ length: size }, () => ({
      label: OFFICIAL_HEADERS[151][`A${stemRows[index]}`], id: ++index,
      students: 'ישן', educators: 'קיים', verified: index === 2, source: stemSource, extra_metadata: 'retain'
    }))
  }));
  row.payload.stem_mapping = { verified: false, notes: 'retain' };
  return row;
}

const stemUpdate = (criteria, group = stemGroups[0]) => ({ field: 'stem_criteria', value: [{ group, criteria }] });
const stemMapping = (value) => ({ field: 'stem_mapping', value });

test('STEM import previews individual cells and exports all 18 criteria to their official worksheet rows', async () => {
  const row = stemProgram();
  const updates = row.payload.stem_criteria.map((group) => stemUpdate(
    group.criteria.map(({ id }) => ({ id, students: `תלמידים ${id}`, educators: `المعلمون ${id}` })), group.group));
  const { entries } = prepareChatImport(packet([...updates, stemMapping({ source_url: stemSource })]), [row]);
  assert.equal(entries.length, 37);
  assert.equal(entries.filter(({ error }) => error).length, 2);
  assert.deepEqual(entries[0].before, { value: 'ישן' });
  assert.deepEqual(entries[0].after, { value: 'תלמידים 1' });
  const chosen = entries.filter(({ error, key }) => !error && key !== 'stem_criteria.1.educators');
  const next = applyChatImport(row.payload, chosen);
  assert.ok(verifyChatImport(next, chosen));
  assert.equal(next.stem_criteria[0].criteria[0].educators, 'קיים');
  assert.deepEqual(next.stem_criteria[0].criteria[1], row.payload.stem_criteria[0].criteria[1]);
  assert.deepEqual(next.stem_mapping, { verified: false, notes: 'retain', source_url: stemSource });
  assert.deepEqual(next.final_answers, row.payload.final_answers);

  const ws = XLSX.utils.aoa_to_sheet([]);
  for (const [cell, value] of Object.entries(OFFICIAL_HEADERS[151])) ws[cell] = { t: 's', v: value };
  for (const row of stemRows) {
    ws[`B${row}`] = { t: 's', v: 'existing template cell' };
    ws[`C${row}`] = { t: 's', v: 'existing template cell' };
  }
  ws['!ref'] = 'A1:C27';
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, ws, 'גיליון1');
  const bytes = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
  const filled = await fillOfficialFormFile(XLSX, bytes, 151, rowsForForm(151, { payload: next }));
  const exported = XLSX.read(filled, { type: 'array' }).Sheets['גיליון1'];
  for (const [index, row] of stemRows.entries()) {
    assert.equal(exported[`A${row}`].v, OFFICIAL_HEADERS[151][`A${row}`]);
    assert.equal(exported[`B${row}`].v, index === 1 ? 'ישן' : `תלמידים ${index + 1}`);
    assert.equal(exported[`C${row}`].v, index < 2 ? 'קיים' : `المعلمون ${index + 1}`);
  }
});

test('STEM import rejects duplicates, malformed cells, other baskets and attempts to change verification', () => {
  const row = stemProgram();
  const changes = [
    stemUpdate([{ id: 1, students: 'חדש' }]), stemUpdate([{ id: 1, students: 'כפול' }]),
    stemUpdate([{ id: 5, students: 'תחום שגוי' }, { id: 3, educators: 4 }, { id: 4, verified: true }]),
    stemMapping({ source_url: stemSource, verified: true }),
    stemMapping({ source_url: 'https://example.test/other' })
  ];
  const { entries } = prepareChatImport(packet(changes), [row]);
  assert.equal(entries.length, 7);
  assert.ok(entries.every(({ error }) => error));
  assert.match(chatImportInstructions(row), /18: קיימות ומשאבים נדרשים/);
  row.payload.final_answers['association.1.0'] = { text: 'מאושר' };
  assert.match(prepareChatImport(packet(changes.slice(0, 1)), [row]).entries[0].error, /אושר/);
  row.payload.associations.pop();
  assert.match(prepareChatImport(packet(changes.slice(0, 1)), [row]).entries[0].error, /706/);
});

test('batch parses both array formats and resolves number and internal ID without a selected program', () => {
  const rows = [
    { kind: 'program', id: 'p-fixture', title: 'First', payload: { number: 6089 } },
    { kind: 'program', id: 'p-second', title: 'Second', payload: { number: 53828 } }
  ];
  const packets = [6089, 'p-second'].map((program) => ({
    program, changes: [{ field: 'details.emergency', value: 'כן' }]
  }));
  for (const input of [packets, { version: 1, programs: packets }]) {
    const batch = parseChatImport(JSON.stringify(input));
    assert.equal(batch.batch, true);
    assert.deepEqual(batch.packets.map((packet) => resolveChatImportProgram({ version: 1, ...packet }, rows, true)), rows);
  }
  assert.throws(() => parseChatImport('{"version":2,"programs":[]}'), /version/);
  assert.throws(() => parseChatImport('[]'), /לפחות/);
  assert.throws(() => resolveChatImportProgram({ version: 1, ...packets[0], program: 'First' }, rows, true), /לא זוהתה/);
});

test('batch research documents follow the program number and preserve questionnaire answers', () => {
  const rows = [program(), { ...program(), id: 'second', payload: { ...program().payload, number: 456 } }];
  const changes = rows.map(({ payload: { number } }) => {
    const name = `${number} - ביסוס אקדמי ומחקרי.pdf`;
    const url = `https://think365orgil.sharepoint.com/sites/taasiyeda2027/Shared%20Documents/${encodeURIComponent(name)}`;
    return { field: 'research_document', value: { name, url } };
  });
  const { packets } = parseChatImport(JSON.stringify({ version: 1, programs: rows.map((row, index) => ({
    program: row.payload.number, changes: [changes[index]]
  })) }));
  for (const [index, raw] of packets.entries()) {
    const input = { ...raw, version: 1 };
    const row = resolveChatImportProgram(input, rows, true);
    const preview = prepareChatImport(JSON.stringify(input), rows);
    assert.equal(preview.entries[0].error, undefined);
    const saved = applyChatImport(row.payload, preview.entries);
    assert.equal(verifyChatImport(saved, preview.entries), true);
    assert.deepEqual(saved.research_document, changes[index].value);
    assert.deepEqual(saved.associations, row.payload.associations);
    assert.deepEqual(saved.final_answers, row.payload.final_answers);
    const retry = prepareChatImport(JSON.stringify(input), [{ ...row, payload: saved }]);
    assert.equal(retry.entries[0].unchanged, true);
    const wrongProgram = prepareChatImport(packet([changes[1 - index]], raw.program), rows);
    assert.ok(wrongProgram.entries[0].error);
    const foreign = { ...changes[index], value: { ...changes[index].value, url: 'https://example.org/file.pdf' } };
    assert.ok(prepareChatImport(packet([foreign], raw.program), rows).entries[0].error);
  }
});

test('a newly associated 706 accepts STEM answers and all form 151 criteria through ChatGPT import', () => {
  const row = program();
  row.payload = addBasketAssociation(row.payload, 112, 'תוכנית חדשה');
  const original112 = structuredClone(row.payload.associations[1]);
  assert.equal(original112.questions.length, 41);
  row.payload = addBasketAssociation(row.payload, 706, 'להגיש');
  assert.throws(() => addBasketAssociation(row.payload, 706, 'בתוקף'));
  assert.ok(!availableBaskets(row.payload).includes(706));
  assert.equal(row.payload.associations[2].questions.length, 5);
  const updates = row.payload.stem_criteria.map((group) => stemUpdate(
    group.criteria.map(({ id }) => ({ id, students: `תוכן ${id}` })), group.group));
  const { entries } = prepareChatImport(packet([
    { question: '706.1', value: 'מענה לבדיקה' }, ...updates
  ]), [row]);
  assert.equal(entries.length, 19);
  assert.ok(entries.every(({ error }) => !error));
  const next = applyChatImport(row.payload, entries);
  assert.ok(verifyChatImport(next, entries));
  assert.deepEqual(next.associations[1], original112);
  assert.equal(rowsForForm(151, { ...row, payload: next }).length, 18);
});
