// Approved preparation scope. A plan entry is not a ministry submission or approval.
export const preparationGroups = [
  { key: 'renewal', label: 'חידוש', items: [
    ['960', 'יזמות בתעשייה הדור הבא', [112,114]],
    ['46091', 'רוקחים עולם – יזמות בפרמצבטיקה', [112]],
    ['13990', 'התנסות בתעשייה – מהכיתה אל לב התעשייה', [112,114]],
    ['27342', 'מעבדת המשחקים – GAME LAB', [112,106]],
    ['3604', 'פורצות דרך – יזמות, העצמה, טכנולוגיה', [112,114,116]],
  ] },
  { key: 'refresh', label: 'ריענון ועדכון תוכן', items: [
    ['9545', 'יסודות הבינה המלאכותית', [112,105,116]],
    ['53819', 'חדשנות טכנולוגית – יישומי Google AI', [112,105,709]],
    ['6089', 'ביומימיקרי – טכנולוגיה בהשראת הטבע', [112,105,106,709]],
    ['53828', 'ביומימיקרי מתקדם – הנדסה בהשראת הטבע', [112,105,709]],
    ['57651', 'ממציאים בחלל – SPIN OFF', [112,709]],
    ['57646', 'NEW SPACE – מדע וטכנולוגיות חלל', [112,105,709]],
  ] },
  { key: 'new', label: 'תוכניות חדשות', items: [
    ['75021', 'מפתחים עם ארדואינו', [105,112,709]],
    ['75024', 'סודות האור – מדע וטכנולוגיה', [105,112,709]],
    ['75028', 'ממציאים עם מיקרוביט', [105,112,709]],
    ['75030', 'מעבדת האפליקציות – APP LAB', [112,116]],
    ['75031', 'יוצרים בסקראץ׳', [112,116]],
  ] },
  { key: 'lab', label: 'INNOVATION LAB', items: [
    ['p-new-ai-innovation-lab', 'AI INNOVATION LAB', [105,112,709]],
    ['p-new-space-innovation-lab', 'SPACE INNOVATION LAB', [105,112,709]],
    ['p-new-bio-advanced-innovation-lab', 'BIO ADVANCED INNOVATION LAB', [105,112,709]],
  ] },
  { key: 'rights', label: 'מיצוי אישורים ומזהים בלבד', items: [
    ['2639', 'יזמות דיגיטלית IOT', []],
    ['9546', 'Ready Skills Go', []],
    ['9516', 'עתידולוגיה', []],
    ['46226', 'קלכלית', []],
    ['14139', 'לצעוד קדימה 4.0', []],
    ['958', 'רוקחים עולם', []],
  ] }
];
export const programIdentity = row => String(row?.payload?.number || row?.id || '');
const items = preparationGroups.flatMap(group => group.items.map(([id,title,codes]) => ({id,title,codes,group:group.key,label:group.label})));
export const preparationEntry = row => items.find(item => item.id === programIdentity(row));
export const isPreparationProgram = row => Boolean(preparationEntry(row) && preparationEntry(row).group !== 'rights');
export function preparationRows(rows, archived = false) {
  const programs = rows.filter(row => row.kind === 'program');
  if (archived) return programs.filter(row => !isPreparationProgram(row) && preparationEntry(row)?.group !== 'rights').map(row => ({
    id: programIdentity(row), title: row.title, codes: [], group: 'archive', label: 'ללא טיפול וארכיון', row
  }));
  return items.map(item => {
    const matching = programs.filter(row => programIdentity(row) === item.id);
    // Never silently substitute 67861 for 3604 or duplicate a dossier.
    return {...item, row: matching.length === 1 ? matching[0] : null, conflict: matching.length > 1};
  });
}
export const explicitlySelected = a => a?.submission_selected === true;
export function preparationAssociations(row) {
  const plan = preparationEntry(row);
  if (!plan || plan.group === 'rights') return [];
  const existing = row?.payload?.associations || [];
  return [...new Set([...plan.codes, ...existing.filter(explicitlySelected).map(a => +a.code)])]
    .filter(code => code !== 706)
    .map(code => existing.find(a => +a.code === code) || {code, status: 'טיוטה מוצעת', questions: [], preparation_only: true});
}
export function preparationCodes(row) {
  return preparationAssociations(row).map(a => +a.code);
}
export function explicitSelection(p, code) {
  const associations = [...(p.associations || [])];
  const i = associations.findIndex(a => +a.code === +code);
  if (i < 0) associations.push({code: +code, status: 'טיוטה', validity: '', questions: [], submission_selected: true});
  else associations[i] = {...associations[i], submission_selected: !explicitlySelected(associations[i])};
  return {...p, associations};
}

export const supportedPreparationCodes = [105,112,114,708,709];
// Bulk exports of selected proposals must never inherit legacy status flags.
export function exportScopes(row, mode, scope) {
  if (!isPreparationProgram(row)) return [];
  const selected = (row.payload.associations || []).filter(explicitlySelected).map(a=>+a.code);
  const available = (mode === 'selected' ? selected : preparationCodes(row)).filter(c=>supportedPreparationCodes.includes(c));
  if (scope === 'stem') return mode === 'draft' ? ['stem'] : [];
  return [...new Set(scope == null ? available : available.filter(c=>c===+scope))];
}
