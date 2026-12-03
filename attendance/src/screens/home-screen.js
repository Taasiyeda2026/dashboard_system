/**
 * home-screen.js  —  Dashboard (summary only, no report list)
 * Shows month navigator, instructor-only monthly totals, and a compact action strip.
 */

import { createIcon } from '../components/icon.js';
import { buildMonthReturnNotice } from '../components/month-return-notice.js';
import { getDailyTravelReports } from '../services/daily-travel.service.js';
import { listExpenseReports } from '../services/expense-reports.service.js';
import { getMonthRecords, getMonthApproval, listReopenedMonths, submitMonth, sourceAttendanceRecords } from '../services/attendance.service.js';
import { canEditMonth, resolveMonthDisplayStatus, getMonthKey, formatMonthLabel } from '../services/month-gate.service.js';
import { exportMonthToExcel } from '../services/excel.service.js';
import { distinctAttendanceWorkDays } from '../components/report-summary-row.js';
import { sumReportedDailyTravel } from '../components/reported-daily-travel.js';
import { formatDurationHours, isCancellationRecord, reportedCancellationHours } from '../components/monthly-report-summary.js';
import { openSubmitConfirmationDialog } from '../submit-confirmation-dialog.js';

const STATUS_MAP = {
  open:                { label: 'פתוח לדיווח',                         tone: 'neutral'  },
  closed:              { label: 'סגור לדיווח',                         tone: 'neutral'  },
  submitted:           { label: 'אושר על ידי העובד / בבקרת מנהל',     tone: 'warning'  },
  locked:              { label: 'אושר על ידי המנהל',                   tone: 'success'  },
  reopened:            { label: 'פתוח לדיווח',                         tone: 'neutral'  },
  approved_for_payroll:{ label: 'אושר סופית',                          tone: 'success'  }
};

export function renderHomeScreen(container, {
  instructor = {},
  year,
  month,
  onNewReport,
  onMyReports,
  onEditReport,
  onPrevMonth,
  onNextMonth,
  onSelectMonth,
  onLogout
} = {}) {
  container.innerHTML = '';

  const wrap = document.createElement('section');
  wrap.className = 'av2-home';

  const inner = document.createElement('div');
  inner.className = 'av2-container av2-home__inner';

  // ── Mobile header: identity + logout ─────────────────────────────────────
  const header = document.createElement('div');
  header.className = 'av2-home__header';

  const identity = document.createElement('div');
  identity.className = 'av2-home__identity';
  const identityText = document.createElement('div');
  identityText.className = 'av2-home__identity-text';
  const nameEl = document.createElement('p');
  nameEl.className = 'av2-home__name';
  nameEl.textContent = instructor.name || '';
  const empEl = document.createElement('p');
  empEl.className = 'av2-home__emp';
  empEl.textContent = instructor.empId ? `מס' עובד ${instructor.empId}` : '';
  identityText.append(nameEl, empEl);
  identity.append(createIcon('user-round', { size: 16 }), identityText);

  const logoutBtn = document.createElement('button');
  logoutBtn.type = 'button';
  logoutBtn.className = 'av2-btn av2-btn--icon';
  logoutBtn.setAttribute('aria-label', 'התנתקות');
  logoutBtn.append(createIcon('log-out'));
  logoutBtn.addEventListener('click', () => onLogout?.());

  header.append(identity, logoutBtn);

  // ── Title band ────────────────────────────────────────────────────────────
  const titleBand = document.createElement('div');
  titleBand.className = 'av2-home__title-band';
  const pageTitleEl = document.createElement('h1');
  pageTitleEl.className = 'av2-home__page-title';
  pageTitleEl.textContent = 'דיווחי נוכחות';
  titleBand.append(pageTitleEl);

  // ── Month navigator + primary action ──────────────────────────────────────
  const monthNav = buildMonthNav(year, month, onPrevMonth, onNextMonth);

  const actionRow = document.createElement('div');
  actionRow.className = 'av2-home__action-row';
  actionRow.append(monthNav);

  // ── KPI skeleton ──────────────────────────────────────────────────────────
  const statsEl = document.createElement('div');
  statsEl.className = 'av2-stats-grid';
  statsEl.innerHTML = buildStatSkeletons(9);

  // ── Status area (approval card + action strip) ────────────────────────────
  const statusArea = document.createElement('div');
  statusArea.className = 'av2-home__status-area';

  const actionStripEl = document.createElement('div');
  actionStripEl.className = 'av2-home__status-mount';
  actionStripEl.innerHTML = '<p class="av2-home__strip-loading">טוען…</p>';
  statusArea.append(actionStripEl);

  inner.append(header, titleBand, actionRow, statsEl, statusArea);
  wrap.append(inner);
  container.append(wrap);

  loadAndRender({ instructor, year, month, statsEl, actionStripEl, onMyReports, onNewReport, onSelectMonth });
}

