import { clearScreenDataCache } from '../state.js';
import { deletePersistedCacheByPrefixes } from '../cache-persist.js';
import { consumeNotificationTarget } from '../notifications/target.js';
import { proposalProgramDisplay, PROPOSAL_PROGRAM_DISPLAY_VERSION } from '../proposal-program-display.js';
import { escapeHtml } from './shared/html.js';
import { persistNewClientContact } from '../client-contact-persistence.js';
import { dsCard, dsEmptyState, dsPageHeader, dsScreenStack, dsTableWrap } from './shared/layout.js';
import { showToast } from './shared/toast.js';
import { countPendingApprovedProposals, isProposalApprovedPendingSend } from './shared/proposals-pending-count.js';
import { handleSupabaseSessionFailure } from '../session-security-runtime.js';
import { hasPermission } from '../permission-policy.js';
import { ProposalEditorController } from '../proposal-editor-controller.js';
import { ensureFeature } from '../feature-loaders.js';
import { externalClientDocumentsHtml, mountClientExternalDocuments } from '../client-file-external-documents.js';
import { clientInvoiceRecipientRole } from '../client-file-invoice-recipient.js';

export { countPendingApprovedProposals, isProposalApprovedPendingSend };

let proposalScreenLifecycleEnhancer = null;
export function setProposalScreenLifecycleEnhancer(enhancer) {
  proposalScreenLifecycleEnhancer = typeof enhancer === 'function' ? enhancer : null;
}
export function runProposalScreenLifecycleEnhancer(root) {
  proposalScreenLifecycleEnhancer?.(root);
}

export const PROPOSALS_AGREEMENTS_ALLOWED_ROLES = new Set(['domain_manager', 'operation_manager', 'admin', 'business_development_manager']);
export const PROPOSALS_AGREEMENTS_MANAGE_ROLES = new Set(['domain_manager', 'operation_manager', 'admin']);
const SEARCH_DEBOUNCE_MS = 280;
const CLIENT_FILE_SERVER_SEARCH_DEBOUNCE_MS = 400;

// Business data for proposal groups, templates and aliases must come from Supabase/API data.
// This frontend keeps only UI logic and derives options from the loader payload.
const TEST_HOURS_REGEX = /(?:שעות\s*)?בדיק(?:ה|ות)?/i;
const PUBLIC_BASE = import.meta.env?.BASE_URL || './';
const PROPOSAL_SIGNATURE_IMAGE = 'proposals/signature-idan-nahum.png';
const DEFAULT_SIGNATURE_META = Object.freeze({ image: PROPOSAL_SIGNATURE_IMAGE });
const DEFAULT_SIGNER_NAME = 'עידן נחום, סמנכ״ל כספים';
const IDAN_NAHUM_AUTH_USER_ID = 'e9ca304a-4e66-4774-830e-14f1318c4908';

const COURSE_SHORT_NAMES_BY_GEFEN = Object.freeze({
  '6089': 'ביומימיקרי',
  '57651': 'טכנולוגיות החלל',
  '67867': 'מנהיגות ירוקה',
  '27342': 'משחקי קופסה',
  '53828': 'ביומימיקרי לחטיבה',
  '9545': 'בינה מלאכותית',
  '57646': 'השמיים אינם הגבול',
  '53819': 'יישומי הבינה המלאכותית',
  '3604': 'פורצות דרך',
  '46091': 'רוקחים עולם',
  '52279': 'אופק יזמות פרימיום לתעשייה'
});
const OLD_CANCELLATION_SENTENCE = 'במקרה של הפסקת הקורס ביוזמת בית הספר, ייגבה תשלום מלא עבור המפגשים שהתקיימו בפועל וכן 10% מעלות יתרת המפגשים שלא התקיימו.';
const NEW_CANCELLATION_SENTENCE = 'ביטול הקורס ביוזמת המזמין, ייגבה תשלום מלא על מפגשים שהתקיימו ו-10% מעלות יתרת המפגשים שלא התקיימו.';
const OLD_PAYMENT_SENTENCE = 'התשלום עבור הקורס יחולק לשני חלקים: חשבונית ראשונה תונפק עם תחילת הקורס. חשבונית שנייה תונפק לאחר השלמת מחצית מהיקף הקורס.';
const NEW_PAYMENT_SENTENCE = 'התשלום עבור הקורס יחולק לשתי חשבוניות: הראשונה תונפק עם תחילת הקורס והשנייה לאחר השלמת מחצית מהיקפו.';
const OLD_SUMMER_PAYMENT_TERMS = 'חשבונית לתשלום תונפק עם תחילת הסדנה.\nתנאי התשלום: שוטף + 30 ממועד הנפקת החשבונית.';
const OLD_SUMMER_PAYMENT_TERMS_INLINE = 'חשבונית לתשלום תונפק עם תחילת הסדנה. תנאי התשלום: שוטף + 30 ממועד הנפקת החשבונית.';
const OLD_SUMMER_PAYMENT_TERMS_INVOICE_ONLY = 'חשבונית לתשלום תונפק עם תחילת הסדנה.';
const NEW_SUMMER_PAYMENT_TERMS = 'התמורה נקבעה בהתאם למספר המשתתפים הנקוב בהצעת המחיר. כל משתתף נוסף מעבר למספר זה יחויב בתוספת של 25 ש״ח.\nחשבונית לתשלום תונפק עם תחילת הפעילות. תנאי התשלום: שוטף + 30 ממועד הנפקת החשבונית.';
const OLD_SUMMER_SPACE_REQUIREMENT_SENTENCE = 'העמדת מרחב מתאים לסדנה, הכולל מקרן, לוח וחיבור תקין לאינטרנט, ככל שנדרש לפי אופי הסדנה';
const NEW_SUMMER_SPACE_REQUIREMENT_SENTENCE = 'העמדת מרחב מתאים לסדנה, הכולל מקרן, לוח וחיבור תקין לאינטרנט.';

export const STATUS_OPTIONS = ['draft', 'pending_approval', 'returned_for_changes', 'approved', 'sent', 'cancelled'];
export const STATUS_LABELS = {
  draft:                'טיוטה',
  sent:                 'נשלח',
  pending_approval:     'ממתין לאישור',
  returned_for_changes: 'הוחזר לתיקון',
  approved:             'מאושר',
  cancelled:            'בוטל'
};
function normalizeProposalStatus(status) {
  const raw = text(status);
  const aliases = {
    draft: 'draft',
    'טיוטה': 'draft',
    cancelled: 'cancelled',
    canceled: 'cancelled',
    'בוטל': 'cancelled',
    'מבוטל': 'cancelled',
    sent: 'sent',
    'נשלח': 'sent',
    pending_approval: 'pending_approval',
    'ממתין לאישור': 'pending_approval',
    returned_for_changes: 'returned_for_changes',
    'הוחזר לתיקון': 'returned_for_changes',
    approved: 'approved',
    'מאושר': 'approved',
    'מאושר וחתום': 'approved',
  };
  return aliases[raw] ?? raw;
}

function notifyPendingProposalsNav(rows) {
  if (typeof document === 'undefined') return;
  try {
    document.dispatchEvent(new CustomEvent('app:proposals-pending-updated', {
      detail: { rows: Array.isArray(rows) ? rows : [] }
    }));
  } catch { /* ignore */ }
}

const FIELD_LABELS = {
  client_authority:    'רשות / מועצה / עירייה',
  school_framework:    'בית ספר',
  activity_type_group: 'סוג הצעה',
  proposal_date:       'תאריך הצעה',
  activity_names:      'שם הפעילויות',
  contact_name:        'איש קשר',
  contact_role:        'תפקיד',
  phone:               'נייד',
  email:               'דוא״ל',
  notes:               'הערות',
  status:              'סטטוס',
  approval_note:       'הערת אישור',
  proposal_domain:     'תחום'
};

const REQUIRED_FIELDS_DRAFT = ['client_authority', 'activity_type_group'];
const REQUIRED_FIELDS_PENDING = ['client_authority', 'activity_type_group', 'proposal_date'];
const FORM_FIELDS = [
  'client_authority', 'school_framework', 'document_type', 'activity_type_group', 'proposal_domain',
  'proposal_date', 'activity_names', 'contact_name', 'contact_role', 'phone', 'email', 'notes'
];

function userRole(state) {
  return String(state?.user?.display_role || state?.user?.role || '').trim();
}

function permFlag(v) { return v === true || v === 'yes' || v === 1; }

export function canAccessProposalsAgreements(state) {
  if (!state?.user) return false;
  return hasPermission(state.user, 'view_proposals_agreements');
}

export function canManageProposalsAgreements(state) {
  if (!state?.user) return false;
  return hasPermission(state.user, 'manage_proposals_agreements');
}

import { canCreateClientContacts, canUpdateClientContacts, canManageClientContacts, contactDirectory, sourceLabels, mergeFields, allChannels } from '../client-contact-owner.js';
export { canManageClientContacts };

function canApproveProposalsAgreements(state) {
  return hasPermission(state?.user, 'approve_proposals_agreements');
}

function text(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

export function isProposalPricingSelectionChange(target) {
  return Boolean(target?.closest?.('[data-pa-pricing-select]'));
}

export function normalizeProposalSignedOrOrdered(value) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0 || value == null) return false;
  return ['true', '1', 'yes', 'y', 'on'].includes(String(value).trim().toLowerCase());
}

function normalizeHebrewQuoteVariants(value) {
  return text(value)
    .replace(/[״"]/g, '\'')
    .replace(/[׳`]/g, '\'');
}

function normalizeContactRoleDisplay(value) {
  const role = text(value);
  return role === 'מנהל/ת' ? 'מנהל/ת בית הספר' : role;
}

// Render context lives on a copied row, never on persisted items or form values.
const CUSTOMER_DISPLAY_CONTEXT = Symbol('proposalCustomerDisplayContext');

function customerDisplayContext(row = {}, options = {}) {
  if (row[CUSTOMER_DISPLAY_CONTEXT]) return row[CUSTOMER_DISPLAY_CONTEXT];
  const group = normalizeProposalGroup(row.activity_type_group);
  const historical = options.preserveHistorical === true || (options.presentationVersion !== PROPOSAL_PROGRAM_DISPLAY_VERSION
    && (normalizeProposalStatus(row.status) === 'sent' || Boolean(text(row.locked_at)) || proposalHasFinalPdf(row)));
  return {
    enabled: !historical && text(row.document_type) !== 'הסכם'
      && (group === 'gefen' || isNextYearProposalGroup(group) || isCombinedProposalGroup(group)),
    historical
  };
}

function customerProgramDisplay(item, row, name, gefenNumber = proposalTextField(item, 'gefen_number', 'gefenNumber')) {
  const kind = itemKindText(item);
  const group = normalizeProposalGroup(item.proposal_group || item.activity_type_group);
  const isCourse = !isDiscountItem(item) && !isWorkshopKindText(kind) && !isSummerKindText(kind)
    && !/סיור|tour/.test(kind) && text(item.proposal_display_mode) !== 'bundle_child'
    && (isCourseKindText(kind) || group === 'gefen' || group === 'next_year_courses'
      || isNextYearProposalGroup(group));
  return proposalProgramDisplay(item, { ...customerDisplayContext(row), isCourse, name, gefenNumber });
}

function customerProgramRowAttributes(item, row, display) {
  const mapped = display.gefenNumber !== proposalTextField(item, 'gefen_number', 'gefenNumber');
  return customerDisplayContext(row).enabled && mapped
    ? ` data-source-gefen-number="${escapeHtml(proposalTextField(item, 'gefen_number', 'gefenNumber'))}" data-program-display="${PROPOSAL_PROGRAM_DISPLAY_VERSION}"`
    : '';
}

function courseShortNameForItem(item = {}) {
  const gefen = text(proposalTextField(item, 'gefen_number', 'gefenNumber') || item.activity_no).replace(/\D/g, '');
  return COURSE_SHORT_NAMES_BY_GEFEN[gefen] || publicActivityName(proposalField(item, 'item_name', 'itemName'));
}

function applyFocusedProposalTextUpdates(body, templateKey = '') {
  const key = proposalGroupTemplateKey(templateKey || normalizeProposalGroup(templateKey)) || normalizeProposalGroup(templateKey);
  const normalizedBody = normalizeMultilineText(body);
  if (key === 'summer') {
    return normalizedBody
      .replaceAll(OLD_SUMMER_PAYMENT_TERMS, NEW_SUMMER_PAYMENT_TERMS)
      .replaceAll(OLD_SUMMER_PAYMENT_TERMS_INLINE, NEW_SUMMER_PAYMENT_TERMS)
      .replaceAll(OLD_SUMMER_PAYMENT_TERMS_INVOICE_ONLY, NEW_SUMMER_PAYMENT_TERMS)
      .replaceAll(OLD_SUMMER_SPACE_REQUIREMENT_SENTENCE, NEW_SUMMER_SPACE_REQUIREMENT_SENTENCE);
  }
  if (key !== 'next_year' && key !== 'combined') return normalizedBody;
  return normalizedBody
    .replaceAll(OLD_CANCELLATION_SENTENCE, NEW_CANCELLATION_SENTENCE)
    .replaceAll(OLD_PAYMENT_SENTENCE, NEW_PAYMENT_SENTENCE);
}


const EMPTY_PROPOSAL_GROUP_LOOKUPS = Object.freeze({
  groups: [],
  groupByKey: new Map(),
  aliasToKey: new Map()
});
let proposalGroupLookups = EMPTY_PROPOSAL_GROUP_LOOKUPS;
const COMBINED_TEMPLATE_GROUP_KEYS = Object.freeze(['summer', 'next_year']);

const PROPOSAL_GROUP_DISPLAY_FALLBACKS = Object.freeze({
  summer: 'קיץ',
  next_year: 'תשפ״ז',
  tour: 'סיור',
  gefen: 'גפן'
});
/** Internal template key only — never shown to users. */
const COMBINED_INTERNAL_KEY = 'combined';
const CLIENT_FACING_TYPE_OPTIONS = Object.freeze([
  { value: 'next_year', label: 'תשפ״ז' },
  { value: 'gefen', label: 'גפן' },
  { value: 'summer', label: 'קיץ' },
  { value: 'tour', label: 'סיור' }
]);
const PROPOSAL_GROUP_LEGACY_ALIASES = Object.freeze({
  'קיץ תשפ״ו': 'summer',
  'פעילויות קיץ': 'summer',
  'שנת הלימודים תשפ״ז': 'next_year',
  'תוכניות תשפ״ז': 'next_year',
  'שנה הבאה': 'next_year',
  'תשפ״ז': 'next_year',
  'הצעה משולבת': COMBINED_INTERNAL_KEY,
  'סיור': 'tour',
  'סיורים': 'tour',
  'סיור לימודי': 'tour',
  'סיור לימודי חווייתי': 'tour',
  'התנסות בתעשייה – סיור לימודי חווייתי': 'tour',
  'גפן': 'gefen',
  'גפ״ן': 'gefen',
  'GEFEN': 'gefen',
  'קיץ תשפ״ו ושנת הלימודים תשפ״ז': COMBINED_INTERNAL_KEY,
  'קיץ תשפ״ו ותוכניות תשפ״ז': COMBINED_INTERNAL_KEY,
  'קיץ תשפ״ו + תשפ״ז': COMBINED_INTERNAL_KEY
});

/**
 * `next_year_courses` / `next_year_workshops` remain internal row scopes.
 * תשפ״ז uses one shared add/picker, then keeps separate program and workshop tables.
 */
const NEXT_YEAR_INTERNAL_SUBGROUPS = Object.freeze([
  { key: 'next_year_courses', legacyLabel: 'תשפ״ז (קורסים)', sectionTitle: 'קורסים ותוכניות' },
  { key: 'next_year_workshops', legacyLabel: 'תשפ״ז (סדנאות)', sectionTitle: 'סדנאות' }
]);
const NEXT_YEAR_INTERNAL_COMBINED_LABEL = 'תשפ״ז (קורסים וסדנאות)';
const NEXT_YEAR_UNIFIED_ADD_LABEL = '+ הוסף פעילות';
const NEXT_YEAR_UNIFIED_MANUAL_LABEL = 'פעילות אחרת / טקסט חופשי';

function matchNextYearInternalSubgroup(value = '') {
  const raw = text(value);
  if (!raw) return null;
  const normalized = normalizeHebrewQuoteVariants(raw);
  return NEXT_YEAR_INTERNAL_SUBGROUPS.find((subgroup) =>
    subgroup.key === raw || normalizeHebrewQuoteVariants(subgroup.legacyLabel) === normalized) || null;
}

function isNextYearInternalSubgroup(value = '') {
  if (matchNextYearInternalSubgroup(value)) return true;
  const normalized = normalizeHebrewQuoteVariants(text(value));
  return Boolean(normalized) && normalized === normalizeHebrewQuoteVariants(NEXT_YEAR_INTERNAL_COMBINED_LABEL);
}

/** Title of an internal area inside a תשפ״ז proposal; empty for anything else. */
export function nextYearInternalSectionTitle(value = '') {
  return matchNextYearInternalSubgroup(value)?.sectionTitle || '';
}

function userFacingProposalGroupLabel(value = '') {
  return text(value)
    .replace(/פעילויות קיץ/g, PROPOSAL_GROUP_DISPLAY_FALLBACKS.summer)
    .replace(/שנה הבאה/g, PROPOSAL_GROUP_DISPLAY_FALLBACKS.next_year);
}

function proposalGroupSafeDisplayName(groupKey = '', displayName = '') {
  const key = text(groupKey);
  const label = userFacingProposalGroupLabel(displayName);
  if (key === COMBINED_INTERNAL_KEY || label === 'הצעה משולבת') {
    return '—';
  }
  if (Object.prototype.hasOwnProperty.call(PROPOSAL_GROUP_DISPLAY_FALLBACKS, key)) {
    return PROPOSAL_GROUP_DISPLAY_FALLBACKS[key];
  }
  const alias = PROPOSAL_GROUP_LEGACY_ALIASES[key] || PROPOSAL_GROUP_LEGACY_ALIASES[label] || PROPOSAL_GROUP_LEGACY_ALIASES[normalizeHebrewQuoteVariants(label)];
  if (alias === COMBINED_INTERNAL_KEY) {
    return '—';
  }
  if (alias && PROPOSAL_GROUP_DISPLAY_FALLBACKS[alias]) return PROPOSAL_GROUP_DISPLAY_FALLBACKS[alias];
  if (label && label !== key && !/combined|משולב/i.test(label)) return label;
  return userFacingProposalGroupLabel(label || key) || '—';
}
let proposalTemplateSectionsLookup = [];
let proposalSchoolCalendarRows = [];

const TOUR_TEMPLATE_KEY = 'tour';
const TOUR_ACTIVITY_NAME = 'התנסות בתעשייה – סיור לימודי חווייתי';
const TOUR_GEFEN_NUMBER = '13990';
const TOUR_ACTIVITY_LINE = `${TOUR_ACTIVITY_NAME} – גפ״ן ${TOUR_GEFEN_NUMBER}`;
const TOUR_INTRO_BODY = `תעשיידע היא עמותה חינוכית-טכנולוגית הפועלת לחיבור בין מערכת החינוך לבין התעשייה, החדשנות ועולמות התעסוקה. במסגרת פעילותה מובילה העמותה סיורים לימודיים-חווייתיים המאפשרים לתלמידים חשיפה לסביבות עבודה אמיתיות, לטכנולוגיות מתקדמות ולבעלי תפקידים מגוונים.

הסיור מחבר בין הלמידה בבית הספר לבין היישום המעשי בשטח, מעודד סקרנות וחשיבה יזמית ומסייע לתלמידות ולתלמידים להיחשף לאפשרויות עתידיות בלימודים ובעולם העבודה. הסיור מותאם לשכבת הגיל, למגמות הלימוד, למטרות החינוכיות של בית הספר ולאופי הגוף המארח.`;
const TOUR_ACTIVITY_INTRO_BODY = TOUR_ACTIVITY_LINE;
const TOUR_CANCELLATION_TERMS_BODY = `ביטול סיור בהתראה של פחות משני ימי עבודה יחויב כסיור שהתקיים בפועל.

שינוי מועד הסיור בשל הנחיות, מצב חירום או אילוצי הגוף המארח יתואם למועד חלופי מוסכם בין הצדדים.

ככל שהסיור לא יתקיים במועדו, תעשיידע תפעל לתיאום מועד חלופי בהתאם לזמינות הצדדים.`;

function isTourProposalGroup(value = '') {
  const normalized = normalizeProposalGroup(value);
  const key = proposalGroupTemplateKey(normalized) || normalized;
  return key === TOUR_TEMPLATE_KEY || normalized === TOUR_TEMPLATE_KEY || text(value) === TOUR_TEMPLATE_KEY;
}



function proposalField(object = {}, snakeKey = '', camelKey = '') {
  return object?.[camelKey] ?? object?.[snakeKey];
}

function proposalTextField(object = {}, snakeKey = '', camelKey = '') {
  return text(proposalField(object, snakeKey, camelKey));
}

function normalizeTemplateSection(section = {}) {
  const templateKey = proposalTextField(section, 'template_key', 'templateKey');
  const templateName = proposalTextField(section, 'template_name', 'templateName');
  const activityTypeGroup = proposalTextField(section, 'activity_type_group', 'activityTypeGroup');
  const sectionKey = proposalTextField(section, 'section_key', 'sectionKey');
  const sectionTitle = proposalTextField(section, 'section_title', 'sectionTitle');
  const sectionBody = normalizeMultilineText(proposalField(section, 'section_body', 'sectionBody'));
  const sortOrder = Number(proposalField(section, 'sort_order', 'sortOrder')) || 0;
  const isActive = proposalField(section, 'is_active', 'isActive');
  return {
    ...section,
    templateKey,
    templateName,
    activityTypeGroup,
    sectionKey,
    sectionTitle,
    sectionBody,
    sortOrder,
    isActive: isActive !== false,
    template_key: templateKey,
    template_name: templateName,
    activity_type_group: activityTypeGroup,
    section_key: sectionKey,
    section_title: sectionTitle,
    section_body: sectionBody,
    sort_order: sortOrder,
    is_active: isActive !== false
  };
}

function normalizeTemplateSections(sections = []) {
  return (Array.isArray(sections) ? sections : []).map(normalizeTemplateSection);
}

function toArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
    return value.split(',').map(text).filter(Boolean);
  }
  return [];
}

function normalizeProposalGroupRecord(record = {}, fallbackIndex = 0) {
  const groupKey = text(record.group_key || record.groupKey || record.key || record.value || record.id);
  if (!groupKey) return null;
  const displayName = proposalGroupSafeDisplayName(groupKey, record.display_name || record.displayName || record.name || record.label || record.title);
  const templateKey = text(record.template_key || record.templateKey || record.template || record.document_template_key || groupKey);
  const aliases = toArray(record.aliases || record.alias_names || record.legacy_names || record.old_names);
  const includedGroupKeys = toArray(record.included_group_keys || record.includedGroupKeys || record.child_group_keys || record.child_groups || record.includes)
    .map(text).filter(Boolean);
  const sortOrder = Number(record.sort_order ?? record.sortOrder ?? record.order ?? fallbackIndex + 1) || fallbackIndex + 1;
  const isActive = record.is_active ?? record.isActive;
  return {
    ...record,
    group_key: groupKey,
    groupKey,
    display_name: displayName,
    displayName,
    template_key: templateKey,
    templateKey,
    sort_order: sortOrder,
    sortOrder,
    is_active: isActive !== false,
    isActive: isActive !== false,
    is_combined: record.is_combined === true || record.allows_multiple_groups === true || includedGroupKeys.length > 0,
    show_gefen: record.show_gefen !== false,
    included_group_keys: includedGroupKeys,
    includedGroupKeys,
    aliases: aliases.filter(Boolean)
  };
}

function dataGroupAliasRows(data = {}) {
  return Array.isArray(data.proposalGroupAliases)
    ? data.proposalGroupAliases
    : Array.isArray(data.proposal_group_aliases) ? data.proposal_group_aliases : [];
}

function collectTemplateSectionGroupHints(sections = []) {
  const hints = [];
  const seen = new Set();
  (Array.isArray(sections) ? sections : []).forEach((section) => {
    const templateKey = proposalTextField(section, 'template_key', 'templateKey');
    const activityGroup = proposalTextField(section, 'activity_type_group', 'activityTypeGroup');
    const templateName = proposalTextField(section, 'template_name', 'templateName');
    if (!templateKey || seen.has(templateKey)) return;
    seen.add(templateKey);
    hints.push({
      group_key: templateKey,
      display_name: templateName || activityGroup || templateKey,
      template_key: templateKey,
      included_group_keys: templateKey === 'combined' ? [...COMBINED_TEMPLATE_GROUP_KEYS] : [],
      is_combined: templateKey === 'combined',
      is_active: true
    });
  });
  return hints;
}

function collectGroupRecords(data = {}, rows = [], pricingOptions = []) {
  const canonicalActivityGroups = [data.proposalActivityGroups, data.proposal_activity_groups].filter(Array.isArray).flat();
  const directGroups = canonicalActivityGroups.length
    ? canonicalActivityGroups
    : [data.proposalGroups, data.activityTypeGroups, collectTemplateSectionGroupHints(data.proposalTemplateSections || data.proposal_template_sections)].filter(Array.isArray).flat();
  const groups = [];
  const seen = new Set();
  // Names already covered by Supabase groups/aliases must not become standalone groups.
  const knownNames = new Set();
  dataGroupAliasRows(data).forEach((aliasRow) => {
    const alias = text(aliasRow.alias_name || aliasRow.alias || aliasRow.name || aliasRow.value);
    if (alias) knownNames.add(alias);
  });
  const addGroup = (record, idx = groups.length) => {
    const normalized = normalizeProposalGroupRecord(record, idx);
    if (!normalized || seen.has(normalized.group_key)) return;
    seen.add(normalized.group_key);
    knownNames.add(normalized.group_key);
    knownNames.add(normalized.display_name);
    normalized.aliases.forEach((alias) => knownNames.add(alias));
    groups.push(normalized);
  };

  directGroups.forEach(addGroup);

  const addRawGroup = (value) => {
    const raw = text(value);
    if (!raw || seen.has(raw) || knownNames.has(raw)) return;
    addGroup({ group_key: raw, display_name: raw, template_key: raw, is_active: true }, groups.length);
  };

  if (!canonicalActivityGroups.length) {
    (Array.isArray(rows) ? rows : []).forEach((row) => addRawGroup(row.activity_type_group || row.proposal_group));
    (Array.isArray(pricingOptions) ? pricingOptions : []).forEach((row) => addRawGroup(row.proposal_group || row.activity_type_group));
  }

  return groups.filter((group) => group.is_active).sort((a, b) => a.sort_order - b.sort_order || a.display_name.localeCompare(b.display_name, 'he'));
}

function setProposalGroupLookups(data = {}, rows = [], pricingOptions = []) {
  proposalSchoolCalendarRows = Array.isArray(data?.schoolCalendarRows) ? data.schoolCalendarRows : [];
  proposalTemplateSectionsLookup = normalizeTemplateSections(Array.isArray(data?.proposalTemplateSections)
    ? data.proposalTemplateSections
    : Array.isArray(data?.proposal_template_sections) ? data.proposal_template_sections : []);
  const canonicalActivityGroups = [data.proposalActivityGroups, data.proposal_activity_groups].filter(Array.isArray).flat();
  const groups = collectGroupRecords({ ...data, proposalTemplateSections: proposalTemplateSectionsLookup }, rows, pricingOptions);
  const groupByKey = new Map();
  const aliasToKey = new Map();
  const canonicalGroupKeys = new Set(groups.map((group) => group.group_key));
  groups.forEach((group) => {
    groupByKey.set(group.group_key, group);
    aliasToKey.set(group.group_key, group.group_key);
    aliasToKey.set(normalizeHebrewQuoteVariants(group.group_key), group.group_key);
    aliasToKey.set(group.display_name, group.group_key);
    aliasToKey.set(normalizeHebrewQuoteVariants(group.display_name), group.group_key);
    if (group.template_key && !canonicalGroupKeys.has(group.template_key)) {
      aliasToKey.set(group.template_key, group.group_key);
      aliasToKey.set(normalizeHebrewQuoteVariants(group.template_key), group.group_key);
    }
    group.aliases.forEach((alias) => { aliasToKey.set(alias, group.group_key); aliasToKey.set(normalizeHebrewQuoteVariants(alias), group.group_key); });
  });
  // Internal subgroups can share their parent's template_key. Canonical group
  // keys must always win over those template aliases (for example next_year).
  groups.forEach((group) => {
    aliasToKey.set(group.group_key, group.group_key);
    aliasToKey.set(normalizeHebrewQuoteVariants(group.group_key), group.group_key);
  });
  dataGroupAliasRows(data)
    .forEach((aliasRow) => {
      const alias = text(aliasRow.alias_name || aliasRow.alias || aliasRow.name || aliasRow.value);
      const groupKey = text(aliasRow.group_key || aliasRow.target_group_key || aliasRow.proposal_group_key);
      if (alias && groupKey) { aliasToKey.set(alias, groupKey); aliasToKey.set(normalizeHebrewQuoteVariants(alias), groupKey); }
    });
  proposalTemplateSectionsLookup.forEach((section) => {
    const templateKey = proposalTextField(section, 'template_key', 'templateKey');
    const activityGroup = proposalTextField(section, 'activity_type_group', 'activityTypeGroup');
    const templateName = proposalTextField(section, 'template_name', 'templateName');
    if (!templateKey) return;
    if (!canonicalActivityGroups.length && !groupByKey.has(templateKey)) {
      const normalized = normalizeProposalGroupRecord({
        group_key: templateKey,
        display_name: templateName || activityGroup || templateKey,
        template_key: templateKey,
        included_group_keys: templateKey === 'combined' ? [...COMBINED_TEMPLATE_GROUP_KEYS] : [],
        is_combined: templateKey === 'combined',
        is_active: true
      });
      if (normalized) {
        groupByKey.set(templateKey, normalized);
        groups.push(normalized);
        aliasToKey.set(templateKey, templateKey);
      }
    }
    if (activityGroup) { aliasToKey.set(activityGroup, templateKey); aliasToKey.set(normalizeHebrewQuoteVariants(activityGroup), templateKey); }
    if (templateName) { aliasToKey.set(templateName, templateKey); aliasToKey.set(normalizeHebrewQuoteVariants(templateName), templateKey); }
  });
  proposalGroupLookups = { groups, groupByKey, aliasToKey };
  return proposalGroupLookups;
}

export function resolveProposalGroupKey(value, proposalActivityGroups = proposalGroupLookups.groups, proposalGroupAliases = []) {
  const raw = text(value);
  if (!raw) return '';
  if (Object.prototype.hasOwnProperty.call(PROPOSAL_GROUP_DISPLAY_FALLBACKS, raw)) return raw;
  const normalizedRaw = normalizeHebrewQuoteVariants(raw);
  const groups = Array.isArray(proposalActivityGroups) ? proposalActivityGroups : [];
  const aliases = Array.isArray(proposalGroupAliases) ? proposalGroupAliases : [];
  const direct = new Map();
  groups.forEach((record, idx) => {
    const group = record?.group_key ? normalizeProposalGroupRecord(record, idx) : record;
    const groupKey = text(group?.group_key || group?.groupKey);
    if (!groupKey) return;
    [groupKey, group?.display_name, group?.displayName, group?.template_key, group?.templateKey, ...(Array.isArray(group?.aliases) ? group.aliases : [])]
      .map(text).filter(Boolean).forEach((alias) => {
        direct.set(alias, groupKey);
        direct.set(normalizeHebrewQuoteVariants(alias), groupKey);
      });
  });
  aliases.forEach((aliasRow) => {
    const alias = text(aliasRow.alias_name || aliasRow.alias || aliasRow.name || aliasRow.value);
    const groupKey = text(aliasRow.group_key || aliasRow.target_group_key || aliasRow.proposal_group_key);
    if (!alias || !groupKey) return;
    direct.set(alias, groupKey);
    direct.set(normalizeHebrewQuoteVariants(alias), groupKey);
  });
  Object.entries(PROPOSAL_GROUP_LEGACY_ALIASES).forEach(([alias, groupKey]) => {
    direct.set(alias, groupKey);
    direct.set(normalizeHebrewQuoteVariants(alias), groupKey);
  });
  return direct.get(raw) || direct.get(normalizedRaw) || raw;
}

function normalizeProposalGroup(value) {
  const raw = text(value);
  if (!raw) return '';
  const legacyResolved = resolveProposalGroupKey(raw, proposalGroupLookups.groups, []);
  return legacyResolved !== raw
    ? legacyResolved
    : proposalGroupLookups.aliasToKey.get(raw)
      || proposalGroupLookups.aliasToKey.get(normalizeHebrewQuoteVariants(raw))
      || raw;
}

function proposalGroupMeta(value) {
  const key = normalizeProposalGroup(value);
  return proposalGroupLookups.groupByKey.get(key)
    || ((PROPOSAL_GROUP_DISPLAY_FALLBACKS[key] || key === COMBINED_INTERNAL_KEY) ? normalizeProposalGroupRecord({
      group_key: key,
      display_name: PROPOSAL_GROUP_DISPLAY_FALLBACKS[key] || '',
      template_key: key,
      included_group_keys: key === COMBINED_INTERNAL_KEY ? [...COMBINED_TEMPLATE_GROUP_KEYS] : [],
      is_combined: key === COMBINED_INTERNAL_KEY,
      is_active: true
    }) : null);
}

function normalizeProposalDomain(raw) {
  const v = text(raw).toUpperCase();
  return (v === 'N' || v === 'E') ? 'E' : 'Y';
}

function inferClientFacingTypeKeyFromText(value = '') {
  const raw = text(value);
  if (!raw) return '';
  const directAlias = PROPOSAL_GROUP_LEGACY_ALIASES[raw] || PROPOSAL_GROUP_LEGACY_ALIASES[normalizeHebrewQuoteVariants(raw)];
  if (directAlias && PROPOSAL_GROUP_DISPLAY_FALLBACKS[directAlias]) return directAlias;
  if (Object.prototype.hasOwnProperty.call(PROPOSAL_GROUP_DISPLAY_FALLBACKS, raw)) return raw;
  const lowered = normalizeHebrewQuoteVariants(raw).toLowerCase();
  if (/סיור|tour/.test(lowered)) return 'tour';
  if (/גפ['״]?ן|gefen/.test(lowered)) return 'gefen';
  if (/קיץ|summer/.test(lowered)) return 'summer';
  if (/תשפ|שנה הבאה|תוכניות|next[_-]?year/.test(lowered)) return 'next_year';
  return '';
}

/** Resolve a displayable type key; never returns combined. */
export function resolveClientFacingTypeKey(row = {}, items = []) {
  const hints = [
    row.template_key,
    row.activity_type_group,
    row.proposal_group,
    row.document_type,
    ...(Array.isArray(row.activity_names) ? row.activity_names : []),
    ...(Array.isArray(items) ? items.flatMap((item) => [
      item.item_name ?? item.itemName,
      item.proposal_group ?? item.proposalGroup,
      item.item_type ?? item.itemType
    ]) : [])
  ].map(text).filter(Boolean);

  const hits = new Set();
  hints.forEach((hint) => {
    const key = inferClientFacingTypeKeyFromText(hint);
    if (key) hits.add(key);
  });

  const normalized = normalizeProposalGroup(row.activity_type_group || row.proposal_group || '');
  const isCombined = normalized === COMBINED_INTERNAL_KEY
    || isCombinedProposalGroup(row.activity_type_group)
    || /combined|משולב/i.test(text(row.activity_type_group));

  if (isCombined) {
    if (hits.size === 1) return [...hits][0];
    return '';
  }
  if (hits.size === 1) return [...hits][0];
  if (PROPOSAL_GROUP_DISPLAY_FALLBACKS[normalized]) return normalized;
  return inferClientFacingTypeKeyFromText(row.activity_type_group || row.proposal_group || '');
}

/** User-facing proposal type label — only תשפ״ז / גפן / קיץ / סיור / —. */
export function clientFacingProposalTypeLabel(row = {}, items = []) {
  const key = resolveClientFacingTypeKey(row, items);
  if (key && PROPOSAL_GROUP_DISPLAY_FALLBACKS[key]) return PROPOSAL_GROUP_DISPLAY_FALLBACKS[key];
  const raw = text(row.activity_type_group || row.proposal_group || row.document_type || row.template_key);
  if (raw) {
    // 'combined' (COMBINED_INTERNAL_KEY) is a known internal key for multi-group proposals.
    // It is intentionally not a user-facing proposal type and should silently return '—'.
    // Also suppress for known Hebrew aliases that resolve to COMBINED_INTERNAL_KEY.
    if (
      raw === COMBINED_INTERNAL_KEY
      || PROPOSAL_GROUP_LEGACY_ALIASES[raw] === COMBINED_INTERNAL_KEY
      || PROPOSAL_GROUP_LEGACY_ALIASES[normalizeHebrewQuoteVariants(raw)] === COMBINED_INTERNAL_KEY
    ) return '—';
    // eslint-disable-next-line no-console
    console.warn('[client-file] unknown proposal type value', raw);
  }
  return '—';
}

function proposalGroupDisplayName(value) {
  const raw = text(value);
  if (!raw) return '';
  // Internal תשפ״ז areas are row scoping only — the displayed type stays תשפ״ז.
  if (isNextYearInternalSubgroup(raw)) return PROPOSAL_GROUP_DISPLAY_FALLBACKS.next_year;
  if (/^combined$/i.test(raw) || /הצעה משולבת|משולב/.test(raw)) {
    return clientFacingProposalTypeLabel({ activity_type_group: raw, document_type: raw });
  }
  const directAlias = PROPOSAL_GROUP_LEGACY_ALIASES[raw] || PROPOSAL_GROUP_LEGACY_ALIASES[normalizeHebrewQuoteVariants(raw)];
  if (directAlias === COMBINED_INTERNAL_KEY) {
    return clientFacingProposalTypeLabel({ activity_type_group: raw, document_type: raw });
  }
  if (directAlias && PROPOSAL_GROUP_DISPLAY_FALLBACKS[directAlias]) {
    return PROPOSAL_GROUP_DISPLAY_FALLBACKS[directAlias];
  }
  if (Object.prototype.hasOwnProperty.call(PROPOSAL_GROUP_DISPLAY_FALLBACKS, raw)) {
    return PROPOSAL_GROUP_DISPLAY_FALLBACKS[raw];
  }
  const key = normalizeProposalGroup(raw);
  if (key === COMBINED_INTERNAL_KEY) {
    return clientFacingProposalTypeLabel({ activity_type_group: raw, document_type: raw });
  }
  if (Object.prototype.hasOwnProperty.call(PROPOSAL_GROUP_DISPLAY_FALLBACKS, key)) {
    return PROPOSAL_GROUP_DISPLAY_FALLBACKS[key];
  }
  const meta = proposalGroupMeta(raw);
  const subgroupLabel = userFacingProposalGroupLabel(meta?.display_name || '');
  const templateKey = text(meta?.template_key || meta?.group_key);
  if (templateKey === COMBINED_INTERNAL_KEY) {
    return clientFacingProposalTypeLabel({ activity_type_group: raw, template_key: templateKey, document_type: meta?.display_name });
  }
  if (Object.prototype.hasOwnProperty.call(PROPOSAL_GROUP_DISPLAY_FALLBACKS, templateKey)) {
    return PROPOSAL_GROUP_DISPLAY_FALLBACKS[templateKey];
  }
  const label = subgroupLabel;
  const labelAlias = PROPOSAL_GROUP_LEGACY_ALIASES[label] || PROPOSAL_GROUP_LEGACY_ALIASES[normalizeHebrewQuoteVariants(label)];
  if (labelAlias === COMBINED_INTERNAL_KEY) {
    return clientFacingProposalTypeLabel({ activity_type_group: raw, document_type: label });
  }
  if (labelAlias && PROPOSAL_GROUP_DISPLAY_FALLBACKS[labelAlias]) {
    return PROPOSAL_GROUP_DISPLAY_FALLBACKS[labelAlias];
  }
  if (/גפ[״"']?ן|gefen/i.test(label) || /גפ[״"']?ן|gefen/i.test(raw)) return PROPOSAL_GROUP_DISPLAY_FALLBACKS.gefen;
  if (/סיור/.test(label) || /סיור/.test(raw)) return PROPOSAL_GROUP_DISPLAY_FALLBACKS.tour;
  if (/קיץ/.test(label) || /קיץ/.test(raw) || /summer/i.test(raw)) return PROPOSAL_GROUP_DISPLAY_FALLBACKS.summer;
  if (/תשפ|שנה הבאה|תוכניות|next[_-]?year/i.test(label) || /תשפ|שנה הבאה|תוכניות|next[_-]?year/i.test(raw)) {
    return PROPOSAL_GROUP_DISPLAY_FALLBACKS.next_year;
  }
  if (label && label !== key && !/^[a-z][a-z0-9_]*$/i.test(label) && !/combined|משולב/i.test(label)) return label;
  // eslint-disable-next-line no-console
  console.warn('[client-file] unknown proposal type value', raw);
  return '—';
}

/** Heading for a group section rendered inside a proposal, not a proposal type. */
function proposalGroupSectionTitle(value) {
  return nextYearInternalSectionTitle(value) || proposalGroupDisplayName(value);
}

function resolveProposalTemplateKey(value) {
  const raw = text(value);
  const sections = proposalTemplateSectionsLookup;
  if (raw && sections.some((section) => proposalTextField(section, 'template_key', 'templateKey') === raw)) return raw;
  const meta = proposalGroupMeta(value);
  const normalized = normalizeProposalGroup(value);
  if (normalized && sections.some((section) => proposalTextField(section, 'template_key', 'templateKey') === normalized)) return normalized;
  const resolved = text(meta?.template_key || normalized || value);
  if (sections.some((section) => proposalTextField(section, 'template_key', 'templateKey') === resolved)) return resolved;
  const match = sections.find((section) => {
    const templateKey = proposalTextField(section, 'template_key', 'templateKey');
    const activityGroup = proposalTextField(section, 'activity_type_group', 'activityTypeGroup');
    return activityGroup && (activityGroup === raw || activityGroup === normalized)
      || templateKey && (templateKey === raw || templateKey === normalized);
  });
  return match ? proposalTextField(match, 'template_key', 'templateKey') : resolved;
}

function proposalGroupTemplateKey(value) {
  return resolveProposalTemplateKey(value);
}

function filterTemplateSectionsForGroup(templateSections = [], activityTypeGroup = '') {
  const selectedGroupKey = normalizeProposalGroup(activityTypeGroup);
  const resolvedTemplateKey = resolveProposalTemplateKey(activityTypeGroup);
  const templateKey = resolvedTemplateKey || selectedGroupKey;
  return (Array.isArray(templateSections) ? templateSections : [])
    .filter((section) => proposalTextField(section, 'template_key', 'templateKey') === templateKey)
    .sort((a, b) => Number(proposalField(a, 'sort_order', 'sortOrder') || 0) - Number(proposalField(b, 'sort_order', 'sortOrder') || 0));
}

function isCombinedProposalGroup(value) {
  const meta = proposalGroupMeta(value);
  return Boolean(meta?.is_combined || (Array.isArray(meta?.included_group_keys) && meta.included_group_keys.length));
}

function includedProposalGroups(value) {
  const meta = proposalGroupMeta(value);
  return (Array.isArray(meta?.included_group_keys) ? meta.included_group_keys : [])
    .map(normalizeProposalGroup)
    .filter(Boolean);
}

function shouldShowGefenForGroup(value) {
  const meta = proposalGroupMeta(value);
  return meta?.show_gefen !== false;
}

export function proposalGroupOptions(data = {}, rows = [], pricingOptions = []) {
  const lookups = setProposalGroupLookups(data, rows, pricingOptions);
  return lookups.groups
    .filter((group) => group.is_internal !== true)
    .map((group) => ({ value: group.group_key, label: group.display_name }));
}

function itemTypeOptions(pricingOptions = []) {
  return [...new Set((Array.isArray(pricingOptions) ? pricingOptions : [])
    .map((row) => text(row.item_type))
    .filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'he'));
}

// Module-level pricing lookup so form extraction can always resolve the picked
// pricing row (item_name, pricing_key, unit_price) even if a row input was not filled.
const EMPTY_PRICING_LOOKUP = Object.freeze({ byOptionKey: new Map(), byNo: new Map(), byName: new Map() });
let proposalPricingLookup = EMPTY_PRICING_LOOKUP;

function setProposalPricingLookup(pricingOptions = []) {
  const byOptionKey = new Map();
  const byNo = new Map();
  const byName = new Map();
  (Array.isArray(pricingOptions) ? pricingOptions : []).forEach((row, idx) => {
    const optionKey = pricingOptionKey(row, idx);
    if (optionKey && !byOptionKey.has(optionKey)) byOptionKey.set(optionKey, row);
    const no = text(row.activity_no);
    if (no && !byNo.has(no)) byNo.set(no, row);
    const rawName = text(row.activity_name);
    if (rawName && !byName.has(rawName)) byName.set(rawName, row);
    const publicName = publicActivityName(row.activity_name);
    if (publicName && !byName.has(publicName)) byName.set(publicName, row);
  });
  proposalPricingLookup = { byOptionKey, byNo, byName };
  return proposalPricingLookup;
}

function lookupPricingRow({ optionKey = '', activityNo = '', itemName = '' } = {}) {
  const key = text(optionKey);
  if (key && proposalPricingLookup.byOptionKey.has(key)) return proposalPricingLookup.byOptionKey.get(key);
  const no = text(activityNo);
  if (no && proposalPricingLookup.byNo.has(no)) return proposalPricingLookup.byNo.get(no);
  const name = text(itemName);
  if (name && proposalPricingLookup.byName.has(name)) return proposalPricingLookup.byName.get(name);
  const publicName = publicActivityName(itemName);
  if (publicName && proposalPricingLookup.byName.has(publicName)) return proposalPricingLookup.byName.get(publicName);
  return null;
}


// Public display helpers: keep Supabase/internal ids in data fields only, never in customer-facing UI.
function stripInternalActivityPrefix(value) {
  let s = text(value);
  if (!s) return '';
  // Examples cleaned: "13 — חללית בראשית", "013 - חללית", "מס׳ 13 — חללית".
  s = s.replace(/^\s*(?:מס\s*[׳'`]?\s*)?\d{1,5}\s*(?:[.)]|[-–—:])\s*/u, '').trim();
  return s;
}

function publicActivityName(value) {
  return stripInternalActivityPrefix(value)
    .replace(/\s{2,}/g, ' ')
    .replace(/^[-–—:]+\s*/u, '')
    .trim();
}

function publicActivityLabelFromRow(row = {}) {
  return publicActivityName(row.activity_name || row.item_name || row.pricing_activity_name || row.name || '');
}

function numberValue(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function itemUnitPrice(item = {}) {
  return numberValue(item.unit_price) ?? numberValue(item.price) ?? 0;
}

function cleanCustomerText(value) {
  return normalizeMultilineText(value)
    .split('\n')
    .map((line) => publicActivityName(line))
    .join('\n')
    .trim();
}

function bundleChildrenFromInputValue(value) {
  const raw = text(value) || '[]';
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeMultilineText(value) {
  return String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeDocumentSection(section = {}) {
  const sectionKey = proposalTextField(section, 'section_key', 'sectionKey');
  const sectionTitle = proposalTextField(section, 'section_title', 'sectionTitle');
  const sectionBody = normalizeMultilineText(proposalField(section, 'section_body', 'sectionBody'));
  return {
    ...section,
    sectionKey,
    sectionTitle,
    sectionBody,
    section_key: sectionKey,
    section_title: sectionTitle,
    section_body: sectionBody
  };
}

function normalizeSearch(value) {
  return text(value).toLowerCase().normalize('NFKC');
}

export function buildProposalsAgreementsSearchText(row = {}) {
  return [
    row.id, row.quote_number, row.client_name, row.client_authority, row.school_framework, row.authority_code, row.semel_mosad,
    row.document_type,
    row.proposal_domain,
    row.activity_type_group, proposalGroupDisplayName(row.activity_type_group),
    Array.isArray(row.activity_names) ? row.activity_names.join(' ') : row.activity_names,
    row.notes, row.contact_name, row.contact_role, row.phone, row.email,
    row.status ? (STATUS_LABELS[row.status] || row.status) : ''
  ].map(normalizeSearch).filter(Boolean).join(' ');
}

function normalizeActivityNames(value) {
  return Array.isArray(value) ? value.map(text).filter(Boolean) : text(value).split(',').map(text).filter(Boolean);
}

export function normalizeProposalAgreementRow(row = {}) {
  const rawGroup = text(row.activity_type_group);
  let rawStatus = text(row.status);
  const normalized = {
    id:                  text(row.id),
    client_name:         text(row.client_name),
    client_type:         text(row.client_type),
    authority_id:        row.authority_id ?? null,
    school_id:           row.school_id ?? null,
    contact_school_id:   row.contact_school_id ?? null,
    client_contact_ref: row.client_contact_ref ?? null,
    client_authority:    text(row.client_authority),
    school_framework:    text(row.school_framework),
    authority_code:      text(row.authority_code),
    semel_mosad:         text(row.semel_mosad),
    principal_name:      text(row.principal_name),
    school_phone:        text(row.school_phone),
    school_address:      text(row.school_address || row.institution_address),
    city:                text(row.city),
    document_type:       text(row.document_type) || 'הצעת מחיר',
    activity_type_group: normalizeProposalGroup(rawGroup),
    proposal_domain:     normalizeProposalDomain(row.proposal_domain),
    proposal_date:       text(row.proposal_date),
    quote_number:        text(row.quote_number),
    valid_until:         text(row.valid_until),
    combine_gefen_approval: row.combine_gefen_approval === true,
    activity_names:      normalizeActivityNames(row.activity_names),
    contact_name:        text(row.contact_name),
    contact_role:        text(row.contact_role),
    phone:               text(row.phone),
    email:               text(row.email),
    notes:               text(row.notes),
    status:              (new Set(['draft', 'sent', 'pending_approval', 'returned_for_changes', 'approved', 'cancelled'])).has(rawStatus) ? rawStatus : 'draft',
    approval_note:       text(row.approval_note),
    total_amount:        row.total_amount != null ? Number(row.total_amount) || null : null,
    custom_document_sections: Array.isArray(row.custom_document_sections) ? row.custom_document_sections.map(normalizeDocumentSection) : [],
    include_catalog:     false,
    // Kept raw (not normalizeSignatureMeta's display fallback) so proposalHasSavedApprovalSignature
    // can tell a real saved signature apart from an approved row that never actually got signed.
    signature_meta:      (row.signature_meta && typeof row.signature_meta === 'object' ? row.signature_meta : (row.approval_meta && typeof row.approval_meta === 'object' ? row.approval_meta : null)),
    has_approval_signature: row.has_approval_signature === true,
    created_at:          text(row.created_at),
    approved_by:         text(row.approved_by),
    approved_at:         text(row.approved_at),
    sent_by:             text(row.sent_by),
    sent_at:             text(row.sent_at),
    locked_at:           text(row.locked_at),
    locked_by:           text(row.locked_by),
    locked_reason:       text(row.locked_reason),
    final_pdf_path:      text(row.final_pdf_path),
    final_pdf_file_name: text(row.final_pdf_file_name),
    final_pdf_created_at: text(row.final_pdf_created_at),
    final_pdf_created_by: text(row.final_pdf_created_by),
    document_snapshot:   (row.document_snapshot && typeof row.document_snapshot === 'object' && !Array.isArray(row.document_snapshot)) ? row.document_snapshot : null,
    document_html_snapshot: text(row.document_html_snapshot),
    gefen_approval_status: text(row.gefen_approval_status) || 'missing',
    gefen_approval_path: text(row.gefen_approval_path),
    gefen_approval_file_name: text(row.gefen_approval_file_name),
    gefen_approval_combined: row.gefen_approval_combined === true,
    proposal_series_id: text(row.proposal_series_id),
    version_number: Math.max(1, Number(row.version_number) || 1),
    supersedes_proposal_id: text(row.supersedes_proposal_id),
    archived_at: text(row.archived_at),
    updated_at:          text(row.updated_at)
  };
  normalized._searchText = buildProposalsAgreementsSearchText(normalized);
  return normalized;
}

function localDateInputValue(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDateDisplay(iso) {
  const s = String(iso || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-');
    return `${d}/${m}/${y}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem' });
  }
  return s;
}

function signatureSectionHtml(_signatureBody = '', row = {}, options = {}) {
  const status = normalizeProposalStatus(row.status);
  const meta = normalizeSignatureMeta(row.signature_meta || row.approval_meta);
  const hasSavedSignature = Boolean(text(meta?.signature?.image));
  const showSignatureImage = (status === 'approved' || status === 'sent') && (hasSavedSignature || options.showSignatureImage === true);
  const img = text(meta?.signature?.image) || PROPOSAL_SIGNATURE_IMAGE;
  const imageHtml = showSignatureImage
    ? `<img class="pa-signature-image" src="${PUBLIC_BASE}${escapeHtml(img)}" alt="חתימת עידן נחום" loading="eager" decoding="async" onerror="this.style.display='none';">`
    : '';

  return `<div class="pa-footer-signature" aria-label="חתימה">
    <div class="pa-blessing">בברכה,</div>
    <div class="pa-signature-spacer" aria-hidden="true"></div>
    <div class="pa-signer-block">
      ${imageHtml}
      <div class="pa-signature-rule" aria-hidden="true"></div>
      <div class="pa-signer-name">${DEFAULT_SIGNER_NAME}</div>
    </div>
  </div>`;
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeSignatureMeta(value) {
  let raw = value;
  if (typeof raw === 'string' && raw.trim()) {
    try { raw = JSON.parse(raw); } catch { raw = null; }
  }
  const source = raw?.signature && typeof raw.signature === 'object' ? raw.signature : raw;
  if (!source || typeof source !== 'object') return null;
  const image = text(source.image) || PROPOSAL_SIGNATURE_IMAGE;
  return { signature: { image } };
}

function proposalHasSavedApprovalSignature(row = {}) {
  // approved_by is an audit field only — a missing value must never block the sent transition.
  // Checks the raw meta directly (mirroring api.js's hasProposalAgreementSignature) instead of
  // normalizeSignatureMeta, which falls back to the default signature image for display purposes
  // and would otherwise report an empty/never-signed signature_meta as a valid saved signature.
  const meta = row.signature_meta || row.approval_meta;
  const hasImage = row.has_approval_signature === true || Boolean(text(meta?.signature?.image || meta?.image));
  return normalizeProposalStatus(row.status) === 'approved'
    && hasImage
    && Boolean(text(row.approved_at));
}

function defaultSignatureMeta() {
  return { signature: { ...DEFAULT_SIGNATURE_META } };
}

function formatCurrency(num) {
  if (num == null || num === '' || isNaN(Number(num))) return '';
  return Number(num).toLocaleString('he-IL', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function currencyAmountHtml(num) {
  if (num == null || num === '' || isNaN(Number(num))) return '';
  const value = Number(num);
  const formatted = formatCurrency(Math.abs(value));
  const prefix = value < 0 ? '-' : '';
  const display = `₪\u00a0${prefix}${formatted}`;
  return `<span class="pa-currency-amount money-amount" dir="ltr">${escapeHtml(display)}</span>`;
}

function proposalStatusSortPriority(row = {}) {
  const status = normalizeProposalStatus(row?.status || 'draft');
  if (status === 'pending_approval') return 0;
  if (status === 'approved') return 1;
  if (status === 'returned_for_changes') return 2;
  if (status === 'draft') return 3;
  if (status === 'sent') return 4;
  if (status === 'cancelled') return 5;
  return 9;
}

function proposalSortDate(row = {}) {
  return new Date(text(row.updated_at) || text(row.created_at) || text(row.proposal_date) || 0).getTime() || 0;
}

function sortRows(rows) {
  return [...(Array.isArray(rows) ? rows : [])].sort((a, b) => {
    const priorityDiff = proposalStatusSortPriority(a) - proposalStatusSortPriority(b);
    if (priorityDiff !== 0) return priorityDiff;
    return proposalSortDate(b) - proposalSortDate(a);
  });
}

function rowMatches(row, filters) {
  const q = normalizeSearch(filters.q);
  if (q && !normalizeSearch(row._searchText).includes(q)) return false;
  if (filters.activity_type_group && normalizeProposalGroup(row.activity_type_group) !== normalizeProposalGroup(filters.activity_type_group)) return false;
  if (filters.status && normalizeProposalStatus(row.status) !== filters.status) return false;
  if (filters.proposal_domain && (row.proposal_domain || 'Y') !== filters.proposal_domain) return false;
  if (filters.client_authority && text(row.client_authority) !== filters.client_authority) return false;
  if (filters.school_framework && text(row.school_framework) !== filters.school_framework) return false;
  const rowDate = text(row.proposal_date).slice(0, 10);
  if (filters.date_from && (!rowDate || rowDate < filters.date_from)) return false;
  if (filters.date_to && (!rowDate || rowDate > filters.date_to)) return false;
  return true;
}

function uniqueValues(rows, key) {
  return Array.from(new Set((Array.isArray(rows) ? rows : []).map((row) => text(row[key])).filter(Boolean)))
    .sort((a, b) => a.localeCompare(b, 'he'));
}

function optionHtml(value, selected = '', display = '') {
  const safe = escapeHtml(value);
  const label = escapeHtml(display || value);
  return `<option value="${safe}"${value === selected ? ' selected' : ''}>${label}</option>`;
}

function filterSelectHtml(key, label, values) {
  const pairs = (Array.isArray(values) ? values : []).map((value) =>
    (value && typeof value === 'object') ? { value: text(value.value), label: text(value.label || value.value) } : { value: text(value), label: text(value) });
  const options = ['<option value="">הכול</option>', ...pairs.map((pair) => optionHtml(pair.value, '', pair.label))].join('');
  return `<label class="ds-pa-filter"><span>${escapeHtml(label)}</span><select class="ds-input ds-input--sm" data-pa-filter="${escapeHtml(key)}">${options}</select></label>`;
}

function statusFilterHtml() {
  const options = ['<option value="">הכול</option>',
    ...STATUS_OPTIONS
      .filter((status) => status !== 'sent')
      .map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(STATUS_LABELS[s] || s)}</option>`)
  ].join('');
  return `<label class="ds-pa-filter" data-pa-status-filter><span>סטטוס</span><select class="ds-input ds-input--sm" data-pa-filter="status">${options}</select></label>`;
}

function statusBadgeHtml(status) {
  const normalizedStatus = normalizeProposalStatus(status);
  const label = STATUS_LABELS[status] || STATUS_LABELS[normalizedStatus] || status || '—';
  const displayLabel = normalizedStatus === 'sent' ? `✓ ${label}` : label;
  return `<span class="ds-pa-status-text ds-pa-status-text--${escapeHtml(normalizedStatus || 'unknown')}">${escapeHtml(displayLabel)}</span>`;
}


function canTransitionProposalStatus(row, nextStatus, state) {
  const currentStatus = normalizeProposalStatus(row?.status || 'draft');
  const targetStatus = normalizeProposalStatus(nextStatus);
  const canManage = canManageProposalsAgreements(state);
  const canApprove = canApproveProposalsAgreements(state);
  if (!canManage || !STATUS_OPTIONS.includes(targetStatus)) return false;
  if (currentStatus === 'sent' || currentStatus === 'cancelled') return false;
  if (targetStatus === currentStatus) return true;
  if (targetStatus === 'approved') {
    const needsResign = currentStatus === 'approved' && (!proposalHasSavedApprovalSignature(row) || !text(row?.approved_at));
    return canApprove && (currentStatus === 'pending_approval' || needsResign);
  }
  if (targetStatus === 'returned_for_changes') return canApprove && currentStatus === 'pending_approval';
  if (targetStatus === 'sent') return currentStatus === 'approved' && proposalHasSavedApprovalSignature(row) && Boolean(text(row?.approved_at));
  if (targetStatus === 'cancelled') return canApprove && ['draft', 'pending_approval', 'returned_for_changes'].includes(currentStatus);
  if (targetStatus === 'pending_approval') return ['draft', 'returned_for_changes'].includes(currentStatus);
  if (targetStatus === 'draft') return currentStatus === 'returned_for_changes';
  return false;
}

function isProposalEditable(row, state) {
  return canManageProposalsAgreements(state) && ['draft', 'returned_for_changes'].includes(normalizeProposalStatus(row?.status || 'draft'));
}

function canDeleteProposal(row, state) {
  return canManageProposalsAgreements(state) && ['draft', 'cancelled'].includes(normalizeProposalStatus(row?.status || 'draft'));
}

function canGenerateProposalPdf(row, state) {
  const status = normalizeProposalStatus(row?.status || 'draft');
  const hasSnapshot = Boolean(text(row?.document_html_snapshot) || (row?.document_snapshot && typeof row.document_snapshot === 'object'));
  return canManageProposalsAgreements(state) && (status === 'approved' || (status === 'sent' && !proposalHasFinalPdf(row) && hasSnapshot));
}

export function proposalHasFinalPdf(row = {}) {
  return Boolean(text(row.final_pdf_path));
}

export function isProposalSentLocked(row = {}) {
  return normalizeProposalStatus(row?.status) === 'sent';
}

export function isProposalLegacySentWithoutPdf(row = {}) {
  return isProposalSentLocked(row) && !proposalHasFinalPdf(row);
}

function canViewSentProposalPdf(row, state) {
  return canAccessProposalsAgreements(state) && isProposalSentLocked(row) && proposalHasFinalPdf(row);
}

function serializeProposalSnapshotSection(section = {}) {
  return {
    section_key: proposalTextField(section, 'section_key', 'sectionKey'),
    section_title: proposalTextField(section, 'section_title', 'sectionTitle'),
    section_body: normalizeMultilineText(proposalField(section, 'section_body', 'sectionBody'))
  };
}

export function buildProposalDocumentSnapshot(row = {}, items = [], templateSections = []) {
  const activityTypeGroup = normalizeProposalGroup(row.activity_type_group);
  const templateKey = proposalGroupTemplateKey(activityTypeGroup);
  const filteredSections = filterTemplateSectionsForGroup(templateSections, activityTypeGroup);
  const sectionsSource = resolveDocumentSections(row, filteredSections);
  const normalizedRow = {
    id: text(row.id),
    authority_id: text(row.authority_id),
    authority_name: text(row.authority_name),
    school_id: text(row.school_id),
    client_authority: text(row.client_authority),
    school_framework: text(row.school_framework),
    client_type: text(row.client_type),
    authority_code: text(row.authority_code),
    document_type: text(row.document_type),
    activity_type_group: activityTypeGroup,
    proposal_domain: normalizeProposalDomain(row.proposal_domain),
    proposal_date: text(row.proposal_date),
    quote_number: text(row.quote_number),
    valid_until: text(row.valid_until),
    semel_mosad: text(row.semel_mosad),
    combine_gefen_approval: row.combine_gefen_approval === true,
    activity_names: normalizeActivityNames(row.activity_names),
    contact_name: text(row.contact_name),
    contact_role: text(row.contact_role),
    phone: text(row.phone),
    email: text(row.email),
    notes: text(row.notes),
    status: normalizeProposalStatus(row.status),
    total_amount: row.total_amount != null ? Number(row.total_amount) || null : null,
    include_catalog: includeCatalogValue(row.include_catalog),
    signature_meta: row.signature_meta && typeof row.signature_meta === 'object' ? row.signature_meta : {},
    approved_by: text(row.approved_by),
    approved_at: text(row.approved_at),
    custom_document_sections: Array.isArray(row.custom_document_sections)
      ? row.custom_document_sections.map(serializeProposalSnapshotSection)
      : []
  };
  const serializedItems = (Array.isArray(items) ? items : []).map((item) => ({
    item_name: text(item.item_name ?? item.itemName),
    item_type: text(item.item_type ?? item.itemType),
    proposal_group: text(item.proposal_group ?? item.proposalGroup),
    quantity: Number(item.quantity) || 1,
    unit_price: item.unit_price != null ? Number(item.unit_price) : null,
    total_price: item.total_price != null ? Number(item.total_price) : null,
    meetings_count: item.meetings_count != null ? Number(item.meetings_count) : null,
    hours_count: item.hours_count != null ? Number(item.hours_count) : null,
    hourly_price: item.hourly_price != null ? Number(item.hourly_price) : null,
    gefen_number: text(item.gefen_number ?? item.gefenNumber),
    description: text(item.description),
    course_note: text(item.course_note ?? item.courseNote),
    activity_no: text(item.activity_no ?? item.activityNo),
    unit_duration: text(item.unit_duration ?? item.unitDuration),
    proposal_display_mode: text(item.proposal_display_mode ?? item.proposalDisplayMode),
    selected_bundle_items: Array.isArray(item.selected_bundle_items) ? item.selected_bundle_items : []
  }));
  return {
    version: 1,
    ...(customerDisplayContext(row).enabled ? { presentation_version: PROPOSAL_PROGRAM_DISPLAY_VERSION } : {}),
    template_key: templateKey,
    activity_type_group: activityTypeGroup,
    row: normalizedRow,
    items: serializedItems,
    template_sections: sectionsSource.map(serializeProposalSnapshotSection),
    built_at: new Date().toISOString()
  };
}

export function proposalPreviewHtmlFromSnapshot(snapshot = null) {
  if (!snapshot || typeof snapshot !== 'object') return '';
  const row = snapshot.row && typeof snapshot.row === 'object' ? snapshot.row : {};
  const items = Array.isArray(snapshot.items) ? snapshot.items : [];
  const sections = Array.isArray(snapshot.template_sections) ? snapshot.template_sections : [];
  return proposalPreviewBodyHtml({ ...row, status: row.status || 'sent' }, items, sections, {
    showSignatureImage: true,
    presentationVersion: snapshot.presentation_version,
    preserveHistorical: snapshot.presentation_version !== PROPOSAL_PROGRAM_DISPLAY_VERSION
  });
}

export function proposalLockedPreviewHtml(row = {}) {
  const htmlSnapshot = text(row.document_html_snapshot);
  if (htmlSnapshot) return htmlSnapshot;
  const snapshot = row.document_snapshot && typeof row.document_snapshot === 'object' ? row.document_snapshot : null;
  if (snapshot) return proposalPreviewHtmlFromSnapshot(snapshot);
  return '';
}

function statusSelectHtml(row, enabled, canApprove = false, state = null) {
  const currentStatus = STATUS_OPTIONS.includes(normalizeProposalStatus(row?.status)) ? normalizeProposalStatus(row.status) : 'draft';
  const visibleStatus = statusBadgeHtml(currentStatus);
  if (!enabled || currentStatus === 'sent' || currentStatus === 'cancelled') {
    return visibleStatus;
  }
  const effectiveState = state || { user: { role: canApprove ? 'admin' : 'operation_manager', manage_proposals_agreements: enabled, approve_proposals_agreements: canApprove } };
  const selectableStatuses = currentStatus === 'approved' && !canApprove
    ? STATUS_OPTIONS.filter((status) => status !== currentStatus && canTransitionProposalStatus(row, status, effectiveState))
    : STATUS_OPTIONS.filter((status) => status === currentStatus || canTransitionProposalStatus(row, status, effectiveState));
  if (selectableStatuses.length <= 1 && !(currentStatus === 'approved' && selectableStatuses[0] === 'sent')) return visibleStatus;
  // Status changes are exposed through the compact actions menu; table cells remain plain text only.
  return visibleStatus;
}

function detailRowsHtml(row) {
  return FORM_FIELDS.map((key) => {
    if (['contact_name', 'contact_role', 'phone', 'email', 'document_type', 'proposal_domain'].includes(key)) return '';
    let displayValue;
    if (key === 'activity_names') {
      const items = (Array.isArray(row[key]) ? row[key] : []).map(text).filter(Boolean);
      if (!items.length) return '';
      displayValue = `<ul class="ds-pa-activity-list">${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
    } else if (key === 'proposal_date') {
      displayValue = formatDateDisplay(row[key]);
    } else if (key === 'activity_type_group') {
      displayValue = proposalGroupDisplayName(row[key]);
    } else {
      displayValue = row[key] || '';
    }
    if (!displayValue) return '';
    return `
    <div class="ds-pa-detail-row">
      <span class="ds-pa-detail-label">${escapeHtml(FIELD_LABELS[key] || key)}</span>
      <span class="ds-pa-detail-value">${key === 'activity_names' ? displayValue : escapeHtml(displayValue)}</span>
    </div>`;
  }).join('');
}

function contactDetailRowsHtml(row = {}) {
  const contactFields = ['contact_name', 'contact_role', 'phone', 'email'];
  const rows = contactFields.map((key) => {
    const value = text(row[key]);
    if (!value) return '';
    return `
    <div class="ds-pa-detail-row">
      <span class="ds-pa-detail-label">${escapeHtml(FIELD_LABELS[key] || key)}</span>
      <span class="ds-pa-detail-value">${escapeHtml(value)}</span>
    </div>`;
  }).join('');
  if (!rows) return '';
  return `<section class="ds-pa-contact-section"><h4 class="ds-pa-contact-title">פרטי קשר</h4>${rows}</section>`;
}

export function proposalsAgreementsTableRowsHtml(rows, state) {
  if (!rows.length) {
    return `<tr class="ds-pa-empty-row"><td colspan="11">אין רשומות להצגה</td></tr>`;
  }
  const canManage = canManageProposalsAgreements(state);
  const isAdmin = canApproveProposalsAgreements(state);
  const iconSvg = {
    eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
    edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>',
    clone: '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    approve: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
    return: '<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>',
    cancel: '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',
    send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
    print: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
    delete: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>'
  };
  const rowAction = (attrs, title, icon, danger = false) => `<button type="button" class="ds-pa-more-action${danger ? ' ds-pa-more-action--danger' : ''}" ${attrs}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg><span>${escapeHtml(title)}</span></button>`;
  const quickAction = (attrs, title, icon) => `<button type="button" class="ds-btn ds-btn--xs ds-btn--ghost ds-pa-row-action ds-pa-row-action--icon" ${attrs} title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg></button>`;
  return rows.map((row) => {
    const status = normalizeProposalStatus(row.status || 'draft');
    const authorityDisplay = proposalAuthorityDisplayName(row) || '—';
    const isSent = status === 'sent';
    const moreActions = [];
    const showQuickClone = canManage && (status === 'approved' || isSent);
    const showQuickPrint = canGenerateProposalPdf(row, state);
    const showViewSentPdf = canViewSentProposalPdf(row, state);
    const gefenApprovalApplicable = isGefenApprovalApplicable(row);
    const gefenApprovalGenerated = text(row.gefen_approval_status) === 'generated' && Boolean(text(row.gefen_approval_path));
    const quickActions = [
      isSent
        ? (showViewSentPdf
          ? quickAction(`data-pa-view-final-pdf="${escapeHtml(row.id)}"`, 'צפייה ב־PDF שנשלח', iconSvg.eye)
          : quickAction(`data-pa-preview="${escapeHtml(row.id)}"`, 'צפייה במסמך שנשלח', iconSvg.eye))
        : quickAction(`data-pa-preview="${escapeHtml(row.id)}"`, 'תצוגה מקדימה', iconSvg.eye),
      showQuickPrint ? quickAction(`data-pa-print="${escapeHtml(row.id)}"`, 'PDF', iconSvg.print) : '',
      showQuickClone ? quickAction(`data-pa-clone-row="${escapeHtml(row.id)}"`, 'שכפול להצעה חדשה', iconSvg.clone) : '',
      gefenApprovalApplicable && canManage
        ? quickAction(
          `data-pa-generate-gefen-approval="${escapeHtml(row.id)}"`,
          gefenApprovalGenerated ? `הפקה מחדש של אישור גפ״ן להצעה ${text(row.quote_number)}` : `הפקת אישור גפ״ן להצעה ${text(row.quote_number)}`,
          iconSvg.print
        )
        : ''
    ].filter(Boolean).join('');
    if (isProposalEditable(row, state)) moreActions.push(rowAction(`data-pa-edit-row="${escapeHtml(row.id)}"`, 'עריכה', iconSvg.edit));
    if (isAdmin && status === 'pending_approval') {
      moreActions.push(rowAction(`data-pa-status-action="approved" data-pa-action-id="${escapeHtml(row.id)}"`, 'חתום ואשר', iconSvg.approve));
      moreActions.push(rowAction(`data-pa-status-action="returned_for_changes" data-pa-action-id="${escapeHtml(row.id)}"`, 'החזרה לתיקון', iconSvg.return));
      moreActions.push(rowAction(`data-pa-status-action="cancelled" data-pa-action-id="${escapeHtml(row.id)}"`, 'ביטול', iconSvg.cancel, true));
    }
    if (isAdmin && status === 'approved' && !proposalHasSavedApprovalSignature(row)) moreActions.push(rowAction(`data-pa-status-action="approved" data-pa-action-id="${escapeHtml(row.id)}"`, 'אשר וחתום מחדש', iconSvg.approve));
    if (canTransitionProposalStatus(row, 'sent', state)) moreActions.push(rowAction(`data-pa-status-action="sent" data-pa-action-id="${escapeHtml(row.id)}"`, 'סימון כנשלח', iconSvg.send));
    if (gefenApprovalApplicable && gefenApprovalGenerated) {
      moreActions.push(rowAction(`data-pa-view-gefen-approval="${escapeHtml(row.id)}"`, `צפייה באישור גפ״ן להצעה ${text(row.quote_number)}`, iconSvg.eye));
      if (canManage) moreActions.push(rowAction(`data-pa-generate-gefen-approval="${escapeHtml(row.id)}"`, `הפקה מחדש של אישור גפ״ן להצעה ${text(row.quote_number)}`, iconSvg.print));
    } else if (gefenApprovalApplicable && canManage) {
      moreActions.push(rowAction(`data-pa-generate-gefen-approval="${escapeHtml(row.id)}"`, `הפקת אישור גפ״ן להצעה ${text(row.quote_number)}`, iconSvg.print));
    }
    if (canDeleteProposal(row, state)) moreActions.push(rowAction(`data-pa-delete-row="${escapeHtml(row.id)}"`, 'מחיקה', iconSvg.delete, true));
    const moreMenu = moreActions.length
      ? `<details class="ds-pa-row-more"><summary aria-label="פעולות נוספות">⋯</summary><div class="ds-pa-row-more-menu">${moreActions.join('')}</div></details>`
      : '';
    return `
    <tr data-pa-row-id="${escapeHtml(row.id)}" tabindex="0">
      <td class="ds-pa-domain-col">${escapeHtml(row.proposal_domain || 'Y')}</td>
      <td class="ds-pa-col-center ds-pa-quote-number">${escapeHtml(row.quote_number || '—')}</td>
      <td class="ds-pa-authority-col" title="${escapeHtml(authorityDisplay)}">${escapeHtml(authorityDisplay)}</td>
      <td class="ds-pa-school-col">${inferProposalClientType(row) === 'other' ? '' : escapeHtml(row.school_framework || '—')}</td>
      <td>${escapeHtml(proposalGroupDisplayName(row.activity_type_group) || '—')}</td>
      <td class="ds-pa-col-center">${escapeHtml(formatDateDisplay(row.proposal_date) || '')}</td>
      <td class="ds-pa-col-center">${statusSelectHtml(row, canManage, isAdmin, state)}</td>
      <td class="ds-pa-col-money">${row.total_amount != null ? `₪ ${escapeHtml(formatCurrency(row.total_amount))}` : ''}</td>
      <td class="ds-pa-col-center">${gefenApprovalApplicable ? `<span class="ds-pa-gefen-status-text ds-pa-gefen-status-text--${gefenApprovalGenerated ? 'generated' : 'missing'}">${gefenApprovalGenerated ? 'הופק' : 'חסר'}</span>` : '—'}</td>
      <td class="ds-pa-gfen-signed-col">${gefenApprovalApplicable ? `<input type="checkbox" class="ds-pa-gfen-signed-check" data-pa-gfen-signed="${escapeHtml(row.id)}" ${normalizeProposalSignedOrOrdered(row.gfen_signed_or_ordered) ? 'checked' : ''} aria-label="חתום או הוזמן בגפ״ן להצעה ${escapeHtml(row.quote_number || '')}">` : '<span class="ds-pa-unavailable" aria-label="לא זמין">—</span>'}</td>
      <td class="ds-pa-actions-cell"><div class="ds-pa-actions-inner ds-pa-actions-inner--clean">${quickActions}${moreMenu}</div></td>
    </tr>`;
  }).join('');
}

function tableHtml(rows, state) {
  return dsTableWrap(`
    <table class="ds-table ds-pa-table" data-pa-table>
      <colgroup><col style="width:50px"><col style="width:50px"><col style="width:105px"><col style="width:145px"><col style="width:95px"><col style="width:95px"><col style="width:95px"><col style="width:95px"><col style="width:95px"><col style="width:95px"><col style="width:128px"></colgroup>
      <thead><tr><th class="ds-pa-domain-col">תחום</th><th class="ds-pa-col-center">מס׳</th><th>רשות</th><th class="ds-pa-school-col">בית הספר</th><th class="ds-pa-col-center">סוג הצעה</th><th class="ds-pa-col-center">תאריך</th><th class="ds-pa-col-center">סטטוס</th><th class="ds-pa-col-money">סה״כ</th><th class="ds-pa-col-center">אישור גפ״ן</th><th class="ds-pa-gfen-signed-col">חתום / הוזמן</th><th class="ds-pa-actions-col ds-pa-col-center">פעולות</th></tr></thead>
      <tbody data-pa-table-body>${proposalsAgreementsTableRowsHtml(rows, state)}</tbody>
    </table>
  `);
}

function selectField(key, label, options, selectedValue, required) {
  const attrs = required ? ' required aria-required="true"' : '';
  const optionsHtml = ['<option value="">— בחרו —</option>',
    ...options.map((v) => optionHtml(v, selectedValue))
  ].join('');
  return `<label class="ds-pa-form-field"><span>${escapeHtml(label)}${required ? ' *' : ''}</span><select class="ds-input ds-input--sm" name="${key}"${attrs}>${optionsHtml}</select></label>`;
}

function textField(key, label, value, required) {
  const attrs = required ? ' required aria-required="true"' : '';
  return `<label class="ds-pa-form-field"><span>${escapeHtml(label)}${required ? ' *' : ''}</span><input class="ds-input ds-input--sm" name="${key}" value="${escapeHtml(value || '')}"${attrs}></label>`;
}

function hiddenField(key, value) {
  return `<input type="hidden" name="${key}" value="${escapeHtml(value || '')}">`;
}

function activityPickerHtml(value, activityNameOptions, activityTypeGroup = '') {
  const selectedValues = Array.isArray(value) ? value.map(text).filter(Boolean) : text(value).split(',').map(text).filter(Boolean);
  const hasProposalType = Boolean(normalizeProposalGroup(activityTypeGroup));
  const allOptions = Array.from(new Set([...activityNameOptions, ...selectedValues])).filter(Boolean).sort((a, b) => a.localeCompare(b, 'he'));
  const label = FIELD_LABELS.activity_names;
  if (!allOptions.length) {
    return `<div class="ds-pa-form-field ds-pa-form-field--wide"><span class="ds-pa-field-label">${escapeHtml(label)}</span><p class="ds-muted" style="font-size:0.8rem;margin:2px 0">אין פעילויות זמינות ברשימה</p></div>`;
  }
  const optionsHtml = allOptions.map((v) => {
    const safe = escapeHtml(v);
    const checked = selectedValues.includes(v) ? ' checked' : '';
    return `<label class="ds-pa-activity-option"><input type="checkbox" value="${safe}"${checked}><span>${safe}</span></label>`;
  }).join('');
  return `<div class="ds-pa-form-field ds-pa-form-field--wide">
    <span class="ds-pa-field-label">${escapeHtml(label)}</span>
    <div class="ds-pa-activity-picker" data-pa-activity-picker data-required="no">
      <button type="button" class="ds-input ds-input--sm ds-pa-activity-trigger" data-pa-activity-toggle aria-expanded="false"${hasProposalType ? '' : ' disabled aria-disabled="true"'}>${hasProposalType ? 'בחרו פעילויות' : 'יש לבחור קודם סוג הצעה'}</button>
      <p class="ds-muted ds-pa-activity-lock-note" data-pa-activity-lock-note${hasProposalType ? ' hidden' : ''} style="font-size:0.8rem;margin:2px 0">יש לבחור קודם סוג הצעה</p>
      <div class="ds-pa-activity-chips" data-pa-activity-chips></div>
      <div class="ds-pa-activity-dropdown" data-pa-activity-dropdown hidden>
        <input class="ds-input ds-input--sm ds-pa-activity-search" data-pa-activity-search placeholder="חיפוש פעילות..." autocomplete="off">
        <div class="ds-pa-activity-options" data-pa-activity-options>${optionsHtml}</div>
      </div>
      <div data-pa-activity-hidden-inputs></div>
    </div>
  </div>`;
}

function isCatalogContactRow(contact = {}) {
  const source = text(contact._catalog_source);
  return source === 'authorities' || source === 'schools';
}

function catalogIdMatch(left, right) {
  return String(left ?? '') === String(right ?? '');
}

function filterContactsForClient(contactOptions, { authorityId, schoolId, authorityOnly = false } = {}) {
  if (!authorityId) return [];
  if (!authorityOnly && !schoolId) return [];
  return (Array.isArray(contactOptions) ? contactOptions : []).filter((contact) => {
    if (!text(contact.contact_name) || isCatalogContactRow(contact)) return false;
    if (!catalogIdMatch(contact.authority_id, authorityId)) return false;
    if (authorityOnly) return !contact.school_id;
    return catalogIdMatch(contact.school_id, schoolId);
  });
}

function catalogAuthorityName(row = {}) {
  return text(row.authority_name || row.authority || row.client_name);
}

function catalogSchoolName(row = {}) {
  return text(row.school_name || row.school || row.client_name);
}


function inferProposalClientType(row = {}) {
  const explicitType = text(row.contact_client_type || row.client_type);
  if (explicitType === 'other') return 'other';
  if (explicitType === 'authority') return 'authority';
  if (explicitType === 'school') return 'school';
  if (text(row.semel_mosad)) return 'school';
  if (text(row.school_id)) return 'school';
  if (text(row.authority_id) && !text(row.school_id)) return 'authority';
  if (text(row.client_name) && !text(row.authority_id) && !text(row.school_id) && !text(row.client_authority)) return 'other';
  if (!text(row.authority_id) && !text(row.school_id) && !text(row.client_authority) && text(row.school_framework)) return 'other';
  return 'school';
}

function proposalAuthorityDisplayName(row = {}) {
  const clientType = inferProposalClientType(row);
  return text(
    row.authority_name
    || row.client_authority
    || (clientType === 'authority' ? row.client_name : '')
  );
}

export function proposalClientIdentifier(row = {}) {
  const clientType = inferProposalClientType(row);
  if (clientType === 'school') {
    const value = text(row.semel_mosad);
    return value ? { label: 'סמל מוסד', value } : null;
  }
  if (clientType === 'authority') {
    const value = text(row.authority_code);
    return value ? { label: 'סמל רשות', value } : null;
  }
  return null;
}

function selectedRecipientType(form) {
  return text(form?.querySelector('input[name="client_type_selector"]:checked')?.value) || 'school';
}

function hideSchoolSearchPanel(form) {
  if (!form) return;
  const schoolSearchPanel = form.querySelector('[data-pa-school-search-panel]');
  if (schoolSearchPanel) schoolSearchPanel.hidden = true;
  const schoolResults = form.querySelector('[data-pa-school-results]');
  if (schoolResults) { schoolResults.hidden = true; schoolResults.innerHTML = ''; }
  const schoolSearchInput = form.querySelector('[data-pa-school-search-input]');
  if (schoolSearchInput) schoolSearchInput.value = '';
  if (text(form.dataset.paSearchStep) === 'school') form.dataset.paSearchStep = 'authority';
}

function syncOtherRecipientSchoolFieldVisibility(form) {
  if (!form) return;
  const hideSchool = selectedRecipientType(form) === 'other';
  const roSchoolField = form.querySelector('[data-pa-contact-ro-school]')?.closest('label');
  if (roSchoolField) roSchoolField.hidden = hideSchool;
}

function clientTypeSelectorHtml(selected = 'school') {
  const value = ['school', 'authority', 'other'].includes(text(selected)) ? text(selected) : 'school';
  const options = [
    ['school', 'בית ספר'],
    ['authority', 'רשות'],
    ['other', 'אחר']
  ];
  return `<div class="ds-pa-recipient-type-field">
    <span class="ds-pa-recipient-type-label">סוג נמען</span>
    <div class="ds-pa-recipient-type" data-pa-recipient-type role="radiogroup" aria-label="סוג נמען">
      ${options.map(([key, label]) => `<label class="ds-pa-recipient-type-option"><input type="radio" name="client_type_selector" value="${key}"${value === key ? ' checked' : ''}> <span>${escapeHtml(label)}</span></label>`).join('')}
    </div>
  </div>`;
}

function clientSearchHtml(_contactOptions, row = {}) {
  const existingAuthority = text(row.client_authority);
  const existingSchool = text(row.school_framework);
  const hasSchool = existingSchool && existingSchool !== existingAuthority;
  return `<div class="ds-pa-client-search" data-pa-client-search-wrap>
    <div class="ds-pa-client-search-field-wrap" data-pa-client-search-field-wrap>
      <label class="ds-pa-form-field ds-pa-form-field--client-search" data-pa-client-search-field>
        <span data-pa-client-search-label>רשות</span>
        <input class="ds-input ds-input--sm" type="search" data-pa-client-search-input value="${escapeHtml(existingAuthority)}" placeholder="חיפוש לפי שם רשות, קוד רשות או מחוז" autocomplete="off" aria-autocomplete="list">
      </label>
      <div class="ds-pa-client-results" data-pa-client-results hidden></div>
    </div>
    <div class="ds-pa-school-search-panel" data-pa-school-search-panel hidden>
      <p class="ds-pa-school-step-text"><span>רשות</span><strong data-pa-step-authority-name-school></strong>
        <button type="button" class="ds-btn ds-btn--xs ds-btn--ghost" data-pa-change-authority-step>החלף</button>
      </p>
      <div class="ds-pa-client-search-field-wrap" data-pa-school-search-field-wrap>
        <label class="ds-pa-form-field ds-pa-form-field--client-search" data-pa-school-search-field>
          <span>בית ספר</span>
          <input class="ds-input ds-input--sm" type="search" data-pa-school-search-input value="${escapeHtml(hasSchool ? existingSchool : '')}" placeholder="חיפוש לפי שם בית ספר או סמל מוסד" autocomplete="off" aria-autocomplete="list">
        </label>
        <div class="ds-pa-client-results" data-pa-school-results hidden></div>
      </div>
    </div>
  </div>`;
}


const CONTACT_OPTIONS_LOAD_ERROR_MESSAGE = 'לא ניתן לטעון אנשי קשר. יש לרענן את הדף או להתחבר מחדש. אם הבעיה נמשכת, יש לבדוק הרשאות Supabase.';

function contactOptionsLoadErrorHtml(contactOptionsError) {
  if (!text(contactOptionsError)) return '';
  return `<div class="ds-pa-inline-alert ds-pa-inline-alert--warning" data-pa-contact-options-error role="alert" style="margin:8px 0;padding:8px 10px;border:1px solid #f59e0b;border-radius:10px;background:#fffbeb;color:#92400e;font-size:0.82rem;line-height:1.45">${escapeHtml(CONTACT_OPTIONS_LOAD_ERROR_MESSAGE)}</div>`;
}

function dedupeContactPickerOptions(contacts = []) {
  const seen = new Set();
  const result = [];
  contacts.forEach((contact) => {
    const contactName = text(contact?.contact_name);
    if (!contactName) return;
    const key = [
      normalizeHebrewQuoteVariants(contactName),
      normalizeHebrewQuoteVariants(text(contact?.contact_role)),
      text(contact?.email).toLowerCase(),
      contactDisplayPhone(contact)
    ].join('||');
    if (seen.has(key)) return;
    seen.add(key);
    result.push(contact);
  });
  return result;
}

function contactPickerHtml(contactOptions, authority, school, selectedContactName, authorityId = null, schoolId = null, authorityOnly = false, schoolMeta = null) {
  const contacts = filterContactsForClient(contactOptions, { authorityId, schoolId, authorityOnly });
  if (!authorityId) return '';
  if (!authorityOnly && !schoolId) return '';
  const resolvedSchoolMeta = schoolMeta || findSchoolCatalogContact(contactOptions, {
    authorityId,
    schoolId,
    authority,
    school
  }) || {};
  const defaultContact = authorityOnly ? null : defaultContactFromSchoolMeta(resolvedSchoolMeta);
  const selectedName = text(selectedContactName);
  const pickerContacts = dedupeContactPickerOptions([
    ...contacts,
    ...(defaultContact ? [defaultContact] : [])
  ]);
  const optionsHtml = ['<option value="">— בחרו איש קשר —</option>',
    ...pickerContacts.map((c) => {
      const val = contactOptionKey(c);
      const contactName = text(c.contact_name);
      const label = c.contact_role ? `${contactName} (${text(c.contact_role)})` : contactName;
      // Do not preselect a contact automatically when a school/authority is chosen.
      const contactPayload = encodeURIComponent(JSON.stringify(c));
      return `<option value="${escapeHtml(val)}" data-pa-contact-option="${escapeHtml(contactPayload)}"${selectedName && (contactName === selectedName || val === selectedName) ? ' selected' : ''}>${escapeHtml(label)}</option>`;
    }),
    '<option value="__pa_other_contact__">אחר</option>'
  ].join('');
  const noContacts = pickerContacts.length === 0;
  return `
    <div class="ds-pa-form-field ds-pa-contact-select-field">
      <select class="ds-input ds-input--sm" data-pa-contact-select aria-label="איש קשר">${optionsHtml}</select>
    </div>
    <span data-pa-contact-picker-state data-pa-no-contacts="${noContacts ? 'yes' : 'no'}" hidden></span>`;
}

const CONTACT_CHANNELS_HINT_MESSAGE = 'מומלץ להשלים מייל ונייד להמשך טיפול';

function contactDisplayPhone(contact = {}) {
  return text(contact?.mobile || contact?.phone || '');
}

function isMobilePhoneNumber(value) {
  return /^05\d{8}$/.test(text(value).replace(/\D/g, ''));
}

function contactPhonePresentation(contact = {}) {
  const mobile = text(contact.mobile);
  const phone = text(contact.phone);
  if (isMobilePhoneNumber(mobile)) return { label: 'נייד', value: mobile };
  if (phone) return { label: isMobilePhoneNumber(phone) ? 'נייד' : 'טלפון', value: phone };
  if (mobile) return { label: 'טלפון', value: mobile };
  return { label: 'טלפון', value: '' };
}

function contactChannelsStatusHtml(hasEmail, hasMobile, fieldsOpen = false) {
  const chip = (label, ok) => `<span class="ds-pa-contact-channel-chip${ok ? '' : ' is-missing'}">${escapeHtml(label)}: ${ok ? 'קיים' : 'חסר'}</span>`;
  const missing = !hasEmail || !hasMobile;
  return `<div class="ds-pa-contact-channels-row">
      ${chip('דוא״ל', hasEmail)}
      ${chip('נייד', hasMobile)}
      ${fieldsOpen ? '' : '<button type="button" class="ds-btn ds-btn--xs ds-btn--ghost" data-pa-contact-channels-toggle>עדכון פרטי קשר</button>'}
    </div>
    ${missing ? `<p class="ds-pa-contact-channels-hint">${escapeHtml(CONTACT_CHANNELS_HINT_MESSAGE)}</p>` : ''}`;
}

function contactOptionKey(contact = {}) {
  return [
    text(contact.id),
    text(contact.authority),
    text(contact.school),
    text(contact.contact_name),
    text(contact.email),
    contactDisplayPhone(contact)
  ].join('||');
}

// ─── Items editor ────────────────────────────────────────────────────────────

function itemIdentityText(item = {}) {
  return [item.item_name, item.item_type, item.pricing_activity_name, item.activity_name, item.description].map(text).join(' ');
}

function isTestHoursItem(item = {}) {
  return TEST_HOURS_REGEX.test(itemIdentityText(item));
}


function normalizedKindText(value) {
  return text(value).replace(/["'׳״]/g, '').toLowerCase();
}

function groupKindText(value) {
  const normalized = normalizeProposalGroup(value);
  const meta = proposalGroupMeta(normalized);
  return [
    normalized,
    meta?.display_name,
    meta?.template_key,
    meta?.document_title,
    meta?.proposal_title,
    meta?.title,
    ...(Array.isArray(meta?.aliases) ? meta.aliases : [])
  ].map(normalizedKindText).filter(Boolean).join(' ');
}

function itemKindText(item = {}) {
  return [
    item.item_type,
    item.type,
    item.catalog_type,
    item.proposal_group,
    item.activity_type_group,
    item.item_name,
    item.pricing_activity_name,
    item.activity_name,
    item.source_pricing_key,
    item.pricing_key
  ].map(normalizedKindText).filter(Boolean).join(' ');
}

function isSummerKindText(value = '') {
  return /קיץ|קייטנה|summer/.test(value);
}

function isSummerProposalGroup(value = '') {
  return isSummerKindText(groupKindText(value));
}

const SUMMER_GENERAL_DEFINITION_ORDER = [
  'סדנאות תכלס',
  'סדנאות STEM',
  'חדרי בריחה'
];

function summerGeneralDefinitionIndex(row = {}) {
  const normalizedName = normalizedKindText(publicActivityLabelFromRow(row) || row.activity_name || row.item_name);
  return SUMMER_GENERAL_DEFINITION_ORDER.findIndex((name) => normalizedName === normalizedKindText(name));
}

function isNextYearProposalGroup(value = '') {
  return proposalGroupTemplateKey(value) === 'next_year';
}

const MANUAL_COURSE_OPTION_KEY = '__manual_course__';
const MANUAL_COURSE_OPTION_LABEL = 'קורס אחר / טקסט חופשי';
const MANUAL_WORKSHOP_OPTION_LABEL = 'סדנה אחרת / טקסט חופשי';

function isNextYearWorkshopsGroup(value = '') {
  return normalizeProposalGroup(value) === 'next_year_workshops';
}

function isNextYearCoursesGroup(value = '') {
  return normalizeProposalGroup(value) === 'next_year_courses';
}

function isNextYearInternalRowGroup(value = '') {
  return isNextYearCoursesGroup(value) || isNextYearWorkshopsGroup(value);
}

/** Pure תשפ״ז groups share one add/picker; rows still stay in course/workshop tables. */
function isNextYearUnifiedActivitiesGroup(value = '') {
  const normalized = normalizeProposalGroup(value);
  if (!normalized) return false;
  if (isNextYearInternalRowGroup(normalized)) return true;
  if (!isNextYearProposalGroup(normalized)) return false;
  // Combined summer+next_year keeps separate parent sections; only pure תשפ״ז shares the picker.
  if (normalized === COMBINED_INTERNAL_KEY || text(value) === COMBINED_INTERNAL_KEY) return false;
  const children = includedProposalGroups(normalized);
  if (!children.length) return true;
  return children.every((groupKey) => isNextYearInternalRowGroup(groupKey) || isNextYearProposalGroup(groupKey));
}

function resolveNextYearInternalRowGroup(item = {}, fallbackGroup = '') {
  const explicit = normalizeProposalGroup(item.proposal_group || item.group_key || item.activity_type_group || fallbackGroup);
  if (isNextYearInternalRowGroup(explicit)) return explicit;
  if (isWorkshopKindText(itemKindText(item)) || text(item.proposal_display_mode) === 'bundle_parent' || item.is_bundle_parent) {
    return 'next_year_workshops';
  }
  return 'next_year_courses';
}

function nextYearUnifiedPricingOptions(pricingOptions = []) {
  const merged = new Map();
  ['next_year', 'next_year_courses', 'next_year_workshops'].forEach((groupKey) => {
    filterPricingByProposalType(pricingOptions, groupKey).forEach((row) => {
      const key = pricingOptionKey(row);
      if (key && !merged.has(key)) merged.set(key, row);
    });
  });
  if (!merged.size) {
    (Array.isArray(pricingOptions) ? pricingOptions : []).forEach((row, idx) => {
      const key = pricingOptionKey(row, idx);
      if (key && !merged.has(key)) merged.set(key, row);
    });
  }
  return [...merged.values()];
}

function manualActivityOptionLabel(groupKey = '') {
  if (isNextYearUnifiedActivitiesGroup(groupKey) && !isNextYearWorkshopsGroup(groupKey) && !isNextYearCoursesGroup(groupKey)) {
    return NEXT_YEAR_UNIFIED_MANUAL_LABEL;
  }
  return isNextYearWorkshopsGroup(groupKey) ? MANUAL_WORKSHOP_OPTION_LABEL : MANUAL_COURSE_OPTION_LABEL;
}

function isProposalManualCourseItem(item = {}, options = {}) {
  if (!options.allowManualCourse || !isNextYearProposalGroup(options.groupKey || item.proposal_group || item.proposalGroup)) return false;
  if (text(item.pricing_option_key || item.pricingOptionKey) === MANUAL_COURSE_OPTION_KEY) return true;
  return isManualCourseWithoutGefen(item);
}

function isWorkshopKindText(value = '') {
  return /סדנ|workshop|stem|חלל/.test(value);
}

function isCourseKindText(value = '') {
  return /קורס|תוכנית|תכנית|הדרכה|שנת|שנה הבאה|תשפ|גפן|gefen|program|course/.test(value);
}

function isNonCourseActivityKindText(value = '') {
  return /פעילו|פעילות|משחק|game|activity/.test(value);
}

function explicitCatalogKindText(item = {}) {
  return [
    item.item_type,
    item.type,
    item.catalog_type,
    item.proposal_group,
    item.activity_type_group
  ].map(normalizedKindText).filter(Boolean).join(' ');
}

function hasExplicitCourseKind(item = {}) {
  const kindText = explicitCatalogKindText(item);
  return isCourseKindText(kindText) && !isWorkshopKindText(kindText) && !isNonCourseActivityKindText(kindText);
}

function itemCatalogKind(item = {}) {
  if (!item || isTestHoursItem(item)) return '';
  const displayMode = text(item.proposal_display_mode);
  if (displayMode === 'bundle_child') return '';
  if (displayMode === 'bundle_parent' || item.is_bundle_parent) return 'workshop';
  const kindText = itemKindText(item);
  if (isSummerKindText(kindText)) return 'summer';
  if (isWorkshopKindText(kindText)) return 'workshop';
  if (hasExplicitCourseKind(item)) return 'course';
  return '';
}

function proposalActivityKind(row = {}, items = []) {
  const group = normalizeProposalGroup(row.activity_type_group);
  if (isCombinedProposalGroup(group)) return 'combined';
  const kindText = groupKindText(group || row.activity_type_group);
  if (/משולב|combined/.test(kindText)) return 'combined';
  if (isSummerKindText(kindText)) return 'summer';
  if (isWorkshopKindText(kindText)) return 'workshop';
  if (isNonCourseActivityKindText(kindText)) return 'activity';
  if (isCourseKindText(kindText)) return 'course';

  const itemKinds = new Set((Array.isArray(items) ? items : [])
    .map(itemCatalogKind)
    .filter(Boolean));
  if (itemKinds.size > 1) return 'combined';
  return itemKinds.values().next().value || 'course';
}

function activityIntroForCatalog(row = {}, items = [], hasCatalogAppendix = true) {
  const appendixSuffix = hasCatalogAppendix ? ' מצורף כנספח להצעה זו.' : '.';
  switch (proposalActivityKind(row, items)) {
    case 'workshop':
      return `פירוט הסדנאות המוצעות${appendixSuffix}`;
    case 'summer':
      return `פירוט הפעילויות המוצעות${appendixSuffix}`;
    case 'combined':
    case 'activity':
      return `פירוט הפעילויות המוצעות${appendixSuffix}`;
    case 'course':
    default:
      return hasCatalogAppendix
        ? 'ההצעה כוללת קורסים ותוכניות חינוכיות לשנת הלימודים תשפ״ז. פירוט התכנים, מבנה הקורסים והמידע הפדגוגי מצורפים כנספח להצעה זו.'
        : 'ההצעה כוללת קורסים ותוכניות חינוכיות לשנת הלימודים תשפ״ז.';
  }
}

function pricingOptionKey(row = {}) {
  return [row.activity_no, row.activity_name, row.item_type, row.proposal_group, row.unit_duration, row.unit_price, row.sort_order].map(text).join('||');
}

function proposalGroupText(item = {}) {
  return normalizeProposalGroup(item.proposal_group || item.activity_type_group);
}

function itemBelongsToGroup(item = {}, groupKey = '') {
  const target = normalizeProposalGroup(groupKey);
  if (!target) return true;
  const itemGroup = proposalGroupText(item);
  return !itemGroup || itemGroup === target;
}

export function proposalItemGroupForEditorRow(itemRow, catalogGroup = '') {
  return text(itemRow?.closest?.('[data-pa-items-group]')?.dataset?.paItemsGroup)
    || text(itemRow?.dataset?.paRowGroup)
    || normalizeProposalGroup(catalogGroup);
}

function shouldShowGefenForItem(item = {}, contextGroup = '') {
  const group = normalizeProposalGroup(contextGroup || item.proposal_group || item.activity_type_group);
  return Boolean(proposalTextField(item, 'gefen_number', 'gefenNumber')) && shouldShowGefenForGroup(group);
}

function paNumberOrNull(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function recalculateHourlyPriceValue(unitPrice, hoursCount) {
  const price = paNumberOrNull(unitPrice);
  const hours = paNumberOrNull(hoursCount);
  if (price == null || hours == null || hours <= 0) return null;
  return Number((price / hours).toFixed(4));
}

function buildInfoStripInnerHtml(item = {}, contextGroup = '') {
  const numVal = paNumberOrNull;
  const showGefen = shouldShowGefenForItem(item, contextGroup);
  const parts = [];

  const duration = text(item.unit_duration);
  if (duration) parts.push(`משך פעילות ${duration}`);

  // Gefen (annual / combined only)
  const gefenNumber = showGefen ? proposalTextField(item, 'gefen_number', 'gefenNumber') : '';
  if (gefenNumber) parts.push(`גפ״ן ${escapeHtml(gefenNumber)}`);

  // Meetings / hours (always show if present)
  const meetings = numVal(item.meetings_count);
  const hours = numVal(item.hours_count);
  if (meetings != null) parts.push(`${meetings} מפגשים`);
  if (hours != null) parts.push(`${hours} שעות`);

  // Hourly price (annual / combined only)
  if (showGefen) {
    const hourlyPrice = numVal(item.hourly_price);
    if (hourlyPrice != null && hourlyPrice > 0) parts.push(`₪ ${formatCurrency(hourlyPrice)} לשעה`);
  }

  // Unit price
  const unitPrice = numVal(item.unit_price);
  if (unitPrice != null && unitPrice > 0) {
    parts.push(showGefen
      ? `מחיר לקבוצה ₪ ${formatCurrency(unitPrice)}`
      : `₪ ${formatCurrency(unitPrice)}`);
  }

  if (!parts.length) return '';
  return `<span class="ds-pa-info-summary">${parts.join(' | ')}</span>`;
}

function isSummerItemRowContext(contextGroup = '') {
  return isSummerProposalGroup(contextGroup);
}

function sortSummerPricingOptions(pricingOptions = []) {
  return [...(Array.isArray(pricingOptions) ? pricingOptions : [])].sort((a, b) => {
    const aGeneralIndex = summerGeneralDefinitionIndex(a);
    const bGeneralIndex = summerGeneralDefinitionIndex(b);
    if (aGeneralIndex !== -1 || bGeneralIndex !== -1) {
      if (aGeneralIndex === -1) return 1;
      if (bGeneralIndex === -1) return -1;
      return aGeneralIndex - bGeneralIndex;
    }
    const sortDiff = numberValue(a.sort_order) - numberValue(b.sort_order);
    if (Number.isFinite(sortDiff) && sortDiff !== 0) return sortDiff;
    return text(publicActivityLabelFromRow(a) || a.activity_name).localeCompare(text(publicActivityLabelFromRow(b) || b.activity_name), 'he');
  });
}

function itemRowHtml(item = {}, idx = 0, pricingOptions = [], options = {}) {
  item = normalizeProposalItemRow(item, options.groupKey || '');
  const initialPricingKey = text(item.pricing_option_key || item.pricing_activity_no || item.activity_no || item.pricing_activity_name || item.item_name);
  const initialPricingRow = (Array.isArray(pricingOptions) ? pricingOptions : []).find((row, optionIdx) => {
    const optionKey = pricingOptionKey(row, optionIdx);
    return [optionKey, text(row.activity_no), text(row.activity_name), publicActivityName(row.activity_name)].includes(initialPricingKey);
  });
  if (initialPricingRow) {
    item = {
      ...item,
      item_name: text(item.item_name) || publicActivityLabelFromRow(initialPricingRow),
      activity_no: text(item.activity_no || item.pricing_activity_no) || text(initialPricingRow.activity_no),
      pricing_option_key: text(item.pricing_option_key) || pricingOptionKey(initialPricingRow),
      item_type: text(item.item_type) || text(initialPricingRow.item_type),
      gefen_number: text(item.gefen_number) || text(initialPricingRow.gefen_number)
    };
  }
  const n = (v) => (v != null && v !== '' && !isNaN(Number(v))) ? escapeHtml(String(v)) : '';
  const calcTotal = (Number(proposalField(item, 'quantity', 'quantity')) || 0) && (Number(proposalField(item, 'unit_price', 'unitPrice')) || 0)
    ? String(((Number(proposalField(item, 'quantity', 'quantity')) || 0) * (Number(proposalField(item, 'unit_price', 'unitPrice')) || 0)).toFixed(2))
    : n(item.total_price);
  const contextGroup = text(options.groupKey || item.proposal_group || '');
  const unifiedNextYear = options.unifiedNextYear === true || isNextYearUnifiedActivitiesGroup(contextGroup);
  const storedRowGroup = text(options.rowGroup || item.proposal_group || '');
  const rowGroup = unifiedNextYear
    ? resolveNextYearInternalRowGroup({ ...item, proposal_group: storedRowGroup || item.proposal_group }, storedRowGroup || 'next_year_courses')
    : (storedRowGroup || contextGroup);
  const isManualCourseRow = isProposalManualCourseItem(item, { allowManualCourse: options.allowManualCourse, groupKey: contextGroup });
  const selectedPricingKey = isManualCourseRow
    ? MANUAL_COURSE_OPTION_KEY
    : text(item.pricing_option_key || item.pricing_activity_no || item.activity_no || item.pricing_activity_name || item.item_name);
  const pricingSelectOptionsHtml = buildPricingSelectOptionsHtml(pricingOptions, selectedPricingKey, {
    allowManualCourse: options.allowManualCourse,
    groupKey: unifiedNextYear ? 'next_year' : contextGroup,
    savedItem: item,
    unifiedNextYear
  });
  const isSummerRow = isSummerItemRowContext(contextGroup);
  const gefenValue = proposalTextField(item, 'gefen_number', 'gefenNumber');
  const isNextYearRow = !isSummerRow && (unifiedNextYear || isNextYearProposalGroup(contextGroup));
  const hasExistingNote = isNextYearRow && Boolean(text(item.course_note || item.manual_note || ''));
  const meetingsHoursFieldsHtml = isSummerRow
    ? `<input type="hidden" name="meetings_count" value="${n(item.meetings_count)}">
    <input type="hidden" name="hours_count" value="${n(item.hours_count)}">`
    : `<label class="ds-pa-item-field"><span>מפגשים</span><input class="ds-input ds-input--sm" type="number" name="meetings_count" value="${n(item.meetings_count)}" min="0" step="1" placeholder="—"></label>
          <label class="ds-pa-item-field"><span>שעות</span><input class="ds-input ds-input--sm" type="number" name="hours_count" value="${n(item.hours_count)}" min="0" step="0.5" placeholder="—"></label>`;
  const nextYearNoteHtml = isNextYearRow ? `
    <details class="ds-pa-note-details"${hasExistingNote ? ' open' : ''} data-pa-note-details>
      <summary class="ds-pa-note-summary" title="הערה לתוכנית">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
        <span class="ds-pa-note-label">הערה לתוכנית</span>${hasExistingNote ? '<span class="ds-pa-note-dot" aria-hidden="true"></span>' : ''}
      </summary>
      <textarea class="ds-input ds-input--sm ds-pa-note-textarea" name="course_note" rows="2" placeholder="הערה לתוכנית">${escapeHtml(item.course_note || item.manual_note || '')}</textarea>
    </details>` : '';
  const manualNameRowHtml = isNextYearRow && options.allowManualCourse
    ? `<div class="ds-pa-item-manual-name" data-pa-manual-name-row${isManualCourseRow ? '' : ' hidden'}>
      <label class="ds-pa-item-field ds-pa-item-field--manual-name"><span>שם הקורס</span><input class="ds-input ds-input--sm"${isManualCourseRow ? ' name="item_name"' : ''} data-pa-manual-item-name value="${escapeHtml(item.item_name || '')}" placeholder="הזינו שם קורס ידני"></label>
    </div>`
    : '';
  return `<article class="ds-pa-item-card ds-pa-item-row${isSummerRow ? ' ds-pa-item-row--summer' : ''}${isManualCourseRow ? ' ds-pa-item-row--manual' : ''}${unifiedNextYear ? ' ds-pa-item-row--next-year-unified' : ''}" data-pa-item-row data-pa-item-idx="${idx}" data-pa-row-group="${escapeHtml(rowGroup)}"${unifiedNextYear ? ' data-pa-next-year-unified-row="yes"' : ''}${isSummerRow ? ' data-pa-summer-row' : ''}${isManualCourseRow ? ' data-pa-manual-course="yes"' : ''}>
    <div class="ds-pa-item-quick-row">
      <label class="ds-pa-item-field ds-pa-item-field--select ds-pa-item-field--select-no-label"><select class="ds-input ds-input--sm" name="pricing_activity_name" data-pa-pricing-select>${pricingSelectOptionsHtml}</select></label>
      <label class="ds-pa-item-field ds-pa-item-field--qty"><input class="ds-input ds-input--sm" type="number" name="quantity" value="${n(item.quantity) || '1'}" min="0" step="any" data-pa-item-qty aria-label="כמות"></label>
      <button type="button" class="ds-btn ds-btn--xs ds-btn--ghost ds-pa-item-edit" data-pa-item-edit-toggle aria-expanded="${isManualCourseRow ? 'true' : 'false'}">${isManualCourseRow ? 'פרטי פעילות' : 'עריכה'}</button>
      <button type="button" class="ds-btn ds-btn--xs ds-btn--ghost ds-pa-item-remove ds-pa-item-remove--quick" data-pa-remove-item aria-label="הסר שורה" title="מחיקת שורה"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg></button>
    </div>
    ${manualNameRowHtml}
    ${nextYearNoteHtml}
    <div class="ds-pa-bundle-prompt" data-pa-bundle-prompt hidden></div>
    <details class="ds-pa-item-extra" data-pa-item-details${isManualCourseRow ? ' open' : ''}>
      <summary class="ds-pa-item-extra-toggle">${isManualCourseRow ? 'פרטי קורס' : 'עריכה'}</summary>
      <div class="ds-pa-item-extra-body">
        <div class="ds-pa-item-grid ds-pa-item-grid--extras">
          <label class="ds-pa-item-field ds-pa-item-field--name" data-pa-details-item-name${isManualCourseRow ? ' hidden' : ''}><span>שם פעילות / תוכנית</span><input class="ds-input ds-input--sm"${isManualCourseRow ? '' : ' name="item_name"'} data-pa-details-item-name-input value="${escapeHtml(item.item_name || '')}" placeholder="שם פעילות"></label>
          ${meetingsHoursFieldsHtml}
          <label class="ds-pa-item-field ds-pa-item-field--price"><span>${isSummerRow ? 'מחיר להפעלה' : 'מחיר יחידה'}</span><input class="ds-input ds-input--sm" type="number" name="unit_price" value="${n(item.unit_price)}" min="0" step="any" data-pa-item-price></label>
          <label class="ds-pa-item-field ds-pa-item-field--total ds-pa-line-total"><span>סה״כ שורה</span><output data-pa-item-total-display>${calcTotal ? `₪ ${formatCurrency(calcTotal)}` : '₪ 0'}</output><input type="hidden" name="total_price" value="${calcTotal}" data-pa-item-total></label>
        </div>
        ${isNextYearRow ? '' : `<label class="ds-pa-item-field ds-pa-item-field--full"><span>הערות או התאמות</span><textarea class="ds-input ds-input--sm" name="description" rows="2" placeholder="תיאור קצר, אם נדרש">${escapeHtml(item.description || '')}</textarea></label>`}
        
      </div>
    </details>
    <input type="hidden" name="item_type" value="${escapeHtml(proposalField(item, 'item_type', 'itemType') || '')}">
    <input type="hidden" name="activity_no" value="${escapeHtml(item.activity_no || item.pricing_activity_no || '')}">
    <input type="hidden" name="pricing_option_key" value="${escapeHtml(item.pricing_option_key || '')}">
    <input type="hidden" name="bundle_pricing_key" value="${escapeHtml(item.bundle_pricing_key || item.pricing_key || item.source_pricing_key || '')}">
    <input type="hidden" name="item_display_mode" value="${escapeHtml(item.proposal_display_mode || 'single')}">
    <input type="hidden" name="item_source_pricing_key" value="${escapeHtml(item.source_pricing_key || item.pricing_key || '')}">
    <input type="hidden" name="list_id" value="${escapeHtml(item.list_id || item.listId || '')}">
    <input type="hidden" name="item_selected_bundle_items" value="${escapeHtml(Array.isArray(item.selected_bundle_items) ? JSON.stringify(item.selected_bundle_items) : (item.selected_bundle_items || '[]'))}">
    <input type="hidden" name="gefen_number" value="${escapeHtml(gefenValue)}">
    <input type="hidden" name="gefen_number_display" value="${escapeHtml(gefenValue)}">
    <input type="hidden" name="unit_duration" value="${escapeHtml(item.unit_duration || '')}">
    <input type="hidden" name="hourly_price" value="${n(item.hourly_price)}">
    <input type="hidden" name="proposal_group" value="${escapeHtml(item.proposal_group || rowGroup || contextGroup || '')}">
  </article>`;
}

function combinedItemsSectionHtml(label, groupKey, items, pricingOptions, idxOffset, editorOptions = {}) {
  const startItems = Array.isArray(items) ? items : [];
  const rowOptions = { groupKey, allowManualCourse: editorOptions.allowManualCourse };
  const rowsHtml = startItems.map((item, i) => itemRowHtml({ ...item, proposal_group: item.proposal_group || groupKey }, idxOffset + i, pricingOptions, rowOptions)).join('');
  return `<div class="ds-pa-items-section ds-pa-items-section--group" data-pa-items-group="${escapeHtml(groupKey)}">
    <div class="ds-pa-items-header">
      <span class="ds-pa-items-section-label">${escapeHtml(label)}</span>
      <button type="button" class="ds-btn ds-btn--xs" data-pa-add-item data-pa-add-item-group="${escapeHtml(groupKey)}">+ הוסף שורה</button>
    </div>
    <div class="ds-pa-items-list" data-pa-items-body data-pa-items-group-body="${escapeHtml(groupKey)}">${rowsHtml}</div>
    <div class="ds-pa-items-group-total-row" data-pa-items-group-total-row="${escapeHtml(groupKey)}">
      <span>${escapeHtml(`סה״כ ${label}`)}</span>
      <strong data-pa-group-total="${escapeHtml(groupKey)}">₪ 0</strong>
    </div>
  </div>`;
}


function parseTourDetails(item = {}) {
  const raw = proposalField(item, 'description', 'description');
  if (raw && typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && (parsed.kind === 'tour_table' || parsed.kind === 'tour_table_v2')) return parsed;
    } catch {}
  }
  return {};
}

const TOUR_COST_COMPONENT_OPTIONS = [
  { component_type: 'class', label: 'כיתה / קבוצה' },
  { component_type: 'guide', label: 'מדריך' },
  { component_type: 'minibus', label: 'הסעה מיניבוס' },
  { component_type: 'bus', label: 'הסעה אוטובוס' }
];
const TOUR_COST_COMPONENT_LABELS = new Map(TOUR_COST_COMPONENT_OPTIONS.map((entry) => [entry.component_type, entry.label]));
const TOUR_COST_COMPONENT_DISPLAY_LABELS = new Map([
  ['class', null],
  ['guide', 'מדריך מלווה'],
  ['minibus', 'הסעה-מיניבוס'],
  ['bus', 'הסעה-אוטובוס']
]);

function normalizeTourCostComponent(component = {}) {
  const componentType = text(component.component_type ?? component.componentType) || 'custom';
  const fallbackLabel = componentType === 'class' ? 'כיתה / קבוצה' : (TOUR_COST_COMPONENT_LABELS.get(componentType) || 'רכיב עלות');
  const label = text(component.label) || fallbackLabel;
  const unitPrice = numberValue(component.unit_price ?? component.unitPrice ?? component.amount ?? component.price) ?? 0;
  const quantity = numberValue(component.quantity) ?? 1;
  const totalPrice = numberValue(component.total_price ?? component.totalPrice) ?? (unitPrice * quantity);
  return { component_type: componentType, label, unit_price: unitPrice, quantity, total_price: totalPrice };
}

function tourCostComponentsFromDetails(details = {}) {
  const existing = Array.isArray(details.cost_components ?? details.costComponents)
    ? (details.cost_components ?? details.costComponents).map(normalizeTourCostComponent)
    : [];
  // Backward compat: convert old class/students structure to a 'class' component
  const isStructuredTourV2 = text(details.kind) === 'tour_table_v2' || details.students_total != null || details.studentsTotal != null;
  if (!isStructuredTourV2 && !existing.some((c) => c.component_type === 'class')) {
    const className = text(details.class_name ?? details.className);
    const students = numberValue(details.students_count ?? details.studentsCount);
    const unitPrice = numberValue(details.price_per_student ?? details.pricePerStudent);
    const oldQuantity = numberValue(details.quantity) ?? 1;
    if (students != null || unitPrice != null || className) {
      const newQuantity = (students != null ? students : 1) * oldQuantity;
      const newUnitPrice = unitPrice ?? 0;
      const newTotal = newQuantity * newUnitPrice;
      existing.unshift(normalizeTourCostComponent({
        component_type: 'class',
        label: className || 'כיתה / קבוצה',
        unit_price: newUnitPrice,
        quantity: newQuantity,
        total_price: newTotal
      }));
    }
  }
  // Backward compat: convert old guide_cost / transport_cost fields
  const guide = numberValue(details.guide_cost ?? details.guideCost);
  const transport = numberValue(details.transport_cost ?? details.transportCost);
  if (guide > 0 && !existing.some((c) => c.component_type === 'guide')) {
    existing.push(normalizeTourCostComponent({ component_type: 'guide', label: 'מדריך', unit_price: guide, quantity: 1 }));
  }
  if (transport > 0 && !existing.some((c) => c.component_type === 'bus')) {
    existing.push(normalizeTourCostComponent({ component_type: 'bus', label: 'הסעה', unit_price: transport, quantity: 1 }));
  }
  return existing.filter((c) => c.unit_price > 0 || c.quantity > 0 || text(c.label));
}

function calculateTourTotal({ costComponents, components, students, studentPrice, quantity, guide, transport } = {}) {
  const componentList = Array.isArray(costComponents) ? costComponents : (Array.isArray(components) ? components : null);
  if (componentList) {
    return componentList.reduce((sum, component) => sum + (normalizeTourCostComponent(component).total_price || 0), 0);
  }
  // Legacy fallback (no cost_components array)
  const studentsNum = Number(students) || 0;
  const priceNum = Number(studentPrice) || 0;
  const quantityNum = Number(quantity) || 1;
  return (studentsNum * priceNum * quantityNum) + (Number(guide) || 0) + (Number(transport) || 0);
}

function tourItemFromDetails(details = {}, fallback = {}) {
  const students = numberValue(details.students_count ?? details.studentsCount);
  const unitPrice = numberValue(details.price_per_student ?? details.pricePerStudent);
  const quantity = numberValue(details.quantity) ?? 1;
  const studentsTotal = numberValue(details.students_total ?? details.studentsTotal)
    ?? ((students != null && unitPrice != null) ? students * unitPrice * quantity : 0);
  const costComponents = tourCostComponentsFromDetails(details);
  const autoTotal = calculateTourTotal({ students, studentPrice: unitPrice, quantity, costComponents });
  const total = numberValue(details.total_price ?? details.totalPrice) ?? autoTotal;
  const payload = {
    kind: 'tour_table_v2',
    class_name: text(details.class_name ?? details.className),
    students_count: students,
    price_per_student: unitPrice,
    quantity,
    students_total: studentsTotal,
    cost_components: costComponents,
    total_price: total
  };
  const tourItemType = text(fallback.item_type || fallback.itemType) || 'סיור';
  return normalizeProposalItemRow({
    ...fallback,
    item_name: TOUR_ACTIVITY_NAME,
    item_type: tourItemType,
    itemType: tourItemType,
    gefen_number: TOUR_GEFEN_NUMBER,
    quantity: quantity || 1,
    unit_price: unitPrice,
    total_price: total,
    description: JSON.stringify(payload),
    course_note: payload.class_name,
    activity_no: text(fallback.activity_no),
    proposal_group: TOUR_TEMPLATE_KEY,
    proposal_display_mode: 'single'
  }, TOUR_TEMPLATE_KEY);
}

function tourDetailsFromItem(item = {}) {
  const parsed = Object.keys(parseTourDetails(item)).length ? parseTourDetails(item) : (item.details || {});
  const students = numberValue(parsed.students_count ?? parsed.studentsCount);
  const unitPrice = numberValue(parsed.price_per_student ?? parsed.pricePerStudent ?? item.unit_price);
  const quantity = numberValue(parsed.quantity ?? item.quantity) ?? 1;
  const costComponents = tourCostComponentsFromDetails(parsed);
  const studentsTotal = numberValue(parsed.students_total ?? parsed.studentsTotal)
    ?? ((students != null && unitPrice != null) ? students * unitPrice * quantity : 0);
  const total = numberValue(parsed.total_price ?? parsed.totalPrice ?? item.total_price)
    ?? calculateTourTotal({ students, studentPrice: unitPrice, quantity, costComponents });
  return {
    class_name: text(parsed.class_name ?? parsed.className ?? item.course_note ?? item.manual_note),
    students_count: students,
    price_per_student: unitPrice,
    quantity,
    students_total: studentsTotal,
    cost_components: costComponents,
    total_price: total
  };
}

function tourCostComponentEditorRowHtml(component = {}, idx = 0) {
  const c = normalizeTourCostComponent(component);
  const val = (v) => v != null && v !== '' && Number.isFinite(Number(v)) ? escapeHtml(String(v)) : '';
  const isClass = c.component_type === 'class';
  const options = TOUR_COST_COMPONENT_OPTIONS.map((option) => `<option value="${escapeHtml(option.component_type)}"${option.component_type === c.component_type ? ' selected' : ''}>${escapeHtml(option.label)}</option>`).join('');
  const classNameValue = isClass && c.label !== 'כיתה / קבוצה' ? c.label : '';
  return `<div class="ds-pa-tour-component-row" data-pa-tour-component-row>
    <label class="ds-pa-item-field ds-pa-tour-component-type-field"><span>רכיב</span><select class="ds-input ds-input--sm" name="tour_component_type_${idx}" data-pa-tour-component-type>${options}</select></label>
    <input type="hidden" name="tour_component_label_${idx}" value="${escapeHtml(c.label)}" data-pa-tour-component-label>
    <label class="ds-pa-item-field ds-pa-tour-class-name-field" data-pa-tour-class-name-field${isClass ? '' : ' hidden'}>
      <span>שם כיתה / קבוצה</span>
      <input class="ds-input ds-input--sm" type="text" name="tour_component_class_name_${idx}" value="${escapeHtml(classNameValue)}" placeholder="שם הכיתה או הקבוצה" data-pa-tour-component-class-name>
    </label>
    <label class="ds-pa-item-field ds-pa-tour-component-price-field"><span>מחיר יחידה</span><input class="ds-input ds-input--sm" type="number" min="0" step="any" name="tour_component_unit_price_${idx}" value="${val(c.unit_price)}" data-pa-tour-component-price></label>
    <label class="ds-pa-item-field ds-pa-tour-component-quantity-field"><span>כמות</span><input class="ds-input ds-input--sm" type="number" min="0" step="any" name="tour_component_quantity_${idx}" value="${val(c.quantity) || '1'}" data-pa-tour-component-quantity></label>
    <label class="ds-pa-item-field"><span>סה״כ</span><input class="ds-input ds-input--sm" type="number" min="0" step="any" name="tour_component_total_${idx}" value="${val(c.total_price)}" data-pa-tour-component-total readonly aria-readonly="true"></label>
    <div class="ds-pa-tour-component-delete-cell"><button type="button" class="ds-btn ds-btn--xs ds-btn--ghost" data-pa-remove-tour-component>מחיקה</button></div>
    <span></span>
  </div>`;
}

function tourDetailsEditorHtml(items = []) {
  const source = (Array.isArray(items) ? items : []).find((item) => text(item.item_name) || text(item.description)) || {};
  const d = tourDetailsFromItem(source);
  const val = (v) => v != null && v !== '' && Number.isFinite(Number(v)) ? escapeHtml(String(v)) : '';
  const total = val(d.total_price);
  return `<div class="ds-pa-items-section ds-pa-tour-details" data-pa-tour-details>
    <div class="ds-pa-items-header"><span class="ds-pa-items-section-label">פרטי טבלת הסיור</span></div>
    <p class="ds-muted" style="font-size:0.8rem;margin:0 0 8px">${escapeHtml(TOUR_ACTIVITY_LINE)}</p>
    <div class="ds-pa-tour-summary-row" style="display:flex;align-items:center;gap:12px;margin-bottom:6px">
      <div class="ds-pa-item-field ds-pa-tour-grand-total-field"><span>סה״כ כללי</span><strong class="ds-pa-tour-grand-total-display" data-pa-grand-total>${total ? `₪ ${formatCurrency(total)}` : '₪ 0'}</strong></div>
    </div>
    <input type="hidden" name="tour_total_price" value="${total}" data-pa-tour-total>
    <div class="ds-pa-tour-components" data-pa-tour-components>
      <div class="ds-pa-items-header"><span class="ds-pa-items-section-label">שורות עלות</span><button type="button" class="ds-btn ds-btn--xs" data-pa-add-tour-component>+ הוסף שורה</button></div>
      <div data-pa-tour-components-body>${d.cost_components.map((component, idx) => tourCostComponentEditorRowHtml(component, idx)).join('')}</div>
    </div>
  </div>`;
}

function itemsEditorHtml(items = [], pricingOptions = [], activityTypeGroup = '', editorOptions = {}) {
  const hasProposalType = Boolean(normalizeProposalGroup(activityTypeGroup));
  if (!hasProposalType) {
    return `<div class="ds-pa-items-section ds-pa-items-section--locked" data-pa-items-locked>
      <p class="ds-muted" style="font-size:0.85rem;margin:0">יש לבחור קודם סוג הצעה</p>
      <button type="button" class="ds-btn ds-btn--xs" data-pa-add-item disabled aria-disabled="true">+ הוסף שורה</button>
    </div>`;
  }
  items = (Array.isArray(items) ? items : []).map((item) => normalizeProposalItemRow(item, activityTypeGroup));
  const normalizedGroup = normalizeProposalGroup(activityTypeGroup);
  if (isTourProposalGroup(normalizedGroup)) return tourDetailsEditorHtml(items);
  const footer = `<datalist id="pa-item-type-list">${itemTypeOptions(pricingOptions).map((v) => `<option value="${escapeHtml(v)}">`).join('')}</datalist>
    <div class="ds-pa-items-total-row">סה״כ כללי: <strong data-pa-grand-total></strong></div>`;

  // תשפ״ז: one shared add/picker; programs and workshops stay in separate tables.
  if (isNextYearUnifiedActivitiesGroup(normalizedGroup)) {
    const unifiedItems = (Array.isArray(items) ? items : []).filter((item) => {
      const group = normalizeProposalGroup(item.proposal_group);
      return !group
        || group === normalizedGroup
        || isNextYearInternalRowGroup(group)
        || isNextYearProposalGroup(group);
    });
    const mergedPricing = nextYearUnifiedPricingOptions(pricingOptions);
    const courseItems = [];
    const workshopItems = [];
    unifiedItems.forEach((item) => {
      const rowGroup = resolveNextYearInternalRowGroup(item, 'next_year_courses');
      (rowGroup === 'next_year_workshops' ? workshopItems : courseItems).push({ ...item, proposal_group: rowGroup });
    });
    const renderGroupSection = (groupKey, label, groupItems, idxOffset) => {
      const rowsHtml = groupItems.map((item, i) => itemRowHtml(item, idxOffset + i, mergedPricing, {
        groupKey,
        rowGroup: groupKey,
        allowManualCourse: editorOptions.allowManualCourse,
        unifiedNextYear: true
      })).join('');
      const hiddenAttr = groupItems.length ? '' : ' hidden';
      return `<div class="ds-pa-items-section ds-pa-items-section--group" data-pa-items-group="${escapeHtml(groupKey)}">
        <div class="ds-pa-items-header">
          <span class="ds-pa-items-section-label">${escapeHtml(label)}</span>
          <button type="button" class="ds-btn ds-btn--xs" data-pa-add-item data-pa-add-item-group="${escapeHtml(groupKey)}">${NEXT_YEAR_UNIFIED_ADD_LABEL}</button>
        </div>
        <div class="ds-pa-items-list" data-pa-items-body data-pa-items-group-body="${escapeHtml(groupKey)}">${rowsHtml}</div>
        <div class="ds-pa-items-group-total-row" data-pa-items-group-total-row="${escapeHtml(groupKey)}"${hiddenAttr}>
          <span>${escapeHtml(`סה״כ ${label}`)}</span>
          <strong data-pa-group-total="${escapeHtml(groupKey)}">₪ 0</strong>
        </div>
      </div>`;
    };
    return `<div class="ds-pa-items-section ds-pa-items-unified-next-year" data-pa-next-year-unified="yes" data-pa-next-year-shared-picker="yes">
      ${renderGroupSection('next_year_courses', 'קורסים ותוכניות', courseItems, 0)}
      ${renderGroupSection('next_year_workshops', 'סדנאות', workshopItems, courseItems.length || 0)}
      ${footer}
    </div>`;
  }

  const childGroups = isCombinedProposalGroup(normalizedGroup) ? includedProposalGroups(normalizedGroup) : [];
  if (childGroups.length) {
    let idxOffset = 0;
    const sections = childGroups.map((groupKey) => {
      const groupItems = (Array.isArray(items) ? items : []).filter((item) => itemBelongsToGroup(item, groupKey));
      const groupPricing = filterPricingByProposalType(pricingOptions, groupKey);
      const sectionHtml = combinedItemsSectionHtml(proposalGroupSectionTitle(groupKey), groupKey, groupItems, groupPricing, idxOffset, editorOptions);
      idxOffset += groupItems.length || 1;
      return sectionHtml;
    }).join('');
    return `<div class="ds-pa-items-section ds-pa-items-combined">
      ${sections}
      ${footer}
    </div>`;
  }

  const editableItems = (Array.isArray(items) && items.length) ? items : (pricingOptions.length ? [{ proposal_group: normalizedGroup, quantity: 1 }] : []);
  const rowsHtml = editableItems.map((item, idx) => itemRowHtml({ ...item, proposal_group: item.proposal_group || normalizedGroup }, idx, pricingOptions, { groupKey: normalizedGroup, allowManualCourse: editorOptions.allowManualCourse })).join('');
  return `<div class="ds-pa-items-section">
    <div class="ds-pa-items-header">
      <button type="button" class="ds-btn ds-btn--xs" data-pa-add-item>+ הוסף שורה</button>
    </div>
    <div class="ds-pa-items-list" data-pa-items-body>${rowsHtml}</div>
    ${footer}
  </div>`;
}

function proposalSummaryHtml(totalAmount) {
  const initialTotal = Number(totalAmount) || 0;
  return `<section class="ds-pa-summary" aria-label="סיכום הצעה">
    <span style="display:none" data-pa-summary-client></span>
    <span style="display:none" data-pa-summary-type></span>
    <span style="display:none" data-pa-summary-count></span>
    <span style="display:none" data-pa-summary-subtotal></span>
    <span style="display:none" data-pa-summary-discount></span>
    <div class="ds-pa-summary-bar ds-pa-summary-bar--compact">
      <div class="ds-pa-summary-pill ds-pa-summary-pill--total">
        <span class="ds-pa-summary-label">סה״כ לתשלום</span>
        <strong class="ds-pa-summary-value ds-pa-summary-total-val" data-pa-summary-total>${initialTotal ? `₪ ${formatCurrency(initialTotal)}` : '₪ 0'}</strong>
      </div>
      <button type="button" class="ds-btn ds-btn--xs ds-btn--ghost" data-pa-discount-toggle>+ הנחה / הערות</button>
    </div>
    <div class="ds-pa-discount-details" data-pa-discount-details hidden>
      <div class="ds-pa-discount-row" data-pa-discount-controls>
        <label class="ds-pa-form-field"><span>הנחה</span><select class="ds-input ds-input--sm" name="discount_type" data-pa-discount-type><option value="amount">₪</option><option value="percent">%</option></select></label>
        <label class="ds-pa-form-field ds-pa-discount-amount-field"><span>סכום / אחוז</span><input class="ds-input ds-input--sm" type="number" min="0" step="any" name="discount_value" data-pa-discount-value></label>
        <label class="ds-pa-form-field ds-pa-discount-note-field"><span>הערת הנחה</span><input class="ds-input ds-input--sm" name="discount_note" data-pa-discount-note placeholder="אופציונלי"></label>
      </div>
    </div>
  </section>`;
}
const PROPOSAL_DISPLAY_MODES = new Set(['single', 'bundle_parent', 'bundle_child']);

function extractItemsFromForm(form) {
  const formGroup = text(form.querySelector('[name="activity_type_group"]')?.value);
  if (isTourProposalGroup(formGroup)) {
    const get = (name) => form.querySelector(`[name="${name}"]`)?.value;
    const cost_components = Array.from(form.querySelectorAll('[data-pa-tour-component-row]')).map((row) => {
      const component_type = text(row.querySelector('[data-pa-tour-component-type]')?.value);
      const classNameInput = row.querySelector('[data-pa-tour-component-class-name]');
      const customLabel = component_type === 'class' ? text(classNameInput?.value) : null;
      const label = customLabel || TOUR_COST_COMPONENT_LABELS.get(component_type) || text(row.querySelector('[data-pa-tour-component-label]')?.value);
      const unit_price = numberValue(row.querySelector('[data-pa-tour-component-price]')?.value) ?? 0;
      const quantity = numberValue(row.querySelector('[data-pa-tour-component-quantity]')?.value) ?? 1;
      return normalizeTourCostComponent({ component_type, label, unit_price, quantity });
    }).filter((component) => component.unit_price > 0 || component.total_price > 0);
    const details = {
      class_name: text(get('tour_class_name')),
      students_count: numberValue(get('tour_students_count')),
      price_per_student: numberValue(get('tour_price_per_student')),
      quantity: numberValue(get('tour_quantity')) ?? 1,
      students_total: numberValue(get('tour_students_total')),
      cost_components,
      total_price: numberValue(get('tour_total_price'))
    };
    return [tourItemFromDetails(details, { item_type: 'סיור', itemType: 'סיור' })]
      .map((item) => ({ ...item, item_type: text(item.item_type || item.itemType) || 'סיור', itemType: text(item.item_type || item.itemType) || 'סיור' }))
      .filter(hasMeaningfulProposalItemValue);
  }
  return Array.from(form.querySelectorAll('[data-pa-item-row]')).map((row, rowIdx) => {
    const rawBundleItems = text(row.querySelector('[name="item_selected_bundle_items"]')?.value) || '[]';
    let selectedBundleItems = [];
    try { selectedBundleItems = JSON.parse(rawBundleItems); if (!Array.isArray(selectedBundleItems)) selectedBundleItems = []; } catch { selectedBundleItems = []; }

    const fieldText = (name) => text(row.querySelector(`[name="${name}"]`)?.value);
    const fieldNumber = (name) => {
      const raw = row.querySelector(`[name="${name}"]`)?.value;
      if (raw == null || raw === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    };

    const pricingSelectVal = text(row.querySelector('[data-pa-pricing-select]')?.value);
    // Unified תשפ״ז keeps one list; each row still carries its internal
    // course/workshop group via data-pa-row-group / proposal_group.
    const unifiedNextYearRow = Boolean(row.closest('[data-pa-next-year-unified]'))
      || text(row.dataset.paNextYearUnifiedRow) === 'yes'
      || isNextYearUnifiedActivitiesGroup(formGroup);
    const rawGroup = unifiedNextYearRow
      ? (text(row.dataset.paRowGroup) || fieldText('proposal_group') || 'next_year_courses')
      : (text(row.closest('[data-pa-items-group]')?.dataset.paItemsGroup)
        || text(row.dataset.paRowGroup)
        || fieldText('proposal_group')
        || formGroup);
    const normalizedRowGroup = unifiedNextYearRow
      ? resolveNextYearInternalRowGroup({
        proposal_group: rawGroup,
        item_type: fieldText('item_type'),
        item_name: fieldText('item_name'),
        proposal_display_mode: fieldText('item_display_mode')
      }, rawGroup)
      : normalizeProposalGroup(rawGroup);
    const editedName = fieldText('item_name');
    const isManualCourseRow = pricingSelectVal === MANUAL_COURSE_OPTION_KEY
      || text(row.dataset.paManualCourse) === 'yes'
      || (isNextYearProposalGroup(normalizedRowGroup) && isManualCourseWithoutGefen({
        item_name: editedName,
        gefen_number: fieldText('gefen_number'),
        source_pricing_key: fieldText('item_source_pricing_key'),
        pricing_option_key: fieldText('pricing_option_key'),
        activity_no: fieldText('activity_no'),
        list_id: fieldText('list_id')
      }));

    // Resolve the pricing row picked in the select so saved items always carry
    // the catalog item_name / pricing_key / unit_price instead of relying on free text.
    const optionKey = isManualCourseRow ? '' : fieldText('pricing_option_key');
    const pricingRowByOptionKey = isManualCourseRow ? null : lookupPricingRow({ optionKey });
    const pricingRowByActivityNo = isManualCourseRow || pricingRowByOptionKey
      ? null
      : lookupPricingRow({ activityNo: fieldText('activity_no') });
    const pricingRowBySelection = isManualCourseRow || pricingRowByOptionKey || pricingRowByActivityNo
      ? null
      : lookupPricingRow({ optionKey: pricingSelectVal });
    const pricingRow = pricingRowByOptionKey || pricingRowByActivityNo || pricingRowBySelection;
    const resolvedOptionKey = pricingRowByOptionKey ? optionKey : (pricingRowBySelection ? pricingSelectVal : optionKey);
    const pricingName = publicActivityLabelFromRow(pricingRow || {});

    const itemName = editedName || pricingName;
    const quantity = fieldNumber('quantity') ?? 1;
    const unitPrice = fieldNumber('unit_price') ?? numberValue(pricingRow?.unit_price);
    const hoursCount = fieldNumber('hours_count') ?? numberValue(pricingRow?.hours_count);
    const hourlyPrice = recalculateHourlyPriceValue(unitPrice, hoursCount)
      ?? (hoursCount != null && hoursCount > 0 ? fieldNumber('hourly_price') : null);
    const hiddenTotal = numberValue(row.querySelector('[data-pa-item-total]')?.value);
    const totalPrice = unitPrice != null
      ? Number(((quantity || 1) * unitPrice).toFixed(2))
      : hiddenTotal;

    const rawDisplayMode = fieldText('item_display_mode');
    const displayMode = PROPOSAL_DISPLAY_MODES.has(rawDisplayMode) ? rawDisplayMode : 'single';

    const extracted = {
      activity_no:            isManualCourseRow ? '' : (fieldText('activity_no') || text(pricingRow?.activity_no)),
      pricing_activity_no:    isManualCourseRow ? '' : (fieldText('activity_no') || text(pricingRow?.activity_no)),
      pricing_option_key:     isManualCourseRow ? '' : text(resolvedOptionKey || pricingSelectVal),
      item_name:              itemName,
      item_type:              isManualCourseRow ? '' : (fieldText('item_type') || text(pricingRow?.item_type)),
      gefen_number:           isManualCourseRow ? '' : (fieldText('gefen_number') || text(pricingRow?.gefen_number)),
      meetings_count:         fieldNumber('meetings_count') ?? (isManualCourseRow ? null : numberValue(pricingRow?.meetings_count)),
      hours_count:            hoursCount,
      quantity:               quantity || 1,
      unit_duration:          isManualCourseRow ? '' : (fieldText('unit_duration') || text(pricingRow?.unit_duration)),
      unit_price:             unitPrice,
      hourly_price:           hourlyPrice,
      total_price:            totalPrice,
      description:            fieldText('description') || '',
      course_note:            fieldText('course_note') || '',
      proposal_group:         normalizedRowGroup,
      sort_order:             rowIdx,
      proposal_display_mode:  isManualCourseRow ? 'single' : displayMode,
      source_pricing_key:     isManualCourseRow ? '' : (fieldText('item_source_pricing_key') || text(pricingRow?.pricing_key)),
      list_id:                isManualCourseRow ? '' : (fieldText('list_id') || text(pricingRow?.list_id)),
      selected_bundle_items:  isManualCourseRow ? [] : selectedBundleItems
    };
    return {
      ...extracted,
      activityNo: extracted.activity_no,
      itemName: extracted.item_name,
      itemType: extracted.item_type,
      gefenNumber: extracted.gefen_number,
      meetingsCount: extracted.meetings_count,
      hoursCount: extracted.hours_count,
      unitDuration: extracted.unit_duration,
      unitPrice: extracted.unit_price,
      hourlyPrice: extracted.hourly_price,
      totalPrice: extracted.total_price,
      proposalGroup: extracted.proposal_group,
      sortOrder: extracted.sort_order,
      proposalDisplayMode: extracted.proposal_display_mode,
      sourcePricingKey: extracted.source_pricing_key,
      listId: extracted.list_id,
      selectedBundleItems: extracted.selected_bundle_items
    };
  }).filter((item) => hasMeaningfulProposalItemValue(item) && !isTestHoursItem(item));
}

function normalizeProposalItemRow(item = {}, fallbackGroup = '') {
  let selectedBundleItems = proposalField(item, 'selected_bundle_items', 'selectedBundleItems');
  if (typeof selectedBundleItems === 'string') {
    try { selectedBundleItems = JSON.parse(selectedBundleItems); } catch { selectedBundleItems = []; }
  }
  if (!Array.isArray(selectedBundleItems)) selectedBundleItems = [];
  const proposalGroup = normalizeProposalGroup(proposalField(item, 'proposal_group', 'proposalGroup') || proposalField(item, 'group_key', 'groupKey') || fallbackGroup);
  const normalized = {
    ...item,
    proposal_agreement_id: proposalField(item, 'proposal_agreement_id', 'proposalAgreementId') || '',
    item_name: proposalField(item, 'item_name', 'itemName') || '',
    item_type: proposalField(item, 'item_type', 'itemType') || '',
    gefen_number: proposalField(item, 'gefen_number', 'gefenNumber') || '',
    meetings_count: proposalField(item, 'meetings_count', 'meetingsCount'),
    hours_count: proposalField(item, 'hours_count', 'hoursCount'),
    quantity: proposalField(item, 'quantity', 'quantity'),
    unit_price: proposalField(item, 'unit_price', 'unitPrice'),
    total_price: proposalField(item, 'total_price', 'totalPrice'),
    description: proposalField(item, 'description', 'description') || '',
    course_note: proposalField(item, 'course_note', 'courseNote') || proposalField(item, 'manual_note', 'manualNote') || '',
    manual_note: proposalField(item, 'manual_note', 'manualNote') || proposalField(item, 'course_note', 'courseNote') || '',
    hourly_price: proposalField(item, 'hourly_price', 'hourlyPrice'),
    source_pricing_key: proposalField(item, 'source_pricing_key', 'sourcePricingKey') || '',
    list_id: proposalField(item, 'list_id', 'listId') || '',
    proposal_display_mode: proposalField(item, 'proposal_display_mode', 'proposalDisplayMode') || 'single',
    selected_bundle_items: selectedBundleItems,
    activity_no: proposalField(item, 'activity_no', 'activityNo') || '',
    unit_duration: proposalField(item, 'unit_duration', 'unitDuration') || '',
    proposal_group: proposalGroup,
    group_key: proposalGroup,
    sort_order: proposalField(item, 'sort_order', 'sortOrder') ?? 0
  };
  return {
    ...normalized,
    proposalAgreementId: normalized.proposal_agreement_id,
    itemName: normalized.item_name,
    itemType: normalized.item_type,
    gefenNumber: normalized.gefen_number,
    meetingsCount: normalized.meetings_count,
    hoursCount: normalized.hours_count,
    unitPrice: normalized.unit_price,
    totalPrice: normalized.total_price,
    courseNote: normalized.course_note,
    manualNote: normalized.manual_note,
    hourlyPrice: normalized.hourly_price,
    sourcePricingKey: normalized.source_pricing_key,
    listId: normalized.list_id,
    proposalDisplayMode: normalized.proposal_display_mode,
    selectedBundleItems: normalized.selected_bundle_items,
    activityNo: normalized.activity_no,
    unitDuration: normalized.unit_duration,
    proposalGroup: normalized.proposal_group,
    sortOrder: normalized.sort_order
  };
}

function parseProposalItemsJsonFallback(row = {}) {
  const raw = row.items_json ?? row.itemsJson;
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return (Array.isArray(parsed) ? parsed : []).map((item) => normalizeProposalItemRow(item, row.activity_type_group));
  } catch { return []; }
}

function proposalItemsWithFallback(items = [], row = {}) {
  const normalizedItems = (Array.isArray(items) ? items : []).map((item) => normalizeProposalItemRow(item, row.activity_type_group));
  return normalizedItems.length ? normalizedItems : parseProposalItemsJsonFallback(row);
}

function hasMeaningfulProposalItemValue(item = {}) {
  return Boolean(
    proposalTextField(item, 'item_name', 'itemName') ||
    proposalTextField(item, 'source_pricing_key', 'sourcePricingKey') ||
    proposalTextField(item, 'pricing_key', 'pricingKey') ||
    proposalTextField(item, 'activity_no', 'activityNo') ||
    proposalTextField(item, 'proposal_group', 'proposalGroup') ||
    proposalTextField(item, 'group_key', 'groupKey') ||
    Number(proposalField(item, 'quantity', 'quantity')) ||
    Number(proposalField(item, 'unit_price', 'unitPrice')) ||
    Number(proposalField(item, 'total_price', 'totalPrice'))
  );
}

// ─── Items summary (drawer read-only) ────────────────────────────────────────

function itemsSummaryHtml(items = []) {
  items = (Array.isArray(items) ? items : []).map((item) => normalizeProposalItemRow(item));
  const activeItems = (Array.isArray(items) ? items : []).filter(hasMeaningfulProposalItemValue);
  if (!activeItems.length) {
    return '<p class="ds-pa-no-items-alert" role="alert" style="font-size:0.8rem;margin:4px 0;color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:6px 10px">לא נשמרו שורות פעילות להצעה זו</p>';
  }
  const visibleSummaryItems = activeItems.filter((item) => !isTestHoursItem(item));
  const itemFieldHtml = (label, value) => value != null && value !== ''
    ? `<span class="ds-pa-item-summary-field"><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong></span>`
    : '';
  const itemPriceHtml = (label, amount) => amount
    ? `<span class="ds-pa-item-summary-field"><span>${escapeHtml(label)}</span><strong>₪ ${escapeHtml(formatCurrency(amount))}</strong></span>`
    : '';
  const cards = visibleSummaryItems.map((item) => {
    const t = Number(proposalField(item, 'total_price', 'totalPrice')) || ((Number(proposalField(item, 'quantity', 'quantity')) || 1) * (Number(proposalField(item, 'unit_price', 'unitPrice')) || 0));
    const manualNote = cleanCustomerText(text(item.course_note || item.manual_note || ''));
    const noteHtml = manualNote ? `<div class="ds-muted" style="font-size:0.72rem;margin-top:2px">${escapeHtml(manualNote)}</div>` : '';
    const meta = [
      itemFieldHtml('כמות', proposalField(item, 'quantity', 'quantity') != null ? proposalField(item, 'quantity', 'quantity') : null),
      itemPriceHtml('מחיר יחידה', proposalField(item, 'unit_price', 'unitPrice') != null ? Number(proposalField(item, 'unit_price', 'unitPrice')) : 0),
      itemPriceHtml('סה״כ', t)
    ].filter(Boolean).join('');
    return `<div class="ds-pa-item-card">
      <div class="ds-pa-item-card-name"><strong>${escapeHtml(publicActivityName(proposalField(item, 'item_name', 'itemName')) || '—')}</strong>${noteHtml}</div>
      ${meta ? `<div class="ds-pa-item-card-meta">${meta}</div>` : ''}
    </div>`;
  }).join('');
  // Section title "פעילויות ומחירים" already lives on the drawer host; do not nest "שורות הצעה".
  return `<div class="ds-pa-items-summary">
    <div class="ds-pa-item-cards">${cards}</div>
  </div>`;
}

// ─── Preview document ─────────────────────────────────────────────────────────

function templateBodyText(section) {
  return normalizeMultilineText(proposalField(section, 'section_body', 'sectionBody'));
}

// Document title must come from Supabase data (template_name on proposal_template_sections),
// never from a generic hardcoded fallback.
function focusedProposalTitle(title, templateKey = '') {
  const normalizedTitle = text(title);
  const key = proposalGroupTemplateKey(templateKey || normalizeProposalGroup(templateKey)) || normalizeProposalGroup(templateKey);
  if (key !== 'next_year') return normalizedTitle;
  return normalizedTitle
    .replace('הצעת מחיר לקורסי תעשיידע | שנת הלימודים תשפ״ז', 'הצעת מחיר לתוכניות תעשיידע | תשפ״ז')
    .replace('הצעת מחיר לתוכניות תעשיידע | שנת הלימודים תשפ״ז', 'הצעת מחיר לתוכניות תעשיידע | תשפ״ז');
}

function proposalTitle(row, templateSections = []) {
  const templateKey = proposalGroupTemplateKey(normalizeProposalGroup(row.activity_type_group));
  const fromRow = text(row.proposal_title || row.document_title || row.title);
  const fromTemplate = (Array.isArray(templateSections) ? templateSections : [])
    .map((section) => text(section?.template_name))
    .find(Boolean);
  const meta = proposalGroupMeta(row.activity_type_group);
  const baseTitle = focusedProposalTitle(
    fromRow
      || fromTemplate
      || text(meta?.document_title || meta?.proposal_title || meta?.title)
      || text(row.document_type)
      || '',
    templateKey
  );
  const quoteNumber = text(row.quote_number);
  if (/\(מספר\)|\{\{quote_number\}\}/.test(baseTitle)) {
    const displayedQuoteNumber = quoteNumber || '_____';
    return baseTitle
      .replace(/\(מספר\)/g, displayedQuoteNumber)
      .replace(/\{\{quote_number\}\}/g, displayedQuoteNumber);
  }
  if (!quoteNumber) return baseTitle;
  if (baseTitle.includes(quoteNumber)) return baseTitle;
  return baseTitle.replace(/^הצעת מחיר\b/, `הצעת מחיר ${quoteNumber}`);
}
function sectionBodyHtml(value, options = {}) {
  return renderSectionBodyHtml(value, options);
}

function sectionHeadingText(rawTitle, fallback = '') {
  const title = text(rawTitle) || fallback;
  if (!title) return '';
  return /[:：]\s*$/.test(title) ? title : `${title}:`;
}

function proposalLineHtml(item = {}, _options = {}) {
  const itemName = publicActivityName(proposalField(item, 'item_name', 'itemName'));
  if (!itemName) return '';

  const bundleItems = Array.isArray(proposalField(item, 'selected_bundle_items', 'selectedBundleItems')) ? proposalField(item, 'selected_bundle_items', 'selectedBundleItems') : [];
  if (bundleItems.length && (item.proposal_display_mode === 'bundle_parent' || item.is_bundle_parent)) {
    const subLines = bundleItems.map((bi) => {
      const name = typeof bi === 'object' ? publicActivityName(bi.activity_name) : publicActivityName(bi);
      return name;
    }).filter(Boolean);
    if (subLines.length) return ` ${itemName}\n${subLines.map((line) => `  • ${line}`).join('\n')}`;
  }

  return ` ${itemName}`;
}

function proposalItemsListHtml(items = [], options = {}) {
  if (!Array.isArray(items) || !items.length) return '';
  const visibleItems = items.filter((item) => !isTestHoursItem(item));
  const lines = visibleItems.map((item) => proposalLineHtml(item, options)).filter(Boolean).join('\n');
  return lines ? sectionLinesHtml(lines, { alwaysBullet: true, className: 'pa-proposal-lines' }) : '';
}

function isDiscountItem(item = {}) {
  return text(item.item_name) === 'הנחה' || Number(proposalField(item, 'total_price', 'totalPrice')) < 0 || Number(proposalField(item, 'unit_price', 'unitPrice')) < 0;
}

function costTableRowData(name, quantity, unitPrice, total) {
  if (!name || unitPrice == null || total == null || total === 0) return null;
  if (total > 0 && unitPrice <= 0) return null;
  return {
    name,
    quantity: Number(quantity) || 1,
    unitPrice,
    total
  };
}

function costTableRowsFromItem(item = {}, documentRow = {}) {
  const bundleItems = Array.isArray(proposalField(item, 'selected_bundle_items', 'selectedBundleItems')) ? proposalField(item, 'selected_bundle_items', 'selectedBundleItems') : [];
  const displayMode = text(item.proposal_display_mode);
  const isBundleParent = displayMode === 'bundle_parent' || item.is_bundle_parent;

  if (isBundleParent && bundleItems.length) {
    const parentQuantity = Number(proposalField(item, 'quantity', 'quantity')) || 1;
    const childRows = bundleItems.map((bundleItem) => {
      const name = publicActivityName(typeof bundleItem === 'object' ? bundleItem.activity_name : bundleItem);
      const unitPrice = numberValue(typeof bundleItem === 'object' ? bundleItem.unit_price : null);
      const quantity = parentQuantity;
      const total = unitPrice != null ? quantity * unitPrice : null;
      return costTableRowData(name, quantity, unitPrice, total);
    }).filter(Boolean);
    if (childRows.length) return childRows;
  }

  const display = customerProgramDisplay(item, documentRow, publicActivityName(proposalField(item, 'item_name', 'itemName')));
  const name = display.name;
  const quantity = Number(proposalField(item, 'quantity', 'quantity')) || 1;
  const unitPrice = numberValue(item.unit_price);
  const total = numberValue(item.total_price) ?? (unitPrice != null ? quantity * unitPrice : null);
  const row = costTableRowData(name, quantity, unitPrice, total);
  // Combined proposals use a four-column cost table. Keep its price columns
  // unchanged and show course identity inside the existing activity cell.
  if (row && customerDisplayContext(documentRow).enabled && itemCatalogKind(item) === 'course'
    && display.gefenNumber !== proposalTextField(item, 'gefen_number', 'gefenNumber')) {
    row.programDisplay = display;
    row.programAttributes = customerProgramRowAttributes(item, documentRow, display);
  }
  return row ? [row] : [];
}


function tourCostTableHtml(items = []) {
  const item = (Array.isArray(items) ? items : []).find((entry) => text(entry.item_name) || text(entry.description) || entry.details) || {};
  const d = tourDetailsFromItem(item);
  const fmt = (value, money = false) => {
    if (value == null || value === '') return '';
    return money ? currencyAmountHtml(value) : escapeHtml(formatCurrency(value));
  };
  const total = numberValue(d.total_price)
    ?? calculateTourTotal({ costComponents: d.cost_components })
    ?? numberValue(item.total_price);
  const getTourDisplayLabel = (c) => {
    if (TOUR_COST_COMPONENT_DISPLAY_LABELS.has(c.component_type)) {
      const fixed = TOUR_COST_COMPONENT_DISPLAY_LABELS.get(c.component_type);
      return fixed ?? (text(c.label) || 'כיתה / קבוצה');
    }
    return text(c.label) || 'רכיב עלות';
  };
  const componentRows = (d.cost_components || []).map((component) => {
    const c = normalizeTourCostComponent(component);
    const displayLabel = getTourDisplayLabel(c);
    return `<tr>
      <td class="pa-tour-col--component">${escapeHtml(displayLabel)}</td>
      <td class="pa-tour-col--quantity">${fmt(c.quantity)}</td>
      <td class="pa-tour-col--price">${fmt(c.unit_price, true)}</td>
      <td class="pa-tour-col--total">${fmt(c.total_price, true)}</td>
    </tr>`;
  }).join('');
  return `<div class="pa-tour-payment-block">
    ${sectionBodyHtml('התשלום עבור הסיור יבוצע בהתאם לטבלה שלהלן:', { alwaysBullet: true })}
    <table class="pa-cost-table pa-activities-table pa-tour-cost-table">
      <colgroup>
        <col class="pa-tour-col--component">
        <col class="pa-tour-col--quantity">
        <col class="pa-tour-col--price">
        <col class="pa-tour-col--total">
      </colgroup>
      <thead><tr>
        <th class="pa-tour-col--component">רכיב</th>
        <th class="pa-tour-col--quantity">כמות</th>
        <th class="pa-tour-col--price">מחיר</th>
        <th class="pa-tour-col--total">סה״כ</th>
      </tr></thead>
      <tbody>${componentRows}</tbody>
      <tfoot><tr><td colspan="3">סה״כ</td><td class="pa-tour-col--total">${fmt(total, true)}</td></tr></tfoot>
    </table>
    ${sectionBodyHtml('חשבונית לתשלום תונפק במעמד ביצוע הסיור. תנאי התשלום: שוטף + 15 ממועד הנפקתה.', { alwaysBullet: true })}
  </div>`;
}

// Customer-facing price breakdown, built only from saved proposal_agreement_items.
// Rows without a real price are never shown. Selected bundle children become billed
// rows; the parent row is omitted when children carry the actual prices.
function proposalCostTableHtml(items = [], options = {}) {
  const allBilledItems = (Array.isArray(items) ? items : []).filter((item) =>
    !isTestHoursItem(item) && text(item.proposal_display_mode) !== 'bundle_child');
  const regularItems = allBilledItems.filter((item) => !isDiscountItem(item));
  const rows = regularItems.flatMap((item) => costTableRowsFromItem(item, options.documentRow));
  if (!rows.length) return '';
  const subtotal = rows.reduce((sum, row) => sum + row.total, 0);
  const discount = Math.abs(allBilledItems.filter(isDiscountItem).reduce((sum, item) => {
    const quantity = Number(proposalField(item, 'quantity', 'quantity')) || 1;
    const unitPrice = numberValue(item.unit_price);
    const total = numberValue(item.total_price) ?? (unitPrice != null ? quantity * unitPrice : null);
    return sum + (Number(total) || 0);
  }, 0));
  const grandTotal = Math.max(subtotal - discount, 0);
  const discountFooter = discount > 0
    ? `<tr><td colspan="3">סה״כ לפני הנחה</td><td>${currencyAmountHtml(subtotal)}</td></tr>
       <tr><td colspan="3">הנחה</td><td>${currencyAmountHtml(-discount)}</td></tr>`
    : '';
  const tableClass = `pa-cost-table pa-activities-table${options.isSummer ? ' pa-summer-cost-table' : ''}`;
  const totalHeader = options.isSummer ? 'סה״כ' : 'סה״כ שורה';
  const colgroupHtml = options.isSummer ? '<colgroup><col class="pa-activity-col"><col class="pa-quantity-col"><col class="pa-unit-price-col"><col class="pa-total-col"></colgroup>' : '';
  return `<table class="${tableClass}">
    ${colgroupHtml}
    <thead><tr><th>פעילות</th><th>כמות</th><th>מחיר יחידה</th><th>${totalHeader}</th></tr></thead>
    <tbody>${rows.map((row) => `<tr${row.programAttributes || ''}${row.programDisplay ? ' data-program-gefen-inline="true"' : ''}>
        <td>${row.programDisplay ? `<div class="pa-course-name">${escapeHtml(row.name)}</div><div class="pa-course-gefen">מס׳ גפ״ן: <span data-program-gefen>${escapeHtml(row.programDisplay.gefenNumber)}</span></div>` : escapeHtml(row.name)}</td>
        <td>${escapeHtml(formatCurrency(row.quantity))}</td>
        <td>${currencyAmountHtml(row.unitPrice)}</td>
        <td>${currencyAmountHtml(row.total)}</td>
      </tr>`).join('')}</tbody>
    <tfoot>${discountFooter}<tr><td colspan="3">סה״כ לתשלום</td><td>${currencyAmountHtml(grandTotal)}</td></tr></tfoot>
  </table>`;
}

function nextYearWorkshopTableHtml(items = [], options = {}) {
  const billedItems = (Array.isArray(items) ? items : []).filter((item) =>
    !isTestHoursItem(item) && !isDiscountItem(item) && text(item.proposal_display_mode) !== 'bundle_child');
  const rows = billedItems.flatMap((item) => {
    const duration = text(item.unit_duration) || '45 דקות';
    return costTableRowsFromItem(item).map((costRow) => ({ ...costRow, duration }));
  });
  if (!rows.length) return '';
  const subtotal = rows.reduce((sum, costRow) => sum + costRow.total, 0);
  const totalLabel = options.soleTable ? 'סה״כ לתשלום' : 'סה״כ סדנאות';
  return `<table class="pa-item-details-table pa-activities-table pa-next-year-workshop-table" style="width:85%;margin-inline:auto;table-layout:fixed;">
    <colgroup><col style="width:32%"><col style="width:17%"><col style="width:14%"><col style="width:18%"><col style="width:19%"></colgroup>
    <thead><tr><th>שם הסדנה</th><th>משך הפעילות</th><th>כמות</th><th>מחיר להפעלה</th><th>סה״כ</th></tr></thead>
    <tbody>${rows.map((costRow) => `<tr>
      <td>${escapeHtml(costRow.name)}</td><td>${escapeHtml(costRow.duration)}</td><td>${escapeHtml(formatCurrency(costRow.quantity))}</td>
      <td>${currencyAmountHtml(costRow.unitPrice)}</td><td>${currencyAmountHtml(costRow.total)}</td>
    </tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="4">${totalLabel}</td><td>${currencyAmountHtml(subtotal)}</td></tr></tfoot>
  </table>`;
}

function nextYearGroupedCostTablesHtml(row = {}, items = []) {
  if (!isNextYearUnifiedActivitiesGroup(row.activity_type_group) && !isNextYearProposalGroup(row.activity_type_group)) return '';
  if (text(row.activity_type_group) === COMBINED_INTERNAL_KEY || normalizeProposalGroup(row.activity_type_group) === COMBINED_INTERNAL_KEY) {
    return '';
  }
  const sourceItems = (Array.isArray(items) ? items : []).filter((item) => {
    const group = normalizeProposalGroup(item.proposal_group || item.activity_type_group);
    return !group
      || isNextYearInternalRowGroup(group)
      || isNextYearProposalGroup(group)
      || itemBelongsToGroup(item, row.activity_type_group);
  });
  const courseItems = [];
  const workshopItems = [];
  sourceItems.forEach((item) => {
    const rowGroup = resolveNextYearInternalRowGroup(item, 'next_year_courses');
    (rowGroup === 'next_year_workshops' ? workshopItems : courseItems).push(item);
  });
  let courseTable = courseItems.length ? proposalItemDetailsTableHtml(courseItems, 'next_year_courses', row) : '';
  const workshopTable = nextYearWorkshopTableHtml(workshopItems, { soleTable: !courseItems.length });
  if (courseTable && workshopTable) {
    courseTable = courseTable.replace(/>סה״כ לתשלום</g, '>סה״כ קורסים<');
  }
  const sections = [
    courseTable ? `<div class="pa-next-year-cost-group"><h4 class="pa-section-heading pa-next-year-course-heading">קורסים ותוכניות</h4>${courseTable}</div>` : '',
    workshopTable ? `<div class="pa-next-year-cost-group"><h4 class="pa-section-heading pa-next-year-workshop-heading">סדנאות</h4>${workshopTable}</div>` : ''
  ].filter(Boolean);
  if (!sections.length) return '';
  const regularTotal = [...courseItems, ...workshopItems]
    .filter((item) => !isDiscountItem(item))
    .reduce((sum, item) => sum + costTableRowsFromItem(item).reduce((rowSum, costRow) => rowSum + costRow.total, 0), 0);
  const discount = Math.abs((Array.isArray(items) ? items : []).filter(isDiscountItem)
    .reduce((sum, item) => sum + (Number(proposalField(item, 'total_price', 'totalPrice')) || Number(proposalField(item, 'unit_price', 'unitPrice')) || 0), 0));
  const grandTotal = Math.max(regularTotal - discount, 0);
  const totalTable = courseTable && workshopTable
    ? `<table class="pa-cost-table pa-activities-table pa-next-year-combined-total" style="width:85%;margin:8px auto 0;"><tbody>
        ${discount ? `<tr><td>הנחה</td><td>${currencyAmountHtml(-discount)}</td></tr>` : ''}
        <tr><td><strong>סה״כ כולל להצעה</strong></td><td><strong>${currencyAmountHtml(grandTotal)}</strong></td></tr>
      </tbody></table>`
    : '';
  return `${sections.join('')}${totalTable}`;
}



function proposalDiscountSummaryHtml(items = []) {
  const allItems = Array.isArray(items) ? items : [];
  const discount = Math.abs(allItems.filter(isDiscountItem).reduce((sum, item) => sum + (Number(proposalField(item, 'total_price', 'totalPrice')) || Number(proposalField(item, 'unit_price', 'unitPrice')) || 0), 0));
  if (!discount) return '';
  const subtotal = allItems.filter((item) => !isDiscountItem(item)).reduce((sum, item) => {
    const quantity = Number(proposalField(item, 'quantity', 'quantity')) || 1;
    const unitPrice = numberValue(item.unit_price);
    const total = numberValue(item.total_price) ?? (unitPrice != null ? quantity * unitPrice : 0);
    return sum + (Number(total) || 0);
  }, 0);
  const payable = Math.max(subtotal - discount, 0);
  return `<table class="pa-cost-table pa-activities-table pa-discount-summary-table">
    <tbody>
      <tr><td>סה״כ לפני הנחה</td><td>${currencyAmountHtml(subtotal)}</td></tr>
      <tr><td>הנחה</td><td>${currencyAmountHtml(-discount)}</td></tr>
      <tr><td><strong>סה״כ לתשלום</strong></td><td><strong>${currencyAmountHtml(payable)}</strong></td></tr>
    </tbody>
  </table>`;
}

function itemQuantity(item = {}) {
  return Number(proposalField(item, 'quantity', 'quantity')) || 1;
}

function itemQuantityTotal(item = {}) {
  const quantity = itemQuantity(item);
  const unitPrice = numberValue(item.unit_price);
  const total = numberValue(item.total_price) ?? (unitPrice != null ? quantity * unitPrice : null);
  return total != null && total > 0 ? total : null;
}

function proposalItemDetailsTableHtml(items = [], contextGroup = '', documentRow = {}) {
  if (!isCourseKindText(groupKindText(contextGroup))) return '';
  const isNextYearTable = isNextYearProposalGroup(contextGroup);
  const isGefenTable = normalizeProposalGroup(contextGroup) === 'gefen';
  const tableClass = `pa-item-details-table pa-activities-table${isNextYearTable ? ' pa-next-year-course-table' : ''}${isGefenTable ? ' pa-gefen-course-table' : ''}`;
  const allVisibleItems = (Array.isArray(items) ? items : []).filter((item) =>
    !isTestHoursItem(item) && text(item.proposal_display_mode) !== 'bundle_child');
  const visibleItems = allVisibleItems.filter((item) => !isDiscountItem(item));
  const discountAmount = Math.abs(allVisibleItems.filter(isDiscountItem).reduce((sum, item) => {
    const quantity = Number(proposalField(item, 'quantity', 'quantity')) || 1;
    const unitPrice = numberValue(item.unit_price);
    const total = numberValue(item.total_price) ?? (unitPrice != null ? quantity * unitPrice : null);
    return sum + (Number(total) || 0);
  }, 0));
  let totalMeetings = 0;
  let hasMeetings = false;
  let totalQuantity = 0;
  let hasQuantity = false;
  let totalHours = 0;
  let hasHours = false;
  let totalPrice = 0;
  let hasTotalPrice = false;
  const rows = visibleItems.map((item) => {
    const hasCourseRowData = Boolean(
      text(item.item_name)
      || proposalTextField(item, 'gefen_number', 'gefenNumber')
      || item.meetings_count != null
      || item.hours_count != null
      || item.hourly_price != null
      || item.unit_price != null
      || item.total_price != null
    );
    if (!hasCourseRowData) return '';
    const quantity = itemQuantity(item);
    const quantityTotal = itemQuantityTotal(item);
    if (item.meetings_count != null) {
      hasMeetings = true;
      totalMeetings += Number(item.meetings_count) || 0;
    }
    if (quantity) {
      hasQuantity = true;
      totalQuantity += quantity;
    }
    if (item.hours_count != null) {
      hasHours = true;
      totalHours += Number(item.hours_count) || 0;
    }
    if (quantityTotal != null) {
      hasTotalPrice = true;
      totalPrice += quantityTotal;
    }
    const display = customerProgramDisplay(item, documentRow, courseShortNameForItem(item));
    const courseName = display.name;
    const courseNote = isNextYearTable ? cleanCustomerText(text(item.course_note || item.manual_note || '')) : '';
    const courseCellHtml = courseNote
      ? `<div class="pa-course-name">${escapeHtml(courseName)}</div><div class="pa-course-note">${escapeHtml(courseNote)}</div>`
      : escapeHtml(courseName);
    const cells = [
      { value: courseCellHtml, html: true },
      { value: shouldShowGefenForItem(item, contextGroup) ? display.gefenNumber : '' },
      { value: item.meetings_count != null ? formatCurrency(item.meetings_count) : '' },
      { value: formatCurrency(quantity) },
      { value: item.hours_count != null ? formatCurrency(item.hours_count) : '' },
      { value: item.hourly_price != null ? currencyAmountHtml(isGefenTable ? Math.round(Number(item.hourly_price) || 0) : item.hourly_price) : '', html: true },
      { value: quantityTotal != null ? currencyAmountHtml(quantityTotal) : '', html: true }
    ];
    if (!cells.some((cell) => cell.value)) return '';
    return `<tr${customerProgramRowAttributes(item, documentRow, display)}>${cells.map((cell) => `<td>${cell.html ? (cell.value || '') : escapeHtml(cell.value || '')}</td>`).join('')}</tr>`;
  }).filter(Boolean);
  if (!rows.length) return '';
  const payablePrice = discountAmount > 0 ? Math.max(totalPrice - discountAmount, 0) : null;
  const footerRow = isNextYearTable
    ? (discountAmount > 0
        ? `<tr class="pa-course-total-row"><td colspan="6">סה״כ לפני הנחה</td><td>${hasTotalPrice ? currencyAmountHtml(totalPrice) : ''}</td></tr>
           <tr class="pa-course-total-row"><td colspan="6">הנחה</td><td>${currencyAmountHtml(-discountAmount)}</td></tr>
           <tr class="pa-course-total-row"><td colspan="6">סה״כ לתשלום</td><td>${hasTotalPrice ? currencyAmountHtml(payablePrice) : ''}</td></tr>`
        : `<tr class="pa-course-total-row"><td colspan="6">סה״כ לתשלום</td><td>${hasTotalPrice ? currencyAmountHtml(totalPrice) : ''}</td></tr>`)
    : (() => {
        const totalLabel = discountAmount > 0 ? 'סה״כ לפני הנחה' : 'סה״כ';
        const footerCells = [
          { value: totalLabel },
          { value: '' },
          { value: hasMeetings && !isGefenTable ? formatCurrency(totalMeetings) : '' },
          { value: hasQuantity ? formatCurrency(totalQuantity) : '' },
          { value: hasHours ? formatCurrency(totalHours) : '' },
          { value: '' },
          { value: hasTotalPrice ? currencyAmountHtml(totalPrice) : '', html: true }
        ];
        const summaryRow = `<tr>${footerCells.map((cell) => `<td>${cell.html ? (cell.value || '') : escapeHtml(cell.value || '')}</td>`).join('')}</tr>`;
        if (discountAmount > 0) {
          return summaryRow
            + `<tr><td>הנחה</td><td></td><td></td><td></td><td></td><td></td><td>${currencyAmountHtml(-discountAmount)}</td></tr>`
            + `<tr><td>סה״כ לתשלום</td><td></td><td></td><td></td><td></td><td></td><td>${hasTotalPrice ? currencyAmountHtml(payablePrice) : ''}</td></tr>`;
        }
        return summaryRow;
      })();
  const nextYearTableStyle = isNextYearTable
    ? ' style="width:85%;margin-inline:auto;table-layout:fixed;"'
    : '';
  const nextYearFirstColStyle = isNextYearTable ? ' style="width:20%"' : '';
  const nextYearOtherColStyle = isNextYearTable ? ' style="width:12%"' : '';
  const nextYearHourlyColStyle = isNextYearTable ? ' style="width:16%"' : '';
  const nextYearTotalColStyle = isNextYearTable ? ' style="width:16%"' : '';
  return `<table class="${tableClass}"${nextYearTableStyle}>
    <colgroup>
      <col class="pa-course-col"${nextYearFirstColStyle}>
      <col class="pa-gefen-col"${nextYearOtherColStyle}>
      <col class="pa-meetings-col"${nextYearOtherColStyle}>
      <col class="pa-groups-col"${nextYearOtherColStyle}>
      <col class="pa-hours-col"${nextYearOtherColStyle}>
      <col class="pa-hourly-price-col"${nextYearHourlyColStyle}>
      <col class="pa-total-price-col"${nextYearTotalColStyle}>
    </colgroup>
    <thead><tr><th>קורס / תוכנית</th><th>מס׳ גפ״ן</th><th>מפגשים</th><th>קבוצות</th><th>שעות</th><th>מחיר לשעה</th><th>סה״כ</th></tr></thead>
    <tbody>${rows.join('')}</tbody>
    <tfoot>${footerRow}</tfoot>
  </table>`;
}

function summerActivityProposalBody() {
  return 'ההצעה כוללת פעילויות מותאמות להפעלה בין התאריכים 1.7.26–30.7.26.\nכל פעילות נמשכת 45 דקות ומיועדת לקבוצה של עד 25 משתתפים.\nבסדנאות כל משתתף מכין תוצר אישי ולוקח אותו איתו בסיום הפעילות.';
}

const SUMMER_COST_TABLE_INTRO = 'פירוט הפעילויות והעלויות:';

function stripTableIntroFromPaymentTermsBody(body, templateKey = '') {
  const key = proposalGroupTemplateKey(templateKey) || normalizeProposalGroup(templateKey);
  if (key !== 'summer' && key !== 'next_year') return body;
  const raw = normalizeMultilineText(body);
  if (!raw) return body;
  const filtered = raw.split('\n').filter((line) => {
    const cleaned = line.replace(/^\s*(?:-|•|·|)\s+/, '').trim();
    if (!cleaned) return true;
    if (/^להלן\s+פירוט\s+העלויות:?$/u.test(cleaned)) return false;
    if (/^להלן\s+פירוט\s+הפעילויות\s+והעלויות:?$/u.test(cleaned)) return false;
    if (/^פירוט\s+הפעילויות\s+והעלויות\s+מוצג/u.test(cleaned)) return false;
    return true;
  });
  return filtered.join('\n').trim();
}

function costsIntroBody(row = {}, items = []) {
  const templateKey = proposalGroupTemplateKey(row.activity_type_group);
  const groupText = groupKindText(row.activity_type_group);
  const visibleCount = (Array.isArray(items) ? items : []).filter((item) =>
    !isTestHoursItem(item) && text(item.proposal_display_mode) !== 'bundle_child' && text(item.item_name)
  ).length;
  if (templateKey === 'next_year' || isNextYearProposalGroup(row.activity_type_group)) {
    return '';
  }
  if (templateKey === 'summer' || isSummerProposalGroup(row.activity_type_group)) {
    return '';
  }
  if (isTourProposalGroup(row.activity_type_group)) {
    return '';
  }
  if (isCourseKindText(groupText)) {
    return visibleCount === 1
      ? 'להלן פירוט הקורס והעלות הכלולה בהצעה.'
      : 'להלן פירוט הקורסים והעלויות הכלולות בהצעה.';
  }
  return visibleCount ? 'פירוט הפעילויות והעלויות מוצג בטבלת העלויות שלהלן.' : '';
}

function sectionHtml(title, body, className = '', options = {}) {
  return `<section class="pa-section${className ? ` ${className}` : ''}"><h3 class="pa-section-heading">${escapeHtml(sectionHeadingText(title))}</h3>${sectionBodyHtml(body, options)}</section>`;
}

function recipientLineHtml(...values) {
  // Dedupe identical values (e.g. school_framework defaulted to client_authority)
  // so the recipient block never shows "X, X" or stray commas.
  const parts = [];
  for (const value of values.map(text)) {
    if (value && !parts.includes(value)) parts.push(value);
  }
  const line = parts.join(', ');
  return line ? `<p>${escapeHtml(line)}</p>` : '';
}

function proposalRecipientLines(row = {}) {
  const safeVal = (v) => {
    const s = text(v);
    if (!s || s === 'undefined' || s === 'null') return '';
    if (s.includes('ללא בית ספר') || s.includes('הצעה לרשות')) return '';
    return s;
  };
  const recipientLine = (...values) => {
    const parts = [];
    values.map(safeVal).forEach((value) => {
      if (value && !parts.includes(value)) parts.push(value);
    });
    return parts.join(', ');
  };
  const clientType = ['school', 'authority', 'other'].includes(safeVal(row.client_type))
    ? safeVal(row.client_type)
    : inferProposalClientType(row);
  const schoolName = safeVal(row.school_framework) || safeVal(row.school_name);
  const authorityName = safeVal(row.client_authority) || safeVal(row.authority_name);
  const otherName = safeVal(row.client_name);

  // Authority-only: no real school name → keep existing authority-only display.
  if (clientType === 'authority' && !schoolName) {
    return [authorityName].filter(Boolean);
  }

  // "Other" recipient: prefer school/mframework label, then saved client name.
  if (clientType === 'other') {
    const primary = schoolName || otherName;
    return [primary].filter(Boolean);
  }

  // School proposals and authority proposals that include a school name — show school + authority (deduped).
  return [recipientLine(schoolName, authorityName)].filter(Boolean);
}

function recipientBlockHtml(row = {}) {
  const safeVal = (v) => { const s = text(v); return (!s || s === 'undefined' || s === 'null') ? '' : s; };
  const identifier = proposalClientIdentifier(row);
  const identifierLine = identifier
    ? `<p class="pa-client-identifier"><strong>${escapeHtml(identifier.label)}:</strong> ${escapeHtml(identifier.value)}</p>`
    : '';
  const contactName = safeVal(row.contact_name);
  const contactRole = normalizeContactRoleDisplay(safeVal(row.contact_role));
  const phone = safeVal(row.phone);
  const email = safeVal(row.email);
  const contactParts = [];
  if (contactName) contactParts.push(`<strong>${escapeHtml(contactName)}</strong>`);
  if (contactRole && contactRole !== contactName) contactParts.push(escapeHtml(contactRole));
  const contactLine = contactParts.length ? `<p>${contactParts.join(', ')}</p>` : '';
  const contactDetailParts = [];
  if (phone) contactDetailParts.push(`${isMobilePhoneNumber(phone) ? 'נייד' : 'טלפון'}: ${escapeHtml(phone)}`);
  if (email) contactDetailParts.push(`דוא״ל: ${escapeHtml(email)}`);
  const contactDetailsLine = contactDetailParts.length ? `<p class="pa-contact-details pa-print-hidden-contact-details">${contactDetailParts.join(' | ')}</p>` : '';
  if (normalizeProposalGroup(row.activity_type_group) === 'gefen') {
    const clientType = inferProposalClientType(row);
    const schoolName = safeVal(row.school_framework || row.school_name);
    const authorityName = safeVal(row.client_authority || row.authority_name);
    const schoolMetaParts = [];
    if (clientType === 'authority') {
      if (authorityName) schoolMetaParts.push(`<strong>רשות:</strong> ${escapeHtml(authorityName)}`);
      if (identifier) schoolMetaParts.push(`<strong>${escapeHtml(identifier.label)}:</strong> ${escapeHtml(identifier.value)}`);
    } else {
      if (schoolName) schoolMetaParts.push(`<strong>בית ספר:</strong> ${escapeHtml(schoolName)}`);
      if (identifier) schoolMetaParts.push(`<strong>${escapeHtml(identifier.label)}:</strong> ${escapeHtml(identifier.value)}`);
      if (authorityName) schoolMetaParts.push(`<strong>רשות:</strong> ${escapeHtml(authorityName)}`);
    }
    const schoolMetaLine = schoolMetaParts.length
      ? `<p class="pa-gefen-school-meta">${schoolMetaParts.join(' | ')}</p>`
      : '';
    const gefenContactDetails = [
      phone ? `<span>${isMobilePhoneNumber(phone) ? 'נייד' : 'טלפון'}: <bdi dir="ltr">${escapeHtml(phone)}</bdi></span>` : '',
      email ? `<span>דוא״ל: <bdi dir="ltr">${escapeHtml(email)}</bdi></span>` : ''
    ].filter(Boolean).join('<span class="pa-gefen-contact-separator" aria-hidden="true"> | </span>');
    return `<div class="pa-doc-address pa-to-block pa-gefen-recipient" style="margin:0 0 4mm 0;">
      <p class="pa-label-to" style="margin:0;"><strong>לכבוד:</strong></p>
      <div class="pa-recipient-lines" style="margin-top:0.2em;">
        ${contactLine}${schoolMetaLine}${gefenContactDetails ? `<p class="pa-contact-details pa-gefen-contact-details">${gefenContactDetails}</p>` : ''}
      </div>
    </div>`;
  }
  const orgLines = proposalRecipientLines(row).map((line) => recipientLineHtml(line));
  const lines = [contactLine, contactDetailsLine, identifierLine, ...orgLines].filter(Boolean);
  const recipientLinesHtml = lines.join('\n    ');
  return `<div class="pa-doc-address pa-to-block" style="margin:0 0 6mm 0;">
  <p class="pa-label-to" style="margin:0;"><strong>לכבוד:</strong></p>
  ${recipientLinesHtml ? `<div class="pa-recipient-lines" style="margin-top:0.2em;">${recipientLinesHtml}</div>` : ''}
</div>`;
}

function proposalRecipientFileLabel(row = {}) {
  const safeVal = (v) => { const s = text(v); return (s === 'undefined' || s === 'null') ? '' : s; };
  return safeVal(row.school_framework)
    || safeVal(row.school_name)
    || safeVal(row.client_authority)
    || safeVal(row.authority_name);
}

function sanitizeProposalPdfFileLabel(value = '') {
  return String(value || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function proposalPdfDocumentTitle(row = {}) {
  const label = sanitizeProposalPdfFileLabel(proposalRecipientFileLabel(row));
  return label ? `הצעת מחיר - ${label}` : 'הצעת מחיר';
}

function proposalPdfFileName(row = {}, items = []) {
  const client = sanitizeProposalPdfFileLabel(proposalRecipientFileLabel(row)).replace(/\s+/g, '_') || 'לקוח';
  const typeLabels = { next_year: 'תשפז', summer: 'קיץ', tour: 'סיור', gefen: 'גפן' };
  const typeKey = resolveClientFacingTypeKey(row, items) || text(row.activity_type_group);
  const type = typeLabels[typeKey] || sanitizeProposalPdfFileLabel(typeKey).replace(/\s+/g, '_');
  const dateValue = text(row.proposal_date).slice(0, 10) || new Date().toISOString().slice(0, 10);
  const [year, month, day] = dateValue.split('-');
  const quoteNumber = sanitizeProposalPdfFileLabel(row.quote_number);
  return `הצעת_מחיר${quoteNumber ? `_${quoteNumber}` : ''}_${client}${type ? `_${type}` : ''}_${day}-${month}-${year}.pdf`;
}

async function proposalPdfAssetUrlToDataUrl(value, label) {
  const rawUrl = text(value);
  if (!rawUrl || /^(?:data:|blob:|#)/i.test(rawUrl)) return rawUrl;
  let absoluteUrl;
  try {
    absoluteUrl = new URL(rawUrl, window.location.href);
  } catch {
    throw new Error(`proposal_pdf_external_asset_unresolved:${label}`);
  }
  if (!/^https?:$/i.test(absoluteUrl.protocol)) return rawUrl;
  let response;
  try {
    response = await fetch(absoluteUrl.href, {
      mode: 'cors',
      credentials: absoluteUrl.origin === window.location.origin ? 'same-origin' : 'omit'
    });
  } catch {
    throw new Error(`proposal_pdf_external_asset_unresolved:${label}`);
  }
  if (!response.ok) throw new Error(`proposal_pdf_asset_fetch_failed:${label}:${response.status}`);
  const blob = await response.blob();
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`proposal_pdf_asset_read_failed:${label}`));
    reader.readAsDataURL(blob);
  });
  if (!dataUrl.startsWith('data:')) throw new Error(`proposal_pdf_external_asset_unresolved:${label}`);
  return dataUrl;
}

async function inlineProposalPdfCssUrls(value, label) {
  const cssValue = String(value || '');
  const matches = [...cssValue.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)];
  let result = cssValue;
  for (let index = 0; index < matches.length; index += 1) {
    const original = matches[index][2].trim();
    if (!original || /^(?:data:|blob:|#)/i.test(original)) continue;
    const replacement = await proposalPdfAssetUrlToDataUrl(original, `${label}-${index + 1}`);
    result = result.split(matches[index][0]).join(`url("${replacement}")`);
  }
  return result;
}

function markProposalPdfErrorLogged(error) {
  if (!error || (typeof error !== 'object' && typeof error !== 'function')) return false;
  if (error.__proposalPdfLogged) return true;
  try { Object.defineProperty(error, '__proposalPdfLogged', { value: true, configurable: true }); } catch { /* ignore */ }
  return false;
}

/**
 * The next-year course/workshop split normally runs from a document-wide observer.
 * The PDF render host must not depend on that timing, so the runtime module
 * registers its normalizer here and the PDF path applies it once, synchronously.
 */
let proposalPdfDocumentNormalizer = null;

export function setProposalPdfDocumentNormalizer(normalizer) {
  proposalPdfDocumentNormalizer = typeof normalizer === 'function' ? normalizer : null;
}

export const PROPOSAL_PDF_RENDER_HOST_ATTRIBUTE = 'data-pdf-render-host';

const PROPOSAL_DOCUMENT_REQUIRED_PARTS = Object.freeze([
  { key: 'header', label: 'כותרת ולוגו', selector: '.proposal-document-header, .pa-page-header' },
  { key: 'recipient', label: 'פרטי הנמען', selector: '.pa-to-block, .pa-doc-address' },
  { key: 'title', label: 'כותרת ההצעה', selector: '.pa-doc-title, .pa-doc-subject' },
  { key: 'template_content', label: 'תוכן תבנית', selector: '.pa-section, .pa-org-intro' },
  {
    key: 'activity_table',
    label: 'טבלת פעילות',
    selector: '.pa-item-details-table, .pa-activities-table, .pa-cost-table, .pa-tour-cost-table, .pa-next-year-course-table, .pa-next-year-workshop-table'
  }
]);

const NEXT_YEAR_DUAL_REQUIRED_PARTS = Object.freeze([
  { key: 'next_year_courses_table', label: 'טבלת קורסים', selector: '.pa-next-year-course-table' },
  { key: 'next_year_workshops_table', label: 'טבלת סדנאות', selector: '.pa-next-year-workshop-table' },
  { key: 'next_year_combined_total', label: 'סה״כ משותף', selector: '.pa-next-year-combined-total' }
]);

function elementHasVisibleBox(element) {
  if (!element) return false;
  if (typeof element.getBoundingClientRect !== 'function') return true;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const view = element.ownerDocument?.defaultView;
  if (!view || typeof view.getComputedStyle !== 'function') return true;
  const computed = view.getComputedStyle(element);
  if (computed.display === 'none' || computed.visibility === 'hidden') return false;
  return Number(computed.opacity || '1') > 0;
}

function proposalDocumentRoots(root) {
  if (!root) return [];
  const roots = [];
  if (root.matches?.('.proposal-document')) roots.push(root);
  root.querySelectorAll?.('.proposal-document').forEach((element) => {
    if (!roots.includes(element)) roots.push(element);
  });
  return roots;
}

function hasNonEmptyText(elements = []) {
  return [...elements].some((element) => text(element.textContent));
}

/**
 * Structural gate for a produced proposal document. A partial document — a bare
 * activities table or an inner fragment — must never reach the PDF file or the
 * upload, so this runs before both.
 */
export function validateProposalDocumentTree(root, { requireVisibleBox = false } = {}) {
  const missing = [];
  const allRoots = proposalDocumentRoots(root);
  // A combined document intentionally appends the GEFEN approval page; the proposal
  // itself must still be exactly one root. A standalone approval document is its own
  // single root.
  const proposalRoots = allRoots.filter((element) => !element.classList?.contains('pa-gefen-approval-document'));
  const roots = proposalRoots.length ? proposalRoots : allRoots;
  if (roots.length !== 1) {
    missing.push(roots.length === 0 ? 'שורש מסמך ההצעה' : 'שורש מסמך יחיד');
    return { ok: false, missing, documentRoot: roots[0] || null };
  }

  const documentRoot = roots[0];
  const checkParts = (parts) => {
    parts.forEach(({ label, selector }) => {
      const found = documentRoot.querySelectorAll(selector);
      if (!found.length || !hasNonEmptyText(found)) {
        missing.push(label);
        return;
      }
      if (requireVisibleBox && ![...found].some((element) => elementHasVisibleBox(element))) {
        missing.push(`${label} (מוסתר)`);
      }
    });
  };
  const headerElements = documentRoot.querySelectorAll('.proposal-document-header, .pa-page-header');
  const validHeader = [...headerElements].some((element) => text(element.textContent)
    || [...element.querySelectorAll('img')].some((image) => text(image.getAttribute('src')) && image.getAttribute('aria-hidden') !== 'true'));
  if (!headerElements.length || !validHeader) missing.push('כותרת ולוגו');
  else if (requireVisibleBox && ![...headerElements].some(elementHasVisibleBox)) missing.push('כותרת ולוגו (מוסתר)');
  checkParts(PROPOSAL_DOCUMENT_REQUIRED_PARTS.filter(({ key }) => key !== 'header'));

  const hasCourseTable = documentRoot.querySelector('.pa-next-year-course-table tbody tr');
  const hasWorkshopTable = documentRoot.querySelector('.pa-next-year-workshop-table tbody tr');
  if (hasCourseTable && hasWorkshopTable) {
    checkParts(NEXT_YEAR_DUAL_REQUIRED_PARTS);
    const courseFooter = text(documentRoot.querySelector('.pa-next-year-course-table tfoot')?.textContent);
    const workshopFooter = text(documentRoot.querySelector('.pa-next-year-workshop-table tfoot')?.textContent);
    if (!courseFooter.includes('סה״כ קורסים')) missing.push('סיכום קורסים');
    if (!workshopFooter.includes('סה״כ סדנאות')) missing.push('סיכום סדנאות');
  }

  return { ok: missing.length === 0, missing, documentRoot };
}

export function proposalDocumentIncompleteError(missing = []) {
  const error = new Error(`proposal_pdf_document_incomplete:${missing.join('|')}`);
  error.userMessage = `לא ניתן להפיק PDF — חסרים במסמך: ${missing.join(', ')}.`;
  error.missingParts = [...missing];
  return error;
}

const PROPOSAL_DOCUMENT_HTML_MARKERS = Object.freeze([
  { label: 'שורש מסמך ההצעה', pattern: /class\s*=\s*(['"])[^'"]*\bproposal-document\b[^'"]*\1/i },
  { label: 'פרטי הנמען', pattern: /class\s*=\s*(['"])[^'"]*\b(?:pa-to-block|pa-doc-address)\b[^'"]*\1/i },
  { label: 'כותרת ההצעה', pattern: /class\s*=\s*(['"])[^'"]*\b(?:pa-doc-title|pa-doc-subject)\b[^'"]*\1/i },
  { label: 'תוכן תבנית', pattern: /class\s*=\s*(['"])[^'"]*\b(?:pa-section|pa-org-intro)\b[^'"]*\1[^>]*>[\s\S]*?[^<\s][\s\S]*?<\//i },
  {
    label: 'טבלת פעילות',
    pattern: /class\s*=\s*(['"])[^'"]*\b(?:pa-item-details-table|pa-activities-table|pa-cost-table|pa-tour-cost-table|pa-next-year-course-table|pa-next-year-workshop-table)\b[^'"]*\1[\s\S]*?<tr\b[^>]*>[\s\S]*?<\/tr>/i
  }
]);

function htmlRegionText(source, classNames = []) {
  const classPattern = classNames.join('|');
  const region = String(source || '').match(new RegExp(`<([a-z][\\w:-]*)[^>]*class\\s*=\\s*(['"])[^'"]*\\b(?:${classPattern})\\b[^'"]*\\2[^>]*>([\\s\\S]*?)<\\/\\1\\s*>`, 'i'));
  return region ? text(region[3].replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ')) : '';
}

/**
 * Validates an HTML snapshot without rendering it, used before the file is created and
 * again before the upload. Falls back to marker matching where no DOM is available, so
 * the gate never silently passes a partial document.
 */
export function validateProposalDocumentHtml(html) {
  const source = String(html || '');
  if (!source.trim()) return { ok: false, missing: ['שורש מסמך ההצעה'] };
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const template = document.createElement('template');
    template.innerHTML = source;
    return validateProposalDocumentTree(template.content);
  }
  const missing = PROPOSAL_DOCUMENT_HTML_MARKERS
    .filter(({ pattern }) => !pattern.test(source))
    .map(({ label }) => label);
  if (!htmlRegionText(source, ['pa-to-block', 'pa-doc-address']) && !missing.includes('פרטי הנמען')) missing.push('פרטי הנמען');
  if (!htmlRegionText(source, ['pa-doc-title', 'pa-doc-subject']) && !missing.includes('כותרת ההצעה')) missing.push('כותרת ההצעה');
  const header = source.match(/<[^>]+class\s*=\s*(['"])[^'"]*\b(?:proposal-document-header|pa-page-header)\b[^'"]*\1[^>]*>([\s\S]*?)<\/[^>]+>/i);
  if (!header || (!/<img\b[^>]*\bsrc\s*=\s*(['"])[^'"]+\1/i.test(header[2]) && !text(header[2].replace(/<[^>]*>/g, ' ')))) {
    missing.splice(Math.min(1, missing.length), 0, 'כותרת ולוגו');
  }
  return { ok: missing.length === 0, missing };
}

async function proposalHtmlToPdfBlob(html, { proposalId = '', onStage = null } = {}) {
  const width = 794;
  const pageHeight = 1123;
  let pdfStage = 'start';
  const setStage = (stage) => { pdfStage = stage; onStage?.(stage); };
  const host = document.createElement('div');
  let activeObjectUrl = '';
  try {
    setStage('mount-render-host');
    host.style.cssText = `position:fixed;right:-10000px;top:0;width:${width}px;background:#fff;z-index:-1`;
    host.setAttribute(PROPOSAL_PDF_RENDER_HOST_ATTRIBUTE, 'true');
    host.innerHTML = html;
    document.body.appendChild(host);
    setStage('normalize-document');
    // Apply the course/workshop split here instead of waiting for the document
    // observer, so the render tree is final before it is measured and serialized.
    try {
      proposalPdfDocumentNormalizer?.(host);
    } catch (error) {
      throw new Error(`proposal_pdf_document_normalize_failed:${error?.message || 'unknown'}`);
    }
    setStage('wait-fonts');
    await document.fonts?.ready;
    setStage('validate-document');
    const mountedCheck = validateProposalDocumentTree(host, { requireVisibleBox: true });
    if (!mountedCheck.ok) throw proposalDocumentIncompleteError(mountedCheck.missing);
    const hostTop = host.getBoundingClientRect().top;
    host.querySelectorAll('[data-pdf-page-break]').forEach((element) => {
      const top = Math.max(0, Math.round(element.getBoundingClientRect().top - hostTop));
      const remainder = top % pageHeight;
      const spacer = remainder ? pageHeight - remainder : 0;
      if (spacer > 1) element.style.marginTop = `${spacer}px`;
    });
    setStage('prepare-assets');
    const clean = host.cloneNode(true);
    const sourceElements = [host, ...host.querySelectorAll('*')];
    const clonedElements = [clean, ...clean.querySelectorAll('*')];
    const sourceByClone = new Map(clonedElements.map((element, index) => [element, sourceElements[index]]));
    clean.querySelectorAll('button,iframe,object,script,[data-pdf-exclude],.ds-pa-pdf-spinner').forEach((node) => node.remove());
    clean.style.cssText = `position:static;inset:auto;transform:none;width:${width}px;direction:rtl;background:#fff`;
    const cleanElements = [clean, ...clean.querySelectorAll('*')];
    await Promise.all(cleanElements.map(async (element, index) => {
      const sourceElement = sourceByClone.get(element);
      if (!sourceElement) return;
      const computed = getComputedStyle(sourceElement);
      for (const property of ['background-image', 'background', 'list-style-image', 'content']) {
        const cssValue = computed.getPropertyValue(property);
        if (cssValue && cssValue !== 'none' && /url\(/i.test(cssValue)) {
          element.style.setProperty(property, await inlineProposalPdfCssUrls(cssValue, `computed-${property}-${index + 1}`));
        }
      }
      const inlineStyle = element.getAttribute('style');
      if (inlineStyle && /url\(/i.test(inlineStyle)) {
        element.setAttribute('style', await inlineProposalPdfCssUrls(inlineStyle, `inline-style-${index + 1}`));
      }
    }));
    const assetElements = Array.from(clean.querySelectorAll('img[src],source[src],svg image[href],svg image[xlink\\:href],image[href],image[xlink\\:href]'));
    await Promise.all(assetElements.map(async (assetElement, index) => {
      const attribute = assetElement.hasAttribute('src') ? 'src'
        : (assetElement.hasAttribute('href') ? 'href' : 'xlink:href');
      const label = `${assetElement.localName || 'asset'}-${index + 1}`;
      const dataUrl = await proposalPdfAssetUrlToDataUrl(assetElement.getAttribute(attribute), label);
      assetElement.setAttribute(attribute, dataUrl);
      if (assetElement.hasAttribute('srcset')) assetElement.removeAttribute('srcset');
      if (attribute === 'xlink:href') assetElement.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', dataUrl);
    }));
    const images = Array.from(clean.querySelectorAll('img'));
    await Promise.all(images.map(async (img, index) => {
      const label = `image-${index + 1}`;
      try {
        if (typeof img.decode === 'function') await img.decode();
        else if (!img.complete) await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; });
      } catch (error) {
        throw new Error(`proposal_pdf_asset_failed:${label}:${error?.message || 'load'}`);
      }
      if (!img.complete || !img.naturalWidth) throw new Error(`proposal_pdf_asset_failed:${label}:empty`);
    }));
    // Measure the sanitized, serialization-safe tree rather than the off-screen host.
    host.replaceChildren(clean);
    setStage('validate-print-tree');
    const printCheck = validateProposalDocumentTree(clean, { requireVisibleBox: true });
    if (!printCheck.ok) throw proposalDocumentIncompleteError(printCheck.missing);
    const height = Math.max(1123, Math.ceil(host.scrollHeight));
    const rawCss = Array.from(document.styleSheets).flatMap((sheet) => {
      try { return Array.from(sheet.cssRules || []).map((rule) => rule.cssText); } catch { return []; }
    }).join('\n');
    const css = await inlineProposalPdfCssUrls(rawCss, 'stylesheet');
    const pages = [];
    for (let top = 0; top < height; top += pageHeight) {
      setStage('serialize-html');
      const pageRoot = document.createElement('div');
      pageRoot.style.cssText = `position:static;inset:auto;transform:none;width:${width}px;height:${pageHeight}px;overflow:hidden;direction:rtl;background:#fff`;
      const pageContent = clean.cloneNode(true);
      pageContent.style.cssText += `;position:relative;inset:auto;transform:translateY(-${top}px);width:${width}px;direction:rtl;background:#fff`;
      pageRoot.appendChild(pageContent);
      const serialized = new XMLSerializer().serializeToString(pageRoot);
      setStage('build-svg');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${pageHeight}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml"><style>${css}</style>${serialized}</div></foreignObject></svg>`;
      const svgWithoutNamespaces = svg.replace(/xmlns(?::\w+)?="https?:\/\/[^"\s]+"/gi, '');
      if (/(?:https?:\/\/|url\(\s*["']?https?:|(?:href|src)\s*=\s*["']https?:)/i.test(svgWithoutNamespaces)) {
        throw new Error('proposal_pdf_external_asset_remaining');
      }
      const image = new Image();
      image.crossOrigin = 'anonymous';
      activeObjectUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
      setStage('load-svg-image');
      image.src = activeObjectUrl;
      if (typeof image.decode === 'function') await image.decode();
      else await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('proposal_pdf_svg_image_load_failed')); });
      setStage('create-canvas');
      const canvas = document.createElement('canvas');
      canvas.width = width * 2; canvas.height = pageHeight * 2;
      setStage('get-canvas-context');
      const context = canvas.getContext('2d');
      if (!context) throw new Error('proposal_pdf_canvas_context_unavailable');
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
      setStage('draw-image');
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      setStage('canvas-to-jpeg');
      const jpeg = await new Promise((resolve, reject) => {
        try { canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('proposal_pdf_jpeg_blob_empty')), 'image/jpeg', 0.94); }
        catch (error) {
          if (error?.name === 'SecurityError' && !markProposalPdfErrorLogged(error)) {
            console.error('[proposal-pdf-failed]', { stage: 'canvas-to-jpeg', proposalId, name: error?.name, message: error?.message, cause: 'tainted-canvas' });
          }
          reject(error);
        }
      });
      if (!jpeg.size) throw new Error('proposal_pdf_jpeg_empty');
      setStage('jpeg-array-buffer');
      const jpegBytes = new Uint8Array(await jpeg.arrayBuffer());
      if (!jpegBytes.length) throw new Error('proposal_pdf_jpeg_bytes_empty');
      pages.push(jpegBytes);
      URL.revokeObjectURL(activeObjectUrl); activeObjectUrl = '';
    }
    if (!pages.length) throw new Error('proposal_pdf_pages_empty');
    setStage('assemble-pdf');
    const encoder = new TextEncoder(); const chunks = []; const offsets = [0]; let length = 0;
    const push = (value) => { const bytes = typeof value === 'string' ? encoder.encode(value) : value; chunks.push(bytes); length += bytes.length; };
    push('%PDF-1.4\n');
    const objectCount = 2 + pages.length * 3;
    const object = (id, body) => { offsets[id] = length; push(`${id} 0 obj\n${body}\nendobj\n`); };
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
    pages.forEach((jpeg, i) => {
      const pageId = 3 + i * 3, imageId = pageId + 1, contentId = pageId + 2;
      object(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im${i} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
      offsets[imageId] = length; push(`${imageId} 0 obj\n<< /Type /XObject /Subtype /Image /Width 1588 /Height 2246 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`); push(jpeg); push('\nendstream\nendobj\n');
      const command = `q 595.28 0 0 841.89 0 0 cm /Im${i} Do Q`;
      object(contentId, `<< /Length ${command.length} >>\nstream\n${command}\nendstream`);
    });
    const xref = length; push(`xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`);
    for (let i = 1; i <= objectCount; i += 1) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    push(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
    const pdf = new Blob(chunks, { type: 'application/pdf' });
    setStage('validate-pdf');
    if (!pdf.size) throw new Error('pdf_blob_empty');
    const signature = new TextDecoder().decode(await pdf.slice(0, 5).arrayBuffer());
    if (signature !== '%PDF-') throw new Error('pdf_signature_invalid');
    return pdf;
  } catch (error) {
    if (!markProposalPdfErrorLogged(error)) console.error('[proposal-pdf-failed]', { stage: pdfStage, proposalId, name: error?.name, message: error?.message });
    throw error;
  } finally {
    if (activeObjectUrl) URL.revokeObjectURL(activeObjectUrl);
    host.remove();
  }
}

function parseSectionBodyStructure(value, options = {}) {
  const { alwaysBullet = false } = options;
  const raw = normalizeMultilineText(value).replace(/[ \t]*שורה\s+חדשה\s*:?\s*/gi, '\n');
  if (!raw) return [];

  const stripBulletMarker = (line) => String(line || '')
    .replace(/^\s*(?:|-|·|•|▫|▪|◦|‣|–)\s+/, '')
    .replace(/^\s*\d+[.)]\s+/, '')
    .trim();

  const normalizedLines = raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !/^שורה\s+חדשה\s*:?$/i.test(line));

  if (alwaysBullet) {
    const items = normalizedLines.map(stripBulletMarker).filter(Boolean);
    return items.length ? [{ type: 'ul', items }] : [];
  }

  const groups = [];
  let paragraphLines = [];
  let bulletItems = [];

  const flushParagraph = () => {
    if (!paragraphLines.length) return;
    groups.push({ type: 'p', items: [paragraphLines] });
    paragraphLines = [];
  };
  const flushBullets = () => {
    if (!bulletItems.length) return;
    groups.push({ type: 'ul', items: bulletItems });
    bulletItems = [];
  };

  for (const line of normalizedLines) {
    if (!line) {
      flushParagraph();
      flushBullets();
      continue;
    }

    const bulletMatch = line.match(/^\s*(?:-|)\s+(.+)$/);
    if (bulletMatch) {
      flushParagraph();
      const item = bulletMatch[1].trim();
      if (item) bulletItems.push(item);
      continue;
    }

    flushBullets();
    paragraphLines.push(line);
  }

  flushParagraph();
  flushBullets();
  return groups;
}


function selectedCourseNamesList(items = [], row = {}, contextGroup = '') {
  const proposalGroup = normalizeProposalGroup(contextGroup || row.activity_type_group);
  if (!isNextYearProposalGroup(proposalGroup) && !isNextYearProposalGroup(row.activity_type_group)) return [];
  const sourceItems = (Array.isArray(items) ? items : []).filter((item) => {
    if (isTestHoursItem(item) || text(item.proposal_display_mode) === 'bundle_child') return false;
    if (!publicActivityName(proposalField(item, 'item_name', 'itemName'))) return false;
    if (isCombinedProposalGroup(row.activity_type_group) && contextGroup) {
      if (!itemBelongsToGroup(item, contextGroup)) return false;
      const itemGroup = normalizeProposalGroup(item.proposal_group || item.activity_type_group);
      const itemKind = itemKindText(item);
      if (isSummerKindText(itemKind) || isWorkshopKindText(itemKind)) return false;
      return isCourseKindText(groupKindText(itemGroup)) || isCourseKindText(itemKind) || itemCatalogKind(item) === 'course';
    }
    return true;
  });
  const seen = new Set();
  const names = [];
  for (const item of sourceItems) {
    const name = customerProgramDisplay(item, row, publicActivityName(proposalField(item, 'item_name', 'itemName'))).name;
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

const NEXT_YEAR_COURSES_INTRO_RE = /להלן הקורסים המוצעים לשנת הלימודים תשפ[״"']?ז\s*[.:]/u;

function nextYearActivityIntroWithCourseNames(body, row = {}, items = [], contextGroup = '') {
  const group = normalizeProposalGroup(contextGroup || row.activity_type_group);
  if (!isNextYearProposalGroup(group)) return body;
  const courseNames = selectedCourseNamesList(items, row, contextGroup || group);
  const raw = normalizeMultilineText(body);
  if (!raw || !NEXT_YEAR_COURSES_INTRO_RE.test(raw)) return body;
  const replacement = courseNames.length
    ? `להלן הקורסים המוצעים לשנת הלימודים תשפ״ז:\n${courseNames.join('\n')}`
    : 'להלן הקורסים המוצעים לשנת הלימודים תשפ״ז:';
  return raw.replace(NEXT_YEAR_COURSES_INTRO_RE, replacement);
}

function selectedCourseShortNamesText(row = {}, items = []) {
  const proposalGroup = normalizeProposalGroup(row.activity_type_group);
  const sourceItems = (Array.isArray(items) ? items : []).filter((item) => {
    if (isTestHoursItem(item) || text(item.proposal_display_mode) === 'bundle_child') return false;
    if (!text(item.item_name)) return false;
    const rowKind = `${groupKindText(proposalGroup)} ${normalizedKindText(row.activity_type_group)} ${proposalGroupTemplateKey(proposalGroup)}`;
    const combined = isCombinedProposalGroup(proposalGroup) || /משולב(?:ת)?|combined/.test(rowKind);
    if (!combined) return true;
    const itemGroup = normalizeProposalGroup(item.proposal_group || item.activity_type_group);
    const itemKind = itemKindText(item);
    if (isSummerKindText(itemKind) || isWorkshopKindText(itemKind)) return false;
    return isCourseKindText(groupKindText(itemGroup)) || isCourseKindText(itemKind) || itemCatalogKind(item) === 'course';
  });
  return sourceItems
    .map((item) => customerProgramDisplay(item, row, text(item.course_short_name || item.short_name || item.item_short_name || item.item_name)).name)
    .filter(Boolean)
    .join('\n');
}

function applyProposalTemplatePlaceholders(body, row = {}, items = []) {
  const raw = normalizeMultilineText(body);
  if (!raw) return '';
  return raw.replace(/{{\s*selected_course_short_names\s*}}/g, selectedCourseShortNamesText(row, items));
}

function renderProposalSectionBody(body, options = {}) {
  const { className = '' } = options;
  const groups = parseSectionBodyStructure(body, options);
  if (!groups.length) return '';
  const rendered = groups.map((group) => {
    if (group.type === 'ul') {
      return `<ul class="pa-proposal-list">${group.items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
    }
    return group.items.map((lines) => `<p>${lines.map((line) => escapeHtml(line)).join('<br>')}</p>`).join('');
  }).join('');
  return `<div class="pa-section-body pa-section-text${className ? ` ${className}` : ''}">${rendered}</div>`;
}

function renderSectionBodyHtml(value, options = {}) {
  return renderProposalSectionBody(value, options);
}

function sectionLinesHtml(value, options = {}) {
  return renderProposalSectionBody(value, options);
}

// Proposal document text must come from Supabase.
// This frontend file is not the source of truth for proposal wording, clauses, appendices, or template sections.
// Expected Supabase-fed shape: proposalTemplateSections[] with template_key, section_key, section_title, section_body, sort_order.
function templateDefaultSections(_templateKey) {
  return [];
}

function resolveDocumentSections(row, templateSections = []) {
  const custom = (Array.isArray(row?.custom_document_sections) ? row.custom_document_sections : [])
    .filter((section) => proposalTextField(section, 'section_key', 'sectionKey') !== 'table_note');
  const fromSupabase = Array.isArray(templateSections) ? templateSections : [];
  let source = custom.length ? custom : fromSupabase;
  if (custom.length) {
    const customKeys = new Set(custom.map((section) => proposalTextField(section, 'section_key', 'sectionKey')));
    if (!customKeys.has('signature')) {
      const templateSignature = fromSupabase.find((section) =>
        proposalTextField(section, 'section_key', 'sectionKey') === 'signature' && text(section.section_body));
      if (templateSignature) source = [...source, templateSignature];
    }
  }
  return source
    .map(normalizeDocumentSection)
    .filter((section) => proposalTextField(section, 'section_key', 'sectionKey') || proposalTextField(section, 'section_title', 'sectionTitle') || text(section.section_body));
}

function proposalTableNote(row = {}) {
  if (!isNextYearProposalGroup(row.activity_type_group)) return '';
  const section = (Array.isArray(row.custom_document_sections) ? row.custom_document_sections : [])
    .find((candidate) => proposalTextField(candidate, 'section_key', 'sectionKey') === 'table_note');
  return text(proposalField(section, 'section_body', 'sectionBody')).replace(/^\s*\*+\s*/, '');
}

function proposalTableNoteSection(value) {
  const note = text(value).replace(/^\s*\*+\s*/, '');
  return note ? { section_key: 'table_note', section_title: '', section_body: note, sort_order: 999 } : null;
}

export function proposalDocumentSections(row = {}) {
  return (Array.isArray(row.custom_document_sections) ? row.custom_document_sections : [])
    .filter((section) => proposalTextField(section, 'section_key', 'sectionKey') !== 'table_note');
}

export function documentSectionsWithPreservedTableNote(row = {}, documentSections = []) {
  const tableNote = (Array.isArray(row.custom_document_sections) ? row.custom_document_sections : [])
    .find((section) => proposalTextField(section, 'section_key', 'sectionKey') === 'table_note');
  const sections = (Array.isArray(documentSections) ? documentSections : [])
    .filter((section) => proposalTextField(section, 'section_key', 'sectionKey') !== 'table_note');
  return tableNote ? [...sections, tableNote] : sections;
}

function documentSectionsEditorHtml(sections = [], isCustom = false) {
  if (!Array.isArray(sections) || !sections.length) {
    return `<div class="ds-pa-doc-editor" data-pa-doc-editor>
      <p class="ds-pa-doc-indicator ds-pa-doc-indicator--missing">לא נמצאה תבנית פעילה לסוג הצעה זה</p>
    </div>`;
  }
  const indicator = isCustom
    ? `<p class="ds-pa-doc-indicator ds-pa-doc-indicator--custom">עריכה מותאמת אישית למסמך</p>`
    : `<p class="ds-pa-doc-indicator ds-pa-doc-indicator--template">עריכת סעיפי מסמך מתוך Supabase</p>`;
  const rows = sections.map((section, idx) => `
    <label class="ds-pa-form-field ds-pa-form-field--wide">
      <span>${escapeHtml(proposalTextField(section, 'section_title', 'sectionTitle') || proposalTextField(section, 'section_key', 'sectionKey') || `סעיף ${idx + 1}`)}</span>
      <textarea class="ds-input ds-input--sm" rows="4" data-pa-doc-body="${escapeHtml(proposalTextField(section, 'section_key', 'sectionKey'))}">${escapeHtml(String(proposalField(section, 'section_body', 'sectionBody') || ''))}</textarea>
    </label>`).join('');
  return `<div class="ds-pa-doc-editor" data-pa-doc-editor>${indicator}${rows}</div>`;
}

function buildProposalDocumentHtml({
  dateDisplay,
  documentTitle,
  row,
  introText,
  sections,
  orgResponsibility,
  schoolResponsibility,
  paymentTerms,
  changesCancellation,
  remarks,
  signatureHtml,
  sectionLinesHtml: sectionLines,
  documentClassName = '',
  rootAttributes = ''
}) {
  const title = text(documentTitle);
  const isNextYear = isNextYearProposalGroup(row?.activity_type_group);
  const isSummerDocument = isSummerProposalGroup(row?.activity_type_group);
  const isTourDocument = isTourProposalGroup(row?.activity_type_group);
  const isGefenDocument = normalizeProposalGroup(row?.activity_type_group) === 'gefen';
  const isGefenApprovalDocument = text(documentClassName).split(' ').includes('pa-gefen-approval-document');
  const documentModifierClass = `${isNextYear ? ' pa-document--next-year' : ''}${isSummerDocument ? ' pa-document--summer' : ''}${isTourDocument ? ' pa-proposal-doc--tour pa-document--tour' : ''}${isGefenDocument ? ' pa-proposal-doc--gefen pa-pdf-page' : ''}`;
  return `
    <div class="proposal-document pa-document pa-a4-page${documentModifierClass}${documentClassName ? ` ${escapeHtml(documentClassName)}` : ''}" data-build="20260704a" data-program-display-context="${customerDisplayContext(row).historical ? 'historical' : customerDisplayContext(row).enabled ? PROPOSAL_PROGRAM_DISPLAY_VERSION : 'original'}"${rootAttributes ? ` ${rootAttributes}` : ''} dir="rtl" style="position:relative;box-sizing:border-box;">
      <style>
        .pa-org-intro {
          padding-inline: 4mm !important;
          box-sizing: border-box !important;
        }

        .pa-proposal-doc--tour .pa-section {
          margin-top: 2mm;
          margin-bottom: 2mm;
        }
        .pa-proposal-doc--tour .pa-section-heading {
          margin-top: 0;
          margin-bottom: 1mm;
          line-height: 1.15;
        }
        .pa-proposal-doc--tour .pa-section p {
          margin-top: 0;
          margin-bottom: 1mm;
          line-height: 1.2;
        }
        .pa-proposal-doc--tour .pa-section ul,
        .pa-proposal-doc--tour .pa-section ol {
          margin-top: 0.8mm;
          margin-bottom: 1.5mm;
          padding-inline-start: 5mm;
        }
        .pa-proposal-doc--tour .pa-section li {
          margin-bottom: 0.6mm;
          line-height: 1.18;
        }
        .pa-proposal-doc--tour .pa-cost-table,
        .pa-proposal-doc--tour .pa-tour-cost-table {
          margin-top: 1.5mm;
          margin-bottom: 2mm;
          border-collapse: collapse;
        }
        .pa-proposal-doc--tour .pa-tour-payment-block {
          margin-top: 0;
          margin-bottom: 0;
        }
        .pa-proposal-doc--tour .pa-cost-table th,
        .pa-proposal-doc--tour .pa-cost-table td,
        .pa-proposal-doc--tour .pa-tour-cost-table th,
        .pa-proposal-doc--tour .pa-tour-cost-table td {
          padding-top: 2px;
          padding-bottom: 2px;
          line-height: 1.12;
        }
        .pa-proposal-doc--tour .pa-tour-cost-table {
          width: 60%;
          min-width: 0;
          max-width: 60%;
          margin-right: 0;
          margin-left: auto;
          table-layout: fixed;
          direction: rtl;
        }
        .pa-proposal-doc--tour .pa-tour-cost-table th,
        .pa-proposal-doc--tour .pa-tour-cost-table td {
          box-sizing: border-box;
          vertical-align: middle;
          white-space: normal;
          overflow-wrap: anywhere;
          text-align: right;
        }
        .pa-proposal-doc--tour .pa-tour-cost-table .pa-tour-col--price,
        .pa-proposal-doc--tour .pa-tour-cost-table .pa-tour-col--total {
          text-align: center;
        }
        .pa-proposal-doc--tour .pa-tour-cost-table .pa-currency-amount,
        .pa-proposal-doc--tour .pa-tour-cost-table .money-amount {
          display: inline-block;
          max-width: 100%;
          white-space: nowrap;
        }
        .pa-tour-col--component { width: 125px; min-width: 125px; max-width: 125px; }
        .pa-tour-col--quantity  { width: 75px;  min-width: 75px;  max-width: 75px;  text-align: center; }
        .pa-tour-col--price     { width: 85px;  min-width: 85px;  max-width: 85px;  text-align: center; }
        .pa-tour-col--total     { width: 85px;  min-width: 85px;  max-width: 85px;  text-align: center; }
        @media print {
          .pa-org-intro {
            padding-inline: 4mm !important;
            box-sizing: border-box !important;
          }
          .pa-proposal-doc--tour .pa-tour-cost-table {
            width: 60% !important;
            min-width: 0 !important;
            max-width: 60% !important;
            margin-right: 0 !important;
            margin-left: auto !important;
            table-layout: fixed !important;
          }
          .pa-proposal-doc--tour .pa-tour-cost-table th,
          .pa-proposal-doc--tour .pa-tour-cost-table td {
            padding: 2px 1.2mm !important;
            font-size: 8.5pt !important;
            line-height: 1.12 !important;
            white-space: normal !important;
            overflow: hidden !important;
            text-overflow: clip !important;
          }
          .pa-proposal-doc--tour .pa-tour-cost-table .pa-currency-amount,
          .pa-proposal-doc--tour .pa-tour-cost-table .money-amount {
            white-space: nowrap !important;
          }
        }
      </style>
      <img
        src="${PUBLIC_BASE}proposals/proposal-header-logo.png"
        alt=""
        class="pa-print-fixed-logo"
        aria-hidden="true"
        onerror="this.style.display='none';"
      >
      <div class="proposal-document-header pa-page-header"${isSummerDocument ? ' style="margin-bottom:1mm;"' : ''}>
        <div class="proposal-header-brand pa-logo-area">
          <img
            src="${PUBLIC_BASE}proposals/proposal-header-logo.png"
            alt="לוגו תעשיידע"
            class="proposal-logo"
            loading="eager"
            decoding="async"
            onerror="this.style.display='none';"
          >
        </div>
      </div>
      ${recipientBlockHtml(row)}
      <hr class="pa-doc-divider pa-divider">
      ${!isGefenDocument && dateDisplay ? `<div class="pa-doc-date pa-date-area">${escapeHtml(dateDisplay)}</div>` : ''}
      <div class="pa-proposal-body-footer-shell">
      <div class="proposal-document-body">
        <div class="proposal-document-content">
          ${isGefenApprovalDocument && dateDisplay ? `<div class="pa-doc-date pa-date-area pa-gefen-approval-date">${escapeHtml(dateDisplay)}</div>` : ''}
          ${title ? `<h1 class="pa-doc-subject pa-doc-title">${escapeHtml(title)}</h1>` : ''}
          ${isGefenDocument && !isGefenApprovalDocument && dateDisplay ? `<div class="pa-doc-date pa-date-area">${escapeHtml(dateDisplay)}</div>` : ''}
          ${introText ? sectionLines(introText, { className: 'pa-doc-intro pa-intro-text pa-org-intro' }) : ''}
          ${sections.join('')}
          ${orgResponsibility}
          ${schoolResponsibility}
          ${paymentTerms}
          ${changesCancellation}
          ${remarks}
          ${signatureHtml}
        </div>
      </div>
      </div>
    </div>`;
}

function catalogAppendixNoticeHtml(row = {}, items = []) {
  if (!includeCatalogValue(row.include_catalog)) return '';
  const count = buildProposalCatalogPdfEntries(row, items).filter((entry) => entry.path && !entry.missing).length;
  const message = count > 1
    ? `מצורפים ${count} נספחי קטלוג לקובץ ההפקה`
    : 'נספח קטלוג יצורף לקובץ הסופי';
  return `<section class="pa-catalog-appendix-notice" data-pa-catalog-appendix-notice>${escapeHtml(message)}</section>`;
}

function isoDateFromUtc(date) {
  return date instanceof Date && Number.isFinite(date.getTime())
    ? date.toISOString().slice(0, 10)
    : '';
}

function utcDateFromIso(value) {
  const iso = text(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(date.getTime()) ? date : null;
}

function addUtcDays(date, days) {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + Number(days || 0));
  return next;
}

function utcDayDiff(start, end) {
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

export function calculateProposalValidityDate(proposalDate, calendarRows = proposalSchoolCalendarRows) {
  const quoteDate = utcDateFromIso(proposalDate);
  if (!quoteDate) return '';
  const month = quoteDate.getUTCMonth() + 1;
  const validityDays = month >= 5 && month <= 7 ? 60 : month >= 8 && month <= 11 ? 30 : 21;
  const rawPeriods = (Array.isArray(calendarRows) ? calendarRows : [])
    .filter((row) => row?.is_active !== false && row?.blocks_scheduling !== false)
    .map((row) => {
      const start = utcDateFromIso(row?.start_date);
      const end = utcDateFromIso(row?.end_date) || start;
      return start && end ? { start, end: end < start ? start : end } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const mergedPeriods = [];
  rawPeriods.forEach((period) => {
    const previous = mergedPeriods[mergedPeriods.length - 1];
    if (!previous || period.start > addUtcDays(previous.end, 1)) {
      mergedPeriods.push({ ...period });
    } else if (period.end > previous.end) {
      previous.end = period.end;
    }
  });
  const firstBlockingPeriod = mergedPeriods.find((period) =>
    period.start > quoteDate && utcDayDiff(period.start, period.end) + 1 >= 5);
  let candidate = addUtcDays(quoteDate, validityDays);
  if (firstBlockingPeriod && utcDayDiff(quoteDate, firstBlockingPeriod.start) <= 10) {
    candidate = addUtcDays(candidate, utcDayDiff(firstBlockingPeriod.start, firstBlockingPeriod.end) + 1);
  } else if (firstBlockingPeriod && candidate >= firstBlockingPeriod.start) {
    candidate = addUtcDays(firstBlockingPeriod.start, -1);
  }
  const isClosed = (date) => rawPeriods.some((period) => date >= period.start && date <= period.end);
  while ([5, 6].includes(candidate.getUTCDay()) || isClosed(candidate)) {
    candidate = addUtcDays(candidate, -1);
  }
  return isoDateFromUtc(candidate);
}

export function gefenEligibleItems(items = []) {
  const eligible = (Array.isArray(items) ? items : [])
    .map((item) => normalizeProposalItemRow(item))
    .filter((item) => {
      const group = normalizeProposalGroup(item.proposal_group || item.group_key);
      return group !== 'summer'
        && group !== 'next_year_workshops'
        && Boolean(text(item.gefen_number))
        && !isTestHoursItem(item)
        && text(item.proposal_display_mode) !== 'bundle_child';
    });
  const score = (item) => [
    item.total_price,
    item.unit_price,
    item.hourly_price,
    item.meetings_count,
    item.hours_count,
    item.quantity
  ].filter((value) => value != null && value !== '' && Number.isFinite(Number(value))).length;
  const byGefenNumber = new Map();
  eligible.forEach((item) => {
    const key = `${text(item.gefen_number)}|${normalizedClientPart(item.item_name || item.course_name || item.activity_name)}`;
    const existing = byGefenNumber.get(key);
    if (!existing || score(item) > score(existing)) byGefenNumber.set(key, item);
  });
  return Array.from(byGefenNumber.values());
}

export function gefenApprovalItems(row = {}, items = []) {
  const eligible = gefenEligibleItems(items);
  if (!isNextYearProposalGroup(row.activity_type_group)) return eligible;
  return eligible.filter((item) => {
    const group = normalizeProposalGroup(item.proposal_group || item.group_key);
    return group !== 'next_year_workshops'
      && !isWorkshopKindText(itemKindText(item));
  });
}

export function nextYearGefenApprovalItems(row = {}, items = [], currentCourses = []) {
  if (!isNextYearProposalGroup(row.activity_type_group)) return gefenApprovalItems(row, items);
  const currentByNumber = new Map((Array.isArray(currentCourses) ? currentCourses : [])
    .map((course) => [text(course.gefen_number), course]).filter(([number]) => number));
  return gefenApprovalItems(row, items).map((item) => {
    const gefenNumber = text(item.gefen_number);
    const current = currentByNumber.get(gefenNumber);
    if (!current) {
      throw new Error(`לא נמצא מחיר גפ״ן עדכני לתוכנית ${courseShortNameForItem(item)} – מספר גפ״ן ${gefenNumber}. לא ניתן להפיק את האישור.`);
    }
    const quantity = itemQuantity(item);
    const currentProgramPrice = Number(current.total_price);
    return { ...item,
      meetings_count: current.meetings_count, hours_count: current.hours_count,
      hourly_price: current.hourly_price, unit_price: currentProgramPrice,
      total_price: currentProgramPrice * quantity,
      meetingsCount: current.meetings_count, hoursCount: current.hours_count,
      hourlyPrice: current.hourly_price, unitPrice: currentProgramPrice,
      totalPrice: currentProgramPrice * quantity };
  });
}

export function shouldCombineGefenApproval(row = {}, items = []) {
  const group = normalizeProposalGroup(row.activity_type_group);
  return row.combine_gefen_approval === true
    && (group === 'gefen' || isNextYearProposalGroup(group))
    && gefenApprovalItems(row, items).length > 0;
}

export function isGefenApprovalApplicable(row = {}, items = []) {
  const group = normalizeProposalGroup(row.activity_type_group);
  if (group === 'gefen' || isNextYearProposalGroup(group)) return true;
  if (group === 'summer') return false;
  const eligibleCount = gefenEligibleItems(items).length;
  if (eligibleCount) return true;
  if (group === 'gefen') return true;
  if (Array.isArray(items) && items.length) return false;
  if (typeof row.gefen_approval_applicable === 'boolean') return row.gefen_approval_applicable;
  return ['gefen', 'tour', COMBINED_INTERNAL_KEY].includes(group);
}

function gefenApprovalStatusDisplay(
  row = {},
  generated = text(row.gefen_approval_status) === 'generated' && Boolean(text(row.gefen_approval_path))
) {
  const quoteNumber = text(row.quote_number);
  return `${generated ? 'הופק' : 'חסר'}${quoteNumber ? ` · הצעה ${quoteNumber}` : ''}`;
}

export function gefenApprovalValidationMessage(row = {}, items = []) {
  if (isNextYearProposalGroup(row.activity_type_group) && !gefenApprovalItems(row, items).length) {
    return 'לא נבחרו קורסים להפקת אישור גפ״ן.';
  }
  const clientType = inferProposalClientType(row);
  if (clientType === 'authority' && !text(row.authority_code)) {
    return 'חסר סמל רשות. יש להשלים אותו לפני הפקת אישור גפ״ן.';
  }
  if (clientType === 'school' && !text(row.semel_mosad)) {
    return 'חסר סמל מוסד. יש להשלים אותו לפני הפקת אישור גפ״ן.';
  }
  if (clientType === 'other' && !text(row.semel_mosad)) {
    return 'חסר מספר מוסד. יש להשלים אותו לפני הפקת אישור גפ״ן.';
  }
  if (!gefenApprovalItems(row, items).length) {
    return 'חסר פירוט קורסים או סיורים עם מספר גפ״ן. לא ניתן להפיק את האישור.';
  }
  return '';
}

function gefenApprovalItemsTableHtml(row = {}, items = []) {
  const rows = gefenApprovalItems(row, items);
  if (!rows.length) return '';
  return `<table class="pa-item-details-table pa-gefen-course-table pa-gefen-approval-table">
    <colgroup><col class="pa-choice-col"><col class="pa-course-col"><col class="pa-gefen-col"><col class="pa-meetings-col"><col class="pa-hours-col"><col class="pa-hourly-price-col"><col class="pa-groups-col"><col class="pa-total-price-col"></colgroup>
    <thead><tr><th>בחירה</th><th>תוכנית</th><th>מס׳ גפ״ן</th><th>מפגשים</th><th>שעות</th><th>מחיר לשעה</th><th>קבוצות</th><th>סה״כ</th></tr></thead>
    <tbody>${rows.map((item) => {
      const quantity = itemQuantity(item);
      const total = itemQuantityTotal(item);
      const display = customerProgramDisplay(item, row, courseShortNameForItem(item));
      return `<tr${customerProgramRowAttributes(item, row, display)}>
        <td class="pa-gefen-choice" aria-label="לבחירה">☐</td>
        <td>${escapeHtml(display.name)}</td>
        <td>${escapeHtml(display.gefenNumber)}</td>
        <td>${item.meetings_count != null ? escapeHtml(formatCurrency(item.meetings_count)) : ''}</td>
        <td>${item.hours_count != null ? escapeHtml(formatCurrency(item.hours_count)) : ''}</td>
        <td>${item.hourly_price != null ? currencyAmountHtml(Math.round(Number(item.hourly_price) || 0)) : ''}</td>
        <td>${escapeHtml(formatCurrency(quantity))}</td>
        <td>${total != null ? currencyAmountHtml(total) : ''}</td>
      </tr>`;
    }).join('')}</tbody>
  </table>
  <div class="pa-gefen-table-summary">
    <span>תוכניות לבחירה: <strong>${rows.length}</strong></span>
    <span>היקף מלא: <strong>${currencyAmountHtml(rows.reduce((sum, item) => sum + (Number(itemQuantityTotal(item)) || 0), 0))}</strong></span>
  </div>`;
}

export function gefenApprovalDocumentHtml(row = {}, items = [], options = {}) {
  row = { ...row, [CUSTOMER_DISPLAY_CONTEXT]: customerDisplayContext(row, options) };
  const quoteNumber = text(row.quote_number);
  const approvalRow = { ...row, activity_type_group: 'gefen' };
  const validityIso = text(row.valid_until) || calculateProposalValidityDate(row.proposal_date);
  const validityDisplay = formatDateDisplay(validityIso);
  const validationMessage = gefenApprovalValidationMessage(row, items);
  const linkedQuoteNumber = escapeHtml(quoteNumber || '____________________');
  const sections = [
    `<div class="pa-gefen-linked-document" aria-label="קישור למסמך המקורי">
      <span>מקושר להצעת מחיר מספר <bdi dir="ltr">${linkedQuoteNumber}</bdi></span>
    </div>`,
    validationMessage ? `<p class="pa-gefen-document-warning" role="alert">${escapeHtml(validationMessage)}</p>` : '',
    `<section class="pa-section">
      <h3 class="pa-section-heading">בחירת התוכניות</h3>
      <p>בית הספר מאשר כי בכוונתו לשלב בתוכנית העבודה הבית-ספרית לשנת הלימודים תשפ״ז את התוכניות המסומנות להלן.</p>
      ${gefenApprovalItemsTableHtml(row, items)}
    </section>
    <section class="pa-section">
      <h3 class="pa-section-heading">תוקף ההצעה וזמינות הפעילות:</h3>
      <ul class="pa-gefen-validity-list">
        <li>הצעה זו בתוקף עד ליום ${escapeHtml(validityDisplay || '___ / ___ / ______')}.</li>
        <li>שריון צוותי ההדרכה, מועדי הפעילות והיקף התוכנית יבוצע לפי סדר השלמת הזמנות העבודה במערכת גפ״ן ובכפוף לזמינות.</li>
        <li>כל עוד לא אושרה הזמנת העבודה, לא ניתן להבטיח את השריון ולאחר תום תוקף ההצעה תהיה תעשיידע רשאית להקצות את הקיבולת לבתי ספר אחרים.</li>
      </ul>
    </section>
    <section class="pa-section">
      <h3 class="pa-section-heading">מעמד המסמך</h3>
      <p>מסמך זה נועד לצורכי תיאום והיערכות בלבד. הוא אינו מהווה חוזה או הזמנת עבודה, אינו יוצר התחייבות כספית ולא תידרש או תשולם תמורה מכוחו. ההתקשרות תיכנס לתוקף רק לאחר אישור הזמנת עבודה דיגיטלית במערכת גפ״ן ובהתאם להוראותיה.</p>
    </section>
    <section class="pa-section pa-gefen-school-approval">
      <h3 class="pa-section-heading">אישור בית הספר</h3>
      <p>אני מאשר/ת את הכוונה לשלב את התוכניות המסומנות לעיל בתוכנית העבודה הבית-ספרית ולפעול להשלמת הזמנת העבודה במערכת גפ״ן עד למועד המצוין לעיל.</p>
      <div class="pa-gefen-signature-grid">
        <div class="pa-gefen-signature-field pa-gefen-signature-field--date"><span>תאריך</span><i aria-hidden="true"></i></div>
        <div class="pa-gefen-signature-field pa-gefen-signature-field--name"><span>שם מנהל/ת בית הספר</span><i aria-hidden="true"></i></div>
        <div class="pa-gefen-signature-field pa-gefen-signature-field--signature"><span>חתימה</span><i aria-hidden="true"></i></div>
      </div>
    </section>`
  ].filter(Boolean);
  return buildProposalDocumentHtml({
    dateDisplay: formatDateDisplay(row.proposal_date),
    documentTitle: 'אישור כוונות להזמנה במערכת גפ״ן | תשפ״ז',
    row: approvalRow,
    introText: '',
    sections,
    orgResponsibility: '',
    schoolResponsibility: '',
    paymentTerms: '',
    changesCancellation: '',
    remarks: '',
    signatureHtml: '',
    sectionLinesHtml,
    documentClassName: 'pa-gefen-approval-document pa-pdf-page',
    rootAttributes: options.pageBreak ? 'data-pdf-page-break="true"' : ''
  });
}

function gefenProposalDocumentHtml(row, items = [], templateSections = [], renderOptions = {}) {
  const templateKey = 'gefen';
  const sourceSections = filterTemplateSectionsForGroup(templateSections, templateKey);
  const sectionsSource = resolveDocumentSections(row, sourceSections);
  const byKey = new Map(sectionsSource.map((section) => [proposalTextField(section, 'section_key', 'sectionKey'), section]));
  const sectionTitle = (key) => text(byKey.get(key)?.section_title);
  const sectionBody = (key) => {
    const body = applyProposalTemplatePlaceholders(templateBodyText(byKey.get(key)), row, items);
    const validityIso = text(row.valid_until) || calculateProposalValidityDate(row.proposal_date);
    return body.replaceAll('{{valid_until}}', formatDateDisplay(validityIso) || '___ / ___ / ______');
  };
  const activityBlocks = sectionBody('activity_intro').split(/\n\n+/).filter(Boolean);
  const activityPreface = activityBlocks.shift() || '';
  const activityAfterTable = activityBlocks.join('\n');
  const validationMessage = gefenApprovalValidationMessage(row, items);
  const orderedSections = [
    activityPreface ? `<section class="pa-section pa-gefen-purpose">${sectionBodyHtml(activityPreface)}</section>` : '',
    `<section class="pa-section pa-gefen-programs">
      <h3 class="pa-section-heading">${escapeHtml(sectionHeadingText(sectionTitle('activity_intro') || 'התוכניות המוצעות'))}</h3>
      ${proposalItemDetailsTableHtml(items, 'gefen', row)}
      ${activityAfterTable ? sectionBodyHtml(activityAfterTable) : ''}
      ${validationMessage ? `<p class="pa-gefen-document-warning" role="alert">${escapeHtml(validationMessage)}</p>` : ''}
    </section>`,
    sectionHtml(sectionTitle('validity'), sectionBody('validity'), '', { alwaysBullet: true }),
    sectionHtml(sectionTitle('school_responsibility'), sectionBody('school_responsibility'), '', { alwaysBullet: true }),
    sectionHtml(sectionTitle('taasiyeda_responsibility'), sectionBody('taasiyeda_responsibility'), '', { alwaysBullet: true }),
    sectionHtml(sectionTitle('payment_terms'), sectionBody('payment_terms'), '', { alwaysBullet: true }),
    sectionHtml(sectionTitle('cancellation_terms'), sectionBody('cancellation_terms'), '', { alwaysBullet: true }),
    sectionHtml(sectionTitle('precedence'), sectionBody('precedence'))
  ].filter(Boolean);
  const proposalHtml = buildProposalDocumentHtml({
    dateDisplay: formatDateDisplay(row.proposal_date),
    documentTitle: proposalTitle(row, sourceSections),
    row,
    introText: sectionBody('intro'),
    sections: orderedSections,
    orgResponsibility: '',
    schoolResponsibility: '',
    paymentTerms: '',
    changesCancellation: '',
    remarks: '',
    signatureHtml: signatureSectionHtml(sectionBody('signature'), row, renderOptions),
    sectionLinesHtml,
  });
  if (!shouldCombineGefenApproval(row, items)) return proposalHtml;
  return `<div class="pa-gefen-combined-document">${proposalHtml}${gefenApprovalDocumentHtml(row, items, { pageBreak: true })}</div>`;
}

export function proposalPreviewBodyHtml(row, items = [], templateSections = [], renderOptions = {}) {
  row = { ...row, [CUSTOMER_DISPLAY_CONTEXT]: customerDisplayContext(row, renderOptions) };
  const activityTypeGroup = normalizeProposalGroup(row.activity_type_group);
  if (activityTypeGroup === 'gefen') {
    return gefenProposalDocumentHtml(row, items, templateSections, renderOptions);
  }
  const templateKey = proposalGroupTemplateKey(activityTypeGroup);
  // Date comes only from the proposal row — no "today" fallback in customer documents.
  const dateDisplay = formatDateDisplay(row.proposal_date);
  const sourceTemplateSections = filterTemplateSectionsForGroup(templateSections, templateKey);
  const sectionsSource = resolveDocumentSections(row, sourceTemplateSections);
  const byKey = new Map(sectionsSource.map((section) => [proposalTextField(section, 'section_key', 'sectionKey'), section]));
  const sectionBody = (key) => applyProposalTemplatePlaceholders(applyFocusedProposalTextUpdates(templateBodyText(byKey.get(key)), templateKey), row, items);
  const sectionTitle = (key) => text(byKey.get(key)?.section_title);

  const includeCatalog = false;
  const introText = isTourProposalGroup(activityTypeGroup) ? TOUR_INTRO_BODY : sectionBody('intro');
  const remarks = sectionBody('notes');
  const templateActivityIntro = filterCatalogContentFromBody(sectionBody('activity_intro'), false);
  const activityIntro = isTourProposalGroup(activityTypeGroup)
    ? TOUR_ACTIVITY_INTRO_BODY
    : isSummerProposalGroup(activityTypeGroup)
      ? summerActivityProposalBody()
      : isNextYearProposalGroup(activityTypeGroup)
        ? nextYearActivityIntroWithCourseNames(templateActivityIntro, row, items)
        : templateActivityIntro;

  const renderActivitySection = (heading, body) => {
    const bodyHtml = body ? sectionBodyHtml(body) : '';
    if (!bodyHtml) return '';
    return `<section class="pa-section">${heading ? `<h3 class="pa-section-heading">${escapeHtml(sectionHeadingText(heading))}</h3>` : ''}${bodyHtml}</section>`;
  };

  const sections = [];
  const childGroups = isCombinedProposalGroup(activityTypeGroup) ? includedProposalGroups(activityTypeGroup) : [];
  if (childGroups.length && !includeCatalog) {
    childGroups.forEach((groupKey) => {
      // Supabase template sections may use either naming convention for per-group intros.
      const candidateKeys = [`activity_intro_${groupKey}`, `${groupKey}_activity_intro`];
      const key = candidateKeys.find((candidate) => byKey.has(candidate)) || candidateKeys[0];
      const body = filterCatalogContentFromBody(sectionBody(key), includeCatalog);
      const introBody = isNextYearProposalGroup(groupKey)
        ? nextYearActivityIntroWithCourseNames(body, row, items, groupKey)
        : body;
      const heading = sectionTitle(key) || proposalGroupSectionTitle(groupKey);
      const section = renderActivitySection(heading, introBody);
      if (section) sections.push(section);
    });
    if (!sections.length) {
      const activitySection = renderActivitySection(
        sectionTitle('activity_intro'),
        activityIntro
      );
      if (activitySection) sections.push(activitySection);
    }
  } else {
    const activitySection = renderActivitySection(
      sectionTitle('activity_intro'),
      activityIntro
    );
    if (activitySection) sections.push(activitySection);
  }

  const renderSectionFromSupabase = (key, options = {}) => {
    const body = sectionBody(key);
    if (!body) return '';
    const { className = '', ...bodyOptions } = options;
    return sectionHtml(sectionTitle(key) || '', body, className, bodyOptions);
  };

  // Payment section: general terms text comes from Supabase, while the price
  // breakdown is always built dynamically from proposal_agreement_items.
  const paymentTermsBody = isTourProposalGroup(activityTypeGroup) ? '' : stripTableIntroFromPaymentTermsBody(sectionBody('payment_terms'), templateKey);
  const proposalKind = proposalActivityKind(row, items);
  const groupedNextYearCostTables = nextYearGroupedCostTablesHtml(row, items);
  const costTableHtml = groupedNextYearCostTables || (isTourProposalGroup(activityTypeGroup)
    ? tourCostTableHtml(items)
    : proposalKind === 'course'
      ? proposalItemDetailsTableHtml(items, activityTypeGroup, row)
      : proposalCostTableHtml(items, { isSummer: isSummerProposalGroup(activityTypeGroup), documentRow: row }));
  const costsIntro = costsIntroBody(row, items);
  const tableNote = proposalTableNote(row);
  const tableNoteHtml = tableNote ? `<p class="pa-table-note" data-pa-table-note>* ${escapeHtml(tableNote)}</p>` : '';
  const costTableBlock = costTableHtml
    ? `<div class="pa-cost-table-block" id="d-activities-table">${costsIntro ? `<p class="pa-costs-intro-heading">${escapeHtml(costsIntro)}</p>` : ''}${costTableHtml}</div>${tableNoteHtml}`
    : '';
  const paymentTerms = (paymentTermsBody || costTableBlock)
    ? `<section class="pa-section pa-cost-section">${sectionTitle('payment_terms') ? `<h3 class="pa-section-heading">${escapeHtml(sectionHeadingText(sectionTitle('payment_terms')))}</h3>` : ''}${paymentTermsBody ? sectionBodyHtml(paymentTermsBody, { alwaysBullet: true }) : ''}${costTableBlock}</section>`
    : '';

  const signatureHtml = signatureSectionHtml(sectionBody('signature'), row, renderOptions);
  const cancellationClass = isNextYearProposalGroup(activityTypeGroup)
    ? 'pa-next-year-cancellation-terms'
    : isSummerProposalGroup(activityTypeGroup)
      ? 'pa-summer-cancellation-terms'
      : '';

  const proposalHtml = buildProposalDocumentHtml({
    dateDisplay,
    documentTitle: proposalTitle(row, sourceTemplateSections),
    row,
    introText,
    sections,
    orgResponsibility: renderSectionFromSupabase('taasiyeda_responsibility', { alwaysBullet: true, className: 'pa-responsibility-org' }),
    schoolResponsibility: renderSectionFromSupabase('school_responsibility', { alwaysBullet: true, className: 'pa-responsibility-school' }),
    paymentTerms,
    changesCancellation: isTourProposalGroup(activityTypeGroup)
      ? sectionHtml(sectionTitle('cancellation_terms') || 'שינויים, ביטולים והתאמות', TOUR_CANCELLATION_TERMS_BODY, 'pa-cancellations-section', { alwaysBullet: true })
      : renderSectionFromSupabase('cancellation_terms', { alwaysBullet: true, className: [cancellationClass, 'pa-cancellations-section'].filter(Boolean).join(' ') }),
    remarks: `${remarks ? sectionHtml(sectionTitle('notes') || '', remarks) : ''}${catalogAppendixNoticeHtml(row, items)}`,
    signatureHtml,
    sectionLinesHtml,
  });
  if (shouldCombineGefenApproval(row, items)) {
    const approvalItems = Array.isArray(renderOptions.gefenApprovalItems) ? renderOptions.gefenApprovalItems : items;
    return `<div class="pa-gefen-combined-document">${proposalHtml}${gefenApprovalDocumentHtml(row, approvalItems, { pageBreak: true })}</div>`;
  }
  return proposalHtml;
}

// ─── Form ─────────────────────────────────────────────────────────────────────

// ─── Client dedup helpers ─────────────────────────────────────────────────────

function normalizeForDedup(str) {
  return text(str).toLowerCase()
    .replace(/['"׳״']/g, '')
    .replace(/[-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findSimilarClients(contactOptions, authority, school) {
  const normAuth = normalizeForDedup(authority);
  if (!normAuth) return [];
  return (Array.isArray(contactOptions) ? contactOptions : []).reduce((acc, c) => {
    const cAuth = normalizeForDedup(c.authority);
    if (!cAuth) return acc;
    const authMatch = cAuth === normAuth || cAuth.includes(normAuth) || normAuth.includes(cAuth);
    if (!authMatch) return acc;
    const normSchool = normalizeForDedup(school);
    const cSchool = normalizeForDedup(c.school);
    if (normSchool && cSchool && cSchool !== normSchool) return acc;
    const key = `${text(c.authority)}||${text(c.school)}`;
    if (!acc._seen.has(key)) { acc._seen.add(key); acc.push(c); }
    return acc;
  }, Object.assign([], { _seen: new Set() }));
}

function pricingMatchesGroup(row, activityTypeGroup) {
  if (isTestHoursItem(row)) return false;
  const normalizedGroup = normalizeProposalGroup(activityTypeGroup);
  if (!normalizedGroup) return true;
  if (isSummerProposalGroup(normalizedGroup)) {
    return itemBelongsToGroup(row, normalizedGroup) || isSummerKindText(itemKindText(row));
  }
  if (isCombinedProposalGroup(normalizedGroup)) {
    const children = includedProposalGroups(normalizedGroup);
    if (!children.length) return true;
    return children.some((groupKey) => itemBelongsToGroup(row, groupKey));
  }
  if (itemBelongsToGroup(row, normalizedGroup)) return true;
  const rowGroup = text(row.proposal_group || row.activity_type_group);
  const rowGroupNormalized = normalizeProposalGroup(rowGroup);
  return rowGroupNormalized === normalizedGroup
    || rowGroup === activityTypeGroup
    || normalizeHebrewQuoteVariants(rowGroup) === normalizeHebrewQuoteVariants(activityTypeGroup);
}

function filterPricingByProposalType(pricingOptions, activityTypeGroup) {
  const filtered = (Array.isArray(pricingOptions) ? pricingOptions : []).filter((row) => pricingMatchesGroup(row, activityTypeGroup));
  return isSummerProposalGroup(activityTypeGroup) ? sortSummerPricingOptions(filtered) : filtered;
}

function filterPricingByActivityType(pricing, activityType) {
  if (!activityType) return pricing;
  return pricing.filter((row) => text(row.item_type) === activityType);
}

function buildPricingSelectOptionsHtml(pricingOptions, selectedPricingKey, options = {}) {
  const groupKey = text(options.groupKey || '');
  const workshopsGroup = isNextYearWorkshopsGroup(groupKey);
  const unifiedNextYear = options.unifiedNextYear === true || isNextYearUnifiedActivitiesGroup(groupKey);
  // Workshops list must expose catalog activities (including bundle children).
  // Unified תשפ״ז and courses keep parent rows; bundle children already aliased as single.
  const visibleRows = pricingOptions.filter((row) =>
    !isTestHoursItem(row) &&
    (workshopsGroup || unifiedNextYear || text(row.proposal_display_mode) !== 'bundle_child') &&
    !/^תמיר/i.test(text(row.activity_name))
  );
  const manualOptionHtml = options.allowManualCourse && isNextYearProposalGroup(groupKey)
    ? `<option value="${MANUAL_COURSE_OPTION_KEY}"${selectedPricingKey === MANUAL_COURSE_OPTION_KEY ? ' selected' : ''}>${escapeHtml(manualActivityOptionLabel(groupKey))}</option>`
    : '';
  let foundSavedSelection = false;
  const activityOptionsHtml = visibleRows.map((row, optionIdx) => {
    const value = pricingOptionKey(row, optionIdx);
    const legacySelected = selectedPricingKey && [value, text(row.activity_no), text(row.activity_name), publicActivityName(row.activity_name)].includes(selectedPricingKey);
    if (legacySelected) foundSavedSelection = true;
    const isBundleParent = row.proposal_display_mode === 'bundle_parent' || row.is_bundle_parent;
    const name = publicActivityLabelFromRow(row) || value;
    const price = numberValue(row.unit_price);
    const labelParts = [
      name,
      isBundleParent ? 'הגדרה כוללת' : text(row.item_type),
      price != null && price > 0 ? `₪ ${formatCurrency(price)}` : ''
    ].filter(Boolean);
    return `<option value="${escapeHtml(value)}"${legacySelected ? ' selected' : ''}${isBundleParent ? ' data-bundle-parent="1"' : ''}>${escapeHtml(labelParts.join(' — '))}</option>`;
  });
  const savedItem = options.savedItem || {};
  const savedName = publicActivityName(savedItem.item_name || savedItem.pricing_activity_name);
  const savedPrice = numberValue(savedItem.unit_price);
  const savedOptionHtml = selectedPricingKey && !foundSavedSelection && selectedPricingKey !== MANUAL_COURSE_OPTION_KEY && savedName
    ? `<option value="${escapeHtml(selectedPricingKey)}" selected data-pa-saved-item="true">${escapeHtml([savedName, text(savedItem.item_type), savedPrice != null ? `₪ ${formatCurrency(savedPrice)}` : ''].filter(Boolean).join(' — '))}</option>`
    : '';
  // Manual free-text option always appears at the end of the list.
  return ['<option value="">— בחר פעילות מהרשימה —</option>', savedOptionHtml, ...activityOptionsHtml, manualOptionHtml].filter(Boolean).join('');
}

function filterItemsByProposalType(items, activityTypeGroup) {
  const normalizedGroup = normalizeProposalGroup(activityTypeGroup);
  const sourceItems = (Array.isArray(items) ? items : []).filter((item) => !isTestHoursItem(item));
  if (!normalizedGroup) return sourceItems;
  if (isCombinedProposalGroup(normalizedGroup)) {
    const children = includedProposalGroups(normalizedGroup);
    if (!children.length) return sourceItems;
    return sourceItems.filter((item) => children.some((groupKey) => itemBelongsToGroup(item, groupKey)));
  }
  if (isNextYearProposalGroup(normalizedGroup)) {
    const children = includedProposalGroups(normalizedGroup);
    if (children.length) {
      return sourceItems.filter((item) =>
        itemBelongsToGroup(item, normalizedGroup)
        || children.some((groupKey) => itemBelongsToGroup(item, groupKey))
      );
    }
  }
  return sourceItems.filter((item) => itemBelongsToGroup(item, normalizedGroup));
}

function templateIndicatorHtml(group) {
  return `<p class="ds-pa-template-indicator" data-pa-template-indicator hidden></p>`;
}

function findSchoolCatalogContact(contactOptions = [], { authorityId = null, schoolId = null, authority = '', school = '' } = {}) {
  const options = Array.isArray(contactOptions) ? contactOptions : [];
  const byId = options.find((contact) => contact._catalog_source === 'schools'
    && catalogIdMatch(contact.school_id, schoolId)
    && (!authorityId || catalogIdMatch(contact.authority_id, authorityId)));
  if (byId) return byId;
  const schoolName = catalogSchoolName({ school, school_name: school });
  const authorityName = catalogAuthorityName({ authority, authority_name: authority });
  return options.find((contact) => contact._catalog_source === 'schools'
    && catalogSchoolName(contact) === schoolName
    && (!authorityName || catalogAuthorityName(contact) === authorityName)) || null;
}


function defaultContactFromSchoolMeta(schoolMeta = {}) {
  const principalName = text(schoolMeta.principal_name || schoolMeta.contact_name);
  if (!principalName) return null;
  return {
    ...schoolMeta,
    id: '',
    contact_name: principalName,
    contact_role: 'מנהל/ת בית הספר',
    phone: text(schoolMeta.mobile),
    mobile: text(schoolMeta.mobile),
    email: text(schoolMeta.email)
  };
}

function schoolDetailsLines(contact = {}) {
  return [
    catalogSchoolName(contact) ? ['בית ספר', catalogSchoolName(contact)] : null,
    catalogAuthorityName(contact) ? ['רשות', catalogAuthorityName(contact)] : null,
    proposalClientIdentifier({ ...contact, client_type: 'school' }) ? ['סמל מוסד', text(contact.semel_mosad)] : null,
    text(contact.principal_name || contact.contact_name) ? ['מנהל/ת', text(contact.principal_name || contact.contact_name)] : null,
    text(contact.mobile) ? ['נייד', text(contact.mobile)] : null,
    text(contact.school_address || contact.address || contact.institution_address) ? ['כתובת', text(contact.school_address || contact.address || contact.institution_address)] : null,
    text(contact.city) ? ['עיר', text(contact.city)] : null
  ].filter(Boolean);
}

function schoolDetailsPanelHtml(contact = {}) {
  const lines = schoolDetailsLines(contact);
  if (!lines.length) return '';
  return `<div class="ds-pa-school-details" data-pa-school-details>
    ${lines.map(([label, value]) => `<span class="ds-pa-client-locked-detail"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</span>`).join('')}
  </div>`;
}

export function clientLockedBannerHtml(auth, school, contactName, contactRole, phone, email, clientName = '', schoolMeta = null, recipient = {}) {
  if (!auth && !clientName) return '';
  const clientType = text(recipient.clientType || recipient.client_type);
  const isSchool = clientType === 'school' || Boolean(recipient.schoolId || recipient.school_id);
  const isAuthority = clientType === 'authority';
  const modeClass = isSchool ? ' is-school' : (isAuthority ? ' is-authority' : ' is-other');
  const identifier = proposalClientIdentifier({
    client_type: isSchool ? 'school' : (isAuthority ? 'authority' : 'other'),
    school_id: recipient.schoolId || recipient.school_id,
    semel_mosad: recipient.semel_mosad || schoolMeta?.semel_mosad,
    authority_code: recipient.authority_code || recipient.authorityCode || schoolMeta?.authority_code
  });
  return `<div class="ds-pa-client-locked${modeClass}">
    <div class="ds-pa-client-locked-body">
      ${identifier ? `<p class="ds-pa-client-locked-state"><span>${escapeHtml(identifier.label)}</span><strong>${escapeHtml(identifier.value)}</strong></p>` : ''}
    </div>
  </div>`;
}

function contactMatchesProposalRow(contact = {}, row = {}) {
  const authorityMatch = text(contact.authority) === text(row.client_authority);
  const schoolMatch = text(contact.school) === text(row.school_framework);
  const nameMatch = text(contact.contact_name) === text(row.contact_name);
  const emailMatch = text(contact.email) && text(contact.email) === text(row.email);
  // contact_school_id is a contacts_schools.id and must only ever be matched against a contact
  // sourced from contacts_schools. Ids are not unique across tables (e.g. contacts_schools.id 404
  // and schools.id 404 can be unrelated clients), so matching by numeric id alone without checking
  // source_table can silently substitute the wrong authority/school.
  const contactSourceId = text(row.contact_school_id || row.contact_source_id);
  const idMatch = Boolean(contactSourceId && text(contact.id) && text(contact.source_table) === 'contacts_schools' && contactSourceId === text(contact.id));
  if (idMatch) return true;
  const phoneMatch = contactDisplayPhone(contact) && contactDisplayPhone(contact) === text(row.phone);
  // Name must match; email/phone/authority+school provide additional confirmation.
  // Never match solely by email or phone when names differ — prevents wrong-contact substitution.
  return Boolean(nameMatch && (emailMatch || phoneMatch || (authorityMatch && schoolMatch)));
}

function findContactForProposalRow(contactOptions = [], row = {}) {
  return (Array.isArray(contactOptions) ? contactOptions : []).find((contact) => contactMatchesProposalRow(contact, row)) || null;
}


function upsertProposalContactOption(contactOptions = [], row = {}) {
  if (!Array.isArray(contactOptions) || !row || typeof row !== 'object') return null;
  const contactSchoolId = text(row.contact_school_id);
  if (!contactSchoolId) return null;
  const authorityName = text(row.client_authority || row.authority || row.authority_name);
  const schoolName = text(row.school_framework || row.school || row.school_name);
  const contactName = text(row.contact_name);
  if (!authorityName || !contactName) return null;
  const next = {
    id: contactSchoolId,
    source_id: contactSchoolId,
    source_table: 'contacts_schools',
    client_type: text(row.client_type) || (text(row.school_id) || schoolName ? 'school' : 'authority'),
    client_name: text(row.client_name) || schoolName || authorityName,
    authority_id: row.authority_id ?? null,
    school_id: row.school_id ?? null,
    authority: authorityName,
    authority_name: authorityName,
    school: schoolName,
    school_name: schoolName,
    contact_name: contactName,
    contact_role: text(row.contact_role),
    mobile: text(row.mobile || row.phone),
    phone: text(row.phone),
    email: text(row.email),
    active: row.active ?? true
  };
  const sameContactSchoolId = (contact) => (
    text(contact?.source_table) === 'contacts_schools'
    && text(contact?.id)
    && text(contact.id) === contactSchoolId
  );
  const sameClientAndContact = (contact) => (
    !text(contact?.id)
    && text(contact?.authority_id) === text(next.authority_id)
    && text(contact?.school_id) === text(next.school_id)
    && text(contact?.authority || contact?.authority_name) === authorityName
    && text(contact?.school || contact?.school_name) === schoolName
    && text(contact?.contact_name) === contactName
  );
  const idx = contactOptions.findIndex((contact) => sameContactSchoolId(contact) || sameClientAndContact(contact));
  if (idx >= 0) {
    contactOptions[idx] = { ...contactOptions[idx], ...next };
  } else {
    contactOptions.push(next);
  }
  return next;
}

function buildContactSourceFromRow(row = {}) {
  const inferredClientType = inferProposalClientType(row);
  if (inferredClientType === 'other') {
    return {
      id: null, authority_id: row.authority_id || null, school_id: null, semel_mosad: null, authority_code: null, school_required: 'no',
      client_type: 'other', client_name: text(row.client_name || row.school_framework), authority: text(row.client_authority), school: '',
      contact_name: text(row.contact_name), contact_role: text(row.contact_role), phone: text(row.phone), email: text(row.email), mobile: ''
    };
  }
  if (!row.authority_id && !row.school_id) return null;
  const school = text(row.school_framework) !== text(row.client_authority) ? text(row.school_framework) : '';
  return {
    id:           text(row.contact_school_id) || text(row.client_contact_ref).split(':')[1] || null,
    ref:          row.client_contact_ref,
    source_table: row.contact_school_id ? 'contacts_schools' : text(row.client_contact_ref).split(':')[0],
    authority_id: row.authority_id,
    school_id:    row.school_id || null,
    semel_mosad:  text(row.semel_mosad),
    authority_code: text(row.authority_code),
    client_type:  text(row.client_type) || (row.school_id ? 'school' : 'authority'),
    client_name:  school || text(row.client_authority),
    authority:    text(row.client_authority),
    school,
    contact_name: text(row.contact_name),
    contact_role: text(row.contact_role),
    phone:        text(row.phone),
    email:        text(row.email),
    mobile:       ''
  };
}

function emptyContactSourceForRecipientType(nextClientType, otherName = '') {
  const type = ['school', 'authority', 'other'].includes(text(nextClientType)) ? text(nextClientType) : 'school';
  if (type === 'other') {
    return {
      id: null, authority_id: null, school_id: null, semel_mosad: null, authority_code: null,
      school_required: 'no', client_type: 'other',
      client_name: otherName, authority: '', school: '',
      contact_name: '', contact_role: '', phone: '', mobile: '', email: '', source_table: ''
    };
  }
  if (type === 'authority') {
    return {
      id: null, authority_id: null, school_id: null, semel_mosad: null, authority_code: null,
      school_required: 'no', client_type: 'authority',
      client_name: '', authority: '', school: '',
      contact_name: '', contact_role: '', phone: '', mobile: '', email: '', source_table: ''
    };
  }
  return {
    id: null, authority_id: null, school_id: null, semel_mosad: null, authority_code: null,
    school_required: 'yes', client_type: 'school',
    client_name: '', authority: '', school: '',
    contact_name: '', contact_role: '', phone: '', mobile: '', email: '', source_table: ''
  };
}

function setContactSourceFields(form, contact = {}) {
  const host = form?.querySelector('[data-pa-contact-source]');
  if (host) host.innerHTML = contactSourceInputsHtml(contact || {});
}

function resetRecipientDependentFields(form, nextClientType) {
  if (!form) return;
  const type = ['school', 'authority', 'other'].includes(text(nextClientType)) ? text(nextClientType) : 'school';
  const otherName = type === 'other' ? text(form.querySelector('[name="other_client_name"]')?.value) : '';

  ['client_authority', 'school_framework', 'contact_name', 'contact_role', 'phone', 'email'].forEach((name) => {
    const inp = form.querySelector(`input[name="${name}"]`);
    if (inp) inp.value = '';
  });
  if (type !== 'other') {
    const otherInput = form.querySelector('[name="other_client_name"]');
    if (otherInput) otherInput.value = '';
  }

  const selectionModeInput = form.querySelector('input[name="contact_selection_mode"]');
  if (selectionModeInput) selectionModeInput.value = type === 'other' ? 'other' : '';

  const card = form.querySelector('[data-pa-client-card]');
  if (card) { card.hidden = true; card.innerHTML = ''; }

  const pickerHost = form.querySelector('[data-pa-contact-picker-host]');
  if (pickerHost) pickerHost.innerHTML = '';

  const roAuth = form.querySelector('[data-pa-contact-ro-authority]');
  const roSchool = form.querySelector('[data-pa-contact-ro-school]');
  if (roAuth) roAuth.value = '';
  if (roSchool) roSchool.value = '';
  const roCtx = form.querySelector('[data-pa-contact-ro-ctx]');
  if (roCtx) roCtx.hidden = true;

  form.querySelectorAll('[data-pa-contact-manual-fields]').forEach((el) => { el.hidden = type !== 'other'; });
  const channelsFields = form.querySelector('[data-pa-contact-channels-fields]');
  if (channelsFields) channelsFields.hidden = type !== 'other';
  const channelsStatus = form.querySelector('[data-pa-contact-channels-status]');
  if (channelsStatus) { channelsStatus.hidden = true; channelsStatus.innerHTML = ''; }

  const addContactRow = form.querySelector('[data-pa-add-contact-row]');
  if (addContactRow) addContactRow.hidden = true;
  const noContactNote = form.querySelector('[data-pa-no-contact-note]');
  if (noContactNote) noContactNote.hidden = true;

  form.dataset.paSearchStep = 'authority';
  delete form.dataset.paAuthorityId;
  delete form.dataset.paAuthorityName;
  delete form.dataset.paNewClient;

  const searchFieldWrap = form.querySelector('[data-pa-client-search-field-wrap]');
  const schoolSearchPanel = form.querySelector('[data-pa-school-search-panel]');
  const results = form.querySelector('[data-pa-client-results]');
  const schoolResults = form.querySelector('[data-pa-school-results]');
  if (searchFieldWrap) searchFieldWrap.hidden = false;
  hideSchoolSearchPanel(form);
  if (results) { results.hidden = true; results.innerHTML = ''; }
  if (schoolResults) { schoolResults.hidden = true; schoolResults.innerHTML = ''; }
  const searchInput = form.querySelector('[data-pa-client-search-input]');
  const schoolSearchInput = form.querySelector('[data-pa-school-search-input]');
  if (searchInput) searchInput.value = '';
  if (schoolSearchInput) schoolSearchInput.value = '';

  const otherField = form.querySelector('[data-pa-other-client-field]');
  if (otherField) otherField.hidden = type !== 'other';

  const contactPanel = form.querySelector('[data-pa-step-panel="contact"]');
  if (contactPanel) contactPanel.hidden = type !== 'other';

  const clientFields = form.querySelector('[data-pa-client-fields]');
  if (clientFields) clientFields.hidden = true;

  const searchRow = form.querySelector('[data-pa-client-search-row]');
  if (searchRow) searchRow.hidden = false;

  setContactSourceFields(form, emptyContactSourceForRecipientType(type));
}

function stepComplete(form) {
  if (!form) return { client: false, proposal: false, activity: false, summary: false };
  const selectedType = text(form.querySelector('input[name="client_type_selector"]:checked')?.value) || 'school';
  const clientType = text(form.querySelector('input[name="contact_source_client_type"]')?.value) || selectedType;
  const authorityId = text(form.querySelector('input[name="contact_source_authority_id"]')?.value);
  const schoolId = text(form.querySelector('input[name="contact_source_school_id"]')?.value);
  const otherName = text(form.querySelector('[name="other_client_name"]')?.value);
  const schoolFramework = text(form.querySelector('[name="school_framework"]')?.value);

  let clientDone = false;
  if (clientType === 'other') {
    clientDone = Boolean(otherName);
  } else if (clientType === 'authority') {
    clientDone = Boolean(authorityId);
  } else {
    clientDone = Boolean(authorityId && schoolId);
  }

  const proposalDone = Boolean(text(form.querySelector('[name="activity_type_group"]')?.value));
  const items = proposalDone ? extractItemsFromForm(form) : [];
  const activityDone = proposalDone && items.some((item) => text(item.item_name) && (Number(proposalField(item, 'total_price', 'totalPrice')) > 0 || ((Number(proposalField(item, 'quantity', 'quantity')) || 0) * (Number(proposalField(item, 'unit_price', 'unitPrice')) || 0)) > 0));
  return { client: clientDone, proposal: proposalDone, activity: activityDone, summary: activityDone };
}

function contactSourceInputsHtml(contact = {}) {
  const source = contact || {};
  return `
    <input type="hidden" name="client_contact_ref" value="${escapeHtml(source.source_table === 'contacts_schools' ? '' : text(source.ref))}">
    <input type="hidden" name="contact_source_id" value="${escapeHtml(text(source.id))}">
    <input type="hidden" name="contact_source_authority_id" value="${escapeHtml(text(source.authority_id))}">
    <input type="hidden" name="contact_source_school_id" value="${escapeHtml(text(source.school_id))}">
    <input type="hidden" name="contact_source_semel_mosad" value="${escapeHtml(text(source.semel_mosad))}">
    <input type="hidden" name="contact_source_authority_code" value="${escapeHtml(text(source.authority_code))}">
    <input type="hidden" name="contact_source_school_required" value="${escapeHtml(text(source.school_required))}">
    <input type="hidden" name="contact_source_client_type" value="${escapeHtml(text(source.client_type))}">
    <input type="hidden" name="contact_source_client_name" value="${escapeHtml(text(source.client_name))}">
    <input type="hidden" name="contact_source_authority" value="${escapeHtml(text(source.authority))}">
    <input type="hidden" name="contact_source_school" value="${escapeHtml(text(source.school))}">
    <input type="hidden" name="contact_source_name" value="${escapeHtml(text(source.contact_name))}">
    <input type="hidden" name="contact_source_role" value="${escapeHtml(text(source.contact_role))}">
    <input type="hidden" name="contact_source_phone" value="${escapeHtml(text(source.mobile || ''))}">
    <input type="hidden" name="contact_source_mobile" value="${escapeHtml(text(source.mobile))}">
    <input type="hidden" name="contact_source_email" value="${escapeHtml(text(source.email))}">
    <input type="hidden" name="contact_source_table" value="${escapeHtml(text(source.source_table))}">`;
}

function showValidationNotice(form, errors, isPending) {
  const noticeEl = form.querySelector('[data-pa-validation-notice]');
  const errorEl = form.querySelector('[data-pa-form-error]');
  if (noticeEl && errors.length) {
    const title = isPending ? 'לפני שליחה לאישור יש להשלים:' : 'חובה למלא:';
    noticeEl.innerHTML = `<strong class="ds-pa-validation-title">${escapeHtml(title)}</strong><ul class="ds-pa-validation-list">${errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>`;
    noticeEl.hidden = false;
    noticeEl.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }
  if (errorEl) errorEl.textContent = '';
}

export function proposalTypeCardsHtml(selected, { includeSummer = true } = {}) {
  const normalizedSelected = normalizeProposalGroup(selected);
  const options = proposalGroupLookups.groups.filter((o) => (
    o.group_key !== COMBINED_INTERNAL_KEY
    && PROPOSAL_GROUP_DISPLAY_FALLBACKS[o.group_key]
    && (includeSummer || o.group_key !== 'summer')
  ));
  if (!options.length) {
    return `<div class="ds-pa-type-chips" data-pa-type-cards></div><input type="hidden" name="activity_type_group" value="${escapeHtml(normalizedSelected === COMBINED_INTERNAL_KEY ? '' : normalizedSelected)}" data-pa-type-hidden>`;
  }
  return `<div class="ds-pa-type-chips" data-pa-type-cards>
    ${options.map((opt) => {
      const isSel = normalizedSelected === opt.group_key;
      const label = PROPOSAL_GROUP_DISPLAY_FALLBACKS[opt.group_key] || clientFacingProposalTypeLabel({ activity_type_group: opt.group_key, document_type: opt.display_name });
      return `<button type="button" class="ds-pa-type-card${isSel ? ' is-selected' : ''}" data-pa-type-btn="${escapeHtml(opt.group_key)}">${escapeHtml(label)}</button>`;
    }).join('')}
  </div><input type="hidden" name="activity_type_group" value="${escapeHtml(normalizedSelected === COMBINED_INTERNAL_KEY ? '' : normalizedSelected)}" data-pa-type-hidden>`;
}

function proposalStepperHtml() {
  return '';
}

// ─── Catalog appendix attach (per proposal) ──────────────────────────────────

function includeCatalogValue(value) {
  return value === true || value === 'yes' || value === 'true' || value === 1;
}

// Catalog-attachment wording lives in Supabase template bodies; hide it in the document
// when the proposal was saved without include_catalog.
const CATALOG_ATTACH_LINE_RE = /דף\s+מידע[\s\S]*?(?:קטלוג|מגוון\s+הפעילויות)[\s\S]*?מצורף[\s\S]*?הצעה/u;

function isCatalogAttachLine(line = '') {
  const stripped = text(line).replace(/^[•\-·]\s*/, '');
  if (!stripped) return false;
  if (CATALOG_ATTACH_LINE_RE.test(stripped)) return true;
  return (/(?:קטלוג|דף\s+מידע|מגוון\s+הפעילויות|נספח)/u.test(stripped) && /מצורף/u.test(stripped)) || (/פירוט\s+מלא/u.test(stripped) && /מצורף/u.test(stripped));
}

function isProposalPricingDetailLine(line = '') {
  const stripped = text(line).replace(/^[•\-·]\s*/, '');
  if (!stripped) return false;
  return /(?:גפ״ן|גפן|מפגשים|שעות|לשעה|מחיר\s+לקבוצה|₪|\bILS\b)/u.test(stripped);
}

function stripCatalogSentences(line = '') {
  const raw = String(line || '').trim();
  if (!raw) return '';
  return raw
    .split(/(?<=[.!?׃:])\s+/u)
    .filter((part) => !isCatalogAttachLine(part))
    .join(' ')
    .trim();
}

function filterCatalogContentFromBody(body = '', includeCatalog = false) {
  if (!body) return body;
  const kept = normalizeMultilineText(body)
    .split('\n')
    .map((line) => includeCatalog ? line : stripCatalogSentences(line))
    .filter((line) => !isCatalogAttachLine(line) && !isProposalPricingDetailLine(line));
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function setCatalogAttachState(wrap, attached) {
  if (!wrap) return;
  const input = wrap.querySelector('[name="include_catalog"]');
  const statusEl = wrap.querySelector('[data-pa-catalog-status]');
  const toggleBtn = wrap.querySelector('[data-pa-catalog-toggle]');
  if (input) input.value = attached ? 'yes' : 'no';
  wrap.classList.toggle('is-attached', attached);
  if (toggleBtn) {
    toggleBtn.textContent = attached ? 'הקטלוג צורף להצעה' : 'הוספת הקטלוג להצעה';
    toggleBtn.classList.toggle('ds-btn--ghost', attached);
    toggleBtn.classList.toggle('ds-btn--primary', !attached);
    toggleBtn.setAttribute('aria-pressed', String(attached));
  }
  if (statusEl) {
    statusEl.textContent = attached
      ? '✓ הקטלוג צורף להצעה'
      : 'דף המידע / קטלוג הפעילויות יצורף למסמך בתצוגה מקדימה וב-PDF';
    statusEl.classList.toggle('is-attached', attached);
  }
}

function catalogAttachHtml(row = {}) {
  const attached = includeCatalogValue(row.include_catalog);
  return `<div class="ds-pa-catalog-attach${attached ? ' is-attached' : ''}" data-pa-catalog-attach>
    <input type="hidden" name="include_catalog" value="${attached ? 'yes' : 'no'}">
    <div class="ds-pa-catalog-attach-text">
      <strong>נספח קטלוג</strong>
      <span class="ds-pa-catalog-status${attached ? ' is-attached' : ''}" data-pa-catalog-status>${attached ? '✓ הקטלוג צורף להצעה' : 'דף המידע / קטלוג הפעילויות יצורף למסמך בתצוגה מקדימה וב-PDF'}</span>
    </div>
    <button type="button" class="ds-btn ds-btn--sm${attached ? ' ds-btn--ghost' : ' ds-btn--primary'}" data-pa-catalog-toggle aria-pressed="${attached ? 'true' : 'false'}">${attached ? 'הקטלוג צורף להצעה' : 'הוספת הקטלוג להצעה'}</button>
  </div>`;
}

function gefenCombinationChoiceHtml(row = {}, items = []) {
  const group = normalizeProposalGroup(row.activity_type_group);
  const visible = group === 'gefen' || isNextYearProposalGroup(group);
  const eligible = gefenApprovalItems(row, items).length > 0;
  const checked = visible && eligible && row.combine_gefen_approval === true;
  return `<div class="ds-pa-gefen-combination-choice" data-pa-gefen-combination-choice${visible ? '' : ' hidden'}>
    <label class="ds-pa-gefen-combination-label">
      <input type="checkbox" name="combine_gefen_approval" data-pa-combine-gefen-approval value="true"${checked ? ' checked' : ''}${eligible ? '' : ' disabled'}>
      <span>לצרף אישור כוונות להזמנה במערכת גפ״ן</span>
    </label>
    <p data-pa-gefen-combination-help>${eligible ? 'האישור יצורף כעמוד נוסף ל־PDF הסופי.' : 'ניתן לצרף את האישור רק לאחר הוספת פריט גפ״ן זכאי.'}</p>
  </div>`;
}

function formHtml(mode, row = {}, activityNameOptions = [], contactOptions = [], items = [], pricingOptions = [], state = null, contactOptionsError = '') {
  const title = mode === 'edit' ? 'עריכת הצעת מחיר' : 'יצירת הצעת מחיר';
  const normalizedActivityGroup = normalizeProposalGroup(row.activity_type_group);
  const filteredPricing = filterPricingByProposalType(pricingOptions, normalizedActivityGroup);
  const currentStatus = STATUS_OPTIONS.includes(normalizeProposalStatus(row.status)) ? normalizeProposalStatus(row.status) : 'draft';
  const initAuth = text(row.client_authority);
  const initSchool = text(row.school_framework);
  const initContact = text(row.contact_name);
  const initRole = text(row.contact_role);
  const initPhone = text(row.phone);
  const initEmail = text(row.email);
  // A persisted proposal is self-contained. Live contacts are available only to
  // the explicit selector handlers, never as an editor/document fallback.
  const initContactSource = buildContactSourceFromRow(row);
  const isLocked = !!initAuth;
  const initClientType = text(initContactSource?.client_type) || text(row.client_type) || inferProposalClientType(row);
  const initAuthorityOnly = initClientType === 'authority';
  const initOther = initClientType === 'other';
  const initSchoolId = text(initContactSource?.school_id) || text(row.school_id);
  const initAuthorityId = text(initContactSource?.authority_id) || text(row.authority_id) || null;
  const initSchoolMeta = row;
  const contactPanelVisible = initOther || (isLocked && (initAuthorityOnly ? Boolean(initAuthorityId) : Boolean(initSchoolId)));
  const channelsStatusVisible = contactPanelVisible && Boolean(initContact);
  const initPickerHtml = contactPanelVisible && !initOther ? contactPickerHtml(
    contactOptions,
    initAuth,
    initSchool,
    initContact,
    initAuthorityId,
    initAuthorityOnly ? null : (initSchoolId || null),
    initAuthorityOnly,
    initSchoolMeta
  ) : '';
  const initClientName = text(initContactSource?.client_name) || initSchool || initAuth;
  const proposalDate = mode === 'add' ? (text(row.proposal_date) || localDateInputValue()) : text(row.proposal_date);
  const hasCustomSections = proposalDocumentSections(row).length > 0;
  const rowNormalizedStatus = normalizeProposalStatus(text(row.status));
  const rowIsAlreadyApproved = rowNormalizedStatus === 'approved' || rowNormalizedStatus === 'sent' || proposalHasSavedApprovalSignature(row);
  const canApproveDirectly = canApproveProposalsAgreements(state) && !rowIsAlreadyApproved;
  const primaryActionLabel = canApproveDirectly ? 'חתום ואשר' : 'שליחה לאישור';
  const primaryActionStatus = canApproveDirectly ? 'approved' : 'pending_approval';
  const allowManualCourse = userRole(state) === 'admin';

  const initialPreviewRow = normalizeProposalAgreementRow({
    ...row,
    document_type: text(row.document_type) || 'הצעת מחיר',
    activity_type_group: normalizedActivityGroup,
    proposal_date: proposalDate
  });
  const initialTemplateSections = resolveDocumentSections(row, filterTemplateSectionsForGroup(proposalTemplateSectionsLookup, normalizedActivityGroup));
  const initialPreviewHtml = proposalPreviewBodyHtml(initialPreviewRow, items, initialTemplateSections);

  return `<form class="ds-pa-form ds-pa-form--compact pa-editor" data-pa-form data-contact-editor="${canUpdateClientContacts(state) ? 'yes' : 'no'}" data-contact-owner="${canManageClientContacts(state) ? 'yes' : 'no'}" data-pa-mode="${escapeHtml(mode)}" data-pa-id="${escapeHtml(row.id || '')}" data-pa-original-type="${escapeHtml(normalizedActivityGroup)}" data-pa-allow-manual-course="${allowManualCourse ? 'yes' : 'no'}" dir="rtl">
    <div class="pa-editor-workspace">
      <section class="pa-sidebar" aria-label="עריכת פרטי הצעת מחיר" data-pa-editor-fields>
        <div class="pa-sidebar-heading">
          <strong>${escapeHtml(title)}</strong>
          <div class="pa-editor-heading-actions no-print">
            <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-pa-cancel-form>← חזרה לתיק הלקוח</button>
            <button type="button" class="ds-btn ds-btn--sm" data-pa-save-draft>שמירת טיוטה</button>
          </div>
        </div>
    <div class="ds-pa-form-meta-panel">
      <div class="ds-pa-recipient-meta-row ds-pa-recipient-main-row" data-pa-recipient-meta-row>
        <div class="ds-pa-recipient-general"><h4 class="pa-sidebar-section-title">פרטים כלליים</h4>
          <label class="ds-pa-form-field ds-pa-recipient-date-field"><span>${escapeHtml(FIELD_LABELS.proposal_date)}</span><input class="ds-input ds-input--sm" type="date" name="proposal_date" value="${escapeHtml(proposalDate)}"></label>
          <label class="ds-pa-form-field ds-pa-recipient-domain-field"><span>תחום</span><select class="ds-input ds-input--sm" name="proposal_domain">${optionHtml('Y', row.proposal_domain || 'Y', 'Y')}${optionHtml('E', row.proposal_domain || 'Y', 'E')}</select></label>
        </div>
        ${clientTypeSelectorHtml(initClientType)}
        <div class="ds-pa-recipient-flow" data-pa-step-panel="client">
          <div class="ds-pa-client-search-block" data-pa-client-search-row>
            ${contactOptionsLoadErrorHtml(contactOptionsError)}
            ${clientSearchHtml(contactOptions, row)}
            <div class="ds-pa-other-client-section" data-pa-other-client-field${initOther ? '' : ' hidden'}><label class="ds-pa-form-field ds-pa-other-client-field"><span>שם הלקוח / חברה</span><input class="ds-input ds-input--sm" name="other_client_name" value="${escapeHtml(initOther ? (row.client_name || initSchool) : '')}" placeholder="שם הלקוח"></label></div>
          </div>
          <div data-pa-client-card${isLocked ? '' : ' hidden'}>${isLocked ? clientLockedBannerHtml(initAuth, initSchool, initContact, initRole, initPhone, initEmail, initClientName, initSchoolMeta, { clientType: initClientType, schoolId: initSchoolId, authorityCode: text(initContactSource?.authority_code) || text(row.authority_code) }) : ''}</div>
          <div class="ds-pa-client-hidden-values" data-pa-client-fields hidden>
            ${hiddenField('client_authority', row.client_authority)}
            ${hiddenField('school_framework', initOther ? '' : row.school_framework)}
          </div>
        </div>
      </div>
      <div data-pa-step-panel="contact"${contactPanelVisible ? '' : ' hidden'}>
        <h4 class="pa-sidebar-section-title">איש קשר</h4>
        <div class="ds-pa-form-grid">
          <div data-pa-contact-picker-host>${initPickerHtml}</div>
          <div class="ds-pa-form-grid ds-pa-contact-manual-fields" data-pa-contact-manual-fields hidden>
            <div data-pa-contact-ro-ctx hidden>
              <label class="ds-pa-form-field"><span>רשות</span><input type="text" class="ds-input ds-input--sm" data-pa-contact-ro-authority readonly tabindex="-1"></label>
              <label class="ds-pa-form-field"><span>בית ספר</span><input type="text" class="ds-input ds-input--sm" data-pa-contact-ro-school readonly tabindex="-1"></label>
            </div>
            <input type="hidden" name="contact_selection_mode" value="">
            ${textField('contact_name', 'שם', row.contact_name, false)}
            ${textField('contact_role', FIELD_LABELS.contact_role, normalizeContactRoleDisplay(row.contact_role), false)}
            </div>
          <div class="ds-pa-contact-channels" data-pa-contact-channels-wrap>
            <div class="ds-pa-contact-channels-status" data-pa-contact-channels-status${channelsStatusVisible ? '' : ' hidden'}>${channelsStatusVisible ? contactChannelsStatusHtml(Boolean(initEmail), Boolean(initPhone), initOther) : ''}</div>
            <div class="ds-pa-form-grid ds-pa-contact-channels-fields" data-pa-contact-channels-fields${initOther ? '' : ' hidden'}>
              ${textField('phone', FIELD_LABELS.phone, row.phone, false)}
              ${textField('email', FIELD_LABELS.email, row.email, false)}
            </div>
          </div>
          <div data-pa-add-contact-row hidden>
            <p class="ds-pa-add-contact-note" data-pa-no-contact-note hidden>לא נבחר איש קשר</p>
            <button type="button" class="ds-btn ds-btn--xs ds-btn--ghost" data-pa-add-contact-toggle>${canManageClientContacts(state) ? 'הוסף איש קשר ידנית' : 'פרטים להצעה בלבד'}</button>
          </div>
        </div>
      </div>
    </div>

    <div class="ds-pa-form-type-panel" data-pa-step-panel="proposal">
      <h4 class="pa-sidebar-section-title">פרטי ההצעה</h4>
      <div class="ds-pa-type-meta-grid">
        <div class="ds-pa-form-field">
          ${proposalTypeCardsHtml(normalizedActivityGroup, { includeSummer: mode === 'edit' || normalizedActivityGroup === 'summer' })}
        </div>
        <input type="hidden" name="document_type" value="${escapeHtml(text(row.document_type) || 'הצעת מחיר')}">
      </div>
      <div class="ds-pa-type-row">${templateIndicatorHtml(normalizedActivityGroup)}</div>
      <p class="ds-pa-template-mode ${hasCustomSections ? 'ds-pa-template-mode--custom' : ''}" data-pa-template-mode${hasCustomSections ? '' : ' hidden'}>${hasCustomSections ? 'נוסח מותאם אישית' : ''}</p>
    </div>

    <div class="ds-pa-form-activities-panel" data-pa-step-panel="activity">
      <h4 class="pa-sidebar-section-title">פעילויות ומחירים</h4>
      <div data-pa-items-host>${itemsEditorHtml(items, filteredPricing, normalizedActivityGroup, { allowManualCourse })}</div>
      <label class="ds-pa-form-field ds-pa-table-note-field" data-pa-table-note-field${isNextYearProposalGroup(normalizedActivityGroup) ? '' : ' hidden'}>
        <span>הערה מתחת לטבלה</span>
        <textarea class="ds-input ds-input--sm" name="table_note" rows="2">${escapeHtml(proposalTableNote(row))}</textarea>
      </label>
    </div>

    <div class="ds-pa-form-bottom-panel" data-pa-step-panel="summary">
      <details class="ds-pa-notes-details"${text(row.notes) ? ' open' : ''}>
        <summary class="ds-pa-notes-summary">הערות</summary>
        <label class="ds-pa-form-field ds-pa-form-field--wide"><span>${escapeHtml(FIELD_LABELS.notes)}</span><textarea class="ds-input ds-input--sm ds-pa-notes-input" name="notes" rows="3">${escapeHtml(text(row.notes))}</textarea></label>
      </details>
      ${proposalSummaryHtml(row.total_amount)}
      <div class="ds-pa-validation-notice" data-pa-validation-notice hidden></div>
      <p class="ds-pa-form-error" data-pa-form-error role="alert"></p>
    </div>
      </section>
      <section class="pa-preview" aria-label="תצוגת מסמך A4">
        <div class="pa-preview-toolbar no-print">
          <h2>תצוגה מלאה של הצעת המחיר</h2>
          <button type="button" class="ds-btn ds-btn--xs ds-btn--ghost" data-pa-preview-form>פתח לתצוגה / PDF</button>
        </div>
        <div class="pa-preview-canvas" data-pa-live-preview>
          ${initialPreviewHtml}
        </div>
      </section>
      <footer class="ds-pa-form-actions ds-pa-form-actions--workflow no-print" aria-label="פעולות סופיות להצעת המחיר">
        ${gefenCombinationChoiceHtml(initialPreviewRow, items)}
        <div class="ds-pa-form-actions-main">
          <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-pa-back-to-editor>חזרה לעריכה</button>
          <button type="button" class="ds-btn ds-btn--sm" data-pa-save-draft>שמירת טיוטה</button>
          <button type="button" class="ds-btn ds-btn--primary ds-btn--sm" data-pa-save-pending data-pa-target-status="${primaryActionStatus}">${escapeHtml(primaryActionLabel)}</button>
        </div>
      </footer>
    </div>

    <input type="hidden" name="status" data-pa-status-input value="${escapeHtml(currentStatus)}">
    <span data-pa-contact-source>${contactSourceInputsHtml(initContactSource || {})}</span>
    <div class="ds-pa-duplicate-dialog" data-pa-duplicate-dialog hidden></div>
  </form>`;
}

// ─── Drawer ───────────────────────────────────────────────────────────────────

function drawerActionButtons(row, state) {
  const status = text(row?.status) || 'draft';
  const isAdminRole = canApproveProposalsAgreements(state);
  const canManage = canManageProposalsAgreements(state);
  const buttons = [];

  const iconBtn = (attrs, title, svgInner, extraClass = '') =>
    `<button type="button" class="ds-btn ds-btn--xs ds-btn--ghost ds-pa-row-action ds-pa-row-action--icon${extraClass ? ' ' + extraClass : ''}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}" ${attrs}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${svgInner}</svg></button>`;

  const EYE   = '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>';
  const PENCIL = '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>';
  const DOC   = '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>';
  const SEND  = '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>';
  const XCIRC = '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>';
  const TRASH = '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>';
  const CHECK = '<polyline points="20 6 9 17 4 12"/>';
  const UNDO  = '<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>';
  const SENT  = '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>';
  const PRINT = '<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>';
  const CLONE = '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>';

  buttons.push(iconBtn(`data-pa-preview="${escapeHtml(row.id)}"`, isProposalSentLocked(row) ? 'צפייה במסמך שנשלח' : 'תצוגה מקדימה', EYE));

  if (isProposalEditable(row, state)) {
    buttons.push(iconBtn(`data-pa-edit-row="${escapeHtml(row.id)}"`, 'עריכה', PENCIL));
  }
  if (canManage && ['draft', 'returned_for_changes'].includes(normalizeProposalStatus(status))) {
    buttons.push(iconBtn(`data-pa-edit-document="${escapeHtml(row.id)}"`, 'עריכת מסמך', DOC));
  }
  if (canManage && ['draft', 'returned_for_changes'].includes(normalizeProposalStatus(status))) {
    buttons.push(iconBtn(`data-pa-status-action="pending_approval" data-pa-action-id="${escapeHtml(row.id)}"`, 'שליחה לאישור', SEND));
  }
  if (isAdminRole) {
    if (normalizeProposalStatus(status) === 'pending_approval') {
      buttons.push(iconBtn(`data-pa-status-action="cancelled" data-pa-action-id="${escapeHtml(row.id)}"`, 'ביטול', XCIRC));
    }
  }
  if (canDeleteProposal(row, state)) {
    buttons.push(iconBtn(`data-pa-delete-row="${escapeHtml(row.id)}"`, 'מחיקה', TRASH, 'ds-pa-row-action--danger'));
  }
  if (isAdminRole && normalizeProposalStatus(status) === 'pending_approval') {
    buttons.push(iconBtn(`data-pa-status-action="approved" data-pa-action-id="${escapeHtml(row.id)}"`, 'חתום ואשר', CHECK));
    buttons.push(iconBtn(`data-pa-status-action="returned_for_changes" data-pa-action-id="${escapeHtml(row.id)}"`, 'החזרה לתיקון', UNDO));
  }
  if (isAdminRole && normalizeProposalStatus(status) === 'approved' && !proposalHasSavedApprovalSignature(row)) {
    buttons.push(iconBtn(`data-pa-status-action="approved" data-pa-action-id="${escapeHtml(row.id)}"`, 'אשר וחתום מחדש', CHECK));
  }
  if (canTransitionProposalStatus(row, 'sent', state)) {
    buttons.push(iconBtn(`data-pa-status-action="sent" data-pa-action-id="${escapeHtml(row.id)}"`, 'סימון כנשלח', SENT));
  }
  if (canViewSentProposalPdf(row, state)) {
    buttons.push(iconBtn(`data-pa-view-final-pdf="${escapeHtml(row.id)}"`, 'צפייה ב־PDF שנשלח', EYE));
  }
  if (isGefenApprovalApplicable(row)) {
    if (text(row.gefen_approval_status) === 'generated' && text(row.gefen_approval_path)) {
      buttons.push(iconBtn(`data-pa-view-gefen-approval="${escapeHtml(row.id)}"`, `צפייה באישור גפ״ן להצעה ${text(row.quote_number)}`, EYE));
      if (canManage) buttons.push(iconBtn(`data-pa-generate-gefen-approval="${escapeHtml(row.id)}"`, `הפקה מחדש של אישור גפ״ן להצעה ${text(row.quote_number)}`, DOC));
    } else if (canManage) {
      buttons.push(iconBtn(`data-pa-generate-gefen-approval="${escapeHtml(row.id)}"`, `הפקת אישור גפ״ן להצעה ${text(row.quote_number)}`, DOC));
    }
  }
  if (canGenerateProposalPdf(row, state)) {
    buttons.push(iconBtn(`data-pa-print="${escapeHtml(row.id)}"`, 'הפקת PDF ושמירה אוטומטית', PRINT));
    buttons.push(iconBtn(`data-pa-clone-row="${escapeHtml(row.id)}"`, 'שכפול להצעה חדשה', CLONE));
  } else if (isProposalSentLocked(row) && canManageProposalsAgreements(state)) {
    buttons.push(iconBtn(`data-pa-clone-row="${escapeHtml(row.id)}"`, 'שכפול להצעה חדשה', CLONE));
  }
  return buttons.join('');
}

function drawerHtml(row, activityNameOptions = [], state = null) {
  if (!row) return `<aside class="ds-pa-drawer" data-pa-drawer hidden></aside>`;

  const hasCustomSections = Array.isArray(row.custom_document_sections) && row.custom_document_sections.length > 0;
  const customBadge = hasCustomSections
    ? `<span class="ds-pa-state-note" title="המסמך הזה כולל עריכה מותאמת אישית">מסמך מותאם</span>`
    : '';
  const drawerRowStatus = normalizeProposalStatus(text(row.status));
  const drawerHasSig = proposalHasSavedApprovalSignature(row);
  const drawerNeedsResign = drawerRowStatus === 'approved' && !drawerHasSig;
  const signatureWarning = drawerNeedsResign
    ? `<span class="ds-pa-state-note ds-pa-state-note--warn">ההצעה מאושרת אך חסרה חתימה/זמן אישור ולכן לא ניתן לסמן כנשלחה</span>`
    : '';

  const drawerClientType = inferProposalClientType(row);
  const schoolName = drawerClientType === 'other'
    ? (text(row.school_framework) || text(row.client_name) || '—')
    : (text(row.school_framework) || text(row.client_name) || '—');
  const authorityName = text(row.client_authority) || '—';
  const semelMosad = text(row.semel_mosad);
  const drawerTitle = semelMosad ? `${schoolName} · ${semelMosad}` : schoolName;
  const statusText = drawerRowStatus === 'sent'
    ? `✓ ${STATUS_LABELS.sent}`
    : (STATUS_LABELS[drawerRowStatus] || STATUS_LABELS[row.status] || text(row.status) || '—');

  const infoCell = (label, value, wide = false, options = {}) => {
    const display = text(value) || (options.emptyText || '');
    if (!display && !options.showEmpty) return '';
    return `<div class="ds-pa-info-cell${wide ? ' ds-pa-info-cell--wide' : ''}"><span class="ds-pa-info-label">${escapeHtml(label)}</span><span class="ds-pa-info-value">${escapeHtml(display || 'לא הוזן')}</span></div>`;
  };
  const metaSep = '<span class="ds-pa-drawer-meta-sep" aria-hidden="true">|</span>';
  const drawerMetaLine = [
    `<span class="ds-pa-drawer-meta-item">${escapeHtml(authorityName)}</span>`,
    `<span class="ds-pa-drawer-meta-item ds-pa-drawer-meta-item--status"><span class="ds-pa-drawer-status-text">${escapeHtml(statusText)}</span></span>`
  ].join(metaSep);

  const sourceId = text(row.contact_school_id);
  const contactCanUpdate = Boolean(sourceId) && !row.contactUnavailable && canUpdateClientContacts(state);
  const contactCard = `<form class="ds-pa-info-card ds-pa-contact-update-card" data-pa-drawer-contact-form data-pa-contact-source-id="${escapeHtml(sourceId)}" data-pa-contact-source-table="contacts_schools">
    <h4 class="ds-pa-card-title">איש קשר</h4>
    <div class="ds-pa-info-grid ds-pa-contact-view-grid">
      ${infoCell('שם', text(row.contact_name), false, { showEmpty: true })}
      ${infoCell('תפקיד', text(row.contact_role), false, { showEmpty: true })}
      <div class="ds-pa-info-cell"><span class="ds-pa-info-label">מייל</span><span class="ds-pa-info-value">${text(row.email) ? `<a href="mailto:${escapeHtml(text(row.email))}">${escapeHtml(text(row.email))}</a>` : 'לא הוזן'}</span></div>
      <div class="ds-pa-info-cell"><span class="ds-pa-info-label">${isMobilePhoneNumber(row.phone) ? 'נייד' : 'טלפון'}</span><span class="ds-pa-info-value">${text(row.phone) ? `<a href="tel:${escapeHtml(text(row.phone))}">${escapeHtml(text(row.phone))}</a>` : 'לא הוזן'}</span></div>
      ${row.mobile && row.mobile !== row.phone ? infoCell('נייד', text(row.mobile)) : ''}
    </div>
    ${contactCanUpdate ? `<details class="ds-pa-contact-edit-details"><summary>עדכון פרטי איש קשר</summary>
      <div class="ds-pa-contact-edit-grid">
        <label class="ds-pa-form-field"><span>שם איש קשר</span><input class="ds-input ds-input--sm" name="contact_name" value="${escapeHtml(text(row.contact_name))}"></label>
        <label class="ds-pa-form-field"><span>תפקיד</span><input class="ds-input ds-input--sm" name="contact_role" value="${escapeHtml(text(row.contact_role))}"></label>
        <label class="ds-pa-form-field"><span>מייל</span><input class="ds-input ds-input--sm" name="email" value="${escapeHtml(text(row.email))}"></label>
        <label class="ds-pa-form-field"><span>טלפון</span><input class="ds-input ds-input--sm" name="phone" value="${escapeHtml(text(row.phone))}"></label>
        <label class="ds-pa-form-field"><span>נייד</span><input class="ds-input ds-input--sm" name="mobile" value="${escapeHtml(text(row.mobile))}"></label>
      </div>
      <button type="submit" class="ds-btn ds-btn--sm ds-btn--primary">שמור פרטי קשר</button>
      <p class="ds-pa-contact-update-msg" data-pa-contact-update-msg></p>
    </details>` : ''}
  </form>`;

  const itemsHost = `<div class="ds-pa-drawer-items-host" data-pa-drawer-items><span class="ds-muted" style="font-size:0.8rem">טוען שורות הצעה...</span></div>`;

  const financialCard = `<div class="ds-pa-info-card ds-pa-info-card--financial-summary">
    <h4 class="ds-pa-card-title">סה״כ לתשלום</h4>
    <div class="ds-pa-total-amount">${row.total_amount != null ? `₪ ${escapeHtml(formatCurrency(row.total_amount))}` : 'לא הוזן'}</div>
  </div>`;

  const notesFields = [
    infoCell('הערת אישור', text(row.approval_note), true),
    infoCell('הערות', text(row.notes), true)
  ].filter(Boolean).join('');
  const notesCard = notesFields
    ? `<section class="ds-pa-info-card ds-pa-notes-card" data-pa-notes-card><h4 class="ds-pa-card-title">הערות</h4><div class="ds-pa-info-grid">${notesFields}</div></section>`
    : '';

  return `<aside class="ds-pa-drawer" data-pa-drawer data-pa-drawer-id="${escapeHtml(row.id)}" aria-live="polite" dir="rtl">
    <div class="ds-pa-drawer-panel">
      <header class="ds-pa-drawer-head ds-pa-drawer-head--hero">
        <div class="ds-pa-drawer-head-info">
          <h3 class="ds-pa-drawer-name ds-pa-drawer-name--hero">${escapeHtml(drawerTitle)}</h3>
          <p class="ds-pa-drawer-meta-line">${drawerMetaLine}</p>
        </div>
        <button type="button" class="ds-btn ds-btn--xs ds-btn--ghost" data-pa-close-drawer aria-label="סגירת פרטי רשומה" style="flex-shrink:0;font-size:1rem;padding:2px 8px">✕</button>
      </header>
      <div class="ds-pa-drawer-action-bar">
        <span class="ds-pa-drawer-badges">${signatureWarning ? signatureWarning : ''}${customBadge ? '&ensp;' + customBadge : ''}</span>
        <span class="ds-pa-drawer-icon-btns">${drawerActionButtons(row, state)}</span>
      </div>
      <div class="ds-pa-drawer-body">
        <div class="ds-pa-proposal-info-grid">
          <section class="ds-pa-info-card" data-pa-proposal-info-card><h4 class="ds-pa-card-title">פרטי ההצעה</h4><div class="ds-pa-info-grid">${infoCell('סוג הצעה', clientFacingProposalTypeLabel(row), false, { showEmpty: true })}${infoCell('מספר הצעה', text(row.quote_number), false, { showEmpty: true })}${infoCell('נשלח על ידי', text(row.sent_by), false, { showEmpty: true })}${infoCell('תאריך שליחה', text(row.sent_at) ? formatDateDisplay(row.sent_at) : '', false, { showEmpty: true })}${infoCell('אישור גפ״ן', isGefenApprovalApplicable(row) ? gefenApprovalStatusDisplay(row) : '—', false, { showEmpty: true })}</div></section>
          ${contactCard}
        </div>
        <section class="ds-pa-activities-wide"><h4 class="ds-pa-card-title">פעילויות ומחירים</h4>${itemsHost}<div data-proposal-activity-creator-host></div>${financialCard}</section>
        <div data-proposal-domain-routing-host></div>
        ${notesCard}
      </div>
      <p class="ds-pa-form-error" data-pa-drawer-error role="alert" style="color:#dc2626;font-size:0.8rem;padding:4px 16px 0"></p>
      <div data-pa-inline-form></div>
    </div>
  </aside>`;
}

/** Full-page proposal details for the unified client-file UI (board / client / all / archive). */
function proposalDetailViewHtml(row, activityNameOptions = [], state = null, { returnTo = 'home' } = {}) {
  const backLabel = returnTo === 'all' ? 'חזרה לכל ההצעות' : 'חזרה לתיק הלקוח';
  return `<div class="ds-pa-proposal-detail" data-pa-proposal-detail data-pa-return-to="${escapeHtml(returnTo)}" data-pa-detail-id="${escapeHtml(text(row?.id))}">
    <div class="ds-pa-proposal-detail-toolbar">
      <button type="button" class="ds-btn ds-btn--ghost" data-pa-proposal-detail-back>← ${escapeHtml(backLabel)}</button>
    </div>
    ${drawerHtml(row, activityNameOptions, state)}
  </div>`;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function dedupeById(rows) {
  const seen = new Set();
  return rows.filter((row) => {
    const key = text(row.id);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizedSemanticPart(value) {
  return text(value)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/[״"׳`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function proposalItemsForSemantic(row = {}, itemsByProposalId = {}) {
  const id = text(row?.id);
  const fromMap = id && itemsByProposalId ? itemsByProposalId[id] : null;
  if (Array.isArray(fromMap) && fromMap.length) return fromMap;
  const snapItems = row?.document_snapshot && Array.isArray(row.document_snapshot.items)
    ? row.document_snapshot.items
    : [];
  if (snapItems.length) return snapItems;
  const fromJson = parseProposalItemsJsonFallback(row);
  if (fromJson.length) return fromJson;
  return [];
}

function itemsSemanticSignature(items = []) {
  const normalized = (Array.isArray(items) ? items : []).map((item) => ([
    normalizedSemanticPart(item.item_name ?? item.itemName),
    normalizedSemanticPart(item.gefen_number ?? item.gefenNumber),
    String(Number(item.quantity) || 0),
    String(Number(item.unit_price ?? item.unitPrice) || 0),
    String(Number(item.total_price ?? item.totalPrice) || 0),
    String(Number(item.sort_order ?? item.sortOrder) || 0)
  ].join('\u001f'))).filter((line) => line.replace(/\u001f/g, '').trim()).sort();
  return normalized.join('\u001e');
}

/** Stable key for semantic duplicates (same client/school/type/date/amount/status/items). */
export function semanticDuplicateKey(row = {}, items = []) {
  const authorityId = text(row.authority_id);
  const schoolId = text(row.school_id || row.contact_school_id);
  const semel = text(row.semel_mosad);
  const authority = normalizedSemanticPart(row.client_authority || row.authority_name || row.authority);
  const school = normalizedSemanticPart(row.school_framework || row.school_name || row.school);
  const typeKey = resolveClientFacingTypeKey(row, items) || normalizedSemanticPart(row.activity_type_group);
  const date = text(row.proposal_date).slice(0, 10);
  const amount = String(Number(row.total_amount) || 0);
  const status = normalizeProposalStatus(row.status || 'draft');
  const version = String(Math.max(1, Number(row.version_number) || 1));
  const series = text(row.proposal_series_id);
  const itemSig = itemsSemanticSignature(items);
  return [
    authorityId || authority,
    schoolId || semel || school,
    typeKey,
    date,
    amount,
    status,
    series,
    version,
    itemSig
  ].join('|');
}

function semanticSoftKey(row = {}) {
  const authorityId = text(row.authority_id);
  const schoolId = text(row.school_id || row.contact_school_id);
  const semel = text(row.semel_mosad);
  const authority = normalizedSemanticPart(row.client_authority || row.authority_name || row.authority);
  const school = normalizedSemanticPart(row.school_framework || row.school_name || row.school);
  const typeKey = resolveClientFacingTypeKey(row, proposalItemsForSemantic(row)) || normalizedSemanticPart(row.activity_type_group);
  const date = text(row.proposal_date).slice(0, 10);
  const amount = String(Number(row.total_amount) || 0);
  const status = normalizeProposalStatus(row.status || 'draft');
  const version = String(Math.max(1, Number(row.version_number) || 1));
  const series = text(row.proposal_series_id);
  return [authorityId || authority, schoolId || semel || school, typeKey, date, amount, status, series, version].join('|');
}

function semanticCanonicalScore(row = {}) {
  const hasPdf = Boolean(text(row.final_pdf_path) || text(row.final_pdf_file_name));
  const hasSnapshot = Boolean(
    (row.document_snapshot && typeof row.document_snapshot === 'object')
    || text(row.document_html_snapshot)
  );
  const hasSentAt = Boolean(text(row.sent_at));
  const identityFilled = [row.contact_school_id, row.school_id, row.authority_id].filter((v) => text(v)).length;
  const updated = Date.parse(text(row.updated_at)) || 0;
  const created = Date.parse(text(row.created_at)) || 0;
  return [
    hasPdf ? 1 : 0,
    hasSnapshot ? 1 : 0,
    hasSentAt ? 1 : 0,
    identityFilled,
    updated,
    created,
    text(row.id)
  ];
}

function compareSemanticCanonical(a, b) {
  const sa = semanticCanonicalScore(a);
  const sb = semanticCanonicalScore(b);
  for (let i = 0; i < sa.length; i += 1) {
    if (sa[i] === sb[i]) continue;
    if (typeof sa[i] === 'string') return String(sb[i]).localeCompare(String(sa[i]));
    return sb[i] > sa[i] ? 1 : -1;
  }
  return 0;
}

/**
 * Display-only collapse of semantic duplicates. Does not delete rows from storage.
 * Returns { rows, duplicateIds }.
 */
export function collapseSemanticDuplicates(rows = [], itemsByProposalId = {}) {
  const list = dedupeById(Array.isArray(rows) ? rows : []);
  const softGroups = new Map();
  list.forEach((row) => {
    const soft = semanticSoftKey(row);
    if (!softGroups.has(soft)) softGroups.set(soft, []);
    softGroups.get(soft).push(row);
  });

  const kept = [];
  const duplicateIds = [];

  softGroups.forEach((group) => {
    if (group.length === 1) {
      kept.push(group[0]);
      return;
    }
    const withItems = group.map((row) => {
      const items = proposalItemsForSemantic(row, itemsByProposalId);
      return { row, items, itemSig: itemsSemanticSignature(items), fullKey: semanticDuplicateKey(row, items) };
    });
    const nonEmptySigs = [...new Set(withItems.map((entry) => entry.itemSig).filter(Boolean))];
    const buckets = new Map();
    withItems.forEach((entry) => {
      let bucketKey = entry.fullKey;
      if (!entry.itemSig && nonEmptySigs.length === 1) {
        bucketKey = semanticDuplicateKey(entry.row, withItems.find((other) => other.itemSig)?.items || []);
      } else if (!entry.itemSig && nonEmptySigs.length > 1) {
        bucketKey = `${semanticSoftKey(entry.row)}|__empty__|${text(entry.row.id)}`;
      }
      if (!buckets.has(bucketKey)) buckets.set(bucketKey, []);
      buckets.get(bucketKey).push(entry.row);
    });
    buckets.forEach((bucket) => {
      const sorted = [...bucket].sort(compareSemanticCanonical);
      kept.push(sorted[0]);
      sorted.slice(1).forEach((dup) => {
        const id = text(dup.id);
        if (id) duplicateIds.push(id);
      });
    });
  });

  return {
    rows: sortRows(kept),
    duplicateIds
  };
}

function indexProposalItemsById(data = {}) {
  const map = {};
  const push = (proposalId, item) => {
    const id = text(proposalId);
    if (!id) return;
    if (!map[id]) map[id] = [];
    map[id].push(item);
  };
  (Array.isArray(data?.proposalAgreementItems) ? data.proposalAgreementItems : []).forEach((item) => {
    push(item.proposal_agreement_id ?? item.proposalAgreementId, item);
  });
  (Array.isArray(data?.rows) ? data.rows : []).forEach((row) => {
    const id = text(row?.id);
    if (!id || map[id]?.length) return;
    const items = proposalItemsForSemantic(row, {});
    if (items.length) map[id] = items;
  });
  return map;
}

function allDisplayRows(data) {
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  const itemsByProposalId = data?._itemsByProposalId || indexProposalItemsById(data);
  return collapseSemanticDuplicates(sortRows(rows), itemsByProposalId).rows;
}

function normalizedClientPart(value) {
  return text(value)
    .normalize('NFKC')
    .trim()
    .toLocaleLowerCase('he-IL')
    .replace(/נהרייה/g, 'נהריה')
    .replace(/קריית/g, 'קרית')
    .replace(/[‐‑‒–—―−]/g, '-')
    .replace(/[׳'״"]/g, '')
    .replace(/\s+/g, ' ');
}

function clientFileKey(row = {}) {
  const authorityId = text(row.authority_id);
  const schoolId = text(row.school_id);
  const semel = text(row.semel_mosad);
  const authority = text(row.client_authority || row.authority_name || row.authority);
  const school = text(row.school_framework || row.school_name || row.school || row.contact_client_name);
  const rawType = text(row.client_type || row.contact_client_type);
  const isSchool = rawType === 'school' || Boolean(schoolId || semel || (school && normalizedClientPart(school) !== normalizedClientPart(authority)));
  if (isSchool) return `school:${schoolId || semel || `${normalizedClientPart(authority)}|${normalizedClientPart(school)}`}`;
  if (rawType === 'other') return `other:${normalizedClientPart(school || authority)}`;
  return `authority:${authorityId || normalizedClientPart(authority || school)}`;
}

function mergeClientFileIdentity(file, row = {}) {
  const authority = text(row.client_authority || row.authority_name || row.authority);
  const school = text(row.school_framework || row.school_name || row.school || row.contact_client_name);
  const type = text(row.client_type || row.contact_client_type) || (row.school_id || row.semel_mosad ? 'school' : 'authority');
  file.client_type = file.client_type || type;
  file.authority_id = file.authority_id || row.authority_id || null;
  file.school_id = file.school_id || row.school_id || null;
  file.authority = file.authority || authority;
  file.authority_code = file.authority_code || text(row.authority_code);
  file.school = file.school || (type === 'authority' ? '' : school);
  file.semel_mosad = file.semel_mosad || text(row.semel_mosad);
  file.domain = file.domain || text(row.proposal_domain || row.contact_domain);
  file.city = file.city || text(row.city);
  file.district = file.district || text(row.district);
  return file;
}

function clientContactIdentity(contact = {}) {
  return normalizedClientPart(normalizeHebrewQuoteVariants(text(contact.contact_name)));
}

function mergeDisplayedClientContact(existing = {}, candidate = {}) {
  const existingIsExplicit = text(existing.source_table) === 'contacts_schools';
  const candidateIsExplicit = text(candidate.source_table) === 'contacts_schools';
  const preferred = candidateIsExplicit && !existingIsExplicit ? candidate : existing;
  const fallback = preferred === candidate ? existing : candidate;
  return {
    ...fallback,
    ...preferred,
    contact_role: text(preferred.contact_role) || text(fallback.contact_role),
    mobile: text(preferred.mobile) || text(fallback.mobile),
    phone: text(preferred.phone) || text(fallback.phone),
    email: text(preferred.email) || text(fallback.email),
    _clientContactKey: clientContactIdentity(preferred)
  };
}

function buildClientFiles(data = {}) {
  const files = new Map();
  const ensureFile = (row) => {
    const key = clientFileKey(row);
    if (!key || key.endsWith(':')) return null;
    if (!files.has(key)) files.set(key, { key, client_type: '', authority_id: null, school_id: null, authority: '', authority_code: '', school: '', semel_mosad: '', domain: '', city: '', district: '', contacts: [], proposals: [] });
    return mergeClientFileIdentity(files.get(key), row);
  };

  (Array.isArray(data?.contactOptions) ? data.contactOptions : []).forEach((contact) => {
    if (text(contact.source_table) === 'contacts_schools') {
      const sourceId = contact.source_id ?? contact.id;
      contact = { ...contact, id: sourceId, source_id: sourceId, source_table: 'contacts_schools' };
    }
    const file = ensureFile(contact);
    if (!file || !text(contact.contact_name)) return;
    const contactKey = clientContactIdentity(contact);
    const existingIndex = file.contacts.findIndex((item) => item._clientContactKey === contactKey);
    if (existingIndex === -1) {
      file.contacts.push({ ...contact, _clientContactKey: contactKey });
    } else {
      file.contacts[existingIndex] = mergeDisplayedClientContact(file.contacts[existingIndex], contact);
    }
  });

  allDisplayRows(data).forEach((proposal) => {
    const file = ensureFile(proposal);
    if (!file) return;
    file.proposals.push(proposal);
    // List view uses saved proposal contact fields; full contacts_schools catalog loads on editor/contact actions.
    if (!text(proposal.contact_name)) return;
    const fromProposal = {
      contact_name: text(proposal.contact_name),
      contact_role: text(proposal.contact_role),
      mobile: text(proposal.phone),
      phone: text(proposal.phone),
      email: text(proposal.email),
      authority_id: proposal.authority_id,
      school_id: proposal.school_id,
      source_table: 'proposal_row',
      source_id: text(proposal.id)
    };
    const contactKey = clientContactIdentity(fromProposal);
    const existingIndex = file.contacts.findIndex((item) => item._clientContactKey === contactKey);
    if (existingIndex === -1) {
      file.contacts.push({ ...fromProposal, _clientContactKey: contactKey });
    } else {
      file.contacts[existingIndex] = mergeDisplayedClientContact(file.contacts[existingIndex], fromProposal);
    }
  });

  return Array.from(files.values()).sort((a, b) => {
    const aLabel = `${a.authority} ${a.school}`.trim();
    const bLabel = `${b.authority} ${b.school}`.trim();
    return aLabel.localeCompare(bLabel, 'he');
  });
}

function clientFileSearchText(file = {}) {
  return [
    file.authority, file.authority_code, file.school, file.semel_mosad, file.domain, file.city, file.district,
    ...(file.contacts || []).flatMap((contact) => [contact.contact_name, contact.contact_role, contact.mobile, contact.phone, contact.email])
  ].map(normalizedClientPart).filter(Boolean).join(' ');
}

function clientFileLabel(file = {}) {
  return text(file.school) || text(file.authority) || 'לקוח ללא שם';
}

function isArchivedClientProposal(row, allRows = []) {
  if (text(row?.archived_at)) return true;
  if (normalizeProposalStatus(row?.status) === 'cancelled') return true;
  const id = text(row?.id);
  if (!id) return false;
  if (allRows.some((other) => text(other?.supersedes_proposal_id) === id)) return true;
  const series = text(row?.proposal_series_id);
  if (series) {
    const siblings = allRows.filter((other) => text(other?.proposal_series_id) === series);
    const maxVersion = Math.max(0, ...siblings.map((other) => Math.max(1, Number(other?.version_number) || 1)));
    if (Math.max(1, Number(row?.version_number) || 1) < maxVersion) return true;
  }
  return false;
}

function proposalCompactCardHtml(row, { archived = false, canManage = false } = {}) {
  const status = normalizeProposalStatus(row.status);
  const version = Math.max(1, Number(row.version_number) || 1);
  const amount = row.total_amount != null ? `₪${escapeHtml(formatCurrency(row.total_amount))}` : '';
  const typeLabel = clientFacingProposalTypeLabel(row) || '—';
  const hasPdf = Boolean(text(row.final_pdf_path) || text(row.final_pdf_file_name));
  const gefenApplicable = isGefenApprovalApplicable(row);
  const gefenGenerated = text(row.gefen_approval_status) === 'generated' && Boolean(text(row.gefen_approval_path));
  return `<article class="ds-client-proposal${archived ? ' is-archived' : ''}">
    <button type="button" class="ds-client-proposal__main" data-pa-open-proposal-id="${escapeHtml(row.id)}" data-pa-return-to="client" aria-label="פתיחת הצעה">
      <span class="ds-client-proposal__icon" aria-hidden="true">📄</span>
      <span><strong>${row.quote_number ? `#${escapeHtml(row.quote_number)} · ` : ''}${escapeHtml(typeLabel)}</strong><small>${escapeHtml(formatDateDisplay(row.proposal_date || row.created_at))} · ${escapeHtml(STATUS_LABELS[status] || status)}${version > 1 ? ` · גרסה ${version}` : ''}${gefenApplicable ? ` · אישור גפ״ן: ${escapeHtml(gefenApprovalStatusDisplay(row, gefenGenerated))}` : ''}</small></span>
      ${amount ? `<b>${amount}</b>` : ''}
    </button>
    <div class="ds-client-proposal__actions">
      <button type="button" class="ds-client-proposal__version" data-pa-open-proposal-id="${escapeHtml(row.id)}" data-pa-return-to="client">צפייה</button>
      ${hasPdf ? `<button type="button" class="ds-client-proposal__version" data-pa-view-final-pdf="${escapeHtml(row.id)}" title="פתיחת PDF שמור">PDF</button>` : (!archived && canManage && normalizeProposalStatus(row.status) === 'approved' ? `<button type="button" class="ds-client-proposal__version" data-pa-print="${escapeHtml(row.id)}" title="הפקת PDF ושמירה אוטומטית">PDF</button>` : '')}
      ${gefenApplicable && gefenGenerated ? `<button type="button" class="ds-client-proposal__version" data-pa-view-gefen-approval="${escapeHtml(row.id)}">אישור גפ״ן · ${escapeHtml(text(row.quote_number))}</button>` : ''}
      ${gefenApplicable && !gefenGenerated && canManage ? `<button type="button" class="ds-client-proposal__version" data-pa-generate-gefen-approval="${escapeHtml(row.id)}">הפקת אישור · ${escapeHtml(text(row.quote_number))}</button>` : ''}
      ${!archived && canManage ? `<button type="button" class="ds-client-proposal__version" data-pa-clone-row="${escapeHtml(row.id)}" title="יצירת גרסה חדשה">גרסה חדשה</button>` : ''}
    </div>
  </article>`;
}

function clientQueueCardHtml(row) {
  const fileKey = clientFileKey(row);
  const school = text(row.school_framework) || text(row.school_name) || '';
  const authority = text(row.client_authority) || text(row.authority_name) || '';
  const typeLabel = clientFacingProposalTypeLabel(row) || '—';
  return `<button type="button" class="ds-client-queue-item" data-pa-open-proposal-id="${escapeHtml(row.id)}" data-pa-return-to="home" data-pa-client-key="${escapeHtml(fileKey)}">
    <strong>${escapeHtml(school || authority || 'לקוח ללא שם')}</strong>
    <span>${escapeHtml([authority && school ? authority : '', typeLabel, formatDateDisplay(row.proposal_date || row.created_at), row.total_amount != null ? `₪${formatCurrency(row.total_amount)}` : ''].filter(Boolean).join(' · '))}</span>
  </button>`;
}

const CLIENT_QUEUE_COLUMNS = [
  ['draft', 'טיוטות'],
  ['pending_approval', 'ממתינות לאישור'],
  ['returned_for_changes', 'הוחזרו לתיקון'],
  ['approved', 'מאושרות וממתינות לשליחה']
];

function clientFileLandingHtml(data = {}, state = {}) {
  const displayRowsList = allDisplayRows(data);
  const activeRows = displayRowsList.filter((row) => !isArchivedClientProposal(row, displayRowsList));
  const queues = CLIENT_QUEUE_COLUMNS.map(([status, label]) => {
    const rows = activeRows.filter((row) => normalizeProposalStatus(row.status) === status);
    return `<section class="ds-client-queue"><header><span>${escapeHtml(label)}</span><b>${rows.length}</b></header><div>${rows.length ? rows.map(clientQueueCardHtml).join('') : '<p>אין הצעות</p>'}</div></section>`;
  }).join('');
  const canManage = canManageProposalsAgreements(state);
  const hasMore = Boolean(data?._hasMore);
  const pagingBusy = Boolean(data?._pagingInFlight);
  return `<div class="ds-client-home" data-pa-client-home>
    <div class="ds-client-toolbar">
      <button type="button" class="ds-btn ds-client-toolbar-button ds-btn--primary" data-pa-client-add-proposal title="יצירת הצעת מחיר חדשה">+ הצעה חדשה</button>
      <button type="button" class="ds-btn ds-client-toolbar-button ds-btn--ghost" data-pa-client-all-proposals>כל ההצעות</button>
      <label class="ds-client-search"><input class="ds-input" data-pa-client-search aria-label="חיפוש לפי פרטי לקוח" placeholder="חיפוש לפי רשות, בית ספר, סמל מוסד, איש קשר, נייד או דוא״ל" autocomplete="off"></label>
    </div>
    <div class="ds-client-search-results" data-pa-client-search-results hidden></div>
    <div class="ds-client-queues" data-pa-client-queues>${queues}</div>
    ${hasMore ? `<div class="ds-client-load-more" data-pa-load-more-wrap><button type="button" class="ds-btn ds-btn--ghost" data-pa-load-more-proposals ${pagingBusy ? 'disabled' : ''}>${pagingBusy ? 'טוען…' : 'הצגת תיקים נוספים'}</button></div>` : ''}
  </div>`;
}

function clientSearchResultsHtml(files, query) {
  const needle = normalizedClientPart(query);
  if (!needle) return '';
  const matches = files.filter((file) => clientFileSearchText(file).includes(needle)).slice(0, 30);
  if (!matches.length) return '<p class="ds-client-search-empty">לא נמצא תיק לקוח מתאים</p>';
  return matches.map((file) => {
    const isSchool = file.client_type === 'school' || Boolean(file.school_id || file.semel_mosad);
    const meta = [
      !isSchool ? 'רשות' : (file.authority && file.authority !== clientFileLabel(file) ? file.authority : ''),
      !isSchool
        ? (file.authority_code ? `סמל רשות ${file.authority_code}` : '')
        : (file.semel_mosad ? `סמל מוסד ${file.semel_mosad}` : ''),
      file.contacts.length ? `${file.contacts.length} אנשי קשר` : ''
    ].filter(Boolean);
    return `<button type="button" class="ds-client-search-result" data-pa-open-client="${escapeHtml(file.key)}">
      <strong>${escapeHtml(clientFileLabel(file))}</strong>
      <span>${escapeHtml(meta.join(' · '))}</span>
    </button>`;
  }).join('');
}

function filterClientFilesLocally(files, query) {
  const needle = normalizedClientPart(query);
  if (!needle) return Array.isArray(files) ? files : [];
  return (Array.isArray(files) ? files : []).filter((file) => clientFileSearchText(file).includes(needle));
}

function clientContactsHtml(file = {}, canManage = false, canEdit = false) {
  if (file.pendingDirectory) return '<p>רשימת אנשי הקשר אינה זמינה כרגע.</p>';
  if (!file.contacts.length) return '<p class="ds-client-empty">לא הוגדרו אנשי קשר לתיק זה.</p>';
  return file.contacts.map((contact, index) => {
    const name = text(contact.contact_name) || 'איש קשר';
    const role = clientInvoiceRecipientRole(contact.contact_role, contact.invoice_recipient);
    const phone = contactPhonePresentation(contact);
    const email = text(contact.email);
    const billingEmail = text(contact.invoice_recipient_email);
    const additionalBillingEmail = contact.invoice_recipient && billingEmail && billingEmail.toLowerCase() !== email.toLowerCase();
    const linked = contact.linked_id && file.contacts.some(c=>c.ref==='contacts_schools:'+contact.linked_id);
    return `${linked?'<details><summary>פרטי מקבל חשבון עסקה מקושר</summary>':''}<article data-pa-mobile-policy-decorated="yes" class="ds-client-contact"${contact.invoice_recipient ? ' data-pa-invoice-recipient' : ''}>
    <div class="ds-client-contact__identity"><strong>${escapeHtml(name)}</strong><span>${escapeHtml(role)}</span>
    <small>${escapeHtml(sourceLabels[contact.source_table])} · ${escapeHtml(contact.source_id)}</small></div>
    <div class="ds-client-contact__channels">${phone.value ? `<span>${escapeHtml(phone.label)}: <a href="tel:${escapeHtml(phone.value)}">${escapeHtml(phone.value)}</a></span>` : '<span>אין טלפון</span>'}${email ? `<a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>` : '<span>אין דוא״ל</span>'}${additionalBillingEmail ? `<span>דוא״ל לחשבון עסקה: <a href="mailto:${escapeHtml(billingEmail)}">${escapeHtml(billingEmail)}</a></span>` : ''}</div>
    ${allChannels(contact).filter(x=>x!==phone.value && x!==email).map(x=>`<span dir="ltr">${escapeHtml(x)}</span>`).join('')}
    ${canManage || canEdit ? `<div class="ds-client-contact__actions">
    ${canManage && file.contacts.length > 1 ? `<button type="button" data-contact-primary="${escapeHtml(contact.ref)}">איחוד</button>` : ''}${canEdit ? `<button type="button" data-pa-client-edit-contact="${escapeHtml(contact.ref)}" title="עריכת איש קשר" aria-label="עריכת איש קשר">✎</button>` : ''}
    ${canManage ? `<button type="button" data-pa-client-delete-contact="${escapeHtml(contact.ref)}" title="הסרת איש קשר" aria-label="הסרת איש קשר">🗑</button>` : ''}</div>` : ''}
  </article>${linked?'</details>':''}`;
  }).join('');
}

function selectedClientFileHtml(file, state = {}) {
  const canManage = canManageProposalsAgreements(state);
  const proposals = collapseSemanticDuplicates(dedupeById(file.proposals || []), {}).rows;
  const current = proposals.filter((row) => !isArchivedClientProposal(row, proposals));
  const archive = proposals.filter((row) => isArchivedClientProposal(row, proposals));
  const isSchool = file.client_type === 'school' || Boolean(file.school_id || file.semel_mosad);
  const identifier = isSchool
    ? (file.semel_mosad ? { label: 'סמל מוסד', value: file.semel_mosad } : null)
    : (file.client_type === 'authority' && file.authority_code ? { label: 'סמל רשות', value: file.authority_code } : null);
  return `<div class="ds-client-file" data-pa-client-file="${escapeHtml(file.key)}">
    <button type="button" class="ds-client-file__close" data-pa-client-close aria-label="סגירת תיק לקוח">✕</button>
    <div class="ds-client-file__contacts-column">
      <section class="ds-client-file__identity">
      <h2 class="ds-client-file__title">${escapeHtml(file.school || file.authority || 'לקוח ללא שם')}</h2>
      <p><span>רשות</span><strong>${escapeHtml(file.authority || 'לא הוגדרה')}</strong></p>
      <p><span>תחום</span><strong>${escapeHtml(file.domain || 'לא הוגדר')}</strong></p>
      ${file.school ? `<p><span>בית ספר</span><strong>${escapeHtml(file.school)}</strong></p>` : ''}
      ${identifier ? `<p><span>${identifier.label}</span><strong>${escapeHtml(identifier.value)}</strong></p>` : ''}
      <div class="ds-client-file__contacts-head"><h3>אנשי קשר</h3>${canCreateClientContacts(state) ? '<button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-pa-client-add-contact>＋ איש קשר</button>' : ''}</div>
      <div class="ds-client-contacts">${clientContactsHtml(file, canManageClientContacts(state), canUpdateClientContacts(state))}</div>
      </section>
      ${canManageClientContacts(state) && file.archive?.length ? `<details><summary>ארכיון אנשי קשר (${file.archive.length})</summary>
      ${file.archive.map(c=>`<p>${escapeHtml(c.contact_name)} · ${escapeHtml(sourceLabels[c.source_table])} <button type="button" data-contact-restore="${escapeHtml(c.ref)}">שחזור</button></p>`).join('')}</details>` : ''}
      ${externalClientDocumentsHtml(canManage)}
    </div>
    <aside class="ds-client-file__proposals">
      <div class="ds-client-file__proposals-head"><h3>הצעות עדכניות</h3><button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-pa-client-add-proposal>+ הצעה חדשה</button></div>
      <div>${current.length ? current.map((row) => proposalCompactCardHtml(row, { canManage })).join('') : '<p class="ds-client-empty">אין הצעות עדכניות</p>'}</div>
      <hr>
      <details class="ds-client-archive"><summary>ארכיון הצעות מחיר — ${archive.length}</summary><div>${archive.length ? archive.map((row) => proposalCompactCardHtml(row, { archived: true, canManage })).join('') : '<p class="ds-client-empty">הארכיון ריק</p>'}</div></details>
    </aside>
  </div>`;
}

function clientContactEditorHtml(file, contact = {}, index = -1) {
  const contactId = contact.source_id ?? contact.id ?? '';
  return `<div class="ds-client-contact-modal" data-pa-client-contact-modal role="dialog" aria-modal="true" aria-label="${index >= 0 ? 'עריכת' : 'הוספת'} איש קשר">
    <form class="ds-client-contact-form" data-pa-client-contact-form data-source-ref="${escapeHtml(contact.ref || '')}" data-pa-contact-index="${index}" data-pa-contact-id="${escapeHtml(contactId)}">
      <button type="button" class="ds-client-file__close" data-pa-client-contact-close aria-label="סגירה">✕</button>
      <h3>${index >= 0 ? 'עריכת' : 'הוספת'} איש קשר</h3>
      <label>שם מלא<input class="ds-input" name="contact_name" required value="${escapeHtml(contact.contact_name || '')}"></label>
      <label>תפקיד<input class="ds-input" name="contact_role" value="${escapeHtml(contact.contact_role || '')}"></label>
      <label>טלפון / נייד<input class="ds-input" name="mobile" value="${escapeHtml(contact.mobile || '')}"></label>
      <label>טלפון נוסף<input class="ds-input" name="phone" value="${escapeHtml(contact.phone || '')}"></label>
      <label>מייל ראשי<input class="ds-input" type="email" name="email" value="${escapeHtml(contact.email || '')}"></label>
      ${contact.source_table === 'contacts_schools' ? '<label>הוספת כתובות מייל (מופרדות בפסיקים)<input class="ds-input" type="email" multiple name="additional_emails"></label>' : ''}
      <p data-pa-client-contact-error role="alert"></p>
      <div><button type="submit" class="ds-btn ds-btn--primary">שמירה</button><button type="button" class="ds-btn" data-pa-client-contact-close>ביטול</button></div>
    </form>
  </div>`;
}

function rowsForProposalListView(data, listView = 'records') {
  return allDisplayRows(data).filter((row) => {
    const isSent = normalizeProposalStatus(row.status) === 'sent';
    return listView === 'sent' ? isSent : !isSent;
  });
}

function displayRows(data, filters = {}, listView = 'records') {
  return rowsForProposalListView(data, listView).filter((row) => rowMatches(row, filters));
}

function currentFilters(root) {
  return {
    q:                   root.querySelector('[data-pa-search]')?.value || '',
    activity_type_group: root.querySelector('[data-pa-filter="activity_type_group"]')?.value || '',
    status:              root.querySelector('[data-pa-filter="status"]')?.value || '',
    proposal_domain:     root.querySelector('[data-pa-filter="proposal_domain"]')?.value || '',
    client_authority:    root.querySelector('[data-pa-filter="client_authority"]')?.value || '',
    school_framework:    root.querySelector('[data-pa-filter="school_framework"]')?.value || '',
    date_from:           root.querySelector('[data-pa-filter="date_from"]')?.value || '',
    date_to:             root.querySelector('[data-pa-filter="date_to"]')?.value || ''
  };
}

function activeFilters(filters = {}) {
  return [
    text(filters.q) ? { key: 'q', label: 'חיפוש', value: text(filters.q) } : null,
    text(filters.client_authority) ? { key: 'client_authority', label: 'רשות', value: text(filters.client_authority) } : null,
    text(filters.school_framework) ? { key: 'school_framework', label: 'בית ספר / גוף', value: text(filters.school_framework) } : null,
    text(filters.activity_type_group) ? { key: 'activity_type_group', label: 'סוג הצעה', value: proposalGroupDisplayName(filters.activity_type_group) } : null,
    text(filters.status) ? { key: 'status', label: 'סטטוס', value: STATUS_LABELS[normalizeProposalStatus(filters.status)] || filters.status } : null,
    text(filters.proposal_domain) ? { key: 'proposal_domain', label: 'תחום', value: filters.proposal_domain } : null,
    text(filters.date_from) ? { key: 'date_from', label: 'מתאריך', value: formatDateDisplay(filters.date_from) } : null,
    text(filters.date_to) ? { key: 'date_to', label: 'עד תאריך', value: formatDateDisplay(filters.date_to) } : null
  ].filter(Boolean);
}

function activeFiltersHtml(filters = {}) {
  const chips = activeFilters(filters);
  if (!chips.length) {
    return '<div class="ds-pa-active-filters" data-pa-active-filters hidden></div>';
  }
  const chipsHtml = chips.map((chip) => `<span class="ds-pa-active-filter-chip" data-pa-active-filter="${escapeHtml(chip.key)}"><strong>${escapeHtml(chip.label)}:</strong> ${escapeHtml(chip.value)}</span>`).join('');
  return `
    <div class="ds-pa-active-filters" data-pa-active-filters aria-live="polite">
      <span class="ds-pa-active-filters-label">פילטרים פעילים:</span>
      <span class="ds-pa-active-filter-chips" data-pa-active-filter-chips>${chipsHtml}</span>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-pa-clear-filters>נקה סינון</button>
    </div>`;
}

function filteredOutMessageHtml(totalRows) {
  if (!(Number(totalRows) > 0)) return '';
  return `
    <div class="ds-pa-filtered-empty" data-pa-filtered-empty role="status">
      <p>יש הצעות במערכת אך הן מוסתרות בגלל סינון פעיל</p>
      <button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-pa-clear-filters>נקה סינון</button>
    </div>`;
}

export function updateProposalsAgreementsTableOnly(root, rows, state, options = {}) {
  const body = root?.querySelector('[data-pa-table-body]');
  const counter = root?.querySelector('[data-pa-results-count]');
  const totalCounter = root?.querySelector('[data-pa-total-count]');
  const activeHost = root?.querySelector('[data-pa-active-filters]');
  const emptyHost = root?.querySelector('[data-pa-filtered-empty-host]');
  const tableRegion = root?.querySelector('[data-pa-table-region]');
  const totalRows = Number(options.totalRows ?? rows.length);
  if (body) body.innerHTML = proposalsAgreementsTableRowsHtml(rows, state);
  if (counter) counter.textContent = String(rows.length);
  if (totalCounter) totalCounter.textContent = String(totalRows);
  if (activeHost) activeHost.outerHTML = activeFiltersHtml(options.filters || {});
  if (emptyHost) emptyHost.innerHTML = rows.length === 0 && totalRows > 0 ? filteredOutMessageHtml(totalRows) : '';
  if (tableRegion) {
    let moreHost = tableRegion.querySelector('[data-pa-load-more-wrap]');
    if (options.hasMore) {
      if (!moreHost) {
        moreHost = document.createElement('div');
        moreHost.className = 'ds-pa-load-more';
        moreHost.dataset.paLoadMoreWrap = 'true';
        tableRegion.appendChild(moreHost);
      }
      moreHost.hidden = false;
      moreHost.innerHTML = `<button type="button" class="ds-btn ds-btn--ghost" data-pa-load-more-proposals ${options.pagingBusy ? 'disabled' : ''}>${options.pagingBusy ? 'טוען…' : 'הצגת תיקים נוספים'}</button>`;
    } else if (moreHost) {
      moreHost.remove();
    }
  }
}

function updateProposalListTabCounts(root, data) {
  ['records', 'sent'].forEach((listView) => {
    const count = root?.querySelector(`[data-pa-tab-count="${listView}"]`);
    if (count) count.textContent = String(rowsForProposalListView(data, listView).length);
  });
}



function setDocumentEditMode(root, enabled) {
  const drawer = root?.querySelector('[data-pa-drawer]');
  const panel = drawer?.querySelector('.ds-pa-drawer-panel');
  if (!drawer || !panel) return;
  drawer.classList.toggle('is-doc-editing', !!enabled);
  panel.classList.toggle('is-doc-editing', !!enabled);
}

function payloadFromForm(form) {
  const formData = new FormData(form);
  const payload = {};
  FORM_FIELDS.forEach((key) => {
    if (key === 'activity_names') {
      const values = formData.getAll(key).map(text).filter(Boolean);
      payload[key] = Array.from(new Set(values));
      return;
    }
    payload[key] = text(formData.get(key));
  });
  payload.status = text(formData.get('status')) || 'draft';
  // Mirror the legacy phone/email fields into contact_phone/contact_email so both
  // column sets stay in sync without introducing a second source of truth in the form.
  payload.contact_phone = payload.phone;
  payload.contact_email = payload.email;
  payload.document_type = 'הצעת מחיר';
  payload.include_catalog = false;
  payload.activity_type_group = normalizeProposalGroup(payload.activity_type_group);
  if (isTourProposalGroup(payload.activity_type_group)) {
    payload.activity_type_group = 'tour';
  }
  const tableNoteSection = isNextYearProposalGroup(payload.activity_type_group)
    ? proposalTableNoteSection(formData.get('table_note'))
    : null;
  payload.custom_document_sections = tableNoteSection ? [tableNoteSection] : [];
  const items = filterItemsByProposalType(extractItemsFromForm(form), payload.activity_type_group);
  const combineInput = form.querySelector('[data-pa-combine-gefen-approval]');
  payload.combine_gefen_approval = Boolean(combineInput?.checked)
    && (payload.activity_type_group === 'gefen' || isNextYearProposalGroup(payload.activity_type_group))
    && gefenApprovalItems(payload, items).length > 0;
  const subtotal = items.reduce((s, i) => s + Math.max(Number(proposalField(i, 'total_price', 'totalPrice')) || ((Number(proposalField(i, 'quantity', 'quantity')) || 0) * (Number(proposalField(i, 'unit_price', 'unitPrice')) || 0)), 0), 0);
  const discountType = text(form.querySelector('[data-pa-discount-type]')?.value) || 'amount';
  const discountValue = Number(form.querySelector('[data-pa-discount-value]')?.value) || 0;
  const discountAmount = discountType === 'percent' ? subtotal * (Math.min(discountValue, 100) / 100) : Math.min(discountValue, subtotal);
  if (discountAmount > 0) {
    items.push({
      activity_no: '', pricing_activity_no: '', pricing_option_key: '', item_name: 'הנחה', item_type: '',
      gefen_number: '', meetings_count: null, hours_count: null, quantity: 1, unit_duration: '',
      unit_price: -Number(discountAmount.toFixed(2)), hourly_price: null, total_price: -Number(discountAmount.toFixed(2)),
      description: text(form.querySelector('[data-pa-discount-note]')?.value), proposal_group: normalizeProposalGroup(payload.activity_type_group),
      sort_order: items.length, proposal_display_mode: 'single', source_pricing_key: '', selected_bundle_items: []
    });
  }
  const itemNames = Array.from(new Set(items.map((i) => text(i.item_name)).filter((name) => name && name !== 'הנחה')));
  if (itemNames.length) payload.activity_names = itemNames;
  payload.total_amount = items.reduce((s, i) => s + (Number(proposalField(i, 'total_price', 'totalPrice')) || ((Number(proposalField(i, 'quantity', 'quantity')) || 0) * (Number(proposalField(i, 'unit_price', 'unitPrice')) || 0))), 0) || null;
  payload._items = items;
  const selectedClientType = text(formData.get('client_type_selector')) || text(formData.get('contact_source_client_type')) || (text(formData.get('contact_source_school_id')) ? 'school' : 'authority');
  payload.client_type = ['school', 'authority', 'other'].includes(selectedClientType) ? selectedClientType : 'school';
  payload.authority_code = text(formData.get('contact_source_authority_code'));
  if (payload.client_type === 'other') {
    const otherClientName = text(formData.get('other_client_name'));
    payload.school_framework = '';
    payload.client_authority = text(formData.get('contact_source_authority'));
    payload.client_name = otherClientName;
    payload.other_client_name = otherClientName;
    payload.authority_id = text(formData.get('contact_source_authority_id')) || null;
    payload.school_id = null;
    payload.contact_school_id = null;
    payload.semel_mosad = null;
    payload._school_required = 'no';
  } else {
    payload.authority_id = text(formData.get('contact_source_authority_id')) || null;
    payload.semel_mosad = text(formData.get('contact_source_semel_mosad')) || null;
    const schoolRequired = text(formData.get('contact_source_school_required'));
    payload._school_required = schoolRequired === 'no' ? 'no' : 'yes';
    const isAuthorityOnlyPayload = payload.client_type === 'authority' || payload.client_type === 'other';
    payload.school_id = isAuthorityOnlyPayload ? null : (text(formData.get('contact_source_school_id')) || null);
    payload.contact_school_id = text(formData.get('contact_source_table')) === 'contacts_schools'
      ? text(formData.get('contact_source_id')) || null : null;
  }
  payload.client_contact_ref = payload.contact_school_id ? null : text(formData.get('client_contact_ref')) || null;
  payload._contact_selection_mode = text(formData.get('contact_selection_mode'));
  payload._contact_original = {
    id:           text(formData.get('contact_source_id')),
    source_table: text(formData.get('contact_source_table')),
    client_type:  payload.client_type,
    authority_id: text(formData.get('contact_source_authority_id')) || null,
    school_id:    text(formData.get('contact_source_school_id')) || null,
    semel_mosad:  text(formData.get('contact_source_semel_mosad')) || null,
    authority_code: text(formData.get('contact_source_authority_code')) || null,
    client_name:  text(formData.get('contact_source_client_name')),
    authority:    text(formData.get('contact_source_authority')),
    school:       text(formData.get('contact_source_school')),
    contact_name: text(formData.get('contact_source_name')),
    contact_role: text(formData.get('contact_source_role')),
    phone:        text(formData.get('contact_source_phone')),
    mobile:       text(formData.get('contact_source_mobile')),
    email:        text(formData.get('contact_source_email'))
  };
  return payload;
}

const PROPOSAL_APPROVAL_STEP_TIMEOUT_MS = 15000;

export async function settleProposalApprovalStep(operation, stepLabel, options = {}) {
  const timeoutMs = Number(options.timeoutMs) || PROPOSAL_APPROVAL_STEP_TIMEOUT_MS;
  let timer;
  try {
    const result = await Promise.race([
      Promise.resolve().then(typeof operation === 'function' ? operation : () => operation),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${stepLabel} לא הושלם בזמן. ניתן לנסות שוב ללא יצירת הצעה כפולה.`)), timeoutMs);
      })
    ]);
    if (!result || result.ok === false) {
      throw new Error(text(result?.error?.message || result?.message) || `${stepLabel} נכשל. ניתן לנסות שוב.`);
    }
    return result;
  } finally {
    clearTimeout(timer);
  }
}

function proposalSubmissionId(form) {
  if (text(form?.dataset?.paSubmissionId)) return text(form.dataset.paSubmissionId);
  const generated = globalThis.crypto?.randomUUID?.()
    || `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, '0').slice(-12)}`;
  if (form?.dataset) form.dataset.paSubmissionId = generated;
  return generated;
}

export async function runProposalApprovalSubmission({ saveProposal, saveItems, updateStatus, items = [], timeoutOptions = {} }) {
  const invalidItemIndex = (Array.isArray(items) ? items : []).findIndex((item) => !text(item?.item_name ?? item?.itemName));
  if (invalidItemIndex >= 0) {
    throw new Error(`חסר שם פעילות בשורה ${invalidItemIndex + 1}. יש לבחור פעילות לפני שמירת ההצעה.`);
  }
  const proposalResult = await settleProposalApprovalStep(saveProposal, 'שמירת ההצעה', timeoutOptions);
  const savedId = text(proposalResult?.row?.id);
  if (!savedId) throw new Error('שמירת ההצעה לא החזירה מזהה. לא בוצעה שליחה לאישור.');
  await settleProposalApprovalStep(() => saveItems(savedId, items), 'שמירת פריטי ההצעה', timeoutOptions);
  const statusResult = await settleProposalApprovalStep(() => updateStatus(savedId, 'pending_approval'), 'שליחת ההצעה לאישור', timeoutOptions);
  return { proposalResult, statusResult, savedId };
}

export function createProposalApprovalSubmissionRunner() {
  let active = null;
  return {
    run(options) {
      if (active) return active;
      active = runProposalApprovalSubmission(options).finally(() => { active = null; });
      return active;
    },
    isActive: () => Boolean(active)
  };
}

function proposalItemHasCatalogIdentity(item = {}) {
  return Boolean(
    text(item.source_pricing_key || item.sourcePricingKey) ||
    text(item.pricing_key || item.pricingKey) ||
    text(item.pricing_option_key || item.pricingOptionKey) ||
    text(item.activity_no || item.activityNo || item.pricing_activity_no || item.pricingActivityNo) ||
    text(item.list_id || item.listId)
  );
}

function isManualCourseWithoutGefen(item = {}) {
  return Boolean(text(item.item_name || item.itemName))
    && !text(item.gefen_number || item.gefenNumber)
    && !proposalItemHasCatalogIdentity(item);
}

function shouldValidateManualCourseGefenForItem(item = {}, fallbackGroup = '') {
  const itemGroup = text(item.proposal_group || item.proposalGroup || item.activity_type_group || item.activityTypeGroup);
  return isNextYearProposalGroup(itemGroup || fallbackGroup);
}

function validatePayload(payload, statusOverride, options = {}) {
  const targetStatus = statusOverride || payload.status || 'draft';
  const requiresCompleteProposal = targetStatus === 'sent' || targetStatus === 'pending_approval' || targetStatus === 'approved';
  const clientType = text(payload.client_type) || 'school';
  const isOtherProposal = clientType === 'other';
  const isAuthorityOnlyProposal = clientType === 'authority';
  const baseRequiredFields = requiresCompleteProposal ? REQUIRED_FIELDS_PENDING : REQUIRED_FIELDS_DRAFT;
  const requiredFields = baseRequiredFields;
  const missing = requiredFields.filter((key) => !text(payload[key]));
  const errors = missing.map((key) => FIELD_LABELS[key] || key);
  if (isOtherProposal && !text(payload.client_name || payload.school_framework)) {
    errors.push('שם הלקוח');
  }
  if (!text(payload.authority_id)) {
    errors.push('יש לבחור רשות מתוך רשימת הרשויות.');
  }
  if (!isOtherProposal) {
    if (!text(payload.school_id) && !isAuthorityOnlyProposal) {
      errors.push('יש לבחור בית ספר מתוך רשימת בתי הספר של הרשות.');
    }
  }
  const hasManualContact = Boolean(text(payload.contact_name) || text(payload.contact_role) || text(payload.phone) || text(payload.email));
  const isOtherContact = text(payload._contact_selection_mode) === 'other';
  if (isOtherContact && !text(payload.contact_name)) {
    errors.push('יש להזין שם איש קשר חדש.');
  }
  if (hasManualContact && !text(payload.contact_school_id)) {
    if (!text(payload.authority_id) || (!isOtherProposal && !isAuthorityOnlyProposal && !text(payload.school_id))) {
      errors.push('ניתן להוסיף איש קשר רק לאחר בחירת רשות ובית ספר.');
    }
  }

  if (requiresCompleteProposal) {
    const grp = normalizeProposalGroup(payload.activity_type_group);
    const items = filterItemsByProposalType(Array.isArray(payload._items) ? payload._items : [], grp);
    if (!items.length) errors.push('לפחות שורת הצעה אחת רלוונטית לסוג ההצעה');
    const invalidItem = items.find((i) => !text(i.item_name));
    if (invalidItem) errors.push('שם פעילות בכל שורה');
    if (!payload.total_amount) errors.push('סה״כ כללי');
    if (isCombinedProposalGroup(grp)) {
      const missingGroup = items.find((i) => !text(i.proposal_group));
      if (missingGroup) errors.push('שיוך קבוצה בכל שורה');
    }
    if (options.canAddManualCourseWithoutGefen === false) {
      const manualCourseWithoutGefen = items.find((item) => shouldValidateManualCourseGefenForItem(item, grp) && isManualCourseWithoutGefen(item));
      if (manualCourseWithoutGefen) errors.push('רק מנהל מערכת יכול להוסיף קורס חדש שאינו מהרשימה וללא מספר גפ״ן.');
    }
  }

  return errors;
}

export function mergeProposalAgreementRow(existingRow = {}, savedRow = {}) {
  return normalizeProposalAgreementRow({ ...existingRow, ...savedRow });
}

function replaceLocalRow(data, savedRow) {
  const rows = Array.isArray(data.rows) ? data.rows : [];
  const savedId = text(savedRow?.id);
  const idx = rows.findIndex((row) => text(row.id) === savedId);
  const normalized = mergeProposalAgreementRow(idx >= 0 ? rows[idx] : {}, savedRow);
  if (idx >= 0) rows[idx] = normalized;
  else rows.unshift(normalized);
  data.rows = dedupeById(sortRows(rows.map(normalizeProposalAgreementRow)));
  notifyPendingProposalsNav(data.rows);
}

// ─── Catalog appendix PDF planning ─────────────────────────────────────────

function buildProposalCatalogAppendixPlan(items) {
  return { entries: proposalCourseCatalogPdfEntries(items), skipped: [] };
}

function buildProposalCatalogEntryDetails(items) {
  return proposalCourseCatalogPdfEntries(items).filter((entry) => !entry.missing);
}

export function buildProposalCatalogEntries(items) {
  return proposalCourseCatalogPdfEntries(items).filter((entry) => !entry.missing).map((entry) => entry.url);
}

const CATALOG_APPENDICES_DIR = 'catalog/appendices/';
const CATALOG_PDF_FILES = Object.freeze({
  workshops: `${CATALOG_APPENDICES_DIR}workshop.pdf`,
  tours: `${CATALOG_APPENDICES_DIR}tour.pdf`
});

function cleanCourseCatalogIdentifier(value = '') {
  return text(value).replace(/^cat-/i, '').replace(/\.pdf$/i, '').replace(/^course-/i, '').trim().replace(/\/$/, '');
}

function courseCatalogPdfId(item = {}) {
  const gefen = cleanCourseCatalogIdentifier(item.gefen_number || item.catalog_gefen || item.gefen);
  return /^\d{3,}$/.test(gefen) ? gefen : '';
}

function proposalStaticCatalogPdfKinds(row = {}, items = []) {
  const kinds = new Set();
  const groupText = groupKindText(row.activity_type_group);
  const sourceItems = Array.isArray(items) ? items : [];
  if (isCombinedProposalGroup(row.activity_type_group)) {
    const groups = includedProposalGroups(row.activity_type_group);
    groups.forEach((groupKey) => {
      const kindText = groupKindText(groupKey);
      if (isWorkshopKindText(kindText) || isSummerKindText(kindText)) kinds.add('workshops');
      if (isCourseKindText(kindText)) kinds.add('courses');
      if (/סיור|tour/.test(kindText)) kinds.add('tours');
    });
  }
  if (isSummerKindText(groupText) || isWorkshopKindText(groupText)) kinds.add('workshops');
  if (isCourseKindText(groupText)) kinds.add('courses');
  if (/סיור|tour/.test(groupText)) kinds.add('tours');
  sourceItems.forEach((item) => {
    const kindText = itemKindText(item);
    const catalogKind = itemCatalogKind(item);
    if (catalogKind === 'workshop' || catalogKind === 'summer' || isWorkshopKindText(kindText) || isSummerKindText(kindText)) kinds.add('workshops');
    if (catalogKind === 'course' || isCourseKindText(kindText)) kinds.add('courses');
    if (/סיור|tour/.test(kindText)) kinds.add('tours');
  });
  return Array.from(kinds);
}

function proposalCourseCatalogPdfEntries(items = []) {
  const entries = [];
  const seen = new Set();
  (Array.isArray(items) ? items : []).forEach((item) => {
    if (isTestHoursItem(item) || text(item.proposal_display_mode) === 'bundle_child') return;
    const kindText = itemKindText(item);
    if (itemCatalogKind(item) !== 'course' && !isCourseKindText(kindText)) return;
    const label = publicActivityName(item.item_name || item.pricing_activity_name || item.activity_name || item.description) || 'קורס';
    const pdfId = courseCatalogPdfId(item);
    if (!pdfId) {
      const missingKey = `missing||${label}`;
      if (!seen.has(missingKey)) {
        seen.add(missingKey);
        entries.push({ kind: 'course', label, missing: true, reason: 'missing_course_pdf_id' });
      }
      return;
    }
    const path = `${CATALOG_APPENDICES_DIR}${pdfId}.pdf`;
    if (seen.has(path)) return;
    seen.add(path);
    entries.push({ kind: 'course', label, path, url: `${PUBLIC_BASE}${path}` });
  });
  return entries;
}

export function buildProposalCatalogPdfEntries(row = {}, items = []) {
  const staticEntries = proposalStaticCatalogPdfKinds(row, items)
    .map((kind) => ({ kind, label: kind === 'tours' ? 'סיור' : 'סדנאות', path: CATALOG_PDF_FILES[kind], url: `${PUBLIC_BASE}${CATALOG_PDF_FILES[kind]}` }))
    .filter((entry) => entry.path);
  return [...staticEntries, ...proposalCourseCatalogPdfEntries(items)];
}

async function catalogPdfExists(entry = {}) {
  if (!entry?.url || entry.missing) return false;
  if (typeof fetch !== 'function') return true;
  try {
    const response = await fetch(entry.url, { method: 'HEAD', cache: 'no-store' });
    if (response.ok) return true;
    if (response.status === 405 || response.status === 501) {
      const getResponse = await fetch(entry.url, { method: 'GET', cache: 'no-store' });
      return getResponse.ok;
    }
    return false;
  } catch (_) {
    return false;
  }
}

async function resolvePrintableCatalogPdfEntries(entries = []) {
  const printable = [];
  for (const entry of (Array.isArray(entries) ? entries : [])) {
    if (entry?.missing) {
      const courseName = text(entry.label) || 'קורס';
      const shouldContinue = window.confirm(`לא נמצא מספר גפ״ן לנספח הקורס: ${courseName}. ניתן להמשיך ללא נספח או לבטל ולעדכן את פרטי הקורס.`);
      if (!shouldContinue) return null;
      continue;
    }
    if (!entry?.url) continue;
    if (entry.kind !== 'course') {
      printable.push(entry);
      continue;
    }
    if (await catalogPdfExists(entry)) {
      printable.push(entry);
      continue;
    }
    const courseName = text(entry.label) || 'קורס';
    const shouldContinue = window.confirm(`לא נמצא קובץ נספח לקורס: ${courseName}. ניתן להמשיך ללא נספח או לבטל ולהעלות קובץ.`);
    if (!shouldContinue) return null;
  }
  return printable;
}

function catalogPdfDownloadName(entry = {}, index = 0) {
  const pathName = text(entry.path || entry.url).split(/[?#]/)[0].split('/').filter(Boolean).pop();
  const fallbackName = `catalog-appendix-${index + 1}.pdf`;
  return /\.pdf$/i.test(pathName) ? pathName : fallbackName;
}

function triggerCatalogPdfDownload(entry = {}, index = 0) {
  if (!entry?.url || typeof document === 'undefined') return;
  const link = document.createElement('a');
  link.href = entry.url;
  link.download = catalogPdfDownloadName(entry, index);
  link.target = '_blank';
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function prepareCatalogPdfDownloads(entries = []) {
  const printableEntries = await resolvePrintableCatalogPdfEntries(entries);
  if (printableEntries === null) return false;
  printableEntries.forEach((entry, index) => triggerCatalogPdfDownload(entry, index));
  return true;
}

function ensureCatalogAppendixNotice(previewArea, row = {}, items = []) {
  const doc = previewArea?.querySelector?.('.proposal-document-body');
  if (!doc || doc.querySelector('[data-pa-catalog-appendix-notice]')) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = catalogAppendixNoticeHtml({ ...row, include_catalog: true }, items);
  const notice = tmp.firstElementChild;
  if (!notice) return;
  const signature = doc.querySelector('.proposal-signature');
  if (signature) doc.insertBefore(notice, signature);
  else doc.appendChild(notice);
}


export {
  setProposalGroupLookups,
  normalizeProposalItemRow,
  parseProposalItemsJsonFallback,
  proposalItemsWithFallback,
  resolveProposalTemplateKey,
  proposalGroupTemplateKey,
  filterTemplateSectionsForGroup,
  documentSectionsEditorHtml,
  itemsSummaryHtml,
  extractItemsFromForm,
  proposalPdfDocumentTitle,
  sanitizeProposalPdfFileLabel,
  proposalRecipientFileLabel,
  sortRows,
  proposalStatusSortPriority,
  calculateTourTotal,
  validatePayload,
  resetRecipientDependentFields,
  stepComplete,
  selectedRecipientType,
  hideSchoolSearchPanel,
  upsertProposalContactOption,
  proposalGroupDisplayName,
  isArchivedClientProposal,
  drawerHtml,
  proposalCompactCardHtml,
  normalizedClientPart,
  buildClientFiles,
  filterClientFilesLocally,
  clientSearchResultsHtml
};

// ─── Screen ───────────────────────────────────────────────────────────────────

export const proposalsAgreementsScreen = {
  cancellableLoad: true,
  load: ({ api, state, signal }) => {
    if (!canAccessProposalsAgreements(state)) return Promise.resolve({ rows: [], unauthorized: true });
    // First metadata page only. Additional pages load only on explicit user action.
    // Load list metadata only. Linked documents load when the user opens a proposal.
    return api.proposalsAgreements({ limit: 50, offset: 0, includeLinkedDocuments: false, ...(signal ? { signal } : {}) });
  },
  render(data = {}, { state } = {}) {
    if (data?.unauthorized || !canAccessProposalsAgreements(state)) {
      return dsScreenStack(`${dsPageHeader('תיק לקוח')}${dsEmptyState('אין לך הרשאה לצפות במסך זה')}`);
    }
    setProposalGroupLookups(data, Array.isArray(data?.rows) ? data.rows : [], Array.isArray(data?.proposalActivityPricing) ? data.proposalActivityPricing : []);
    setProposalPricingLookup(Array.isArray(data?.proposalActivityPricing) ? data.proposalActivityPricing : []);
    const rows = displayRows(data, {}, 'records');
    const recordsCount = rowsForProposalListView(data, 'records').length;
    const sentCount = rowsForProposalListView(data, 'sent').length;
    const proposalGroupFilterOptions = proposalGroupOptions(data, Array.isArray(data?.rows) ? data.rows : [], Array.isArray(data?.proposalActivityPricing) ? data.proposalActivityPricing : []);
    const allRowsForFilters = allDisplayRows(data);
    const authorityFilterOptions = uniqueValues(allRowsForFilters, 'client_authority');
    const schoolFilterOptions = uniqueValues(allRowsForFilters, 'school_framework');
    const canManage = canManageProposalsAgreements(state);
    return dsScreenStack(`
      ${dsPageHeader('תיק לקוח')}
      <section class="ds-pa-screen" data-pa-screen data-pa-view-mode="client-home" dir="rtl">
        <style>
          .ds-pa-pdf-spinner{display:inline-block;width:12px;height:12px;border:2px solid currentColor;border-inline-end-color:transparent;border-radius:50%;animation:ds-pa-spin .7s linear infinite}@keyframes ds-pa-spin{to{transform:rotate(360deg)}}.ds-pa-screen-tab{border-radius:10px 10px 0 0;transition:background .15s,color .15s,border-color .15s}.ds-pa-screen-tab.is-active{color:var(--ds-accent)!important;border-bottom-color:var(--ds-accent)!important}.ds-pa-screen-tab:focus-visible{outline:3px solid color-mix(in srgb,var(--ds-accent) 24%,transparent);outline-offset:2px}.ds-pa-screen-tab:hover{background:color-mix(in srgb,var(--ds-accent) 8%,transparent)}.ds-pa-tab-count{display:inline-flex;min-width:19px;height:19px;padding:0 5px;align-items:center;justify-content:center;border-radius:999px;background:#e2e8f0;color:#475569;font-size:.72rem;margin-inline-start:4px}.ds-pa-screen-tab.is-active .ds-pa-tab-count{background:var(--ds-accent-soft);color:var(--ds-accent)}
          .ds-pa-form{max-width:1080px;margin-inline:auto}.ds-pa-form .ds-pa-form-grid{max-width:100%}.ds-pa-item-card{border:1px solid #dbe7f3;border-radius:10px;background:#fff;padding:5px 8px;margin:3px 0;box-shadow:0 1px 3px rgba(15,23,42,.04)}
          .ds-pa-item-quick-row{display:grid;grid-template-columns:minmax(0,1fr) 96px;gap:6px;align-items:end}.ds-pa-item-extra{margin-top:4px}.ds-pa-item-extra-toggle{cursor:pointer;color:#2563eb;font-size:.78rem}.ds-pa-summary-bar--compact{display:flex;align-items:center;gap:8px;justify-content:space-between}.ds-pa-summary-bar--compact .ds-pa-summary-pill{flex:1}.ds-pa-item-field--select select{overflow:hidden;text-overflow:ellipsis}.ds-pa-item-field--select-no-label{gap:0}.ds-pa-item-field span{display:block;font-size:.74rem;color:#64748b;margin-bottom:3px;font-weight:600}.ds-pa-line-total output{min-height:34px;display:flex;align-items:center;justify-content:center;border:1px solid #dbe7f3;border-radius:10px;background:#f8fbff;font-weight:700;color:#0f766e}.ds-pa-items-total-row{margin-top:10px;padding:10px 12px;border-radius:12px;background:#eef8ff;font-size:.9rem}.ds-pa-items-total-row strong{color:#0369a1}
          .ds-pa-bundle-prompt{margin-top:12px}.ds-pa-bundle-panel{border:1px solid #b7e0f5;background:#f8fdff;border-radius:14px;padding:12px}.ds-pa-bundle-head{display:flex;justify-content:space-between;gap:10px;align-items:center;margin-bottom:6px}.ds-pa-bundle-head strong{font-size:.9rem;color:#0f172a}.ds-pa-bundle-head span,.ds-pa-bundle-help,.ds-pa-bundle-empty{font-size:.78rem;color:#64748b}.ds-pa-bundle-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-top:10px}.ds-pa-bundle-child-card{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:8px;border:1px solid #dbe7f3;border-radius:12px;background:#fff;padding:9px 10px;cursor:pointer;min-height:42px}.ds-pa-bundle-child-card:hover{border-color:#38bdf8;background:#f0f9ff}.ds-pa-bundle-child-card:has(input:checked){border-color:#0ea5e9;background:#e0f2fe;box-shadow:0 0 0 1px #0ea5e9 inset}.ds-pa-bundle-child-name{font-size:.82rem;color:#0f172a;line-height:1.25}.ds-pa-bundle-child-price{font-size:.8rem;font-weight:700;color:#0f766e;white-space:nowrap}.ds-pa-bundle-footer{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:10px;flex-wrap:wrap}.ds-pa-bundle-actions{display:flex;gap:6px}.ds-pa-bundle-selection-summary{font-size:.78rem;color:#0369a1;font-weight:700}.ds-pa-summary-bundle-list{margin:4px 0 0;padding-right:16px;font-size:.72rem}.ds-pa-items-summary-table{width:100%;border-collapse:collapse;font-size:.78rem}.ds-pa-items-summary-table th,.ds-pa-items-summary-table td{border-bottom:1px solid #e5eef6;padding:6px;text-align:right}.ds-pa-items-summary-table th{color:#64748b;font-weight:700;background:#f8fbff}
          .ds-pa-active-filters{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;border:1px solid #dbe7f3;background:#f8fbff;border-radius:10px;padding:6px 10px;margin:8px 0 10px}.ds-pa-active-filters[hidden]{display:none}.ds-pa-active-filters-label{color:#475569;font-weight:700;font-size:.82rem;flex-shrink:0}.ds-pa-active-filter-chips{display:flex;flex-wrap:wrap;gap:6px}.ds-pa-active-filter-chip{border:1px solid #bfdbfe;background:#eff6ff;color:#1e3a8a;border-radius:999px;padding:3px 9px;font-size:.78rem}.ds-pa-active-filters [data-pa-clear-filters]{margin-inline-start:auto}.ds-pa-filtered-empty{margin:12px;border:1px solid #fed7aa;background:#fff7ed;color:#9a3412;border-radius:12px;padding:14px;text-align:center}.ds-pa-filtered-empty p{margin:0 0 10px;font-weight:700}
          .ds-pa-legacy-list .ds-pa-toolbar{display:flex;flex-wrap:nowrap;align-items:end;gap:6px}.ds-pa-legacy-list .ds-pa-toolbar>*{min-width:0}.ds-pa-legacy-list .ds-pa-search{flex:1 1 170px;min-width:140px;max-width:190px}.ds-pa-legacy-list .ds-pa-filter{flex:0 1 112px;min-width:0;max-width:none}.ds-pa-legacy-list .ds-pa-filter:has([data-pa-filter="client_authority"]){flex-basis:130px}.ds-pa-legacy-list .ds-pa-filter:has([data-pa-filter="school_framework"]){flex-basis:150px}.ds-pa-legacy-list .ds-pa-filter:has([data-pa-filter="proposal_domain"]){flex-basis:90px}.ds-pa-legacy-list .ds-pa-filter:has([data-pa-filter="date_from"]),.ds-pa-legacy-list .ds-pa-filter:has([data-pa-filter="date_to"]){flex-basis:128px}.ds-pa-legacy-list .ds-pa-toolbar .ds-input,.ds-pa-legacy-list .ds-pa-clear-inline{width:100%;height:34px;min-height:34px;box-sizing:border-box}.ds-pa-legacy-list .ds-pa-clear-inline{flex:0 0 auto;width:auto;padding-inline:10px}
          .ds-pa-legacy-list{display:none}.ds-pa-screen[data-pa-view-mode="all-proposals"] .ds-pa-legacy-list{display:block}.ds-pa-screen[data-pa-view-mode="all-proposals"] .ds-client-workspace,.ds-pa-screen[data-pa-view-mode="proposal-editor"] .ds-client-workspace{display:none}.ds-pa-screen[data-pa-view-mode="proposal-details"] .ds-pa-legacy-list,.ds-pa-screen[data-pa-view-mode="proposal-editor"] .ds-pa-legacy-list{display:none}.ds-pa-all-back{margin:0 0 12px}.ds-client-workspace{max-width:1360px;margin:0 auto}.ds-client-home{padding:12px 10px 8px}.ds-client-toolbar{display:flex;flex-direction:row;justify-content:center;align-items:center;flex-wrap:nowrap;gap:9px;width:100%;margin:0 auto 22px}.ds-client-toolbar-button{width:140px;height:42px;min-height:42px;padding:0 14px;border-radius:12px;font-size:.9rem;flex:0 0 140px}.ds-client-search{display:block;width:420px;flex:0 1 420px;margin:0}.ds-client-search input{display:block;width:100%;height:42px;border:2px solid var(--ds-accent);border-radius:12px;padding-inline:16px;background:#fff;box-sizing:border-box}.ds-client-search input:focus{border-color:var(--ds-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--ds-accent) 20%,transparent);outline:0}.ds-client-actions{display:flex;justify-content:center;flex-wrap:wrap;gap:10px}.ds-client-add{width:42px;height:42px;border:0;background:transparent;color:var(--ds-accent);font-size:2rem;cursor:pointer}.ds-client-search-results{max-width:760px;margin:0 auto 18px;border:1px solid color-mix(in srgb,var(--ds-accent) 30%,var(--ds-border));background:#fff;border-radius:16px;box-shadow:0 12px 30px color-mix(in srgb,var(--ds-accent) 12%,transparent);padding:6px;max-height:380px;overflow:auto}.ds-client-search-result{display:flex;width:100%;justify-content:space-between;align-items:center;text-align:right;padding:12px 14px;border:0;border-bottom:1px solid var(--ds-border);background:#fff;cursor:pointer;border-radius:10px}.ds-client-search-result:hover,.ds-client-search-result:focus-visible{background:var(--ds-accent-soft);outline:3px solid color-mix(in srgb,var(--ds-accent) 28%,transparent);outline-offset:1px}.ds-client-search-result span{color:#64748b;font-size:.8rem}.ds-client-queues{display:grid;grid-template-columns:repeat(4,minmax(190px,1fr));gap:18px}.ds-client-queue{border:2px solid var(--ds-accent);border-radius:16px;background:#fff;min-height:150px;overflow:hidden;box-shadow:0 4px 14px color-mix(in srgb,var(--ds-accent) 6%,transparent)}.ds-client-queue header{display:flex;justify-content:space-between;align-items:center;padding:12px 14px;background:var(--ds-accent-soft);color:var(--ds-accent)}.ds-client-queue header b{display:inline-grid;place-items:center;min-width:24px;height:24px;border-radius:999px;background:var(--ds-accent);color:#fff}.ds-client-queue>div{padding:8px}.ds-client-queue>div>p,.ds-client-empty,.ds-client-search-empty{text-align:center;color:#94a3b8;font-size:.84rem}.ds-client-queue-item{display:block;width:100%;text-align:right;border:0;border-bottom:1px solid var(--ds-border);background:#fff;padding:10px 8px;cursor:pointer;border-radius:8px;transition:background .15s,box-shadow .15s}.ds-client-queue-item:hover,.ds-client-queue-item:focus-visible{background:color-mix(in srgb,var(--ds-accent) 7%,var(--ds-surface));box-shadow:0 0 0 3px color-mix(in srgb,var(--ds-accent) 20%,transparent);outline:0}.ds-client-queue-item strong,.ds-client-queue-item span{display:block}.ds-client-queue-item span{font-size:.75rem;color:#64748b;margin-top:3px}.ds-client-home__hint{text-align:center;color:#64748b;font-size:.8rem;margin-top:16px}.ds-client-file{position:relative;display:grid;grid-template-columns:minmax(380px,40%) minmax(0,1fr);gap:26px;border:2px solid var(--ds-accent);border-radius:18px;background:#fff;padding:32px;margin:14px 4px;box-shadow:0 8px 28px color-mix(in srgb,var(--ds-accent) 8%,transparent)}.ds-client-file__close{position:absolute;top:10px;left:12px;border:0;background:transparent;color:#dc2626;font-size:1.05rem;cursor:pointer}.ds-client-file__identity>p{display:grid;grid-template-columns:120px 1fr;gap:10px;margin:0 0 12px}.ds-client-file__identity>p span,.ds-client-file h3{color:var(--ds-accent);font-weight:700}.ds-client-file__contacts-head,.ds-client-file__proposals-head{display:flex;justify-content:space-between;align-items:center;margin-top:22px}.ds-client-file h3{margin:0;font-size:1.05rem}.ds-client-contacts{display:grid;gap:8px;margin-top:10px}.ds-client-contact{display:grid;grid-template-columns:minmax(130px,1fr) minmax(180px,1fr) auto;gap:14px;align-items:center;padding:10px 12px;border:1px solid color-mix(in srgb,var(--ds-accent) 20%,var(--ds-border));border-radius:12px;background:color-mix(in srgb,var(--ds-accent) 3%,var(--ds-surface))}.ds-client-contact strong,.ds-client-contact span,.ds-client-contact a{display:block}.ds-client-contact span,.ds-client-contact a{font-size:.8rem;color:#64748b}.ds-client-contact button{border:0;background:transparent;color:var(--ds-accent);cursor:pointer;font-size:1rem}.ds-client-file__proposals{border:2px solid var(--ds-accent);border-radius:16px;padding:16px;background:color-mix(in srgb,var(--ds-accent) 3%,var(--ds-surface));align-self:start}.ds-client-file__proposals-head{margin:0 0 10px}.ds-client-file__proposals hr{border:0;border-top:1px solid #1f2937;margin:20px 10px}.ds-client-proposal{border:1px solid color-mix(in srgb,var(--ds-accent) 20%,var(--ds-border));background:#fff;border-radius:12px;margin:8px 0;padding:5px}.ds-client-proposal.is-archived{opacity:.78}.ds-client-proposal__main{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;width:100%;text-align:right;border:0;background:transparent;padding:7px;cursor:pointer}.ds-client-proposal__main span strong,.ds-client-proposal__main span small{display:block}.ds-client-proposal__main small{color:#64748b;font-size:.7rem;margin-top:2px}.ds-client-proposal__main b{font-size:.76rem;color:#0f766e}.ds-client-proposal__actions{display:flex;flex-wrap:wrap;gap:4px;justify-content:flex-end;padding:0 7px 6px}.ds-client-proposal__version{display:inline-block;margin-inline-start:auto;border:0;background:transparent;color:var(--ds-accent);font-size:.72rem;cursor:pointer;padding:2px 7px}.ds-client-archive summary{cursor:pointer;color:#64748b;font-weight:700;font-size:.84rem}.ds-client-archive summary b{display:inline-grid;place-items:center;min-width:20px;height:20px;border-radius:999px;background:#e2e8f0;margin-inline-start:4px}.ds-client-contact-modal{position:fixed;inset:0;z-index:10000;display:grid;place-items:center;background:rgba(15,23,42,.45);padding:20px}.ds-client-contact-form{position:relative;width:min(520px,100%);display:grid;grid-template-columns:1fr 1fr;gap:12px;background:#fff;border-radius:18px;padding:26px;box-shadow:0 24px 60px rgba(15,23,42,.25)}.ds-client-contact-form h3,.ds-client-contact-form>div,.ds-client-contact-form>p{grid-column:1/-1}.ds-client-contact-form label{display:grid;gap:5px;font-size:.8rem;color:#475569}.ds-client-contact-form>p{color:#dc2626;margin:0}.ds-client-contact-form>div{display:flex;gap:8px;justify-content:flex-start}
          .ds-pa-proposal-detail{width:94%;max-width:1360px;margin:0 auto;padding:8px 10px 24px}.ds-pa-proposal-detail-toolbar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px}.ds-pa-proposal-detail .ds-pa-drawer{position:static;inset:auto;z-index:auto;display:block;background:transparent;justify-content:stretch}.ds-pa-proposal-detail .ds-pa-drawer-panel{width:100%;max-width:100%;height:auto;max-height:none;overflow:visible;border:2px solid var(--ds-accent);border-radius:18px;box-shadow:0 8px 28px color-mix(in srgb,var(--ds-accent) 8%,transparent)}.ds-pa-proposal-detail .ds-pa-drawer-head [data-pa-close-drawer]{display:none}.ds-pa-proposal-info-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}.ds-pa-proposal-info-grid>.ds-pa-info-card{margin:0;border:1px solid var(--ds-border);background:var(--ds-surface);box-shadow:0 3px 12px color-mix(in srgb,var(--ds-accent) 8%,transparent)}.ds-pa-activities-wide{margin-top:18px;border:1px solid var(--ds-border);border-radius:14px;padding:16px;background:var(--ds-surface)}.ds-client-contact__actions{display:flex;gap:6px}.ds-client-contact button:focus-visible{outline:3px solid color-mix(in srgb,var(--ds-accent) 28%,transparent);outline-offset:2px;border-radius:6px}
          @media (max-width:1100px){.ds-pa-proposal-info-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.ds-pa-legacy-list .ds-pa-toolbar{flex-wrap:wrap}.ds-pa-legacy-list .ds-pa-search,.ds-pa-legacy-list .ds-pa-filter{flex:1 1 150px;max-width:none}}@media (max-width:1000px){.ds-client-toolbar{flex-wrap:wrap}.ds-client-search{order:3;flex-basis:100%;width:min(100%,440px)}.ds-client-queues{grid-template-columns:repeat(2,1fr)}.ds-client-file{grid-template-columns:1fr}.ds-client-file__proposals{width:auto}}@media (max-width:900px){.ds-pa-bundle-grid{grid-template-columns:1fr}}@media (max-width:640px){.ds-pa-proposal-info-grid{grid-template-columns:1fr}.ds-pa-proposal-detail{width:100%;padding-inline:0}.ds-pa-item-quick-row{grid-template-columns:1fr}.ds-client-queues{grid-template-columns:1fr}.ds-client-search{width:calc(100% - 8px);max-width:460px}.ds-client-actions{gap:8px}.ds-client-file{padding:26px 16px}.ds-client-contact{grid-template-columns:1fr auto}.ds-client-contact__channels{grid-column:1/-1}.ds-client-contact-form{grid-template-columns:1fr}.ds-pa-legacy-list .ds-pa-search,.ds-pa-legacy-list .ds-pa-filter{flex-basis:calc(50% - 3px)}.ds-pa-legacy-list .ds-pa-clear-inline{flex:1 1 100%}}
        </style>
        <div class="ds-client-workspace" data-pa-client-workspace>${clientFileLandingHtml(data, state)}</div>
        <div class="ds-pa-screen-tabs" data-pa-screen-tabs hidden aria-hidden="true">
          <button type="button" class="ds-pa-screen-tab is-active" data-pa-tab="records" style="padding:6px 16px;border:none;background:none;cursor:pointer;font-weight:600;border-bottom:2px solid transparent;margin-bottom:-2px;color:inherit;font-size:0.9rem">📋 רשומות <span class="ds-pa-tab-count" data-pa-tab-count="records">${recordsCount}</span></button>
          <button type="button" class="ds-pa-screen-tab" data-pa-tab="sent" style="padding:6px 16px;border:none;background:none;cursor:pointer;font-weight:500;border-bottom:2px solid transparent;margin-bottom:-2px;color:var(--ds-text-muted,#6b7280);font-size:0.9rem">✓ הצעות שנשלחו <span class="ds-pa-tab-count" data-pa-tab-count="sent">${sentCount}</span></button>
          ${canManage ? '<button type="button" class="ds-pa-screen-tab" data-pa-tab="new" style="padding:6px 16px;border:none;background:none;cursor:pointer;font-weight:500;border-bottom:2px solid transparent;margin-bottom:-2px;color:var(--ds-text-muted,#6b7280);font-size:0.9rem">+ הצעה חדשה</button>' : ''}
        </div>
        <div class="ds-pa-legacy-list" data-pa-tab-panel="list" data-pa-all-proposals-table aria-hidden="true">
          <div class="ds-pa-all-back">
            <button type="button" class="ds-btn ds-btn--ghost" data-pa-back-to-client-home>← חזרה לתיק הלקוח</button>
          </div>
          <div class="ds-pa-toolbar">
            <label class="ds-pa-search"><span>חיפוש</span><input class="ds-input ds-input--sm" data-pa-search placeholder="חיפוש מקומי" autocomplete="off"></label>
            ${filterSelectHtml('client_authority', 'רשות', authorityFilterOptions)}
            ${filterSelectHtml('school_framework', 'בית ספר / גוף', schoolFilterOptions)}
            ${filterSelectHtml('activity_type_group', 'סוג הצעה', proposalGroupFilterOptions)}
            ${statusFilterHtml()}
            <label class="ds-pa-filter"><span>תחום</span><select class="ds-input ds-input--sm" data-pa-filter="proposal_domain"><option value="">הכול</option><option value="Y">Y</option><option value="E">E</option></select></label>
            <label class="ds-pa-filter"><span>מתאריך</span><input class="ds-input ds-input--sm" type="date" data-pa-filter="date_from"></label>
            <label class="ds-pa-filter"><span>עד תאריך</span><input class="ds-input ds-input--sm" type="date" data-pa-filter="date_to"></label>
            <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost ds-pa-clear-inline" data-pa-clear-filters>ניקוי סינון</button>
          </div>
          ${activeFiltersHtml({})}
          <div class="ds-pa-local-status" aria-live="polite" hidden><strong data-pa-results-count>${rows.length}</strong><strong data-pa-total-count>${recordsCount}</strong></div>
          <div data-pa-filtered-empty-host></div><div class="ds-pa-records-shell" data-pa-table-region>${tableHtml(rows, state)}</div>
          ${drawerHtml(null, [], state)}
        </div>
        <div data-pa-tab-panel="new" hidden>
          <div data-pa-form-host></div>
        </div>
      </section>
    `);
  },
  bind({ root, data, state, api }) {
    if (!root || data?.unauthorized || !canAccessProposalsAgreements(state)) return;
    // Feature adapters run only after render() has committed .ds-pa-screen. This is
    // the explicit cold-navigation lifecycle hook; no DOM observer is involved.
    runProposalScreenLifecycleEnhancer(root);
    const canManage = canManageProposalsAgreements(state);
    if (root._paAbort) root._paAbort.abort();
    const abortController = new AbortController();
    root._paAbort = abortController;
    const { signal } = abortController;
    const seenIds = new Set();
    data.rows = sortRows((Array.isArray(data.rows) ? data.rows : [])
      .map(normalizeProposalAgreementRow)
      .filter((r) => { const k = text(r.id); if (!k || seenIds.has(k)) return false; seenIds.add(k); return true; }));
    data._itemsByProposalId = indexProposalItemsById(data);
    {
      const collapsed = collapseSemanticDuplicates(data.rows, data._itemsByProposalId);
      data._semanticDuplicateIds = collapsed.duplicateIds;
    }
    notifyPendingProposalsNav(data.rows);
    const activityNameOptions = Array.from(new Set((Array.isArray(data?.activityNameOptions) ? data.activityNameOptions : []).map((v) => text(v)).filter(Boolean)));
    const proposalActivityPricing = Array.isArray(data?.proposalActivityPricing) ? data.proposalActivityPricing : [];
    setProposalGroupLookups(data, data.rows, proposalActivityPricing);
    setProposalPricingLookup(proposalActivityPricing);
    const proposalTemplateSections = normalizeTemplateSections(Array.isArray(data?.proposalTemplateSections) ? data.proposalTemplateSections : []);
    let contactOptions = Array.isArray(data?.contactOptions) ? data.contactOptions : [];

    let contactOptionsError = text(data?.contactOptionsError || '');
    // Contacts provided with the screen payload (editor/tests) are already available.
    if (contactOptions.length) data._contactsLoaded = true;
    const rowWithCentralContact = (row) => {
      return row;
    };
    const syncContactOptions = (nextOptions = [], error = null) => {
      contactOptions = nextOptions;
      contactOptionsError = text(error || '');
      data.contactOptions = contactOptions;
      data.contactOptionsError = contactOptionsError;
      data._contactsLoaded = true;
    };
    // ensureContacts is called ONLY on explicit user actions:
    //   'client-search'   — user typed in the authority/school search field inside the editor form
    //   'add-contact'     — user clicked the "add contact" button on a client file
    //   'edit-contact'    — user clicked the "edit contact" button on a client file
    // It is never called automatically on screen bind or background refresh.
    const ensureContacts = async (source = 'unknown') => {
      if (data?._contactsLoaded) return;
      if (typeof api.proposalsAgreementsContacts !== 'function'
        && typeof api.proposalsAgreementsEditorDeps !== 'function') {
        data._contactsLoaded = true;
        return;
      }
      if (typeof api.proposalsAgreementsContacts === 'function') {
        const contacts = await api.proposalsAgreementsContacts();
        syncContactOptions(contacts?.contactOptions, contacts?.contactOptionsError);
        return;
      }
      const deps = await api.proposalsAgreementsEditorDeps();
      syncContactOptions(deps?.contactOptions, deps?.contactOptionsError);
      data._editorDepsLoaded = true;
    };
    let editorDepsPromise = null;
    const ensureEditorDeps = async () => {
      if (data?._editorDepsLoaded) return;
      if (editorDepsPromise) return editorDepsPromise;
      if (typeof api.proposalsAgreementsEditorDeps !== 'function') {
        data._editorDepsLoaded = true;
        return;
      }
      editorDepsPromise = api.proposalsAgreementsEditorDeps().then((deps) => {
        data.activityNameOptions = Array.isArray(deps?.activityNameOptions) ? deps.activityNameOptions : [];
        data.proposalActivityPricing = Array.isArray(deps?.proposalActivityPricing) ? deps.proposalActivityPricing : [];
        data.proposalTemplateSections = Array.isArray(deps?.proposalTemplateSections) ? deps.proposalTemplateSections : [];
        data.proposalActivityGroups = Array.isArray(deps?.proposalActivityGroups) ? deps.proposalActivityGroups : data.proposalActivityGroups;
        data.proposalGroupAliases = Array.isArray(deps?.proposalGroupAliases) ? deps.proposalGroupAliases : data.proposalGroupAliases;
        data.schoolCalendarRows = Array.isArray(deps?.schoolCalendarRows) ? deps.schoolCalendarRows : [];
        syncContactOptions(deps?.contactOptions, deps?.contactOptionsError);
        data._editorDepsLoaded = true;
        activityNameOptions.splice(0, activityNameOptions.length, ...Array.from(new Set(data.activityNameOptions.map((v) => text(v)).filter(Boolean))));
        proposalActivityPricing.splice(0, proposalActivityPricing.length, ...data.proposalActivityPricing);
        rebuildPricingIndexes();
        setProposalGroupLookups(data, data.rows, proposalActivityPricing);
        setProposalPricingLookup(proposalActivityPricing);
        proposalTemplateSections.splice(0, proposalTemplateSections.length, ...normalizeTemplateSections(data.proposalTemplateSections));
        proposalSchoolCalendarRows = data.schoolCalendarRows;
      }).finally(() => { editorDepsPromise = null; });
      return editorDepsPromise;
    };
    const requiredTemplateSectionsForRow = (row) => {
      const templateSections = filterTemplateSectionsForGroup(proposalTemplateSections, row?.activity_type_group);
      const hasCustomSections = Array.isArray(row?.custom_document_sections) && row.custom_document_sections.length > 0;
      if (!hasCustomSections && templateSections.length === 0) {
        const error = new Error('proposal_template_missing');
        error.userMessage = 'לא נמצאה תבנית פעילה לסוג הצעת המחיר. הפעולה נעצרה.';
        throw error;
      }
      return templateSections;
    };
    // ensureEditorDeps() is NOT started automatically on screen bind.
    // It is called on demand only when the user triggers an action that needs it:
    // new proposal, edit, PDF generation, preview, or send.
    // This avoids a heavy background fetch that competes with the initial list load.
    const currentListQuery = () => ({
      search: text(data?._query?.search),
      status: text(data?._query?.status),
      authorityId: text(data?._query?.authorityId),
      schoolId: text(data?._query?.schoolId),
      clientType: text(data?._query?.clientType),
      sort: text(data?._query?.sort) || 'updated_at_desc',
      limit: Number(data?._limit || 50),
      // Linked documents are not needed for the list view (load on proposal open).
      includeLinkedDocuments: false
    });
    const mergeProposalPageRows = (incoming = []) => {
      const seen = new Set((data.rows || []).map((row) => text(row?.id)).filter(Boolean));
      const merged = (Array.isArray(incoming) ? incoming : []).filter((row) => {
        const id = text(row?.id);
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      }).map(normalizeProposalAgreementRow);
      data.rows = [...(data.rows || []), ...merged];
      data._itemsByProposalId = indexProposalItemsById(data);
      {
        const collapsed = collapseSemanticDuplicates(data.rows, data._itemsByProposalId);
        data._semanticDuplicateIds = collapsed.duplicateIds;
      }
      notifyPendingProposalsNav(data.rows);
      return merged.length;
    };
    const loadNextProposalPage = async () => {
      if (!data?._hasMore || data._pagingInFlight || typeof api.proposalsAgreements !== 'function') return false;
      data._pagingInFlight = true;
      try {
        const offset = Number(data._offset || 0) + Number(data._limit || 50);
        const next = await api.proposalsAgreements({
          ...currentListQuery(),
          offset
        });
        const nextRows = Array.isArray(next?.rows) ? next.rows : [];
        mergeProposalPageRows(nextRows);
        data._hasMore = Boolean(next?._hasMore) && nextRows.length > 0;
        data._offset = Number(next?._offset || offset);
        data._limit = Number(next?._limit || data._limit || 50);
        data._query = next?._query || data._query;
        return true;
      } catch {
        return false;
      } finally {
        data._pagingInFlight = false;
      }
    };
    const reloadProposalList = async (queryPatch = {}, { append = false } = {}) => {
      if (data._pagingInFlight || typeof api.proposalsAgreements !== 'function') return false;
      data._pagingInFlight = true;
      try {
        const nextQuery = {
          ...currentListQuery(),
          ...queryPatch,
          offset: append ? Number(data._offset || 0) + Number(data._limit || 50) : 0
        };
        const page = await api.proposalsAgreements(nextQuery);
        const pageRows = Array.isArray(page?.rows) ? page.rows : [];
        if (append) mergeProposalPageRows(pageRows);
        else {
          const seenIdsLocal = new Set();
          data.rows = pageRows
            .map(normalizeProposalAgreementRow)
            .filter((r) => { const k = text(r.id); if (!k || seenIdsLocal.has(k)) return false; seenIdsLocal.add(k); return true; });
          data._itemsByProposalId = indexProposalItemsById(data);
          {
            const collapsed = collapseSemanticDuplicates(data.rows, data._itemsByProposalId);
            data._semanticDuplicateIds = collapsed.duplicateIds;
          }
          notifyPendingProposalsNav(data.rows);
        }
        data._hasMore = Boolean(page?._hasMore) && pageRows.length > 0;
        data._offset = Number(page?._offset || nextQuery.offset || 0);
        data._limit = Number(page?._limit || data._limit || 50);
        data._query = page?._query || {
          search: nextQuery.search,
          status: nextQuery.status,
          authorityId: nextQuery.authorityId,
          schoolId: nextQuery.schoolId,
          clientType: nextQuery.clientType,
          sort: nextQuery.sort
        };
        return true;
      } catch {
        return false;
      } finally {
        data._pagingInFlight = false;
      }
    };
    const ensureProposalDetailRow = async (row) => {
      const id = text(row?.id);
      if (!id || typeof api.proposalAgreementDetail !== 'function') return row;
      const needsDetail = !(row?.document_snapshot && typeof row.document_snapshot === 'object')
        && !text(row?.document_html_snapshot);
      if (!needsDetail && row?.signature_meta != null && row?.custom_document_sections != null) return row;
      try {
        const detailed = await api.proposalAgreementDetail(id);
        if (!detailed) return row;
        const merged = { ...row, ...detailed };
        const idx = data.rows.findIndex((item) => text(item.id) === id);
        if (idx >= 0) data.rows[idx] = { ...data.rows[idx], ...detailed };
        return merged;
      } catch {
        return row;
      }
    };
    let debounceTimer = null;
    let clientSearchDebounceTimer = null;
    let contactsPromise = null;
    let clientSearchRequestId = 0;
    let clientSearchServerRows = [];
    let activeListView = 'records';
    let selectedClientKey = '';
    let viewingAllProposals = false;
    let viewMode = 'client-home';
    const clientHomeSnapshot = {
      rows: data.rows.slice(),
      query: { ...(data?._query || {}) },
      hasMore: data?._hasMore,
      offset: data?._offset,
      limit: data?._limit
    };
    let editorReturnContext = null;
    let listViewState = null;
    /** @type {{ returnTo: string, openSource: string, clientKey: string, proposalId: string } | null} */
    let proposalDetailContext = null;
    const clientWorkspace = root.querySelector('[data-pa-client-workspace]');
    const screenRoot = root.querySelector('[data-pa-screen]') || root;
    const legacyList = root.querySelector('[data-pa-all-proposals-table]') || root.querySelector('.ds-pa-legacy-list');
    const clearPendingTimers = () => {
      clearTimeout(debounceTimer);
      clearTimeout(clientSearchDebounceTimer);
      clientSearchRequestId += 1;
    };
    signal.addEventListener('abort', clearPendingTimers, { once: true });
    const screenTabs = root.querySelector('[data-pa-screen-tabs]');
    const screenHeaderTitle = () => root.querySelector('.ds-page-header__title');
    const setScreenTitle = (title) => {
      const el = screenHeaderTitle();
      if (el) el.textContent = title;
    };
    const setViewMode = (mode) => {
      const allowed = new Set(['client-home', 'client-file', 'all-proposals', 'proposal-editor', 'proposal-details']);
      viewMode = allowed.has(mode) ? mode : 'client-home';
      screenRoot.dataset.paViewMode = viewMode;
      const showList = viewMode === 'all-proposals';
      const showEditor = viewMode === 'proposal-editor';
      if (legacyList) {
        legacyList.hidden = !showList;
        legacyList.setAttribute('aria-hidden', showList ? 'false' : 'true');
      }
      if (screenTabs) {
        screenTabs.hidden = !showList;
        screenTabs.setAttribute('aria-hidden', showList ? 'false' : 'true');
      }
      const editorPanel = root.querySelector('[data-pa-tab-panel="new"]');
      if (editorPanel) {
        editorPanel.hidden = !showEditor;
        editorPanel.setAttribute('aria-hidden', showEditor ? 'false' : 'true');
      }
    };
    const captureListViewState = () => ({
      activeListView,
      scrollY: Number(window.scrollY) || 0,
      search: text(root.querySelector('[data-pa-search]')?.value),
      filters: Object.fromEntries(Array.from(root.querySelectorAll('[data-pa-filter]')).map((el) => [el.dataset.paFilter, el.value]))
    });
    const restoreListViewState = (snapshot) => {
      if (!snapshot) return;
      activeListView = snapshot.activeListView || 'records';
      const search = root.querySelector('[data-pa-search]');
      if (search) search.value = snapshot.search || '';
      root.querySelectorAll('[data-pa-filter]').forEach((el) => { el.value = snapshot.filters?.[el.dataset.paFilter] || ''; });
      (window.requestAnimationFrame || window.setTimeout)(() => window.scrollTo?.(0, snapshot.scrollY || 0), 0);
    };
    const setProposalDetailMode = (enabled) => {
      screenRoot.classList.toggle('is-proposal-detail', Boolean(enabled));
    };
    const setAllProposalsMode = (enabled) => {
      viewingAllProposals = Boolean(enabled);
      screenRoot.classList.toggle('is-all-proposals', viewingAllProposals);
      if (viewingAllProposals) setViewMode('all-proposals');
    };

    const clientFilesForSearch = () => buildClientFiles({
      ...data,
      rows: [...clientHomeSnapshot.rows, ...clientSearchServerRows],
      contactOptions
    });
    const directories = new Map();
    const fileIdentities = new Map();
    const refreshDirectory = async file => {
      if (!file || !api.clientFileContacts) return;
      fileIdentities.set(file.key, file);
      const { data: rows, error } = await api.clientFileContacts({
        p_label: file.school || file.authority,
        p_school: file.school_id || null,
        p_authority: file.authority_id || null,
        p_proposals: file.proposals.map(p => p.id).filter(id => /^[0-9a-f-]{36}$/i.test(id))
      });
      if (error) throw error;
      directories.set(file.key, contactDirectory(rows));
    };
    const afterContactWrite = async file => {
      clearScreenDataCache();
      deletePersistedCacheByPrefixes(['contacts','proposals-agreements']);
      contactOptions = data.contactOptions = [];
      data._contactsLoaded = false;
      directories.delete(file.key);
      try { await refreshDirectory(file); }
      catch { showToast('השינוי נשמר. טעינת הרשימה נכשלה, יש לפתוח את התיק מחדש.', 'error'); }
      if (selectedClientKey === file.key) renderClientWorkspace();
    };
    const changeContact = async (file, action, ref, fields = {}, duplicate = null) => {
      if (!ref || !(action === 'edit' ? canUpdateClientContacts(state) : canManageClientContacts(state))) throw Error('contact_forbidden');
      const {error} = await api.manageClientContact({
        p_action: action, p_ref: ref, p_fields: fields, p_duplicate: duplicate
      });
      if (error) throw error;
      await afterContactWrite(file);
    };
    const currentClientFile = () => {
      const file = buildClientFiles({
        ...data,
        rows: [...(Array.isArray(data.rows) ? data.rows : []), ...clientSearchServerRows],
        contactOptions
      }).find((candidate) => candidate.key === selectedClientKey) || fileIdentities.get(selectedClientKey) || null;
      if (!file) return null;
      if (!api.clientFileContacts) return {...file,contacts:file.contacts.filter(c=>c.source_table && c.source_id!=null)
        .map(c=>({...c,ref:c.source_table+':'+c.source_id})),archive:[]};
      const directory = directories.get(file.key);
      return directory ? {...file,...directory} : {...file,contacts:[],pendingDirectory:true};
    };
    const fillProposalDetailItems = async (row) => {
      const id = text(row?.id);
      const itemsHost = clientWorkspace?.querySelector('[data-pa-drawer-items]');
      if (!itemsHost || !id) return;
      if (typeof api.readProposalAgreementItems === 'function') {
        try {
          const items = proposalItemsWithFallback(await api.readProposalAgreementItems(id), row);
          if (itemsHost.isConnected) {
            itemsHost.innerHTML = itemsSummaryHtml(items);
            const hasActiveItems = (Array.isArray(items) ? items : []).filter(hasMeaningfulProposalItemValue).filter((i) => !isTestHoursItem(i)).length > 0;
            const fallback = clientWorkspace?.querySelector('[data-pa-activities-fallback]');
            if (fallback && hasActiveItems) fallback.hidden = true;
          }
        } catch {
          if (itemsHost?.isConnected) itemsHost.innerHTML = '';
        }
      } else {
        itemsHost.innerHTML = '';
      }
    };
    const renderProposalDetailWorkspace = async (row) => {
      if (!clientWorkspace || !row) return;
      // Drawer shell owner must be present before detail HTML mounts.
      await ensureFeature('proposalDrawerShell');
      const returnTo = proposalDetailContext?.returnTo || 'home';
      setScreenTitle('תיק לקוח');
      setViewMode('proposal-details');
      setProposalDetailMode(true);
      clientWorkspace.hidden = false;
      // Only project the live directory into the detail view. Leave the
      // proposal document and its historical contact snapshot intact.
      let displayRow = row;
      if (row.client_contact_ref || (row.contact_school_id && row.school_id)) {
        try {
          const options = await api.contactsForSchool(row.school_id, row.school_framework, row.client_authority, row.authority_id);
          const chosen = options.find(c => c.ref === (row.client_contact_ref || 'contacts_schools:' + row.contact_school_id));
          displayRow = chosen ? { ...row, contact_name: chosen.contact_name, contact_role: chosen.contact_role,
            mobile: chosen.mobile, phone: chosen.phone, email: chosen.email } : { ...row, contactUnavailable: true };
        } catch { displayRow = { ...row, contactUnavailable: true }; }
        if (text(proposalDetailContext?.proposalId) !== text(row.id)) return;
      } else if (row.contact_school_id && api.currentSchoolContact) {
        let contact;
        try { contact = await api.currentSchoolContact(row.contact_school_id); }
        catch { showToast('טעינת איש הקשר נכשלה', 'error'); }
        if (text(proposalDetailContext?.proposalId) !== text(row.id)) return;
        displayRow = contact ? { ...row, ...contact } : { ...row, contactUnavailable: true };
      }
      clientWorkspace.innerHTML = proposalDetailViewHtml(displayRow, activityNameOptions, state, { returnTo });
    };
    const showClientFileHome = () => {
      proposalDetailContext = null;
      if (selectedClientKey) {
        data.rows = clientHomeSnapshot.rows.slice();
        data._itemsByProposalId = indexProposalItemsById(data);
        data._query = { ...clientHomeSnapshot.query };
        data._hasMore = clientHomeSnapshot.hasMore;
        data._offset = clientHomeSnapshot.offset;
        data._limit = clientHomeSnapshot.limit;
      }
      selectedClientKey = '';
      setProposalDetailMode(false);
      setAllProposalsMode(false);
      setScreenTitle('תיק לקוח');
      setViewMode('client-home');
      if (clientWorkspace) {
        clientWorkspace.hidden = false;
        clientWorkspace.innerHTML = clientFileLandingHtml({ ...data, contactOptions }, state);
      }
    };
    const showAllProposalsTable = () => {
      proposalDetailContext = null;
      selectedClientKey = '';
      setProposalDetailMode(false);
      setAllProposalsMode(true);
      setScreenTitle('תיק לקוח');
      setViewMode('all-proposals');
      if (clientWorkspace) {
        clientWorkspace.hidden = true;
        clientWorkspace.innerHTML = '';
      }
      // Keep existing search/filter DOM values; only refresh table body for the active list tab.
      const filters = currentFilters(root);
      const listRows = rowsForProposalListView(data, activeListView);
      updateProposalsAgreementsTableOnly(root, displayRows(data, filters, activeListView), state, { filters, totalRows: listRows.length });
      updateProposalListTabCounts(root, data);
      root.querySelectorAll('[data-pa-tab]').forEach((btn) => {
        const active = btn.dataset.paTab === activeListView;
        btn.classList.toggle('is-active', active);
        btn.style.fontWeight = active ? '700' : '500';
        btn.style.color = active ? '' : 'var(--ds-text-muted,#6b7280)';
        btn.style.borderBottomColor = active ? 'var(--ds-primary,#6366f1)' : 'transparent';
      });
      root.querySelectorAll('[data-pa-tab-panel]').forEach((panel) => {
        panel.hidden = panel.dataset.paTabPanel !== 'list';
      });
      const statusFilterWrap = root.querySelector('[data-pa-status-filter]');
      if (statusFilterWrap) statusFilterWrap.hidden = activeListView === 'sent';
    };
    const closeProposalDetail = () => {
      const ctx = proposalDetailContext;
      proposalDetailContext = null;
      setDocumentEditMode(root, false);
      setProposalDetailMode(false);
      if (!ctx) {
        showClientFileHome();
        return;
      }
      if (ctx.openSource === 'all-proposals' || ctx.returnTo === 'all') {
        restoreListViewState(listViewState);
        showAllProposalsTable();
        return;
      }
      if (ctx.returnTo === 'client') {
        selectedClientKey = text(ctx.clientKey) || selectedClientKey;
        setAllProposalsMode(false);
        setScreenTitle('תיק לקוח');
        setViewMode('client-file');
        if (clientWorkspace) {
          clientWorkspace.hidden = false;
          const file = currentClientFile();
          clientWorkspace.innerHTML = file
            ? `${selectedClientFileHtml(file, state)}${drawerHtml(null, activityNameOptions, state)}`
            : clientFileLandingHtml({ ...data, contactOptions }, state);
          if (file) void mountClientExternalDocuments(clientWorkspace, file, { canManage, signal });
        }
        return;
      }
      showClientFileHome();
    };
    const renderClientWorkspace = () => {
      if (!clientWorkspace) return;
      if (proposalDetailContext?.proposalId) {
        const detailRow = rowWithCentralContact(data.rows.find((item) => text(item.id) === text(proposalDetailContext.proposalId)));
        if (detailRow) {
          void renderProposalDetailWorkspace(detailRow).then(() => fillProposalDetailItems(detailRow));
          return;
        }
        proposalDetailContext = null;
        setProposalDetailMode(false);
      }
      if (viewingAllProposals) {
        showAllProposalsTable();
        return;
      }
      setScreenTitle('תיק לקוח');
      setAllProposalsMode(false);
      setProposalDetailMode(false);
      clientWorkspace.hidden = false;
      const file = currentClientFile();
      setViewMode(file ? 'client-file' : 'client-home');
      clientWorkspace.innerHTML = file
        ? `${selectedClientFileHtml(file, state)}${drawerHtml(null, activityNameOptions, state)}`
        : clientFileLandingHtml({ ...data, contactOptions }, state);
      if (file) void mountClientExternalDocuments(clientWorkspace, file, { canManage, signal });
    };
    const resolveProposalReturnTo = (explicitReturnTo = '', clientKeyHint = '') => {
      const requested = text(explicitReturnTo);
      if (requested === 'home' || requested === 'client' || requested === 'all') return requested;
      if (viewingAllProposals) return 'all';
      if (text(clientKeyHint) || selectedClientKey) return 'client';
      return 'home';
    };
    const openProposalDetails = async (proposalId, { clientKeyHint = '', returnTo = '', openSource = '' } = {}) => {
      const id = text(proposalId);
      if (!id) return;
      let row = rowWithCentralContact(data.rows.find((item) => text(item.id) === id));
      if (!row) return;
      row = rowWithCentralContact(await ensureProposalDetailRow(row));
      const resolvedReturnTo = resolveProposalReturnTo(returnTo, clientKeyHint);
      const nextClientKey = text(clientKeyHint) || selectedClientKey || clientFileKey(row);
      const resolvedOpenSource = text(openSource)
        || (resolvedReturnTo === 'all' || viewingAllProposals ? 'all-proposals' : 'client-file');
      proposalDetailContext = {
        returnTo: resolvedReturnTo,
        openSource: resolvedOpenSource,
        clientKey: nextClientKey,
        proposalId: id
      };
      if (resolvedOpenSource === 'all-proposals') {
        listViewState = captureListViewState();
        viewingAllProposals = true;
      }
      else setAllProposalsMode(false);
      if (resolvedReturnTo === 'client') selectedClientKey = nextClientKey;
      await renderProposalDetailWorkspace(row);
      await fillProposalDetailItems(row);
    };
    const notificationTarget = consumeNotificationTarget(state, 'proposals-agreements');
    if (notificationTarget) {
      void api.proposalAgreementDetail(notificationTarget.proposalId).then(response => {
        if (signal.aborted || state.user?.auth_user_id !== notificationTarget.authUserId) return;
        const row = response?.row;
        if (!row) return;
        if (!data.rows.some(item => text(item.id) === text(row.id))) data.rows.push(row);
        return openProposalDetails(row.id, { returnTo: 'home', openSource: 'notification' });
      }).catch(() => showToast('לא ניתן לפתוח את ההצעה בהרשאות הנוכחיות.', 'error'));
    }
    const loadSelectedClientProposals = async (file) => {
      if (!file || typeof api.proposalsAgreements !== 'function') return;
      const schoolId = text(file.school_id);
      const authorityId = text(file.authority_id);
      if (!schoolId && !authorityId) return;
      try {
        const result = await api.proposalsAgreements({
          ...currentListQuery(),
          search: '',
          status: '',
          clientType: '',
          schoolId,
          authorityId: schoolId ? '' : authorityId,
          offset: 0,
          paginate: false
        });
        data.rows = (Array.isArray(result?.rows) ? result.rows : []).map(normalizeProposalAgreementRow);
        data._itemsByProposalId = indexProposalItemsById(data);
      } catch {
        // The catalog-backed file can still open empty if its proposal read fails.
      }
    };
    const openClientFile = async (key, proposalId = '') => {
      setAllProposalsMode(false);
      selectedClientKey = text(key);
      if (proposalId) {
        openProposalDetails(proposalId, {
          returnTo: 'client',
          openSource: 'client-file',
          clientKeyHint: selectedClientKey
        });
        return;
      }
      const selectedFile = currentClientFile();
      if (typeof api.proposalsAgreements === 'function') {
        await loadSelectedClientProposals(selectedFile);
      }
      directories.delete(selectedClientKey);
      try { if (api.clientFileContacts) await refreshDirectory(currentClientFile()); }
      catch { showToast('טעינת אנשי הקשר נכשלה. יש לפתוח את התיק מחדש.', 'error'); }
      if (signal.aborted || !root.isConnected) return;
      proposalDetailContext = null;
      setProposalDetailMode(false);
      setScreenTitle('תיק לקוח');
      setViewMode('client-file');
      renderClientWorkspace();
    };
    const proposalPrefillForClient = (file) => ({
      client_type: file.client_type || (file.school_id ? 'school' : 'authority'),
      authority_id: file.authority_id,
      school_id: file.school_id,
      client_authority: file.authority,
      school_framework: file.school || file.authority,
      semel_mosad: file.semel_mosad,
      proposal_domain: file.domain || 'Y',
      contact_name: '', contact_role: '', phone: '', email: '', contact_school_id: null
    });

    const refreshTable = () => {
      const filters = currentFilters(root);
      const listRows = rowsForProposalListView(data, activeListView);
      updateProposalsAgreementsTableOnly(root, displayRows(data, filters, activeListView), state, {
        filters,
        totalRows: listRows.length,
        hasMore: Boolean(data?._hasMore),
        pagingBusy: Boolean(data?._pagingInFlight)
      });
      updateProposalListTabCounts(root, data);
      if (proposalDetailContext?.proposalId) {
        const detailRow = rowWithCentralContact(data.rows.find((item) => text(item.id) === text(proposalDetailContext.proposalId)));
        if (detailRow) {
          void renderProposalDetailWorkspace(detailRow).then(() => fillProposalDetailItems(detailRow));
          return;
        }
      }
      if (viewingAllProposals) return;
      renderClientWorkspace();
    };
    const debouncedRefresh = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (!signal.aborted && root.isConnected) refreshTable();
      }, SEARCH_DEBOUNCE_MS);
    };

    const listQueryFromUi = () => {
      const filters = currentFilters(root);
      return {
        search: text(filters.q),
        status: text(filters.status),
        authorityId: '',
        schoolId: '',
        clientType: '',
        sort: text(data?._query?.sort) || 'updated_at_desc'
      };
    };
    const applyServerListQuery = async (queryPatch = {}, { append = false } = {}) => {
      if (typeof api.proposalsAgreements !== 'function') {
        refreshTable();
        return;
      }
      const ok = await reloadProposalList(queryPatch, { append });
      if (!ok || signal.aborted || !root.isConnected) return;
      refreshTable();
    };
    root.querySelector('[data-pa-search]')?.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (signal.aborted || !root.isConnected) return;
        applyServerListQuery(listQueryFromUi(), { append: false });
      }, SEARCH_DEBOUNCE_MS);
    }, { signal });
    root.querySelectorAll('[data-pa-filter]').forEach((el) => el.addEventListener('change', () => {
      applyServerListQuery(listQueryFromUi(), { append: false });
    }, { signal }));
    root.addEventListener('input', (event) => {
      const input = event.target.closest?.('[data-pa-client-search]');
      if (!input) return;
      clearTimeout(clientSearchDebounceTimer);
      clientSearchRequestId += 1;
      const requestId = clientSearchRequestId;
      const query = text(input.value);
      const queues = root.querySelector('[data-pa-client-queues]');
      if (queues) queues.hidden = Boolean(query);
      const results = root.querySelector('[data-pa-client-search-results]');
      if (!results?.isConnected) return;
      results.hidden = !query;
      clientSearchServerRows = [];
      if (!query) {
        results.innerHTML = '';
        return;
      }

      const renderLocalResults = () => {
        if (requestId !== clientSearchRequestId || text(input.value) !== query || !results.isConnected) return;
        results.innerHTML = clientSearchResultsHtml(clientFilesForSearch(), query);
      };
      renderLocalResults();

      // Load the existing contacts state at most once. Typing never waits for it;
      // when the single shared request finishes, the same query is enriched locally.
      if (!data?._contactsLoaded && !contactsPromise) {
        contactsPromise = ensureContacts('client-file-search')
          .finally(() => { contactsPromise = null; });
      }
      contactsPromise?.then(renderLocalResults).catch(() => {});

      // A paginated first page is the only signal that local proposal data may be
      // incomplete. Server search enriches local results, without replacing screen state.
      if (!data?._hasMore || typeof api.proposalsAgreements !== 'function') return;
      clientSearchDebounceTimer = setTimeout(async () => {
        if (requestId !== clientSearchRequestId || signal.aborted || text(input.value) !== query) return;
        try {
          const page = await api.proposalsAgreements({ ...currentListQuery(), search: query, offset: 0 });
          if (requestId !== clientSearchRequestId || signal.aborted || text(input.value) !== query) return;
          clientSearchServerRows = (Array.isArray(page?.rows) ? page.rows : []).map(normalizeProposalAgreementRow);
          renderLocalResults();
        } catch {
          // Local results remain usable when optional server enrichment fails.
        }
      }, CLIENT_FILE_SERVER_SEARCH_DEBOUNCE_MS);
    }, { signal });
    root.addEventListener('click', async (ev) => {
      const loadMoreBtn = ev.target?.closest?.('[data-pa-load-more-proposals]');
      if (loadMoreBtn) {
        ev.preventDefault();
        if (data._pagingInFlight || !data._hasMore) return;
        loadMoreBtn.disabled = true;
        loadMoreBtn.textContent = 'טוען…';
        const ok = await loadNextProposalPage();
        if (signal.aborted || !root.isConnected) return;
        refreshTable();
        if (!ok) {
          loadMoreBtn.disabled = false;
          loadMoreBtn.textContent = 'הצגת תיקים נוספים';
        }
        return;
      }
      if (!ev.target?.closest?.('[data-pa-clear-filters]')) return;
      clearTimeout(debounceTimer);
      resetLocalFilters();
      applyServerListQuery({
        search: '',
        status: '',
        authorityId: '',
        schoolId: '',
        clientType: ''
      }, { append: false });
    }, { signal });
    


    const formHost = root.querySelector('[data-pa-form-host]');

    const stepPanel = (form, key) => form?.querySelector(`[data-pa-step-panel="${key}"]`);
    const setPanelOpen = (form, key, open) => {
      const panel = stepPanel(form, key);
      if (!panel) return;
      panel.hidden = !open;
      panel.setAttribute('aria-disabled', open ? 'false' : 'true');
    };
    const updateProposalStepper = (container) => {
      const form = container?.closest?.('[data-pa-form]') || container?.querySelector?.('[data-pa-form]') || container;
      if (!form) return;
      const selectedType = text(form.querySelector('input[name="client_type_selector"]:checked')?.value) || 'school';
      const clientType = text(form.querySelector('input[name="contact_source_client_type"]')?.value) || selectedType;
      const authorityId = text(form.querySelector('input[name="contact_source_authority_id"]')?.value);
      const schoolId = text(form.querySelector('input[name="contact_source_school_id"]')?.value);

      let contactPanelOpen = false;
      if (clientType === 'other') {
        contactPanelOpen = true;
      } else if (clientType === 'authority') {
        contactPanelOpen = Boolean(authorityId);
      } else {
        contactPanelOpen = Boolean(schoolId);
      }

      const proposalTypeDone = Boolean(text(form.querySelector('[name="activity_type_group"]')?.value));
      ['client', 'proposal', 'summary'].forEach((key) => setPanelOpen(form, key, true));
      setPanelOpen(form, 'contact', contactPanelOpen);
      setPanelOpen(form, 'activity', proposalTypeDone);
    };
    const setupCatalogAttach = (container) => {
      const form = container?.closest?.('[data-pa-form]') || container?.querySelector?.('[data-pa-form]');
      const wrap = form?.querySelector('[data-pa-catalog-attach]');
      const toggleBtn = wrap?.querySelector('[data-pa-catalog-toggle]');
      if (!wrap || !toggleBtn || toggleBtn.dataset.paCatalogBound === 'yes') return;
      toggleBtn.dataset.paCatalogBound = 'yes';
      toggleBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const attached = text(wrap.querySelector('[name="include_catalog"]')?.value) !== 'yes';
        setCatalogAttachState(wrap, attached);
      }, { signal });
    };
    const setupFormStepper = (container) => {
      const form = container?.closest?.('[data-pa-form]') || container?.querySelector?.('[data-pa-form]');
      if (!form || form.dataset.paStepperBound === 'yes') return;
      form.dataset.paStepperBound = 'yes';
      form.addEventListener('input', (event) => {
        const tourComponentInput = event.target?.matches?.('[data-pa-tour-component-price], [data-pa-tour-component-quantity], [data-pa-tour-component-class-name]');
        updateProposalStepper(form);
        calcGrandTotal(form, tourComponentInput ? {
          tourRow: event.target.closest('[data-pa-tour-component-row]'),
          previewDelay: 200
        } : {});
        renderContactChannelsStatus(form);
      }, { signal });
      form.addEventListener('change', (event) => {
        // Pricing selection owns hydration + totals + preview in the capture-phase
        // handler below. The generic form owner handles every other change only.
        if (isProposalPricingSelectionChange(event.target)) return;
        setTimeout(() => { updateProposalStepper(form); calcGrandTotal(form); }, 0);
      }, { signal });
      syncGefenCombinationChoice(form);
      form.querySelector('[data-pa-combine-gefen-approval]')?.addEventListener('change', () => updateLivePreview(form), { signal });
      updateProposalStepper(form);
      setupCatalogAttach(form);
    };

    // ── Type change → re-render items section + update template indicator ────
    const setupTypeChangeHandler = (container) => {
      const form = container?.closest?.('[data-pa-form]') || container?.querySelector?.('[data-pa-form]') || container;
      if (!form) return;
      const typeSelect = form.querySelector('[name="activity_type_group"]');
      if (!typeSelect) return;
      typeSelect.addEventListener('change', (event) => {
        // A type-card click dispatches this one scoped change event. Consume it at
        // the type owner so it cannot also schedule the generic form transaction.
        event.stopPropagation();
        const newType = text(typeSelect.value);
        const tableNoteField = form.querySelector('[data-pa-table-note-field]');
        if (tableNoteField) tableNoteField.hidden = !isNextYearProposalGroup(newType);
        form.dataset.paPreviewSeen = '';
        // Update template indicator
        const indicatorEl = form.querySelector('[data-pa-template-indicator]');
        if (indicatorEl) {
          const tmp = document.createElement('div');
          tmp.innerHTML = templateIndicatorHtml(newType);
          const newIndicator = tmp.firstElementChild;
          if (newIndicator) indicatorEl.replaceWith(newIndicator);
        }
        const currentItems = filterItemsByProposalType(extractItemsFromForm(form), newType);
        const itemsHost = form.querySelector('[data-pa-items-host]');
        if (!itemsHost) return;
        const filteredPricing = filterPricingByProposalType(proposalActivityPricing, newType);
        itemsHost.innerHTML = itemsEditorHtml(currentItems, filteredPricing, newType, { allowManualCourse: text(form.dataset.paAllowManualCourse) === 'yes' });
        const modeEl = form.querySelector('[data-pa-template-mode]');
        if (modeEl && text(form.dataset.paOriginalType) && text(form.dataset.paOriginalType) !== newType) {
          modeEl.textContent = 'סוג ההצעה השתנה';
          modeEl.classList.remove('ds-pa-template-mode--custom');
        }
        updateProposalStepper(form);
        // Newly built controls use the screen's delegated item handler; bind any
        // self-contained picker controls exactly once within the fresh subtree.
        setupActivityPickers(itemsHost);
        calcGrandTotal(form);
      }, { signal });
    };

    // ── Client lock / unlock helpers ──────────────────────────────────────────
    const setAddContactRowState = (form, { visible = false, showNoContactNote = false } = {}) => {
      const addContactRowEl = form?.querySelector('[data-pa-add-contact-row]');
      const noContactNote = form?.querySelector('[data-pa-no-contact-note]');
      if (addContactRowEl) addContactRowEl.hidden = !visible;
      if (noContactNote) noContactNote.hidden = !showNoContactNote;
    };

    const lockClientFields = (form, auth, school, cName, cRole, phone, email, clientName = '', schoolMeta = null, recipient = {}) => {
      const cardEl = form?.querySelector('[data-pa-client-card]');
      const fieldsEl = form?.querySelector('[data-pa-client-fields]');
      const searchRow = form?.querySelector('[data-pa-client-search-row]');
      const results = form?.querySelector('[data-pa-client-results]');
      if (cardEl) { cardEl.innerHTML = clientLockedBannerHtml(auth, school, cName, cRole, phone, email, clientName, schoolMeta, recipient); cardEl.hidden = false; }
      if (fieldsEl) fieldsEl.hidden = true;
      if (searchRow) searchRow.hidden = false;
      if (results) { results.hidden = true; results.innerHTML = ''; }
      const roAuth = form?.querySelector('[data-pa-contact-ro-authority]');
      const roSchoolEl = form?.querySelector('[data-pa-contact-ro-school]');
      const roCtx = form?.querySelector('[data-pa-contact-ro-ctx]');
      if (roAuth) roAuth.value = auth;
      if (roSchoolEl) roSchoolEl.value = school;
      if (roCtx) roCtx.hidden = false;
      form?.querySelectorAll('[data-pa-contact-manual-fields]').forEach((el) => { el.hidden = true; });
      const channelsFields = form?.querySelector('[data-pa-contact-channels-fields]');
      if (channelsFields) channelsFields.hidden = true;
      renderContactChannelsStatus(form);
    };

    const unlockClientFields = (form) => {
      const cardEl = form?.querySelector('[data-pa-client-card]');
      const fieldsEl = form?.querySelector('[data-pa-client-fields]');
      const searchRow = form?.querySelector('[data-pa-client-search-row]');
      if (cardEl) cardEl.hidden = true;
      if (fieldsEl) fieldsEl.hidden = true;
      if (searchRow) searchRow.hidden = false;
      form?.querySelectorAll('[data-pa-contact-manual-fields]').forEach((el) => { el.hidden = true; });
      const roCtx = form?.querySelector('[data-pa-contact-ro-ctx]');
      if (roCtx) roCtx.hidden = true;
      const channelsFields = form?.querySelector('[data-pa-contact-channels-fields]');
      if (channelsFields) channelsFields.hidden = true;
      const channelsStatus = form?.querySelector('[data-pa-contact-channels-status]');
      if (channelsStatus) { channelsStatus.hidden = true; channelsStatus.innerHTML = ''; }
    };

    const applyContactSelectionAfterClient = (form, ctx = {}) => {
      if (!form) return;
      const {
        authority = '',
        school = '',
        authorityId = '',
        schoolId = '',
        clientType = 'school',
        clientName = '',
        semel_mosad = '',
        authority_code = '',
        schoolMeta = null
      } = ctx;

      if (clientType === 'other') {
        const authInput = form.querySelector('input[name="client_authority"]');
        const schoolInput = form.querySelector('input[name="school_framework"]');
        if (authInput) authInput.value = authority;
        if (schoolInput) schoolInput.value = '';
        const otherName = text(form.querySelector('[name="other_client_name"]')?.value);
        setContactSource(form, {
          id: null,
          authority_id: authorityId || null,
          school_id: null,
          semel_mosad: null,
          authority_code: null,
          school_required: 'no',
          client_type: 'other',
          client_name: otherName || clientName || '',
          authority,
          school: '',
          contact_name: text(form.querySelector('input[name="contact_name"]')?.value),
          contact_role: text(form.querySelector('input[name="contact_role"]')?.value),
          phone: text(form.querySelector('input[name="phone"]')?.value),
          mobile: '',
          email: text(form.querySelector('input[name="email"]')?.value)
        });
        form.dataset.paAuthorityId = authorityId;
        form.dataset.paAuthorityName = authority;
        hideSchoolSearchPanel(form);
        const searchField = form.querySelector('[data-pa-client-search-field]');
        const searchFieldWrap = form.querySelector('[data-pa-client-search-field-wrap]');
        const results = form.querySelector('[data-pa-client-results]');
        const input = form.querySelector('[data-pa-client-search-input]');
        if (searchField) searchField.hidden = false;
        if (searchFieldWrap) searchFieldWrap.hidden = false;
        if (input) input.value = authority;
        if (results) { results.hidden = true; results.innerHTML = ''; }
        const pickerHost = form.querySelector('[data-pa-contact-picker-host]');
        if (pickerHost) pickerHost.innerHTML = '';
        setAddContactRowState(form, { visible: false, showNoContactNote: false });
        const card = form.querySelector('[data-pa-client-card]');
        if (card) { card.hidden = true; card.innerHTML = ''; }
        const searchRow = form.querySelector('[data-pa-client-search-row]');
        if (searchRow) searchRow.hidden = false;
        const otherField = form.querySelector('[data-pa-other-client-field]');
        if (otherField) otherField.hidden = false;
        const contactPanel = form.querySelector('[data-pa-step-panel="contact"]');
        if (contactPanel) contactPanel.hidden = false;
        form.querySelectorAll('[data-pa-contact-manual-fields]').forEach((el) => { el.hidden = false; });
        const roCtx = form.querySelector('[data-pa-contact-ro-ctx]');
        if (roCtx) {
          roCtx.hidden = false;
          const roAuth = form.querySelector('[data-pa-contact-ro-authority]');
          const roSchool = form.querySelector('[data-pa-contact-ro-school]');
          if (roAuth) roAuth.value = authority;
          if (roSchool) roSchool.value = '';
        }
        syncOtherRecipientSchoolFieldVisibility(form);
        const channelsFields = form.querySelector('[data-pa-contact-channels-fields]');
        if (channelsFields) channelsFields.hidden = false;
        setContactSelectionMode(form, 'other');
        setPanelOpen(form, 'contact', true);
        setTimeout(() => {
          calcGrandTotal(form);
          updateProposalStepper(form);
          updateLivePreview(form);
        }, 0);
        return;
      }

      const isAuthorityOnly = clientType === 'authority' || clientType === 'other';
      const authInput = form.querySelector('input[name="client_authority"]');
      const schoolInput = form.querySelector('input[name="school_framework"]');
      if (authInput) authInput.value = authority;
      if (schoolInput) schoolInput.value = clientType === 'other' ? '' : school;

      const catalogSchool = schoolMeta || findSchoolCatalogContact(contactOptions, {
        authorityId,
        schoolId,
        authority,
        school
      }) || {};
      const currentSource = contactSourceFromForm(form);
      const pickerHost = form.querySelector('[data-pa-contact-picker-host]');
      // Contact must never be auto-filled on client selection — the school/authority
      // principal metadata is still offered as a pickable option inside contactPickerHtml,
      // but it must not be pre-selected here.
      const defaultContact = null;
      const baseSource = {
        authority_id: authorityId || null,
        school_id: isAuthorityOnly ? null : (schoolId || null),
        semel_mosad: isAuthorityOnly ? '' : (text(semel_mosad) || text(catalogSchool.semel_mosad)),
        authority_code: text(authority_code) || text(currentSource.authority_code) || text(catalogSchool.authority_code),
        school_required: isAuthorityOnly ? 'no' : 'yes',
        client_type: clientType,
        client_name: clientName || school || authority,
        authority,
        school: isAuthorityOnly ? '' : school,
        contact_name: text(defaultContact?.contact_name),
        contact_role: text(defaultContact?.contact_role),
        phone: text(defaultContact?.phone),
        mobile: text(defaultContact?.mobile),
        email: text(defaultContact?.email)
      };

      setPanelOpen(form, 'contact', true);

      fillContactFields(form, baseSource);
      setContactSelectionMode(form, '');
      setContactSource(form, baseSource);
      if (pickerHost) {
        pickerHost.innerHTML = contactPickerHtml(
          contactOptions,
          authority,
          isAuthorityOnly ? '' : school,
          '',
          authorityId,
          isAuthorityOnly ? null : (schoolId || null),
          isAuthorityOnly,
          catalogSchool
        );
        if (pickerHost.children.length) setupContactPicker(pickerHost, form);
        const noContacts = pickerHost.querySelector('[data-pa-contact-picker-state]')?.dataset?.paNoContacts === 'yes';
        setAddContactRowState(form, { visible: !isAuthorityOnly && Boolean(schoolId) && noContacts, showNoContactNote: noContacts });
      }
      lockClientFields(
        form,
        authority,
        isAuthorityOnly ? '' : school,
        text(defaultContact?.contact_name),
        text(defaultContact?.contact_role),
        text(defaultContact?.phone),
        text(defaultContact?.email),
        clientName || school || authority,
        catalogSchool,
        { clientType, schoolId: isAuthorityOnly ? null : schoolId, authorityCode: baseSource.authority_code }
      );

      const searchField = form.querySelector('[data-pa-client-search-field]');
      const schoolSearchPanel = form.querySelector('[data-pa-school-search-panel]');
      const input = form.querySelector('[data-pa-client-search-input]');
      const schoolSearchInput = form.querySelector('[data-pa-school-search-input]');
      const results = form.querySelector('[data-pa-client-results]');
      const schoolResults = form.querySelector('[data-pa-school-results]');
      if (searchField) searchField.hidden = false;
      if (schoolSearchPanel) schoolSearchPanel.hidden = clientType !== 'school';
      if (input) input.value = authority;
      if (schoolSearchInput) schoolSearchInput.value = isAuthorityOnly ? '' : school;
      if (results) { results.hidden = true; results.innerHTML = ''; }
      if (schoolResults) { schoolResults.hidden = true; schoolResults.innerHTML = ''; }
      setPanelOpen(form, 'contact', true);
      setTimeout(() => {
        calcGrandTotal(form);
        updateProposalStepper(form);
        const contactSelect = form.querySelector('[data-pa-contact-select]');
        if (contactSelect && !contactSelect.disabled) contactSelect.focus({ preventScroll: true });
      }, 0);
    };
    const fillContactFields = (form, contact) => {
      if (!form || !contact) return;
      const map = {
        contact_name: text(contact.contact_name),
        contact_role: text(contact.contact_role),
        // The proposal phone field stores business mobile only; never fall back to a landline.
        phone:        text(contact.mobile || ''),
        email:        text(contact.email || '')
      };
      for (const [name, value] of Object.entries(map)) {
        const input = form.querySelector(`input[name="${name}"]`);
        if (input) input.value = value;
      }
      renderContactChannelsStatus(form);
    };

    const setContactSource = (form, contact = {}) => {
      setContactSourceFields(form, contact || {});
    };

    const renderContactChannelsStatus = (form) => {
      const statusHost = form?.querySelector('[data-pa-contact-channels-status]');
      if (!statusHost) return;
      const contactName = text(form.querySelector('input[name="contact_name"]')?.value);
      if (!contactName) {
        statusHost.hidden = true;
        statusHost.innerHTML = '';
        return;
      }
      const hasEmail = Boolean(text(form.querySelector('input[name="email"]')?.value));
      const hasMobile = Boolean(text(form.querySelector('input[name="phone"]')?.value));
      const fieldsBlock = form.querySelector('[data-pa-contact-channels-fields]');
      const fieldsOpen = Boolean(fieldsBlock && !fieldsBlock.hidden);
      statusHost.hidden = false;
      statusHost.innerHTML = contactChannelsStatusHtml(hasEmail, hasMobile, fieldsOpen);
    };

    const syncContactChannelsToSource = async (form) => {
      renderContactChannelsStatus(form);
      if (!canUpdateClientContacts(state)) return;
      const sourceId = text(form?.querySelector('input[name="contact_source_id"]')?.value);
      const sourceTable = text(form?.querySelector('input[name="contact_source_table"]')?.value);
      const ref = text(form.querySelector('[name="client_contact_ref"]')?.value);
      if (!ref && (sourceTable !== 'contacts_schools' || !sourceId)) return;
      const emailVal = text(form.querySelector('input[name="email"]')?.value);
      const mobileVal = text(form.querySelector('input[name="phone"]')?.value);
      try {
        if (ref) {
          const { error } = await api.manageClientContact({ p_action: 'edit', p_ref: ref, p_fields: { mobile: mobileVal, email: emailVal } });
          if (error) throw error;
        } else await api.updateUnifiedContactRecord({ source_table: sourceTable, source_id: sourceId, fields: { mobile: mobileVal, email: emailVal } });
        const match = contactOptions.find((c) => text(c.id) === sourceId && text(c.source_table) === sourceTable);
        if (match) { match.mobile = mobileVal; match.email = emailVal; }
        showToast('פרטי הקשר עודכנו במקור', 'success', 1800);
      } catch (err) {
        // Best-effort sync only — never blocks saving the proposal itself.
        // eslint-disable-next-line no-console
        console.warn('[proposals-agreements] contact channel sync failed', err?.message || err);
      }
    };

    const setupContactChannelsPanel = (form) => {
      if (!form || form.dataset.paContactChannelsBound === 'yes') return;
      form.dataset.paContactChannelsBound = 'yes';
      form.addEventListener('click', (event) => {
        const toggleBtn = event.target?.closest?.('[data-pa-contact-channels-toggle]');
        if (!toggleBtn) return;
        const fieldsBlock = form.querySelector('[data-pa-contact-channels-fields]');
        if (fieldsBlock) fieldsBlock.hidden = false;
        renderContactChannelsStatus(form);
        fieldsBlock?.querySelector('input[name="phone"]')?.focus();
      }, { signal });
      form.addEventListener('change', (event) => {
        const target = event.target;
        if (!target?.closest?.('[data-pa-contact-channels-fields]')) return;
        if (target.name !== 'phone' && target.name !== 'email') return;
        syncContactChannelsToSource(form);
      }, { signal });
    };

    const setContactSelectionMode = (form, mode = '') => {
      const input = form?.querySelector('input[name="contact_selection_mode"]');
      if (input) input.value = mode;
    };

    const contactSourceFromForm = (form) => ({
      id: '',
      authority_id: text(form?.querySelector('input[name="contact_source_authority_id"]')?.value) || null,
      school_id: text(form?.querySelector('input[name="contact_source_school_id"]')?.value) || null,
      semel_mosad: text(form?.querySelector('input[name="contact_source_semel_mosad"]')?.value) || null,
      authority_code: text(form?.querySelector('input[name="contact_source_authority_code"]')?.value) || null,
      school_required: text(form?.querySelector('input[name="contact_source_school_required"]')?.value) || 'yes',
      client_type: text(form?.querySelector('input[name="contact_source_client_type"]')?.value) || 'school',
      client_name: text(form?.querySelector('input[name="contact_source_client_name"]')?.value),
      authority: text(form?.querySelector('input[name="contact_source_authority"]')?.value),
      school: text(form?.querySelector('input[name="contact_source_school"]')?.value),
      contact_name: '',
      contact_role: '',
      phone: '',
      mobile: '',
      email: ''
    });

    const showManualContactFields = (form) => {
      if (!form) return;
      form.querySelectorAll('[data-pa-contact-manual-fields]').forEach((el) => { el.hidden = false; });
      const roCtx = form.querySelector('[data-pa-contact-ro-ctx]');
      if (roCtx) roCtx.hidden = false;
      const channelsFields = form.querySelector('[data-pa-contact-channels-fields]');
      if (channelsFields) channelsFields.hidden = false;
      setContactSelectionMode(form, 'other');
      setContactSource(form, contactSourceFromForm(form));
      fillContactFields(form, {});
      form.querySelector('input[name="contact_name"]')?.focus();
    };

    const setupContactPicker = (container, form) => {
      const contactSelect = container?.querySelector?.('[data-pa-contact-select]');
      if (!contactSelect) return;
      const client = contactSourceFromForm(form);
      if (client.school_id || client.authority_id) {
        contactSelect.disabled = true;
        const saved = form.elements.client_contact_ref?.value ||
          (form.elements.contact_source_id?.value && form.elements.contact_source_table?.value === 'contacts_schools'
            ? 'contacts_schools:' + form.elements.contact_source_id.value : '');
        contactSelect.replaceChildren(new Option('טוען אנשי קשר…', ''));
        api.contactsForSchool(client.school_id, client.school, client.authority, client.authority_id).then(items => {
          if (!form.contains(contactSelect) || signal?.aborted) return;
          contactSelect.replaceChildren(new Option('— בחרו איש קשר —', ''));
          for (const item of items) {
            if (item.ref === 'proposal_row:' + form.elements.id?.value) continue;
            const c = { ...client, ...item, id: item.source_id };
            const option = new Option([c.contact_name, c.contact_role, c.mobile].filter(Boolean).join(' — '), item.ref);
            option.dataset.paContactOption = encodeURIComponent(JSON.stringify(c));
            contactSelect.add(option);
            if (saved === item.ref) option.selected = true;
          }
          if (saved && !contactSelect.value) {
            const unavailable = new Option('שיוך קיים שאינו זמין לבחירה', saved, true, true);
            unavailable.disabled = true;
            contactSelect.add(unavailable);
          }
          if (canUpdateClientContacts(state)) {
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'ds-btn ds-btn--sm';
            edit.textContent = 'עריכה במאגר הלקוח';
            const selected = () => items.find(item => item.ref === contactSelect.value);
            edit.hidden = !selected();
            contactSelect.addEventListener('change', () => { edit.hidden = !selected(); }, {signal});
            edit.onclick = async () => {
              const item = selected();
              if (!item || !canUpdateClientContacts(state)) return;
              const {editDirectoryContact} = await import('../contact-editor.js');
              editDirectoryContact(item, async () => {
                const contacts = await api.contactsForSchool(client.school_id, client.school, client.authority, client.authority_id);
                const fresh = contacts.find(c => c.ref === item.ref);
                if (!fresh || selected() !== item || !form.contains(contactSelect)) return;
                Object.assign(item, fresh);
                const option = contactSelect.selectedOptions[0];
                option.dataset.paContactOption = encodeURIComponent(JSON.stringify({...client,...fresh,id:fresh.source_id}));
                option.textContent = [fresh.contact_name, fresh.contact_role, fresh.mobile].filter(Boolean).join(' — ');
                contactSelect.dispatchEvent(new Event('change', { bubbles:true }));
              });
            };
            contactSelect.after(edit);
          }
          setAddContactRowState(form, {visible: !!client.school_id && !items.length, showNoContactNote: !items.length});
          contactSelect.add(new Option('אחר', '__pa_other_contact__'));
          contactSelect.add(new Option('הסרת שיוך מההצעה', '__unlink__'));
          contactSelect.disabled = false;
        }).catch(() => contactSelect.replaceChildren(new Option('טעינת אנשי הקשר נכשלה', '')));
      }
      contactSelect.addEventListener('change', () => {
        const key = contactSelect.value;
        if (key === '__unlink__') {
          setContactSource(form, contactSourceFromForm(form));
          fillContactFields(form, {});
          setContactSelectionMode(form, '');
          contactSelect.value = '';
          lockClientFields(form, client.authority, client.school, '', '', '', '', client.client_name, client,
            {clientType:client.client_type, schoolId:client.school_id, authorityCode:client.authority_code});
          return;
        }
        if (key === '__pa_other_contact__') {
          lockClientFields(
            form,
            text(form.querySelector('input[name="contact_source_authority"]')?.value),
            text(form.querySelector('input[name="contact_source_school"]')?.value),
            '', '', '', '',
            text(form.querySelector('input[name="contact_source_client_name"]')?.value),
            null,
            {
              clientType: text(form.querySelector('input[name="contact_source_client_type"]')?.value),
              schoolId: text(form.querySelector('input[name="contact_source_school_id"]')?.value),
              authorityCode: text(form.querySelector('input[name="contact_source_authority_code"]')?.value)
            }
          );
          showManualContactFields(form);
          return;
        }
        if (!key) return;
        let contact = contactOptions.find((c) => contactOptionKey(c) === key);
        if (!contact) {
          const encoded = contactSelect.selectedOptions?.[0]?.dataset?.paContactOption || '';
          try { contact = encoded ? JSON.parse(decodeURIComponent(encoded)) : null; } catch { contact = null; }
        }
        if (contact) {
          setContactSelectionMode(form, '');
          fillContactFields(form, contact);
          setContactSource(form, contact);
          setAddContactRowState(form, { visible: false, showNoContactNote: false });
          lockClientFields(form, text(contact.authority), text(contact.school), text(contact.contact_name), text(contact.contact_role), text(contact.mobile || ''), text(contact.email || ''), text(contact.client_name) || text(contact.school) || text(contact.authority), contact, { clientType: text(contact.client_type), schoolId: text(contact.school_id), authorityCode: text(contact.authority_code) });
          if (form) setTimeout(() => calcGrandTotal(form), 0);
        }
      }, { signal });
    };

    const setupActivityPickers = (container) => {
      container?.querySelectorAll?.('[data-pa-activity-picker]').forEach((picker) => {
        if (picker.dataset.paActivityBound === 'yes') return;
        picker.dataset.paActivityBound = 'yes';
        const trigger = picker.querySelector('[data-pa-activity-toggle]');
        const dropdown = picker.querySelector('[data-pa-activity-dropdown]');
        const chipsHost = picker.querySelector('[data-pa-activity-chips]');
        const hiddenHost = picker.querySelector('[data-pa-activity-hidden-inputs]');
        const search = picker.querySelector('[data-pa-activity-search]');
        const options = Array.from(picker.querySelectorAll('.ds-pa-activity-option'));
        const updatePicker = () => {
          const selected = options
            .filter((option) => option.querySelector('input[type="checkbox"]')?.checked)
            .map((option) => text(option.querySelector('input[type="checkbox"]')?.value))
            .filter(Boolean);
          if (hiddenHost) {
            hiddenHost.innerHTML = selected.map((value) => `<input type="hidden" name="activity_names" value="${escapeHtml(value)}">`).join('');
          }
          if (chipsHost) {
            chipsHost.innerHTML = selected.map((value) => `<span class="ds-pa-chip">${escapeHtml(value)}</span>`).join('');
          }
          if (trigger) trigger.textContent = selected.length ? `${selected.length} פעילויות נבחרו` : 'בחרו פעילויות';
        };
        trigger?.addEventListener('click', () => {
          if (trigger.disabled || trigger.getAttribute('aria-disabled') === 'true') return;
          if (!dropdown) return;
          dropdown.hidden = !dropdown.hidden;
          trigger.setAttribute('aria-expanded', dropdown.hidden ? 'false' : 'true');
          if (!dropdown.hidden) search?.focus?.();
        }, { signal });
        picker.querySelectorAll('input[type="checkbox"]').forEach((input) => {
          input.addEventListener('change', updatePicker, { signal });
        });
        search?.addEventListener('input', () => {
          const q = normalizeSearch(search.value);
          options.forEach((option) => {
            option.hidden = q ? !normalizeSearch(option.textContent).includes(q) : false;
          });
        }, { signal });
        updatePicker();
      });
    };

    const clientSearchMatches = (query, step, form) => {
      const q = normalizeSearch(query);
      if (!q || q.length < 2) return [];
      const selectedAuthorityId = form?.dataset?.paAuthorityId || '';
      const seen = new Set();
      return contactOptions.filter((c) => {
        if (step === 'authority') {
          if (c._catalog_source !== 'authorities') return false;
          const haystack = [
            c.authority_name, c.authority, c.client_name, c.long_name,
            c.authority_code, c.district, c.authority_type
          ].map(normalizeSearch).join(' ');
          if (!haystack.includes(q)) return false;
          const key = [text(c.authority_id), catalogAuthorityName(c)].join('||');
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }
        if (step === 'school') {
          if (c._catalog_source !== 'schools') return false;
          if (selectedAuthorityId && !catalogIdMatch(c.authority_id, selectedAuthorityId)) return false;
          const haystack = [
            c.school_name, c.school, c.client_name, c.semel_mosad, c.city, c.district
          ].map(normalizeSearch).join(' ');
          if (!haystack.includes(q)) return false;
          const key = [text(c.school_id), catalogSchoolName(c)].join('||');
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        }
        return false;
      }).slice(0, 20);
    };

    const clientResultLabel = (contact, step) => {
      if (step === 'authority') {
        return catalogAuthorityName(contact);
      }
      const schoolName = catalogSchoolName(contact);
      const semel = text(contact.semel_mosad);
      return semel ? `${schoolName} (סמל: ${semel})` : schoolName;
    };

    const resetClientSearchPanels = (form) => {
      if (!form) return;
      form.dataset.paSearchStep = 'authority';
      delete form.dataset.paAuthorityId;
      delete form.dataset.paAuthorityName;
      const searchField = form.querySelector('[data-pa-client-search-field]');
      const results = form.querySelector('[data-pa-client-results]');
      if (searchField) searchField.hidden = false;
      hideSchoolSearchPanel(form);
      if (results) { results.hidden = true; results.innerHTML = ''; }
      const searchInput = form.querySelector('[data-pa-client-search-input]');
      if (searchInput) searchInput.value = '';
      setPanelOpen(form, 'contact', selectedRecipientType(form) === 'other');
      const pickerHost = form.querySelector('[data-pa-contact-picker-host]');
      if (pickerHost) pickerHost.innerHTML = '';
      if (selectedRecipientType(form) !== 'other') {
        form.querySelectorAll('[data-pa-contact-manual-fields]').forEach((el) => { el.hidden = true; });
      }
    };

    const showSchoolSearchPanel = (form, authorityName) => {
      if (selectedRecipientType(form) !== 'school') return;
      const searchField = form.querySelector('[data-pa-client-search-field]');
      const results = form.querySelector('[data-pa-client-results]');
      const schoolSearchPanel = form.querySelector('[data-pa-school-search-panel]');
      if (searchField) searchField.hidden = false;
      if (results) { results.hidden = true; results.innerHTML = ''; }
      if (schoolSearchPanel) {
        schoolSearchPanel.hidden = false;
        const nameEl = schoolSearchPanel.querySelector('[data-pa-step-authority-name-school]');
        if (nameEl) nameEl.textContent = authorityName;
      }
      form.dataset.paSearchStep = 'school';
      const schoolSearchInput = form.querySelector('[data-pa-school-search-input]');
      if (schoolSearchInput) {
        schoolSearchInput.value = '';
        schoolSearchInput.focus();
      }
      const schoolResults = form.querySelector('[data-pa-school-results]');
      if (schoolResults) { schoolResults.hidden = true; schoolResults.innerHTML = ''; }
      setPanelOpen(form, 'contact', false);
    };

    const applyClientSearchMode = (form) => {
      if (!form) return;
      if (!form.dataset.paSearchStep) form.dataset.paSearchStep = 'authority';
      if (selectedRecipientType(form) === 'other') hideSchoolSearchPanel(form);
      const clientFieldsEl = form?.querySelector('[data-pa-client-fields]');
      const clientCardEl = form?.querySelector('[data-pa-client-card]');
      const isLocked = clientCardEl && !clientCardEl.hidden && clientCardEl.children.length > 0;
      if (clientFieldsEl) clientFieldsEl.hidden = true;
      if (!isLocked) {
        form?.querySelectorAll('[data-pa-contact-manual-fields]').forEach((el) => { el.hidden = true; });
        const addContactRowEl = form?.querySelector('[data-pa-add-contact-row]');
        if (addContactRowEl) addContactRowEl.hidden = true;
      }
    };

    const applyAuthoritySelection = (form, contact) => {
      if (!form || !contact) return;
      if (selectedRecipientType(form) !== 'school') return;
      const authorityName = catalogAuthorityName(contact);
      const authorityId = text(contact.authority_id) || '';
      form.dataset.paAuthorityId = authorityId;
      form.dataset.paAuthorityName = authorityName;
      form.dataset.paNewClient = 'no';

      const authInput = form.querySelector('input[name="client_authority"]');
      const schoolInput = form.querySelector('input[name="school_framework"]');
      if (authInput) authInput.value = authorityName;
      if (schoolInput) schoolInput.value = '';

      setContactSource(form, {
        authority_id: authorityId || null,
        school_id: null,
        authority_code: text(contact.authority_code),
        school_required: 'yes',
        client_type: 'school',
        client_name: authorityName,
        authority: authorityName,
        school: '',
        contact_name: '',
        contact_role: '',
        phone: '',
        mobile: '',
        email: ''
      });

      showSchoolSearchPanel(form, authorityName);
      updateProposalStepper(form);
    };

    const selectExistingClient = (form, contact, step) => {
      if (!form || !contact) return;

      if (step === 'authority') {
        const selectedType = text(form.querySelector('input[name="client_type_selector"]:checked')?.value) || 'school';
        if (selectedType === 'other') {
          const authorityName = catalogAuthorityName(contact);
          const authorityId = text(contact.authority_id) || '';
          const otherClientName = text(form.querySelector('[name="other_client_name"]')?.value);
          form.dataset.paAuthorityId = authorityId;
          form.dataset.paAuthorityName = authorityName;
          form.dataset.paNewClient = 'no';
          applyContactSelectionAfterClient(form, {
            authority: authorityName, school: '', authorityId, schoolId: '',
            clientType: 'other', clientName: otherClientName || authorityName,
            authority_code: text(contact.authority_code)
          });
        } else if (selectedType === 'authority') {
          const authorityName = catalogAuthorityName(contact);
          const authorityId = text(contact.authority_id) || '';
          form.dataset.paAuthorityId = authorityId;
          form.dataset.paAuthorityName = authorityName;
          form.dataset.paNewClient = 'no';
          applyContactSelectionAfterClient(form, {
            authority: authorityName,
            school: '',
            authorityId,
            schoolId: '',
            clientType: 'authority',
            clientName: authorityName,
            authority_code: text(contact.authority_code)
          });
        } else {
          applyAuthoritySelection(form, contact);
        }
        return;
      }

      if (step === 'school') {
        if (selectedRecipientType(form) !== 'school') return;
        form.dataset.paNewClient = 'no';
        const storedAuthorityId = form.dataset.paAuthorityId || '';
        const storedAuthorityName = form.dataset.paAuthorityName || '';
        const authorityId = text(contact.authority_id) || storedAuthorityId;
        const authority = storedAuthorityName || catalogAuthorityName(contact);
        const school = catalogSchoolName(contact);
        const schoolId = text(contact.school_id);
        applyContactSelectionAfterClient(form, {
          authority,
          school,
          authorityId,
          schoolId,
          clientType: 'school',
          clientName: school,
          semel_mosad: text(contact.semel_mosad),
          schoolMeta: contact
        });
      }
    };

    const renderClientResults = (form, step, input, resultsHost) => {
      if (!input || !resultsHost) return;
      const matches = clientSearchMatches(input.value, step, form);
      if (!text(input.value) || text(input.value).length < 2) {
        resultsHost.innerHTML = '<p class="ds-pa-client-results-empty">הקלידו לפחות שני תווים לחיפוש.</p>';
        resultsHost.hidden = true;
        return;
      }
      if (!matches.length) {
        const stepLabel = step === 'school' ? 'בית ספר' : 'רשות';
        resultsHost.innerHTML = `<p class="ds-pa-client-results-empty">לא נמצאה ${stepLabel} ברשימה. נסו שם אחר, שם מלא או קוד רשות.</p>`;
        resultsHost.hidden = false;
        return;
      }
      const isAuthorityStep = step === 'authority';
      resultsHost.innerHTML = matches.map((contact, idx) => {
        let metaParts;
        if (isAuthorityStep) {
          const authorityType = text(contact.authority_type || '');
          const authorityCode = text(contact.authority_code || '');
          const district = text(contact.district || '');
          metaParts = [authorityType, district, authorityCode ? `קוד ${authorityCode}` : ''].filter(Boolean);
        } else {
          const semel = text(contact.semel_mosad || '');
          metaParts = [semel ? `סמל ${semel}` : ''].filter(Boolean);
        }
        return `<button type="button" class="ds-pa-client-result" data-pa-client-result="${idx}">
          <strong>${escapeHtml(clientResultLabel(contact, step))}</strong>
          ${metaParts.length ? `<span class="ds-pa-client-result-meta">${escapeHtml(metaParts.join(' · '))}</span>` : ''}
        </button>`;
      }).join('');
      resultsHost.hidden = false;
      resultsHost.querySelectorAll('[data-pa-client-result]').forEach((btn) => {
        btn.addEventListener('click', () => selectExistingClient(form, matches[Number(btn.dataset.paClientResult)], step), { signal });
      });
    };


    const applyRecipientTypeMode = (form, { resetData = false } = {}) => {
      if (!form) return;
      const selected = text(form.querySelector('input[name="client_type_selector"]:checked')?.value) || 'school';

      if (resetData) {
        resetRecipientDependentFields(form, selected);
      }

      const card = form.querySelector('[data-pa-client-card]');
      const locked = card && !card.hidden && card.children.length > 0;
      const otherField = form.querySelector('[data-pa-other-client-field]');
      const contactPanel = form.querySelector('[data-pa-step-panel="contact"]');
      const searchFieldWrap = form.querySelector('[data-pa-client-search-field-wrap]');
      const searchRow = form.querySelector('[data-pa-client-search-row]');
      const schoolSearchPanel = form.querySelector('[data-pa-school-search-panel]');
      const manualFields = form.querySelectorAll('[data-pa-contact-manual-fields]');
      const channelsFields = form.querySelector('[data-pa-contact-channels-fields]');
      const channelsStatus = form.querySelector('[data-pa-contact-channels-status]');
      const roCtx = form.querySelector('[data-pa-contact-ro-ctx]');

      if (selected === 'other') {
        if (searchRow) searchRow.hidden = false;
        if (searchFieldWrap) searchFieldWrap.hidden = true;
        hideSchoolSearchPanel(form);
        if (otherField) otherField.hidden = false;
        if (contactPanel) contactPanel.hidden = false;
        manualFields.forEach((el) => { el.hidden = false; });
        if (roCtx) roCtx.hidden = locked || !text(form.querySelector('input[name="contact_source_authority_id"]')?.value);
        syncOtherRecipientSchoolFieldVisibility(form);
        if (channelsFields) channelsFields.hidden = false;
        if (!locked) setContactSelectionMode(form, 'other');
        renderContactChannelsStatus(form);
      } else if (selected === 'authority') {
        if (otherField) otherField.hidden = true;
        if (searchRow) searchRow.hidden = false;
        if (searchFieldWrap) searchFieldWrap.hidden = false;
        hideSchoolSearchPanel(form);
        if (!locked) {
          if (contactPanel) contactPanel.hidden = true;
          manualFields.forEach((el) => { el.hidden = true; });
          if (channelsFields) channelsFields.hidden = true;
          if (channelsStatus) { channelsStatus.hidden = true; channelsStatus.innerHTML = ''; }
          if (roCtx) roCtx.hidden = true;
        }
        applyClientSearchMode(form);
      } else {
        if (otherField) otherField.hidden = true;
        if (searchRow) searchRow.hidden = false;
        if (searchFieldWrap) searchFieldWrap.hidden = false;
        if (schoolSearchPanel) schoolSearchPanel.hidden = text(form.dataset.paSearchStep) !== 'school' && !locked;
        if (!locked) {
          if (contactPanel) contactPanel.hidden = true;
          manualFields.forEach((el) => { el.hidden = true; });
          if (channelsFields) channelsFields.hidden = true;
          if (channelsStatus) { channelsStatus.hidden = true; channelsStatus.innerHTML = ''; }
          if (roCtx) roCtx.hidden = true;
        }
        applyClientSearchMode(form);
      }

      calcGrandTotal(form);
      updateProposalStepper(form);
      if (resetData) updateLivePreview(form);
    };

    const setupRecipientTypeSelector = (form) => {
      if (!form || form.dataset.paRecipientTypeBound === 'yes') return;
      form.dataset.paRecipientTypeBound = 'yes';
      form.querySelectorAll('input[name="client_type_selector"]').forEach((input) => {
        input.addEventListener('change', () => applyRecipientTypeMode(form, { resetData: true }), { signal });
      });
      form.querySelector('[name="other_client_name"]')?.addEventListener('input', () => {
        const selected = text(form.querySelector('input[name="client_type_selector"]:checked')?.value);
        if (selected !== 'other') return;
        const otherName = text(form.querySelector('[name="other_client_name"]')?.value);
        const currentSource = contactSourceFromForm(form);
        const nextSource = {
          ...emptyContactSourceForRecipientType('other', otherName),
          authority_id: currentSource.authority_id,
          authority: currentSource.authority,
          client_name: otherName,
          contact_name: text(form.querySelector('input[name="contact_name"]')?.value),
          contact_role: text(form.querySelector('input[name="contact_role"]')?.value),
          phone: text(form.querySelector('input[name="phone"]')?.value),
          email: text(form.querySelector('input[name="email"]')?.value)
        };
        setContactSourceFields(form, nextSource);
        calcGrandTotal(form);
        updateLivePreview(form);
      }, { signal });
      applyRecipientTypeMode(form);
    };

    const setupClientSelector = (container) => {
      const form = container?.querySelector?.('[data-pa-form]') || container?.closest?.('[data-pa-form]') || (container?.matches?.('[data-pa-form]') ? container : null);
      if (!form || form.dataset.paClientSearchBound === 'yes') return;
      form.dataset.paClientSearchBound = 'yes';
      setupRecipientTypeSelector(form);
      setupContactChannelsPanel(form);
      applyClientSearchMode(form);
      // Init contact area for forms already locked on mount (edit mode)
      const initCard = form.querySelector('[data-pa-client-card]');
      const initIsLocked = initCard && !initCard.hidden && initCard.children.length > 0;
      if (initIsLocked) {
        const roAuthInit = form.querySelector('[data-pa-contact-ro-authority]');
        const roSchoolInit = form.querySelector('[data-pa-contact-ro-school]');
        const roCtxInit = form.querySelector('[data-pa-contact-ro-ctx]');
        if (roAuthInit) roAuthInit.value = text(form.querySelector('input[name="client_authority"]')?.value || '');
        if (roSchoolInit) roSchoolInit.value = text(form.querySelector('input[name="school_framework"]')?.value || '');
        if (roCtxInit) roCtxInit.hidden = false;
      }
      renderContactChannelsStatus(form);
      const runClientSearch = async (step, inputSelector, resultsSelector) => {
        await ensureContacts('client-search');
        if (signal.aborted || !form.isConnected) return;
        renderClientResults(form, step, form.querySelector(inputSelector), form.querySelector(resultsSelector));
      };
      form.querySelector('[data-pa-client-search-input]')?.addEventListener('input', () => {
        runClientSearch('authority', '[data-pa-client-search-input]', '[data-pa-client-results]');
      }, { signal });
      form.querySelector('[data-pa-school-search-input]')?.addEventListener('input', () => {
        runClientSearch('school', '[data-pa-school-search-input]', '[data-pa-school-results]');
      }, { signal });
    };


    const syncGefenCombinationChoice = (form) => {
      const wrap = form?.querySelector?.('[data-pa-gefen-combination-choice]');
      const checkbox = wrap?.querySelector?.('[data-pa-combine-gefen-approval]');
      if (!wrap || !checkbox) return;
      const group = normalizeProposalGroup(form.querySelector('[name="activity_type_group"]')?.value);
      const visible = group === 'gefen' || isNextYearProposalGroup(group);
      const items = extractItemsFromForm(form);
      const eligible = visible && gefenApprovalItems({ activity_type_group: group }, items).length > 0;
      wrap.hidden = !visible;
      checkbox.disabled = !eligible;
      if (!eligible) checkbox.checked = false;
      const help = wrap.querySelector('[data-pa-gefen-combination-help]');
      if (help) help.textContent = eligible
        ? 'האישור יצורף כעמוד נוסף ל־PDF הסופי.'
        : 'ניתן לצרף את האישור רק לאחר הוספת פריט גפ״ן זכאי.';
    };

    const previewControllers = new WeakMap();
    const getPreviewController = (form) => {
      let controller = previewControllers.get(form);
      if (controller) return controller;
      controller = new ProposalEditorController(form, {
        readState: (activeForm) => payloadFromForm(activeForm),
        calculate: (activeForm, options) => calculateGrandTotalDom(activeForm, options),
        renderPreview: renderLivePreview
      });
      previewControllers.set(form, controller);
      return controller;
    };
    const updateLivePreview = (container, delay = 0) => {
      const form = container?.closest?.('[data-pa-form]') || (container?.matches?.('[data-pa-form]') ? container : null);
      if (!form) return;
      syncGefenCombinationChoice(form);
      getPreviewController(form).change({ delay, recalculate: false });
    };

    function renderLivePreview(form, payload) {
      const previewHost = form?.querySelector?.('[data-pa-live-preview]');
      if (!form || !previewHost) return;
      const row = normalizeProposalAgreementRow({
        ...payload,
        id: text(form.dataset.paId),
        proposal_date: payload.proposal_date || localDateInputValue()
      });
      const templateSections = filterTemplateSectionsForGroup(proposalTemplateSections, row.activity_type_group);
      const nextHtml = proposalPreviewBodyHtml(row, payload._items || [], templateSections);
      if (previewHost.innerHTML === nextHtml) return;
      previewHost.innerHTML = nextHtml;
      proposalPdfDocumentNormalizer?.(previewHost);
    }

    // ── Items calc ────────────────────────────────────────────────────────────
    const calcItemRow = (rowEl) => {
      const qty = parseFloat(rowEl.querySelector('[data-pa-item-qty]')?.value || '0') || 0;
      const price = parseFloat(rowEl.querySelector('[data-pa-item-price]')?.value || '0') || 0;
      const totalInput = rowEl.querySelector('[data-pa-item-total]');
      const totalDisplay = rowEl.querySelector('[data-pa-item-total-display]');
      const total = qty && price ? qty * price : 0;
      const totalValue = total ? total.toFixed(2) : '';
      const totalText = total ? `₪ ${formatCurrency(total)}` : '';
      if (totalInput && totalInput.value !== totalValue) totalInput.value = totalValue;
      if (totalDisplay && totalDisplay.textContent !== totalText) totalDisplay.textContent = totalText;
      return total;
    };

    const calcTourComponentRow = (row) => {
      const typeInput = row.querySelector('[data-pa-tour-component-type]');
      const component_type = text(typeInput?.value);
      const classNameField = row.querySelector('[data-pa-tour-class-name-field]');
      const classFieldHidden = component_type !== 'class';
      if (classNameField && classNameField.hidden !== classFieldHidden) classNameField.hidden = classFieldHidden;
      const classNameInput = row.querySelector('[data-pa-tour-component-class-name]');
      const customLabel = component_type === 'class' ? text(classNameInput?.value) : null;
      const labelInput = row.querySelector('[data-pa-tour-component-label]');
      const label = customLabel || TOUR_COST_COMPONENT_LABELS.get(component_type) || text(labelInput?.value);
      if (labelInput && labelInput.value !== label) labelInput.value = label;
      const unit_price = numberValue(row.querySelector('[data-pa-tour-component-price]')?.value) ?? 0;
      const quantity = numberValue(row.querySelector('[data-pa-tour-component-quantity]')?.value) ?? 1;
      const total_price = unit_price * quantity;
      const totalValue = total_price ? total_price.toFixed(2) : '';
      const rowTotal = row.querySelector('[data-pa-tour-component-total]');
      if (rowTotal && rowTotal.value !== totalValue) rowTotal.value = totalValue;
      return { component_type, label, unit_price, quantity, total_price };
    };

    const calcTourTotal = (container, changedRow = null) => {
      const details = container.querySelector('[data-pa-tour-details]');
      if (!details) return null;
      const totalInput = details.querySelector('[data-pa-tour-total]');
      const costComponents = Array.from(details.querySelectorAll('[data-pa-tour-component-row]')).map((row) => {
        if (!changedRow || row === changedRow) return calcTourComponentRow(row);
        return {
          component_type: text(row.querySelector('[data-pa-tour-component-type]')?.value),
          label: text(row.querySelector('[data-pa-tour-component-label]')?.value),
          unit_price: numberValue(row.querySelector('[data-pa-tour-component-price]')?.value) ?? 0,
          quantity: numberValue(row.querySelector('[data-pa-tour-component-quantity]')?.value) ?? 1,
          total_price: numberValue(row.querySelector('[data-pa-tour-component-total]')?.value) ?? 0
        };
      });
      const calculated = calculateTourTotal({ costComponents });
      const totalValue = calculated ? calculated.toFixed(2) : '';
      if (totalInput && totalInput.value !== totalValue) totalInput.value = totalValue;
      return calculated ?? 0;
    };

    /**
     * Per-area totals for proposals split into internal groups (תשפ״ז courses and
     * workshops). Reuses the same row calculation as the grand total so the two can
     * never disagree.
     */
    const calcGroupTotals = (container) => {
      container.querySelectorAll('[data-pa-items-group]').forEach((section) => {
        const groupKey = text(section.dataset.paItemsGroup);
        const totalEl = section.querySelector(`[data-pa-group-total="${groupKey}"]`);
        if (!totalEl) return;
        let groupTotal = 0;
        section.querySelectorAll('[data-pa-item-row]').forEach((rowEl) => { groupTotal += calcItemRow(rowEl); });
        totalEl.textContent = groupTotal ? `₪ ${formatCurrency(groupTotal)}` : '₪ 0';
        const row = section.querySelector(`[data-pa-items-group-total-row="${groupKey}"]`);
        if (row) row.hidden = !section.querySelector('[data-pa-item-row]');
      });
    };

    const calculateGrandTotalDom = (container, options = {}) => {
      let subtotal = calcTourTotal(container, options.tourRow);
      if (subtotal == null) {
        subtotal = 0;
        container.querySelectorAll('[data-pa-item-row]').forEach((rowEl) => { subtotal += calcItemRow(rowEl); });
      }
      calcGroupTotals(container);
      const discountType = text(container.querySelector('[data-pa-discount-type]')?.value) || 'amount';
      const discountValue = parseFloat(container.querySelector('[data-pa-discount-value]')?.value || '0') || 0;
      const discount = discountType === 'percent' ? subtotal * (Math.min(discountValue, 100) / 100) : Math.min(discountValue, subtotal);
      const sum = Math.max(subtotal - discount, 0);
      const el = container.querySelector('[data-pa-grand-total]');
      const grandTotalText = sum ? `₪ ${formatCurrency(sum)}` : '₪ 0';
      if (el && el.textContent !== grandTotalText) el.textContent = grandTotalText;
      const subtotalEl = container.querySelector('[data-pa-summary-subtotal]');
      const subtotalText = subtotal ? `₪ ${formatCurrency(subtotal)}` : '₪ 0';
      if (subtotalEl && subtotalEl.textContent !== subtotalText) subtotalEl.textContent = subtotalText;
      const discountEl = container.querySelector('[data-pa-summary-discount]');
      const discountText = discount ? `-₪ ${formatCurrency(discount)}` : '₪ 0';
      if (discountEl && discountEl.textContent !== discountText) discountEl.textContent = discountText;
      container.querySelectorAll('[data-pa-summary-discount-row]').forEach((el) => {
        const hidden = discount <= 0;
        if (el.hidden !== hidden) el.hidden = hidden;
      });
      const summaryEl = container.querySelector('[data-pa-summary-total]');
      if (summaryEl && summaryEl.textContent !== grandTotalText) summaryEl.textContent = grandTotalText;
      // Update summary card fields
      const form = container.closest?.('[data-pa-form]') || (container.matches?.('[data-pa-form]') ? container : null);
      if (form) {
        const clientEl = form.querySelector('[data-pa-summary-client]');
        const clientText = text(form.querySelector('[name="client_authority"]')?.value) || '—';
        if (clientEl && clientEl.textContent !== clientText) clientEl.textContent = clientText;
        const typeEl = form.querySelector('[data-pa-summary-type]');
        const typeText = proposalGroupDisplayName(form.querySelector('[name="activity_type_group"]')?.value) || '—';
        if (typeEl && typeEl.textContent !== typeText) typeEl.textContent = typeText;
        const countEl = form.querySelector('[data-pa-summary-count]');
        const countText = String(form.querySelectorAll('[data-pa-item-row]').length) || '—';
        if (countEl && countEl.textContent !== countText) countEl.textContent = countText;
      }
      return sum;
    };

    const calcGrandTotal = (container, options = {}) => {
      const form = container?.closest?.('[data-pa-form]') || (container?.matches?.('[data-pa-form]') ? container : null);
      if (!form) return calculateGrandTotalDom(container, options);
      syncGefenCombinationChoice(form);
      return getPreviewController(form).change({
        delay: options.previewDelay || 0,
        calculateOptions: options
      });
    };

    const setupItemCalc = (container) => { calcGrandTotal(container); };
    const pricingByName = new Map();
    const pricingByNo = new Map();
    const pricingByOptionKey = new Map();
    const rebuildPricingIndexes = () => {
      pricingByName.clear();
      pricingByNo.clear();
      pricingByOptionKey.clear();
      proposalActivityPricing.forEach((row, idx) => {
        const rawName = text(row.activity_name);
        const publicName = publicActivityName(row.activity_name);
        const activityNo = text(row.activity_no);
        if (rawName && !pricingByName.has(rawName)) pricingByName.set(rawName, row);
        if (publicName && !pricingByName.has(publicName)) pricingByName.set(publicName, row);
        if (activityNo && !pricingByNo.has(activityNo)) pricingByNo.set(activityNo, row);
        pricingByOptionKey.set(pricingOptionKey(row, idx), row);
      });
    };
    rebuildPricingIndexes();

    const resolvePricingRow = ({ activityNo, activityName, optionKey }) => {
      const selectedOptionKey = text(optionKey);
      const no = text(activityNo);
      const name = text(activityName);
      const publicName = publicActivityName(activityName);
      if (selectedOptionKey && pricingByOptionKey.has(selectedOptionKey)) return pricingByOptionKey.get(selectedOptionKey);
      if (no && pricingByNo.has(no)) return pricingByNo.get(no);
      if (name && pricingByName.has(name)) return pricingByName.get(name);
      if (publicName && pricingByName.has(publicName)) return pricingByName.get(publicName);
      return null;
    };


    const setRowValue = (itemRow, name, value) => {
      const input = itemRow?.querySelector?.(`[name="${name}"]`);
      if (input) input.value = value == null ? '' : String(value);
    };

    const formAllowsManualCourse = (form) => text(form?.dataset?.paAllowManualCourse) === 'yes';

    const setManualCourseNameFieldActive = (itemRow, active) => {
      const manualInput = itemRow?.querySelector?.('[data-pa-manual-item-name]');
      const detailsInput = itemRow?.querySelector?.('[data-pa-details-item-name-input]');
      const manualRow = itemRow?.querySelector?.('[data-pa-manual-name-row]');
      const detailsName = itemRow?.querySelector?.('[data-pa-details-item-name]');
      const details = itemRow?.querySelector?.('[data-pa-item-details]');
      const summary = itemRow?.querySelector?.('.ds-pa-item-extra-toggle');
      if (active) {
        const currentName = text(detailsInput?.value || manualInput?.value);
        if (manualInput) {
          manualInput.name = 'item_name';
          if (currentName) manualInput.value = currentName;
        }
        if (detailsInput) detailsInput.removeAttribute('name');
        if (manualRow) manualRow.hidden = false;
        if (detailsName) detailsName.hidden = true;
        if (details) details.open = true;
        if (summary) summary.textContent = 'פרטי קורס';
        itemRow.classList.add('ds-pa-item-row--manual');
        itemRow.dataset.paManualCourse = 'yes';
      } else {
        const currentName = text(manualInput?.value || detailsInput?.value);
        if (manualInput) manualInput.removeAttribute('name');
        if (detailsInput) {
          detailsInput.name = 'item_name';
          if (currentName) detailsInput.value = currentName;
        }
        if (manualRow) manualRow.hidden = true;
        if (detailsName) detailsName.hidden = false;
        if (summary) summary.textContent = 'עריכה';
        itemRow.classList.remove('ds-pa-item-row--manual');
        delete itemRow.dataset.paManualCourse;
      }
    };

    const applyManualCourseToRow = (itemRow, form) => {
      const rowGroup = text(itemRow.dataset.paRowGroup) || 'next_year';
      [
        'pricing_option_key', 'activity_no', 'item_type', 'gefen_number', 'gefen_number_display',
        'item_source_pricing_key', 'bundle_pricing_key', 'list_id', 'description', 'unit_duration', 'hourly_price'
      ].forEach((name) => setRowValue(itemRow, name, ''));
      setRowValue(itemRow, 'item_display_mode', 'single');
      setRowValue(itemRow, 'proposal_group', rowGroup);
      setRowValue(itemRow, 'item_selected_bundle_items', '[]');
      const bundlePrompt = itemRow.querySelector('[data-pa-bundle-prompt]');
      if (bundlePrompt) {
        bundlePrompt.hidden = true;
        bundlePrompt.innerHTML = '';
      }
      setManualCourseNameFieldActive(itemRow, true);
      itemRow.querySelector('[data-pa-manual-item-name]')?.focus();
      calcItemRow(itemRow);
      if (form) calcGrandTotal(form);
      if (form) updateProposalStepper(form);
    };

    const selectedBundleChildren = (itemRow) => Array.from(itemRow?.querySelectorAll?.('[data-pa-bundle-child-check]:checked') || [])
      .map((cb) => {
        try {
          const parsed = JSON.parse(cb.dataset.childJson || 'null');
          if (parsed && (parsed.activity_name || parsed.pricing_key)) {
            return {
              ...parsed,
              activity_name: publicActivityName(parsed.activity_name),
              unit_price: numberValue(parsed.unit_price)
            };
          }
        } catch { /* ignore */ }
        return null;
      })
      .filter(Boolean);

    const updateBundlePreviewSummary = (itemRow) => {
      const summary = itemRow?.querySelector?.('[data-pa-bundle-selection-summary]');
      if (!summary) return;
      const selected = selectedBundleChildren(itemRow);
      const sum = selected.reduce((acc, child) => acc + (numberValue(child.unit_price) || 0), 0);
      summary.textContent = selected.length
        ? `${selected.length} פעילויות נבחרו${sum ? ` | ₪ ${formatCurrency(sum)}` : ''}`
        : 'לא נבחרו פעילויות לפירוט';
    };

    const applyBundleParentToRow = (itemRow, pickedData = {}, options = {}) => {
      if (!itemRow) return;
      const selected = options.keepGeneral ? [] : selectedBundleChildren(itemRow);
      const childrenSum = selected.reduce((acc, child) => acc + (numberValue(child.unit_price) || 0), 0);
      const parentPrice = numberValue(pickedData.unit_price);
      const unitPrice = parentPrice != null && parentPrice > 0 ? parentPrice : childrenSum;
      const description = selected.length ? selected.map((child) => `• ${publicActivityName(child.activity_name)}`).join('\n') : '';
      const parentName = publicActivityName(pickedData.activity_name);
      setRowValue(itemRow, 'item_name', parentName);
      setRowValue(itemRow, 'item_type', pickedData.item_type || '');
      setRowValue(itemRow, 'unit_price', unitPrice || '');
      // A catalog workshop can originate in the summer price list, while this
      // row belongs to the internal תשפ״ז workshop section. The editor section
      // is the source of truth for the proposal item group; retaining the
      // catalog group here makes filterItemsByProposalType drop the item from
      // the live preview and PDF payload.
      setRowValue(itemRow, 'proposal_group', proposalItemGroupForEditorRow(itemRow, pickedData.proposal_group));
      setRowValue(itemRow, 'description', description);
      setRowValue(itemRow, 'item_display_mode', 'bundle_parent');
      setRowValue(itemRow, 'item_source_pricing_key', pickedData.pricing_key || '');
      setRowValue(itemRow, 'bundle_pricing_key', pickedData.pricing_key || '');
      setRowValue(itemRow, 'item_selected_bundle_items', JSON.stringify(selected));
      const infoStrip = itemRow.querySelector('[data-pa-item-info-strip]');
      if (infoStrip && !itemRow.hasAttribute('data-pa-summer-row')) {
        infoStrip.innerHTML = buildInfoStripInnerHtml({ item_name: parentName, item_type: pickedData.item_type, unit_price: unitPrice, proposal_group: pickedData.proposal_group }, pickedData.proposal_group || '');
        infoStrip.hidden = !parentName;
      }
      const form = itemRow.closest('[data-pa-form]');
      calcItemRow(itemRow);
      if (form) { calcGrandTotal(form); updateProposalStepper(form); }
    };

    // ── Form open/close ───────────────────────────────────────────────────────
    const setFormTabLabel = (mode) => {
      const tabBtn = root.querySelector('[data-pa-tab="new"]');
      if (tabBtn) tabBtn.textContent = mode === 'edit' ? 'עריכת הצעה' : '+ הצעה חדשה';
    };

    const openForm = async (mode, row = {}, preloadedItems = []) => {
      if (!formHost) return;
      const originMode = viewMode;
      editorReturnContext = {
        mode: originMode,
        clientKey: selectedClientKey,
        list: originMode === 'all-proposals' ? captureListViewState() : null
      };
      setFormTabLabel(mode);
      setViewMode('proposal-editor');
      setScreenTitle(mode === 'edit' ? 'עריכת הצעה' : 'הצעה חדשה');
      formHost.hidden = false;
      formHost.innerHTML = `<div class="ds-pa-editor-loading" role="status" aria-live="polite"><span class="ds-spinner" aria-hidden="true"></span><strong>מכינים את עורך ההצעה…</strong><small>הפרטים יוצגו מיד בסיום הטעינה</small></div>`;
      try {
        await ensureEditorDeps();
        if (mode === 'edit' && text(row.id)) row = await ensureProposalDetailRow(row);
      } catch (error) {
        if (await handleSupabaseSessionFailure(error)) return;
        const errorBackLabel = originMode === 'all-proposals' ? 'חזרה לכל ההצעות' : 'חזרה לתיק הלקוח';
        formHost.innerHTML = `<div class="ds-empty ds-pa-editor-load-error" role="alert"><strong>לא הצלחנו לטעון את נתוני ההצעה.</strong><span>ניתן לחזור ולנסות שוב.</span><button type="button" class="ds-btn ds-btn--primary" data-pa-cancel-form>← ${errorBackLabel}</button></div>`;
        return;
      }
      let items = preloadedItems;
      if (mode === 'edit' && text(row.id) && !preloadedItems.length) {
        try {
          if (typeof api.readProposalAgreementItems === 'function') {
            items = await api.readProposalAgreementItems(text(row.id));
          }
        } catch (error) {
          if (await handleSupabaseSessionFailure(error)) return;
          items = [];
        }
      }
      items = proposalItemsWithFallback(items, row);
      const backLabel = originMode === 'all-proposals' ? 'חזרה לכל ההצעות' : 'חזרה לתיק הלקוח';
      formHost.innerHTML = formHtml(mode, row, activityNameOptions, contactOptions, items, proposalActivityPricing, state, contactOptionsError)
        .replace('← חזרה לתיק הלקוח', `← ${backLabel}`);
      setupTypeChangeHandler(formHost);
      setupClientSelector(formHost);
      setupActivityPickers(formHost);
      formHost.querySelectorAll('[data-pa-item-row]').forEach((itemRow) => calcItemRow(itemRow));
      calcGrandTotal(formHost);
      setupFormStepper(formHost);
      const pickerHost = formHost.querySelector('[data-pa-contact-picker-host]');
      if (pickerHost && pickerHost.children.length) {
        setupContactPicker(pickerHost, formHost.querySelector('[data-pa-form]'));
      }
      formHost.querySelector('select,input,textarea')?.focus?.();
      formHost.scrollIntoView?.({ block: 'start' });
    };

    const switchTab = (tabName) => {
      const isListTab = tabName === 'records' || tabName === 'sent';
      if (isListTab) {
        activeListView = tabName;
        const statusFilter = root.querySelector('[data-pa-filter="status"]');
        if (statusFilter) statusFilter.value = '';
        const statusFilterWrap = root.querySelector('[data-pa-status-filter]');
        if (statusFilterWrap) statusFilterWrap.hidden = tabName === 'sent';
      }
      root.querySelectorAll('[data-pa-tab]').forEach((btn) => {
        const active = btn.dataset.paTab === tabName;
        btn.classList.toggle('is-active', active);
        btn.style.fontWeight = active ? '700' : '500';
        btn.style.color = active ? '' : 'var(--ds-text-muted,#6b7280)';
        btn.style.borderBottomColor = active ? 'var(--ds-primary,#6366f1)' : 'transparent';
      });
      root.querySelectorAll('[data-pa-tab-panel]').forEach((panel) => {
        const targetPanel = isListTab ? 'list' : tabName;
        panel.hidden = panel.dataset.paTabPanel !== targetPanel;
      });
      if (clientWorkspace) {
        // All-proposals mode keeps the legacy table panel; client workspace stays hidden unless detail is open.
        clientWorkspace.hidden = viewingAllProposals ? Boolean(!proposalDetailContext) : !isListTab;
      }
      if (isListTab) refreshTable();
    };

    const resetLocalFilters = () => {
      const search = root.querySelector('[data-pa-search]');
      if (search) search.value = '';
      root.querySelectorAll('[data-pa-filter]').forEach((filter) => { filter.value = ''; });
    };

    const highlightProposalRow = (id) => {
      const rowId = text(id);
      if (!rowId) return;
      setTimeout(() => {
        const row = root.querySelector(`[data-pa-row-id="${window.CSS?.escape ? window.CSS.escape(rowId) : rowId}"]`);
        if (!row) return;
        const previousBackground = row.style.backgroundColor;
        row.style.backgroundColor = '#fef3c7';
        row.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        setTimeout(() => { row.style.backgroundColor = previousBackground; }, 3500);
      }, 0);
    };

    const closeForm = () => {
      if (!formHost) return;
      formHost.hidden = true;
      formHost.innerHTML = '';
      setFormTabLabel('add');
      const returnContext = editorReturnContext;
      editorReturnContext = null;
      if (proposalDetailContext?.proposalId) {
        const detailRow = rowWithCentralContact(data.rows.find((item) => text(item.id) === text(proposalDetailContext.proposalId)));
        if (detailRow) {
          root.querySelectorAll('[data-pa-tab-panel]').forEach((panel) => {
            panel.hidden = panel.dataset.paTabPanel === 'new';
          });
          void renderProposalDetailWorkspace(detailRow).then(() => fillProposalDetailItems(detailRow));
          return;
        }
      }
      if (returnContext?.mode === 'all-proposals') {
        restoreListViewState(returnContext.list);
        viewingAllProposals = true;
        showAllProposalsTable();
        return;
      }
      if (returnContext?.mode === 'client-file' && returnContext.clientKey) selectedClientKey = returnContext.clientKey;
      renderClientWorkspace();
    };

    root.addEventListener('submit', async (event) => {
      const contactForm = event.target.closest?.('[data-pa-client-contact-form]');
      if (!contactForm) return;
      event.preventDefault();
      const file = currentClientFile();
      if (!file) return;
      const formData = new FormData(contactForm);
      const get = (name) => text(formData.get(name));
      const index = Number(contactForm.dataset.paContactIndex);
      const original = file.contacts.find(c=>c.ref===contactForm.dataset.sourceRef);
      if (index >= 0 && !original) return;
      if (!(original ? canUpdateClientContacts(state) : canCreateClientContacts(state))) return;
      const contactFields = {
        client_type: file.client_type || (file.school_id ? 'school' : 'authority'),
        client_name: file.school || file.authority,
        authority_id: file.authority_id || null,
        school_id: file.school_id || null,
        semel_mosad: file.semel_mosad || null,
        authority: file.authority,
        school: file.school || null,
        contact_name: get('contact_name'),
        contact_role: get('contact_role'),
        mobile: get('mobile'),
        phone: get('phone'),
        email: get('email')
      };
      const errorEl = contactForm.querySelector('[data-pa-client-contact-error]');
      const submitBtn = contactForm.querySelector('[type="submit"]');
      if (contactForm.dataset.paContactSaving === 'yes') return;
      if (!contactFields.contact_name) {
        if (errorEl) errorEl.textContent = 'יש להזין שם איש קשר';
        contactForm.querySelector('[name="contact_name"]')?.focus?.();
        return;
      }
      if (original?.invoice_recipient && !contactFields.email) {
        if (errorEl) errorEl.textContent = 'מקבל חשבון עסקה חייב בכתובת דוא״ל תקינה.';
        return;
      }
      const mobileDigits = contactFields.mobile.replace(/[^0-9]/g, '');
      if (!original && !contactFields.mobile) {
        if (errorEl) errorEl.textContent = 'יש להזין מספר נייד';
        contactForm.querySelector('[name="mobile"]')?.focus?.();
        return;
      }
      if (contactFields.mobile && !/^05[0-9]{8}$/.test(mobileDigits) && !/^9725[0-9]{8}$/.test(mobileDigits)) {
        if (errorEl) errorEl.textContent = 'יש להזין מספר נייד ישראלי תקין';
        contactForm.querySelector('[name="mobile"]')?.focus?.();
        return;
      }
      contactForm.dataset.paContactSaving = 'yes';
      if (submitBtn) submitBtn.disabled = true;
      try {
        if (original) {
          if (get('additional_emails')) contactFields.additional_emails = get('additional_emails').split(',').map(x => x.trim());
          await changeContact(file,'edit',original.ref,contactFields);
        } else {
          const saved = await persistNewClientContact(api,contactFields);
          if (saved.already_existed) showToast('איש הקשר כבר קיים. אם הועבר לארכיון ניתן לשחזר אותו.', 'info');
          await afterContactWrite(file);
        }
        showToast('פרטי איש הקשר נשמרו','success');
      } catch (err) {
        console.error('[client-file contact save failed]', err);
        if (errorEl) errorEl.textContent = err?.message === 'client_contact_update_identity_missing'
          ? 'לא ניתן לזהות את רשומת איש הקשר לעדכון. יש לרענן את תיק הלקוח ולנסות שוב.'
          : 'לא ניתן היה לשמור את פרטי איש הקשר. הפרטים שהוזנו נשמרו בטופס וניתן לנסות שוב.';
        if (submitBtn) submitBtn.disabled = false;
        contactForm.dataset.paContactSaving = '';
      }
    }, { signal });

    // ── Preview ───────────────────────────────────────────────────────────────
    const reservePdfWindow = () => {
      try {
        return window.open('', '_blank');
      } catch {
        return null;
      }
    };

    const closeReservedPdfWindow = (reservedWindow) => {
      try { reservedWindow?.close?.(); } catch { /* best effort */ }
    };

    const openProposalFinalPdf = async (row, onStage = null, reservedWindow = null) => {
      const id = text(row?.id);
      if (!id || typeof api.getProposalFinalPdfSignedUrl !== 'function') {
        showToast('לא ניתן לפתוח PDF שנשלח', 'error');
        return;
      }
      try {
        onStage?.('signed-url');
        const result = await api.getProposalFinalPdfSignedUrl(id);
        const url = text(result?.signedUrl);
        if (!url) throw new Error('proposal_final_pdf_missing');
        onStage?.('open-result');
        if (reservedWindow && !reservedWindow.closed) {
          reservedWindow.opener = null;
          reservedWindow.location.replace(url);
        } else {
          const link = document.createElement('a');
          link.href = url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.download = text(result?.fileName);
          document.body.appendChild(link);
          link.click();
          link.remove();
        }
      } catch (err) {
        closeReservedPdfWindow(reservedWindow);
        showToast('לא ניתן ליצור קישור מאובטח או לפתוח את קובץ ה־PDF.', 'error');
        console.error('[proposal PDF open failed]', { stage: 'signed-url-or-open', proposalId: id, error: err });
      }
    };

    const openGefenApprovalPdf = async (row) => {
      const id = text(row?.id);
      if (!id || typeof api.getGefenApprovalSignedUrl !== 'function') {
        showToast('לא ניתן לפתוח את אישור גפ״ן', 'error');
        return;
      }
      try {
        const result = await api.getGefenApprovalSignedUrl(id);
        const url = text(result?.signedUrl);
        if (!url) throw new Error('gefen_approval_missing');
        window.open(url, '_blank', 'noopener,noreferrer');
      } catch (err) {
        showToast('לא ניתן לפתוח את אישור גפ״ן', 'error');
        console.error('[GEFEN approval open failed]', err);
      }
    };

    const generateGefenApprovalPdf = async (row, items = [], button = null) => {
      const freshRow = rowWithCentralContact(row);
      const mergedItems = proposalItemsWithFallback(items, freshRow);
      const validationMessage = gefenApprovalValidationMessage(freshRow, mergedItems);
      if (validationMessage) {
        showToast(validationMessage, 'warning');
        return;
      }
      if (typeof api.uploadGefenApprovalDocument !== 'function') {
        showToast('הפקת אישור גפ״ן אינה זמינה כרגע', 'error');
        return;
      }
      const originalHtml = button?.innerHTML;
      if (button) {
        button.disabled = true;
        button.innerHTML = '<span class="ds-pa-pdf-spinner" aria-hidden="true"></span> מפיק...';
      }
      try {
        await ensureEditorDeps();
        let approvalItems = mergedItems;
        if (isNextYearProposalGroup(freshRow.activity_type_group)) {
          if (typeof api.readCurrentGefenCourses !== 'function') throw new Error('טעינת מחירון גפ״ן העדכני אינה זמינה.');
          const selected = gefenApprovalItems(freshRow, mergedItems);
          const currentCourses = await api.readCurrentGefenCourses(selected.map((item) => text(item.gefen_number)));
          approvalItems = nextYearGefenApprovalItems(freshRow, mergedItems, currentCourses);
        }
        const templateSections = requiredTemplateSectionsForRow(freshRow);
        const documentHtmlSnapshot = gefenApprovalDocumentHtml(freshRow, approvalItems);
        const documentSnapshot = {
          ...buildProposalDocumentSnapshot(freshRow, approvalItems, templateSections),
          document_type: 'gefen_approval',
          linked_proposal_id: text(freshRow.id)
        };
        const blob = await proposalHtmlToPdfBlob(documentHtmlSnapshot, { proposalId: text(freshRow.id) });
        const quoteNumber = sanitizeProposalPdfFileLabel(freshRow.quote_number) || text(freshRow.id).slice(0, 8);
        const pdfFile = new File([blob], `אישור_גפן_${quoteNumber}.pdf`, { type: 'application/pdf' });
        const result = await api.uploadGefenApprovalDocument(text(freshRow.id), {
          pdfFile,
          documentSnapshot,
          documentHtmlSnapshot
        });
        replaceLocalRow(data, {
          ...freshRow,
          gefen_approval_status: 'generated',
          gefen_approval_path: text(result?.row?.file_path),
          gefen_approval_file_name: text(result?.row?.file_name),
          gefen_approval_combined: false
        });
        refreshTable();
        renderClientWorkspace();
        showToast('אישור גפ״ן הופק ונשמר', 'success');
        const updated = data.rows.find((item) => text(item.id) === text(freshRow.id)) || freshRow;
        await openGefenApprovalPdf(updated);
      } catch (err) {
        const message = text(err?.message);
        showToast(message && !/^(?:gefen_|proposal_|invalid_|missing_)/i.test(message)
          ? message
          : 'לא ניתן היה להפיק את אישור גפ״ן. יש לרענן את המסך ולנסות שוב.', 'error');
        console.error('[GEFEN approval generation failed]', err);
      } finally {
        if (button?.isConnected) {
          button.disabled = false;
          button.innerHTML = originalHtml || 'הפקת אישור';
        }
      }
    };

    const generateAndSaveProposalPdf = async (row, items = [], button = null) => {
      const freshRow = rowWithCentralContact(row);
      const proposalId = text(freshRow.id);
      // Reserve the tab before the first await so browser popup blockers do not
      // discard the eventual signed URL returned after generation/upload.
      const reservedPdfWindow = reservePdfWindow();
      await ensureEditorDeps();
      let pdfStage = 'start';
      const setPdfStage = (stage) => { pdfStage = stage; };
      const historicalSnapshotBackfill = isProposalLegacySentWithoutPdf(freshRow) && canGenerateProposalPdf(freshRow, state);
      if ((isProposalSentLocked(freshRow) && !historicalSnapshotBackfill) || !canManage) {
        if (proposalHasFinalPdf(freshRow)) await openProposalFinalPdf(freshRow, null, reservedPdfWindow);
        else closeReservedPdfWindow(reservedPdfWindow);
        return;
      }
      if (typeof api.uploadProposalFinalPdf !== 'function') {
        showToast('לא ניתן היה להפיק את ה־PDF. ניתן לנסות שוב.', 'error');
        return;
      }
      const originalHtml = button?.innerHTML;
      if (button) { button.disabled = true; button.innerHTML = '<span class="ds-pa-pdf-spinner" aria-hidden="true"></span> מפיק...'; }
      try {
        setPdfStage('build-html');
        const mergedItems = proposalItemsWithFallback(items, freshRow);
        let combinedApprovalItems = mergedItems;
        if (freshRow.combine_gefen_approval === true && isNextYearProposalGroup(freshRow.activity_type_group)) {
          if (typeof api.readCurrentGefenCourses !== 'function') throw new Error('טעינת מחירון גפ״ן העדכני אינה זמינה.');
          const selected = gefenApprovalItems(freshRow, mergedItems);
          const currentCourses = await api.readCurrentGefenCourses(selected.map((item) => text(item.gefen_number)));
          combinedApprovalItems = nextYearGefenApprovalItems(freshRow, mergedItems, currentCourses);
        }
        if (
          shouldCombineGefenApproval(freshRow, mergedItems)
        ) {
          const validationMessage = gefenApprovalValidationMessage(freshRow, mergedItems);
          if (validationMessage) {
            showToast(validationMessage, 'warning');
            return;
          }
        }
        const templateSections = requiredTemplateSectionsForRow(freshRow);
        const documentHtmlSnapshot = historicalSnapshotBackfill && text(freshRow.document_html_snapshot)
          ? text(freshRow.document_html_snapshot)
          : proposalPreviewBodyHtml(freshRow, mergedItems, templateSections, {
            showSignatureImage: true,
            gefenApprovalItems: combinedApprovalItems
          });
        const documentSnapshot = historicalSnapshotBackfill && freshRow.document_snapshot
          ? freshRow.document_snapshot
          : buildProposalDocumentSnapshot(freshRow, mergedItems, templateSections);
        setPdfStage('validate-document-html');
        const htmlCheck = validateProposalDocumentHtml(documentHtmlSnapshot);
        if (!htmlCheck.ok) throw proposalDocumentIncompleteError(htmlCheck.missing);
        const blob = await proposalHtmlToPdfBlob(documentHtmlSnapshot, { proposalId, onStage: setPdfStage });
        setPdfStage('validate-pdf');
        if (blob.type !== 'application/pdf' || blob.size < 5) throw new Error('pdf_blob_invalid');
        const signature = new TextDecoder().decode(await blob.slice(0, 5).arrayBuffer());
        if (signature !== '%PDF-') throw new Error('pdf_signature_invalid');
        setPdfStage('create-file');
        const pdfFile = new File([blob], proposalPdfFileName(freshRow, mergedItems), { type: 'application/pdf' });
        if (!pdfFile.size) throw new Error('pdf_file_empty');
        setPdfStage('validate-before-upload');
        const uploadCheck = validateProposalDocumentHtml(documentHtmlSnapshot);
        if (!uploadCheck.ok) throw proposalDocumentIncompleteError(uploadCheck.missing);
        setPdfStage('call-upload-api');
        const result = await api.uploadProposalFinalPdf(proposalId, { pdfFile, documentSnapshot, documentHtmlSnapshot });
        const savedRow = result?.row || freshRow;
        const generatedCombinedGefen = shouldCombineGefenApproval(freshRow, mergedItems);
        replaceLocalRow(data, generatedCombinedGefen
          ? {
            ...savedRow,
            gefen_approval_status: 'generated',
            gefen_approval_path: text(savedRow.final_pdf_path),
            gefen_approval_file_name: text(savedRow.final_pdf_file_name),
            gefen_approval_combined: true
          }
          : savedRow);
        refreshTable();
        showToast(generatedCombinedGefen
          ? 'ההצעה ואישור גפ״ן הופקו יחד ונשמרו'
          : 'ה־PDF הופק ונשמר בהצלחה', 'success');
        await openProposalFinalPdf(savedRow, setPdfStage, reservedPdfWindow);
      } catch (err) {
        closeReservedPdfWindow(reservedPdfWindow);
        if (!markProposalPdfErrorLogged(err)) console.error('[proposal-pdf-failed]', {
          stage: pdfStage,
          proposalId,
          name: err?.name,
          message: err?.message,
          stack: err?.stack,
          error: err
        });
        // A blocked partial document explains exactly what is missing.
        if (text(err?.userMessage)) {
          showToast(err.userMessage, 'error', 6000);
          return;
        }
        const stageMessages = {
          'build-html': 'יצירת מסמך ה־HTML נכשלה.',
          'render-canvas': 'יצירת ה־PDF נכשלה.',
          'build-pdf': 'יצירת ה־PDF נכשלה.',
          'call-upload-api': 'העלאת ה־PDF או שמירת נתוניו נכשלה.',
          'signed-url': 'יצירת הקישור המאובטח ל־PDF נכשלה.',
          'open-result': 'פתיחת קובץ ה־PDF נכשלה.'
        };
        showToast(stageMessages[pdfStage] || 'הפקת ה־PDF נכשלה. ניתן לנסות שוב.', 'error');
      } finally {
        if (button?.isConnected) { button.disabled = false; button.innerHTML = originalHtml || 'PDF'; }
      }
    };

    const finalizeSentProposal = async (row, items = [], { pdfFile = null, previewHtml: suppliedPreviewHtml = '', templateSections: suppliedTemplateSections = null } = {}) => {
      await ensureEditorDeps();
      const freshRow = rowWithCentralContact(row);
      const mergedItems = proposalItemsWithFallback(items, freshRow);
      const templateSections = Array.isArray(suppliedTemplateSections)
        ? suppliedTemplateSections
        : requiredTemplateSectionsForRow(freshRow);
      if ((!Array.isArray(freshRow.custom_document_sections) || freshRow.custom_document_sections.length === 0)
        && templateSections.length === 0) requiredTemplateSectionsForRow(freshRow);
      const previewHtml = suppliedPreviewHtml || proposalPreviewBodyHtml(freshRow, mergedItems, templateSections, { showSignatureImage: true });
      const documentSnapshot = buildProposalDocumentSnapshot(freshRow, mergedItems, templateSections);
      const documentHtmlSnapshot = previewHtml;
      const payload = proposalHasFinalPdf(freshRow)
        ? { documentSnapshot, documentHtmlSnapshot }
        : { pdfFile, documentSnapshot, documentHtmlSnapshot };
      const result = await api.lockAndSendProposalAgreement(text(freshRow.id), payload);
      replaceLocalRow(data, result?.row || { ...freshRow, status: 'sent' });
      refreshTable();
      const updated = data.rows.find((item) => text(item.id) === text(freshRow.id));
      const drawer = root.querySelector('[data-pa-drawer]');
      if (drawer && updated) drawer.outerHTML = drawerHtml(updated, activityNameOptions, state);
      showToast('ההצעה נשלחה וננעלה בהצלחה', 'success');
      return updated || result?.row || { ...freshRow, status: 'sent' };
    };

    const openSendProposalDialog = async (row, items = []) => {
      await ensureEditorDeps();
      const freshRow = rowWithCentralContact(row);
      const mergedItems = proposalItemsWithFallback(items, freshRow);
      const templateSections = requiredTemplateSectionsForRow(freshRow);
      const previewHtml = proposalPreviewBodyHtml(freshRow, mergedItems, templateSections, { showSignatureImage: true });
      if (proposalHasFinalPdf(freshRow)) {
        if (typeof api.lockAndSendProposalAgreement !== 'function') {
          showToast('פעולת שליחה ונעילה אינה זמינה.', 'error');
          return;
        }
        try {
          await finalizeSentProposal(freshRow, mergedItems, { previewHtml, templateSections });
        } catch (err) {
          showToast('שגיאה בעדכון סטטוס ההצעה', 'error');
          console.error('[proposal lock and send failed]', err);
        }
        return;
      }
      if (typeof api.lockAndSendProposalAgreement !== 'function') {
        showToast('פעולת שליחה ונעילה אינה זמינה.', 'error');
        return;
      }
      try {
        const quoteNumber = sanitizeProposalPdfFileLabel(freshRow.quote_number) || text(freshRow.id).slice(0, 8);
        const pdfFile = typeof api.createProposalFinalPdfFile === 'function'
          ? await api.createProposalFinalPdfFile({ row: freshRow, previewHtml })
          : new File(
            [await proposalHtmlToPdfBlob(previewHtml, { proposalId: text(freshRow.id) })],
            `הצעת_מחיר_${quoteNumber}.pdf`,
            { type: 'application/pdf' }
          );
        await finalizeSentProposal(freshRow, mergedItems, { pdfFile, previewHtml, templateSections });
      } catch (err) {
        showToast('הפקת ה־PDF ושליחת ההצעה נכשלו. ניתן לנסות שוב.', 'error');
        console.error('[proposal generate PDF and send failed]', err);
      }
    };

    const approvalRequests = new Set();
    const approveProposalWithSignature = async (proposalId, signatureMeta, pdfContext = {}) => {
      const id = text(proposalId);
      if (!id) throw new Error('לא נמצא מזהה להצעה. יש לשמור אותה ולנסות שוב.');
      if (approvalRequests.has(id)) throw new Error('האישור והחתימה כבר מתבצעים. יש להמתין לסיום הפעולה.');
      approvalRequests.add(id);
      let timeoutId;
      try {
        const timeout = new Promise((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('שמירת החתימה נמשכה זמן רב מדי. יש לבדוק את החיבור ולנסות שוב.')), 15000);
        });
        const result = await Promise.race([
          api.updateProposalAgreementStatus(id, 'approved', '', signatureMeta),
          timeout
        ]);
        const savedRow = result?.row;
        if (!savedRow || normalizeProposalStatus(savedRow.status) !== 'approved' || !proposalHasSavedApprovalSignature(savedRow) || !text(savedRow.approved_at)) {
          throw new Error('החתימה לא נשמרה במלואה ולכן סטטוס ההצעה לא עודכן בממשק.');
        }
        const pdfItems = proposalItemsWithFallback(pdfContext.items || [], savedRow);
        const templateSections = Array.isArray(pdfContext.templateSections)
          ? pdfContext.templateSections
          : requiredTemplateSectionsForRow(savedRow);
        const documentHtmlSnapshot = proposalPreviewBodyHtml(savedRow, pdfItems, templateSections, { showSignatureImage: true });
        const documentSnapshot = buildProposalDocumentSnapshot(savedRow, pdfItems, templateSections);
        // Approval is complete at this point. Do not await PDF generation: the Edge
        // Function acknowledges the job and continues it in the background.
        if (typeof api.requestProposalFinalPdf === 'function') {
          void api.requestProposalFinalPdf(id, { documentSnapshot, documentHtmlSnapshot })
            .catch((error) => console.error('[proposal-pdf-background-request-failed]', { proposalId: id, error }));
        }
        return savedRow;
      } finally {
        clearTimeout(timeoutId);
        approvalRequests.delete(id);
      }
    };

    const openPreview = async (row, items, options = {}) => {
      if (options.form) options.form.dataset.paPreviewSeen = 'yes';
      const savedRow = data.rows.find((r) => text(r.id) === text(row.id));
      const mergedRow = savedRow ? { ...savedRow, ...row } : row;
      const freshRow = rowWithCentralContact(mergedRow);
      const isSentLocked = isProposalSentLocked(freshRow);
      if (isSentLocked && proposalHasFinalPdf(freshRow) && options.forceLivePreview !== true) {
        await openProposalFinalPdf(freshRow);
        return;
      }
      await ensureEditorDeps();
      items = proposalItemsWithFallback(items, freshRow);
      const lockedPreviewHtml = isSentLocked ? proposalLockedPreviewHtml(freshRow) : '';
      const templateSections = requiredTemplateSectionsForRow(freshRow);
      document.getElementById('pa-preview-overlay')?.remove();
      const overlay = document.createElement('div');
      overlay.id = 'pa-preview-overlay';
      overlay.className = 'proposal-preview-overlay';
      overlay.setAttribute('dir', 'rtl');
      const clientLabel = [freshRow.client_authority, freshRow.school_framework].filter(Boolean).map(escapeHtml).join(' — ');
      const saveBtnHtml = '';
      const signingMode = options.signatureMode === true;
      const freshNormalizedStatus = normalizeProposalStatus(freshRow.status);
      const freshIsApprovedOrSent = freshNormalizedStatus === 'approved' || freshNormalizedStatus === 'sent';
      const freshHasSavedSig = proposalHasSavedApprovalSignature(freshRow);
      const canApproveFromPreview = !signingMode && freshNormalizedStatus === 'pending_approval' && !freshHasSavedSig && canApproveProposalsAgreements(state) && text(freshRow.id);
      const submitBtnHtml = options.onSubmit ? `<button type="button" class="ds-btn ds-btn--primary ds-btn--sm no-print" id="pa-preview-submit">${escapeHtml(options.submitLabel || 'שליחה לאישור')}</button>` : '';
      const approvePreviewBtnHtml = canApproveFromPreview ? '<button type="button" class="ds-btn ds-btn--primary ds-btn--sm no-print" id="pa-preview-approve-sign">אישור וחתימה</button>' : '';
      const hasCustomSections = Array.isArray(freshRow.custom_document_sections) && freshRow.custom_document_sections.length > 0;
      const missingTemplateNotice = (!templateSections.length && !hasCustomSections && !isTourProposalGroup(freshRow.activity_type_group))
        ? '<p class="ds-pa-template-missing-notice no-print" role="alert" style="margin:6px 0 0;color:#b45309;font-size:0.85rem">לא נמצאה תבנית פעילה לסוג הצעה זה</p>'
        : '';
      // Admin-only notice (never printed) when the proposal has no saved item rows.
      const missingItemsNotice = (!Array.isArray(items) || !items.length)
        ? '<p class="ds-pa-no-items-notice no-print" role="alert" style="margin:6px 0 0;color:#b45309;font-size:0.85rem">לא נשמרו שורות פעילות להצעה זו</p>'
        : '';
      const legacyNotice = isSentLocked && !lockedPreviewHtml && !proposalHasFinalPdf(freshRow)
        ? `<p class="ds-pa-legacy-sent-notice no-print" role="status" style="margin:6px 0 0;color:#92400e;font-size:0.85rem">לא נמצא PDF סופי — מוצגת תצוגה מתוך הנתונים הקיימים.</p>`
        : '';
      const lockedNotice = isSentLocked && lockedPreviewHtml
        ? '<p class="ds-pa-locked-view-notice no-print" role="status" style="margin:6px 0 0;color:var(--ds-accent);font-size:0.85rem">מוצג מסמך נעול שנשמר בעת השליחה — לא תצוגה חיה מתבנית Supabase.</p>'
        : '';
      const showPrintBtn = !isSentLocked || (!lockedPreviewHtml && !proposalHasFinalPdf(freshRow));
      overlay.innerHTML = `
        <div class="proposal-preview-toolbar no-print">
          <button type="button" class="ds-btn ds-btn--sm no-print" id="pa-preview-close">← חזרה</button>
          ${saveBtnHtml}
          ${submitBtnHtml}
          ${approvePreviewBtnHtml}
          ${signingMode ? '<button type="button" class="ds-btn ds-btn--primary ds-btn--sm no-print" id="pa-signature-confirm">אישור וחתימה</button><button type="button" class="ds-btn ds-btn--sm ds-btn--ghost no-print" id="pa-signature-cancel">ביטול</button>' : ''}
          ${showPrintBtn ? '<button type="button" class="ds-btn ds-btn--sm no-print" id="pa-print-btn" title="הפקת PDF ושמירה אוטומטית">PDF</button>' : ''}
          ${isSentLocked && proposalHasFinalPdf(freshRow) ? '<button type="button" class="ds-btn ds-btn--sm no-print" id="pa-view-final-pdf-btn">צפייה ב־PDF שנשלח</button>' : ''}
          <span class="ds-pa-preview-client no-print">${clientLabel}</span>
          ${legacyNotice}
          ${lockedNotice}
          ${missingTemplateNotice}
          ${missingItemsNotice}
        </div>
        <div class="proposal-preview-area">
          ${lockedPreviewHtml || proposalPreviewBodyHtml(freshRow, items, templateSections, signingMode ? { showSignatureImage: true } : {})}
        </div>`;
      // A locked HTML snapshot is already the final customer document.
      if (!lockedPreviewHtml) proposalPdfDocumentNormalizer?.(overlay.querySelector('.proposal-preview-area'));
      document.body.appendChild(overlay);
      document.body.classList.add('is-print-preview');
      const previousDocumentTitle = document.title;
      document.title = proposalPdfDocumentTitle(freshRow);
      const readSignatureMeta = () => defaultSignatureMeta();
      if (options.form) options.form.dataset.paPreviewSeen = 'yes';
      const printButton = overlay.querySelector('#pa-print-btn');
      printButton?.addEventListener('click', () => generateAndSaveProposalPdf(freshRow, items, printButton));
      overlay.querySelector('#pa-view-final-pdf-btn')?.addEventListener('click', () => {
        const reservedWindow = reservePdfWindow();
        openProposalFinalPdf(freshRow, null, reservedWindow);
      });
      const closeOverlay = () => {
        overlay.remove();
        document.body.classList.remove('is-print-preview');
        document.title = previousDocumentTitle;
      };
      overlay.querySelector('#pa-preview-close')?.addEventListener('click', closeOverlay);
      overlay.querySelector('#pa-signature-cancel')?.addEventListener('click', closeOverlay);
      overlay.querySelector('#pa-signature-confirm')?.addEventListener('click', async (event) => {
        const btn = event.currentTarget;
        if (btn.disabled) return;
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');
        try {
          await options.onSignatureConfirm?.(readSignatureMeta(), closeOverlay);
        } catch (err) {
          const message = text(err?.message) || 'לא ניתן היה לשמור את החתימה ולאשר את ההצעה. ניתן לנסות שוב.';
          showToast(message, 'error');
          console.error('[proposal approval failed]', err);
        } finally {
          if (btn.isConnected) {
            btn.disabled = false;
            btn.removeAttribute('aria-busy');
          }
        }
      });
      overlay.querySelector('#pa-preview-approve-sign')?.addEventListener('click', async (event) => {
        const btn = event.currentTarget;
        btn.disabled = true;
        try {
          const signatureMeta = readSignatureMeta();
          const savedApproval = await approveProposalWithSignature(text(freshRow.id), signatureMeta, { items, templateSections });
          replaceLocalRow(data, savedApproval);
          refreshTable();
          const approvedRow = data.rows.find((item) => text(item.id) === text(freshRow.id)) || { ...freshRow, status: 'approved', signature_meta: signatureMeta };
          overlay.querySelector('.proposal-preview-area').innerHTML = proposalPreviewBodyHtml(approvedRow, items, templateSections, { showSignatureImage: true });
          btn.remove();
          showToast('ההצעה אושרה ונחתמה', 'success');
        } catch (err) {
          showToast(text(err?.message) || 'שגיאה באישור וחתימה', 'error');
          console.error('[proposal approval failed]', err);
        } finally {
          if (btn.isConnected) btn.disabled = false;
        }
      });
      if (options.onSubmit) overlay.querySelector('#pa-preview-submit')?.addEventListener('click', () => { closeOverlay(); options.onSubmit(); });
      overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeOverlay(); });


    };


    // ── Save ──────────────────────────────────────────────────────────────────
    const approvalSubmissionRunner = createProposalApprovalSubmissionRunner();
    const saveForm = async (form, statusOverride, signatureMeta = null) => {
      const errorEl = form.querySelector('[data-pa-form-error]');
      if (form.dataset.saving === 'yes') return;
      form.dataset.saving = 'yes';
      const allBtns = form.querySelectorAll('button');
      allBtns.forEach((b) => { b.disabled = true; });
      const payload = payloadFromForm(form);
      // Always set status explicitly — 'draft' is the safe default
      const targetStatus = statusOverride || 'draft';
      const approvingWithSignature = targetStatus === 'approved';
      // Submit in three ordered steps: draft, items, then one status transition.
      // A failed item write must never leave an incomplete proposal awaiting approval.
      const submittingForApproval = targetStatus === 'pending_approval';
      payload.status = submittingForApproval ? 'draft' : (approvingWithSignature ? 'pending_approval' : targetStatus);
      if (signatureMeta && typeof signatureMeta === 'object' && !approvingWithSignature) payload.signature_meta = signatureMeta;
      const isPending = targetStatus === 'sent' || targetStatus === 'pending_approval';

      const validationErrors = validatePayload(payload, targetStatus, { canAddManualCourseWithoutGefen: userRole(state) === 'admin' });
      // No preview check here — the pending button handler manages the preview flow
      if (validationErrors.length) {
        showValidationNotice(form, validationErrors, isPending);
        form.dataset.saving = '';
        allBtns.forEach((b) => { b.disabled = false; });
        return;
      }
      const noticeEl = form.querySelector('[data-pa-validation-notice]');
      if (noticeEl) noticeEl.hidden = true;
      const mode = form.dataset.paMode;
      const id = text(form.dataset.paId);
      if (mode === 'edit') {
        const existingRow = data.rows.find((row) => text(row.id) === id);
        if (existingRow && normalizeProposalStatus(text(existingRow.status)) === 'sent') {
          if (errorEl) errorEl.textContent = 'הצעה שנשלחה נעולה ולא ניתן לערוך אותה.';
          form.dataset.saving = '';
          allBtns.forEach((b) => { b.disabled = false; });
          return;
        }
        const retainedSections = existingRow && text(form.dataset.paOriginalType) === text(payload.activity_type_group)
          ? proposalDocumentSections(existingRow)
          : [];
        payload.custom_document_sections = [...retainedSections, ...(payload.custom_document_sections || [])];
      }
      try {
        const items = Array.isArray(payload._items) ? payload._items : filterItemsByProposalType(extractItemsFromForm(form), payload.activity_type_group);
        let result;
        let savedId;
        let submittedStatusResult = null;
        const timeoutOptions = {
          timeoutMs: Number(globalThis.__PROPOSAL_SUBMISSION_TIMEOUT_MS__) || undefined
        };
        if (submittingForApproval) {
          if (typeof api.saveProposalAgreementItems !== 'function' || typeof api.updateProposalAgreementStatus !== 'function') {
            throw new Error('שליחת ההצעה לאישור אינה זמינה. יש לרענן את המסך ולנסות שוב.');
          }
          const submitted = await approvalSubmissionRunner.run({
            saveProposal: () => mode === 'edit'
              ? api.updateProposalAgreement(id, payload)
              : api.addProposalAgreement({ ...payload, _submission_id: proposalSubmissionId(form) }),
            saveItems: api.saveProposalAgreementItems,
            updateStatus: api.updateProposalAgreementStatus,
            items,
            timeoutOptions
          });
          result = submitted.proposalResult;
          savedId = submitted.savedId;
          submittedStatusResult = submitted.statusResult;
        } else {
          result = await settleProposalApprovalStep(
            () => mode === 'edit' ? api.updateProposalAgreement(id, payload) : api.addProposalAgreement(payload),
            'שמירת ההצעה',
            timeoutOptions
          );
          savedId = text(result?.row?.id || id);
          if (savedId && typeof api.saveProposalAgreementItems === 'function') {
            await settleProposalApprovalStep(() => api.saveProposalAgreementItems(savedId, items), 'שמירת פריטי ההצעה', timeoutOptions);
          }
        }
        let finalRow = result?.row || { ...payload, id: savedId };
        if (submittingForApproval && savedId) {
          finalRow = submittedStatusResult?.row || { ...finalRow, status: 'pending_approval' };
          showToast('ההצעה נשמרה ונשלחה לאישור', 'success');
        } else if (approvingWithSignature && savedId) {
          finalRow = await approveProposalWithSignature(savedId, signatureMeta || defaultSignatureMeta(), { items });
          showToast('ההצעה אושרה ונחתמה', 'success');
        } else if (targetStatus === 'draft') {
          showToast('הטיוטה נשמרה בהצלחה', 'success');
        }
        replaceLocalRow(data, finalRow);
        upsertProposalContactOption(contactOptions, finalRow);
        refreshTable();
        closeForm();
        if (viewMode === 'all-proposals') highlightProposalRow(savedId);
        const drawer = root.querySelector('[data-pa-drawer]');
        if (drawer && mode === 'edit') {
          const updated = data.rows.find((item) => text(item.id) === id);
          if (updated) drawer.outerHTML = drawerHtml(updated, activityNameOptions, state);
        }
      } catch (err) {
        console.error('[proposal save failed]', err);
        if (await handleSupabaseSessionFailure(err)) return false;
        const detail = text(err?.message);
        if (errorEl) errorEl.textContent = detail || 'לא ניתן היה לשמור את ההצעה. הפרטים נשארו בטופס וניתן לנסות שוב.';
        showToast(detail || 'לא ניתן היה להשלים את שליחת ההצעה לאישור. הפרטים נשארו בטופס וניתן לנסות שוב.', 'error');
        return false;
      } finally {
        if (form.isConnected) {
          form.dataset.saving = '';
          allBtns.forEach((b) => { b.disabled = false; });
        }
      }
      return true;
    };

    // ── Tab switching ──────────────────────────────────────────────────────────
    root.querySelector('[data-pa-screen-tabs]')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pa-tab]');
      if (!btn) return;
      const tabName = btn.dataset.paTab;
      if (tabName === 'new' && canManage) {
        openForm('add'); // openForm calls switchTab('new') internally
      } else if (tabName === 'records' || tabName === 'sent') {
        // Clear the proposal form and switch to the selected list view.
        if (formHost) { formHost.hidden = true; formHost.innerHTML = ''; }
        switchTab(tabName);
      }
    }, { signal });

    // ── Input handler (items calc) ────────────────────────────────────────────
    root.addEventListener('input', (event) => {
      const target = event.target;
      const itemRow = target.closest?.('[data-pa-item-row]');
      const isItemPrice = target.matches?.('[data-pa-item-price]');
      const isItemQty = target.matches?.('[data-pa-item-qty]') || target.dataset?.paItemQty != null ||
        target.closest?.('[data-pa-item-qty]') != null;

      if (isItemPrice || isItemQty || target.matches?.('[data-pa-discount-type], [data-pa-discount-value]') ||
          target.closest?.('[data-pa-item-price]') || target.dataset?.paItemPrice != null) {
        const form = target.closest('[data-pa-form]');
        if (itemRow) calcItemRow(itemRow);
        if (form) calcGrandTotal(form);
      }

      const updateRowHourlyPrice = () => {
        if (!itemRow) return;
        const compactQty = itemRow.querySelector('[data-pa-item-compact-qty]');
        if (compactQty) compactQty.textContent = `כמות: ${text(itemRow.querySelector('[data-pa-item-qty]')?.value) || '1'}`;
        const priceEl = itemRow.querySelector('[data-pa-item-price]');
        const hoursEl = itemRow.querySelector('[name="hours_count"]');
        const hourlyEl = itemRow.querySelector('[name="hourly_price"]');
        if (!hourlyEl) return;
        const hourlyPrice = recalculateHourlyPriceValue(priceEl?.value, hoursEl?.value);
        hourlyEl.value = hourlyPrice == null ? '' : String(hourlyPrice);
      };

      if ((isItemPrice || target.name === 'hours_count') && itemRow) {
        updateRowHourlyPrice();
      }

      // Update info strip on price / meetings / hours changes (annual / combined rows only)
      if ((isItemPrice || target.name === 'meetings_count' || target.name === 'hours_count') && itemRow && !itemRow.hasAttribute('data-pa-summer-row')) {
        const infoStrip = itemRow.querySelector('[data-pa-item-info-strip]');
        if (!infoStrip || infoStrip.hidden) return;
        const getVal = (name) => text(itemRow.querySelector(`[name="${name}"]`)?.value);
        const getNum = (name) => { const v = itemRow.querySelector(`[name="${name}"]`)?.value; return v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : null; };
        const rowGroup = getVal('proposal_group') || text(itemRow.dataset.paRowGroup);
        infoStrip.innerHTML = buildInfoStripInnerHtml({
          item_name: getVal('item_name'), item_type: getVal('item_type'),
          gefen_number: getVal('gefen_number'), meetings_count: getNum('meetings_count'), hours_count: getNum('hours_count'),
          hourly_price: getNum('hourly_price'), unit_price: getNum('unit_price'), proposal_group: rowGroup
        }, rowGroup);
      }
    }, { signal });
    // A single capture-phase owner handles every pricing row, including rows
    // appended after the form was opened. Capture prevents another runtime's
    // bubbling listener from interrupting hydration before it reaches the screen.
    const handlePricingSelection = (pricingSelect) => {
      const itemRow = pricingSelect.closest('[data-pa-item-row]');
      const form = pricingSelect.closest('[data-pa-form]');
      const selectedKey = text(pricingSelect.value);
      if (!itemRow) return;
      const bundlePrompt = itemRow.querySelector('[data-pa-bundle-prompt]');
      if (selectedKey === MANUAL_COURSE_OPTION_KEY) {
        if (!formAllowsManualCourse(form)) return;
        applyManualCourseToRow(itemRow, form);
        return;
      }
      setManualCourseNameFieldActive(itemRow, false);
      const itemTypeInput = itemRow?.querySelector?.('[name="item_type"]');
      const picked = resolvePricingRow({
        optionKey: selectedKey,
        activityNo: selectedKey,
        activityName: selectedKey,
        itemType: itemTypeInput?.value
      });
      if (!picked) { if (bundlePrompt) bundlePrompt.hidden = true; return; }
      const isBundle = picked.proposal_display_mode === 'bundle_parent' || picked.is_bundle_parent;
      if (isBundle && bundlePrompt) {
        const parentName = publicActivityName(picked.activity_name);
        const pickedData = {
          pricing_key: text(picked.pricing_key),
          activity_name: parentName,
          item_type: text(picked.item_type),
          unit_price: numberValue(picked.unit_price),
          proposal_group: text(picked.proposal_group)
        };
        itemRow.dataset.paBundlePicked = JSON.stringify(pickedData);
        setRowValue(itemRow, 'pricing_option_key', selectedKey);
        setRowValue(itemRow, 'activity_no', picked.activity_no || '');
        setRowValue(itemRow, 'item_name', parentName);
        setRowValue(itemRow, 'item_type', picked.item_type || '');
        setRowValue(itemRow, 'unit_price', numberValue(picked.unit_price) || '');
        setRowValue(itemRow, 'proposal_group', proposalItemGroupForEditorRow(itemRow, picked.proposal_group));
        setRowValue(itemRow, 'item_display_mode', 'bundle_parent');
        setRowValue(itemRow, 'item_source_pricing_key', text(picked.pricing_key) || '');
        setRowValue(itemRow, 'bundle_pricing_key', text(picked.pricing_key) || '');
        setRowValue(itemRow, 'item_selected_bundle_items', '[]');
        const contractType = text(form?.querySelector('[name="activity_type_group"]')?.value);
        const allPricingForContract = filterPricingByProposalType(proposalActivityPricing, contractType);
        const children = allPricingForContract.filter((r) =>
          text(r.proposal_display_mode) === 'bundle_child' &&
          text(r.parent_pricing_key) &&
          text(r.parent_pricing_key) === text(picked.pricing_key)
        );
        const childCheckboxesHtml = children.length
          ? children.map((child, ci) => {
              const childName = publicActivityLabelFromRow(child);
              const unitPrice = numberValue(child.unit_price);
              const childData = {
                activity_no: text(child.activity_no),
                pricing_key: text(child.pricing_key),
                activity_name: childName,
                unit_price: unitPrice,
                proposal_bundle_label: parentName
              };
              return `<label class="ds-pa-bundle-child-card">
                <input type="checkbox" name="bundle_child_sel" value="${escapeHtml(childName)}" data-pa-bundle-child-check data-bundle-child-idx="${ci}" data-child-json="${escapeHtml(JSON.stringify(childData))}">
                <span class="ds-pa-bundle-child-name">${escapeHtml(childName)}</span>
                <span class="ds-pa-bundle-child-price">${unitPrice != null && unitPrice > 0 ? `₪ ${escapeHtml(formatCurrency(unitPrice))}` : '—'}</span>
              </label>`;
            }).join('')
          : '<p class="ds-pa-bundle-empty">אין פריטי פירוט מוגדרים עבור הגדרה זו</p>';
        bundlePrompt.innerHTML = `
          <div class="ds-pa-bundle-panel">
            <div class="ds-pa-bundle-head">
              <strong>${escapeHtml(parentName)}</strong>
              <span>הגדרה כוללת מתוך הקטלוג</span>
            </div>
            ${children.length ? '<div class="ds-pa-bundle-help">בחרו את הפעילויות שייכללו בהצעה. המחיר והסה״כ יתעדכנו לפי הבחירה.</div>' : ''}
            <div class="ds-pa-bundle-grid" role="group" aria-label="בחירת פעילויות">${childCheckboxesHtml}</div>
            <div class="ds-pa-bundle-footer">
              <span class="ds-pa-bundle-selection-summary" data-pa-bundle-selection-summary>לא נבחרו פעילויות לפירוט</span>
              <div class="ds-pa-bundle-actions">
                <button type="button" class="ds-btn ds-btn--xs ds-btn--primary" data-pa-bundle-confirm>✓ אישור בחירה</button>
                <button type="button" class="ds-btn ds-btn--xs ds-btn--ghost" data-pa-bundle-keep>השאר כללי</button>
              </div>
            </div>
          </div>`;
        bundlePrompt.hidden = false;
        applyBundleParentToRow(itemRow, pickedData, { keepGeneral: true });
        return;
      }
      if (bundlePrompt) bundlePrompt.hidden = true;
      const setValue = (name, value) => {
        const input = itemRow.querySelector(`[name="${name}"]`);
        if (input) input.value = value == null ? '' : String(value);
      };
      setValue('pricing_option_key', selectedKey);
      setValue('activity_no', picked.activity_no || '');
      const pickedItemName = publicActivityLabelFromRow(picked);
      setValue('item_name', pickedItemName);
      setValue('item_type', picked.item_type || '');
      setValue('gefen_number', picked.gefen_number || '');
      setValue('gefen_number_display', picked.gefen_number || '');
      setValue('hours_count', picked.hours_count);
      setValue('meetings_count', picked.meetings_count);
      setValue('unit_price', picked.unit_price);
      setValue('hourly_price', picked.hourly_price ?? '');
      setValue('description', picked.description_for_proposal || '');
      setValue('unit_duration', picked.unit_duration || '');
      setValue('proposal_group', proposalItemGroupForEditorRow(itemRow, picked.proposal_group));
      setValue('item_display_mode', 'single');
      setValue('item_source_pricing_key', text(picked.pricing_key) || '');
      setValue('item_selected_bundle_items', '[]');
      const compactName = itemRow.querySelector('[data-pa-item-compact-name]');
      if (compactName) {
        compactName.textContent = pickedItemName || 'בחרו פעילות';
        compactName.title = pickedItemName;
      }
      const compactQty = itemRow.querySelector('[data-pa-item-compact-qty]');
      if (compactQty) compactQty.textContent = `כמות: ${text(itemRow.querySelector('[data-pa-item-qty]')?.value) || '1'}`;
      const rowGroup = text(itemRow.dataset.paRowGroup || picked.proposal_group);
      const infoStrip = itemRow.querySelector('[data-pa-item-info-strip]');
      if (infoStrip && !itemRow.hasAttribute('data-pa-summer-row')) {
        const get = (name) => text(itemRow.querySelector(`[name="${name}"]`)?.value);
        const getNum = (name) => { const v = itemRow.querySelector(`[name="${name}"]`)?.value; return v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : null; };
        infoStrip.innerHTML = buildInfoStripInnerHtml({
          item_name: get('item_name'),
          item_type: get('item_type'),
          gefen_number: get('gefen_number'),
          meetings_count: getNum('meetings_count'),
          hours_count: getNum('hours_count'),
          hourly_price: getNum('hourly_price'),
          unit_price: getNum('unit_price'),
          proposal_group: rowGroup
        }, rowGroup);
        infoStrip.hidden = !pickedItemName;
      }

      calcItemRow(itemRow);
      if (form) calcGrandTotal(form);
      if (form) updateProposalStepper(form);
    };

    root.addEventListener('change', (event) => {
      const pricingSelect = event.target.closest?.('[data-pa-pricing-select]');
      if (pricingSelect) handlePricingSelection(pricingSelect);
    }, { signal, capture: true });

    root.addEventListener('change', async (event) => {

      const rowStatusSelect = event.target.closest?.('[data-pa-row-status]');
      if (rowStatusSelect) {
        if (!canManage) return;
        const id = text(rowStatusSelect.dataset.paStatusId);
        const previousStatus = text(rowStatusSelect.dataset.paPreviousStatus) || 'draft';
        const newStatus = text(rowStatusSelect.value);
        if (!id || !newStatus || newStatus === previousStatus) return;
        if (normalizeProposalStatus(previousStatus) === 'sent') {
          rowStatusSelect.value = previousStatus;
          showToast('הצעה שנשלחה נעולה ולא ניתן לשנות את סטטוסה.', 'error');
          return;
        }
        if (newStatus === 'approved' && !canApproveProposalsAgreements(state)) {
          rowStatusSelect.value = previousStatus;
          showToast('אין הרשאה לאשר ולחתום הצעות מחיר', 'error');
          return;
        }
        if (newStatus === 'approved') {
          rowStatusSelect.value = previousStatus;
          const row = data.rows.find((r) => text(r.id) === id);
          if (!row) return;
          let items = [];
          try { if (typeof api.readProposalAgreementItems === 'function') items = await api.readProposalAgreementItems(id); } catch { items = []; }
          await openPreview(row, items, {
            signatureMode: true,
            onSignatureConfirm: async (signatureMeta, closeOverlay) => {
              rowStatusSelect.disabled = true;
              try {
                const savedApproval = await approveProposalWithSignature(id, signatureMeta, { row, items });
                replaceLocalRow(data, savedApproval);
                refreshTable();
                closeOverlay?.();
                showToast('ההצעה אושרה ונחתמה', 'success');
              } catch (err) {
                throw err;
              } finally {
                if (rowStatusSelect.isConnected) rowStatusSelect.disabled = false;
              }
            }
          });
          return;
        }
        if (newStatus === 'sent') {
          rowStatusSelect.value = previousStatus;
          const row = data.rows.find((r) => text(r.id) === id);
          if (!row || !canTransitionProposalStatus(row, 'sent', state)) {
            showToast('אין הרשאה או שהמעבר אינו מותר בסטטוס הנוכחי.', 'error');
            return;
          }
          let items = [];
          try { if (typeof api.readProposalAgreementItems === 'function') items = await api.readProposalAgreementItems(id); } catch { items = []; }
          await openSendProposalDialog(row, items);
          return;
        }
        rowStatusSelect.disabled = true;
        try {
          const result = await api.updateProposalAgreementStatus(id, newStatus, '');
          replaceLocalRow(data, result?.row || { id, status: newStatus, approval_note: '', updated_at: new Date().toISOString() });
          refreshTable();
          showToast('סטטוס ההצעה עודכן בהצלחה', 'success');
        } catch (err) {
          rowStatusSelect.value = previousStatus;
          rowStatusSelect.disabled = false;
          showToast('שגיאה בעדכון סטטוס ההצעה', 'error');
          console.error('[proposal status update failed]', err);
        }
        return;
      }

      // ── Activity type filter ──────────────────────────────────────────────
      const activityTypeFilter = event.target.closest?.('[data-pa-activity-type-filter]');
      if (activityTypeFilter) {
        const form = activityTypeFilter.closest('[data-pa-form]');
        if (!form) return;
        const selectedActivityType = text(activityTypeFilter.value);
        const contractType = text(form.querySelector('[name="activity_type_group"]')?.value);
        const basePricing = filterPricingByProposalType(proposalActivityPricing, contractType);
        const filteredPricing = filterPricingByActivityType(basePricing, selectedActivityType);
        form.querySelectorAll('[data-pa-pricing-select]').forEach((sel) => {
          const itemRow = sel.closest('[data-pa-item-row]');
          const rowGroup = text(itemRow?.dataset?.paRowGroup);
          const currentVal = text(sel.value);
          sel.innerHTML = buildPricingSelectOptionsHtml(filteredPricing, currentVal, {
            allowManualCourse: formAllowsManualCourse(form),
            groupKey: rowGroup
          });
        });
        return;
      }


      // ── Bundle child checkbox selection ───────────────────────────────────
      const bundleChildCheck = event.target.closest?.('[data-pa-bundle-child-check]');
      if (bundleChildCheck) {
        const itemRow = bundleChildCheck.closest('[data-pa-item-row]');
        if (!itemRow) return;
        let pickedData = {};
        try { pickedData = JSON.parse(itemRow.dataset.paBundlePicked || '{}'); } catch { pickedData = {}; }
        updateBundlePreviewSummary(itemRow);
        applyBundleParentToRow(itemRow, pickedData, { keepGeneral: false });
        return;
      }

    }, { signal });

    root.addEventListener('submit', async (event) => {

      const drawerContactForm = event.target.closest?.('[data-pa-drawer-contact-form]');
      if (drawerContactForm && event.type === 'submit') {
        if (!canUpdateClientContacts(state)) { event.preventDefault(); return; }
        event.preventDefault();
        const msg = drawerContactForm.querySelector('[data-pa-contact-update-msg]');
        const sourceId = text(drawerContactForm.dataset.paContactSourceId);
        const sourceTable = text(drawerContactForm.dataset.paContactSourceTable) || 'contacts_schools';
        if (!sourceId) {
          if (msg) msg.textContent = 'לא נמצא איש קשר קיים לעדכון.';
          return;
        }
        const fields = {
          contact_name: text(drawerContactForm.querySelector('[name="contact_name"]')?.value),
          contact_role: text(drawerContactForm.querySelector('[name="contact_role"]')?.value),
          email: text(drawerContactForm.querySelector('[name="email"]')?.value),
          phone: text(drawerContactForm.querySelector('[name="phone"]')?.value),
          mobile: text(drawerContactForm.querySelector('[name="mobile"]')?.value)
        };
        try {
          if (msg) msg.textContent = 'שומר...';
          const saved = await api.updateUnifiedContactRecord({ source_table: sourceTable, source_id: sourceId, fields });
          const drawer = drawerContactForm.closest('[data-pa-drawer]');
          const existing = data.rows.find(item => text(item.id) === text(drawer?.dataset.paDrawerId));
          const contactMatch = contactOptions.find(c => text(c.id || c.source_id) === sourceId && c.source_table === sourceTable);
          if (contactMatch) Object.assign(contactMatch, fields);
          directories.clear();
          if (existing && drawer?.isConnected) {
            const projected = { ...existing, ...fields, email: saved?.row?.email ?? fields.email };
            const template = document.createElement('template');
            template.innerHTML = drawerHtml(projected, activityNameOptions, state);
            drawerContactForm.replaceWith(template.content.querySelector('[data-pa-drawer-contact-form]'));
          }
          showToast('פרטי איש הקשר עודכנו', 'success', 1800);
        } catch (err) {
          console.error('[proposal contact update failed]', err);
          if (msg) msg.textContent = 'לא ניתן היה לשמור את פרטי איש הקשר. הפרטים נשארו בטופס.';
        }
        return;
      }
    }, { signal });


    root.addEventListener('change', async (event) => {
      const checkbox = event.target.closest?.('[data-pa-gfen-signed]');
      if (!checkbox) return;
      const id = checkbox.dataset.paGfenSigned;
      const row = data.rows.find((item) => text(item.id) === text(id));
      const previous = normalizeProposalSignedOrOrdered(row?.gfen_signed_or_ordered);
      const next = checkbox.checked === true;
      if (!row || !isGefenApprovalApplicable(row) || typeof api.updateProposalAgreementGfenSignedOrOrdered !== 'function') {
        checkbox.checked = previous;
        showToast('שמירת סימון חתום / הוזמן אינה זמינה כרגע.', 'error');
        return;
      }
      checkbox.disabled = true;
      try {
        const result = await api.updateProposalAgreementGfenSignedOrOrdered(id, next);
        const saved = result?.row || { ...row, gfen_signed_or_ordered: next };
        const idx = data.rows.findIndex((item) => text(item.id) === text(id));
        if (idx >= 0) data.rows[idx] = { ...data.rows[idx], ...saved, gfen_approval_applicable: row.gefen_approval_applicable };
        refreshTable();
        showToast('סימון חתום / הוזמן נשמר.', 'success', 1800);
      } catch (err) {
        console.error('[proposal gfen signed/order update failed]', err);
        checkbox.checked = previous;
        checkbox.disabled = false;
        showToast(err?.message || 'שמירת סימון חתום / הוזמן נכשלה. הסימון הוחזר למצב הקודם.', 'error');
      }
    }, { signal });

    // ── Click handler ─────────────────────────────────────────────────────────
    root.addEventListener('click', async (event) => {
      // Resolve nested SVG/path clicks before ancestor-based proposal navigation.
      const delegatedStatusAction = event.target.closest?.('[data-pa-status-action]');
      if (event.target.closest?.('[data-pa-gfen-signed]')) return;
      if (event.target.closest?.('[data-pa-client-contact-close]')) {
        event.target.closest('[data-pa-client-contact-modal]')?.remove();
        return;
      }

      const openClientBtn = event.target.closest?.('[data-pa-open-client]');
      if (openClientBtn) {
        await openClientFile(openClientBtn.dataset.paOpenClient, openClientBtn.dataset.paOpenProposal);
        return;
      }

      if (event.target.closest?.('[data-pa-client-close]')) {
        showClientFileHome();
        return;
      }

      if (event.target.closest?.('[data-pa-back-to-client-home]')) {
        showClientFileHome();
        return;
      }

      const addClientProposalBtn = event.target.closest?.('[data-pa-client-add-proposal]');
      if (addClientProposalBtn) {
        const file = currentClientFile();
        await openForm('add', file ? proposalPrefillForClient(file) : {});
        return;
      }


      const allProposalsBtn = event.target.closest?.('[data-pa-client-all-proposals]');
      if (allProposalsBtn) {
        showAllProposalsTable();
        return;
      }

      if (event.target.closest?.('[data-pa-proposal-detail-back]')) {
        closeProposalDetail();
        return;
      }

      const openProposalBtn = event.target.closest?.('[data-pa-open-proposal-id]');
      if (openProposalBtn && !delegatedStatusAction && !event.target.closest?.('[data-pa-view-final-pdf],[data-pa-view-gefen-approval],[data-pa-generate-gefen-approval],[data-pa-clone-row]')) {
        await openProposalDetails(openProposalBtn.dataset.paOpenProposalId, {
          returnTo: openProposalBtn.dataset.paReturnTo || '',
          openSource: openProposalBtn.dataset.paReturnTo === 'all' ? 'all-proposals' : 'client-file',
          clientKeyHint: openProposalBtn.dataset.paClientKey
            || selectedClientKey
            || openProposalBtn.closest?.('[data-pa-client-file]')?.dataset?.paClientFile
            || ''
        });
        return;
      }

      const addClientContactBtn = event.target.closest?.('[data-pa-client-add-contact]');
      if (addClientContactBtn) {
        const file = currentClientFile();
        if (!canCreateClientContacts(state) || !file || !clientWorkspace) return;
        const openAddContact = () => {
          clientWorkspace.insertAdjacentHTML('beforeend', clientContactEditorHtml(currentClientFile() || file));
          clientWorkspace.querySelector('[data-pa-client-contact-form] input')?.focus?.();
        };
        const contactsApiMissing = typeof api.proposalsAgreementsContacts !== 'function'
          && typeof api.proposalsAgreementsEditorDeps !== 'function';
        if (data._contactsLoaded || contactsApiMissing) {
          data._contactsLoaded = true;
          openAddContact();
          return;
        }
        await ensureContacts('add-contact');
        if (signal.aborted || !root.isConnected) return;
        openAddContact();
        return;
      }

      const editClientContactBtn = event.target.closest?.('[data-pa-client-edit-contact]');
      if (editClientContactBtn) {
        const file = currentClientFile();
        const index = file?.contacts.findIndex(c => c.ref===editClientContactBtn.dataset.paClientEditContact);
        if (!canUpdateClientContacts(state) || !file || index<0) return;
        clientWorkspace.insertAdjacentHTML('beforeend',clientContactEditorHtml(file,file.contacts[index],index));
        clientWorkspace.querySelector('[data-pa-client-contact-form] input')?.focus();
        return;
      }

      const control = event.target.closest?.('[data-pa-client-delete-contact],[data-contact-restore],[data-contact-primary]');
      if (control && canManageClientContacts(state)) {
        const file = currentClientFile();
        if (!file) return;
        const {paClientDeleteContact,contactRestore,contactPrimary} = control.dataset;
        const ref = paClientDeleteContact || contactRestore || contactPrimary;
        const item = [...file.contacts,...file.archive].find(c=>c.ref===ref);
        if (!item) return;
        if (contactPrimary) {
          const choices = file.contacts.filter(c=>c.ref!==ref);
          clientWorkspace.insertAdjacentHTML('beforeend',`<div class="ds-client-contact-modal" data-pa-client-contact-modal role="dialog" aria-modal="true">
            <form class="ds-client-contact-form" data-merge-contact>
              <h3>איחוד לתוך ${escapeHtml(item.contact_name)}</h3>
              <label>הרשומה שתועבר לארכיון<select class="ds-input" name="duplicate">${choices.map(c=>`<option value="${escapeHtml(c.ref)}">${escapeHtml(c.contact_name)} · ${escapeHtml(sourceLabels[c.source_table])} · ${escapeHtml(c.source_id)}</option>`).join('')}</select></label>
              <div data-merge-fields></div><p>פרטי הקשר הנוספים יישמרו. שיוכים היסטוריים יישארו ברשומת המקור.</p>
              <button type="submit" class="ds-btn ds-btn--primary">אישור איחוד</button>
              <button type="button" data-pa-client-contact-close>ביטול</button>
            </form></div>`);
          const form = clientWorkspace.querySelector('[data-merge-contact]');
          const renderFields = () => {
            const other = choices.find(c=>c.ref===form.elements.duplicate.value);
            form.querySelector('[data-merge-fields]').innerHTML = Object.entries(mergeFields).map(([key,label])=>
              `<label>${label}<select name="${key}" class="ds-input">${[...new Set([item[key],other[key]].filter(Boolean))].map(v=>`<option>${escapeHtml(v)}</option>`).join('')}</select></label>`).join('');
          };
          renderFields();
          form.elements.duplicate.onchange = renderFields;
          form.onsubmit = async e => {
            e.preventDefault(); e.stopPropagation();
            const {duplicate,...fields}=Object.fromEntries(new FormData(form));
            if (!window.confirm('לאחד את הרשומות ולהעביר את הכפילות לארכיון?')) return;
            const button=form.querySelector('[type=submit]');
            button.disabled=true;
            try { await changeContact(file,'merge',ref,fields,duplicate); }
            catch { button.disabled=false; showToast('האיחוד לא נשמר. יש לבדוק את פרטי הרשומות ולרענן את התיק.','error'); }
          };
          return;
        }
        if (!window.confirm(`${contactRestore?'לשחזר את':'להעביר לארכיון את'} ${item.contact_name}?`)) return;
        control.disabled=true;
        try { await changeContact(file,contactRestore?'restore':'archive',ref); }
        catch { control.disabled=false; showToast('השינוי לא נשמר. יש לרענן את התיק.','error'); }
        return;
      }

      // Discount / notes section toggle
      const discountToggle = event.target.closest?.('[data-pa-discount-toggle]');
      if (discountToggle) {
        const summary = discountToggle.closest('[data-pa-discount-details]')
          || discountToggle.closest('.ds-pa-summary')?.querySelector('[data-pa-discount-details]');
        if (summary) {
          summary.hidden = !summary.hidden;
          discountToggle.textContent = summary.hidden ? '+ הנחה / הערות' : '− סגור הנחה / הערות';
        }
        return;
      }

      // Type card selection (proposal type wizard cards)
      const typeCardBtn = event.target.closest?.('[data-pa-type-btn]');
      if (typeCardBtn) {
        const val = text(typeCardBtn.dataset.paTypeBtn);
        const form = typeCardBtn.closest('[data-pa-form]');
        const typeInput = form?.querySelector('[name="activity_type_group"]');
        if (typeInput && val) {
          typeInput.value = val;
          typeCardBtn.closest('[data-pa-type-cards]')?.querySelectorAll('[data-pa-type-btn]').forEach((btn) => {
            const isSel = text(btn.dataset.paTypeBtn) === val;
            btn.classList.toggle('is-selected', isSel);
          });
          typeInput.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return;
      }

      // Row click — skip if clicking an inline action button inside the row
      const rowEl = !event.target.closest?.('[data-pa-preview],[data-pa-view-final-pdf],[data-pa-view-gefen-approval],[data-pa-generate-gefen-approval],[data-pa-edit-row],[data-pa-print],[data-pa-delete-row],[data-pa-clone-row],[data-pa-row-more],[data-pa-status-action],[data-pa-open-proposal-id],.ds-pa-row-more')
        ? event.target.closest?.('[data-pa-row-id]')
        : null;
      if (rowEl) {
        await openProposalDetails(rowEl.dataset.paRowId, {
          returnTo: viewingAllProposals ? 'all' : (selectedClientKey ? 'client' : 'home'),
          openSource: viewingAllProposals ? 'all-proposals' : 'client-file',
          clientKeyHint: selectedClientKey || clientFileKey(data.rows.find((item) => text(item.id) === text(rowEl.dataset.paRowId)) || {})
        });
        return;
      }

      if (event.target.closest?.('[data-pa-close-drawer]')) {
        if (proposalDetailContext) {
          closeProposalDetail();
          return;
        }
        const drawer = root.querySelector('[data-pa-drawer]');
        if (drawer) drawer.outerHTML = drawerHtml(null, activityNameOptions, state);
        setDocumentEditMode(root, false);
        // Keep the selected client file after closing a proposal drawer.
        if (selectedClientKey) renderClientWorkspace();
        return;
      }

      const editBtn = event.target.closest?.('[data-pa-edit-row]');
      if (editBtn) {
        if (!canManage) return;
        const editTargetRow = data.rows.find((item) => text(item.id) === text(editBtn.dataset.paEditRow));
        if (editTargetRow && !isProposalEditable(editTargetRow, state)) {
          showToast('ההצעה נעולה לעריכה בסטטוס הנוכחי. ניתן לערוך רק טיוטה או הצעה שהוחזרה לתיקון.', 'warning');
          return;
        }
        const row = rowWithCentralContact(editTargetRow);
        if (!row) return;
        // Edit opens in the full-width work area (same experience as creating a new proposal),
        // never inside the narrow side drawer.
        setDocumentEditMode(root, false);
        await openForm('edit', row);
        return;
      }


      const editDocumentBtn = event.target.closest?.('[data-pa-edit-document]');
      if (editDocumentBtn) {
        if (!canManage) return;
        const id = text(editDocumentBtn.dataset.paEditDocument);
        const row = data.rows.find((r) => text(r.id) === id);
        if (!row || !isProposalEditable(row, state)) {
          showToast('עריכת מסמך זמינה רק לטיוטה או להצעה שהוחזרה לתיקון.', 'warning');
          return;
        }
        if (normalizeProposalStatus(text(row.status)) === 'sent') {
          showToast('הצעה שנשלחה נעולה ולא ניתן לערוך אותה.', 'error');
          return;
        }
        try {
          await ensureEditorDeps();
        } catch (error) {
          showToast('לא ניתן לטעון את תבנית הצעת המחיר. יש לרענן את המסך ולנסות שוב.', 'error');
          return;
        }
        const templateSections = filterTemplateSectionsForGroup(proposalTemplateSections, row.activity_type_group);
        const hasCustomSections = proposalDocumentSections(row).length > 0;
        if (!hasCustomSections && templateSections.length === 0) {
          showToast('לא נמצאה תבנית פעילה לסוג הצעת המחיר. עריכת המסמך נעצרה.', 'error');
          return;
        }
        const workingSections = resolveDocumentSections(row, templateSections).map((section) => ({
          section_key: proposalTextField(section, 'section_key', 'sectionKey'),
          section_title: proposalTextField(section, 'section_title', 'sectionTitle'),
          section_body: normalizeMultilineText(section.section_body)
        }));
        const host = root.querySelector('[data-pa-inline-form]');
        if (!host) return;
        const isCustom = proposalDocumentSections(row).length > 0;
        host.innerHTML = `<div class="ds-pa-form ds-pa-doc-edit-form" data-pa-doc-edit-wrap>
          <h4>עריכת מסמך</h4>${documentSectionsEditorHtml(workingSections, isCustom)}
          <div class="ds-pa-form-actions">
            <button type="button" class="ds-btn ds-btn--sm ds-btn--primary" data-pa-doc-save="${escapeHtml(id)}">שמירת עריכת מסמך</button>
            <button type="button" class="ds-btn ds-btn--sm" data-pa-doc-reset="${escapeHtml(id)}">איפוס נוסח</button>
            <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-pa-doc-cancel>ביטול</button>
          </div></div>`;
        setDocumentEditMode(root, true);
        return;
      }

      const docSaveBtn = event.target.closest?.('[data-pa-doc-save]');
      if (docSaveBtn) {
        if (!canManage) return;
        const id = text(docSaveBtn.dataset.paDocSave);
        const row = data.rows.find((r) => text(r.id) === id);
        const wrap = docSaveBtn.closest('[data-pa-doc-edit-wrap]');
        if (!row || !wrap) return;
        const templateSections = filterTemplateSectionsForGroup(proposalTemplateSections, row.activity_type_group);
        const sections = templateSections.map((section) => ({
          section_key: proposalTextField(section, 'section_key', 'sectionKey'),
          section_title: proposalTextField(section, 'section_title', 'sectionTitle'),
          section_body: normalizeMultilineText(Array.from(wrap.querySelectorAll('[data-pa-doc-body]')).find((el) => text(el.dataset.paDocBody) === proposalTextField(section, 'section_key', 'sectionKey'))?.value)
        }));
        const customDocumentSections = documentSectionsWithPreservedTableNote(row, sections);
        const result = typeof api.saveProposalAgreementCustomDocumentSections === 'function'
          ? await api.saveProposalAgreementCustomDocumentSections(id, customDocumentSections)
          : await api.updateProposalAgreement(id, { ...row, custom_document_sections: customDocumentSections });
        replaceLocalRow(data, result?.row || { ...row, custom_document_sections: customDocumentSections });
        wrap.remove();
        setDocumentEditMode(root, false);
        refreshTable();
        return;
      }

      const docResetBtn = event.target.closest?.('[data-pa-doc-reset]');
      if (docResetBtn) {
        if (!canManage) return;
        const id = text(docResetBtn.dataset.paDocReset);
        const row = data.rows.find((r) => text(r.id) === id);
        if (!row) return;
        const customDocumentSections = documentSectionsWithPreservedTableNote(row);
        const result = typeof api.saveProposalAgreementCustomDocumentSections === 'function'
          ? await api.saveProposalAgreementCustomDocumentSections(id, customDocumentSections)
          : await api.updateProposalAgreement(id, { ...row, custom_document_sections: customDocumentSections });
        replaceLocalRow(data, result?.row || { ...row, custom_document_sections: customDocumentSections });
        docResetBtn.closest('[data-pa-doc-edit-wrap]')?.remove();
        setDocumentEditMode(root, false);
        refreshTable();
        return;
      }

      if (event.target.closest?.('[data-pa-doc-cancel]')) {
        event.target.closest('[data-pa-doc-edit-wrap]')?.remove();
        setDocumentEditMode(root, false);
        return;
      }

      // Preview button (drawer or inline form). From the all-proposals table, "צפייה" opens details.
      const previewBtn = event.target.closest?.('[data-pa-preview]');
      if (previewBtn) {
        const id = text(previewBtn.dataset.paPreview);
        const row = data.rows.find((r) => text(r.id) === id);
        if (!row) return;
        if (viewingAllProposals && !previewBtn.closest?.('[data-pa-proposal-detail],[data-pa-form]')) {
          await openProposalDetails(id, { returnTo: 'all', openSource: 'all-proposals' });
          return;
        }
        previewBtn.disabled = true;
        let items = [];
        try {
          if (typeof api.readProposalAgreementItems === 'function') {
            items = await api.readProposalAgreementItems(id);
          }
        } catch { items = []; }
        previewBtn.disabled = false;
        await openPreview(row, proposalItemsWithFallback(items, row));
        // Mark preview seen on any open form for this record
        root.querySelectorAll(`[data-pa-form][data-pa-id="${id}"]`).forEach((f) => { f.dataset.paPreviewSeen = 'yes'; });
        return;
      }

      // Print button (direct, admin + approved)
      const printBtn = event.target.closest?.('[data-pa-print]');
      if (printBtn) {
        const id = text(printBtn.dataset.paPrint);
        const row = data.rows.find((r) => text(r.id) === id);
        if (!row) return;
        printBtn.disabled = true;
        let items = [];
        try {
          if (typeof api.readProposalAgreementItems === 'function') {
            items = await api.readProposalAgreementItems(id);
          }
        } catch { items = []; }
        printBtn.disabled = false;
        await generateAndSaveProposalPdf(row, proposalItemsWithFallback(items, row), printBtn);
        return;
      }

      const statusActionBtn = delegatedStatusAction;
      if (statusActionBtn) {
        event.preventDefault();
        event.stopPropagation();
        if (!canManage) return;
        const newStatus = text(statusActionBtn.dataset.paStatusAction);
        const id = text(statusActionBtn.dataset.paActionId);
        if (!newStatus || !id) return;
        const currentActionRow = data.rows.find((r) => text(r.id) === id);
        const currentActionStatus = normalizeProposalStatus(currentActionRow?.status);
        if (currentActionStatus === 'cancelled') {
          showToast('הצעה שבוטלה נעולה. ניתן למחוק אותה או לשכפל להצעה חדשה.', 'error');
          return;
        }
        if (!currentActionRow || !canTransitionProposalStatus(currentActionRow, newStatus, state)) {
          showToast('אין הרשאה או שהמעבר אינו מותר בסטטוס הנוכחי.', 'error');
          return;
        }
        if (newStatus === 'approved') {
          if (!canApproveProposalsAgreements(state)) {
            showToast('אין הרשאה לאשר ולחתום הצעות מחיר', 'error');
            return;
          }
          const row = data.rows.find((r) => text(r.id) === id);
          if (!row) return;
          if (statusActionBtn.dataset.paApprovalOpening === 'true') return;
          statusActionBtn.dataset.paApprovalOpening = 'true';
          statusActionBtn.setAttribute('aria-busy', 'true');
          try {
            const items = typeof api.readProposalAgreementItems === 'function'
              ? await api.readProposalAgreementItems(id)
              : [];
            await openPreview(row, items, {
              signatureMode: true,
              onSignatureConfirm: async (signatureMeta, closeOverlay) => {
                const savedApproval = await approveProposalWithSignature(id, signatureMeta, { row, items });
                replaceLocalRow(data, savedApproval);
                refreshTable();
                const updated = data.rows.find((item) => text(item.id) === id);
                const drawer = root.querySelector('[data-pa-drawer]');
                if (drawer && updated) drawer.outerHTML = drawerHtml(updated, activityNameOptions, state);
                closeOverlay?.();
                showToast('ההצעה אושרה ונחתמה', 'success');
              }
            });
            const signatureOverlay = document.querySelector('#pa-preview-overlay');
            const signatureConfirm = document.querySelector('#pa-signature-confirm');
            if (!signatureOverlay || !signatureConfirm) {
              signatureOverlay?.remove();
              document.body.classList.remove('is-print-preview');
              throw new Error('Signature preview did not render its overlay and confirmation control.');
            }
          } catch (err) {
            console.error('[proposal approval preview failed]', err);
            showToast('לא ניתן היה לפתוח את מסך החתימה. הכפתור שוחרר וניתן לנסות שוב.', 'error');
          } finally {
            if (statusActionBtn.isConnected) {
              statusActionBtn.disabled = false;
              delete statusActionBtn.dataset.paApprovalOpening;
              statusActionBtn.removeAttribute('aria-busy');
            }
          }
          return;
        }
        if (newStatus === 'sent') {
          const row = data.rows.find((r) => text(r.id) === id);
          if (!row) return;
          let items = [];
          try { if (typeof api.readProposalAgreementItems === 'function') items = await api.readProposalAgreementItems(id); } catch { items = []; }
          await openSendProposalDialog(row, items);
          statusActionBtn.disabled = false;
          return;
        }
        if (newStatus === 'returned_for_changes') {
          const drawer = root.querySelector('[data-pa-drawer]');
          const inlineFormHost = drawer?.querySelector('[data-pa-inline-form]');
          if (!inlineFormHost) return;
          inlineFormHost.innerHTML = `<div class="ds-pa-return-form" data-pa-return-form>
            <h4 style="font-size:0.85rem;margin:0 0 6px;font-weight:600">החזרה לתיקון</h4>
            <label style="display:block;font-size:0.8rem;margin-bottom:4px">הערה לתיקון (אופציונלי)</label>
            <textarea class="ds-input ds-input--sm" data-pa-return-note rows="3" style="width:100%;margin-bottom:8px;box-sizing:border-box" placeholder="הסבר מה יש לתקן..."></textarea>
            <div style="display:flex;gap:6px">
              <button type="button" class="ds-btn ds-btn--sm" data-pa-return-confirm data-pa-return-id="${escapeHtml(id)}">החזר לתיקון</button>
              <button type="button" class="ds-btn ds-btn--sm ds-btn--ghost" data-pa-return-cancel>ביטול</button>
            </div>
            <p class="ds-pa-form-error" data-pa-return-error role="alert" style="color:#dc2626;font-size:0.8rem;margin-top:4px"></p>
          </div>`;
          inlineFormHost.querySelector('[data-pa-return-note]')?.focus();
          return;
        }
        statusActionBtn.disabled = true;
        try {
          const result = await api.updateProposalAgreementStatus(id, newStatus, '');
          replaceLocalRow(data, result?.row || { id, status: newStatus, approval_note: '', updated_at: new Date().toISOString() });
          refreshTable();
          const updated = data.rows.find((item) => text(item.id) === id);
          const drawer = root.querySelector('[data-pa-drawer]');
          if (drawer && updated) drawer.outerHTML = drawerHtml(updated, activityNameOptions, state);
        } catch (err) {
          statusActionBtn.disabled = false;
          const drawerErrEl = root.querySelector('[data-pa-drawer-error]');
          console.error('[proposal status update failed]', err);
          if (drawerErrEl) drawerErrEl.textContent = 'לא ניתן היה לעדכן את סטטוס ההצעה. ניתן לנסות שוב.';
        }
        return;
      }

      const viewFinalPdfBtn = event.target.closest?.('[data-pa-view-final-pdf]');
      if (viewFinalPdfBtn) {
        const id = text(viewFinalPdfBtn.dataset.paViewFinalPdf);
        const row = data.rows.find((r) => text(r.id) === id);
        if (!row) return;
        const reservedWindow = reservePdfWindow();
        viewFinalPdfBtn.disabled = true;
        await openProposalFinalPdf(row, null, reservedWindow);
        viewFinalPdfBtn.disabled = false;
        return;
      }

      const viewGefenApprovalBtn = event.target.closest?.('[data-pa-view-gefen-approval]');
      if (viewGefenApprovalBtn) {
        const id = text(viewGefenApprovalBtn.dataset.paViewGefenApproval);
        const row = data.rows.find((item) => text(item.id) === id);
        if (!row) return;
        viewGefenApprovalBtn.disabled = true;
        await openGefenApprovalPdf(row);
        viewGefenApprovalBtn.disabled = false;
        return;
      }

      const generateGefenApprovalBtn = event.target.closest?.('[data-pa-generate-gefen-approval]');
      if (generateGefenApprovalBtn) {
        const id = text(generateGefenApprovalBtn.dataset.paGenerateGefenApproval);
        const row = data.rows.find((item) => text(item.id) === id);
        if (!row || !canManage) return;
        let items = data?._itemsByProposalId?.[id] || [];
        if (!items.length && typeof api.readProposalAgreementItems === 'function') {
          try {
            items = await api.readProposalAgreementItems(id);
          } catch (error) {
            console.error('[GEFEN approval items load failed]', error);
            showToast('טעינת פריטי הצעת המחיר נכשלה. לא ניתן להפיק את אישור גפ״ן.', 'error');
            return;
          }
        }
        await generateGefenApprovalPdf(row, proposalItemsWithFallback(items, row), generateGefenApprovalBtn);
        return;
      }

      const returnConfirmBtn = event.target.closest?.('[data-pa-return-confirm]');
      if (returnConfirmBtn) {
        const id = text(returnConfirmBtn.dataset.paReturnId);
        const returnForm = returnConfirmBtn.closest('[data-pa-return-form]');
        const note = text(returnForm?.querySelector('[data-pa-return-note]')?.value) || '';
        const errorEl = returnForm?.querySelector('[data-pa-return-error]');
        returnConfirmBtn.disabled = true;
        try {
          const result = await api.updateProposalAgreementStatus(id, 'returned_for_changes', note);
          replaceLocalRow(data, result?.row || { id, status: 'returned_for_changes', approval_note: note, updated_at: new Date().toISOString() });
          refreshTable();
          const updated = data.rows.find((item) => text(item.id) === id);
          const drawer = root.querySelector('[data-pa-drawer]');
          if (drawer && updated) drawer.outerHTML = drawerHtml(updated, activityNameOptions, state);
        } catch (err) {
          returnConfirmBtn.disabled = false;
          console.error('[proposal action failed]', err);
          if (errorEl) errorEl.textContent = 'לא ניתן היה להשלים את הפעולה. ניתן לנסות שוב.';
        }
        return;
      }

      if (event.target.closest?.('[data-pa-return-cancel]')) {
        event.target.closest('[data-pa-return-form]')?.remove();
        return;
      }

      // Bundle: confirm with optional child detail
      const bundleConfirmBtn = event.target.closest?.('[data-pa-bundle-confirm]');
      if (bundleConfirmBtn) {
        const itemRow = bundleConfirmBtn.closest('[data-pa-item-row]');
        if (!itemRow) return;
        let pickedData = {};
        try { pickedData = JSON.parse(itemRow.dataset.paBundlePicked || '{}'); } catch { pickedData = {}; }
        applyBundleParentToRow(itemRow, pickedData, { keepGeneral: false });
        const bundlePrompt = itemRow.querySelector('[data-pa-bundle-prompt]');
        if (bundlePrompt) bundlePrompt.hidden = true;
        return;
      }

      // Bundle: keep as general (no detail)
      const bundleKeepBtn = event.target.closest?.('[data-pa-bundle-keep]');
      if (bundleKeepBtn) {
        const itemRow = bundleKeepBtn.closest('[data-pa-item-row]');
        if (!itemRow) return;
        let pickedData = {};
        try { pickedData = JSON.parse(itemRow.dataset.paBundlePicked || '{}'); } catch { pickedData = {}; }
        itemRow.querySelectorAll('[data-pa-bundle-child-check]').forEach((input) => { input.checked = false; });
        applyBundleParentToRow(itemRow, pickedData, { keepGeneral: true });
        const bundlePrompt = itemRow.querySelector('[data-pa-bundle-prompt]');
        if (bundlePrompt) bundlePrompt.hidden = true;
        return;
      }

      // Catalog toggle is bound directly on the form button (setupCatalogAttach).

      // Items: add row
      const addItemBtn = event.target.closest?.('[data-pa-add-item]');
      const addTourComponentBtn = event.target.closest?.('[data-pa-add-tour-component]');
      if (addTourComponentBtn) {
        const details = addTourComponentBtn.closest('[data-pa-tour-details]');
        const form = addTourComponentBtn.closest('[data-pa-form]');
        const body = details?.querySelector('[data-pa-tour-components-body]');
        if (!body) return;
        const idx = body.querySelectorAll('[data-pa-tour-component-row]').length;
        const tmp = document.createElement('div');
        tmp.innerHTML = tourCostComponentEditorRowHtml({ component_type: 'class', label: 'כיתה / קבוצה', unit_price: 0, quantity: 1 }, idx);
        body.appendChild(tmp.firstElementChild);
        if (form) calcGrandTotal(form);
        body.querySelector('[data-pa-tour-component-row]:last-child [data-pa-tour-component-price]')?.focus();
        return;
      }

      const removeTourComponentBtn = event.target.closest?.('[data-pa-remove-tour-component]');
      if (removeTourComponentBtn) {
        const form = removeTourComponentBtn.closest('[data-pa-form]');
        removeTourComponentBtn.closest('[data-pa-tour-component-row]')?.remove();
        if (form) calcGrandTotal(form);
        if (form) updateProposalStepper(form);
        return;
      }

      if (addItemBtn) {
        const form = addItemBtn.closest('[data-pa-form]');
        if (addItemBtn.disabled || addItemBtn.getAttribute('aria-disabled') === 'true') return;
        const groupKey = text(addItemBtn.dataset.paAddItemGroup);
        const groupSection = groupKey ? form?.querySelector(`[data-pa-items-group="${groupKey}"]`) : null;
        const unifiedHost = form?.querySelector('[data-pa-next-year-unified]');
        const sharedPicker = Boolean(unifiedHost?.hasAttribute?.('data-pa-next-year-shared-picker') || unifiedHost?.dataset?.paNextYearSharedPicker === 'yes');
        const currentType = text(form?.querySelector('[name="activity_type_group"]')?.value);
        if (!normalizeProposalGroup(currentType)) return;
        const unifiedNextYear = Boolean(unifiedHost) || isNextYearUnifiedActivitiesGroup(currentType) || isNextYearUnifiedActivitiesGroup(groupKey);
        // Shared תשפ״ז picker lands new blank rows in the programs table until classified.
        const landingGroup = unifiedNextYear
          ? (isNextYearInternalRowGroup(groupKey) ? groupKey : 'next_year_courses')
          : (groupKey || currentType);
        const landingSection = sharedPicker
          ? form?.querySelector(`[data-pa-items-group="${landingGroup}"]`)
          : groupSection;
        if (landingSection) landingSection.hidden = false;
        const tbody = landingSection?.querySelector('[data-pa-items-body]')
          || groupSection?.querySelector('[data-pa-items-body]')
          || form?.querySelector('[data-pa-items-body]');
        if (!tbody) return;
        const idx = form ? form.querySelectorAll('[data-pa-item-row]').length : 0;
        const tmp = document.createElement('div');
        const rowPricing = unifiedNextYear
          ? nextYearUnifiedPricingOptions(proposalActivityPricing)
          : filterPricingByProposalType(proposalActivityPricing, landingGroup || currentType);
        const allowManualCourse = formAllowsManualCourse(form);
        tmp.innerHTML = itemRowHtml({ proposal_group: landingGroup }, idx, rowPricing, {
          groupKey: unifiedNextYear ? 'next_year' : landingGroup,
          rowGroup: landingGroup,
          allowManualCourse,
          unifiedNextYear
        });
        tbody.appendChild(tmp.firstElementChild);
        const totalRow = landingSection?.querySelector(`[data-pa-items-group-total-row="${landingGroup}"]`);
        if (totalRow) totalRow.hidden = false;
        if (form) calcGrandTotal(form);
        if (form) updateProposalStepper(form);
        tbody.querySelector(`[data-pa-item-idx="${idx}"] [data-pa-pricing-select]`)?.focus();
        return;
      }

      // Items: remove row
      const removeItemBtn = event.target.closest?.('[data-pa-remove-item]');
      const editItemBtn = event.target.closest?.('[data-pa-item-edit-toggle]');
      if (editItemBtn) {
        const details = editItemBtn.closest('[data-pa-item-row]')?.querySelector('[data-pa-item-details]');
        if (!details) return;
        details.open = !details.open;
        editItemBtn.setAttribute('aria-expanded', String(details.open));
        return;
      }
      if (removeItemBtn) {
        const itemRow = removeItemBtn.closest('[data-pa-item-row]');
        const form = removeItemBtn.closest('[data-pa-form]');
        const hasMeaningfulRowData = itemRow && [
          '[name="item_name"]',
          '[name="pricing_activity_name"]',
          '[name="gefen_number"]',
          '[name="unit_price"]',
          '[name="total_price"]'
        ].some((selector) => text(itemRow.querySelector(selector)?.value));
        if (hasMeaningfulRowData) {
          const ok = window.confirm?.('למחוק את השורה?') ?? true;
          if (!ok) return;
        }
        if (itemRow) itemRow.remove();
        if (form) calcGrandTotal(form);
        if (form) updateProposalStepper(form);
        if (form) updateLivePreview(form);
        return;
      }

      const savePendingBtn = event.target.closest?.('[data-pa-save-pending]');
      if (savePendingBtn) {
        const form = savePendingBtn.closest('[data-pa-form]');
        if (!form) return;
        const targetStatus = text(savePendingBtn.dataset.paTargetStatus) || 'sent';
        const submitLabel = targetStatus === 'approved' ? 'חתום ואשר' : 'שליחה לאישור';
        const payload = payloadFromForm(form);
        const tempRow = { ...payload, id: text(form.dataset.paId) || '' };
        const items = payload._items || [];
        if (targetStatus === 'approved') {
          // Admin flow — always show preview with signature mode; save only after signing
          form.dataset.paPreviewSeen = 'yes';
          try {
            await openPreview(tempRow, items, {
              form,
              signatureMode: true,
              onSignatureConfirm: async (signatureMeta, closeOverlay) => {
                try {
                  const saved = await saveForm(form, 'approved', signatureMeta);
                  if (saved) closeOverlay?.();
                  else throw new Error('לא ניתן היה לשמור את החתימה ולאשר את ההצעה. הפרטים נשארו בטופס.');
                } catch (e) {
                  throw e;
                }
              }
            });
          } catch (e) {
            console.warn('[PA] openPreview error (approved flow):', e);
          }
        } else {
          // Preview is an optional helper only. Sending for approval must persist immediately,
          // regardless of whether the user opened the preview before clicking the primary action.
          form.dataset.paPreviewSeen = 'yes';
          await saveForm(form, targetStatus);
        }
        return;
      }

      const saveDraftBtn = event.target.closest?.('[data-pa-save-draft]');
      if (saveDraftBtn) {
        const form = saveDraftBtn.closest('[data-pa-form]');
        if (!form) return;
        await saveForm(form, 'draft');
        return;
      }

      const deleteBtn = event.target.closest?.('[data-pa-delete-row]');
      if (deleteBtn) {
        const id = text(deleteBtn.dataset.paDeleteRow);
        const row = data.rows.find((item) => text(item.id) === id);
        if (!row) return;
        if (!['draft', 'cancelled'].includes(normalizeProposalStatus(row.status))) {
          window.alert('ניתן למחוק רק הצעה בטיוטה או הצעה שבוטלה');
          return;
        }
        if (!window.confirm('למחוק את הצעת המחיר?')) return;
        deleteBtn.disabled = true;
        try {
          await api.deleteProposalAgreement(id);
          data.rows = dedupeById((Array.isArray(data.rows) ? data.rows : []).filter((item) => text(item.id) !== id).map(normalizeProposalAgreementRow));
          refreshTable();
          const drawer = root.querySelector('[data-pa-drawer]');
          if (drawer) drawer.outerHTML = drawerHtml(null, activityNameOptions, state);
        setDocumentEditMode(root, false);
        } catch (err) {
          deleteBtn.disabled = false;
          console.error('[proposal delete failed]', err);
          showToast('לא ניתן היה למחוק את ההצעה. ניתן לנסות שוב.', 'error');
        }
        return;
      }

      const cloneBtn = event.target.closest?.('[data-pa-clone-row]');
      if (cloneBtn) {
        if (!canManage) return;
        const id = text(cloneBtn.dataset.paCloneRow);
        const sourceRow = data.rows.find((item) => text(item.id) === id);
        if (!sourceRow) return;
        cloneBtn.disabled = true;
        try {
          const clonePayload = {
            authority_id: sourceRow.authority_id || null,
            school_id: sourceRow.school_id || null,
            client_authority: text(sourceRow.client_authority),
            school_framework: text(sourceRow.school_framework),
            contact_name: text(sourceRow.contact_name),
            contact_role: text(sourceRow.contact_role),
            phone: text(sourceRow.phone),
            email: text(sourceRow.email),
            contact_school_id: sourceRow.contact_school_id || null,
            client_contact_ref: sourceRow.client_contact_ref || null,
            document_type: text(sourceRow.document_type),
            activity_type_group: text(sourceRow.activity_type_group),
            proposal_date: text(sourceRow.proposal_date),
            activity_names: text(sourceRow.activity_names),
            notes: text(sourceRow.notes),
            custom_document_sections: Array.isArray(sourceRow.custom_document_sections) ? sourceRow.custom_document_sections : [],
            include_catalog: includeCatalogValue(sourceRow.include_catalog),
            supersedes_proposal_id: text(sourceRow.id),
            status: 'draft',
          };
          const result = await api.addProposalAgreement(clonePayload);
          if (!result?.ok || !result?.row?.id) throw new Error('clone_failed');
          data.rows = dedupeById([result.row, ...(Array.isArray(data.rows) ? data.rows : []).map(normalizeProposalAgreementRow)]);
          refreshTable();
          renderClientWorkspace();
          cloneBtn.disabled = false;
          const newRow = rowWithCentralContact(normalizeProposalAgreementRow(result.row));
          // The cloned draft opens straight in the full-width edit form.
          setDocumentEditMode(root, false);
          if (newRow) await openForm('edit', newRow);
        } catch (err) {
          cloneBtn.disabled = false;
          const drawerErrEl = root.querySelector('[data-pa-drawer-error]');
          console.error('[proposal clone failed]', err);
          if (drawerErrEl) drawerErrEl.textContent = 'לא ניתן היה לשכפל את ההצעה. ניתן לנסות שוב.';
        }
        return;
      }

      if (event.target.closest?.('[data-pa-add-contact-toggle]')) {
        const form = event.target.closest('[data-pa-form]');
        if (!form) return;
        lockClientFields(
          form,
          text(form.querySelector('input[name="contact_source_authority"]')?.value),
          text(form.querySelector('input[name="contact_source_school"]')?.value),
          '', '', '', '',
          text(form.querySelector('input[name="contact_source_client_name"]')?.value),
          null,
          {
            clientType: text(form.querySelector('input[name="contact_source_client_type"]')?.value),
            schoolId: text(form.querySelector('input[name="contact_source_school_id"]')?.value),
            authorityCode: text(form.querySelector('input[name="contact_source_authority_code"]')?.value)
          }
        );
        showManualContactFields(form);
        return;
      }

      if (event.target.closest?.('[data-pa-unlock-client]')) {
        const form = event.target.closest('[data-pa-form]');
        form.dataset.paNewClient = 'no';
        ['client_authority', 'school_framework', 'contact_name', 'contact_role', 'phone', 'email'].forEach((name) => {
          const inp = form.querySelector(`input[name="${name}"]`);
          if (inp) inp.value = '';
        });
        setContactSource(form, {});
        const card = form.querySelector('[data-pa-client-card]');
        if (card) { card.hidden = true; card.innerHTML = ''; }
        const searchRow = form.querySelector('[data-pa-client-search-row]');
        if (searchRow) searchRow.hidden = false;
        const fields = form.querySelector('[data-pa-client-fields]');
        if (fields) fields.hidden = true;
        form.querySelectorAll('[data-pa-contact-manual-fields]').forEach((el) => { el.hidden = true; });
        const roCtxUnlock = form.querySelector('[data-pa-contact-ro-ctx]');
        if (roCtxUnlock) roCtxUnlock.hidden = true;
        const pickerHost = form.querySelector('[data-pa-contact-picker-host]');
        if (pickerHost) pickerHost.innerHTML = '';
        resetClientSearchPanels(form);
        applyClientSearchMode(form);
        applyRecipientTypeMode(form);
        updateProposalStepper(form);
        form.querySelector('[data-pa-client-search-input]')?.focus();
        return;
      }

      if (event.target.closest?.('[data-pa-change-authority-step]')) {
        const form = event.target.closest('[data-pa-form]');
        if (!form) return;
        resetClientSearchPanels(form);
        applyClientSearchMode(form);
        applyRecipientTypeMode(form);
        updateProposalStepper(form);
        form.querySelector('[data-pa-client-search-input]')?.focus();
        return;
      }

      if (event.target.closest?.('[data-pa-clear-client]')) {
        const form = event.target.closest('[data-pa-form]');
        if (!form) return;
        form.dataset.paNewClient = 'no';
        ['client_authority', 'school_framework', 'contact_name', 'contact_role', 'phone', 'email'].forEach((name) => {
          const inp = form.querySelector(`input[name="${name}"]`);
          if (inp) inp.value = '';
        });
        setContactSource(form, {});
        const card = form.querySelector('[data-pa-client-card]');
        if (card) { card.hidden = true; card.innerHTML = ''; }
        const searchRow = form.querySelector('[data-pa-client-search-row]');
        if (searchRow) searchRow.hidden = false;
        const fields = form.querySelector('[data-pa-client-fields]');
        if (fields) fields.hidden = true;
        form.querySelectorAll('[data-pa-contact-manual-fields]').forEach((el) => { el.hidden = true; });
        const roCtxClear = form.querySelector('[data-pa-contact-ro-ctx]');
        if (roCtxClear) roCtxClear.hidden = true;
        const pickerHost = form.querySelector('[data-pa-contact-picker-host]');
        if (pickerHost) pickerHost.innerHTML = '';
        resetClientSearchPanels(form);
        applyClientSearchMode(form);
        applyRecipientTypeMode(form);
        updateProposalStepper(form);
        form.querySelector('[data-pa-client-search-input]')?.focus();
        return;
      }

      if (event.target.closest?.('[data-pa-authority-only]')) {
        const form = event.target.closest('[data-pa-form]');
        if (!form) return;
        const authorityId = form.dataset.paAuthorityId || '';
        const authorityName = form.dataset.paAuthorityName || '';
        applyContactSelectionAfterClient(form, {
          authority: authorityName,
          school: '',
          authorityId,
          schoolId: '',
          clientType: 'authority',
          clientName: authorityName
        });
        return;
      }

      const previewFormBtn = event.target.closest?.('[data-pa-preview-form]');
      if (previewFormBtn) {
        const form = previewFormBtn.closest('[data-pa-form]');
        if (!form) return;
        // Mark immediately — before any await — so paPreviewSeen is always set
        form.dataset.paPreviewSeen = 'yes';
        const payload = payloadFromForm(form);
        const tempRow = { ...payload, id: text(form.dataset.paId) || '' };
        const items = payload._items || [];
        try {
          await openPreview(tempRow, items, { form });
        } catch (e) {
          console.warn('[PA] openPreview error:', e);
        }
        return;
      }

      if (event.target.closest?.('[data-pa-back-to-editor]')) {
        event.target.closest('[data-pa-form]')?.querySelector('[data-pa-editor-fields]')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        return;
      }

      if (event.target.closest?.('[data-pa-cancel-form]')) {
        const inlineForm = event.target.closest('[data-pa-inline-form]');
        if (inlineForm) inlineForm.innerHTML = '';
        closeForm();
      }
    }, { signal });

    root.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      const rowEl = event.target.closest?.('[data-pa-row-id]');
      if (rowEl) rowEl.click();
    }, { signal });

    root.addEventListener('submit', async (event) => {
      const form = event.target.closest?.('[data-pa-form]');
      if (!form) return;
      event.preventDefault();
      await saveForm(form, null);
    }, { signal });
  }
};
