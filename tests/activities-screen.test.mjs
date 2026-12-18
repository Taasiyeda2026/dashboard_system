import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

if (!globalThis.sessionStorage) {
  const sessionStore = new Map();
  globalThis.sessionStorage = {
    getItem: (key) => sessionStore.has(key) ? sessionStore.get(key) : null,
    setItem: (key, value) => sessionStore.set(key, String(value)),
    removeItem: (key) => sessionStore.delete(key),
    clear: () => sessionStore.clear()
  };
}

if (!globalThis.localStorage) {
  const localStore = new Map();
  globalThis.localStorage = {
    getItem: (key) => localStore.has(key) ? localStore.get(key) : null,
    setItem: (key, value) => localStore.set(key, String(value)),
    removeItem: (key) => localStore.delete(key),
    clear: () => localStore.clear()
  };
}

const { activitiesScreen, activitiesTypeCounts, getActivitiesAccessDebug } = await import('../frontend/src/screens/activities.js');

function baseState() {
  return {
    activitiesMonthYm: '2026-04',
    activityPeriodTab: 'school_2026',
    user: { display_role: 'מנהל מערכת', role: 'admin', can_add_activity: true },
    clientSettings: { hide_emp_id_on_screens: true, dropdown_options: {} },
    activityListFilters: {},
    screenDataCache: {}
  };
}