async function loadAndRender({ instructor, year, month, statsEl, actionStripEl, onMyReports, onNewReport, onSelectMonth }) {
  const monthKey = getMonthKey(year, month);
  try {
    const [records, approval, reopenedMonths] = await Promise.all([
      getMonthRecords(instructor.empId, year, month, { force: true }),
      getMonthApproval(instructor.empId, monthKey, { force: true }),
      listReopenedMonths(instructor.empId).catch(() => [])
    ]);

    const sourceRecords = sourceAttendanceRecords(records);
    let expenseReports=[];
    if(monthKey>='2026-11'){
      try{
        expenseReports=await listExpenseReports({
          fromDate:monthKey+'-01',
          toDate:monthKey+'-'+String(new Date(year,month,0).getDate()).padStart(2,'0'),
          employeeIds:[instructor.empId]
        });
      }catch{
        expenseReports=[];
      }
    }
    let travelReports=null;
    if(monthKey>='2026-11'){
      try{
        travelReports=await getDailyTravelReports(instructor.empId,monthKey);
      }catch{
        travelReports=[];
      }
    }
    const editable = canEditMonth(year, month, approval);

    // Instructor-only monthly totals. No individual records are shown on Home.
    statsEl.innerHTML = '';
    const homeStats = buildHomeSummaryStats(records,expenseReports,travelReports);
    statsEl.hidden = homeStats.length === 0;
    homeStats.forEach((item) => {
      statsEl.append(buildStat(item.value, item.label, item.icon));
    });

    // An explicitly reopened month shows the manager's correction request first.
    actionStripEl.innerHTML = '';
    const returnNotice = buildMonthReturnNotice(approval, { onMyReports });
    if (returnNotice) actionStripEl.append(returnNotice);

    // Action strip
    actionStripEl.append(
      buildActionStrip({ approval, year, month, instructor, records, sourceRecords, expenseReports, editable, reopenedMonths, onSelectMonth, onMyReports, onNewReport })
    );

  } catch (err) {
    statsEl.innerHTML = `<p class="av2-error">${err.message}</p>`;
    actionStripEl.innerHTML = '';
  }
}

// ── Compact action strip (no duplicated stats) ────────────────────────────────

