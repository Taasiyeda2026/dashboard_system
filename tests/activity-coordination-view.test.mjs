import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { COORDINATION_STATUS } from '../frontend/src/activity-coordination/domain.js';
import {
  STATUS_PRESENTATION,
  bindCoordinationWorkspace,
  coordinationDrawerActionHtml,
  coordinationMissingDetails,
  coordinationStatusHtml,
  coordinationUiStatus,
  openCoordinationDraftPlaceholder,
  preparedCoordinationDraftLink,
  renderCoordinationActivityModal,
  renderCoordinationWorkspace,
  revealCoordinationDraft
} from '../frontend/src/activity-coordination/view.js';

const readyItem = { activity_row_id: '7', readiness: { ready: true }, status: COORDINATION_STATUS.READY };

test('coordination action changes only after a successful sent fingerprint or relevant data change', () => {
  assert.match(coordinationDrawerActionHtml(readyItem), />אישור תיאום</);
  assert.match(coordinationStatusHtml(readyItem, { action: true }), />אישור תיאום</);

  const sent = { ...readyItem, status: COORDINATION_STATUS.SENT };
  assert.match(coordinationDrawerActionHtml(sent), /✓<\/span> אישור תיאום נשלח/);
  assert.doesNotMatch(coordinationDrawerActionHtml(sent), /<button/);
  assert.doesNotMatch(coordinationStatusHtml(sent, { action: true }), /data-coordination-send/);

  const changed = { ...readyItem, status: COORDINATION_STATUS.CHANGED_SINCE_SENT };
  assert.match(coordinationDrawerActionHtml(changed), />שליחת אישור מעודכן</);
  assert.match(coordinationStatusHtml(changed, { action: true }), />שליחת אישור מעודכן</);
  assert.doesNotMatch(coordinationStatusHtml(changed, { action: true }), /שליחה מחדש/);
});

test('prepared coordination draft exposes an Outlook action without a blocking placeholder popup', () => {
  const exactLink = 'https://outlook.office.com/mail/deeplink/compose/id/test';
  assert.equal(preparedCoordinationDraftLink({ value: { draft: { webLink: exactLink } } }), exactLink);
  assert.equal(preparedCoordinationDraftLink({ value: { dispatch: { graph_web_link: exactLink } } }), exactLink);
  assert.equal(openCoordinationDraftPlaceholder(), null);

  const dom = new JSDOM('<div><span data-progress></span></div>');
  const progress = dom.window.document.querySelector('[data-progress]');
  const opened = [];
  const fakeWindow = { open: (url) => opened.push(url) };
  revealCoordinationDraft({ value: { draft: { webLink: exactLink } } }, null, fakeWindow, progress);
  const button = dom.window.document.querySelector('[data-coordination-outlook]');
  assert.ok(button);
  assert.equal(button.textContent, 'OUTLOOK');
  button.click();
  assert.deepEqual(opened, [exactLink]);
});

test('workspace exposes a distinct revised-approval state and lists concrete missing details', () => {
  assert.deepEqual(Object.values(STATUS_PRESENTATION).map(({ label }) => label), ['נשלח', 'נדרש אישור מעודכן', 'חסרים פרטים', 'מוכן לשליחה']);
  const missing = {
    ...readyItem,
    status: COORDINATION_STATUS.MISSING_DETAILS,
    readiness: { ready: false, missing: ['date_1', 'start_time', 'end_time'] },
    technical_blocker: 'חסרה כתובת מייל פעילה לנמען',
    activity: { school_id: 2 },
    snapshot: { school: { name: 'אלון' }, program: { name: 'רובוטיקה' }, contact: {} }
  };
  assert.deepEqual(coordinationMissingDetails(missing), ['תאריכי פעילות', 'שעת התחלה', 'שעת סיום', 'מייל']);
  const html = renderCoordinationWorkspace({ items: [missing] }, { canManage: true });
  assert.match(html, /⚠<\/span> חסרים: תאריכי פעילות, שעת התחלה, שעת סיום, מייל/);
  assert.equal((html.match(/תאריכי פעילות/g) || []).length, 1);
  assert.doesNotMatch(html, /ללא|לא צוין|coordination-kpi/);
});

