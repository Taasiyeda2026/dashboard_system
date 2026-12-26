import { questionDocumentTypes, visibleQuestionDocuments } from './question-documents.js';
import { BASKET_114, peopleReview114, recommendationCount114 } from './questionnaire-114.js';
import { PROGRAM_DETAIL_FIELDS, ADMIN_SECTIONS } from './constants.js';
import { administrativeCompleted } from './readiness.js';
import { answerText } from './final-answers.js';
import { limitedAnswerText, countWords, detailRequiresYes, enrichQuestion112 } from './questionnaire-112.js';
import { normalizeSyllabusSessions, experienceFilled, recommendationsFilled, documentsFilled } from './program-records.js';
import { codes, visibleEntries, stemStatus, isSubmissionSelected, stemReview } from './ministry-records.js';

const requiredDetailFields = PROGRAM_DETAIL_FIELDS.filter(([key]) => key !== 'research');
const filled = (value) => Boolean(answerText(value).trim());

// Common program fields are independent of any decision to submit a questionnaire.
// This is field completeness, not professional approval or tender readiness.
export function programDetailsProgress(payload = {}) {
  const fields = requiredDetailFields.map(([key, label, limit, choices, multi]) => {
    const value = payload.details?.[key];
    const values = multi ? (Array.isArray(value) ? value : typeof value === 'string' && value.trim() ? [value] : []) : [value];
    const has = values.some(v => typeof v === 'string' && v.trim());
    const valid = has && values.every(v => typeof v === 'string' && v.trim() && (!choices || choices.includes(v)));
    const countOK = key !== 'skills' || (values.length === 2 && new Set(values).size === 2);
    const withinLimit = !limit || (typeof value === 'string' && value.length <= limit);
    const state = !has ? 'חסר' : !valid || !countOK ? 'בחירה לא תקינה' : !withinLimit ? 'חריגה ממגבלת תווים' : 'מולא';
    return { key, label, state };
  });
  const gaps = fields.filter(f => f.state !== 'מולא');
  return { total: fields.length, filled: fields.length - gaps.length, gaps };
}
export const requiresSubmission = (association) => isSubmissionSelected(association) || (!codes.includes(+association?.code) && Number(association?.code) !== 706 && ['תוכנית חדשה', 'חידוש / תוכנית חדשה', 'להגיש'].includes(association?.status));

export function questionnaireAssessment(association = {}, payload = {}) {
  const questions = association.questions || [];
  const rows = questions.map((raw) => {
    const question = Number(association.code) === 112 ? enrichQuestion112(raw) : raw;
    const value = limitedAnswerText({ ...question, code: association.code });
    const type = question.answer_type;
    const choice = ['single_choice', 'multi_choice', 'yes_no_text'].includes(type);
    const options = question.choices || (type === 'yes_no_text' ? ['כן', 'לא'] : []);
    const selected = type === 'multi_choice'
      ? (Array.isArray(question.answer) ? question.answer : String(question.answer ?? '').split(',').map((item) => item.trim()).filter(Boolean))
      : [question.answer];
    const validChoice = selected.length > 0 && selected.every((item) => options.includes(item));
    const has = choice ? validChoice : filled(question.answer);
    const needsDetail = (question.answer_type === 'yes_no_text' || question.extra_text)
      && (!detailRequiresYes(association.code, question.number) || question.answer === 'כן');
    const partial = has && needsDetail && !filled(question.answer_extra);
    const over = Boolean((question.limit && value.length > question.limit)
      || (question.limit_words && countWords(value) > question.limit_words));
    // Only explicitly mapped requirements are machine-checkable. A prose
    // attachment instruction stays visible but is never guessed into a rule.
    const required = Array.isArray(question.required_documents) ? question.required_documents : [];
    const docs = (Array.isArray(payload.documents) ? payload.documents : []).filter((doc) => doc && typeof doc === 'object');
    const missingDocuments = required.some((id) => !docs.some((doc) => doc.id === id || doc.requirement_id === id));
    const linked = visibleQuestionDocuments(payload, association.code, question.id);
    const missingLinkedTypes = questionDocumentTypes(association.code, question.number)
      .filter((type) => !linked.some((doc) => doc.type === type));
    const optional114 = Number(association.code) === BASKET_114 && question.required === false;
    const state = !has ? (optional114 && !filled(question.answer) && !filled(question.answer_extra) ? 'ok' : 'empty') : over ? 'over' : missingDocuments ? 'missing-document' : partial ? 'draft' : 'ok';
    return { has, partial, over, missingDocuments, missingLinkedTypes, linkedDocumentCount: linked.length, state, complete: state === 'ok' };
  });
  return { total: rows.length, filled: rows.filter((r) => r.complete).length, started: rows.some((r) => r.has),
    partial: rows.filter((r) => r.partial).length, over: rows.filter((r) => r.over).length,
    missingDocuments: rows.filter((r) => r.missingDocuments).length,
    complete: rows.length > 0 && rows.every((r) => r.complete),
    mappingVerified: association.mapping_verified === true, rows };
}

