import { OFFICIAL_HEADERS } from './excel-templates.js';

// One-time initialization for the two programs approved for basket 706.
const STEM_INITIALIZATION_TARGETS = { 'p-960': 960, 'p-46091': 46091 };

export function initializeStemPayload(row, payload, template) {
  if (row?.kind !== 'program' || STEM_INITIALIZATION_TARGETS[row.id] !== Number(payload?.number)) return null;
  const associations = payload.associations || [];
  if (!associations.some(({ code }) => Number(code) === 112)
    || associations.some(({ code }) => Number(code) === 706)
    || Object.hasOwn(payload, 'stem_criteria')) return null;

  const questions = template?.associations?.find(({ code }) => Number(code) === 706)?.questions;
  const groups = template?.stem_criteria;
  if (questions?.length !== 5 || groups?.length !== 5
    || !questions.every((q, i) => q.id === `706.${i + 1}` && Number(q.number) === i + 1 && q.label)
    || !groups.every((group, i) => group.group && group.criteria?.length === [4, 4, 5, 2, 3][i])
    || !groups.flatMap((group) => group.criteria).every((criterion, i) => Number(criterion.id) === i + 1 && criterion.label)) return null;

  return {
    ...payload,
    associations: [...associations, {
      code: 706, status: 'להגיש', validity: '', mapping_verified: false,
      questions: questions.map(({ id, number, label, order, requirements }) => ({
        id, number, label, order, ...(requirements ? { requirements } : {}),
        answer: '', answer_extra: '', mapping_verified: false
      }))
    }],
    stem_criteria: groups.map(({ group, minimum, criteria }) => ({
      group, minimum,
      criteria: criteria.map(({ id, label }) => ({ id, label, students: '', educators: '', verified: false }))
    }))
  };
}

/** Existing live STEM structure: groups with criteria[id,label,students,educators].
 * Official source references are not evidence of a program meeting a criterion.
 * Mapping verification is separate from both answer fill and human verification.
 */
const text = (value) => typeof value === 'string' ? value.trim() : '';

export function stemAssessment(payload = {}) {
  const groups = Array.isArray(payload.stem_criteria) ? payload.stem_criteria : [];
  const mapping = payload.stem_mapping || {};
  const mapped = mapping.verified === true && Boolean(text(mapping.source_url));
  const details = groups.map((group) => {
    const criteria = Array.isArray(group.criteria) ? group.criteria : [];
    const minimum = Number(group.minimum);
    const mappingVerified = mapped && Number.isInteger(minimum) && minimum >= 0 && minimum <= criteria.length
      && group.source === mapping.source_url && criteria.every((criterion) => criterion.source === mapping.source_url && text(criterion.label));
    const filled = criteria.filter((criterion) => text(criterion.students) || text(criterion.educators)).length;
    const supported = criteria.filter((criterion) => text(criterion.evidence)).length;
    const compliant = criteria.filter((criterion) => text(criterion.evidence) && criterion.verified === true).length;
    return { total: criteria.length, filled, supported, compliant, minimum, mappingVerified,
      quotaMet: mappingVerified && compliant >= minimum };
  });
  return {
    groups: details, total: details.reduce((n, g) => n + g.total, 0),
    filled: details.reduce((n, g) => n + g.filled, 0),
    supported: details.reduce((n, g) => n + g.supported, 0),
    mappingVerified: details.length > 0 && details.every((g) => g.mappingVerified),
    quotaMet: details.length > 0 && details.every((g) => g.quotaMet)
  };
}

export function collectStemCriteria(payload, elements) {
  const groups = structuredClone(payload.stem_criteria || []);
  for (const element of elements) {
    const group = groups[Number(element.dataset.stemGroup)];
    const criterion = group?.criteria?.[Number(element.dataset.stemCriterion)];
    const field = element.dataset.stemField;
    if (!criterion || !['students', 'educators', 'evidence', 'verified', 'notes'].includes(field)) continue;
    criterion[field] = field === 'verified' ? element.value === 'true' : element.value;
  }
  return groups;
}

export function renderStemCriteria(payload, escape, required = true) {
  const groups = Array.isArray(payload.stem_criteria) ? payload.stem_criteria : [];
  const titles = [1, 7, 13, 20, 23].map((row) => OFFICIAL_HEADERS[151][`A${row}`]);
  const official = groups.length === titles.length && groups.every((group, i) => group.criteria?.length === [4, 4, 5, 2, 3][i]);
  if (!groups.length) return required ? '<div class="gt-empty" data-stem-empty>קריטריוני STEM טרם הוזנו.</div>' : '';
  return `<div class="gt-overflow gt-stem-workspace" data-stem-workspace><table class="gt-table"><tbody>
    ${groups.map((group,gi)=>`<tr><th colspan="3">${escape((official && titles[gi]) || group.group || group.title || '')}</th></tr>
      ${gi === 3 && official ? '' : '<tr><th>קריטריונים</th><th>תלמידים</th><th>צוותי חינוך</th></tr>'}
      ${(group.criteria || []).map((criterion,ci)=>`<tr><th scope="row">${escape(criterion.label)}</th>
        ${['students','educators'].map(field=>`<td><textarea rows="5" data-stem-group="${gi}" data-stem-criterion="${ci}" data-stem-field="${field}">${escape(criterion[field] || '')}</textarea></td>`).join('')}
      </tr>`).join('')}`).join('')}
    </tbody></table></div>`;
}
