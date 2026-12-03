import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {JSDOM} from 'jsdom';
import {canEditMonth,getMonthKey,formatMonthLabel,resolveMonthDisplayStatus}
  from '../attendance/src/services/month-gate.service.js';
import {isZoomLocationReport} from '../attendance/src/services/attendance-location-policy.js';

const home=await readFile(new URL('../attendance/src/screens/home-screen.js',import.meta.url),'utf8');
const app=await readFile(new URL('../attendance/src/app.js',import.meta.url),'utf8');
const service=await readFile(new URL('../attendance/src/services/attendance.service.js',import.meta.url),'utf8');
const actions=home.slice(home.indexOf('function buildActionStrip('),home.indexOf('// ── Builders'));

const AFTER_WINDOW=new Date(2026,11,3,15,0,0);
const STATUS_MAP={
  open:{label:'פתוח לדיווח',tone:'neutral'},closed:{label:'סגור לדיווח',tone:'neutral'},
  reopened:{label:'פתוח לדיווח',tone:'neutral'},submitted:{label:'הוגש',tone:'warning'},
  locked:{label:'נעול',tone:'success'},approved_for_payroll:{label:'אושר סופית',tone:'success'}
};

function strip({year,month,approval,recordCount,reopenedMonths=[],selected=[]}){
  const dom=new JSDOM('<!doctype html><body></body>');
  const context={
    document:dom.window.document,STATUS_MAP,
    createIcon:()=>dom.window.document.createElement('span'),
    getMonthKey,formatMonthLabel,resolveMonthDisplayStatus,isZoomLocationReport,
    getDailyTravelReports:async()=>[],
    openSubmitConfirmationDialog:async()=>{},submitMonth:async()=>{}
  };
  runInNewContext(actions+'\nthis.buildActionStrip=buildActionStrip;',context);
  const records=Array.from({length:recordCount},(_,i)=>({id:'r'+i,report_date:`2026-11-${String(i+1).padStart(2,'0')}`,activity_type:'קורס'}));
  const el=context.buildActionStrip({
    year,month,instructor:{empId:1502,name:'מדריך בדיקה'},records,sourceRecords:records,expenseReports:[],
    approval,editable:canEditMonth(year,month,approval,AFTER_WINDOW),
    reopenedMonths,onSelectMonth:(...args)=>selected.push(args),onNewReport:()=>{}
  });
  dom.window.document.body.append(el);
  return el;
}

test('reopened November with 18 records shows the re-submit button after the normal window closed',()=>{
  const el=strip({year:2026,month:11,approval:{status:'reopened'},recordCount:18});
  const button=el.querySelector('.av2-home__month-submit');
  assert.ok(button,'submit button must be rendered');
  assert.match(button.textContent,/הגשה מחדש · .*2026/);
});

test('submit button visibility matches av2_can_write_month for each month status after the window',()=>{
  const expected={reopened:true,open:false,submitted:false,locked:false,approved_for_payroll:false};
  for(const [status,visible] of Object.entries(expected)){
    const el=strip({year:2026,month:11,approval:{status},recordCount:18});
    assert.equal(Boolean(el.querySelector('.av2-home__month-submit')),visible,status);
  }
});

test('current-month home offers every other reopened month and opens the chosen one',()=>{
  const selected=[];
  const el=strip({year:2026,month:12,approval:null,recordCount:0,reopenedMonths:['2026-11','2026-09'],selected});
  const buttons=[...el.querySelectorAll('.av2-home__reopened-month')];
  assert.deepEqual(buttons.map(b=>b.dataset.reopenedMonth),['2026-11','2026-09']);
  buttons[0].click();
  assert.deepEqual(selected,[[2026,11]]);
});

test('the viewed reopened month does not duplicate its own entry button',()=>{
  const el=strip({year:2026,month:11,approval:{status:'reopened'},recordCount:18,reopenedMonths:['2026-11']});
  assert.equal(el.querySelectorAll('.av2-home__reopened-month').length,0);
  assert.equal(el.querySelectorAll('.av2-home__month-submit').length,1);
});

test('reopened months are listed per instructor and wired from the home screen to month selection',()=>{
  assert.match(service,/export async function listReopenedMonths\(empId\)[\s\S]*\.eq\('emp_id', empId\)[\s\S]*\.eq\('status', 'reopened'\)/);
  assert.match(home,/listReopenedMonths\(instructor\.empId\)\.catch\(\(\) => \[\]\)/);
  assert.match(app,/onSelectMonth: \(year, month\) => \{\s*state\.currentYear = year;\s*state\.currentMonth = month;\s*renderScreen\(\);/);
});
