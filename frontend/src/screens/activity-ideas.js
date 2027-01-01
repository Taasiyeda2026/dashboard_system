/**
 * אישור רעיונות — one route, three role-based views over the same data:
 *   instructor: groups and ideas per assigned activity, draft / submit / correct
 *   approver:   submitted ideas, decision + reason per idea, then send all at once
 *   tracking:   compact table with filters and Excel export
 * The screen has no `load`, so student data never enters the shared screen cache or
 * localStorage; it lives in this module until the user leaves the route.
 * The server (RLS + RPC) enforces every permission; this file only shapes the UI.
 */
import * as XLSX from 'xlsx';
import { escapeHtml } from './shared/html.js';
import { dsScreenStack, dsEmptyState } from './shared/layout.js';
import { formatDateHe } from './shared/format-date.js';
import { showToast } from './shared/toast.js';
import { bindResearchMeeting } from '../activity-ideas/research-meetings.js';
import { ideasApi } from '../activity-ideas/api.js';
import {
  DECISION_OPTIONS, STATUS_LABELS, TRACKING_COLUMNS, activityTitle, cleanTrackingFunding, currentDecision, filterTracking,
  ideaIsEditable, isOverdue, pendingIdeas, previousDecision, statusCounts,
  trackingExportRows, trackingFilterOptions, visibleFields
} from '../activity-ideas/logic.js';
import { ensureActivityIdeasStyles } from '../activity-ideas/styles.js';

const freshView = () => ({
  formLanguage: 'he', status: 'idle', error: '', userId: '', tab: '', openRow: '', deepLink: '', access: null,
  work: { instructor: [], approver: [] }, tracking: [], trackingDirty: false, busy: false, rerender: null,
  filters: { q: '', school: '', activity_name: '', approver_name: '', funding: '', pendingOnly: false },
  reviewFilters: { q: '', status: 'all' },
  saved: new Set(), drafts: {}, picks: {}, reasons: {}, expanded: new Map(), history: new Map(), missingOnSubmit: new Map()
});
let view = freshView();

const dateHe = (value) => (value ? formatDateHe(String(value).slice(0, 10)) : '');
const chipKind = { approved: 'success', needs_fix: 'warning', rejected: 'danger', submitted: 'neutral', draft: 'neutral' };
const arabicStatus = { approved: 'مقبول', needs_fix: 'يحتاج إلى تعديل', rejected: 'مرفوض', submitted: 'بانتظار المراجعة', draft: 'مسودة' };
const statusLabel = status => formText(STATUS_LABELS[status] || status, arabicStatus[status] || status);
const statusChip = (status) => `<span class="ds-chip ds-chip--status ds-chip--status-${chipKind[status] || 'neutral'} ai-chip" role="status">${escapeHtml(statusLabel(status))}</span>`;

function tabsFor(access) {
  const tabs = [];
  if (access?.instructor) tabs.push({ key: 'instructor', label: 'הרעיונות שלי' });
  if (access?.approver) tabs.push({ key: 'approver', label: 'בדיקה' });
  if (access?.tracker) tabs.push({ key: 'tracking', label: 'מעקב' });
  return tabs;
}

// ---------------------------------------------------------------- data
async function readActivities(role, rowId = null) {
  const result = await ideasApi.workspace(role, rowId);
  const activities = (result?.activities || []).filter(activity => !rowId || activity.row_id === rowId);
  if (role !== 'instructor' || result?.includes_research_groups) return activities;
  const groups = await ideasApi.researchGroups();
  return activities.map(activity => ({
    ...activity, ideas: (activity.ideas || []).map(idea => ({ ...idea, researchGroup: groups[idea.id] }))
  }));
}

async function refresh() {
  const access = await ideasApi.access();
  view.access = access;
  const jobs = [];
  if (access.instructor) jobs.push(readActivities('instructor').then(rows => { view.work.instructor = rows; }));
  else view.work.instructor = [];
  if (access.approver) jobs.push(readActivities('approver').then(rows => { view.work.approver = rows; }));
  else view.work.approver = [];
  if (access.tracker) jobs.push(ideasApi.tracking().then((rows) => { view.tracking = rows || []; }));
  await Promise.all(jobs);
  const tabs = tabsFor(access);
  if (!tabs.some((tab) => tab.key === view.tab)) view.tab = tabs[0]?.key || '';
}

function applyDeepLink() {
  const row = view.deepLink;
  if (!row) return;
  view.deepLink = '';
  for (const key of ['instructor', 'approver']) {
    if (view.work[key].some((activity) => activity.row_id === row) && tabsFor(view.access).some((tab) => tab.key === key)) {
      view.tab = key;
      view.openRow = row;
      return;
    }
  }
}

function readDeepLink() {
  try {
    const url = new URL(window.location.href);
    const row = url.searchParams.get('activity');
    if (!row) return '';
    url.searchParams.delete('activity');
    window.history.replaceState({}, '', url);
    return row;
  } catch {
    return '';
  }
}

async function start() {
  view.status = 'loading';
  view.deepLink = view.deepLink || readDeepLink();
  try {
    await Promise.all([refresh(), ensureActivityIdeasStyles()]);
    applyDeepLink();
    // Open the only activity directly: minimum clicks.
    const list = view.work[view.tab] || [];
    if (!view.openRow && list.length === 1 && view.tab !== 'tracking') view.openRow = list[0].row_id;
    view.status = 'ready';
    if (view.access?.pending_mail > 0) void ideasApi.sendPendingMail();
  } catch (error) {
    view.status = 'error';
    view.error = error?.message || 'שגיאה בטעינה';
  }
  view.rerender?.();
}

