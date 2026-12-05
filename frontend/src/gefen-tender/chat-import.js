import { normalizeQuestionDocument, questionDocumentIdentity, questionDocuments } from './question-documents.js';
import { buildSubmissionAnswers } from './questionnaires.js';
import { withinLimit } from './final-answers.js';
import { detailRequiresYes, limitedAnswerText, withinWordLimit } from './questionnaire-112.js';
import { DEFAULT_TEMPLATE_MAPS, OFFICIAL_HEADERS } from './excel-templates.js';
import { emptyRecommendationRecord, emptySyllabusSession, RECOMMENDATION_STATUSES } from './program-records.js';
import { SHAREPOINT_BASE } from './constants.js';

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
const RECOMMENDATION_FIELDS = ['organization', 'institution_code', 'recommender', 'role',
  'contact', 'date', 'document_url', 'status', 'notes'];

function sharePointDocumentPath(value) {
  try {
    const url = new URL(value);
    if (url.origin !== new URL(SHAREPOINT_BASE).origin || url.username || url.password) return '';
    const path = (url.searchParams.get('id') || decodeURIComponent(url.pathname))
      .replace(/^\/:[a-z]:\/r(?=\/sites\/)/i, '');
    return path.toLowerCase();
  } catch {
    return '';
  }
}

export function researchDocument(value, programNumber) {
  if (!onlyKeys(value, ['name', 'url']) || !text(value.name) || !text(value.url)) return null;
  const name = value.name.trim();
  const prefix = name.match(/^(\d+)\s*[-–—]\s*.+\.pdf$/i);
  if (!prefix || prefix[1] !== String(programNumber)) return null;
  try {
    const url = new URL(value.url.trim());
    const base = new URL(SHAREPOINT_BASE);
    const filename = decodeURIComponent(url.pathname.split('/').at(-1));
    if (url.origin !== base.origin || url.username || url.password
      || !url.pathname.startsWith(base.pathname.split('/').slice(0, 3).join('/') + '/')
      || filename !== name) return null;
    return { name, url: url.href };
  } catch {
    return null;
  }
}

function recommendationRows(items, existing) {
  if (!Array.isArray(items) || !items.length) throw new Error('נדרש מערך המלצות שאינו ריק.');
  const merged = [...existing];
  for (const [index, item] of items.entries()) {
    if (!onlyKeys(item, RECOMMENDATION_FIELDS) || Object.values(item).some((value) => !text(value))
      || !item.organization?.trim()) throw new Error(`מבנה המלצה ${index + 1} אינו תקין.`);
    const next = Object.fromEntries(Object.entries(item).map(([key, value]) => [key, value.trim()]));
    const code = next.institution_code || '';
    const date = next.date || '';
    const document = sharePointDocumentPath(next.document_url);
    const status = next.status || 'טיוטה';
    if ((code && !/^\d{6}$/.test(code))
      || (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date)
        || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date))
      || (next.document_url && !document) || !RECOMMENDATION_STATUSES.includes(status) || status === 'אומת') {
      throw new Error(`סמל המוסד, התאריך, קישור SharePoint או סטטוס המלצה ${index + 1} אינם תקינים. אימות נעשה לאחר בדיקת המסמך.`);
    }
    if (merged.some((row) => row && ((code && String(row.institution_code) === code)
      || (document && sharePointDocumentPath(row.document_url) === document)
      || (normalize(row.organization) === normalize(next.organization)
        && normalize(row.recommender) === normalize(next.recommender))))) continue;
    merged.push({ ...emptyRecommendationRecord(), ...next, status });
  }
  return merged;
}

const STEM_GROUPS = [
  ['תחום התוכן', 4], ['תחום פדגוגי', 4], ['תחום איכות והשפעה', 5],
  ['תחום הערכה ומדידה', 2], ['תחום יישום ותפעול', 3]
];
const STEM_COLUMNS = { students: 'תלמידים', educators: 'צוותי חינוך' };
const stemAssociations = (payload) => (payload.associations || [])
  .map((association, index) => ({ association, index }))
  .filter(({ association }) => String(association.code) === '706');

