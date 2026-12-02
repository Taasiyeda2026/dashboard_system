/**
 * Isolated Chromium E2E for attendance→travel readiness sync.
 * Uses real UI modules + in-memory fixtures only (no production writes).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';

const ARTIFACTS = await mkdtemp(join(tmpdir(), 'attendance-browser-'));
const entry = fileURLToPath(new URL('../attendance/src/screens/daily-travel-tab.js', import.meta.url));
const syncEntry = fileURLToPath(new URL('../attendance/src/services/travel-readiness-sync.js', import.meta.url));

const mocks = new Map([
  ['../services/attendance.service.js', "export const getMonthApproval=async()=>null;export const invalidateAttendanceCache=()=>{};"],
  ['../api/client.js', 'export const supabase={};'],
  ['../services/month-gate.service.js', "export const canEditMonth=()=>true;export const formatMonthLabel=(y,m)=>y+'-'+String(m).padStart(2,'0');"],
  ['../services/unsaved-changes.js', `
    export function createUnsavedChangesGuard(root){
      const guard={root,dirty:false,busy:false,markClean(){guard.dirty=false;},confirmLeave(){return true;}};
      root.addEventListener('input',()=>{guard.dirty=true;},{capture:true});
      root.addEventListener('change',()=>{guard.dirty=true;},{capture:true});
      return guard;
    }
    export function confirmLeavingReports(){return true;}
  `],
  ['../services/historical-travel-save.js', 'export async function saveHistoricalTravel(){return {};}'],
  ['../services/travel-request-guard.js', `
    export async function withTravelDeadline(fn){return typeof fn==='function'?fn({aborted:false}):fn;}
    export function savedTravelMatchesDraft(){return true;}
  `],
  ['../services/historical-display.service.js', [
    "export const listInstructorDisplayMonths=async()=>['2026-11'];",
    'export const readHistoricalAttendance=async()=>({rows:[],approval:null});',
    'export const historicalTravelDays=()=>[];',
    'export const historicalTravelReports=()=>[];',
    "export const isHistoricTravelMonth=m=>m<'2026-11';",
    "export const monthStatusLabel=()=>'';",
  ].join('\n')],
  ['../components/reported-daily-travel.js', `
    export function createReportedTravelTable(){
      const el=document.createElement('div');
      el.render=()=>{};
      return el;
    }
    export function formatTravelDistance(){return '';}
    export function sumReportedDailyTravel(){return {km:0,minutes:0};}
  `],
  ['../services/daily-travel.service.js', [
    'export const getDailyTravelActivityLegs=async(_id,date)=>window.__store.preview(date);',
    'export const getDailyTravelReport=async(_id,date)=>window.__store.report(date);',
    'export const getDailyTravelReports=async()=>window.__store.reports.slice();',
    'export const getAssignedTravelDays=async()=>window.__store.days.map(d=>({...d}));',
    'export const saveDailyTravel=async(date,legs,noTravel)=>window.__store.save(date,legs,noTravel);',
  ].join('\n')],
]);

const bundle = await build({
  entryPoints: [entry],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  globalName: 'TravelComponent',
  plugins: [{
    name: 'mock-travel-external-services',
    setup(b) {
      b.onResolve({ filter: /^\.\.\/(services|components|api)\// }, (a) => (
        mocks.has(a.path) ? { path: a.path, namespace: 'travel-e2e-mock' } : undefined
      ));
      b.onLoad({ filter: /.*/, namespace: 'travel-e2e-mock' }, (a) => (
        { contents: mocks.get(a.path), loader: 'js' }
      ));
    },
  }],
});

const syncBundle = await build({
  entryPoints: [syncEntry],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  globalName: 'TravelSync',
});

async function shot(page, name) {
  await mkdir(ARTIFACTS, { recursive: true });
  const path = `${ARTIFACTS}/e2e-${name}.png`;
  await page.screenshot({ path, fullPage: true });
  return path;
}