function buildActionStrip({ approval, year, month, instructor, records, sourceRecords, expenseReports, editable, reopenedMonths = [], onSelectMonth, onMyReports, onNewReport }) {
  const strip = document.createElement('div');
  strip.className = 'av2-home__action-strip';

  const status = approval?.status ?? 'open';
  const displayedStatus = resolveMonthDisplayStatus(approval, editable);
  const { label: statusLabel, tone } = STATUS_MAP[displayedStatus] || STATUS_MAP.open;

  const heading = document.createElement('strong');
  heading.className = 'av2-home__reports-heading';
  heading.textContent = 'הדיווחים שלי';
  strip.append(heading);

  const badge = document.createElement('span');
  badge.className = `av2-badge av2-badge--${tone} av2-home__report-status`;
  badge.setAttribute('role', 'status');
  badge.textContent = statusLabel;
  strip.append(badge);

  const actions = document.createElement('div');
  actions.className = 'av2-home__strip-actions';

  // View all reports — secondary action, same geometry as the other action buttons.
  const viewLink = document.createElement('button');
  viewLink.type = 'button';
  viewLink.className = 'av2-btn av2-btn--secondary av2-home__action-btn av2-home__view-all';
  viewLink.append(createIcon('clipboard-list', { size: 14 }));
  const viewLabel = document.createElement('span');
  viewLabel.textContent = 'לכל הדיווחים';
  viewLink.append(viewLabel);
  viewLink.addEventListener('click', () => onMyReports?.());
  actions.append(viewLink);

  // Excel button
  if (sourceRecords.length > 0 || expenseReports.length > 0) {
    const xlBtn = document.createElement('button');
    xlBtn.type = 'button';
    xlBtn.className = 'av2-btn av2-btn--secondary av2-home__action-btn av2-home__excel-btn';
    xlBtn.append(createIcon('download', { size: 14 }));
    const xlLabel = document.createElement('span');
    xlLabel.textContent = 'Excel';
    xlBtn.append(xlLabel);
    xlBtn.addEventListener('click', () => (async()=>{
      const reports=getMonthKey(year,month)>='2026-11'
        ? await getDailyTravelReports(instructor.empId,getMonthKey(year,month)) : [];
      exportMonthToExcel(records,instructor,year,month,reports,expenseReports);
    })().catch(()=>{}));
    actions.append(xlBtn);
  }

  // Submit button
  if ((status === 'open' || status === 'reopened') && editable && sourceRecords.length > 0) {
    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'av2-btn av2-btn--primary av2-home__action-btn av2-home__month-submit';
    const submitLabel = document.createElement('span');
    submitLabel.textContent = status === 'reopened'
      ? `הגשה מחדש · ${formatMonthLabel(year, month)}`
      : 'סיום ואישור';
    submitBtn.append(createIcon('check-circle', { size: 14 }), submitLabel);
    submitBtn.addEventListener('click', () => handleSubmit({ submitBtn, instructor, year, month, sourceRecords, strip, onNewReport }));
    actions.append(submitBtn);
  }

  const viewedKey = getMonthKey(year, month);
  for (const key of reopenedMonths) {
    if (key === viewedKey) continue;
    const [reopenedYear, reopenedMonth] = key.split('-').map(Number);
    const reopenBtn = document.createElement('button');
    reopenBtn.type = 'button';
    reopenBtn.className = 'av2-btn av2-btn--primary av2-home__action-btn av2-home__reopened-month';
    reopenBtn.dataset.reopenedMonth = key;
    const reopenLabel = document.createElement('span');
    reopenLabel.textContent = `הגשה מחדש · ${formatMonthLabel(reopenedYear, reopenedMonth)}`;
    reopenBtn.append(createIcon('check-circle', { size: 14 }), reopenLabel);
    reopenBtn.addEventListener('click', () => onSelectMonth?.(reopenedYear, reopenedMonth));
    actions.append(reopenBtn);
  }

  strip.append(actions);
  return strip;
}