async function waitForElement(document, selector, { timeoutMs = 15000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const element = document.querySelector(selector);
    if (element) return element;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.fail(`Timed out waiting for ${selector}`);
}

test('2027 all activities shows dynamic type totals to the left of the unchanged headline', () => {
  const state = baseState();
  state.activityPeriodTab = 'school_2027';
  state.activitiesInnerTab = 'year_all';
  const row = (RowID, activity_type) => ({
    RowID, activity_type, activity_season: 'school_2027', status: 'פתוח',
    activity_name: RowID, authority: 'רשות א', school: 'בית ספר א'
  });
  const data = { rows: [
    row('C1', 'course'), row('C2', 'תוכנית'),
    row('T1', 'tour'), row('W1', 'workshop')
  ] };
  const html = activitiesScreen.render(data, { state });
  const doc = new JSDOM(html).window.document;
  const container = doc.querySelector('.ds-activities-heading-line');
  const headline = container?.querySelector('.ds-activities-title-row');
  const breakdown = container?.querySelector('[data-activities-type-summary]');
  assert.ok(headline);
  assert.ok(breakdown);
  assert.equal(headline.textContent.trim(), 'ניהול פעילויות - 2027 · 4 פעילויות');
  assert.equal(breakdown.textContent.trim(), '(2 קורסים | 1 סיורים | 1 סדנאות)');
  assert.equal(breakdown.parentElement, headline.parentElement);
  assert.equal(headline.contains(breakdown), false);
  assert.ok([...container.children].indexOf(headline) < [...container.children].indexOf(breakdown));

  data.rows = [...data.rows, row('T2', 'סיור')];
  const updated = new JSDOM(activitiesScreen.render(data, { state })).window.document;
  assert.equal(updated.querySelector('.ds-activities-page-title').textContent.trim(), 'ניהול פעילויות - 2027 · 5 פעילויות');
  assert.equal(updated.querySelector('[data-activities-type-summary]').textContent.trim(), '(2 קורסים | 2 סיורים | 1 סדנאות)');
});

test('2027 type totals handle all categories without changing other year tabs', () => {
  assert.deepEqual(activitiesTypeCounts([
    { activity_type:'program' },{ activity_type:'course' },
    { activity_type:'tour' },{ activity_type:'workshop' },
    { activity_type:'escape_room' }
  ]), { course:2, tour:1, workshop:1, other:1 });

  const state = baseState();
  state.activityPeriodTab = 'regular';
  state.activitiesInnerTab = 'year_all';
  const html = activitiesScreen.render({ rows:[{
    RowID:'ONE', activity_type:'course', activity_season:'regular',
    activity_name:'תוכנית', status:'פתוח'
  }] },{ state });
  assert.doesNotMatch(html, /data-activities-type-summary/);
});

test('activities render: emp_id without name does not show "ללא מדריך"', () => {
  const data = {
    rows: [{
      RowID: 'SHORT-1',
      activity_name: 'תכנית בדיקה',
      activity_type: 'workshop',
      authority: 'רשות א',
      school: 'בית ספר א',
      start_date: '2026-04-01',
      end_date: '2026-04-02',
      emp_id: 'EMP-77',
      instructor_name: '',
      emp_id_2: '',
      instructor_name_2: ''
    }]
  };
  const html = activitiesScreen.render(data, { state: baseState() });
  assert.match(html, /ds-activities-instructor-name/);
  assert.doesNotMatch(html, /ds-chip--instructor-empty/);
});

test('activities render: truly missing instructor shows "ללא מדריך"', () => {
  const data = {
    rows: [{
      RowID: 'SHORT-2',
      activity_name: 'תכנית בדיקה 2',
      activity_type: 'workshop',
      authority: 'רשות ב',
      school: 'בית ספר ב',
      start_date: '2026-04-01',
      end_date: '2026-04-02',
      emp_id: '',
      instructor_name: '',
      emp_id_2: '',
      instructor_name_2: ''
    }]
  };
  const html = activitiesScreen.render(data, { state: baseState() });
  assert.match(html, /ללא מדריך/);
});

test('activities initial load does not load coordination data', async () => {
  const state = baseState();
  state.activityPeriodTab = 'school_2027';
  state.activitiesInnerTab = 'coordination_approvals';
  let activitiesCalls = 0;
  let fundingCalls = 0;
  const result = await activitiesScreen.load({
    state,
    api: {
      activities: async () => { activitiesCalls += 1; return { rows: [] }; },
      fundingSources: async () => { fundingCalls += 1; return { rows: [] }; }
    }
  });

  assert.deepEqual(result, { rows: [] });
  assert.equal(activitiesCalls, 1);
  assert.equal(fundingCalls, 1);
  assert.equal(state.activityCoordination, undefined);
  assert.equal(state.activityCoordinationPromise, undefined);
  assert.equal(state.activitiesInnerTab, 'year_all');
});

test('coordination tab shows local loading, avoids duplicate inflight requests, and refreshes on reentry', async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousAbortController = globalThis.AbortController;
  const dom = new JSDOM('<main id="root"></main>', { url: 'https://example.test/dashboard?route=activities' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.AbortController = dom.window.AbortController;
  try {
    const state = baseState();
    state.activityPeriodTab = 'school_2027';
    state.activitiesInnerTab = 'year_all';
    const data = { rows: [{ RowID: 'A-2027', activity_season: 'school_2027', activity_name: 'בדיקה', status: 'פעיל' }] };
    const root = dom.window.document.querySelector('#root');
    let resolveLoad;
    let loadCalls = 0;
    const coordination = { items: [], byActivityId: new Map(), access: 'allowed' };
    const loadActivityCoordination = () => {
      loadCalls += 1;
      return new Promise((resolve) => { resolveLoad = resolve; });
    };
    const rerender = () => {
      root.innerHTML = activitiesScreen.render(data, { state });
      activitiesScreen.bind({
        root, data, state, rerender, rerenderActivitiesView: rerender,
        api: {}, ui: { bindInteractiveCards() {} }, loadActivityCoordination
      });
    };

    rerender();
    root.querySelector('[data-activity-period-tab="coordination_approvals"]').click();
    await Promise.resolve();
    assert.equal(loadCalls, 1);
    assert.ok(root.querySelector('[data-activity-coordination-loading]'));

    root.querySelector('[data-activity-period-tab="coordination_approvals"]').click();
    await Promise.resolve();
    assert.equal(loadCalls, 1);

    resolveLoad(coordination);
    await state.activityCoordinationPromise;
    await Promise.resolve();
    assert.equal(state.activityCoordination, coordination);
    assert.equal(state.activityCoordinationLoaded, true);

    root.querySelector('[data-activity-period-tab="year_all"]').click();
    root.querySelector('[data-activity-period-tab="coordination_approvals"]').click();
    await Promise.resolve();
    assert.equal(loadCalls, 2);
    resolveLoad(coordination);
    await state.activityCoordinationPromise;
    root.querySelector('[data-activity-period-tab="year_all"]').click();
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousAbortController === undefined) delete globalThis.AbortController;
    else globalThis.AbortController = previousAbortController;
  }
});

test('coordination failure stays inside its tab and unauthorized users cannot trigger loading', async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousAbortController = globalThis.AbortController;
  const dom = new JSDOM('<main id="root"></main>', { url: 'https://example.test/dashboard?route=activities' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.AbortController = dom.window.AbortController;
  try {
    const allowedState = baseState();
    allowedState.activityPeriodTab = 'school_2027';
    allowedState.activitiesInnerTab = 'year_all';
    const data = { rows: [] };
    const root = dom.window.document.querySelector('#root');
    const rerender = () => {
      root.innerHTML = activitiesScreen.render(data, { state: allowedState });
      activitiesScreen.bind({
        root, data, state: allowedState, rerender, rerenderActivitiesView: rerender,
        api: {}, ui: { bindInteractiveCards() {} },
        loadActivityCoordination: async () => { throw new Error('coordination failed'); }
      });
    };
    rerender();
    root.querySelector('[data-activity-period-tab="coordination_approvals"]').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.match(root.textContent, /coordination failed/);
    assert.equal(allowedState.activityCoordinationLoaded, undefined);

    root.querySelector('[data-activity-period-tab="year_all"]').click();
    assert.doesNotMatch(root.textContent, /coordination failed/);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousAbortController === undefined) delete globalThis.AbortController;
    else globalThis.AbortController = previousAbortController;
  }

  const deniedState = baseState();
  deniedState.role = 'coordinator';
  deniedState.user = { role: 'coordinator', permissions: { view_activities: 'yes', send_activity_coordination_approvals: 'no' } };
  deniedState.activityPeriodTab = 'school_2027';
  deniedState.activitiesInnerTab = 'year_all';
  const deniedHtml = activitiesScreen.render({ rows: [] }, { state: deniedState });
  assert.doesNotMatch(deniedHtml, /data-activity-period-tab="coordination_approvals"/);
});

test('activities table keeps expected columns structure', () => {
  const data = {
    rows: [{
      RowID: 'SHORT-3',
      activity_name: 'תכנית בדיקה 3',
      activity_type: 'workshop',
      authority: 'רשות ג',
      school: 'בית ספר ג',
      start_date: '2026-04-10',
      end_date: '2026-04-12',
      date_1: '2026-04-10',
      Date2: '2026-04-17',
      emp_id: '',
      instructor_name: '',
      emp_id_2: '',
      instructor_name_2: ''
    }]
  };
  const html = activitiesScreen.render(data, { state: baseState() });
  assert.match(html, /<th>תוכנית \/ סוג<\/th><th>רשות<\/th><th>בית ספר<\/th><th[^>]*>מדריך<\/th><th>תאריך התחלה<\/th><th>תאריך סיום<\/th><th>המפגש הבא<\/th><th>הערות<\/th>/);
  assert.match(html, /10\/04\/2026, 17\/04\/2026/);
});


test('activities render: admin sees compact Excel export but no admin summary button', () => {
  const html = activitiesScreen.render({ rows: [] }, { state: baseState() });
  assert.match(html, /data-activities-export-all/);
  assert.match(html, />ייצוא לאקסל<\/button>/);
  assert.doesNotMatch(html, /data-activities-admin-summary/);
  assert.doesNotMatch(html, />סיכום אדמין<\/button>/);
  assert.doesNotMatch(html, /ייצוא כל הפעילויות לאקסל<\/button>/);
});

test('activities access: admin idann can view without edit or add permissions', () => {
  const state = baseState();
  state.user = {
    username: 'idann',
    display_role: 'admin',
    role: 'admin',
    permissions: { view_activities: 'yes' },
    can_review_requests: true,
    can_edit_direct: false,
    can_add_activity: false
  };
  const debug = getActivitiesAccessDebug(state);
  assert.equal(debug.hasActivitiesAccess, true);
  assert.equal(debug.reasonDenied, '');
  const html = activitiesScreen.render({ rows: [] }, { state });
  assert.doesNotMatch(html, /אין הרשאה/);
});


test('activities access: role labels do not override the explicit view permission', () => {
  const users = [
    ['idann', 'admin', 'מנהל מערכת'],
    ['edenc', 'operation_manager', 'מנהלת תפעול'],
    ['giln', 'activities_manager', 'מנהל פעילויות'],
    ['yaela', 'domain_manager', 'מנהלת תחום'],
    ['hilar', 'instructor_manager', 'מנהלת מדריכים'],
    ['esraaa', 'business_development_manager', 'מנהלת פיתוח עסקי']
  ];

  for (const [username, role, displayRole] of users) {
    const state = baseState();
    state.user = {
      username,
      role,
      display_role: displayRole,
      permissions: { view_activities: 'no' },
      can_edit_direct: false,
      can_add_activity: false
    };
    const debug = getActivitiesAccessDebug(state);
    assert.equal(debug.role, role);
    assert.equal(debug.displayRole, displayRole);
    assert.equal(debug.hasActivitiesAccess, role === 'admin', `${username} with role=${role} access mismatch`);
    const html = activitiesScreen.render({ rows: [] }, { state });
    if (role === 'admin') assert.doesNotMatch(html, /אין הרשאה/);
    else assert.match(html, /אין הרשאה/);
  }
});


test.skip('activities render: admin idann sees summer activity layout button without add/edit flags', () => {
  const state = baseState();
  state.activityPeriodTab = 'regular';
  state.activitiesInnerTab = 'summer_2026';
  state.user = {
    username: 'idann',
    display_role: 'מנהל מערכת',
    role: 'admin',
    can_edit_direct: false,
    can_add_activity: false,
    can_request_edit: false,
    can_request_create_activity: false
  };
  const html = activitiesScreen.render({ rows: [] }, { state });
  assert.match(html, /data-activity-layout-list/);
  assert.match(html, />פריסת פעילות<\/button>/);
});

test('activities render: giln can request adding an activity when direct add is disabled', () => {
  const state = baseState();
  // 2026 is read-only, so add affordances are asserted in the editable 2027 period.
  state.activityPeriodTab = 'school_2027';
  state.user = {
    username: 'giln',
    display_role: 'מנהל פעילויות',
    role: 'activities_manager',
    permissions: { view_activities: 'yes' },
    can_add_activity: false,
    can_edit_direct: false,
    can_request_create_activity: true,
    can_request_edit: true
  };
  const html = activitiesScreen.render({ rows: [] }, { state });
  assert.match(html, /data-activities-add-btn/);
  assert.match(html, /בקשה להוספת פעילות/);
});

test('activities access: view permission allows access but a route alone does not', () => {
  const permittedByPermission = baseState();
  permittedByPermission.user = {
    display_role: 'authorized_user',
    role: 'authorized_user',
    permissions: { view_activities: 'yes' },
    can_edit_direct: false,
    can_add_activity: false
  };
  assert.equal(getActivitiesAccessDebug(permittedByPermission).hasActivitiesAccess, true);

  const permittedByRoute = baseState();
  permittedByRoute.user = {
    display_role: 'authorized_user',
    role: 'authorized_user',
    routes: ['activities'],
    can_edit_direct: false,
    can_add_activity: false
  };
  assert.equal(getActivitiesAccessDebug(permittedByRoute).hasActivitiesAccess, false);
});

test('activities render: non-admin does not see admin toolbar buttons', () => {
  const state = baseState();
  state.user = { display_role: 'authorized_user', role: 'authorized_user', can_add_activity: false };
  const html = activitiesScreen.render({ rows: [] }, { state });
  assert.doesNotMatch(html, /data-activities-export-all/);
  assert.doesNotMatch(html, /data-activities-admin-summary/);
  assert.doesNotMatch(html, /ייצוא לאקסל/);
  assert.doesNotMatch(html, /סיכום אדמין/);
});

test('activities render: operation_manager sees add activity button', () => {
  const state = baseState();
  state.activityPeriodTab = 'school_2027';
  state.user = {
    display_role: 'operation_manager',
    role: 'operation_manager',
    permissions: { view_activities: 'yes' },
    can_add_activity: true
  };
  const html = activitiesScreen.render({ rows: [] }, { state });
  assert.match(html, /data-activities-add-btn/);
});

test('activities render: authorized_user without can_add_activity does not see add activity button', () => {
  const state = baseState();
  state.user = { display_role: 'authorized_user', role: 'authorized_user', can_add_activity: false };
  const html = activitiesScreen.render({ rows: [] }, { state });
  assert.doesNotMatch(html, /data-activities-add-btn/);
});

test('activities quick filters include one-day summer rows by family and district', () => {
  const state = baseState();
  state.activityQuickFamily = 'short';
  state.activityQuickManager = 'מחוז צפון';
  const data = {
    rows: [
      {
        RowID: 'SUMMER-NORTH',
        activity_name: 'קייטנת קיץ',
        activity_type: 'workshop',
        activity_family: 'one_day',
        district: 'מחוז צפון',
        activity_manager: 'מנהל א',
        authority: 'רשות א',
        school: 'בית ספר א',
        start_date: '2026-04-05',
        end_date: '2026-04-05'
      },
      {
        RowID: 'SUMMER-SOUTH',
        activity_name: 'קייטנת קיץ דרום',
        activity_type: 'workshop',
        activity_family: 'one_day',
        district: 'מחוז דרום',
        activity_manager: 'מנהל ב',
        authority: 'רשות ב',
        school: 'בית ספר ב',
        start_date: '2026-04-06',
        end_date: '2026-04-06'
      },
      {
        RowID: 'PROGRAM-NORTH',
        activity_name: 'תוכנית שנתית',
        activity_type: 'course',
        activity_family: 'program',
        district: 'מחוז צפון',
        activity_manager: 'מנהל א',
        authority: 'רשות ג',
        school: 'בית ספר ג',
        start_date: '2026-04-07',
        end_date: '2026-04-30'
      }
    ]
  };

  const html = activitiesScreen.render(data, { state });

  assert.match(html, /קייטנת קיץ/);
  assert.doesNotMatch(html, /קייטנת קיץ דרום/);
  assert.doesNotMatch(html, /תוכנית שנתית/);
});

test.skip('activities period tabs split active rows by season/start_date and default to summer 2026', () => {
  const state = baseState();
  state.activitiesMonthYm = '';
  delete state.activityPeriodTab;
  const data = {
    rows: [
      { RowID: 'SCHOOL-2026', activity_name: 'פעילות יוני', activity_type: 'workshop', authority: 'רשות א', school: 'בית ספר א', start_date: '2026-06-30' },
      { RowID: 'SUMMER-2026', activity_name: 'פעילות יולי', activity_type: 'workshop', authority: 'רשות ב', school: 'בית ספר ב', start_date: '2026-07-01', activity_season: 'summer_2026' },
      { RowID: 'SCHOOL-2027', activity_name: 'פעילות ספטמבר', activity_type: 'course', authority: 'רשות ג', school: 'בית ספר ג', start_date: '2026-09-01' },
      { RowID: 'ARCHIVE-CLOSED', activity_name: 'פעילות סגורה', activity_type: 'course', authority: 'רשות ד', school: 'בית ספר ד', start_date: '2026-07-10', status: 'סגור' }
    ]
  };

  const html = activitiesScreen.render(data, { state });

  assert.match(html, /data-activity-period-tab="school_2026"[\s\S]*תשפ״ו \/ 2026[\s\S]*<strong>1<\/strong>/);
  assert.match(html, /aria-selected="true" data-activity-period-tab="summer_2026"/);
  assert.match(html, /data-activity-period-tab="school_2027"[\s\S]*<strong>1<\/strong>/);
  assert.match(html, /data-activity-period-tab="archive"[\s\S]*<strong>1<\/strong>/);
  assert.match(html, /פעילות יולי/);
  assert.doesNotMatch(html, /פעילות יוני/);
  assert.doesNotMatch(html, /פעילות ספטמבר/);
  assert.doesNotMatch(html, /פעילות סגורה/);
  assert.match(html, /data-activity-period-tab="all_activities"[\s\S]*כל הפעילויות/);
});

test.skip('activities period tab badges are computed before month filtering', () => {
  const state = baseState();
  state.activitiesMonthYm = '2026-06';
  state.activityPeriodTab = 'school_2026';
  const data = {
    rows: [
      { RowID: 'REG-JUNE', activity_name: 'פעילות יוני', activity_type: 'workshop', authority: 'רשות א', school: 'בית ספר א', start_date: '2026-06-10', status: 'פעיל' },
      { RowID: 'REG-MAY', activity_name: 'פעילות מאי', activity_type: 'workshop', authority: 'רשות ב', school: 'בית ספר ב', start_date: '2026-05-10', status: 'פעיל' },
      { RowID: 'summer_july', activity_name: 'קיץ יולי', activity_type: 'workshop', authority: 'רשות ג', school: 'בית ספר ג', start_date: '2026-07-10', status: 'פעיל', activity_season: 'summer_2026' },
      { RowID: 'summer_undated', activity_name: 'קיץ ללא תאריך', activity_type: 'workshop', authority: 'רשות ד', school: 'בית ספר ד', start_date: '', status: 'פעיל', activity_season: 'summer_2026' },
      { RowID: 'summer_closed', activity_name: 'קיץ סגור', activity_type: 'workshop', authority: 'רשות ה', school: 'בית ספר ה', start_date: '2026-07-11', status: 'סגור', activity_season: 'summer_2026' },
      { RowID: 'CLOSED-REG', activity_name: 'ארכיון רגיל', activity_type: 'course', authority: 'רשות ו', school: 'בית ספר ו', start_date: '2026-05-10', status: 'סגור' },
      { RowID: 'DELETED-REG', activity_name: 'נמחק רגיל', activity_type: 'course', authority: 'רשות ז', school: 'בית ספר ז', start_date: '2026-05-10', status: 'נמחק' }
    ]
  };

  const html = activitiesScreen.render(data, { state });

  assert.match(html, /data-activity-period-tab="all_activities"[\s\S]*<strong>6<\/strong>/);
  assert.match(html, /data-activity-period-tab="school_2026"[\s\S]*<strong>2<\/strong>/);
  assert.match(html, /data-activity-period-tab="summer_2026"[\s\S]*<strong>2<\/strong>/);
  assert.match(html, /data-activity-period-tab="archive"[\s\S]*<strong>2<\/strong>/);
  assert.match(html, /ניהול פעילויות · יוני · 1 פעילויות/);
  assert.match(html, /פעילות יוני/);
  assert.doesNotMatch(html, /פעילות מאי/);
});


test.skip('activities summer tab shows all active summer rows without month filtering by default', () => {
  const state = baseState();
  state.activityPeriodTab = 'summer_2026';
  state.activitiesMonthYm = '2026-06';
  const data = {
    rows: [
      { RowID: 'summer_july_1', activity_name: 'פעילות יולי', activity_type: 'workshop', authority: 'רשות א', school: 'בית ספר א', start_date: '2026-07-01', status: 'פעיל', activity_season: 'summer_2026' },
      { RowID: 'summer_undated_1', activity_name: 'פעילות קיץ ללא תאריך', activity_type: 'workshop', authority: 'רשות ב', school: 'בית ספר ב', start_date: '', status: 'פעיל', activity_season: 'summer_2026' },
      { RowID: 'summer_cancelled_1', activity_name: 'פעילות קיץ מבוטלת', activity_type: 'workshop', authority: 'רשות ג', school: 'בית ספר ג', start_date: '2026-07-02', status: 'בוטל', activity_season: 'summer_2026' },
      { RowID: 'REGULAR-JULY', activity_name: 'פעילות רגילה ביולי', activity_type: 'workshop', authority: 'רשות ד', school: 'בית ספר ד', start_date: '2026-07-03', status: 'פעיל', activity_season: 'regular' }
    ]
  };

  const html = activitiesScreen.render(data, { state });

  assert.equal(state.activitiesMonthYm, '2026-07');
  assert.match(html, /data-activity-period-tab="summer_2026"[\s\S]*<strong>2<\/strong>/);
  assert.match(html, /יולי · 1 פעילויות מתוך 2 קיץ 2026/);
  assert.match(html, /פעילות יולי/);
  assert.doesNotMatch(html, /פעילות קיץ ללא תאריך/);
  assert.doesNotMatch(html, /דורש שיבוץ תאריך/);
  assert.doesNotMatch(html, /פעילות קיץ מבוטלת/);
  assert.doesNotMatch(html, /פעילות רגילה ביולי/);
});



test.skip('activities summer month initialization does not override manual summer navigation after first entry', () => {
  const state = baseState();
  state.activityPeriodTab = 'summer_2026';
  state.activitiesMonthYm = '2026-06';
  const data = {
    rows: [
      { RowID: 'summer_july_1', activity_name: 'פעילות יולי', activity_type: 'workshop', authority: 'רשות א', school: 'בית ספר א', start_date: '2026-07-01', status: 'פעיל', activity_season: 'summer_2026' }
    ]
  };

  activitiesScreen.render(data, { state });
  assert.equal(state.activitiesMonthYm, '2026-07');

  state.activitiesMonthYm = '2026-08';
  const html = activitiesScreen.render(data, { state });
  assert.equal(state.activitiesMonthYm, '2026-07');
  assert.match(html, /יולי · 1 פעילויות קיץ 2026/);
  assert.match(html, /פעילות יולי/);
});

test.skip('activities selected month drives title, count and table rows', () => {
  const state = baseState();
  state.activitiesMonthYm = '2026-05';
  const data = {
    rows: [
      { RowID: 'MAY-1', activity_name: 'פעילות מאי', activity_type: 'workshop', authority: 'רשות א', school: 'בית ספר א', start_date: '2026-05-10', end_date: '2026-05-10' },
      { RowID: 'JUNE-1', activity_name: 'פעילות יוני', activity_type: 'workshop', authority: 'רשות ב', school: 'בית ספר ב', start_date: '2026-06-12', end_date: '2026-06-12' },
      { RowID: 'SPAN-MAY-JUNE', activity_name: 'פעילות חוצה חודשים', activity_type: 'course', authority: 'רשות ג', school: 'בית ספר ג', start_date: '2026-05-20', end_date: '2026-06-10' },
      { RowID: 'DATES-JUNE', activity_name: 'מפגש יוני', activity_type: 'course', authority: 'רשות ד', school: 'בית ספר ד', start_date: '2026-05-01', end_date: '2026-05-31', date_1: '2026-06-03' }
    ]
  };

  const mayHtml = activitiesScreen.render(data, { state });
  assert.match(mayHtml, /ניהול פעילויות · מאי · 3 פעילויות/);
  assert.match(mayHtml, /פעילות מאי/);
  assert.match(mayHtml, /פעילות חוצה חודשים/);
  assert.doesNotMatch(mayHtml, /פעילות יוני/);
  assert.match(mayHtml, /מפגש יוני/);

  state.activitiesMonthYm = '2026-06';
  const juneHtml = activitiesScreen.render(data, { state });
  assert.match(juneHtml, /ניהול פעילויות · יוני · 3 פעילויות/);
  assert.doesNotMatch(juneHtml, /פעילות מאי/);
  assert.match(juneHtml, /פעילות יוני/);
  assert.match(juneHtml, /פעילות חוצה חודשים/);
  assert.match(juneHtml, /מפגש יוני/);
});


test.skip('activities all activities mode ignores month/period filters and supports status filters', () => {
  const state = baseState();
  state.activityPeriodTab = 'all_activities';
  state.activitiesMonthYm = '2026-06';
  const data = {
    rows: [
      { RowID: 'summer_july_1', row_id: 'summer_july_1', activity_name: 'פעילות קיץ', activity_type: 'workshop', authority: 'רשות א', school: 'בית ספר א', start_date: '2026-07-01', status: 'פתוח', emp_id: 'E1', single_semel_mosad: '111' },
      { RowID: 'SCHOOL-MAY', row_id: 'SCHOOL-MAY', activity_name: 'פעילות מאי', activity_type: 'course', authority: 'רשות ב', school: 'בית ספר ב', start_date: '2026-05-10', status: 'פתוח', emp_id: 'E2', single_semel_mosad: '222' },
      { RowID: 'ARCHIVE-CLOSED', row_id: 'ARCHIVE-CLOSED', activity_name: 'פעילות סגורה', activity_type: 'course', authority: 'רשות ג', school: 'בית ספר ג', start_date: '2026-03-01', status: 'סגור', emp_id: 'E3', single_semel_mosad: '333' },
      { RowID: 'UNDATED-OPEN', row_id: 'UNDATED-OPEN', activity_name: 'פעילות ללא תאריך', activity_type: 'tour', authority: 'רשות ד', school: 'בית ספר ד', start_date: '', status: 'פתוח', emp_id: 'E4', single_semel_mosad: '444' },
      { RowID: 'DELETED-1', row_id: 'DELETED-1', activity_name: 'פעילות נמחקה', activity_type: 'tour', authority: 'רשות ה', school: 'בית ספר ה', start_date: '2026-06-01', status: 'נמחק', emp_id: 'E5', single_semel_mosad: '555' }
    ]
  };

  const html = activitiesScreen.render(data, { state });

  assert.match(html, /data-activity-period-tab="all_activities"/);
  assert.match(html, /חיפוש בכל הפעילויות · 4 פעילויות/);
  assert.doesNotMatch(html, /data-activities-month-prev/);
  assert.match(html, /פעילות קיץ/);
  assert.match(html, /פעילות מאי/);
  assert.match(html, /פעילות סגורה/);
  assert.match(html, /פעילות ללא תאריך/);
  assert.doesNotMatch(html, /פעילות נמחקה/);
  assert.match(html, /data-all-activities-status-filter/);
  assert.match(html, /<select[^>]+data-all-activities-status-filter/);
  assert.doesNotMatch(html, /ds-filter-inline--all-activities/);
  assert.doesNotMatch(html, /<span>סטטוס<\/span>/);
  assert.match(html, /חיפוש לפי מזהה, פעילות, מדריך, רשות, בית ספר, סטטוס, תאריך או סמל מוסד/);

  state.allActivitiesStatusFilter = 'closed';
  const closedHtml = activitiesScreen.render(data, { state });
  assert.match(closedHtml, /חיפוש בכל הפעילויות · 1 פעילויות/);
  assert.match(closedHtml, /פעילות סגורה/);
  assert.doesNotMatch(closedHtml, /פעילות קיץ/);

  state.allActivitiesStatusFilter = 'undated';
  const undatedHtml = activitiesScreen.render(data, { state });
  assert.match(undatedHtml, /חיפוש בכל הפעילויות · 1 פעילויות/);
  assert.match(undatedHtml, /פעילות ללא תאריך/);
  assert.doesNotMatch(undatedHtml, /פעילות נמחקה/);

  // include_deleted הוסר מה-UI — ערך לא-ידוע חוזר ל-'all' ונמחקים אף פעם לא מוצגים
  state.allActivitiesStatusFilter = 'include_deleted';
  const unknownFilterHtml = activitiesScreen.render(data, { state });
  assert.match(unknownFilterHtml, /חיפוש בכל הפעילויות · 4 פעילויות/);
  assert.doesNotMatch(unknownFilterHtml, /פעילות נמחקה/);
});

test.skip('all activities mode definition: includes school/summer/closed/undated/anomalous, excludes deleted', () => {
  const state = baseState();
  state.activityPeriodTab = 'all_activities';
  state.activitiesMonthYm = '2026-06';
  state.allActivitiesStatusFilter = 'all';
  const data = {
    rows: [
      // 1. פעילות רגילה תשפ״ו / 2026
      { RowID: 'SCHOOL-2026-APR', row_id: 'SCHOOL-2026-APR', activity_name: 'פעילות בית ספר אפריל', activity_type: 'workshop', authority: 'רשות א', school: 'בית ספר א', start_date: '2026-04-10', status: 'פעיל' },
      // 2. פעילות קיץ 2026 (summer_ prefix)
      { RowID: 'summer_abc', row_id: 'summer_abc', activity_name: 'פעילות קיץ יולי', activity_type: 'workshop', authority: 'רשות ב', school: 'בית ספר ב', start_date: '2026-07-15', status: 'פעיל' },
      // 3. פעילות סגורה / ארכיון
      { RowID: 'CLOSED-MARCH', row_id: 'CLOSED-MARCH', activity_name: 'פעילות סגורה מרץ', activity_type: 'course', authority: 'רשות ג', school: 'בית ספר ג', start_date: '2026-03-01', status: 'סגור' },
      // 4. פעילות ללא תאריך
      { RowID: 'UNDATED-ONE', row_id: 'UNDATED-ONE', activity_name: 'פעילות ללא תאריך', activity_type: 'tour', authority: 'רשות ד', school: 'בית ספר ד', start_date: '', status: 'פעיל' },
      // 5. פעילות חריגה (סטטוס לא סטנדרטי)
      { RowID: 'ANOMALY-ONE', row_id: 'ANOMALY-ONE', activity_name: 'פעילות חריגה', activity_type: 'course', authority: 'רשות ה', school: 'בית ספר ה', start_date: '2026-02-01', status: 'חריגה' },
      // לא כולל: נמחק
      { RowID: 'DELETED-X', row_id: 'DELETED-X', activity_name: 'פעילות נמחקה', activity_type: 'tour', authority: 'רשות ו', school: 'בית ספר ו', start_date: '2026-05-01', status: 'נמחק' }
    ]
  };

  const html = activitiesScreen.render(data, { state });

  // כותרת: חיפוש בכל הפעילויות, 5 פעילויות (לא כולל נמחק)
  assert.match(html, /חיפוש בכל הפעילויות · 5 פעילויות/);
  // אין ניווט חודשי
  assert.doesNotMatch(html, /data-activities-month-prev/);
  // כל 5 הסוגים מופיעים
  assert.match(html, /פעילות בית ספר אפריל/);
  assert.match(html, /פעילות קיץ יולי/);
  assert.match(html, /פעילות סגורה מרץ/);
  assert.match(html, /פעילות ללא תאריך/);
  assert.match(html, /פעילות חריגה/);
  // נמחק לא מופיע
  assert.doesNotMatch(html, /פעילות נמחקה/);
  // הספירה שווה לאורך הרשימה המוצגת (5 === 5)
  assert.match(html, /חיפוש בכל הפעילויות · 5 פעילויות/);
});

test.skip('all activities mode: activityEndingCurrentMonth does not filter rows (month filter blocked)', () => {
  const state = baseState();
  state.activityPeriodTab = 'all_activities';
  state.activitiesMonthYm = '2026-06';
  state.activityEndingCurrentMonth = true; // פילטר "נגמר החודש" – אמור להיות מוסתר במצב all_activities
  const data = {
    rows: [
      { RowID: 'ENDS-JUNE', activity_name: 'נגמר ביוני', activity_type: 'workshop', authority: 'רשות א', school: 'בית ספר א', start_date: '2026-05-01', end_date: '2026-06-30', status: 'פעיל' },
      { RowID: 'ENDS-MAY', activity_name: 'נגמר במאי', activity_type: 'workshop', authority: 'רשות ב', school: 'בית ספר ב', start_date: '2026-04-01', end_date: '2026-05-31', status: 'פעיל' },
      { RowID: 'NO-END', activity_name: 'ללא תאריך סיום', activity_type: 'course', authority: 'רשות ג', school: 'בית ספר ג', start_date: '2026-03-01', end_date: '', status: 'פעיל' },
      { RowID: 'DELETED-END', activity_name: 'פעילות מסולקת ביוני', activity_type: 'tour', authority: 'רשות ד', school: 'בית ספר ד', start_date: '2026-06-01', end_date: '2026-06-15', status: 'נמחק' }
    ]
  };

  const html = activitiesScreen.render(data, { state });

  // כל 3 הפעילויות הלא-נמחקות מוצגות – הפילטר "נגמר החודש" לא אמור לחול
  assert.match(html, /חיפוש בכל הפעילויות · 3 פעילויות/);
  assert.match(html, /נגמר ביוני/);
  assert.match(html, /נגמר במאי/);
  assert.match(html, /ללא תאריך סיום/);
  assert.doesNotMatch(html, /פעילות מסולקת ביוני/);
});

test.skip('activities month navigation updates the single selected month state and rerenders RTL title/table', async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousAbortController = globalThis.AbortController;
  const dom = new JSDOM('<main id="root"></main>', { url: 'https://example.test/dashboard?route=activities' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.AbortController = dom.window.AbortController;
  try {
    const state = baseState();
    state.activitiesMonthYm = '2026-05';
    const data = {
      rows: [
        { RowID: 'MAY-1', activity_name: 'פעילות מאי', activity_type: 'workshop', authority: 'רשות א', school: 'בית ספר א', start_date: '2026-05-10', end_date: '2026-05-10' },
        { RowID: 'JUNE-1', activity_name: 'פעילות יוני', activity_type: 'workshop', authority: 'רשות ב', school: 'בית ספר ב', start_date: '2026-06-12', end_date: '2026-06-12' }
      ]
    };
    const root = dom.window.document.querySelector('#root');
    const rerender = () => {
      root.innerHTML = activitiesScreen.render(data, { state });
      activitiesScreen.bind({ root, data, state, rerender, api: {}, ui: { bindInteractiveCards() {} } });
    };

    rerender();
    assert.match(root.querySelector('.ds-activities-title-row')?.getAttribute('dir') || '', /rtl/);
    assert.match(root.textContent, /ניהול פעילויות · מאי · 1 פעילויות/);
    assert.match(root.textContent, /פעילות מאי/);
    assert.doesNotMatch(root.textContent, /פעילות יוני/);

    root.querySelector('[data-activities-month-next]').click();
    assert.equal(state.activitiesMonthYm, '2026-06');
    assert.match(root.textContent, /ניהול פעילויות · יוני · 1 פעילויות/);
    assert.doesNotMatch(root.textContent, /פעילות מאי/);
    assert.match(root.textContent, /פעילות יוני/);

    await new Promise((resolve) => setTimeout(resolve, 450));
    root.querySelector('[data-activities-month-prev]').click();
    assert.equal(state.activitiesMonthYm, '2026-05');
    assert.match(root.textContent, /ניהול פעילויות · מאי · 1 פעילויות/);
    assert.match(root.textContent, /פעילות מאי/);
    assert.doesNotMatch(root.textContent, /פעילות יוני/);
    await new Promise((resolve) => setTimeout(resolve, 450));
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousAbortController === undefined) delete globalThis.AbortController;
    else globalThis.AbortController = previousAbortController;
  }
});


test.skip('activities period tab click resets regular school tab to current month and keeps all mode monthless', async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousAbortController = globalThis.AbortController;
  const dom = new JSDOM('<main id="root"></main>', { url: 'https://example.test/dashboard?route=activities' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.AbortController = dom.window.AbortController;
  try {
    const state = baseState();
    state.activityPeriodTab = 'all_activities';
    state.activitiesMonthYm = '2026-08';
    const expectedCurrentYm = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    const data = { rows: [] };
    const root = dom.window.document.querySelector('#root');
    const rerender = () => {
      root.innerHTML = activitiesScreen.render(data, { state });
      activitiesScreen.bind({ root, data, state, rerender, api: {}, ui: { bindInteractiveCards() {} } });
    };

    rerender();
    assert.match(root.textContent, /חיפוש בכל הפעילויות/);
    assert.equal(root.querySelector('[data-activities-month-next]'), null);

    root.querySelector('[data-activity-period-tab="school_2026"]').click();
    assert.equal(state.activityPeriodTab, 'school_2026');
    assert.equal(state.activitiesMonthYm, '');
    assert.match(root.textContent, /ניהול פעילויות/);
    assert.notEqual(root.querySelector('[data-activities-month-next]'), null);

    assert.equal(root.querySelector('[data-activities-month-next]')?.disabled, true);
    assert.equal(state.activityPeriodTab, 'school_2026');

    await new Promise((resolve) => setTimeout(resolve, 450));
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousAbortController === undefined) delete globalThis.AbortController;
    else globalThis.AbortController = previousAbortController;
  }
});

test('activities view switcher keeps week and month routes without an all/summer mixing button', () => {
  const state = baseState();
  state.routes = ['activities', 'week', 'month'];
  const html = activitiesScreen.render({ rows: [] }, { state });

  assert.match(html, /data-route-switch="week"[\s\S]*>תצוגת שבוע<\/button>[\s\S]*data-route-switch="month"[\s\S]*>תצוגת חודש<\/button>/);
  assert.doesNotMatch(html, /data-activities-summer-filter/);
  assert.doesNotMatch(html, /ds-activities-view-btn--summer/);
});

test('activities source no longer wires the admin summary drawer into the activities page', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../frontend/src/screens/activities.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /data-activities-admin-summary/);
  assert.doesNotMatch(source, /\[admin-summary:failed\]/);
  assert.doesNotMatch(source, /querySelector\('\[data-activities-admin-summary\]'\)/);
});

