import { visibleQuestionDocuments } from './question-documents.js';
import { BASKET_114, peopleReview114 } from './questionnaire-114.js';
import { normalizeExperienceRecords, normalizeRecommendationRecords } from './program-records.js';
import { submissionReadiness } from './workspace-readiness.js';
import { EXCEL_FORMS, SHAREPOINT_BASE } from './constants.js';
import { answerText, isFinalAnswer } from './final-answers.js';
import { buildSubmissionAnswers } from './questionnaires.js';
import { rowsForForm } from './excel-templates.js';

function sheetName(label, index) {
  return `${String(label).replace(/[\\/?*\[\]:]/g, ' ').slice(0, 25)} ${index + 1}`;
}

function peopleRows(program, peopleList, idsKey, textKey) {
  const viaTemplate = rowsForForm(idsKey === 'developer_ids' ? 159 : 160, program, peopleList);
  if (viaTemplate.length) {
    return viaTemplate.map((r) => ({
      ...r,
      verified: ''
    }));
  }
  const text = answerText(program.payload?.[textKey]);
  if (!text.trim()) return [];
  return text.split(/\n+/).map((line) => ({
    name: line.trim(),
    domain: '',
    detail: '',
    contact_name: '',
    phone: '',
    relation: '',
    cv: '',
    verified: ''
  })).filter((r) => r.name);
}

function syllabusRows(program) {
  return rowsForForm(174, program, []);
}

function stemRows(program) {
  const groups = program.payload?.stem_criteria;
  if (Array.isArray(groups) && groups.length) {
    return groups.flatMap((g) => (g.criteria || []).map((c) => ({
      group: g.group || '',
      group_min: g.minimum ?? '',
      criterion: c.label || c.id || '',
      students: c.students || '',
      educators: c.educators || '',
      verified: c.verified === true ? 'אומת' : 'לא אומת'
    })));
  }
  // Do not invent the 18 official criteria labels — export an empty scaffold note.
  return [{
    group: 'טרם מופה',
    group_min: '',
    criterion: '18 קריטריונים בחמש קבוצות — יש לייבא ממסמך STEM הרשמי / STEM_TECHUMIM_151',
    students: '',
    educators: '',
    verified: 'מיפוי לא אומת'
  }];
}

export function officialTemplateLink(form) {
  return `${SHAREPOINT_BASE}/${('02 - תבניות וטפסים/' + form.file).split('/').map(encodeURIComponent).join('/')}`;
}

function appendQuestionDocuments(XLSX, wb, program, code) {
  const rows = buildSubmissionAnswers(program)
    .filter((answer) => answer.code != null && (code == null || Number(answer.code) === Number(code)))
    .flatMap((answer) => visibleQuestionDocuments(program.payload, answer.code, answer.question_id)
      .map((doc) => [program.payload.number || program.id, answer.code, answer.question_id,
        answer.label, doc.name, doc.type, doc.url, 'שיוך בלבד']));
  if (!rows.length) return false;
  const ws = XLSX.utils.aoa_to_sheet([
    ['מספר תוכנית', 'תת סל', 'מזהה שאלה', 'שאלה', 'שם המסמך', 'סוג', 'קישור SharePoint', 'מצב'],
    ...rows
  ]);
  rows.forEach((row, index) => { ws[`G${index + 2}`].l = { Target: row[6] }; });
  ws['!cols'] = [16, 10, 14, 45, 55, 25, 40, 16].map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(wb, ws, 'מסמכים משויכים');
  return true;
}

export function questionDocumentsWorkbook(XLSX, program) {
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  return appendQuestionDocuments(XLSX, wb, program) ? wb : null;
}

export async function exportApprovedAnswersWorkbook(XLSX, program, code = null) {
  const answers = buildSubmissionAnswers(program).filter(a => code == null || Number(a.code) === Number(code));
  const wb = XLSX.utils.book_new();
  const groups = [...new Set(answers.map((a) => a.group))];
  groups.forEach((g, gi) => {
    const entries = answers.filter((a) => a.group === g);
    const ws = XLSX.utils.aoa_to_sheet([
      ['שאלה', 'מזהה', 'תשובה', 'תווים', 'מצב', 'מיפוי', ...(Number(code) === BASKET_114 ? ['טקסט משלים'] : [])],
      ...entries.map((a) => [
        a.label,
        a.question_id || a.key,
        a.value,
        a.value.length,
        String(a.value || '').trim() ? 'מולאה' : 'להשלמה',
        a.mapping_verified === true ? 'אומת' : 'לא אומת',
        ...(Number(code) === BASKET_114 ? [a.answer_extra || ''] : [])
      ])
    ]);
    ws['!cols'] = [{ wch: 55 }, { wch: 24 }, { wch: 85 }, { wch: 10 }, { wch: 12 }, { wch: 12 }];
    XLSX.utils.book_append_sheet(wb, ws, sheetName(g, gi));
  });
  appendQuestionDocuments(XLSX, wb, program, code);
  wb.Workbook = { Views: [{ RTL: true }] };
  return wb;
}

/**
 * Build field-aligned workbooks matching official form columns.
 * These are data packages for filling the SharePoint templates — not a substitute
 * for the official binary templates (formulas/merges/validation live only there).
 */