// ---------------------------------------------------------------- html
const fieldCopy = {
  members: ['שמות חברי הקבוצה', 'לדוגמה: נועה, דניאל ויובל'],
  name: [null, 'שם קצר וברור'],
  problem: ['מה הבעיה שרוצים לפתור?', 'תארו את הבעיה במשפט אחד'],
  audience: ['למי מיועד המוצר?', 'לדוגמה: ילדים, ספורטאים או חקלאים'],
  organism: ['מקור ההשראה מהטבע', 'לדוגמה: שממית, לוטוס או כריש'],
  mechanism: ['מה מיוחד בו ואיך זה עובד?', 'תארו את התכונה או היכולת ואיך היא פועלת בטבע'],
  solution: ['הרעיון שלנו – תיאור הפתרון', 'הסבירו מה הפתרון ואיך הוא פועל'],
  how_it_works: ['איך המוצר עובד?', 'הסבירו בקצרה את אופן הפעולה'],
  inspiration: ['איזו תכונה מהטבע אימצנו במוצר?', 'ציינו את התכונה שלקחתם מהטבע'],
  product_type: ['סוג התוצר', 'לדוגמה: אפליקציה או משחק'],
  spinoff: ['מקור ההמצאה – ספינאוף', 'איזו טכנולוגיית חלל שימשה השראה?'],
  safety_fit: ['הקשר לתחום הבטיחות', 'הסבירו את הקשר לבטיחות'],
  ai_application: ['יישום הבינה המלאכותית בפתרון', 'מה הבינה המלאכותית עושה בפתרון?'],
  topic_fit: [null, 'הסבירו בקצרה את הקשר לנושא המחייב']
};
const fieldLabel = field => field.type === 'select' ? field.label : fieldCopy[field.key]?.[0] || field.label;

const arabicFieldCopy = {
  members: ['أسماء أعضاء المجموعة', 'مثال: نور، دانيال ويوسف'],
  name: ['اسم المشروع', 'اسم قصير وواضح'],
  problem: ['ما المشكلة التي تريدون حلها؟', 'صفوا المشكلة بجملة واحدة'],
  audience: ['لمن هذا المنتج؟', 'مثال: الأطفال أو الرياضيون أو المزارعون'],
  organism: ['مصدر الإلهام من الطبيعة', 'مثال: الوزغ أو اللوتس أو القرش'],
  mechanism: ['ما الذي يميزه وكيف يعمل؟', 'صفوا الخاصية أو القدرة وكيف تعمل في الطبيعة'],
  solution: ['فكرتنا – وصف الحل', 'اشرحوا ما الحل وكيف يعمل'],
  how_it_works: ['كيف يعمل المنتج؟', 'اشرحوا باختصار طريقة عمله'],
  inspiration: ['ما الخاصية التي استوحيناها من الطبيعة؟', 'اذكروا الخاصية التي استوحيتموها من الطبيعة'],
  product_type: ['نوع المنتج', 'مثال: تطبيق أو لعبة'],
  spinoff: ['مصدر الاختراع – تطبيق مشتق من تكنولوجيا الفضاء', 'أي تكنولوجيا فضائية ألهمتكم؟'],
  safety_fit: ['العلاقة بمجال السلامة', 'اشرحوا العلاقة بالسلامة'],
  ai_application: ['تطبيق الذكاء الاصطناعي في الحل', 'ما وظيفة الذكاء الاصطناعي في الحل؟'],
  topic_fit: ['الملاءمة للموضوع الإلزامي', 'اشرحوا باختصار العلاقة بالموضوع الإلزامي']
};
const arabicSections = {
  'פרטי הקבוצה': 'تفاصيل المجموعة',
  'הרעיון וקהל היעד': 'الفكرة والفئة المستهدفة',
  'פרטים לפי הקורס': 'تفاصيل بحسب الدورة',
  'הבעיה וקהל היעד': 'المشكلة والفئة المستهدفة',
  'ההשראה מהטבע': 'الإلهام من الطبيعة',
  'המוצר והפתרון': 'المنتج والحل',
  'התאמה לנושא המחייב': 'الملاءمة للموضوع الإلزامي',
  'פרטים נוספים': 'تفاصيل إضافية'
};
function formFieldLabel(field) {
  if (view.formLanguage !== 'ar') return fieldLabel(field);
  if (field.key === 'name' && field.label === 'שם ההמצאה') return 'اسم الاختراع';
  const label = arabicFieldCopy[field.key]?.[0] || fieldLabel(field);
  if (field.key === 'topic_fit' && field.label.includes(': ')) return label + ': ' + field.label.split(': ').slice(1).join(': ');
  return label;
}
const arabicProductOptions = {'מוצר חכם':'منتج ذكي','מערכת דיגיטלית':'نظام رقمي','מוצר פיזי חכם':'منتج مادي ذكي','מוצר דיגיטלי':'منتج رقمي','מוצר משולב':'منتج هجين','מוצר פיזי':'منتج مادي','אפליקציה':'تطبيق','משחק':'لعبة','אתר אינטרנט':'موقع إلكتروني','מערכת חכמה':'نظام ذكي','אחר':'أخرى'};
function fieldInput(field, value, ideaId) {
  const label = formFieldLabel(field);
  const hint = (view.formLanguage === 'ar' ? arabicFieldCopy : fieldCopy)[field.key]?.[1] || '';
  const missingOnSubmit = view.missingOnSubmit.get(ideaId)?.has(field.key)
    && (!String(value).trim() || (field.type === 'select' && !field.options?.includes(value)));
  const common = `data-ai-field="${escapeHtml(field.key)}" maxlength="2000" aria-label="${escapeHtml(label)}" placeholder="${escapeHtml(hint)}" ${field.required ? 'aria-required="true"' : ''} ${missingOnSubmit ? 'aria-invalid="true"' : ''}`;
  const control = field.type === 'select' ? `<select class="ds-input ai-input" ${common}><option value="">${formText('בחרו סוג מוצר','اختاروا نوع المنتج')}</option>${[...new Set([...(field.options || []), ...(value && !(field.options || []).includes(value) ? [value] : [])])].map(option=>`<option value="${escapeHtml(option)}" ${option===value?'selected':''}>${escapeHtml(view.formLanguage==='ar' ? arabicProductOptions[option] || option : option)}</option>`).join('')}</select>` : field.type === 'textarea'
    ? `<textarea class="ds-input ai-input" rows="2" ${common}>${escapeHtml(value)}</textarea>`
    : `<input class="ds-input ai-input" type="text" ${common} value="${escapeHtml(value)}">`;
  return `<label class="ai-field${field.key === 'topic_fit' || field.key === 'inspiration' ? ' ai-field--wide' : ''}"><span class="ai-field__label">${escapeHtml(label)}</span>${control}</label>`;
}

