import './proposal-recipient-search-row-fix.js?v=20260801-v10';
import './instructors-header-cleanup.js?v=20260807-guides-search-fix-v1';

/**
 * frontend/src/config.js — המקור היחיד לכתובת ה-API בכל הפרויקט.
 *
 * אין לשים URL של Google Apps Script בשום קובץ אחר בפרויקט.
 * כל שינוי ב-API URL חייב להיעשות כאן בלבד.
 *
 * סדר עדיפויות לקביעת ה-URL:
 *  1. window.__DASHBOARD_CONFIG__.apiUrl  — מוגדר ב-index.html לפני טעינת האפליקציה (מומלץ לייצור)
 *  2. ?apiUrl=...                         — פרמטר query בכתובת הדפדפן (לבדיקות/dev)
 *  3. DEFAULT_API_URL                     — כתובת פריסה ברירת מחדל (production)
 *
 * כדי להחליף סביבה (dev/staging/prod), שנו את DEFAULT_API_URL כאן או השתמשו
 * ב-window.__DASHBOARD_CONFIG__ מחוץ לבאנדל.
 */
const runtimeConfig = (typeof globalThis !== 'undefined' && globalThis.__DASHBOARD_CONFIG__) || {};

/**
 * כתובת פריסת Web App הנוכחית.
 * ניתן לדרוס ב-`window.__DASHBOARD_CONFIG__.apiUrl` או ב-`?apiUrl=` בלא שינוי קוד.
 */
const DEFAULT_API_URL =
  'https://script.google.com/macros/s/AKfycbwOE07-PLbJiWAK-Rf58ymMvgu0b0WSaIn040nOKjKyQSecju3Bsdcl6oLgZnlvtc0_/exec';

function resolveApiUrl() {
  if (runtimeConfig.apiUrl) return String(runtimeConfig.apiUrl).trim();

  try {
    const fromQuery = new URLSearchParams(
      typeof window !== 'undefined' ? window.location.search : ''
    ).get('apiUrl');
    if (fromQuery) return fromQuery.trim();
  } catch {}

  return DEFAULT_API_URL;
}

const resolvedUrl = resolveApiUrl();

if (!resolvedUrl) {
  console.warn(
    '[Dashboard] API URL לא הוגדר. הגדירו window.__DASHBOARD_CONFIG__.apiUrl לפני טעינת האפליקציה, '
    + 'או העבירו ?apiUrl= בכתובת, או עדכנו DEFAULT_API_URL ב-frontend/src/config.js.'
  );
}

