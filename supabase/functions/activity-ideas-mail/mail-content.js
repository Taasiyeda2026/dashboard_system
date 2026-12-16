// Pure content builder shared by the edge function and the Node tests.
// Mails never contain student names: only counts, group numbers, decisions and
// the reasons the approver wrote. The link carries the activity row id only.
export const DASHBOARD_URL = 'https://taasiyeda2026.github.io/dashboard_system/';

const DECISION_LABELS = { approved: 'מאושר', needs_fix: 'נדרש תיקון', rejected: 'לא מאושר' };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

export function activityLink(rowId, baseUrl = DASHBOARD_URL) {
  const url = new URL(baseUrl);
  url.searchParams.set('route', 'activity-ideas');
  url.searchParams.set('activity', String(rowId || ''));
  return url.toString();
}

function detailsTable(activity) {
  const rows = [
    ['בית ספר', activity.school],
    ['קורס', activity.activity_name],
    ['כיתה', [activity.grade, activity.class_group].filter(Boolean).join(' ')],
    ['מדריך', [activity.instructor_name, activity.instructor_name_2].filter(Boolean).join(' · ')]
  ].filter(([, value]) => String(value || '').trim());
  return `<table style="border-collapse:collapse;margin:8px 0">${rows.map(([label, value]) =>
    `<tr><td style="padding:2px 0 2px 12px;color:#6b7280">${escapeHtml(label)}</td><td style="padding:2px 0"><strong>${escapeHtml(value)}</strong></td></tr>`).join('')}</table>`;
}

function groupsText(groups = []) {
  const list = (Array.isArray(groups) ? groups : []).map(Number).filter(Number.isFinite);
  return list.length ? `קבוצות: ${list.join(', ')}` : '';
}

export function buildMail({ kind, activity = {}, summary = {}, baseUrl = DASHBOARD_URL }) {
  const link = activityLink(activity.row_id, baseUrl);
  const course = [activity.school, activity.activity_name].filter(Boolean).join(' · ');
  const count = Number(summary.count) || 0;
  let subject;
  let intro;
  let extra = '';
  if (kind === 'decisions_sent') {
    subject = `אישור רעיונות: התקבלו החלטות${course ? ` – ${course}` : ''}`;
    intro = `הבדיקה הסתיימה. התקבלו החלטות עבור ${count} ${count === 1 ? 'רעיון' : 'רעיונות'}.`;
    const items = Array.isArray(summary.items) ? summary.items : [];
    extra = `<ul style="padding:0 18px;margin:8px 0">${items.map((item) =>
      `<li style="margin:6px 0"><strong>קבוצה ${escapeHtml(item.group_no)} – ${escapeHtml(DECISION_LABELS[item.decision] || item.decision)}</strong><br>${escapeHtml(item.reason)}</li>`).join('')}</ul>`;
  } else {
    const again = kind === 'resubmitted';
    subject = `אישור רעיונות: ${again ? 'הוגשו מחדש' : 'הוגשו'} ${count} ${count === 1 ? 'רעיון' : 'רעיונות'} לבדיקה${course ? ` – ${course}` : ''}`;
    intro = `${again ? 'הוגשו מחדש' : 'הוגשו'} ${count} ${count === 1 ? 'רעיון' : 'רעיונות'} לבדיקה.`;
    extra = `<p style="margin:4px 0">${escapeHtml(groupsText(summary.groups))}</p>`;
  }
  const html = `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1f2937">
<p>${escapeHtml(intro)}</p>${detailsTable(activity)}${extra}<p><a href="${escapeHtml(link)}">לפתיחה בדשבורד</a></p></div>`;
  return { subject, html, link };
}
