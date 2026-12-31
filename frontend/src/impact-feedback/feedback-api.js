/**
 * Impact feedback — admin data access. Every call is enforced server-side
 * (RLS admin policies / admin-checked SECURITY DEFINER RPCs).
 */
import { supabase } from '../supabase-client.js';
import { isElementaryPaperTemplate } from './feedback-paper-pdf-eligibility.js';
import { loadAllFeedbackFactPages } from './feedback-facts-pagination.js';

const ERROR_MESSAGES = {
  feedback_forbidden: 'אין הרשאה לבצע פעולה זו במשוב',
  feedback_expiry_not_eligible: 'אפשר לעדכן תוקף רק למשוב שפג תוקפו וטרם מולא',
  feedback_already_completed: 'המשוב כבר הושלם ולכן לא ניתן להאריך אותו',
  feedback_activity_not_found: 'הפעילות לא נמצאה',
  feedback_program_unresolved: 'לא זוהתה תוכנית משובים עבור הפעילות. בחרו תוכנית ידנית.',
  feedback_program_locked: 'לא ניתן לשנות תוכנית לאחר שנפתח משוב לקבוצה',
  feedback_activity_excluded: 'הפעילות סומנה כלא רלוונטית למשובים',
  feedback_invalid_program: 'תוכנית לא תקינה',
  feedback_activity_name_missing: 'לפעילות אין שם – לא ניתן להחיל לפי שם',
  feedback_template_not_published: 'אין גרסה מפורסמת לתבנית הזו',
  feedback_contact_missing: 'לא מוגדר איש קשר לקבוצה. יש להגדיר איש קשר בפעילות.',
  feedback_instructor_missing: 'לא משובץ מדריך לקבוצה.',
  feedback_invalid_window: 'מועד התפוגה חייב להיות אחרי מועד הפתיחה ובעתיד',
  feedback_invalid_stage: 'שלב מדידה לא תקין',
  feedback_version_locked: 'גרסה שפורסמה נעולה לעריכה – יש ליצור טיוטה',
  feedback_version_empty: 'לא ניתן לפרסם גרסה ללא שאלות',
  feedback_version_not_draft: 'ניתן לפרסם רק טיוטה',
  feedback_instructor_scope_program: 'משוב מדריך נפתח לפי מדריך ותוכנית, לא לפי קבוצה',
  feedback_instructor_not_assigned: 'לא נמצא שיבוץ פעיל של המדריך לתוכנית הזו',
  feedback_invalid_academic_year: 'שנת הפעילות אינה תקינה',
  feedback_pdf_elementary_only: 'PDF זמין רק למשובי תלמידים בתוכניות יסודי',
  feedback_wording_conflict: 'השאלה עודכנה במקום אחר. יש לטעון את הטיוטה מחדש לפני שמירה',
  feedback_wording_invalid_language: 'ניתן לערוך ניסוח בעברית או בערבית בלבד',
  feedback_wording_invalid_text: 'נוסח השאלה ארוך מדי',
  feedback_wording_empty_he: 'יש למלא נוסח שאלה בעברית',
  feedback_wording_expected_required: 'יש לטעון מחדש את השאלה לפני שמירה'
};

export function translateFeedbackError(error) {
  const raw = String(error?.message || error || '');
  for (const [code, message] of Object.entries(ERROR_MESSAGES)) {
    if (raw.includes(code)) return message;
  }
  return raw || 'שגיאה לא צפויה';
}

function client() {
  if (!supabase) throw new Error('Supabase אינו זמין');
  return supabase;
}

async function unwrap(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(translateFeedbackError(error));
  return data;
}

export async function fetchMetrics() {
  return unwrap(client().from('feedback_metrics').select('key,label,kind,description,sort_order').order('sort_order'));
}

export async function fetchPrograms() {
  return unwrap(
    client()
      .from('feedback_programs')
      .select('key,title,topic,catalog_program_ids,gefen_numbers,education_level,default_age_band,sort_order,is_active')
      .eq('is_active', true)
      .order('sort_order')
  );
}

