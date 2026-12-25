import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import * as XLSX from 'xlsx';
import {
  canAccessFinance,
  createFinanceVisitState,
  financeScreen,
  FINANCE_ATTENDANCE_COLUMNS,
  FINANCE_ATTENDANCE_EMPLOYMENT_SHEETS,
  FINANCE_ATTENDANCE_EXPORT_FULL,
  FINANCE_ATTENDANCE_EXPORT_MAOF,
  FINANCE_ATTENDANCE_EXPORT_OPTIONS,
  FINANCE_ATTENDANCE_EXPORT_TAASIYEDA,
  FINANCE_ATTENDANCE_GENERAL_SHEET,
  FINANCE_COLLECTION_ACTIVITY_PERIOD,
  FINANCE_MAOF_DAILY_COLUMNS,
  FINANCE_MAOF_SHEET,
  attachCollectionTracking,
  buildFinanceAttendanceExcelRows,
  buildFinanceAttendanceWorkbook,
  buildMaofDailyExcelRows,
  filterFinanceCollectionActivities,
  financeActivityEndDate,
  financeActivityEndMonthKey,
  financeAttendanceExportFilename,
  financeCollectionSearchHaystack,
  financeEmploymentSheetName,
  financeHourCategory,
  financePayerKey,
  formatFinanceReportedHourRanges,
  groupFinanceCollectionByEndMonth,
  groupFinanceCollectionPayers,
  FINANCE_NO_END_DATE_MONTH_KEY,
  FINANCE_NO_END_DATE_MONTH_LABEL,
  isFinalPayrollApproval,
  isGefenFunding,
  mapLegacyPaymentCollected,
  mergeFinanceReportedTimeRanges,
  normalizeFinanceAttendanceExportType,
  normalizeFinanceEmploymentType,
  summarizeFinanceCollectionTotals,
  summarizeFinanceAttendance,
  unmappedFinanceActivityTypes
} from '../frontend/src/screens/finance.js';

const migration = readFileSync(new URL('../supabase/migrations/20260819120000_finance_collection_tracking.sql', import.meta.url), 'utf8');
const apiSource = readFileSync(new URL('../frontend/src/api.js', import.meta.url), 'utf8');
const financeSource = readFileSync(new URL('../frontend/src/screens/finance.js', import.meta.url), 'utf8');

const financeUser = {
  display_role: 'finance', role: 'finance', finance_access: true,
  view_finance_payroll: true, view_finance_collection: true, manage_finance_transactions: true,
  view_finance_yael_commissions: true,
  view_finance_israa_commissions: true
};
const blockedUser = { display_role: 'authorized_user', role: 'authorized_user', finance_access: false };

function snapshotRow(overrides = {}) {
  return {
    employeeId: '1001',
    employeeName: 'עובד א',
    employmentType: 'תעשיידע',
    date: '2026-08-03',
    workHours: 2,
    activityType: 'קורס',
    kilometers: 10,
    notes: '',
    ...overrides
  };
}

function approval(overrides = {}) {
  const employeeId = overrides.employee_id || overrides.employeeId || '1001';
  const rows = overrides.rows || [snapshotRow({ employeeId })];
  return {
    id: overrides.id || `a-${employeeId}`,
    employee_id: employeeId,
    employee_name: overrides.employee_name || 'עובד א',
    month_key: '2026-08',
    status: overrides.status || 'approved_for_payroll',
    pdf_path: overrides.pdf_path ?? '',
    pdf_file_name: overrides.pdf_file_name ?? '',
    approved_snapshot: overrides.approved_snapshot || { employeeId, employeeName: overrides.employee_name || 'עובד א', rows },
    ...overrides
  };
}

function activity(overrides = {}) {
  return {
    row_id: 'ACT-1',
    activity_name: 'קורס רובוטיקה',
    activity_type: 'course',
    authority: 'עיריית רחובות',
    authority_id: 'auth-1',
    school: 'בית ספר הרצל',
    school_id: 'school-1',
    funding: 'גפ״ן',
    price: 1000,
    status: 'פתוח',
    activity_season: 'school_2027',
    ...overrides
  };
}

function mockApi({ activities = [], tracking = [], approvals = [], employees = [], attendanceRecords = [], accounts = [], balances = [] } = {}) {
  const counts = {
    allActivities: 0,
    listFinanceActivities: 0,
    updateFinanceAccountTracking: 0,
    listPayrollControlApprovals: 0,
    attendanceControlTeams: 0,
    attendanceControlRecords: 0,
    listFinanceCollectionTracking: 0,
    upsertFinanceCollectionTracking: 0
  };
  const store = [...tracking];
  const lastArgs = { allActivities: null, attendanceControlRecords: null, attachmentPath: '' };
  return {
    counts,
    store,
    lastArgs,
    listFinanceActivities: async (params = {}) => { counts.listFinanceActivities++; lastArgs.financeActivities = params; return { rows: activities }; },
    financeTransactionContext: async () => ({accounts, schools: [], cancelled: []}),
    financeBillingPreview: async () => [],
    financePaymentContext: async () => ({balances, receipts: [], allocations: []}),
    updateFinanceAccountTracking: async (id, date, note) => { counts.updateFinanceAccountTracking++; const a=accounts.find(a=>a.id===id); Object.assign(a,{expected_collection_date:date,finance_note:note}); },
    allActivities: async (params = {}) => {
      counts.allActivities += 1;
      lastArgs.allActivities = params;
      return { rows: activities };
    },
    listPayrollControlApprovals: async () => {
      counts.listPayrollControlApprovals += 1;
      return approvals;
    },
    attendanceControlTeams: async () => {
      counts.attendanceControlTeams += 1;
      return employees;
    },
    attendanceControlRecords: async (params = {}) => {
      counts.attendanceControlRecords += 1;
      lastArgs.attendanceControlRecords = params;
      return attendanceRecords;
    },
    attendanceControlAttachmentSignedUrl: async (path) => {
      lastArgs.attachmentPath = path;
      return { signedUrl: 'https://files.example/signed-receipt.pdf' };
    },
    listFinanceCollectionTracking: async () => {
      counts.listFinanceCollectionTracking += 1;
      return store;
    },
    upsertFinanceCollectionTracking: async (payload) => {
      counts.upsertFinanceCollectionTracking += 1;
      const next = {
        activity_row_id: payload.activity_row_id,
        collection_status: payload.collection_status,
        expected_collection_date: payload.expected_collection_date,
        finance_note: payload.finance_note
      };
      const idx = store.findIndex((row) => row.activity_row_id === payload.activity_row_id);
      if (idx >= 0) store[idx] = next;
      else store.push(next);
      return next;
    }
  };
}

async function flush() {
  await new Promise(resolve => setTimeout(resolve, 0));
}

function mount(data, { api, user = financeUser, activityPeriodTab = 'school_2027' } = {}) {
  const state = { user, activityPeriodTab };
  const dom = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>', { url: 'https://example.test/' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  const host = dom.window.document.getElementById('host');
  const paint = () => {
    host.innerHTML = financeScreen.render(data, { state });
  };
  paint();
  financeScreen.bind({ root: host, data, state, api, rerender: paint });
  return { host, state, paint, window: dom.window };
}

test('finance screen blocks users without finance_access', () => {
  const html = financeScreen.render(createFinanceVisitState(), { state: { user: blockedUser } });
  assert.match(html, /אין הרשאה לצפייה בעמוד כספים/);
  assert.doesNotMatch(html, /דיווח נוכחות/);
  assert.doesNotMatch(html, /מעקב גבייה/);
});

test('finance hub shows only explicitly granted business tools and no KPI or activity tables', () => {
  const html = financeScreen.render(createFinanceVisitState(), { state: { user: financeUser } });
  assert.match(html, /דיווח נוכחות/);
  assert.match(html, /ריכוז נתוני נוכחות ושכר לאחר אישור סופי/);
  assert.match(html, /מעקב גבייה/);
  assert.match(html, /מעקב גבייה מרוכז לפי הגורם המשלם/);
  assert.match(html, /חשבונות עסקה/);
  assert.match(html, /עמלות יעל/);
  assert.match(html, /חישוב עמלות והפקת אישור ביצוע חודשי/);
  assert.match(html, /עמלות איסראא/);
  assert.match(html, /ריכוז גבייה והפקת אישור ביצוע חודשי/);
  assert.equal([...html.matchAll(/data-finance-open="(attendance|collection|transactions|yael_commissions|israa_commissions)"/g)].length, 5);
  assert.doesNotMatch(html, /חריגות כספיות|סה״כ פעילויות|אישורי בקרת נוכחות|data-finance-filter/);
});

test('finance parent does not bypass a disabled business-tool permission', () => {
  const user = { ...financeUser, view_finance_collection: false };
  const data = { ...createFinanceVisitState(), view: 'collection' };
  const html = financeScreen.render(data, { state: { user } });
  assert.doesNotMatch(html, /data-finance-open="collection"/);
  assert.doesNotMatch(html, /data-finance-collection-body/);
  assert.match(html, /data-finance-open="attendance"/);
});

test('yael commissions card requires its own permission and is hidden from collection-only finance access', () => {
  const withoutYael = { ...financeUser, view_finance_yael_commissions: false };
  const html = financeScreen.render(createFinanceVisitState(), { state: { user: withoutYael } });
  assert.doesNotMatch(html, /data-finance-open="yael_commissions"/);
  assert.match(html, /data-finance-open="collection"/);
  const blockedView = financeScreen.render(
    { ...createFinanceVisitState(), view: 'yael_commissions' },
    { state: { user: withoutYael } }
  );
  assert.doesNotMatch(blockedView, /יעל אביב - אישור ביצוע/);
  assert.match(blockedView, /data-finance-open="attendance"/);
});

