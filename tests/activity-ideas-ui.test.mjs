import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', { url: 'https://example.test/' });
for (const key of ['window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'CSS']) {
  Object.defineProperty(globalThis, key, { value: dom.window[key] ?? { escape: (v) => String(v) }, configurable: true, writable: true });
}
Object.defineProperty(globalThis, 'Blob', { value: dom.window.Blob, configurable: true, writable: true });
dom.window.confirm = () => true;

after(() => dom.window.close());

const { ideasApi } = await import('../frontend/src/activity-ideas/api.js');
const logic = await import('../frontend/src/activity-ideas/logic.js');
const { buildChanges, openActivityIdeasSettings } = await import('../frontend/src/activity-ideas/settings-dialog.js');
const { activityIdeasScreen } = await import('../frontend/src/screens/activity-ideas.js');
const { buildMail, activityLink } = await import('../supabase/functions/activity-ideas-mail/mail-content.js');

const fields = [
  { key: 'members', label: 'שמות חברי הקבוצה', type: 'textarea', required: true },
  { key: 'name', label: 'שם המיזם', type: 'text', required: true },
  { key: 'topic_fit', label: 'התאמה לנושא המחייב', type: 'textarea', required: true, conditional: 'topic' }
];
const activity = (over = {}) => ({
  id: 1, row_id: 'R1', school: 'בית ספר א', activity_name: 'בינה מלאכותית', grade: 'ז', class_group: '1', instructors: 'דנה',
  due_date: '2027-03-01', topics: [], template: { label: 'בינה מלאכותית', fields }, ideas: [], ...over
});
const idea = (over = {}) => ({ id: 'i1', group_no: 1, status: 'draft', version_no: 0, payload: {}, decision: null, ...over });

let calls;
function fakeApi(access, work = {}, tracking = [], groups = {}) {
  calls = [];
  Object.assign(ideasApi, {
    access: async () => access,
    workspace: async (view) => ({ activities: work[view] || [] }),
    tracking: async () => tracking,
    researchGroups: async () => groups,
    researchMeeting: async () => null,
    sendPendingMail: async () => ({ ok: true }),
    saveIdea: async (...args) => { calls.push(['saveIdea', ...args]); return { id: 'new', group_no: 2 }; },
    submit: async (...args) => { calls.push(['submit', ...args]); return { submitted: 1 }; },
    saveDecision: async (...args) => { calls.push(['saveDecision', ...args]); return {}; },
    release: async (...args) => { calls.push(['release', ...args]); return {}; },
    history: async () => []
  });
}

async function mount() {
  const root = document.getElementById('root');
  root.__aiBound = false;
  const state = { user: { user_id: 'u1' } };
  const rerender = () => { root.innerHTML = activityIdeasScreen.render({}, { state }); activityIdeasScreen.bind({ root, rerender }); };
  activityIdeasScreen.onLeave();
  rerender();
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  return root;
}
const tick = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 5)); };

test('instructor opens the only activity and edits drafts; topic field exists only with a mandatory topic', async () => {
  fakeApi({ instructor: true }, { instructor: [activity({ ideas: [idea()] })] });
  let root = await mount();
  assert.ok(root.querySelector('[data-activity="R1"]'), 'single activity opens directly');
  assert.equal(root.querySelectorAll('[data-ai-field]').length, 2, 'no topic field without a topic');
  assert.equal(root.querySelector('[data-ai-submit]').disabled, false);
  fakeApi({ instructor: true }, { instructor: [activity({ topics: ['בטיחות'], ideas: [idea()] })] });
  root = await mount();
  assert.equal(root.querySelectorAll('[data-ai-field]').length, 3);
  assert.match(root.textContent, /התאמה לנושא המחייב: בטיחות/);
  assert.match(root.textContent, /נושא מחייב: בטיחות/);
});

test('instructor saves a group, adds a group and submits selected group', async () => {
  fakeApi({ instructor: true }, { instructor: [activity({ ideas: [idea()] })] });
  const root = await mount();
  root.querySelector('[data-ai-field="name"]').value = 'מיזם';
  root.querySelector('[data-ai-add]').click();
  await tick();
  assert.deepEqual(calls.find((c) => c[0] === 'saveIdea' && c[2] === null), ['saveIdea', 'R1', null, {}]);
  calls.length = 0;
  root.querySelector('[data-ai-submit]').click();
  await tick();
  assert.equal(calls[0][0], 'saveIdea');
  assert.equal(calls[0][3].name, 'מיזם', 'unsaved edits are saved before submit');
  assert.deepEqual(calls.at(-1), ['submit', 'R1', 'i1']);
});