export function currentAssessment(association, payload) {
  if (!codes.includes(+association.code)) return questionnaireAssessment(association, payload);
  const qs = visibleEntries(payload, +association.code).filter(q => q.required || q.conditionalRequired);
  return {
    total: qs.length, filled: qs.filter(q => !q.gap).length, started: qs.some(q => q.answer),
    over: qs.filter(q => q.over).length, complete: qs.length > 0 && qs.every(q => q.approved),
    mappingVerified: !qs.some(q => q.unknown), stem: qs.some(q => q.key === 'stem'), rows: questionnaireAssessment(association, payload).rows
  };
}

export function workspaceReadiness(row, allRows = []) {
  const p = row.payload || {};
  const associations = (p.associations || []).filter(requiresSubmission);
  if (!associations.length) {
    return { areas: [], checks: [], gaps: [], reviews: [], stem: null,
      total: 0, answered: 0, over: 0, contentPct: 0, complianceVerified: false };
  }
  const questions = associations.map((a) => currentAssessment(a, p));
  const total = questions.reduce((n, q) => n + q.total, 0);
  const answered = questions.reduce((n, q) => n + q.filled, 0);
  const over = questions.reduce((n, q) => n + q.over, 0);
  const detailCount = programDetailsProgress(p).filled;
  const people = allRows.filter((item) => item.kind === 'operator');
  const developers = (p.developer_ids || []).filter((id) => people.some((person) => person.id === id));
  const operators = (p.operator_ids || []).filter((id) => people.some((person) => person.id === id));
  const hasStem = questions.some(q => q.stem) || stemReview(p);
  const stem = hasStem ? stemStatus(p) : null;
  const admin = allRows.find((item) => item.kind === 'administrative');
  const forms = [159, 160, 174];
  const formsVerified = forms.every((code) => {
    const template = admin?.payload?.excel_templates?.[code];
    return template?.mapping_verified === true && Boolean(template.base64 || template.storage_path);
  });
  const thresholdVerified = associations.every((a) => a.eligibility_verified === true);
  const sessions = normalizeSyllabusSessions(p.syllabus_sessions).filter((session) => !session.optional);
  const hasSyllabusContent = sessions.some((session) => session.topic.trim() || session.content.trim())
    || Boolean(String(p.syllabus || '').trim());
  // Check content completeness only. Acceptance of form 174 is a separate check.
  const syllabusState = sessions.length && sessions.every((session) => session.topic.trim() && session.content.trim())
    ? 'מולא' : hasSyllabusContent ? 'חלקי' : 'חסר';
  const completeOrMissing = (has) => has ? 'מולא' : 'חסר';
  const areas = [
    { id: 'details', label: 'פרטי התוכנית', state: detailCount === requiredDetailFields.length ? 'מולא' : detailCount ? 'חלקי' : 'חסר', field: 'summary' },
    { id: 'questionnaires', label: 'תשובות לשאלונים', state: over ? 'חריגה' : questions.every((q) => q.complete) ? 'מולא' : questions.some((q) => q.started) ? 'חלקי' : 'חסר', field: 'questionnaires' },
    { id: 'syllabus', label: 'סילבוס', state: syllabusState },
    { id: 'people', label: 'מפתחים ומפעילים', state: developers.length && operators.length ? 'מולא' : developers.length || operators.length ? 'חלקי' : 'חסר' },
    { id: 'experience', label: 'ניסיון והמלצות', state: experienceFilled(p) && recommendationsFilled(p) ? 'מולא' : experienceFilled(p) || recommendationsFilled(p) ? 'חלקי' : 'חסר' },
    { id: 'documents', label: 'מסמכים ואסמכתאות', state: completeOrMissing(documentsFilled(p)) },
    { id: 'research', label: 'מסמך מחקר אקדמי', state: completeOrMissing(/^https:\/\//i.test(p.research_document?.url || '')) }
  ];
  const checks = [
    { id: 'questionnaires', label: 'תנאי סף', professional: true, verified: thresholdVerified && questions.every((q) => q.mappingVerified) },
    ...(hasStem ? [{ id: 'questionnaires', label: 'דרישות STEM', professional: true, field: 'stem', verified: stem.passed }] : []),
    { id: 'documents', label: 'הכנת טפסים להגשה', field: 'forms', verified: formsVerified },
    { id: 'administrative', label: 'הגשה מנהלית', verified: administrativeCompleted(admin) === ADMIN_SECTIONS.length }
  ];
  const gaps = areas.filter((area) => !['מולא', 'לא רלוונטי'].includes(area.state));
  associations.forEach((association, index) => {
    const assessment = questions[index];
    assessment.rows.forEach(({ missingLinkedTypes }, questionIndex) => {
      if (!missingLinkedTypes.length) return;
      const question = association.questions[questionIndex];
      gaps.push({ id: 'questionnaires', field: 'questionnaires',
        label: `סל ${association.code} · שאלה ${question.number} · ${missingLinkedTypes.join(', ')}`, state: 'חסר שיוך' });
    });
  });
  if (!checks.find((check) => check.id === 'administrative').verified) {
    gaps.push({ id: 'administrative', label: 'הגשה מנהלית', state: administrativeCompleted(admin) ? 'חלקי' : 'חסר' });
  }
  if (associations.some((item) => Number(item.code) === BASKET_114)) {
    const staff = peopleReview114(row, allRows);
    const recommendations = recommendationCount114(p);
    if (staff.some((item) => item.review !== 'טעון אימות מקצועי')) {
      gaps.push({ id: 'people', label: 'סל 114 — השכלה, ניסיון ואסמכתאות צוות', state: 'חסר' });
    }
    if (recommendations < 3) {
      gaps.push({ id: 'experience', label: `סל 114 — המלצות מתועדות מ־${recommendations} מתוך 3 מוסדות`, state: 'חסר' });
    }
    checks.push({ id: 'questionnaires', field: 'basket114', label: 'סל 114 — אימות שאלון, אסמכתאות ותנאי סף', professional: true, verified: false });
  }
  const reviews = checks.filter((check) => check.professional && (
    ['stem', 'basket114'].includes(check.field) ? !check.verified : !thresholdVerified
  )).map((check) => ({ ...check, state: 'לבדיקה' }));
  const readinessTotal = areas.length + checks.length;
  const readinessDone = areas.filter(a => ['מולא', 'לא רלוונטי'].includes(a.state)).length + checks.filter(c => c.verified).length;
  return { readinessPct: readinessTotal ? Math.round(100 * readinessDone / readinessTotal) : 0, areas, checks, gaps, reviews, stem, total, answered, over,
    contentPct: total ? Math.round(answered / total * 100) : 0,
    complianceVerified: gaps.length === 0 && checks.every((check) => check.verified) && areas.every((area) => ['מולא', 'לא רלוונטי'].includes(area.state)) };
}

export function submissionReadiness(row, association, allRows) {
  return workspaceReadiness({ ...row, payload: { ...row.payload, associations: [association] } }, allRows);
}

export function workspaceMetrics(rows) {
  const programs = rows.filter((row) => row.kind === 'program');
  const required = programs.flatMap((row) => (row.payload?.associations || []).filter(requiresSubmission).map((association) => ({ row, association })));
  const completed = required.filter(({ association }) => Boolean(association.submitted_at)).length;
  return { programs: programs.length, requiredPrograms: programs.filter((row) => (row.payload?.associations || []).some(requiresSubmission)).length,
    required: required.length, completed,
    inProgress: required.filter(({ row, association }) => !association.submitted_at && currentAssessment(association, row.payload).started).length,
    gaps: required.filter(({ row, association }) => {
      const { gaps, reviews } = submissionReadiness(row, association, rows);
      return gaps.length > 0 || reviews.length > 0;
    }).length };
}