async function handleSubmit({ submitBtn, instructor, year, month, sourceRecords, strip, onNewReport }) {
  if (!sourceRecords.length) return;
  if (getMonthKey(year,month)>='2026-11') {
    try {
      // Mirror av2_submit_attendance_month / av2_daily_travel_route_matches:
      // a saved date alone does not prove that its itinerary is still current.
      const physicalByDate=new Map();
      for(const row of sourceRecords){
        if(row.report_date<'2026-11-01'||row.generation_kind!=null||
          row.activity_type==null||['זום','ביטול זמן'].includes(row.activity_type)||
          (row.training_mode??'physical')==='online'||
          (row.operation_meeting_mode??'physical')==='online')continue;
        if(!physicalByDate.has(row.report_date))physicalByDate.set(row.report_date,[]);
        physicalByDate.get(row.report_date).push(row);
      }
      const reports=await getDailyTravelReports(instructor.empId,getMonthKey(year,month));
      const byDate=new Map(reports.map(row=>[row.travel_date,row]));
      const missing=[...physicalByDate].filter(([date,rows])=>{
        const report=byDate.get(date);
        if(report?.no_travel===true || report?.review_status==='corrected')return false;
        if(!report||!Array.isArray(report.legs))return true;
        const ids=[...rows].sort((a,b)=>{
          const left=a.start_time??'99:99:99',right=b.start_time??'99:99:99';
          return left<right?-1:left>right?1:String(a.id)<String(b.id)?-1:String(a.id)>String(b.id)?1:0;
        }).map(row=>String(row.id??''));
        if(ids.some(id=>!id)||report.legs.length!==ids.length+1)return true;
        return report.legs.some((leg,index)=>{
          const expectedKind=index===0?'outbound':index===ids.length?'return':'between';
          return leg?.kind!==expectedKind||
            (leg?.fromRecordId??null)!==(index===0?null:ids[index-1])||
            (leg?.toRecordId??null)!==(index===ids.length?null:ids[index]);
        });
      }).map(([date])=>date).sort();
      const old=strip.querySelector('[data-travel-submit-warning]');
      if(old)old.remove();
      if(missing.length){
        const warning=document.createElement('div');
        warning.dataset.travelSubmitWarning='true';
        warning.className='av2-home__travel-warning';
        const msg=document.createElement('span');
        msg.textContent='נותרו '+missing.length+' ימים להשלמת או לעדכון דיווחי נסיעות: '+missing.map(date=>date.split('-').reverse().join('.')).join(', ');
        const action=document.createElement('button');
        action.type='button';action.className='av2-btn av2-btn--secondary';
        action.textContent='השלמה ועדכון נסיעות';
        action.addEventListener('click',()=>onNewReport?.(missing[0],'travel'));
        warning.append(msg,action);strip.append(warning);
        return;
      }
    }catch(error){
      strip.querySelector('[data-travel-submit-warning]')?.remove();
      const warning=document.createElement('p');
      warning.dataset.travelSubmitWarning='true';
      warning.className='av2-home__travel-warning';
      warning.textContent='לא ניתן לבדוק את דיווחי הנסיעות';
      strip.append(warning);
      return;
    }
  }
  await openSubmitConfirmationDialog({
    monthLabel: formatMonthLabel(year, month), sourceCount: sourceRecords.length, trigger: submitBtn,
    onApprove: async () => {
      await submitMonth(instructor.empId, getMonthKey(year, month), instructor?.name || '');
      const badge = strip.querySelector('.av2-badge');
      if (badge) {
        badge.className = 'av2-badge av2-badge--warning av2-home__report-status';
        badge.textContent = 'אושר על ידי העובד / בבקרת מנהל';
      }
      submitBtn.remove();
      onSelectMonth?.(year, month);
    }
  });
}

// ── Builders ──────────────────────────────────────────────────────────────────

function buildMonthNav(year, month, onPrev, onNext) {
  const nav = document.createElement('div');
  nav.className = 'av2-month-nav';

  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'av2-btn av2-btn--icon av2-month-nav__btn';
  prevBtn.setAttribute('aria-label', 'חודש קודם');
  prevBtn.append(createIcon('chevron-right'));
  prevBtn.addEventListener('click', () => onPrev?.());

  const label = document.createElement('span');
  label.className = 'av2-month-nav__label';
  label.textContent = formatMonthLabel(year, month);

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'av2-btn av2-btn--icon av2-month-nav__btn';
  nextBtn.setAttribute('aria-label', 'חודש הבא');
  const now = new Date();
  if (year >= now.getFullYear() && month >= now.getMonth() + 1) {
    nextBtn.disabled = true;
    nextBtn.style.opacity = '0.3';
  }
  nextBtn.append(createIcon('chevron-left'));
  nextBtn.addEventListener('click', () => onNext?.());

  nav.append(prevBtn, label, nextBtn);
  return nav;
}

function buildStatSkeletons(count = 9) {
  return Array(count).fill(0).map(() =>
    `<div class="av2-stat-card av2-stat-card--skeleton"></div>`
  ).join('');
}