test('approved ideas are read-only; corrections stay editable and show the manager reason', async () => {
  const released = (decision, reason) => ({ decision, reason, decided_by_name: 'מנהל', decided_at: '2027-01-02T10:00:00Z', version_no: 1, released: true });
  fakeApi({ instructor: true }, { instructor: [activity({ ideas: [
    idea({ id: 'a', group_no: 1, status: 'approved', version_no: 1, payload: { name: 'אושר', members: 'x' }, decision: released('approved', 'מצוין') }),
    idea({ id: 'b', group_no: 2, status: 'needs_fix', version_no: 1, payload: { name: 'לתיקון' }, decision: released('needs_fix', 'חסר מנגנון') })
  ] })] });
  const root = await mount();
  const approved = root.querySelector('[data-idea="a"]');
  const fix = root.querySelector('[data-idea="b"]');
  assert.equal(approved.querySelectorAll('input, textarea').length, 0);
  assert.match(approved.textContent, /מצוין/);
  assert.equal(fix.querySelectorAll('[data-ai-field]').length, 2);
  assert.match(fix.textContent, /חסר מנגנון/);
});

test('student text is escaped and nothing is written to browser storage', async () => {
  fakeApi({ instructor: true }, { instructor: [activity({ ideas: [
    idea({ id: 'x', status: 'approved', version_no: 1, payload: { name: '<img src=x onerror=alert(1)>', members: '<b>x</b>' } })] })] });
  const root = await mount();
  assert.equal(root.querySelector('img'), null);
  assert.equal(root.querySelector('dd b'), null);
  assert.equal(localStorage.length, 0);
  assert.equal(sessionStorage.length, 0);
});

test('approver needs a pick and a reason; each saved decision can be released independently', async () => {
  const pending = (id, no, decision) => idea({ id, group_no: no, status: 'submitted', version_no: 1, payload: { name: `מיזם ${no}` },
    decision: decision ? { decision, reason: 'נימוק', decided_by_name: 'מנהל', decided_at: '2027-01-02', version_no: 1, released: false } : null });
  fakeApi({ approver: true }, { approver: [activity({ ideas: [pending('p1', 1, null), pending('p2', 2, 'approved')] })] });
  const root = await mount();
  assert.equal(root.querySelector('[data-ai-release="p1"]').disabled, true);
  assert.equal(root.querySelector('[data-ai-release="p2"]').disabled, false);
  root.querySelector('[data-ai-save-decision="p1"]').click();
  await tick();
  assert.equal(calls.length, 0, 'no pick -> no call');
  root.querySelector('[data-ai-pick="p1"][value="needs_fix"]').checked = true;
  root.querySelector('[data-ai-save-decision="p1"]').click();
  await tick();
  assert.equal(calls.length, 0, 'no reason -> no call');
  root.querySelector('[data-ai-pick="p1"][value="needs_fix"]').checked = true;
  root.querySelector('[data-ai-reason="p1"]').value = 'להשלים את המנגנון';
  root.querySelector('[data-ai-save-decision="p1"]').click();
  await tick();
  assert.deepEqual(calls[0], ['saveDecision', 'p1', 'needs_fix', 'להשלים את המנגנון']);
  fakeApi({ approver: true }, { approver: [activity({ ideas: [pending('p1', 1, 'needs_fix'), pending('p2', 2, 'approved')] })] });
  const ready = await mount();
  assert.equal(ready.querySelector('[data-ai-release]').disabled, false);
  ready.querySelector('[data-ai-release]').click();
  await tick();
  assert.deepEqual(calls[0], ['release', 'R1', 'p1']);
});

test('module is invisible without access and tracking filters/export rows follow the table spec', async () => {
  fakeApi({ instructor: false, approver: false, tracker: false });
  const root = await mount();
  assert.match(root.textContent, /אין פעילויות להצגה/);
  const rows = [
    { school: 'א', activity_name: 'ביומימיקרי', grade: 'ז 1', instructors: 'דנה', approver_name: 'מנהל 1', funding: 'עלבד', due_date: '2027-03-01', groups: 3, submitted: 2, pending: 1, needs_fix: 0, approved: 1, rejected: 0 },
    { school: 'ב', activity_name: 'בינה מלאכותית', grade: 'ח', instructors: 'רון', approver_name: 'מנהל 2', funding: 'רמי שני', due_date: null, groups: 0, submitted: 0, pending: 0, needs_fix: 0, approved: 0, rejected: 0 }
  ];
  assert.equal(logic.filterTracking(rows, { approver_name: 'מנהל 2' }).length, 1);
  assert.equal(logic.filterTracking(rows, { pendingOnly: true }).length, 1);
  assert.equal(logic.filterTracking(rows, { q: 'עלבד' }).length, 1);
  const aoa = logic.trackingExportRows(rows, (v) => `d:${v}`);
  assert.deepEqual(aoa[0], ['בית ספר', 'קורס', 'כיתה', 'מדריך', 'מנהל אחראי', 'גורם מממן', 'מועד הגשה', 'קבוצות', 'הוגשו', 'ממתינים לבדיקה', 'נדרשים לתיקון', 'מאושרים', 'לא מאושרים']);
  assert.equal(aoa[1][6], 'd:2027-03-01');
  fakeApi({ tracker: true }, {}, rows);
  const tracking = await mount();
  assert.equal(tracking.querySelectorAll('tbody tr').length, 2);
});