export const config = {
  apiUrl: resolvedUrl,
  instructorAttendanceUrl: String(runtimeConfig.instructorAttendanceUrl || 'https://taasiyeda2026.github.io/dashboard_system/attendance/').trim(),
  instructorPresentationsUrl: String(runtimeConfig.instructorPresentationsUrl || 'https://drive.google.com/drive/folders/1qINdcwLXTSmQND6pE_ojjJ18TUuY8UB1?usp=drive_link').trim(),
  attendanceApiUrl: String(runtimeConfig.attendanceApiUrl || 'https://prod-01.israelcentral.logic.azure.com:443/workflows/04031e5e47bd4f6e90abfd3e95b1768b/triggers/manual/paths/invoke?api-version=2016-10-01&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=HrWXi-vhW2ni_HyFDpZWof0aFU3dGwTrZ-CHiKuwe5Q').trim(),
  DIAGNOSTICS_UI_ENABLED: false,
  HOTFIX_VERSION: 'edit-request-holiday-guard-20261124-v1-scheduling-workboard-clarity-20261021-v1-scheduling-agent-approval-gateway-20261014-v1-scheduling-point-engine-acceptance-20261009-v2-scheduling-point-engine-20261009-v1-scheduling-display-acceptance-fixes-20261009-v1-impact-feedback-no-bubbles-audit-20261009-v26-impact-feedback-overview-no-grade-20261009-v25-impact-feedback-overview-polish-20261009-v24-impact-feedback-template-view-polish-20261009-v23-impact-feedback-tab-labels-20261009-v22-impact-feedback-excel-three-sheets-20261009-v21-impact-feedback-remove-sky-limit-20261009-v20-impact-feedback-dashboard-accent-20261009-v19-impact-feedback-instructor-manager-status-sort-20261008-v18-impact-feedback-template-card-visuals-20261008-v17-impact-feedback-five-template-surveys-20261008-v16-impact-feedback-filters-default-closed-20261008-v15-impact-feedback-instructor-compact-table-20261008-v14-impact-feedback-overview-filter-columns-20261008-v13-impact-feedback-hide-version-metadata-20261008-v12-impact-feedback-collapsed-filters-fit-table-20261008-v11-feedback-canonical-course-levels-20261008-v10-impact-feedback-short-program-titles-20261008-v9-impact-feedback-instructor-filter-ui-20261008-v8-manager-finalize-review-refresh-20261006-v1-attendance-depth-audit-gate-expense-lock-20260930-v1-national-repair-pass-20260925-v1-final-first-half-rules-20260925-v1-existing-team-first-capacity-plan-20260925-v1-first-half-count-sep1-20260925-v1-first-half-count-sep15-20260925-v1-planning-completion-snapshot-20260925-v1-first-half-undated-planning-20260925-v1-activities-scheduling-handoff-20260925-v1-client-file-local-first-search-20260912-v1-batch2-manager-attendance-completion-20260910-v1-manager-board-attendance-ui-20260909-v1-manual-selection-modal-approval-details-distance-threshold-20260907-v1-activity-scheduling-types-20260907-v1-activity-coordination-silent-reconciliation-20260817-v1-attendance-control-payroll-time-route-completeness-20260816-v1-attendance-control-daily-workflow-20260816-v1-proposal-sent-signature-indicator-20260816-v1-next-year-gefen-current-pricing-20260816-v1-attendance-control-bundle-membership-20260815-v1-attendance-control-bundle-matching-20260815-v1-attendance-control-activity-types-and-report-hours-20260815-v1-attendance-control-intentional-double-meetings-20260815-v1-attendance-control-reliable-matching-20260815-v1-attendance-control-row-status-20260815-v1-activity-documents-and-operations-navigation-20260815-v1-instructor-schedule-print-typography-20260815-v1-work-schedule-sessions-projection-20260815-v1-work-schedule-all-status-20260815-v1-instructor-work-schedule-review-fixes-20260815-v1-instructor-work-schedule-explicit-filter-20260815-v1-attendance-control-explicit-month-20260815-v1-activity-coordination-compact-modal-20260815-v1-activity-drawer-coordination-times-20260815-v1-attendance-control-dashboard-only-20260815-v3-attendance-control-direct-dashboard-20260815-v2-attendance-control-20260815-v1-activity-gefen-save-contract-20260815-v1-activity-gefen-funding-20260815-v1-activity-drawer-top-summary-notes-20260815-v1-activity-drawer-name-rls-dates-viewonly-20260815-v1-activity-drawer-followup-20260815-v1-course-drawer-date-grouping-20260815-v1-course-drawer-ui-polish-20260815-v1-course-drawer-responsive-followup-20260814-v1-course-drawer-four-column-followup-20260814-v1-course-activity-drawer-20260814-v1-activity-coordination-review-fixes-20260814-v1-activity-coordination-20260814-v1-instructor-onboarding-retry-permission-20260814-v3-instructor-onboarding-create-draft-20260814-v2-instructor-onboarding-20260814-v1-client-file-home-restore-20260813-v1-client-file-open-load-proposals-20260813-v1-client-file-search-catalog-20260813-v1-proposal-next-year-table-note-preserve-20260811-v1-proposal-next-year-table-note-20260811-v1-client-contact-duplicate-idempotency-20260811-v1-central-funding-sources-20260811-v1-client-contact-persistence-israa-access-20260811-v1-employee-file-reference-density-20260811-v2-employee-file-compact-dashboard-20260811-v1-employee-files-manual-checklist-20260810-v2-employee-files-sharepoint-metadata-20260810-v1-proposal-gefen-preview-normalizer-20260810-v1-proposal-pricing-lazy-index-refresh-20260810-v1-proposal-gefen-added-row-selection-20260810-v1-proposal-gefen-selection-owner-20260810-v1-proposal-gefen-item-name-sync-20260810-v1-proposal-item-name-own-profile-rpc-20260810-v1-client-contact-secure-rpc-auth-session-security-timeouts-20260726-v2-activity-drawer-cache-20260727-v1-edit-dedup-v1-performance-cache-20260727-v1-dashboard-exceptions-unique-20260728-v2-completion-approval-performance-20260728-v1-always-fresh-data-20260728-v1-nonblocking-fetch-20260728-v1-month-navigation-20260728-v1-dashboard-august-navigation-20260728-v1-progressive-route-warmup-20260728-v1-next-year-pricing-20260729-v1-next-year-workshops-20260729-v1-login-sw-refresh-20260729-v1-restore-2026-summer-20260730-v1-sw-cache-refresh-20260730-v1-proposal-pdf-school-filename-20260730-v1-instructor-matching-modal-20260730-v1-israa-excel-drawer-20260730-v1-israa-approved-fields-20260730-v2-israa-toolbar-filters-20260730-v1-israa-compact-drawer-multiselect-20260730-v1-israa-program-multiselect-click-fix-20260730-v1-israa-program-menu-visible-20260730-v1-annual-review-print-shell-20260730-v1-annual-review-isolated-print-20260730-v2-proposal-editor-compact-cache-20260801-v1-proposal-editor-flat-layout-20260801-v1-proposal-template-switch-stability-20260801-v1-proposal-contact-save-button-20260801-v1-proposal-contact-edit-source-recovery-20260801-v1-nextyear-workshop-row-20260801-v1-recipient-meta-single-row-20260801-v1-proposal-recipient-meta-alignment-20260801-v2-proposal-recipient-search-same-row-20260801-v1-school-2027-default-cutover-20260801-v1-stage2-local-baseline-monitor-20260801-v1-performance-continuation-20260801-v1-proposal-recipient-final-ui-20260801-v1-proposal-recipient-single-source-20260801-v2-perf-projections-lazy-20260801-v1-proposal-recipient-workshops-final-20260801-v1-recipient-single-row-grid-20260801-v1-recipient-date-domain-130-20260801-v1-perf-startup-client-file-20260801-v1-e2e-gate-fixes-20260802-v1-proposal-editor-reference-ui-20260802-v1-proposal-editor-cascade-20260802-v1-ui-regressions-proposal-activities-scheduling-20260802-v1-proposal-error-return-20260802-v1-2026-readonly-complete-history-20260802-v1-proposal-type-tashpaz-totals-20260802-v1-district-assignment-exceptions-unique-20260802-v1-proposal-pdf-full-document-20260802-v1-simplify-activity-scheduling-requirements-20260802-v1-next-year-editor-stability-20260802-v1-final-calendar-proposals-regressions-20260802-v1-instructors-header-cleanup-20260802-v1-proposal-summer-list-complete-20260802-v1-approved-ui-regressions-20260802-v1-activities-loop-proposal-tables-20260802-v1-proposal-pdf-school-name-only-20260803-v1-nextyear-workshop-live-refresh-20260803-v1-next-year-mixed-workshop-selection-20260803-v1-course-scheduling-travel-cache-readiness-20260803-v2-course-scheduling-cache-key-alignment-20260803-v3-single-route-expiry-ui-20260803-v4-course-scheduling-isolated-design-20260803-v1-course-scheduling-ux-redesign-20260804-v1-course-scheduling-ux-polish-20260804-v1-course-scheduling-ux-polish-20260804-v2-course-scheduling-ux-polish-20260804-v3-course-scheduling-empty-action-btn-20260804-v4-instruction-language-default-he-20260804-v1-tashpaz-unified-activities-20260804-v1-course-scheduling-results-travel-checks-20260804-v1-activities-funding-filters-20260804-v1-tashpaz-dual-tables-shared-picker-20260804-v1-gefen-approval-list-status-20260804-v1-pr1333-ops2027-fixes-20260805-v1-scheduling-permission-removal-20260804-v1-scheduling-age-layer-removal-20260804-v1-half-year-authority-scheduling-20260804-v1-school-2027-district-normalization-20260804-v1-course-scheduling-compact-layout-20260804-v1-course-scheduling-hierarchy-polish-20260805-v1-course-scheduling-density-redesign-20260805-v1-course-scheduling-structural-layout-20260805-v1-proposals-table-widths-20260805-v1-proposals-signed-column-final-align-20260805-v1-course-scheduling-compact-symmetric-20260805-v1-operations-2027-loading-cache-cleanup-20260805-v1-course-scheduling-row-structure-final-20260805-v1-course-scheduling-ui-actions-constraints-20260805-v1-activity-requirements-matching-20260805-v1-scheduling-candidate-classification-20260805-v1-ops-2027-workshop-inventory-table-20260805-v1-activity-meetings-autofill-20260805-v1-activity-sessions-and-signed-marker-20260806-v1-existing-activity-edit-session-rows-20260806-v1-session-holiday-generation-20260806-v1-school-2027-monthly-activities-20260806-v1-course-scheduling-authority-maintenance-tab-20260806-v1-scheduling-quality-tiers-20260806-v1-course-scheduling-distance-nonblocking-20260806-v1-scheduling-proposed-dates-20260807-v1-proposed-dates-review-fixes-20260807-v2-pr1389-review-20260807-v3-scheduling-stage3-global-optimization-20260807-v1-pr1391-review-fixes-20260807-v2-pr1391-review2-20260807-v3-pr1391-stage3-scoring-priority-20260807-v4-pr1391-prelim-empid-fix-20260807-v5-scheduling-stage-4-ui-20260806-v1-scheduling-stage-4-ui-nav-perm-20260807-v2-scheduling-logic-ui-corrections-20260807-v1-scheduling-hidden-planning-state-20260807-v1-district-scheduling-simulation-20260807-v1-district-sim-review-fixes-20260807-v2-route-reliability-selected-candidate-20260807-v3-unresolved-transition-route-20260807-v4-ops-2027-workshop-inventory-lists-auth-hotfix-20260807-v1-district-sim-save-drafts-20260807-v1-workshop-inventory-2027-opening-balances-20260807-v1-course-scheduling-e2e-alignment-20260807-v1-cache-1455-20260807-v2-workshop-stock-location-holder-status-20260807-v1-guides-page-redesign-cache-1458-20260807-v1-guides-page-search-removal-depth-cache-1459-20260807-v1-guides-card-shadow-fix-cache-1460-20260807-v1-session-expiry-proposal-recovery-20260809-v1-course-scheduling-production-stability-20260809-v1-course-scheduling-draft-ownership-20260809-v1-route-record-refresh-separation-20260809-v1-course-scheduling-contract-sync-20260809-v1-distance-coverage-card-20260809-v1-course-scheduling-legacy-cleanup-20260809-v1-instructor-assignment-sync-20260809-v1-course-scheduling-operational-split-view-20260809-v1-instructors-heading-cleanup-20260809-v1-course-scheduling-collapsed-rows-20260809-v2-proposal-approval-idempotent-timeout-20260809-v2-proposal-approval-single-flight-20260809-v1-guides-list-alert-filters-cleanup-20260809-v1-guides-list-assignment-filter-fix-20260809-v1-course-list-ui-polish-20260809-v1-role-permission-contracts-20260809-v1-proposal-template-demand-load-20260810-v1-course-scheduling-stage2-sync-20260810-v1-course-scheduling-stage3-save-validation-20260810-v1-scheduling-effective-end-optional-gender-20260811-v1-operations-tab-prompt-20260811-v1-employee-file-missing-dot-20260811-v1-activity-coordination-workflow-20260815-v2-instructor-schedule-print-redesign-20260815-v1-calendar-work-schedule-active-instructors-20260924-v1-shared-incremental-planning-20260924-v1-planning-auto-incremental-refresh-20260924-v1-planning-quality-audit-20260924-v1-simple-scheduling-workboard-20260924-v1-scheduling-background-responsive-20260925-v1-manager-board-low-risk-loading-20260926-v1-attendance-travel-2523-20261030-v1'
};
config.HOTFIX_VERSION = `meeting-cancel-progress-20261219-v2-meeting-cancel-compact-20261219-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-preview-20261220-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `presentation-converter-fullscreen-20261219-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `presentation-converter-notes-links-print-20261219-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-haela-invoice-program-20261209-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-course-meeting-hours-20261209-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-microsoft-draft-ops-20261209-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-issuer-drafts-rate-continuity-20261209-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-course-duplicate-20261205-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-review-visibility-20261205-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-v2-canonical-nov-plus-20261204-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-same-institution-sequence-20261204-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-system-stabilization-20261204-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-reopened-month-entry-20261204-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-delete-no-return-dup-guard-20261204-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-attendance-e2e-fix-20261203-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-grid-status-20261203-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-review-lifecycle-20261202-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-stability-controls-20261202-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-pdf-align-sign-20261130-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-pdf-cpu-fix-20261130-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-pdf-layout-rtl-20261130-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-signed-pdf-open-20261130-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-pdf-native-vector-20261130-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-pdf-hebrew-raster-20261130-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-folder-archive-20261130-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-donation-rc266s-enable-20261129-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-collection-commissions-sync-20261129-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-multi-version-sharepoint-20261129-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-pdf-hebrew-tony-perms-20261130-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-pdf-without-browserless-20261130-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-final-pdf-browserless-fix-20261130-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-generate-on-demand-20261129-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `unify-week-activity-detail-20261129-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-server-pdf-chromium-20261129-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-final-signature-detection-20261129-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-admin-sign-flow-20261129-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-signature-size-20261129-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-signature-display-20261129-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-sign-send-flow-20261129-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `israa-print-layout-fix-20261129-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `commission-print-toolbar-20261129-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `israa-commissions-nov-2026-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `yael-commissions-nov-2026-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-forms-syllabus-overhaul-20261128-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-table-column-lines-20261127-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-defects-syllabi-20261127-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-ux-shell-width-20261127-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-ux-overhaul-20261127-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-pdf-preview-blob-lifecycle-20261126-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-doc-upload-20261127-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-tender-final-20261127-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-tender-gaps-20261127-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-knowledge-assign-20261127-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-knowledge-ingest-20261127-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-tender-112-ux-20261127-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-tender-workspace-20261127-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-tender-entry-20261127-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-account-edit-modal-20261126-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `idle-polling-20261125-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-fixed-funder-20261116-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-cumulative-issuance-20261116-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-approved-order-rates-20261115-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-completion-tab-20261115-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-billing-completion-20261115-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-hourly-pricing-20261115-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-gefen-semimonthly-20261115-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-transaction-accounts-stabilize-20261104-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-v37-quality-priority-20261012-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activities-2027-type-summary-20261012-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-course-only-20261012-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-regional-scarcity-stages-20261010-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `impact-feedback-perf-cache-sql-20261010-v35-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `feedback-templates-no-horizontal-overflow-20261009-v34-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `feedback-template-cards-centered-wide-20261009-v33-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `feedback-saved-admin-print-pdfs-20261009-v32-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-admin-transition-distance-approval-20261007-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-hard-transition-manual-draft-20261007-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-attendance-excel-duration-20261007-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-attendance-hide-zero-hours-20261007-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-status-save-fast-path-20261001-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-status-only-catalog-dirty-20261001-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-engine-upgrade-incremental-20261001-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-idle-gap-compaction-20261001-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `dashboard-current-month-default-20261001-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-global-workday-consolidation-20261001-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `mobile-responsive-20260926-v3-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `client-contact-form-integrity-20260908-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-new-contact-link-20260909-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-travel-compensation-20260908-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposals-performance-instrumentation-20260909-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-server-chromium-pdf-20260902-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-assignment-attendance-guards-20260904-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-edit-location-ids-20260904-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-edit-missing-authority-id-20260904-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-school-picker-calendar-guards-20260904-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-location-inline-gefen-add-20260904-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-historical-calendar-validation-20260905-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-sent-silent-pdf-upload-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-transparent-ranking-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-incremental-travel-ranking-20260817-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-baseline-route-build-20260817-v3-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-recalculation-and-unknowns-20260817-v4-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-manual-candidate-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-picker-reports-polish-20260828-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-control-compact-results-20260816-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `payroll-control-direct-data-20260816-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `payroll-control-tab-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-onboarding-sharepoint-folder-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-recommendation-card-ui-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-top-three-ui-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-concise-rejections-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-portal-20260906-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-portal-production-fixes-20260907-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-portal-season-boundary-20260908-v2-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `payroll-control-review-states-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `payroll-control-zero-kilometers-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `payroll-control-post-1541-display-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `payroll-control-unmatched-km-priority-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `employee-file-snapshot-open-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `employee-file-mutation-snapshot-sync-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `payroll-control-explicit-dashboard-period-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `employee-file-sharepoint-return-sync-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `payroll-month-distance-maintenance-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-control-complete-fix-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `payroll-control-finish-approval-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `payroll-control-full-updaterecord-payload-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `payroll-control-manager-decisions-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-transition-and-full-course-ranking-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `payroll-control-merge-main-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-v2-infra-sw-scope-boundary-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-v2-desktop-shell-sw-cache-1536-20260817-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-workspace-tabs-sw-cache-1537-20260817-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-workspace-built-in-tabs-sidebar-access-start-checkpoint-sw-cache-1538-20260818-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-workspace-current-month-clickable-tabs-sw-cache-1539-20260818-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-workspace-zoom-context-cleanup-sw-cache-1541-20260818-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `management-password-recovery-20260818-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-month-workflow-gates-20260818-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-round2-reporting-flow-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-manager-admin-approval-sharepoint-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-control-unified-naming-sw-cache-1554-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-hub-lazy-collection-sw-cache-1558-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-collection-school-2027-sw-cache-1559-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-attendance-excel-employment-sheets-sw-cache-1560-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-maof-daily-excel-sw-cache-1561-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-collection-end-month-ui-sw-cache-1563-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-collection-search-grouping-width-sw-cache-1564-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-attendance-compact-export-ui-sw-cache-1565-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-post-merge-refresh-sw-cache-1566-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-board-polish-sw-cache-1567-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-tracking-employee-file-source-sw-cache-1568-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `tracking-table-columns-symmetric-sw-cache-1570-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-control-live-records-sw-cache-1572-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `operations-home-canonical-sw-cache-1573-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activities-filter-row-layout-sw-cache-1574-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-type-tochenit-fix-sw-cache-1575-20260819-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-calendar-shift-sw-cache-1576-20260820-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `course-scheduling-assigned-management-20260821-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `course-scheduling-assigned-management-review-fixes-20260821-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-transaction-accounts-20260821-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-transaction-issuance-20260821-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-transaction-summary-layout-20260821-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-transaction-page-data-20260821-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `gefen-start-reminder-20260823-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `admin-permissions-hierarchy-20260823-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `permission-enforcement-source-of-truth-20260823-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `capability-registry-complete-20260823-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `permission-login-proposal-security-20260823-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-approval-admin-only-20260823-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `canonical-proposal-permissions-migration-20260823-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `permissions-main-sync-20260823-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `permissions-hidden-preserve-20260823-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `permissions-canonical-hierarchy-20260823-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `approved-seven-user-permission-matrix-20260823-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-drawer-variant-reset-20260824-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-drawer-title-cleanup-20260824-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-gefen-authority-client-20260825-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-board-instructor-center-20260825-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-client-identity-snapshot-20260825-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-client-snapshot-atomic-rollout-20260825-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `israa-tour-pricing-launcher-20260827-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `israa-tour-pricing-tabbar-20260827-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-single-target-20260826-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `israa-canonical-add-form-20260827-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-session-count-source-of-truth-20260827-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-direct-report-save-20260828-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-public-transport-compact-form-20260831-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-dependent-fields-reopen-window-20260831-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `admin-keyboard-converter-20260831-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `admin-keyboard-converter-compact-20260831-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-tour-input-performance-20260901-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-editor-controller-architecture-20260902-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-approvals-admin-only-compact-card-20260908-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `approval-alerts-text-only-cache-refresh-20260908-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-contact-payload-filter-20260908-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-existing-contact-source-id-20260908-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `pr1776-review-fixes-20260910-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `pr1776-final-conflict-fixes-20260910-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-board-direct-interactions-20260910-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `proposal-gefen-approval-opt-in-20260910-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-gefen-approval-opt-in-review-20260910-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `edit-requests-card-ux-20260910-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `admin-home-hide-attendance-preview-card-20260910-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-board-month-attr-collision-20260910-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-team-tracking-seniority-20260910-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-team-feedback-windows-20260910-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-board-ui-polish-20260910-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-board-no-warm-colors-20260910-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-team-observation-rules-20260910-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-board-tracking-single-load-20260912-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `dashboard-semester-summary-20260912-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-client-drawer-cleanup-20260912-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-distance-maintenance-simplification-20260912-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-portal-interface-fixes-20260912-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-portal-contact-pipeline-review-20260912-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-portal-final-completion-20260913-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-collection-table-layout-20260913-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-collection-money-zero-20260913-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-drawer-shell-owner-20260913-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-drawer-activity-hosts-20260913-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-drawer-remove-rows-title-20260913-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `proposal-drawer-height-percent-20260913-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-dashboard-fixes-20260913-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-dashboard-fixes-review-20260913-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-calendar-combined-indicator-20260913-v3-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-dashboard-followups-20260913-v4-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-ui-hotfix-20260913-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-final-ui-polish-20260913-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-edit-catalog-identity-20260914-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-routine-stability-20260914-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-control-manager-admin-parity-sw-cache-1720-20260916-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-control-manager-launcher-team-scope-sw-cache-1721-20260916-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-control-travel-admin-pdf-sw-cache-1722-20260916-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-duration-display-hhmm-sw-cache-1725-20260916-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-attendance-summary-count-sw-cache-1723-20260916-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `admin-attendance-summary-count-sw-cache-1724-20260916-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-base-training-travel-details-20260922-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-cancellation-summary-parity-20260922-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-planning-orchestrator-freshness-20260922-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-planning-catalog-progress-overflow-20260923-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-nearby-transition-10km-10min-20260923-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-planning-full-year-all-activities-20260923-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-planning-start-20261006-fill-instructor-days-20260923-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-planning-operational-packing-recruitment-last-20260923-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-scheduling-time-based-transitions-20260923-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-planning-dynamic-alternatives-20260923-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `course-planning-excel-batched-recalc-20260924-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activities-progressive-contact-enrichment-20260924-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activities-contact-identity-preservation-20260924-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-cooperative-cancellation-20260925-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-training-plan-control-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-record-compact-review-ui-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-parameter-review-table-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-control-cache-bust-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `manager-attendance-fold-travel-cancellation-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `manager-attendance-inline-correction-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-training-plan-match-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-training-km-validation-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-red-text-errors-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `manager-attendance-hide-duplicate-controls-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-review-inline-fields-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `base-training-report-lock-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `manager-record-explicit-approval-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `manager-record-persist-edit-approval-20260927-v2-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `training-km-field-choice-literal-import-20260927-v2-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-exception-recovery-append-substitute-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `granular-planning-recalc-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `legacy-fingerprint-compat-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `manager-attendance-submitted-gate-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `planning-invalidate-after-activity-save-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `planning-self-invalidation-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `planning-team-activity-hours-display-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `planning-team-schedule-series-pattern-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `planning-invalidation-ambiguity-fix-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-manager-work-hours-edit-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `manager-attendance-monthly-approval-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-paired-time-edit-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-approved-record-correction-20260927-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-month-approval-regex-dialog-20260928-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-time-cancellation-online-training-20260929-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-time-cancellation-review-fixes-20260929-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `resumed-incremental-planning-no-national-repair-20260929-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `planning-resource-dependency-scope-20260929-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `route-failure-details-20260929-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `global-cache-refresh-attendance-scheduling-20260929-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `planning-route-error-isolation-20260929-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-fast-reopen-route-recovery-20260929-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `verified-google-zero-route-20260929-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-deduplicate-candidate-checks-20260929-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-record-atomic-edit-20260929-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-stop-legacy-route-rerun-20260929-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-no-rerun-when-current-20260929-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-route-concurrency-16-20260929-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-parallel-routes-narrow-invalidation-20260929-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-planning-perf-instrumentation-20260930-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-planning-incremental-rebuild-20260930-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-point-mutation-auto-refresh-gate-20260930-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `planning-audit-sector-calendar-filter-20260930-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-activity-focus-ux-20260930-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-desktop-search-day-consolidation-20260930-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-transition-buffer-5-15-20km-20260930-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-assigned-panel-polish-20260930-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-blocked-authorities-hard-constraint-20260930-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-blocked-authorities-catalog-picker-20260930-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-edit-location-preservation-20261001-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `activity-summary-authority-id-20261001-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-board-current-month-rollover-20261001-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `payroll-approval-email-nonblocking-20261001-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-stale-planning-ui-20261003-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `school-first-scheduling-20261003-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-tour-full-day-hard-gate-20261003-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `school-packing-option-coverage-20261003-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `planning-v26-coherent-school-first-20261003-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `planning-v26-global-school-packing-constraints-20261003-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `planning-substitute-meeting-ownership-20261003-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `planning-separate-trip-distance-20261003-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `planning-resume-local-repair-ui-20261003-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `planning-v27-school-first-economic-20261004-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-activity-date-range-20261004-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-add-missing-attendance-20261004-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `manager-tracking-overdue-date-red-20261004-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `planning-incremental-persistence-timeout-20261004-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `planning-anchor-safe-global-reassignment-20261004-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-maintenance-delta-only-20261004-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-maintenance-targeted-cache-read-20261004-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-planning-preflight-fast-path-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-planning-manual-update-reuse-snapshot-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-planning-true-incremental-scope-20261005-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-school-packing-cooperative-yield-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-training-location-expense-ui-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-v28-fast-upgrade-no-gap-rescan-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-expense-modal-proportions-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-run-lifecycle-cooperative-packing-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-run-plan-checkpoint-sot-marker-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-attendance-pdf-approval-decouple-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-upgrade-lifecycle-validate-before-commit-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-validation-sot-sector-audit-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `instructor-resolved-meetings-sot-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-route-batch-lookup-planning-lease-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `manager-attendance-reopened-write-gate-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-control-workflow-unify-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `admin-attendance-badge-stability-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `admin-attendance-compact-hebrew-pdf-20261005-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-preflight-fenced-cooperative-runtime-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-background-lease-rescue-budget-20261006-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-grouped-dashboard-course-choice-20261006-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-course-business-sources-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-fast-full-maintenance-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-full-route-preload-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-checkpoint-commit-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-attachment-ascii-filenames-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-staged-rescue-shortlist-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `stale-dynamic-import-auto-recovery-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `admin-attendance-super-control-preview-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-certified-planning-outcomes-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `admin-attendance-compact-action-icons-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-certified-school-packing-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `admin-attendance-payroll-confirm-replay-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-bounded-bulk-rescue-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-attendance-expenses-receipts-ui-20261006-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-bulk-route-preload-bounded-optimizer-20261006-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-static-shortlist-once-per-activity-20261007-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-maximize-staff-utilization-20261007-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-manual-exception-handling-20261007-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-weekly-exception-shift-20261007-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-incumbent-fallback-validated-commit-20261007-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `inactive-instructor-admin-manager-attendance-20261007-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `manager-attendance-normalized-name-runtime-20261007-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `impact-feedback-instructor-pre-final-20261008-v7-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `impact-feedback-responsive-polish-20261008-v6-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `impact-feedback-instructor-program-scope-20261008-v5-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `impact-feedback-table-statuses-20261008-v4-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `impact-feedback-adult-rating-ui-20261008-v3-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `impact-feedback-ui-admin-only-20261008-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `impact-feedback-module-20261008-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-plan-preserve-resume-rebase-20261009-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-overlap-incumbent-recovery-20261009-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-bounded-local-repair-20261009-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-poisoned-checkpoint-overlap-20261009-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-school-cohort-overlap-guard-20261009-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-committed-restart-after-poisoned-checkpoint-20261009-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-stage-checkpoint-delta-120s-20261009-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `scheduling-two-stage-validated-baseline-20261009-v2-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `impact-feedback-pdf-rtl-onepage-20261009-v31-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `impact-feedback-templates-five-cards-20261009-v30-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `impact-feedback-paper-pdf-hebrew-acrobat-20261009-v29-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `impact-feedback-six-tabs-printable-questionnaires-20261009-v28-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `impact-feedback-five-tabs-course-analysis-20261009-v27-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-bounded-display-cache-20261009-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-v37-new-constraint-block-core-20261010-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-v37-acceptance-contracts-20261010-v2-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-worker-clone-v37-20261010-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `scheduling-v37-operational-optimization-20261010-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = 'photo-consent-sharepoint-20261011-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'photo-consent-bootstrap-permission-20261011-v2-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'photo-consent-ux-mobile-school-documents-20261011-v3-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'photo-consent-rtl-compact-finished-20261011-v4-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'photo-consent-camera-drawer-school-only-20261011-v5-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'photo-consent-camera-saved-green-20261011-v6-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'photo-consent-informative-schools-camera-viewer-20261011-v7-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'photo-consent-compact-inline-filter-summary-actions-20261011-v8-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'photo-consent-clean-document-list-deep-green-camera-20261011-v9-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'instructor-own-photo-consent-camera-20261011-v10-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'proposal-portzot-customer-display-20261012-v1-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = 'unified-travel-time-cancellation-review-20261013-v1-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = 'feedback-staff-delivery-disabled-20261012-v1-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = '20261013-instructor-feedback-reports-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = `attendance-course-clock-no-padding-20261013-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = 'instructor-feedback-student-count-view-expiry-20261013-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'feedback-admin-training-mail-schedule-20261013-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'scheduling-agent-dashboard-controls-20261015-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'scheduling-manual-with-agent-recommendation-20261015-v2-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = 'activity-domain-ey-shared-20261016-v1-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = 'proposal-print-observation-isolation-20261020-v1-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = 'persistent-manual-scheduling-workboard-20261020-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'manual-operations-plan-independence-20261020-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'manual-operator-warning-confirmation-20261021-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'manual-directory-warning-20261020-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'observation-eye-sharepoint-pdf-20261021-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'observation-in-app-view-original-sharepoint-pdf-20261021-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'observation-v2-forty-questions-20261021-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'weekly-manager-multiple-problems-plus-20261021-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'approvals-inbox-outbox-counts-status-20261021-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'approvals-for-all-operational-staff-role-scope-20261021-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'admin-safe-activity-removal-sent-coordination-20261022-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'israa-share-explicit-language-20261023-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'attendance-month-end-future-dates-20261023-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'attendance-excel-reported-total-20261023-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'attendance-cancellation-ceil-five-minutes-20261024-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'inspiration-game-sso-20261024-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'activity-drawer-details-contacts-20261025-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'manager-board-day-drawer-activities-managers-20261026-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'manager-week-month-parity-20261026-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'feedback-facts-pagination-20261028-v1-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = 'feedback-facts-rpc-paging-compat-20261028-v2-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'feedback-manager-own-expiry-20261028-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'central-notifications-review-20261029-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'notifications-staff-routing-visual-20261029-v2-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'feedback-staff-background-delivery-20261029-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-funder-billing-20261030-v1-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = 'finance-school-2027-isolation-20261030-v1-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = 'finance-clean-issuance-ui-20261030-v1-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = 'finance-manual-funder-filter-20261030-v1-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = 'finance-current-month-multi-activity-effective-funding-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-current-month-on-tab-entry-20261030-v1-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = 'finance-optional-customer-id-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-no-stray-tab-thousands-comma-20261030-v1-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = 'finance-transaction-selection-stable-bulk-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-collection-minimal-due-date-five-columns-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-pdf-dispatch-cors-service-read-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-transaction-sharepoint-folder-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-invoice-recipients-school-mapping-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'client-file-invoice-recipient-role-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-tour-quantity-instead-of-meetings-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-manual-bulk-select-no-collapse-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-manual-multi-recipient-comma-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-consolidated-total-payer-recipients-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-blob-pdf-named-download-logo-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-payer-only-bulk-editor-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'scheduling-stale-recalc-anchors-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-workshop-course-shared-header-compact-actions-20261030-v2-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'finance-unified-letterhead-seven-course-columns-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'attendance-travel-followup-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'attendance-dated-course-control-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'attendance-transit-km-comparison-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'planning-display-server-certified-20261030-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'feedback-complete-questionnaires-20261031-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-staff-final-2546-20261101-v1`;

