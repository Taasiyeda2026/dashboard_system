import { api } from './api.js';
import { canCreateClientContacts, canUpdateClientContacts } from './client-contact-owner.js';
import { canEditDirect } from './permissions.js';
import { hasPermission } from './permission-policy.js';
import { contactKey } from './screens/shared/school-2027-contact.js';

// Deliberately separate central edits from assigning a new activity recipient.
// Opening or cancelling a dialog never mutates a link or a delivery record.
function contactForm(title, contact, save) {
  const dialog = document.createElement('dialog');
  dialog.dir = 'rtl';
  dialog.innerHTML = `<form class="ds-card" style="display:grid;gap:12px">
    <strong></strong>
    <label>שם מלא<input class="ds-input" name="contact_name" required></label>
    <label>תפקיד<input class="ds-input" name="contact_role"></label>
    <label>נייד<input class="ds-input" name="mobile" type="tel"></label>
    <label>טלפון<input class="ds-input" name="phone" type="tel"></label>
    <label>דוא״ל<input class="ds-input" name="email" type="email"></label>
    <div role="alert"></div>
    <div><button type="submit" class="ds-btn ds-btn--primary">שמירה</button>
    <button type="button" class="ds-btn">ביטול</button></div></form>`;
  dialog.querySelector('strong').textContent = title;
  const form = dialog.querySelector('form');
  const inputs = [...form.querySelectorAll('input')];
  for (const input of inputs) input.value = contact[input.name] || '';
  let busy = false;
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  form.querySelector('[type="button"]').onclick = () => { if (!busy) dialog.close(); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const values = Object.fromEntries(inputs.map(input => [input.name, input.value.trim()]));
    const message = form.querySelector('[role="alert"]');
    if (!values.contact_name || !(values.phone || values.mobile || values.email)) {
      message.textContent = 'יש להזין שם וטלפון או דוא״ל';
      return;
    }
    busy = true;
    try {
      await save(values);
      dialog.close();
    } catch (err) {
      message.textContent = err.message || 'שמירת איש הקשר נכשלה';
    } finally { busy = false; }
  };
  document.body.append(dialog);
  dialog.showModal();
}

export function editDirectoryContact(contact, refresh) {
  const ref = contact.ref || 'contacts_schools:' + contact.id;
  contactForm('עדכון במאגר הלקוח ובכל הפעילויות המקושרות', contact, async values => {
    const patch = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== (contact[key] || '')));
    if (!Object.keys(patch).length) return;
    const {error} = await api.manageClientContact({p_action:'edit', p_ref:ref, p_fields:patch});
    if (error) throw error;
    await refresh();
  });
}

export async function openStaffContact(rowId, user, refresh) {
  if (!hasPermission(user, 'view_activities')) throw new Error('אין הרשאה לצפות בפעילות');
  const {row} = await api.activityDetail(rowId, 'activities');
  if (row.activity_season !== 'school_2027') throw new Error('הפעילות אינה זמינה');
  const current = row.resolved_school_2027_contact;
  const canAdd = canCreateClientContacts({user}) && canEditDirect(user) && row.school_id;
  const contact = { id: row.school_contact_id, ref: row.client_contact_ref,
    contact_name: current?.name, contact_role: current?.role, email: current?.email,
    mobile: current?.mobile, phone: current?.landline };
  if (contactKey(row) && current?.name && canUpdateClientContacts({user})) {
    editDirectoryContact(contact, refresh);
  } else if (!contactKey(row) && canAdd) {
    let created;
    contactForm('הוספה למאגר ושיוך לפעילות • ' + row.school, {}, async fields => {
      const client = { school_id:row.school_id, authority_id:row.authority_id, school:row.school, authority:row.authority };
      created ||= await api.createSchoolContact({ ...client, ...fields });
      const latest = (await api.activityDetail(rowId, 'activities')).row;
      if (contactKey(latest) || latest.school_id !== row.school_id) {
        throw new Error('איש הקשר נשמר במאגר. השיוך בפעילות השתנה, יש לרענן.');
      }
      await api.saveActivity({source_sheet:'activities',source_row_id:rowId,
        changes:{school_contact_id:created.id, client_contact_ref:null}});
      await refresh();
    });
  } else {
    window.alert(contactKey(row) && current?.name
      ? [current.name,current.role,current.phone,current.email].filter(Boolean).join('\n')
      : 'אין איש קשר זמין. יש לבדוק את השיוך בכרטיס הפעילות.');
  }
}
