import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from '@playwright/test';
import { ROLE_PERMISSION_TEMPLATES } from '../frontend/src/capability-registry.js';

const ROOT_DIR = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

function resolveChromeExecutable() {
  const candidates = [
    process.env.ATTENDANCE_TEST_CHROMIUM_PATH,
    '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    typeof chromium.executablePath === 'function' ? chromium.executablePath() : ''
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

test('activities_manager attendance review regression contracts (RC1-RC7)', async () => {
  const [bridgeSrc, apiSrc, controlSrc, migrationSrc, boardRuntimeSrc, workspaceRuntimeSrc] = await Promise.all([
    readFile(path.join(ROOT_DIR, 'frontend/src/payroll-attendance-v2-bridge.js'), 'utf8'),
    readFile(path.join(ROOT_DIR, 'frontend/src/api.js'), 'utf8'),
    readFile(path.join(ROOT_DIR, 'frontend/src/screens/attendance-control.js'), 'utf8'),
    readFile(path.join(ROOT_DIR, 'supabase/migrations/20261203092420_fix_activities_manager_attendance_review.sql'), 'utf8'),
    readFile(path.join(ROOT_DIR, 'frontend/src/manager-board-runtime.js'), 'utf8'),
    readFile(path.join(ROOT_DIR, 'frontend/src/manager-board-workspace-runtime.js'), 'utf8')
  ]);

  // RC1: legacy travel compensation blocking only applies before 2026-11-01
  assert.match(migrationSrc, /v_row\.report_date < date '2026-11-01'/);
  assert.match(controlSrc, /entryDate < '2026-11-01'/);
  const bulkFnStart = migrationSrc.indexOf('create or replace function public.manager_bulk_course_review');
  const bulkFnEnd = migrationSrc.indexOf('$function$;', bulkFnStart);
  assert.ok(bulkFnStart !== -1 && bulkFnEnd !== -1);
  assert.doesNotMatch(
    migrationSrc.slice(bulkFnStart, bulkFnEnd),
    /attendance_travel_compensations/
  );

  // RC2: context_changed daily travel uses "תיקון ואישור" / "דחייה" cleanly
  assert.match(migrationSrc, /if p_decision = 'approve' and v_context_changed then[\s\S]*attendance_travel_route_changed/);
  assert.match(migrationSrc, /'context_changed'/);
  assert.match(bridgeSrc, /תיקון ואישור/);
  assert.match(controlSrc, /contextChanged = record\.context_changed === true && record\.review_status === 'pending_review'/);
  assert.match(controlSrc, /contextChanged[\s\S]*?data-daily-travel-review="approve"/);
  assert.match(controlSrc, /syncDailyTravelAfterRecordChange/);

  // RC3: activities_manager approvals & dashboard extras use SECURITY DEFINER RPCs and handle typeof state
  assert.match(apiSrc, /typeof state !== 'undefined'/);
  assert.match(apiSrc, /supabase\.rpc\('get_payroll_control_approvals_for_review'/);
  assert.match(apiSrc, /supabase\.rpc\('get_attendance_review_dashboard_extras'/);
  assert.match(migrationSrc, /status in \('admin_approved', 'approved_for_payroll'\)/);

  // RC4: empty timestamp string never sent as p_expected_updated_at & cancellation records not editable
  assert.match(bridgeSrc, /recordUpdatedAt:\s*text\(row\.record_updated_at\)\s*\|\|\s*null/);
  assert.match(bridgeSrc, /p_expected_updated_at:\s*text\(expectedUpdatedAt\)\s*\|\|\s*null/);
  assert.match(controlSrc, /recordGenerationKind !== 'daily_travel_cancellation'/);
  assert.match(migrationSrc, /nullif\(trim\(coalesce\(p_fields->>'expectedUpdatedAt', ''\)\), ''\)::timestamptz/);

  // RC5: inactive instructor finalization & attachments policy aligned with attendance_manager_can_review_employee
  assert.match(migrationSrc, /manager_finalize_attendance_month_review[\s\S]*attendance_manager_can_review_employee/);
  assert.match(migrationSrc, /create policy attendance_attachments_storage_select_control/);

  // RC6: UI permission & double-click protections
  assert.match(controlSrc, /expenseReviewHtml\(employee\.id, currentEmployeeCanMutate\)/);
  assert.match(controlSrc, /lockActionGroup/);
  assert.match(controlSrc, /employeeId: txt\(initialTarget\?\.employeeId \|\| selected\[0\]\?\.attendance\?\.employeeId\)/);

  // RC7: Prevent 30ms MutationObserver starvation loop in manager-board-runtime & restore tab after user loads
  assert.match(boardRuntimeSrc, /mobileBrand\.textContent\s*!==\s*'לוח מנהל'/);
  assert.match(workspaceRuntimeSrc, /restoredTabWithUser/);
  assert.match(workspaceRuntimeSrc, /label\.textContent\s*!==\s*nextLabel/);
});

test('activities_manager full real-browser E2E under strict RLS constraints', { timeout: 120000 }, async (t) => {
  const chromePath = resolveChromeExecutable();
  if (!chromePath) {
    t.skip('Chromium executable not available in environment');
    return;
  }

  const captureArtifacts = process.env.ATTENDANCE_CAPTURE_ARTIFACTS === '1';
  const artifactsDir = '/opt/cursor/artifacts';
  const frameTempDir = captureArtifacts ? '/tmp/cursor-attendance-e2e-frames' : null;
  if (captureArtifacts) {
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.rmSync(frameTempDir, { recursive: true, force: true });
    fs.mkdirSync(frameTempDir, { recursive: true });
  }

  const viteServer = await createServer({
    root: ROOT_DIR,
    logLevel: 'silent',
    plugins: [
      {
        name: 'strip-cache-bust-query-for-vite-dev',
        enforce: 'pre',
        transformIndexHtml(html) {
          return html.replace(/\?v=[A-Za-z0-9._-]+/g, '');
        },
        resolveId(source, importer) {
          if (source.includes('?v=')) {
            return this.resolve(source.replace(/\?v=[A-Za-z0-9._-]+/g, ''), importer, { skipSelf: true });
          }
          return null;
        }
      }
    ],
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: false
    }
  });
  await viteServer.listen();
  const address = viteServer.httpServer.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  // Stateful PostgreSQL / Supabase RLS+RPC simulator enforcing strict activities_manager constraints
  const MANAGER_AUTH_ID = '44c1e511-2e75-43c0-a1dc-135333bf9158';
  const MANAGER_USER = {
    user_id: '5000',
    emp_id: '5000',
    username: 'giln',
    name: 'גיל נאמן',
    full_name: 'גיל נאמן',
    role: 'activities_manager',
    active: 'yes',
    is_active: true,
    auth_user_id: MANAGER_AUTH_ID,
    auth_email: 'giln@taasiyeda.org.il',
    permissions: {
      ...ROLE_PERMISSION_TEMPLATES.activities_manager,
      view_manager_tracking: 'yes'
    }
  };

  // Team roster for giln (note: 1538 belongs to another manager hilar and must NEVER leak)
  const teamEmployees = [
    { emp_id: 1540, full_name: 'יעל מדריכה', active: 'yes', direct_manager: 'גיל נאמן', team: 'גיל נאמן', emp_type: 'hourly', activity_manager: 'גיל נאמן' },
    { emp_id: 1544, full_name: 'דן מדריך', active: 'yes', direct_manager: 'גיל נאמן', team: 'גיל נאמן', emp_type: 'hourly', activity_manager: 'גיל נאמן' },
    { emp_id: 1551, full_name: 'נועה טרם-הוגש', active: 'yes', direct_manager: 'גיל נאמן', team: 'גיל נאמן', emp_type: 'hourly', activity_manager: 'גיל נאמן' },
    { emp_id: 1552, full_name: 'אורי חתום', active: 'yes', direct_manager: 'גיל נאמן', team: 'גיל נאמן', emp_type: 'hourly', activity_manager: 'גיל נאמן' },
    { emp_id: 1553, full_name: 'רוני לא-פעילה', active: 'no', direct_manager: 'גיל נאמן', team: 'גיל נאמן', emp_type: 'hourly', activity_manager: 'גיל נאמן' }
  ];
  const ownEmpIds = new Set(teamEmployees.map((e) => String(e.emp_id)));

  const dbState = {
    seq: 100,
    tick: 1,
    nextTs() {
      this.tick += 1;
      const sec = String(this.tick % 60).padStart(2, '0');
      const min = String(10 + Math.floor(this.tick / 60)).padStart(2, '0');
      return `2026-12-03T10:${min}:${sec}.000Z`;
    },
    records: [
      {
        id: '00000000-0000-4000-8000-000000001540',
        emp_id: 1540,
        employee_name: 'יעל מדריכה',
        report_date: '2026-11-12',
        start_time: '09:00',
        end_time: '11:00',
        activity_type: 'קורס',
        program_name: 'רובוטיקה מתקדמת',
        school_name: 'אורט מרכז',
        municipality: 'תל אביב',
        session_number: '3',
        activity_row_id: 'act-course-1540',
        kilometers: 14,
        public_transport: false,
        public_transport_cost: 0,
        total_expenses: 0,
        expenses_details: '',
        notes: 'מפגש רגיל',
        employment_type: 'hourly',
        attachments: [{ file_name: 'receipt-1540.pdf', storage_path: '1540/receipt-1540.pdf' }],
        generation_kind: '',
        source_record_id: null,
        updated_at: '2026-11-28T08:00:00.000Z'
      },
      {
        id: '00000000-0000-4000-8000-000000001541',
        emp_id: 1540,
        employee_name: 'יעל מדריכה',
        report_date: '2026-11-12',
        start_time: '11:00',
        end_time: '11:30',
        activity_type: 'ביטול זמן',
        program_name: 'ביטול זמן נסיעה',
        school_name: 'אורט מרכז',
        municipality: 'תל אביב',
        session_number: '',
        activity_row_id: '',
        kilometers: 0,
        public_transport: false,
        public_transport_cost: 0,
        total_expenses: 0,
        expenses_details: '',
        notes: '',
        employment_type: 'hourly',
        attachments: [],
        generation_kind: 'daily_travel_cancellation',
        source_record_id: 'dt-1540-1112',
        updated_at: '2026-11-28T08:05:00.000Z'
      },
      {
        id: '00000000-0000-4000-8000-000000001542',
        emp_id: 1540,
        employee_name: 'יעל מדריכה',
        report_date: '2026-11-19',
        start_time: '09:00',
        end_time: '11:00',
        activity_type: 'קורס',
        program_name: 'רובוטיקה מתקדמת',
        school_name: 'אורט מרכז',
        municipality: 'תל אביב',
        session_number: '4',
        activity_row_id: 'act-course-1540',
        kilometers: 0,
        public_transport: false,
        public_transport_cost: 0,
        total_expenses: 0,
        expenses_details: '',
        notes: '',
        employment_type: 'hourly',
        attachments: [],
        generation_kind: '',
        source_record_id: null,
        updated_at: '2026-11-28T08:10:00.000Z'
      },
      {
        id: '00000000-0000-4000-8000-000000001544',
        emp_id: 1544,
        employee_name: 'דן מדריך',
        report_date: '2026-11-10',
        start_time: '10:00',
        end_time: '12:00',
        activity_type: 'סדנה',
        program_name: 'בינה מלאכותית',
        school_name: 'תיכון חדש',
        municipality: 'חיפה',
        session_number: '1',
        activity_row_id: 'act-workshop-1544',
        kilometers: 10,
        public_transport: false,
        public_transport_cost: 0,
        total_expenses: 0,
        expenses_details: '',
        notes: 'רשומה עם פיצוי נסיעה ישן',
        employment_type: 'hourly',
        attachments: [],
        generation_kind: '',
        source_record_id: null,
        updated_at: '2026-11-28T09:00:00.000Z'
      },
      {
        id: '00000000-0000-4000-8000-000000001551',
        emp_id: 1551,
        employee_name: 'נועה טרם-הוגש',
        report_date: '2026-11-11',
        start_time: '09:00',
        end_time: '10:30',
        activity_type: 'הדרכה',
        program_name: 'טיוטה שטרם הוגשה',
        school_name: 'תיכון א',
        municipality: 'תל אביב',
        session_number: '1',
        activity_row_id: '',
        kilometers: 0,
        public_transport: false,
        public_transport_cost: 0,
        total_expenses: 0,
        expenses_details: '',
        notes: 'טיוטת מדריך',
        employment_type: 'hourly',
        attachments: [],
        generation_kind: '',
        source_record_id: null,
        updated_at: '2026-11-27T10:00:00.000Z'
      },
      {
        id: '00000000-0000-4000-8000-000000001540-oct',
        emp_id: 1540,
        employee_name: 'יעל מדריכה',
        report_date: '2026-10-14',
        start_time: '09:00',
        end_time: '11:00',
        activity_type: 'קורס',
        program_name: 'רובוטיקה מתקדמת',
        school_name: 'אורט מרכז',
        municipality: 'תל אביב',
        session_number: '1',
        activity_row_id: 'act-course-1540',
        kilometers: 0,
        public_transport: false,
        public_transport_cost: 0,
        total_expenses: 0,
        expenses_details: '',
        notes: '',
        employment_type: 'hourly',
        attachments: [],
        generation_kind: '',
        source_record_id: null,
        updated_at: '2026-10-31T10:00:00.000Z'
      },
      {
        id: '00000000-0000-4000-8000-000000001552',
        emp_id: 1552,
        employee_name: 'אורי חתום',
        report_date: '2026-11-05',
        start_time: '08:30',
        end_time: '10:30',
        activity_type: 'הדרכה',
        program_name: 'סייבר',
        school_name: 'ריאלי',
        municipality: 'חיפה',
        session_number: '1',
        activity_row_id: '',
        kilometers: 0,
        public_transport: false,
        public_transport_cost: 0,
        total_expenses: 0,
        expenses_details: '',
        notes: '',
        employment_type: 'hourly',
        attachments: [],
        generation_kind: '',
        source_record_id: null,
        updated_at: '2026-11-25T10:00:00.000Z'
      },
      {
        id: '00000000-0000-4000-8000-000000001553',
        emp_id: 1553,
        employee_name: 'רוני לא-פעילה',
        report_date: '2026-11-08',
        start_time: '09:00',
        end_time: '10:00',
        activity_type: 'סדנה',
        program_name: 'סדנת סגירה',
        school_name: 'מקיף ח',
        municipality: 'באר שבע',
        session_number: '1',
        activity_row_id: '',
        kilometers: 0,
        public_transport: false,
        public_transport_cost: 0,
        total_expenses: 0,
        expenses_details: '',
        notes: '',
        employment_type: 'hourly',
        attachments: [],
        generation_kind: '',
        source_record_id: null,
        updated_at: '2026-11-26T10:00:00.000Z'
      },
      // Cross-team instructor (must NOT leak to giln)
      {
        id: '00000000-0000-4000-8000-000000001538',
        emp_id: 1538,
        employee_name: 'מדריך צוות אחר',
        report_date: '2026-11-11',
        start_time: '09:00',
        end_time: '11:00',
        activity_type: 'קורס',
        program_name: 'סודי',
        school_name: 'אחר',
        municipality: 'אחר',
        session_number: '1',
        activity_row_id: '',
        kilometers: 0,
        public_transport: false,
        public_transport_cost: 0,
        total_expenses: 0,
        expenses_details: '',
        notes: '',
        employment_type: 'hourly',
        attachments: [],
        generation_kind: '',
        source_record_id: null,
        updated_at: '2026-11-28T07:00:00.000Z'
      }
    ],
    reviews: new Map([
      ['00000000-0000-4000-8000-000000001541', { record_id: '00000000-0000-4000-8000-000000001541', approved: true }],
      ['00000000-0000-4000-8000-000000001552', { record_id: '00000000-0000-4000-8000-000000001552', approved: true }]
    ]),
    workflows: new Map([
      ['1540|2026-11', { employee_id: '1540', month_key: '2026-11', attendance_submission_status: 'submitted', workflow_status: 'submitted', submitted_at: '2026-11-30T10:00:00.000Z', manager_approved_at: null, manager_approved_by: null }],
      ['1544|2026-11', { employee_id: '1544', month_key: '2026-11', attendance_submission_status: 'submitted', workflow_status: 'submitted', submitted_at: '2026-11-30T11:00:00.000Z', manager_approved_at: null, manager_approved_by: null }],
      ['1551|2026-11', { employee_id: '1551', month_key: '2026-11', attendance_submission_status: 'open', workflow_status: 'not_submitted', submitted_at: null, manager_approved_at: null, manager_approved_by: null }],
      ['1552|2026-11', { employee_id: '1552', month_key: '2026-11', attendance_submission_status: 'locked', workflow_status: 'manager_approved', submitted_at: '2026-11-29T09:00:00.000Z', manager_approved_at: '2026-12-01T14:00:00.000Z', manager_approved_by: 'גיל נאמן' }],
      ['1553|2026-11', { employee_id: '1553', month_key: '2026-11', attendance_submission_status: 'submitted', workflow_status: 'submitted', submitted_at: '2026-11-30T12:00:00.000Z', manager_approved_at: null, manager_approved_by: null }],
      ['1540|2026-10', { employee_id: '1540', month_key: '2026-10', attendance_submission_status: 'locked', workflow_status: 'approved', submitted_at: '2026-10-31T10:00:00.000Z', manager_approved_at: '2026-11-02T10:00:00.000Z', manager_approved_by: 'גיל נאמן', payroll_approved_at: '2026-11-03T09:00:00.000Z' }]
    ]),
    approvals: [
      {
        id: 'apr-1540-2026-10',
        employee_id: '1540',
        employee_name: 'יעל מדריכה',
        month_key: '2026-10',
        status: 'admin_approved',
        approved_by_name: 'אדמין שכר',
        approved_at: '2026-11-03T09:30:00.000Z',
        pdf_storage_path: 'approvals/1540-2026-10.pdf'
      },
      {
        id: 'apr-1538-2026-10',
        employee_id: '1538',
        employee_name: 'מדריך צוות אחר',
        month_key: '2026-10',
        status: 'approved_for_payroll',
        approved_by_name: 'אדמין שכר',
        approved_at: '2026-11-03T09:30:00.000Z',
        pdf_storage_path: 'approvals/1538-2026-10.pdf'
      }
    ],
    dailyTravel: [
      {
        id: 'dt-1540-1112',
        emp_id: 1540,
        employee_name: 'יעל מדריכה',
        travel_date: '2026-11-12',
        total_km: 18,
        cancellation_minutes: 30,
        public_transport_cost: 0,
        approved_km: null,
        approved_cancellation_minutes: null,
        approved_public_transport_cost: null,
        review_status: 'pending_review',
        context_changed: false,
        no_travel: false,
        legs: [{ from: 'בית', to: 'אורט מרכז', minutes: 30, kilometers: 18, mode: 'car' }]
      },
      {
        id: 'dt-1540-1119',
        emp_id: 1540,
        employee_name: 'יעל מדריכה',
        travel_date: '2026-11-19',
        total_km: 0,
        cancellation_minutes: 0,
        public_transport_cost: 0,
        approved_km: 0,
        approved_cancellation_minutes: 0,
        approved_public_transport_cost: 0,
        review_status: 'approved',
        context_changed: false,
        no_travel: true,
        legs: []
      },
      {
        id: 'dt-1553-1108',
        emp_id: 1553,
        employee_name: 'רוני לא-פעילה',
        travel_date: '2026-11-08',
        total_km: 0,
        cancellation_minutes: 0,
        public_transport_cost: 0,
        approved_km: 0,
        approved_cancellation_minutes: 0,
        approved_public_transport_cost: 0,
        review_status: 'approved',
        context_changed: false,
        no_travel: true,
        legs: []
      }
    ],
    expenses: [
      {
        id: 'exp-1540-1112',
        emp_id: 1540,
        employee_name: 'יעל מדריכה',
        team: 'גיל נאמן',
        expense_date: '2026-11-12',
        expense_type: 'חניה',
        amount: 35,
        approved_amount: null,
        details: 'חניון אורט מרכז',
        review_status: 'pending_review',
        attachments: []
      }
    ],
    // Legacy pending travel compensation on >= 2026-11-01 record (must NOT deadlock approval for emp 1544!)
    legacyTravelCompensations: [
      {
        source_id: 'legacy-1544-1110',
        emp_id: 1544,
        report_date: '2026-11-10',
        review_status: 'pending'
      }
    ],
    activities: [
      {
        id: 'act-course-1540',
        row_id: 'act-course-1540',
        emp_id: 1540,
        instructor_name: 'יעל מדריכה',
        school: 'אורט מרכז',
        school_name: 'אורט מרכז',
        municipality: 'תל אביב',
        authority_name: 'תל אביב',
        activity_type: 'קורס',
        activity_name: 'רובוטיקה מתקדמת',
        start_time: '09:00',
        end_time: '11:00',
        activity_manager: 'גיל נאמן',
        activity_season: 'school_2027',
        date_1: '2026-11-12',
        date_2: '2026-11-19',
        meetings: [
          { date: '2026-11-12', meeting_no: 3, start_time: '09:00', end_time: '11:00' },
          { date: '2026-11-19', meeting_no: 4, start_time: '09:00', end_time: '11:00' }
        ]
      }
    ],
    rpcCalls: [],
    rlsDirectTableBlocks: [],
    delayNextExpenseMs: 0
  };

  const monthFromDateRange = (args = {}) => {
    const raw = String(args.p_month_key || args.p_from_date || '2026-11').slice(0, 7);
    return /^\d{4}-\d{2}$/.test(raw) ? raw : '2026-11';
  };

  const computeHours = (startTime, endTime) => {
    const [sh, sm] = String(startTime || '0:0').split(':').map(Number);
    const [eh, em] = String(endTime || '0:0').split(':').map(Number);
    const mins = (eh * 60 + em) - (sh * 60 + sm);
    return mins > 0 ? Math.round((mins / 60) * 100) / 100 : 0;
  };

  const mapRecordRow = (row) => ({
    ...row,
    record_id: row.id,
    employee_id: String(row.emp_id),
    team: 'גיל נאמן',
    work_hours: row.work_hours ?? computeHours(row.start_time, row.end_time),
    record_updated_at: row.updated_at,
    report_date: row.report_date,
    attendance_date: row.report_date
  });

  const buildSnapshotPayload = (empId, monthKey) => {
    const idStr = String(empId);
    if (!ownEmpIds.has(idStr)) return { error: { code: '42501', message: 'attendance_review_forbidden' } };
    const monthRecords = dbState.records
      .filter((r) => String(r.emp_id) === idStr && r.report_date.startsWith(`${monthKey}-`))
      .map(mapRecordRow);
    const reviews = monthRecords
      .filter((r) => dbState.reviews.get(r.id)?.approved)
      .map((r) => ({ record_id: r.id, employee_id: idStr, month_key: monthKey }));
    const wf = dbState.workflows.get(`${idStr}|${monthKey}`) || {
      employee_id: idStr,
      month_key: monthKey,
      attendance_submission_status: 'open',
      workflow_status: 'not_submitted',
      submitted_at: null,
      manager_approved_at: null,
      manager_approved_by: null
    };
    const dailyTravel = dbState.dailyTravel.filter(
      (d) => String(d.emp_id) === idStr && d.travel_date.startsWith(`${monthKey}-`)
    );
    const expenses = dbState.expenses.filter(
      (e) => String(e.emp_id) === idStr && e.expense_date.startsWith(`${monthKey}-`)
    );
    const approvals = dbState.approvals.filter(
      (a) => String(a.employee_id) === idStr && a.month_key === monthKey
    );
    const activities = dbState.activities.filter((a) => String(a.emp_id) === idStr);
    const travelComps = dbState.legacyTravelCompensations.filter(
      (c) => String(c.emp_id) === idStr && c.report_date.startsWith(`${monthKey}-`)
    );
    return {
      employee_id: idStr,
      month_key: monthKey,
      records: monthRecords,
      record_reviews: reviews,
      workflow: [wf],
      approvals,
      daily_travel_reports: dailyTravel,
      expense_reports: expenses,
      travel_overlaps: [],
      travel_compensations: travelComps,
      orphan_daily_travel_reports: [],
      activities,
      training_schedule: [],
      expense_source_available: true,
      travel_source_available: true,
      attendance_identities: teamEmployees.map((e) => ({ emp_id: e.emp_id, full_name: e.full_name, active: e.active })),
      handoff_statuses: [],
      post_approval_audit: []
    };
  };

  const handleRpc = async (fn, args = {}) => {
    dbState.rpcCalls.push({ fn, args: structuredClone(args) });
    switch (fn) {
      case 'lookup_login_user_by_username':
      case 'get_current_app_user':
        return { data: [MANAGER_USER] };
      case 'get_payroll_attendance_team_roster_for_month':
        return {
          data: teamEmployees.map((e) => ({
            employee_id: String(e.emp_id),
            employee_name: e.full_name,
            employment_type: e.emp_type || 'hourly',
            team: e.team || e.direct_manager,
            active: e.active
          }))
        };
      case 'get_manager_attendance_review_snapshot': {
        const res = buildSnapshotPayload(args.p_employee_id, args.p_month_key || '2026-11');
        return res.error ? { status: 403, error: res.error } : { data: res };
      }
      case 'get_payroll_control_approvals_for_review': {
        const reqIds = Array.isArray(args.p_employee_ids) ? args.p_employee_ids.map(String) : [...ownEmpIds];
        return {
          data: dbState.approvals.filter(
            (a) => ownEmpIds.has(String(a.employee_id))
              && reqIds.includes(String(a.employee_id))
              && (!args.p_month_key || a.month_key === args.p_month_key)
          )
        };
      }
      case 'get_attendance_review_dashboard_extras': {
        const reqIds = Array.isArray(args.p_employee_ids) ? args.p_employee_ids.map(String) : [...ownEmpIds];
        const fromD = String(args.p_from_date || '2026-11-01');
        const toD = String(args.p_to_date || '2026-11-30');
        return {
          data: {
            expense_source_available: true,
            expenses: dbState.expenses
              .filter((e) => ownEmpIds.has(String(e.emp_id)) && reqIds.includes(String(e.emp_id)) && e.expense_date >= fromD && e.expense_date <= toD)
              .map((e) => ({ ...e, total_expenses: e.approved_amount ?? e.amount })),
            attendance_identities: teamEmployees.map((e) => ({ emp_id: e.emp_id, full_name: e.full_name, active: e.active }))
          }
        };
      }
      case 'get_attendance_review_bundle': {
        const records = await handleRpc('get_attendance_review_records', args);
        const travel = await handleRpc('get_payroll_attendance_travel_compensations', args);
        const locations = await handleRpc('get_payroll_attendance_location_contexts', args);
        return {
          data: {
            records: records.data || [],
            travel_compensations: travel.data || [],
            locations: locations.data || []
          }
        };
      }
      case 'get_attendance_review_records': {
        const reqIds = Array.isArray(args.p_employee_ids) ? args.p_employee_ids.map(String) : [...ownEmpIds];
        const fromD = String(args.p_from_date || '2026-11-01');
        const toD = String(args.p_to_date || '2026-11-30');
        return {
          data: dbState.records
            .filter((r) => ownEmpIds.has(String(r.emp_id)) && reqIds.includes(String(r.emp_id)) && r.report_date >= fromD && r.report_date <= toD)
            .map(mapRecordRow)
        };
      }
      case 'get_payroll_attendance_month_statuses': {
        const mk = monthFromDateRange(args);
        const reqIds = Array.isArray(args.p_employee_ids) ? args.p_employee_ids.map(String) : [...ownEmpIds];
        return {
          data: reqIds
            .filter((id) => ownEmpIds.has(id))
            .map((id) => dbState.workflows.get(`${id}|${mk}`) || {
              employee_id: id, month_key: mk, attendance_submission_status: 'open', workflow_status: 'not_submitted'
            })
        };
      }
      case 'get_manager_attendance_record_reviews': {
        const ids = Array.isArray(args.p_record_ids) ? args.p_record_ids : [];
        return {
          data: ids.filter((id) => dbState.reviews.get(id)?.approved).map((id) => ({ record_id: id }))
        };
      }
      case 'get_payroll_attendance_course_activities': {
        const reqIds = Array.isArray(args.p_employee_ids) ? args.p_employee_ids.map(String) : [...ownEmpIds];
        return { data: dbState.activities.filter((a) => reqIds.includes(String(a.emp_id))) };
      }
      case 'get_payroll_attendance_travel_compensations': {
        const reqIds = Array.isArray(args.p_employee_ids) ? args.p_employee_ids.map(String) : [...ownEmpIds];
        const fromD = String(args.p_from_date || '2026-11-01');
        const toD = String(args.p_to_date || '2026-11-30');
        return {
          data: dbState.legacyTravelCompensations.filter(
            (c) => ownEmpIds.has(String(c.emp_id)) && reqIds.includes(String(c.emp_id)) && c.report_date >= fromD && c.report_date <= toD
          )
        };
      }
      case 'av2_list_daily_travel_for_review': {
        const reqIds = Array.isArray(args.p_employee_ids) ? args.p_employee_ids.map(String) : [...ownEmpIds];
        const fromD = String(args.p_from_date || '2026-11-01');
        const toD = String(args.p_to_date || '2026-11-30');
        return {
          data: dbState.dailyTravel.filter(
            (d) => ownEmpIds.has(String(d.emp_id)) && reqIds.includes(String(d.emp_id)) && d.travel_date >= fromD && d.travel_date <= toD
          )
        };
      }
      case 'get_manager_attendance_handoff_statuses': {
        const reqIds = Array.isArray(args.p_employee_ids) ? args.p_employee_ids.map(String) : [...ownEmpIds];
        const mk = String(args.p_month_key || '');
        const rows = [];
        for (const id of reqIds) {
          if (!ownEmpIds.has(id)) continue;
          const apr = dbState.approvals.find(
            (a) => String(a.employee_id) === id && a.month_key === mk && ['admin_approved', 'approved_for_payroll'].includes(a.status)
          );
          rows.push({ employee_id: Number(id), final_status: apr ? apr.status : null });
        }
        return { data: rows };
      }
      case 'av2_list_orphan_daily_travel_for_review':
      case 'av2_list_travel_payroll_overlaps':
      case 'get_manager_attendance_postapproval_changes':
      case 'get_manager_attendance_post_approval_audit':
      case 'get_payroll_attendance_location_contexts':
      case 'get_payroll_attendance_route_cache':
      case 'get_instructor_employee_file_snapshot':
        return { data: [] };
      case 'av2_list_expenses': {
        const reqIds = Array.isArray(args.p_emp_ids) ? args.p_emp_ids.map(String) : [...ownEmpIds];
        const fromD = String(args.p_from || args.p_from_date || '2026-11-01');
        const toD = String(args.p_to || args.p_to_date || '2026-11-30');
        return {
          data: dbState.expenses.filter(
            (e) => ownEmpIds.has(String(e.emp_id)) && reqIds.includes(String(e.emp_id)) && e.expense_date >= fromD && e.expense_date <= toD
          )
        };
      }
      case 'set_manager_attendance_record_review': {
        // Strict RC4 check: reject empty string passed to timestamptz
        if (args.p_expected_updated_at === '') {
          return { status: 400, error: { code: '22007', message: 'invalid input syntax for type timestamp with time zone: ""' } };
        }
        const rec = dbState.records.find((r) => r.id === args.p_record_id);
        if (!rec || !ownEmpIds.has(String(rec.emp_id))) {
          return { status: 403, error: { code: '42501', message: 'attendance_review_forbidden' } };
        }
        if (args.p_approved && rec.report_date < '2026-11-01') {
          const pendingLegacy = dbState.legacyTravelCompensations.some(
            (c) => String(c.emp_id) === String(rec.emp_id) && c.report_date === rec.report_date && c.review_status === 'pending'
          );
          if (pendingLegacy) return { status: 400, error: { code: 'P0001', message: 'travel_compensation_review_required' } };
        }
        dbState.reviews.set(rec.id, { record_id: rec.id, approved: Boolean(args.p_approved) });
        return { data: { record_id: rec.id, approved: Boolean(args.p_approved) } };
      }
      case 'update_payroll_attendance_record': {
        const payload = args.p_fields || args.p_payload || {};
        if (payload.expectedUpdatedAt === '') {
          return { status: 400, error: { code: '22007', message: 'invalid input syntax for type timestamp with time zone: ""' } };
        }
        const rec = dbState.records.find((r) => r.id === args.p_record_id);
        if (!rec || !ownEmpIds.has(String(rec.emp_id))) {
          return { status: 403, error: { code: '42501', message: 'attendance_review_forbidden' } };
        }
        if (payload.expectedUpdatedAt && rec.updated_at !== payload.expectedUpdatedAt) {
          return { status: 409, error: { code: '55000', message: 'attendance_record_changed' } };
        }
        if (payload.startTime !== undefined) rec.start_time = payload.startTime;
        if (payload.endTime !== undefined) rec.end_time = payload.endTime;
        if (payload.programName !== undefined) rec.program_name = payload.programName;
        if (payload.schoolName !== undefined) rec.school_name = payload.schoolName;
        if (payload.municipality !== undefined) rec.municipality = payload.municipality;
        if (payload.kilometers !== undefined) rec.kilometers = Number(payload.kilometers) || 0;
        if (payload.notes !== undefined) rec.notes = payload.notes;
        rec.updated_at = dbState.nextTs();

        // Simulate DB trigger invalidating daily travel when record changes
        const daily = dbState.dailyTravel.find(
          (d) => String(d.emp_id) === String(rec.emp_id) && d.travel_date === rec.report_date
        );
        if (daily) daily.context_changed = true;

        return { data: { success: true, id: rec.id, updated_at: rec.updated_at } };
      }
      case 'create_manager_attendance_record': {
        const payload = args.p_fields || args.p_payload || {};
        const empId = String(args.p_employee_id || payload.employeeId || '');
        if (!ownEmpIds.has(empId)) {
          return { status: 403, error: { code: '42501', message: 'attendance_review_forbidden' } };
        }
        dbState.seq += 1;
        const newId = `00000000-0000-4000-8000-${String(dbState.seq).padStart(12, '0')}`;
        const emp = teamEmployees.find((e) => String(e.emp_id) === empId);
        const created = {
          id: newId,
          emp_id: Number(empId),
          employee_name: emp?.full_name || empId,
          report_date: payload.attendanceDate,
          start_time: payload.startTime,
          end_time: payload.endTime,
          activity_type: payload.activityType,
          program_name: payload.programName || '',
          school_name: payload.schoolName || '',
          municipality: payload.municipality || '',
          session_number: payload.sessionNumber ? String(payload.sessionNumber) : '',
          activity_row_id: '',
          kilometers: Number(payload.kilometers || 0),
          public_transport: Boolean(payload.publicTransport),
          public_transport_cost: Number(payload.publicTransportCost || 0),
          total_expenses: Number(payload.totalExpenses || 0),
          expenses_details: payload.expensesDetails || '',
          notes: payload.notes || '',
          employment_type: 'hourly',
          attachments: [],
          generation_kind: '',
          source_record_id: null,
          updated_at: dbState.nextTs()
        };
        dbState.records.push(created);
        return { data: { success: true, ...mapRecordRow(created) } };
      }
      case 'delete_manager_attendance_record': {
        if (args.p_expected_updated_at === '') {
          return { status: 400, error: { code: '22007', message: 'invalid input syntax for type timestamp with time zone: ""' } };
        }
        const idx = dbState.records.findIndex((r) => r.id === args.p_record_id);
        if (idx === -1) return { status: 404, error: { code: 'P0002', message: 'attendance_record_not_found' } };
        dbState.records.splice(idx, 1);
        dbState.reviews.delete(args.p_record_id);
        return { data: { deleted: true, reopened: false } };
      }
      case 'av2_review_daily_travel': {
        const dt = dbState.dailyTravel.find(
          (d) => String(d.emp_id) === String(args.p_emp_id) && d.travel_date === (args.p_date || args.p_travel_date)
        );
        if (!dt) return { status: 404, error: { code: 'P0002', message: 'daily_travel_not_found' } };
        if (args.p_decision === 'approve' && dt.context_changed) {
          return { status: 400, error: { code: 'P0001', message: 'attendance_travel_route_changed' } };
        }
        dt.review_status = args.p_decision === 'approve'
          ? 'approved'
          : args.p_decision === 'correct'
            ? 'corrected'
            : 'rejected';
        dt.context_changed = false;
        dt.approved_km = args.p_km != null ? Number(args.p_km) : (args.p_decision === 'approve' ? dt.total_km : 0);
        dt.approved_cancellation_minutes = args.p_minutes != null ? Number(args.p_minutes) : (args.p_decision === 'approve' ? dt.cancellation_minutes : 0);
        return { data: dt };
      }
      case 'av2_review_expense': {
        if (dbState.delayNextExpenseMs > 0) {
          const ms = dbState.delayNextExpenseMs;
          dbState.delayNextExpenseMs = 0;
          await new Promise((r) => setTimeout(r, ms));
        }
        const expId = args.p_expense_id || args.p_id;
        const exp = dbState.expenses.find((e) => e.id === expId);
        if (!exp) return { status: 404, error: { code: 'P0002', message: 'expense_not_found' } };
        exp.review_status = args.p_decision === 'reject' ? 'rejected' : 'approved';
        const nextAmt = args.p_amount ?? args.p_approved_amount;
        if (nextAmt != null) exp.approved_amount = Number(nextAmt);
        return { data: exp };
      }
      case 'manager_bulk_course_review': {
        const reqRecords = Array.isArray(args.p_records)
          ? args.p_records
          : (Array.isArray(args.p_payload?.records) ? args.p_payload.records : []);
        const apply = Boolean(args.p_apply ?? args.p_payload?.apply);
        const empId = String(args.p_employee_id ?? args.p_payload?.employeeId ?? '');
        const eligible = [];
        for (const item of reqRecords) {
          const rec = dbState.records.find((r) => r.id === item.record_id && (!empId || String(r.emp_id) === empId));
          if (!rec) continue;
          const act = dbState.activities.find((a) => a.row_id === rec.activity_row_id);
          if (!act) continue;
          const alreadyApproved = Boolean(dbState.reviews.get(rec.id)?.approved);
          if (!alreadyApproved) {
            if (apply) dbState.reviews.set(rec.id, { record_id: rec.id, approved: true });
            eligible.push({ record_id: rec.id, eligible: true, approved: apply });
          }
        }
        return { data: eligible };
      }
      case 'manager_finalize_attendance_month_review': {
        const empId = String(args.p_employee_id || '');
        const mk = String(args.p_month_key || '');
        if (!ownEmpIds.has(empId)) return { status: 403, error: { code: '42501', message: 'attendance_review_forbidden' } };
        const wf = dbState.workflows.get(`${empId}|${mk}`);
        if (!wf || wf.workflow_status === 'not_submitted' || wf.workflow_status === 'reopened') {
          return { status: 400, error: { code: '22023', message: 'attendance_month_submission_required' } };
        }
        wf.workflow_status = 'manager_approved';
        wf.attendance_submission_status = 'locked';
        wf.manager_approved_at = dbState.nextTs();
        wf.manager_approved_by = 'גיל נאמן';
        wf.manager_approved_by_name = 'גיל נאמן';
        return { data: { ...wf, status: 'manager_approved' } };
      }
      case 'cancel_manager_attendance_signature': {
        if (args.p_expected_signed_at === '') {
          return { status: 400, error: { code: '22007', message: 'invalid input syntax for type timestamp with time zone: ""' } };
        }
        const wf = dbState.workflows.get(`${String(args.p_employee_id)}|${String(args.p_month_key)}`);
        if (!wf) return { status: 404, error: { code: 'P0002', message: 'workflow_not_found' } };
        wf.workflow_status = 'submitted';
        wf.attendance_submission_status = 'submitted';
        wf.manager_approved_at = null;
        wf.manager_approved_by = null;
        wf.manager_approved_by_name = null;
        return { data: { ...wf, status: 'submitted' } };
      }
      case 'manager_return_attendance_month_for_correction': {
        const wf = dbState.workflows.get(`${String(args.p_employee_id)}|${String(args.p_month_key)}`);
        if (!wf) return { status: 404, error: { code: 'P0002', message: 'workflow_not_found' } };
        wf.workflow_status = 'reopened';
        wf.attendance_submission_status = 'reopened';
        wf.manager_approved_at = null;
        wf.manager_approved_by = null;
        wf.manager_approved_by_name = null;
        wf.return_reason = String(args.p_reason || '');
        return { data: { ...wf, status: 'reopened', reason: wf.return_reason } };
      }
      case 'get_my_unread_notification_count':
      case 'list_my_notifications':
      case 'mark_notification_read':
      case 'get_staff_messages_for_user':
      case 'list_activity_coordination_notifications':
        return { data: [] };
      default:
        return { data: [] };
    }
  };

  const browser = await chromium.launch({
    executablePath: chromePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const timings = {};

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: 'he-IL',
      timezoneId: 'Asia/Jerusalem'
    });
    const page = await context.newPage();
    let cdp = null;
    let frameIndex = 0;
    const frameWrites = [];
    if (captureArtifacts) {
      cdp = await context.newCDPSession(page);
      cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
        const idx = frameIndex++;
        const file = path.join(frameTempDir, `frame-${String(idx).padStart(5, '0')}.jpg`);
        frameWrites.push(fs.promises.writeFile(file, Buffer.from(data, 'base64')));
        cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      });
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, everyNthFrame: 1 });
    }
    page.setDefaultTimeout(12000);
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
      if (msg.type() === 'warning') consoleErrors.push(`[warn] ${msg.text()}`);
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('favicon')) {
        if (res.status() >= 500 || res.url().startsWith(baseUrl)) {
          failedRequests.push(`${res.status()} ${res.url()}`);
        }
      }
    });

    await page.route('https://szinlhjuwyiyszdpsdop.supabase.co/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const pathname = url.pathname;
      const method = req.method();
      const accept = req.headers().accept || '';
      const wantsObject = accept.includes('application/vnd.pgrst.object+json');
      let body = null;
      try {
        body = req.postDataJSON();
      } catch {
        body = null;
      }

      const fulfillJson = (status, payload) => route.fulfill({
        status,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify(payload)
      });

      if (pathname === '/auth/v1/token') {
        const exp = Math.floor(Date.now() / 1000) + 3600;
        const userPayload = {
          id: MANAGER_AUTH_ID,
          aud: 'authenticated',
          role: 'authenticated',
          email: MANAGER_USER.auth_email,
          app_metadata: { provider: 'email', providers: ['email'] },
          user_metadata: { username: 'giln', name: MANAGER_USER.name }
        };
        const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
        const jwtToken = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({
          aud: 'authenticated',
          exp,
          sub: MANAGER_AUTH_ID,
          email: MANAGER_USER.auth_email,
          role: 'authenticated'
        })}.mock-signature`;
        return fulfillJson(200, {
          access_token: jwtToken,
          token_type: 'bearer',
          expires_in: 3600,
          expires_at: exp,
          refresh_token: 'mock-refresh-giln',
          user: userPayload
        });
      }

      if (pathname === '/auth/v1/user') {
        return fulfillJson(200, {
          id: MANAGER_AUTH_ID,
          aud: 'authenticated',
          role: 'authenticated',
          email: MANAGER_USER.auth_email
        });
      }

      if (pathname.startsWith('/rest/v1/rpc/')) {
        const fn = pathname.slice('/rest/v1/rpc/'.length);
        const result = await handleRpc(fn, body || {});
        if (result.error) {
          return fulfillJson(result.status || 400, result.error);
        }
        return fulfillJson(200, result.data);
      }

      if (pathname.startsWith('/rest/v1/')) {
        const table = pathname.slice('/rest/v1/'.length);
        // Strict RLS enforcement: activities_manager can read own users/personal_reports row ONLY;
        // direct table reads on payroll_control_approvals / attendance_records / expense_entries / daily_travel return RLS-empty!
        if (table === 'users') {
          if (method === 'GET') {
            return fulfillJson(wantsObject ? 200 : 200, wantsObject ? MANAGER_USER : [MANAGER_USER]);
          }
          return fulfillJson(200, wantsObject ? MANAGER_USER : [MANAGER_USER]);
        }
        if (table === 'personal_reports') {
          const ownProfile = {
            auth_user_id: MANAGER_AUTH_ID,
            user_id: MANAGER_USER.user_id,
            emp_id: MANAGER_USER.emp_id,
            full_name: MANAGER_USER.full_name
          };
          return fulfillJson(200, wantsObject ? ownProfile : [ownProfile]);
        }
        if (['payroll_control_approvals', 'attendance_records', 'expense_entries', 'attendance_daily_travel_reports'].includes(table)) {
          dbState.rlsDirectTableBlocks.push(`${method} ${table}`);
          return fulfillJson(200, wantsObject ? null : []);
        }
        if (table === 'activities') {
          return fulfillJson(200, dbState.activities);
        }
        if (table === 'contacts_instructors') {
          return fulfillJson(200, teamEmployees);
        }
        return fulfillJson(200, wantsObject ? null : []);
      }

      if (pathname.startsWith('/storage/v1/')) {
        return fulfillJson(200, { signedURL: `${baseUrl}/mock-attachment.pdf` });
      }

      return fulfillJson(200, {});
    });

    // Ensure window.open behaves cleanly in headless E2E (keep real system-dialog confirm modal!)
    await page.addInitScript(() => {
      window.open = () => ({ closed: false, focus() {}, close() {} });
    });

    // 1. Login as real activities_manager (`giln`)
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.locator('#loginForm').waitFor({ state: 'visible', timeout: 15000 });
    await page.fill('#userId', 'giln');
    await page.fill('#entryCode', '123456');
    await page.click('.login-submit');
    try {
      await page.locator('.app-shell #screenRoot').waitFor({ state: 'visible', timeout: 15000 });
    } catch (loginErr) {
      const loginText = await page.locator('body').innerText().catch(() => '');
      throw new Error(`Login failed (${loginErr.message}); console=${consoleErrors.join(' | ')}; pageErrors=${pageErrors.join(' | ')}; body=${loginText.slice(0, 400)}`);
    }

    const openManagerAttendanceWorkspace = async () => {
      const attendanceTabBtn = page.locator('[data-manager-workspace-tab="attendance"]').first();
      const boardBtn = page.locator('[data-manager-board-open="true"]').first();
      // For activities_manager, manager-board auto-opens via maybeAutoOpenForActivityManager()
      try {
        await Promise.race([
          attendanceTabBtn.waitFor({ state: 'visible', timeout: 10000 }),
          boardBtn.waitFor({ state: 'visible', timeout: 10000 })
        ]);
      } catch (navErr) {
        const diag = await page.evaluate(async () => {
          const res = performance.getEntriesByType('resource')
            .filter((r) => r.name.includes('supabase-client') || r.name.includes('state.js') || r.name.includes('manager-board-runtime'))
            .map((r) => r.name);
          const m = await import('/frontend/src/state.js');
          return {
            res,
            route: m.state?.route,
            role: m.state?.user?.role,
            hasBoardRoot: Boolean(document.querySelector('[data-manager-board-root]')),
            appChildren: document.getElementById('app')?.children?.length || 0,
            shellAttr: document.querySelector('.app-shell')?.getAttribute('data-current-route')
          };
        }).catch((e) => ({ evalErr: e.message }));
        const navHtml = await page.locator('.shell-nav').innerHTML().catch(() => '');
        throw new Error(`Manager board nav unavailable (${navErr.message}); console=${consoleErrors.join(' | ')}; pageErrors=${pageErrors.join(' | ')}; failedReq=${failedRequests.join(' | ')}; diag=${JSON.stringify(diag)}; nav=${navHtml.slice(0, 500)}`);
      }
      if (!(await attendanceTabBtn.isVisible().catch(() => false))) {
        await boardBtn.click();
        try {
          await attendanceTabBtn.waitFor({ state: 'visible', timeout: 15000 });
        } catch (tabErr) {
          const rootHtml = await page.locator('#screenRoot').innerHTML().catch(() => '');
          throw new Error(`Attendance tab unavailable (${tabErr.message}); console=${consoleErrors.join(' | ')}; pageErrors=${pageErrors.join(' | ')}; route=${await page.locator('.app-shell').getAttribute('data-current-route')}; screenRoot=${rootHtml.slice(0, 600)}`);
        }
      }
      return attendanceTabBtn;
    };

    // 2. Navigate to Manager Board -> Attendance Control tab
    const attendanceTab = await openManagerAttendanceWorkspace();

    const rosterLoadStart = Date.now();
    await attendanceTab.click();
    // Ensure we are on 2026-11 (mock data month)
    const monthLabel = page.locator('.manager-board-month-nav strong').first();
    for (let i = 0; i < 6; i += 1) {
      const txt = (await monthLabel.innerText()).trim();
      if (txt.includes('נובמבר') && txt.includes('2026')) break;
      if (txt.includes('דצמבר') && txt.includes('2026')) {
        await page.locator('.manager-board-month-nav [data-manager-board-month="-1"]').click();
      } else {
        break;
      }
      await page.waitForTimeout(200);
    }

    try {
      await page.locator('[data-manager-attendance-employee="1540"]').waitFor({ state: 'visible', timeout: 15000 });
    } catch (rosterErr) {
      const wsHtml = await page.locator('[data-manager-workspace-view]').innerHTML().catch(() => '');
      const monthTxt = await monthLabel.innerText().catch(() => '');
      throw new Error(`Roster row 1540 unavailable (${rosterErr.message}); month=${monthTxt}; ws=${wsHtml.slice(0, 800)}; console=${consoleErrors.join(' | ')}; pageErrors=${pageErrors.join(' | ')}; failedReq=${failedRequests.join(' | ')}`);
    }
    timings.rosterLoadMs = Date.now() - rosterLoadStart;

    // Cross-team instructor 1538 MUST NOT appear
    assert.equal(await page.locator('[data-manager-attendance-employee="1538"]').count(), 0);
    // Own-team active + inactive + unsubmitted + signed instructors MUST appear
    for (const id of ['1540', '1544', '1551', '1552', '1553']) {
      assert.equal(await page.locator(`[data-manager-attendance-employee="${id}"]`).count(), 1);
    }
    if (captureArtifacts) {
      await page.screenshot({ path: path.join(artifactsDir, '01-manager-roster.png'), fullPage: false });
    }

    // 3. Check read-only on unsubmitted instructor 1551
    await page.locator('[data-manager-attendance-open-employee="1551"]').click();
    const detail1551 = page.locator('[data-payroll-employee="1551"][open]');
    await detail1551.waitFor({ state: 'visible' });
    await detail1551.locator('[data-payroll-readonly-notice]').waitFor({ state: 'visible' });
    assert.equal(await detail1551.locator('[data-attendance-add-record]').count(), 0);
    assert.equal(await detail1551.locator('[data-payroll-finish]').count(), 0);

    // 4. Switch to month 2026-10 -> verify approved report 1540 visible -> switch back to 2026-11
    await page.locator('.manager-board-month-nav [data-manager-board-month="-1"]').click();
    await page.locator('[data-manager-attendance-employee="1540"][data-manager-attendance-status="approved"]').waitFor({ state: 'visible' });
    await page.locator('.manager-board-month-nav [data-manager-board-month="1"]').click();
    await page.locator('[data-manager-attendance-employee="1540"][data-manager-attendance-status="submitted"]').waitFor({ state: 'visible' });

    // 5. Open instructor 1540 (cold snapshot open)
    const openStart1540 = Date.now();
    await page.locator('[data-manager-attendance-open-employee="1540"]').click();
    const detail1540 = page.locator('[data-payroll-employee="1540"][open]');
    await detail1540.waitFor({ state: 'visible' });
    timings.open1540SnapshotMs = Date.now() - openStart1540;

    // Close & reopen instructor 1540 (<details> collapse and reopen)
    await detail1540.locator('> summary').click();
    assert.equal(await detail1540.count(), 0);
    await page.locator('[data-payroll-employee="1540"] > summary').click();
    await detail1540.waitFor({ state: 'visible' });

    // RC4 check: daily_travel_cancellation record renders WITHOUT edit button
    const cancelRow = detail1540.locator('[data-attendance-row-id="00000000-0000-4000-8000-000000001541"]');
    await cancelRow.locator('summary').click();
    assert.equal(await cancelRow.locator('[data-attendance-edit-record]').count(), 0);

    // 6. Add missing record (`הוספת רשומה`)
    await detail1540.locator('[data-attendance-add-record="1540"]').click();
    const addDialog = page.locator('[data-attendance-add-form]');
    await addDialog.waitFor({ state: 'visible' });
    await addDialog.locator('input[name="attendanceDate"]').fill('2026-11-25');
    await addDialog.locator('select[name="activityType"]').selectOption('סדנה');
    await addDialog.locator('input[name="startTime"]').fill('14:00');
    await addDialog.locator('input[name="endTime"]').fill('16:00');
    await addDialog.locator('input[name="programName"]').fill('תוספת בקרת מנהל');
    await addDialog.locator('input[name="schoolName"]').fill('מקיף א');
    await addDialog.locator('button[type="submit"]').click();
    await page.locator('[data-attendance-status]').getByText(/נוספה|הרשומה/).waitFor({ state: 'visible' });
    await detail1540.locator('summary').getByText('תוספת בקרת מנהל').waitFor({ state: 'visible' });

    // 7. Edit inline record (`עריכת רשומה`) -> triggers RC2 (`context_changed`) & syncs daily travel WITHOUT reload!
    const row1540 = detail1540.locator('details[data-attendance-row-id="00000000-0000-4000-8000-000000001540"]');
    await row1540.locator('summary').click();
    await row1540.locator('[data-attendance-edit-record]').click();
    await row1540.locator('[data-attendance-manual-input][data-field-key="endTime"]').fill('11:30');
    await row1540.locator('[data-attendance-manual-input][data-field-key="notes"]').fill('עודכן בבקרת מנהל');
    await row1540.locator('[data-attendance-save-record]').click();
    await page.locator('[data-attendance-status]').getByText(/השינויים נשמרו/).waitFor({ state: 'visible' });
    assert.match(await row1540.textContent(), /09:00–11:30/);

    // Verify daily travel card auto-synced `context_changed` badge & hides broken `approve` button!
    const dailyTravelCard = detail1540.locator('.attendance-control__daily-travel:not(.attendance-control__expense)').first();
    await dailyTravelCard.getByText('מסלול השתנה · נדרש תיקון').waitFor({ state: 'visible' });
    assert.equal(await dailyTravelCard.locator('[data-daily-travel-review="approve"]').count(), 0);

    // Click `"תיקון ואישור"` on daily travel -> succeeds!
    await dailyTravelCard.locator('[data-daily-travel-review="correct"]').click();
    await page.locator('[data-attendance-status]').getByText(/בקרת הנסיעות נשמרה/).waitFor({ state: 'visible' });

    // 8. Double-click / sibling lock check on expense review (`av2_review_expense`)
    dbState.delayNextExpenseMs = 450;
    const expenseCard = detail1540.locator('.attendance-control__expense').first();
    const approveExpBtn = expenseCard.locator('[data-expense-review="approve"]');
    const rejectExpBtn = expenseCard.locator('[data-expense-review="reject"]');
    await approveExpBtn.click();
    // Sibling button MUST be locked while in flight
    assert.equal(await rejectExpBtn.isDisabled(), true);
    await page.locator('[data-attendance-status]').getByText(/בקרת ההוצאה נשמרה/).waitFor({ state: 'visible' });
    const expenseCalls = dbState.rpcCalls.filter((c) => c.fn === 'av2_review_expense');
    assert.equal(expenseCalls.length, 1);

    // 9. Approve individual record -> Unapprove -> Verify single/bulk state transitions -> Delete added record
    await row1540.getByRole('button', { name: 'אישור רשומה', exact: true }).click();
    await row1540.locator('[data-attendance-unapprove-record]').waitFor({ state: 'visible' });
    await row1540.locator('[data-attendance-unapprove-record]').click();
    await page.locator('[data-attendance-status]').getByText(/אישור הרשומה בוטל/).waitFor({ state: 'visible' });
    // Re-approve edited row1540 (has time difference vs dashboard so it uses single-record approval)
    await row1540.getByRole('button', { name: 'אישור רשומה', exact: true }).click();
    await row1540.locator('[data-attendance-unapprove-record]').waitFor({ state: 'visible' });

    // On untouched matching course record 1542: approve -> unapprove -> bulk checkbox reappears!
    const row1542 = detail1540.locator('details[data-attendance-row-id="00000000-0000-4000-8000-000000001542"]');
    await row1542.locator('[data-attendance-bulk-record]').waitFor({ state: 'visible' });
    await row1542.locator('summary').click();
    await row1542.getByRole('button', { name: 'אישור רשומה', exact: true }).click();
    await row1542.locator('[data-attendance-unapprove-record]').waitFor({ state: 'visible' });
    await row1542.locator('[data-attendance-unapprove-record]').click();
    await page.locator('[data-attendance-status]').getByText(/אישור הרשומה בוטל/).waitFor({ state: 'visible' });
    await row1542.locator('[data-attendance-bulk-record]').waitFor({ state: 'visible' });

    // Delete the newly added record (`תוספת בקרת מנהל`) via real system confirmation modal
    const addedRow = detail1540.locator('details[data-attendance-row-id]').filter({ hasText: 'תוספת בקרת מנהל' }).first();
    await addedRow.locator('summary').click();
    await addedRow.locator('[data-attendance-delete-record]').click();
    const deleteConfirmBtn = page.locator('.system-dialog-overlay .system-dialog-btn--primary');
    await deleteConfirmBtn.waitFor({ state: 'visible' });
    await deleteConfirmBtn.click();
    await addedRow.waitFor({ state: 'detached' });

    // 10. Bulk approve remaining course records (`אישור רשומות שנבחרו`)
    const bulkCheckboxes = detail1540.locator('[data-attendance-bulk-record]');
    const countBeforeBulk = await bulkCheckboxes.count();
    assert.ok(countBeforeBulk >= 1);
    for (let i = 0; i < countBeforeBulk; i += 1) {
      await bulkCheckboxes.nth(i).check();
    }
    await detail1540.getByRole('button', { name: 'אישור רשומות שנבחרו' }).click();
    await page.locator('[data-attendance-status]').getByText(/אושרו \d+ רשומות/).waitFor({ state: 'visible' });
    assert.equal(await detail1540.locator('[data-attendance-bulk-record]').count(), 0);

    if (captureArtifacts) {
      await page.screenshot({ path: path.join(artifactsDir, '02-manager-reviewed-1540.png'), fullPage: false });
    }

    // 11. Finalize month approval -> Cancel signature -> Return for correction -> Resubmit cycle -> Admin approve -> Reload persistence!
    await detail1540.locator('[data-payroll-finish="1540"]').click();
    try {
      await page.locator('[data-payroll-sign]').click();
    } catch (err) {
      const feedbackTxt = await detail1540.locator('[data-manager-month-approval-feedback]').textContent().catch(() => '');
      const statusTxt = await page.locator('[data-attendance-status]').textContent().catch(() => '');
      const finishAttrs = await detail1540.locator('[data-payroll-finish="1540"]').evaluate((el) => ({ ...el.dataset, disabled: el.disabled })).catch(() => ({}));
      throw new Error(`Sign dialog did not appear (${err.message}); feedback="${feedbackTxt}"; status="${statusTxt}"; finishAttrs=${JSON.stringify(finishAttrs)}`);
    }
    await page.locator('[data-manager-attendance-employee="1540"][data-manager-attendance-status="manager_approved"]').waitFor({ state: 'visible' });

    // Cancel manager signature (via real system confirmation modal)
    await detail1540.locator('[data-attendance-cancel-signature="1540"]').click();
    const cancelSigConfirmBtn = page.locator('.system-dialog-overlay .system-dialog-btn--primary');
    await cancelSigConfirmBtn.waitFor({ state: 'visible' });
    await cancelSigConfirmBtn.click();
    await page.locator('[data-manager-attendance-employee="1540"][data-manager-attendance-status="submitted"]').waitFor({ state: 'visible' });

    // Return report for correction from roster row
    await page.locator('[data-manager-attendance-reopen-employee="1540"]').click();
    const returnDialog = page.locator('.manager-attendance-return-dialog');
    await returnDialog.waitFor({ state: 'visible' });
    await returnDialog.locator('#manager-attendance-return-reason').fill('נא לתקן שעת סיום במפגש 3 ולהגיש שוב');
    await returnDialog.locator('button[type="submit"]').click();
    await page.locator('[data-manager-attendance-employee="1540"][data-manager-attendance-status="reopened"]').waitFor({ state: 'visible' });

    // Simulate instructor resubmitting & admin approving after manager re-signs
    dbState.workflows.set('1540|2026-11', {
      employee_id: '1540',
      month_key: '2026-11',
      attendance_submission_status: 'locked',
      workflow_status: 'approved',
      submitted_at: '2026-12-02T09:00:00.000Z',
      manager_approved_at: '2026-12-02T12:00:00.000Z',
      manager_approved_by: 'גיל נאמן',
      manager_approved_by_name: 'גיל נאמן',
      payroll_approved_at: '2026-12-03T10:00:00.000Z',
      manager_pdf_sharepoint_url: 'https://contoso.sharepoint.com/mock-1540-2026-11.pdf'
    });
    dbState.approvals.push({
      id: 'apr-1540-2026-11',
      employee_id: '1540',
      employee_name: 'יעל מדריכה',
      month_key: '2026-11',
      status: 'admin_approved',
      approved_by_name: 'אדמין שכר',
      approved_at: '2026-12-03T10:00:00.000Z',
      pdf_storage_path: 'approvals/1540-2026-11.pdf'
    });

    // 12. RC1 live scenario: instructor 1544 (>= 2026-11-01) with pending legacy travel compensation approves cleanly!
    const openStart1544 = Date.now();
    await page.locator('[data-manager-attendance-open-employee="1544"]').click();
    const detail1544 = page.locator('[data-payroll-employee="1544"][open]');
    await detail1544.waitFor({ state: 'visible' });
    timings.open1544AfterMutationMs = Date.now() - openStart1544;
    await detail1544.locator('details[data-attendance-row-id="00000000-0000-4000-8000-000000001544"] summary').click();
    await detail1544.getByRole('button', { name: 'אישור רשומה', exact: true }).click();
    await detail1544.locator('details[data-attendance-row-id="00000000-0000-4000-8000-000000001544"] [data-attendance-unapprove-record]').waitFor({ state: 'visible' });

    // 13. RC5 live scenario: inactive instructor 1553 can be approved and finalized
    await page.locator('[data-manager-attendance-open-employee="1553"]').click();
    const detail1553 = page.locator('[data-payroll-employee="1553"][open]');
    await detail1553.waitFor({ state: 'visible' });
    await detail1553.locator('details[data-attendance-row-id="00000000-0000-4000-8000-000000001553"] summary').click();
    await detail1553.getByRole('button', { name: 'אישור רשומה', exact: true }).click();
    await detail1553.locator('[data-payroll-finish="1553"]').click();
    await page.locator('[data-payroll-sign]').click();
    await page.locator('[data-manager-attendance-employee="1553"][data-manager-attendance-status="manager_approved"]').waitFor({ state: 'visible' });

    // 14. Full browser reload (`page.reload()`) & verify RC3 admin_approved + edited records persist under strict RLS!
    await page.reload({ waitUntil: 'domcontentloaded' });
    const reloadedTab = await openManagerAttendanceWorkspace();
    if ((await reloadedTab.getAttribute('aria-selected')) !== 'true') {
      await reloadedTab.click();
    }
    await page.locator('[data-manager-workspace-tab="attendance"][aria-selected="true"]').waitFor({ state: 'visible' });
    // Wait for initial Dec 2026 attendance workspace render to settle before switching to Nov 2026
    await page.locator('[data-manager-workspace-view] [data-manager-attendance-live], [data-manager-workspace-view] .manager-workspace-empty, [data-manager-workspace-view] .manager-workspace-inline-error').first().waitFor({ state: 'visible', timeout: 8000 });
    const reloadedMonthLabel = page.locator('.manager-board-month-nav strong').first();
    for (let i = 0; i < 6; i += 1) {
      const txt = (await reloadedMonthLabel.innerText()).trim();
      if (txt.includes('נובמבר') && txt.includes('2026')) break;
      if (txt.includes('דצמבר') && txt.includes('2026')) {
        await page.locator('.manager-board-month-nav [data-manager-board-month="-1"]').click();
      } else if (txt.includes('אוקטובר') && txt.includes('2026')) {
        await page.locator('.manager-board-month-nav [data-manager-board-month="1"]').click();
      } else {
        break;
      }
      await page.waitForTimeout(250);
    }
    await page.locator('[data-manager-attendance-employee="1540"][data-manager-attendance-status="approved"]').waitFor({ state: 'visible' });
    await page.locator('[data-manager-attendance-employee="1540"]').getByText(/אושר סופית/).first().waitFor({ state: 'visible' });
    await page.locator('[data-manager-attendance-open-pdf="1540"]').waitFor({ state: 'visible' });

    // Open 1544 after reload to confirm persisted record approval + responsive layout across desktop widths
    await page.locator('[data-manager-attendance-open-employee="1544"]').click();
    try {
      await page.locator('[data-payroll-employee="1544"][open]').waitFor({ state: 'visible' });
    } catch (err) {
      const hostHtml = await page.locator('[data-manager-attendance-host]').innerHTML().catch(() => '');
      const recentRpcs = dbState.rpcCalls.slice(-10).map((c) => c.fn);
      throw new Error(`1544 detail after reload missing (${err.message}); rpcs=${recentRpcs.join(',')}; host=${hostHtml.slice(0, 600)}`);
    }

    for (const width of [1440, 1280, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(150);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 2, `Horizontal overflow at ${width}px: ${overflow}px`);
      if (captureArtifacts && width === 1280) {
        await page.screenshot({ path: path.join(artifactsDir, '03-manager-after-reload-1280.png'), fullPage: false });
      }
    }

    // Verify no empty "" timestamp strings were ever sent in any RPC call
    for (const call of dbState.rpcCalls) {
      assert.notEqual(call.args?.p_expected_updated_at, '', `${call.fn} sent empty p_expected_updated_at`);
      assert.notEqual(call.args?.p_expected_signed_at, '', `${call.fn} sent empty p_expected_signed_at`);
      assert.notEqual(call.args?.p_fields?.expectedUpdatedAt, '', `${call.fn} sent empty p_fields.expectedUpdatedAt`);
      assert.notEqual(call.args?.p_payload?.expectedUpdatedAt, '', `${call.fn} sent empty expectedUpdatedAt`);
    }

    // Verify SECURITY DEFINER RPCs were called (and fallback paths did NOT rely on blocked direct table reads)
    assert.ok(dbState.rpcCalls.some((c) => c.fn === 'get_manager_attendance_review_snapshot'));
    assert.ok(dbState.rpcCalls.some((c) => c.fn === 'set_manager_attendance_record_review'));
    assert.ok(dbState.rpcCalls.some((c) => c.fn === 'update_payroll_attendance_record'));
    assert.ok(dbState.rpcCalls.some((c) => c.fn === 'create_manager_attendance_record'));
    assert.ok(dbState.rpcCalls.some((c) => c.fn === 'delete_manager_attendance_record'));
    assert.ok(dbState.rpcCalls.some((c) => c.fn === 'av2_review_daily_travel' && c.args.p_decision === 'correct'));
    assert.ok(dbState.rpcCalls.some((c) => c.fn === 'av2_review_expense'));
    assert.ok(dbState.rpcCalls.some((c) => c.fn === 'manager_bulk_course_review' && (c.args?.p_apply === true || c.args?.p_payload?.apply === true)));
    assert.ok(dbState.rpcCalls.some((c) => c.fn === 'manager_finalize_attendance_month_review'));
    assert.ok(dbState.rpcCalls.some((c) => c.fn === 'cancel_manager_attendance_signature'));
    assert.ok(dbState.rpcCalls.some((c) => c.fn === 'manager_return_attendance_month_for_correction'));

    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.deepEqual(failedRequests, [], `Unexpected HTTP 5xx requests: ${failedRequests.join('; ')}`);
    assert.deepEqual(dbState.rlsDirectTableBlocks, [], `Unexpected RLS-blocked direct table reads: ${dbState.rlsDirectTableBlocks.join(', ')}`);

    if (captureArtifacts && cdp) {
      await cdp.send('Page.stopScreencast').catch(() => {});
      await Promise.all(frameWrites);
      const outMp4 = path.join(artifactsDir, 'activities-manager-attendance-demo.mp4');
      if (frameIndex > 0) {
        execFileSync('ffmpeg', [
          '-y', '-framerate', '6',
          '-i', path.join(frameTempDir, 'frame-%05d.jpg'),
          '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
          outMp4
        ], { stdio: 'ignore' });
      }
      fs.writeFileSync(
        path.join(artifactsDir, 'e2e-metrics.json'),
        JSON.stringify({
          timings,
          rpcCallCount: dbState.rpcCalls.length,
          rlsDirectTableBlocks: dbState.rlsDirectTableBlocks
        }, null, 2)
      );
    }
    await context.close();
  } finally {
    await browser.close();
    await viteServer.close();
  }
});
