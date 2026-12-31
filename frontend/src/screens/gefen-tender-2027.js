import { activityHours, formatActivityHours, formatAcademicHours } from '../gefen-tender/activity-hours.js';
import { preparationRows, preparationEntry, preparationAssociations, preparationCodes, isPreparationProgram, explicitlySelected, explicitSelection, currentApprovals, decisionState, setDecision, decisionCounts, decisionError, PLANNING_REGULAR_LIMIT, OFFICIAL_REGULAR_LIMIT, treatmentTypes, treatmentType, treatmentOptions, setTreatmentType, treatmentMetrics, programWorkTitle, registrationDecisionOptions, registrationDecision, setRegistrationDecision, submissionChoice, submissionChoiceOptions, setSubmissionChoice, exceptionStatusOptions, unscopedDecisionOptions, unscopedDecision, setUnscopedDecision, recommendedScopeGroups, recommendedScope, recommendedSubmissionCodes, setRecommendedScope, hasHistoricalStem, isDecisionLocked, canLockDecision, setDecisionLock, isHiddenTenderProgram } from '../gefen-tender/preparation-plan.js';
import { mountLibrary, attachQuestionFiles } from '../gefen-tender/document-library.js';
import { renderMinistry, legend } from '../gefen-tender/ministry-ui.js';
import { codes, collectMinistry, entries, revise, selectedCodes, visibleEntries, progress } from '../gefen-tender/ministry-records.js';
import { visibleQuestionDocuments } from '../gefen-tender/question-documents.js';
import { BASKET_114, copyCandidates114, peopleReview114 } from '../gefen-tender/questionnaire-114.js';
import './../styles/gefen-tender-2027.css';
import { applyChatImport, chatImportInstructions, parseChatImport, prepareChatImportPacket, resolveChatImportProgram, researchDocument, verifyChatImport } from '../gefen-tender/chat-import.js';
import { hasPersonalGefenTenderAccess } from '../gefen-tender/access.js';
import { supabase, waitForSupabaseAuthSession } from '../supabase-client.js';
import { state } from '../state.js';
import { createSaveCoordinator, mergeEditedRecords, compareDraft } from '../gefen-tender/save-coordinator.js';
import { historyAreaLabel, historyChanges, historyValue } from '../gefen-tender/history-display.js';
import { collectStemCriteria, initializeStemPayload, renderStemCriteria } from '../gefen-tender/stem-criteria.js';
import { currentAssessment, workspaceReadiness, submissionReadiness, questionnaireAssessment, requiresSubmission, programDetailsProgress } from '../gefen-tender/workspace-readiness.js';
import {
  ADMIN_SECTIONS, ADMIN_STATUSES, BASKETS, EXCEL_FORMS, GOOGLE_DRIVE_PROGRAMS,
  KNOWLEDGE_TYPES, PROGRAM_DETAIL_FIELDS, RECOMMENDATION_FOLDER_BY_PROGRAM,
  SHAREPOINT_BASE, SHAREPOINT_FOLDERS, TABLE,
  recommendationsFolderUrl
} from '../gefen-tender/constants.js';
import { buildContextPacket, relevantKnowledge } from '../gefen-tender/context-packet.js';
import {
  approveAnswer, answerText, isFinalAnswer, reconcileFinalAnswers,
  revokeAnswer, withinLimit
} from '../gefen-tender/final-answers.js';
import {
  appendKnowledgeItems, assignKnowledgeToProgram, createKnowledgeItem, knowledgeFromCatalog
} from '../gefen-tender/knowledge.js';
import {
  appendHistoricalAnswers, historicalForQuestion, parseHistoricalImport
} from '../gefen-tender/historical-answers.js';
import {
  pendingKnowledgeItems, planKnowledgeWorkbook
} from '../gefen-tender/knowledge-import.js';
import {
  buildSubmissionAnswers, ensureAssociationQuestions
} from '../gefen-tender/questionnaires.js';
import {
  BASKET_112_TITLE, CHAPTERS_112, association112, countWords, detailRequiresYes,
  enrichQuestion112, programsWith112, withinWordLimit,
  limitAppliesToExtra, limitedAnswerText, professionalRequirementText
} from '../gefen-tender/questionnaire-112.js';
import { applyCatalog112 } from '../gefen-tender/catalog-112.js';
import { administrativeCompleted, programReadinessRows112 } from '../gefen-tender/readiness.js';
import { thresholdsPayload } from '../gefen-tender/thresholds-112.js';
import {
  downloadWorkbook, exportApprovedAnswersWorkbook, exportDraftPackage114, exportOfficialFormPackage, officialTemplateLink, questionDocumentsWorkbook
} from '../gefen-tender/excel-forms.js';
import { editPersonFormPayload, fillOfficialFormFile, hasPersonCvDocument, rowsForForm, templateMeta, validateOfficialTemplate, OFFICIAL_HEADERS } from '../gefen-tender/excel-templates.js';
import {
  administrativeDocuments, administrativeDocumentProgress, withAdministrativeDocuments,
  fileRuleForArea, makeAdministrativeLink, makeLinkedDocument, normalizeDocuments,
  renderDocumentUploader, uploadGefenDocument, gefenSharePointInvoke
} from '../gefen-tender/document-upload.js';
import {
  normalizeExperienceRecords, emptyExperienceRecord,
  normalizeRecommendationRecords, emptyRecommendationRecord, RECOMMENDATION_STATUSES,
  normalizeSyllabusSessions, emptySyllabusSession, reorderSyllabusSessions, syllabusAudience,
  historicalAsKnowledgeItems, inferAgeStageFromGrades,
  normalizePersonExperienceRecords, emptyPersonExperienceRecord,
  normalizePersonRecommenders, emptyPersonRecommender, RECOMMENDER_RELATIONS
} from '../gefen-tender/program-records.js';
import {
  proposeProgramDetailFills, applyDetailProposals,
  countSyllabusMeetings, uniformSessionDuration, catalogRefForExport
} from '../gefen-tender/knowledge-fill.js';

const SP_ROOT = 'ניהול/מכרז גפן 2027';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
const savedChoices = (value) => Array.isArray(value) ? value : typeof value === 'string' && value.trim() ? [value] : [];
const isAdmin = () => state?.user?.role === 'admin';
const canUseTender = () => isAdmin() || hasPersonalGefenTenderAccess(state.user);
const link = (folder, label) =>
  `<a class="gt-doc-link" target="_blank" rel="noopener noreferrer" href="${SHAREPOINT_BASE}/${folder.split('/').map(encodeURIComponent).join('/')}">${icon('folder')}${esc(label)}</a>`;
const opts = (values, current) => values.map((v) =>
  `<option value="${esc(v)}"${v === current ? ' selected' : ''}>${esc(v)}</option>`).join('');

const I = {
  admin: 'M9 4h6l1 2h3v15H5V6h3zM9 4v3h6V4M9 13l2 2 4-4',
  programs: 'M4 6h16M4 12h16M4 18h10',
  people: 'M9 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3.5 19c.6-3.5 2.6-5.5 5.5-5.5s4.9 2 5.5 5.5M17 10a2.5 2.5 0 1 0 0-5',
  docs: 'M7 3h7l4 4v14H7zM14 3v5h5M10 12h5M10 16h5',
  ready: 'M12 3l7 3v5c0 4.4-2.8 8.4-7 10-4.2-1.6-7-5.6-7-10V6zM9.5 12l1.8 1.8 3.5-4',
  submit: 'M12 3l9 5-9 5-9-5zM3 8v8l9 5 9-5V8M12 13v8',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  copy: 'M8 8h10v12H8zM6 16H4V4h10v2',
  edit: 'M4 20h4l10-10-4-4L4 16v4zM12 6l4 4',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7M8 16h8',
  check: 'M5 12l5 5L20 7',
  link: 'M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L11 5M14 11a5 5 0 0 0-7.07 0L4.8 13.12a5 5 0 1 0 7.07 7.07L13 19',
  folder: 'M3 7h6l2 2h10v10H3z',
  upload: 'M12 16V6M8 10l4-4 4 4M4 20h16',
  download: 'M12 4v10M8 10l4 4 4-4M4 20h16',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 8h.01M11 12h1v5h1',
  filter: 'M4 6h16M7 12h10M10 18h4',
  chevL: 'M14 6l-6 6 6 6',
  chevR: 'M10 6l6 6-6 6'
};

function icon(name) {
  const d = I[name] || I.info;
  return `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="${d}"/></svg>`;
}

function statusToneFor(label, fallback = 'muted') {
  if (/חסר|חריג|לא בתוקף|פג תוקף|טרם הוזן|טרם הושלם/.test(label)) return 'danger';
  if (/חלקי|להשלמה|נדרשת בדיקה|ממתין|בהכנה|לא אומת|לא נבדק/.test(label)) return 'warn';
  if (/בתוקף|מולא|הושלם|הוגש|נבדק|אומת/.test(label)) return 'ok';
  if (/חדש|נדרש להגשה/.test(label)) return 'info';
  return fallback;
}

function statusText(label, tone = 'muted') {
  return `<span class="gt-status-text gt-status-text--${statusToneFor(label, tone)}">${esc(label)}</span>`;
}

function toneForAdmin(status) {
  if (status === ADMIN_STATUSES[5]) return 'ok';
  if (!status || status === ADMIN_STATUSES[0]) return 'muted';
  if (/ממתין/.test(status)) return 'warn';
  return 'info';
}

function answerTone(state) {
  if (state === 'ok') return 'ok';
  if (['over', 'empty', 'missing-document'].includes(state)) return 'danger';
  if (state === 'draft') return 'warn';
  return 'muted';
}

function answerStateLabel(s) {
  return { ok: 'מולא', draft: 'חלקי', over: 'חריגה', empty: 'חסר', 'missing-document': 'מסמך חסר' }[s] || s;
}

function shortUrlLabel(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    const file = u.searchParams.get('file');
    if (file) return decodeURIComponent(file);
    const parts = u.pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1] || u.hostname;
    return decodeURIComponent(last).slice(0, 48);
  } catch {
    return String(url).slice(0, 28);
  }
}

function formatCount(current, limit) {
  const n = Number(current) || 0;
  const lim = Number(limit) || 0;
  // LTR isolate so RTL does not reverse "n / limit"
  return `\u2066${n} / ${lim}\u2069`;
}

function sourceLinkHtml(source) {
  const s = String(source || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) {
    return `<a class="gt-doc-link" target="_blank" rel="noopener noreferrer" href="${esc(s)}">${icon('link')}${esc(shortUrlLabel(s))}</a>`;
  }
  return esc(s.length > 48 ? `${s.slice(0, 48)}…` : s);
}

function requirementsEntries(qObj, current) {
  const reqInfo = professionalRequirementText(qObj || current || {});
  const conditions = qObj?.threshold_conditions || current?.conditions || '';
  const criteria = qObj?.professional_criteria || current?.criteria || '';
  const attachments = qObj?.attachments || current?.attachments || '';
  const seen = new Set();
  const entries = [];
  for (const [label, value] of [
    ['דרישות מקצועיות', reqInfo.kind === 'professional' ? reqInfo.text : ''],
    ['תנאי סף', conditions], ['קריטריונים', criteria], ['מסמכים נדרשים', attachments],
    ['פורמט מענה', reqInfo.kind === 'format_only' ? reqInfo.format : '']
  ]) {
    const normalized = String(value ?? '').trim();
    if (!normalized || normalized === '—' || seen.has(normalized)) continue;
    seen.add(normalized);
    entries.push([label, normalized]);
  }
  return entries;
}

function requirementsBlockHtml(qObj, current) {
  return requirementsEntries(qObj, current)
    .map(([label, normalized]) => `<p><strong>${label}</strong> ${esc(normalized)}</p>`)
    .join('');
}

function requirementsCollapsibleHtml(qObj, current) {
  const entries = requirementsEntries(qObj, current);
  if (!entries.length) return '';
  const tags = entries.map(([label]) => label).join(' · ');
  const body = entries.map(([label, normalized]) => `<p><strong>${label}:</strong> ${esc(normalized)}</p>`).join('');
  return `<details class="gt-question-requirements">
    <summary class="gt-question-requirements__summary">
      <span class="gt-question-requirements__title">דרישות מקצועיות ותנאי סף</span>
      <span class="gt-question-requirements__tags">${esc(tags)}</span>
    </summary>
    <div class="gt-question-requirements__body">${body}</div>
  </details>`;
}

function relatedQuestionLabel(id, answers = []) {
  const raw = String(id || '').trim();
  if (!raw) return '';
  const byId = answers.find((a) => String(a.question_id) === raw || String(a.id) === raw || String(a.key) === raw);
  if (byId?.number) return String(byId.number);
  const m = raw.match(/112\.(\d+)/);
  if (m) return m[1];
  if (/^\d+$/.test(raw)) return raw;
  return '';
}

function fmtDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return String(iso).slice(0, 16);
  }
}

export const gefenTenderScreen = {
  render() {
    return '<section data-gefen-tender-section aria-label="מכרז גפ״ן 2027"><div data-gefen-tender-workspace></div></section>';
  },
  bind({ root }) {
    const workspace = root.querySelector('[data-gefen-tender-workspace]');
    void mountGefenTender(workspace).catch(() => {
      workspace.textContent = 'טעינת הממשק נכשלה';
    });
  }
};