export async function fetchGroups(academicYear = null, activityRowId = null) {
  const rows = await unwrap(client().rpc('feedback_admin_groups', {
    p_academic_year: academicYear || null,
    p_activity_row_id: activityRowId || null
  }));
  return Array.isArray(rows) ? rows : [];
}

/** Existing feedback viewers only; RPC returns no recipient details or tokens. */
export async function fetchStaffDeliveryStatus() {
  const rows = await unwrap(client().rpc('feedback_staff_auto_status'));
  return Array.isArray(rows) ? rows : [];
}

/** Read-only staff delivery dates and any explicit admin postponement. */
export async function fetchStaffSendPlan() {
  const rows = await unwrap(client().rpc('feedback_staff_send_plan'));
  return Array.isArray(rows) ? rows : [];
}

let legacySnapshot = false;
let legacyAttention = false;

export async function fetchStaffDeliverySnapshot() {
  if (!legacySnapshot) {
    const { data, error } = await client().rpc('feedback_staff_delivery_snapshot');
    if (!error && Array.isArray(data?.delivery) && Array.isArray(data?.plan)) return data;
    if (error?.code !== 'PGRST202') throw new Error(translateFeedbackError(error || 'invalid_snapshot'));
    legacySnapshot = true;
  }
  // Keep both requests in flight until settled during a frontend-first rollout.
  const results = await Promise.allSettled([fetchStaffDeliveryStatus(), fetchStaffSendPlan()]);
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
  return { delivery: results[0].value, plan: results[1].value };
}

export async function fetchStaffAttention(ids) {
  if (!ids.length) return [];
  if (!legacyAttention) {
    const { data, error } = await client().rpc('feedback_staff_attention', { p_activity_ids: ids });
    if (!error && Array.isArray(data)) return data;
    if (error?.code !== 'PGRST202') throw new Error(translateFeedbackError(error || 'invalid_attention'));
    legacyAttention = true;
  }
  return fetchStaffDeliveryStatus();
}

/** Schedule a staff email no earlier than a chosen Israeli calendar day (08:00). */
export async function scheduleStaffSend(activityRowId, stage, sendOn = null) {
  return unwrap(client().rpc('feedback_staff_admin_schedule', {
    p_activity_row_id: String(activityRowId),
    p_stage: stage,
    p_send_on: sendOn
  }));
}

/** Course × audience × stage collection figures (questionnaires, invited, unique respondents). */
export async function fetchCourseSummary(academicYear = null, half = 'first') {
  // Collection metrics must use the same course cohort as the visible facts.
  const rows = await unwrap(client().rpc('feedback_admin_course_summary_for_half', {
    p_academic_year: academicYear || null,
    p_half: half
  }));
  return Array.isArray(rows) ? rows : [];
}

/** Restricted instructor portal: campaigns only; no response or template data. */
export async function fetchInstructorPortalItems(academicYear = 'school_2027') {
  const data = await unwrap(client().rpc('feedback_instructor_portal_items', {
    p_academic_year: academicYear
  }));
  return {
    students: Array.isArray(data?.students) ? data.students : [],
    personal: Array.isArray(data?.personal) ? data.personal : []
  };
}

export async function fetchInstructorAssignments(academicYear = null) {
  const rows = await unwrap(client().rpc('feedback_admin_instructor_assignments', {
    p_academic_year: academicYear || null
  }));
  return Array.isArray(rows) ? rows : [];
}

export async function openInstructorCampaign(instructorEmpId, programKey, academicYear, stage, { opensAt = null, expiresAt = null } = {}) {
  return unwrap(client().rpc('feedback_admin_open_instructor_campaign', {
    p_instructor_emp_id: String(instructorEmpId || ''),
    p_program_key: programKey,
    p_academic_year: academicYear,
    p_stage: stage,
    p_opens_at: opensAt,
    p_expires_at: expiresAt
  }));
}

/** Admin-only future dispatch for post-training personal feedback. */
export async function scheduleInstructorTrainingFeedback(instructorEmpId, programKey, academicYear, sendAt) {
  return unwrap(client().rpc('feedback_auto_schedule_instructor_pre', {
    p_instructor_emp_id: String(instructorEmpId || ''),
    p_program_key: programKey,
    p_academic_year: academicYear,
    p_send_at: sendAt
  }));
}

