import { escapeHtml } from './shared/html.js';
import { meetingClock } from '../meeting-clock.js';

const slots = Array.from({ length: 35 }, (_, i) => 'date_' + (i + 1));
const day = value => String(value || '').slice(0, 10);
const time = value => String(value || '').slice(0, 5);

export function correctionEditor(group) {
  const activity = group.activity;
  const requested = Object.fromEntries(group.fields.map(f => [f.field_name, f.new_value]));
  const proposed = { ...activity, ...requested };
  const snapshot = Object.fromEntries([...slots, 'start_time','end_time','start_date','end_date','meeting_time_overrides']
    .map(k => [k, k === 'meeting_time_overrides' ? (activity[k] ?? {}) : (activity[k] === '' ? null : (activity[k] ?? null))]));
  const input = (key, label, value, type = 'date') =>
    `<label>${label} <input required type="${type}" data-key="${key}" value="${escapeHtml(value)}"></label>`;
  const rows = slots.filter(k => proposed[k]).map(k => {
    const date = day(proposed[k]);
    const clock = meetingClock(proposed, date);
    return `<div data-slot="${k}">
      ${input(k, 'מפגש ' + k.slice(5), date)}
      ${input('start_time','התחלה', time(clock.start_time),'time')}
      ${input('end_time','סיום', time(clock.end_time),'time')}
    </div>`;
  });
  if (!rows.length) return '';
  const bounds = ['start_date','end_date','start_time','end_time'].filter(k => k in requested)
    .map(k => input(k, {start_date:'תחילת פעילות',end_date:'סיום פעילות',start_time:'שעת התחלה לכל הסדרה',end_time:'שעת סיום לכל הסדרה'}[k],
      k.endsWith('time') ? time(proposed[k]) : day(proposed[k]), k.endsWith('time') ? 'time' : 'date'));
  return `<details data-correction data-snapshot="${escapeHtml(JSON.stringify(snapshot))}">
    <summary>עריכת הבקשה לפני אישור</summary>
    <p>שינוי שעות בשורת מפגש חל רק עליו. התיקון יישמר עם האישור גם אם התיבה סגורה.</p>
    <fieldset>${bounds.join(' ')}${rows.join('')}
    <button type="button" data-undo>ביטול התיקונים</button></fieldset>
    <output aria-live="polite"></output></details>`;
}

export function readCorrection(editor) {
  if (!editor) return null;
  const fields = {}, times = {};
  for (const input of editor.querySelectorAll('input')) {
    if (input.value === input.defaultValue) continue;
    const row = input.closest('[data-slot]');
    if (row && input.type === 'time') {
      const [start, end] = row.querySelectorAll('input[type=time]');
      times[row.dataset.slot] = { start_time: start.value, end_time: end.value };
    } else fields[input.dataset.key] = input.value;
  }
  if (!Object.keys(fields).length && !Object.keys(times).length) return null;
  return { fields, times, snapshot: JSON.parse(editor.dataset.snapshot) };
}

export function bindCorrection(editor, preview, reset, describe) {
  let revision = 0, timer;
  const output = editor.querySelector('output');
  const change = event => {
    reset();
    const version = ++revision;
    clearTimeout(timer);
    const input = event.target;
    const last = [...editor.querySelectorAll('[data-slot] input[type=date]')].at(-1);
    const end = editor.querySelector('[data-key=end_date]');
    if (input === last && end && end.value === (last.dataset.previous || last.defaultValue)) end.value = last.value;
    if (input === last) last.dataset.previous = last.value;
    const correction = readCorrection(editor);
    output.textContent = correction ? 'בודק את השיבוץ…' : '';
    if (!correction) return;
    timer = setTimeout(async () => {
      try {
        await preview(correction);
        if (version === revision) output.textContent = 'בדיקת השיבוץ עברה בהצלחה';
      } catch (error) {
        if (version === revision) output.textContent = describe(error);
      }
    }, 300);
  };
  editor.addEventListener('input', change);
  editor.querySelector('[data-undo]').onclick = event => {
    for (const input of editor.querySelectorAll('input')) {
      input.value = input.defaultValue;
      delete input.dataset.previous;
    }
    change(event);
  };
}