config.HOTFIX_VERSION = 'manager-attendance-training-review-20261101-v1-' + config.HOTFIX_VERSION;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-staff-final-scale-direction-20261101-v2`;

config.HOTFIX_VERSION = 'attendance-manager-paid-hours-save-20261101-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'admin-attendance-overall-totals-20261101-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = 'database-first-routes-20261102-v1-' + config.HOTFIX_VERSION;

config.HOTFIX_VERSION = `feedback-manager-staff-init-20261102-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `finance-pl-numbering-outlook-draft-action-20261102-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-gefen-course-calendar-minimum-20261102-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-automatic-outlook-drafts-20261102-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-draft-rollout-compatibility-20261102-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `finance-billed-dates-compact-waiting-20261103-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `finance-original-issuer-mailbox-20261103-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `finance-delegated-outlook-20261103-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `finance-gefen-unified-issuance-20261103-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `finance-manual-payer-course-total-20261104-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `finance-closed-month-range-performance-basis-20261104-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `finance-history-revisions-admin-explicit-20261104-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-transaction-accounts-stabilize-20261104-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-rokhim-olam-gefen-46091-20261104-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `finance-invoice-hourly-pdf-align-20261105-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `finance-transaction-accounts-ux-upgrade-20261105-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-systemic-b-e-20261105-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `attendance-nov-cutover-ui-20261105-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `manager-board-explicit-view-access-20261105-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `manager-board-tracking-gantt-view-20261105-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `israa-instructor-observations-20261105-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `attendance-save-date-update-safety-20261105-v1-${config.HOTFIX_VERSION}`;
config.HOTFIX_VERSION = `association-chair-viewer-3090-20261109-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-attendance-home-travel-completion-20261110-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-attendance-travel-integrity-bundle-20261110-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-attendance-focused-stability-20261110-v3`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-attendance-merge-resolution-20261110-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-budget-protected-launch-20261112-v2`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-budget-existing-session-entry-20261112-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-portzot-pairing-admin-20261113-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-mobile-management-2027-20261114-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-mobile-management-data-20261114-v2`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-mobile-ux-compact-20261115-v3`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-mobile-activities-density-20261115-v4`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-desktop-activity-drawer-restore-20261115-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-personal-education-activities-20261115-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-course-progress-label-20261115-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-mobile-activity-card-fields-20261115-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-mobile-calendar-columns-20261115-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-nov-travel-double-pay-guard-20261119-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-instructor-save-manager-separation-20261122-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-attendance-instructor-ux-simplify-20261123-v2`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-attendance-instructor-ux-simplify-20261123-v3`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-attendance-workday-chrome-20261123-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-manager-conflict-day-visibility-20261123-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-instructor-mobile-compact-20261123-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-admin-hub-compact-cards-20261125-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-manual-only-scheduling-20261126-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-manual-scheduling-official-workflow-20261126-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-finance-payer-email-dispatch-20261126-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-finance-saved-drafts-20261126-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-login-auth-recovery-harden-20261126-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-stale-entry-code-login-guidance-20261126-v1`;
config.HOTFIX_VERSION = `gefen-invoice-billing-overrides-20261126-v1-${config.HOTFIX_VERSION}`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-entry-code-policy-4-6-20261126-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-finance-pdf-preview-open-20261126-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-admin-entry-code-reset-20261126-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-fixed-meetings-periods-20261126-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-compact-issuance-layout-20261126-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-admin-reset-active-permissions-v2-20261126`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-spin-off-poster-sso-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-poster-management-20261128-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-poster-main-sidebar-20261128-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-admin-course-hub-20261129-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-spacetech-central-nav-20261129-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-week-program-grouping-20261129-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-week-chronological-runs-20261129-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-week-per-instructor-runs-20261129-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-week-school-authority-20261129-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-week-instructor-agenda-20261129-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-spacetech-original-bridge-20261129-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-admin-course-module-layout-20261129-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-spacetech-poster-cutover-20261130-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-workspace-20261130-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-stem-audit-20261130-v2`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-context-all-20261130-v3`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-compact-dossier-20261130-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-clear-workspace-20261130-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-compact-dialogs-20261201-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-field-layout-20261201-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-submission-focus-20261201-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-unfiltered-workspace-20261201-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-stable-question-controls-20261201-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-question-status-colors-20261201-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-answer-progress-20261201-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-central-poster-management-20261202-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-poster-school-logos-20261202-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-p0-dashboard-resilience-20261202-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-finance-scoped-account-deletion-20261202-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-attendance-admin-approval-refresh-20261202-v3`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-ui-upgrade-r2-20261202-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-tender-personal-access-20261202-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-manager-attendance-open-20261202-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-20261203-compact-attendance-copy-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-20261203-manager-attendance-continuity-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-20261203-compact-manager-review-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-20261203-manager-bulk-review-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-20261203-manager-travel-only-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-official-forms-20261203-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-chatgpt-20261203-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-chat-import-20261203-v2`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-stem-chat-import-20261204-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-import-admin-20261204-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-recommendation-import-20261204-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-chat-batch-20261204-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-chat-completion-20261204-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-research-document-20261204-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-current-submission-20261204-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-submission-rows-20261204-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-evaluation-research-20261204-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-basket-114-20261205-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-question-documents-20261205-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-stem-initialization-20261205-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-stem-status-20261205-v1`;

config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-verified-dashboard-session-20261210-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-finance-gefen-split-manager-20261213-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-finance-delete-session-20261213-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-confirmed-numbers-20261213-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-finance-clean-copy-20261213-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-finance-gefen-quote-20261213-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-client-contact-owners-20261213-v1`;
config.HOTFIX_VERSION = `${config.HOTFIX_VERSION}-gefen-period-rate-20261213-v1`;
config.HOTFIX_VERSION += "-contact-role-edit-20261214-v1";

