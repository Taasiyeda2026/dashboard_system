import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

import { bindInstructorConstraintsModal, bindInstructorMatchingModal, instructorsScreen, systemAuthorityOptionsFromSettings } from '../frontend/src/screens/instructors.js';
import { constraintsForm, matchingForm, profileHtml } from '../frontend/src/screens/instructor-workspace-ui.js';
import { formatDateDots, formatTimeRangeShort } from '../frontend/src/screens/shared/format-date.js';

function rows() {
  return [
    {
      emp_id: '1500', full_name: 'מדריך משובץ', active: 'yes', address: 'תל אביב',
      programs_count: 1, one_day_count: 0, has_activity_stats: true, activity_type_counts: { course: 1 }
    },
    {
      emp_id: '1501', full_name: 'מדריך לא משובץ', active: 'yes', address: '',
      programs_count: 0, one_day_count: 0, has_activity_stats: false, activity_type_counts: {}
    },
    {
      emp_id: '1502', full_name: 'מדריך לא פעיל', active: 'no', address: 'חיפה',
      programs_count: 0, one_day_count: 0, has_activity_stats: false, activity_type_counts: {}
    }
  ];
}

test('desktop instructor list uses compact density without changing tablet/mobile breakpoints', () => {
  const source = readFileSync(new URL('../frontend/src/screens/instructors.js', import.meta.url), 'utf8');
  assert.match(source, /@media\(min-width:901px\)\{/);
  assert.match(source, /\.instructors-workspace-grid\{gap:10px\}/);
  assert.match(source, /\.instructor-card-shell\{min-height:78px\}/);
  assert.match(source, /\.instructor-card\{min-height:78px;gap:3px;padding:9px 9px\}/);
  assert.match(source, /@media\(max-width:900px\)\{\.instructors-workspace-grid\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)\}\}/);
});

test('unified instructors screen includes active assigned and unassigned instructors', () => {
  const state = {};
  const html = instructorsScreen.render({ rows: rows(), scheduling: { loaded: true } }, { state });
  assert.match(html, /מדריך משובץ/);
  assert.match(html, /מדריך לא משובץ/);
  assert.doesNotMatch(html, /מדריך לא פעיל/);
  assert.match(html, /2 מדריכים פעילים עם פרטים חסרים/);
  assert.match(html, /מדריך לא משובץ[\s\S]*חסר: כתובת/);
});

test('retired assignment filter state does not hide active instructors', () => {
  const state = { instructorsWorkspace: { q: '', active: 'yes', assignment: 'unassigned' } };
  const html = instructorsScreen.render({ rows: rows(), scheduling: { loaded: true } }, { state });
  assert.match(html, /מדריך משובץ/);
  assert.match(html, /מדריך לא משובץ/);
});

test('constraints edit action is rendered only when editing is allowed', () => {
  const row = { ...rows()[0], availability_rules: [], availability_exceptions: [], scheduling_profile: null, mobile: '0500000000' };
  const editable = profileHtml(row, [], true, true);
  const readonly = profileHtml(row, [], false, true);
  assert.match(editable, /data-edit-instructor-constraints/);
  assert.match(editable, /data-edit-instructor-contact/);
  assert.doesNotMatch(readonly, /data-edit-instructor-constraints/);
  assert.doesNotMatch(readonly, /data-edit-instructor-contact/);
});

test('bonus terms section renders only when admin terms are supplied', () => {
  const row = { ...rows()[0], availability_rules: [], availability_exceptions: [], scheduling_profile: null };
  assert.doesNotMatch(profileHtml(row, [], true, true), /בונוס|data-edit-instructor-bonus/);
  const dom = new JSDOM(profileHtml(row, [], false, true, [], { mid_eligible: true, mid_amount: 300, end_eligible: false, end_amount: null }));
  const text = dom.window.document.body.textContent.replace(/\s+/g, ' ');
  assert.ok(dom.window.document.querySelector('[data-edit-instructor-bonus]'));
  assert.match(text, /בונוס אמצע קורס\s*₪300/);
  assert.match(text, /בונוס סיום קורס\s*לא זכאי/);
});

