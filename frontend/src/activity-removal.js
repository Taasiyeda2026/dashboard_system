import { showToast } from './screens/shared/toast.js';

export function describeImpact(impact = {}) {
  const links = impact?.links || [];
  const categories = [
    [/finance_transaction/, 'חשבונות עסקה'],
    [/finance|billing|receipt/, 'כספים ותשלומים'],
    [/proposal/, 'הצעות והסכמים'],
    [/attendance|payroll|pairing/, 'נוכחות ודיווחי עבודה'],
    [/instructor|scheduling|meeting/, 'שיבוצים ומפגשים'],
    [/feedback/, 'משובים'],
    [/file|upload|dispatch|photo/, 'מסמכים ותיאומים'],
    [/journey|travel|diary/, 'יומן מסע'],
    [/school/, 'בתי ספר'],
    [/note/, 'הערות']
  ];
  const labels = categories.filter(([pattern]) => links.some(key => pattern.test(key))).map(([,label]) => label);
  if (links.some(key => !categories.some(([pattern]) => pattern.test(key)))) labels.push('שיוכים נוספים');
  return [impact.school, impact.activity_name, impact.row_id, impact.status,
    'מועדי מפגשים שחלפו ' + (impact.past_dates || 0),
    'מפגשים עם דיווח נוכחות ' + (impact.reported_meetings || 0),
    ...labels, 'גם אישורים, נוכחות ונתוני כספים קיימים יישמרו. מסמכי תיאום והיסטוריית השליחה יישמרו. ההסרה אינה מבטלת הודעה שכבר נשלחה לבית הספר.', 'העברה לארכיון תסיר את הפעילות מהרשימות הפעילות ותשמור על ההיסטוריה והשיוכים.']
    .filter(Boolean).join(' · ');
}

export async function removeActivity({ api, button, rowId, request }) {
  if (!rowId || button.disabled) return false;
  button.disabled = true;
  let pending = false;
  try {
    const impact = await api.activityRemovalImpact(rowId);
    const title = request ? 'בקשת מחיקת פעילות' : 'העברת פעילות לארכיון';
    const reason = window.prompt([title,describeImpact(impact),'סיבת המחיקה (חובה)'].join('\n'));
    if (reason === null) return false;
    if (!reason.trim()) {
      showToast('יש להזין סיבת מחיקה', 'error');
      return false;
    }
    if (request) {
      await api.submitDeleteActivityRequest(rowId,reason.trim());
      pending = true;
      button.textContent = 'בקשת מחיקה ממתינה';
      showToast('בקשת המחיקה נשלחה לאישור', 'success');
      return false;
    }
    if (!window.confirm('להעביר את הפעילות לארכיון? רק מנהל המערכת יוכל לשחזר אותה.')) return false;
    await api.deleteActivity(rowId,reason.trim());
    return true;
  } finally {
    button.disabled = pending;
  }
}
