import { buildSubmissionAnswers } from './questionnaires.js';
import { withinLimit } from './final-answers.js';
import { detailRequiresYes, limitedAnswerText, withinWordLimit } from './questionnaire-112.js';
import { emptySyllabusSession } from './program-records.js';

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string' && !value.includes('\0');
const identifier = (value) => text(value) && value.trim() || Number.isSafeInteger(value);
const asciiDigits = (value) => String(value).replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) & 15));
const normalize = (value) => asciiDigits(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const onlyKeys = (value, keys) => record(value) && Object.keys(value).every((key) => keys.includes(key));

export function sameImportValue(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => sameImportValue(item, right[index]));
  }
  if (record(left) && record(right)) {
    return Object.keys(left).length === Object.keys(right).length
      && Object.keys(left).every((key) => Object.hasOwn(right, key) && sameImportValue(left[key], right[key]));
  }
  return false;
}

const SESSION_TEXT = ['age_stage', 'meeting_label', 'audience', 'topic', 'content', 'goals',
  'methods', 'skills_values', 'notes', 'catalog_item_number', 'catalog_item_url'];
const SESSION_NUMBERS = ['meeting_number', 'meeting_from', 'meeting_to', 'duration_minutes'];
const SESSION_SOURCE_TEXT = ['source', 'source_group_id'];
const SESSION_FLAGS = ['optional', 'catalog_only'];

export function chatImportInstructions(row) {
  const number = row?.payload?.number;
  const program = identifier(number) ? number : row?.id ?? 'מזהה תוכנית';
  const fields = (row ? buildSubmissionAnswers(row) : [])
    .filter((answer) => answer.code == null)
    .map(({ key, label, limit, choices, multi }) => {
      const type = multi ? 'מערך מחרוזות' : 'מחרוזת';
      return `- ${key} · ${label} · ${type}${limit ? ` · עד ${limit} תווים` : ''}${choices ? ` · ערכים מותרים ${JSON.stringify(choices)}` : ''}`;
    });
  const example = {
    version: 1, program,
    changes: [
      { basket: 112, question: '112.1', value: 'תשובה' },
      { field: 'details.summary', value: 'תקציר' },
      { field: 'syllabus', value: 'הערות לסילבוס' },
      { field: 'syllabus_sessions', value: [
        { age_stage: 'יסודי', meeting_number: 1, topic: 'פתיחה', content: 'תוכן בעברית' },
        { age_stage: 'المرحلة الإعدادية', meeting_number: 1, topic: 'مقدمة', content: 'محتوى اللقاء' }
      ] }
    ]
  };
  return `הכן מקבץ JSON אחד למכרז גפ״ן 2027 והחזר את ה־JSON בלבד. השתמש רק בנתונים שסופקו בשיחה. השמט דוגמאות ופריטים שלא התבקשו. שמור את שפת המקור בעברית או בערבית.
מבנה המקבץ:
${JSON.stringify(example, null, 2)}
כל מקבץ מיועד לתוכנית אחת. program הוא מספר גפ״ן, מזהה פנימי (למשל "p-new-arduino" לתוכנית בלי מספר), או שם מדויק וייחודי.
תשובה לשאלה: {"basket":112,"question":1,"value":"תשובה","extra":"טקסט משלים"}. מזהה שאלה מלא (למשל "112.1") יכול להישלח בלי basket. מספר שאלה מקומי דורש basket. extra הוא מחרוזת אופציונלית רק לשאלות שתומכות בטקסט משלים. לשדה מספרי אפשר לשלוח מספר או מחרוזת מספרית. לבחירה מרובה יש לשלוח מערך מחרוזות. השתמש בערכי הבחירה המקוריים. שאלות ושדות עיליים שלא נכללו לא ישתנו.
שדה טופס: {"field":"details.summary","value":"טקסט"}. המפתחות הנתמכים וסוג הערך:
${fields.join('\n')}
- syllabus_sessions · מערך מפגשים מלא. השתמש בו רק להחלפת הרשימה המלאה. יש לרשום מפגש נפרד לכל התאמה לשלב גיל, גם אם מספר המפגש זהה. אפשר לשייך למפגש קיים לפי id שנמסר מהדשבורד, או לפי שלב גיל ומספר מפגש עקביים כשהם מזהים אותו חד־משמעית. להשמטת מפגש מהרשימה יש משמעות של הסרה.
שדות מפגש:
- topic, content · מחרוזות חובה.
- ${SESSION_TEXT.filter((key) => !['topic', 'content'].includes(key)).join(', ')} · מחרוזות אופציונליות. catalog_item_url מקבל קישור http או https.
- ${SESSION_NUMBERS.join(', ')} · מספרים שלמים חיוביים אופציונליים. meeting_from ו־meeting_to מציינים טווח כולל.
- ${SESSION_FLAGS.join(', ')} · true או false, אופציונלי.
- id · מזהה מפגש קיים בלבד. ${SESSION_SOURCE_TEXT.join(', ')} · מחרוזות מקור אופציונליות. source_page · מספר עמוד שלם לא שלילי. הזן פרטי מקור רק אם סופקו. שדות אופציונליים שלא נשלחו במפגש קיים מזוהה נשמרים.`;
}