test('activities overdue popup shows general exceptions message without count', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../frontend/src/screens/activities.js', import.meta.url), 'utf8');
  assert.match(source, /יש תוכניות שהסתיימו ועדיין לא נסגרו/);
  assert.match(source, /מומלץ לעבור לעמוד החריגות, לבדוק את הרשומות הרלוונטיות ולעדכן סטטוס לפי הצורך/);
  assert.match(source, /מעבר לעמוד החריגות/);
  assert.doesNotMatch(source, /<strong>\$\{overdue\.length\}<\/strong>/);
  assert.doesNotMatch(source, /קיימות\s*<strong>\$\{overdue\.length\}<\/strong>/);
});

test('admin activities summary renders one total summary without district sections', async () => {
  const { renderAdminActivitiesSummary } = await import('../frontend/src/screens/activities.js');
  const rows = [
    { RowID: 'A1', activity_name: 'פעילות א', activity_type: 'course', activity_manager: 'מנהל צפון' },
    { RowID: 'A2', activity_name: 'פעילות ב', activity_type: 'workshop', activity_manager: 'מנהל דרום' },
    { RowID: 'A3', activity_name: 'פעילות ג', activity_type: 'tour' },
    { RowID: 'A4', activity_name: 'פעילות ד', activity_type: 'after_school' },
    { RowID: 'A5', activity_name: 'פעילות א', activity_type: 'course' }
  ];

  const html = renderAdminActivitiesSummary(rows, {
    dropdown_options: {
      activity_managers: [
        { name: 'מנהל צפון', district: 'מחוז צפון' },
        { name: 'מנהל דרום', district: 'מחוז דרום' }
      ]
    }
  });

  assert.equal((html.match(/סיכום אדמין – כלל הפעילויות/g) || []).length, 1);
  assert.doesNotMatch(html, /מחוז צפון/);
  assert.doesNotMatch(html, /מחוז דרום/);
  assert.doesNotMatch(html, /ללא מחוז/);
  assert.doesNotMatch(html, /סה״כ כללי/);
  assert.equal((html.match(/פירוט לפי שם פעילות/g) || []).length, 1);
  assert.match(html, />קורסים<\/span><strong>2<\/strong>/);
  assert.match(html, />סדנאות<\/span><strong>1<\/strong>/);
  assert.match(html, />סיורים<\/span><strong>1<\/strong>/);
  assert.match(html, />אפטרסקול<\/span><strong>1<\/strong>/);
  assert.match(html, />סה״כ כל הפעילויות<\/span><strong>5<\/strong>/);
  assert.equal((html.match(/פעילות א/g) || []).length, 1);
});





