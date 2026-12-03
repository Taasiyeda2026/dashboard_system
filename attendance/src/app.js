import { confirmLeavingReports } from './services/unsaved-changes.js';
import { renderLoginScreen } from './screens/login-screen.js';
import { renderHomeScreen } from './screens/home-screen.js';
import { renderNewReportScreen } from './screens/new-report-screen.js';
import { renderMyReportsScreen } from './screens/my-reports-screen.js';
import { createBottomNav } from './components/bottom-nav.js';
import { signInWithUsername, signOut, getExistingSession } from './auth/auth.service.js';
import { resolveInstructorIdentity, resolveAdminPreviewIdentity } from './auth/identity.service.js';
import {
  getPreviewApprovalStatus,
  isAdminPreviewRequested,
  setPreviewApprovalStatus,
} from './preview/preview-mode.js';

// ── App state ────────────────────────────────────────────────────────────────
const today = new Date();

const state = {
  loggedIn:     false,
  previewMode:  isAdminPreviewRequested(),
  screen:       'home',          // 'home' | 'new-report' | 'my-reports'
  instructor:   null,            // { userId, name, empId }
  currentYear:  today.getFullYear(),
  currentMonth: today.getMonth() + 1,  // 1-based — always the calendar default
  prefillRecord: null,           // attendance record to duplicate (cleared after use)
  newReportDate: '',             // optional date chosen from the calendar
  newReportTab: 'attendance',
};

let appRoot = null;
let navRoot = null;

// ── Navigation ───────────────────────────────────────────────────────────────

function navigate(screen) {
  if (!confirmLeavingReports()) return;
  state.screen = screen;
  renderScreen();
}

function editReportFromHome(record) {
  try { sessionStorage.setItem('av2_open_record_id', String(record?.id || '')); } catch {}
  navigate('my-reports');
}

function prevMonth() {
  if (state.currentMonth === 1) {
    state.currentMonth = 12;
    state.currentYear -= 1;
  } else {
    state.currentMonth -= 1;
  }
  renderScreen();
}

function nextMonth() {
  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const academicEndYear = currentMonth >= 9 ? now.getFullYear() + 1 : now.getFullYear();
  const academicEndMonth = 8;

  if (
    state.currentYear > academicEndYear ||
    (state.currentYear === academicEndYear && state.currentMonth >= academicEndMonth)
  ) return;

  if (state.currentMonth === 12) {
    state.currentMonth = 1;
    state.currentYear += 1;
  } else {
    state.currentMonth += 1;
  }
  renderScreen();
}

function openNewReport(dateStr = '', tab = 'attendance') {
  state.newReportDate = String(dateStr || '').slice(0, 10);
  state.newReportTab = tab === 'travel' ? 'travel' : 'attendance';
  navigate('new-report');
}

/**
 * Deep-link from a manager notification only. Do not auto-jump to a reopened
 * month — the calendar default stays the current month; reopened months remain
 * reachable via the normal month picker.
 */
async function applyNotificationMonthFocus() {
  if (state.previewMode || !state.instructor?.empId) return;
  try {
    const requested = new URL(window.location.href).searchParams;
    const requestedMonth = requested.get('notification_month');
    const sameEmployee = requested.get('notification_employee') === String(state.instructor.empId);
    const match = sameEmployee
      ? /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(requestedMonth || ''))
      : null;
    if (!match) return;
    state.screen = 'my-reports';
    state.currentYear = Number(match[1]);
    state.currentMonth = Number(match[2]);
  } catch (error) {
    // A focus hint must never block sign-in; normal month navigation remains available.
    console.warn('[Attendance] notification month focus unavailable', error);
  }
}

// ── Auth handlers ────────────────────────────────────────────────────────────

async function resolveCurrentIdentity() {
  return state.previewMode
    ? resolveAdminPreviewIdentity()
    : resolveInstructorIdentity();
}

async function handleLoginSubmit({ username, code }) {
  await signInWithUsername(username, code);
  try {
    state.instructor = await resolveCurrentIdentity();
  } catch (error) {
    // In preview mode the session may also belong to the dashboard. Do not sign
    // the admin out of the main system merely because preview authorization failed.
    if (!state.previewMode) await signOut().catch(() => {});
    throw error;
  }
  state.loggedIn = true;
  state.screen = 'home';
  const now = new Date();
  state.currentYear  = now.getFullYear();
  state.currentMonth = now.getMonth() + 1;
  await applyNotificationMonthFocus();
  renderScreen();
}

