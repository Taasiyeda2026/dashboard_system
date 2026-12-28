import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { ministryQuestions } from '../frontend/src/gefen-tender/ministry-forms.js';
import { renderMinistry, legend } from '../frontend/src/gefen-tender/ministry-ui.js';
import {
  entries,
  collectMinistry,
  visibleEntries,
  revise,
  codes,
  selectedCodes,
  stemStatus,
} from '../frontend/src/gefen-tender/ministry-records.js';
import { groupAssessment } from '../frontend/src/gefen-tender/ministry-stem.js';
import { packageFiles, currentExcel } from '../frontend/src/gefen-tender/ministry-export.js';

test('144 source positions, limits and conditional STEM', () => {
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
    [],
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


test('112 official screenshots: six chapters, 40 required questions and five mandatory attachments', () => {
  const qs = ministryQuestions(112);
  assert.equal(qs.length, 42);
  assert.deepEqual([...new Set(qs.map(q => q.chapter))], ['שאלות כלליות','תוכן','מפתחי ומפעילי התוכנית','ניסיון','המלצות','חשיפות מיוחדות']);
  assert.deepEqual([...new Set(qs.map(q => q.chapter))].map(ch => qs.filter(q => q.chapter === ch && q.required).length), [10,11,3,2,1,13]);
  assert.deepEqual(qs.filter(q => q.attachment === 'חובה').map(q => q.number), [8,16,24,25,29]);
  assert.deepEqual(qs.filter(q => q.attachment === 'אפשרי').map(q => q.number), [6,11,21,28,40,42]);
  assert.deepEqual(qs[0].choices, ['חדשנות פדגוגית ארגונית','יזמות פדגוגית ארגונית','יזמות טכנולוגית']);
  assert.equal(qs[5].limit, 250);
  assert.equal(qs[8].limit, 100);
  assert.equal(qs[11].type, 'check');
  assert.equal(qs[14].meetingMenu, true);
  assert.equal(qs[15].template, 174);
  assert.equal(qs[19].words, 70);
  assert.equal(qs[23].template, 159);
  assert.equal(qs[24].template, 160);
  const html = renderMinistry({id:'p-test',payload:{}}, [], 112, s => String(s ?? ''), true);
  assert.equal((html.match(/class="gt-ministry-chapter-heading"/g)||[]).length, 6);
  assert.equal((html.match(/data-attachment-required="true"/g)||[]).length, 5);
  assert.match(html, /<select data-ministry-field="answer">.*יזמות טכנולוגית/);
  assert.match(html, /type="checkbox" data-ministry-field="answer" value="כן"/);
  assert.match(html, /type="radio" name="gt-answer-112\.2"/);
  const nav = legend(entries({},112),112,String);
  assert.match(nav, /מולאו 0\/40 · אושרו 0/);
  assert.match(nav, /class="gt-ministry-number-grid"/);
  assert.deepEqual([...nav.matchAll(/data-jump="112\.(\d+)"[^>]*>(\d+)<\/button>/g)].map(m=>[+m[1],+m[2]]), Array.from({length:42},(_,i)=>[i+1,i+1]));
  assert.match(nav, /data-jump="112\.8" data-state="מסמך חסר" data-tone="partial"/);
  assert.match(nav, /data-jump="112\.11" data-state="רשות" data-tone="optional"/);
  assert.match(nav, /data-jump="112\.42" data-state="חסרה" data-tone="missing"/);
  const states = [
    {...entries({},112)[0],answer:'יזמות טכנולוגית',gap:'',approved:false},
    {...entries({},112)[1],answer:'כן',gap:'',approved:true}
  ];
  const completed = legend(states,112,String);
  assert.match(completed, /data-jump="112\.1" data-state="מלאה" data-tone="complete"/);
  assert.match(completed, /data-jump="112\.2" data-state="מאושרת" data-tone="approved"/);
});

test('112 checkbox and radio changes preserve other stored answers', () => {
  const p = revise({},entries({},112)[1],{answer:'כן',extra:'נוסח קיים'});
  const control = (type,value,checked) => ({type,value,checked,dataset:{ministryField:'answer'}});
  const box = (id,controls) => ({dataset:{ministryId:id},querySelectorAll:()=>controls});
  const root = {querySelectorAll:()=>[box('112.2',[control('radio','כן',false),control('radio','לא',true)]),box('112.12',[control('checkbox','כן',true)])]};
  const next = collectMinistry(p,root,112);
  assert.equal(entries(next,112)[1].answer,'לא');
  assert.equal(entries(next,112)[1].extra,'נוסח קיים');
  assert.equal(entries(next,112)[11].answer,'כן');
  const cleared = collectMinistry(next,{querySelectorAll:()=>[box('112.12',[control('checkbox','כן',false)])]},112);
  assert.equal(entries(cleared,112)[11].answer,'');
});


test('105 and 114 portal screenshots: exact chapter counts, document positions, and conditional STEM', () => {
  for (const [code,total,counts,attachments,stem,meetings,teaching,syllabus,evalNumber] of [
    [105,45,[11,11,4,2,1,13],[18,26,27,32],15,17,8,18,23],
    [114,42,[9,11,3,2,1,13],[16,24,25,29],13,15,7,16,22],
  ]) {
    const qs = ministryQuestions(code);
    assert.equal(qs.length,total);
    assert.deepEqual([...new Set(qs.map(q=>q.chapter))].map(ch=>qs.filter(q=>q.chapter===ch&&q.required).length),counts);
    assert.deepEqual(qs.filter(q=>q.attachment==='חובה').map(q=>q.number),attachments);
    assert.equal(qs[stem-1].key,'stem');
    assert.equal(qs[stem-1].required,false);
    assert.equal(qs[meetings-1].meetingMenu,true);
    assert.equal(qs[teaching-1].limit,100);
    assert.equal(qs[syllabus-1].key,'syllabus');
    assert.equal(qs[evalNumber-1].attachment,'אפשרי');
    const html=renderMinistry({id:'p-test',payload:{}},[],code,s=>String(s??''),true);
    assert.equal((html.match(/class="gt-ministry-chapter-heading"/g)||[]).length,6);
    assert.equal((html.match(/data-attachment-required="true"/g)||[]).length,4);
    assert.match(html,/שאלה מותנית/);
    const selector=qs.find(q=>['domain','tech'].includes(q.key));
    const p=revise({},entries({},code).find(q=>q.id===selector.id),{answer:'STEM'});
    assert.equal(entries(p,code)[stem-1].conditionalRequired,true);
    assert.equal(entries(p,code)[stem-1].gap,'חסר');
  }
});


test('all special-exposure questions retain regular controls and no re-verification flags', () => {
  for (const code of [105,112,114]) {
    const qs=ministryQuestions(code).filter(q=>q.chapter==='חשיפות מיוחדות');
    assert.equal(qs.length,13);
    assert.ok(qs.every(q=>q.required&&!q.unknown&&q.type!=='unknown'));
    const html=renderMinistry({id:'p-test',payload:{}},[],code,s=>String(s??''),true);
    assert.ok(!html.includes('נוסח מוסתר בצילומים'));
    const section=html.slice(html.indexOf('class="gt-ministry-chapter-heading">חשיפות מיוחדות'));
    assert.ok(!section.includes('אפשרויות התפריט לא אומתו'));
  }
  assert.equal(ministryQuestions(105)[38].key,'inflatable');
  assert.equal(ministryQuestions(114)[32].key,'combat');
});