test('settings: several activities send only filled fields, a single activity sends all of them', () => {
  assert.deepEqual(buildChanges({ single: false, required: 'yes', due: '', topic: '', template: '' }),
    { is_required: true });
  assert.deepEqual(buildChanges({ single: true, required: '', due: '', topic: '', template: '' }),
    { due_date: null, required_topic: null });
  assert.deepEqual(buildChanges({ single: false, required: 'no', due: '2027-01-01', topic: 'x', template: 'ai' }),
    { is_required: false, due_date: '2027-01-01', required_topic: 'x', template_key: 'ai' });
});

test('mail content: one summary per event, no student data, direct link by activity row id', () => {
  const act = { row_id: 'R1', school: 'בית ספר א', activity_name: 'ביומימיקרי', grade: 'ז', class_group: '1', instructor_name: 'דנה' };
  const sent = buildMail({ kind: 'submitted', activity: act, summary: { count: 3, groups: [1, 2, 3], members: 'סודי' } });
  assert.match(sent.subject, /הוגשו 3 רעיונות/);
  assert.doesNotMatch(sent.html, /סודי/);
  assert.match(sent.html, /קבוצות: 1, 2, 3/);
  assert.equal(new URL(sent.link).searchParams.get('activity'), 'R1');
  assert.equal(new URL(sent.link).searchParams.get('route'), 'activity-ideas');
  const decided = buildMail({ kind: 'decisions_sent', activity: act, summary: { count: 2, items: [
    { group_no: 1, decision: 'approved', reason: 'מצוין' }, { group_no: 2, decision: 'needs_fix', reason: '<script>x</script>' }] } });
  assert.match(decided.html, /קבוצה 1 – מאושר/);
  assert.match(decided.html, /קבוצה 2 – נדרש תיקון/);
  assert.doesNotMatch(decided.html, /<script>/);
  assert.equal(activityLink('R 1').includes('R+1') || activityLink('R 1').includes('R%201'), true);
});


test('group workspace starts compact and opening a second group closes the first without losing input', async () => {
  fakeApi({ instructor: true }, { instructor: [activity({ authority: 'יבנה', ideas: [
    idea({ id: 'a', group_no: 1 }), idea({ id: 'b', group_no: 2 }), idea({ id: 'c', group_no: 3 })
  ] })] });
  const root = await mount();
  assert.equal(root.querySelectorAll('details[data-idea][open]').length, 0);
  assert.equal(root.querySelectorAll('.ai-count').length, 5);
  assert.match(root.querySelector('.ai-detail__title').textContent, /יבנה/);
  const first = root.querySelector('[data-idea="a"]');
  const second = root.querySelector('[data-idea="b"]');
  first.open = true; await tick();
  first.querySelector('[data-ai-field="name"]').value = 'מיזם ראשון';
  second.open = true; await tick();
  assert.equal(first.open, false);
  assert.equal(second.open, true);
  assert.equal(first.querySelector('[data-ai-field="name"]').value, 'מיזם ראשון');
  assert.equal(root.querySelectorAll('details[data-idea][open]').length, 1);
});

test('biomimicry form groups all existing keys and uses simple Hebrew prompts', async () => {
  const keys = ['members','name','problem','audience','organism','mechanism','solution','how_it_works','inspiration'];
  const bioFields = keys.map(key => ({ key, label: key, type: 'textarea', required: true }));
  fakeApi({ instructor: true }, { instructor: [activity({
    template: { label: 'ביומימיקרי', fields: bioFields },
    ideas: [idea({ payload: { members: 'נועה\\nיובל', mechanism: 'יכולת', how_it_works: 'פעולה' } })]
  })] });
  const root = await mount();
  assert.equal(root.querySelectorAll('.ai-form-section').length, 4);
  assert.deepEqual([...root.querySelectorAll('[data-ai-field]')].map(el => el.dataset.aiField), keys);
  assert.match(root.querySelector('[data-ai-field="organism"]').placeholder, /שממית/);
  assert.equal(root.querySelector('[data-ai-field="mechanism"]').value, 'יכולת');
  assert.equal(root.querySelector('[data-ai-field="how_it_works"]').value, 'פעולה');
  assert.equal(root.querySelector('[data-ai-field="members"]').tagName, 'TEXTAREA');
});