test('israa commissions card is separate from yael permission and omits salary settlement fields', () => {
  const withoutIsraa = { ...financeUser, view_finance_israa_commissions: false };
  const html = financeScreen.render(createFinanceVisitState(), { state: { user: withoutIsraa } });
  assert.doesNotMatch(html, /data-finance-open="israa_commissions"/);
  assert.match(html, /data-finance-open="yael_commissions"/);
  const viewHtml = financeScreen.render(
    { ...createFinanceVisitState(), view: 'israa_commissions' },
    { state: { user: financeUser } }
  );
  // Generate-on-demand: title/totals appear only after explicit document generation.
  assert.match(viewHtml, /עמלות איסראא/);
  assert.match(viewHtml, /הפקת אישור ביצוע/);
  assert.doesNotMatch(viewHtml, /שכר בסיס|מע"מ|תיבת תשלום נוספת|סה"כ לתשלום|חשבונית מס/);
});

test('entering finance does not load activities, attendance, or payroll approvals', async () => {
  const api = mockApi();
  const data = await financeScreen.load({ api, state: { user: financeUser } });
  financeScreen.render(data, { state: { user: financeUser } });
  assert.equal(api.counts.allActivities, 0);
  assert.equal(api.counts.listPayrollControlApprovals, 0);
  assert.equal(api.counts.attendanceControlRecords, 0);
  assert.equal(api.counts.listFinanceCollectionTracking, 0);
  assert.doesNotMatch(financeScreen.load.toString(), /allActivities|listPayrollControlApprovals|attendanceControlRecords/);
});

function invoice(overrides={}) {
  return {id:'INV-1', document_status:'issued',transaction_account_number:8525,total_amount:1000,
    issue_date:'2026-08-01',payment_due_date:'2026-09-30',customer_name_snapshot:'עיריית רחובות',
    payer_identity_snapshot:'עיריית רחובות',payer_key_snapshot:'authority:auth-1',finance_note:'',
    sharepoint_web_url:'https://files.example/original.pdf',
    finance_transaction_account_lines:[{activity_row_id:'ACT-1',activity_name_snapshot:'קורס רובוטיקה',school_name_snapshot:'בית ספר הרצל',funding_source_id:'r',amount:1000}],...overrides};
}
function collectionData(accounts=[invoice()], balances=[]) {
  return {...createFinanceVisitState(),view:'collection',transactionContext:{accounts,billingRows:[]},paymentContext:{balances,receipts:[],allocations:[]}};
}

test('collection card refreshes account balances and live activities on every entry without loading payroll', async () => {
  const api=mockApi({activities:[activity()],accounts:[invoice()]}); const data=createFinanceVisitState(); const {host}=mount(data,{api});
  host.querySelector('[data-finance-open="collection"]').click(); await flush();
  assert.equal(api.counts.listFinanceActivities,1); assert.match(host.innerHTML,/8525/); assert.equal(api.counts.listPayrollControlApprovals,0);
  host.querySelector('[data-finance-open="hub"]').click(); host.querySelector('[data-finance-open="collection"]').click(); await flush();
  assert.equal(api.counts.listFinanceActivities,2); assert.equal(api.counts.allActivities,0);
});

test('collection is restricted to school_2027 even if the dashboard selected a previous year', async () => {
  const api=mockApi({activities:[activity({row_id:'Y27'}),activity({row_id:'Y26',activity_season:'school_2026'})]});
  const data=createFinanceVisitState(); const {host}=mount(data,{api,activityPeriodTab:'school_2026'});
  host.querySelector('[data-finance-open="collection"]').click(); await flush();
  assert.equal(data.collectionPeriod,'school_2027');
  assert.deepEqual(data.collectionActivities.map(a=>a.row_id),['Y27']);
});

test('attendance is not loaded until the attendance card is clicked', async () => {
  const api = mockApi({ approvals: [approval()] });
  const data = createFinanceVisitState();
  data.attendanceMonth = '2026-10';
  const { host } = mount(data, { api });
  assert.equal(api.counts.listPayrollControlApprovals, 0);
  host.querySelector('[data-finance-open="collection"]').click();
  await flush();
  assert.equal(api.counts.listPayrollControlApprovals, 0);
  host.querySelector('[data-finance-open="hub"]').click();
  host.querySelector('[data-finance-open="attendance"]').click();
  await flush();
  await flush();
  assert.equal(api.counts.listPayrollControlApprovals, 1);
  assert.equal(api.counts.attendanceControlRecords, 1);
  assert.deepEqual(api.lastArgs.attendanceControlRecords, {
    employeeIds: ['1001'],
    fromDate: `${data.attendanceMonth}-01`,
    toDate: `${data.attendanceMonth}-31`
  });
  host.querySelector('[data-finance-open="hub"]').click();
  host.querySelector('[data-finance-open="attendance"]').click();
  await flush();
  assert.equal(api.counts.listPayrollControlApprovals, 1);
  assert.equal(api.counts.attendanceControlRecords, 1);
});

test('only final admin payroll approvals enter the attendance table', () => {
  const rows = summarizeFinanceAttendance([
    approval({ employee_id: '1', employee_name: 'מאושר', status: 'approved_for_payroll' }),
    approval({ employee_id: '2', employee_name: 'מנהל בלבד', status: 'manager_approved', rows: [snapshotRow({ employeeId: '2', employeeName: 'מנהל בלבד' })] })
  ]).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].employeeName, 'מאושר');
  assert.equal(isFinalPayrollApproval({ status: 'manager_approved' }), false);
});

test('one employee appears once with hours, unique work days, km, and file icon only when a file exists', () => {
  const summarized = summarizeFinanceAttendance([
    approval({
      employee_id: '1001',
      pdf_path: 'https://files.example/report.pdf',
      pdf_file_name: 'report.pdf',
      rows: [
        snapshotRow({ date: '2026-08-01', activityType: 'קורס', workHours: 2, kilometers: 5, notes: 'בוקר' }),
        snapshotRow({ date: '2026-08-01', activityType: 'סדנה', workHours: 3, kilometers: 7 }),
        snapshotRow({ date: '2026-08-02', activityType: 'סיור', workHours: 4, kilometers: 1, notes: 'צהריים' }),
        snapshotRow({ date: '2026-08-03', activityType: 'הכשרה', workHours: 1, kilometers: 0 }),
        snapshotRow({ date: '2026-08-04', activityType: 'תפעול', workHours: 2, kilometers: 0 }),
        snapshotRow({ date: '2026-08-05', activityType: 'ביטול זמן', workHours: 0.5, kilometers: 2 })
      ]
    }),
    approval({
      id: 'no-file',
      employee_id: '1002',
      employee_name: 'עובד ב',
      pdf_path: '',
      rows: [snapshotRow({ employeeId: '1002', employeeName: 'עובד ב', activityType: 'קורס', workHours: 1, kilometers: 0 })]
    })
  ]);
  assert.equal(summarized.rows.length, 2);
  const first = summarized.rows.find((row) => row.employeeId === '1001');
  assert.equal(first.workDays, 5);
  assert.equal(first.hours.course, 2);
  assert.equal(first.hours.workshop, 3);
  assert.equal(first.hours.tour, 4);
  assert.equal(first.hours.training, 1);
  assert.equal(first.hours.operations, 2);
  assert.equal(first.hours.time_cancel, 0.5);
  assert.equal(first.kilometers, 15);
  assert.equal(first.hasFile, true);
  assert.match(first.notes, /בוקר/);
  const second = summarized.rows.find((row) => row.employeeId === '1002');
  assert.equal(second.hasFile, false);
  const html = attendanceHtml(summarized.rows);
  assert.match(html, /data-finance-file="1001"/);
  assert.doesNotMatch(html, /https:\/\/files\.example\/report\.pdf/);
  assert.doesNotMatch(html, /data-finance-file="1002"/);
});

test('attendance payroll table shows clock hours, expense totals, and opens receipt evidence from Storage', async () => {
  const approved = approval({
    employee_id: '1001',
    employee_name: 'עובד א',
    rows: [snapshotRow({
      recordId: 'rec-expense-1',
      team: 'הילה רוזן',
      workHours: 2.55,
      expenses: 80,
      expenseDetails: 'חניה',
      attachmentsNames: 'receipt.pdf'
    })]
  });
  const attendanceRecords = [{
    recordId: 'rec-expense-1',
    attachments: [{ fileName: 'receipt.pdf', storagePath: '1001/rec-expense-1/receipt.pdf' }]
  }];
  const summarized = summarizeFinanceAttendance([approved], { attendanceRecords });
  assert.equal(summarized.rows[0].expenses, 80);
  assert.equal(summarized.rows[0].expenseItems[0].attachments[0].storagePath, '1001/rec-expense-1/receipt.pdf');

  const data = createFinanceVisitState();
  data.view = 'attendance';
  data.attendanceByMonth[data.attendanceMonth] = { approvals: [approved], attendanceRecords };
  const api = mockApi({ approvals: [approved], attendanceRecords });
  const { host, window } = mount(data, { api });
  assert.match(host.textContent, /02:33/);
  assert.doesNotMatch(host.textContent, /00:00/, 'zero-hour payroll categories should render as empty cells');
  assert.match(host.textContent, /מנהל צוות/);
  assert.match(host.textContent, /הוצאות/);
  assert.match(host.textContent, /₪80/);
  assert.match(host.innerHTML, /data-finance-expenses="1001"/);

  host.querySelector('[data-finance-expenses="1001"]').click();
  const dialog = host.querySelector('[data-finance-expenses-dialog="1001"]');
  assert.ok(dialog.hasAttribute('open'));
  let opened = '';
  window.open = (url) => { opened = url; };
  dialog.querySelector('[data-finance-expense-attachment]').click();
  await flush();
  assert.equal(api.lastArgs.attachmentPath, '1001/rec-expense-1/receipt.pdf');
  assert.equal(opened, 'https://files.example/signed-receipt.pdf');
});

