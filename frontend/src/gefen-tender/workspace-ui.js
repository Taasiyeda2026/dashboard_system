import { limitedAnswerText } from './questionnaire-112.js';
import { documentsFilled } from './program-records.js';
import { answerText } from './final-answers.js';

import { requiresSubmission } from './workspace-readiness.js';

function associationStats(association) {
  const questions = Array.isArray(association?.questions) ? association.questions : [];
  const filled = questions.filter((q) =>
    Boolean(String(answerText(q.answer) || '').trim())
  ).length;
  const over = questions.filter((q) => {
    const value = limitedAnswerText({ ...q, code: association.code });
    return (Number(q.limit) > 0 && value.length > Number(q.limit))
      || (Number(q.limit_words) > 0 && value.trim().split(/\s+/).filter(Boolean).length > Number(q.limit_words));
  }).length;
  return { total: questions.length, filled, missing: questions.length - filled, over };
}

export function programWorkspaceStats(row) {
  const payload = row?.payload || {};
  const associations = payload.associations || [];
  const active = associations.filter(requiresSubmission);
  const stats = active.map(associationStats);
  const questionTotal = stats.reduce((sum, item) => sum + item.total, 0);
  const filled = stats.reduce((sum, item) => sum + item.filled, 0);
  const missing = stats.reduce((sum, item) => sum + item.missing, 0);
  const over = stats.reduce((sum, item) => sum + item.over, 0);
  const hasDocuments = documentsFilled(payload);
  const answerState = !active.length ? 'not-required' : !questionTotal ? 'unverified'
    : over ? 'over'
      : filled === 0 ? 'missing'
        : missing ? 'partial' : 'filled';
  return {
    associationCount: associations.length,
    activeAssociationCount: active.length,
    questionTotal,
    filled,
    missing,
    over,
    hasDocuments,
    answerState,
    // Completion is content bookkeeping only; it is never proof of compliance.
    verifiedEvidence: active.length > 0 && active.every((a) => a.eligibility_verified === true)
  };
}

export function filterProgramRows(rows, filter) {
  if (!filter) return rows;
  return rows.filter((row) => {
    const stats = programWorkspaceStats(row);
    if (filter === 'missing') return stats.answerState === 'missing' || stats.answerState === 'unverified';
    if (filter === 'partial') return stats.answerState === 'partial';
    if (filter === 'over') return stats.over > 0;
    if (filter === 'missing-documents') return stats.activeAssociationCount > 0 && !stats.hasDocuments;
    if (filter === 'filled') return stats.answerState === 'filled';
    return true;
  });
}