test('tracking compacts columns and removes duplicate funding from display and export', async () => {
  const row = { school:'בית ספר', activity_name:'ביומימיקרי', funding:'גפן · גפן · עירייה', groups:3, submitted:2, pending:1, approved:1 };
  fakeApi({ tracker:true }, {}, [row]);
  const root = await mount();
  assert.deepEqual([...root.querySelectorAll('.ai-tracking-table th')].map(el=>el.textContent), ['בית ספר','פעילות','מדריך','מימון','מצב הקבוצות']);
  assert.equal(root.querySelector('tbody td:nth-child(1)').textContent,'בית ספר');
  assert.equal(root.querySelector('tbody td:nth-child(2)').textContent,'ביומימיקרי');
  assert.equal(root.querySelectorAll('.ai-tracking-counts .ai-count').length,5);
  const metrics = [...root.querySelectorAll('.ai-track-metric')];
  assert.deepEqual(metrics.map(el => el.querySelector('small').textContent), ['קבוצות','ממתינים לבדיקה','מאושרים','לטיפול']);
  assert.deepEqual(metrics.map(el => Number(el.querySelector('strong').textContent)), [2,1,1,0]);
  assert.ok(metrics[3].classList.contains('ai-track-zero'));
  assert.deepEqual([...root.querySelectorAll('.ai-tracking-counts .ai-count strong')].map(el => Number(el.textContent)), [1,2,1,1,0]);
  assert.match(root.querySelector('tbody').textContent,/גפן · עירייה/);
  assert.doesNotMatch(root.querySelector('tbody').textContent,/גפן · גפן/);
  assert.equal(logic.trackingExportRows([row])[1][5],'גפן · עירייה');
});

test('tracking counts only submitted groups and combines returned and rejected decisions', async () => {
  fakeApi({ tracker:true }, {}, [{school:'א',groups:8,submitted:5,pending:2,approved:1,needs_fix:1,rejected:1}]);
  const root = await mount();
  assert.deepEqual([...root.querySelectorAll('.ai-track-metric strong')].map(el => Number(el.textContent)), [5,2,1,2]);
  assert.deepEqual([...root.querySelectorAll('.ai-tracking-counts .ai-count strong')].map(el => Number(el.textContent)), [1,5,2,1,2]);
});

test('tracking search preserves input identity and manager filter while hiding manager in rows', async () => {
  fakeApi({ tracker:true }, {}, [{school:'אלון',approver_name:'מנהל א',submitted:1,pending:1},{school:'ברוש',approver_name:'מנהל ב'}]);
  const root = await mount();
  const input = root.querySelector('[data-ai-filter="q"]');
  const manager = root.querySelector('[data-ai-filter="approver_name"]');
  assert.match(manager.textContent,/מנהל א/);
  assert.doesNotMatch(root.querySelector('tbody').textContent,/מנהל א|מנהל ב/);
  input.focus();
  input.value = 'אל';
  input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  await new Promise(resolve => setTimeout(resolve,260));
  assert.equal(root.querySelector('[data-ai-filter="q"]'),input);
  assert.equal(root.querySelector('[data-ai-filter="approver_name"]'),manager);
  assert.equal(document.activeElement,input);
  assert.equal(root.querySelectorAll('tbody tr').length,1);
  assert.match(root.querySelector('tbody').textContent,/אלון/);
  input.value = '';
  input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  await new Promise(resolve => setTimeout(resolve,260));
  assert.equal(root.querySelectorAll('tbody tr').length,2);
});

test('funding filter matches individual sources and preserves other filters', async () => {
  const rows=[{school:'אלון',funding:'גפן · עירייה',approver_name:'א'},{school:'ברוש',funding:'עירייה + רמי שני',approver_name:'ב'},{school:'ארז',funding:'גפן',approver_name:'ב'}];
  assert.deepEqual(new Set(logic.trackingFilterOptions(rows).funding),new Set(['גפן','עירייה','רמי שני']));
  assert.equal(logic.filterTracking(rows,{funding:'עירייה',approver_name:'א'}).length,1);
  fakeApi({tracker:true},{},rows);
  const root=await mount();
  const funding=root.querySelector('[data-ai-filter="funding"]');
  funding.value='עירייה';
  funding.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  assert.equal(root.querySelectorAll('tbody tr').length,2);
  assert.equal(root.querySelector('[data-ai-filter="funding"]'),funding);
  assert.equal(root.querySelector('.ai-tracking-counts strong').textContent,'2');
});

