import { bindPairingDashboardFrame } from '../pairing-dashboard-frame.js';
import { launchBudget } from '../budget-launcher.js';
import { resolveBudgetUser } from '../budget-access.js';
import { state } from '../state.js';
import { ACTIVITY_IDEAS_ROUTE, hasActivityIdeasAccess } from '../activity-ideas/access.js';
import { SPACETECH_CENTRAL_MANAGEMENT_URL, posterNavigationPlacement } from '../poster-navigation.js';

const CENTRAL_POSTER_APP = 'https://taasiyeda2026.github.io/poster-prompt-pitch/app/';
const AI_POSTER_PROGRAMS = new Set(['artificial-intelligence', 'applied-ai']);
const SPACETECH_ADMIN_MODULES = Object.freeze({
  groups: SPACETECH_CENTRAL_MANAGEMENT_URL,
  research: CENTRAL_POSTER_APP + 'spacetech/research/',
  poster: CENTRAL_POSTER_APP + 'spacetech/',
  prompt: CENTRAL_POSTER_APP + 'spacetech/prompt/',
  pitch: CENTRAL_POSTER_APP + 'spacetech/pitch/',
});
import { supabase, waitForSupabaseAuthSession } from '../supabase-client.js';
import { dsPageHeader, dsScreenStack } from './shared/layout.js';


function iconSvg(name) {
  const common = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
  const icons = {
    israa: `<svg ${common}><circle cx="12" cy="8" r="3"/><path d="M5.5 19c.7-3.5 3-5.5 6.5-5.5s5.8 2 6.5 5.5"/><path d="M18 4v4M16 6h4"/></svg>`,
    workshops: `<svg ${common}><path d="M12 3l9 5-9 5-9-5zM3 8v8l9 5 9-5V8M12 13v8"/></svg>`,
    presentation: `<svg ${common}><rect x="3" y="3" width="18" height="13" rx="2"/><path d="m10 7 5 3-5 3zM12 16v5M8 21h8"/></svg>`,
    posters: `<svg ${common}><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 17h8M8 10h8v4H8z"/></svg>`,
    back: `<svg ${common}><path d="M4 12h15m-6-6 6 6-6 6"/></svg>`,
    reports: `<svg ${common}><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v5h5"/><path d="M10 12h5M10 16h5"/></svg>`,
    finance: `<svg ${common}><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M16 15h2"/><path d="M7 6V4h10v2"/></svg>`,
    pricing: `<svg ${common}><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h2M12 11h2M16 11h0M8 15h2M12 15h2M16 15h0M8 18h8"/></svg>`,
    summer: `<svg ${common}><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>`,
    permissions: `<svg ${common}><path d="M12 3l7 3v5c0 4.4-2.8 8.4-7 10-4.2-1.6-7-5.6-7-10V6z"/><path d="M9.5 12l1.8 1.8 3.5-4"/></svg>`,
    attendance: `<svg ${common}><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 9h16"/><path d="M9 14l2 2 4-4"/></svg>`,
    team: `<svg ${common}><circle cx="9" cy="8" r="3"/><circle cx="17" cy="10" r="2.5"/><path d="M3.5 19c.6-3.5 2.6-5.5 5.5-5.5s4.9 2 5.5 5.5"/><path d="M14.5 15c2.8-.7 5.1.8 6 3.5"/></svg>`,
    control: `<svg ${common}><path d="M9 4h6l1 2h3v15H5V6h3z"/><path d="M9 4v3h6V4"/><path d="M9 13l2 2 4-4"/></svg>`,
    dates: `<svg ${common}><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 9h18"/><path d="M8 13h3M13 13h3M8 17h3M13 17h3"/></svg>`,
    keyboard: `<svg ${common}><rect x="2.5" y="5.5" width="19" height="13" rx="2.5"/><path d="M6 9h.01M9 9h.01M12 9h.01M15 9h.01M18 9h.01M6 12h.01M9 12h.01M12 12h.01M15 12h.01M18 12h.01M7 15h10"/></svg>`
  };
  return icons[name] || icons.reports;
}

function effectiveRoutes() {
  const routes = Array.isArray(state?.effectiveRoutes) && state.effectiveRoutes.length
    ? state.effectiveRoutes
    : state?.routes;
  return new Set(Array.isArray(routes) ? routes : []);
}

function premiumEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function premiumDate(value) {
  return value ? new Date(value).toLocaleString('he-IL') : '—';
}
const PREMIUM_ROLE_NAMES = Object.freeze({
  S: 'מוביל/ת תהליך',
  R: 'חוקר/ת ובודק/ת',
  P: 'מפתח/ת מוצר',
  C: 'מציג/ה ומתקשר/ת'
});
function premiumProfile(scores, version) {
  const values = Object.entries(scores || {})
    .filter(([key, value]) => Object.hasOwn(PREMIUM_ROLE_NAMES, key) && Number.isFinite(Number(value)))
    .sort((a,b) => Number(b[1]) - Number(a[1]));
  if (!values.length) return '<span>אין תוצאות</span>';
  return '<div class="premium-role-list">' + values.map(([key,value],i) =>
    '<div class="premium-role-item">' +
    (i === 0 ? '<strong>התפקיד המתאים ביותר: ' : '<span>') +
    premiumEscape(PREMIUM_ROLE_NAMES[key]) +
    (i === 0 ? '</strong>' : '</span>') +
    '<span class="premium-role-value">' + premiumEscape(Number(value).toLocaleString('he-IL',{maximumFractionDigits:1})) + (Number(version) >= 3 ? '%': ' נקודות') + '</span></div>'
  ).join('') + '</div>';
}
function renderPremiumResults(container, classes) {
  const items = Array.isArray(classes) ? classes : [];
  const count = items.reduce((total, item) => total + (item.responses || []).length, 0);
  const teams = items.reduce((total, item) => total + (item.latestTeamRun?.teams?.length || 0), 0);
  container.innerHTML = `
    <div class="admin-course-results-summary"><span>כיתות: <strong>${items.length}</strong></span><span>תשובות: <strong>${count}</strong></span><span>צוותים: <strong>${teams}</strong></span></div>
    <label>סינון כיתה או תלמיד <input type="search" data-premium-filter placeholder="חיפוש בתוצאות פרימיום"></label>
    <div data-premium-class-list></div>`;
  const list = container.querySelector('[data-premium-class-list]');
  function draw(filter = '') {
    const query = filter.trim().toLocaleLowerCase('he');
    const filtered = items.filter(item => [item.name, item.code, ...(item.responses || []).map(r => r.name)]
      .join(' ').toLocaleLowerCase('he').includes(query));
    list.innerHTML = filtered.map(item => {
      const responses = item.responses || [];
      const rows = responses.map(r => `<tr><td>${premiumEscape(r.name)}</td><td>${premiumEscape(premiumDate(r.completedAt))}</td><td>${premiumProfile(r.scores, r.questionnaireVersion)}</td></tr>`).join('');
      const run = item.latestTeamRun;
      const teamRows = run?.teams?.map((team, index) => `<tr><td>${premiumEscape(team.team ?? index + 1)}</td><td>${premiumEscape((team.members || []).map(m => typeof m === 'string' ? m : (m.name || m.studentName || '')).join(', '))}</td></tr>`).join('') || '';
      return `<details class="admin-course-results-class">
        <summary>${premiumEscape(item.name || 'כיתה ללא שם')} — ${responses.length} תשובות</summary>
        <p>קוד כיתה: ${premiumEscape(item.code)} | סטטוס: ${premiumEscape(item.status)} | נפתחה: ${premiumEscape(premiumDate(item.createdAt))}</p>
        <div class="admin-course-results-table"><table><thead><tr><th>תלמיד/ה</th><th>מועד מילוי</th><th>תוצאות הפרופיל</th></tr></thead><tbody>${rows || '<tr><td colspan="3">אין עדיין תשובות</td></tr>'}</tbody></table></div>
        <h3>חלוקת צוותים</h3>${teamRows ? `<div class="admin-course-results-table"><table><thead><tr><th>צוות</th><th>חברים</th></tr></thead><tbody>${teamRows}</tbody></table></div>` : '<p>לא נוצרו צוותים.</p>'}
      </details>`;
    }).join('') || '<p>לא נמצאו כיתות.</p>';
  }
  draw();
  container.querySelector('[data-premium-filter]').addEventListener('input', event => draw(event.target.value));
}
function canViewAdminOnlyTools() {
  return String(state?.user?.role || state?.user?.display_role || '').trim() === 'admin';
}

function canViewCourseResults() {
  return canViewAdminOnlyTools() && String(state?.user?.user_id ?? state?.user?.id ?? '') === '8000';
}

function tileButton({ title, description, icon, route = '', url = '', managerTab = '', capabilityId = '', dateSimulator = false, pricingSimulator = false, keyboardConverter = false, courseResults = false, budget = false }) {
  const attrs = [];
  if (budget) attrs.push('data-budget-open="true"');
  if (courseResults) attrs.push('data-course-results-open="true"');
  if (capabilityId) attrs.push(`data-capability-id="${capabilityId}"`);
  if (route) attrs.push(`data-route="${route}"`);
  if (url) attrs.push(`data-admin-hub-url="${url}"`);
  if (dateSimulator) attrs.push('data-admin-date-simulator="true"');
  if (pricingSimulator) attrs.push('data-admin-pricing-simulator="true"');
  if (keyboardConverter) attrs.push('data-admin-keyboard-converter="true"');
  if (managerTab) {
    attrs.push('data-manager-board-open="true"');
    attrs.push(`data-admin-hub-manager-tab="${managerTab}"`);
  } else if (icon === 'team') {
    attrs.push('data-manager-board-open="true"');
  }

  return `
    <button type="button" class="admin-management-tile" ${attrs.join(' ')}>
      <span class="admin-management-tile__icon" data-management-icon="${icon}">${iconSvg(icon)}</span>
      <span class="admin-management-tile__content">
        <strong>${title}</strong>
        <small>${description}</small>
      </span>
      <span class="admin-management-tile__arrow" aria-hidden="true">‹</span>
    </button>`;
}