test('activities screen wires add-activity form submit to api.addActivity flow', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../frontend/src/screens/activities.js', import.meta.url), 'utf8');
  assert.match(source, /data-add-activity-form/);
  assert.match(source, /form\.addEventListener\('submit'[\s\S]*submitAddActivityForm/);
  assert.match(source, /await api\.addActivity\(payload\)/);
  assert.match(source, /setAddActivityStatus\(statusEl, `לא ניתן לשמור:/);
  assert.match(source, /const ADD_ACTIVITY_TYPE_ORDER = \['course', 'workshop', 'escape_room', 'tour', 'after_school'\]/);
  assert.doesNotMatch(source, /data-add-family=/);
  assert.match(source, /'workshop'/);
  assert.match(source, /'tour'/);
  assert.match(source, /'escape_room'/);
  assert.match(source, /sessionsInput\.disabled = isOneDay/);
  assert.match(source, /sessionsField\.style\.display = isOneDay \? 'none' : ''/);
  assert.match(source, /activity_family: isOneDay \? 'one_day' : 'program'/);
  assert.match(source, /payload\.Date1 = selectedDate/);
  assert.match(source, /payload\.date_1 = selectedDate/);
  assert.doesNotMatch(source, /for \(let i = 2; i <= 35; i\+\+\) payload\[`Date/);
});

test('activity drawer uses instructor emp_id fallback for display consistency', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../frontend/src/screens/shared/activity-detail-html.js', import.meta.url), 'utf8');
  assert.match(source, /function resolveInstructorDisplayName\(name, empId, lookup\)/);
  assert.match(source, /resolveInstructorDisplayName\(row\.instructor_name,\s*row\.emp_id,\s*instructorLookup\)/);
});