test('profile body omits the identity status area while preserving warnings, sections and actions', () => {
  const incomplete = {
    ...rows()[1], availability_rules: [{ weekday: 0, available: true, start_time: '13:30:00', end_time: '15:00:00' }],
    scheduling_profile: { gender: 'male', instruction_languages: ['he', 'ar'] }
  };
  const dom = new JSDOM(profileHtml(incomplete, [], true, true));
  const body = dom.window.document.body;
  assert.equal(body.querySelector('.instructor-profile__identity'), null);
  assert.equal(body.querySelector('[data-instructor-status-line]'), null);
  assert.doesNotMatch(body.textContent, /(^|\s)פעיל(?=\s|$)/u);
  assert.doesNotMatch(body.textContent, /לא משובץ|פרופיל שיבוץ מלא/);
  assert.match(body.querySelector('.scheduling-warning')?.textContent || '', /חסר להשלמה/);
  assert.ok(body.querySelector('[data-edit-instructor-contact]'));
  assert.ok(body.querySelector('[data-edit-instructor-constraints]'));
  assert.ok(body.querySelector('[data-edit-instructor-matching]'));
  assert.deepEqual([...body.querySelectorAll('h3')].map((heading) => heading.textContent.trim()), [
    'פרטי מדריך', 'זמינות ואילוצים', 'התאמה לשיבוץ', 'פעילויות פעילות ועתידיות 0'
  ]);
  dom.window.close();
});

test('matching languages and scheduling times keep their display labels and RTL-safe formatting', () => {
  const matching = new JSDOM(matchingForm({ scheduling_profile: {} }));
  assert.deepEqual([...matching.window.document.querySelectorAll('[name="language"]')].map((input) => input.nextElementSibling.textContent), ['עברית', 'ערבית']);
  assert.equal(formatTimeRangeShort('13:30:00', '15:00:00'), '13:30–15:00');
  assert.equal(formatDateDots('2026-11-02'), '02.11.2026');
  const schedulingSource = readFileSync(new URL('../frontend/src/screens/instructor-scheduling-workflow.js', import.meta.url), 'utf8');
  assert.match(schedulingSource, /class="scheduling-time-range" dir="ltr"/);
  matching.window.close();
});

test('profile opens from every card without requiring an existing assignment', async () => {
  const dom = new JSDOM('<!doctype html><html><body><main id="root"></main></body></html>', { url: 'http://localhost/' });
  const saved = { window: globalThis.window, document: globalThis.document, Element: globalThis.Element, HTMLElement: globalThis.HTMLElement, requestAnimationFrame: globalThis.requestAnimationFrame };
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.Element = dom.window.Element;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.requestAnimationFrame = (callback) => callback();
  try {
    const root = document.getElementById('root');
    const state = { instructorsWorkspace: { q: '', active: 'yes', assignment: '' }, user: { role: 'admin' } };
    const data = { rows: rows(), detail_rows: [], scheduling: { loaded: true }, _schedulingLoaded: true };
    root.innerHTML = instructorsScreen.render(data, { state });
    let opened = 0;
    let drawerTitle = '';
    instructorsScreen.bind({
      root, data, state, rerender: () => {}, api: {},
      ui: { openDrawer: ({ title }) => { opened += 1; drawerTitle = title; }, closeDrawer: () => {} }
    });
    root.querySelector('[data-instructor-profile="1501"]').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(opened, 1);
    assert.equal(drawerTitle, 'מדריך לא משובץ | 1501');
  } finally {
    Object.assign(globalThis, saved);
    dom.window.close();
  }
});

