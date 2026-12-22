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
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem' }).format(new Date());
  const pairDays = new Set(slots.map(k => day(proposed[k])).filter((d,i,days) => d && days.indexOf(d)!==i));
  const rows = slots.filter(k => proposed[k]).map(k => {
    const date = day(proposed[k]);
    const past = activity[k] && day(activity[k]) < today && day(activity[k]) === date;
    const double = pairDays.has(date);
    const number = Number(k.slice(5));
    const changedPair = double && slots.some(key => day(proposed[key]) === date && day(activity[key]) !== date);
    const needsHours = changedPair && !activity.meeting_time_overrides?.[date]?.by_slot?.[number];
    const clock = needsHours ? {} : meetingClock(proposed, day(activity[k]), {meeting_no:number});
    const original = meetingClock(activity, day(activity[k]), {meeting_no:number});
    const cell = (key, value, before, type) => {
      const changed = value !== before;
      return `<td><input aria-label="${{date:'תאריך',start_time:'התחלה',end_time:'סיום'}[type === 'date' ? type : key]} למפגש ${k.slice(5)}"
        type="${type}" data-key="${key}" value="${escapeHtml(value)}" required
        ${changed ? 'data-requested' : ''} ${past && (type === 'date' || !needsHours) ? 'disabled' : ''}
        ${type === 'date' && date >= today ? 'min="' + today + '"' : ''}></td>`;
    };
    return `<tr data-slot="${k}" ${past && !needsHours ? 'data-past hidden' : ''}>
      <th scope="row">${k.slice(5)}<span data-pair ${double ? '' : 'hidden'}> · מפגש כפול</span></th>
      ${cell(k,date,day(activity[k]),'date')}
      ${cell('start_time',time(clock.start_time),time(original.start_time),'time')}
      ${cell('end_time',time(clock.end_time),time(original.end_time),'time')}
    </tr>`;
  });
  if (!rows.length) return '';
  const bounds = ['start_date','end_date','start_time','end_time'].filter(k => k in requested)
    .map(k => input(k, {start_date:'תחילת פעילות',end_date:'סיום פעילות',start_time:'שעת התחלה לכל הסדרה',end_time:'שעת סיום לכל הסדרה'}[k],
      k.endsWith('time') ? time(proposed[k]) : day(proposed[k]), k.endsWith('time') ? 'time' : 'date'));
  return `<details data-correction data-snapshot="${escapeHtml(JSON.stringify(snapshot))}">
    <summary>עריכת הבקשה לפני אישור</summary>
    <p>שינוי שעות בשורת מפגש חל רק עליו. התיקון יישמר עם האישור גם אם התיבה סגורה.</p>
    <p data-pair-hint ${pairDays.size ? '' : 'hidden'}>יש להזין שעת התחלה וסיום לשני המפגשים לפי סדרם. הגדלת הכמות מחייבת אימות רכישה.</p>
    <fieldset>${bounds.join(' ')}
    ${rows.some(row => row.includes('data-past')) ? '<button type="button" data-history aria-expanded="false">הצגת מפגשי עבר לקריאה בלבד</button>' : ''}
    <div class="review-scroll"><table><thead><tr><th>מפגש</th><th>תאריך</th><th>התחלה</th><th>סיום</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>
    <button type="button" data-undo>ביטול התיקונים</button></fieldset>
    <output aria-live="polite"></output></details>`;
}

function meetingGroups(editor) {
  const groups = new Map();
  for (const date of editor.querySelectorAll('[data-slot] input[type=date]')) {
    if (!date.value) continue;
    if (!groups.has(date.value)) groups.set(date.value, []);
    groups.get(date.value).push(date.closest('[data-slot]'));
  }
  return groups;
}

export function missingPairClock(editor) {
  for (const rows of meetingGroups(editor).values()) {
    if (rows.length < 2) continue;
    for (const row of rows) {
      const missing = row.querySelector('input[type=time]:enabled:invalid');
      if (missing) return missing;
    }
  }
  return null;
}