test('activity drawer progress auto-counts past dates and groups duplicate dates in view chips', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../frontend/src/screens/shared/activity-detail-html.js', import.meta.url), 'utf8');
  assert.match(source, /const autoDoneByDate = \/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(date\) && date < today/);
  assert.match(source, /const countLabel = count > 1 \? ` · \$\{count\} מפגשים` : '';/);
});


test('admin all-activities Excel export is imported and logs failures', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../frontend/src/screens/activities.js', import.meta.url), 'utf8');
  assert.match(source, /import \{ exportActivitiesToExcel \} from '\.\/shared\/excel-export\.js';/);
  assert.match(source, /data-activities-export-all/);
  assert.match(source, /const rows = activityRowsForInnerTab\(sourceRows, state\);/);
  assert.match(source, /catch \(err\) \{[\s\S]*console\.error\('Failed to export all activities to Excel', err\);/);
});

test('all-activities Excel filename keeps Hebrew base and date stamp', async () => {
  const { exportActivitiesToExcel } = await import('../frontend/src/screens/shared/excel-export.js');
  const originalDocument = globalThis.document;
  const originalUrl = globalThis.URL;
  const originalBlob = globalThis.Blob;
  const appended = [];
  let downloaded = '';

  class TestBlob {
    constructor(parts, options) {
      this.parts = parts;
      this.options = options;
    }
  }

  const anchor = {
    set href(value) { this._href = value; },
    set download(value) { downloaded = value; },
    click() {},
    remove() {}
  };

  globalThis.Blob = TestBlob;
  globalThis.URL = {
    createObjectURL() { return 'blob:test'; },
    revokeObjectURL() {}
  };
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'a');
      return anchor;
    },
    body: { appendChild(node) { appended.push(node); } }
  };

  try {
    exportActivitiesToExcel([{ RowID: 'A1', activity_name: 'בדיקה' }], 'כל_הפעילויות');
    for (let attempt = 0; attempt < 50 && appended.length === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    assert.equal(appended.length, 1);
    assert.match(downloaded, /^כל_הפעילויות_\d{4}-\d{2}-\d{2}\.xlsx$/);
  } finally {
    globalThis.document = originalDocument;
    globalThis.URL = originalUrl;
    globalThis.Blob = originalBlob;
  }
});