test('matching modal shows profile matching fields including blocked authorities and saves without deleting existing profile data', async () => {
  const row = {
    emp_id: '1500',
    scheduling_profile: {
      gender: 'female', instruction_languages: ['he'], education_levels: ['elementary'],
      default_start_time: '09:00', default_end_time: '13:00', friday_allowed: true,
      course_restriction_mode: 'allow_only', course_ids: ['c1'], blocked_authorities: ['נתניה'], blocked_schools: ['s1'], matching_note: 'קיים'
    }
  };
  const dom = new JSDOM(`<section class="ds-modal ds-modal--instructor-matching"><div class="ds-modal__content">${matchingForm(row, { authorities: [{ value: 'נתניה', label: 'נתניה' }, { value: 'חדרה', label: 'חדרה' }] })}</div><footer class="ds-modal__footer"><button data-save-instructor-matching>שמירה</button></footer></section>`);
  const saved = { window: globalThis.window, document: globalThis.document, Element: globalThis.Element };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, Element: dom.window.Element });
  try {
    const modal = document.querySelector('.ds-modal');
    let calls = 0;
    let payload;
    bindInstructorMatchingModal(modal, { row, saveProfile: async (value) => { calls += 1; payload = value; }, onSuccess: () => {} });
    bindInstructorMatchingModal(modal, { row, saveProfile: async () => { calls += 10; } });
    assert.match(modal.textContent, /רשויות חסומות/);
    assert.doesNotMatch(modal.textContent, /הגבלת קורסים|התאמה לקורסים|בתי ספר חסומים|קורסים מותרים/);
    assert.equal(modal.querySelector('[name="course_restriction_mode"]'), null);
    const save = modal.querySelector('[data-save-instructor-matching]');
    save.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(calls, 1);
    assert.equal(payload.default_start_time, '09:00');
    assert.equal(payload.friday_allowed, true);
    assert.deepEqual(payload.course_ids, ['c1']);
    assert.deepEqual(payload.blocked_authorities, ['נתניה']);
    assert.deepEqual(payload.blocked_schools, ['s1']);
    assert.equal(payload.matching_note, 'קיים');
  } finally {
    Object.assign(globalThis, saved);
    dom.window.close();
  }
});

test('matching modal keeps entered values and re-enables save after a failure', async () => {
  const dom = new JSDOM(`<section class="ds-modal"><div class="ds-modal__content">${matchingForm({ scheduling_profile: {} }, {})}</div><footer class="ds-modal__footer"><button data-save-instructor-matching>שמירה</button></footer></section>`);
  const saved = { window: globalThis.window, document: globalThis.document, Element: globalThis.Element };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, Element: dom.window.Element });
  try {
    const modal = document.querySelector('.ds-modal');
    bindInstructorMatchingModal(modal, { row: { emp_id: '1', scheduling_profile: {} }, saveProfile: async () => { throw new Error('תקלה זמנית'); } });
    modal.querySelector('[name="matching_note"]').value = 'לא למחוק';
    modal.querySelector('[data-save-instructor-matching]').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(modal.querySelector('[name="matching_note"]').value, 'לא למחוק');
    assert.equal(modal.querySelector('[data-save-instructor-matching]').disabled, false);
    assert.match(modal.querySelector('[data-matching-status]').textContent, /תקלה זמנית/);
  } finally {
    Object.assign(globalThis, saved);
    dom.window.close();
  }
});

test('systemAuthorityOptionsFromSettings uses catalog dropdown_options not activity rows', () => {
  const options = systemAuthorityOptionsFromSettings({
    dropdown_options: {
      authority_records: [{ name: 'יבנה' }, { name: 'נתניה' }],
      authorities: ['חדרה', 'יבנה'],
      authority: ['אשדוד']
    }
  });
  assert.deepEqual(options.map((item) => item.value).sort((a, b) => a.localeCompare(b, 'he')), ['אשדוד', 'חדרה', 'יבנה', 'נתניה']);
  assert.equal(systemAuthorityOptionsFromSettings({}).length, 0);
});