function stemCatalog(payload) {
  const groups = payload.stem_criteria;
  let id = 0;
  if (!Array.isArray(groups) || groups.length !== STEM_GROUPS.length || !groups.every((group, index) => {
    const [name, count] = STEM_GROUPS[index];
    return group?.group === name && Array.isArray(group.criteria) && group.criteria.length === count
      && group.criteria.every((criterion) => {
        const row = DEFAULT_TEMPLATE_MAPS[151].row_numbers[id++];
        return String(criterion?.id) === String(id) && criterion.label?.trim() === OFFICIAL_HEADERS[151][`A${row}`];
      });
  })) throw new Error('נדרש טופס STEM 151 שמור עם 18 קריטריונים התואמים לתבנית הרשמית.');
  return groups;
}

function stemChanges(item, payload, append) {
  if (!onlyKeys(item, ['field', 'value'])) throw new Error('מבנה שינוי STEM אינו תקין.');
  const associations = stemAssociations(payload);
  if (!associations.length) throw new Error('קליטת STEM 151 זמינה רק לתוכניות המשויכות לתת סל 706.');
  const approved = payload.final_answers || {};
  if (Object.keys(approved).some((key) => /^(stem_criteria|stem_mapping)(\.|$)/.test(key))
    || associations.some(({ association, index }) => (association.questions || []).some((question, questionIndex) =>
      (String(question.number) === '5' || question.id === '706.5')
      && Object.hasOwn(approved, `association.${index}.${questionIndex}`)))) {
    throw new Error('טופס STEM כבר אושר.');
  }
  const groups = stemCatalog(payload);
  if (item.field === 'stem_mapping') {
    const mapping = payload.stem_mapping;
    const source = item.value?.source_url;
    if (!onlyKeys(item.value, ['source_url']) || !text(source) || !/^https?:\/\/[^\s]+$/i.test(source)
      || (mapping != null && !record(mapping)) || (mapping?.verified === true && mapping.source_url !== source)
      || !groups.every((group) => group.source === source && group.criteria.every((criterion) => criterion.source === source))) {
      throw new Error('מקור המיפוי חייב להתאים למקור הרשמי השמור בכל הקריטריונים והתחומים. סטטוס האימות נשמר.');
    }
    append('stem_mapping.source_url', 'STEM 151 · מקור המיפוי', ['stem_mapping', 'source_url'], mapping?.source_url, source);
    return;
  }
  if (!Array.isArray(item.value) || !item.value.length) throw new Error('נדרש מערך תחומים עם קריטריונים לעדכון.');
  for (const group of item.value) {
    const groupIndex = groups.findIndex((entry) => entry.group === group?.group);
    if (!onlyKeys(group, ['group', 'criteria']) || groupIndex < 0 || !Array.isArray(group.criteria) || !group.criteria.length) {
      append(null, 'STEM 151', undefined, undefined, undefined, 'שם התחום או מערך הקריטריונים אינם תקינים.');
      continue;
    }
    for (const update of group.criteria) {
      const label = `STEM 151 · ${group.group} · ${identifier(update?.id) ? update.id : 'קריטריון'}`;
      const criterionIndex = groups[groupIndex].criteria.findIndex((criterion) => String(criterion.id) === String(update?.id));
      const fields = Object.keys(STEM_COLUMNS).filter((field) => Object.hasOwn(update || {}, field));
      if (!onlyKeys(update, ['id', ...Object.keys(STEM_COLUMNS)]) || !Number.isInteger(update.id)
        || criterionIndex < 0 || !fields.length || fields.some((field) =>
          !text(update[field]) || update[field].length > 32767 || /[\x01-\x08\x0b\x0c\x0e-\x1f]/.test(update[field]))) {
        append(null, label, undefined, undefined, undefined, 'יש לציין מזהה מספרי השייך לתחום ועמודת טקסט אחת לפחות.');
        continue;
      }
      const criterion = groups[groupIndex].criteria[criterionIndex];
      for (const field of fields) {
        const next = update[field];
        append(`stem_criteria.${update.id}.${field}`, `${label} · ${criterion.label} · ${STEM_COLUMNS[field]}`,
          ['stem_criteria', groupIndex, 'criteria', criterionIndex, field], criterion[field] ?? '', next,
          criterion.verified === true ? 'הקריטריון כבר אומת.' : undefined);
      }
    }
  }
}