export async function mountGefenTender(root) {
  if (!root || !canUseTender()) return;
  if (!isAdmin()) {
    const { data } = await supabase.rpc('gefen_tender_2027_can_access');
    if (data !== true || !canUseTender() || !root.isConnected) {
      root.textContent = 'אין הרשאה למכרז גפ״ן 2027.';
      return;
    }
  }
  root.innerHTML = '<p role="status">טוען נתונים...</p>';

  let rows = [];
  let tab = 'program';
  let selected = '';
  let programSub = 'details';
  const dossierByProgram = new Map();
  const questionState = new Map();
  const openQuestionCards = new Map();
  const editedAnswers = new Set();
  let stemMode = false;
  let ministryCode = null;
  let mainSection = 'details';
  let archive = false;
  let rightsOnly = false;
  let questionView = 'single';
  let rendering = false;
  let listBasket = '';
  let listTreatment = '';
  let listSort = 'number';
  let submissionId = '';
  let submissionCode = 112;
  const needsSubmission = requiresSubmission;
  const activeAssociations = row => preparationAssociations(row).filter(a => codes.includes(+a.code));
  const questionnaireAssociations = row => (row?.payload?.associations || []).filter((a) => Array.isArray(a.questions) && a.questions.length);
  const scopeOptions = (associations, selectedCode) => [
    ['נדרש להגשה', associations.filter(needsSubmission)],
    ['שיוכים נוספים', associations.filter((item) => !needsSubmission(item))]
  ].map(([label, items]) => items.length ? `<optgroup label="${label}">${items.map((item) =>
    `<option value="${Number(item.code)}"${Number(item.code) === selectedCode ? ' selected' : ''}>${esc(item.code)} · ${esc(BASKETS[item.code] || '')}</option>`
  ).join('')}</optgroup>` : '').join('');

  function defaultSubmissionCode(row) {
    const required = activeAssociations(row);
    const firstIncomplete = required.find((item) => !questionnaireAssessment(item, row.payload).complete);
    const first = firstIncomplete || required[0] || questionnaireAssociations(row)[0] || row.payload?.associations?.[0];
    return Number(first?.code);
  }

  const activeAnswers = row => {
    const association = row?.payload?.associations?.find((a) => Number(a.code) === submissionCode);
    const assessment = questionnaireAssessment(association, row?.payload);
    return buildSubmissionAnswers(row || {}).filter(a => Number(a.code) === submissionCode && !a.unmapped)
      .map((a) => {
        const result = assessment.rows[Number(a.key.split('.').at(-1))];
        return { ...a, responseState: result?.state || 'empty', missing_documents: result?.missingDocuments === true, missingLinkedTypes: result?.missingLinkedTypes || [] };
      });
  };
  let questionIndex = 0;
  let busy = false;
  let dirty = false;
  let editVersion = 0;
  let savedMessage = '';
  let statusMessage = '';
  let statusTone = '';
  let saveConflict = null;
  const sessionDrafts = new Map();
  let autosaveTimer = null;
  let adminSection = null;
  let adminUploadPending = false;
  let returnToProgram = '';
  let knowledgeOpen = '';
  let showUnassigned = false;
  let importPreview = null;
  let toastTimer = null;
  let docsListing = null;
  let exportProgramId = '';
  let syllabusEditMode = false;
  let syllabusSourceOpen = false;
  let contextPreview = null;
  let knowledgeFillProposals = null;

  const pendingLeave = () => {
    if (!dirty) return true;
    return window.confirm('קיימים שינויים שלא נשמרו. לצאת ללא שמירה?');
  };
  const get = () => rows.find((r) => r.id === selected);
  const administrative = () => rows.find((r) => r.kind === 'administrative');
  const setStatus = (msg, tone = '') => {
    statusMessage = msg || '';
    statusTone = tone || '';
    const el = root.querySelector('[data-gt-status]');
    if (!el) return;
    el.textContent = msg || '';
    el.dataset.tone = tone || '';
  };
  const toast = (msg) => {
    let el = document.querySelector('.gt-toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'gt-toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 1800);
  };

  const field = (key, label, value = '', limit = 0, choices = null, multi = false) => {
    const attr = ` data-field="${esc(key)}"`;
    let input;
    if (choices) {
      if (multi) {
        const saved = savedChoices(value);
        const original = saved.filter((entry) => !choices.includes(entry));
        return `<fieldset class="gt-field gt-choice-field">
          <legend>${esc(label)}</legend>
          <div data-multi="${esc(key)}">${choices.map((option) => `<label>
            <input type="checkbox" value="${esc(option)}"${saved.includes(option) ? ' checked' : ''}><span>${esc(option)}</span>
          </label>`).join('')}</div>
          ${original.length ? `<p class="gt-saved-choice-text"><strong>מידע שנשמר בטקסט חופשי</strong> ${original.map(esc).join(' · ')}</p>` : ''}
        </fieldset>`;
      }
      input = `<select${attr}><option value="">בחרו</option>${opts(value && !choices.includes(value) ? [value, ...choices] : choices, value)}</select>`;
      return `<div class="gt-field"><label>${esc(label)}</label>${input}</div>`;
    }
    const lim = Number(limit) || 0;
    const useTextarea = lim > 200;
    const countHtml = lim
      ? `<small class="gt-count" data-count="${esc(key)}" data-count-limit="${lim}">${formatCount(String(value ?? '').length, lim)}</small>`
      : '';
    if (useTextarea) {
      const rowsN = lim > 400 ? 4 : 2;
      input = `<textarea rows="${rowsN}"${attr} maxlength="${lim}">${esc(value)}</textarea>`;
      return `<div class="gt-field gt-field--textarea"><div class="gt-field__head"><label>${esc(label)}</label>${countHtml}</div>${input}</div>`;
    }
    input = `<input type="text"${attr}${lim ? ` maxlength="${lim}"` : ''} value="${esc(value)}">`;
    return `<div class="gt-field"><div class="gt-field__head"><label>${esc(label)}</label>${countHtml}</div>${input}</div>`;
  };

  const saves = createSaveCoordinator({
    write: async (args) => {
      const { p_mode, ...params } = args;
      const { data, error } = p_mode === 'ministry'
        ? await supabase.rpc('gefen_tender_2027_save_ministry', params)
        : await supabase.rpc('gefen_tender_2027_save', args);
      if (error) throw error;
      return data;
    }
  });

  async function saveViaRpc(row, payload, mode = 'save_payload') {
    if (!canUseTender() || !row) return false;
    const version = editVersion;
    const base = saves.baseline(row.id) || structuredClone(row.payload || {});
    sessionDrafts.set(row.id, structuredClone(payload));
    busy = true;
    setStatus('שומר כעת…');
    try {
      await saves.save(row, payload, mode);
      if (version === editVersion) {
        dirty = false;
        sessionDrafts.delete(row.id);
      }
      savedMessage = 'נשמר';
      if (get()?.id === row.id && isPreparationProgram(row)) {
        const detailProgress = programDetailsProgress(saves.baseline(row.id) || row.payload);
        const label = root.querySelector('[data-detail-progress]');
        if (label) {
          label.textContent = detailProgressLabel(detailProgress);
          label.title = detailProgressTitle(detailProgress);
        }
        const gaps = root.querySelector('[data-detail-gaps]');
        if (gaps) {
          gaps.textContent = detailProgressTitle(detailProgress);
          gaps.hidden = !detailProgress.gaps.length;
        }
      }
      setStatus(dirty ? 'שינויים נוספים טרם נשמרו' : savedMessage, dirty ? 'warn' : 'ok');
      return version === editVersion;
    } catch (e) {
      dirty = true;
      if (saves.hasConflict(row.id)) {
        const local = mode === 'append_knowledge'
          ? { ...base, knowledge_items: appendKnowledgeItems(base.knowledge_items, payload.knowledge_items) }
          : mode === 'append_historical'
            ? { ...base, historical_answers: appendHistoricalAnswers(base.historical_answers, payload.historical_answers) }
            : structuredClone(payload);
        saveConflict = { id: row.id, base, local };
        showConflictNotice();
      } else {
        setStatus('שגיאת שמירה. הטיוטה נשארה פתוחה. אפשר לנסות שוב.', 'err');
      }
      return false;
    } finally {
      busy = saves.hasPending();
    }
  }

  function showConflictNotice() {
    setStatus('זוהה שינוי מקביל ברשומה. הטיוטה שלך נשמרה ולא נדרסה.', 'warn');
    let notice = root.querySelector('[data-conflict-notice]');
    if (!notice) {
      notice = document.createElement('div');
      notice.dataset.conflictNotice = '';
      notice.className = 'gt-panel';
      root.querySelector('[data-gt-status]')?.after(notice);
    }
    notice.innerHTML = '<button type="button" data-compare-conflict>השוואת הטיוטה לגרסה העדכנית</button>';
  }

  function relatedEdits(items = []) {
    const byId = new Map(items.map((item) => [item.id, item]));
    const answers = buildSubmissionAnswers(get() || {});
    return new Map([...root.querySelectorAll('[data-k-related]')]
      .filter((input) => input.value !== input.defaultValue)
      .map((input) => {
        const id = input.dataset.kRelated;
        const old = byId.get(id)?.related_questions || [];
        const selectedNumbers = new Set(input.value.split(/[,\s]+/).filter(Boolean));
        const retained = old.filter((key) => {
          const number = relatedQuestionLabel(key, answers);
          return !number || selectedNumbers.has(number);
        });
        for (const key of retained) selectedNumbers.delete(relatedQuestionLabel(key, answers));
        return [id, [...retained, ...selectedNumbers]];
      }));
  }

  function collectProgramPayload(row) {
    if (root.querySelector('.gt-ministry')) return collectMinistry(row.payload, root, ministryCode);
    const v = {};
    root.querySelectorAll('[data-field]').forEach((x) => { v[x.dataset.field] = x.value; });
    root.querySelectorAll('[data-multi]').forEach((group) => {
      const key = group.dataset.multi;
      const saved = savedChoices(row.payload?.details?.[key]);
      const options = [...group.querySelectorAll('input[type="checkbox"]')];
      if (options.every((option) => option.checked === saved.includes(option.value))) return;
      const official = new Set(options.map((option) => option.value));
      v[key] = [...saved.filter((entry) => !official.has(entry)), ...options.filter((option) => option.checked).map((option) => option.value)];
    });
    const p = { ...row.payload };
    if (root.querySelector('[data-stem-field]')) p.stem_criteria = collectStemCriteria(p, root.querySelectorAll('[data-stem-field]'));
    const knowledgeDraftForm = root.querySelector('[data-add-knowledge-form]');
    if (knowledgeDraftForm && !knowledgeDraftForm.hidden) {
      p.knowledge_entry_draft = { ...p.knowledge_entry_draft };
      knowledgeDraftForm.querySelectorAll('input,select,textarea').forEach((element) => {
        const name = [...element.attributes].find((attribute) => attribute.name.startsWith('data-k-'))?.name;
        if (name) p.knowledge_entry_draft[name] = element.value;
      });
    }
    if (!showUnassigned && root.querySelector('[data-k-related]')) {
      const edits = relatedEdits(p.knowledge_items);
      p.knowledge_items = (p.knowledge_items || []).map((item) => edits.has(item.id) ? { ...item, related_questions: edits.get(item.id) } : item);
    }
    p.details = { ...p.details };
    PROGRAM_DETAIL_FIELDS.forEach(([k]) => {
      if (k in v) p.details[k] = v[k];
    });
    if (v.age_stage === educationStage(p)) delete v.age_stage;
    for (const key of ['number','age_stage','contact_name','contact_phone','contact_email','meeting_count','duration_minutes','total_hours','price_list']) {
      if (key in v && String(p[key] ?? '') !== v[key]) p[key] = v[key];
    }
    if ('meeting_count' in v && 'duration_minutes' in v) {
      const totals = activityHours(v.meeting_count, v.duration_minutes, p.final_meeting_minutes);
      p.total_hours = totals?.clock ?? null;
      if (p.final_meeting_minutes != null && String(p.final_meeting_minutes).trim() !== '') {
        const totalMinutes = totals == null ? null : Math.round(totals.clock * 60);
        p.total_academic_hours = totalMinutes == null ? null : Math.floor(totalMinutes / 45);
        p.academic_minutes_remainder = totalMinutes == null ? null : totalMinutes % 45;
      } else {
        p.total_academic_hours = totals?.academic ?? null;
      }
    }
    p.associations = (p.associations || []).map((a, i) => {
      const ensured = { ...a };
      // Do not re-apply catalog on every save — preserves production template limits.
      if (Array.isArray(ensured.questions) && ensured.questions.length) {
        return {
          ...ensured,
          questions: ensured.questions.map((q, j) => {
            const key = `q_${i}_${j}`;
            const extraKey = `q_${i}_${j}_extra`;
            const next = { ...q };
            if (key in v) next.answer = v[key];
            if (extraKey in v) next.answer_extra = v[extraKey];
            return next;
          })
        };
      }
      return { ...ensured, answers: v[`answer_${i}`] ?? ensured.answers };
    });
    ['knowledge_notes', 'source_notes', 'historical_notes', 'syllabus', 'experience', 'recommendations',
      'developers', 'operators', 'drive_folder_url', 'sharepoint_notes'].forEach((k) => {
      if (k in v) p[k] = v[k];
    });
    if (root.querySelector('[data-exp-field]')) {
      const byId = new Map();
      root.querySelectorAll('[data-exp-id][data-exp-field]').forEach((el) => {
        const id = el.dataset.expId;
        if (!byId.has(id)) byId.set(id, { id });
        byId.get(id)[el.dataset.expField] = el.value;
      });
      p.experience_records = mergeEditedRecords(p.experience_records, [...byId.values()]);
    }
    if (root.querySelector('[data-rec-field]')) {
      const byId = new Map();
      root.querySelectorAll('[data-rec-id][data-rec-field]').forEach((el) => {
        const id = el.dataset.recId;
        if (!byId.has(id)) byId.set(id, { id });
        byId.get(id)[el.dataset.recField] = el.value;
      });
      p.recommendation_records = mergeEditedRecords(p.recommendation_records, [...byId.values()]);
    }
    // Collect syllabus DOM only in edit mode — view mode omits cell values to avoid wiping content.
    if (syllabusEditMode && root.querySelector('[data-syl-field]')) {
      const byId = new Map();
      root.querySelectorAll('[data-syl-id][data-syl-field]').forEach((el) => {
        const id = el.dataset.sylId;
        if (!byId.has(id)) byId.set(id, { id });
        const key = el.dataset.sylField;
        byId.get(id)[key] = el.type === 'number' ? Number(el.value) || 0 : el.value;
      });
      p.syllabus_sessions = mergeEditedRecords(p.syllabus_sessions, [...byId.values()]);
    }
    if (root.querySelector('[data-pexp-field]')) {
      const byId = new Map();
      root.querySelectorAll('[data-pexp-id][data-pexp-field]').forEach((el) => {
        const id = el.dataset.pexpId;
        if (!byId.has(id)) byId.set(id, { id });
        byId.get(id)[el.dataset.pexpField] = el.value;
      });
      p.person_experience_records = mergeEditedRecords(p.person_experience_records, [...byId.values()]);
    }
    if (root.querySelector('[data-prec-field]')) {
      const byId = new Map();
      root.querySelectorAll('[data-prec-id][data-prec-field]').forEach((el) => {
        const id = el.dataset.precId;
        if (!byId.has(id)) byId.set(id, { id });
        byId.get(id)[el.dataset.precField] = el.value;
      });
      p.person_recommenders = mergeEditedRecords(p.person_recommenders, [...byId.values()]);
    }
    if (RECOMMENDATION_FOLDER_BY_PROGRAM[row.id] && !p.recommendations_folder_url) {
      p.recommendations_folder_url = recommendationsFolderUrl(row.id, row.title);
      p.recommendations_folder_name = RECOMMENDATION_FOLDER_BY_PROGRAM[row.id];
    }
    p.thresholds_112 = thresholdsPayload(p.thresholds_112);
    for (const [key, selector] of [['developer_ids', '[data-dev-id]'], ['operator_ids', '[data-op-id]']]) {
      const entries = [...root.querySelectorAll(selector)];
      if (!entries.length) continue;
      const edits = new Map(entries.map((input) => [input.value, input.checked]));
      const ids = new Set(p[key] || []);
      edits.forEach((checked, id) => { if (checked) ids.add(id); else ids.delete(id); });
      p[key] = [...ids];
    }
    const map = new Map(buildSubmissionAnswers({ ...row, payload: p }).map((a) => [a.key, a.value]));
    p.final_answers = reconcileFinalAnswers(p.final_answers, map);
    return p;
  }

  function tabsHtml() {
    const tabs = [
      ['program', 'תוכניות והגשות', 'programs'],
      ['administrative', 'הגשה מנהלית', 'admin'],
      ['operator', 'מפתחים ומפעילים', 'people'],
      ['documents', 'מסמכים ותבניות', 'docs']
    ];
    return `<nav class="gt-nav" aria-label="לשוניות מכרז">${tabs.map(([k, t, ic]) =>
      `<button type="button" class="gt-nav__btn" data-tab="${k}" aria-current="${tab === k || (k === 'program' && tab === 'submission')}">${icon(ic)}<span>${t}</span></button>`
    ).join('')}</nav>`;
  }

  function headerHtml() {
    const scores = treatmentMetrics(preparationRows(rows));
    const latest = Math.max(0, ...rows.map((r) => Date.parse(r.updated_at) || 0));
    return `<header class="gt-header">
      <div class="gt-topbar">
        <div class="gt-topbar__brand">
          <h1 class="gt-header__title">מכרז גפ״ן 2027</h1>
        </div>
        ${tabsHtml()}
        <div class="gt-topbar__meta">
          <time class="gt-header__sub" ${latest ? `datetime="${new Date(latest).toISOString()}"` : ''}>עדכון ${latest ? fmtDate(new Date(latest).toISOString()) : '—'}</time>
          ${isAdmin() && root.closest('[data-gefen-tender-section]') ? '<button type="button" class="gt-btn--ghost" data-return-to-admin>חזרה לניהול</button>' : ''}
        </div>
      </div>
      ${!selected && (tab === 'program' || tab === 'submission') ? `<div class="gt-treatment-metrics" role="group" aria-label="סינון לפי סוג טיפול">${scores.map(({label,count})=>`<button type="button" class="gt-treatment-card" data-list-treatment="${esc(label)}" aria-pressed="${listTreatment===label}"><span>${esc(label)}</span><strong>${count}</strong></button>`).join('')}</div>` : ''}
    </header>`;
  }

  function adminProgress(a) {
    const done = administrativeCompleted(a);
    const { attached, approved } = administrativeDocumentProgress(a?.payload?.sections);
    const total = ADMIN_SECTIONS.length;
    return `<label>צורפו ${attached} מתוך ${total} <progress value="${attached}" max="${total}" aria-label="דרישות עם מסמך מצורף"></progress></label>
      <label>אושרו ${approved} מתוך ${total} <progress value="${approved}" max="${total}" aria-label="דרישות עם מסמך מאושר"></progress></label>
      <strong>הוגשו בגפ״ן ${done} מתוך ${total}</strong>
      ${link('11 - טופס מנהלי והצהרות', 'פתיחת תיקיית SharePoint')}`;
  }

  function adminDocumentStatus(section, docs) {
    if (!docs.length) return statusText('חסר מסמך');
    return statusText(section.document_review === 'approved' ? 'נבדק ואושר' : 'ממתין לבדיקה');
  }

  function refreshAdminProgress(row) {
    const progress = root.querySelector('[data-admin-progress]');
    if (!progress) return;
    progress.innerHTML = adminProgress(row);
    root.querySelectorAll('[data-admin-expand]').forEach((tr) => {
      const section = row.payload?.sections?.[tr.dataset.adminExpand] || {};
      tr.querySelector('[data-admin-review-status]').innerHTML = adminDocumentStatus(section, administrativeDocuments(section));
      tr.querySelector('[data-admin-submit-status]').innerHTML = statusText(section.status || ADMIN_STATUSES[0], toneForAdmin(section.status));
    });
  }

  function adminTab() {
    const a = administrative();
    const sections = a?.payload?.sections || {};
    const list = ADMIN_SECTIONS.map((t, i) => {
      const n = i + 1;
      const v = sections[n] || {};
      return { n, t, v };
    });
    return `<div class="gt-toolbar" data-admin-progress>${adminProgress(a)}</div>
    <div class="gt-overflow"><table class="gt-table gt-admin-table"><thead><tr>
      <th>#</th><th>דרישה</th><th>סוג מסמך</th><th>מצב מסמכים</th><th>הגשה בגפ״ן</th><th>מסמך</th><th>פעולות</th>
    </tr></thead><tbody>${list.map(({ n, t, v }) => {
      const law = [5, 6, 10, 12].includes(n);
      const file = n <= 6 || [10, 12].includes(n);
      const kind = law ? 'הצהרה + עו״ד' : file ? 'קובץ' : 'הצהרה מקוונת';
      const docs = administrativeDocuments(v);
      return `<tr data-admin-expand="${n}">
        <td>${n}</td>
        <td><button type="button" class="gt-text-action" data-admin-edit="${n}" aria-controls="gt-admin-${n}" aria-expanded="${n === adminSection}">${esc(t)}</button></td>
        <td>${kind}</td>
        <td data-admin-review-status>${adminDocumentStatus(v, docs)}</td>
        <td data-admin-submit-status>${statusText(v.status || ADMIN_STATUSES[0], toneForAdmin(v.status))}</td>
        <td>${docs.length ? `${esc(docs[0].name || shortUrlLabel(docs[0].url))}${docs.length > 1 ? ` +${docs.length - 1}` : ''}` : '—'}</td>
        <td><button type="button" class="gt-btn--sm" data-admin-edit="${n}" aria-controls="gt-admin-${n}" aria-expanded="${n === adminSection}">${icon('edit')}ניהול מסמכים</button></td>
      </tr>
      <tr id="gt-admin-${n}" data-admin-panel="${n}"${n === adminSection ? '' : ' hidden'}><td colspan="7">
        <div class="gt-panel">
          <div class="gt-edit-grid gt-edit-grid--3">
            <div class="gt-field"><label for="gt-admin-status-${n}">סטטוס הגשה בגפ״ן</label><select id="gt-admin-status-${n}" data-a="status">${opts(ADMIN_STATUSES, v.status || ADMIN_STATUSES[0])}</select></div>
            <div class="gt-field"><label for="gt-admin-review-${n}">בדיקת מסמכים</label>
              <select id="gt-admin-review-${n}" data-a="document_review"${docs.length ? '' : ' disabled'}>
                <option value="">ממתין לבדיקה</option>
                <option value="approved"${docs.length && v.document_review === 'approved' ? ' selected' : ''}>נבדק ואושר</option>
              </select>
            </div>
            ${law ? `<div class="gt-field"><label>קישור לתבנית</label><input data-a="template_url" type="url" value="${esc(v.template_url || '')}"></div>` : ''}
          </div>
          <div class="gt-field"><label>מסמכים</label>
            ${renderDocumentUploader({
              docs,
              area: 'administrative',
              scopeKey: `admin:${n}`,
              sectionNumber: n,
              allowLink: true
            })}
          </div>
          <div class="gt-field"><label>הערות</label><textarea data-a="notes" rows="2">${esc(v.notes || '')}</textarea></div>
          <button type="button" class="gt-btn--primary" data-save-admin="${n}">${icon('save')}שמירה</button>
        </div>
      </td></tr>`;
    }).join('')}</tbody></table></div>`;
  }

  function detailProgressLabel(progress) {
    return `פרטים ${progress.filled}/${progress.total}`;
  }

  function detailProgressTitle(progress) {
    return progress.gaps.length ? progress.gaps.map(f => `${f.label}: ${f.state}`).join(' · ') : 'כל שדות פרטי התוכנית מולאו. אין בכך אישור הגשה.';
  }

  function programList() {
  const planned = preparationRows(rows);
  const all = archive ? preparationRows(rows,true) : listTreatment ? planned : planned.filter(item=>rightsOnly ? item.group==='rights' : item.group!=='rights');
  const basketName = code => code==='stem' ? 'STEM' : BASKETS[code] || (+code===116 ? 'למידה משולבת דיגיטל' : String(code));
  const collator = new Intl.Collator('he', { numeric: true });
  const scopes = item => [...new Set([recommendedScope(item), ...currentApprovals(item.row).map(a=>String(a.code)), ...preparationCodes(item.row).map(String)].filter(Boolean))].map(code=>({code}));
  const baskets = [...new Set(all.flatMap(item => scopes(item).map(a => a.code)))].sort(collator.compare);
  const items = all.filter(item => (!listTreatment || treatmentType(item)===listTreatment) && (!listBasket || scopes(item).some(a => String(a.code) === listBasket)));
  const byTitle = (a,b) => collator.compare(a.title,b.title);
  const comparators = {number:(a,b)=>collator.compare(a.id,b.id), title:byTitle,
    basket:(a,b)=>collator.compare(scopes(a)[0]?.code || '',scopes(b)[0]?.code || ''),
    status:(a,b)=>treatmentTypes.indexOf(treatmentType(a))-treatmentTypes.indexOf(treatmentType(b))};
  items.sort((a,b)=>(comparators[listSort] || comparators.number)(a,b)||byTitle(a,b));
  const renderRow = item => {
    const row = item.row;
    const actual = row?.payload?.associations || [];
    const active = !archive && item.group !== 'rights';
    const number = item.id.startsWith('p-new-') ? '—' : item.id;
    const name = row ? `<button type="button" class="gt-text-action gt-program-name" data-select="${esc(row.id)}" data-submission-code="0">${esc(item.title)}</button>` : esc(item.title);
    const approvals = currentApprovals(row).map(a=>`${a.code} · ${a.validity || 'תוקף לא צוין'}`);
    const prep = active && row ? preparationAssociations(row).filter(a=>!listBasket || String(a.code)===listBasket) : [];
    const detailProgress = active && row ? programDetailsProgress(row.payload) : null;
    const recommendation = recommendedScope(item);
    const locked = isDecisionLocked(row);
    const canEditDecision = isAdmin() && !locked;
    const chosenCodes = active ? [...new Set([...recommendedSubmissionCodes(item), ...actual.filter(a=>decisionState(a) && +a.code!==706).map(a=>+a.code)])] : [];
    const recommendedHtml = active && row ? `<select class="gt-recommended-scope" data-recommended-scope="${esc(row.id)}" aria-label="תת סל ${esc(item.title)}" ${!canEditDecision?'disabled':''}><option value=""${!recommendation?' selected':''}>טרם נבחר</option>${recommendedScopeGroups.map(group=>`<optgroup label="${esc(group.label)}">${group.options.map(([value,label])=>`<option value="${value}"${value===recommendation?' selected':''}${value==='706'&&!hasHistoricalStem(row)?' disabled':''}>${esc(label)}</option>`).join('')}</optgroup>`).join('')}</select>` : '—';
    const decisionHtml = active && row ? chosenCodes.map(code=>{
      const association = actual.find(a=>+a.code===+code);
      const current = submissionChoice(association);
      const options = submissionChoiceOptions(rows,row,code);
      const status = current==='exception' ? `<details class="gt-exception-status"><summary>חריגה: ${esc(exceptionStatusOptions.find(([value])=>value===decisionState(association))?.[1] || 'בהכנה')}</summary><select data-exception-status="${esc(row.id)}" data-decision-code="${code}" aria-label="סטטוס בקשת חריגה ${esc(item.title)}" ${!canEditDecision?'disabled':''}>${exceptionStatusOptions.map(([value,label])=>`<option value="${value}"${value===decisionState(association)?' selected':''}>${label}</option>`).join('')}</select></details>` : '';
      return `<div class="gt-decision-control">${chosenCodes.length>1||String(code)!==recommendation?`<span>${code}</span>`:''}<select data-list-decision="${esc(row.id)}" data-decision-code="${code}" aria-label="החלטה ${esc(item.title)} · ${code}" ${!canEditDecision?'disabled':''}>${options.map(([value,label])=>`<option value="${value}"${value===current?' selected':''}>${label}</option>`).join('')}</select></div>${status}`;
    }).join('') : '';
    const reuseDecision = item.group==='rights' && row && !archive ? `<div class="gt-decision-control"><select data-registration-decision="${esc(row.id)}" aria-label="החלטה ${esc(item.title)}" ${!canEditDecision?'disabled':''}>${registrationDecisionOptions.map(([value,label])=>`<option value="${value}"${value===registrationDecision(row)?' selected':''}>${label}</option>`).join('')}</select></div>` : '';
    const noScopeDecision = active && row && !chosenCodes.length ? `<div class="gt-decision-control"><select data-unscoped-decision="${esc(row.id)}" aria-label="החלטה ${esc(item.title)}" ${!canEditDecision?'disabled':''}>${unscopedDecisionOptions.map(([value,label])=>`<option value="${value}"${value===unscopedDecision(row)?' selected':''}>${label}</option>`).join('')}</select></div>` : '';
    const lockButton = row && !archive ? `<button type="button" class="gt-decision-lock" data-decision-lock="${esc(row.id)}" aria-pressed="${locked}" aria-label="${locked?'פתיחת החלטה':'נעילת החלטה'}" title="${locked?'פתיחת החלטה':canLockDecision(row)?'נעילת החלטה':'יש לבחור החלטה לפני נעילה'}" ${!isAdmin()||(!locked&&!canLockDecision(row))?'disabled':''}><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="${locked?'M8 11V7a4 4 0 0 1 8 0v4':'M8 11V7a4 4 0 0 1 7.5-2'}"/></svg></button>` : '';
    return `<tr data-preparation-group="${esc(item.group)}" class="gt-decision-row">
      <td><bdi>${esc(number)}</bdi></td><td>${name}</td>
      <td>${approvals.map(a=>`<div>${esc(a)}</div>`).join('') || '—'}</td>
      <td>${row && !archive ? `<select class="gt-recommended-scope" data-treatment-type="${esc(row.id)}" aria-label="סוג טיפול ${esc(item.title)}" ${!canEditDecision?'disabled':''}>${treatmentOptions(item).map(value=>`<option value="${esc(value)}"${value===treatmentType(item)?' selected':''}>${esc(value)}</option>`).join('')}</select>` : esc(treatmentType(item) || '—')}</td>
      <td>${recommendedHtml}</td>
      <td><div class="gt-decision-fields">${reuseDecision || decisionHtml || noScopeDecision || '—'}</div></td>
      <td>${detailProgress ? `<div title="${esc(detailProgressTitle(detailProgress))}">${esc(detailProgressLabel(detailProgress))}</div>` : ''}${prep.map(a=>{
        const code = +a.code;
        if (!codes.includes(code)) return `<span>—</span>`;
        const result = currentAssessment(a,row.payload);
        return `<div><button type="button" class="gt-text-action gt-association-progress" data-goto-submission="${esc(row.id)}" data-submission-code="${code}">${code} · ${result.filled}/${result.total || 0}</button></div>`;
      }).join('') || (detailProgress ? '' : '—')}</td><td class="gt-lock-column"><div class="gt-row-completion">${lockButton}${row && !archive ? `<button type="button" class="gt-portal-done" data-portal-done="${esc(row.id)}" aria-pressed="${row.payload.portal_completed_2027 === true}" aria-label="${esc(item.title)} – טיפול בגפ״ן ${row.payload.portal_completed_2027 === true ? 'הושלם' : 'טרם הושלם'}" title="${row.payload.portal_completed_2027 === true ? 'ביטול סימון ביצוע' : 'סימון שהטיפול בגפ״ן הושלם'}" ${!isAdmin()?'disabled':''}>✓</button>` : '—'}</div></td></tr>`;
  };
  return `<div class="gt-toolbar gt-list-toolbar">
    <div class="gt-decision-tabs"><button type="button" data-list-view="active" aria-pressed="${!archive&&!rightsOnly}">תוכניות לבחינה (${planned.filter(item=>item.group!=='rights').length})</button><button type="button" data-list-view="rights" aria-pressed="${rightsOnly}">רישומים קיימים (${planned.filter(item=>item.group==='rights').length})</button><button type="button" data-list-view="archive" aria-pressed="${archive}">ארכיון</button></div>
    <label><span class="gt-filter-label">תת סל</span> <select data-list-basket><option value="">כל תתי הסלים</option>${baskets.map(code=>`<option value="${code}"${String(code)===listBasket?' selected':''}>${code==='stem'?'STEM':`${code} · ${esc(basketName(code))}`}</option>`).join('')}</select></label>
    <label><span class="gt-filter-label">מיון לפי</span> <select data-list-sort>${[['number','מספר תוכנית'],['title','שם התוכנית'],['basket','תת סל'],['status','סוג טיפול']].map(([key,label])=>`<option value="${key}"${key===listSort?' selected':''}>${label}</option>`).join('')}</select></label>
    <button type="button" data-chat-import>קליטת נתונים</button></div>
    <div class="gt-overflow gt-overflow--natural gt-program-list-wrap"><table class="gt-table gt-program-table gt-decision-table">
    <colgroup><col style="width:6%"><col style="width:22%"><col style="width:11%"><col style="width:11%"><col style="width:20%"><col style="width:11%"><col style="width:11%"><col style="width:8%"></colgroup><thead><tr><th>מס׳</th><th>שם התוכנית</th><th>אישורים בתוקף</th><th>סוג טיפול</th><th>תת סל</th><th>החלטה</th><th>התקדמות</th><th class="gt-lock-column" scope="col">נעילה / ביצוע</th></tr></thead>
    <tbody>${items.length ? items.map(renderRow).join('') : '<tr><td colspan="8" class="gt-empty">אין תוכניות</td></tr>'}</tbody>
    </table></div>`;
}

  function knowledgePanel(p) {
    const admin = administrative();
    const unassignedAll = admin?.payload?.unassigned_knowledge_items || [];
    const unassigned = pendingKnowledgeItems(unassignedAll);
    const programId = get()?.id || '';
    const histItems = showUnassigned ? [] : historicalAsKnowledgeItems(p.historical_answers, programId);
    const items = showUnassigned ? unassigned : [...(p.knowledge_items || []), ...histItems];
    const legacy = (p.associations || []).filter(a => (a.questions || []).length || Number(a.code) === 706 || a.status === 'היסטורי' || a.status === 'לא נכלל בהגשה');
    const archive = showUnassigned || !legacy.length ? '' : `<details class="gt-panel" data-historical-associations><summary>שיוכים ושאלונים היסטוריים (${legacy.length})</summary>${legacy.map(a => `<details><summary>${esc(a.code)} · ${esc(BASKETS[a.code] || '')} · ${esc(a.validity || '—')}</summary>${(a.questions || []).map(q => `<p><strong>${esc(q.label || q.id)}</strong></p><div style="white-space:pre-wrap">${esc([answerText(q.answer), answerText(q.answer_extra)].filter(Boolean).join('\n'))}</div>`).join('')}</details>`).join('')}</details>`;
    const programOptions = rows.filter((r) => r.kind === 'program' && !isHiddenTenderProgram(r))
      .map((r) => `<option value="${esc(r.id)}">${esc(r.title)}</option>`).join('');

    const programAnswers = buildSubmissionAnswers(get() || {});
    return `<div class="gt-toolbar">
      <button type="button" class="gt-btn--primary gt-btn--sm" data-toggle-add-knowledge title="הוספת פריט ידע ידני">${icon('edit')}הוספת מידע</button>
      <button type="button" class="gt-btn--sm" data-import-catalog>ייבוא מקטלוג</button>
      <button type="button" class="gt-btn--sm" data-import-knowledge-xlsx title="ייבוא מקובץ Excel">${icon('upload')}ייבוא Excel</button>
      <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-knowledge-xlsx-file hidden>
      ${unassigned.length
        ? `<button type="button" class="gt-btn--sm" data-toggle-unassigned aria-current="${showUnassigned}">ממתינים לשיוך (${unassigned.length})</button>`
        : ''}
      <strong>${items.length} פריטים</strong>
    </div>
    ${importPreview ? `<div class="gt-panel">
      <div class="gt-panel__title">תצוגה מקדימה לייבוא</div>
      <p>גיליון: ${esc(importPreview.sheet)} · שורות: ${importPreview.total_rows} · לקליטה: ${importPreview.to_ingest}
        · משויכים: ${importPreview.assigned_count} · ממתינים: ${importPreview.pending_count}
        · כפילויות שנמנעו: ${importPreview.duplicates_skipped}</p>
      <div class="gt-toolbar" style="margin-top:8px">
        <button type="button" class="gt-btn--primary" data-confirm-knowledge-import>קליטת המידע</button>
        <button type="button" data-cancel-knowledge-import>ביטול</button>
      </div>
    </div>` : ''}
    ${archive}
    ${!items.length
      ? `<div class="gt-empty">${showUnassigned ? 'אין פריטים ממתינים לשיוך.' : 'טרם נוסף מידע.'}</div>`
      : `<div class="gt-overflow gt-overflow--sticky"><table class="gt-table gt-table--compact"><thead><tr>
          <th>כותרת / שאלה</th><th>נושא</th><th>סוג</th><th>תקציר</th><th>מקור</th><th>שאלות</th><th></th>
        </tr></thead><tbody>${items.map((item) => {
          const open = knowledgeOpen === item.id;
          const hist = Boolean(item._historical || item.type === 'היסטורי' || item.info_kind === 'היסטורי');
          const related = (item.related_questions || []).map((id) => relatedQuestionLabel(id, programAnswers)).filter(Boolean);
          const src = String(item.source || '');
          const srcShort = src.includes('|') ? src.split('|').pop().trim() : (src.length > 36 ? `${src.slice(0, 36)}…` : src);
          return `<tr>
            <td>${esc(item.original_question || item.title || '—')}</td>
            <td>${esc(item.topic || '—')}</td>
            <td>${esc(item.info_kind || item.type || '—')}</td>
            <td title="${esc(String(item.content || ''))}">${esc(String(item.content || '').slice(0, 72))}${String(item.content || '').length > 72 ? '…' : ''}</td>
            <td title="${esc(src)}">${esc(srcShort || '—')}</td>
            <td>${esc(related.length ? related.join(', ') : '—')}</td>
            <td><button type="button" class="gt-btn--sm" data-k-open="${esc(item.id)}">${open ? 'סגירה' : 'פתיחה'}</button></td>
          </tr>${open ? `<tr><td colspan="7"><div class="gt-panel">
            ${item.original_question ? `<p><strong>שאלה במקור:</strong> ${esc(item.original_question)}</p>` : ''}
            <pre style="white-space:pre-wrap;margin:0;font:inherit">${esc(item.content)}</pre>
            <p class="gt-header__sub">${esc(item.source || '')}</p>
            ${hist ? '' : `<div class="gt-field"><label>שיוך לשאלות 112 (מספרים)</label>
              <input data-k-related="${esc(item.id)}" value="${esc(related.join(','))}" placeholder="לדוגמה: 1,12,27">
            </div>
            <div class="gt-toolbar">
              <button type="button" class="gt-btn--sm" data-save-k-related="${esc(item.id)}">שמירת שיוך שאלות</button>
              ${showUnassigned ? `<label>שיוך לתוכנית
                <select data-assign-program="${esc(item.id)}"><option value="">בחרו</option>${programOptions}</select>
              </label>
              <button type="button" class="gt-btn--primary gt-btn--sm" data-assign-knowledge="${esc(item.id)}">שיוך</button>` : ''}
            </div>`}
          </div></td></tr>` : ''}`;
        }).join('')}</tbody></table></div>`}
    <div class="gt-panel" data-add-knowledge-form hidden>
      <div class="gt-panel__title">הוספת פריט ידע</div>
      <div class="gt-edit-grid gt-edit-grid--3">
        <div class="gt-field"><label>כותרת</label><input data-k-title></div>
        <div class="gt-field"><label>סוג</label><select data-k-type>${opts(KNOWLEDGE_TYPES, 'עובדה')}</select></div>
        <div class="gt-field"><label>נושא</label><input data-k-topic></div>
        <div class="gt-field"><label>שאלה מקורית</label><input data-k-original-q></div>
        <div class="gt-field"><label>מקור</label><input data-k-source></div>
        <div class="gt-field"><label>קישור</label><input data-k-url type="url"></div>
        <div class="gt-field"><label>תאריך מקור</label><input data-k-date type="date"></div>
      </div>
      <div class="gt-edit-grid gt-edit-grid--2">
        <div class="gt-field"><label>תוכן</label><textarea data-k-content rows="4"></textarea></div>
        <div class="gt-field"><label>הערות</label><textarea data-k-notes rows="2"></textarea></div>
      </div>
      <button type="button" class="gt-btn--primary" data-add-knowledge>${icon('save')}שמירת פריט</button>
    </div>
    ${field('knowledge_notes', 'הערות ידע כלליות', p.knowledge_notes || '')}`;
  }

  function historicalPanel(p) {
    const items = p.historical_answers || [];
    const knowledgeHist = (p.knowledge_items || []).some((i) =>
      i?.type === 'היסטורי' || i?.info_kind === 'היסטורי' || i?.type === 'תשובה היסטורית' || i?.content_role === 'historical'
    );
    const hasPriorKnowledge = knowledgeHist || Boolean((p.knowledge_items || []).length && !items.length);
    return `<div class="gt-toolbar">
      <strong>תשובות היסטוריות</strong>
      <button type="button" class="gt-btn--primary gt-btn--sm" data-import-historical>${icon('upload')}ייבוא מידע</button>
      <input type="file" accept="application/json,.json" data-historical-file hidden>
    </div>
    ${!items.length
      ? (hasPriorKnowledge
        ? `<div class="gt-panel">
            <p>המידע ממכרזים קודמים זמין במאגר הידע</p>
            <button type="button" class="gt-btn--primary gt-btn--sm" data-program-sub="knowledge">מעבר למאגר הידע</button>
          </div>`
        : '<div class="gt-empty">טרם יובאו תשובות היסטוריות.</div>')
      : `<div class="gt-overflow"><table class="gt-table"><thead><tr>
          <th>שנה</th><th>שאלה</th><th>מקור</th><th>תשובה קודמת</th>
        </tr></thead><tbody>${items.map((h) => `<tr>
          <td>${esc(h.tender_year || '—')}</td>
          <td>${esc(h.original_question || relatedQuestionLabel(h.question_id) || '—')}</td>
          <td>${esc(h.source || '—')}</td>
          <td><details class="gt-details"><summary>הצגה</summary><div class="gt-details__body">${esc(h.answer)}</div></details>
</td>
        </tr>`).join('')}</tbody></table></div>`}
    ${field('historical_notes', 'הערות תשובות קודמות', p.historical_notes || '')}`;
  }

  function gapSummary({ gaps, reviews }) {
    return [gaps.length ? `${gaps.length} להשלמה` : '', reviews.length ? `${reviews.length} לבדיקה` : '']
      .filter(Boolean).join(' · ') || 'אין נושאים לטיפול';
  }

  function gapList(row, { gaps, reviews }, code) {
    const group = (items, label, tone) => items.length ? `<section class="gt-gap-group" aria-label="${label}">
      <h3>${label}</h3>
      ${items.map((item) => `<button type="button" class="gt-gap-row" data-gap-area="${esc(item.id)}" data-gap-field="${esc(item.field || '')}" data-program-id="${esc(row.id)}"${code == null ? '' : ` data-submission-code="${code}"`}>
        <span>${esc(item.label)}</span>${statusText(item.state, tone)}<span aria-hidden="true">${icon('chevL')}</span>
      </button>`).join('')}
    </section>` : '';
    return group(gaps, 'להשלמה', 'warn') + group(reviews, 'בדיקה מקצועית', 'info')
      || '<p class="gt-gap-empty">אין נושאים לטיפול.</p>';
  }

  function stemInitialization(row) {
    const template = rows.find(({ id }) => id === 'p-new-google-ai');
    return initializeStemPayload(row, saves.baseline(row?.id), template?.payload);
  }

  function educationStage(p) {
    const stages = (p.syllabus_sessions || []).map(s => s.age_stage).filter(s => s && s !== 'כללי');
    return p.age_stage || [...new Set(stages)].join(' / ') || p.grades || p.details?.grades || '';
  }

  function preparationReadiness(row) {
    const associations = preparationAssociations(row).filter(a=>codes.includes(+a.code));
    return workspaceReadiness({...row,payload:{...row.payload,associations}},rows);
  }

  function programDetail() {
    const row = get();
    if (!row || row.kind !== 'program') return programList();
    const p = row.payload || {};
    const sections = [['details','פרטי התוכנית'],['baskets','תתי סלים'],['frames','מסגרות'],['stem','STEM']];
    const preparing = isPreparationProgram(row);
    const selected = preparing ? preparationCodes(row).filter(c=>codes.includes(c)) : [];
    if (ministryCode === 'stem' ? !selected.some(c=>c===105||c===114) : ministryCode && !selected.includes(+ministryCode)) ministryCode = null;
    const readiness = preparationReadiness(row);
    const detailProgress = preparing ? programDetailsProgress(p) : null;
    const stage = educationStage(p) || 'שלב חינוך חסר';
    const area = ['knowledge', 'historical'].includes(programSub) ? 'documents' : programSub;
    const associations = p.associations || [];
    let content;
    if (area === 'ministry') {
      const group = codes.filter(c => mainSection === 'frames' ? c >= 700 : c < 700);
      const count = decisionCounts(rows).regular;
      const picker = mainSection === 'stem' || !preparing ? '' : `<div class="gt-toolbar gt-picker">
        ${group.map(code => {
          const a = associations.find(a => +a.code === code);
          const active = explicitlySelected(a);
          const locked = !isAdmin() || isDecisionLocked(row) || decisionState(a).startsWith('exception_') || (!active && Boolean(decisionError(rows,row,code,code>=700?'frame':'regular')));
          return `<button type="button" data-add-current-basket="${code}" ${locked ? 'disabled title="יש לבטל את המסגרת שנבחרה לפני החלפה"' : ''} aria-pressed="${active}">
            ${active ? 'נבחר להגשה' : 'בחירה להגשה'} ${code} · ${esc(BASKETS[code])} ${a?.status === 'בתוקף' ? '(בתוקף)' : ''}</button>`;
        }).join('')}
        <strong>${mainSection === 'frames' ? 'מכסת מסגרות בבירור' : `הצעות להכנה ${count}/${PLANNING_REGULAR_LIMIT} · מכסה רשמית ${OFFICIAL_REGULAR_LIMIT}${count > OFFICIAL_REGULAR_LIMIT ? ' · נדרשת בחירה סופית לפני הגשה' : ''}`}</strong></div>
        <div class="gt-toolbar">${group.filter(c => selected.includes(c)).map(c => `<button type="button" data-ministry="code-${c}" aria-pressed="${ministryCode === c}">טיוטת שאלון ${c}</button>`).join('')}</div>`;
      content = !preparing ? '<p class="gt-empty">רשומה לשימור בלבד. מסמכים היסטוריים זמינים בתיק.</p>' : picker + (ministryCode ? `<div class="gt-toolbar">
        ${[['syllabus','סילבוס'],['people','מפתחים ומפעילים'],['experience','ניסיון והמלצות'],['documents','מסמכים']].map(([key,label]) =>
          `<button type="button" data-program-sub="${key}">${label}</button>`).join('')}
        </div>${renderMinistry(row, rows, ministryCode, esc, preparing)}` : '');
    } else if (area === 'documents') {
      content = `<div class="gt-library" data-library></div><nav class="gt-subnav" aria-label="מסמכים ומאגר ידע">${[['documents', 'מסמכים'], ['knowledge', 'מאגר ידע'], ['historical', 'תשובות היסטוריות']].map(([key, label]) =>
        `<button type="button" data-program-sub="${key}" aria-current="${programSub === key}">${label}</button>`).join('')}</nav>
        ${programPanel(row)}`;
    } else {
      content = programPanel(row);
    }
    return `<div class="gt-dossier-head">
      <div class="gt-dossier-head__main">
        <button type="button" class="gt-btn--ghost" data-list-back>${icon('chevR')}חזרה לרשימה</button>
        <div class="gt-dossier-title"><strong>${esc(programWorkTitle(row))}</strong>${p.number != null && p.number !== '' ? `<span class="gt-dossier-number">מס׳ ${esc(p.number)}</span>` : ''}</div>
        <span class="gt-status" data-gt-status role="status" aria-live="polite"></span>
      </div>
      <div class="gt-dossier-head__actions">

        <span>${esc(stage)} · ${selected.length ? selected.join(' · ') : 'ללא שאלונים להכנה'}</span>
        ${detailProgress ? `<span data-detail-progress title="${esc(detailProgressTitle(detailProgress))}">${esc(detailProgressLabel(detailProgress))}</span>` : ''}
        <span data-readiness>${selected.length ? `מוכנות ${readiness.readinessPct || 0}% · ${readiness.gaps.length} חוסרים · ${readiness.reviews.length} לבדיקת כשירות` : 'טרם נבחר שאלון'}</span>
        ${selected.length ? `<button type="button" data-program-gaps="${esc(row.id)}">${esc(gapSummary(readiness))}</button>` : ''}
        <span>${esc(preparing ? ((associations.filter(explicitlySelected).length) ? 'נבחרו שיוכים להגשה' : 'הכנה בלבד · טרם הוחלט') : (p.submission_status || 'לא נדרשת הגשה'))}</span>
        <button type="button" data-ministry="program" ${selected.length ? '' : 'disabled title="אין שאלונים להכנה"'}>הורדת תיק טיוטה</button>
        <button type="button" data-chat-import>קליטה מ־ChatGPT</button>
        <button type="button" data-change-history>היסטוריית שינויים</button>
        <button type="button"${tab === 'submission' ? ' class="gt-btn--primary"' : ''} data-export-dialog>הפקת מסמכים</button>
        ${tab === 'submission' ? '' : `<button type="button" class="gt-btn--primary" data-save-program>${icon('save')}שמירה</button>`}
      </div>
    </div>
    <div class="gt-dossier-layout">
      <nav class="gt-dossier-nav" aria-label="אזורי תיק התוכנית">${sections.map(([id, title]) => {
        return `<button type="button" data-dossier-toggle="${id}" aria-current="${id === mainSection}" aria-controls="gt-dossier-content">${title}</button>`;
      }).join('')}</nav>
      <section id="gt-dossier-content" class="gt-dossier-content" data-dossier-section="${esc(area)}" tabindex="-1">${content}</section>
    </div>`;
  }

  function researchPanel(p) {
    const doc = p.research_document;
    const evaluation = researchDocument(p.evaluation_research_document, p.number);
    let link = '';
    try {
      const url = new URL(doc.url);
      if (url.origin === new URL(SHAREPOINT_BASE).origin && !url.username && !url.password) {
        const view = esc(url.href);
        url.searchParams.set('download', '1');
        link = `<span>${esc(doc.name)}</span><a href="${view}" target="_blank" rel="noopener">צפייה</a>
          <a href="${esc(url.href)}" download>הורדה</a>`;
        url.searchParams.delete('download');
        url.searchParams.set('action','edit');
        link += `<a href="${esc(url.href)}" target="_blank" rel="noopener">עריכה ב־SharePoint</a>`;
      }
    } catch { /* No valid link */ }
    return `<div class="gt-toolbar gt-research-file">${link || 'חסר מסמך'}
      <label>${link ? 'החלפה' : 'העלאה'} <input type="file" accept="application/pdf" data-doc-file="program:${esc(get().id)}:research_document"></label>
      ${evaluation ? `<a data-evaluation-research-document href="${esc(evaluation.url)}" target="_blank" rel="noopener">צפייה במחקר הערכה</a>` : ''}</div>`;
  }

  function innovationTracksPanel(p, expanded = false) {
    const tracks = Array.isArray(p.innovation_tracks) ? p.innovation_tracks : [];
    return `<section class="gt-edit-group gt-innovation-tracks" data-innovation-tracks>
      <div class="gt-edit-heading"><h3>מסלולי INNOVATION LAB</h3></div>
      <div class="gt-overflow gt-overflow--natural"><table class="gt-table"><thead><tr><th>מסלול</th><th>שכבות גיל</th><th>תחום</th><th>מפגשים</th><th>משך מפגש</th></tr></thead>
      <tbody>${tracks.map(track=>`<tr><td><strong><bdi>${esc(track.name)}</bdi></strong></td><td>${esc(track.grades)}</td><td>${esc(track.subtitle)}</td><td>${esc(track.sessions.length)}</td><td>${esc(track.duration_minutes ?? p.duration_minutes)} דקות${track.final_meeting_minutes ? ` · סיום ${esc(track.final_meeting_minutes)} דקות` : ''}</td></tr>`).join('')}</tbody></table></div>
      ${tracks.map(track=>`<details class="gt-details"${expanded?' open':''}><summary><bdi>${esc(track.name)}</bdi> · ${esc(track.grades)}</summary>
        <div class="gt-details__body"><p>${esc(track.summary)}</p><table class="gt-table"><thead><tr><th>מפגש</th><th>דקות</th><th>נושא</th><th>תוכן</th></tr></thead><tbody>${track.sessions.map((session,i)=>`<tr><td>${i+1}</td><td>${esc(session.duration_minutes ?? (i === track.sessions.length - 1 ? track.final_meeting_minutes : null) ?? track.duration_minutes ?? p.duration_minutes)}</td><td><bdi>${esc(session.topic)}</bdi></td><td>${esc(session.content)}</td></tr>`).join('')}</tbody></table></div>
      </details>`).join('')}
    </section>`;
  }

  function programPanel(row) {
    const p = row.payload || {};
    let body = '';
    if (programSub === 'details') {
      const fillPanel = knowledgeFillProposals?.length
        ? `<div class="gt-panel gt-panel--fill" data-knowledge-fill-panel>
            <div class="gt-panel__title">הצעות ממאגר הידע</div>
            <p class="gt-header__sub">אפשר לבחור הצעות לשדות שטרם מולאו.</p>
            <div class="gt-overflow"><table class="gt-table"><thead><tr>
              <th></th><th>שדה</th><th>הצעה</th><th>מקור</th>
            </tr></thead><tbody>
              ${knowledgeFillProposals.map((pr, i) => `<tr>
                <td><input type="checkbox" data-fill-pick="${esc(pr.field)}" checked></td>
                <td>${esc(pr.label)}</td>
                <td>${esc(Array.isArray(pr.value) ? pr.value.join(', ') : String(pr.value).slice(0, 180))}</td>
                <td>${esc(pr.source || '—')}</td>
              </tr>`).join('')}
            </tbody></table></div>
            <div class="gt-toolbar">
              <button type="button" class="gt-btn--sm gt-btn--primary" data-fill-apply-selected>אישור מסומנים</button>
              <button type="button" class="gt-btn--sm gt-btn--primary" data-fill-apply-all>אישור מרוכז</button>
              <button type="button" class="gt-btn--sm" data-fill-cancel>ביטול</button>
            </div>
          </div>`
        : '';
      const fields = new Map(PROGRAM_DETAIL_FIELDS.map(([key, ...meta]) =>
        [key, field(key, meta[0], p.details?.[key] ?? (key === 'name' ? row.title : ''), ...meta.slice(1))]));
      const grid = (keys, columns = 3) => `<div class="gt-edit-grid gt-edit-grid--${columns}">${keys.map((key) => fields.get(key)).join('')}</div>`;
      body = `<div class="gt-program-editor">
        <section class="gt-edit-group">
          <div class="gt-edit-heading"><h3>פרטים כלליים</h3>
            <button type="button" class="gt-btn--sm" data-knowledge-fill>${icon('check')}השלמת פרטים ממאגר הידע</button>
          </div>
          ${fillPanel}
          ${isPreparationProgram(row) ? `<p data-detail-gaps class="gt-header__sub" ${programDetailsProgress(p).gaps.length ? '' : 'hidden'}>${esc(detailProgressTitle(programDetailsProgress(p)))}</p>` : ''}
          <div class="gt-edit-grid gt-edit-grid--3">
            ${field('number','מספר תוכנית גפ״ן',p.number ?? '')}
            ${['name','domain','topic','secondary','audience'].map(k => fields.get(k)).join('')}
            ${field('age_stage','שלב חינוך',educationStage(p),0,['יסודי','חטיבת ביניים','חטיבה עליונה','חטיבה וחטיבה עליונה',...(row.id==='p-new-innovation-lab'?['יסודי וחטיבת ביניים']:[])])}
            ${fields.get('type')}
          </div>
        </section>
        ${row.id==='p-new-innovation-lab' ? innovationTracksPanel(p) : ''}
        <section class="gt-edit-group"><h3>תוכן פדגוגי</h3>
          ${grid(['summary', 'goal'], 2)}
          ${grid(['ministry', 'research'], 2)}
        </section>
        <section class="gt-edit-group"><h3>התאמה למערכת החינוך</h3>
          ${grid(['sector', 'supervision', 'education', 'emergency', 'mode'])}
        </section>
        <section class="gt-edit-group gt-skills-group"><h3>מיומנויות</h3>
          ${fields.get('skills')}
        </section>
        <section class="gt-edit-group" data-research-document><h3>מסמך מחקר אקדמי</h3>
          ${researchPanel(p)}
          <div class="gt-toolbar gt-research-actions"><button type="button" data-program-sub="documents">מרכז מסמכים</button>
          <button type="button" data-program-sub="knowledge">מאגר ידע ושיוכים היסטוריים</button></div>
        </section>
        <section class="gt-edit-group"><h3>איש קשר לתוכנית</h3><div class="gt-edit-grid gt-edit-grid--3">
          ${field('contact_name','שם',p.contact_name)}${field('contact_phone','טלפון',p.contact_phone)}${field('contact_email','דוא״ל',p.contact_email)}
        </div></section>
        <section class="gt-edit-group"><h3>היקף הפעילות ומחירון</h3>
          ${p.final_meeting_minutes ? `<p class="gt-header__sub">מפגש הסיום: ${esc(p.final_meeting_minutes)} דקות</p>` : ''}
          <div class="gt-edit-grid gt-edit-grid--activity" data-final-meeting-minutes="${esc(p.final_meeting_minutes ?? '')}">
          ${field('meeting_count','מפגשים',p.meeting_count)}${field('duration_minutes',p.final_meeting_minutes ? 'דקות למפגש רגיל' : 'דקות למפגש',p.duration_minutes)}
          <div class="gt-field"><label>שעות שעון (60 דקות)</label><input type="text" data-calculated-hours="clock" readonly value="${esc(formatActivityHours(activityHours(p.meeting_count,p.duration_minutes,p.final_meeting_minutes)?.clock))}"></div>
          <div class="gt-field"><label>שעות לימוד (45 דק׳)</label><input type="text" data-calculated-hours="academic" readonly value="${esc(formatAcademicHours(activityHours(p.meeting_count,p.duration_minutes,p.final_meeting_minutes)?.academic))}"></div>
          ${field('price_list','מחירון',p.price_list)}
        </div>
        </section></div>`;
    } else if (programSub === 'knowledge') {
      body = knowledgePanel(p);
    } else if (programSub === 'historical') {
      body = historicalPanel(p);
    } else if (programSub === 'experience') {
      const recUrl = p.recommendations_folder_url || recommendationsFolderUrl(row.id, row.title);
      const hasRecFolder = Boolean(RECOMMENDATION_FOLDER_BY_PROGRAM[row.id] || p.recommendations_folder_url);
      const expRows = normalizeExperienceRecords(p.experience_records);
      const recRows = normalizeRecommendationRecords(p.recommendation_records);
      body = `<div class="gt-panel"><div class="gt-toolbar"><strong>ניסיון בהפעלת התוכנית (${expRows.length})</strong><button type="button" class="gt-btn--sm gt-btn--primary" data-exp-add>הוספת רשומה</button></div>
        <div class="gt-overflow" data-exp-table><table class="gt-table"><thead><tr>
          <th>ארגון</th><th>תקופה</th><th>קהל</th><th>פעילות</th><th>איש קשר</th><th>אסמכתא</th><th>הערות</th><th></th>
        </tr></thead><tbody>${expRows.map((r) => `<tr>
          <td><input data-exp-id="${esc(r.id)}" data-exp-field="organization" value="${esc(r.organization)}"></td>
          <td><input data-exp-id="${esc(r.id)}" data-exp-field="period" value="${esc(r.period)}"></td>
          <td><input data-exp-id="${esc(r.id)}" data-exp-field="audience" value="${esc(r.audience)}"></td>
          <td><input data-exp-id="${esc(r.id)}" data-exp-field="activity" value="${esc(r.activity)}"></td>
          <td><input data-exp-id="${esc(r.id)}" data-exp-field="contact" value="${esc(r.contact)}"></td>
          <td><input data-exp-id="${esc(r.id)}" data-exp-field="evidence_url" value="${esc(r.evidence_url)}" placeholder="קישור"></td>
          <td><input data-exp-id="${esc(r.id)}" data-exp-field="notes" value="${esc(r.notes)}"></td>
          <td><button type="button" class="gt-btn--sm" data-exp-remove="${esc(r.id)}">הסרה</button></td>
        </tr>`).join('') || '<tr><td colspan="8"><div class="gt-empty">טרם נוספו רשומות ניסיון.</div></td></tr>'}
        </tbody></table></div>
        <div class="gt-field"><label>מסמכי ניסיון</label>${renderDocumentUploader({
          docs: p.experience_documents, area: 'experience', scopeKey: `program:${row.id}:experience_documents`
        })}</div>
        <details class="gt-details"><summary>הערות נוספות</summary>
          <div class="gt-details__body">${field('experience', 'הערות ניסיון', p.experience || '')}</div>
        </details>
      </div>
      <div class="gt-panel"><div class="gt-toolbar"><strong>המלצות (${recRows.length})</strong>
          <button type="button" class="gt-btn--sm gt-btn--primary" data-rec-add>הוספת המלצה</button>
          ${hasRecFolder
            ? `<a class="gt-btn--sm" style="display:inline-flex" target="_blank" rel="noopener noreferrer" href="${esc(recUrl)}">${icon('folder')}תיקיית המלצות</a>`
            : ''}
        </div>
        <div class="gt-overflow" data-rec-table><table class="gt-table"><thead><tr>
          <th>מוסד</th><th>סמל מוסד</th><th>ממליץ</th><th>תפקיד</th><th>יצירת קשר</th><th>תאריך</th><th>מסמך</th><th>סטטוס</th><th>הערות</th><th></th>
        </tr></thead><tbody>${recRows.map((r) => `<tr>
          <td><input data-rec-id="${esc(r.id)}" data-rec-field="organization" value="${esc(r.organization)}"></td>
          <td><input data-rec-id="${esc(r.id)}" data-rec-field="institution_code" inputmode="numeric" value="${esc(r.institution_code)}"></td>
          <td><input data-rec-id="${esc(r.id)}" data-rec-field="recommender" value="${esc(r.recommender)}"></td>
          <td><input data-rec-id="${esc(r.id)}" data-rec-field="role" value="${esc(r.role)}"></td>
          <td><input data-rec-id="${esc(r.id)}" data-rec-field="contact" value="${esc(r.contact)}"></td>
          <td><input data-rec-id="${esc(r.id)}" data-rec-field="date" type="date" value="${esc(r.date)}"></td>
          <td><input data-rec-id="${esc(r.id)}" data-rec-field="document_url" value="${esc(r.document_url)}" placeholder="קישור"></td>
          <td><select data-rec-id="${esc(r.id)}" data-rec-field="status">${opts(RECOMMENDATION_STATUSES, r.status)}</select></td>
          <td><input data-rec-id="${esc(r.id)}" data-rec-field="notes" value="${esc(r.notes)}"></td>
          <td><button type="button" class="gt-btn--sm" data-rec-remove="${esc(r.id)}">הסרה</button></td>
        </tr>`).join('') || '<tr><td colspan="10"><div class="gt-empty">טרם נוספו המלצות.</div></td></tr>'}
        </tbody></table></div>
        <div class="gt-field"><label>מסמכי המלצות</label>${renderDocumentUploader({
          docs: p.recommendations_documents, area: 'recommendations', scopeKey: `program:${row.id}:recommendations_documents`
        })}</div>
        <details class="gt-details"><summary>הערות נוספות</summary>
          <div class="gt-details__body">${field('recommendations', 'הערות המלצות', p.recommendations || '')}</div>
        </details>
      </div>`;
    } else if (programSub === 'people') {
      const people = rows.filter((r) => r.kind === 'operator');
      const dev = new Set(p.developer_ids || []);
      const ops = new Set(p.operator_ids || []);
      const assigned = people.filter((r) => dev.has(r.id) || ops.has(r.id));
      const available = people.filter((r) => !dev.has(r.id) && !ops.has(r.id));
      body = `${available.length ? `<div class="gt-panel"><div class="gt-panel__title">הוספה ממאגר</div>
        <div class="gt-overflow"><table class="gt-table"><thead><tr><th>שם</th><th>תפקיד</th><th></th></tr></thead><tbody>
          ${available.map((r) => `<tr>
            <td>${esc(r.title)}</td>
            <td>${esc(r.payload?.roles || '—')}</td>
            <td><button type="button" class="gt-btn--sm gt-btn--primary" data-people-add="${esc(r.id)}">הוספה</button></td>
          </tr>`).join('')}
        </tbody></table></div></div>` : ''}
      ${[159,160].map(code => {
        const headers = OFFICIAL_HEADERS[code];
        const data = rowsForForm(code,row,people);
        const keys = ['name','domain','detail','contact_name','phone','relation','cv'];
        const fields = code===159 ? ['A2','B2','C2','D3','E3','F3','G2'] : ['A2','B2','C2','D2','E2','F2','G2'];
        return `<section class="gt-panel"><div class="gt-toolbar"><button type="button" data-direct-form="${code}">ייצוא Excel</button></div><div class="gt-overflow"><table class="gt-table"><thead>
          <tr><th colspan="7">${esc(headers.A1)}</th></tr>
          ${code===159 ? `<tr><th rowspan="2">${esc(headers.A2)}</th><th rowspan="2">${esc(headers.B2)}</th><th rowspan="2">${esc(headers.C2)}</th><th colspan="3">${esc(headers.D2)}</th><th rowspan="2">${esc(headers.G2)}</th></tr><tr>${['D3','E3','F3'].map(k=>`<th>${esc(headers[k])}</th>`).join('')}</tr>` : `<tr>${fields.map(k=>`<th>${esc(headers[k])}</th>`).join('')}</tr>`}
          </thead><tbody>${data.map((item) => `<tr>${keys.map((key, index) => {
            if (!item.personId) return `<td>${esc(item[key] || '')}</td>`;
            if (key === 'name') return `<td><button type="button" class="gt-text-action" data-person-dossier="${esc(item.personId)}">${esc(item.name)}</button></td>`;
            const person = people.find((entry) => entry.id === item.personId);
            const attr = `aria-label="${esc(headers[fields[index]])}" data-person-form="${code}" data-person-id="${esc(item.personId)}" data-person-index="${item.experienceIndex}" data-person-field="${key}" data-original="${esc(item[key] || '')}"`;
            const choices = key === 'relation' ? RECOMMENDER_RELATIONS : key === 'cv' ? ['כן', 'לא'] : null;
            if (key === 'cv' && hasPersonCvDocument(person?.payload)) return '<td>כן</td>';
            const value = item[key] || '';
            const control = choices ? `<select ${attr}><option value=""></option>${[...new Set([...choices, ...(value ? [value] : [])])].map((option) => `<option${option === value ? ' selected' : ''}>${esc(option)}</option>`).join('')}</select>`
              : key === 'detail' ? `<textarea rows="3" ${attr}>${esc(value)}</textarea>`
                : `<input ${attr} value="${esc(value)}">`;
            return `<td>${control}</td>`;
          }).join('')}</tr>`).join('') || '<tr><td colspan="7">טרם שויכו אנשי צוות.</td></tr>'}</tbody></table></div></section>`;
      }).join('')}
      ${assigned.length ? `<details class="gt-details"><summary>עריכת שיוכים</summary>
        <div class="gt-overflow"><table class="gt-table"><thead><tr><th>שם</th><th>מפתח</th><th>מפעיל</th></tr></thead><tbody>
        ${assigned.map((person) => `<tr><td>${esc(person.title)}</td>
          <td><input type="checkbox" aria-label="שיוך לפיתוח · ${esc(person.title)}" data-dev-id value="${esc(person.id)}"${dev.has(person.id) ? ' checked' : ''}></td>
          <td><input type="checkbox" aria-label="שיוך להפעלה · ${esc(person.title)}" data-op-id value="${esc(person.id)}"${ops.has(person.id) ? ' checked' : ''}></td></tr>`).join('')}
        </tbody></table></div></details>` : ''}`;
    } else if (programSub === 'syllabus' && row.id==='p-new-innovation-lab') {
      body = `${innovationTracksPanel(p,true)}
        <div class="gt-panel"><div class="gt-panel__title">טופסי סילבוס לפי שלב גיל</div>
          ${renderDocumentUploader({
            docs: p.syllabus_documents, area: 'syllabus', scopeKey: `program:${row.id}:syllabus_documents`
          })}
        </div>`;
    } else if (programSub === 'syllabus') {
      const sessions = normalizeSyllabusSessions(p.syllabus_sessions);
      const inferred = inferAgeStageFromGrades(p.grades || p.details?.grades || '') || '';
      const grades = p.grades || p.details?.grades || '';
      const meetingCount = countSyllabusMeetings(sessions);
      const uniformDur = uniformSessionDuration(sessions);
      const editing = syllabusEditMode;
      const audienceOf = (session) => syllabusAudience(session, grades) || '—';
      const catalogOf = (s) => catalogRefForExport(s) || 'לא צוין';
      body = `<div class="gt-syl-head">
        <div class="gt-syl-head__meta">
          <span>שכבות גיל: ${esc(grades || '—')}</span>
          <span>מפגשים: ${meetingCount}</span>
          ${uniformDur ? `<span>משך מפגש: ${uniformDur} דק׳</span>` : ''}
        </div>
        <div class="gt-toolbar gt-toolbar--actions">
          <button type="button" class="gt-btn--sm${editing ? ' gt-btn--primary' : ''}" data-syl-toggle-edit>${icon('edit')}${editing ? 'סיום עריכה' : 'עריכה'}</button>
          <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-template-file="174" hidden>
          <button type="button" class="gt-btn--sm" data-direct-form="174">ייצוא Excel</button>
          <button type="button" class="gt-btn--sm" data-syl-source-toggle>${icon('folder')}מסמך מקור</button>
          ${editing ? '<button type="button" class="gt-btn--sm gt-btn--primary" data-syl-add>הוספת מפגש</button>' : ''}
        </div>
      </div>
      ${syllabusSourceOpen ? `<div class="gt-panel"><div class="gt-panel__title">מסמך מקור</div>
        ${renderDocumentUploader({
          docs: p.syllabus_documents, area: 'syllabus', scopeKey: `program:${row.id}:syllabus_documents`
        })}
      </div>` : ''}
      <div class="gt-overflow gt-overflow--natural" data-syl-table><table class="gt-table gt-table--syllabus"><colgroup>
        <col style="width:6%"><col style="width:12%"><col style="width:16%"><col style="width:32%"><col style="width:12%"><col style="width:12%"><col style="width:10%">${editing ? '<col style="width:90px">' : ''}
      </colgroup><thead><tr>
        <th colspan="${editing ? 8 : 7}">${esc(OFFICIAL_HEADERS[174].A1)}</th></tr><tr>
        ${['A2','B2','C2','D2','E2','F2','G2'].map(k=>`<th>${esc(OFFICIAL_HEADERS[174][k])}</th>`).join('')}
        ${editing ? '<th></th>' : ''}
      </tr></thead><tbody>${sessions.map((s, i) => {
        const hidden = `
          <input type="hidden" data-syl-id="${esc(s.id)}" data-syl-field="meeting_number" value="${esc(s.meeting_number)}">
          <input type="hidden" data-syl-id="${esc(s.id)}" data-syl-field="meeting_from" value="${esc(s.meeting_from)}">
          <input type="hidden" data-syl-id="${esc(s.id)}" data-syl-field="meeting_to" value="${esc(s.meeting_to)}">
          <input type="hidden" data-syl-id="${esc(s.id)}" data-syl-field="age_stage" value="${esc(s.age_stage || inferred || 'כללי')}">
          <input type="hidden" data-syl-id="${esc(s.id)}" data-syl-field="source_group_id" value="${esc(s.source_group_id)}">
          <input type="hidden" data-syl-id="${esc(s.id)}" data-syl-field="source" value="${esc(s.source)}">
          <input type="hidden" data-syl-id="${esc(s.id)}" data-syl-field="source_page" value="${esc(s.source_page || 0)}">
          <input type="hidden" data-syl-id="${esc(s.id)}" data-syl-field="duration_minutes" value="${esc(s.duration_minutes || 90)}">
          <input type="hidden" data-syl-id="${esc(s.id)}" data-syl-field="optional" value="${s.optional ? '1' : ''}">`;
        if (!editing) {
          return `<tr>
            <td>${esc(s.meeting_label)}${s.optional ? ` ${statusText('אופציונלי', 'muted')}` : ''}${hidden}</td>
            <td>${esc(audienceOf(s))}</td>
            <td>${esc(s.topic || 'חסר')}</td>
            <td class="gt-col--wide gt-cell--wrap">${esc(s.content || 'חסר')}</td>
            <td class="gt-cell--wrap">${esc(s.methods || '—')}</td>
            <td class="gt-cell--wrap">${esc(s.skills_values || '—')}</td>
            <td class="gt-cell--wrap">${esc(catalogOf(s))}</td>
          </tr>`;
        }
        return `<tr>
          <td>
            <input data-syl-id="${esc(s.id)}" data-syl-field="meeting_label" value="${esc(s.meeting_label)}" style="width:4.5rem">
            ${hidden}
            ${s.optional ? statusText('אופציונלי', 'muted') : ''}
          </td>
          <td><input data-syl-id="${esc(s.id)}" data-syl-field="audience" value="${esc(s.audience || (audienceOf(s) === '—' ? '' : audienceOf(s)))}"></td>
          <td><input data-syl-id="${esc(s.id)}" data-syl-field="topic" value="${esc(s.topic)}"></td>
          <td class="gt-col--wide"><textarea rows="3" data-syl-id="${esc(s.id)}" data-syl-field="content">${esc(s.content)}</textarea></td>
          <td><textarea rows="2" data-syl-id="${esc(s.id)}" data-syl-field="methods">${esc(s.methods)}</textarea></td>
          <td><textarea rows="2" data-syl-id="${esc(s.id)}" data-syl-field="skills_values">${esc(s.skills_values)}</textarea></td>
          <td>
            <input data-syl-id="${esc(s.id)}" data-syl-field="catalog_item_number" value="${esc(s.catalog_item_number)}" placeholder="מספר פריט">
            <input data-syl-id="${esc(s.id)}" data-syl-field="catalog_item_url" value="${esc(s.catalog_item_url)}" placeholder="קישור">
          </td>
          <td>
            <button type="button" class="gt-btn--sm" data-syl-move="${esc(s.id)}" data-dir="up" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="gt-btn--sm" data-syl-move="${esc(s.id)}" data-dir="down" ${i === sessions.length - 1 ? 'disabled' : ''}>↓</button>
            <button type="button" class="gt-btn--sm" data-syl-remove="${esc(s.id)}">הסרה</button>
          </td>
        </tr>`;
      }).join('') || `<tr><td colspan="${editing ? 8 : 7}"><div class="gt-empty">טרם נוספו מפגשים.</div></td></tr>`}
      </tbody></table></div>
      ${(p.syllabus || editing) ? `<details class="gt-details"${editing && p.syllabus ? ' open' : ''}><summary>הערות נוספות</summary>
        <div class="gt-details__body">${field('syllabus', 'הערות נוספות', p.syllabus || '')}</div>
      </details>` : ''}`;
    } else {
      body = `<div class="gt-field"><label>מסמכים ואסמכתאות</label>${renderDocumentUploader({
        docs: p.documents, area: 'evidence', scopeKey: `program:${row.id}:documents`
      })}</div>
      <details class="gt-details"><summary>תיקיות והערות</summary>
        <div class="gt-details__body">
          <a target="_blank" rel="noopener noreferrer" href="${GOOGLE_DRIVE_PROGRAMS}">תיקיית תוכניות תעשיידע</a>
          ${field('drive_folder_url', 'קישור לתיקיית התוכנית', p.drive_folder_url || '')}
          ${field('sharepoint_notes', 'הערות למסמכים', p.sharepoint_notes || '')}
          ${field('source_notes', 'הערות למקורות ולאסמכתאות', p.source_notes || '')}
        </div>
      </details>`;
    }

    return body;
  }

  function operatorTab() {
    const items = rows.filter((r) => r.kind === 'operator');
    const row = get();
    if (row && row.kind === 'operator') {
      const p = row.payload || {};
      const pexps = normalizePersonExperienceRecords(p.person_experience_records);
      const precs = normalizePersonRecommenders(p.person_recommenders);
      return `<div class="gt-dossier-head">
        <div class="gt-dossier-head__main">
          <button type="button" class="gt-btn--ghost" data-list-back>${icon('chevR')}חזרה</button>
          <div class="gt-dossier-title"><strong>${esc(row.title)}</strong>${p.roles ? `<span class="gt-dossier-number">${esc(p.roles)}</span>` : ''}</div>
        </div>
        <div class="gt-dossier-head__actions">
          <button type="button" class="gt-btn--primary" data-save-operator>${icon('save')}שמירה</button>
        </div>
      </div>
      <div class="gt-program-editor">
        <section class="gt-edit-group"><h3>פרטים כלליים</h3>
          <div class="gt-edit-grid gt-edit-grid--3">
            ${field('roles', 'תפקיד / תפקידים', p.roles || '')}
            ${field('cv_url', 'קישור לקורות חיים', p.cv_url || '')}
            ${field('cv_attached', 'צורפו קורות חיים', p.cv_attached === true ? 'כן' : (p.cv_attached === false ? 'לא' : ''), 0, ['כן', 'לא'])}
            ${field('eligibility', 'התאמה לתנאי סף 112', p.eligibility || '')}
          </div>
        </section>
        <section class="gt-edit-group"><h3>השכלה</h3>
          <div class="gt-edit-grid gt-edit-grid--2">
            ${field('education', 'השכלה', p.education || '')}
            ${field('degrees', 'תארים', p.degrees || '')}
          </div>
        </section>
        <section class="gt-edit-group"><h3>הכשרות</h3>
          <div class="gt-edit-grid gt-edit-grid--3">
            ${field('training', 'הכשרות', p.training || '')}
            ${field('training_hours', 'שעות הכשרה', p.training_hours ?? '')}
            ${field('training_certificate_url', 'קישור לתעודת הכשרה', p.training_certificate_url || '')}
            ${field('training_certificate_period', 'תקופת ההכשרה', p.training_certificate_period || '')}
            ${field('training_certificate_date', 'תאריך תעודת הכשרה', p.training_certificate_date || '')}
            ${field('training_certificate_review', 'בדיקת תעודת הכשרה', p.training_certificate_review || '')}
            ${field('training_hours_source', 'מקור דיווח שעות ההכשרה', p.training_hours_source || '')}
          </div>
        </section>
        <section class="gt-edit-group">
          <details class="gt-details"><summary>ניסיון מקצועי נוסף ופערי אסמכתאות</summary>
            <div class="gt-details__body">
              <div class="gt-edit-grid gt-edit-grid--2">
                ${field('development_experience', 'ניסיון בפיתוח', p.development_experience || '')}
                ${field('teaching_experience', 'ניסיון בהוראה', p.teaching_experience || '')}
                ${field('experience_domain', 'תחום ניסיון', p.experience_domain || '')}
                ${field('experience', 'ניסיון קיים', p.experience || '')}
              </div>
              <p class="gt-header__sub">קורות חיים: ${p.cv_url ? 'קיים קישור' : 'חסר קישור'} · השכלה: ${p.education || p.degrees ? 'הוזן מידע' : 'חסר מידע'} · עמידה בתנאי הסף דורשת בדיקה נפרדת.</p>
            </div>
          </details>
        </section>
        <section class="gt-edit-group">
          <div class="gt-edit-heading"><h3>ניסיון מקצועי (טפסים 159/160)</h3><button type="button" class="gt-btn--sm gt-btn--primary" data-pexp-add>הוספת רשומת ניסיון</button></div>
          <div class="gt-overflow"><table class="gt-table"><thead><tr>
            <th>תחום ניסיון</th><th>פירוט</th><th>תוכנית</th><th>תפקיד</th><th>איש קשר</th><th>טלפון</th><th>מהות הקשר</th><th></th>
          </tr></thead><tbody>${pexps.map((r) => `<tr>
            <td><input data-pexp-id="${esc(r.id)}" data-pexp-field="domain" value="${esc(r.domain)}"></td>
            <td><textarea rows="2" data-pexp-id="${esc(r.id)}" data-pexp-field="detail">${esc(r.detail)}</textarea></td>
            <td>
              <select data-pexp-id="${esc(r.id)}" data-pexp-field="program_id">
                <option value="">—</option>
                ${rows.filter((pr) => pr.kind === 'program' && (!isHiddenTenderProgram(pr) || pr.id === r.program_id)).map((pr) =>
                  `<option value="${esc(pr.id)}"${pr.id === r.program_id ? ' selected' : ''}>${esc(isHiddenTenderProgram(pr) ? 'רישום היסטורי' : pr.title)}</option>`).join('')}
              </select>
            </td>
            <td><select data-pexp-id="${esc(r.id)}" data-pexp-field="role">
              <option value="">—</option>
              ${opts(['מפתח', 'מפעיל'], r.role)}
            </select></td>
            <td><input data-pexp-id="${esc(r.id)}" data-pexp-field="contact_name" value="${esc(r.contact_name)}"></td>
            <td><input data-pexp-id="${esc(r.id)}" data-pexp-field="phone" value="${esc(r.phone)}"></td>
            <td><select data-pexp-id="${esc(r.id)}" data-pexp-field="relation">
              <option value="">—</option>
              ${opts(RECOMMENDER_RELATIONS, r.relation)}
            </select></td>
            <td><button type="button" class="gt-btn--sm" data-pexp-remove="${esc(r.id)}">הסרה</button></td>
          </tr>`).join('') || '<tr><td colspan="8"><div class="gt-empty">טרם הוזן ניסיון. המידע יתווסף בהמשך.</div></td></tr>'}
          </tbody></table></div>
          <details class="gt-details"><summary>הערות ניסיון</summary>
            <div class="gt-details__body gt-edit-grid gt-edit-grid--2">
              ${field('experience', 'ניסיון', p.experience || '')}
              ${field('teaching_experience', 'ניסיון הוראה', p.teaching_experience || '')}
              ${field('development_experience', 'ניסיון פיתוח', p.development_experience || '')}
              ${field('experience_domain', 'תחום ניסיון (כללי)', p.experience_domain || '')}
            </div>
          </details>
        </section>
        <section class="gt-edit-group">
          <div class="gt-edit-heading"><h3>ממליצים</h3><button type="button" class="gt-btn--sm gt-btn--primary" data-prec-add>הוספת ממליץ</button></div>
          <div class="gt-overflow"><table class="gt-table"><thead><tr>
            <th>שם</th><th>טלפון</th><th>מהות הקשר</th><th></th>
          </tr></thead><tbody>${precs.map((r) => `<tr>
            <td><input data-prec-id="${esc(r.id)}" data-prec-field="name" value="${esc(r.name)}"></td>
            <td><input data-prec-id="${esc(r.id)}" data-prec-field="phone" value="${esc(r.phone)}"></td>
            <td><select data-prec-id="${esc(r.id)}" data-prec-field="relation">
              <option value="">—</option>
              ${opts(RECOMMENDER_RELATIONS, r.relation)}
            </select></td>
            <td><button type="button" class="gt-btn--sm" data-prec-remove="${esc(r.id)}">הסרה</button></td>
          </tr>`).join('') || '<tr><td colspan="4"><div class="gt-empty">טרם הוזנו ממליצים.</div></td></tr>'}
          </tbody></table></div>
        </section>
        <section class="gt-edit-group"><h3>מסמכים — קורות חיים, תעודות ואסמכתאות</h3>
          ${renderDocumentUploader({
            docs: normalizeDocuments(p.documents),
            area: 'operator',
            scopeKey: `operator:${row.id}`
          })}
        </section>
      </div>`;
    }

    return `<div class="gt-toolbar">
      <strong>${items.length}</strong>
    </div>
    <div class="gt-overflow"><table class="gt-table"><thead><tr>
      <th>שם</th><th>תפקיד</th><th>השכלה</th><th>ניסיון</th><th>שעות הכשרה</th><th>פעולות</th>
    </tr></thead><tbody>${items.map((r) => `<tr class="gt-row--clickable">
      <td><button type="button" class="gt-text-action gt-program-name" data-select="${esc(r.id)}">${esc(r.title)}</button></td>
      <td>${esc(r.payload?.roles || '—')}</td>
      <td class="gt-cell--wrap">${esc(r.payload?.education || '—')}</td>
      <td class="gt-cell--wrap">${esc(r.payload?.experience || '—')}</td>
      <td>${esc(r.payload?.training_hours ?? '—')}</td>
      <td><button type="button" class="gt-icon-action" data-select="${esc(r.id)}" aria-label="פתיחת תיק ${esc(r.title)}" title="פתיחת תיק">${icon('people')}</button></td>
    </tr>`).join('') || '<tr><td colspan="6"><div class="gt-empty">אין רשומות</div></td></tr>'}</tbody></table></div>`;
  }

  function formPreparation(stored) {
    if (stored?.base64) return { ready: true, status: 'זמין להפקה' };
    return { status: 'חסר קובץ מקור', action: 'יש לצרף את קובץ המקור במסמכים ותבניות.' };
  }

  function documentsTab() {
    const listedPath = docsListing?.folder_path || '';
    const listedOk = Boolean(docsListing && Array.isArray(docsListing.items));
    return `<div class="gt-library" data-library></div><div class="gt-toolbar"><strong>מנהל מסמכים</strong>
      <a class="gt-doc-link" target="_blank" rel="noopener noreferrer" href="${SHAREPOINT_BASE}">${icon('folder')}שורש SharePoint</a>
      <button type="button" class="gt-btn--sm" data-docs-root>${icon('search')}עיון בשורש</button>

    </div>
      <details class="gt-details"><summary>תיקיות מסמכים</summary>
        <div class="gt-overflow"><table class="gt-table"><thead><tr>
          <th>תיקייה</th><th>פעולות</th>
        </tr></thead><tbody>${SHAREPOINT_FOLDERS.map((f) => {
          const full = `${SP_ROOT}/${f}`;
          return `<tr>
            <td>${esc(f)}</td>
            <td>
              ${link(f, 'פתיחה')}
              <button type="button" class="gt-btn--sm" data-docs-browse="${esc(full)}">עיון</button>
            </td>
          </tr>`;
        }).join('')}</tbody></table></div>
      </details>
      ${listedOk ? `<div class="gt-panel">
        <div class="gt-panel__title">תוכן תיקייה · ${esc(listedPath.replace(SP_ROOT + '/', '') || 'שורש')}</div>
        <div class="gt-overflow"><table class="gt-table"><thead><tr>
          <th>שם</th><th>סוג</th><th>עודכן</th><th>פעולות</th>
        </tr></thead><tbody>${(docsListing.items || []).map((item) => {
          const isFolder = Boolean(item.is_folder);
          const childPath = isFolder ? `${listedPath}/${item.name}` : '';
          return `<tr>
            <td>${esc(item.name || '—')}</td>
            <td>${isFolder ? 'תיקייה' : 'קובץ'}</td>
            <td>${esc(item.updated_at ? fmtDate(item.updated_at) : '—')}</td>
            <td>
              ${item.url ? `<a class="gt-doc-link" target="_blank" rel="noopener noreferrer" href="${esc(item.url)}">${icon('link')}פתיחה</a>` : '—'}
              ${isFolder ? `<button type="button" class="gt-btn--sm" data-docs-browse="${esc(childPath)}">עיון</button>` : ''}
            </td>
          </tr>`;
        }).join('') || '<tr><td colspan="4"><div class="gt-empty">התיקייה ריקה.</div></td></tr>'}
        </tbody></table></div>
      </div>` : ''}
      <div class="gt-panel">
        <div class="gt-toolbar"><strong>תבניות וטפסים</strong>
          <label>תוכנית להפקה <select data-export-program><option value="">בחירה</option>${rows.filter((item) => item.kind === 'program' && !isHiddenTenderProgram(item)).map((item) =>
            `<option value="${esc(item.id)}"${item.id === exportProgramId ? ' selected' : ''}>${esc(item.title)}</option>`).join('')}</select></label>
          <button type="button" data-export-dialog${exportProgramId ? '' : ' disabled'}>הפקת מסמכים</button>
        </div>
        <div class="gt-overflow"><table class="gt-table"><thead><tr>
          <th>מס׳ טופס</th><th>שם טופס</th><th>מצב</th><th>פעולות</th>
        </tr></thead><tbody>${EXCEL_FORMS.map((f) => {
          const stored = (administrative()?.payload?.excel_templates || {})[f.code] || {};
          const availability = formPreparation(stored);
          return `<tr>
            <td>${f.code}</td>
            <td>${esc(f.title)}</td>
            <td>${statusText(availability.status, availability.ready ? 'ok' : 'muted')}</td>
            <td>
              <a class="gt-btn--sm" style="display:inline-flex" target="_blank" rel="noopener noreferrer" href="${officialTemplateLink(f)}">${icon('link')}תבנית מקור</a>
              <button type="button" class="gt-btn--sm" data-upload-template="${f.code}">${icon('upload')}העלאת תבנית</button>
              <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-template-file="${f.code}" hidden>
            </td>
          </tr>`;
        }).join('')}</tbody></table></div>
      </div>`;
  }

  function renderQuestionInput(a, q, questionPosition = questionIndex) {
    const type = a.answer_type || q.answer_type || 'text';
    const choices = a.choices || q.choices;
    const extraLimited = limitAppliesToExtra({ ...q, ...a, number: a.number || q.number });
    const extraMax = extraLimited && a.limit ? ` maxlength="${Number(a.limit)}"` : '';
    const extraHint = extraLimited && a.limit
      ? `<small class="gt-count" data-extra-count>${String(q.answer_extra || '').length} / ${a.limit} תווים (טקסט משלים)</small>`
      : '';
    if (type === 'yes_no_text' || (choices && a.extra_text)) {
      const onlyOnYes = detailRequiresYes(submissionCode, a.number ?? q.number);
      const detail = `<textarea data-q-extra class="gt-ta--long" rows="4" placeholder="טקסט משלים"${extraMax}>${esc(q.answer_extra || '')}</textarea>${extraHint}`;
      return `<div class="gt-choice-row">${(choices || ['כן', 'לא']).map((c) =>
        `<label><input type="radio" name="qchoice-${questionPosition}" data-q-choice value="${esc(c)}"${String(q.answer || '') === c ? ' checked' : ''}>${esc(c)}</label>`
      ).join('')}</div>
      ${onlyOnYes ? `<div data-q-detail-on-yes${q.answer === 'כן' ? '' : ' hidden'}>${detail}</div>` : detail}`;
    }
    if (type === 'single_choice' && choices) {
      return `<div class="gt-choice-row">${choices.map((c) =>
        `<label><input type="radio" name="qchoice-${questionPosition}" data-q-choice value="${esc(c)}"${String(q.answer || '') === c ? ' checked' : ''}>${esc(c)}</label>`
      ).join('')}</div>`;
    }
    if (type === 'multi_choice' && choices) {
      const selectedVals = Array.isArray(q.answer) ? q.answer : String(q.answer || '').split(',').map((x) => x.trim()).filter(Boolean);
      return `<div class="gt-choice-row">${choices.map((c) =>
        `<label><input type="checkbox" data-q-multi value="${esc(c)}"${selectedVals.includes(c) ? ' checked' : ''}>${esc(c)}</label>`
      ).join('')}</div>`;
    }
    if (type === 'number') {
      return `<input type="number" data-q-text value="${esc(q.answer ?? '')}" style="max-width:160px">`;
    }
    const long = !a.limit || a.limit > 200 || a.limit_words;
    return `<textarea data-q-text class="${long ? 'gt-ta--long' : ''}" rows="${long ? 6 : 3}">${esc(typeof q.answer === 'string' ? q.answer : answerText(q.answer))}</textarea>`;
  }

  function questionReferences(row, answer, question, isAssocRequired) {
    const knowledge = relevantKnowledge(row.payload?.knowledge_items, answer, row);
    const history = historicalForQuestion(row.payload?.historical_answers, answer.question_id, answer.label);
    const source = question?.source || answer.source;
    const required = new Set(Array.isArray(question?.required_documents) ? question.required_documents : []);
    const docs = normalizeDocuments(row.payload?.documents).filter((doc) =>
      required.has(doc.id) || required.has(doc.requirement_id));
    const linked = visibleQuestionDocuments(row.payload, answer.code, answer.question_id);
    const links = linked.length ? `<div class="gt-question-reference__body">
      <strong>מסמכי SharePoint משויכים</strong>
      <ul>${linked.map((doc) => `<li><a target="_blank" rel="noopener noreferrer" href="${esc(doc.url)}">${esc(doc.name)}</a> · ${esc(doc.type)} · שיוך בלבד</li>`).join('')}</ul>
    </div>` : '';
    const knowledgeItems = [...(knowledge.linked_to_question || []), ...(knowledge.additional_program_knowledge || [])];
    const knowledgeCount = knowledgeItems.length + (source ? 1 : 0);
    const extras = [
      ['מקורות ידע', knowledgeCount, `${source ? `<p>${sourceLinkHtml(source)}</p>` : ''}
        ${knowledgeItems.map((item) =>
          `<p>${item.title ? `<strong>${esc(item.title)}</strong> ` : ''}${esc(item.content)}</p>`).join('') || (source ? '' : '<p>אין מקורות משויכים.</p>')}`],
      ['תשובות קודמות', history.length, history.map((item) => `<div class="gt-hist">
        <strong>מכרז ${esc(item.tender_year || 'קודם')}</strong><p>${esc(item.answer)}</p>
        <button type="button" data-import-hist-text="${esc(item.answer)}">העתקה לשדה התשובה</button></div>`).join('') || '<p>אין תשובות קודמות לשאלה.</p>'],
      ['אסמכתאות', docs.length, `${docs.map((doc) => `<p>${sourceLinkHtml(doc.url)}</p>`).join('')}
        ${isAssocRequired ? (answer.missing_documents ? '<p>חסר מסמך נדרש.</p>' : !docs.length && !linked.length ? '<p>אין אסמכתאות משויכות לשאלה.</p>' : '') : ''}
        ${isAssocRequired && answer.missingLinkedTypes?.length ? `<p>חסר שיוך · ${esc(answer.missingLinkedTypes.join(', '))}</p>` : ''}
        <button type="button" data-open-program-sub="documents">מסמכי התוכנית</button>`]
    ];
    return `${links}<div class="gt-question-references" aria-label="כלי עזר ומקורות">${extras.map(([label, count, body]) =>
      `<details class="gt-question-reference"><summary><span>${label}</span>${count ? `<span class="gt-ref-count">${count}</span>` : ''}</summary><div class="gt-question-reference__body">${body}</div></details>`).join('')}</div>`;
  }

  function questionFormActions(number) {
    if (submissionCode === BASKET_114) {
      const destination = {
        11: ['syllabus', 'סילבוס'],
        14: ['people', 'מפתחים'],
        15: ['people', 'מפעילים'],
        18: ['experience', 'רשומות ניסיון'],
        19: ['experience', 'רשומות המלצות']
      }[number];
      if (!destination) return '';
      return `<button type="button" data-open-program-sub="${destination[0]}">פתיחת ${destination[1]}</button>`;
    }
    const code = submissionCode === 112 ? { 16: 174, 24: 159, 25: 160 }[number]
      : submissionCode === 706 && Number(number) === 5 ? 151 : null;
    if (!code) {
      if (submissionCode !== 112 || ![28, 29].includes(Number(number))) return '';
      const label = Number(number) === 28 ? 'רשומות ניסיון ומוסדות' : 'מסמכי המלצות';
      return `<button type="button" data-open-program-sub="experience">${label}</button>`;
    }
    const form = EXCEL_FORMS.find((item) => item.code === code);
    const view = code === 151 ? 'data-stem-mode' : `data-open-program-sub="${code === 174 ? 'syllabus' : 'people'}"`;
    return `<div class="gt-toolbar">
      <button type="button" ${view}>פתיחת ${esc(form.title)}</button>
      <button type="button" data-direct-form="${code}">ייצוא טופס ${code}</button>
    </div>`;
  }

  function submissionTab(row, scopeCtx = {}) {
    const p = row.payload || {};
    const associations = scopeCtx.associations || p.associations || [];
    const association = scopeCtx.association || associations.find((a) => Number(a.code) === submissionCode);
    const isAssocRequired = needsSubmission(association);
    const hasStem = Number(association?.code) === 706;
    const readiness = scopeCtx.readiness || workspaceReadiness(row, rows);
    const requiredAssocs = scopeCtx.requiredAssocs || associations.filter(needsSubmission);
    const reqTotals = scopeCtx.reqTotals || requiredAssocs.reduce((acc, item) => {
      const a = currentAssessment(item, p);
      return { filled: acc.filled + a.filled, total: acc.total + a.total };
    }, { filled: 0, total: 0 });
    const reqState = readiness.areas.find((item) => item.id === 'questionnaires')?.state || 'לא נדרש';
    const reqCodes = requiredAssocs.map((a) => a.code).join(', ');

    const scopeSelectHtml = associations.length > 1
      ? `<label class="gt-scope-picker"><span>תת סל</span><select data-submission-code-select>${scopeOptions(associations, submissionCode)}</select></label>`
      : association ? `<strong class="gt-scope-single">${esc(association.code)} · ${esc(BASKETS[association.code] || '')}</strong>` : '';
    const stemBtnHtml = hasStem
      ? `<button type="button" class="gt-btn--sm" data-stem-mode>STEM היסטורי</button>`
      : '';

    const validityHtml = association ? `<div class="gt-status-strip__item" data-status-validity>
      <span class="gt-status-strip__label">שיוך ${esc(submissionCode)}:</span>
      ${statusText([association.validity, association.status].filter(Boolean).join(' · '), isAssocRequired ? 'info' : 'muted')}
    </div>` : '';
    const emptyQuestionnaire = isAssocRequired ? '<p class="gt-empty">שאלון טרם הוזן.</p>' : '';
    const questions = (association?.questions || []).map((q, j) => submissionCode === 112 ? enrichQuestion112({ ...q, number: q.number ?? j + 1 }) : q);
    if (!questions.length) {
      return `<div class="gt-q-controlbar gt-submission-scope">${scopeSelectHtml}${stemBtnHtml}</div>
        ${validityHtml}${association ? emptyQuestionnaire : '<div class="gt-empty">אין שאלונים משויכים לתוכנית.</div>'}`;
    }

    const answers = activeAnswers(row);
    const approved = answers.filter(a => a.responseState === 'ok').length;
    const partial = answers.filter(a => a.responseState === 'draft').length;
    const emptyCount = answers.filter(a => a.responseState === 'empty').length;
    const missing = answers.findIndex(a => a.responseState !== 'ok');
    const over = answers.filter(a => a.responseState === 'over' || a.responseState === 'missing-document').length;

    const entries = answers.map((a, i) => ({ a, i }));
    if (questionIndex >= answers.length) questionIndex = 0;
    const currentIdx = questionIndex;
    const current = answers[currentIdx];
    const questionFor = (a) => questions[Number(a?.key.split('.').at(-1))];
    const qObj = questionFor(current) || enrichQuestion112({ label: current?.label, number: current?.number });
    const chapterFor = (a, question) => question?.chapter_label
      || (typeof question?.chapter === 'string' ? question.chapter : '')
      || (submissionCode === 112 ? CHAPTERS_112.find((item) => Number(a.number) >= item.from && Number(a.number) <= item.to)?.label : '')
      || BASKETS[submissionCode] || String(submissionCode);
    const stepButton = (target, isNext) => `<button type="button" class="gt-btn--sm" data-q-goto="${target?.i ?? ''}" ${target ? '' : 'disabled'}>
      ${isNext ? `השאלה הבאה${icon('chevL')}` : `${icon('chevR')}השאלה הקודמת`}</button>`;

    const steps = (index) => `<div class="gt-q-steps">
      ${stepButton(entries[index - 1], false)}
      ${stepButton(entries[index + 1], true)}
    </div>`;

    const selectedBreakdown = [
      `${approved}/${answers.length} מולאו`,
      partial ? `${partial} חלקי` : '',
      emptyCount ? `${emptyCount} חסר` : '',
      over ? `${over} חריגות` : ''
    ].filter(Boolean).join(' · ');

    const requiredText = `${reqCodes}: ${reqTotals.filled}/${reqTotals.total} (${reqState})`;

    const readinessText = readiness.gaps.length ? `${readiness.gaps.length} להשלמה` : 'מולא';
    const readinessTone = readiness.gaps.length ? 'warn' : 'ok';

    let h = `<div class="gt-q-controlbar gt-submission-scope gt-question-tools">
      <div class="gt-q-controlbar__start">
        ${scopeSelectHtml}
        ${stemBtnHtml}
        ${isAssocRequired ? `<span class="gt-q-progress-wrap" title="שאלון ${esc(submissionCode)}: ${approved} מתוך ${answers.length} מולאו">
          <strong>${approved}/${answers.length}</strong>
          <progress max="${answers.length || 1}" value="${approved}" aria-label="תשובות שמולאו"></progress>
        </span>
        ${over ? statusText(`${over} חריגות`, 'danger') : ''}
        ${missing >= 0 ? `<button type="button" class="gt-btn--sm" data-q-missing="${missing}">לשאלה להשלמה</button>` : ''}` : ''}
      </div>
      <div class="gt-q-controlbar__end">
        <div class="gt-segmented" role="group" aria-label="תצוגת שאלון">
          <button type="button" class="gt-btn--sm" data-question-view="single"${questionView === 'single' ? ' disabled aria-pressed="true"' : ' aria-pressed="false"'}>שאלה בודדת</button>
          <button type="button" class="gt-btn--sm" data-question-view="all"${questionView === 'all' ? ' disabled aria-pressed="true"' : ' aria-pressed="false"'}>כל השאלות</button>
        </div>
        ${questionView === 'single' && entries.length ? steps(currentIdx) : ''}
      </div>
    </div>
    <div class="gt-status-strip" data-status-clarification>
      ${validityHtml}
      ${isAssocRequired ? `<div class="gt-status-strip__item" data-status-selected>
        <span class="gt-status-strip__label">שאלון נבחר:</span>
        ${statusText(selectedBreakdown, approved === answers.length && !over ? 'ok' : over ? 'danger' : 'warn')}
      </div>
      <div class="gt-status-strip__item" data-status-required>
        <span class="gt-status-strip__label">נדרש להגשה:</span>
        ${statusText(requiredText, statusToneFor(reqState, 'muted'))}
      </div>
      <div class="gt-status-strip__item" data-status-readiness>
        <span class="gt-status-strip__label">שלמות המידע:</span>
        ${statusText(readinessText, readinessTone)}
      </div>` : ''}
    </div>`;

    if (submissionCode === BASKET_114) {
      const peopleReview = peopleReview114(row, rows);
      h += `<p class="gt-panel">${esc(association.mapping_note || 'טיוטת עבודה — טעון אימות מול שאלון 2027 הרשמי')}</p>
        ${copyCandidates114(p).length ? '<button type="button" data-copy-114>בחירת תשובות להעתקה מסל 112</button>' : ''}
        <details class="gt-details"><summary>בקרת השכלה וניסיון לסל 114</summary>
          <ul>${questions.filter((item) => item.chapter_id === 'people' && item.requirements).map((item) =>
            `<li>${esc(item.requirements)}</li>`).join('')}</ul>
          <div class="gt-overflow"><table class="gt-table"><thead><tr><th>תפקיד</th><th>שם</th><th>השכלה</th><th>ניסיון</th><th>אסמכתאות</th><th>מצב</th></tr></thead>
          <tbody>${peopleReview.map((item) => `<tr>${Object.values(item).map((value) => `<td>${esc(value)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        </details>`;
    }
    if (!entries.length) return `${h}${emptyQuestionnaire}`;
    if (questionView === 'all') {
      let previousChapter = null;
      const cards = entries.map(({ a, i }) => {
        const question = questionFor(a) || enrichQuestion112({ label: a.label, number: a.number });
        const chapter = chapterFor(a, question);
        const chapterHeading = chapter !== previousChapter ? `<h3 class="gt-qnav__chapter" data-question-chapter>${esc(chapter)}</h3>` : '';
        previousChapter = chapter;
        const q = { ...question, answer: a.answer ?? a.value ?? '', answer_extra: a.answer_extra || '' };
        const state = a.responseState;
        const limited = limitedAnswerText({ ...q, code: submissionCode });
        return `${chapterHeading}<details class="gt-question-card" data-question-card="${i}"${openQuestionCards.get(questionKey())?.has(i) ? ' open' : ''}>
          <summary><span>${esc(a.number || i + 1)}. ${esc(a.label)}</span>${isAssocRequired ? statusText(answerStateLabel(state), answerTone(state)) : ''}</summary>
          <div class="gt-question-card__body">
            ${requirementsCollapsibleHtml(question, a)}
            ${isAssocRequired ? questionFormActions(a.number) : ''}
            <div class="gt-answer-area" data-answer-block="${i}" data-question-index="${i}">${renderQuestionInput(a, q, i)}</div>
            ${isAssocRequired ? `<div class="gt-answer-meta"><span class="gt-count" data-answer-count="${i}">${limited.length}${question.limit ? ` / ${Number(question.limit)}` : ''} תווים · ${countWords(limited)}${question.limit_words ? ` / ${Number(question.limit_words)}` : ''} מילים</span></div>` : ''}
            <div class="gt-q-actions">
              <button type="button" class="gt-btn--sm gt-btn--primary" data-save-answer="${i}">${icon('save')}שמירה</button>
              <button type="button" class="gt-btn--sm" data-final-copy="${i}" ${String(a.value || '').trim() ? '' : 'disabled'}>${icon('copy')}העתקת תשובה</button>
              <button type="button" class="gt-btn--sm" data-context-preview="${i}">${icon('copy')}סיוע בניסוח באמצעות ChatGPT</button>
            </div>
            ${questionReferences(row, a, question, isAssocRequired)}
            ${steps(i)}
          </div>
        </details>`;
      }).join('');
      return `${h}<div class="gt-toolbar gt-toolbar--compact"><button type="button" class="gt-btn--sm" data-questions-toggle="open">פתיחת כל השאלות</button><button type="button" class="gt-btn--sm" data-questions-toggle="close">סגירת כל השאלות</button></div>
        <div class="gt-question-list">${cards}</div>`;
    }

    const st = current.responseState;
    const limited = limitedAnswerText(current);
    const words = countWords(limited);
    const chars = String(limited || '').length;
    const overChars = current.limit && !withinLimit(limited, current.limit);
    const overWords = current.limit_words && !withinWordLimit(limited, current.limit_words);
    const limitTarget = limitAppliesToExtra(current) ? 'טקסט משלים' : 'תשובה';

    const type = current.answer_type || qObj.answer_type || 'text';
    const showCount = !(type === 'single_choice' || type === 'multi_choice')
      || Boolean(current.extra_text) || type === 'yes_no_text'
      || Boolean(current.limit) || Boolean(current.limit_words);

    const chapters = new Map();
    for (const entry of entries) {
      const chapter = chapterFor(entry.a, questionFor(entry.a));
      if (!chapters.has(chapter)) chapters.set(chapter, []);
      chapters.get(chapter).push(entry);
    }
    const nav = [...chapters].map(([chapter, items]) => {
      return `<div class="gt-qnav__chapter">${esc(chapter)}</div>
        <div class="gt-qnav__grid">${items.map(({ a, i }) => {
          const s = a.responseState;
          return `<button type="button" class="gt-qnav__num${isAssocRequired ? ` gt-status-text--${answerTone(s)}` : ''}"${isAssocRequired ? ` data-q-state="${esc(s)}"` : ''} data-q-goto="${i}"
            ${i === currentIdx ? 'aria-current="step"' : ''} title="${esc(a.label)}"
            aria-label="${esc(`${a.number ?? i + 1}. ${a.label}${isAssocRequired ? ` · ${answerStateLabel(s)}` : ''}`)}">${esc(a.number ?? i + 1)}</button>`;
        }).join('')}</div>`;
    }).join('');

    const limitLabel = current.limit_words && current.limit
      ? `${chars} / ${current.limit} תווים · ${words} / ${current.limit_words} מילים (${limitTarget})`
      : current.limit_words
        ? `${words} / ${current.limit_words} מילים (${limitTarget})`
        : current.limit
          ? `${chars} / ${current.limit} תווים (${limitTarget})`
          : `${String(current.value || '').length} תווים · ${countWords(current.value)} מילים`;

    h += `<div class="gt-submit">
      <aside class="gt-qnav" aria-label="ניווט שאלות">
        ${nav}
        ${isAssocRequired ? `<div class="gt-qnav__legend" aria-label="מקרא סטטוסים">
          <span class="gt-status-text--ok">מולא</span>
          <span class="gt-status-text--warn">חלקי</span>
          <span class="gt-status-text--danger">חסר</span>
          <span class="gt-qnav__legend-over">חריגה</span>
        </div>` : ''}
      </aside>
      <section class="gt-qwork">
        <div class="gt-qwork__head">
          <h2 class="gt-qwork__title">${current.number}. ${esc(current.label)}</h2>
          ${isAssocRequired ? statusText(answerStateLabel(st), answerTone(st)) : ''}
        </div>
        ${requirementsCollapsibleHtml(qObj, current)}
        ${isAssocRequired ? questionFormActions(current.number) : ''}
        <div class="gt-answer-area" data-answer-block="${currentIdx}" data-question-index="${currentIdx}">
          ${renderQuestionInput(current, qObj, currentIdx)}
        </div>
        ${isAssocRequired && showCount ? `<div class="gt-answer-meta">
          <span class="gt-count${overChars || overWords ? ' is-over' : ''}" data-answer-count>${limitLabel}${overChars || overWords ? ' · חריגה מהמגבלה' : ''}</span>
        </div>` : ''}
        <div class="gt-q-actions">
          <button type="button" class="gt-btn--primary" data-save-answer="${currentIdx}">${icon('save')}שמירה</button>
          <button type="button" data-final-copy="${currentIdx}" ${String(current.value || '').trim() ? '' : 'disabled'}>${icon('copy')}העתקת תשובה</button>
          <button type="button" data-context-preview="${currentIdx}">${icon('copy')}סיוע בניסוח באמצעות ChatGPT</button>
        </div>
        ${contextPreview && contextPreview.idx === currentIdx ? `<div class="gt-panel gt-panel--preview" data-context-packet>
          <div class="gt-panel__title">סיוע בניסוח באמצעות ChatGPT</div>
          <div class="gt-toolbar">
            <button type="button" class="gt-btn--primary" data-context-copy="${currentIdx}">${icon('copy')}העתקה ללוח</button>
            <button type="button" data-context-preview-close>סגירה</button>
          </div>
        </div>` : ''}
        ${questionReferences(row, current, qObj, isAssocRequired)}
      </section>
    </div>`;
    return h;
  }

  let fileIndex;
  async function questionFileIndex() {
    if (!fileIndex) {
      fileIndex = Promise.resolve(supabase.rpc('gefen_tender_file_index'))
        .then(({ data, error }) => !error && Array.isArray(data) ? data : null)
        .catch(() => null);
    }
    const result = await fileIndex;
    if (!result) fileIndex = null;
    return result;
  }

  function draw() {
    if (!canUseTender() || !root.isConnected) return;
    if (contextPreview && (contextPreview.recordId !== submissionId || contextPreview.code !== submissionCode)) contextPreview = null;
    let body = '';
    if (tab === 'administrative') body = adminTab();
    else if (tab === 'program') body = programDetail();
    else if (tab === 'operator') body = operatorTab();
    else if (tab === 'documents') body = documentsTab();
    else if (tab === 'submission') body = programDetail();

    rendering = true;
    try {
    root.innerHTML = `<div class="gt" dir="rtl">
      ${headerHtml()}
      ${!(get()?.kind === 'program') ? '<p class="gt-status" data-gt-status role="status" aria-live="polite"></p>' : ''}
      ${body}
    </div>`;
    } finally {
      rendering = false;
    }
    const questionnaire = root.querySelector('.gt-ministry');
    if (questionnaire) void attachQuestionFiles(questionnaire, {
      programId: selected, index: questionFileIndex,
      rpc: (name, args) => supabase.rpc(name, args), download: downloadFormBytes
    });
    const library = root.querySelector('[data-library]');
    if (library) mountLibrary(library, {
      rows: rows.filter(r=>!isHiddenTenderProgram(r)), esc, programId: tab === 'documents' ? '' : selected,
      rpc: (name, args) => supabase.rpc(name, args), download: downloadFormBytes
    });
    setStatus(statusMessage || (get()?.kind === 'program' ? 'נשמר' : ''), statusTone);
    root.querySelectorAll('[data-question-card]').forEach((card) => {
      const key = questionKey();
      card.ontoggle = () => {
        if (!card.isConnected) return;
        const open = openQuestionCards.get(key) || new Set();
        const index = Number(card.dataset.questionCard);
        if (card.open) open.add(index);
        else open.delete(index);
        openQuestionCards.set(key, open);
      };
    });
    const draft = get()?.payload?.knowledge_entry_draft;
    if (draft && root.querySelector('[data-add-knowledge-form]')) {
      const form = root.querySelector('[data-add-knowledge-form]');
      for (const [name, value] of Object.entries(draft)) {
        if (!/^data-k-[a-z-]+$/.test(name)) continue;
        const element = form.querySelector(`[${name}]`);
        if (element) element.value = value;
      }
    }
    if (saveConflict) showConflictNotice();
    if (dirty && !saveConflict) scheduleAutosave();
  }

  function scheduleAutosave() {
    dirty = true;
    editVersion += 1;
    setStatus('שינויים טרם נשמרו', 'warn');
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => { if (dirty && root.isConnected) void saveQuestionBeforeNavigation(); }, 900);
  }

  function readCurrentAnswerValue(answerIndex = questionIndex) {
    const block = root.querySelector(`[data-answer-block="${Number(answerIndex)}"]`);
    const scope = block || root;
    const choice = scope.querySelector('[data-q-choice]:checked');
    const multi = [...scope.querySelectorAll('[data-q-multi]:checked')].map((x) => x.value);
    const text = scope.querySelector('[data-q-text]');
    const extra = scope.querySelector('[data-q-extra]');
    if (scope.querySelector('[data-q-multi]')) return { answer: multi, answer_extra: '' };
    if (choice && extra) return { answer: choice.value, answer_extra: extra.closest('[data-q-detail-on-yes]')?.hidden ? '' : extra.value };
    if (choice) return { answer: choice.value, answer_extra: '' };
    if (scope.querySelector('[data-q-choice]')) return { answer: '', answer_extra: extra?.value || '' };
    if (text) return { answer: text.value, answer_extra: '' };
    return null;
  }

  function parseDocScope(scopeKey) {
    const parts = String(scopeKey || '').split(':');
    if (parts[0] === 'admin') return { kind: 'admin', id: parts[1], field: null };
    if (parts[0] === 'program') return { kind: 'program', id: parts[1], field: parts[2] || 'documents' };
    if (parts[0] === 'operator') return { kind: 'operator', id: parts[1] || selected, field: 'documents' };
    return { kind: parts[0], id: parts[1], field: parts[2] };
  }

  function docMetaForScope(scopeKey) {
    const { kind, id, field } = parseDocScope(scopeKey);
    if (kind === 'admin') {
      const n = Number(id);
      return {
        area: 'administrative',
        section_number: n,
        section_label: `${String(n).padStart(2, '0')} - ${ADMIN_SECTIONS[n - 1] || id}`,
        rule: fileRuleForArea('administrative', n)
      };
    }
    if (kind === 'program') {
      const program = rows.find((r) => r.id === id) || (get()?.id === id ? get() : null);
      return {
        area: field === 'recommendations_documents' ? 'recommendations'
          : field === 'experience_documents' ? 'experience'
            : field === 'syllabus_documents' ? 'syllabus'
              : field === 'documents' ? 'evidence' : 'program',
        field,
        program_id: program?.id,
        program_title: program?.title,
        recommendations_folder: RECOMMENDATION_FOLDER_BY_PROGRAM[program?.id] || program?.payload?.recommendations_folder_name,
        rule: fileRuleForArea(
          field === 'recommendations_documents' ? 'recommendations'
            : field === 'syllabus_documents' ? 'syllabus'
              : 'program'
        )
      };
    }
    if (kind === 'operator') {
      const operator = rows.find((r) => r.id === id) || get();
      return {
        area: 'operator',
        field: 'documents',
        person_name: operator?.title,
        program_title: operator?.title,
        rule: fileRuleForArea('operator')
      };
    }
    return { area: 'documents', rule: fileRuleForArea('documents') };
  }

  async function saveDocumentsForScope(scopeKey, docs) {
    const list = normalizeDocuments(docs);
    const { kind, id, field } = parseDocScope(scopeKey);
    if (kind === 'admin') {
      const a = administrative();
      if (!a) return false;
      const section = withAdministrativeDocuments(a.payload?.sections?.[id], list);
      return saveViaRpc(a, {
        ...a.payload,
        sections: { ...(a.payload?.sections || {}), [id]: section }
      });
    }
    if (kind === 'program') {
      const row = rows.find((r) => r.id === id);
      if (!row || row.kind !== 'program') return false;
      if (field === 'research_document') {
        const doc = list.at(-1);
        if (!doc?.url) return false;
        return saveViaRpc(row, { ...row.payload, [field]: { name: doc.name, url: doc.url } });
      }
      return saveViaRpc(row, { ...row.payload, [field]: list });
    }
    if (kind === 'operator') {
      const row = rows.find((r) => r.id === id);
      if (!row || row.kind !== 'operator') return false;
      return saveViaRpc(row, { ...row.payload, documents: list });
    }
    return false;
  }

  function currentDocsForScope(scopeKey) {
    const { kind, id, field } = parseDocScope(scopeKey);
    if (kind === 'admin') {
      const section = administrative()?.payload?.sections?.[id] || {};
      return administrativeDocuments(section);
    }
    if (kind === 'program') {
      const row = rows.find((r) => r.id === id);
      if (field === 'research_document') return [];
      return normalizeDocuments(row?.payload?.[field]);
    }
    if (kind === 'operator') {
      const row = rows.find((r) => r.id === id);
      return normalizeDocuments(row?.payload?.documents);
    }
    return [];
  }

  async function handleDocFiles(scopeKey, fileList, { replaceIndex = null } = {}) {
    const files = [...(fileList || [])];
    const administrativeUpload = parseDocScope(scopeKey).kind === 'admin';
    if (!canUseTender() || !files.length || (administrativeUpload && adminUploadPending)) return;
    if (administrativeUpload) adminUploadPending = true;
    try {
      if (!(await saveQuestionBeforeNavigation())) return;
      const meta = docMetaForScope(scopeKey);
      const rule = meta.rule || fileRuleForArea(meta.area, meta.section_number);
      setStatus('מעלה ל־SharePoint...', '');
      let docs = currentDocsForScope(scopeKey);
      const uploaded = [];
      for (const file of files) {
        uploaded.push(await uploadGefenDocument(file, meta, rule));
      }
      if (replaceIndex != null && Number.isInteger(replaceIndex) && docs[replaceIndex]) {
        // The audit history must keep pointing to a recoverable file.
        docs = docs.map((d, i) => (i === replaceIndex ? uploaded[0] : d));
        if (uploaded.length > 1) docs = docs.concat(uploaded.slice(1));
      } else if (rule.multiple === false) {
        docs = uploaded.slice(0, 1);
      } else {
        docs = docs.concat(uploaded);
      }
      if (await saveDocumentsForScope(scopeKey, docs)) {
        toast('המסמך נשמר ב־SharePoint');
        draw();
      }
    } catch (e) {
      setStatus('העלאת המסמך נכשלה. אפשר לנסות שוב.', 'err');
    } finally {
      if (administrativeUpload) adminUploadPending = false;
    }
  }

  function applyAnswerToPayload(row, answerIdx, valueObj) {
    const answers = activeAnswers(row);
    const a = answers[answerIdx];
    if (!a) return null;
    const parts = a.key.split('.');
    const ai = Number(parts[1]);
    const qi = Number(parts[2]);
    const p = structuredClone(row.payload || {});
    p.associations = p.associations || [];
    p.associations[ai] = { ...p.associations[ai], questions: [...(p.associations[ai]?.questions || [])] };
    const q = { ...p.associations[ai].questions[qi] };
    if (valueObj) {
      q.answer = valueObj.answer;
      q.answer_extra = valueObj.answer_extra || '';
    }
    p.associations[ai].questions[qi] = q;
    const nextRow = { ...row, payload: p };
    const map = new Map(buildSubmissionAnswers(nextRow).map((x) => [x.key, x.value]));
    p.final_answers = reconcileFinalAnswers(p.final_answers, map);
    return { payload: p, answer: buildSubmissionAnswers({ ...row, payload: p }).find((x) => x.key === a.key) };
  }

  async function savePersonFormEdits() {
    const changes = new Map();
    for (const element of root.querySelectorAll('[data-person-field]')) {
      const { personId, personIndex, personForm, personField, original } = element.dataset;
      if (element.value === original) continue;
      if (!changes.has(personId)) changes.set(personId, []);
      changes.get(personId).push({
        element, index: Number(personIndex), code: Number(personForm), field: personField, value: element.value
      });
    }
    for (const [id, edits] of changes) {
      const person = rows.find((item) => item.kind === 'operator' && item.id === id);
      if (!person || !(await saveViaRpc(person, editPersonFormPayload(person.payload, edits)))) return false;
      for (const { element, value } of edits) element.dataset.original = value;
    }
    return true;
  }

  async function saveQuestionBeforeNavigation() {
    clearTimeout(autosaveTimer);
    if (!dirty) return await saves.flush();
    if (tab !== 'submission') {
      const row = get();
      if (row?.kind === 'program') {
        if (!(await savePersonFormEdits())) return false;
        if (!(await saveViaRpc(row, collectProgramPayload(row), root.querySelector('.gt-ministry') ? 'ministry' : 'save_payload'))) return false;
        const admin = administrative();
        if (showUnassigned && admin && root.querySelector('[data-k-related]')) return saveViaRpc(admin, collectAdministrativePayload(admin));
        return true;
      }
      if (row?.kind === 'operator') return await saveViaRpc(row, collectOperatorPayload(row));
      if (tab === 'administrative') {
        const admin = administrative();
        if (!admin || !(await saveViaRpc(admin, collectAdministrativePayload(admin)))) return false;
        refreshAdminProgress(admin);
        return true;
      }
      setStatus('יש לשמור את השינויים באזור הנוכחי לפני מעבר', 'warn');
      return false;
    }
    const row = rows.find(r => r.id === submissionId);
    if (!row) return false;
    const payload = collectAnswerEdits(row);
    if (!editedAnswers.size) return false;
    const saved = await saveViaRpc(row, payload, 'set_answers');
    if (saved) editedAnswers.clear();
    return saved;
  }

  function collectAnswerEdits(row) {
    const working = { ...row, payload: structuredClone(row.payload || {}) };
    for (const index of editedAnswers) {
      const applied = applyAnswerToPayload(working, index, readCurrentAnswerValue(index));
      if (applied) working.payload = applied.payload;
    }
    return working.payload;
  }

  function collectOperatorPayload(row) {
    const p = { ...row.payload };
    root.querySelectorAll('[data-field]').forEach((el) => { p[el.dataset.field] = el.value; });
    if (p.cv_attached === 'כן') p.cv_attached = true;
    if (p.cv_attached === 'לא') p.cv_attached = false;
    for (const [prefix, key] of [['pexp', 'person_experience_records'], ['prec', 'person_recommenders']]) {
      if (!root.querySelector(`[data-${prefix}-field]`)) continue;
      const byId = new Map();
      root.querySelectorAll(`[data-${prefix}-id][data-${prefix}-field]`).forEach((el) => {
        const id = el.dataset[`${prefix}Id`];
        if (!byId.has(id)) byId.set(id, { id });
        byId.get(id)[el.dataset[`${prefix}Field`]] = el.value;
      });
      p[key] = mergeEditedRecords(p[key], [...byId.values()]);
    }
    return p;
  }

  function collectAdministrativePayload(row) {
    const sections = structuredClone(row.payload?.sections || {});
    root.querySelectorAll('[data-admin-panel]').forEach((panel) => {
      const n = panel.dataset.adminPanel;
      const section = { ...sections[n] };
      panel.querySelectorAll('[data-a]').forEach((el) => { section[el.dataset.a] = el.value; });
      sections[n] = section;
    });
    const payload = { ...row.payload, sections };
    if (showUnassigned && root.querySelector('[data-k-related]')) {
      const edits = relatedEdits(payload.unassigned_knowledge_items);
      payload.unassigned_knowledge_items = (payload.unassigned_knowledge_items || []).map((item) => edits.has(item.id) ? { ...item, related_questions: edits.get(item.id) } : item);
    }
    return payload;
  }

  function openWorkDialog(title, body, { variant = '', subtitle = '' } = {}) {
    root.querySelectorAll('dialog.gt-work-dialog').forEach((dialog) => dialog.remove());
    const dialog = document.createElement('dialog');
    dialog.className = 'gt-work-dialog gt';
    if (variant) dialog.dataset.dialogVariant = variant;
    dialog.dir = 'rtl';
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = `<header class="gt-dialog-header"><div><h2>${esc(title)}</h2>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>
      <button type="button" data-dialog-close aria-label="סגירה" title="סגירה">×</button></header>
      <div class="gt-dialog-body">${body}</div>`;
    root.appendChild(dialog);
    dialog.querySelector('[data-dialog-close]').onclick = () => dialog.close();
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.showModal();
    return dialog;
  }

  async function openChatImport(trigger) {
    if (trigger.disabled || !canUseTender()) return;
    trigger.disabled = true;
    try {
      if (!(await saveQuestionBeforeNavigation())) return;
    } finally {
      trigger.disabled = false;
    }
    if (root.querySelector('#gt-chat-import-input')) return;
    const fromDossier = get()?.kind === 'program';
    const dialog = openWorkDialog('קליטה מ־ChatGPT', `
      <label for="gt-chat-import-input">${fromDossier ? 'מקבץ JSON לתוכנית אחת' : 'מקבץ JSON לתוכנית אחת או לכמה תוכניות'}</label>
      ${fromDossier ? '<p>אפשר להדביק גם מקבץ לכמה תוכניות.</p>' : ''}
      <textarea id="gt-chat-import-input" class="gt-ta--long" rows="6" dir="ltr" maxlength="500000"></textarea>
      <div class="gt-toolbar">
        <button type="button" data-import-copy-format>העתקת הנחיות ל־ChatGPT</button>
        <button type="button" class="gt-btn--primary" data-import-review>בדיקה והשוואה</button>
      </div>
      <p data-import-status role="status" aria-live="polite"></p>
      <progress aria-label="התקדמות שמירת התוכניות" hidden></progress>
      <div class="gt-panel" data-import-summary hidden>
        <p data-import-totals></p>
        <div data-import-finish-action hidden>
          <button type="button" class="gt-btn--primary" data-import-finish>סיום וחזרה לרשימת התוכניות</button>
        </div>
      </div>
      <div data-import-comparison></div>
      <div data-import-results></div>`);
    const input = dialog.querySelector('textarea');
    const status = dialog.querySelector('[data-import-status]');
    const comparison = dialog.querySelector('[data-import-comparison]');
    const review = dialog.querySelector('[data-import-review]');
    const copy = dialog.querySelector('[data-import-copy-format]');
    let working = false;
    const selectedProgram = rows.find((row) => row.id === selected && row.kind === 'program');
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(chatImportInstructions(selectedProgram));
        status.textContent = 'ההנחיות הועתקו.';
      } catch {
        status.textContent = 'לא ניתן היה להעתיק את ההנחיות.';
      }
    };
    dialog.addEventListener('cancel', (event) => { if (working) event.preventDefault(); });
    const lock = (state) => {
      working = state;
      input.disabled = review.disabled = copy.disabled = state;
      dialog.querySelector('[data-dialog-close]').disabled = state;
    };
    const renderValue = ({ value, extra }) => {
      const rendered = Array.isArray(value) && value.some((item) => typeof item === 'object')
        ? JSON.stringify(value, null, 2) : Array.isArray(value) ? value.join(' · ') : String(value ?? '');
      return esc([rendered, extra].filter(Boolean).join('\n') || '—');
    };
    const progress = dialog.querySelector('progress');
    const results = dialog.querySelector('[data-import-results]');
    const summary = dialog.querySelector('[data-import-summary]');
    const finishAction = dialog.querySelector('[data-import-finish-action]');
    const totals = dialog.querySelector('[data-import-totals]');
    const finish = dialog.querySelector('[data-import-finish]');
    let batch = false;
    let jobs = [];
    let changed = false;
    let completionMessage = '';
    const readProgram = (id) => supabase.from(TABLE).select('*').eq('id', id).single();
    const eligible = (entry) => !entry.error && !entry.unchanged;
    const showCompletion = () => {
      const updated = jobs.filter((job) => job.savedFields);
      const fields = updated.reduce((count, job) => count + job.savedFields, 0);
      const errors = jobs.reduce((count, job) => count
        + (job.invalid || job.retry || job.saveFailed ? 1 : 0)
        + (job.rejectedFields?.size || 0), 0);
      const incomplete = jobs.some((job) => job.invalid || job.retry || job.saveFailed);
      completionMessage = incomplete
        ? updated.length ? 'הקליטה הושלמה חלקית' : 'הקליטה נכשלה'
        : 'הקליטה הושלמה בהצלחה';
      summary.hidden = false;
      const heading = document.createElement('strong');
      heading.textContent = completionMessage;
      status.replaceChildren(heading);
      totals.textContent = `תוכניות שעודכנו ${updated.length} · שדות שנשמרו ${fields} · שגיאות ${errors}`;
      finishAction.hidden = incomplete || !updated.length;
      if (!finishAction.hidden) finish.focus();
    };
    finish.onclick = async () => {
      if (working || finishAction.hidden) return;
      lock(true);
      finish.disabled = true;
      status.textContent = 'מרענן את רשימת התוכניות…';
      try {
        await loadTenderRows();
        rememberDossier();
        selected = '';
        tab = 'program';
        changed = false;
        dialog.close();
        setStatus(`${completionMessage} · ${totals.textContent}`, 'ok');
        draw();
        root.querySelector('[data-chat-import]')?.focus();
      } catch {
        status.textContent = 'השינויים נשמרו. רענון הרשימה נכשל, אפשר לנסות שוב.';
      } finally {
        finish.disabled = false;
        lock(false);
      }
    };
    const showResults = () => {
      results.innerHTML = jobs.some((job) => job.result) ? `<h3>תוצאות הקליטה</h3>
        <ul>${jobs.filter((job) => job.result).map((job) =>
          `<li>${esc(job.label)} · ${esc(job.result)}</li>`).join('')}</ul>
        <button type="button" data-import-retry ${jobs.some((job) => job.retry) && !working ? '' : 'disabled'}>בדיקה מחדש של התוכניות שנכשלו</button>` : '';
      const retry = results.querySelector('[data-import-retry]');
      if (retry) retry.onclick = () => prepare(jobs.filter((job) => job.retry));
    };
    const showComparison = (targets) => {
      const ready = targets.filter((job) => job.plan);
      comparison.innerHTML = `
        <div class="gt-toolbar">
          <button type="button" data-select-import>בחירת כל השינויים התקינים</button>
          <button type="button" class="gt-btn--primary" data-save-import disabled>אישור ושמירת הנבחרים</button>
        </div>
        ${targets.map((job) => `<section class="gt-panel" data-import-program="${jobs.indexOf(job)}">
          <h3>${esc(job.label)}${job.plan ? ` · גרסה ${esc(job.plan.revision)}` : ''}</h3>
          ${job.plan ? `<label><input type="checkbox" data-import-program-check> בחירת התוכנית</label>
            <div class="gt-overflow gt-overflow--natural"><table class="gt-table">
              <thead><tr><th scope="col">בחירה</th><th scope="col">שדה</th><th scope="col">ערך קיים</th><th scope="col">ערך מוצע</th></tr></thead>
              <tbody>${job.entries.map((entry, index) => `<tr>
                <td>${eligible(entry) ? `<input type="checkbox" data-import-index="${index}" aria-label="אישור ${esc(entry.label)}">` : '—'}</td>
                <th scope="row">${esc(entry.label)}</th>
                ${entry.error ? `<td colspan="2">${esc(entry.error)}</td>` : `<td class="gt-import-value" dir="auto">${renderValue(entry.before)}</td>
                  <td class="gt-import-value" dir="auto">${entry.unchanged ? 'ללא שינוי' : renderValue(entry.previewAfter || entry.after)}</td>`}
              </tr>`).join('')}</tbody>
            </table></div>` : `<p>${esc(job.result)}</p>`}
        </section>`).join('')}`;
      const save = comparison.querySelector('[data-save-import]');
      const selectAll = comparison.querySelector('[data-select-import]');
      const groups = ready.map((job) => {
        const section = comparison.querySelector(`[data-import-program="${jobs.indexOf(job)}"]`);
        return { job, group: section.querySelector('[data-import-program-check]'), fields: [...section.querySelectorAll('[data-import-index]')] };
      });
      const refreshSelection = () => {
        for (const { group, fields } of groups) {
          const count = fields.filter((field) => field.checked).length;
          group.disabled = !fields.length;
          group.checked = Boolean(count && count === fields.length);
          group.indeterminate = count > 0 && count < fields.length;
        }
        save.disabled = !groups.some(({ fields }) => fields.some((field) => field.checked));
      };
      for (const { group, fields } of groups) {
        group.onchange = () => { fields.forEach((field) => { field.checked = group.checked; }); refreshSelection(); };
        fields.forEach((field) => { field.onchange = refreshSelection; });
      }
      selectAll.disabled = !groups.some(({ fields }) => fields.length);
      selectAll.onclick = () => {
        groups.forEach(({ fields }) => fields.forEach((field) => { field.checked = true; }));
        refreshSelection();
      };
      refreshSelection();
      save.onclick = () => saveSelected(groups.map(({ job, fields }) => ({
        job, entries: fields.filter((field) => field.checked).map((field) => job.entries[Number(field.dataset.importIndex)])
      })).filter(({ entries }) => entries.length));
    };

    async function prepare(targets) {
      if (working) return;
      lock(true);
      comparison.replaceChildren();
      showResults();
      try {
        for (const [index, job] of targets.entries()) {
          if (!job.row || job.invalid) continue;
          status.textContent = `טוען גרסאות עדכניות · ${index + 1}/${targets.length}`;
          job.plan = null;
          try {
            const { data: remote, error } = await readProgram(job.row.id);
            if (error || !remote) throw new Error('לא ניתן לקרוא את הרשומה העדכנית מ־Supabase.');
            job.plan = prepareChatImportPacket(job.packet, remote);
            job.entries = job.plan.entries.filter((entry) => !job.selection || job.selection.has(entry.selectionId)
              || (entry.error && !entry.key && job.selectedSources.has(entry.sourceIndex)));
            job.rejectedFields ??= new Set();
            for (const entry of job.entries) {
              if (entry.error) job.rejectedFields.add(JSON.stringify([entry.sourceIndex, entry.label]));
            }
            job.retry = false;
            if (job.saveFailed && job.entries.length && job.entries.every((entry) => !entry.error && entry.unchanged)) {
              job.saveFailed = false;
            }
            job.result = job.entries.some(eligible) ? '' : job.entries.some((entry) => entry.error)
              ? 'אין שינויים זמינים לאישור. שגיאות מוצגות בהשוואה.' : 'אין שינויים לשמירה בגרסה העדכנית.';
          } catch (failure) {
            job.retry = true;
            job.result = failure.message || 'לא ניתן להכין השוואה.';
          }
        }
        status.textContent = `${targets.length} תוכניות בהשוואה · ${targets.reduce((sum, job) => sum + (job.plan ? job.entries.filter(eligible).length : 0), 0)} שינויים זמינים לאישור`;
        showComparison(targets);
        if (batch && !summary.hidden && !targets.some((job) => job.entries?.some(eligible) && job.plan)) {
          showCompletion();
        }
      } finally {
        lock(false);
        showResults();
      }
    }

    async function saveSelected(targets) {
      if (working || !canUseTender() || !targets.length) return;
      lock(true);
      comparison.querySelector('[data-save-import]').disabled = true;
      comparison.replaceChildren();
      summary.hidden = true;
      finishAction.hidden = true;
      progress.hidden = false;
      progress.max = targets.length;
      progress.value = 0;
      const savingJobs = new Set(targets.map(({ job }) => job));
      for (const job of jobs) {
        if (savingJobs.has(job)) job.result = 'ממתינה לשמירה';
        else if (!job.result) job.result = 'לא נבחרה לשמירה.';
      }
      showResults();
      let savedCount = 0;
      const showProgress = () => {
        status.textContent = `נשמרו ${savedCount} מתוך ${targets.length} תוכניות שנבחרו`;
      };
      showProgress();
      try {
        for (const [index, { job, entries }] of targets.entries()) {
          job.selection = new Set(entries.map((entry) => entry.selectionId));
          job.selectedSources = new Set(entries.map((entry) => entry.sourceIndex));
          const { row: remote, revision } = job.plan;
          let accepted = false;
          try {
            const { data: saved, error } = await supabase.rpc('gefen_tender_2027_import', {
              p_id: remote.id, p_expected_revision: revision, p_payload: applyChatImport(remote.payload, entries)
            });
            if (error) throw error;
            accepted = true;
            const { data: verified, error: readError } = await readProgram(remote.id);
            if (readError || !saved || !verified || Number(verified.revision) !== Number(saved.revision)
              || !verifyChatImport(verified.payload, entries)) throw new Error('verification_failed');
            Object.assign(job.row, verified);
            saves.register(job.row);
            saves.resolveConflict(job.row.id);
            changed = true;
            job.retry = false;
            job.saveFailed = false;
            job.savedFields = entries.length;
            savedCount++;
            const rejected = job.entries.filter((entry) => entry.error);
            job.result = `נשמרו ואומתו ${entries.length} שינויים מול Supabase · גרסה ${verified.revision}`
              + (batch && rejected.length ? ` · שדות שנדחו (${rejected.length}) ${rejected.map((entry) => `${entry.label} — ${entry.error}`).join(' · ')}` : '');
            if (!batch) {
              changed = false;
              dialog.close();
              showDossier(job.row.id);
              setStatus(job.result, 'ok');
              return;
            }
          } catch (failure) {
            job.retry = true;
            job.saveFailed = true;
            job.result = /revision_conflict/.test(failure.message || '') || failure.code === '40001'
              ? 'הרשומה השתנתה מאז ההשוואה. יש לבדוק מחדש ולאשר על סמך הגרסה העדכנית.'
              : accepted ? 'Supabase קיבל את השמירה, אך הקריאה החוזרת לא אימתה אותה. יש לבדוק מחדש.'
                : `השמירה נכשלה. ${failure.message || 'יש לבדוק מחדש לפני ניסיון נוסף.'}`;
          }
          if (batch) showProgress();
          else status.textContent = job.result;
          progress.value = index + 1;
          showResults();
        }
        if (batch) showCompletion();
      } finally {
        progress.hidden = true;
        lock(false);
        showResults();
      }
    }

    input.oninput = () => {
      jobs = [];
      summary.hidden = true;
      finishAction.hidden = true;
      comparison.replaceChildren();
      results.replaceChildren();
      status.textContent = '';
    };
    dialog.addEventListener('close', () => { if (changed) draw(); });
    review.onclick = async () => {
      if (working) return;
      summary.hidden = true;
      finishAction.hidden = true;
      comparison.replaceChildren();
      results.replaceChildren();
      try {
        const parsed = parseChatImport(input.value);
        batch = parsed.batch;
        jobs = parsed.packets.map((item, index) => {
          const packet = batch && item && typeof item === 'object' ? { version: 1, ...item } : item;
          const reference = packet?.program;
          const label = ['string', 'number'].includes(typeof reference) ? String(reference) : `תוכנית ${index + 1}`;
          try {
            const row = resolveChatImportProgram(packet, rows, batch);
            return { packet, row, label: `${row.title} · ${row.payload?.number ?? row.id}` };
          } catch (error) {
            return { label, invalid: true, result: error.message };
          }
        });
        const counts = new Map();
        jobs.forEach(({ row }) => { if (row) counts.set(row.id, (counts.get(row.id) || 0) + 1); });
        for (const job of jobs) {
          if (job.row && counts.get(job.row.id) > 1) {
            job.invalid = true;
            job.result = 'התוכנית מופיעה יותר מפעם אחת. יש לאחד את השינויים לפריט אחד.';
          }
        }
        await prepare(jobs);
      } catch (failure) {
        status.textContent = failure.message || 'לא ניתן להכין השוואה.';
      }
    };
  }

  async function compareConflict() {
    if (!saveConflict) return;
    const row = rows.find((item) => item.id === saveConflict.id);
    if (!row) return;
    const { data: remote, error } = await supabase.from(TABLE).select('*').eq('id', row.id).single();
    if (error) { setStatus(`לא ניתן לטעון את הגרסה העדכנית.`, 'err'); return; }
    // Capture the latest visible draft, including typing after the failing request.
    const visibleDraft = tab === 'submission'
      ? collectAnswerEdits(row)
      : row.kind === 'program' ? collectProgramPayload(row)
        : row.kind === 'operator' ? collectOperatorPayload(row) : collectAdministrativePayload(row);
    const local = structuredClone(saveConflict.local);
    for (const key of Object.keys(visibleDraft)) {
      if (JSON.stringify(visibleDraft[key]) !== JSON.stringify(saveConflict.base[key])) local[key] = visibleDraft[key];
    }
    const comparison = compareDraft(saveConflict.base, local, remote.payload);
    const dialog = openWorkDialog('השוואת שינויים מקבילים',
      `<p>הטיוטה נשמרת במסך. אזורים שונים יתמזגו; לכל אזור שמתנגש יש לבחור איזו גרסה לשמור.</p>
      ${comparison.conflicts.map((entry, i) => `<fieldset><legend>${historyAreaLabel(entry.key)}</legend><div class="gt-grid-2">
        <div><strong>הטיוטה שלי</strong>${historyValue(entry.local, entry.key, esc, personNames())}</div>
        <div><strong>הגרסה העדכנית</strong>${historyValue(entry.remote, entry.key, esc, personNames())}</div></div>
        <label>בחירה <select data-conflict-choice="${i}"><option value="">יש לבחור</option><option value="local">הטיוטה שלי</option><option value="remote">הגרסה העדכנית</option></select></label></fieldset>`).join('') || '<p>לא נמצאו אזורים מתנגשים. אפשר למזג את שני העדכונים.</p>'}
      <button type="button" data-conflict-apply>שמירת הגרסה המשולבת</button>`);
    dialog.querySelector('[data-conflict-apply]').onclick = async () => {
      for (let i = 0; i < comparison.conflicts.length; i++) {
        const choice = dialog.querySelector(`[data-conflict-choice="${i}"]`).value;
        if (!choice) return toast('יש לבחור גרסה לכל אזור מתנגש');
        const entry = comparison.conflicts[i];
        const source = choice === 'local' ? local : remote.payload;
        if (Object.hasOwn(source, entry.key)) comparison.merged[entry.key] = structuredClone(source[entry.key]);
        else delete comparison.merged[entry.key];
      }
      if (!window.confirm('לשמור את הגרסה המשולבת שנבחרה?')) return;
      // The RPC still checks this remote revision, so another edit is not lost.
      Object.assign(row, remote);
      saves.register(row);
      saves.resolveConflict(row.id);
      if (await saveViaRpc(row, comparison.merged)) {
        saveConflict = null;
        editedAnswers.clear();
        dialog.close();
        draw();
      }
    };
  }

  function personNames() {
    return new Map(rows.filter((item) => item.kind === 'operator').map((item) => [item.id, item.title]));
  }

  async function openHistory() {
    if (!(await saveQuestionBeforeNavigation())) return;
    const row = get();
    if (!row) return;
    const dialog = openWorkDialog('היסטוריית שינויים ושחזור', '<div data-history-rows role="status">טוען…</div>');
    const holder = dialog.querySelector('[data-history-rows]');
    const data = [];
    const pageSize = 100;
    while (dialog.open) {
      const { data: page, error } = await supabase.from('gefen_tender_2027_history')
        .select('id,area,previous_value,next_value,changed_at,changed_by')
        .eq('record_id', row.id)
        .order('changed_at', { ascending: false }).order('id', { ascending: false })
        .range(data.length, data.length + pageSize - 1);
      if (error) {
        holder.textContent = 'טעינת ההיסטוריה נכשלה. אפשר לפתוח אותה שוב.';
        return;
      }
      data.push(...page);
      if (page.length < pageSize) break;
    }
    if (!dialog.open) return;
    const actorIds = [...new Set(data.map((entry) => entry.changed_by).filter(Boolean))];
    const actors = new Map();
    if (actorIds.length && actorIds.every((id) => /^[\da-f-]{36}$/i.test(id))) {
      try {
        const { data: users } = await supabase.rpc('gefen_tender_2027_history_actors', {
          p_record_id: row.id, p_actor_ids: actorIds
        });
        for (const user of users || []) actors.set(user.auth_user_id, user.full_name || user.name);
      } catch {
        // History remains available if the directory cannot be loaded.
      }
    }
    const names = personNames();
    const display = (value, area) => {
      if (Array.isArray(value) && !value.length) return '—';
      const full = historyValue(value, area, esc, names);
      return typeof value === 'object' && value !== null || typeof value === 'string' && value.length > 90
        ? `<details><summary>הצגת הערך</summary><div class="gt-history-text">${full}</div></details>`
        : `<span class="gt-history-text">${full}</span>`;
    };
    holder.innerHTML = data.length ? `<div class="gt-overflow"><table class="gt-table gt-history-table">
      <thead><tr><th>תאריך</th><th>משתמש</th><th>שדה</th><th>ערך קודם</th><th>ערך חדש</th><th>פעולה</th></tr></thead>
      <tbody>${data.map((entry) => {
        const changes = historyChanges(entry.area, entry.previous_value, entry.next_value);
        const actor = actors.get(entry.changed_by) || (state.user?.auth_user_id && state.user.auth_user_id === entry.changed_by
          ? state.user.full_name || state.user.name : '') || 'שם לא זמין';
        return changes.map(({ label, previous, next }, i) => `<tr>
          ${i === 0 ? `<td rowspan="${changes.length}">${esc(fmtDate(entry.changed_at))}</td><td rowspan="${changes.length}">${esc(actor)}</td>` : ''}
          <th scope="row">${esc(label)}</th><td>${display(previous, entry.area)}</td><td>${display(next, entry.area)}</td>
          ${i === 0 ? `<td rowspan="${changes.length}"><button type="button" data-restore-history="${esc(entry.id)}" data-history-label="${esc(historyAreaLabel(entry.area))}">שחזור</button></td>` : ''}
        </tr>`).join('');
      }).join('')}</tbody></table></div>` : '<p>אין שינויים להצגה.</p>';
    holder.querySelectorAll('[data-restore-history]').forEach((button) => {
      button.onclick = async () => {
        if (!window.confirm(`לשחזר את הערכים הקודמים באזור ״${button.dataset.historyLabel}״?`)) return;
        button.disabled = true;
        const result = await supabase.rpc('gefen_tender_2027_restore_history', {
          p_history_id: button.dataset.restoreHistory, p_expected_revision: row.revision
        });
        if (result.error) {
          holder.prepend(Object.assign(document.createElement('p'), { textContent: 'השחזור נכשל. אפשר לרענן ולנסות שוב.' }));
          button.disabled = false;
          return;
        }
        Object.assign(row, result.data);
        saves.register(row);
        dialog.close();
        draw();
      };
    });
  }

  async function officialFormBytes(code, row) {
    if ([159,160,174].includes(code)) {
      const { currentExcel } = await import('../gefen-tender/ministry-export.js');
      return currentExcel(code, row, rows, async name => {
        const response = await fetch('./gefen-2027/' + name);
        if (!response.ok) throw new Error('טעינת התבנית נכשלה');
        return new Uint8Array(await response.arrayBuffer());
      });
    }
    const stored = administrative()?.payload?.excel_templates?.[code];
    if (!stored?.base64) throw new Error('חסר קובץ מקור לטופס ' + code);
    const bytes = Uint8Array.from(atob(stored.base64), char => char.charCodeAt(0));
    const XLSX = await import('xlsx');
    const values = rowsForForm(code, row, rows.filter(item => item.kind === 'operator'));
    if (code === 151 && !values.length) {
      validateOfficialTemplate(XLSX, bytes, code);
      return bytes;
    }
    // Form 151 is the verified legacy 18-row layout. Never overwrite its distinct learner/educator cells with the new 19-criterion combined answers.
    return fillOfficialFormFile(XLSX, bytes, code, values);
  }

  function downloadFormBytes(bytes, filename, mime) {
    const url = URL.createObjectURL(new Blob([bytes], {type:mime}));
    const anchor = Object.assign(document.createElement('a'), {href:url,download:filename});
    anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  async function openExportDialog() {
    if (!(await saveQuestionBeforeNavigation())) return;
    const programId = tab === 'documents' ? exportProgramId : tab === 'submission' ? submissionId : selected;
    const row = rows.find((item) => item.kind === 'program' && item.id === programId);
    if (!row || row.kind !== 'program') { setStatus('יש לבחור תוכנית להפקה.', 'warn'); return; }
    const requiredAssocs = activeAssociations(row);
    const forms = EXCEL_FORMS.filter((form) => form.code !== 151 && requiredAssocs.some((association) =>
      !form.requiresBasket || Number(association.code) === form.requiresBasket));
    const questionnaires = questionnaireAssociations(row).filter(a => requiredAssocs.some(x=>+x.code===+a.code));
    const preferredCode = selected === row.id && questionnaires.some((item) => Number(item.code) === submissionCode)
      ? submissionCode : Number((questionnaires.find(needsSubmission) || questionnaires[0])?.code);
    const dialog = openWorkDialog('הפקת מסמכים', `${forms.length ? '<div class="gt-toolbar"><button type="button" class="gt-btn--primary" data-export-all-official>הורדת כל טופסי החובה (ZIP)</button></div>' : ''}<div class="gt-overflow"><table class="gt-table gt-export-table">
      <thead><tr><th>טופס</th><th>מצב</th><th>פעולה</th></tr></thead><tbody>
      ${forms.map((form) => {
        const availability = formPreparation(administrative()?.payload?.excel_templates?.[form.code]);
        return `<tr><th scope="row">${form.code} · ${esc(form.title)}</th><td>${availability.status}</td><td>
          <button type="button" data-export-official="${form.code}"${availability.ready ? '' : ' disabled'}>הפקת טופס</button>
          ${availability.ready ? '' : `<details class="gt-export-help"><summary>מה נדרש?</summary>
            <p>${availability.action}</p><button type="button" data-tab="documents">מסמכים ותבניות</button>
            <a href="${esc(officialTemplateLink(form))}" target="_blank" rel="noopener noreferrer">טופס מקור</a>
          </details>`}
        </td></tr>`;
      }).join('')}
      <tr><th scope="row">תשובות לשאלון</th><td>${questionnaires.length ? `<label>תת סל <select data-export-code>${scopeOptions(questionnaires, preferredCode)}</select></label>` : requiredAssocs.length ? 'שאלון טרם הוזן' : '—'}</td>
        <td><button type="button" data-export-selected-answers${questionnaires.length ? '' : ' disabled'}>הורדה</button></td></tr>
      </tbody></table></div>
      ${questionnaires.some((item) => Number(item.code) === BASKET_114) ? '<p><button type="button" data-export-package-114>הורדת תיק טיוטה לסל 114 (ZIP)</button></p>' : ''}
      <details class="gt-details"><summary>גיליון עזר לעבודה</summary>
        <button type="button" data-export-data-package>הורדת גיליון עזר</button></details><p data-export-error role="alert"></p>`, { variant: 'export' });
    dialog.onclick = async (event) => {
      const button = event.target.closest('[data-export-all-official],[data-export-official],[data-export-selected-answers],[data-export-data-package],[data-export-package-114]');
      if (!button) return;
      button.disabled = true;
      try {
        if (button.matches('[data-export-all-official]')) {
          const { zipSync } = await import('fflate');
          const files = {};
          for (const form of forms) {
            files[`form-${form.code}-${row.payload.number || row.id}.xlsx`] = await officialFormBytes(form.code,row);
          }
          const XLSX = await import('xlsx');
          const evidence = questionDocumentsWorkbook(XLSX, row);
          if (evidence) files['question-documents.xlsx'] = new Uint8Array(XLSX.write(evidence, { bookType: 'xlsx', type: 'array' }));
          downloadFormBytes(zipSync(files), `gefen-forms-${row.payload.number || row.id}.zip`, 'application/zip');
        } else if (button.matches('[data-export-official]')) {
          const code = Number(button.dataset.exportOfficial);
          downloadFormBytes(await officialFormBytes(code,row), `form-${code}-${row.payload.number || row.id}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        } else if (button.matches('[data-export-package-114]')) {
          const XLSX = await import('xlsx');
          downloadFormBytes(await exportDraftPackage114(XLSX, row, rows),
            `gefen-114-draft-${row.payload.number || row.id}.zip`, 'application/zip');
        } else if (button.matches('[data-export-selected-answers]')) {
          const code = Number(dialog.querySelector('[data-export-code]').value);
          const XLSX = await import('xlsx');
          const wb = await exportApprovedAnswersWorkbook(XLSX, row, code);
          downloadWorkbook(XLSX, wb, `gefen-${code}-${row.id}.xlsx`);
        } else {
          const XLSX = await import('xlsx');
          const { wb } = await exportOfficialFormPackage(XLSX, row, rows);
          downloadWorkbook(XLSX, wb, `gefen-data-package-${row.id}.xlsx`);
        }
      } catch (error) {
        dialog.querySelector('[data-export-error]').textContent = error.message || 'ההפקה נכשלה.';
      } finally {
        button.disabled = false;
      }
    };
  }

  function questionKey(id = submissionId, code = submissionCode) {
    return `${id}:${code}`;
  }

  function rememberDossier() {
    if (get()?.kind !== 'program') return;
    dossierByProgram.set(selected, { area: programSub, code: submissionCode, stem: stemMode });
    if (tab === 'submission') questionState.set(questionKey(), { questionIndex, questionView });
  }

  function showDossier(id, area, code, stem = false) {
    rememberDossier();
    const row = rows.find((item) => item.id === id && item.kind === 'program' && !isHiddenTenderProgram(item));
    if (!row) return;
    const saved = dossierByProgram.get(id);
    if (selected !== id) {
      statusMessage = '';
      statusTone = '';
      syllabusEditMode = false;
      syllabusSourceOpen = false;
      knowledgeFillProposals = null;
    }
    selected = id;
    programSub = area || 'details';
    if (programSub === 'details') mainSection = 'details';
    if (['questionnaires','ministry','baskets','frames','stem'].includes(programSub)) {
      mainSection = stem || area === 'stem' || Number(code) === 706 ? 'stem'
        : area === 'frames' || Number(code) >= 700 ? 'frames' : 'baskets';
      const allowed = preparationCodes(row).filter(c=>codes.includes(c)).filter(c => mainSection === 'frames' ? c >= 700 : c < 700);
      ministryCode = mainSection === 'stem' ? (allowed.some(c=>c===105||c===114) ? 'stem' : null) : allowed.includes(Number(code)) ? Number(code) : allowed[0] || null;
      programSub = 'ministry';
    }
    stemMode = false;
    tab = 'program';
    submissionId = id;
    submissionCode = stemMode ? 706 : code ?? saved?.code ?? defaultSubmissionCode(row);
    ({ questionIndex = 0, questionView = 'single' } = questionState.get(questionKey()) || {});
    draw();
  }

  root.onclick = async (ev) => {
    const treatment = ev.target.closest('[data-list-treatment]');
    if (treatment) {
      const value = treatment.dataset.listTreatment;
      if (!treatmentTypes.includes(value)) return;
      listTreatment = listTreatment===value ? '' : value;
      archive = false;
      rightsOnly = listTreatment==='עדכון אישור';
      listBasket = '';
      draw();
      root.querySelectorAll('[data-list-treatment]').forEach(button=>{
        if (button.dataset.listTreatment===value) button.focus({preventScroll:true});
      });
      return;
    }
    const portalDone = ev.target.closest('[data-portal-done]');
    if (portalDone) {
      const row = rows.find(r=>r.id===portalDone.dataset.portalDone);
      if (!row || !isAdmin() || busy) return;
      const done = row.payload.portal_completed_2027 !== true;
      portalDone.disabled = true;
      if (await saveViaRpc(row,{...row.payload,portal_completed_2027:done,portal_completed_at_2027:done?new Date().toISOString():null})) draw();
      else portalDone.disabled = false;
      return;
    }
    const lockToggle = ev.target.closest('[data-decision-lock]');
    if (lockToggle) {
      const row = rows.find(r=>r.id===lockToggle.dataset.decisionLock);
      if (!row || !isAdmin() || busy) return;
      const locked = isDecisionLocked(row);
      if (!locked && !canLockDecision(row)) return;
      if (locked && !window.confirm('לפתוח את ההחלטה לעריכה?')) return;
      lockToggle.disabled=true;
      if (await saveViaRpc(row,setDecisionLock(row,!locked))) draw();
      else lockToggle.disabled=false;
      return;
    }
    const listView = ev.target.closest('[data-list-view]');
    if (listView) {
      archive = listView.dataset.listView === 'archive';
      rightsOnly = listView.dataset.listView === 'rights';
      listTreatment = '';
      listBasket = '';
      draw();
      return;
    }
    const jump = ev.target.closest('[data-jump]');
    if (jump) {
      const box = root.querySelector(`[data-ministry-id="${CSS.escape(jump.dataset.jump)}"]`);
      if (box) {
        box.hidden = false;
        box.open = true;
        box.querySelector('summary').focus();
        box.scrollIntoView({ block: 'center' });
      }
      return;
    }
    const addBasket = ev.target.closest('[data-add-current-basket]');
    if (addBasket) {
      const row = get();
      const code = Number(addBasket.dataset.addCurrentBasket);
      if (!row || !isAdmin() || isDecisionLocked(row) || !isPreparationProgram(row) || !codes.includes(code) || busy) return;
      const current = (row.payload.associations || []).find(a=>+a.code===code);
      if (decisionState(current).startsWith('exception_')) return setStatus('יש לנהל את מסלול החריגה בטבלת ההחלטות', 'warn');
      const error = !explicitlySelected(current) && decisionError(rows,row,code,code>=700?'frame':'regular');
      if (error) return setStatus(error,'warn');
      addBasket.disabled = true;
      try {
        if (!(await saveQuestionBeforeNavigation()) || get() !== row) return;
        if (await saveViaRpc(row, explicitSelection(row.payload, code))) showDossier(row.id, mainSection, code);
      } finally { addBasket.disabled = false; }
      return;
    }
    const action = ev.target.closest('[data-ministry]');
    if (action) {
      const row = get();
      const op = action.dataset.ministry;
      const id = action.closest('[data-ministry-id]')?.dataset.ministryId;
      action.disabled = true;
      try {
        if (!(await saveQuestionBeforeNavigation()) || row !== get()) return;
        const q = id && entries(row.payload, ministryCode).find(x => x.id === id);
        if (op === 'copy') {
          await navigator.clipboard.writeText([q.answer, q.extra].filter(Boolean).join('\n'));
          return setStatus('הועתק', 'ok');
        }
        if (op === 'approve') {
          if (q.approved) return setStatus('כבר אושר', 'ok');
          if (!(await saveViaRpc(row, revise(row.payload, q, {}, true), 'ministry'))) return;
        } else if (op.startsWith('code-')) {
          return showDossier(row.id, op === 'code-stem' ? 'stem' : mainSection, Number(op.slice(5)));
        } else if (op !== 'refresh') {
          const { ministryDownload } = await import('../gefen-tender/ministry-export.js');
          return await ministryDownload(op, row, rows, ministryCode, downloadFormBytes);
        }
        draw();
        const current = root.querySelector('[data-ministry-id="' + id + '"]');
        if (current) current.open = true;
      } catch (error) { setStatus(error.message || 'הפעולה נכשלה', 'err'); }
      finally { action.disabled = false; }
      return;
    }
    const gap = ev.target.closest('[data-gap-area]');
    if (gap) {
      if (!(await saveQuestionBeforeNavigation())) return;
      gap.closest('dialog')?.close();
      if (gap.dataset.gapArea === 'administrative') {
        rememberDossier();
        selected = '';
        tab = 'administrative';
        draw();
        return;
      }
      const row = rows.find((item) => item.id === gap.dataset.programId);
      const code = gap.hasAttribute('data-submission-code') ? Number(gap.dataset.submissionCode)
        : row && gap.dataset.gapArea === 'questionnaires' ? defaultSubmissionCode(row) : undefined;
      if (gap.dataset.gapArea === 'questionnaires' && codes.includes(code)) {
        ministryCode = gap.dataset.gapField === 'stem' ? 'stem' : code;
        showDossier(row.id, ministryCode === 'stem' ? 'stem' : 'ministry', code);
      } else showDossier(gap.dataset.programId, gap.dataset.gapArea === 'research' ? 'details' : gap.dataset.gapArea, code, gap.dataset.gapField === 'stem');
      const section = root.querySelector('[data-dossier-section]');
      const target = gap.dataset.gapField === 'summary' ? section?.querySelector('[data-field="summary"]') : section;
      target?.focus();
      return;
    }
    const gapButton = ev.target.closest('[data-program-gaps]');
    if (gapButton) {
      if (!(await saveQuestionBeforeNavigation())) return;
      const row = rows.find((item) => item.id === gapButton.dataset.programGaps);
      if (row) {
        const code = gapButton.hasAttribute('data-submission-code') ? Number(gapButton.dataset.submissionCode) : undefined;
        const association = row.payload?.associations?.find((item) => Number(item.code) === code);
        const readiness = association ? submissionReadiness(row, {...association,submission_selected:true}, rows) : preparationReadiness(row);
        const total = readiness.gaps.length + readiness.reviews.length;
        openWorkDialog(row.title, gapList(row, readiness, code), {
          variant: 'gaps', subtitle: total === 1 ? 'נושא אחד לטיפול' : `${total} נושאים לטיפול`
        });
      }
      return;
    }
    const submissionRow = ev.target.closest('[data-submission-row]');
    if (submissionRow && !ev.target.closest('button, a, input, select')) {
      if (await saveQuestionBeforeNavigation()) {
        showDossier(submissionRow.dataset.submissionRow, 'details');
      }
      return;
    }
    if (isAdmin() && ev.target.closest('[data-return-to-admin]')) {
      if (await saveQuestionBeforeNavigation()) root.closest('[data-gefen-tender-section]')?.querySelector('[data-gefen-tender-back]')?.click();
      return;
    }
    const questionToggle = ev.target.closest('[data-questions-toggle]');
    if (questionToggle) {
      if (!(await saveQuestionBeforeNavigation())) return;
      root.querySelectorAll('[data-question-card]').forEach((card) => { card.open = questionToggle.dataset.questionsToggle === 'open'; });
      return;
    }
    if (ev.target.closest('[data-compare-conflict]')) { await compareConflict(); return; }
    const chatImport = ev.target.closest('[data-chat-import]');
    if (chatImport) { await openChatImport(chatImport); return; }
    if (ev.target.closest('[data-change-history]')) { await openHistory(); return; }
    const directForm = ev.target.closest('[data-direct-form]');
    if (directForm) {
      if (!(await saveQuestionBeforeNavigation())) return;
      const row = tab === 'submission' ? rows.find((item) => item.id === submissionId) : get();
      if (!row || row.kind !== 'program') return;
      directForm.disabled = true;
      try {
        const code = Number(directForm.dataset.directForm);
        downloadFormBytes(await officialFormBytes(code,row), `form-${code}-${row.payload.number || row.id}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      } catch(error) { setStatus(error.message || 'הפקת הטופס נכשלה', 'err'); }
      finally { directForm.disabled = false; }
      return;
    }
    if (ev.target.closest('[data-copy-114]')) {
      if (!(await saveQuestionBeforeNavigation())) return;
      const row = rows.find((item) => item.id === submissionId);
      if (!row || submissionCode !== BASKET_114) return;
      const candidates = copyCandidates114(row.payload);
      if (!candidates.length) return;
      const dialog = openWorkDialog('העתקת תשובות מסל 112', `
        ${candidates.map(({ question, previous, answer, extra }, index) => `
          <div class="gt-panel"><label><input type="checkbox" value="${index}">
          ${esc(question.label)}</label><p>${esc(previous.label)}</p><p>${esc([answer, extra].filter(Boolean).join(' · '))}</p></div>`).join('')}
        <button type="button" data-apply-copy-114>העתקת התשובות שסומנו לסל 114</button>
        <p role="status" data-copy-status></p>`);
      dialog.querySelector('[data-apply-copy-114]').onclick = async (event) => {
        const button = event.currentTarget;
        const chosen = [...dialog.querySelectorAll('input:checked')].map((input) => candidates[Number(input.value)]);
        if (!chosen.length) return;
        const current = rows.find((item) => item.id === row.id);
        const available = new Map(copyCandidates114(current.payload).map((item) => [item.question.id, item]));
        if (chosen.some((item) => {
          const candidate = available.get(item.question.id);
          return !candidate || candidate.answer !== item.answer || candidate.extra !== item.extra;
        })) {
          dialog.querySelector('[data-copy-status]').textContent = 'הנתונים השתנו. יש לפתוח מחדש את חלון ההעתקה.';
          return;
        }
        const selected = new Map(chosen.map((item) => [item.question.id, item]));
        const payload = { ...current.payload, associations: current.payload.associations.map((item) =>
          Number(item.code) === BASKET_114 ? { ...item, questions: item.questions.map((question) => {
            const source = selected.get(question.id);
            return source ? { ...question, answer: source.answer, answer_extra: source.extra } : question;
          }) } : item) };
        button.disabled = true;
        if (await saveViaRpc(current, payload, 'set_answers')) {
          dialog.close();
          draw();
        } else {
          dialog.querySelector('[data-copy-status]').textContent = 'השמירה נכשלה. יש לבדוק את מצב השמירה לפני ניסיון נוסף.';
          button.disabled = false;
        }
      };
      return;
    }
    const initializeStem = ev.target.closest('[data-initialize-stem]');
    if (initializeStem) {
      const row = get();
      if (busy) return;
      initializeStem.disabled = true;
      try {
        if (!(await saveQuestionBeforeNavigation()) || get() !== row) return;
        const payload = stemInitialization(row);
        if (payload && await saveViaRpc(row, payload)) showDossier(row.id, 'questionnaires', 706);
      } finally {
        initializeStem.disabled = false;
      }
      return;
    }
    if (ev.target.closest('[data-export-dialog]')) { await openExportDialog(); return; }
    if (ev.target.closest('dialog') && !ev.target.closest('[data-tab]')) return;
    const t = ev.target.closest('[data-tab],[data-select],[data-person-dossier],[data-list-back],[data-admin-edit],[data-save-admin],[data-program-sub],[data-save-program],[data-save-operator],[data-goto-submission],[data-add-knowledge],[data-toggle-add-knowledge],[data-import-catalog],[data-import-historical],[data-import-knowledge-xlsx],[data-confirm-knowledge-import],[data-cancel-knowledge-import],[data-toggle-unassigned],[data-assign-knowledge],[data-save-k-related],[data-k-open],[data-context-preview],[data-context-preview-close],[data-context-copy],[data-final-copy],[data-final-toggle],[data-save-answer],[data-q-goto],[data-q-missing],[data-upload-template],[data-apply-catalog-112],[data-import-hist-text],[data-doc-pick],[data-doc-link-open],[data-doc-unlink],[data-doc-replace],[data-exp-add],[data-exp-remove],[data-rec-add],[data-rec-remove],[data-syl-add],[data-syl-remove],[data-syl-move],[data-syl-toggle-edit],[data-syl-source-toggle],[data-knowledge-fill],[data-fill-apply-all],[data-fill-apply-selected],[data-fill-cancel],[data-pexp-add],[data-pexp-remove],[data-prec-add],[data-prec-remove],[data-docs-browse],[data-docs-root],[data-open-program-sub],[data-people-add],[data-dossier-toggle],[data-stem-mode],[data-questionnaire-mode],[data-question-view]');
    if (!t) return;
    if (adminUploadPending && t.closest('[data-admin-panel]')) return;
    if (dirty && !(await saveQuestionBeforeNavigation())) return;

    if (t.matches('[data-tab]')) {
      if (!(await saveQuestionBeforeNavigation())) { return; }
      if (!pendingLeave()) return;
      rememberDossier();
      tab = t.dataset.tab;
      returnToProgram = '';
      selected = '';
      draw();
      return;
    }
    if (t.matches('[data-dossier-toggle],[data-stem-mode],[data-questionnaire-mode]')) {
      showDossier(selected, t.dataset.dossierToggle || 'questionnaires', t.hasAttribute('data-questionnaire-mode') ? 706 : undefined, t.hasAttribute('data-stem-mode'));
      return;
    }
    if (t.matches('[data-question-view]')) {
      if (!(await saveQuestionBeforeNavigation())) return;
      questionView = t.dataset.questionView === 'all' ? 'all' : 'single';
      draw();
      return;
    }
    if (t.matches('[data-select]')) {
      if (!(await saveQuestionBeforeNavigation())) return;
      const picked = rows.find((r) => r.id === t.dataset.select);
      if (picked?.kind === 'program') {
        const code = t.dataset.submissionCode;
        showDossier(picked.id, code === '0' ? 'details' : undefined, Number(code) || undefined);
      } else {
        rememberDossier();
        selected = t.dataset.select;
        draw();
      }
      return;
    }
    if (t.matches('[data-person-dossier]')) {
      rememberDossier();
      returnToProgram = selected;
      selected = t.dataset.personDossier;
      tab = 'operator';
      draw();
      return;
    }
    if (t.matches('[data-list-back]')) {
      if (!(await saveQuestionBeforeNavigation())) return;
      if (tab === 'operator' && returnToProgram) {
        const id = returnToProgram;
        returnToProgram = '';
        showDossier(id, 'people');
        return;
      }
      rememberDossier();
      selected = '';
      if (tab === 'submission') tab = 'program';
      draw();
      return;
    }
    if (t.matches('[data-open-program-sub]')) {
      showDossier(t.dataset.programId || selected, t.dataset.openProgramSub);
      return;
    }
    if (t.matches('[data-program-sub]')) {
      showDossier(selected, t.dataset.programSub);
      return;
    }
    if (t.matches('[data-goto-submission]')) {
      if (!(await saveQuestionBeforeNavigation())) return;
      const code = Number(t.dataset.submissionCode);
      if (codes.includes(code)) ministryCode = code;
      showDossier(t.dataset.gotoSubmission, codes.includes(code) ? 'ministry' : 'questionnaires', code);
      return;
    }
    if (t.matches('[data-admin-edit]')) {
      const n = Number(t.dataset.adminEdit);
      adminSection = adminSection === n ? null : n;
      root.querySelectorAll('[data-admin-panel]').forEach((entry) => { entry.hidden = Number(entry.dataset.adminPanel) !== adminSection; });
      root.querySelectorAll('[data-admin-edit]').forEach((button) => { button.setAttribute('aria-expanded', String(Number(button.dataset.adminEdit) === adminSection)); });
      return;
    }
    if (t.matches('[data-doc-pick]')) {
      const input = root.querySelector(`[data-doc-file="${t.dataset.docPick}"]`);
      if (input) {
        delete input.dataset.replaceIndex;
        input.click();
      }
      return;
    }
    if (t.matches('[data-doc-replace]')) {
      const scope = t.dataset.docReplace;
      const input = root.querySelector(`[data-doc-file="${scope}"]`);
      if (input) {
        input.dataset.replaceIndex = t.dataset.docIndex;
        input.click();
      }
      return;
    }
    if (t.matches('[data-doc-unlink]')) {
      const scope = t.dataset.docUnlink;
      const idx = Number(t.dataset.docIndex);
      const docs = currentDocsForScope(scope);
      if (!docs[idx]) return;
      if (parseDocScope(scope).kind === 'admin'
        && !window.confirm(`להסיר את השיוך של ${docs[idx].name || 'המסמך'} לדרישה?`)) return;
      const next = docs.filter((_, i) => i !== idx);
      if (await saveDocumentsForScope(scope, next)) {
        // Unlinking a tender document never deletes the original SharePoint file.
        toast('השיוך הוסר');
        draw();
      }
      return;
    }
    if (t.matches('[data-doc-link-open]')) {
      const scope = t.dataset.docLinkOpen;
      const dialog = openWorkDialog('צירוף אסמכתא', `<form class="gt-evidence-form">
        <label>כתובת המסמך<input type="url" name="url" required autofocus></label>
        <label>שם המסמך (רשות)<input name="name"></label>
        <p data-link-error role="alert" hidden></p>
        <button type="submit" class="gt-btn--primary">צירוף קישור</button>
      </form>`, { variant: 'evidence' });
      dialog.querySelector('form').onsubmit = async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const button = form.querySelector('button');
        const error = form.querySelector('[data-link-error]');
        button.disabled = true;
        error.hidden = true;
        try {
          const fields = new FormData(form);
          const current = currentDocsForScope(scope);
          const linked = parseDocScope(scope).kind === 'admin'
            ? makeAdministrativeLink(fields.get('url'), fields.get('name'), current)
            : makeLinkedDocument(fields.get('url'), fields.get('name'));
          const docs = current.concat(linked);
          if (await saveDocumentsForScope(scope, docs)) {
            dialog.close();
            toast('הקישור שויך');
            draw();
            return;
          }
          error.textContent = 'לא ניתן לשמור את הקישור. אפשר לנסות שוב.';
        } catch (e) {
          error.textContent = e.message;
        } finally {
          button.disabled = false;
        }
        error.hidden = false;
      };
      return;
    }
    if (t.matches('[data-save-admin]')) {
      const a = administrative();
      if (!a) return;
      const n = t.dataset.saveAdmin;
      const panel = root.querySelector(`[data-admin-panel="${n}"]`);
      const section = { ...(a.payload?.sections?.[n] || {}) };
      panel?.querySelectorAll('[data-a]').forEach((el) => { section[el.dataset.a] = el.value; });
      const payload = {
        ...a.payload,
        sections: { ...(a.payload?.sections || {}), [n]: section }
      };
      if (await saveViaRpc(a, payload)) draw();
      return;
    }
    if (t.matches('[data-save-program]')) {
      const row = get();
      if (row && await saveQuestionBeforeNavigation()) draw();
      return;
    }
    if (t.matches('[data-save-operator]')) {
      const row = get();
      if (!row) return;
      const p = collectOperatorPayload(row);
      if (await saveViaRpc(row, p)) draw();
      return;
    }
    if (t.matches('[data-knowledge-fill]')) {
      const row = get();
      if (!row) return;
      const synced = collectProgramPayload(row);
      row.payload = synced;
      knowledgeFillProposals = proposeProgramDetailFills(synced);
      if (!knowledgeFillProposals.length) {
        setStatus('אין הצעות לשדות ריקים על בסיס מאגר הידע', 'warn');
        toast('אין הצעות חדשות');
      }
      draw();
      return;
    }
    if (t.matches('[data-fill-cancel]')) {
      knowledgeFillProposals = null;
      draw();
      return;
    }
    if (t.matches('[data-fill-apply-all], [data-fill-apply-selected]')) {
      const row = get();
      if (!row || !knowledgeFillProposals?.length) return;
      const synced = collectProgramPayload(row);
      let selectedFields = null;
      if (t.matches('[data-fill-apply-selected]')) {
        selectedFields = [...root.querySelectorAll('[data-fill-pick]:checked')].map((el) => el.dataset.fillPick);
      }
      synced.details = applyDetailProposals(synced.details, knowledgeFillProposals, selectedFields);
      row.payload = synced;
      knowledgeFillProposals = null;
      dirty = true;
      toast('ההצעות הוחלו — יש לשמור');
      draw();
      return;
    }
    if (t.matches('[data-syl-toggle-edit]')) {
      const row = get();
      if (syllabusEditMode && row) {
        row.payload = collectProgramPayload(row);
        dirty = true;
      }
      syllabusEditMode = !syllabusEditMode;
      draw();
      return;
    }
    if (t.matches('[data-syl-source-toggle]')) {
      syllabusSourceOpen = !syllabusSourceOpen;
      draw();
      return;
    }
    if (t.matches('[data-pexp-add]')) {
      const row = get();
      if (!row) return;
      const list = normalizePersonExperienceRecords(row.payload?.person_experience_records);
      list.push(emptyPersonExperienceRecord());
      row.payload = { ...row.payload, person_experience_records: list };
      dirty = true;
      draw();
      return;
    }
    if (t.matches('[data-pexp-remove]')) {
      const row = get();
      if (!row) return;
      const id = t.dataset.pexpRemove;
      row.payload = {
        ...row.payload,
        person_experience_records: normalizePersonExperienceRecords(row.payload?.person_experience_records)
          .filter((r) => r.id !== id)
      };
      dirty = true;
      draw();
      return;
    }
    if (t.matches('[data-prec-add]')) {
      const row = get();
      if (!row) return;
      const list = normalizePersonRecommenders(row.payload?.person_recommenders);
      list.push(emptyPersonRecommender());
      row.payload = { ...row.payload, person_recommenders: list };
      dirty = true;
      draw();
      return;
    }
    if (t.matches('[data-prec-remove]')) {
      const row = get();
      if (!row) return;
      const id = t.dataset.precRemove;
      row.payload = {
        ...row.payload,
        person_recommenders: normalizePersonRecommenders(row.payload?.person_recommenders)
          .filter((r) => r.id !== id)
      };
      dirty = true;
      draw();
      return;
    }
    if (t.matches('[data-toggle-add-knowledge]')) {
      const form = root.querySelector('[data-add-knowledge-form]');
      if (form) form.hidden = !form.hidden;
      return;
    }
    if (t.matches('[data-k-open]')) {
      knowledgeOpen = knowledgeOpen === t.dataset.kOpen ? '' : t.dataset.kOpen;
      draw();
      return;
    }
    if (t.matches('[data-add-knowledge]')) {
      const row = get();
      if (!row) return;
      const item = createKnowledgeItem({
        title: root.querySelector('[data-k-title]')?.value,
        type: root.querySelector('[data-k-type]')?.value,
        topic: root.querySelector('[data-k-topic]')?.value,
        original_question: root.querySelector('[data-k-original-q]')?.value,
        content: root.querySelector('[data-k-content]')?.value,
        source: root.querySelector('[data-k-source]')?.value,
        source_url: root.querySelector('[data-k-url]')?.value,
        source_date: root.querySelector('[data-k-date]')?.value,
        notes: root.querySelector('[data-k-notes]')?.value,
        program_id: row.id,
        assignment_status: 'assigned',
        intake_at: new Date().toISOString()
      });
      if (!item.content) { setStatus('נדרש תוכן', 'warn'); return; }
      if (await saveViaRpc(row, { knowledge_items: [item], knowledge_entry_draft: null }, 'append_knowledge')) {
        toast('נשמר');
        draw();
      }
      return;
    }
    if (t.matches('[data-import-catalog]')) {
      const row = get();
      if (!row) return;
      const items = knowledgeFromCatalog(row.payload?.details || {});
      if (!items.length) { setStatus('אין נתוני קטלוג לייבוא', 'warn'); return; }
      if (await saveViaRpc(row, { knowledge_items: items }, 'append_knowledge')) draw();
      return;
    }
    if (t.matches('[data-import-knowledge-xlsx]')) {
      root.querySelector('[data-knowledge-xlsx-file]')?.click();
      return;
    }
    if (t.matches('[data-cancel-knowledge-import]')) {
      importPreview = null;
      draw();
      return;
    }
    if (t.matches('[data-toggle-unassigned]')) {
      showUnassigned = !showUnassigned;
      knowledgeOpen = '';
      draw();
      return;
    }
    if (t.matches('[data-confirm-knowledge-import]')) {
      if (!importPreview) return;
      const admin = administrative();
      if (!admin) { setStatus('חסרה רשומה מנהלית', 'err'); return; }
      // Append assigned groups program-by-program, then unassigned on administrative
      for (const [programId, items] of Object.entries(importPreview.by_program || {})) {
        const prog = rows.find((r) => r.id === programId);
        if (!prog || !items.length) continue;
        const ok = await saveViaRpc(prog, { knowledge_items: items }, 'append_knowledge');
        if (!ok) return;
      }
      if ((importPreview.unassigned || []).length) {
        const mergedUnassigned = appendKnowledgeItems(
          admin.payload?.unassigned_knowledge_items || [],
          importPreview.unassigned
        );
        const payload = { ...admin.payload, unassigned_knowledge_items: mergedUnassigned };
        // Use save_payload so unassigned_knowledge_items persists without touching finals incorrectly
        const ok = await saveViaRpc(admin, payload, 'save_payload');
        if (!ok) return;
      }
      toast(`נקלטו ${importPreview.to_ingest} פריטים`);
      importPreview = null;
      draw();
      return;
    }
    if (t.matches('[data-assign-knowledge]')) {
      const admin = administrative();
      const itemId = t.dataset.assignKnowledge;
      const programId = root.querySelector(`[data-assign-program="${itemId}"]`)?.value;
      if (!admin || !programId) { setStatus('יש לבחור תוכנית', 'warn'); return; }
      const prog = rows.find((r) => r.id === programId);
      if (!prog) return;
      const moved = assignKnowledgeToProgram(
        admin.payload?.unassigned_knowledge_items || [],
        prog.payload?.knowledge_items || [],
        itemId,
        programId
      );
      const item = moved.programItems.find((x) => x.id === itemId);
      if (!item) return;
      if (!(await saveViaRpc(prog, { knowledge_items: [item] }, 'append_knowledge'))) return;
      const adminPayload = { ...admin.payload, unassigned_knowledge_items: moved.unassigned };
      if (!(await saveViaRpc(admin, adminPayload, 'save_payload'))) return;
      toast('שויך');
      draw();
      return;
    }
    if (t.matches('[data-save-k-related]')) {
      if (!(await saveQuestionBeforeNavigation())) return;
      toast('נשמר');
      draw();
      return;
    }
    if (t.matches('[data-import-historical]')) {
      root.querySelector('[data-historical-file]')?.click();
      return;
    }
    if (t.matches('[data-q-goto],[data-q-missing]')) {
      if (!(await saveQuestionBeforeNavigation())) return;
      if (t.hasAttribute('data-q-missing')) questionView = 'single';
      questionIndex = Number(t.dataset.qGoto ?? t.dataset.qMissing);
      if (questionView === 'all') {
        const card = root.querySelector(`[data-question-card="${questionIndex}"]`);
        if (card) {
          card.open = true;
          card.querySelector('summary')?.focus();
        }
        return;
      }
      draw();
      return;
    }
    if (t.matches('[data-context-preview]')) {
      if (!(await saveQuestionBeforeNavigation())) return;
      const row = rows.find((r) => r.id === submissionId);
      if (!row) return;
      const answers = activeAnswers(row);
      const idx = Number(t.dataset.contextPreview);
      const a = answers[idx];
      if (!a) return;
      contextPreview = { idx, recordId: row.id, code: submissionCode, text: buildContextPacket(row, a, rows) };
      if (questionView === 'all') {
        const dialog = openWorkDialog('סיוע בניסוח באמצעות ChatGPT',
          '<button type="button" data-context-modal-copy>העתקת השאלה, הדרישות והתשובה</button>');
        dialog.querySelector('[data-context-modal-copy]').onclick = async () => {
          await navigator.clipboard.writeText(contextPreview.text);
          toast('הועתק ללוח');
        };
        return;
      }
      draw();
      return;
    }
    if (t.matches('[data-context-preview-close]')) {
      if (!(await saveQuestionBeforeNavigation())) return;
      contextPreview = null;
      draw();
      return;
    }
    if (t.matches('[data-context-copy]')) {
      const row = rows.find((r) => r.id === submissionId);
      if (!row) return;
      const answers = activeAnswers(row);
      const a = answers[Number(t.dataset.contextCopy)];
      if (!a) return;
      const packet = buildContextPacket(row, a, rows);
      await navigator.clipboard.writeText(packet);
      toast('הועתק');
      setStatus('הועתק', 'ok');
      contextPreview = null;
      draw();
      return;
    }
    if (t.matches('[data-final-copy]')) {
      const row = rows.find((r) => r.id === submissionId);
      const answers = activeAnswers(row);
      const a = answers[Number(t.dataset.finalCopy)];
      if (!a || !String(a.value || '').trim()) return;
      await navigator.clipboard.writeText(a.value);
      toast('הועתק');
      return;
    }
    if (t.matches('[data-save-answer]')) {
      if (await saveQuestionBeforeNavigation()) {
        draw();
        toast('התשובות נשמרו');
      }
      return;
    }
    if (t.matches('[data-import-hist-text]')) {
      const card = t.closest('[data-question-card]') || root;
      const ta = card.querySelector('[data-q-text], [data-q-extra]');
      if (ta) {
        ta.value = t.dataset.importHistText;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return;
    }
    if (t.matches('[data-upload-template]')) {
      const code = t.dataset.uploadTemplate;
      root.querySelector(`[data-template-file="${code}"]`)?.click();
      return;
    }
    if (t.matches('[data-exp-add]')) {
      const row = get();
      if (!row) return;
      const synced = collectProgramPayload(row);
      synced.experience_records = normalizeExperienceRecords(synced.experience_records).concat([emptyExperienceRecord()]);
      row.payload = synced;
      dirty = true;
      draw();
      return;
    }
    if (t.matches('[data-exp-remove]')) {
      const row = get();
      if (!row) return;
      const synced = collectProgramPayload(row);
      const id = t.dataset.expRemove;
      synced.experience_records = normalizeExperienceRecords(synced.experience_records).filter((r) => r.id !== id);
      row.payload = synced;
      dirty = true;
      draw();
      return;
    }
    if (t.matches('[data-rec-add]')) {
      const row = get();
      if (!row) return;
      const synced = collectProgramPayload(row);
      synced.recommendation_records = normalizeRecommendationRecords(synced.recommendation_records).concat([emptyRecommendationRecord()]);
      row.payload = synced;
      dirty = true;
      draw();
      return;
    }
    if (t.matches('[data-rec-remove]')) {
      const row = get();
      if (!row) return;
      const synced = collectProgramPayload(row);
      const id = t.dataset.recRemove;
      synced.recommendation_records = normalizeRecommendationRecords(synced.recommendation_records).filter((r) => r.id !== id);
      row.payload = synced;
      dirty = true;
      draw();
      return;
    }
    if (t.matches('[data-syl-add]')) {
      const row = get();
      if (!row) return;
      const synced = collectProgramPayload(row);
      const list = normalizeSyllabusSessions(synced.syllabus_sessions);
      const stage = inferAgeStageFromGrades(synced.grades || synced.details?.grades || '')
        || 'כללי';
      const same = list.filter((s) => s.age_stage === stage);
      list.push(emptySyllabusSession(stage, same.length + 1));
      synced.syllabus_sessions = list;
      row.payload = synced;
      dirty = true;
      draw();
      return;
    }
    if (t.matches('[data-syl-remove]')) {
      const row = get();
      if (!row) return;
      const synced = collectProgramPayload(row);
      const id = t.dataset.sylRemove;
      synced.syllabus_sessions = normalizeSyllabusSessions(synced.syllabus_sessions).filter((s) => s.id !== id);
      row.payload = synced;
      dirty = true;
      draw();
      return;
    }
    if (t.matches('[data-syl-move]')) {
      const row = get();
      if (!row) return;
      const synced = collectProgramPayload(row);
      const id = t.dataset.sylMove;
      const dir = t.dataset.dir || 'down';
      const sessions = normalizeSyllabusSessions(synced.syllabus_sessions);
      synced.syllabus_sessions = reorderSyllabusSessions(sessions, id, dir);
      row.payload = synced;
      dirty = true;
      draw();
      return;
    }
    if (t.matches('[data-people-add]')) {
      const row = get();
      if (!row) return;
      const id = t.dataset.peopleAdd;
      const ops = new Set(row.payload?.operator_ids || []);
      ops.add(id);
      row.payload = { ...row.payload, operator_ids: [...ops] };
      dirty = true;
      draw();
      return;
    }
    if (t.matches('[data-docs-root]')) {
      setStatus('טוען תיקיית שורש...', '');
      try {
        const data = await gefenSharePointInvoke('list_root', {});
        docsListing = data;
        setStatus('הרשימה עודכנה', 'ok');
        draw();
      } catch (e) {
        setStatus(`פתיחת התיקייה נכשלה.`, 'err');
      }
      return;
    }
    if (t.matches('[data-docs-browse]')) {
      const folderPath = t.dataset.docsBrowse || '';
      setStatus('טוען תיקייה...', '');
      try {
        const data = await gefenSharePointInvoke('list', { folder_path: folderPath });
        docsListing = data;
        setStatus('הרשימה עודכנה', 'ok');
        draw();
      } catch (e) {
        setStatus(`פתיחת התיקייה נכשלה.`, 'err');
      }
      return;
    }
        if (t.matches('[data-apply-catalog-112]')) {
      let ok = 0;
      for (const prog of programsWith112(rows)) {
        const { index, association } = association112(prog.payload);
        if (index < 0 || !association?.questions?.length) continue;
        const questions = applyCatalog112(association.questions);
        const associations = [...(prog.payload.associations || [])];
        associations[index] = { ...association, questions };
        const payload = {
          ...prog.payload,
          associations,
          thresholds_112: thresholdsPayload(prog.payload.thresholds_112),
          recommendations_folder_url: prog.payload.recommendations_folder_url
            || (RECOMMENDATION_FOLDER_BY_PROGRAM[prog.id]
              ? recommendationsFolderUrl(prog.id, prog.title) : prog.payload.recommendations_folder_url)
        };
        if (await saveViaRpc(prog, payload, 'save_payload')) ok += 1;
      }
      toast(`עודכן קטלוג 112 ב־${ok} תוכניות`);
      draw();
      return;
    }
  };

  root.onchange = async (ev) => {
    if (rendering) return;
    const t = ev.target;
    if (t.closest('dialog')) return;
    if (t.matches('[data-treatment-type]')) {
      const row = rows.find(r=>r.id===t.dataset.treatmentType);
      if (!row || !isAdmin() || isDecisionLocked(row) || isHiddenTenderProgram(row) || busy) { draw(); return; }
      const previous = treatmentType({...preparationEntry(row),row});
      let payload;
      try { payload=setTreatmentType(row,t.value); }
      catch { t.value=previous; return; }
      t.disabled=true;
      if (await saveViaRpc(row,payload)) draw();
      else { t.value=previous; t.disabled=false; }
      return;
    }
    if (t.matches('[data-recommended-scope]')) {
      const row = rows.find(r=>r.id===t.dataset.recommendedScope);
      if (!row || !isAdmin() || isDecisionLocked(row) || !isPreparationProgram(row) || busy) { draw(); return; }
      const previous = recommendedScope({...preparationEntry(row),row});
      let payload;
      try { payload=setRecommendedScope(row,t.value); }
      catch { t.value=previous; return; }
      t.disabled=true;
      if (await saveViaRpc(row,payload)) draw();
      else { t.value=previous; t.disabled=false; }
      return;
    }
    if (t.matches('[data-registration-decision]')) {
      const row = rows.find(r=>r.id===t.dataset.registrationDecision);
      const value = t.value;
      if (!row || !isAdmin() || isDecisionLocked(row) || busy || !registrationDecisionOptions.some(([key])=>key===value)) { draw(); return; }
      const previous = registrationDecision(row);
      t.disabled = true;
      if (await saveViaRpc(row,setRegistrationDecision(row,value))) draw();
      else { t.value = previous; t.disabled = false; }
      return;
    }
    if (t.matches('[data-unscoped-decision]')) {
      const row = rows.find(r=>r.id===t.dataset.unscopedDecision);
      if (!row || !isAdmin() || isDecisionLocked(row) || busy || !unscopedDecisionOptions.some(([key])=>key===t.value)) { draw(); return; }
      const previous = unscopedDecision(row);
      t.disabled = true;
      if (await saveViaRpc(row,setUnscopedDecision(row,t.value))) draw();
      else { t.value=previous; t.disabled=false; }
      return;
    }
    if (t.matches('[data-list-decision],[data-exception-status]')) {
      const statusChange = t.hasAttribute('data-exception-status');
      const row = rows.find(r=>r.id===(statusChange ? t.dataset.exceptionStatus : t.dataset.listDecision));
      const code = Number(t.dataset.decisionCode);
      const decision = t.value;
      if (!row || !isAdmin() || isDecisionLocked(row) || !isPreparationProgram(row) || busy) { draw(); return; }
      const association = (row.payload.associations || []).find(a=>+a.code===code);
      const previous = decisionState(association);
      const previousChoice = submissionChoice(association);
      if (statusChange ? previousChoice!=='exception' || !exceptionStatusOptions.some(([key])=>key===decision) : !submissionChoiceOptions(rows,row,code).some(([key])=>key===decision)) { draw(); return; }
      const next = statusChange ? decision : decision==='exception' ? (previousChoice==='exception'?previous:'exception_prepare') : decision;
      const error = decisionError(rows,row,code,next);
      if (error) { draw(); setStatus(error,'warn'); return; }
      if (statusChange && (next==='exception_sent' || next==='exception_approved') && next!==previous && !window.confirm(next==='exception_sent'?'האם הבקשה הוגשה בפועל למשרד החינוך?':'האם התקבל אישור חריגה מפורש ממשרד החינוך ואתה מאשר לפתוח תיק הגשה?')) { draw(); return; }
      if (['exception_sent','exception_approved'].includes(previous) && next!==previous && !window.confirm('שינוי זה מעדכן תיעוד חריגה קיים. האם אתה מאשר?')) { draw(); return; }
      t.disabled = true;
      const payload = statusChange ? setDecision(row.payload,code,next) : setSubmissionChoice(row.payload,code,decision);
      if (await saveViaRpc(row,payload)) draw();
      else { t.value = statusChange ? previous : previousChoice; t.disabled = false; }
      return;
    }
    if (t.matches('[data-list-basket],[data-list-sort]')) {
      if (t.hasAttribute('data-list-basket')) listBasket = t.value;
      else listSort = t.value;
      const selector = t.hasAttribute('data-list-basket') ? '[data-list-basket]' : '[data-list-sort]';
      draw();
      root.querySelector(selector)?.focus({ preventScroll: true });
      return;
    }
    if (t.matches('[data-ministry-search],[data-ministry-missing]')) {
      const term = root.querySelector('[data-ministry-search]').value.trim().toLowerCase();
      const missing = root.querySelector('[data-ministry-missing]').checked;
      root.querySelectorAll('[data-ministry-id]').forEach(box => {
        box.hidden = (missing && box.dataset.complete === 'true') || !box.textContent.toLowerCase().includes(term);
      });
      return;
    }
    if (t.matches('[data-ministry-field]')) {
      t.dataset.edited = 'true';
      const box = t.closest('[data-ministry-id]');
      const draft = collectMinistry(get().payload, root, ministryCode);
      const qs = visibleEntries(draft, ministryCode);
      const q = qs.find(x => x.id === box.dataset.ministryId);
      box.querySelector('small').textContent = q?.state || 'טיוטה';
      box.dataset.complete = String(Boolean(q && (!q.gap || q.gap === 'רשות')));
      const aside = root.querySelector('[data-legend]');
      const top = aside.scrollTop;
      aside.innerHTML = legend(qs, ministryCode, esc);
      aside.scrollTop = top;
      scheduleAutosave();
      return;
    }
    const editingField = t.matches('[data-field],[data-a],[data-q-text],[data-q-extra],[data-q-choice],[data-q-multi],[data-dev-id],[data-op-id],[data-exp-field],[data-rec-field],[data-syl-field],[data-pexp-field],[data-prec-field],[data-stem-field],[data-person-field],[data-k-related]') || t.closest('[data-multi]') || t.closest('[data-add-knowledge-form]');
    if (!editingField && dirty && !(await saveQuestionBeforeNavigation())) return;
    if (t.matches('[data-doc-file]') && ev.type === 'input') return;
    if (t.matches('[data-doc-file]') && t.files?.length) {
      const scope = t.dataset.docFile;
      const replaceIndex = t.dataset.replaceIndex != null && t.dataset.replaceIndex !== ''
        ? Number(t.dataset.replaceIndex)
        : null;
      void handleDocFiles(scope, t.files, { replaceIndex });
      t.value = '';
      delete t.dataset.replaceIndex;
      return;
    }
    if (t.matches('[data-knowledge-xlsx-file]') && t.files?.[0]) {
      const file = t.files[0];
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const XLSX = await import('xlsx');
          const programs = rows.filter((r) => r.kind === 'program');
          const existingByProgram = Object.fromEntries(
            programs.map((r) => [r.id, r.payload?.knowledge_items || []])
          );
          const catalogQuestions = (() => {
            for (const r of programs) {
              const a = (r.payload?.associations || []).find((x) => Number(x.code) === 112);
              if (a?.questions?.length) return a.questions;
            }
            return [];
          })();
          importPreview = planKnowledgeWorkbook(XLSX, reader.result, {
            programs,
            catalogQuestions,
            existingByProgram,
            existingUnassigned: administrative()?.payload?.unassigned_knowledge_items || []
          });
          setStatus(`תצוגה מקדימה: ${importPreview.to_ingest} לקליטה`, 'ok');
          draw();
        } catch (e) {
          setStatus(`הייבוא נכשל. יש לבדוק את הקובץ.`, 'err');
        }
      };
      reader.readAsArrayBuffer(file);
      return;
    }
    if (t.matches('[data-template-file]') && t.files?.[0]) {
      const code = Number(t.dataset.templateFile);
      const file = t.files[0];
      const admin = administrative();
      if (!admin) { setStatus('רשומת מנהל חסרה', 'warn'); return; }
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const bytes = new Uint8Array(reader.result);
          let binary = '';
          bytes.forEach((b) => { binary += String.fromCharCode(b); });
          const base64 = btoa(binary);
          const XLSX = await import('xlsx');
          const mapping = validateOfficialTemplate(XLSX, bytes, code);
          const excel_templates = {
            ...(admin.payload?.excel_templates || {}),
            [code]: {
              ...templateMeta(code, admin.payload?.excel_templates?.[code] || {}),
              file_name: file.name,
              uploaded_at: new Date().toISOString(),
              base64,
              mapping,
              mapping_verified: true
            }
          };
          // Keep base64 under a practical size for JSONB admin payload.
          if (base64.length > 2_500_000) {
            setStatus('הקובץ גדול מדי לשמירה במערכת — יש להשתמש בתבנית קלה יותר', 'warn');
            return;
          }
          if (await saveViaRpc(admin, { ...admin.payload, excel_templates }, 'save_payload')) {
            toast(`תבנית ${code} הועלתה`);
            draw();
          }
        } catch (e) {
          setStatus(`העלאת קובץ הטופס נכשלה.`, 'err');
        }
      };
      reader.readAsArrayBuffer(file);
      return;
    }
    if (t.matches('[data-export-program]')) { exportProgramId = t.value; draw(); return; }
    if (t.matches('[data-submission-code-select]')) {
      if (!(await saveQuestionBeforeNavigation())) return;
      showDossier(selected, 'questionnaires', Number(t.value));
      return;
    }
    if (t.matches('[data-historical-file]') && t.files?.[0]) {
      const row = get();
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const items = parseHistoricalImport(String(reader.result || ''));
          if (row && await saveViaRpc(row, { historical_answers: items }, 'append_historical')) {
            // client-side merge if RPC rejects mode
            if (!(row.payload?.historical_answers || []).some((h) => h.id === items[0]?.id)) {
              row.payload = {
                ...row.payload,
                historical_answers: appendHistoricalAnswers(row.payload?.historical_answers, items)
              };
            }
            draw();
          } else if (row) {
            const payload = {
              ...row.payload,
              historical_answers: appendHistoricalAnswers(row.payload?.historical_answers, items)
            };
            if (await saveViaRpc(row, payload)) draw();
          }
        } catch (e) {
          setStatus(`הייבוא נכשל. יש לבדוק את הקובץ.`, 'err');
        }
      };
      reader.readAsText(t.files[0]);
      return;
    }
    if (editingField) {
      const answerBlock = t.closest('[data-answer-block]');
      const conditionalDetail = answerBlock?.querySelector('[data-q-detail-on-yes]');
      if (conditionalDetail && t.matches('[data-q-choice]')) conditionalDetail.hidden = t.value !== 'כן';
      if (answerBlock) editedAnswers.add(Number(answerBlock.dataset.answerBlock));
      scheduleAutosave();
      if (t.matches('[data-field]')) {
        const key = t.dataset.field;
        if (key === 'meeting_count' || key === 'duration_minutes') {
          const totals = activityHours(root.querySelector('[data-field="meeting_count"]')?.value, root.querySelector('[data-field="duration_minutes"]')?.value, root.querySelector('[data-final-meeting-minutes]')?.dataset.finalMeetingMinutes);
          root.querySelectorAll('[data-calculated-hours]').forEach(el => {
            el.value = el.dataset.calculatedHours === 'academic' ? formatAcademicHours(totals?.academic) : formatActivityHours(totals?.clock);
          });
        }
        const counter = root.querySelector(`[data-count="${CSS.escape(key)}"]`);
        if (counter) {
          const lim = Number(counter.dataset.countLimit) || 0;
          counter.textContent = formatCount(String(t.value || '').length, lim);
          counter.classList.toggle('is-over', lim > 0 && String(t.value || '').length > lim);
        }
      }
      const answerIndex = answerBlock ? Number(answerBlock.dataset.answerBlock) : questionIndex;
      const scope = t.closest('[data-question-card]') || root;
      const count = scope.querySelector('[data-answer-count]');
      if (count && (t.matches('[data-q-text]') || t.matches('[data-q-extra]'))) {
        const answers = submissionId
          ? activeAnswers(rows.find((r) => r.id === submissionId))
          : [];
        const current = answers[answerIndex];
        const extraEl = scope.querySelector('[data-q-extra]');
        const textEl = scope.querySelector('[data-q-text]');
        const useExtra = current && limitAppliesToExtra(current) && extraEl;
        const text = useExtra
          ? (extraEl?.value || '')
          : (textEl?.value || extraEl?.value || '');
        const words = countWords(text);
        const lim = current?.limit;
        const wlim = current?.limit_words;
        const target = useExtra ? 'טקסט משלים' : 'תשובה';
        let label = lim && wlim
          ? `${text.length} / ${lim} תווים · ${words} / ${wlim} מילים (${target})`
          : lim
            ? `${text.length} / ${lim} תווים (${target})`
            : wlim
              ? `${words} / ${wlim} מילים (${target})`
              : `${text.length} תווים · ${words} מילים`;
        const over = (lim && text.length > lim) || (wlim && words > wlim);
        if (over) label += ' · חריגה מהמגבלה';
        count.textContent = label;
        count.classList.toggle('is-over', Boolean(over));
        const extraCount = scope.querySelector('[data-extra-count]');
        if (extraCount && lim) extraCount.textContent = `${(extraEl?.value || '').length} / ${lim} תווים (טקסט משלים)`;
      }
    }
  };

  root.oninput = root.onchange;
  root.addEventListener('click', async (event) => {
    const summary = event.target.closest('summary');
    if (!summary || !dirty || !root.contains(summary)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const details = summary.parentElement;
    const open = !details.open;
    if (await saveQuestionBeforeNavigation()) details.open = open;
  }, { capture: true });

  const lifecycle = new AbortController();
  window.addEventListener('beforeunload', (event) => {
    if (root.isConnected && (dirty || saves.hasPending())) {
      event.preventDefault();
      event.returnValue = '';
    }
  }, { signal: lifecycle.signal });
  let resumingNavigation = false;
  document.addEventListener('click', async (event) => {
    if (resumingNavigation || !root.isConnected || !(dirty || saves.hasPending())) return;
    const target = event.target.closest('[data-route],a[href]');
    if (!target || root.contains(target)) return;
    if (target.matches('a[target="_blank"],a[download]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (await saveQuestionBeforeNavigation()) {
      resumingNavigation = true;
      target.click();
      resumingNavigation = false;
    }
  }, { capture: true, signal: lifecycle.signal });
  const disconnect = new MutationObserver(() => {
    if (!root.isConnected) {
      lifecycle.abort();
      disconnect.disconnect();
      clearTimeout(autosaveTimer);
      sessionDrafts.clear();
    }
  });
  if (root.parentNode) disconnect.observe(root.parentNode, { childList: true });

  root.addEventListener('dragover', (ev) => {
    const zone = ev.target.closest('[data-doc-drop]');
    if (!zone) return;
    ev.preventDefault();
    zone.classList.add('is-dragover');
  });
  root.addEventListener('dragleave', (ev) => {
    const zone = ev.target.closest('[data-doc-drop]');
    if (zone) zone.classList.remove('is-dragover');
  });
  root.addEventListener('drop', (ev) => {
    const zone = ev.target.closest('[data-doc-drop]');
    if (!zone) return;
    ev.preventDefault();
    zone.classList.remove('is-dragover');
    void handleDocFiles(zone.dataset.docDrop, ev.dataTransfer?.files);
  });

  async function loadTenderRows() {
    const { data, error } = await supabase.from(TABLE).select('*').order('kind').order('title');
    if (error) throw error;
    rows = data || [];
    rows.forEach((row) => saves.register(row));
    // Ensure thresholds registry exists locally for 112 programs (non-destructive)
    for (const r of rows.filter((x) => x.kind === 'program')) {
      if (association112(r.payload || {}).index >= 0 && !r.payload?.thresholds_112) {
        r.payload = { ...r.payload, thresholds_112: thresholdsPayload(r.payload?.thresholds_112) };
      }
    }
  }

  await waitForSupabaseAuthSession();
  try {
    await loadTenderRows();
  } catch {
    root.innerHTML = `<p role="alert">טעינת המכרז נכשלה. אפשר לנסות שוב.</p>`;
    return;
  }
  draw();
}