test('workspace assigns each activity one status, groups by school and selects only eligible visible rows', () => {
  const status = COORDINATION_STATUS;
  const school = { school_id: 2, authority: 'השרון', activity_manager: 'הילה', start_date: '2026-09-01', activity_type: 'קורס' };
  const snapshot = { school: { name: 'אלון' }, program: { name: 'רובוטיקה' } };
  const statuses = [status.MISSING_DETAILS, status.READY, status.DRAFT, status.CHANGED_SINCE_SENT, status.SENT];
  const context = { items: statuses.map((value) => ({
    ...readyItem, activity_row_id: value, status: value, activity: school, snapshot,
    readiness: { ready: value !== status.MISSING_DETAILS, missing: ['contact'] },
    persisted: { graph_web_link: 'https://outlook.office.com/mail/drafts/id/test' }
  })) };
  const preferences = {};
  const dom = new JSDOM(renderCoordinationWorkspace(context, { canManage: true, preferences }));
  const root = dom.window.document.querySelector('.coordination-workspace');
  const opened = [];
  const refresh = bindCoordinationWorkspace(root, context, { preferences, onOpenActivity: (activity) => opened.push(activity) });
  assert.equal(root.querySelectorAll('tbody').length, 1);
  assert.equal(root.querySelectorAll('[data-coordination-row]').length, 5);
  assert.deepEqual([...root.querySelectorAll('[data-coordination-tab] span')].map((el) => el.textContent), ['5','1','1','1','1','1']);
  assert.equal(root.querySelectorAll('[data-coordination-item]').length, 2);
  assert.match(root.querySelector('[data-status="draft"] a').href, /outlook.office.com/);
  root.querySelector('[data-coordination-school-select]').click();
  assert.equal(root.querySelectorAll('[data-coordination-item]:checked').length, 2);
  root.querySelector('[data-coordination-tab="ready"]').click();
  assert.equal(root.querySelectorAll('[data-coordination-item]:checked').length, 1);
  root.querySelector('[data-coordination-open]').click();
  assert.deepEqual(opened, [school]);
  const query = root.querySelector('[data-coordination-filter="search"]');
  query.value = 'רובוטיקה';
  query.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  refresh(context);
  assert.equal(query.value, 'רובוטיקה');
  assert.equal(root.querySelector('[aria-pressed="true"]').dataset.coordinationTab, 'ready');
  assert.equal(root.querySelectorAll('[data-coordination-row]').length, 1);
  assert.doesNotMatch(renderCoordinationWorkspace(context), /data-coordination-prepare/);
});

test('changed activity is not falsely displayed as sent and modal offers an updated approval', () => {
  const changed = {
    ...readyItem,
    status: COORDINATION_STATUS.CHANGED_SINCE_SENT,
    activity: { grade: 'ח׳', class_group: 'א׳' },
    snapshot: {
      school: { name: 'אלון' }, program: { name: 'רובוטיקה', meetings: [{ date: '01/09/2026', hours: '08:00–09:00' }] },
      contact: { name: 'נועה' }
    },
    recipient_email: 'noa@example.com', cc_email: 'manager@example.com'
  };
  assert.equal(coordinationUiStatus(changed), COORDINATION_STATUS.CHANGED_SINCE_SENT);
  const html = renderCoordinationActivityModal(changed);
  assert.match(html, /נדרש אישור מעודכן/);
  assert.match(html, /הפרטים השתנו מאז השליחה/);
  assert.match(html, /הכנת מייל מעודכן ב-Outlook/);
  assert.match(html, /data-activity-id="7"/);
  assert.doesNotMatch(html, /coordination-workspace|coordination-kpi|data-coordination-filter|data-coordination-school-select/);
});

test('single-activity modal omits missing fields and presents every missing value once', () => {
  const missing = {
    ...readyItem,
    status: COORDINATION_STATUS.MISSING_DETAILS,
    readiness: { ready: false, missing: ['grade_class', 'contact'] },
    technical_blocker: 'חסרה כתובת מייל פעילה לנמען',
    activity: {},
    snapshot: { school: { name: 'אלון' }, program: { name: 'רובוטיקה', meetings: [] }, contact: {} }
  };
  const html = renderCoordinationActivityModal(missing);
  assert.match(html, /⚠<\/span> חסרים: כיתה \/ קבוצה, איש קשר, מייל/);
  assert.equal((html.match(/כיתה \/ קבוצה/g) || []).length, 1);
  assert.equal((html.match(/איש קשר/g) || []).length, 1);
  assert.doesNotMatch(html, /<dd>—<\/dd>|ללא|data-coordination-modal-prepare/);
});