async function handleLogout() {
  if (!confirmLeavingReports()) return;
  if (state.previewMode) {
    window.location.assign('/dashboard_system/');
    return;
  }
  await signOut().catch(() => {});
  state.loggedIn   = false;
  state.instructor = null;
  renderScreen();
}

// ── Admin preview banner ─────────────────────────────────────────────────────

function ensurePreviewStyles() {
  if (!state.previewMode || document.getElementById('av2-admin-preview-style')) return;
  const style = document.createElement('style');
  style.id = 'av2-admin-preview-style';
  style.textContent = `
    .av2-admin-preview {
      width: min(100% - 24px, 980px);
      margin: 10px auto 0;
      padding: 8px 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
      border: 1px solid #bfdbfe;
      border-radius: 10px;
      background: #eff6ff;
      color: #1e3a5f;
      font-size: 12px;
      line-height: 1.35;
    }
    .av2-admin-preview strong { font-weight: 800; }
    .av2-admin-preview__tools {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-inline-start: auto;
    }
    .av2-admin-preview__status-label {
      display: flex;
      align-items: center;
      gap: 6px;
      font-weight: 700;
      white-space: nowrap;
    }
    .av2-admin-preview__status-select {
      min-height: 30px;
      padding: 4px 28px 4px 8px;
      border: 1px solid #93c5fd;
      border-radius: 8px;
      background: #fff;
      color: #1e3a5f;
      font: inherit;
      font-weight: 700;
      cursor: pointer;
    }
    .av2-admin-preview button {
      flex: 0 0 auto;
      min-height: 30px;
      padding: 5px 10px;
      border: 1px solid #93c5fd;
      border-radius: 8px;
      background: #fff;
      color: #1e3a5f;
      font: inherit;
      font-weight: 700;
      cursor: pointer;
    }
    @media (max-width: 680px) {
      .av2-admin-preview { align-items: flex-start; }
      .av2-admin-preview__tools { width: 100%; margin-inline-start: 0; }
      .av2-admin-preview__status-label { flex: 1 1 100%; }
      .av2-admin-preview__status-select { flex: 1 1 auto; }
    }
  `;
  document.head.append(style);
}

function currentPreviewMonthKey() {
  return `${state.currentYear}-${String(state.currentMonth).padStart(2, '0')}`;
}

function renderPreviewBanner() {
  if (!state.previewMode || !state.loggedIn || !appRoot) return;
  ensurePreviewStyles();
  const banner = document.createElement('div');
  banner.className = 'av2-admin-preview';
  banner.setAttribute('role', 'status');

  const text = document.createElement('span');
  text.innerHTML = '<strong>מצב בדיקה לאדמין</strong> · תצוגת עובד מלאה · כל הנתונים כאן הם נתוני הדגמה ולא נשמרים במערכת.';

  const tools = document.createElement('div');
  tools.className = 'av2-admin-preview__tools';

  const statusLabel = document.createElement('label');
  statusLabel.className = 'av2-admin-preview__status-label';
  statusLabel.textContent = 'סטטוס חודש לבדיקה';

  const statusSelect = document.createElement('select');
  statusSelect.className = 'av2-admin-preview__status-select';
  statusSelect.setAttribute('aria-label', 'סטטוס חודש במצב בדיקה');
  const statusOptions = [
    ['open', 'פתוח לדיווח'],
    ['submitted', 'הוגש / בבקרת מנהל'],
    ['locked', 'אושר על ידי המנהל'],
    ['reopened', 'הוחזר לתיקון'],
    ['approved_for_payroll', 'אושר סופית לשכר'],
  ];
  for (const [value, label] of statusOptions) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    statusSelect.append(option);
  }
  const monthKey = currentPreviewMonthKey();
  statusSelect.value = getPreviewApprovalStatus(monthKey);
  statusSelect.addEventListener('change', () => {
    setPreviewApprovalStatus(monthKey, statusSelect.value, {
      employeeName: state.instructor?.name || 'עובד/ת לדוגמה',
      adminName: state.instructor?.adminName || 'אדמין לדוגמה',
    });
    state.prefillRecord = null;
    renderScreen();
  });
  statusLabel.append(statusSelect);

  const exitBtn = document.createElement('button');
  exitBtn.type = 'button';
  exitBtn.textContent = 'חזרה לניהול';
  exitBtn.addEventListener('click', () => window.location.assign('/dashboard_system/'));

  tools.append(statusLabel, exitBtn);
  banner.append(text, tools);
  appRoot.prepend(banner);
}

