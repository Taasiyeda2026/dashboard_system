/** Pure helpers for the idea approval screens (no DOM, no network). */

export const STATUS_LABELS = Object.freeze({
  draft: 'טיוטה',
  submitted: 'ממתין לבדיקה',
  approved: 'מאושר',
  needs_fix: 'נדרש תיקון',
  rejected: 'לא מאושר'
});
export const DECISION_OPTIONS = Object.freeze([
  { value: 'approved', label: 'מאושר' },
  { value: 'needs_fix', label: 'נדרש תיקון' },
  { value: 'rejected', label: 'לא מאושר' }
]);
const EDITABLE = new Set(['draft', 'needs_fix', 'rejected']);

export const ideaIsEditable = (idea) => EDITABLE.has(idea?.status);

/** Fields shown for an activity; the topic field exists only when a mandatory topic applies. */
export function visibleFields(activity) {
  const topics = Array.isArray(activity?.topics) ? activity.topics : [];
  return (activity?.template?.fields || [])
    .filter((field) => field.key !== 'technology' && (field.conditional !== 'topic' || topics.length > 0))
    .map((field) => (field.key === 'topic_fit' && field.conditional === 'topic'
      ? { ...field, label: `${field.label}: ${topics.join(', ')}` }
      : field));
}

export function statusCounts(ideas = []) {
  const counts = { groups: ideas.length, draft: 0, submitted: 0, approved: 0, needs_fix: 0, rejected: 0 };
  for (const idea of ideas) if (idea.status in counts) counts[idea.status] += 1;
  return counts;
}

/** A pending decision belongs to the idea version that is under review. */
export function currentDecision(idea) {
  const decision = idea?.decision;
  return decision && Number(decision.version_no) === Number(idea.version_no) ? decision : null;
}
export function previousDecision(idea) {
  const decision = idea?.decision;
  return decision && Number(decision.version_no) < Number(idea.version_no) ? decision : null;
}

export function pendingIdeas(activity) {
  return (activity?.ideas || []).filter((idea) => idea.status === 'submitted');
}
/** Every pending idea has a saved (unreleased) decision, so the batch can be sent. */
export function readyToRelease(activity) {
  const pending = pendingIdeas(activity);
  return pending.length > 0 && pending.every((idea) => {
    const decision = currentDecision(idea);
    return decision && decision.released === false;
  });
}

export function isOverdue(dueDate, today = new Date()) {
  const due = String(dueDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  const ymd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return due < ymd;
}

export function activityTitle(activity) {
  return [activity?.school, activity?.activity_name, [activity?.grade, activity?.class_group].filter(Boolean).join(' ')]
    .map((part) => String(part || '').trim()).filter(Boolean).join(' · ');
}

export function activityNeedsInstructorAction(activity) {
  return (activity?.ideas || []).some(ideaIsEditable) || (activity?.ideas || []).length === 0;
}

// ---------------------------------------------------------------- tracking
export const TRACKING_COLUMNS = Object.freeze([
  ['school', 'בית ספר'], ['activity_name', 'קורס'], ['grade', 'כיתה'], ['instructors', 'מדריך'],
  ['approver_name', 'מנהל אחראי'], ['funding', 'גורם מממן'], ['due_date', 'מועד הגשה'],
  ['groups', 'קבוצות'], ['submitted', 'הוגשו'], ['pending', 'ממתינים לבדיקה'],
  ['needs_fix', 'נדרשים לתיקון'], ['approved', 'מאושרים'], ['rejected', 'לא מאושרים']
]);

export function trackingFilterOptions(rows = []) {
  const distinct = (key) => [...new Set(rows.map((row) => String(row[key] || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'he'));
  return { school: distinct('school'), activity_name: distinct('activity_name'), approver_name: distinct('approver_name'), funding: [...new Set(rows.flatMap(row => fundingParts(row.funding)))].sort((a,b) => a.localeCompare(b,'he')) };
}

export function filterTracking(rows = [], filters = {}) {
  const q = String(filters.q || '').trim().toLocaleLowerCase('he');
  return rows.filter((row) => {
    for (const key of ['school', 'activity_name', 'approver_name']) {
      if (filters[key] && String(row[key] || '') !== filters[key]) return false;
    }
    if (filters.funding && !fundingParts(row.funding).includes(filters.funding)) return false;
    if (filters.pendingOnly && !(Number(row.pending) > 0)) return false;
    if (!q) return true;
    return [row.school, row.activity_name, row.grade, row.instructors, row.approver_name, row.funding]
      .some((value) => String(value || '').toLocaleLowerCase('he').includes(q));
  });
}

const fundingParts = value => [...new Set(String(value || '').split(/[·+]/u).map(v => v.trim()).filter(Boolean))];
export const cleanTrackingFunding = value => fundingParts(value).join(' · ');

export function trackingExportRows(rows, formatDate = (value) => value) {
  return [TRACKING_COLUMNS.map(([, label]) => label), ...rows.map((row) => TRACKING_COLUMNS.map(([key]) => {
    if (key === 'due_date') return row.due_date ? formatDate(row.due_date) : '';
    if (key === 'funding') return cleanTrackingFunding(row[key]);
    return row[key] ?? '';
  }))];
}
