const contactEditors = new Set([
  'admin', 'finance', 'operation_manager', 'business_development_manager', 'activities_manager'
]);

export function canUpdateClientContacts(state) {
  const user = state?.user;
  return user?.is_active !== false && contactEditors.has(user?.role);
}

const owners = new Map([
  ['8000','e9ca304a-4e66-4774-830e-14f1318c4908'],
  ['7000','aa746ea4-d93e-4df6-bee8-28a87241b68b']
]);

export function canManageClientContacts(state) {
  const user = state?.user;
  return !!user?.auth_user_id && owners.get(String(user.user_id)) === user.auth_user_id;
}

export function contactDirectory(rows) {
  const contacts = [], archive = [];
  for (const row of rows) {
    const [source_table,source_id] = row.ref.split(':');
    const item = { ...row, source_table, source_id,
      invoice_recipient: source_table === 'finance_school_invoice_recipients',
      invoice_recipient_virtual: source_table === 'finance_school_invoice_recipients' };
    (row.archived ? archive : contacts).push(item);
  }
  return {contacts, archive};
}

export const sourceLabels = {
  schools:'בית ספר', contacts_schools:'מאגר אנשי קשר',
  proposal_row:'הצעת מחיר', finance_school_invoice_recipients:'מקבל חשבון עסקה'
};
export const mergeFields = {contact_name:'שם',contact_role:'תפקיד',mobile:'נייד',phone:'טלפון',email:'דוא״ל'};
export function allChannels(contact) {
  return [...new Set([contact.mobile,contact.phone,contact.email,...(contact.channels || []),
    ...(contact.emails || []).map(e => e.email || e)].filter(Boolean))];
}

export function canCreateClientContacts(state) {
  const user = state?.user;
  return user?.is_active !== false && (canManageClientContacts(state) || (
    String(user?.user_id) === '6000' &&
    user.auth_user_id === '906c2fe3-be9e-4264-9ded-ab493482d2a8' &&
    user.role === 'operation_manager'
  ));
}
