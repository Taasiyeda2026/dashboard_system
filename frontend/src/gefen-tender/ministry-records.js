import { ministryQuestions } from './ministry-forms.js';
import { groupAssessment, stemQuestions } from './ministry-stem.js';
import { answerText } from './final-answers.js';
import { visibleQuestionDocuments } from './question-documents.js';

export const codes = [105, 112, 114, 708, 709];
export const isSubmissionSelected = a => codes.includes(+a?.code) && (typeof a.submission_selected === 'boolean' ? a.submission_selected : ['תוכנית חדשה', 'חידוש / תוכנית חדשה', 'להגיש'].includes(a.status));
export const selectedCodes = (p) =>
  (p.associations || [])
    .filter(isSubmissionSelected)
    .map((a) => +a.code).filter((code, i, all) => all.indexOf(code) === i);
const normalized = (s) =>
  String(s || '')
    .replace(/[^א-תa-zA-Z0-9]/g, '')
    .toLowerCase();
const equivalents = {
  aims: /^(מהן )?מטרות (התוכנית|המענה)/,
  syllabus: /^תוכנית הלמידה/,
  theory: /תיאורטי ואמפירי|תיאורטי והאמפירי/,
  developers: /^ניסיון רלוונטי של מפתחי/,
  operators: /^ניסיון רלוונטי של מפעילי/,
  recommendations: /^3 המלצות/,
  institutes: /^פירוט המוסדות/,
  digital: /^במידה ובמסגרת התוכנית נעשה שימוש/,
  teaching: /יועברו רק בשפת ההוראה/,
  materials: /^יש לקרוא את המסמך המצורף בנושא חומרי/,
  ads: /^אני מאשר כי בפרסומי/,
  evaluation: /^מהם מדדי ההערכה/,
  supporting: /^מסמכים.*נוספים התומכים/,
};
function previous(q, questions) {
  if (q.unknown || ['check', 'menu'].includes(q.type) || q.key === 'stem') return;
  const matches = questions.filter(
    (x) => normalized(x.label) === normalized(q.label) || equivalents[q.key]?.test(x.label),
  );
  if (matches.length === 1) return matches[0];
}
export function entries(p, code) {
  const old = p.associations?.find((a) => Number(a.code) === +code)?.questions || [];
  const list = code === 'stem' ? stemQuestions(p) : ministryQuestions(code);
  const suggested = Number(code) === 709 ? excellenceDraft(p) : {};
  const stemSelector = list.find(q => ['domain','tech'].includes(q.key));
  const selectedStem = Boolean(stemSelector && /\bSTEM\b/i.test(p.ministry_20261222?.[stemSelector.id]?.answer ?? ''));
  return list.map((q) => {
    const src = previous(q, old);
    const record = p.ministry_20261222?.[q.id];
    const answer = record?.answer ?? q.answer ?? (src ? answerText(src.answer) : suggested[q.key] || '');
    const extra = record?.extra ?? answerText(src?.answer_extra);
    const links = [...visibleQuestionDocuments(p, code, q.id), ...(src?.id ? visibleQuestionDocuments(p, code, src.id) : [])];
    const evidence =
      record?.evidence ??
      (answerText(q.evidence) ||
        (Array.isArray(links)
          ? links
              .map((d) => d.url)
              .filter(Boolean)
              .join(' ')
          : ''));
    const text = q.type === 'yes' ? extra : answer;
    const over = Boolean(
      (q.limit && text.length > q.limit) || (q.words && text.trim().split(/\s+/).length > q.words),
    );
    const conditionalRequired = q.key === 'stem' && selectedStem;
    const needsEvidence = code === 'stem' || q.attachment === 'חובה';
    const evidencePresent = Boolean(evidence.trim() || links.length);
    const gap = q.unknown
      ? 'נדרש מקור'
      : over
        ? 'חריגה'
        : !answer.trim()
          ? q.required || conditionalRequired || code === 'stem'
            ? 'חסר'
            : 'רשות'
          : q.type === 'yes' && !['כן', 'לא'].includes(answer)
            ? 'נדרשת בחירה'
            : Array.isArray(q.choices) && !q.choices.includes(answer)
              ? 'נדרשת בחירה'
            : q.meetingMenu && !/^[1-9]\d*$/.test(answer.trim())
              ? 'נדרש מספר מפגשים תקין'
            : q.type === 'check' && answer !== 'כן'
              ? 'נדרש אישור'
              : ['materials', 'license', 'water'].includes(q.key) && answer === 'כן' && !extra.trim()
                ? 'חסר פירוט'
                : needsEvidence && !evidencePresent
                  ? 'חסרה אסמכתה'
                  : '';
    const approved = !gap && !!record?.approvedAt;
    const proposal = !record && Boolean(suggested[q.key]) && !src;
    return {
      ...q,
      conditionalRequired,
      proposal,
      origin: record?.origin ?? q.origin ?? src?.id,
      answer,
      extra,
      evidence,
      evidencePresent,
      over,
      gap,
      approved,
      state:
        gap ||
        (proposal
          ? 'הצעה לבחינה'
          : approved
            ? code === 'stem'
              ? 'מוכחת'
              : 'מאושר'
            : code === 'stem'
              ? 'חלקית'
              : 'לבדיקה'),
    };
  });
}
export function stemStatus(p) {
  return groupAssessment(
    entries(p, 'stem')
      .filter((q) => q.approved)
      .map((q) => q.number),
  );
}
export function visibleEntries(p, code) {
  const qs = entries(p, code);
  const selector = qs.find((q) => ['domain', 'tech'].includes(q.key));
  return qs.filter((q) => q.key !== 'stem' || /\bSTEM\b/i.test(selector?.answer || ''));
}

