import { answerText } from './final-answers.js';
import { hasPersonCvDocument, rowsForForm } from './excel-templates.js';
import { normalizeRecommendationRecords } from './program-records.js';

export const BASKET_114 = 114;

export function copyCandidates114(payload) {
  const target = payload.associations?.find((item) => Number(item.code) === BASKET_114);
  const source = payload.associations?.find((item) => Number(item.code) === 112);
  return (target?.questions || []).flatMap((question) => {
    if (!question.copy_from_112 || answerText(question.answer).trim() || answerText(question.answer_extra).trim()) return [];
    const previous = source?.questions?.find((item) => item.id === question.copy_from_112);
    if (!previous || !answerText(previous.answer).trim() || Array.isArray(previous.answer)) return [];
    const answer = answerText(previous.answer).trim();
    const extra = question.extra_text ? answerText(previous.answer_extra) : '';
    if (question.choices?.length && !question.choices.includes(answer)) return [];
    if (question.answer_type === 'number' && !/^\d+(?:\.\d+)?$/.test(answer)) return [];
    if (question.limit && (question.extra_text ? extra : answer).length > question.limit) return [];
    if (question.limit_words && answer.split(/\s+/).length > question.limit_words) return [];
    return [{ question, previous, answer, extra }];
  });
}

export function peopleReview114(program, allRows) {
  const payload = program.payload || {};
  const people = allRows.filter((row) => row.kind === 'operator');
  return [
    { role: 'מפתח', ids: payload.developer_ids || [], form: 159, experience: 'שנתיים לפחות בפיתוח תוכניות הדרכה', field: 'development_experience' },
    { role: 'מפעיל', ids: payload.operator_ids || [], form: 160, experience: 'שנה לפחות בהפעלת התוכנית המוצעת', field: 'teaching_experience' }
  ].flatMap(({ role, ids, form, experience, field }) => {
    if (!ids.length) return [{ role, name: 'אין שיוך', education: 'חסר', experience: 'חסר', evidence: 'חסר', review: 'חסר' }];
    return ids.map((id) => {
      const person = people.find((item) => item.id === id);
      const p = person?.payload || {};
      const records = rowsForForm(form, { payload: {
        ...payload, [form === 159 ? 'developer_ids' : 'operator_ids']: [id]
      } }, people);
      const education = [p.degrees, p.education, p.training].filter(Boolean).join(' · ');
      const experienceText = [p[field], ...records.map((entry) => entry.detail)].filter(Boolean).join(' · ');
      const hasCv = hasPersonCvDocument(p) || Boolean(p.cv_url) || p.cv_attached === true;
      const hasContact = records.some((entry) => entry.contact_name && entry.phone);
      return {
        role, name: person?.title || id,
        education: education || 'חסר פירוט השכלה',
        experience: experienceText ? `${experienceText} (נדרש: ${experience})` : `חסר פירוט — נדרש: ${experience}`,
        evidence: [hasCv ? 'קו״ח תועדו' : 'חסרים קו״ח', hasContact ? 'פרטי ממליץ תועדו' : 'חסרים פרטי ממליץ'].join(' · '),
        review: education && experienceText && hasCv && hasContact ? 'טעון אימות מקצועי' : 'חסרות אסמכתאות'
      };
    });
  });
}

export function recommendationCount114(payload, asOf = new Date()) {
  const today = asOf.toISOString().slice(0, 10);
  const cutoff = `${Number(today.slice(0, 4)) - 6}${today.slice(4)}`;
  const evidence = normalizeRecommendationRecords(payload.recommendation_records).filter((item) =>
    item.organization && item.recommender && item.role && item.contact && item.document_url
    && /^\d{4}-\d{2}-\d{2}$/.test(item.date) && item.date >= cutoff && item.date <= today
  );
  return new Set(evidence.map((item) => item.organization.replace(/\s+/g, ' ').toLowerCase())).size;
}