const { getActivityNamesForType } = await import('../frontend/src/screens/shared/activity-options.js');
const { activityWorkDrawerHtml } = await import('../frontend/src/screens/shared/activity-detail-html.js');
const { bindActivityEditForm } = await import('../frontend/src/screens/shared/bind-activity-edit-form.js');

function activityNameSettings() {
  return {
    dropdown_options: {
      activity_names: [
        { label: 'חדר בריחה חלל', activity_no: 'ER-1', activity_type: 'חדר בריחה' },
        { label: 'סדנת רובוטיקה', activity_no: 'WS-1', activity_type: 'workshop' },
        { label: 'סיור מדעים', activity_no: 'TR-1', activity_type: 'סיור' }
      ]
    },
    one_day_activity_types: ['חדר בריחה', 'סדנה', 'סיור'],
    program_activity_types: ['קורס']
  };
}

test('activity name filtering normalizes Hebrew and English activity type aliases', () => {
  const settings = activityNameSettings();

  const escapeNames = getActivityNamesForType(settings, 'escape_room').map((item) => item.label);
  assert.deepEqual(escapeNames, ['חדר בריחה חלל']);

  const workshopNames = getActivityNamesForType(settings, 'סדנאות').map((item) => item.label);
  assert.deepEqual(workshopNames, ['סדנת רובוטיקה']);
});

test('activity edit form refreshes activity_name options and clears stale name when activity_type changes', () => {
  const settings = activityNameSettings();
  const dom = new JSDOM(`<main id="root">${activityWorkDrawerHtml({
    RowID: 'A-1',
    activity_name: 'חדר בריחה חלל',
    activity_no: 'ER-1',
    activity_type: 'חדר בריחה',
    status: 'פעיל'
  }, { settings, canEdit: true, canDirectEdit: true })}</main>`);
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousAbortController = globalThis.AbortController;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.AbortController = dom.window.AbortController;
  try {
    const root = dom.window.document.querySelector('#root');
    bindActivityEditForm(root, { api: { saveActivity: async () => ({ ok: true }) } });

    const form = root.querySelector('[data-drawer-form]');
    const typeSelect = form.querySelector('select[name="activity_type"]');
    const nameSelect = form.querySelector('[data-role="activity-name-select"]');
    const noInput = form.querySelector('[data-activity-no]');

    assert.deepEqual(Array.from(nameSelect.options).map((option) => option.value).filter(Boolean), ['חדר בריחה חלל']);
    typeSelect.value = 'workshop';
    typeSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));

    assert.deepEqual(Array.from(nameSelect.options).map((option) => option.value).filter(Boolean), ['סדנת רובוטיקה']);
    assert.equal(nameSelect.value, '');
    assert.equal(noInput.value, '');
    assert.doesNotMatch(nameSelect.textContent, /חדר בריחה חלל/);
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
    globalThis.AbortController = previousAbortController;
  }
});