config.HOTFIX_VERSION += "-activity-role-requests-20261215-v2";

config.HOTFIX_VERSION += "-activity-ideas-approval-20261216-v1";
config.HOTFIX_VERSION += "-activity-ideas-approver-from-manager-20261216-v2";
config.HOTFIX_VERSION += "-client-contact-create-6000-v1";
config.HOTFIX_VERSION += "-activity-ideas-compact-20261216-v1";
config.HOTFIX_VERSION += "-finance-controls-20261216-v1";
config.HOTFIX_VERSION += "-staff-feedback-delivery-recovery-20261216-v1";
config.HOTFIX_VERSION += "-feedback-reads-20261217-v1";
config.HOTFIX_VERSION += "-client-contact-links-20261217-v1";
config.HOTFIX_VERSION += "-stale-module-preload-rejection-20261217-v1";
config.HOTFIX_VERSION += "-school-2027-activity-status-v2";
config.HOTFIX_VERSION += "-activity-add-layout-v2";
config.HOTFIX_VERSION += "-coordination-workspace-table-20261218-v1";
config.HOTFIX_VERSION += "-activity-meeting-cancellation-v1";
config.HOTFIX_VERSION += "-delegated-activity-operations-20261218-v1";
config.HOTFIX_VERSION += "-activity-closure-deletion-20261218-v1";
config.HOTFIX_VERSION += "-research-group-workspace-20261219-v3";
config.HOTFIX_VERSION += "-research-sync-on-submit-20261219-v1";
config.HOTFIX_VERSION += "-idea-approval-fields-20261219-v1";
config.HOTFIX_VERSION += "-research-approval-workflow-20261219-v1";
config.HOTFIX_VERSION += "-admin-presentation-converter-20261218-v1";
config.HOTFIX_VERSION += "-admin-management-compact-icons-20261218-v1";
config.HOTFIX_VERSION += "-activity-ideas-three-column-review-20261218-v1";
config.HOTFIX_VERSION += "-activity-ideas-compact-tracking-20261218-v1";
config.HOTFIX_VERSION += "-activity-ideas-funding-and-responsive-grid-20261218-v1";
config.HOTFIX_VERSION += "-activities-toolbar-compact-actions-20261219-v1";
config.HOTFIX_VERSION += "-review-schedule-conflicts-20261220-v1";
config.HOTFIX_VERSION += "-review-schedule-delta-20261220-v1";
config.HOTFIX_VERSION += "-review-availability-delta-20261220-v1";
config.HOTFIX_VERSION += "-edit-three-way-20261220-v1";
config.HOTFIX_VERSION += "-review-clock-v1";
config.HOTFIX_VERSION += "-review-clock-v2";
config.HOTFIX_VERSION += "-review-timeout-20261221-v1";
config.HOTFIX_VERSION += "-review-impact-20261222-v1";
config.HOTFIX_VERSION += "-direct-activities-20261222-v1";
config.HOTFIX_VERSION += "-admin-delete-dialog-20261222-v1";
config.HOTFIX_VERSION += "-activity-operations-20261222-v1";
config.HOTFIX_VERSION += "-gefen-ministry-20261222-v1";
config.HOTFIX_VERSION += "-gefen-documents-20261222-v2";
config.HOTFIX_VERSION += "-activity-client-schools-v1";
config.HOTFIX_VERSION += "-client-institution-link-v1";

