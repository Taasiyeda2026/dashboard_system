import { buildSubmissionAnswers } from './questionnaires.js';
import { withinLimit } from './final-answers.js';
import { detailRequiresYes, limitedAnswerText, withinWordLimit } from './questionnaire-112.js';
import { emptySyllabusSession } from './program-records.js';

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value) => typeof value === 'string' && !value.includes('\0');
const identifier = (value) => text(value) && value.trim() || Number.isSafeInteger(value);
const normalize = (value) => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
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

function syllabusRows(items, existing) {
  if (!Array.isArray(items) || !items.length) throw new Error('הסילבוס חייב לכלול רשימת מפגשים.');
  const ids = new Set();
  return items.map((item, index) => {
    if (!onlyKeys(item, ['id', ...SESSION_TEXT, ...SESSION_NUMBERS, 'optional'])
      || !text(item.topic) || !item.topic.trim() || !text(item.content) || !item.content.trim()
      || SESSION_TEXT.some((key) => Object.hasOwn(item, key) && !text(item[key]))
      || SESSION_NUMBERS.some((key) => Object.hasOwn(item, key) && (!Number.isSafeInteger(item[key]) || item[key] < 1))
      || (Object.hasOwn(item, 'optional') && typeof item.optional !== 'boolean')
      || (item.catalog_item_url && !/^https?:\/\/[^\s]+$/i.test(item.catalog_item_url))) {
      throw new Error(`מפגש ${index + 1} בסילבוס אינו תקין.`);
    }
    const original = item.id === undefined ? null : existing.find((entry) => entry.id === item.id);
    if (item.id !== undefined && (!text(item.id) || !original || ids.has(item.id))) {
      throw new Error(`מזהה לא מוכר או כפול במפגש ${index + 1}.`);
    }
    const number = item.meeting_number ?? original?.meeting_number ?? item.meeting_from ?? index + 1;
    const from = item.meeting_from ?? original?.meeting_from ?? number;
    const to = item.meeting_to ?? original?.meeting_to ?? from;
    if (to < from) throw new Error(`טווח לא תקין במפגש ${index + 1}.`);
    const next = {
      ...emptySyllabusSession(item.age_stage, number), ...original, ...item,
      meeting_number: number, meeting_from: from, meeting_to: to,
      meeting_label: item.meeting_label ?? (from === to ? String(from) : `${from}–${to}`)
    };
    ids.add(next.id);
    return next;
  });
}

function valueFor(answer, item, before) {
  const type = answer.answer_type;
  const multi = type === 'multi_choice' || answer.multi === true;
  const extraAllowed = type === 'yes_no_text' || Boolean(answer.extra_text);
  const choices = answer.choices || (type === 'yes_no_text' ? ['כן', 'לא'] : null);
  const value = item.value;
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