export async function exportOfficialFormPackage(XLSX, program, allRows, { approvedOnly = false } = {}) {
  const wb = XLSX.utils.book_new();
  const people = allRows.filter((r) => r.kind === 'operator');
  const stamp = approvedOnly ? 'מאושר_להגשה' : 'טיוטה';

  const meta = XLSX.utils.aoa_to_sheet([
    ['שדה', 'ערך'],
    ['תוכנית', program.title],
    ['מספר', program.payload?.number ?? ''],
    ['record_id', program.id],
    ['revision', program.revision],
    ['מצב החבילה', stamp],
    ['הערה', 'יש להעתיק את הנתונים לטפסי המקור ב־SharePoint. קובץ זה אינו מחליף את התבנית הרשמית.']
  ]);
  XLSX.utils.book_append_sheet(wb, meta, 'מטא');

  const dev = peopleRows(program, people, 'developer_ids', 'developers');
  const ws159 = XLSX.utils.aoa_to_sheet([
    ['שם מפתח התוכנית', 'תחום הניסיון', 'פירוט הניסיון הרלוונטי', 'שם איש קשר לקבלת המלצה', 'טלפון איש קשר', 'מהות הקשר', 'צורפו קורות חיים'],
    ...dev.map((r) => [r.name, r.domain, r.detail, r.contact_name, r.phone, r.relation, r.cv])
  ]);
  XLSX.utils.book_append_sheet(wb, ws159, '159 מפתחים');

  const ops = peopleRows(program, people, 'operator_ids', 'operators');
  const ws160 = XLSX.utils.aoa_to_sheet([
    ['שם מפעיל התוכנית', 'תחום הניסיון', 'פירוט הניסיון הרלוונטי', 'שם איש קשר לקבלת המלצה', 'טלפון איש קשר', 'מהות הקשר', 'צורפו קורות חיים'],
    ...ops.map((r) => [r.name, r.domain, r.detail, r.contact_name, r.phone, r.relation, r.cv])
  ]);
  XLSX.utils.book_append_sheet(wb, ws160, '160 מפעילים');

  const syl = syllabusRows(program);
  const ws174 = XLSX.utils.aoa_to_sheet([
    ['מפגש', 'קהל היעד (כולל שכבות הגיל לתלמידים)', 'נושאי מפגש', 'פירוט תכני המפגש', 'דרכי הפעלה', 'מיומנויות וערכים', 'קישור ומספר פריט בקטלוג החינוכי'],
    ...syl.map((r) => [r.meeting, r.audience, r.topics, r.content, r.methods, r.skills, r.catalog_ref])
  ]);
  XLSX.utils.book_append_sheet(wb, ws174, '174 תוכנית למידה');

  if ((program.payload?.associations || []).some((a) => Number(a.code) === 706)) {
    const stem = stemRows(program);
    const ws151 = XLSX.utils.aoa_to_sheet([
      ['קבוצה', 'מכסת מינימום בקבוצה', 'קריטריון', 'מענה לתלמידים', 'מענה לצוותי חינוך', 'אימות'],
      ...stem.map((r) => [r.group, r.group_min, r.criterion, r.students, r.educators, r.verified])
    ]);
    XLSX.utils.book_append_sheet(wb, ws151, '151 STEM');
  }

  if (approvedOnly) {
    const answers = buildSubmissionAnswers(program)
      .filter(a => String(a.value || '').trim());
    const ws = XLSX.utils.aoa_to_sheet([
      ['שאלה', 'תשובה שמורה'],
      ...answers.map((a) => [a.label, a.value])
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'תשובות שמורות');
  }

  appendQuestionDocuments(XLSX, wb, program);
  wb.Workbook = { Views: [{ RTL: true }] };
  return { wb, stamp, forms: EXCEL_FORMS };
}

export function downloadWorkbook(XLSX, wb, filename) {
  XLSX.writeFile(wb, filename);
}

export async function exportDraftPackage114(XLSX, program, allRows) {
  const payload = program.payload || {};
  const association = payload.associations?.find((item) => Number(item.code) === BASKET_114);
  if (!association?.questions?.length) throw new Error('לא נמצא שאלון סל 114');
  const scoped = { ...program, payload: { ...payload, associations: [association] } };
  const answers = await exportApprovedAnswersWorkbook(XLSX, scoped, BASKET_114);
  const { wb: forms } = await exportOfficialFormPackage(XLSX, scoped, allRows);
  const append = (name, rows) => XLSX.utils.book_append_sheet(forms, XLSX.utils.aoa_to_sheet(rows), name);
  append('ניסיון קודם', [
    ['מוסד', 'תקופה', 'קהל יעד', 'פעילות', 'איש קשר', 'אסמכתה'],
    ...normalizeExperienceRecords(payload.experience_records).map((r) =>
      [r.organization, r.period, r.audience, r.activity, r.contact, r.evidence_url])
  ]);
  append('המלצות', [
    ['ארגון', 'שם ממליץ', 'תפקיד', 'פרטי קשר', 'תאריך', 'קישור למסמך'],
    ...normalizeRecommendationRecords(payload.recommendation_records).map((r) =>
      [r.organization, r.recommender, r.role, r.contact, r.date, r.document_url])
  ]);
  append('בקרת צוות', [
    ['תפקיד', 'שם', 'השכלה', 'ניסיון', 'אסמכתאות', 'מצב'],
    ...peopleReview114(scoped, allRows).map((item) => Object.values(item))
  ]);
  const { gaps, reviews } = submissionReadiness(scoped, association, allRows);
  append('בקרת סל 114', [
    ['תוכנית', program.title, payload.number ?? ''],
    ['סטטוס', 'טיוטה — טעון אימות מול שאלון 2027 הרשמי'],
    ['דרישה', 'מצב'],
    ...[...gaps, ...reviews].map((item) => [item.label, item.state]),
    ...association.questions.filter((q) => q.attachments).map((q) => [q.label, q.attachments])
  ]);
  const { zipSync } = await import('fflate');
  const workbook = (wb) => new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
  return zipSync({
    '114-draft-answers.xlsx': workbook(answers),
    '114-draft-supporting-forms.xlsx': workbook(forms)
  });
}