function groupedFields(fields, payload, ideaId) {
  const groups = fields.some(f=>f.key==='product_type') ? [
    ['פרטי הקבוצה',['members','name','product_type']],
    ['הרעיון וקהל היעד',['audience','solution']],
    ['פרטים לפי הקורס',['organism','inspiration','spinoff','safety_fit','ai_application','topic_fit']]
  ] : [
    ['פרטי הקבוצה', ['members', 'name']],
    ['הבעיה וקהל היעד', ['problem', 'audience']],
    ['ההשראה מהטבע', ['organism', 'mechanism']],
    ['המוצר והפתרון', ['solution', 'how_it_works', 'inspiration', 'product_type']],
    ['התאמה לנושא המחייב', ['topic_fit']]
  ];
  const used = new Set(groups.flatMap(([, keys]) => keys));
  const sections = groups.map(([title, keys]) => [title, keys.flatMap(key => fields.filter(field => field.key === key))]);
  const remaining = fields.filter(field => !used.has(field.key));
  if (remaining.length) sections.push(['פרטים נוספים', remaining]);
  return sections.filter(([, items]) => items.length).map(([title, items], index) =>
    `<fieldset class="ai-form-section"><legend><span class="ai-section-number" aria-hidden="true">${index + 1}</span> ${escapeHtml(view.formLanguage === 'ar' ? arabicSections[title] || title : title)}</legend><div class="ai-fields">${items.map(field => fieldInput(field, payload[field.key] || '', ideaId)).join('')}</div></fieldset>`
  ).join('');
}

function fieldsReadonly(fields, payload, { localized = false } = {}) {
  const legacy = ['problem','mechanism','how_it_works'].filter(key=>!fields.some(f=>f.key===key)&&String(payload?.[key]||'').trim()).map(key=>({key,label:key}));
  const render = (items) => `<dl class="ai-readonly" lang="${localized ? view.formLanguage : 'he'}">${items.map((field) => {
    const value = String(payload?.[field.key] || '').trim();
    const label = localized ? formFieldLabel(field) : fieldLabel(field);
    const text = localized && view.formLanguage === 'ar' && field.key === 'product_type'
      ? arabicProductOptions[value] || value : value;
    return `<div><dt>${escapeHtml(label)}</dt><dd>${text ? escapeHtml(text) : '—'}</dd></div>`;
  }).join('')}</dl>`;
  return render(fields) + (legacy.length ? `<details class="ai-history__item"><summary>${localized
    ? formText('פרטים שנשמרו בעבר','تفاصيل محفوظة من قبل') : 'פרטים שנשמרו בעבר'}</summary>${render(legacy)}</details>` : '');
}

function decisionLine(decision, { previous = false } = {}) {
  if (!decision) return '';
  const label = statusLabel(decision.decision);
  const meta = [decision.decided_by_name, dateHe(decision.decided_at)].filter(Boolean).join(' · ');
  return `<div class="ai-decision-note ai-decision-note--${escapeHtml(decision.decision)}">
    <strong>${previous ? formText('החלטה קודמת: ', 'القرار السابق: ') : ''}${escapeHtml(label)}</strong>
    <span class="ai-decision-note__meta">${escapeHtml(meta)}</span>
    <p>${escapeHtml(decision.reason)}</p></div>`;
}

function historyHtml(idea, fields, localized = false) {
  if (!idea.version_no || (idea.version_no < 2 && !idea.decision)) return '';
  const entry = view.history.get(idea.id);
  if (!entry) return `<button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-ai-history="${escapeHtml(idea.id)}">היסטוריה</button>`;
  return `<div class="ai-history">${entry.map((version) => `<details class="ai-history__item">
    <summary><strong>גרסה ${escapeHtml(version.version_no)}</strong> <span class="ai-muted">${escapeHtml(dateHe(version.submitted_at))}</span></summary>
    ${fieldsReadonly(fields, version.payload, { localized })}${decisionLine(version.decision)}</details>`).join('')}</div>`;
}

function openState(idea, fallback) {
  return view.expanded.get(idea.id) === true;
}

const formText = (he, ar) => view.formLanguage === 'ar' ? ar : he;

function summaryName(payload, groupName = '') {
  const title = payload?.name || groupName;
  const members = payload?.members || '';
  return `<span class="ai-group__identity"><strong class="ai-group__name" title="${escapeHtml(title)}">${escapeHtml(title)}</strong>
    ${groupName && groupName !== title ? `<span class="ai-group__members">${escapeHtml(groupName)}</span>` : ''}
    ${members ? `<span class="ai-group__members" title="${escapeHtml(members)}">${escapeHtml(members)}</span>` : ''}</span>`;
}