function attendanceHtml(rows) {
  const data = createFinanceVisitState();
  data.view = 'attendance';
  data.attendanceByMonth = {
    [data.attendanceMonth]: {
      approvals: rows.map((row) => approval({
        employee_id: row.employeeId,
        employee_name: row.employeeName,
        pdf_path: row.hasFile ? 'https://x/a.pdf' : '',
        rows: [snapshotRow({ employeeId: row.employeeId, employeeName: row.employeeName })]
      }))
    }
  };
  return financeScreen.render(data, { state: { user: financeUser } });
}

test('attendance view uses a compact shell without employee search and with three export types', () => {
  const html = attendanceHtml([]);
  assert.match(html, /ds-fin-att-shell/);
  assert.match(html, /data-finance-attendance-export-type/);
  assert.match(html, /data-finance-month/);
  assert.match(html, /data-finance-attendance-export/);
  assert.doesNotMatch(html, /data-finance-employee-search/);
  assert.doesNotMatch(html, /ds-page-header/);
  assert.doesNotMatch(html, /ds-card/);
  const dom = new JSDOM(html);
  const options = [...dom.window.document.querySelectorAll('[data-finance-attendance-export-type] option')];
  assert.equal(options.length, 3);
  assert.deepEqual(options.map((option) => option.value), FINANCE_ATTENDANCE_EXPORT_OPTIONS.map((item) => item.value));
  assert.deepEqual(options.map((option) => option.textContent.trim()), FINANCE_ATTENDANCE_EXPORT_OPTIONS.map((item) => item.label));
  assert.equal(dom.window.document.querySelectorAll('.ds-fin-backbar strong').length, 1);
  assert.match(dom.window.document.querySelector('.ds-fin-backbar strong')?.textContent || '', /דיווח נוכחות/);
});

test('attendance hides the unclassified hours column when all displayed employee values are zero', () => {
  const approved = [approval({ rows: [
    snapshotRow({ activityType: 'קורס', workHours: 2 }),
    snapshotRow({ activityType: 'הכשרה', workHours: 1 })
  ] })];
  const data = createFinanceVisitState();
  data.view = 'attendance';
  data.attendanceByMonth[data.attendanceMonth] = { approvals: approved };
  const dom = new JSDOM(financeScreen.render(data, { state: { user: financeUser } }));
  const table = dom.window.document.querySelector('.ds-fin-att-table');

  assert.ok(table);
  assert.doesNotMatch(table.textContent, /לא מסווג – לבדיקה/);
  assert.equal(Number([...table.querySelectorAll('thead th')].find((th) => th.textContent.trim() === 'שעות לפי סוג פעילות')?.colSpan), 7);
  assert.equal(table.querySelectorAll('col').length, table.querySelectorAll('tbody tr:first-child td').length);
  // The audit category must remain in exported payroll files even when hidden on screen.
  assert.ok(FINANCE_ATTENDANCE_COLUMNS.includes('לא מסווג – לבדיקה'));
});

test('attendance shows unclassified hours, preserving sums and grouping, when review is required', () => {
  const approved = [approval({ rows: [
    snapshotRow({ activityType: 'חדר בריחה', workHours: 3 }),
    snapshotRow({ activityType: 'קורס', workHours: 2 })
  ] })];
  const data = createFinanceVisitState();
  data.view = 'attendance';
  data.attendanceByMonth[data.attendanceMonth] = { approvals: approved };
  const dom = new JSDOM(financeScreen.render(data, { state: { user: financeUser } }));
  const table = dom.window.document.querySelector('.ds-fin-att-table');
  const headings = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim());

  assert.equal(headings.filter((v) => v === 'לא מסווג – לבדיקה').length, 1);
  assert.equal([...table.querySelectorAll('thead th')].find((th) => th.textContent.trim() === 'שעות לפי סוג פעילות')?.colSpan, 8);
  assert.equal(table.querySelectorAll('col').length, table.querySelectorAll('tbody tr:first-child td').length);
  assert.match(table.querySelector('tbody').textContent, /03:00/);
  assert.match(table.querySelector('tbody').textContent, /05:00/);
  assert.match(dom.window.document.body.textContent, /קיימות שעות בסיווג/);
});