// ── Render ───────────────────────────────────────────────────────────────────

function renderScreen() {
  appRoot.classList.toggle('app-shell--with-nav', state.loggedIn);
  appRoot.innerHTML = '';

  if (!state.loggedIn) {
    navRoot.hidden   = true;
    navRoot.innerHTML = '';
    renderLoginScreen(appRoot, { onLogin: handleLoginSubmit });
    return;
  }

  navRoot.hidden   = false;
  navRoot.innerHTML = '';
  const navActive = state.screen;
  navRoot.append(createBottomNav({
    active: navActive,
    desktopActive: state.screen,
    instructor: state.instructor,
    onNavigate: navigate,
    onLogout: handleLogout
  }));

  if (state.screen === 'new-report') {
    const prefill = state.prefillRecord;
    const requestedDate = state.newReportDate;
    const requestedTab = state.newReportTab;
    state.prefillRecord = null;
    state.newReportDate = '';
    state.newReportTab = 'attendance';
    // New reports default to today's local date, regardless of the month
    // currently displayed in the calendar. A deliberately selected date
    // and an existing record being edited retain their original dates.
    const now = new Date();
    const fallbackDate = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
    renderNewReportScreen(appRoot, {
      instructor: state.instructor,
      defaultDate: requestedDate || fallbackDate,
      initialTab: requestedTab,
      prefillRecord: prefill,
      onBack: () => navigate('home'),
      onOpenMyReports: (date) => {
        const [year,month]=String(date||'').split('-').map(Number);
        if(year>=2020 && month>=1 && month<=12){
          state.currentYear=year;state.currentMonth=month;
        }
        navigate('my-reports');
      },
      onSaved: () => {},
    });

  } else if (state.screen === 'my-reports') {
    renderMyReportsScreen(appRoot, {
      instructor: state.instructor,
      year:  state.currentYear,
      month: state.currentMonth,
      onBack:      () => navigate('home'),
      onPrevMonth: prevMonth,
      onNextMonth: nextMonth,
      onNewReport: openNewReport,
      onTravelReport: (date) => openNewReport(date,'travel'),
      onDuplicate: (record) => {
        state.prefillRecord = record;
        navigate('new-report');
      },
    });

  } else {
    renderHomeScreen(appRoot, {
      instructor:  state.instructor,
      year:        state.currentYear,
      month:       state.currentMonth,
      onNewReport: openNewReport,
      onMyReports: () => navigate('my-reports'),
      onEditReport: editReportFromHome,
      onPrevMonth: prevMonth,
      onNextMonth: nextMonth,
      onSelectMonth: (year, month) => {
        state.currentYear = year;
        state.currentMonth = month;
        renderScreen();
      },
      onLogout:    handleLogout
    });
  }

  renderPreviewBanner();
}

// ── Bootstrap ────────────────────────────────────────────────────────────────

async function bootstrap() {
  const session = await getExistingSession().catch(() => null);
  if (session?.user?.id) {
    try {
      state.instructor = await resolveCurrentIdentity();
      state.loggedIn   = true;
      const now = new Date();
      state.currentYear = now.getFullYear();
      state.currentMonth = now.getMonth() + 1;
      await applyNotificationMonthFocus();
    } catch {
      if (!state.previewMode) await signOut().catch(() => {});
    }
  }
  renderScreen();
}

export function startApp(root, nav) {
  appRoot = root;
  navRoot = nav;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !state.loggedIn || state.previewMode
        || state.screen === 'new-report' || document.querySelector('.av2-modal-overlay, dialog[open]')) return;
    renderScreen();
  });
  bootstrap();
}
