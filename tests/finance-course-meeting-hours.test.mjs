import test from 'node:test';
import assert from 'node:assert/strict';
import { COURSE_MEETING_HOURS, courseMeetingHours, coursePriceFromRate, gefenSlotGross } from '../frontend/src/course-hourly-pricing.js';
import { completionPayload, financeBillingCompletionEditorHtml, syncCompletionForm } from '../frontend/src/screens/finance-billing-completion.js';
import { JSDOM } from 'jsdom';

test('course meeting hours default to 1.5 and accept activity overrides', () => {
  assert.equal(COURSE_MEETING_HOURS, 1.5);
  assert.equal(courseMeetingHours(undefined), 1.5);
  assert.equal(courseMeetingHours(2), 2);
  assert.equal(courseMeetingHours(0), 1.5);
  assert.equal(coursePriceFromRate(500, 10), 7500);
  assert.equal(coursePriceFromRate(500, 10, 2), 10000);
  assert.deepEqual([1, 2, 3].map((i) => gefenSlotGross(500, 10000, i, 2)), [1000, 1000, 1000]);
});

test('billing completion editor exposes meeting hours and recalculates with them', () => {
  const editor = {
    row_id: 'ACT-d18c3eaa-e3fa-4d4f-ad9b-e293b4781d12',
    activity_type: 'course',
    name: 'ביומימיקרי לחטיבה',
    school: 'דרכא רמון',
    sessions: 10,
    price: 10000,
    rate: 500,
    meeting_hours: 2,
    allocations: [{ id: 'g', name: 'גפן', amount: 10000 }],
    funding_options: [{ id: 'g', name: 'גפן' }],
    dates: {}
  };
  const html = financeBillingCompletionEditorHtml(editor);
  assert.match(html, /name="meeting_hours"[^>]*value="2"/);
  assert.match(html, /שעות לחיוב למפגש/);
  assert.doesNotMatch(html, /מחיר לפי 1\.5 שעות למפגש/);

  const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
  const form = dom.window.document.querySelector('[data-finance-completion-form]');
  form.querySelector('[data-completion-funder]').checked = true;
  form.elements.namedItem('meeting_hours').value = '2';
  form.elements.namedItem('rate').value = '500';
  form.elements.namedItem('sessions').value = '10';
  syncCompletionForm(form, true);
  assert.equal(form.elements.namedItem('price').value, '10000');
  assert.match(form.querySelector('[data-finance-completion-calculated]').textContent, /10,000/);
  const payload = completionPayload(form, editor);
  assert.equal(Number(payload.meeting_hours), 2);
  assert.equal(Number(payload.rate), 500);
  assert.equal(Number(payload.sessions), 10);
  assert.equal(Number(payload.price), 10000);
  dom.window.close();
});