function syllabusRows(items, existing) {
  if (!Array.isArray(items) || !items.length) throw new Error('הסילבוס חייב לכלול רשימת מפגשים.');
  const ids = new Set();
  return items.map((item, index) => {
    if (!onlyKeys(item, ['id', ...SESSION_TEXT, ...SESSION_NUMBERS, ...SESSION_SOURCE_TEXT, ...SESSION_FLAGS, 'source_page'])
      || !text(item.topic) || !item.topic.trim() || !text(item.content) || !item.content.trim()
      || [...SESSION_TEXT, ...SESSION_SOURCE_TEXT].some((key) => Object.hasOwn(item, key) && !text(item[key]))
      || SESSION_NUMBERS.some((key) => Object.hasOwn(item, key) && (!Number.isSafeInteger(item[key]) || item[key] < 1))
      || SESSION_FLAGS.some((key) => Object.hasOwn(item, key) && typeof item[key] !== 'boolean')
      || (Object.hasOwn(item, 'source_page') && (!Number.isSafeInteger(item.source_page) || item.source_page < 0))
      || (item.catalog_item_url && !/^https?:\/\/[^\s]+$/i.test(item.catalog_item_url))) {
      throw new Error(`מפגש ${index + 1} בסילבוס אינו תקין.`);
    }
    const meeting = item.meeting_number ?? item.meeting_from;
    const matches = item.id !== undefined
      ? existing.filter((entry) => entry.id === item.id)
      : meeting === undefined ? [] : existing.filter((entry) =>
        normalize(entry.age_stage || 'כללי') === normalize(item.age_stage || 'כללי')
        && Number(entry.meeting_number || entry.meeting_from) === meeting);
    const original = matches[0];
    if (matches.length > 1 || (item.id !== undefined && (!text(item.id) || !original))
      || (original && ids.has(original))) {
      throw new Error(`זיהוי לא תקין או כפול של מפגש ${index + 1}. יש להשתמש במזהה המפגש הקיים.`);
    }
    const number = item.meeting_number ?? original?.meeting_number ?? item.meeting_from ?? index + 1;
    const sameMeeting = !original || item.meeting_number === undefined || Number(original.meeting_number) === number;
    const from = item.meeting_from ?? (sameMeeting ? Number(original?.meeting_from) || number : number);
    const sameStart = sameMeeting && (!original || item.meeting_from === undefined || Number(original.meeting_from || original.meeting_number) === from);
    const to = item.meeting_to ?? (sameStart ? Number(original?.meeting_to) || from : from);
    const sameRange = sameStart && (!original || item.meeting_to === undefined || Number(original.meeting_to || from) === to);
    if (to < from) throw new Error(`טווח לא תקין במפגש ${index + 1}.`);
    const next = {
      ...emptySyllabusSession(item.age_stage, number), ...original, ...item,
      meeting_number: number, meeting_from: from, meeting_to: to,
      meeting_label: item.meeting_label ?? (sameRange ? original?.meeting_label : undefined) ?? (from === to ? String(from) : `${from}–${to}`)
    };
    if (original) ids.add(original);
    return next;
  });
}

function valueFor(answer, item, before) {
  const type = answer.answer_type;
  const multi = type === 'multi_choice' || answer.multi === true;
  const extraAllowed = type === 'yes_no_text' || Boolean(answer.extra_text);
  const choices = answer.choices || (type === 'yes_no_text' ? ['כן', 'לא'] : null);
  const value = type === 'number' && text(item.value) ? asciiDigits(item.value).replace('٫', '.') : item.value;
  if (multi ? !Array.isArray(value) || !value.every(text) || new Set(value).size !== value.length
    : !text(value) && !(type === 'number' && Number.isFinite(value))) {
    throw new Error('סוג הערך אינו מתאים לשדה.');
  }
  if (type === 'number' && value !== '' && (String(value).trim() === '' || !Number.isFinite(Number(value)))) {
    throw new Error('יש להזין מספר תקין.');
  }
  if (choices && (multi ? value : value === '' ? [] : [value]).some((choice) => !choices.includes(choice))) {
    throw new Error('הערך אינו מופיע ברשימת הבחירה.');
  }
  if (Object.hasOwn(item, 'extra') && (!extraAllowed || !text(item.extra))) {
    throw new Error('השדה אינו מקבל טקסט משלים תקין.');
  }
  const extra = item.extra ?? before.extra ?? '';
  if (item.extra && detailRequiresYes(answer.code, answer.number) && value !== 'כן') {
    throw new Error('טקסט משלים אפשרי רק לתשובה כן.');
  }
  const limited = limitedAnswerText({ ...answer, value, answer: value, answer_extra: extra });
  if (!withinLimit(limited, answer.limit)) throw new Error(`חריגה ממגבלת ${answer.limit} תווים.`);
  if (!withinWordLimit(limited, answer.limit_words)) throw new Error(`חריגה ממגבלת ${answer.limit_words} מילים.`);
  return before.extra === undefined ? { value } : { value, extra };
}