async function openHarness(page, { empId = 1538, initialDate = '2026-11-04' } = {}) {
  await page.goto('about:blank');
  await page.addStyleTag({ content: `
    body{font-family:Arial,sans-serif;margin:16px;background:#f8fafc}
    .av2-daily-travel{max-width:920px}
    .av2-btn{margin:4px;padding:8px 12px}
    [hidden]{display:none!important}
  ` });
  await page.addScriptTag({ content: syncBundle.outputFiles[0].text });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.evaluate(({ empId: id, initialDate: date }) => {
    window.__db = {
      attendance: new Map([
        ['2026-11-04', [{ id: 'a1' }]],
      ]),
      travel: new Map([
        ['2026-11-04', {
          travel_date: '2026-11-04',
          review_status: 'pending_review',
          no_travel: false,
          total_km: 40,
          total_minutes: 60,
          public_transport_cost: 0,
          legs: [
            { kind: 'outbound', from: 'בית', to: 'ס1', minutes: 30, kilometers: 20, mode: 'car', transportCost: 0 },
            { kind: 'return', from: 'ס1', to: 'בית', minutes: 30, kilometers: 20, mode: 'car', transportCost: 0 },
          ],
        }],
      ]),
    };
    window.__store = {
      get days() {
        const assigned = [
          { date: '2026-11-04', activities: 'פעילות', review_status: 'pending_review' },
          { date: '2026-11-09', activities: 'פעילות', review_status: 'missing' },
          { date: '2026-11-10', activities: 'פעילות א · פעילות ב', review_status: 'missing' },
        ];
        return assigned.map((day) => {
          const ready = (window.__db.attendance.get(day.date) || []).length > 0;
          const saved = window.__db.travel.get(day.date);
          return {
            ...day,
            ready,
            review_status: saved?.review_status || (ready ? 'missing' : day.review_status),
          };
        });
      },
      get reports() { return [...window.__db.travel.values()]; },
      preview(d) {
        return [
          { kind: 'outbound', from: 'בית', to: 'בית ספר ' + d, minutes: null, kilometers: null, sameLocation: false },
          { kind: 'return', from: 'בית ספר ' + d, to: 'בית', minutes: null, kilometers: null, sameLocation: false },
        ];
      },
      report(d) { return window.__db.travel.get(d) || null; },
      save(date, legs, noTravel) {
        const row = {
          travel_date: date,
          review_status: 'pending_review',
          no_travel: !!noTravel,
          total_km: noTravel ? 0 : legs.reduce((sum, leg) => sum + Number(leg.kilometers || 0), 0),
          total_minutes: noTravel ? 0 : legs.reduce((sum, leg) => sum + Number(leg.minutes || 0), 0),
          public_transport_cost: 0,
          legs: structuredClone(legs),
        };
        window.__db.travel.set(date, row);
        window.__writes = (window.__writes || 0) + 1;
        return row;
      },
      saveAttendance(date) {
        const rows = window.__db.attendance.get(date) || [];
        rows.push({ id: 'att-' + date + '-' + rows.length });
        window.__db.attendance.set(date, rows);
      },
      deleteAttendance(date) {
        window.__db.attendance.delete(date);
        window.__db.travel.delete(date);
      },
    };

    window.travel = window.TravelComponent.createDailyTravelTab({ empId: id, initialDate: date });
    document.body.replaceChildren();
    const chrome = document.createElement('div');
    chrome.innerHTML = '<h1>דיווח בדיקה מבודד</h1><nav><button id="tab-attendance">נוכחות</button><button id="tab-travel">נסיעות וביטולים</button></nav><div id="attendance-panel"><p id="attendance-status">טופס נוכחות</p><button id="save-attendance">שמור נוכחות ליום שנבחר</button></div>';
    document.body.append(chrome, window.travel.panel);
    window.travel.panel.hidden = true;
    document.getElementById('tab-attendance').onclick = () => {
      window.travel.panel.hidden = true;
      document.getElementById('attendance-panel').hidden = false;
    };
    document.getElementById('tab-travel').onclick = () => {
      document.getElementById('attendance-panel').hidden = true;
      window.travel.panel.hidden = false;
      void window.travel.load();
    };
    document.getElementById('save-attendance').onclick = () => {
      const date = window.travel.dateInput.value || date;
      window.__store.saveAttendance(date);
      window.travel.invalidateAttendanceContext();
      document.getElementById('attendance-status').textContent = 'דיווח הנוכחות נשמר בהצלחה · ' + date;
    };
  }, { empId, initialDate });
}