test('attendance table uses subtle column separators in headers and data cells', () => {
  const css = readFileSync(new URL('../frontend/src/styles/finance-attendance-payroll.css', import.meta.url), 'utf8');
  assert.match(css, /\.ds-fin-att-table th,\s*\.ds-fin-att-table td\s*\{[^}]*border-inline-start:\s*1px solid #d7e6ec/s);
});

test('finance attendance screen shows transit fare and expense columns without aggregate reimbursements', () => {
  const data = createFinanceVisitState();
  data.view = 'attendance';
  data.attendanceByMonth[data.attendanceMonth] = {
    approvals: [approval({
      rows: [snapshotRow({
        activityType: 'תפעול',
        workHours: 2,
        publicTransport: true,
        publicTransportCost: 89,
        expenses: 25,
        kilometers: 0
      })]
    })]
  };
  const dom = new JSDOM(financeScreen.render(data, { state: { user: financeUser } }));
  const table = dom.window.document.querySelector('.ds-fin-att-table');
  const headings = [...table.querySelectorAll('thead th')].map((cell) => cell.textContent.trim());
  assert.ok(headings.includes('תחבורה ציבורית (₪)'));
  assert.ok(headings.includes('הוצאות (₪)'));
  assert.ok(!headings.includes('סה״כ החזרים ללא ק״מ (₪)'));
  assert.ok(!headings.includes('עלות תחבורה ציבורית (₪)'));
  assert.equal(table.querySelectorAll('col').length, table.querySelectorAll('tbody tr:first-child td').length);
  assert.match(table.querySelector('tbody').textContent, /₪89/);
  assert.match(table.querySelector('tbody').textContent, /₪25/);
  assert.ok(FINANCE_ATTENDANCE_COLUMNS.includes('תחבורה ציבורית (₪)'));
  assert.ok(!FINANCE_ATTENDANCE_COLUMNS.includes('סה״כ החזרים ללא ק״מ (₪)'));
  assert.ok(FINANCE_MAOF_DAILY_COLUMNS.includes('תחבורה ציבורית (₪)'));
  assert.ok(!FINANCE_MAOF_DAILY_COLUMNS.includes('סה״כ החזרים ללא ק״מ (₪)'));
});

test('attendance export type normalization defaults to full workbook', () => {
  assert.equal(normalizeFinanceAttendanceExportType(''), FINANCE_ATTENDANCE_EXPORT_FULL);
  assert.equal(normalizeFinanceAttendanceExportType('MAOF'), FINANCE_ATTENDANCE_EXPORT_MAOF);
  assert.equal(normalizeFinanceAttendanceExportType('taasiyeda'), FINANCE_ATTENDANCE_EXPORT_TAASIYEDA);
});

test('attendance maof export keeps only the maof daily sheet', () => {
  const approvals = [
    approval({
      employee_id: '2',
      employee_name: 'עובד מעוף',
      rows: [snapshotRow({
        employeeId: '2',
        employeeName: 'עובד מעוף',
        employmentType: 'מעוף',
        activityType: 'סדנה',
        workHours: 3,
        startTime: '10:00',
        endTime: '13:00',
        authority: 'רחובות'
      })]
    }),
    approval({
      employee_id: '1',
      employee_name: 'עובדת תעשיידע',
      rows: [snapshotRow({ employeeId: '1', employeeName: 'עובדת תעשיידע', employmentType: 'תעשיידע', activityType: 'קורס', workHours: 2 })]
    })
  ];
  const entries = summarizeFinanceAttendance(approvals).rows;
  const workbook = buildFinanceAttendanceWorkbook(entries, {
    approvals,
    exportType: FINANCE_ATTENDANCE_EXPORT_MAOF
  });
  assert.deepEqual(workbook.SheetNames, [FINANCE_MAOF_SHEET]);
  assert.deepEqual(sheetAoa(workbook, FINANCE_MAOF_SHEET).slice(1).map((row) => row[1]), ['עובד מעוף']);
  assert.match(financeAttendanceExportFilename('2026-08', FINANCE_ATTENDANCE_EXPORT_MAOF), /מעוף/);
});

test('attendance taasiyeda export keeps only taasiyeda monthly rows', () => {
  const approvals = [
    approval({
      employee_id: '1',
      employee_name: 'עובדת תעשיידע',
      rows: [snapshotRow({ employeeId: '1', employeeName: 'עובדת תעשיידע', employmentType: 'תעשיידע', activityType: 'קורס', workHours: 2 })]
    }),
    approval({
      employee_id: '2',
      employee_name: 'עובד מעוף',
      rows: [snapshotRow({ employeeId: '2', employeeName: 'עובד מעוף', employmentType: 'מעוף', activityType: 'סדנה', workHours: 3 })]
    })
  ];
  const entries = summarizeFinanceAttendance(approvals).rows;
  const workbook = buildFinanceAttendanceWorkbook(entries, {
    approvals,
    exportType: FINANCE_ATTENDANCE_EXPORT_TAASIYEDA
  });
  assert.deepEqual(workbook.SheetNames, ['תעשיידע']);
  assert.deepEqual(sheetEmployeeNames(workbook, 'תעשיידע'), ['עובדת תעשיידע']);
  assert.match(financeAttendanceExportFilename('2026-08', FINANCE_ATTENDANCE_EXPORT_TAASIYEDA), /תעשיידע/);
});

test('unmapped approved activity types are identified and not arbitrarily bucketed', () => {
  assert.equal(financeHourCategory('חדר בריחה'), '');
  assert.equal(financeHourCategory('after_school'), '');
  assert.equal(financeHourCategory('סדנאות קיץ'), '');
  const types = unmappedFinanceActivityTypes([
    approval({
      rows: [
        snapshotRow({ activityType: 'חדר בריחה', workHours: 8 }),
        snapshotRow({ activityType: 'קורס', workHours: 2 })
      ]
    })
  ]);
  assert.deepEqual(types, ['חדר בריחה']);
  const summary = summarizeFinanceAttendance([
    approval({
      rows: [
        snapshotRow({ activityType: 'חדר בריחה', workHours: 8 }),
        snapshotRow({ activityType: 'קורס', workHours: 2 })
      ]
    })
  ]).rows[0];
  assert.equal(summary.hours.course, 2);
  assert.equal(summary.hours.workshop, 0);
});

test('Excel export uses the same summarized columns, one row per employee, and a file hyperlink', () => {
  const entries = summarizeFinanceAttendance([
    approval({
      pdf_path: 'https://files.example/doc.pdf',
      rows: [
        snapshotRow({ date: '2026-08-01', activityType: 'קורס', workHours: 2, kilometers: 4 }),
        snapshotRow({ date: '2026-08-01', activityType: 'קורס', workHours: 1, kilometers: 1 })
      ]
    })
  ]).rows;
  const excelRows = buildFinanceAttendanceExcelRows(entries);
  assert.deepEqual(Object.keys(excelRows[0]), FINANCE_ATTENDANCE_COLUMNS);
  assert.equal(excelRows.length, 1);
  assert.equal(excelRows[0]['ימי עבודה'], 1);
  assert.equal(excelRows[0]['קורס'], 3);
  assert.equal(excelRows[0]['סה״כ ק״מ'], 5);
  const workbook = buildFinanceAttendanceWorkbook(entries);
  const sheet = workbook.Sheets[FINANCE_ATTENDANCE_GENERAL_SHEET];
  const hyperlink = Object.values(sheet).find((cell) => cell?.l?.Target === 'https://files.example/doc.pdf');
  assert.ok(hyperlink);
});

test('approved course bonuses appear as a separate payroll component with course details', () => {
  const approvals = [
    approval({ employee_id: '1', employee_name: 'עובדת תעשיידע', rows: [snapshotRow({ employeeId: '1', employeeName: 'עובדת תעשיידע', employmentType: 'תעשיידע', workHours: 2 })] }),
    approval({ employee_id: '2', employee_name: 'עובד מעוף', rows: [snapshotRow({ employeeId: '2', employeeName: 'עובד מעוף', employmentType: 'מעוף', workHours: 3 })] })
  ];
  const bonuses = [
    { employee_id: '1', employee_name: 'עובדת תעשיידע', bonus_kind: 'mid', amount: 300, meeting_date: '2026-12-08', school_name: 'אורט', course_name: 'רובוטיקה', class_group: 'ז1' },
    { employee_id: '1', employee_name: 'עובדת תעשיידע', bonus_kind: 'end', amount: 450, meeting_date: '2026-12-22', school_name: 'אורט', course_name: 'רובוטיקה', class_group: 'ז2' },
    { employee_id: '2', employee_name: 'עובד מעוף', bonus_kind: 'end', amount: 200, meeting_date: '2026-12-15', school_name: 'הדר', course_name: 'מדע', class_group: 'ה' }
  ];
  const entries = summarizeFinanceAttendance(approvals, { bonuses }).rows;
  assert.deepEqual(entries.map((entry) => [entry.employeeId, entry.bonuses]), [['2', 200], ['1', 750]]);
  assert.deepEqual(entries.map((entry) => entry.totalReimbursements), [0, 0]);

  const full = buildFinanceAttendanceWorkbook(entries, { approvals, bonuses });
  assert.equal(full.SheetNames.at(-1), 'בונוסים');
  const general = sheetAoa(full, FINANCE_ATTENDANCE_GENERAL_SHEET);
  const bonusCol = FINANCE_ATTENDANCE_COLUMNS.indexOf('בונוסים (₪)');
  assert.deepEqual(general.slice(1).map((row) => row[bonusCol]), [200, 750]);
  const bonusSheet = sheetAoa(full, 'בונוסים');
  assert.deepEqual(bonusSheet[0], ['שם העובד', 'מספר עובד', 'סוג בונוס', 'סכום (₪)', 'תאריך המפגש', 'בית ספר', 'קורס', 'קבוצה']);
  assert.deepEqual(bonusSheet[2], ['עובדת תעשיידע', '1', 'סיום קורס', 450, '22.12.2026', 'אורט', 'רובוטיקה', 'ז2']);
  assert.equal(bonusSheet.length, 4);

  const taasiyeda = buildFinanceAttendanceWorkbook(entries, { approvals, bonuses, exportType: FINANCE_ATTENDANCE_EXPORT_TAASIYEDA });
  assert.deepEqual(sheetAoa(taasiyeda, 'בונוסים').slice(1).map((row) => row[1]), ['1', '1']);
  const maof = buildFinanceAttendanceWorkbook(entries, { approvals, bonuses, exportType: FINANCE_ATTENDANCE_EXPORT_MAOF });
  assert.deepEqual(sheetAoa(maof, 'בונוסים').slice(1).map((row) => row[3]), [200]);

  assert.deepEqual(buildFinanceAttendanceWorkbook(entries, { approvals }).SheetNames.includes('בונוסים'), false);
  assert.throws(
    () => buildFinanceAttendanceWorkbook(entries, { approvals, bonuses: [...bonuses, { employee_id: '9', amount: 100, bonus_kind: 'end' }] }),
    /9: בונוס ללא דיווח מאושר/
  );
});

function sheetAoa(workbook, name) {
  return XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, raw: true });
}

function sheetEmployeeNames(workbook, name) {
  return sheetAoa(workbook, name).slice(1).map((row) => row[1]);
}

test('Excel workbook keeps the general sheet and adds employment-type sheets with the same columns', () => {
  const entries = summarizeFinanceAttendance([
    approval({
      employee_id: '1',
      employee_name: 'עובדת תעשיידע',
      rows: [snapshotRow({ employeeId: '1', employeeName: 'עובדת תעשיידע', employmentType: 'תעשיידע', activityType: 'קורס', workHours: 2 })]
    }),
    approval({
      employee_id: '2',
      employee_name: 'עובד מעוף',
      pdf_path: 'https://files.example/maof.pdf',
      rows: [snapshotRow({ employeeId: '2', employeeName: 'עובד מעוף', employmentType: 'מעוף', activityType: 'סדנה', workHours: 3 })]
    }),
    approval({
      employee_id: '3',
      employee_name: 'עובד כוח אדם',
      rows: [snapshotRow({ employeeId: '3', employeeName: 'עובד כוח אדם', employmentType: 'Manpower', activityType: 'סיור', workHours: 4 })]
    }),
    approval({
      employee_id: '4',
      employee_name: 'לא מסווג',
      rows: [snapshotRow({ employeeId: '4', employeeName: 'לא מסווג', employmentType: 'אחר', activityType: 'תפעול', workHours: 1 })]
    })
  ]).rows;
  const workbook = buildFinanceAttendanceWorkbook(entries, { approvals: [
    approval({
      employee_id: '1',
      employee_name: 'עובדת תעשיידע',
      rows: [snapshotRow({ employeeId: '1', employeeName: 'עובדת תעשיידע', employmentType: 'תעשיידע', activityType: 'קורס', workHours: 2 })]
    }),
    approval({
      employee_id: '2',
      employee_name: 'עובד מעוף',
      pdf_path: 'https://files.example/maof.pdf',
      rows: [snapshotRow({
        employeeId: '2',
        employeeName: 'עובד מעוף',
        employmentType: 'מעוף',
        activityType: 'סדנה',
        workHours: 3,
        startTime: '10:00',
        endTime: '13:00',
        authority: 'רחובות'
      })]
    }),
    approval({
      employee_id: '3',
      employee_name: 'עובד כוח אדם',
      rows: [snapshotRow({ employeeId: '3', employeeName: 'עובד כוח אדם', employmentType: 'Manpower', activityType: 'סיור', workHours: 4 })]
    }),
    approval({
      employee_id: '4',
      employee_name: 'לא מסווג',
      rows: [snapshotRow({ employeeId: '4', employeeName: 'לא מסווג', employmentType: 'אחר', activityType: 'תפעול', workHours: 1 })]
    })
  ] });
  assert.deepEqual(workbook.SheetNames, [FINANCE_ATTENDANCE_GENERAL_SHEET, ...FINANCE_ATTENDANCE_EMPLOYMENT_SHEETS]);

  const general = sheetAoa(workbook, FINANCE_ATTENDANCE_GENERAL_SHEET);
  assert.deepEqual(general[0], FINANCE_ATTENDANCE_COLUMNS);
  assert.equal(general.length, 5);
  assert.deepEqual(sheetEmployeeNames(workbook, FINANCE_ATTENDANCE_GENERAL_SHEET).sort(), [
    'לא מסווג',
    'עובד כוח אדם',
    'עובד מעוף',
    'עובדת תעשיידע'
  ]);

  assert.deepEqual(sheetEmployeeNames(workbook, 'תעשיידע'), ['עובדת תעשיידע']);
  assert.deepEqual(sheetAoa(workbook, FINANCE_MAOF_SHEET)[0], FINANCE_MAOF_DAILY_COLUMNS);
  assert.deepEqual(sheetAoa(workbook, FINANCE_MAOF_SHEET).slice(1).map((row) => row[1]), ['עובד מעוף']);
  assert.deepEqual(sheetEmployeeNames(workbook, 'MANPOWER'), ['עובד כוח אדם']);
  const independent = sheetAoa(workbook, 'עצמאי');
  assert.deepEqual(independent, [FINANCE_ATTENDANCE_COLUMNS]);

  for (const name of workbook.SheetNames.filter((sheet) => sheet !== FINANCE_MAOF_SHEET)) {
    assert.deepEqual(sheetAoa(workbook, name)[0], FINANCE_ATTENDANCE_COLUMNS);
  }

  const generalLink = Object.values(workbook.Sheets[FINANCE_ATTENDANCE_GENERAL_SHEET]).find((cell) => cell?.l?.Target === 'https://files.example/maof.pdf');
  assert.ok(generalLink);
});