test('blocked authorities picker adds catalog names including יבנה, rejects unknown, removes chips, and saves both', async () => {
  const row = { emp_id: '1500', scheduling_profile: { blocked_authorities: [] } };
  const catalogAuthorities = [
    { value: 'נתניה', label: 'נתניה' },
    { value: 'יבנה', label: 'יבנה' },
    { value: 'חדרה', label: 'חדרה' }
  ];
  const dom = new JSDOM(`<section class="ds-modal ds-modal--instructor-matching"><div class="ds-modal__content">${matchingForm(row, { authorities: catalogAuthorities })}</div><footer class="ds-modal__footer"><button data-save-instructor-matching>שמירה</button></footer></section>`);
  const saved = { window: globalThis.window, document: globalThis.document, Element: globalThis.Element };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, Element: dom.window.Element });
  try {
    const modal = document.querySelector('.ds-modal');
    let payload;
    bindInstructorMatchingModal(modal, {
      row,
      saveProfile: async (value) => { payload = value; },
      onSuccess: () => {}
    });
    const search = modal.querySelector('[data-blocked-authority-search]');
    const status = modal.querySelector('[data-matching-status]');
    const valueInput = modal.querySelector('[data-blocked-authorities-value]');

    // Authority in catalog but not assumed present in detail_rows — still selectable.
    search.value = 'יבנה';
    search.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.match(modal.querySelector('[data-blocked-authority-chips]').textContent, /יבנה/);
    assert.match(valueInput.value, /יבנה/);
    assert.equal(status.hidden, true);

    // Second catalog authority.
    search.value = 'נתניה';
    search.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    assert.match(modal.querySelector('[data-blocked-authority-chips]').textContent, /יבנה/);
    assert.match(modal.querySelector('[data-blocked-authority-chips]').textContent, /נתניה/);

    // Unknown free-text — clear message, no chip added.
    search.value = 'רשות שלא קיימת בכלל';
    search.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    assert.match(status.textContent, /הרשות לא נמצאה ברשימת הרשויות/);
    assert.equal(status.hidden, false);
    assert.doesNotMatch(valueInput.value, /רשות שלא קיימת בכלל/);

    // Remove one chip.
    modal.querySelector('[data-remove-blocked-authority="יבנה"]').click();
    assert.doesNotMatch(modal.querySelector('[data-blocked-authority-chips]').textContent, /יבנה/);
    assert.match(modal.querySelector('[data-blocked-authority-chips]').textContent, /נתניה/);

    // Re-add יבנה so both are saved together.
    search.value = 'יבנה';
    search.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    modal.querySelector('[data-save-instructor-matching]').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(payload.blocked_authorities.sort((a, b) => a.localeCompare(b, 'he')), ['יבנה', 'נתניה']);
  } finally {
    Object.assign(globalThis, saved);
    dom.window.close();
  }
});

test('matching form datalist includes catalog authorities even when profile has none selected', () => {
  const html = matchingForm({ scheduling_profile: {} }, {
    authorities: [{ value: 'יבנה', label: 'יבנה' }, { value: 'ראשון לציון', label: 'ראשון לציון' }]
  });
  assert.match(html, /id="instructor-blocked-authority-options"/);
  assert.match(html, /value="יבנה"/);
  assert.match(html, /value="ראשון לציון"/);
});

test('reopened matching form renders saved blocked authority chips', () => {
  const html = matchingForm({
    scheduling_profile: { blocked_authorities: ['יבנה', 'נתניה'] }
  }, { authorities: [{ value: 'יבנה' }, { value: 'נתניה' }, { value: 'חדרה' }] });
  assert.match(html, /data-blocked-authority-chip="יבנה"/);
  assert.match(html, /data-blocked-authority-chip="נתניה"/);
  assert.match(html, /name="blocked_authorities"[^>]*value="יבנה\u001fנתניה"/);
});