test('review search preserves input while updating cards', async () => {
  fakeApi({ approver:true }, {approver:[activity({row_id:'R1',school:'אלון'}),activity({row_id:'R2',school:'ברוש'})]});
  const root = await mount();
  const input = root.querySelector('[data-ai-review-search]');
  input.focus();
  input.value = 'אל';
  input.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  await new Promise(resolve => setTimeout(resolve,260));
  assert.equal(root.querySelector('[data-ai-review-search]'),input);
  assert.equal(document.activeElement,input);
  assert.equal(root.querySelectorAll('.ai-review-card').length,1);
  assert.match(root.querySelector('[data-ai-review-count]').textContent,/1 מתוך 2/);
});

test('tracking removes dates from screen and deduplicates composite funding', async () => {
  const row = { school:'ביאלק', activity_name:'ביומימיקרי', funding:'גפן + מ.ר.ק · מ.ר.ק · גפן', due_date:'2027-03-01' };
  fakeApi({ tracker:true }, {}, [row]);
  const root = await mount();
  assert.equal(root.querySelector('.ai-tracking-table th:nth-child(4)').textContent,'מימון');
  assert.equal(root.querySelector('.ai-tracking-table tbody td:nth-child(4)').textContent.trim(),'גפן · מ.ר.ק');
  assert.doesNotMatch(root.querySelector('.ai-tracking-table').textContent,/מועד|2027/);
  assert.equal(logic.trackingExportRows([row])[1][5],'גפן · מ.ר.ק');
});

test('assignment lists only courses, filters and adds or removes without changing other settings', async () => {
  const root=document.getElementById('root');
  root.innerHTML='<table><tbody>'+[['a','בינה מלאכותית','course','גפן','הילה'],['b','ביומימיקרי','course','רמי שני','גיל'],['c','בינה מלאכותית','course','גפן','הילה'],['d','סדנה','workshop','גפן','הילה']].map(([id,label,type,funding,manager])=>'<tr class="ds-activities-row" data-row-id="'+id+'" data-idea-type="'+type+'" data-idea-funding="'+funding+'" data-idea-manager="'+manager+'"><td class="ds-activities-program-name">'+label+'</td></tr>').join('')+'</tbody></table>';
  const state=new Map([['a',false],['b',true],['c',false]]);
  ideasApi.getSettings=async ids=>ids.map(row_id=>({row_id,is_required:state.get(row_id),due_date:'2027-03-01'}));
  const saved=[];
  ideasApi.setSettings=async(ids,changes)=>{saved.push({ids,changes});ids.forEach(id=>state.set(id,changes.is_required));};
  const modal=document.createElement('div');modal.className='ds-modal';document.body.append(modal);
  try {
    await openActivityIdeasSettings({root,ui:{openModal:({content,actions})=>{modal.innerHTML='<div class="ds-modal__content">'+content+'</div><div class="ds-modal__footer">'+actions+'</div>';}}});
    assert.equal(modal.querySelectorAll('[data-cfg-item]').length,3);
    assert.equal(modal.querySelectorAll('[data-cfg-filter]').length,4);
    assert.equal(modal.querySelector('[data-cfg-due]'),null);
    const filter=modal.querySelector('[data-cfg-filter="funding"]');
    filter.value='גפן';filter.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
    assert.equal(modal.querySelectorAll('[data-cfg-item]:not([hidden])').length,2);
    modal.querySelector('[data-cfg-all]').click();
    modal.querySelector('[data-cfg-add]').click();await tick();
    assert.deepEqual(saved[0],{ids:['a','c'],changes:{is_required:true}});
    modal.querySelector('[data-cfg-all]').click();
    modal.querySelector('[data-cfg-remove]').click();await tick();
    assert.deepEqual(saved[1],{ids:['a','c'],changes:{is_required:false}});
    assert.equal(state.get('b'),true);
  } finally {modal.remove();}
});

test('review cards display actual submission state, staff and searchable filters', async () => {
  fakeApi({approver:true},{approver:[
    activity({row_id:'R1',school:'בית ספר א',instructors:'דנה',ideas:[]}),
    activity({row_id:'R2',school:'בית ספר ב',instructors:'רון',ideas:[idea({status:'submitted',version_no:1})]})
  ]});
  const root=await mount();
  assert.equal(root.querySelectorAll('.ai-review-card').length,2);
  assert.match(root.querySelector('.ai-review-card').textContent,/בית ספר ב/);
  assert.match(root.querySelector('.ai-review-card').textContent,/רון/);
  assert.match(root.querySelector('.ai-review-card--unsubmitted').textContent,/טרם הוגש/);
  root.querySelector('[data-ai-review-status="submitted"]').click();
  assert.equal(root.querySelectorAll('.ai-review-card').length,1);
  root.querySelector('[data-ai-review-status="all"]').click();
  const search=root.querySelector('[data-ai-review-search]');
  search.value='דנה';search.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  await new Promise(resolve=>setTimeout(resolve,260));
  assert.equal(root.querySelectorAll('.ai-review-card').length,1);
  root.querySelector('[data-ai-open="R1"]').click();
  assert.ok(root.querySelector('[data-activity="R1"]'));
});