test('Excel employment sheets normalize employmentType spaces and letter case', () => {
  assert.equal(normalizeFinanceEmploymentType('  Man Power '), 'manpower');
  assert.equal(financeEmploymentSheetName('MANPOWER'), 'MANPOWER');
  assert.equal(financeEmploymentSheetName('Manpower'), 'MANPOWER');
  assert.equal(financeEmploymentSheetName(' manpower '), 'MANPOWER');
  assert.equal(financeEmploymentSheetName(' עצמאי '), 'עצמאי');
  assert.equal(financeEmploymentSheetName('אחר'), '');

  const entries = summarizeFinanceAttendance([
    approval({
      employee_id: '11',
      employee_name: 'א',
      rows: [snapshotRow({ employeeId: '11', employeeName: 'א', employmentType: 'MANPOWER' })]
    }),
    approval({
      employee_id: '12',
      employee_name: 'ב',
      rows: [snapshotRow({ employeeId: '12', employeeName: 'ב', employmentType: 'Manpower' })]
    }),
    approval({
      employee_id: '13',
      employee_name: 'ג',
      rows: [snapshotRow({ employeeId: '13', employeeName: 'ג', employmentType: '  man power  ' })]
    })
  ]).rows;
  const workbook = buildFinanceAttendanceWorkbook(entries);
  assert.deepEqual(sheetEmployeeNames(workbook, FINANCE_ATTENDANCE_GENERAL_SHEET).sort(), ['א', 'ב', 'ג']);
  assert.deepEqual(sheetEmployeeNames(workbook, 'MANPOWER').sort(), ['א', 'ב', 'ג']);
  assert.deepEqual(sheetAoa(workbook, 'תעשיידע'), [FINANCE_ATTENDANCE_COLUMNS]);
  assert.deepEqual(sheetAoa(workbook, FINANCE_MAOF_SHEET), [FINANCE_MAOF_DAILY_COLUMNS]);
  assert.deepEqual(sheetAoa(workbook, 'עצמאי'), [FINANCE_ATTENDANCE_COLUMNS]);
});

function maofRow(overrides = {}) {
  return snapshotRow({
    employeeId: '1234',
    employeeName: 'ישראל ישראלי',
    employmentType: 'מעוף',
    date: '2026-10-05',
    authority: 'רחובות',
    activityType: 'קורס',
    startTime: '10:00',
    endTime: '13:00',
    workHours: 3,
    kilometers: 0,
    ...overrides
  });
}

function maofApproval(rows, overrides = {}) {
  return approval({
    employee_id: '1234',
    employee_name: 'ישראל ישראלי',
    rows,
    ...overrides
  });
}

test('finance attendance workbooks store hours as Excel durations and leave zero hours blank', () => {
  const approved = approval({
    employee_id: '1001',
    employee_name: 'עובד א',
    rows: [snapshotRow({
      employeeId: '1001',
      employeeName: 'עובד א',
      employmentType: 'תעשיידע',
      activityType: 'קורס',
      workHours: 2.55
    })]
  });
  const entries = summarizeFinanceAttendance([approved]).rows;
  const workbook = buildFinanceAttendanceWorkbook(entries, { approvals: [approved] });
  const sheet = workbook.Sheets[FINANCE_ATTENDANCE_GENERAL_SHEET];
  const courseCol = FINANCE_ATTENDANCE_COLUMNS.indexOf('קורס');
  const trainingCol = FINANCE_ATTENDANCE_COLUMNS.indexOf('הכשרה');
  const courseRef = XLSX.utils.encode_cell({ r: 1, c: courseCol });
  const trainingRef = XLSX.utils.encode_cell({ r: 1, c: trainingCol });
  assert.ok(Math.abs(sheet[courseRef].v - (2.55 / 24)) < 1e-10);
  assert.equal(sheet[courseRef].z, '[h]:mm');
  assert.equal(sheet[trainingRef], undefined);
});

test('Maof workbook stores total hours as an Excel duration', () => {
  const approvals = [
    maofApproval([
      maofRow({ startTime: '10:00', endTime: '12:00', workHours: 2, kilometers: 10 }),
      maofRow({ startTime: '12:00', endTime: '15:00', workHours: 3, kilometers: 32 })
    ])
  ];
  const workbook = buildFinanceAttendanceWorkbook([], { approvals, exportType: FINANCE_ATTENDANCE_EXPORT_MAOF });
  const sheet = workbook.Sheets[FINANCE_MAOF_SHEET];
  const totalHoursCol = FINANCE_MAOF_DAILY_COLUMNS.indexOf('סה״כ שעות');
  const ref = XLSX.utils.encode_cell({ r: 1, c: totalHoursCol });
  assert.ok(Math.abs(sheet[ref].v - (5 / 24)) < 1e-10);
  assert.equal(sheet[ref].z, '[h]:mm');
});

test('Maof Excel merges the same instructor date authority and activity type', () => {
  const rows = buildMaofDailyExcelRows([
    maofApproval([
      maofRow({ startTime: '10:00', endTime: '12:00', workHours: 2, kilometers: 10 }),
      maofRow({ startTime: '12:00', endTime: '15:00', workHours: 3, kilometers: 32 })
    ])
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['שם מדריך'], 'ישראל ישראלי');
  assert.equal(rows[0]['מספר עובד'], '1234');
  assert.equal(rows[0]['רשות'], 'רחובות');
  assert.equal(rows[0]['סוג פעילות'], 'קורס');
  assert.equal(rows[0]['שעות פעילות'], '10:00–15:00');
  assert.equal(rows[0]['סה״כ שעות'], 5);
  assert.equal(rows[0]['סה״כ ק״מ ליום'], 42);
});

test('Maof Excel splits different activity types and authorities', () => {
  const rows = buildMaofDailyExcelRows([
    maofApproval([
      maofRow({ activityType: 'קורס', startTime: '10:00', endTime: '13:00', workHours: 3, kilometers: 20 }),
      maofRow({ activityType: 'הכשרה', startTime: '14:00', endTime: '16:00', workHours: 2, kilometers: 22 }),
      maofRow({ date: '2026-10-06', authority: 'רחובות', activityType: 'קורס', startTime: '09:00', endTime: '12:00', kilometers: 10 }),
      maofRow({ date: '2026-10-06', authority: 'ראשון לציון', activityType: 'קורס', startTime: '13:00', endTime: '15:00', kilometers: 26 })
    ])
  ]);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((row) => [row['תאריך'], row['רשות'], row['סוג פעילות'], row['שעות פעילות'], row['סה״כ שעות']]), [
    ['05.10.2026', 'רחובות', 'קורס', '10:00–13:00', 3],
    ['05.10.2026', 'רחובות', 'הכשרה', '14:00–16:00', 2],
    ['06.10.2026', 'רחובות', 'קורס', '09:00–12:00', 3],
    ['06.10.2026', 'ראשון לציון', 'קורס', '13:00–15:00', 2]
  ]);
});

