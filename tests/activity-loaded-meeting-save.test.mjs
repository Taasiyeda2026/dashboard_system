import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

for (const edit of ['general', 'future', 'protected']) {
  test('late schedule preserves physical slots on ' + edit + ' edit', async t => {
    t.mock.method(globalThis,'fetch',async () => { throw Error('offline fixture'); });
    // Import without DOM globals to avoid the browser auth timer and channel.
    const { supabase } = await import('../frontend/src/supabase-client.js');
    await supabase?.auth.stopAutoRefresh();
    const { window } = new JSDOM('<main></main>', { url:'https://example.test/' });
    for (const key of ['window','document','AbortController','sessionStorage','localStorage','CustomEvent']) {
      const previous = Object.getOwnPropertyDescriptor(globalThis,key);
      Object.defineProperty(globalThis,key,{configurable:true,value:window[key]});
      t.after(() => previous ? Object.defineProperty(globalThis,key,previous) : delete globalThis[key]);
    }
    t.after(() => window.close());
    t.mock.method(console,'info',() => {});
    const { bindActivityEditForm } = await import('../frontend/src/screens/shared/bind-activity-edit-form.js');
    const { activityWorkDrawerHtml,patchDrawerDatesSection } = await import('../frontend/src/screens/shared/activity-detail-html.js');
    const root = document.querySelector('main');
    const settings = {dropdown_options:{activity_names:[{label:'חלל',activity_no:'123',activity_type:'course'}]}};
    const row = {RowID:'course',source_sheet:'activities',activity_type:'course',activity_name:'חלל',
      price:1000,activity_no:'123',activity_season:'school_2027',status:'פתוח',school:'בית ספר',school_id:323077,
      authority:'עיר',authority_id:2,sessions:3,notes:'before',start_time:'08:00',end_time:'09:30'};
    root.innerHTML = activityWorkDrawerHtml(row,{settings,canEdit:true,canDirectEdit:true,datesLoading:true});
    const saved = [];
    bindActivityEditForm(root,{api:{
      fundingSources:async()=>({rows:[]}),activityFundingLinks:async()=>[],
      saveActivity:async ({changes})=>{
        saved.push(changes);
        return {row:{...row,date_1:changes.meeting_date_0 || '2099-01-10',date_3:changes.meeting_date_2 || '2099-01-24'}};
      }
    },appState:{clientSettings:settings,user:{can_edit_direct:true}}});
    root.querySelector('[data-action="start-edit"]').click();
    await new Promise(setImmediate);
    root.querySelector('[name="notes"]').value='after';
    patchDrawerDatesSection(root.querySelector('[data-dates-section]'),{
      activity_type:'course',sessions:3,billing_cancelled_meetings:{1:'2099-01-10'},
      meeting_schedule:[{slot:1,date:'2099-01-10',note:'saved'},{slot:3,date:'2099-01-24'}]
    });
    if(edit==='future')root.querySelector('[data-meeting-idx="2"]').value='2099-01-25';
    if(edit==='protected')root.querySelector('[data-meeting-idx="0"]').value='2099-01-11';
    root.querySelector('[data-action="save-edit"]').click();
    await new Promise(setImmediate);
    assert.equal(saved.length,1);
    assert.equal(saved[0].notes,'after');
    const schedule=Object.fromEntries(Object.entries(saved[0]).filter(([k])=>/^(meeting_|date_|start_|end_|billing_cancelled|sessions)/.test(k)));
    if(edit==='protected')assert.equal(schedule.meeting_date_0,'2099-01-11');
    else assert.deepEqual(schedule,edit==='future'?{meeting_date_2:'2099-01-25',end_date:'2099-01-25'}:{});
  });
}
