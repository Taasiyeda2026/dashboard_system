export function financeError(error) {
  const message=String(error?.message||'');
  if(error?.code==="42702" || message.includes('column reference "a.row_id" is ambiguous')) return "בדיקת החיוב נכשלה בשרת עקב הפניה לא חד־משמעית לעמודה (42702). יש לפנות לתמיכה.";
  if(error?.code==='23505'||/unique constraint|duplicate key|finance_billing_claims_settled_slot_unique/.test(message))
    return 'המפגש או הרשומה כבר חויבו. יש לרענן את הרשימה לפני ניסיון נוסף.';
  if(/^נתוני החיוב השתנו/.test(message)) return message;
  if(/התצוגה המקדימה השתנתה/.test(message))
    return 'נתוני החיוב השתנו (מחיר, מפגשים, מממן או סכום). יש לרענן את התצוגה המקדימה ולחשב מחדש לפני ההפקה.';
  const labels={payment_payer_or_activity_mismatch:'התקבול אינו תואם לגורם המשלם או לפעילות.',receipt_already_allocated:'התקבול כבר שויך.',payment_exceeds_account_balance:'הסכום חורג מיתרת החשבון.',receipt_already_voided:'התקבול כבר בוטל.',dispatch_in_progress:'הפקת החשבון כבר מתבצעת.',stale_billing_reservation:'נתוני החיוב השתנו (מחיר, מפגשים, מממן או סכום). יש לרענן את התצוגה המקדימה ולחשב מחדש לפני ההפקה.',stale_billing_preview:'נתוני החיוב השתנו (מחיר, מפגשים, מממן או סכום). יש לרענן את התצוגה ולחשב מחדש לפני ההפקה.',advance_payment_changed:'נתוני התקבולים השתנו. יש לעדכן את התצוגה המקדימה.',finance_collection_permission_denied:'אין הרשאה לביצוע הפעולה.',finance_transactions_permission_denied:'אין הרשאה לביצוע הפעולה.',cancellation_requires_admin_and_reason:'ביטול חשבון דורש הרשאת מנהל וסיבה.',payment_correction_permission_denied:'תיקון התקבול דורש את רושם התקבול או מנהל.'};
  Object.assign(labels, {
    course_installment_invalid:'חיוב חלקי דורש לפחות ארבעה מפגשים ומספר זוגי. בסיום ניתן לחייב את כל היתרה.',
    course_installment_hours:'שעות החיוב חורגות מהיקף המפגשים.',
    course_performance_mismatch:'הסכום חייב להתאים לשעות החיוב ולתעריף השעתי.',
    revision_billing_scope_review:'היקף המימון אינו חד־משמעי. נדרשת בדיקת המימון לפני התיקון.',
    revision_billing_not_eligible:'המפגשים המקוריים אינם זמינים לחיוב.',
    revision_payer_identity_changed:'פרטי המשלם או המממן השתנו. הרענון נעצר.',
    missing_gefen_program:"חסר מספר תוכנית גפ״ן באחת הפעילויות שנבחרו. יש להשלים אותו בכרטיס הפעילות.",
    mixed_gefen_programs:"נבחרו מספרי תוכנית גפ״ן שונים. יש להפיק חשבון נפרד לכל תוכנית.",
    mixed_payers:"נבחרו משלמים או סמלי מוסד שונים. יש להפריד את החשבונות לפי משלם ומוסד.",
    invalid_cutoff:"מועד החיתוך לחיוב השתנה. יש לרענן את רשימת החיובים.",
    invalid_gefen_billing_periods:"חודשי הביצוע אינם תקינים או שאין בהם מפגשים זמינים לחיוב.",
    invalid_gefen_billing_groups:"יש לבחור בין קבוצת חיוב אחת ל־100 קבוצות.",
    duplicate_billing_group:"אותה פעילות נבחרה פעמיים לאותו מממן.",
    activity_not_found:"הפעילות לא נמצאה בשנת הפעילות הנוכחית.",
    gefen_billing_meetings_read_only:'מספר המפגשים נקבע לפי מועדי הפעילות ואינו ניתן לעריכה. יש לרענן את תצוגת החשבון.',
    gefen_billing_periods_read_only:'תקופת הביצוע ומועדי הפעילות אינם ניתנים לעריכה בהפקה. יש לרענן את תצוגת החשבון.',
    invalid_gefen_billing_values:'יש להזין שעות ותעריף חיוביים, עם עד שש ספרות אחרי הנקודה.',
    billing_funding_cap_exceeded:'סכום החשבון חורג מיתרת המימון הזמינה לפעילות.',
    different_prices_for_same_activity:'נמצאו מחירים שונים לאותה פעילות אצל אותו מממן. יש להעביר לבירור כספים.',
    finance_pdf_upload_outcome_unknown:'שמירת המסמך טרם אומתה. יש לבדוק בהיסטוריה לפני ניסיון נוסף.',
    finance_pdf_deletion_failed:'מחיקת ה־PDF מ־SharePoint נכשלה. אפשר לנסות שוב מאותו חשבון.',
    finance_account_deletion_failed:'המחיקה לא הושלמה. אפשר לנסות שוב מאותו חשבון.',
    finance_account_deletion_in_progress:'החשבון נמצא בתהליך מחיקה.',
    stale_transaction_draft:'הטיוטה השתנתה. יש לפתוח את הגרסה העדכנית לפני שמירה.',
    invalid_transaction_draft:'יש לבחור בין פעילות אחת למאה פעילויות לשמירת טיוטה.',
    no_valid_payer_email:'חסרה כתובת דוא״ל של הגורם המשלם',
    document_corrected_requires_send_decision:'המסמך תוקן. ההודעה כבר נשלחה ונדרשת החלטה על שליחתו מחדש.',
    invoice_revision_draft_update_pending:'המסמך תוקן. טיוטת Outlook ממתינה לעדכון בחיבור המפיק המקורי.',
    invoice_replaced_by_corrected_account:'החשבון בוטל והוחלף בחשבון מתוקן מקושר.',
    finance_decision_required:'נדרשת החלטת כספים נפרדת לפני שינוי החשבון.',
    invoice_microsoft_connection_required:'הטיוטה תושלם אוטומטית לאחר חיבור Microsoft של המפיק המקורי.',
    invoice_original_issuer_required:'הטיוטה ממתינה לחיבור המשתמש שהפיק במקור את החשבון.',
    invoice_microsoft_account_mismatch:'חשבון Microsoft המחובר אינו תיבת המפיק המקורי. יש להתחבר לחשבון הארגוני הנכון.',
    finance_pdf_connection_failed:'החיבור לשירות הפקת החשבון נכשל. בדוק בהיסטוריה אם החשבון הופק לפני ניסיון נוסף.',
    finance_pdf_authorization_failed:'שירות הפקת החשבונות אינו מורשה להשלים את הפעולה. יש לפנות למנהל המערכת.',
    finance_pdf_dispatch_failed:'הפקת החשבון לא הושלמה. בדוק בהיסטוריה לפני ניסיון נוסף.',
    graph_not_configured:'חיבור SharePoint להפקת החשבונות אינו מוגדר.',
    graph_auth_failed:'החיבור ל־SharePoint נכשל. יש לבדוק את הרשאות השירות.',
    transaction_sharepoint_folder_invalid:'תיקיית שמירת חשבונות העסקה אינה זמינה.',
    account_not_dispatchable:'החשבון אינו זמין להפקה. יש לרענן את הרשימה.',
    invoice_mailbox_not_authorized:'לא זוהתה תיבת דואר ארגונית מאומתת למשתמש שהפיק את החשבון, או שהרשאתו הכספית אינה פעילה. הטיוטה לא נוצרה.',
    invoice_mailbox_identity_changed:'כתובת תיבת הדואר של המפיק המקורי השתנתה. נדרשת בדיקה לפני יצירת טיוטה; לא נעשה שימוש בתיבה אחרת.',
    invoice_mailbox_existing_draft_mismatch:'לחשבון משויכת טיוטה בתיבה שאינה תיבת המפיק המקורי. נדרשת בדיקה כדי למנוע טיוטה כפולה.',
    invoice_mailbox_access_denied:'החיבור ל־Microsoft פג או שאינו מאפשר גישה לתיבת המפיק המקורי. יש להתחבר לחשבון הארגוני הנכון; לא נעשה שימוש בתיבה חלופית.'
  });
  if(labels[message])return labels[message];
  if(/^sharepoint_upload_failed|^graph_request_failed|^issued_pdf_download_failed/.test(message)) return 'שמירת מסמך החשבון ב־SharePoint נכשלה. בדוק בהיסטוריה לפני ניסיון נוסף.';
  if(/[א-ת]/.test(message))return message.replace(/^billing_blocked:/,'');
  return 'לא ניתן להשלים את הפעולה. יש לבדוק את הנתונים ולנסות שוב.';
}