function managementTilesHtml() {
  const routes = effectiveRoutes();
  const isAdmin = canViewAdminOnlyTools();
  const tiles = [
    isAdmin && tileButton({
      title: 'מכרז גפן 2027',
      description: 'הגשה למכרז',
      icon: 'control'
    }).replace('class="admin-management-tile"', 'class="admin-management-tile" data-gefen-tender-open="true"'),
    isAdmin && tileButton({title: 'ניהול קורסים', description: 'קבוצות, שאלות חקר, פוסטרים, פרומפט ופיץ׳', icon: 'posters'}).replace('class="admin-management-tile"', 'class="admin-management-tile" data-course-management-open="true"'),
    '<div data-budget-entry hidden></div>',
    isAdmin && routes.has('impact-feedback') && tileButton({title: 'משובים', description: 'ניהול ובקרת משובים', icon: 'reports', route: 'impact-feedback'}),
    isAdmin && hasActivityIdeasAccess(state.user) && tileButton({title: 'אישור רעיונות', description: 'בדיקה ואישור רעיונות הקבוצות', icon: 'control', route: ACTIVITY_IDEAS_ROUTE}),
    isAdmin && posterNavigationPlacement(state.user) === 'admin-management' && tileButton({title: 'פוסטרים', description: 'ניהול ובקרת פוסטרים', icon: 'posters'}).replace('class="admin-management-tile"', 'class="admin-management-tile" data-poster-manager-nav="true"'),
    isAdmin && tileButton({title: 'קטלוג סדנאות MAKERS LAB', description: 'בחירת סדנאות והדפסה', icon: 'workshops', capabilityId: 'admin.makers_lab_catalog'}).replace('class="admin-management-tile"', 'class="admin-management-tile" data-makers-lab-open="true"'),
    isAdmin && tileButton({title: 'מחולל מצגות', description: 'המרת PowerPoint למצגות HTML', icon: 'presentation'}).replace('class="admin-management-tile"', 'class="admin-management-tile" data-presentation-converter-open="true"'),
    routes.has('israa-management') && tileButton({
      title: 'איסראא',
      description: 'מעקב וניהול פעילות איסראא',
      icon: 'israa',
      capabilityId: 'israa',
      route: 'israa-management'
    }),
    routes.has('personal-reports') && tileButton({
      title: 'דוחות אישיים',
      description: 'צפייה וניהול דוחות אישיים',
      icon: 'reports',
      capabilityId: 'reports',
      route: 'personal-reports'
    }),
    routes.has('finance') && tileButton({
      title: 'כספים',
      description: 'נתונים וכלים פיננסיים',
      icon: 'finance',
      capabilityId: 'finance',
      route: 'finance'
    }),
    isAdmin && tileButton({
      title: 'סימולטור סיורים',
      description: 'בדיקת רווחיות לקבוצה ולעסקה בית־ספרית',
      icon: 'pricing',
      capabilityId: 'admin.pricing_simulator',
      pricingSimulator: true
    }),
    isAdmin && tileButton({
      title: 'משוב קיץ',
      description: 'משובי הקיץ של הצוות החינוכי',
      icon: 'summer',
      capabilityId: 'admin.summer_feedback',
      url: 'https://taasiyeda2026.github.io/dev/summer/admin.html'
    }),
    routes.has('permissions') && tileButton({
      title: 'הרשאות',
      description: 'ניהול משתמשים והרשאות במערכת',
      icon: 'permissions',
      capabilityId: 'admin.permissions',
      route: 'permissions'
    }),
    !isAdmin && tileButton({
      title: 'מערכת נוכחות',
      description: 'כניסה למערכת דיווח הנוכחות',
      icon: 'attendance',
      capabilityId: 'attendance_reporting',
      url: '/dashboard_system/attendance/'
    }),
    tileButton({
      title: 'לוח מנהל צוות',
      description: 'תמונת מצב וניהול צוות המדריכים',
      icon: 'team',
      capabilityId: 'admin.team_board'
    }),
    tileButton({
      title: 'בקרת נוכחות אדמין',
      description: 'בקרה ואישור דוחות נוכחות לכלל העובדים',
      icon: 'control',
      capabilityId: 'admin.attendance',
      managerTab: 'payroll-attendance'
    }),
    canViewCourseResults() && tileButton({
      title: 'תוצאות קורסים',
      description: 'תוצאות פרימיום ופורצות דרך',
      icon: 'reports',
      courseResults: true
    }),
    isAdmin && tileButton({
      title: 'תאריכים',
      description: 'סימולציית רצף מפגשים לפי לוח הלימודים',
      icon: 'dates',
      dateSimulator: true
    }),
    isAdmin && tileButton({
      title: 'ניהול סדנאות',
      description: 'ניהול קטלוג STEM, תוצרים ופניות לקוחות',
      icon: 'workshops',
      url: 'https://taasiyeda.work/workshops/admin/?embed=dashboard'
    }),
    isAdmin && tileButton({
      title: 'ממיר מקלדת',
      description: 'תיקון טקסט שהוקלד בפריסת מקלדת שגויה',
      icon: 'keyboard',
      capabilityId: 'admin.keyboard_converter',
      keyboardConverter: true
    })
  ].filter(Boolean);

  return tiles.join('');
}