test('Maof Excel merges consecutive hour ranges and keeps gapped ranges', () => {
  assert.deepEqual(mergeFinanceReportedTimeRanges([
    { start: '10:00', end: '12:00' },
    { start: '12:00', end: '15:00' }
  ]).map((range) => `${range.start}–${range.end}`), ['10:00–15:00']);
  assert.equal(formatFinanceReportedHourRanges([
    { start: '10:00', end: '12:00' },
    { start: '13:00', end: '15:00' }
  ]), '10:00–12:00, 13:00–15:00');

  const consecutive = buildMaofDailyExcelRows([
    maofApproval([
      maofRow({ startTime: '10:00', endTime: '12:00' }),
      maofRow({ startTime: '12:00', endTime: '15:00', kilometers: 0 })
    ])
  ]);
  assert.equal(consecutive[0]['שעות פעילות'], '10:00–15:00');
  assert.equal(consecutive[0]['סה״כ שעות'], 5);

  const gapped = buildMaofDailyExcelRows([
    maofApproval([
      maofRow({ date: '2026-10-06', authority: 'ראשון לציון', startTime: '09:00', endTime: '12:00', kilometers: 20 }),
      maofRow({ date: '2026-10-06', authority: 'ראשון לציון', startTime: '13:00', endTime: '15:00', kilometers: 16 })
    ])
  ]);
  assert.equal(gapped[0]['שעות פעילות'], '09:00–12:00, 13:00–15:00');
  assert.equal(gapped[0]['סה״כ שעות'], 5);
});

test('Maof Excel shows daily kilometers once per instructor date', () => {
  const rows = buildMaofDailyExcelRows([
    maofApproval([
      maofRow({ activityType: 'קורס', startTime: '10:00', endTime: '13:00', kilometers: 20 }),
      maofRow({ activityType: 'הכשרה', startTime: '14:00', endTime: '16:00', kilometers: 22 }),
      maofRow({ date: '2026-10-06', authority: 'ראשון לציון', startTime: '09:00', endTime: '12:00', kilometers: 10 }),
      maofRow({ date: '2026-10-06', authority: 'ראשון לציון', startTime: '13:00', endTime: '15:00', kilometers: 26 })
    ])
  ]);
  assert.deepEqual(rows.map((row) => [row['תאריך'], row['סוג פעילות'], row['סה״כ ק״מ ליום']]), [
    ['05.10.2026', 'קורס', 42],
    ['05.10.2026', 'הכשרה', ''],
    ['06.10.2026', 'קורס', 36]
  ]);
});

test('Maof Excel uses only final admin snapshots and keeps a header-only sheet', () => {
  const rows = buildMaofDailyExcelRows([
    maofApproval([maofRow()], { status: 'manager_approved' }),
    approval({
      employee_id: '9',
      employee_name: 'תעשיידעית',
      rows: [snapshotRow({ employeeId: '9', employeeName: 'תעשיידעית', employmentType: 'תעשיידע', activityType: 'קורס' })]
    })
  ]);
  assert.deepEqual(rows, []);
  const workbook = buildFinanceAttendanceWorkbook([], { approvals: [] });
  assert.deepEqual(sheetAoa(workbook, FINANCE_MAOF_SHEET), [FINANCE_MAOF_DAILY_COLUMNS]);
});

test('collection grouping uses school for GEFEN, specific authority for רשות, and funding source otherwise', () => {
  const rows = attachCollectionTracking([
    activity({ row_id: 'G1', school: 'בית ספר הרצל', school_id: 's1', funding: 'גפן', activity_name: 'קורס' }),
    activity({ row_id: 'G2', school: 'בי"ס הרצל', school_id: 's1', funding: "גפ'ן", activity_name: 'סדנה', price: 500 }),
    activity({ row_id: 'A1', funding: 'רשות', authority: 'עיריית רחובות', authority_id: 'r1', school: 'אחר', price: 200 }),
    activity({ row_id: 'A2', funding: 'רשות', authority: 'עיריית רחובות ', authority_id: 'r1', school: 'שני', price: 300 }),
    activity({ row_id: 'F1', funding: 'משרד החינוך', funding_id: 'fund-1', price: 80 }),
    activity({ row_id: 'F2', funding: 'משרד החינוך ', funding_id: 'fund-1', price: 20 }),
    activity({ row_id: 'U1', funding: '', activity_name: 'ללא מימון', price: 10 })
  ], []);
  const all = groupFinanceCollectionPayers(rows, { tab: 'all' });
  const gefen = all.find((group) => group.kind === 'school');
  const authority = all.find((group) => group.kind === 'authority');
  const other = all.find((group) => group.kind === 'funding');
  const unfunded = all.find((group) => group.kind === 'unfunded');
  assert.equal(gefen.activityCount, 2);
  assert.equal(gefen.label, 'בית ספר הרצל');
  assert.equal(authority.label, 'עיריית רחובות');
  assert.equal(authority.activityCount, 2);
  assert.equal(other.activityCount, 2);
  assert.equal(unfunded.label, 'ללא גורם מימון');
  assert.equal(isGefenFunding('גפ״ן'), true);
  assert.equal(financePayerKey(activity({ funding: 'רשות', authority: 'עיריית רחובות' })).label, 'עיריית רחובות');
});

test('ids prevent duplicate payer cards when names differ', () => {
  const payers = groupFinanceCollectionPayers([
    activity({ row_id: '1', school: 'הרצל', school_id: '77', funding: 'גפ״ן' }),
    activity({ row_id: '2', school: 'ביה״ס הרצל', school_id: '77', funding: 'גפן' })
  ], { tab: 'all' });
  assert.equal(payers.length, 1);
});

test('finance payer key uses stable ids so spelling variants do not split groups', () => {
  const bySchoolId = financePayerKey(activity({ school_id: 77, school: 'הרצל', funding: 'גפן' }));
  const bySchoolIdVariant = financePayerKey(activity({ school_id: '77', school: 'ביה״ס הרצל', funding: 'גפ״ן' }));
  assert.equal(bySchoolId.key, 'school:id:77');
  assert.equal(bySchoolId.key, bySchoolIdVariant.key);

  const byAuthorityId = financePayerKey(activity({ authority_id: 'r1', authority: 'עיריית רחובות', funding: 'רשות' }));
  const byAuthorityVariant = financePayerKey(activity({ authority_id: 'r1', authority: 'עיריית רחובות ', funding: 'רשות' }));
  assert.equal(byAuthorityId.key, 'authority:id:r1');
  assert.equal(byAuthorityId.key, byAuthorityVariant.key);

  const byFundingId = financePayerKey(activity({ funding_id: 'f1', funding: 'משרד החינוך' }));
  const byFundingVariant = financePayerKey(activity({ funding_id: 'f1', funding: 'משרד  החינוך' }));
  assert.equal(byFundingId.key, 'funding:id:f1');
  assert.equal(byFundingId.key, byFundingVariant.key);

  const payers = groupFinanceCollectionPayers([
    activity({ row_id: '1', school_id: '77', school: 'הרצל', funding: 'גפן', end_date: '2027-04-01' }),
    activity({ row_id: '2', school_id: '77', school: 'ביה״ס הרצל', funding: 'גפ״ן', end_date: '2027-04-02' })
  ], { tab: 'all' });
  assert.equal(payers.length, 1);
  assert.equal(payers[0].activityCount, 2);
});

test('collection search debounces invoice filtering without recreating the input', async () => {
  const api=mockApi({activities:[activity()],accounts:[invoice(),invoice({id:'other',transaction_account_number:8526,customer_name_snapshot:'נהרייה',finance_transaction_account_lines:[]})]});
  const {host,window}=mount(createFinanceVisitState(),{api});host.querySelector('[data-finance-open="collection"]').click();await flush();
  const input=host.querySelector('[data-finance-collection-search]');input.focus();input.value='רחובות';input.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(host.querySelector('[data-finance-collection-search]'),input);await new Promise(r=>setTimeout(r,280));
  assert.equal(window.document.activeElement,input);assert.match(host.querySelector('[data-finance-collection-body]').textContent,/8525/);assert.doesNotMatch(host.querySelector('[data-finance-collection-body]').textContent,/8526/);
});

test('activity without tracking defaults to open and closed collection is hidden from the open tab', () => {
  const merged = attachCollectionTracking(
    [
      activity({ row_id: 'OPEN-1', status: 'סגורה' }),
      activity({ row_id: 'CLOSED-1', activity_name: 'נגבה' })
    ],
    [{ activity_row_id: 'CLOSED-1', collection_status: 'closed' }]
  );
  assert.equal(merged[0].collection_status, 'open');
  assert.equal(merged[1].collection_status, 'closed');
  const openTab = groupFinanceCollectionPayers(merged, { tab: 'open' });
  const allTab = groupFinanceCollectionPayers(merged, { tab: 'all' });
  assert.equal(openTab.length, 1);
  assert.equal(openTab[0].activities[0].row_id, 'OPEN-1');
  assert.equal(allTab.reduce((sum, group) => sum + group.activityCount, 0), 2);
  assert.ok(openTab[0].activities[0].status === 'סגורה');
});

test('collection end-month grouping uses end date or latest meeting and keeps each activity once', () => {
  const rows = attachCollectionTracking([
    activity({ row_id: 'A1', end_date: '2027-06-15', price: 100 }),
    activity({ row_id: 'A2', end_date: '', date_1: '2027-03-01', date_2: '2027-05-20', price: 200 }),
    activity({ row_id: 'A3', end_date: '', price: 50 })
  ], []);
  assert.equal(financeActivityEndDate(rows[0]), '2027-06-15');
  assert.equal(financeActivityEndDate(rows[1]), '2027-05-20');
  assert.equal(financeActivityEndMonthKey(rows[2]), FINANCE_NO_END_DATE_MONTH_KEY);

  const months = groupFinanceCollectionByEndMonth(rows, { tab: 'all' });
  assert.deepEqual(months.map((month) => month.monthKey), ['2027-06', '2027-05', FINANCE_NO_END_DATE_MONTH_KEY]);
  const allIds = months.flatMap((month) => month.payers.flatMap((payer) => payer.activities.map((row) => row.row_id)));
  assert.deepEqual(allIds.sort(), ['A1', 'A2', 'A3']);

  const moved = attachCollectionTracking([
    activity({ row_id: 'A1', end_date: '2027-08-01', price: 100 })
  ], []);
  assert.equal(financeActivityEndMonthKey(moved[0]), '2027-08');
});