function normalizedActivityType(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('he-IL');
}

function hoursForType(records, label) {
  const target = normalizedActivityType(label);
  return (Array.isArray(records) ? records : [])
    .filter((record) => !isCancellationRecord(record))
    .filter((record) => normalizedActivityType(record?.activity_type) === target)
    .reduce((sum, record) => sum + Number(record?.total_hours || 0), 0);
}

function cancellationHours(records) {
  return reportedCancellationHours(records);
}

export function buildHomeSummaryStats(records = [], expenseReports = [], travelReports = null) {
  const rows = Array.isArray(records) ? records : [];
  const sourceRows = sourceAttendanceRecords(rows);
  const modernTravel=Array.isArray(travelReports);
  const travelTotals=modernTravel?sumReportedDailyTravel(travelReports):null;
  const km=modernTravel?travelTotals.kilometers:sourceRows.reduce((sum, record) => sum + Number(record?.roundtrip_km || 0), 0);
  const expenses = sourceRows.reduce((sum, record) => sum + Number(record?.expenses || 0), 0)
    + (expenseReports||[]).reduce((sum,report)=>sum+Number(report?.amount||0),0);

  const items = [
    { key: 'course',       label: 'סה״כ קורס',       numericValue: hoursForType(sourceRows, 'קורס'),   icon: 'clock-3', valueType: 'hours' },
    { key: 'workshop',     label: 'סה״כ סדנה',       numericValue: hoursForType(sourceRows, 'סדנה'),   icon: 'clock-3', valueType: 'hours' },
    { key: 'training',     label: 'סה״כ הכשרות',     numericValue: hoursForType(sourceRows, 'הכשרה'), icon: 'clock-3', valueType: 'hours' },
    { key: 'operations',   label: 'סה״כ תפעול',      numericValue: hoursForType(sourceRows, 'תפעול'), icon: 'clock-3', valueType: 'hours' },
    { key: 'cancellation', label: 'סה״כ ביטול זמן',  numericValue: modernTravel?travelTotals.cancellationMinutes/60:cancellationHours(rows),          icon: 'clock-3', valueType: 'hours' },
    { key: 'kilometers',   label: 'סה״כ קילומטר',    numericValue: km,                               icon: 'map-pin', valueType: 'kilometers' },
    { key: 'expenses',     label: 'סה״כ הוצאות',     numericValue: expenses,                         icon: 'wallet-cards', valueType: 'expenses' },
    { key: 'transit',      label: 'תחבורה ציבורית',   numericValue: modernTravel?travelTotals.publicTransportCost:0, icon: 'wallet-cards', valueType: 'expenses' },
    { key: 'tour',         label: 'סה״כ סיור',       numericValue: hoursForType(sourceRows, 'סיור'), icon: 'clock-3', valueType: 'hours' },
    { key: 'workdays',     label: 'סה״כ ימי עבודה',  numericValue: distinctAttendanceWorkDays(sourceRows), icon: 'calendar-days', valueType: 'days' },
  ];

  return items
    .filter((item) => Number(item.numericValue) > 0)
    .map((item) => {
      let value = String(item.numericValue);
      if (item.valueType === 'hours') value = formatDurationHours(item.numericValue);
      if (item.valueType === 'kilometers') value = `${Math.round(item.numericValue).toLocaleString('he-IL')} ק״מ`;
      if (item.valueType === 'expenses') value = `₪${Number(item.numericValue).toLocaleString('he-IL', { maximumFractionDigits: 2 })}`;
      return { ...item, value };
    });
}

function buildStat(value, label, iconName) {
  const card = document.createElement('div');
  card.className = 'av2-stat-card';
  const ico = createIcon(iconName, { size: 20 });
  ico.style.color = 'var(--av2-color-accent)';
  const val = document.createElement('p');
  val.className = 'av2-stat-card__value';
  val.textContent = value != null ? String(value) : '–';
  const lab = document.createElement('p');
  lab.className = 'av2-stat-card__label';
  lab.textContent = label;
  card.append(ico, val, lab);
  return card;
}