export function prepareChatImport(input, rows) {
  if (input.length > 500000) throw new Error('המקבץ גדול מדי.');
  let packet;
  try {
    packet = JSON.parse(input.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'));
  } catch {
    throw new Error('יש להדביק מקבץ JSON תקין.');
  }
  if (!onlyKeys(packet, ['version', 'program', 'changes']) || packet.version !== 1
    || !identifier(packet.program) || !Array.isArray(packet.changes) || !packet.changes.length) {
    throw new Error('נדרשים version: 1, מזהה תוכנית ומערך changes שאינו ריק.');
  }
  const program = normalize(packet.program);
  const programs = rows.filter((row) => row.kind === 'program'
    && [row.id, row.payload?.number, row.title, row.payload?.details?.name].some((key) => normalize(key) === program));
  if (programs.length !== 1) throw new Error('התוכנית לא זוהתה באופן חד־משמעי. השתמשו במזהה או במספר מדויק.');
  const row = programs[0];
  const payload = row.payload || {};
  const answers = buildSubmissionAnswers(row);
  const seen = new Map();
  const entries = packet.changes.map((item, index) => {
    let label = `פריט ${index + 1}`;
    try {
      if (!onlyKeys(item, ['field', 'basket', 'question', 'value', 'extra']) || !Object.hasOwn(item, 'value')) {
        throw new Error('מבנה שינוי לא תקין.');
      }
      const hasField = Object.hasOwn(item, 'field');
      const hasQuestion = Object.hasOwn(item, 'question');
      if (hasField === hasQuestion || (hasField && (!identifier(item.field) || Object.hasOwn(item, 'basket')))
        || (hasQuestion && (!identifier(item.question) || (Object.hasOwn(item, 'basket') && !identifier(item.basket))))) {
        throw new Error('יש לציין שדה או מזהה שאלה.');
      }
      let key;
      let path;
      let before;
      let after;
      if (item.field === 'syllabus_sessions') {
        label = 'סילבוס · רשימת מפגשים מלאה';
        key = item.field;
        path = [key];
        const existing = Array.isArray(payload[key]) ? payload[key] : [];
        before = { value: existing };
        if (Object.hasOwn(item, 'extra')) throw new Error('הסילבוס אינו מקבל טקסט משלים.');
        if (Object.hasOwn(payload.final_answers || {}, 'syllabus')) throw new Error('הסילבוס כבר אושר.');
        after = { value: syllabusRows(item.value, existing) };
      } else {
        const matches = answers.filter((answer) => hasField
          ? answer.code == null && [answer.key, answer.question_id, answer.label]
            .some((value) => normalize(value) === normalize(item.field))
          : !answer.unmapped && (item.basket === undefined || normalize(answer.code) === normalize(item.basket))
            && (normalize(answer.question_id) === normalize(item.question)
              || (item.basket !== undefined && normalize(answer.number) === normalize(item.question))));
        if (matches.length !== 1) throw new Error('השדה או השאלה לא זוהו באופן חד־משמעי.');
        const answer = matches[0];
        key = answer.key;
        label = `${answer.code ? `${answer.code} · ${answer.question_id} · ` : ''}${answer.label}`;
        if (Object.hasOwn(payload.final_answers || {}, key)) throw new Error('התשובה כבר אושרה.');
        const parts = key.split('.');
        if (parts[0] === 'association') {
          path = ['associations', parts[1], 'questions', parts[2]];
          const question = payload.associations?.[parts[1]]?.questions?.[parts[2]];
          if (!question) throw new Error('השאלה אינה קיימת ברשומה השמורה.');
          before = { value: question.answer ?? '', extra: question.answer_extra ?? '' };
        } else {
          path = parts;
          before = { value: valueAt(payload, path) ?? answer.value ?? '' };
        }
        after = valueFor(answer, item, before);
      }
      const entry = { key, label, path, before, after, unchanged: sameImportValue(before, after) };
      if (seen.has(key)) {
        entry.error = 'אותו יעד מופיע יותר מפעם אחת.';
        seen.get(key).error = entry.error;
      }
      seen.set(key, entry);
      return entry;
    } catch (error) {
      return { label, error: error.message };
    }
  });
  return { row, revision: row.revision, entries };
}

function valueAt(payload, path) {
  return path.reduce((value, key) => value?.[key], payload);
}

export function applyChatImport(payload, entries) {
  const result = structuredClone(payload);
  for (const { path, after } of entries) {
    const parent = path.slice(0, -1).reduce((node, key) => (node[key] ??= {}), result);
    const key = path.at(-1);
    if (after.extra === undefined) parent[key] = after.value;
    else parent[key] = { ...parent[key], answer: after.value, answer_extra: after.extra };
  }
  return result;
}

export function verifyChatImport(payload, entries) {
  return entries.every(({ path, after }) => {
    const actual = valueAt(payload, path);
    return after.extra === undefined
      ? sameImportValue(actual, after.value)
      : sameImportValue(actual?.answer, after.value) && (actual?.answer_extra ?? '') === after.extra;
  });
}
