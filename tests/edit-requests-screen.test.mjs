import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editRequestsScreen, renderGroup, reviewScheduleConflictLines } from '../frontend/src/screens/edit-requests.js';

test('edit requests screen hides empty requests and keeps non-empty field rows', () => {
  const html = editRequestsScreen.render({
    canReview: true,
    groups: [
      {
        request_id: 'REQ-EMPTY',
        status: 'pending',
        fields: []
      },
      {
        request_id: 'REQ-OK',
        status: 'pending',
        activity_name: 'סדנת רובוטיקה',
        authority: 'רשות א',
        school: 'בית ספר א',
        fields: [{ field_name: 'notes', old_value: 'ישן', new_value: 'חדש' }]
      }
    ]
  });

  assert.doesNotMatch(html, /REQ-EMPTY/);
  assert.match(html, /data-request-id="REQ-OK"/);
  assert.match(html, /הערות/);
  assert.match(html, /ישן/);
  assert.match(html, /חדש/);
  assert.match(html, /data-incoming-count="1"/);
  assert.match(html, /מה מבוקש לשנות\?/);
});

test('edit requests screen hides review actions for non-reviewers', () => {
  const html = editRequestsScreen.render({
    canReview: false,
    currentUserId: 'me',
    groups: [
      {
        request_id: 'REQ-MINE',
        requested_by_user_id: 'me',
        status: 'pending',
        fields: [{ field_name: 'notes', old_value: 'ישן', new_value: 'חדש' }]
      }
    ]
  });

  assert.match(html, /data-er-sent-pending/);
  assert.match(html, /REQ-MINE/);
  assert.doesNotMatch(html, /data-action="approve"/);
  assert.doesNotMatch(html, /data-action="reject"/);
});

test('edit_activity card hides technical ids and empty meta dashes', () => {
  const html = renderGroup({
    request_id: 'REQ-EDIT-1',
    request_type: 'edit_activity',
    status: 'pending',
    source_row_id: 'PAI-123e4567-e89b-12d3-a456-426614174000',
    activity_name: 'תוכנית מנהיגות',
    authority: 'חיפה',
    school: '',
    requested_by_name: 'ישראל ישראלי',
    requested_at: '2026-09-10',
    can_approve: true,
    activity: {
      row_id: 'PAI-123e4567-e89b-12d3-a456-426614174000',
      activity_name: 'תוכנית מנהיגות',
      authority: 'חיפה',
      school: '',
      activity_type: 'workshop',
      instructor_name: 'נועה כהן',
      emp_id: '1503',
      start_date: '',
      end_date: '',
      start_time: '',
      end_time: ''
    },
    fields: [
      { field_name: 'notes', old_value: '', new_value: 'הערה חדשה' },
      { field_name: 'emp_id', old_value: '100', new_value: '1503' },
      { field_name: 'row_id', old_value: 'x', new_value: 'y' }
    ]
  }, true);

  assert.match(html, /תוכנית מנהיגות/);
  assert.match(html, /בקשת עריכה/);
  assert.match(html, /רשות:/);
  assert.match(html, /חיפה/);
  assert.match(html, /סוג פעילות:/);
  assert.match(html, /מדריך:/);
  assert.match(html, /נועה כהן/);
  assert.match(html, /מה מבוקש לשנות\?/);
  assert.match(html, /לא הוגדר/);
  assert.match(html, /הערה חדשה/);
  assert.match(html, /נשלח על ידי:/);
  assert.match(html, /ישראל ישראלי/);
  assert.match(html, /תאריך הבקשה:/);
  assert.match(html, /data-request-id="REQ-EDIT-1"/);
  assert.match(html, /data-request-type="edit_activity"/);
  assert.match(html, /data-action="approve"/);
  assert.match(html, /data-action="reject"/);

  assert.doesNotMatch(html, /מזהה:/);
  assert.doesNotMatch(html, /סוג בקשה:/);
  assert.doesNotMatch(html, /PAI-123e4567-e89b-12d3-a456-426614174000/);
  assert.doesNotMatch(html, /1503/);
  assert.doesNotMatch(html, /בית ספר:/);
  assert.doesNotMatch(html, /תאריך:/);
  assert.doesNotMatch(html, /שעות:/);
  assert.doesNotMatch(html, />\s*—\s*</);
  assert.doesNotMatch(html, /emp_id/);
  assert.doesNotMatch(html, /row_id/);
});