test('activity add form refreshes activity_name options and clears stale name when activity_type changes', async () => {
  const settings = activityNameSettings();
  const state = baseState();
  state.activityPeriodTab = 'school_2027';
  state.clientSettings = settings;
  state.user = { display_role: 'admin', role: 'admin', can_add_activity: true };
  const dom = new JSDOM('<body><main id="root"></main></body>', { url: 'https://example.test/dashboard_system/' });
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousAbortController = globalThis.AbortController;
  const previousFetch = globalThis.fetch;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.AbortController = dom.window.AbortController;
  globalThis.fetch = async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    const root = dom.window.document.querySelector('#root');
    root.innerHTML = activitiesScreen.render({ rows: [] }, { state });
    activitiesScreen.bind({
      root,
      data: { rows: [] },
      state,
      rerender: () => {},
      rerenderActivitiesView: () => {},
      clearScreenDataCache: () => {},
      api: { activities: async () => ({ rows: [] }), allActivities: async () => ({ rows: [] }) },
      ui: {
        bindInteractiveCards: () => {},
        openModal: ({ content }) => {
          const modal = dom.window.document.createElement('div');
          modal.className = 'ds-modal__content';
          modal.innerHTML = content;
          dom.window.document.body.appendChild(modal);
        }
      }
    });

    root.querySelector('[data-activities-add-btn]').click();
    const form = await waitForElement(dom.window.document, '[data-add-activity-form]');
    const typeSelect = form.querySelector('[data-add-activity-type]');
    const nameSelect = form.querySelector('[data-add-activity-name]');
    const noInput = form.querySelector('[data-add-activity-no]');
    const locationField = form.querySelector('[data-tour-location-field]');
    const locationInput = locationField.querySelector('[name="tour_location"]');

    // Regression: grid/flex form CSS must not display [hidden] tour location
    // for a course, workshop, escape room, after-school activity or no type.
    assert.equal(locationField.hidden, true);
    assert.equal(locationField.style.display, 'none');
    assert.equal(locationField.style.getPropertyPriority('display'), 'important');
    assert.equal(locationInput.disabled, true);
    for (const type of ['course', 'workshop', 'escape_room', 'after_school']) {
      typeSelect.value = type;
      typeSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      assert.equal(locationField.hidden, true, type);
      assert.equal(locationField.style.display, 'none', type);
      assert.equal(locationField.style.getPropertyPriority('display'), 'important', type);
      assert.equal(locationInput.disabled, true, type);
    }

    typeSelect.value = 'tour';
    typeSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(locationField.hidden, false);
    assert.equal(locationField.style.display, '');
    assert.equal(locationInput.disabled, false);
    assert.equal(locationInput.maxLength, 15);
    locationInput.value = 'מפעל אשקלון';
    typeSelect.value = 'course';
    typeSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(locationField.style.display, 'none');
    assert.equal(locationInput.value, '');
    assert.equal(locationInput.disabled, true);

    typeSelect.value = 'escape_room';
    typeSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.deepEqual(Array.from(nameSelect.options).map((option) => option.value).filter(Boolean), ['חדר בריחה חלל']);
    nameSelect.value = 'חדר בריחה חלל';
    nameSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.equal(noInput.value, 'ER-1');

    typeSelect.value = 'workshop';
    typeSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.deepEqual(Array.from(nameSelect.options).map((option) => option.value).filter(Boolean), ['סדנת רובוטיקה']);
    assert.equal(nameSelect.value, '');
    assert.equal(noInput.value, '');
    assert.doesNotMatch(nameSelect.textContent, /חדר בריחה חלל/);
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
    globalThis.AbortController = previousAbortController;
    globalThis.fetch = previousFetch;
  }
});

test('activity add validation clears saving state and does not show duplicate in-progress error', async () => {
  const settings = activityNameSettings();
  settings.dropdown_options.authorities = ['רשות א'];
  settings.dropdown_options.schools = ['בית ספר א'];
  settings.dropdown_options.authority_records = [{ id: 1, name: 'רשות א' }];
  settings.dropdown_options.school_records = [{ school_id: 10, authority_id: 1, name: 'בית ספר א', sector: 'general' }];
  settings.dropdown_options.activity_managers = ['מנהלת א'];
  const state = baseState();
  state.activityPeriodTab = 'school_2027';
  state.clientSettings = settings;
  state.user = { display_role: 'admin', role: 'admin', can_add_activity: true };
  const dom = new JSDOM('<body><main id="root"></main></body>', { url: 'https://example.test/dashboard_system/' });
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousAbortController = globalThis.AbortController;
  const previousFormData = globalThis.FormData;
  const previousFetch = globalThis.fetch;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.AbortController = dom.window.AbortController;
  globalThis.FormData = dom.window.FormData;
  globalThis.fetch = async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  let addCalls = 0;
  try {
    const root = dom.window.document.querySelector('#root');
    root.innerHTML = activitiesScreen.render({ rows: [] }, { state });
    activitiesScreen.bind({
      root,
      data: { rows: [] },
      state,
      rerender: () => {},
      rerenderActivitiesView: () => {},
      clearScreenDataCache: () => {},
      api: {
        activities: async () => ({ rows: [] }),
        allActivities: async () => ({ rows: [] }),
        addActivity: async () => { addCalls += 1; return { row: { RowID: 'A-NEW', start_date: '2026-10-15' } }; }
      },
      ui: {
        bindInteractiveCards: () => {},
        closeModal: () => {},
        openModal: ({ content, actions }) => {
          const modal = dom.window.document.createElement('div');
          modal.className = 'ds-modal__content';
          modal.innerHTML = `${content}<footer>${actions}</footer>`;
          dom.window.document.body.appendChild(modal);
        }
      }
    });

    root.querySelector('[data-activities-add-btn]').click();
    const form = await waitForElement(dom.window.document, '[data-add-activity-form]');
    const status = form.querySelector('[data-add-activity-status]');
    const submit = dom.window.document.querySelector('[data-add-activity-submit]');
    assert.deepEqual([...dom.window.document.querySelectorAll('.ds-modal__content footer button')]
      .map((button) => button.textContent.trim()), ['שמור', 'ביטול']);
    assert.equal(form.querySelector('[name="start_date"]').type, 'hidden');
    const activityStatus = form.querySelector('select[name="status"]');
    assert.deepEqual([...activityStatus.options].map((option) => option.value), ['פתוח', 'סגור']);
    assert.equal(activityStatus.value, 'פתוח');

    const typeSelect = form.querySelector('[data-add-activity-type]');
    const nameSelect = form.querySelector('[data-add-activity-name]');
    typeSelect.value = 'escape_room';
    typeSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    nameSelect.value = 'חדר בריחה חלל';
    nameSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    form.querySelector('[name="authority"]').value = 'רשות א';
    form.querySelector('[name="authority"]').dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    form.querySelector('[name="school"]').value = 'בית ספר א';

    form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.match(status.textContent, /^לא ניתן לשמור: חסר .*תאריך פעילות/);
    assert.notEqual(form.dataset.saving, 'yes');
    assert.equal(submit.disabled, false);
    assert.equal(submit.classList.contains('is-loading'), false);
    assert.doesNotMatch(status.textContent, /השמירה כבר בתהליך/);
    assert.equal(addCalls, 0);

    form.querySelector('[name="one_day_date"]').value = '2026-10-15';
    form.querySelector('[name="activity_domain"]').value = 'Y';
    form.querySelector('[name="instruction_language"]').value = 'he';
    form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(addCalls, 1);
    assert.notEqual(form.dataset.saving, 'yes');
    assert.equal(submit.disabled, false);
  } finally {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
    globalThis.AbortController = previousAbortController;
    globalThis.FormData = previousFormData;
    globalThis.fetch = previousFetch;
  }
});