test('openMatching builds authorities from system catalog helper not detail_rows', () => {
  const source = readFileSync(new URL('../frontend/src/screens/instructors.js', import.meta.url), 'utf8');
  assert.match(source, /systemAuthorityOptionsFromSettings\(state\?\.clientSettings\)/);
  assert.match(source, /ensureSchoolAuthorityCatalogInState\(state\)/);
  assert.doesNotMatch(source, /authorities:\s*uniqueOptions\(activityRows\.map/);
});

function constraintsModal(row) {
  return new JSDOM(`<section class="ds-modal ds-modal--instructor-constraints"><div class="ds-modal__content">${constraintsForm(row)}</div><footer class="ds-modal__footer"><button data-ui-close-modal>סגירה</button><button data-save-instructor-constraints>שמירת זמינות</button></footer></section>`);
}

test('constraints footer saves only explicitly selected day/hour availability', async () => {
  const row = { emp_id: '1500', scheduling_profile: { gender: 'female', instruction_languages: ['he'] }, availability_rules: [], availability_exceptions: [] };
  const dom = constraintsModal(row);
  let profileCalls = 0;
  let rulesCalls = 0;
  let profilePayload;
  let rulesPayload;
  let successCalls = 0;
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  try {
    const modal = dom.window.document.querySelector('.ds-modal');
    const options = { row, saveProfile: async (payload) => { profileCalls += 1; profilePayload = payload; await pending; }, saveWeeklyRules: async (_empId, rules) => { rulesCalls += 1; rulesPayload = rules; }, onSuccess: () => { successCalls += 1; } };
    bindInstructorConstraintsModal(modal, options);
    bindInstructorConstraintsModal(modal, options);
    assert.ok(modal.querySelector('.ds-modal__footer [data-save-instructor-constraints]'));
    assert.equal(modal.querySelector('[name="default_start_time"]'), null);
    assert.equal(modal.querySelector('[name="default_end_time"]'), null);
    assert.equal(modal.querySelector('[name="friday_allowed"]'), null);

    const tuesday = modal.querySelector('[data-weekday-row="2"]');
    assert.equal(tuesday.querySelector('[name="start_time"]').disabled, true);
    tuesday.querySelector('[name="available"]').click();
    assert.equal(tuesday.querySelector('[name="start_time"]').disabled, false);
    tuesday.querySelector('[name="start_time"]').value = '09:00';
    tuesday.querySelector('[name="end_time"]').value = '14:30';

    const saturday = modal.querySelector('[data-weekday-row="6"]');
    saturday.querySelector('[name="available"]').click();
    saturday.querySelector('[name="start_time"]').value = '08:30';
    saturday.querySelector('[name="end_time"]').value = '13:00';

    const save = modal.querySelector('[data-save-instructor-constraints]');
    save.click();
    save.click();
    assert.equal(profileCalls, 1);
    assert.equal(rulesCalls, 1);
    assert.equal(save.disabled, true);
    assert.equal(save.textContent, 'שומר...');
    assert.equal(save.getAttribute('aria-busy'), 'true');
    assert.equal(rulesPayload.length, 7);
    assert.deepEqual(rulesPayload.map((rule) => rule.weekday), [0, 1, 2, 3, 4, 5, 6]);
    assert.equal(rulesPayload.find((rule) => rule.weekday === 2).available, true);
    assert.equal(rulesPayload.find((rule) => rule.weekday === 2).start_time, '09:00');
    assert.equal(rulesPayload.find((rule) => rule.weekday === 2).end_time, '14:30');
    assert.equal(rulesPayload.find((rule) => rule.weekday === 6).available, true);
    assert.equal(rulesPayload.find((rule) => rule.weekday === 6).start_time, '08:30');
    assert.equal(rulesPayload.find((rule) => rule.weekday === 6).end_time, '13:00');
    assert.equal(profilePayload.gender, row.scheduling_profile.gender);
    assert.deepEqual(profilePayload.instruction_languages, row.scheduling_profile.instruction_languages);
    release();
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(successCalls, 1);
  } finally { dom.window.close(); }
});

test('constraints save failure preserves values and restores its footer button', async () => {
  const row = { emp_id: '1500', scheduling_profile: {}, availability_rules: [], availability_exceptions: [] };
  const dom = constraintsModal(row);
  try {
    const modal = dom.window.document.querySelector('.ds-modal');
    bindInstructorConstraintsModal(modal, { row, saveProfile: async () => { throw new Error('תקלה זמנית'); }, saveWeeklyRules: async () => {} });
    modal.querySelector('[name="notes"]').value = 'לא למחוק';
    const save = modal.querySelector('[data-save-instructor-constraints]');
    save.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(modal.querySelector('[name="notes"]').value, 'לא למחוק');
    assert.equal(save.disabled, false);
    assert.equal(save.textContent, 'שמירת זמינות');
    assert.equal(save.hasAttribute('aria-busy'), false);
    assert.match(modal.querySelector('[data-constraints-status]').textContent, /תקלה זמנית/);
    assert.ok(modal.isConnected);
  } finally { dom.window.close(); }
});

test('constraints exception add and delete actions remain connected', async () => {
  const row = { emp_id: '1500', scheduling_profile: {}, availability_rules: [], availability_exceptions: [{ id: 'ex-1', exception_date: '2026-08-02', available: false }] };
  const dom = constraintsModal(row);
  const actions = [];
  try {
    const modal = dom.window.document.querySelector('.ds-modal');
    bindInstructorConstraintsModal(modal, { row, saveProfile: async () => {}, saveWeeklyRules: async () => {}, saveException: async (payload) => { actions.push(['add', payload]); }, deleteException: async (id) => { actions.push(['delete', id]); }, onExceptionChange: async (action) => { actions.push(['refresh', action]); } });
    modal.querySelector('[name="exception_date"]').value = '2026-08-03';
    modal.querySelector('[data-add-availability-exception]').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    modal.querySelector('[data-delete-availability-exception]').click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(actions[0][0], 'add');
    assert.equal(actions[0][1].exception_date, '2026-08-03');
    assert.deepEqual(actions.slice(1), [['refresh', 'add'], ['delete', 'ex-1'], ['refresh', 'delete']]);
  } finally { dom.window.close(); }
});
