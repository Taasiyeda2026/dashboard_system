/**
 * Map instructor attendance write failures to short Hebrew guidance.
 * Keep raw server codes out of the UI unless no known mapping exists.
 */

function rawMessage(error) {
  if (!error) return '';
  if (typeof error === 'string') return error;
  return String(error.message || error.code || error.details || error.hint || '');
}

export function instructorAttendanceError(error, fallback = 'הפעולה נכשלה. נסו שוב.') {
  const raw = rawMessage(error);
  const compact = raw.replace(/\s+/g, ' ').trim();
  const haystack = `${compact} ${String(error?.code || '')}`.toLowerCase();

  if (/attendance_month_locked|attendance_month_not_open_for_submission|av2_can_write_month|month_locked/.test(haystack)) {
    return 'החודש נעול לעריכה. פנו למנהל לפתיחה מחדש או עברו לחודש הפתוח.';
  }
  if (/row.level security|permission denied/.test(haystack)) {
    return 'השרת לא התיר את הפעולה. בדקו שהדיווח שייך לכם ושהחודש פתוח לעריכה.';
  }
  if (/pgrst116|attendance_record_changed/.test(haystack)) {
    return 'הרשומה אינה זמינה או השתנתה. רעננו את הדיווחים ובדקו לפני ניסיון חוזר.';
  }
  if (/attendance_month_submission_required|not_submitted/.test(haystack)) {
    return 'יש להגיש את החודש לפני המשך הבקרה.';
  }
  if (/attendance_existing_legacy_approved_travel_conflict/.test(haystack)) {
    return 'קיים אישור נסיעה קודם לחישוב זה. פנו למנהל.';
  }
  if (/attendance_between_activities_requires_report/.test(haystack)) {
    return 'יש להשלים נסיעה בין הפעילויות לפני שמירה.';
  }
  if (/attendance_travel_route_changed/.test(haystack)) {
    return 'הפעילויות השתנו. רעננו את היום לפני שמירה.';
  }
  if (/attendance_travel_leg_(?:incomplete|value_invalid|transport_invalid|location_required|sequence_invalid)/.test(haystack)) {
    return 'חסרים פרטים במקטע נסיעה. בדקו זמן, מרחק ואמצעי נסיעה.';
  }
  if (/attendance_daily_travel_reports_missing/.test(haystack)) {
    return 'יש להשלים נסיעות לפני הגשת החודש.';
  }
  if (/daily_travel|attendance_travel_report_required|travel_report/.test(haystack)) {
    return 'יש להשלים את דיווח הנסיעות ליום זה.';
  }
  if (/expense/.test(haystack) && /locked|denied|42501/.test(haystack)) {
    return 'לא ניתן לשמור הוצאה לחודש שנעול. פנו למנהל אם נדרשת פתיחה מחדש.';
  }
  if (/attendance_manual_cancellation_blocked_system_travel_path/.test(haystack)) {
    // Legacy server code only — current clients allow the save; manager review
    // handles eligibility. Prefer a retry/support message over a save gate.
    return 'שמירת ביטול הזמן נחסמה בגרסת שרת ישנה. רעננו את האפליקציה ונסו שוב.';
  }
  if (/attendance_cancellation_exceeds_unpaid_time/.test(haystack)) {
    return 'משך ביטול הזמן חורג מהזמן המזכה. בדקו את שעות העבודה ואת דיווחי הנסיעות.';
  }
  if (/attendance_cancellation_paid_windows_unverified/.test(haystack)) {
    return 'לא ניתן לאמת את חלונות השכר של היום. יש לבדוק את פרטי המפגשים.';
  }
  if (/attendance_double_cancellation_same_day|attendance_cancellation_payable_mismatch/.test(haystack)) {
    return 'נדרשת בדיקה של חפיפה בביטול זמן או של התאמת האישור לרשומת התשלום.';
  }
  if (/attendance_payroll_hold_active/.test(haystack)) {
    return 'העברה לשכר מושהית לחודש זה. הסירו את ההשהיה רק אחרי רענון הדוח.';
  }
  if (/duplicate|23505/.test(haystack)) {
    return 'כבר קיימת רשומה דומה. רעננו את הרשימה ובדקו לפני שמירה חוזרת.';
  }
  if (/network|failed to fetch|timeout|503|502/.test(haystack)) {
    return 'תקלת תקשורת זמנית. בדקו חיבור ונסו שוב.';
  }
  // Strip noisy Postgres/PostgREST prefixes when the remainder is already Hebrew.
  const cleaned = compact
    .replace(/^שגיאה ב[^:]+:\s*/u, '')
    .replace(/^error[:\s]*/i, '')
    .trim();
  if (/[\u0590-\u05FF]/.test(cleaned) && cleaned.length <= 180) return cleaned;
  return fallback;
}
