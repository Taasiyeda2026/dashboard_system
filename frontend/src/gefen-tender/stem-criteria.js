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

export function renderStemCriteria(payload, escape) {
  const groups = Array.isArray(payload.stem_criteria) ? payload.stem_criteria : [];
  const stats = stemAssessment(payload);
  if (!groups.length) return '<div class="gt-empty" data-stem-empty>קריטריוני STEM טרם הוזנו.</div>';
  return `<div data-stem-workspace>
    ${groups.map((group, gi) => {
      const stat = stats.groups[gi];
      const title = /[א-ת]/.test(group.group || '') ? group.group : `תחום ${gi + 1}`;
      return `<details class="gt-details" data-stem-group-panel="${gi}"><summary>
        <strong>${escape(title)}</strong> · ${stat.filled}/${stat.total} מולאו
        · ${stat.mappingVerified ? `מינימום ${stat.minimum} · ${stat.quotaMet ? 'עומד בדרישה' : 'מתחת למינימום'}` : 'נדרשת בדיקה'}
      </summary>
        ${(group.criteria || []).map((criterion, ci) => {
          const attrs = (field) => `data-stem-group="${gi}" data-stem-criterion="${ci}" data-stem-field="${field}"`;
          const hasAnswer = Boolean(String(criterion.students || '').trim() || String(criterion.educators || '').trim());
          const evidenceChecked = criterion.verified === true && Boolean(String(criterion.evidence || '').trim());
          return `<details class="gt-details"><summary>${escape(criterion.label || 'נוסח הקריטריון חסר')} · ${hasAnswer ? 'מולא' : 'חסר'} · ${evidenceChecked ? 'עומד בדרישה' : 'נדרשת בדיקה'}</summary>
            <div class="gt-grid-2">
              <label>מענה לתלמידים<textarea rows="4" ${attrs('students')}>${escape(criterion.students || '')}</textarea></label>
              <label>מענה לצוותי חינוך<textarea rows="4" ${attrs('educators')}>${escape(criterion.educators || '')}</textarea></label>
              <label>אסמכתאות לתוכנית<textarea rows="3" ${attrs('evidence')}>${escape(criterion.evidence || '')}</textarea></label>
              <label>בדיקת עמידה בדרישה<select ${attrs('verified')}><option value="false"${criterion.verified !== true ? ' selected' : ''}>נדרשת בדיקה</option><option value="true"${criterion.verified === true ? ' selected' : ''}>עומד בדרישה</option></select></label>
              <label>הערות<textarea rows="2" ${attrs('notes')}>${escape(criterion.notes || '')}</textarea></label>
            </div>
          </details>`;
        }).join('')}</details>`;
    }).join('')}</div>`;
}