test('collection tabs and search filter together by end month and payer grouping', () => {
  const rows = attachCollectionTracking([
    activity({ row_id: 'O1', end_date: '2027-04-10', authority: 'עיריית רחובות', price: 100 }),
    activity({ row_id: 'C1', end_date: '2027-04-20', authority: 'עיריית רחובות', price: 200 }),
    activity({ row_id: 'O2', end_date: '2027-05-01', authority: 'ראשון לציון', price: 300 })
  ], [{ activity_row_id: 'C1', collection_status: 'closed' }]);

  const openMonths = groupFinanceCollectionByEndMonth(rows, { tab: 'open' });
  assert.deepEqual(openMonths.map((month) => month.monthKey), ['2027-05', '2027-04']);
  assert.deepEqual(openMonths.flatMap((month) => month.payers.flatMap((payer) => payer.activities.map((row) => row.row_id))).sort(), ['O1', 'O2']);

  const closedMonths = groupFinanceCollectionByEndMonth(rows, { tab: 'closed' });
  assert.deepEqual(closedMonths.map((month) => month.monthKey), ['2027-04']);
  assert.deepEqual(closedMonths[0].payers[0].activities.map((row) => row.row_id), ['C1']);

  const searched = groupFinanceCollectionByEndMonth(rows, { tab: 'closed', search: 'רחובות' });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].payers[0].activities[0].row_id, 'C1');
  assert.deepEqual(filterFinanceCollectionActivities(rows, { tab: 'open', search: 'ראשון' }).map((row) => row.row_id), ['O2']);
  assert.match(financeCollectionSearchHaystack(rows[0]), /רחובות/);
});

test('collection summary cards total open and closed without double counting', () => {
  const rows = attachCollectionTracking([
    activity({ row_id: '1', price: 999, billed_amount: 100 }),
    activity({ row_id: '2', price: 999, billed_amount: 250 }),
    activity({ row_id: '3', price: 999, billed_amount: 150 })
  ], [{ activity_row_id: '2', collection_status: 'closed' }]);
  const totals = summarizeFinanceCollectionTotals(rows);
  assert.equal(totals.totalAmount, 500);
  assert.equal(totals.openAmount, 250);
  assert.equal(totals.closedAmount, 250);
  assert.equal(totals.totalAmount, totals.openAmount + totals.closedAmount);
});

test('collection UI keeps the dashboard shell with account totals, search and archive', () => {
  const html=financeScreen.render(collectionData(),{state:{user:financeUser}});
  for(const value of ['ds-fin-collect-shell','חשבונות שהופקו','יתרה לגבייה','תקבולים','data-finance-collection-search','data-finance-collection-tab="closed"','ארכיון'])assert.ok(html.includes(value),value);
  assert.equal([...html.matchAll(/מעקב גבייה/g)].length,1);
});

test('collection shows five invoice fields with due date, PDF link and payment action', () => {
  const html=financeScreen.render({
    ...collectionData([invoice({expected_collection_date:'2026-09-20',finance_note:'לתזכורת'})]),
    collectionExpandedAccountId:'INV-1'
  },{state:{user:financeUser}});
  for(const value of ['8525','עיריית רחובות','2026-09-30','https://files.example/original.pdf','data-finance-payment-open="INV-1"'])assert.ok(html.includes(value),value);
  const doc=new JSDOM(html).window.document;
  const row=doc.querySelector('[data-finance-account-row="INV-1"]');
  assert.ok(row);
  // Compact summary keeps activity names out of the closed row; they appear only in the expanded detail.
  const summary=row.querySelector('.ds-fin-collect-row__summary')?.innerHTML || '';
  for(const omitted of ['קורס רובוטיקה','בית ספר הרצל','value="2026-09-20"','value="לתזכורת"','data-finance-account-field="finance_note"'])
    assert.ok(!summary.includes(omitted),omitted);
  assert.match(row.innerHTML,/קורס רובוטיקה/);
  assert.doesNotMatch(html,/data-fin-collect-field="collection_status"/);
});

test('collection summaries use recorded payments and invoice balances rather than activity prices', () => {
  const d=collectionData([invoice()],[{accountId:'INV-1',paidAmount:250,balance:750}]);
  d.collectionActivities=[activity({price:999999})];
  const dom=new JSDOM(financeScreen.render(d,{state:{user:financeUser}}));
  const totals=[...dom.window.document.querySelectorAll('.ds-fin-collect-summary-card__value')].map(n=>n.textContent);
  assert.match(totals[0],/1,000/);assert.match(totals[1],/750/);assert.match(totals[2],/250/);assert.doesNotMatch(totals.join(' '),/999,999/);
});

test('collection keeps payer grouping inside each end month section', () => {
  const rows = attachCollectionTracking([
    activity({ row_id: 'G1', end_date: '2027-04-10', school: 'הרצל', school_id: '77', funding: 'גפן' }),
    activity({ row_id: 'G2', end_date: '2027-04-12', school: 'הרצל', school_id: '77', funding: 'גפן' }),
    activity({ row_id: 'A1', end_date: '2027-04-15', funding: 'רשות', authority: 'רחובות', authority_id: 'r1' })
  ], []);
  const [month] = groupFinanceCollectionByEndMonth(rows, { tab: 'all' });
  assert.equal(month.monthKey, '2027-04');
  assert.equal(month.payers.length, 2);
  assert.equal(month.payers.find((payer) => payer.kind === 'school').activityCount, 2);
});

test('orphan tracking rows are not shown as activities', () => {
  const merged = attachCollectionTracking(
    [activity({ row_id: 'LIVE' })],
    [{ activity_row_id: 'GONE', collection_status: 'open', finance_note: 'יתום' }]
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].row_id, 'LIVE');
  const html = financeScreen.render({
    ...collectionData([invoice({ finance_transaction_account_lines:[{activity_row_id:'LIVE',activity_name_snapshot:'קורס רובוטיקה',school_name_snapshot:'בית ספר הרצל',funding_source_id:'r',amount:1000}] })]),
    collectionActivities: [activity({ row_id: 'LIVE' })],
    collectionTracking: [{ activity_row_id: 'GONE', collection_status: 'open', finance_note: 'יתום' }],
    collectionExpandedAccountId: 'INV-1',
    collectionTab: 'open'
  }, { state: { user: financeUser } });
  assert.doesNotMatch(html, /יתום|GONE/);
  assert.match(html, /קורס רובוטיקה/);
});

test('collection keeps two distinct invoice records without extra tracking columns', async () => {
  const accounts=[invoice(),invoice({id:'INV-2',transaction_account_number:8526})];const api=mockApi({activities:[activity()],accounts});
  const {host}=mount(createFinanceVisitState(),{api});host.querySelector('[data-finance-open="collection"]').click();await flush();
  assert.match(host.textContent,/8525/);assert.match(host.textContent,/8526/);
  assert.equal(host.querySelectorAll('[data-finance-account-row]').length,2);
  assert.equal(host.querySelectorAll('[data-finance-account-field]').length,0);
  assert.equal(api.counts.updateFinanceAccountTracking,0);
});