async function withBrowser(viewports, fn) {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.ATTENDANCE_TEST_CHROMIUM_PATH || process.env.ATTENDANCE_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--no-sandbox'],
  });
  try {
    for (const viewport of viewports) {
      const context = await browser.newContext({
        viewport: viewport.size,
        isMobile: !!viewport.mobile,
        hasTouch: !!viewport.mobile,
        locale: 'he-IL',
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await openHarness(page);
      await fn(page, viewport);
      await context.close();
    }
  } finally {
    await browser.close();
  }
}

const viewports = [
  { name: 'desktop', size: { width: 1366, height: 900 }, mobile: false },
  { name: 'mobile', size: { width: 390, height: 844 }, mobile: true },
];

test('E2E Chromium: Mohammed flow travel→attendance→travel unlocks ready and persists travel save', async () => {
  const evidence = [];
  await withBrowser(viewports, async (page, viewport) => {
    await page.evaluate(() => window.travel.load());
    await page.waitForFunction(() => document.querySelector('#av2-travel-day-selector-trigger')?.textContent.includes('נשמר'));
    evidence.push(await shot(page, `${viewport.name}-01-travel-existing`));

    await page.locator('#tab-travel').click();
    await page.evaluate(() => {
      window.travel.setDate('2026-11-09');
      return window.travel.load();
    });
    await page.waitForFunction(() => (document.querySelector('.av2-daily-travel__status')?.textContent || '').includes('יש להשלים תחילה דיווח נוכחות'));
    assert.equal(await page.locator('.av2-daily-travel button:has-text("שמור")').isHidden(), true);
    evidence.push(await shot(page, `${viewport.name}-02-blocked-before-attendance`));

    await page.locator('#tab-attendance').click();
    await page.evaluate(() => { window.travel.setDate('2026-11-09'); });
    await page.locator('#save-attendance').click();
    await page.waitForFunction(() => (document.querySelector('#attendance-status')?.textContent || '').includes('נשמר בהצלחה'));
    evidence.push(await shot(page, `${viewport.name}-03-attendance-saved`));

    await page.locator('#tab-travel').click();
    await page.waitForFunction(() => {
      const status = document.querySelector('.av2-daily-travel__status')?.textContent || '';
      const save = [...document.querySelectorAll('button')].find((b) => b.closest('.av2-daily-travel')&&b.textContent.trim()==='שמור');
      return !status.includes('יש להשלים תחילה דיווח נוכחות') && save && save.hidden === false;
    });
    evidence.push(await shot(page, `${viewport.name}-04-ready-after-attendance`));

    await page.locator('.av2-daily-travel__mode select').first().selectOption('car');
    for (const index of [0, 1]) {
      await page.locator(`[data-duration-hours="${index}"]`).selectOption('0');
      await page.locator(`[data-duration-minutes="${index}"]`).selectOption('30');
      await page.locator(`[data-daily-travel-leg="${index}"][data-field="kilometers"]`).fill('12');
    }
    await page.locator('.av2-daily-travel button:has-text("שמור")').click();
    await page.waitForFunction(() => window.__db.travel.has('2026-11-09'));
    const saved = await page.evaluate(() => window.__store.report('2026-11-09'));
    assert.equal(saved.travel_date, '2026-11-09');
    assert.equal(Number(saved.total_km), 24);
    evidence.push(await shot(page, `${viewport.name}-05-travel-saved`));

    await page.locator('.av2-daily-travel__saved-edit').click();
    await page.locator('[data-daily-travel-leg="0"][data-field="kilometers"]').fill('15');
    await page.locator('.av2-daily-travel button:has-text("שמור")').click();
    await page.waitForFunction(() => Number(window.__store.report('2026-11-09').total_km) === 27);
    evidence.push(await shot(page, `${viewport.name}-06-travel-edited`));

    // Soft-reload simulation (recreate tab from store) — persistence check.
    await page.evaluate(() => {
      const date = '2026-11-09';
      document.body.querySelector('.av2-daily-travel')?.remove();
      window.travel = window.TravelComponent.createDailyTravelTab({ empId: 1538, initialDate: date });
      document.body.append(window.travel.panel);
      return window.travel.load();
    });
    await page.waitForFunction(() => document.querySelector('.av2-daily-travel__saved'));
    const reread = await page.evaluate(() => window.__store.report('2026-11-09'));
    assert.equal(Number(reread.total_km), 27);
    evidence.push(await shot(page, `${viewport.name}-07-reload-persistence`));
  });
  await writeFile(`${ARTIFACTS}/e2e-travel-ready-evidence.json`, JSON.stringify({ evidence, at: new Date().toISOString() }, null, 2));
});

test('E2E Chromium: multi-activity day, delete attendance, draft preservation and PWA marker', async () => {
  await withBrowser([viewports[0]], async (page) => {
    await page.evaluate(() => window.travel.load());
    await page.evaluate(() => {
      window.travel.setDate('2026-11-10');
      return window.travel.load();
    });
    await page.waitForFunction(() => (document.querySelector('.av2-daily-travel__status')?.textContent || '').includes('יש להשלים'));
    await page.locator('#tab-attendance').click();
    await page.evaluate(() => { window.travel.setDate('2026-11-10'); });
    await page.locator('#save-attendance').click();
    await page.locator('#tab-travel').click();
    await page.waitForFunction(() => {
      const save = [...document.querySelectorAll('button')].find((b) => b.closest('.av2-daily-travel')&&b.textContent.trim()==='שמור');
      return save && save.hidden === false;
    });
    await shot(page, 'desktop-08-multi-activity-ready');

    // Draft preservation while attendance changes elsewhere.
    await page.locator('.av2-daily-travel__mode select').first().selectOption('car');
    await page.locator('[data-daily-travel-leg="0"][data-field="kilometers"]').fill('55');
    await page.evaluate(() => {
      window.__store.saveAttendance('2026-11-09');
      return window.travel.invalidateAttendanceContext();
    });
    assert.equal(await page.locator('[data-daily-travel-leg="0"][data-field="kilometers"]').inputValue(), '55');
    await shot(page, 'desktop-09-draft-preserved');

    // Move away from the draft before opening the changed day again.
    await page.evaluate(() => {
      window.travel.setDate('2026-11-09');
      window.__store.deleteAttendance('2026-11-10');
      window.travel.panel.hidden = true;
      const result = window.travel.invalidateAttendanceContext();
      window.travel.panel.hidden = false;
      return result;
    });
    await page.evaluate(() => {
      window.travel.setDate('2026-11-10');
      return window.travel.load({force:true});
    });
    // A refresh gives priority to a ready day. Select the now blocked day
    // explicitly from the refreshed options, as the instructor would.
    await page.evaluate(() => {
      window.travel.setDate('2026-11-10');
      return window.travel.load();
    });
    await page.waitForFunction(() => (document.querySelector('.av2-daily-travel__status')?.textContent || '').includes('יש להשלים'));
    await shot(page, 'desktop-10-after-delete-blocked');

    // PWA version marker from source files (deploy gate companion).
    const versions = await page.evaluate(async () => {
      // Marker only — real SW registration is verified post-deploy against Pages.
      return { helper: typeof window.TravelSync?.shouldRefreshTravelDays };
    });
    assert.equal(versions.helper, 'function');
  });
});

test('E2E Chromium: activity manager cancels a review, corrects without kilometers, deletes and reloads the detail', async () => {
  const managerBundle = await build({
    entryPoints: [fileURLToPath(new URL('../frontend/src/screens/attendance-control.js', import.meta.url))],
    bundle: true, write: false, format: 'iife', platform: 'browser', globalName: 'ManagerAttendance'
  });
  await withBrowser(viewports, async page => {
    await page.setContent('<main id="host"></main>');
    await page.addScriptTag({ content: managerBundle.outputFiles[0].text });
    await page.evaluate(() => {
      const host = document.querySelector('#host');
      host.innerHTML = window.ManagerAttendance.attendanceControlHtml();
      host.querySelector('[data-attendance-control]').hidden = false;
      const employeeId = '1507';
      const recordId = '11111111-2222-4333-8444-555555555555';
      const roster = [{employeeId,employeeName:'מדריך לבדיקה',team:'בדיקה',role:'instructor'}];
      const row = { ID:recordId,recordId,employeeId,employeeName:'מדריך לבדיקה',team:'בדיקה',
        attendanceDate:'2026-11-15',startTime:'10:00',endTime:'11:00',workHours:1,
        activityType:'תפעול',programName:'צוות',notes:'',attachments:[],
        attachmentsNames:'', status:'', approvedBy:'', approvedDate:'' };
      const fixture = window.reviewFixture = { approved: true, deleted: false, calls: [] };
      const api = {
        attendanceControlTeams: async () => roster,
        attendanceControlRecords: async () => fixture.deleted ? [] : [row],
        attendanceControlDashboardSources: async () => ({activities:[],contacts:[],travelCache:[],expenses:[]}),
        attendanceControlExpenseReports: async () => [],
        attendanceControlOrphanDailyTravelReports: async () => [],
        attendanceControlDailyTravelReports: async () => [],
        attendanceControlMonthWorkflowStatuses: async () => [
          {employee_id:employeeId,workflow_status:'submitted',attendance_submission_status:'submitted'}
        ],
        attendanceControlRecordReviews: async () => fixture.approved ? [{record_id:recordId}] : [],
        listPayrollControlApprovals: async () => [],
        attendanceControlApproveRecord: async (id, approved) => {
          fixture.calls.push(['review', id, approved]);
          fixture.approved = approved;
        },
        attendanceControlArchive: async () => fixture.deleted
          ? [{deletion_id:'archive-1',employee_id:employeeId,report_date:row.attendanceDate,
            activity_type:row.activityType,start_time:row.startTime,end_time:row.endTime}]
          : [],
        attendanceControlUpdateRecord: async (id, fields) => {
          fixture.calls.push(['edit', id, fields.startTime]);
          row.startTime = fields.startTime;
          return { success:true };
        },
        attendanceControlDeleteRecord: async id => {
          if (fixture.approved) throw Error('record approved');
          fixture.calls.push(['delete', id]); fixture.deleted = true;
          return {deleted:true};
        }
      };
      window.ManagerAttendance.bindAttendanceControl(host, {api,standalone:true,
        state:{user:{role:'activities_manager',full_name:'בדיקה'}},
        initialTarget:{monthKey:'2026-11',employeeId,recordId}});
    });
    await page.locator('[data-attendance-unapprove-record]').waitFor();
    assert.equal(await page.locator('[data-attendance-delete-record]').count(), 0);
    await page.locator('[data-attendance-unapprove-record]').click();
    await page.locator('[data-attendance-delete-record]').waitFor();
    await page.locator('[data-attendance-edit-record]').click();
    await page.locator('[data-field-key="startTime"]').fill('10:15');
    await page.locator('[data-attendance-save-record]').click();
    await page.getByText('השינויים נשמרו ברשומת הנוכחות. הרשומה ממתינה לאישור מחדש.', {exact:true}).waitFor();
    assert.equal(await page.evaluate(() => window.reviewFixture.calls[1][2]), '10:15');
    page.once('dialog', dialog => dialog.accept());
    await page.locator('[data-attendance-delete-record]').click();
    await page.getByText('אין דיווחים להצגה בחודש זה.').waitFor();
    assert.deepEqual(await page.evaluate(() => window.reviewFixture.calls.map(call => call[0])), ['review','edit','delete']);
    await page.getByText('ארכיון רשומות שנמחקו', {exact:true}).click();
    await page.locator('[data-attendance-archive]').getByText(/15\.11\.2026.*1507/).waitFor();
    assert.equal(await page.locator('[data-archive-restore]').count(), 0);
  });
});
