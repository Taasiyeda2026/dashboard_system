// Candidate recommendations per project knowledge v1.4. Neither recommendation nor route is a selection.
export const preparationGroups = [
  { key: 'renewal', label: 'חידוש', items: [
    ['960', 'יזמות בתעשייה הדור הבא', [112], 'חריגה בעדיפות'],
    ['46091', 'רוקחים עולם – יזמות בתחום הפרמצבטיקה', [112], 'רגיל · מותנה'],
    ['13990', 'התנסות בתעשייה – מהכיתה אל לב התעשייה', [112], 'רגיל · מותנה'],
    ['27342', 'מעבדת המשחקים – GAME LAB', [106], 'חריגה · מותנה'],
    ['3604', 'פורצות דרך – יזמות, העצמה, טכנולוגיה', [112,116], 'חריגה · מותנה'],
  ] },
  { key: 'refresh', label: 'ריענון ועדכון תוכן', items: [
    ['9545', 'יסודות הבינה המלאכותית ויישומי GOOGLE', [], 'שימור'],
    ['53819', 'סוכני AI ויישומי הבינה בתעשיות המחר', [], 'שימור'],
    ['6089', 'ביומימיקרי – טכנולוגיה בהשראת הטבע', [105], 'חריגה · מותנה'],
    ['53828', 'ביומימיקרי מתקדם – הנדסה בהשראת הטבע', [105], 'רגיל · מותנה'],
    ['57651', 'ממציאים בחלל – SPIN OFF', [709], 'מסגרת · מותנה'],
    ['57646', 'NEW SPACE – מדע וטכנולוגיות חלל', [105], 'רגיל · מותנה'],
  ] },
  { key: 'new', label: 'תוכניות חדשות', items: [
    ['75021', 'מפתחים עם ארדואינו', [105], 'רגיל · מותנה'],
    ['75024', 'סודות האור – מדע וטכנולוגיה', [105], 'רגיל · מותנה'],
    ['75028', 'ממציאים עם מיקרוביט', [105], 'רגיל · מותנה'],
    ['75030', 'מעבדת האפליקציות – APP LAB', [112], 'רגיל · מותנה'],
    ['75031', 'יוצרים בסקראץ׳', [112], 'רגיל · מותנה'],
    ['67867', 'מנהיגות ירוקה', [], ''],
  ] },
  { key: 'lab', label: 'INNOVATION LAB', items: [
    ['p-new-innovation-lab', 'INNOVATION LAB', [], ''],
  ] },
  { key: 'rights', label: 'מיצוי אישורים ומזהים בלבד', items: [
    ['2639', 'יזמות דיגיטלית IOT', []],
    ['9546', 'Ready Skills Go', []],
    ['9516', 'עתידולוגיה, מפצחים את אתגרי העתיד', []],
    ['46226', 'קלכלית', []],
    ['14139', 'לצעוד קדימה 4.0', []],
    ['958', 'רוקחים עולם', []],
  ] }
];
// The consolidated LAB dossier keeps its stable planning identity after receiving a ministry number.
export const programIdentity = row => row?.id === 'p-new-innovation-lab' ? row.id : String(row?.payload?.number || row?.id || '');
const items = preparationGroups.flatMap(group => group.items.map(([id,title,codes,route]) => ({id,title,codes,route:route || '',group:group.key,label:group.label})));
export const preparationEntry = row => items.find(item => item.id === programIdentity(row));
// Hide these registrations from the working interface without deleting their historical data.
const hiddenProgramIds = new Set(['958','14139','46226','p-new-google-ai','p-new-ai-innovation-lab','p-new-space-innovation-lab','p-new-bio-innovation-lab','p-new-bio-advanced-innovation-lab']);
export const isHiddenTenderProgram = row => row?.kind==='program' && hiddenProgramIds.has(programIdentity(row));
// Approved display names never overwrite the original ministry record.
const archivedWorkTitles = {'67867':'מנהיגות ירוקה'};
export const programWorkTitle = row => preparationEntry(row)?.title || archivedWorkTitles[programIdentity(row)] || row?.title || '';
// A decision about reusing a registration is not a submission or an approval.
export const registrationDecisionOptions = [['','טרם הוחלט'],['convert','הסבה'],['not_use','לא להגיש']];
export function registrationDecision(row) {
  if (preparationEntry(row)?.group!=='rights') return '';
  const value = row?.payload?.registration_decision_2027;
  return registrationDecisionOptions.some(([key])=>key===value) ? value : '';
}
export function setRegistrationDecision(row, value) {
  assertDecisionUnlocked(row.payload);
  if (isHiddenTenderProgram(row) || preparationEntry(row)?.group!=='rights' || !registrationDecisionOptions.some(([key])=>key===value)) throw Error('החלטה לא תקינה');
  return {...row.payload, registration_decision_2027:value};
}
export const isPreparationProgram = row => Boolean(preparationEntry(row) && preparationEntry(row).group !== 'rights');
export function preparationRows(rows, archived = false) {
  const programs = rows.filter(row => row.kind === 'program' && !isHiddenTenderProgram(row));
  if (archived) return programs.filter(row => !isPreparationProgram(row) && preparationEntry(row)?.group !== 'rights').map(row => ({
    id: programIdentity(row), title: programWorkTitle(row), codes: [], group: 'archive', label: 'ללא טיפול וארכיון', row
  }));
  return items.filter(item=>!hiddenProgramIds.has(item.id)).map(item => {
    const matching = programs.filter(row => programIdentity(row) === item.id);
    // Never silently substitute 67861 for 3604 or duplicate a dossier.
    return {...item, row: matching.length === 1 ? matching[0] : null, conflict: matching.length > 1};
  });
}
// Treatment is a planning category, not an approval or a submission decision.
export const treatmentTypes = ['הגשה חדשה','חידוש אישור','עדכון תוכן','החזרה לפעילות','עדכון אישור','שיפור אישור'];
export function treatmentOptions(item) {
  if (!item || item.group === 'archive' || hiddenProgramIds.has(item.id)) return [];
  return item.group === 'rights' ? ['עדכון אישור','שיפור אישור'] : treatmentTypes;
}
export function treatmentType(item) {
  if (!item || item.group === 'archive') return '';
  const saved = item.row?.payload?.treatment_type_2027;
  if (treatmentOptions(item).includes(saved)) return saved;
  if (item.group === 'rights') return 'עדכון אישור';
  if (item.id === '57651') return 'שיפור אישור';
  if (['960','27342'].includes(item.id)) return 'החזרה לפעילות';
  if (item.group === 'renewal') return 'חידוש אישור';
  if (item.group === 'refresh') return 'עדכון תוכן';
  if (['new','lab'].includes(item.group)) return 'הגשה חדשה';
  return '';
}
export function setTreatmentType(row,value) {
  assertDecisionUnlocked(row.payload);
  const plan = preparationEntry(row);
  if (!plan || isHiddenTenderProgram(row) || !treatmentOptions(plan).includes(value)) throw Error('סוג טיפול לא תקין');
  return {...row.payload,treatment_type_2027:value};
}
export function treatmentMetrics(items) {
  return treatmentTypes.map(label=>({label,count:items.filter(item=>treatmentType(item)===label).length}));
}
export function isDecisionLocked(row) {
  return row?.payload?.decision_locked_2027 === true;
}
function assertDecisionUnlocked(p) {
  if (p?.decision_locked_2027 === true) throw Error('ההחלטה נעולה');
}
export function canLockDecision(row) {
  const plan=preparationEntry(row);
  if (!plan || isHiddenTenderProgram(row)) return false;
  if (plan.group==='rights') return Boolean(registrationDecision(row));
  const recommended=recommendedSubmissionCodes({...plan,row});
  const associations=(row.payload?.associations||[]).filter(a=>+a.code!==706);
  const decisions=associations.filter(a=>decisionState(a));
  if (recommended.length) return recommended.every(code=>decisions.some(a=>+a.code===code));
  return Boolean(unscopedDecision(row) || decisions.length);
}
export function setDecisionLock(row,locked) {
  if (!preparationEntry(row) || isHiddenTenderProgram(row) || typeof locked!=='boolean' || (locked && !canLockDecision(row))) throw Error('נדרשת החלטה לפני נעילה');
  const plan=preparationEntry(row);
  const snapshot=locked ? {treatment_type_2027:treatmentType({...plan,row}), ...(plan.group!=='rights' ? {recommended_scope_2027:recommendedScope({...plan,row})} : {})} : {};
  return {...row.payload,...snapshot,decision_locked_2027:locked};
}
export const explicitlySelected = a => a?.submission_selected === true;
export function preparationAssociations(row) {
  const plan = preparationEntry(row);
  if (!plan || plan.group === 'rights') return [];
  const existing = row?.payload?.associations || [];
  return existing.filter(a => explicitlySelected(a) && +a.code !== 706);
}
export function preparationCodes(row) {
  return preparationAssociations(row).map(a => +a.code);
}
// Decision status is distinct from ministry approval and from proposed scope.
export function decisionState(a) {
  if (a?.submission_decision) return a.submission_decision;
  return explicitlySelected(a) ? (+a.code >= 700 ? 'frame' : 'regular') : '';
}
// One decision label per route; historical execution states remain intact.
export function submissionChoice(a) {
  const state = decisionState(a);
  return state.startsWith('exception_') ? 'exception' : state;
}
export const exceptionStatusOptions = [
  ['exception_prepare','בהכנה'],['exception_sent','נשלחה'],['exception_approved','אושרה']
];
export function submissionChoiceOptions(rows,row,code) {
  const a=(row?.payload?.associations || []).find(a=>+a.code===+code);
  const options=[['','טרם הוחלט']];
  if (+code>=700) options.push(['frame','הגשה למסגרת']);
  else {
    options.push(['regular','הגשה רגילה']);
    if (!decisionError(rows,row,code,'exception_prepare') || submissionChoice(a)==='exception') options.push(['exception','הגשה בחריגה']);
  }
  return [...options,['details_only','עדכון פרטים בלבד'],['not_submit','לא להגיש']];
}
export function setSubmissionChoice(p,code,choice) {
  const state=decisionState((p.associations || []).find(a=>+a.code===+code));
  return setDecision(p,code,choice==='exception' ? (state.startsWith('exception_') ? state : 'exception_prepare') : choice);
}
// Programs without a proposed scope may be declined without inventing a basket.
// Recommendations are user-editable planning data, never a submission decision.
export const recommendedScopeGroups = [
  {label:'תתי סלים', options:[
    ['112','112 – חדשנות, יזמות ויזמות טכנולוגית'],
    ['105','105 – תחומי מדע, טכנולוגיה ומתמטיקה'],
    ['114','114 – חינוך טכנולוגי: התנסות, תעשייה ושירותים'],
    ['106','106 – מיומנויות למידה הוראה']
  ]},
  {label:'מסגרות ו-STEM', options:[
    ['708','708 – חוסן אישי ומצוינות חברתית־ערכית'],
    ['709','709 – מצוינות – תקומה ותנופה'],
    ['stem','STEM'],
    ['706','706 – STEM היסטורי']
  ]}
];
const recommendedScopeValues = recommendedScopeGroups.flatMap(g=>g.options.map(([value])=>value));
const submitScopeValues = ['112','105','114','106','708','709'];
export function recommendedScope(item) {
  if (!item || item.group==='rights' || item.group==='archive') return '';
  const payload=item.row?.payload || {};
  if (Object.hasOwn(payload,'recommended_scope_2027')) {
    return recommendedScopeValues.includes(payload.recommended_scope_2027) ? payload.recommended_scope_2027 : '';
  }
  return (item.codes||[]).map(String).find(v=>submitScopeValues.includes(v)) || '';
}
export function hasHistoricalStem(row) {
  return [...(row?.payload?.associations || []),...currentApprovals(row)].some(a=>+a.code===706);
}
export function setRecommendedScope(row,value) {
  assertDecisionUnlocked(row.payload);
  if (!isPreparationProgram(row) || (value!=='' && !recommendedScopeValues.includes(value)) || (value==='706' && !hasHistoricalStem(row))) throw Error('שיוך לא תקין');
  return {...row.payload,recommended_scope_2027:value};
}
export function recommendedSubmissionCodes(item) {
  const scope=recommendedScope(item);
  return submitScopeValues.includes(scope) ? [Number(scope)] : [];
}
export const unscopedDecisionOptions = [['','טרם הוחלט'],['details_only','עדכון פרטים בלבד'],['not_submit','לא להגיש']];
export function unscopedDecision(row) {
  const value = row?.payload?.planning_decision_2027;
  return unscopedDecisionOptions.some(([key])=>key===value) ? value : '';
}
export function setUnscopedDecision(row,value) {
  assertDecisionUnlocked(row.payload);
  const plan=preparationEntry(row);
  if (!plan || plan.group==='rights' || recommendedSubmissionCodes({...plan,row}).length || (row.payload.associations||[]).some(a=>decisionState(a) && +a.code!==706) || !unscopedDecisionOptions.some(([key])=>key===value)) throw Error('החלטה לא תקינה');
  return {...row.payload,planning_decision_2027:value};
}
export function setDecision(p, code, decision) {
  assertDecisionUnlocked(p);
  code = Number(code);
  const allowed = code >= 700 ? ['', 'not_submit', 'details_only', 'frame'] : ['', 'not_submit', 'details_only', 'regular', 'exception_prepare', 'exception_sent', 'exception_approved'];
  if (code === 706 || !Number.isInteger(code) || !allowed.includes(decision)) throw new Error('החלטה לא תקינה');
  const associations = [...(p.associations || [])];
  const i = associations.findIndex(a => +a.code === code);
  if (i < 0 && !decision) return p;
  const next = {...(i < 0 ? {code, status:'טיוטה', validity:'', questions:[]} : associations[i]),
    submission_decision:decision,
    submission_selected:['regular','frame','exception_approved'].includes(decision)};
  if (i < 0) associations.push(next);
  else associations[i] = next;
  return {...p, associations, ...(decision && Object.hasOwn(p,'planning_decision_2027') ? {planning_decision_2027:''} : {})};
}
export function explicitSelection(p, code) {
  const a = (p.associations || []).find(x => +x.code === +code);
  return setDecision(p, code, explicitlySelected(a) ? '' : +code >= 700 ? 'frame' : 'regular');
}
export function decisionCounts(rows, excludeId, excludeCode) {
  const decisions = rows.filter(isPreparationProgram).flatMap(r=>(r.payload?.associations || [])
    .filter(a=>+a.code!==706 && !(r.id===excludeId && +a.code===+excludeCode)));
  const regular = decisions.filter(a=>+a.code<700 && decisionState(a)==='regular' && explicitlySelected(a)).length;
  const exceptionPrepare = decisions.filter(a=>decisionState(a)==='exception_prepare').length;
  const exceptionSent = decisions.filter(a=>decisionState(a)==='exception_sent').length;
  const exceptionApproved = decisions.filter(a=>decisionState(a)==='exception_approved' && explicitlySelected(a)).length;
  const frames = decisions.filter(a=>+a.code>=700 && decisionState(a)==='frame' && explicitlySelected(a));
  return {regular,exceptionPrepare,exceptionSent,exceptionApproved,frames:frames.length,frameCodes:[...new Set(frames.map(a=>+a.code))]};
}
export const PLANNING_REGULAR_LIMIT = 8;
export const OFFICIAL_REGULAR_LIMIT = 5;
export function decisionError(rows, row, code, decision) {
  const counts = decisionCounts(rows,row.id,code);
  if (decision==='regular' && counts.regular>=PLANNING_REGULAR_LIMIT) return 'מכסת שמונה ההצעות להכנה מלאה';
  if (decision==='frame' && counts.frameCodes.some(c=>c!==+code)) return 'ניתן לבחור מסגרת אחת בלבד מעבר למכסה';
  const current = decisionState((row.payload?.associations || []).find(a=>+a.code===+code));
  if (['exception_sent','exception_approved'].includes(current) && decision==='regular') return 'נדרש לברר את מעבר המסלול מול המשרד לפני הגשה רגילה';
  if (decision.startsWith('exception_') && !['960:112','27342:106','6089:105','13990:112','13990:114','46091:112','3604:116','3604:112','6089:106'].includes(programIdentity(row)+':'+code)) return 'אין בסיס מאומת לבחינת חריגה בשיוך זה';
  return '';
}

export const supportedPreparationCodes = [105,112,114,708,709];
// Bulk exports of selected proposals must never inherit legacy status flags.
export function exportScopes(row, mode, scope) {
  if (!isPreparationProgram(row)) return [];
  const selected = (row.payload.associations || []).filter(explicitlySelected).map(a=>+a.code);
  const available = (mode === 'selected' ? selected : preparationCodes(row)).filter(c=>supportedPreparationCodes.includes(c));
  if (scope === 'stem') return mode === 'draft' && selected.some(c=>c===105||c===114) ? ['stem'] : [];
  return [...new Set(scope == null ? available : available.filter(c=>c===+scope))];
}

// Keep verified ministry approvals independent of proposal/draft status.
export function currentApprovals(row) {
  const p = row?.payload || {};
  const verified = p.verified_current_approvals;
  return Array.isArray(verified?.items) ? verified.items : (p.associations || []).filter(a => a.status === 'בתוקף');
}