export function chatImportInstructions(row) {
  const number = row?.payload?.number;
  const program = identifier(number) ? number : row?.id ?? 'מזהה תוכנית';
  const fields = (row ? buildSubmissionAnswers(row) : buildSubmissionAnswers({ payload: {} }))
    .filter((answer) => answer.code == null)
    .map(({ key, label, limit, choices, multi }) => {
      const type = multi ? 'מערך מחרוזות' : 'מחרוזת';
      return `- ${key} · ${label} · ${type}${limit ? ` · עד ${limit} תווים` : ''}${choices ? ` · ערכים מותרים ${JSON.stringify(choices)}` : ''}`;
    });
  const basket114 = row?.payload?.associations?.find((item) => Number(item.code) === 114);
  const question114 = basket114?.questions?.find((item) => item.answer_type === 'text');
  const example = {
    version: 1, program,
    changes: [
      question114 ? { basket: 114, question: question114.id, value: 'תשובה' }
        : { basket: 112, question: '112.1', value: 'תשובה' },
      { field: 'details.summary', value: 'תקציר' },
      { field: 'syllabus', value: 'הערות לסילבוס' },
      { field: 'syllabus_sessions', value: [
        { age_stage: 'יסודי', meeting_number: 1, topic: 'פתיחה', content: 'תוכן בעברית' },
        { age_stage: 'المرحلة الإعدادية', meeting_number: 1, topic: 'مقدمة', content: 'محتوى اللقاء' }
      ] }
    ]
  };
  let stem = '\nלתת סל 706 אפשר לשלוח stem_criteria לפי שמות התחומים ומזהי הקריטריונים בטופס 151 השמור, וכן stem_mapping עם source_url של המקור הרשמי השמור.';
  if (row && stemAssociations(row.payload || {}).length) {
    try {
      const groups = stemCatalog(row.payload);
      const first = groups[0].criteria[0];
      const format = { field: 'stem_criteria', value: [{ group: groups[0].group, criteria: [
        { id: Number(first.id), students: 'תשובה לתלמידים', educators: 'תשובה לצוותי חינוך' }
      ] }] };
      stem = `\nSTEM 151 לתוכניות בתת סל 706. כלול ב־changes רק קריטריונים ועמודות שהתבקשו. ${JSON.stringify(format)}
שמות התחומים ומזהי הקריטריונים:
${groups.map((group) => `- ${group.group} · ${group.criteria.map(({ id, label }) => `${id}: ${label}`).join(' | ')}`).join('\n')}
אפשר לכלול {"field":"stem_mapping","value":{"source_url":"כתובת המקור הרשמי השמור"}} כשהכתובת סופקה. אין לשלוח שדות אימות, כותרות, מינימום או מקורות לקריטריונים.`;
    } catch {
      stem = '\nקליטת STEM דורשת טופס 151 קיים התואם לתבנית הרשמית.';
    }
  }
  return `הכן מקבץ JSON אחד למכרז גפ״ן 2027 והחזר את ה־JSON בלבד. השתמש רק בנתונים שסופקו בשיחה. השמט דוגמאות ופריטים שלא התבקשו. שמור את שפת המקור בעברית או בערבית.
מבנה המקבץ:
${JSON.stringify(example, null, 2)}
לתוכנית אחת השתמש במבנה שלמעלה. לכמה תוכניות שלח מקבץ אחד, עם פריט אחד לכל תוכנית:
{"version":1,"programs":[{"program":"p-6089","changes":[{"field":"details.emergency","value":"כן"}]},{"program":53828,"changes":[{"field":"details.emergency","value":"כן"}]}]}
program הוא מספר גפ״ן או מזהה פנימי (למשל "p-new-arduino" לתוכנית בלי מספר). בפורמט של תוכנית אחת אפשר גם לציין שם מדויק וייחודי. לכל תוכנית השתמש בשדות, בשאלות ובקריטריונים הקיימים שלה בלבד.
לשיוך אסמכתאות שלח {"basket":112,"question":"112.21","documents":[{"name":"שם הקובץ המלא.pdf","type":"מדדי הערכה","url":"קישור ישיר לקובץ באתר SharePoint של המכרז"}]}. שלח פריט אחד עם מערך documents לכל שאלה, ללא value או extra. בשאלה 6 בסל 112 השתמש בסוג "התאמה ורלוונטיות". בשאלה 21 השתמש ב"מדדי הערכה" וב"כלי הערכה". במיפוי הקיים של סל 114 השתמש ב־114.10 לסוג "התאמה ורלוונטיות" וב־114.13 לסוג "מדדי הערכה". בסל 706 השתמש בדרישות השאלה השמורה, ולשאלה 5 (טופס 151) השתמש בסוג "טבלת קריטריוני STEM". אל תנחש קישורים או מזהים ואל תשלח שדות אימות.
תשובה לשאלה: {"basket":112,"question":1,"value":"תשובה","extra":"טקסט משלים"}. מזהה שאלה מלא (למשל "112.1") יכול להישלח בלי basket. מספר שאלה מקומי דורש basket. extra הוא מחרוזת אופציונלית רק לשאלות שתומכות בטקסט משלים. לשדה מספרי אפשר לשלוח מספר או מחרוזת מספרית. לבחירה מרובה יש לשלוח מערך מחרוזות. השתמש בערכי הבחירה המקוריים. שאלות ושדות עיליים שלא נכללו לא ישתנו.
שדה טופס: {"field":"details.summary","value":"טקסט"}. המפתחות הנתמכים וסוג הערך:
${fields.join('\n')}
- research_document · שיוך PDF אחד של ביסוס אקדמי ומחקרי. value הוא אובייקט עם name (שם הקובץ המלא כולל מספר גפ״ן בתחילתו) ו־url (קישור ישיר לקובץ באתר SharePoint של המכרז). יש לשלוח שיוך אחד לכל תוכנית. השיוך אינו מעדכן את תשובת שאלון המכרז.
- evaluation_research_document · PDF של מחקר הערכה אקדמי שנערך על התוכנית עצמה. אותם שדות name ו־url. יש לקשר כאן רק מסמך שבוחן בפועל את השפעות התוכנית, תכניה או יעילותה.
- details.research · שדה רשות לקיום מחקר הערכה על התוכנית עצמה. יש לשלוח ״כן״ רק על סמך מחקר הערכה כזה, ולעזוב את השדה ריק כשאין מידע מאומת. מסמך ביסוס או סקירת ספרות אינם אסמכתה לקיום מחקר הערכה.
- recommendation_records · מערך המלצות להוספה. לכל המלצה organization (שם המוסד), ואפשר לציין institution_code (סמל מוסד כמחרוזת בת שש ספרות), recommender, role, contact, date (YYYY-MM-DD), document_url (SharePoint), status (טיוטה, התקבל או חסר) ו־notes. השמט פרטים חסרים. רשומות קיימות נשמרות ואימות נעשה לאחר בדיקת המסמך.
- syllabus_sessions · מערך מפגשים מלא. השתמש בו רק להחלפת הרשימה המלאה. יש לרשום מפגש נפרד לכל התאמה לשלב גיל, גם אם מספר המפגש זהה. אפשר לשייך למפגש קיים לפי id שנמסר מהדשבורד, או לפי שלב גיל ומספר מפגש עקביים כשהם מזהים אותו חד־משמעית. להשמטת מפגש מהרשימה יש משמעות של הסרה.
שדות מפגש:
- topic, content · מחרוזות חובה.
- ${SESSION_TEXT.filter((key) => !['topic', 'content'].includes(key)).join(', ')} · מחרוזות אופציונליות. catalog_item_url מקבל קישור http או https.
- ${SESSION_NUMBERS.join(', ')} · מספרים שלמים חיוביים אופציונליים. meeting_from ו־meeting_to מציינים טווח כולל. השמט duration_minutes כשהמשך אינו ידוע.
- ${SESSION_FLAGS.join(', ')} · true או false, אופציונלי.
- id · מזהה מפגש קיים בלבד. ${SESSION_SOURCE_TEXT.join(', ')} · מחרוזות מקור אופציונליות. source_page · מספר עמוד שלם לא שלילי. הזן פרטי מקור רק אם סופקו. שדות אופציונליים שלא נשלחו במפגש קיים מזוהה נשמרים.${stem}`;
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
    if (!Object.hasOwn(item, 'duration_minutes') && !Object.hasOwn(original || {}, 'duration_minutes')) {
      delete next.duration_minutes;
    }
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

export function parseChatImport(input) {
  if (input.length > 500000) throw new Error('המקבץ גדול מדי.');
  let packet;
  try {
    packet = JSON.parse(input.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'));
  } catch {
    throw new Error('יש להדביק מקבץ JSON תקין.');
  }
  if (Array.isArray(packet)) {
    if (!packet.length) throw new Error('יש לכלול לפחות תוכנית אחת.');
    return { batch: true, packets: packet };
  }
  if (record(packet) && Object.hasOwn(packet, 'programs')) {
    if (!onlyKeys(packet, ['version', 'programs']) || packet.version !== 1
      || !Array.isArray(packet.programs) || !packet.programs.length) {
      throw new Error('לקליטה מרובה נדרשים version: 1 ומערך programs שאינו ריק.');
    }
    return { batch: true, packets: packet.programs };
  }
  return { batch: false, packets: [packet] };
}

export function resolveChatImportProgram(packet, rows, batch = false) {
  if (!onlyKeys(packet, ['version', 'program', 'changes']) || packet.version !== 1
    || !identifier(packet.program) || !Array.isArray(packet.changes) || !packet.changes.length) {
    throw new Error('נדרשים version: 1, מזהה תוכנית ומערך changes שאינו ריק.');
  }
  const program = normalize(packet.program);
  const candidates = rows.filter((row) => row.kind === 'program');
  const matches = (keys) => candidates.filter((row) => keys(row).some((key) => normalize(key) === program));
  const programs = matches((row) => batch ? [row.id, row.payload?.number]
    : [row.id, row.payload?.number, row.title, row.payload?.details?.name]);
  if (programs.length !== 1) throw new Error('התוכנית לא זוהתה באופן חד־משמעי. השתמשו במזהה או במספר מדויק.');
  return programs[0];
}

export function prepareChatImport(input, rows) {
  const { batch, packets } = parseChatImport(input);
  const packet = batch ? null : packets[0];
  return prepareChatImportPacket(packet, resolveChatImportProgram(packet, rows));
}

export function prepareChatImportPacket(packet, row) {
  const payload = row.payload || {};
  const answers = buildSubmissionAnswers(row);
  const seen = new Map();
  const entries = [];
  const append = (entry) => {
    if (entry.key) {
      if (seen.has(entry.key)) {
        entry.error = 'אותו יעד מופיע יותר מפעם אחת.';
        seen.get(entry.key).error = entry.error;
      }
      seen.set(entry.key, entry);
    }
    entries.push(entry);
  };
  packet.changes.forEach((item, index) => {
    const start = entries.length;
    let label = `פריט ${index + 1}`;
    try {
      if (!onlyKeys(item, ['field', 'basket', 'question', 'value', 'extra', 'documents'])
        || (!Object.hasOwn(item, 'value') && !Object.hasOwn(item, 'documents'))) {
        throw new Error('מבנה שינוי לא תקין.');
      }
      const hasField = Object.hasOwn(item, 'field');
      const hasQuestion = Object.hasOwn(item, 'question');
      if (hasField === hasQuestion || (hasField && (!identifier(item.field) || Object.hasOwn(item, 'basket')))
        || (hasQuestion && (!identifier(item.question) || (Object.hasOwn(item, 'basket') && !identifier(item.basket))))) {
        throw new Error('יש לציין שדה או מזהה שאלה.');
      }
      if (hasField && Object.hasOwn(item, 'documents')) throw new Error('לשיוך מסמכים נדרש מזהה שאלה.');
      let key;
      let path;
      let before;
      let after;
      if (['stem_criteria', 'stem_mapping'].includes(item.field)) {
        label = 'STEM 151';
        stemChanges(item, payload, (key, label, path, before, after, error) => append({
          key, label, path, before: { value: before }, after: { value: after }, unchanged: before === after, error
        }));
        return;
      }
      if (['research_document', 'evaluation_research_document'].includes(item.field)) {
        const evaluation = item.field === 'evaluation_research_document';
        label = evaluation ? 'מסמך מחקר הערכה אקדמי על התוכנית' : 'מסמך ביסוס אקדמי ומחקרי';
        key = item.field;
        path = [key];
        const document = researchDocument(item.value, payload.number);
        if (!document || Object.hasOwn(item, 'extra')) {
          throw new Error('נדרש קישור SharePoint ישיר ל־PDF ששמו תואם למספר גפ״ן של התוכנית.');
        }
        const otherKey = evaluation ? 'research_document' : 'evaluation_research_document';
        const other = seen.get(otherKey)?.after?.value;
        if ([payload[otherKey], other].some((value) =>
          value && sharePointDocumentPath(value.url) === sharePointDocumentPath(document.url))) {
          throw new Error('המסמך כבר משויך לסוג המחקר השני.');
        }
        const existing = researchDocument(payload[key], payload.number);
        before = { value: payload[key] };
        after = { value: existing && new URL(existing.url).pathname === new URL(document.url).pathname
          && existing.name === document.name ? payload[key] : document };
      } else if (item.field === 'recommendation_records') {
        label = 'המלצות · הוספת רשומות';
        key = item.field;
        path = [key];
        const existing = payload[key] ?? [];
        if (!Array.isArray(existing) || Object.hasOwn(item, 'extra')) throw new Error('מבנה ההמלצות אינו תקין.');
        if (Object.hasOwn(payload.final_answers || {}, key)) throw new Error('ההמלצות כבר אושרו.');
        before = { value: existing };
        after = { value: recommendationRows(item.value, existing) };
      } else if (item.field === 'syllabus_sessions') {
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
        if (Object.hasOwn(item, 'documents')) {
          label = `${answer.code} · ${answer.question_id} · אסמכתאות · ${answer.label}`;
          if (!hasQuestion || !answer.code || !answer.question_id || Object.hasOwn(item, 'value')
            || Object.hasOwn(item, 'extra') || !Array.isArray(item.documents) || !item.documents.length) {
            throw new Error('לשיוך מסמכים נדרשים שאלה קיימת ומערך מסמכים, ללא ערך תשובה.');
          }
          const [ , associationIndex, questionIndex ] = answer.key.split('.');
          const savedQuestion = payload.associations?.[associationIndex]?.questions?.[questionIndex];
          if (!savedQuestion || String(savedQuestion.id) !== String(answer.question_id)
            || !/^\d+$/.test(String(answer.code)) || ['__proto__', 'constructor', 'prototype'].includes(answer.question_id)) {
            throw new Error('השאלה אינה קיימת ברשומה השמורה.');
          }
          const existing = questionDocuments(payload, answer.code, answer.question_id);
          const required = new Set(answer.required_documents);
          const legacy = Array.isArray(payload.documents) ? payload.documents.filter((doc) =>
            doc && (required.has(doc.id) || required.has(doc.requirement_id))) : [];
          const identities = new Set([...existing, ...legacy].map((doc) => questionDocumentIdentity(doc?.url)).filter(Boolean));
          const added = [];
          for (const raw of item.documents) {
            const document = normalizeQuestionDocument(raw);
            if (!document) throw new Error('לכל מסמך נדרשים שם קובץ מדויק, סוג וקישור ישיר לקובץ באתר SharePoint של המכרז.');
            const identity = questionDocumentIdentity(document.url);
            if (identities.has(identity)) continue;
            identities.add(identity);
            added.push(document);
          }
          path = ['question_documents', String(answer.code), answer.question_id];
          append({ key: JSON.stringify(path), label, path,
            before: { value: [...legacy, ...existing] }, after: { value: [...existing, ...added] },
            previewAfter: { value: added }, unchanged: !added.length });
          return;
        }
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
          before = { value: valueAt(payload, path) };
        }
        after = valueFor(answer, item, before);
      }
      append({ key, label, path, before, after, unchanged: sameImportValue(before, after) });
    } catch (error) {
      append({ label, error: error.message });
    } finally {
      for (const entry of entries.slice(start)) {
        entry.sourceIndex = index;
        entry.selectionId = JSON.stringify([index, item?.field === 'stem_criteria' ? entry.key : null]);
      }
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