test('create_activity card hides technical payload fields and empty values', () => {
  const html = renderGroup({
    request_id: 'REQ-CREATE-1',
    request_type: 'create_activity',
    status: 'pending',
    source_row_id: '',
    activity_name: 'פעילות חדשה',
    authority: 'תל אביב',
    school: 'בי״ס הדוגמה',
    requested_by_name: 'מנהל א',
    requested_at: '2026-09-09',
    can_approve: true,
    requested_payload: {
      activity_name: 'פעילות חדשה',
      authority: 'תל אביב',
      school: 'בי״ס הדוגמה',
      activity_type: 'course',
      notes: 'הערה',
      row_id: 'should-hide',
      emp_id: '999',
      authority_id: '42',
      school_id: '77'
    },
    fields: [
      { field_name: 'activity_name', old_value: '', new_value: 'פעילות חדשה' },
      { field_name: 'authority', old_value: '', new_value: 'תל אביב' },
      { field_name: 'school', old_value: '', new_value: 'בי״ס הדוגמה' },
      { field_name: 'activity_type', old_value: '', new_value: 'course' },
      { field_name: 'notes', old_value: '', new_value: 'הערה' },
      { field_name: 'row_id', old_value: '', new_value: 'should-hide' },
      { field_name: 'emp_id', old_value: '', new_value: '999' },
      { field_name: 'authority_id', old_value: '', new_value: '42' },
      { field_name: 'school_id', old_value: '', new_value: '77' },
      { field_name: 'finance_notes', old_value: '', new_value: '' }
    ]
  }, true);

  assert.match(html, /בקשה להוספת פעילות/);
  assert.match(html, /פעילות חדשה/);
  assert.match(html, /פרטי הפעילות המבוקשת/);
  assert.match(html, /הערות/);
  assert.match(html, /הערה/);
  assert.match(html, /data-request-id="REQ-CREATE-1"/);
  assert.match(html, /data-action="approve"/);

  assert.doesNotMatch(html, /מזהה:/);
  assert.doesNotMatch(html, /should-hide/);
  assert.doesNotMatch(html, /\b999\b/);
  assert.doesNotMatch(html, /authority_id/);
  assert.doesNotMatch(html, /school_id/);
  assert.doesNotMatch(html, /row_id/);
});

test('review card shows cancelled meeting numbers, local dates and conflict details', () => {
  const html = renderGroup({request_type:'edit_activity', status:'conflict',
    fields:[{field_name:'billing_cancelled_meetings',old_value:{},current_value:'{"3":"2026-11-04"}',
      new_value:{7:'2026-12-02'}}]}, true);
  assert.match(html,/אין מפגשים מבוטלים/);
  assert.match(html,/מפגש 3 · 04\/11\/2026/);
  assert.match(html,/מפגש 7 · 02\/12\/2026/);
  assert.doesNotMatch(html,/\[object Object\]/);
  assert.deepEqual(reviewScheduleConflictLines(JSON.stringify({scheduleBlockers:[{
    code:'scheduling_conflict_detected',date:'2026-12-30',otherActivity:'B',activityName:'תוכנית',
    school:'בית ספר',startTime:'10:05:00',endTime:'11:45:00'
  }]})), ['חפיפה בשיבוץ המדריך · תוכנית · B · בית ספר · 30/12/2026 · 10:05–11:45']);
});

test('review delta card confirms only displayed warnings and clears stale confirmation on a new conflict', async t => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(renderGroup({request_type:'edit_activity', request_id:'test',status:'pending',
    fields:[{field_name:'date_15',old_value:null,new_value:'2027-02-03'}]}, true));
  const previous = globalThis.document;
  globalThis.document = dom.window.document;
  t.after(() => {
    if (previous) globalThis.document = previous;
    else delete globalThis.document;
    dom.window.close();
  });
  const warnings = ['2026-12-30','2027-01-06','2027-01-13','2027-01-20','2027-01-27'].map(date => ({
    code:'scheduling_conflict_detected',change:'unchanged',date,otherActivity:'B',activityName:'AI',
    school:'<school>',startTime:'10:05:00',endTime:'11:45:00',editedStart:'10:10:00',editedEnd:'11:50:00'
  }));
  const calls = [];
  const api = {async reviewEditRequest(id,status,options) {
    calls.push(options.scheduleAck);
    const blockers = calls.length === 1 ? [] : [{...warnings[0],date:'2027-02-03',change:'new'}];
    throw new Error(blockers.length ? 'scheduling_conflict_detected' : 'existing_schedule_conflicts',
      {cause:{details:JSON.stringify({scheduleWarnings:warnings,scheduleBlockers:blockers})}});
  }};
  editRequestsScreen.bind({root:document,api});
  const button = document.querySelector('[data-action="approve"]');
  const panel = document.querySelector('[data-review-blockers]');
  const click = async () => { button.click(); await new Promise(resolve => setImmediate(resolve)); };
  await click();
  assert.match(panel.textContent,/חפיפות קיימות לטיפול בשיבוצים \(5\)/);
  assert.match(panel.textContent,/30\/12\/2026.*10:10–11:50.*AI.*10:05–11:45.*27\/01\/2027/);
  assert.equal(panel.querySelector('school'),null);
  assert.match(button.textContent,/עם החפיפות הקיימות/);
  await click();
  assert.match(panel.textContent,/האישור נחסם.*03\/02\/2027.*חפיפה חדשה/);
  assert.doesNotMatch(panel.textContent,/אפשר לאשר/);
  assert.equal(button.textContent,'אישור');
  await click();
  assert.deepEqual(calls,[undefined,warnings,undefined]);
});