test('submitting one group leaves the other group draft and unsaved inputs untouched', async () => {
  fakeApi({instructor:true},{instructor:[activity({ideas:[idea({id:'a'}),idea({id:'b',group_no:2})]})]});
  const root=await mount();
  root.querySelector('[data-idea="a"] [data-ai-field="name"]').value='מוכן';
  root.querySelector('[data-idea="b"] [data-ai-field="name"]').value='טיוטה';
  root.querySelector('[data-ai-submit="a"]').click();
  await tick();
  assert.deepEqual(calls.filter(c=>c[0]==='submit'),[['submit','R1','a']]);
  assert.equal(calls.filter(c=>c[0]==='saveIdea').length,1);
  assert.equal(calls.find(c=>c[0]==='saveIdea')[2],'a');
  assert.equal(root.querySelector('[data-idea="b"] [data-ai-field="name"]').value,'טיוטה');
});


test('local form language switches without losing drafts or changing activity details', async () => {
  fakeApi({ instructor: true }, { instructor: [activity({ topics: ['בטיחות'], ideas: [idea()] })] });
  const root = await mount();
  const name = () => root.querySelector('[data-ai-field="name"]');
  name().value = 'مشروع جديد';
  root.querySelector('[data-ai-language="ar"]').click();
  assert.equal(name().value, 'مشروع جديد');
  assert.equal(name().getAttribute('aria-label'), 'اسم المشروع');
  assert.equal(root.querySelector('.ai-local-form').lang, 'ar');
  assert.equal(root.querySelector('.ai-local-actions').lang, 'ar');
  assert.equal(root.querySelector('[data-ai-save]').textContent, 'حفظ المسودة');
  assert.equal(root.querySelector('[data-ai-submit]').textContent, 'إرسال المجموعة للمراجعة');
  assert.equal(root.querySelector('[data-ai-delete]').textContent, 'حذف');
  assert.match(root.textContent, /تفاصيل المجموعة/);
  assert.match(root.textContent, /בית ספר א/);
  assert.match(root.textContent, /الملاءمة للموضوع الإلزامي: בטיחות/);
  assert.equal(root.querySelector('[data-ai-language="ar"]').getAttribute('aria-pressed'), 'true');
  assert.equal(calls.length, 0);
  root.querySelector('[data-ai-language="he"]').click();
  assert.equal(name().value, 'مشروع جديد');
  assert.equal(name().getAttribute('aria-label'), 'שם המיזם');
  assert.equal(root.querySelector('.ai-local-form').lang, 'he');
  assert.equal(root.querySelector('[data-ai-save]').textContent, 'שמירת טיוטה');
  assert.equal(root.querySelector('[data-ai-submit]').textContent, 'הגשת הקבוצה לבדיקה');
  assert.equal(root.querySelector('[data-ai-delete]').textContent, 'מחיקה');
  root.querySelector('[data-ai-save]').click();
  await tick();
  assert.equal(calls[0][3].name, 'مشروع جديد');
});
test('the approver can switch the review fields to Arabic', async () => {
  fakeApi({ approver: true }, { approver: [activity({ ideas: [idea({status:'submitted'})] })] });
  const root = await mount();
  root.querySelector('[data-ai-language="ar"]').click();
  assert.match(root.textContent, /بانتظار المراجعة/);
});

test('unified fields use stable bilingual product values and block incomplete submission', async () => {
  const unified = [{key:'members',label:'שמות חברי הקבוצה',type:'textarea',required:true},{key:'name',label:'שם ההמצאה',type:'text',required:true},{key:'product_type',label:'סוג המוצר',type:'select',required:true,options:['מוצר פיזי','אפליקציה']},{key:'audience',label:'קהל היעד',type:'text',required:true},{key:'solution',label:'תיאור הרעיון',type:'textarea',required:true},{key:'technology',label:'הטכנולוגיה שנבחרה',type:'textarea',required:true}];
  fakeApi({instructor:true},{instructor:[activity({template:{fields:unified},ideas:[idea({payload:{problem:'legacy answer',technology:'רעיון ישן'}})]})]});
  const root=await mount();
  const field=key=>root.querySelector('[data-ai-field="'+key+'"]');
  assert.equal(root.querySelectorAll('[data-ai-field]').length,5);
  assert.equal(field('technology'),null);
  root.querySelector('[data-ai-submit]').click();
  assert.equal(root.querySelectorAll('[aria-invalid="true"]').length,5);
  assert.equal(calls.length,0);
  field('product_type').value='אפליקציה';
  root.querySelector('[data-ai-language="ar"]').click();
  assert.equal(field('product_type').value,'אפליקציה');
  assert.equal(field('product_type').selectedOptions[0].textContent,'تطبيق');
  for(const f of unified.filter(f=>f.type!=='select' && f.key!=='technology')) field(f.key).value='x';
  root.querySelector('[data-ai-submit]').click();
  await tick();
  assert.equal(calls[0][3].problem,'legacy answer');
  assert.equal(calls[0][3].technology,'רעיון ישן');
  assert.equal(calls[0][3].product_type,'אפליקציה');
  assert.deepEqual(calls.at(-1),['submit','R1','i1']);
});

