import { ADMIN_SECTIONS, BASKETS, PROGRAM_DETAIL_FIELDS } from './constants.js';

const labels = {
  ...Object.fromEntries(PROGRAM_DETAIL_FIELDS),
  details: 'פרטי התוכנית', associations: 'שאלוני הגשה ושיוכים',
  syllabus: 'הערות לסילבוס', syllabus_sessions: 'סילבוס', syllabus_documents: 'מסמכי סילבוס',
  stem_criteria: 'קריטריוני STEM', stem_mapping: 'בדיקת דרישות STEM',
  developer_ids: 'מפתחים', operator_ids: 'מפעילים', developers: 'מפתחים', operators: 'מפעילים',
  experience: 'ניסיון', experience_records: 'ניסיון בהפעלת התוכנית', experience_documents: 'אסמכתאות לניסיון',
  recommendations: 'המלצות', recommendation_records: 'המלצות', recommendations_documents: 'מסמכי המלצה',
  knowledge_items: 'מאגר ידע', historical_answers: 'תשובות קודמות', knowledge_notes: 'הערות ידע',
  historical_notes: 'הערות לתשובות קודמות', documents: 'אסמכתאות', source_notes: 'הערות למקורות',
  drive_folder_url: 'תיקיית מסמכים', sharepoint_notes: 'הערות למסמכים', sections: 'הגשה מנהלית',
  final_answers: 'תשובות להגשה', thresholds_112: 'תנאי סף', excel_templates: 'טפסים',
  roles: 'תפקידים', education: 'השכלה', degrees: 'תארים', training: 'הכשרה',
  training_hours: 'שעות הכשרה', cv_url: 'קורות חיים', verification_status: 'מצב בדיקה',
  person_experience_records: 'ניסיון מקצועי', person_recommenders: 'ממליצים',
  number: 'מספר', title: 'כותרת', code: 'תת סל', status: 'מצב', validity: 'תוקף', expiry: 'תוקף',
  submitted_at: 'תאריך הגשה', questions: 'שאלות', label: 'נוסח', answer: 'תשובה',
  answer_extra: 'תשובה משלימה', content: 'תוכן', notes: 'הערות', name: 'שם',
  group: 'תחום', criteria: 'קריטריונים', students: 'מענה לתלמידים',
  educators: 'מענה לצוותי חינוך', evidence: 'אסמכתאות', verified: 'בדיקת עמידה',
  organization: 'ארגון', recommender: 'שם הממליץ', period: 'תקופה', activity: 'פעילות',
  methods: 'דרכי הפעלה', skills_values: 'מיומנויות וערכים', meeting_label: 'מפגש',
  age_stage: 'שלב גיל', duration_minutes: 'דקות', date: 'תאריך', detail: 'פירוט',
  role: 'תפקיד', contact: 'איש קשר', url: 'קישור', document_url: 'מסמך',
  evidence_url: 'אסמכתא', contact_name: 'איש קשר', phone: 'טלפון', relation: 'מהות הקשר',
  eligibility: 'התאמה לתנאי סף', cv_attached: 'קורות חיים צורפו',
  development_experience: 'ניסיון בפיתוח', teaching_experience: 'ניסיון בהוראה',
  experience_domain: 'תחום ניסיון', tender_year: 'שנת מכרז',
  original_question: 'נוסח השאלה המקורי', text: 'תשובה'
};

export const historyAreaLabel = (key) => Object.hasOwn(labels, key) ? labels[key] : 'מידע בתיק';

function comparable(value) {
  return value == null || value === '' || (Array.isArray(value) && !value.length) ? null : value;
}

export function historyChanges(area, previous, next) {
  if (area !== 'details') return [{ label: historyAreaLabel(area), previous, next }];
  const fields = Object.keys({ ...previous, ...next }).filter((key) =>
    Object.hasOwn(labels, key) && JSON.stringify(comparable(previous?.[key])) !== JSON.stringify(comparable(next?.[key])));
  return fields.length ? fields.map((key) => ({ label: labels[key], previous: previous?.[key], next: next?.[key] }))
    : [{ label: historyAreaLabel(area), previous, next }];
}

export function historyValue(value, area, escape, names = new Map()) {
  if (value == null || value === '') return '—';
  if (!Object.hasOwn(labels, area) && area !== 'section' && area !== 'form') return 'פרטים אינם זמינים לתצוגה';
  if (area === 'developer_ids' || area === 'operator_ids') {
    return escape((Array.isArray(value) ? value : [value]).map((id) => names.get(id) || 'שם לא זמין').join(', ')) || '—';
  }
  if (Array.isArray(value)) return value.length
    ? `<ul class="gt-history-values">${value.map((item) => `<li>${historyValue(item, area, escape, names)}</li>`).join('')}</ul>` : '—';
  if (typeof value === 'object') {
    const entries = Object.entries(value).flatMap(([key, item]) => {
      const label = Object.hasOwn(labels, key) ? labels[key]
        : area === 'sections' && ADMIN_SECTIONS[Number(key) - 1] ? `סעיף ${Number(key)}`
          : area === 'excel_templates' && /^\d+$/.test(key) ? `טופס ${Number(key)}` : '';
      return label ? [`<dt>${label}</dt><dd>${historyValue(item, area === 'sections' ? 'section' : area === 'excel_templates' ? 'form' : key, escape, names)}</dd>`] : [];
    });
    if (entries.length) return `<dl class="gt-history-values">${entries.join('')}</dl>`;
    if (area === 'final_answers') {
      const answers = Object.values(value).map((item) => historyValue(item, 'answer', escape, names));
      return answers.length ? `<ul class="gt-history-values">${answers.map((item) => `<li>${item}</li>`).join('')}</ul>` : '—';
    }
    return 'פרטים אינם זמינים לתצוגה';
  }
  if (typeof value === 'string' && /^(?:[a-f\d]{8}-[a-f\d-]{27}|[a-f\d]{32,})$/i.test(value)) return '—';
  if (typeof value === 'boolean') return value ? 'כן' : 'לא';
  return escape(area === 'code' && BASKETS[value] ? `${value} · ${BASKETS[value]}` : value);
}
