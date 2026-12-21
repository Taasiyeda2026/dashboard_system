import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { editRequestsScreen, renderGroup, reviewScheduleConflictLines } from '../frontend/src/screens/edit-requests.js';
import { bindCorrection, readCorrection } from '../frontend/src/screens/review-correction.js';
import { schedulingCalendarMeetings } from '../frontend/src/screens/instructor-scheduling-load.js';
import { buildDashboardAttendanceRows } from '../frontend/src/screens/attendance-control.js';
import { buildWorkScheduleRow } from '../frontend/src/screens/shared/instructor-course-schedule-2027.js';
import { activityManagementSummary } from '../frontend/src/screens/shared/activity-management-summary.js';

function group(row_id, activity, changes) {
  return { request_type:'edit_activity', request_id:'test', status:'pending', activity:{row_id,...activity},
    fields:Object.entries(changes).map(([field_name,new_value]) => ({field_name,new_value})) };
}
function card(g, canCorrect = true) {
  const dom = new JSDOM(renderGroup(g, true, {canCorrect}));
  return dom.window.document.querySelector('[data-correction]');
}
function change(editor, key, value) {
  const el = editor.querySelector(key);
  el.value = value;
  el.dispatchEvent(new el.ownerDocument.defaultView.Event('input', {bubbles:true}));
}
test('800078: preserve original proposal, move last date, invalidate acknowledgement and reset', async () => {
  const g = group('ISR-ORDER-2027-800078-53828-2', {start_time:'11:00:00',end_time:'12:30:00',
    date_10:'2027-02-08',end_date:'2027-02-08'}, {date_5:'2027-01-11',date_6:'2027-01-18',
    date_7:'2027-01-25',date_8:'2027-02-01',date_9:'2027-02-08',date_10:'2027-02-15',end_date:'2027-02-15'});
  assert.equal(card(g,false),null);
  assert.equal(card({...g,can_approve:false}),null);
  const editor = card(g);
  let checked, resets=0;
  bindCorrection(editor, async c => {checked=c;}, () => resets++, String);
  change(editor,'[data-key=date_10]','2027-03-22');
  assert.equal(resets,1);
  await new Promise(resolve=>setTimeout(resolve,350));
  assert.deepEqual(checked.fields,{date_10:'2027-03-22',end_date:'2027-03-22'});
  assert.deepEqual(checked.times,{});
  assert.equal(g.fields.at(-1).new_value,'2027-02-15');
  editor.querySelector('[data-undo]').click();
  assert.equal(readCorrection(editor),null);
});

test('Al Ein: only the make-up moves, same payroll duration, calendar and printed work report agree', () => {
  const a = {start_time:'08:00',end_time:'10:00',emp_id:1,activity_type:'course',
    date_11:'2027-02-01',date_12:'2027-02-08'};
  const changes = {date_8:'2027-01-11',date_9:'2027-01-18',date_10:'2027-02-01',
    date_11:'2027-02-08',date_12:'2027-02-15',end_date:'2027-02-15'};
  const g = group('ACT-f170fc12-9920-48b7-8c67-f2b01fc5c4af',a,changes);
  const editor=card(g);
  change(editor,'[data-slot=date_12] [data-key=start_time]','11:30');
  change(editor,'[data-slot=date_12] [data-key=end_time]','13:30');
  const {fields,times}=readCorrection(editor);
  assert.deepEqual(fields,{});
  assert.deepEqual(times,{date_12:{start_time:'11:30',end_time:'13:30'}});
  const approved={...a,...changes,meeting_time_overrides:{[changes.date_12]:times.date_12}};
  assert.deepEqual(schedulingCalendarMeetings(approved).map(m=>m.start_time),['08:00','08:00','08:00','08:00','11:30']);
  const attendance=buildDashboardAttendanceRows([approved]);
  assert.equal(attendance.length,5);
  assert.equal(attendance.at(-1).startTime,'11:30');
  assert.ok(attendance[0].workHours>0);
  assert.equal(attendance.at(-1).workHours,attendance[0].workHours);
  assert.match(buildWorkScheduleRow(approved).timeRange,/11:30/);
});

test('school_2027_070: unchanged request uses original path, one cancellation and one replacement', () => {
  const changes={date_15:'2027-02-03',end_date:'2027-02-03',sessions:'15',meeting_note_6:'לא התקיים שיעור',
    billing_cancelled_meetings:{7:'2026-12-02'}};
  const a={date_7:'2026-12-02',start_time:'10:10',end_time:'11:50'};
  assert.equal(readCorrection(card(group('school_2027_070',a,changes))),null);
  const report=activityManagementSummary({...a,...changes},'2026-12-01');
  assert.equal(report.future,1);
  assert.equal(report.next,'2027-02-03');
  const warnings=Array.from({length:5},(_,i)=>({date:'2027-01-0'+(i+1),change:'unchanged'}));
  assert.deepEqual(reviewScheduleConflictLines(JSON.stringify({scheduleWarnings:warnings})),[]);
});