function instructorGroupHtml(activity, idea, fields) {
  const editable = ideaIsEditable(idea);
  const payload = view.drafts[idea.id] || idea.payload || {};
  const decision = idea.decision && idea.decision.released ? idea.decision : null;
  const localized = Boolean(idea.researchGroup) || activity.template_key === 'ai';
  const canDelete = !idea.researchGroup && idea.status === 'draft' && idea.version_no === 0;
  const researchFields = fields.map(field => {
    if (field.key !== 'product_type' || !idea.researchGroup) return field;
    if (idea.researchGroup.portzotCard) {
      return { ...field, options: ['מוצר פיזי חכם', 'מוצר דיגיטלי', 'מוצר משולב'] };
    }
    const imported = idea.researchGroup.importedProductType;
    return ['מוצר חכם','מערכת דיגיטלית'].includes(imported)
      ? { ...field, options: [...(field.options || []), imported] } : field;
  });
  const linkedDraft = idea.researchGroup && editable;
  const blank = field => !String(idea.payload?.[field.key] ?? '').trim();
  const missing = linkedDraft ? researchFields.filter(field => field.required && blank(field)) : [];
  const invalidType = linkedDraft && researchFields.some(field => field.required && field.type === 'select'
    && !blank(field) && !field.options?.includes(idea.payload[field.key]));
  const body = linkedDraft
    ? `${decisionLine(decision)}${fieldsReadonly(fields.filter(field => !missing.some(m => m.key === field.key)), idea.payload, { localized: true })}
       ${missing.length ? `<div class="ai-local-form" lang="${view.formLanguage}" dir="rtl">
         <p class="ai-muted">${formText('שדות להשלמה', 'حقول يجب إكمالها')}</p>
         <div class="ai-fields">${missing.map(field => fieldInput(field, payload[field.key] || '', idea.id)).join('')}</div>
       </div>` : ''}
       ${invalidType ? `<p class="ai-muted">${formText('יש לבדוק את סוג המוצר בכרטיס הקבוצה.', 'يجب مراجعة نوع المنتج في بطاقة المجموعة.')}</p>` : ''}
       <div class="ai-group__actions">
         ${missing.length ? `<button type="button" class="ds-btn ds-btn--sm" data-ai-save="${escapeHtml(idea.id)}">${formText('שמירת טיוטה', 'حفظ المسودة')}</button>` : ''}
         ${view.saved.has(idea.id) ? `<span class="ai-muted" data-ai-saved>${formText('הטיוטה נשמרה', 'تم حفظ المسودة')}</span>` : ''}
         <button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-ai-submit="${escapeHtml(idea.id)}">${formText('הגשת הקבוצה לבדיקה', 'إرسال المجموعة للمراجعة')}</button>
       </div>`
    : editable
    ? `${decisionLine(decision)}<div class="ai-local-form" lang="${view.formLanguage}" dir="rtl"><p class="ai-form-hint">${view.formLanguage === 'ar' ? 'أجيبوا باختصار، بجملة أو جملتين لكل سؤال.' : 'יש למלא בקצרה, במשפט אחד או שניים לכל שאלה.'}</p><div class="ai-form-sections">${groupedFields(fields, payload, idea.id)}</div></div>
       <div class="ai-group__actions ai-local-actions" lang="${view.formLanguage}" dir="rtl">
         <button type="button" class="ds-btn ds-btn--sm" data-ai-save="${escapeHtml(idea.id)}">${formText('שמירת טיוטה', 'حفظ المسودة')}</button>${view.saved.has(idea.id) ? `<span class="ai-muted" data-ai-saved>${formText('הטיוטה נשמרה', 'تم حفظ المسودة')}</span>` : ''}
         <button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-ai-submit="${escapeHtml(idea.id)}">${formText('הגשת הקבוצה לבדיקה', 'إرسال المجموعة للمراجعة')}</button>
         ${canDelete ? `<button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-ai-delete="${escapeHtml(idea.id)}">${formText('מחיקה', 'حذف')}</button>` : ''}
       </div>`
    : `${decisionLine(decision)}${fieldsReadonly(fields, idea.payload, { localized })}`;
  return `<details class="ai-group" data-idea="${escapeHtml(idea.id)}" ${openState(idea, editable) ? 'open' : ''}>
    <summary><span class="ai-group__no">${formText('קבוצה', 'المجموعة')} ${escapeHtml(idea.researchGroup?.groupNo ?? idea.group_no)}</span>
      ${summaryName(payload, idea.researchGroup?.groupName)}
      ${missing.length ? `<span class="ai-group__gaps">${formText(`להשלמה: ${missing.length}`,`للإكمال: ${missing.length}`)}</span>` : ''}
      ${statusChip(idea.status)}<span class="ai-chevron" aria-hidden="true"></span></summary>
    <div class="ai-group__body">${body}${historyHtml(idea, fields, localized)}</div></details>`;
}

function approverGroupHtml(activity, idea, fields) {
  const pending = idea.status === 'submitted';
  const own = currentDecision(idea);
  const pick = view.picks[idea.id] ?? own?.decision ?? '';
  const reason = view.reasons[idea.id] ?? own?.reason ?? '';
  const released = idea.decision && idea.decision.released && Number(idea.decision.version_no) === Number(idea.version_no);
  const controls = pending ? `<div class="ai-decision" data-idea-decision="${escapeHtml(idea.id)}">
      <div class="ai-seg" role="radiogroup" aria-label="${formText('החלטה','القرار')}">${DECISION_OPTIONS.map((option) => `
        <label class="ai-seg__opt ai-seg__opt--${option.value}"><input type="radio" name="d-${escapeHtml(idea.id)}" value="${option.value}" data-ai-pick="${escapeHtml(idea.id)}" ${pick === option.value ? 'checked' : ''}><span>${escapeHtml(formText(option.label,arabicStatus[option.value]))}</span></label>`).join('')}
      </div>
      <textarea class="ds-input ai-input" rows="2" maxlength="2000" data-ai-reason="${escapeHtml(idea.id)}"
        placeholder="${decisionPrompt(pick)}" aria-label="${formText('נימוק','التعليل')}">${escapeHtml(reason)}</textarea>
      <div class="ai-group__actions"><button type="button" class="ds-btn ds-btn--sm" data-ai-save-decision="${escapeHtml(idea.id)}">${formText('שמירה','حفظ')}</button>
        ${own ? `<span class="ai-muted">${formText('נשמר','تم الحفظ')}</span>` : ''}<button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-ai-release="${escapeHtml(idea.id)}" ${own && !own.released ? '' : 'disabled'}>${formText('שליחת החלטה למדריך','إرسال القرار للمرشد')}</button></div></div>` : '';
  const shown = released ? decisionLine(idea.decision) : decisionLine(previousDecision(idea), { previous: true });
  return `<details class="ai-group" data-idea="${escapeHtml(idea.id)}" ${openState(idea, pending) ? 'open' : ''}>
    <summary><span class="ai-group__no">${formText('קבוצה','المجموعة')} ${escapeHtml(idea.group_no)}</span>
      ${summaryName(idea.payload)}${statusChip(own && pending ? own.decision : idea.status)}<span class="ai-chevron" aria-hidden="true"></span></summary>
    <div class="ai-group__body">${fieldsReadonly(fields, idea.payload, { localized: true })}${shown}${controls}${historyHtml(idea, fields, true)}</div></details>`;
}

function decisionPrompt(pick) {
  return pick && pick !== 'approved'
    ? formText('מה נדרש לשנות, להשלים או לדייק', 'ما الذي ينبغي تعديله أو استكماله؟')
    : formText('נימוק', 'التعليل');
}

function summaryChips(activity, role) {
  const counts = statusCounts(activity.ideas || []);
  const parts = [];
  if (role === 'approver') {
    if (counts.submitted) parts.push(`${counts.submitted} ממתינים`);
  } else if (counts.groups === 0) {
    parts.push('אין קבוצות');
  } else {
    parts.push(`${counts.groups} קבוצות`);
    if (counts.needs_fix + counts.rejected) parts.push(`${counts.needs_fix + counts.rejected} לתיקון`);
    if (counts.approved) parts.push(`${counts.approved} מאושרים`);
  }
  return parts.map((part) => `<span class="ai-pill">${escapeHtml(part)}</span>`).join('');
}

