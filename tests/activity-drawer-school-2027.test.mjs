import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('', { url: 'http://localhost' });
globalThis.sessionStorage ??= window.sessionStorage;
globalThis.localStorage ??= window.localStorage;
globalThis.fetch = async () => Response.json([]);
const { activityWorkDrawerHtml } = await import('../frontend/src/screens/shared/activity-detail-html.js');
const { applyActivityDrawerLayoutPipeline } = await import('../frontend/src/activity-drawer-layout-pipeline.js');

const settings = { dropdown_options: {
  activity_names: [{ label: 'פעילות בדיקה', parent_value: 'course' }],
  contacts_instructor_users: [{ emp_id: '22', full_name: 'מדריכה חלופית' }]
} };
const row = {
  row_id: 'fixture-activity',
  activity_season: 'school_2027',
  activity_type: 'course',
  activity_name: 'פעילות בדיקה',
  status: 'פתוח',
  emp_id: 11,
  instructor_name: 'מדריכה משויכת',
  instructor_assignment_locked: true
};
const admin = {
  user: { role: 'admin' }, canEdit: true, canDirectEdit: true,
  canRequestEdit: true, canDeleteActivity: true
};

function render(activity, permissions = admin) {
  const html = activityWorkDrawerHtml(activity, { settings, ...permissions });
  const { document } = new JSDOM(`<aside class="ds-drawer"><div id="content">${html}</div></aside>`).window;
  const content = document.getElementById('content');
  applyActivityDrawerLayoutPipeline(content, settings);
  return content;
}

test('all current-year activity types offer exactly open and closed in the editing layout', () => {
  for (const activity_type of ['course', 'after_school', 'workshop', 'tour', 'escape_room']) {
    for (const [status, selected] of [['פתוח', 'פתוח'], ['סגור', 'סגור'], ['בתהליך', 'פתוח']]) {
      const drawer = render({ ...row, activity_type, status });
      const selector = drawer.querySelector('select[name="status"]');
      assert.deepEqual([...selector.options].map((option) => [option.value, option.text]), [
        ['פתוח', 'פתוח'], ['סגור', 'סגור']
      ]);
      assert.equal(selector.value, selected);
    }
  }
});

test('the admin sees the current instructor and opens the protected scheduling flow', () => {
  const drawer = render({ ...row, start_date: '2026-10-01', date_1: '2026-10-01', sessions: 1 }, { ...admin, canSchedule: true });
  assert.equal(drawer.querySelector('select[name="emp_id"]'), null);
  assert.equal(drawer.querySelector('[data-current-instructor="1"]').textContent, row.instructor_name);
  assert.ok(drawer.querySelector('[data-open-activity-scheduling]'));
  assert.deepEqual([...drawer.querySelectorAll('.activity-drawer__edit-actions button')].map((button) => button.textContent.trim()), [
    'שמור', 'ביטול', 'בקשת מחיקה', 'מחיקת פעילות'
  ]);
});

test('approval-only editing preserves the current instructor and request actions', () => {
  const drawer = render(row, { user: { role: 'activities_manager' }, canEdit: true, canRequestEdit: true });
  assert.equal(drawer.querySelector('select[name="emp_id"]'), null);
  assert.equal(drawer.querySelector('[data-current-instructor="1"]').textContent, row.instructor_name);
  assert.deepEqual([...drawer.querySelectorAll('.activity-drawer__edit-actions button')].map((button) => button.textContent.trim()), [
    'שליחת בקשת עריכה לאישור', 'ביטול'
  ]);
});

test('a direct editor without direct delete has no deletion actions', () => {
  const drawer = render(row, { user: { role: 'business_development_manager' }, canEdit: true, canDirectEdit: true });
  assert.equal(drawer.querySelector('select[name="emp_id"]'), null);
  assert.equal(drawer.querySelector('[data-action="request-delete"]'), null);
  assert.equal(drawer.querySelector('[data-action="delete-activity"]'), null);
});

test('historical activities stay read-only even for a fully authorized admin', () => {
  for (const activity_season of ['regular', 'summer_2026']) {
    const drawer = render({ ...row, activity_season });
    assert.equal(drawer.querySelector('[data-action="start-edit"], [data-action="request-delete"], [data-action="delete-activity"]'), null);
  }
});