function stylesHtml() {
  return `
    <style>
      .admin-course-square-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:18px;max-width:720px;margin:16px auto;direction:rtl}
      .admin-course-square{position:relative;aspect-ratio:1;padding:0;overflow:hidden;border:1px solid #203b53;border-radius:15px;background:#e8f6ff;cursor:pointer;box-shadow:0 3px 10px #15274312}
      .admin-course-square img{display:block;width:100%;height:100%;object-fit:contain}
      .admin-course-square span{position:absolute;inset-inline:6%;top:8%;height:19%;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#102852;font-size:clamp(11px,1.4vw,15px);font-weight:800;line-height:1.15}
      .admin-course-square small{font-weight:400;font-size:.72em}
      .admin-course-square:focus-visible{outline:3px solid #007d87;outline-offset:3px}
      .admin-course-square:hover{box-shadow:0 5px 15px #15274330}
      [data-course-manage-title]{margin:0 0 6px;text-align:center}
      .admin-course-management-nav{display:flex;align-items:center;gap:8px;direction:rtl}
      .admin-course-management-nav .admin-course-results-back{display:inline-flex;align-items:center;gap:4px;box-sizing:border-box;width:auto;height:30px;margin:0;padding:0 8px;border-radius:8px;font-size:12px;line-height:1;white-space:nowrap}
      .admin-course-management-nav svg{width:13px;height:13px;flex:none}
      .admin-course-module-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;width:min(100%,720px);margin:8px auto 0;direction:rtl}
      [data-course-manage-modules] .admin-management-tile{min-height:72px;padding:10px 6px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center;font-weight:600;line-height:1.2}
      [data-course-manage-modules] svg{width:24px;height:24px;color:#168ba5;flex:none}
      [data-course-manage-modules] .admin-management-tile:disabled{opacity:.45;cursor:not-allowed}
      @media(max-width:700px){.admin-course-module-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
      @media(max-width:420px){.admin-course-module-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
      [data-course-manage-content]{max-width:720px;margin:18px auto;padding:16px;border:1px solid #dbe3ec;border-radius:12px}
      @media(max-width:620px){.admin-course-square-grid{grid-template-columns:repeat(2,minmax(0,1fr));max-width:360px}}
      .premium-role-list { display:grid; gap:5px; min-width:230px; }
      .premium-role-item { display:flex; justify-content:space-between; gap:18px; align-items:baseline; }
      .premium-role-value { white-space:nowrap; font-variant-numeric:tabular-nums; }
      /* The dashboard's explicit display rules must never override hidden views. */
      .admin-management-home [hidden] { display: none !important; }
      .admin-course-results-summary { display:flex; gap:18px; flex-wrap:wrap; margin:12px 0 20px; }
      .admin-course-results-data input { width:min(100%,360px); padding:10px; margin:8px 0 16px; border:1px solid var(--color-border,#dbe3ec); border-radius:9px; background:var(--color-surface,#fff); color:inherit; }
      .admin-course-results-class { border:1px solid var(--color-border,#dbe3ec); border-radius:12px; padding:14px; margin-bottom:12px; background:var(--color-surface,#fff); }
      .admin-course-results-class summary { font-weight:700; cursor:pointer; }
      .admin-course-results-class p { color:var(--color-text-secondary,#64748b); }
      .admin-course-results-table { overflow-x:auto; }
      .admin-course-results-table table { width:100%; border-collapse:collapse; }
      .admin-course-results-table th,.admin-course-results-table td { padding:10px; border-bottom:1px solid var(--color-border,#dbe3ec); text-align:right; }
      .admin-course-results-back { margin-bottom: 16px; border: 1px solid var(--color-border, #dbe3ec); background: var(--color-surface, #fff); color: var(--color-text, #172033); border-radius: 10px; padding: 10px 16px; cursor: pointer; }
      .admin-course-results-disabled { opacity: .65; cursor: default; }
      .admin-management-home {
        width: min(100%, 1120px);
        margin-inline: auto;
      }
      .admin-management-home:has([data-gefen-tender-section]:not([hidden])) {
        width: 100%;
        max-width: none;
        margin-inline: 0;
      }
      .admin-management-home:has([data-gefen-tender-section]:not([hidden])) > .ds-page-header {
        display: none;
      }
      .admin-management-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 10px;
        margin-top: 4px;
      }
      .admin-management-tile {
        appearance: none;
        min-width: 0;
        min-height: 96px;
        display: grid;
        grid-template-columns: 36px minmax(0, 1fr) 16px;
        align-items: center;
        gap: 10px;
        padding: 12px 14px;
        border: 1px solid var(--color-border, #dbe3ec);
        border-radius: 16px;
        background: var(--color-surface, #fff);
        color: var(--color-text, #172033);
        text-align: right;
        cursor: pointer;
        box-shadow: 0 1px 2px rgba(15, 23, 42, .04);
        transition: transform .16s ease, box-shadow .16s ease, border-color .16s ease;
      }
      .admin-management-tile:hover {
        transform: translateY(-2px);
        border-color: var(--color-primary, #64748b);
        box-shadow: 0 8px 22px rgba(15, 23, 42, .08);
      }
      .admin-management-tile:focus-visible {
        outline: 3px solid color-mix(in srgb, var(--color-primary, #2563eb) 28%, transparent);
        outline-offset: 2px;
      }
      .admin-management-tile__icon {
        width: 36px;
        height: 36px;
        display: grid;
        place-items: center;
        border: 1px solid var(--color-border, #dbe3ec);
        border-radius: 12px;
        background: var(--color-surface-muted, #f8fafc);
        color: var(--color-primary, #334155);
      }
      .admin-management-tile__icon svg {
        width: 21px;
        height: 21px;
      }
      .admin-management-tile__content {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .admin-management-tile__content strong {
        font-size: 16px;
        line-height: 1.25;
        font-weight: 800;
      }
      .admin-management-tile__content small {
        color: var(--color-text-secondary, #64748b);
        font-size: 12.5px;
        line-height: 1.35;
      }
      .admin-management-tile__arrow {
        color: var(--color-text-secondary, #94a3b8);
        font-size: 24px;
        line-height: 1;
      }
      @media (min-width: 1051px) and (max-height: 720px) {
        .admin-management-tile { min-height: 84px; padding-block: 10px; }
      }
      @media (max-width: 1050px) {
        .admin-management-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
      @media (max-width: 620px) {
        .admin-management-grid { grid-template-columns: 1fr; gap: 10px; }
        .admin-management-tile { min-height: 88px; padding: 12px; }
      }

      /* Only the administrator's top-level management grid; not its subviews. */
      .admin-management-grid--admin-compact {
        gap: 9px;
        padding-bottom: 14px;
      }
      .admin-management-grid--admin-compact > .admin-management-tile {
        min-height: 72px;
        padding: 8px 12px;
        grid-template-columns: 32px minmax(0, 1fr) 12px;
        gap: 8px;
        border-radius: 13px;
      }
      .admin-management-grid--admin-compact .admin-management-tile__icon {
        width: 32px;
        height: 32px;
        border-radius: 10px;
      }
      .admin-management-grid--admin-compact .admin-management-tile__icon svg {
        width: 21px;
        height: 21px;
        color: #137b8e;
        fill: none;
        stroke: currentColor;
      }
      .admin-management-grid--admin-compact .admin-management-tile__content { gap: 2px; }
      .admin-management-grid--admin-compact .admin-management-tile__content strong { font-size: 15px; line-height: 1.2; }
      .admin-management-grid--admin-compact .admin-management-tile__content small { font-size: 12px; line-height: 1.25; }
      .admin-management-grid--admin-compact .admin-management-tile__arrow { font-size: 21px; }
      .admin-management-grid--admin-compact [data-management-icon="finance"] svg,
      .admin-management-grid--admin-compact [data-management-icon="pricing"] svg { color: #168052; }
      .admin-management-grid--admin-compact [data-management-icon="posters"] svg,
      .admin-management-grid--admin-compact [data-management-icon="presentation"] svg { color: #7652bc; }
      .admin-management-grid--admin-compact [data-management-icon="control"] svg,
      .admin-management-grid--admin-compact [data-management-icon="attendance"] svg { color: #176caa; }
      .admin-management-grid--admin-compact [data-management-icon="reports"] svg,
      .admin-management-grid--admin-compact [data-capability-id="admin.data"] .admin-management-tile__icon svg { color: #007f92; }
      .admin-management-grid--admin-compact [data-management-icon="israa"] svg,
      .admin-management-grid--admin-compact [data-management-icon="team"] svg { color: #a63e78; }
      .admin-management-grid--admin-compact [data-management-icon="summer"] svg { color: #ac6a0c; }
      .admin-management-grid--admin-compact [data-management-icon="permissions"] svg { color: #247a58; }
      .admin-management-grid--admin-compact [data-management-icon="dates"] svg,
      .admin-management-grid--admin-compact [data-management-icon="workshops"] svg { color: #b65b23; }
      .admin-management-grid--admin-compact [data-management-icon="keyboard"] svg,
      .admin-management-grid--admin-compact [data-capability-id="admin.messages"] .admin-management-tile__icon svg { color: #4e63bd; }
      @media (min-width: 1051px) and (max-height: 740px) {
        .admin-management-grid--admin-compact { gap: 7px; }
        .admin-management-grid--admin-compact > .admin-management-tile { min-height: 64px; padding-block: 6px; }
      }
    </style>`;
}