function reviewListHtml(list) {
  const statusOf = activity => {
    const c = statusCounts(activity.ideas || []);
    if (c.submitted) return 'submitted';
    if (c.needs_fix || c.rejected) return 'needs_fix';
    if (c.approved && c.approved === c.groups) return 'approved';
    return 'unsubmitted';
  };
  const statuses = [['all','הכל'],['submitted','ממתינים לבדיקה'],['unsubmitted','טרם הוגש'],['needs_fix','נדרש תיקון'],['approved','מאושרים']];
  const labels = { submitted:'ממתין לבדיקה',unsubmitted:'טרם הוגש',needs_fix:'נדרש טיפול',approved:'מאושר' };
  const q = view.reviewFilters.q.trim().toLocaleLowerCase('he');
  const filtered = list.filter(a => (view.reviewFilters.status === 'all' || statusOf(a) === view.reviewFilters.status) &&
    (!q || [a.school,a.authority,a.activity_name,a.grade,a.class_group,a.instructors,a.approver_name].some(v => String(v || '').toLocaleLowerCase('he').includes(q))));
  filtered.sort((a,b) => Number(statusOf(b)==='submitted')-Number(statusOf(a)==='submitted'));
  const txt = v => escapeHtml(v || '—');
  return `<section class="ai-review" aria-label="פעילויות לבדיקה">
    <div class="ai-review-summary">${statuses.map(([key,label]) => `<button type="button" class="ai-review-filter${view.reviewFilters.status===key?' is-active':''}" data-ai-review-status="${key}" aria-pressed="${view.reviewFilters.status===key}"><strong>${key==='all'?list.length:list.filter(a=>statusOf(a)===key).length}</strong><span>${label}</span></button>`).join('')}</div>
    <div class="ai-review-toolbar"><input type="search" class="ds-input" data-ai-review-search placeholder="חיפוש בית ספר, קורס, מדריך או מאשר" aria-label="חיפוש פעילויות לבדיקה" value="${escapeHtml(view.reviewFilters.q)}"><span class="ai-muted" data-ai-review-count>${filtered.length} מתוך ${list.length} פעילויות</span></div>
    <div data-ai-review-results>${filtered.length ? `<ul class="ai-review-grid">${filtered.map(a=>{
      const c=statusCounts(a.ideas||[]), status=statusOf(a);
      const meta=[a.activity_name,[a.grade,a.class_group].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
      return `<li class="ai-review-card ai-review-card--${status}"><div class="ai-review-card__heading"><strong>${txt(a.school)}</strong><span class="ai-review-status ai-review-status--${status}">${labels[status]}</span></div>
      <div class="ai-review-card__course">${txt(meta)}${a.authority?' · '+txt(a.authority):''}</div>
      <div class="ai-review-card__staff"><span>מדריך: <b>${txt(a.instructors)}</b></span><span>מאשר: <b>${txt(a.approver_name)}</b></span></div>
      <div class="ai-review-card__footer"><div class="ai-review-card__counts">${c.groups ? `<span>${c.groups} קבוצות שהוגשו</span>${c.submitted?`<span class="ai-review-pending">${c.submitted} ממתינות</span>`:''}${c.approved?`<span>${c.approved} מאושרות</span>`:''}${c.needs_fix+c.rejected?`<span>${c.needs_fix+c.rejected} לטיפול</span>`:''}`:'<span>אין רעיונות שהוגשו</span>'}</div><button type="button" class="ds-btn ds-btn--sm ${c.submitted?'ds-btn--primary':'ds-btn--ghost'}" data-ai-open="${escapeHtml(a.row_id)}">${c.submitted?'בדיקת רעיונות':'פרטי הפעילות'} <span aria-hidden="true">‹</span></button></div></li>`;
    }).join('')}</ul>`:dsEmptyState('אין פעילויות תואמות לסינון')}</div>
    </section>`;
}

function activityListHtml(list, role) {
  if (role === 'approver') return reviewListHtml(list);
  if (!list.length) return dsEmptyState('אין פעילויות להצגה');
  return `<ul class="ai-list">${list.map((activity) => `<li><button type="button" class="ai-row" data-ai-open="${escapeHtml(activity.row_id)}">
    <span class="ai-row__title">${escapeHtml(activityTitle(activity))}</span>
    <span class="ai-row__meta">${summaryChips(activity, role)}
      ${activity.due_date ? `<span class="ai-pill${isOverdue(activity.due_date) ? ' ai-pill--late' : ''}">עד ${escapeHtml(dateHe(activity.due_date))}</span>` : ''}</span>
  </button></li>`).join('')}</ul>`;
}

function detailHeader(activity, list, extra = '') {
  return `<div class="ai-detail__head">
    ${list.length > 1 ? '<button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-ai-back aria-label="חזרה לרשימה">חזרה</button>' : ''}
    <div class="ai-heading"><h2 class="ai-detail__title">${escapeHtml([activity.school, activity.authority].filter(Boolean).join(' – '))}</h2><span class="ai-muted">${escapeHtml([activity.activity_name, [activity.grade, activity.class_group].filter(Boolean).join(' ')].filter(Boolean).join(' · '))}</span></div>
    <div class="ai-detail__meta">
      ${activity.due_date ? `<span class="ai-pill${isOverdue(activity.due_date) ? ' ai-pill--late' : ''}">עד ${escapeHtml(dateHe(activity.due_date))}</span>` : ''}
      ${(activity.topics || []).map((topic) => `<span class="ai-pill ai-pill--topic">${activity.template_key === 'ai' && topic === 'בטיחות'
        ? formText('נושא מחייב: בטיחות','الموضوع الإلزامي: السلامة') : 'נושא מחייב: ' + escapeHtml(topic)}</span>`).join('')}
      ${extra}</div></div>`;
}

function countsHtml(activity) {
  const c = statusCounts(activity.ideas || []);
  return '<div class="ai-counts">' + [[c.groups,'קבוצות',''],[c.draft,'טיוטות',''],[c.submitted,'ממתינים',''],[c.approved,'מאושרים','approved'],[c.needs_fix+c.rejected,'לטיפול','needs_fix']].map(([n,label,kind]) => '<div class="ai-count '+kind+'"><strong>'+n+'</strong><span>'+label+'</span></div>').join('') + '</div>';
}
function formLanguageSelector() {
  return `<div class="ai-form-language" role="group" aria-label="שפת הטופס">${[['he','עברית'],['ar','العربية']].map(([lang,label]) => `<button type="button" class="ds-btn ds-btn--sm ${view.formLanguage === lang ? 'ds-btn--primary' : 'ds-btn--ghost'}" data-ai-language="${lang}" aria-pressed="${view.formLanguage === lang}" lang="${lang}">${label}</button>`).join('')}</div>`;
}
function instructorDetailHtml(activity, list) {
  const fields = visibleFields(activity);
  return `<div class="ai-detail" data-activity="${escapeHtml(activity.row_id)}">${detailHeader(activity, list, formLanguageSelector())}${countsHtml(activity)}
    <section class="ai-card" hidden data-journey-activity="${escapeHtml(activity.row_id)}"></section>
    <div class="ai-groups">${(activity.ideas || []).map((idea) => instructorGroupHtml(activity, idea, fields)).join('')}</div>
    <div class="ai-bar"><button type="button" class="ds-btn ds-btn--sm" data-ai-add>הוספת קבוצה</button>
</div></div>`;
}

function approverDetailHtml(activity, list) {
  const fields = visibleFields(activity);
  const instructor = activity.instructors ? `<span class="ai-pill">${escapeHtml(activity.instructors)}</span>` : '';
  const language = formLanguageSelector();
  return `<div class="ai-detail" data-activity="${escapeHtml(activity.row_id)}">${detailHeader(activity, list,instructor + language)}${countsHtml(activity)}
    <div class="ai-groups">${(activity.ideas || []).map((idea) => approverGroupHtml(activity, idea, fields)).join('')
      || dsEmptyState('לא הוגשו רעיונות')}</div>
    </div>`;
}

function trackingHtml() {
  const options = trackingFilterOptions(view.tracking);
  const rows = filterTracking(view.tracking, view.filters);
  const select = (key, label) => `<select class="ds-input ds-input--sm" data-ai-filter="${key}" aria-label="${label}">
    <option value="">${label}</option>${options[key].map((value) => `<option value="${escapeHtml(value)}"${view.filters[key] === value ? ' selected' : ''}>${escapeHtml(value)}</option>`).join('')}</select>`;
  // submitted counts distinct groups with at least one submitted version, not drafts.
  const metrics = [['submitted','קבוצות'],['pending','ממתינים לבדיקה'],['approved','מאושרים'],['attention','לטיפול']];
  const metricValue = (row, key) => key === 'attention'
    ? (Number(row.needs_fix) || 0) + (Number(row.rejected) || 0)
    : Number(row[key]) || 0;
  const summary = [[rows.length,'פעילויות','activities'], ...metrics.map(([key,label]) => [rows.reduce((total,row) => total + metricValue(row,key),0),label,key])];
  const txt = value => escapeHtml(value || '—');
  return `<div class="ai-tracking-counts">${summary.map(([n,label,key])=>`<div class="ai-count ai-track-summary--${key}${n===0?' ai-track-zero':''}"><strong>${n}</strong><span>${label}</span></div>`).join('')}</div>
    <div class="ai-filters ai-tracking-filters">
    <input type="search" class="ds-input ds-input--sm" data-ai-filter="q" value="${escapeHtml(view.filters.q)}" placeholder="חיפוש בית ספר, מדריך או קורס" aria-label="חיפוש">
    ${select('school', 'בית ספר')}${select('activity_name', 'קורס')}${select('approver_name', 'מנהל מאשר')}${select('funding', 'מימון')}
    <label class="ai-check"><input type="checkbox" data-ai-filter="pendingOnly" ${view.filters.pendingOnly ? 'checked' : ''}> ממתינים בלבד</label>
    <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-ai-export ${rows.length ? '' : 'disabled'}>ייצוא לאקסל</button></div>
    <div data-ai-tracking-results>${rows.length ? `<div class="ai-tracking-scroll" tabindex="0" aria-label="טבלת מעקב פעילויות"><table class="ds-table ai-table ai-tracking-table" dir="rtl"><thead><tr><th>בית ספר</th><th>פעילות</th><th>מדריך</th><th>מימון</th><th>מצב הקבוצות</th></tr></thead>
      <tbody>${rows.map(row => `<tr><td><strong>${txt(row.school)}</strong></td><td>${txt(row.activity_name)}${row.grade?` · ${txt(row.grade)}`:''}</td>
      <td>${txt(row.instructors)}</td>
      <td>${txt(cleanTrackingFunding(row.funding))}</td>
      <td><div class="ai-track-metrics">${metrics.map(([key,label])=>`<span class="ai-track-metric ai-track-metric--${key}${metricValue(row,key)===0?' ai-track-zero':''}"><strong>${metricValue(row,key)}</strong><small>${label}</small></span>`).join('')}</div></td></tr>`).join('')}</tbody></table></div>`
    : dsEmptyState('אין נתונים להצגה')}</div>`;

}

function bodyHtml() {
  if (view.status === 'loading' || view.status === 'idle') return '<div class="ai-loading" role="status">טוען…</div>';
  if (view.status === 'error') {
    return `<div class="ai-error" role="alert"><p>${escapeHtml(view.error)}</p><button type="button" class="ds-btn ds-btn--sm" data-ai-retry>נסה שוב</button></div>`;
  }
  const tabs = tabsFor(view.access);
  if (!tabs.length) return dsEmptyState('אין פעילויות להצגה');
  const bar = tabs.length > 1 ? `<div class="ai-tabs" role="tablist">${tabs.map((tab) =>
    `<button type="button" role="tab" class="ai-tab${tab.key === view.tab ? ' is-active' : ''}" aria-selected="${tab.key === view.tab}" data-ai-tab="${tab.key}">${escapeHtml(tab.label)}</button>`).join('')}</div>` : '';
  if (view.tab === 'tracking') return `${bar}${trackingHtml()}`;
  const list = view.work[view.tab] || [];
  const open = list.find((activity) => activity.row_id === view.openRow);
  if (!open) return `${bar}${activityListHtml(list, view.tab)}`;
  return `${bar}${view.tab === 'approver' ? approverDetailHtml(open, list) : instructorDetailHtml(open, list)}`;
}

// ---------------------------------------------------------------- actions
function captureInputs(root) {
  root.querySelectorAll('[data-idea]').forEach((node) => {
    const id = node.dataset.idea;
    const fields = node.querySelectorAll('[data-ai-field]');
    if (fields.length) {
      const existing = currentActivity()?.ideas?.find(idea=>idea.id===id)?.payload || {};
      view.drafts[id] = {...existing, ...view.drafts[id], ...Object.fromEntries([...fields].map(el=>[el.dataset.aiField,el.value]))};
    }
    node.querySelectorAll('[data-ai-reason]').forEach((el) => { view.reasons[id] = el.value; });
    const picked = node.querySelector('[data-ai-pick]:checked');
    if (picked) view.picks[id] = picked.value;
  });
  root.querySelectorAll('details[data-idea]').forEach((node) => view.expanded.set(node.dataset.idea, node.open));
}

function currentActivity() {
  return (view.work[view.tab] || []).find((activity) => activity.row_id === view.openRow) || null;
}

async function guarded(root, task, successMessage, changesWorkspace = true) {
  if (view.busy) return;
  const current = view;
  const role = current.tab;
  const rowId = current.openRow;
  current.busy = true;
  captureInputs(root);
  root.querySelector('.ai')?.setAttribute('aria-busy', 'true');
  try {
    await task();
    if (view !== current) return;
    if (successMessage) showToast(successMessage, 'success');
  } catch (error) {
    showToast(error?.message || 'שגיאה', 'error', 6000);
  } finally {
    if (view === current && changesWorkspace) {
      current.trackingDirty = true;
      try {
        const [updated] = await readActivities(role, rowId);
        current.work[role] = current.work[role].flatMap(activity =>
          activity.row_id !== rowId ? [activity] : updated ? [updated] : []);
      } catch { /* keep the displayed activity if the refresh fails */ }
    }
    current.busy = false;
    if (view === current) view.rerender?.();
  }
}

function clearActivityInputs(activity) {
  for (const idea of activity?.ideas || []) {
    delete view.drafts[idea.id]; delete view.picks[idea.id]; delete view.reasons[idea.id]; view.history.delete(idea.id);
    view.missingOnSubmit.delete(idea.id);
  }
}

async function saveIdeaNow(activity, id) {
  const payload = view.drafts[id];
  const saved = activity.ideas.find(idea => idea.id === id)?.payload || {};
  if (payload && Object.entries(payload).some(([key, value]) => String(value ?? '').trim() !== String(saved[key] ?? '').trim())) {
    await ideasApi.saveIdea(activity.row_id, id, payload);
  }
  delete view.drafts[id];
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function exportTracking() {
  const rows = filterTracking(view.tracking, view.filters);
  const sheet = XLSX.utils.aoa_to_sheet(trackingExportRows(rows, dateHe));
  sheet['!cols'] = TRACKING_COLUMNS.map(([key]) => ({ wch: ['school', 'activity_name', 'instructors', 'funding'].includes(key) ? 26 : 14 }));
  const book = XLSX.utils.book_new();
  book.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(book, sheet, 'מעקב רעיונות');
  const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  downloadBlob(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `אישור_רעיונות_${stamp}.xlsx`);
}

// Refresh only the result regions; leave the live search and filter controls intact.
function refreshSearchResults(root, kind) {
  const template = document.createElement('template');
  if (kind === 'review') {
    if (view.tab !== 'approver' || view.openRow) return;
    template.innerHTML = reviewListHtml(view.work.approver || []);
    for (const selector of ['[data-ai-review-results]', '[data-ai-review-count]']) {
      const current = root.querySelector(selector), next = template.content.querySelector(selector);
      if (current && next) current.replaceWith(next);
    }
    return;
  }
  if (view.tab !== 'tracking') return;
  template.innerHTML = trackingHtml();
  for (const selector of ['.ai-tracking-counts', '[data-ai-tracking-results]']) {
    const current = root.querySelector(selector), next = template.content.querySelector(selector);
    if (current && next) current.replaceWith(next);
  }
  const button = root.querySelector('[data-ai-export]');
  const nextButton = template.content.querySelector('[data-ai-export]');
  if (button && nextButton) button.disabled = nextButton.disabled;
}

function bindOnce(root) {
  if (root.__aiBound) return;
  root.__aiBound = true;
  root.addEventListener('toggle', (event) => {
    const node = event.target.closest?.('details[data-idea]');
    if (!node || event.target !== node || !root.contains(node)) return;
    view.expanded.set(node.dataset.idea, node.open);
    if (node.open) {
      root.querySelectorAll('details[data-idea][open]').forEach(other => {
        if (other !== node) { other.open = false; view.expanded.set(other.dataset.idea, false); }
      });
    }
  }, true);

  root.addEventListener('change', (event) => {
    const filter = event.target.closest('[data-ai-filter]');
    if (filter) {
      const key = filter.dataset.aiFilter;
      view.filters[key] = filter.type === 'checkbox' ? filter.checked : filter.value;
      clearTimeout(view.searchTimer);
      refreshSearchResults(root, 'tracking');
      return;
    }
    const pick = event.target.closest('[data-ai-pick]');
    if (pick) {
      view.picks[pick.dataset.aiPick] = pick.value;
      const reason = root.querySelector(`[data-ai-reason="${CSS.escape(pick.dataset.aiPick)}"]`);
      if (reason) reason.placeholder = decisionPrompt(pick.value);
    }
  });
  root.addEventListener('input', (event) => {
    const field = event.target.closest('[data-ai-field]');
    if (field) { if(field.value.trim()) field.removeAttribute('aria-invalid'); const group = field.closest('[data-idea]'); if (group) { view.saved.delete(group.dataset.idea); group.querySelector('[data-ai-saved]')?.remove(); } }
    const reviewSearch = event.target.closest('[data-ai-review-search]');
    if (reviewSearch) {
      view.reviewFilters.q = reviewSearch.value;
      clearTimeout(view.searchTimer);
      view.searchTimer = setTimeout(() => refreshSearchResults(root, 'review'), 200);
      return;
    }
    const filter = event.target.closest('[data-ai-filter="q"]');
    if (!filter) return;
    view.filters.q = filter.value;
    clearTimeout(view.searchTimer);
    view.searchTimer = setTimeout(() => refreshSearchResults(root, 'tracking'), 200);
  });

  root.addEventListener('click', (event) => {
    if (view.busy) return;
    const hit = (selector) => event.target.closest(selector);
    const language = hit('[data-ai-language]');
    if (language) {
      captureInputs(root);
      view.formLanguage = language.dataset.aiLanguage === 'ar' ? 'ar' : 'he';
      view.rerender?.();
      root.querySelector('[data-ai-language="' + view.formLanguage + '"]')?.focus();
      return;
    }
    const tab = hit('[data-ai-tab]');
    if (tab) {
      captureInputs(root);
      view.tab = tab.dataset.aiTab;
      const list = view.work[view.tab] || [];
      view.openRow = list.length === 1 ? list[0].row_id : '';
      view.rerender?.();
      if (view.tab === 'tracking' && view.trackingDirty) {
        const current = view;
        current.trackingDirty = false;
        void ideasApi.tracking().then(rows => {
          current.tracking = rows || [];
          if (view === current && view.tab === 'tracking') view.rerender?.();
        }).catch(() => { current.trackingDirty = true; });
      }
      return;
    }
    const reviewStatus = hit('[data-ai-review-status]');
    if (reviewStatus) { view.reviewFilters.status=reviewStatus.dataset.aiReviewStatus; view.rerender?.(); return; }
    const open = hit('[data-ai-open]');
    if (open) { view.openRow = open.dataset.aiOpen; view.rerender?.(); return; }
    if (hit('[data-ai-back]')) { captureInputs(root); view.openRow = ''; view.rerender?.(); return; }
    if (hit('[data-ai-retry]')) { void start(); return; }
    if (hit('[data-ai-export]')) { exportTracking(); return; }

    const activity = currentActivity();
    if (!activity) return;
    const save = hit('[data-ai-save]');
    if (save) { void guarded(root, async () => { await saveIdeaNow(activity, save.dataset.aiSave); view.saved.add(save.dataset.aiSave); }, formText('הטיוטה נשמרה', 'تم حفظ المسودة')); return; }
    if (hit('[data-ai-add]')) {
      void guarded(root, async () => {
        const created = await ideasApi.saveIdea(activity.row_id, null, {});
        view.expanded.clear();
        view.expanded.set(created.id, true);
      });
      return;
    }
    const del = hit('[data-ai-delete]');
    if (del) {
      if (!window.confirm(formText('למחוק את הקבוצה?', 'هل تريدون حذف المجموعة؟'))) return;
      void guarded(root, () => ideasApi.deleteIdea(del.dataset.aiDelete), formText('הקבוצה נמחקה', 'تم حذف المجموعة'));
      return;
    }
    const submit = hit('[data-ai-submit]');
    if (submit) {
      const id = submit.dataset.aiSubmit;
      const idea = activity.ideas.find(entry => entry.id === id && ideaIsEditable(entry));
      if (!idea) return;
      const fields = visibleFields(activity);
      if (!idea.researchGroup && fields.some(f=>f.key==='product_type')) {
        const group = submit.closest('[data-idea]');
        const missing = [...group.querySelectorAll('[data-ai-field][aria-required="true"]')].filter(el=>!el.value.trim()
          || (el.tagName==='SELECT' && !fields.find(f=>f.key===el.dataset.aiField)?.options?.includes(el.value)));
        group.querySelectorAll('[aria-invalid="true"]').forEach(el=>el.removeAttribute('aria-invalid'));
        if(missing.length){missing.forEach(el=>el.setAttribute('aria-invalid','true'));missing[0].focus();showToast(formText('יש להשלים את כל השדות','يرجى إكمال جميع الحقول'),'error');return;}
      }
      void guarded(root, async () => {
        await saveIdeaNow(activity, id);
        const result = await ideasApi.submit(activity.row_id, id).catch(error => {
          if (error.cause?.message === 'activity_ideas_sync_failed') {
            throw new Error(formText('לא ניתן היה לעדכן את הרעיון. נסו להגיש שוב.', 'تعذّر تحديث الفكرة. حاولوا الإرسال مرة أخرى.'));
          }
          throw error;
        });
        if (result.submitted === 0) {
          idea.payload = result.payload;
          view.missingOnSubmit.set(id, new Set(result.missing_fields));
          showToast(formText('יש להשלים את השדות המסומנים', 'يرجى إكمال الحقول المحدّدة'), 'error');
          return;
        }
        clearActivityInputs({ideas:[{id}]});
        void ideasApi.sendPendingMail();
        showToast(formText('הקבוצה הוגשה לבדיקה', 'تم إرسال المجموعة للمراجعة'), 'success');
      });
      return;
    }
    const decide = hit('[data-ai-save-decision]');
    if (decide) {
      const id = decide.dataset.aiSaveDecision;
      captureInputs(root);
      if (!view.picks[id]) { showToast(formText('יש לבחור החלטה','اختاروا قرارًا'), 'error'); return; }
      if (!String(view.reasons[id] || '').trim()) { showToast(formText('יש להזין נימוק','أدخلوا التعليل'), 'error'); return; }
      void guarded(root, async () => {
        await ideasApi.saveDecision(id, view.picks[id] || '', view.reasons[id] || '');
        delete view.picks[id]; delete view.reasons[id];
      }, formText('ההחלטה נשמרה','تم حفظ القرار'));
      return;
    }
    const release = hit('[data-ai-release]');
    if (release) {
      const id = release.dataset.aiRelease;
      if (!window.confirm(formText('לשלוח את החלטת הקבוצה למדריך?','هل تريدون إرسال قرار المجموعة إلى المرشد؟'))) return;
      void guarded(root, async () => {
        await ideasApi.release(activity.row_id, id);
        clearActivityInputs({ideas:[{id}]});
        void ideasApi.sendPendingMail();
      }, formText('החלטת הקבוצה נשלחה למדריך','أُرسل قرار المجموعة إلى المرشد'));
      return;
    }
    const history = hit('[data-ai-history]');
    if (history) {
      const id = history.dataset.aiHistory;
      void guarded(root, async () => { view.history.set(id, await ideasApi.history(id)); }, undefined, false);
    }
  });
}

export const activityIdeasScreen = {
  render(_data, { state } = {}) {
    const userId = String(state?.user?.user_id || '');
    if (view.userId !== userId) view = { ...freshView(), userId };
    return dsScreenStack(`<section class="ai" dir="rtl"><h1 class="ai-title">אישור רעיונות</h1>${bodyHtml()}</section>`);
  },

  bind({ root, rerender }) {
    view.rerender = rerender;
    bindOnce(root);
    void bindResearchMeeting(root.querySelector('[data-journey-activity]'),ideasApi.researchMeeting);
    if (view.status === 'idle') void start();
  },

  onLeave() {
    clearTimeout(view.searchTimer);
    view = freshView();
  }
};