export async function openCampaign(activityRowId, audience, stage, { opensAt = null, expiresAt = null, ageBand = null } = {}) {
  return unwrap(client().rpc('feedback_admin_open_campaign', {
    p_activity_row_id: activityRowId,
    p_audience: audience,
    p_stage: stage,
    p_opens_at: opensAt,
    p_expires_at: expiresAt,
    p_age_band: ageBand
  }));
}

/** Manual program choice for an activity (feedback mapping only; activities are not modified). */
export async function setActivityProgram(activityRowId, programKey, { applyToName = false, excluded = false } = {}) {
  return unwrap(client().rpc('feedback_admin_set_program', {
    p_activity_row_id: activityRowId,
    p_program_key: programKey || null,
    p_apply_to_name: Boolean(applyToName),
    p_excluded: Boolean(excluded)
  }));
}

/** Only assigned activity managers may extend an expired unanswered instructor form. */
export async function extendAssignedInstructorFeedbackExpiry(campaignId, expiresAt) {
  return unwrap(client().rpc('feedback_manager_extend_instructor_expiry', {
    p_campaign_id: campaignId,
    p_expires_at: expiresAt
  }));
}

/** Extend an expired and unanswered educational-staff form in the manager's own activity. */
export async function extendAssignedStaffFeedbackExpiry(campaignId, expiresAt) {
  return unwrap(client().rpc('feedback_manager_extend_staff_expiry', {
    p_campaign_id: campaignId,
    p_expires_at: expiresAt
  }));
}

/** Extend an expired anonymous student campaign belonging to the manager's own activity.
 * Partial student responses are preserved; the existing public link is unchanged.
 */
export async function extendAssignedStudentFeedbackExpiry(campaignId, expiresAt) {
  return unwrap(client().rpc('feedback_manager_extend_student_expiry', {
    p_campaign_id: campaignId,
    p_expires_at: expiresAt
  }));
}

export async function updateCampaign(campaignId, action, { opensAt = null, expiresAt = null, channel = null } = {}) {
  return unwrap(client().rpc('feedback_admin_update_campaign', {
    p_campaign_id: campaignId,
    p_action: action,
    p_opens_at: opensAt,
    p_expires_at: expiresAt,
    p_channel: channel
  }));
}

/** Individual improvement recommendations submitted by final-stage instructors (viewers only). */
export async function fetchInstructorReviewItems(academicYear = null) {
  const rows = await unwrap(client().rpc('feedback_admin_instructor_review_items', {
    p_academic_year: academicYear || null
  }));
  return Array.isArray(rows) ? rows : [];
}

export async function fetchAnswerFacts(filters = {}) {
  const clean = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== '' && v !== null && v !== undefined));
  // A single RPC result is limited by PostgREST row caps. Stable ordering and
  // page ranges are essential: otherwise only the earliest submitted surveys show.
  return loadAllFeedbackFactPages(async (start, end) => {
    // This SQL RPC returns a promise and does not expose .order()/.range().
    // The server sorts by submitted_at, response_id, sort_order, answer_id,
    // then applies this validated, bounded page range.
    const rows = await unwrap(client().rpc('feedback_admin_answer_facts', {
      p_filters: { ...clean, __page_offset: start, __page_limit: end - start + 1 }
    }));
    return Array.isArray(rows) ? rows : [];
  });
}

// --- Templates --------------------------------------------------------------

export async function fetchTemplates() {
  return unwrap(client()
    .from('feedback_templates')
    .select('id,program_key,audience,stage,title,current_version_id,feedback_template_versions!feedback_template_versions_template_id_fkey(id,status,version_no,published_at)')
    .order('program_key'));
}

export async function fetchVersionQuestions(versionId) {
  return unwrap(client()
    .from('feedback_template_questions')
    .select('id,version_id,question_id,section,sort_order,required,metric_key,question_type,is_comparison,wording,options,scoring')
    .eq('version_id', versionId)
    .order('sort_order'));
}