export function readCorrection(editor) {
  if (!editor) return null;
  const fields = {}, times = {};
  for (const input of editor.querySelectorAll('input')) {
    if (input.disabled || (input.value === input.defaultValue && !input.dataset.confirmed)) continue;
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
  let revision = 0, timer, controller, queued;
  async function drain() {
    if (controller || !queued) return;
    const { correction, version } = queued;
    queued = null;
    controller = new AbortController();
    try {
      await preview(correction, controller.signal);
      if (version === revision) output.textContent = 'בדיקת השיבוץ עברה בהצלחה';
    } catch (error) {
      if (version === revision) output.textContent = describe(error);
    } finally {
      controller = null;
      if (queued) void drain();
    }
  }
  const output = editor.querySelector('output');
  const history = editor.querySelector('[data-history]');
  if (history) history.onclick = () => {
    const show = history.getAttribute('aria-expanded') !== 'true';
    history.setAttribute('aria-expanded', String(show));
    history.textContent = show ? 'הסתרת מפגשי עבר' : 'הצגת מפגשי עבר לקריאה בלבד';
    editor.querySelectorAll('[data-past]').forEach(row => { row.hidden = !show; });
  };
  const change = event => {
    reset();
    const version = ++revision;
    clearTimeout(timer);
    queued = null;
    const input = event.target;
    if (input.type === 'time' && input.closest('[data-slot]')) input.dataset.confirmed = 'true';
    const last = [...editor.querySelectorAll('[data-slot] input[type=date]')].at(-1);
    const end = editor.querySelector('[data-key=end_date]');
    if (input === last && end && end.value === (last.dataset.previous || last.defaultValue)) end.value = last.value;
    if (input === last) last.dataset.previous = last.value;
    if (input.type === 'date' || input.hasAttribute('data-undo')) {
      let paired = false;
      for (const rows of meetingGroups(editor).values()) {
        const pair = rows.length > 1;
        paired ||= pair;
        const moved = rows.some(row => {
          const date = row.querySelector('input[type=date]');
          return date.value !== date.defaultValue;
        });
        for (const row of rows) {
          row.querySelector('[data-pair]').hidden = !pair;
          for (const clock of row.querySelectorAll('input[type=time]:enabled')) {
            if (!clock.dataset.confirmed) clock.value = pair && moved ? '' : clock.defaultValue;
          }
        }
      }
      editor.querySelector('[data-pair-hint]').hidden = !paired;
    }
    for (const field of editor.querySelectorAll('input')) {
      field.toggleAttribute('data-edited', field.value !== field.defaultValue);
    }
    if (missingPairClock(editor)) {
      output.textContent = 'יש להשלים את שעות המפגשים לפני הבדיקה.';
      return;
    }
    const correction = readCorrection(editor);
    output.textContent = correction ? 'בודק את השיבוץ…' : '';
    if (!correction) return;
    timer = setTimeout(() => {
      queued = { correction, version };
      void drain();
    }, 300);
  };
  editor.addEventListener('input', change);
  editor.querySelector('[data-undo]').onclick = event => {
    for (const input of editor.querySelectorAll('input')) {
      input.value = input.defaultValue;
      delete input.dataset.previous;
      delete input.dataset.confirmed;
    }
    change(event);
  };
  return () => {
    revision++;
    clearTimeout(timer);
    queued = null;
    controller?.abort();
    output.textContent = '';
  };
}

// Ask for clocks only when an edit creates a pair. Reuse the review editor's
// numbered inputs and snapshot so the server can revalidate under lock.
export async function directPairHours(activity, values) {
  const proposed = { ...activity, ...values };
  const pairs = slots.filter(k => proposed[k] && slots.some(other =>
    other !== k && proposed[other] === proposed[k]
    && (activity[k] !== proposed[k] || activity[other] !== proposed[other])));
  if (!pairs.length) return undefined;
  const dialog = document.createElement('dialog');
  dialog.dir = 'rtl';
  const fields = Object.entries(values).map(([field_name,new_value]) => ({ field_name,new_value }));
  dialog.innerHTML = `<form method="dialog"><h2>שעות למפגש כפול</h2>
    ${correctionEditor({activity,fields})}
    <button value="save">שמירה</button>
    <button value="cancel" formnovalidate>ביטול</button></form>`;
  const editor = dialog.querySelector('details');
  editor.open = true;
  editor.querySelectorAll('summary, p:not([data-pair-hint]), button, fieldset > label').forEach(el => el.remove());
  for (const row of editor.querySelectorAll('[data-slot]')) {
    if (!pairs.includes(row.dataset.slot)) { row.remove(); continue; }
    row.querySelector('input[type=date]').disabled = true;
    for (const input of row.querySelectorAll('input[type=time]')) input.dataset.confirmed = 'yes';
  }
  document.body.append(dialog);
  try {
    const closed = new Promise(resolve => dialog.addEventListener('close', resolve, {once:true}));
    dialog.showModal();
    await closed;
    if (dialog.returnValue !== 'save') throw new Error('activity_save_cancelled');
    return readCorrection(editor);
  } finally { dialog.remove(); }
}
