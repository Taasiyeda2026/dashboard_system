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
  return [impact.school, impact.activity_name, impact.status,
    'מועדי מפגשים שחלפו ' + (impact.past_dates || 0),
    'מפגשים עם דיווח נוכחות ' + (impact.reported_meetings || 0),
    ...labels, 'גם אישורים, נוכחות ונתוני כספים קיימים יישמרו. מסמכי תיאום והיסטוריית השליחה יישמרו. ההסרה אינה מבטלת הודעה שכבר נשלחה לבית הספר.', 'הפעילות תוסר לצמיתות מהדשבורד ומהארכיון.']
    .filter(Boolean).join(' · ');
}

async function confirmRemoval(impact, request) {
  const dialog = document.createElement('dialog');
  dialog.dir = 'rtl';
  const title = request ? 'בקשת מחיקה' : 'מחיקת פעילות';
  dialog.setAttribute('aria-label', title);
  dialog.style.cssText = 'width:min(92vw, 32rem);box-sizing:border-box;border:0;border-radius:16px;padding:22px;font:inherit;color:inherit;line-height:1.5';
  dialog.innerHTML = `<form method="dialog">
    <strong>${title}</strong>
    <p style="overflow-wrap:anywhere"></p>
    <label>סיבת המחיקה (חובה)
      <textarea autofocus required rows="3" style="display:block;width:100%;box-sizing:border-box;font:inherit;padding:8px;border-radius:8px"></textarea>
    </label>
    <div style="display:flex;gap:10px;margin-top:16px">
      <button type="submit" class="ds-btn ds-btn--danger" value="delete" disabled>${request ? 'שליחת בקשה לאדמין' : 'מחיקה לצמיתות'}</button>
      <button type="submit" class="ds-btn" value="cancel" formnovalidate>ביטול</button>
    </div>
  </form>`;
  dialog.querySelector('p').textContent = describeImpact(impact);
  const reason = dialog.querySelector('textarea');
  const submit = dialog.querySelector('[value="delete"]');
  reason.oninput = () => { submit.disabled = !reason.value.trim(); };
  document.body.append(dialog);
  try {
    const closed = new Promise(resolve => dialog.addEventListener('close', resolve, {once:true}));
    dialog.showModal();
    await closed;
    return dialog.returnValue === 'delete' ? reason.value.trim() : '';
  } finally {
    dialog.remove();
  }
}

export async function removeActivity({ api, button, rowId, request = false }) {
  if (!rowId || button.disabled) return false;
  button.disabled = true;
  try {
    const impact = await api.activityRemovalImpact(rowId);
    const reason = await confirmRemoval(impact, request);
    if (!reason) return false;
    if (request) await api.requestActivityRemoval(rowId, reason);
    else await api.deleteActivity(rowId, reason);
    return true;
  } finally {
    button.disabled = false;
  }
}