test('backend collection RPCs and RLS require finance access, including admin', () => {
  assert.match(migration, /create table if not exists public\.finance_collection_tracking/);
  assert.match(migration, /activity_row_id text not null/);
  assert.match(migration, /collection_status text not null default 'open'/);
  assert.match(migration, /expected_collection_date date/);
  assert.match(migration, /finance_note text not null default ''/);
  const tableBlock = String(migration.match(/create table if not exists public\.finance_collection_tracking \(([\s\S]*?)\);/)?.[1] || '');
  assert.match(tableBlock, /activity_row_id/);
  assert.doesNotMatch(tableBlock, /activity_name|school_name|authority_name|\bprice\b|\bfunding\b|activity_type/);
  assert.match(migration, /app_current_role\(\)[\s\S]*'admin'[\s\S]*'finance'/);
  assert.match(migration, /app_has_permission\('finance_access'\)/);
  assert.match(migration, /raise exception 'finance_permission_denied'/);
  assert.match(migration, /using \(\(select public\.app_can_access_finance\(\)\)\)/);
  assert.match(apiSource, /rpc\('list_finance_collection_tracking'\)/);
  assert.match(apiSource, /rpc\('upsert_finance_collection_tracking'/);
  assert.doesNotMatch(financeSource, /payment_collected/);
  assert.equal(mapLegacyPaymentCollected('yes'), 'closed');
  assert.equal(mapLegacyPaymentCollected('נגבה'), 'closed');
  assert.equal(mapLegacyPaymentCollected(''), 'open');
});

test('team is filled from the existing employee mapping when the snapshot has no team', () => {
  const [row] = summarizeFinanceAttendance([
    approval({ rows: [snapshotRow({ team: '' })] })
  ], { employees: [{ employeeId: '1001', team: 'צוות צפון' }] }).rows;
  assert.equal(row.team, 'צוות צפון');
  assert.equal(row.employmentType, 'תעשיידע');
});

test('collection searches invoice number without exposing internal tracking fields', async () => {
  const accounts=[invoice(),invoice({id:'INV-2',transaction_account_number:8526})];const api=mockApi({activities:[activity()],accounts});
  const {host}=mount(createFinanceVisitState(),{api});host.querySelector('[data-finance-open="collection"]').click();await flush();
  const input=host.querySelector('[data-finance-collection-search]');
  input.value='8526';input.dispatchEvent(new host.ownerDocument.defaultView.Event('input',{bubbles:true}));
  await new Promise(resolve=>setTimeout(resolve,300));
  const body=host.querySelector('[data-finance-collection-body]');
  assert.match(body.textContent,/8526/);assert.doesNotMatch(body.textContent,/8525/);
  assert.equal(body.querySelector('[data-finance-account-field]'),null);
});

test('admin users retain finance access', () => {
  assert.equal(canAccessFinance({ role: 'admin', finance_access: false }), true);
  assert.equal(canAccessFinance(blockedUser), false);
});


test('manual sponsor selection stays expanded, selects all visible activities, and never rebuilds the checkbox list', () => {
  const d={...createFinanceVisitState(),view:'transactions',transactionTab:'editable',
    manualFunderFilter:'funding:sponsor',
    collectionActivities:[
      activity({row_id:'a',school:'א',funding:'רמי שני'}),
      activity({row_id:'b',school:'ב',funding:'רמי שני'}),
      activity({row_id:'c',school:'ג',funding:'רמי שני'}),
      activity({row_id:'other',school:'ד',funding:'מממן אחר'})
    ],
    transactionContext:{accounts:[],billingRows:['a','b','c','other'].map(rowId=>({
      activityRowId:rowId,fundingSourceId:rowId==='other'?'other':'sponsor',
      funding:rowId==='other'?'מממן אחר':'רמי שני',payerName:rowId==='other'?'מממן אחר':'רמי שני',
      gefenFunding:false,plannedCount:10,eligible:false,fullFundingAmount:3000,
      fullFundingBlockedReason:'',manualMonth:'2026-11-01'
    }))}};
  const {host,window}=mount(d,{api:mockApi()});
  const details=host.querySelector('[data-finance-manual-selection]');
  assert.equal(details.open,false,'payer selection starts collapsed');
  details.open=true;
  const items=[...details.querySelectorAll('[data-finance-manual-select-activity]')];
  assert.equal(items.length,3,'selection belongs to the chosen funder only');
  assert.equal(host.querySelector('[data-finance-manual-select-all]').checked,false);
  const master=details.querySelector('[data-finance-manual-select-all]');
  master.checked=true;
  master.dispatchEvent(new window.Event('change',{bubbles:true}));
  assert.equal(d.manualSelectedActivityIds.length,3);
  assert.deepEqual([...d.manualSelectedActivityIds].sort(),['a','b','c']);
  assert.equal(Object.keys(d.manualActivityDrafts).length,3,'every selected activity has its own funding draft');
  assert.strictEqual(host.querySelector('[data-finance-manual-selection]'),details,'disclosure DOM node must stay mounted');
  assert.strictEqual(details.querySelectorAll('[data-finance-manual-select-activity]')[0],items[0],'checkboxes must not be reconstructed');
  assert.equal(details.open,true,'list must stay open');
  assert.equal(master.checked,true);
  assert.match(details.querySelector('[data-finance-manual-selection-count]').textContent,/3 פעילויות נבחרו/);
  assert.match(host.querySelector('[data-finance-manual-batch-total]').textContent,/רמי שני.*3 פעילויות.*9,000.00/);
  assert.ok(host.querySelector('[data-finance-manual-preview]'),'selected activities retain PDF review');
  const email=host.querySelector('[data-finance-manual-field="customer_email"]');
  email.value='finance@example.com;manager@example.com';
  email.dispatchEvent(new window.Event('change',{bubbles:true}));
  assert.equal(d.manualFunderRecipientEmail,'finance@example.com, manager@example.com');
  assert.ok(Object.values(d.manualActivityDrafts).every(item=>item.draft.customer_email===d.manualFunderRecipientEmail));
  const chooseActivity=host.querySelector('[data-finance-manual-activity]');
  chooseActivity.value='b';
  chooseActivity.dispatchEvent(new window.Event('change',{bubbles:true}));
  assert.equal(d.manualActivityId,'b');
  assert.equal(d.manualSelectedActivityIds.length,3,'focusing one activity must not deselect the others');
  assert.equal(host.querySelector('[data-finance-manual-field="quantity"]').value,'10');
  items[1].checked=false;
  items[1].dispatchEvent(new window.Event('change',{bubbles:true}));
  assert.equal(d.manualSelectedActivityIds.length,2);
  assert.equal(master.indeterminate,true,'partial selection should mark select-all as mixed');
  assert.equal(details.open,true);
  master.checked=false;
  master.dispatchEvent(new window.Event('change',{bubbles:true}));
  assert.deepEqual(d.manualSelectedActivityIds,[]);
  assert.equal(details.open,true);
  assert.equal(details.querySelector('[data-finance-manual-select-all]').checked,false);
  assert.equal(host.querySelector('[data-finance-manual-form]'),null,'no account editor when nothing selected');
});

test('manual select-all is unavailable until a payer has been selected', () => {
  const d={...createFinanceVisitState(),view:'transactions',transactionTab:'editable',
    collectionActivities:[activity({row_id:'a',funding:'רמי שני'})],
    transactionContext:{accounts:[],billingRows:[{activityRowId:'a',fundingSourceId:'s',funding:'רמי שני'}]}};
  const {host}=mount(d,{api:mockApi()});
  const master=host.querySelector('[data-finance-manual-select-all]');
  assert.equal(master,null);
  assert.equal(d.manualSelectedActivityIds.length,0);
});

test('administrator sees itemized allocations and can still access the released receipt after account deletion', async () => {
  const account = { id:'account',transaction_account_number:'Pl180',document_status:'issued',issue_date:'2026-11-01',
    finance_transaction_account_lines:[{activity_row_id:'ACT-1',school_name_snapshot:'בית ספר הרצל',amount:1200}] };
  const receipt = {id:'receipt',reference:'R-42',received_date:'2026-11-15',amount:450,activity_row_id:null};
  const allocation = {receipt_id:'receipt',account_id:'account',activity_row_id:'ACT-1',amount:450,released_at:null};
  const accounts = [account];
  const api = mockApi({activities:[activity()],accounts});
  api.financePaymentContext = async () => ({balances:[],receipts:[receipt],allocations:[allocation]});
  api.deleteFinanceTransactionAccount = async id => {
    assert.equal(id,'account');
    accounts.length = 0;
    allocation.released_at = '2026-11-26';
    return {deleted:true};
  };
  const data = {...createFinanceVisitState(),view:'transactions',transactionTab:'history',
    transactionContext:{accounts:[account]},paymentContext:{balances:[],receipts:[receipt],allocations:[allocation]}};
  const {host,window} = mount(data,{api,user:{...financeUser,role:'admin'}});
  let message;
  window.confirm = value => { message = value; return true; };
  host.querySelector('[data-finance-account-delete]').click();
  await flush();
  assert.match(message,/R-42 · 2026-11-15 · 450 ₪/);
  assert.match(host.textContent,/החשבון נמחק/);
  assert.equal(data.transactionContext.accounts.length,0);
  assert.equal(data.paymentContext.receipts[0].id,'receipt');
  host._financeUnbind?.();
  window.close();
});

test('scoped finance deletion survives sign-in and session refresh through the confirmation click', async () => {
  const dom = new JSDOM('', { url:'https://example.test/' });
  globalThis.localStorage ??= dom.window.localStorage;
  globalThis.sessionStorage ??= dom.window.sessionStorage;
  const {buildBootstrapFromUser,mergeBootstrapPermissionsIntoUser}=await import('../frontend/src/api.js');
  const {canDeleteFinanceTransactionAccounts}=await import('../frontend/src/permission-policy.js');
  const row={role:'finance',emp_id:7000,is_active:true,permissions:{
    finance_access:'yes',manage_finance_transactions:'yes',finance_manager:'yes',delete_finance_transaction_accounts:'yes'
  }};
  const bootstrap=buildBootstrapFromUser(row);
  const user=mergeBootstrapPermissionsIntoUser(bootstrap.profile,bootstrap);
  assert.equal(canDeleteFinanceTransactionAccounts(user),true);
  assert.equal(canDeleteFinanceTransactionAccounts({...user,emp_id:7001}),false);
  const account={id:'fixture',transaction_account_number:'Pl180',document_status:'issued',finance_transaction_account_lines:[]};
  const data={...createFinanceVisitState(),view:'transactions',transactionTab:'history',
    transactionContext:{accounts:[account]},paymentContext:{balances:[],receipts:[],allocations:[]}};
  const api=mockApi({activities:[],accounts:[]});
  const calls=[];
  api.deleteFinanceTransactionAccount=async id=>{calls.push(id);return {deleted:true};};
  const {host,window}=mount(data,{api,user});
  const button=host.querySelector('[data-finance-account-delete]');
  assert.ok(button);
  window.confirm=()=>false;
  button.click();
  assert.deepEqual(calls,[]);
  window.confirm=()=>true;
  button.click();
  await flush();
  assert.deepEqual(calls,['fixture']);
  host._financeUnbind?.();
  window.close();
  dom.window.close();
});