export async function fetchVersion(versionId) {
  return unwrap(client().from('feedback_template_versions').select('id,template_id,status,intro_text,intro_text_ar,notes').eq('id', versionId).single());
}

export async function fetchBankQuestions(programKey, audience, stage) {
  const rows = await unwrap(client()
    .from('feedback_questions')
    .select('id,question_key,program_key,metric_key,question_type,audiences,stages,is_comparison,wording,options,scoring,default_required,sort_order,is_active')
    .eq('is_active', true)
    .contains('audiences', [audience])
    .contains('stages', [stage])
    .order('sort_order'));
  return (rows || []).filter((q) => !q.program_key || q.program_key === programKey);
}

export async function getDraft(templateId) {
  return unwrap(client().rpc('feedback_admin_get_draft', { p_template_id: templateId }));
}

/** Israa can open a shared wording draft, without publishing it. */
export async function getIsraaWordingDraft(templateId) {
  return unwrap(client().rpc('feedback_israa_get_wording_draft', { p_template_id: templateId }));
}

/** Server allows changing only one bilingual wording key in a draft. */
export async function updateIsraaQuestionWording(questionId, language, value, expectedText) {
  return unwrap(client().rpc('feedback_israa_update_wording', {
    p_question_id: questionId,
    p_language: language,
    p_text: value,
    p_expected_text: expectedText
  }));
}

export async function publishDraft(versionId) {
  return unwrap(client().rpc('feedback_admin_publish_draft', { p_version_id: versionId }));
}

export async function discardDraft(versionId) {
  return unwrap(client().rpc('feedback_admin_discard_draft', { p_version_id: versionId }));
}

export async function updateVersionIntro(versionId, introText, introTextAr) {
  return unwrap(client().from('feedback_template_versions').update({ intro_text: introText, ...(introTextAr !== undefined ? { intro_text_ar: introTextAr } : {}) }).eq('id', versionId));
}

export async function updateTemplateQuestion(id, patch) {
  return unwrap(client().from('feedback_template_questions').update(patch).eq('id', id));
}

export async function deleteTemplateQuestion(id) {
  return unwrap(client().from('feedback_template_questions').delete().eq('id', id));
}

export async function addBankQuestionToDraft(versionId, bankQuestion, sortOrder) {
  return unwrap(client().from('feedback_template_questions').insert({
    version_id: versionId,
    question_id: bankQuestion.id,
    section: bankQuestion.program_key ? 'course' : 'core',
    sort_order: sortOrder,
    required: bankQuestion.default_required,
    metric_key: bankQuestion.metric_key,
    question_type: bankQuestion.question_type,
    is_comparison: bankQuestion.is_comparison,
    wording: bankQuestion.wording,
    options: bankQuestion.options,
    scoring: bankQuestion.scoring
  }));
}