export const adminHomeScreen = {
  load: () => Promise.resolve({}),
  render() {
    return dsScreenStack(`
      ${stylesHtml()}
      <section class="admin-management-home" dir="rtl">
        ${dsPageHeader('ניהול')}
        <div data-course-results-main>
          <div class="admin-management-grid${canViewAdminOnlyTools() ? ' admin-management-grid--admin-compact' : ''}" aria-label="כלי ניהול">
            ${managementTilesHtml()}
          </div>
        </div>
        ${canViewAdminOnlyTools() ? `
          <section data-course-management-section hidden aria-label="ניהול קורסים">
            <h2 data-course-manage-title hidden></h2>
            <nav class="admin-course-management-nav" aria-label="ניווט בניהול קורסים">
              <button type="button" class="admin-course-results-back" data-course-management-back>${iconSvg('back')}חזרה לניהול</button>
              <button type="button" class="admin-course-results-back" data-course-management-catalog-back hidden>${iconSvg('back')}חזרה לקורסים</button>
            </nav>
            <div data-course-management-catalog><div class="admin-course-square-grid"><button type="button" class="admin-course-square" data-course-manage="spacetech"><img src="https://taasiyeda.work/pictures/courses/space.webp" alt=""><span>טכנולוגיות החלל</span></button><button type="button" class="admin-course-square" data-course-manage="portzot-derech"><img src="https://taasiyeda.work/pictures/courses/portzot.webp" alt=""><span>פורצות דרך</span></button><button type="button" class="admin-course-square" data-course-manage="premium"><img src="https://taasiyeda.work/pictures/courses/premium.webp" alt=""><span>יזמות פרימיום</span></button><button type="button" class="admin-course-square" data-course-manage="rokhim-olam"><img src="https://taasiyeda.work/pictures/courses/pharma.webp" alt=""><span>רוקחים עולם</span></button><button type="button" class="admin-course-square" data-course-manage="artificial-intelligence"><img src="https://taasiyeda.work/pictures/courses/bina.webp" alt=""><span>בינה מלאכותית</span></button><button type="button" class="admin-course-square" data-course-manage="applied-ai"><img src="https://taasiyeda.work/pictures/courses/ai.webp" alt=""><span>יישומי AI</span></button><button type="button" class="admin-course-square" data-course-manage="biomimicry-elementary"><img src="https://taasiyeda.work/pictures/courses/biomimicri6089.webp" alt=""><span>ביומימיקרי<small>(יסודי)</small></span></button><button type="button" class="admin-course-square" data-course-manage="biomimicry-middle"><img src="https://taasiyeda.work/pictures/courses/biomimicri53828.webp" alt=""><span>ביומימיקרי<small>(חט״ב)</small></span></button></div></div>
            <div data-course-management-detail hidden>
              <div class="admin-course-module-grid" data-course-manage-modules>
                <button type="button" class="admin-management-tile" data-course-module="groups">${iconSvg('team')}<span>קבוצות</span></button>
                <button type="button" class="admin-management-tile" data-course-module="research">${iconSvg('control')}<span>שאלות חקר</span></button>
                <button type="button" class="admin-management-tile" data-course-module="poster">${iconSvg('posters')}<span>פוסטרים</span></button>
                <button type="button" class="admin-management-tile" data-course-module="prompt">${iconSvg('keyboard')}<span>פרומפט</span></button>
                <button type="button" class="admin-management-tile" data-course-module="pitch">${iconSvg('reports')}<span>פיץ׳</span></button>
              </div>
              <div data-course-manage-content hidden aria-live="polite"></div>
            </div>
          </section>
          <section data-gefen-tender-section hidden aria-label="מכרז גפן 2027">
            <button type="button" class="admin-course-results-back" data-gefen-tender-back>חזרה לניהול</button>
            <h2>מכרז גפן 2027</h2>
            <div data-gefen-tender-workspace></div>
          </section>
        ` : ''}
        ${canViewCourseResults() ? `
          <section data-course-results-section hidden aria-label="תוצאות קורסים">
            <div data-course-results-catalog>
              <button type="button" class="admin-course-results-back" data-course-results-back>חזרה לניהול</button>
              <h2>תוצאות קורסים</h2>
              <div class="admin-management-grid">
              ${tileButton({title: 'פרימיום', description: 'תוצאות שאלון הצוות וחלוקת קבוצות', icon: 'reports', courseResults: false}) .replace('class="admin-management-tile"', 'class="admin-management-tile" data-premium-course-results="true"')}
              ${tileButton({title:'פורצות דרך',description:'תשובות מציאת שותפה, פעילויות וניהול קבוצות',icon:'team'}).replace('data-manager-board-open="true"','data-portzot-course-results="true"')}

              </div>
            </div>
            <div data-portzot-results-section hidden>
              <button type="button" class="admin-course-results-back" data-portzot-results-back>חזרה לקורסים</button>
              <h2>פורצות דרך – מציאת שותפה</h2>
              <iframe data-portzot-frame title="ניהול מציאת שותפה ותשובות המשתתפות" style="width:100%;height:78vh;min-height:540px;border:1px solid #dbe3ec;border-radius:12px" allow="fullscreen; clipboard-write" referrerpolicy="no-referrer"></iframe>
            </div>
            <div data-premium-results-section hidden>
              <button type="button" class="admin-course-results-back" data-premium-results-back>חזרה לקורסים</button>
              <h2>פרימיום – תוצאות שאלון הצוות</h2>
              <p data-premium-load-status role="status"></p>
              <div class="admin-course-results-data" data-premium-results-data></div>
            </div>
          </section>
        ` : ''}

      </section>
    `);
  },
  bind({ root }) {
    if (canViewAdminOnlyTools()) {
      const main = root?.querySelector('[data-course-results-main]');
      const tender = root?.querySelector('[data-gefen-tender-section]');
      const courseSection = root?.querySelector('[data-course-management-section]');
      if (courseSection && main) {
        const catalog = courseSection.querySelector('[data-course-management-catalog]');
        const detail = courseSection.querySelector('[data-course-management-detail]');
        const content = courseSection.querySelector('[data-course-manage-content]');
        const title = courseSection.querySelector('[data-course-manage-title]');
        const catalogBack = courseSection.querySelector('[data-course-management-catalog-back]');
        let selected = null;
        const names = {"spacetech":"טכנולוגיות החלל","portzot-derech":"פורצות דרך","premium":"יזמות פרימיום","rokhim-olam":"רוקחים עולם","artificial-intelligence":"בינה מלאכותית","applied-ai":"יישומי AI","biomimicry-elementary":"ביומימיקרי (יסודי)","biomimicry-middle":"ביומימיקרי (חט״ב)"};
        const isAllowed = () => canViewAdminOnlyTools() && posterNavigationPlacement(state.user) === 'admin-management';
        function reset() { selected=null; title.hidden=true; catalogBack.hidden=true; detail.hidden=true; catalog.hidden=false; content.hidden=true; content.replaceChildren(); }
        root.querySelectorAll('[data-course-management-open]').forEach(button=>button.addEventListener('click',()=>{if(!isAllowed())return;reset();main.hidden=true;courseSection.hidden=false;}));
        courseSection.querySelector('[data-course-management-back]').addEventListener('click',()=>{reset();courseSection.hidden=true;main.hidden=false;});
        catalogBack.addEventListener('click',reset);
        courseSection.querySelectorAll('[data-course-manage]').forEach(button=>button.addEventListener('click',()=>{
          if(!isAllowed()||!Object.hasOwn(names,button.dataset.courseManage))return;
          selected=button.dataset.courseManage; title.textContent=names[selected];title.hidden=false;catalogBack.hidden=false;catalog.hidden=true;detail.hidden=false;content.hidden=true;content.replaceChildren();
           const isAiPoster = AI_POSTER_PROGRAMS.has(selected);
           courseSection.querySelectorAll('[data-course-module]').forEach(tile => {
             tile.disabled = isAiPoster ? tile.dataset.courseModule !== 'poster' : selected !== 'spacetech';
           });
           if(selected!=='spacetech' && !isAiPoster){content.hidden=false;content.textContent='טרם חובר למערכת הניהול המרכזית';}
        }));
        courseSection.querySelectorAll('[data-course-module]').forEach(button=>button.addEventListener('click',()=>{
          if(!isAllowed()||!selected)return;
          const module=button.dataset.courseModule;
           if (AI_POSTER_PROGRAMS.has(selected) && module === 'poster') {
             window.open(CENTRAL_POSTER_APP + selected + '/?mode=cloud&view=management', '_blank', 'noopener,noreferrer');
             return;
           }
           if(selected!=='spacetech'||!Object.hasOwn(SPACETECH_ADMIN_MODULES,module))return;
           window.open(SPACETECH_ADMIN_MODULES[module], '_blank', 'noopener,noreferrer');
         }));
      }
      const pageHeader = root?.querySelector('.admin-management-home > .ds-page-header');
      root?.querySelector('[data-gefen-tender-open]')?.addEventListener('click', () => {
        if (canViewAdminOnlyTools() && main && tender) { if (pageHeader) pageHeader.hidden = true; main.hidden = true; tender.hidden = false; const workspace=tender.querySelector('[data-gefen-tender-workspace]'); void import('./gefen-tender-2027.js').then(m=>m.mountGefenTender(workspace)).catch(()=>{workspace.textContent='טעינת הממשק נכשלה';}); }
      });
      root?.querySelector('[data-gefen-tender-back]')?.addEventListener('click', () => {
        if (main && tender) { tender.hidden = true; main.hidden = false; if (pageHeader) pageHeader.hidden = false; }
      });
    }
    const budgetEntry = root?.querySelector('[data-budget-entry]');
    if (budgetEntry) {
      void resolveBudgetUser(supabase).then(user => {
        if (!user || !budgetEntry.isConnected) return;
        const template = document.createElement('template');
        template.innerHTML = tileButton({
          title: 'בקרה תקציבית', description: 'תקציב, ביצוע ותחזית', icon: 'finance', budget: true
        });
        const button = template.content.firstElementChild;
        button.addEventListener('click', () => {
          void launchBudget({ user, getSession: () => supabase.auth.getSession() })
            .catch(error => window.alert(error.message));
        });
        budgetEntry.replaceWith(button);
      });
    }
    if (canViewCourseResults()) {
      const main = root?.querySelector('[data-course-results-main]');
      const section = root?.querySelector('[data-course-results-section]');
      root?.querySelector('[data-course-results-open]')?.addEventListener('click', () => {
        if (main && section) { main.hidden = true; section.hidden = false; }
      });
      root?.querySelector('[data-course-results-back]')?.addEventListener('click', () => {
        if (main && section) {
          section.hidden = true;
          main.hidden = false;
          const catalog = root?.querySelector('[data-course-results-catalog]');
          const premium = root?.querySelector('[data-premium-results-section]');
          if (catalog) catalog.hidden = false;
          if (premium) premium.hidden = true;
        }
      });
      const catalog = root?.querySelector('[data-course-results-catalog]');
      const premiumSection = root?.querySelector('[data-premium-results-section]');
      const portzotSection=root.querySelector('[data-portzot-results-section]');
      const frame=root.querySelector('[data-portzot-frame]');
      let unbindFrame;
      root.querySelector('[data-portzot-course-results]')?.addEventListener('click',()=>{
        if(!canViewCourseResults())return;
        catalog.hidden=true;premiumSection.hidden=true;portzotSection.hidden=false;
        unbindFrame?.();unbindFrame=bindPairingDashboardFrame(frame,canViewCourseResults);
        frame.src='https://portzot-derech.org/pairing/admin.html?view=groups&embed=dashboard&v=20261113-admin-2';
      });
      root.querySelector('[data-portzot-results-back]')?.addEventListener('click',()=>{
        unbindFrame?.();portzotSection.hidden=true;catalog.hidden=false;
      });
      const observer=new MutationObserver(()=>{if(!frame.isConnected){unbindFrame?.();observer.disconnect();}});
      observer.observe(root.ownerDocument.documentElement,{childList:true,subtree:true});

      const premiumStatus = root?.querySelector('[data-premium-load-status]');
      const premiumData = root?.querySelector('[data-premium-results-data]');
      root?.querySelector('[data-premium-results-back]')?.addEventListener('click', () => {
        if (catalog && premiumSection) { premiumSection.hidden = true; catalog.hidden = false; }
      });
      root?.querySelector('[data-premium-course-results]')?.addEventListener('click', async () => {
        if (!catalog || !premiumSection || !premiumStatus || !premiumData) return;
        catalog.hidden = true;
        premiumSection.hidden = false;
        premiumStatus.textContent = 'טוען תוצאות...';
        premiumData.replaceChildren();
        try {
          if (!canViewCourseResults() || !supabase) throw new Error('אין הרשאה לצפות בתוצאות.');
          const session = await waitForSupabaseAuthSession();
          if (!session?.access_token) throw new Error('נדרשת התחברות פעילה לדשבורד.');
          const { data, error } = await supabase.rpc('premium_questionnaire_owner_dashboard');
          if (error) throw error;
          if (!premiumSection.isConnected) return;
          renderPremiumResults(premiumData, data);
          premiumStatus.textContent = '';
        } catch (error) {
          console.error('[premium-course-results] unable to load:', error);
          premiumStatus.textContent = 'לא ניתן לטעון את התוצאות. ודא שהתחברת לדשבורד בחשבון המורשה.';
        }
      });
    }
    root?.querySelector?.('[data-presentation-converter-open]')?.addEventListener('click', () => {
      if (!canViewAdminOnlyTools()) return;
      const main = root.querySelector('[data-course-results-main]');
      if (!main) return;
      const section = document.createElement('section');
      const back = document.createElement('button');
      back.type = 'button'; back.className = 'admin-course-results-back'; back.textContent = 'חזרה לניהול';
      const frame = document.createElement('iframe');
      frame.title = 'מחולל מצגות'; frame.style.cssText = 'display:block;width:100%;height:82vh;min-height:480px;border:0';
      frame.allow = 'fullscreen';
      frame.src = new URL('presentation-converter/index.html', new URL(import.meta.env.BASE_URL, document.baseURI)).href;
      back.addEventListener('click', () => { section.remove(); main.hidden = false; });
      section.append(back, frame); main.after(section); main.hidden = true;
    });
    root?.querySelector?.('[data-makers-lab-open]')?.addEventListener('click', () => {
      if (!canViewAdminOnlyTools()) return;
      const main = root.querySelector('[data-course-results-main]');
      if (!main) return;
      const section = document.createElement('section');
      section.setAttribute('aria-label', 'קטלוג סדנאות MAKERS LAB');
      const back = document.createElement('button');
      back.type = 'button'; back.className = 'admin-course-results-back'; back.textContent = 'חזרה לניהול';
      const host = document.createElement('div');
      let dispose;
      let closed = false;
      back.addEventListener('click', () => { closed = true; dispose?.(); section.remove(); main.hidden = false; });
      section.append(back, host); main.after(section); main.hidden = true;
      void import('./makers-lab-catalog.js')
        .then(({ mountMakersLabCatalog }) => { if (!closed) dispose = mountMakersLabCatalog(host, { isAllowed: canViewAdminOnlyTools }); })
        .catch(() => { host.textContent = 'טעינת הממשק נכשלה'; });
    });
    let closeWorkshopFrame;
    root?.querySelectorAll?.('[data-admin-hub-url]').forEach((button) => {
      button.addEventListener('click', () => {
        const url = String(button.getAttribute('data-admin-hub-url') || '').trim();
        if (url === 'https://taasiyeda.work/workshops/admin/?embed=dashboard') {
          if (!canViewAdminOnlyTools()) return;
          closeWorkshopFrame?.();
          const section = document.createElement('section');
          const back = document.createElement('button');
          back.type='button'; back.className='admin-course-results-back'; back.textContent='חזרה לניהול';
          const frame = document.createElement('iframe');
          frame.title='ניהול קטלוג הסדנאות'; frame.style.cssText='display:block;width:100%;height:82vh;min-height:480px;border:0;border-radius:12px';
          frame.referrerPolicy='no-referrer'; frame.allow='clipboard-write; fullscreen';
          const main=root.querySelector('[data-course-results-main]');
          if (!main) return;
          let disposed=false, creatingAdoptDraft=false;
          async function receive(event) {
            if(event.data?.type==='workshops:adopt-class-draft-request'){
              if(disposed||!frame.isConnected||!canViewAdminOnlyTools()||event.origin!=='https://taasiyeda.work'||event.source!==frame.contentWindow||!/^[a-f0-9]{48}$/.test(event.data.nonce||'')||!['','yael','esraa'].includes(event.data.marketing))return;
              const nonce=event.data.nonce;
              const respond=(payload)=>{if(!disposed&&frame.isConnected)event.source.postMessage({type:'workshops:adopt-class-draft-result',nonce,...payload},'https://taasiyeda.work')};
              if(creatingAdoptDraft){respond({error:'כבר מתבצעת יצירת טיוטה.'});return}
              const user=state?.user;
              const owner=user?.auth_user_id;
              const stillAuthorized=()=>!disposed&&frame.isConnected&&canViewAdminOnlyTools()&&!!owner&&state?.user?.auth_user_id===owner;
              creatingAdoptDraft=true;
              try{
                const session=await supabase.auth.getUser();
                if(session.error||session.data?.user?.id!==owner||!stillAuthorized())throw Error('נדרשת התחברות מורשית לדשבורד.');
                const {createAdoptClassOutlookDraft}=await import('../microsoft/adopt-class-draft.js');
                const loginHint=[user.auth_email,user.email].find(e=>typeof e==='string'&&e.toLowerCase().endsWith('@think.org.il'))||'';
                const result=await createAdoptClassOutlookDraft({marketing:event.data.marketing,loginHint,stillAuthorized});
                respond({url:result.url});
              }catch(error){respond({error:String(error?.message||'לא ניתן ליצור טיוטה ב-Outlook.').slice(0,250)})}
              finally{creatingAdoptDraft=false}
              return;
            }
            if(disposed || !frame.isConnected || !canViewAdminOnlyTools() || event.origin!=='https://taasiyeda.work' || event.source!==frame.contentWindow || event.data?.type!=='workshops:dashboard-session-request' || !/^[a-f0-9]{48}$/.test(event.data?.nonce||''))return;
            const nonce=event.data.nonce;
            let token=null;
            try {
              const {data,error}=await supabase.auth.getSession();
              const session=data?.session;
              if(!error&&session?.access_token){
                const verified=await supabase.auth.getUser(session.access_token);
                if(!verified.error&&verified.data?.user?.id===session.user?.id)token=session.access_token;
              }
            } catch {}
            if(!disposed&&frame.isConnected&&canViewAdminOnlyTools())event.source.postMessage({type:'workshops:dashboard-session',nonce,access_token:token},'https://taasiyeda.work');
          }
          window.addEventListener('message',receive);
          const observer=new MutationObserver(()=>{if(!frame.isConnected)closeWorkshopFrame?.()});
          const {data:authListener}=supabase.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT')queueMicrotask(()=>closeWorkshopFrame?.())});
          closeWorkshopFrame=()=>{if(disposed)return;disposed=true;window.removeEventListener('message',receive);observer.disconnect();authListener?.subscription?.unsubscribe();section.remove();main.hidden=false;};
          back.addEventListener('click',closeWorkshopFrame);
          section.append(back,frame);main.after(section);main.hidden=true;
          observer.observe(document.documentElement,{childList:true,subtree:true});
          frame.src=url;
          return;
        }
        if (url) window.location.assign(url);
      });
    });

    root?.querySelector?.('[data-admin-pricing-simulator]')?.addEventListener('click', () => {
      void import('./admin-pricing-simulator.js')
        .then(({ openAdminPricingSimulator }) => openAdminPricingSimulator())
        .catch((error) => console.error('[admin-pricing-simulator] failed to open', error));
    });

    root?.querySelector?.('[data-admin-date-simulator]')?.addEventListener('click', () => {
      void import('./admin-date-simulator.js')
        .then(({ openAdminDateSimulator }) => openAdminDateSimulator())
        .catch((error) => console.error('[admin-date-simulator] failed to open', error));
    });

    root?.querySelector?.('[data-admin-keyboard-converter]')?.addEventListener('click', () => {
      void import('./admin-keyboard-converter.js')
        .then(({ openAdminKeyboardConverter }) => openAdminKeyboardConverter())
        .catch((error) => console.error('[admin-keyboard-converter] failed to open', error));
    });
  }
};