test('linked research draft uses the existing independent submit without a duplicate edit form', async () => {
  const group = { groupNo: 3, groupName: 'שם הקבוצה', posterId: 'poster-1' };
  fakeApi({ instructor: true }, { instructor: [activity({ ideas: [idea({ payload: {
    name: 'שם ההמצאה', members: 'תלמיד א',
  } })] })] }, [], { i1: group });
  const root = await mount();
  assert.match(root.textContent, /שם הקבוצה/);
  assert.match(root.textContent, /תלמיד א/);
  assert.equal(root.querySelector('[data-ai-save]'), null);
  assert.equal(root.querySelector('[data-ai-delete]'), null);
  root.querySelector('[data-ai-submit]').click();
  await tick();
  assert.deepEqual(calls, [['submit', 'R1', 'i1']]);
});

test('Portzot linked draft keeps its actual type and can submit before the full card is completed', async () => {
  const product = { key: 'product_type', label: 'סוג המוצר', type: 'select', required: true, options: ['מוצר פיזי'] };
  const group = { groupNo: 4, groupName: 'צוות', posterId: 'poster-2', portzotCard: true };
  fakeApi({ instructor: true }, { instructor: [activity({
    template: { label: 'פורצות דרך', fields: [...fields, product] },
    ideas: [idea({ payload: { name: 'מיזם', members: 'תלמידה', product_type: 'מוצר משולב' } })],
  })] }, [], { i1: group });
  const root = await mount();
  assert.equal(root.querySelector('[data-ai-submit]').disabled, false);
  root.querySelector('[data-ai-language="ar"]').click();
  assert.match(root.textContent, /منتج هجين/);
  root.querySelector('[data-ai-submit]').click();
  await tick();
  assert.deepEqual(calls, [['submit', 'R1', 'i1']]);
});

test('an imported draft shows the existing answers and the instructor completes the gaps', async () => {
  const product = { key: 'product_type', label: 'סוג המוצר', type: 'select', required: true, options: ['מוצר פיזי'] };
  const solution = { key: 'solution', label: 'תיאור הרעיון', type: 'text', required: true };
  const group = { groupNo: 6, groupName: 'קבוצה מחוברת', posterId: 'poster-3', importedProductType: 'מוצר חכם' };
  fakeApi({ instructor: true }, { instructor: [activity({
    template: { label: 'פורצות דרך', fields: [...fields, product, solution] },
    ideas: [idea({ payload: { name: 'תשובת תלמידים', members: 'שם לדוגמה', product_type: 'מוצר חכם' } })],
  })] }, [], { i1: group });
  const root = await mount();
  assert.match(root.textContent, /תשובת תלמידים/);
  assert.match(root.textContent, /מוצר חכם/);
  assert.equal(root.querySelector('[data-ai-field="name"]'), null);
  assert.equal(root.querySelector('[data-ai-field="product_type"]'), null);
  root.querySelector('[data-ai-field="solution"]').value = 'תיאור הרעיון';
  root.querySelector('[data-ai-submit]').click();
  await tick();
  assert.equal(calls[0][0], 'saveIdea');
  assert.equal(calls[0][3].solution, 'תיאור הרעיון');
  assert.deepEqual(calls.at(-1), ['submit', 'R1', 'i1']);
});