// Store only fields explicitly edited in the new version. Keep prior approvals as immutable snapshots.
export function revise(p, q, changes, approve = false) {
  const records = { ...p.ministry_20261222 };
  const last = records[q.id];
  const values = { answer: q.answer, extra: q.extra, evidence: q.evidence, ...changes };
  if (!approve && ['answer', 'extra', 'evidence'].every((k) => q[k] === values[k])) return p;
  if (approve && (q.gap || q.approved || Object.keys(changes).length))
    throw new Error('יש להשלים ולשמור לפני אישור');
  const history = [...(last?.history || [])];
  if (last?.approvedAt) {
    const { history: ignored, ...snapshot } = last;
    history.push(snapshot);
  }
  const now = new Date().toISOString();
  records[q.id] = {
    ...values,
    origin: q.origin ?? null,
    history,
    updatedAt: now,
    approvedAt: approve ? now : null,
  };
  return { ...p, ministry_20261222: records };
}

export function collectMinistry(p, root, code) {
  const qs = entries(p, code);
  for (const box of root.querySelectorAll('[data-ministry-id]')) {
    const q = qs.find((item) => item.id === box.dataset.ministryId);
    if (!q) continue;
    const changes = {};
    for (const el of box.querySelectorAll('[data-ministry-field][data-edited]')) {
      if (el.type === 'radio' && !el.checked) continue;
      changes[el.dataset.ministryField] = el.type === 'checkbox' ? (el.checked ? el.value : '') : el.value;
    }
    if (Object.keys(changes).length) p = revise(p, q, changes);
  }
  return p;
}

export function linkedFiles(p, scopes = selectedCodes(p)) {
  const files = [];
  function visit(value, scope) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.url === 'string' && /^https:\/\//i.test(value.url)) {
      files.push({
        scope,
        name: value.name || value.type || scope,
        url: value.url,
        date: value.uploaded_at || value.linked_at || '',
        source: value.source || 'קישור בתיק',
      });
      return;
    }
    for (const [name, child] of Object.entries(value)) visit(child, Array.isArray(value) ? scope : name);
  }
  for (const name of [
    'documents',
    'research_document',
    'evaluation_research_document',
    'syllabus_documents',
    'recommendations_documents',
    'experience_documents',
    'recommendation_documents',
  ])
    visit(p[name], name);
  for (const code of scopes) visit(p.question_documents?.[code], String(code));
  if (p.recommendations_folder_url) visit({ name: 'תיקיית המלצות', url: p.recommendations_folder_url }, 'המלצות');
  return [...new Map(files.map(file => [file.url, file])).values()];
}
export const stemReview = (p) =>
  p.associations?.some(
    (a) => +a.code === 706 && ['להגיש', 'תוכנית חדשה', 'חידוש / תוכנית חדשה'].includes(a.status),
  );

// Internal planning proposals, not claims of prior execution or a new association.
export function excellenceDraft(p) {
  const sessions = (p.syllabus_sessions || []).filter((s) => !s.optional && s.topic && s.content);
  if (!sessions.length || !stemReview(p)) return {};
  const first = sessions[0],
    last = sessions.at(-1);
  const example = sessions.find((s) => /חקר|בדיק|תצפי|תכנון|תיכון/.test(s.content)) || first;
  const drafts = {
    fit: `התוכנית מקדמת מצוינות באמצעות מעבר מ״${first.topic}״ ל״${last.topic}״. התלמידים יתעדו את השיקולים שלהם ויבחנו את התוצר לפי משוב.`,
    relevance: `מיקוד מוצע ל־STEM מתוך הסילבוס • ${example.topic} • ${example.content}`,
    culture: `בשלב ״${last.topic}״ כל צוות יציג ניסיון ראשוני ושיפור בעקבות קושי. המשוב יתייחס למאמץ, לאיכות ההסבר ולהישג ביחס לנקודת הפתיחה. כל צוות יבחר יעד לשיפור נוסף וינמק אותו.`,
    targets: `ב״${last.topic}״ כל צוות יתעד לפחות שיפור מנומק אחד. נמדוד את שיעור הצוותים שהציגו ראיה לשיפור ונבחן במחוון את בהירות ההסבר ואת הקשר בין הראיה למסקנה.`,
    active: `במפגש ״${example.topic}״ • ${example.content} כל תלמיד יציע כיוון עצמאי. הצוות ישווה חלופות, ישלב רעיונות וינמק את הבחירה.`,
  };
  return Object.fromEntries(Object.entries(drafts).filter(([k, v]) => k === 'culture' || v.length <= 250));
}

export function toggleSubmission(p, code) {
  if (!codes.includes(code)) return p;
  const associations = [...(p.associations || [])];
  const index = associations.findIndex(a => +a.code === code);
  const prior = associations[index];
  if (!prior) associations.push({ code, status: 'להגיש', validity: '', questions: [], submission_selected: true });
  else associations[index] = { ...prior, submission_selected: !isSubmissionSelected(prior) };
  return { ...p, associations };
}

export function questionState(q, stem = false) {
  if (q.approved) return 'מאושרת';
  if ((stem || q.attachment === 'חובה') && !(q.evidencePresent ?? Boolean(q.evidence.trim()))) return 'מסמך חסר';
  if (!q.answer.trim()) return q.extra || q.evidence ? 'חלקית' : q.required || q.conditionalRequired || stem ? 'חסרה' : 'רשות';
  return q.gap ? 'חלקית' : 'מלאה';
}

export function progress(qs) {
  const required = qs.filter(q => q.required || q.conditionalRequired || q.id.startsWith('stem.'));
  const approved = required.filter(q => q.approved).length;
  const missing = required.filter(q => q.gap).length;
  return { total: required.length, approved, missing };
}