test('school_2027_070: editing invalidates acknowledgement of all five overlaps before the next click', async t => {
  const g=group('school_2027_070',{start_time:'10:10',end_time:'11:50'},
    {date_15:'2027-02-03',end_date:'2027-02-03',billing_cancelled_meetings:{7:'2026-12-02'}});
  const dom=new JSDOM(renderGroup(g,true,{canCorrect:true}));
  const previous=globalThis.document;
  globalThis.document=dom.window.document;
  t.after(()=>{dom.window.close(); if(previous) globalThis.document=previous; else delete globalThis.document;});
  const warnings=['2026-12-30','2027-01-06','2027-01-13','2027-01-20','2027-01-27']
    .map(date=>({code:'scheduling_conflict_detected',change:'unchanged',date,otherActivity:'B'}));
  const calls=[];
  const api={async previewReviewCorrection(){},async reviewEditRequest(id,status,options){
    calls.push(options);
    throw new Error('existing_schedule_conflicts',{cause:{details:JSON.stringify({scheduleWarnings:warnings})}});
  }};
  editRequestsScreen.bind({root:document,api});
  const button=document.querySelector('[data-action=approve]');
  const click=async()=>{button.click();await new Promise(resolve=>setImmediate(resolve));};
  await click();
  assert.match(button.textContent,/עם החפיפות הקיימות/);
  const editor=document.querySelector('[data-correction]');
  change(editor,'[data-key=date_15]','2027-02-04');
  assert.equal(button.textContent,'אישור');
  await click();
  assert.equal(calls[1].scheduleAck,undefined);
  assert.equal(calls[1].correction.fields.date_15,'2027-02-04');
  editor.querySelector('[data-undo]').click();
  await click();
  await click();
  assert.equal(calls[3].correction,null);
  assert.deepEqual(calls[3].scheduleAck,warnings);
});

// The activity read model converts unused SQL date slots (NULL) into empty strings.
// The server compares the full JSONB snapshot, so empty slots must remain null.
test('production normalized activity preserves null snapshot slots for review', () => {
  const a = Object.fromEntries(Array.from({length:35},(_,i)=>['date_'+(i+1),'']));
  Object.assign(a,{date_12:'2027-02-08',start_time:'08:00:00',end_time:'10:00:00',start_date:'2026-11-02',end_date:'2027-02-08',meeting_time_overrides:{}});
  const editor = card(group('al-ein',a,{date_12:'2027-02-15',end_date:'2027-02-15'}));
  change(editor,'[data-slot=date_12] [data-key=start_time]','11:30');
  const {snapshot}=readCorrection(editor);
  assert.equal(snapshot.date_13,null);
  assert.equal(snapshot.date_35,null);
  assert.equal(snapshot.date_12,'2027-02-08');
  assert.equal(snapshot.start_time,'08:00:00');
  assert.deepEqual(snapshot.meeting_time_overrides,{});
});

test('past rows are read only, edits highlighted and stale preview explained', async () => {
  const {translateApiErrorForUser} = await import('../frontend/src/screens/shared/ui-hebrew.js');
  const editor = card(group('al-ein',{date_1:'2020-01-01',date_12:'2099-02-08',start_time:'08:00',end_time:'10:00'},{date_12:'2099-02-15'}));
  bindCorrection(editor,async()=>{throw Error('activity_edit_preview_changed');},()=>{},err=>translateApiErrorForUser(err.message));
  const past = editor.querySelector('[data-slot=date_1]');
  assert.ok(past.hidden);
  editor.querySelector('[data-history]').click();
  assert.ok(!past.hidden && [...past.querySelectorAll('input')].every(el=>el.disabled));
  assert.ok(editor.querySelector('[data-key=date_12][data-requested]'));
  change(editor,'[data-slot=date_12] [data-key=start_time]','11:30');
  assert.equal(editor.querySelector('[data-edited]').value,'11:30');
  await new Promise(resolve=>setTimeout(resolve,350));
  assert.match(editor.querySelector('output').textContent,/לרענן/);
  editor.querySelector('[data-undo]').click();
  assert.equal(editor.querySelector('[data-edited]'),null);
});

test('slow previews serialize and submit cancels queued work', async () => {
  const editor = card(group('x',{date_1:'2099-01-01'},{date_1:'2099-01-02'}));
  let finish;
  const calls = [];
  const stop = bindCorrection(editor, (c, signal) => new Promise(resolve => {
    calls.push({c,signal});
    finish = resolve;
  }), () => {}, String);
  for (const day of ['03','04','05']) {
    change(editor,'[data-key=date_1]', '2099-01-'+day);
    await new Promise(resolve => setTimeout(resolve,330));
  }
  assert.equal(calls.length,1);
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls[1].c.fields.date_1,'2099-01-05');
  stop();
  assert.ok(calls[1].signal.aborted);
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(editor.querySelector('output').textContent,'');
});