/** New question concept in the bank (course-specific), then attach it to the draft. */
export async function createQuestionInDraft(versionId, { programKey, audience, stage, metricKey, questionType, text, options = [], required = true, isComparison = false }, sortOrder) {
  const key = `custom_${programKey}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const stages = isComparison && audience === 'student' ? ['pre', 'post'] : [stage];
  const scoring = questionType === 'rating_1_5' ? { include_in_score: true } : { include_in_score: false };
  const bank = await unwrap(client().from('feedback_questions').insert({
    question_key: key,
    program_key: programKey,
    metric_key: metricKey,
    question_type: questionType,
    audiences: [audience],
    stages,
    is_comparison: Boolean(isComparison && audience === 'student'),
    wording: { default: text },
    options,
    scoring,
    default_required: required,
    sort_order: sortOrder
  }).select().single());
  await addBankQuestionToDraft(versionId, bank, sortOrder);
  return bank;
}


// --- Admin-managed printable PDF files (separate from digital submissions) ---
const PAPER_PDF_BUCKET = 'feedback-template-pdfs';

export async function fetchSavedPaperPdfs() {
  return unwrap(client().from('feedback_template_pdfs')
    .select('template_id,language,version_id,storage_path,file_name,uploaded_at'));
}

export async function downloadSavedPaperPdf(record) {
  if (!record?.storage_path) throw new Error('לא נשמר PDF לתבנית זו');
  const { data, error } = await client().storage.from(PAPER_PDF_BUCKET).createSignedUrl(record.storage_path, 60);
  if (error || !data?.signedUrl) throw error || new Error('קישור להורדה אינו זמין');
  const response = await fetch(data.signedUrl);
  if (!response.ok) throw new Error('הורדת ה־PDF נכשלה');
  const file = await response.blob();
  if (!file.size) throw new Error('קובץ PDF ריק');
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = record.file_name || 'feedback.pdf';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function uploadSavedPaperPdf(template, file, language = 'he') {
  if (!['he', 'ar'].includes(language)) throw new Error('שפת PDF אינה תקינה');
  if (!template?.id || !template.current_version_id) throw new Error('יש לפרסם את התבנית לפני העלאת PDF');
  const program = await unwrap(client().from('feedback_programs').select('key,education_level').eq('key', template.program_key).maybeSingle());
  if (!isElementaryPaperTemplate(template, program)) throw new Error('feedback_pdf_elementary_only');
  if (!(file instanceof File) || !/\.pdf$/i.test(file.name) || (file.type && file.type !== 'application/pdf') || file.size < 10 || file.size > 10485760) {
    throw new Error('ניתן להעלות PDF בלבד, עד 10MB');
  }
  const signature = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (String.fromCharCode(...signature) !== '%PDF-') throw new Error('הקובץ אינו PDF תקין');
  const existing = await unwrap(client().from('feedback_template_pdfs').select('storage_path').eq('template_id', template.id).eq('language', language).maybeSingle());
  const path = `${template.id}/${crypto.randomUUID()}.pdf`;
  const storage = client().storage.from(PAPER_PDF_BUCKET);
  const { error } = await storage.upload(path, file, { contentType: 'application/pdf', upsert: false, cacheControl: '0' });
  if (error) throw error;
  try {
    await unwrap(client().from('feedback_template_pdfs').upsert({
      template_id: template.id,
      language,
      version_id: template.current_version_id,
      storage_path: path,
      file_name: file.name.slice(0, 255)
    }, { onConflict: 'template_id,language' }));
  } catch (error) {
    await storage.remove([path]).catch(() => {});
    throw error;
  }
  // Delete the previous object only AFTER the metadata references the new file.
  if (existing?.storage_path && existing.storage_path !== path) {
    await storage.remove([existing.storage_path]);
  }
}

export async function deleteSavedPaperPdf(record) {
  if (!record?.template_id || !['he', 'ar'].includes(record.language)) throw new Error('לא נמצא קובץ למחיקה');
  await unwrap(client().from('feedback_template_pdfs').delete().eq('template_id', record.template_id).eq('language', record.language));
  if (record.storage_path) {
    await client().storage.from(PAPER_PDF_BUCKET).remove([record.storage_path]);
  }
}

/** Admin-only actionable reports from educational-staff midpoint questionnaires. */
export async function fetchStaffMidIssues(academicYear) {
  const query = client().from('feedback_staff_mid_issues')
    .select('response_id,campaign_id,activity_row_id,academic_year,activity_start_date,program_key,school_name,contact_name,activity_manager,severity,areas,details,contact_requested,status,assigned_to,resolution_notes,created_at,updated_at')
    .order('created_at', { ascending: false }).limit(500);
  return unwrap(academicYear ? query.eq('academic_year', academicYear) : query);
}

/** Admin update, protected by table RLS and restricted to follow-up fields. */
export async function updateStaffMidIssue(responseId, { status, assignedTo, resolutionNotes }) {
  return unwrap(client().from('feedback_staff_mid_issues')
    .update({ status, assigned_to: String(assignedTo || '').slice(0, 160),
      resolution_notes: String(resolutionNotes || '').slice(0, 2000) })
    .eq('response_id', responseId)
    .select('response_id,status,assigned_to,resolution_notes,updated_at')
    .single());
}