test('availability review separates blockers, acknowledged warnings and finished meetings', async t => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(renderGroup({request_type:'edit_activity',request_id:'req',status:'pending',
    activity:{school:'בית ספר',activity_name:'תוכנית',start_time:'08:00',end_time:'10:00'},fields:[{field_name:'date_12',new_value:'2027-02-15'}]},true));
  const previous = globalThis.document;
  globalThis.document = dom.window.document;
  t.after(() => {
    if (previous) globalThis.document = previous;
    else delete globalThis.document;
    dom.window.close();
  });
  const entry = {code:'scheduling_instructor_unavailable',instructor:'<test>',change:'unchanged',
    startTime:'08:00',endTime:'10:00',availableStart:'08:15',availableEnd:'16:00',earlyMinutes:15};
  const scheduleWarnings = ['2027-01-11','2027-01-18','2027-02-01','2027-02-08'].map(date=>({...entry,date}));
  const historicalDates = ['2026-11-02','2026-11-09','2026-11-16','2026-11-23','2026-11-30','2026-12-07','2026-12-14'];
  const calls = [];
  const api = {async reviewEditRequest(id,status,options) {
    calls.push(options.scheduleAck);
    const scheduleBlockers = calls.length===2 ? [] : [{...entry,date:'2027-02-15',change:'new'}];
    throw new Error(scheduleBlockers.length ? entry.code : 'existing_schedule_conflicts',
      {cause:{details:JSON.stringify({scheduleBlockers,scheduleWarnings,historicalDates})}});
  }};
  editRequestsScreen.bind({root:document,api});
  assert.match(document.body.textContent,/\u206608:00–10:00\u2069/);
  const btn = document.querySelector('[data-action="approve"]');
  const panel = document.querySelector('[data-review-blockers]');
  const click = async () => { btn.click(); await new Promise(resolve=>setImmediate(resolve)); };
  await click();
  assert.match(panel.textContent,/נחסם.*15\/02\/2027.*חריגת זמינות חדשה.*08:00–10:00.*08:15–16:00.*15 דקות לפני/);
  assert.match(panel.textContent,/חריגות זמינות קיימות \(4\).*מפגשי עבר.*\(7\)/);
  assert.doesNotMatch(panel.textContent,/חפיפ|מול פעילות|ניתן לאשר/);
  assert.equal(panel.querySelector('test'),null);
  assert.equal(panel.querySelector('details').open,false);
  await click();
  assert.equal(panel.querySelector('details').open,true);
  assert.match(btn.textContent,/אישור השינוי עם החריגות הקיימות/);
  await click();
  assert.deepEqual(calls,[undefined,undefined,scheduleWarnings]);
  assert.equal(btn.textContent,'אישור');
  assert.match(panel.textContent,/האישור נחסם/);
});

test('three-way review closes a matching legacy conflict without an approve action', async t => {
  const { JSDOM } = await import('jsdom');
  const group = {request_type:'edit_activity', request_id:'duplicate', status:'conflict', edit_state:'already_applied',
    fields:[{field_name:'date_4',old_value:'2026-12-21',current_value:'2026-12-28',new_value:'2026-12-28',already_applied:true}]};
  const html = renderGroup(group,true);
  assert.match(html,/סגירה – שינוי כבר בוצע/);
  assert.doesNotMatch(html,/קונפליקט|data-action="approve"/);
  assert.doesNotMatch(renderGroup(group,false),/data-action=/);
  assert.doesNotMatch(renderGroup({...group,status:'already_applied'},true),/data-action=/);
  const dom = new JSDOM(html);
  const previous = globalThis.document;
  globalThis.document = dom.window.document;
  t.after(() => {
    if (previous) globalThis.document = previous;
    else delete globalThis.document;
    dom.window.close();
  });
  const calls = [];
  editRequestsScreen.bind({root:document.body,api:{async reviewEditRequest(id,status,options) {
    calls.push([id,status,options.request_type]);
    return {status};
  }}});
  document.querySelector('[data-action="close-applied"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls,[['duplicate','already_applied','edit_activity']]);
  assert.equal(document.querySelector('.ds-er-group'),null);
});

test('three-way review distinguishes a mixed request from a genuine conflict', () => {
  const group = {request_type:'edit_activity',status:'pending',edit_state:'partial',
    fields:[{field_name:'date_4',old_value:'2026-12-21',current_value:'2026-12-28',new_value:'2026-12-28',already_applied:true},
      {field_name:'notes',old_value:'a',current_value:'a',new_value:'b'}]};
  assert.match(renderGroup(group,true),/מפגש 4 · כבר בוצע[\s\S]*אישור יתר השינויים/);
  group.edit_state='conflict';
  Object.assign(group.fields[1],{current_value:'third',conflicting:true});
  const html = renderGroup(group,true);
  assert.match(html,/הערות · קונפליקט[\s\S]*third/);
  assert.doesNotMatch(html,/close-applied/);
});