config.HOTFIX_VERSION += "-gefen-four-tabs-2027-v2";
config.HOTFIX_VERSION += "-makers-lab-catalog-20261225-v1";
config.HOTFIX_VERSION += "-attendance-course-bonuses-20261226-v1";
config.HOTFIX_VERSION += "-attendance-bonus-missing-rpc-20261226-v1";
config.HOTFIX_VERSION += "-attendance-review-status-labels-20261226-v1";
config.HOTFIX_VERSION += "-attendance-payroll-summary-pdf-20261226-v2";
config.HOTFIX_VERSION += "-attendance-meeting-numbers-per-activity-20261226-v1";
config.HOTFIX_VERSION += "-activity-linked-attendance-20261226-v1";
config.HOTFIX_VERSION += "-course-close-revalidation-v1";

config.HOTFIX_VERSION += '-activity-funding-manual-billing-20261228-v1';
config.HOTFIX_VERSION += '-finance-completion-advance-20261228-v1';
config.HOTFIX_VERSION += '-base-route-approved-coordinates-20261228-v1';
config.HOTFIX_VERSION += '-base-route-failure-details-20261228-v1';
config.HOTFIX_VERSION += '-attendance-same-institution-waiting-gap-20261228-v1';
config.HOTFIX_VERSION += '-attendance-month-end-travel-review-load-20261229-v1';
config.HOTFIX_VERSION += '-reduce-dashboard-load-20261229-v1';
config.HOTFIX_VERSION += '-skip-unused-summer-contacts-20261229-v1';
config.HOTFIX_VERSION += '-recover-stalled-dashboard-reads-20261230-v1';

config.HOTFIX_VERSION += '-due-staff-messages-20261230-v1';

config.HOTFIX_VERSION += '-paired-counters-20261230-v1';

config.HOTFIX_VERSION += '-feedback-snapshot-20261230-v1';

config.HOTFIX_VERSION += '-notification-rejoin-20261230-v1';

config.HOTFIX_VERSION += "-prepaid-meeting-scope-v1";
config.HOTFIX_VERSION += "-billing-completion-evidence-v1";
config.HOTFIX_VERSION += '-feedback-audit-exempt-overview-20261231-v1';
config.HOTFIX_VERSION += '-research-meetings-bio-20270102-v1';