test('linked submission refreshes stale required fields and marks only the gaps left by the server', async () => {
  const group = { groupNo: 6, groupName: 'קבוצה מחוברת', posterId: 'poster-3' };
  const draft = idea({ payload: { members: 'שם לדוגמה' } });
  const solution = { key: 'solution', label: 'תיאור הרעיון', type: 'text', required: true };
  const audience = { key: 'audience', label: 'קהל היעד', type: 'text', required: true };
  const row = activity({ template: { fields: [...fields, solution, audience] }, ideas: [draft] });
  fakeApi({ instructor: true }, { instructor: [row] }, [], { i1: group });
  ideasApi.submit = async (...args) => {
    calls.push(['submit', ...args]);
    draft.payload = { ...draft.payload, name: 'עדכון מהתלמידים', solution: 'תיאור הרעיון' };
    return { submitted: 0, missing_fields: ['audience'], payload: draft.payload };
  };
  ideasApi.sendPendingMail = async () => calls.push(['mail']);
  const root = await mount();
  root.querySelector('[data-ai-language="ar"]').click();
  root.querySelector('[data-ai-field="solution"]').value = 'תיאור הרעיון';
  root.querySelector('[data-ai-submit]').click();
  await tick();

  assert.equal(calls[0][0], 'saveIdea');
  assert.equal(calls[0][3].solution, 'תיאור הרעיון');
  assert.deepEqual(calls.slice(1), [['submit', 'R1', 'i1']]);
  assert.match(root.textContent, /עדכון מהתלמידים/);
  assert.equal(root.querySelector('[data-ai-field="name"]'), null);
  assert.equal(root.querySelector('[aria-invalid="true"]')?.dataset.aiField, 'audience');
});

test('linked submission failure does not send notifications', async () => {
  fakeApi({ instructor: true }, { instructor: [activity({ ideas: [idea()] })] }, [], {
    i1: { groupNo: 1, posterId: 'poster-1' },
  });
  ideasApi.submit = async (...args) => {
    calls.push(['submit', ...args]);
    throw new Error('Failed', { cause: { message: 'activity_ideas_sync_failed' } });
  };
  ideasApi.sendPendingMail = async () => calls.push(['mail']);
  const root = await mount();
  root.querySelector('[data-ai-submit]').click();
  await tick();
  assert.deepEqual(calls.map(([action]) => action), ['submit']);
  assert.match(document.body.textContent, /לא ניתן היה לעדכן את הרעיון/);
});

test('AI safety is one funding-dependent field in the instructor and manager views', async () => {
  const safety = { key: 'safety_fit', label: 'הקשר לתחום הבטיחות', type: 'textarea', required: true, conditional: 'topic' };
  const application = { key: 'ai_application', label: 'יישום הבינה המלאכותית בפתרון', type: 'textarea', required: true };
  const ai = { template_key: 'ai', template: { fields: [...fields.filter(f => f.key !== 'topic_fit'), application, safety] } };
  fakeApi({ instructor: true }, { instructor: [activity({ ...ai, ideas: [idea()] })] });
  let root = await mount();
  assert.equal(root.querySelector('[data-ai-field="safety_fit"]'), null);
  assert.equal(root.querySelector('[data-ai-field="ai_application"]').getAttribute('aria-required'), 'true');
  fakeApi({ instructor: true }, { instructor: [activity({ ...ai, topics: ['בטיחות'], ideas: [idea()] })] });
  root = await mount();
  assert.equal(root.querySelectorAll('[data-ai-field="safety_fit"][aria-required="true"]').length, 1);
  assert.equal(root.querySelector('[data-ai-field="topic_fit"]'), null);
  root.querySelector('[data-ai-language="ar"]').click();
  assert.equal(root.querySelector('[data-ai-field="safety_fit"]').getAttribute('aria-label'), 'العلاقة بمجال السلامة');
  fakeApi({ approver: true }, { approver: [activity({ ...ai, topics: ['בטיחות'], ideas: [
    idea({ status: 'submitted', payload: { safety_fit: 'תשובה שמורה', technology: 'טכנולוגיה ישנה' } }),
  ] })] });
  root = await mount();
  root.querySelector('[data-ai-language="ar"]').click();
  assert.match(root.textContent, /العلاقة بمجال السلامة/);
  assert.doesNotMatch(root.textContent, /טכנולוגיה ישנה/);
});

test('a second click during submission does not submit again or load other activities', async () => {
  const row = activity({ ideas: [idea({ researchGroup: { groupNo: 1, groupName: 'הקבוצה' },
    payload: { members: 'שם לבדיקה', name: 'מיזם לבדיקה' } })] });
  fakeApi({ instructor: true });
  const reads = [];
  ideasApi.workspace = async (role, id) => {
    reads.push([role, id]);
    return { activities: [row], includes_research_groups: true };
  };
  ideasApi.researchGroups = async () => assert.fail('linked information is already present');
  let completeSubmission;
  ideasApi.submit = async (...args) => {
    calls.push(['submit', ...args]);
    return new Promise(resolve => { completeSubmission = resolve; });
  };
  const root = await mount();
  assert.match(root.textContent, /שם לבדיקה/);
  root.querySelector('[data-ai-submit]').click();
  root.querySelector('[data-ai-submit]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, [['submit', 'R1', 'i1']]);
  completeSubmission({ submitted: 1 });
  await tick();
  assert.deepEqual(reads, [['instructor', null], ['instructor', 'R1']]);
});