test.skip('activity layout drawer keeps saved sent statuses and includes undated summer activities', async () => {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const previousAbortController = globalThis.AbortController;
  const dom = new JSDOM('<main id="root"></main><section class="ds-drawer__content"></section>', { url: 'https://example.test/dashboard?route=activities' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.AbortController = dom.window.AbortController;
  try {
    const state = baseState();
    state.activityPeriodTab = 'summer_2026';
    state.activitiesMonthYm = '2026-08';
    const data = {
      rows: [
        { RowID: 'SUMMER-SENT', activity_name: 'פעילות שנשלחה', activity_type: 'workshop', authority: 'רשות א', school: 'בית ספר א', start_date: '2026-07-10', status: 'פעיל', activity_season: 'summer_2026', start_time: '09:00', end_time: '10:00', grade: 'ד', instructor_name: 'מדריך א' },
        { RowID: 'SUMMER-UNDATED', activity_name: 'פעילות קיץ ללא חודש מדויק', activity_type: 'workshop', authority: 'רשות ב', school: 'בית ספר ב', start_date: '', status: 'פעיל', activity_season: 'summer_2026', start_time: '11:00', end_time: '12:00', grade: 'ה', instructor_name: 'מדריך ב' },
        { RowID: 'SCHOOL-REGULAR', activity_name: 'פעילות רגילה', activity_type: 'workshop', authority: 'רשות ג', school: 'בית ספר ג', start_date: '2026-06-10', status: 'פעיל', activity_season: 'regular', start_time: '11:00', end_time: '12:00', grade: 'ו', instructor_name: 'מדריך ג' }
      ]
    };
    const api = {
      activityLayoutStatuses: async () => ({ rows: [{ season: 'summer_2026', authority: 'רשות א', school: 'בית ספר א', sent: 'sent', sent_at: '2026-06-01T10:00:00.000Z', sent_by: 'בודק' }] })
    };
    const root = dom.window.document.querySelector('#root');
    root.innerHTML = activitiesScreen.render(data, { state });
    activitiesScreen.bind({
      root,
      data,
      state,
      rerender: () => {},
      api,
      ui: { openDrawer({ content }) { dom.window.document.querySelector('.ds-drawer__content').innerHTML = content; }, bindInteractiveCards() {} }
    });

    root.querySelector('[data-activity-layout-list]').click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const drawerText = dom.window.document.querySelector('.ds-drawer__content').textContent;
    assert.match(drawerText, /בית ספר א/);
    assert.match(drawerText, /נשלח/);
    assert.match(drawerText, /בית ספר ב/);
    assert.match(drawerText, /לא נשלח/);
    assert.doesNotMatch(drawerText, /בית ספר ג/);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousAbortController === undefined) delete globalThis.AbortController;
    else globalThis.AbortController = previousAbortController;
  }
});


test('activities inner tabs are scoped to global 2026 and split regular/summer/archive', () => {
  const state = baseState();
  state.activityPeriodTab = 'regular';
  const data = { rows: [
    { RowID: 'REG-2026', activity_name: 'פעילות שנתית', activity_type: 'workshop', authority: 'רשות א', school: 'בית ספר א', start_date: '2026-05-10', status: 'פעיל', activity_season: 'regular' },
    { RowID: 'SUMMER-2026', activity_name: 'פעילות קיץ', activity_type: 'workshop', authority: 'רשות ב', school: 'בית ספר ב', start_date: '2026-07-10', status: 'פעיל', activity_season: 'summer_2026' },
    { RowID: 'ARCHIVE-2026', activity_name: 'פעילות ארכיון', activity_type: 'workshop', authority: 'רשות ג', school: 'בית ספר ג', start_date: '2026-06-10', status: 'סגור', activity_season: 'regular' },
    { RowID: 'SCHOOL-2027', activity_name: 'פעילות 2027', activity_type: 'course', authority: 'רשות ד', school: 'בית ספר ד', start_date: '2026-09-10', status: 'פעיל', activity_season: 'school_2027' }
  ] };

  const allHtml = activitiesScreen.render(data, { state });
  // The combined 2026 tab is the full history: open and closed rows together.
  assert.match(allHtml, /כל פעילויות 2026[\s\S]*<strong>3<\/strong>/);
  assert.match(allHtml, /שנת 2026[\s\S]*<strong>1<\/strong>/);
  assert.match(allHtml, /קיץ 2026[\s\S]*<strong>1<\/strong>/);
  assert.match(allHtml, /ארכיון 2026[\s\S]*<strong>1<\/strong>/);
  assert.match(allHtml, /פעילות שנתית/);
  assert.match(allHtml, /פעילות קיץ/);
  assert.match(allHtml, /פעילות ארכיון/);
  assert.doesNotMatch(allHtml, /פעילות 2027/);

  state.activitiesInnerTab = 'summer_2026';
  const summerHtml = activitiesScreen.render(data, { state });
  assert.match(summerHtml, /aria-selected="true" data-activity-period-tab="summer_2026"/);
  assert.match(summerHtml, /פעילות קיץ/);
  assert.doesNotMatch(summerHtml, /פעילות שנתית/);
  assert.doesNotMatch(summerHtml, /פעילות 2027/);

  state.activitiesInnerTab = 'regular_2026';
  const regularHtml = activitiesScreen.render(data, { state });
  assert.match(regularHtml, /פעילות שנתית/);
  assert.doesNotMatch(regularHtml, /פעילות קיץ/);
});

test('activities inner tabs are scoped to global 2027 and hide 2026 summer tabs/data', () => {
  const state = baseState();
  state.activityPeriodTab = 'school_2027';
  const data = { rows: [
    { RowID: 'SUMMER-2026', activity_name: 'פעילות קיץ', activity_type: 'workshop', authority: 'רשות ב', school: 'בית ספר ב', start_date: '2026-07-10', status: 'פעיל', activity_season: 'summer_2026' },
    { RowID: 'REG-2026', activity_name: 'פעילות שנתית', activity_type: 'workshop', authority: 'רשות א', school: 'בית ספר א', start_date: '2026-05-10', status: 'פעיל', activity_season: 'regular' },
    { RowID: 'SCHOOL-2027', activity_name: 'פעילות 2027', activity_type: 'course', authority: 'רשות ד', school: 'בית ספר ד', start_date: '2026-09-10', status: 'פעיל', activity_season: 'school_2027' }
  ] };

  const html = activitiesScreen.render(data, { state });
  assert.match(html, /כל פעילויות תשפ״ז/);
  assert.match(html, /פעילויות תשפ״ז/);
  assert.doesNotMatch(html, /קיץ 2026/);
  assert.doesNotMatch(html, /שנת 2026/);
  assert.match(html, /פעילות 2027/);
  assert.doesNotMatch(html, /פעילות קיץ/);
  assert.doesNotMatch(html, /פעילות שנתית/);
});

test('activity period helper keeps one source of truth and explicit season beats date', async () => {
  const {
    getActivityPeriodKey,
    activityMatchesPeriodKey,
    ACTIVITY_SEASON_REGULAR,
    ACTIVITY_SEASON_SUMMER_2026,
    ACTIVITY_SEASON_SCHOOL_2027,
    globalActivityPeriodLabel,
    globalActivityPeriodOptions,
    normalizeGlobalActivityPeriod
  } = await import('../frontend/src/screens/shared/summer-activity.js');

  assert.equal(getActivityPeriodKey({ activity_season: 'regular', start_date: '2026-09-15' }), ACTIVITY_SEASON_REGULAR);
  assert.equal(getActivityPeriodKey({ activity_season: 'summer_2026', start_date: '2027-01-10' }), ACTIVITY_SEASON_SUMMER_2026);
  assert.equal(getActivityPeriodKey({ activity_season: 'school_2027' }), ACTIVITY_SEASON_SCHOOL_2027);
  assert.equal(getActivityPeriodKey({ start_date: '2026-09-01' }), ACTIVITY_SEASON_SCHOOL_2027);
  assert.equal(getActivityPeriodKey({ start_date: '2026-08-31' }), ACTIVITY_SEASON_REGULAR);
  assert.equal(getActivityPeriodKey({}), '');
  assert.equal(activityMatchesPeriodKey({ activity_season: 'school_2027' }, 'regular'), false);
  assert.equal(activityMatchesPeriodKey({ activity_season: 'school_2027' }, 'school_2027'), true);
  assert.equal(activityMatchesPeriodKey({ activity_season: 'regular', start_date: '2026-10-01' }, 'school_2027'), false);
  assert.equal(activityMatchesPeriodKey({ activity_season: 'regular', start_date: '2026-10-01' }, 'school_2026'), true);

  assert.deepEqual(globalActivityPeriodOptions().map((option) => option.label), ['2026', '2027']);
  assert.equal(globalActivityPeriodLabel('summer_2026'), '2026');
  assert.equal(globalActivityPeriodLabel('regular'), '2026');
  assert.equal(globalActivityPeriodLabel('school_2027'), '2027');
  assert.equal(normalizeGlobalActivityPeriod(''), 'school_2027');
});


test('global activity period options are only 2026 and 2027 with 2027 default', async () => {
  const {
    globalActivityPeriodLabel,
    globalActivityPeriodOptions,
    normalizeGlobalActivityPeriod,
    activityMatchesPeriodKey
  } = await import('../frontend/src/screens/shared/summer-activity.js');

  assert.deepEqual(globalActivityPeriodOptions().map((option) => option.shortLabel), ['2026', '2027']);
  assert.equal(globalActivityPeriodLabel(normalizeGlobalActivityPeriod('')), '2027');
  assert.equal(globalActivityPeriodLabel('summer_2026'), '2026');
  assert.equal(activityMatchesPeriodKey({ activity_season: 'summer_2026', start_date: '2026-07-10' }, 'regular'), true);
  assert.equal(activityMatchesPeriodKey({ activity_season: 'regular', start_date: '2026-10-10' }, 'regular'), true);
  assert.equal(activityMatchesPeriodKey({ activity_season: 'summer_2026', start_date: '2026-07-10' }, 'school_2027'), false);
});

test('global activity period control opens a dropdown instead of blind cycling', () => {
  const mainSource = fs.readFileSync(new URL('../frontend/src/main.js', import.meta.url), 'utf8');
  assert.match(mainSource, /data-global-period-toggle[\s\S]*aria-haspopup="listbox"/);
  assert.match(mainSource, /data-global-period-menu[\s\S]*role="listbox"/);
  assert.match(mainSource, /data-global-period-option/);
  assert.doesNotMatch(mainSource, /nextGlobalActivityPeriod/);
});

test('new school 2027 activity defaults to school_2027 and relaxed required fields', () => {
  const source = fs.readFileSync(new URL('../frontend/src/screens/activities.js', import.meta.url), 'utf8');
  assert.match(source, /activityPeriodTab === 'school_2027'[\s\S]*ACTIVITY_SEASON_SCHOOL_2027/);
  assert.match(source, /initialSeason === ACTIVITY_SEASON_SCHOOL_2027\s*\? school2027ActivityStatusSelect\(\)/);
  assert.match(source, /\.\.\.\(isSchool2027Activity \? \[\] : \[\['school', 'בית ספר'\]\]\)/);
  assert.match(source, /if \(!isSchool2027Activity && !String\(payload\.activity_no/);
});