test('57014 keeps edits and verifies pending status before retry', async t => {
  const g=group('x',{date_1:'2099-01-01'},{date_1:'2099-01-02'});
  const dom=new JSDOM(renderGroup(g,true,{canCorrect:true}));
  const previous=globalThis.document;
  globalThis.document=dom.window.document;
  t.after(()=>{dom.window.close(); if(previous) globalThis.document=previous; else delete globalThis.document;});
  let attempts=0, reads=0;
  editRequestsScreen.bind({root:document,api:{
    async reviewRequestStatus(){return ++reads===1?'pending':'approved';},
    async reviewEditRequest(){attempts++; throw new Error('cancelled',{cause:{code:'57014'}});}
  }});
  const button=document.querySelector('[data-action=approve]');
  const editor=document.querySelector('[data-correction]');
  change(editor,'[data-key=date_1]','2099-01-03');
  const click=async()=>{button.click();await new Promise(resolve=>setImmediate(resolve));};
  await click();
  assert.ok(!button.disabled && !editor.querySelector('fieldset').disabled);
  assert.equal(readCorrection(editor).fields.date_1,'2099-01-03');
  await click();
  await click();
  assert.equal(reads,2);
  assert.equal(attempts,2);
  assert.ok(!button.isConnected);
});

test('numbered doubles preserve both clocks through schedule, attendance and print', () => {
  const first={start_time:'13:30',end_time:'15:00'};
  const second={start_time:'15:00',end_time:'16:30'};
  const a={...first,activity_type:'course',emp_id:1,date_11:'2026-12-20',date_12:'2026-12-20',
    date_13:'2026-12-22',date_14:'2026-12-22',meeting_time_overrides:{
      '2026-12-20':{by_slot:{11:first,12:second}},'2026-12-22':{by_slot:{13:first,14:second}}
    }};
  assert.deepEqual(schedulingCalendarMeetings(a).map(m=>[m.meeting_no,m.start_time]),
    [[11,'13:30'],[12,'15:00'],[13,'13:30'],[14,'15:00']]);
  const rows=buildDashboardAttendanceRows([a]);
  assert.deepEqual(rows.map(r=>r.startTime),['13:30','15:00','13:30','15:00']);
  assert.equal(buildWorkScheduleRow(a).sessionsCount,4);
  assert.equal(buildWorkScheduleRow(a).timeRange.match(/16:30/g).length,2);
});

test('proposed past date can be corrected without editing unchanged history', () => {
  const editor=card(group('x',{date_11:'2020-01-01',date_12:'2099-01-01'},{date_12:'2020-01-01'}));
  assert.ok(editor.querySelector('[data-key=date_11]').disabled);
  assert.ok(!editor.querySelector('[data-key=date_12]').disabled);
  change(editor,'[data-key=date_12]','2099-01-02');
  assert.deepEqual(readCorrection(editor).fields,{date_12:'2099-01-02'});
});

test('new pairs require explicit hours for each slot before approval', async t => {
  const g=group('pair',{date_11:'2020-01-01',date_12:'2099-01-01',start_time:'13:30',end_time:'15:00'},
    {date_12:'2020-01-01',date_13:'2099-01-01',date_14:'2099-01-01',sessions:'14'});
  const dom=new JSDOM(renderGroup(g,true,{canCorrect:true}));
  const previous=globalThis.document;
  globalThis.document=dom.window.document;
  t.after(()=>{dom.window.close(); if(previous) globalThis.document=previous; else delete globalThis.document;});
  const calls=[];
  editRequestsScreen.bind({root:document,api:{async reviewEditRequest(...args){calls.push(args);}}});
  const button=document.querySelector('[data-action=approve]');
  const editor=document.querySelector('[data-correction]');
  const inputs=[...editor.querySelectorAll('input[type=time]')];
  assert.equal(inputs.length,8);
  assert.ok(inputs.every(i=>!i.value && !i.disabled));
  button.click();
  assert.ok(editor.open && calls.length===0);
  assert.match(editor.querySelector('output').textContent,/שני המפגשים/);
});

test('only newly created pairs ask for clocks, undo restores single-day hours', () => {
  const base={date_1:'2099-03-01',date_2:'2099-03-02',date_3:'2099-03-03',
    date_4:'2099-03-03',start_time:'09:00',end_time:'10:00'};
  const editor=card(group('x',base,{date_1:'2099-02-28'}));
  const stop=bindCorrection(editor,async()=>{},()=>{},String);
  assert.equal(editor.querySelector('[data-slot=date_3] input[type=time]').value,'09:00');
  change(editor,'[data-key=date_1]','2099-03-02');
  assert.equal(editor.querySelectorAll('input[type=time]:invalid').length,4);
  editor.querySelector('[data-undo]').click();
  assert.equal(editor.querySelectorAll('input[type=time]:invalid').length,0);
  assert.equal(readCorrection(editor),null);
  stop();
});
