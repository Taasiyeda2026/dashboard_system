import { instructorReportedCancellationMinutes } from './cancellation-segments.js';
import { isCancellationRecord, reportedCancellationHours, instructorReportHours } from '../components/monthly-report-summary.js';
import { sumReportedDailyTravel } from '../components/reported-daily-travel.js';
import { formatReportMeetingNumbers } from '../components/report-summary-row.js';
import { isSameInstitutionLeg } from './daily-travel.js';

/**
 * excel.service.js
 * Export attendance records for a month to an xlsx file.
 * Uses SheetJS (window.XLSX) loaded from CDN in index.html.
 *
 * Two sheets:
 *   1. "רשומות" — all records with every field (matches old system Excel output)
 *   2. "סיכום"  — totals by activity_type + overall km + expenses
 */

/**
 * @param {object[]} records  From getMonthRecords()
 * @param {object}   instructor  { name, empId }
 * @param {number}   year
 * @param {number}   month  1-based
 */
/** Convert HH:MM[:SS] into Excel's numeric time value. */
const excelClock = (value) => {
  const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return '';
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return '';
  return (hours * 60 + minutes) / (24 * 60);
};

/** Convert decimal hours into an Excel duration value (fraction of a day). */
const excelDuration = (value) => Math.max(0, Number(value) || 0) / 24;

const excelMeetingNumbers = (record) => {
  const numbers = formatReportMeetingNumbers(record);
  if (numbers === '—') return '';
  return /^\d+$/.test(numbers) ? Number(numbers) : numbers;
};

/** One report linked to several course groups covers one meeting per group. */
const reportMeetingCount = (record) => Math.max(1, String(excelMeetingNumbers(record)).split(',').length);

function applyNumberFormat(XLSX, worksheet, columnIndex, startRow, endRow, format) {
  for (let row = startRow; row <= endRow; row += 1) {
    const ref = XLSX.utils.encode_cell({ c: columnIndex, r: row - 1 });
    if (worksheet[ref] && worksheet[ref].v !== '' && worksheet[ref].v != null) {
      worksheet[ref].z = format;
    }
  }
}

export function exportMonthToExcel(records, instructor, year, month, dailyTravelReports = null, expenseReports = []) {
  if (!window.XLSX) {
    alert('ספריית ה-Excel אינה זמינה. נסו לרענן את הדף.');
    return;
  }

  const XLSX = window.XLSX;
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  const modernTravel = monthKey >= '2026-11' && Array.isArray(dailyTravelReports);
  const travelTotals = modernTravel ? sumReportedDailyTravel(dailyTravelReports) : null;
  const monthLabel = new Date(year, month - 1, 1)
    .toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });

  // ── Sheet 1: Records ─────────────────────────────────────────────────────
  const DAY_NAMES = ['ראשון','שני','שלישי','רביעי','חמישי','שישי','שבת'];

  const recordRows = records.map((r) => {
    const d = new Date(r.report_date);
    const dayName = DAY_NAMES[d.getDay()];
    return {
      'תאריך':          r.report_date,
      'יום':            dayName,
      'התחלה':          excelClock(r.start_time),
      'סיום':           excelClock(r.end_time),
      'שעות':           excelDuration(instructorReportHours(r)),
      'ביטול זמן מדווח': instructorReportedCancellationMinutes(r) !== null
        ? excelDuration(instructorReportedCancellationMinutes(r) / 60)
        : '',
      'סוג פעילות':     r.activity_type || '',
      'שם פעילות':      r.activity_name_snapshot || '',
      'תוכנית':         r.program_name_snapshot || r.program_name || '',
      'מפגש מס\'':      excelMeetingNumbers(r),
      'רשות':           r.authority_name_snapshot || '',
      'בית ספר':        r.school_name_snapshot || '',
      'מס\' מוסד':      r.semel_mosad || '',
      'ק"מ':            (modernTravel || monthKey >= '2026-11') ? 0 : Number(r.roundtrip_km || 0),
      'הוצאות (₪)':    Number(r.expenses || 0),
      'פירוט הוצאות':   r.expense_details || '',
      'הערות':          r.notes || '',
      'מספר עובד':      r.emp_id,
      'שם מדריך':       instructor.name || '',
      'אופן מפגש צוות': r.operation_meeting_mode === 'online' ? 'זום'
        : r.operation_meeting_mode === 'physical' ? 'מפגש פיזי' : '',
      'מיקום מפגש צוות': r.operation_meeting_mode === 'physical' ? (r.destination_address_snapshot || '') : ''
    };
  });

  const ws1 = XLSX.utils.json_to_sheet(recordRows, { origin: 'A3' });
  const firstRecordRow = 4;
  const lastRecordRow = firstRecordRow + recordRows.length - 1;
  if (recordRows.length > 0) {
    applyNumberFormat(XLSX, ws1, 2, firstRecordRow, lastRecordRow, 'hh:mm');
    applyNumberFormat(XLSX, ws1, 3, firstRecordRow, lastRecordRow, 'hh:mm');
    applyNumberFormat(XLSX, ws1, 4, firstRecordRow, lastRecordRow, '[h]:mm');
    applyNumberFormat(XLSX, ws1, 5, firstRecordRow, lastRecordRow, '[h]:mm');
    applyNumberFormat(XLSX, ws1, 13, firstRecordRow, lastRecordRow, '0.0');
    applyNumberFormat(XLSX, ws1, 14, firstRecordRow, lastRecordRow, '#,##0.00');
  }

  // Title rows
  XLSX.utils.sheet_add_aoa(ws1, [
    [`דיווח נוכחות — ${monthLabel}`],
    [`מדריך: ${instructor.name}  |  מ.ע: ${instructor.empId}`]
  ], { origin: 'A1' });

  // Column widths (approximate)
  ws1['!cols'] = [
    { wch: 11 }, // תאריך
    { wch: 7 },  // יום
    { wch: 7 },  // התחלה
    { wch: 7 },  // סיום
    { wch: 6 },  // שעות
    { wch: 18 }, // ביטול זמן מדווח
    { wch: 14 }, // סוג פעילות
    { wch: 22 }, // שם פעילות
    { wch: 16 }, // תוכנית
    { wch: 8 },  // מפגש
    { wch: 18 }, // רשות
    { wch: 20 }, // בית ספר
    { wch: 10 }, // מס' מוסד
    { wch: 7 },  // ק"מ
    { wch: 10 }, // הוצאות
    { wch: 20 }, // פירוט
    { wch: 20 }, // הערות
    { wch: 10 }, // מ.ע
    { wch: 16 }, // שם
    { wch: 16 }, // אופן מפגש צוות
    { wch: 38 }  // מיקום מפגש צוות
  ];

  // ── Sheet 2: Summary ──────────────────────────────────────────────────────
  const byType = {};
  let totalKm = 0, totalExpenses = 0;

  const reportedSourceIds = new Set(records
    .filter((r) => !r?.generation_kind && instructorReportedCancellationMinutes(r) !== null)
    .map((r) => String(r?.id ?? '')));
  for (const r of records) {
    const generatedLinked = r?.generation_kind === 'travel_time_cancellation'
      && reportedSourceIds.has(String(r?.source_attendance_record_id ?? ''));
    const t = r.activity_type || (r?.generation_kind === 'travel_time_cancellation' ? 'ביטול זמן' : 'לא ידוע');
    if (!byType[t]) byType[t] = { hours: 0, sessions: 0, km: 0, expenses: 0 };
    const hours = instructorReportHours(r);
    const km = modernTravel ? 0 : Number(r.roundtrip_km || 0);
    const expenses = Number(r.expenses || 0);
    if (!generatedLinked && !(modernTravel && isCancellationRecord(r))) {
      byType[t].hours += hours;
      byType[t].sessions += reportMeetingCount(r);
    }
    byType[t].km += km;
    byType[t].expenses += expenses;
    totalKm += km;
    totalExpenses += expenses;
  }
  totalExpenses+=(expenseReports||[]).filter(report=>report.review_status==='approved')
    .reduce((sum,report)=>sum+Number(report.approved_amount||0),0);
  // The attendance report shows instructor-reported cancellation, not payroll approval.
  // This export total follows the displayed subtotals; payroll data is unchanged.
  byType['ביטול זמן'] ||= { hours: 0, sessions: 0, km: 0, expenses: 0 };
  if (modernTravel) {
    totalKm = travelTotals.kilometers;
    byType['ביטול זמן'].hours = travelTotals.cancellationMinutes / 60;
  } else {
    byType['ביטול זמן'].hours = reportedCancellationHours(records);
  }
  if (!byType['ביטול זמן'].hours && !byType['ביטול זמן'].sessions) delete byType['ביטול זמן'];
  const totalHours = Object.values(byType).reduce((sum, agg) => sum + agg.hours, 0);

  const summaryRows = Object.entries(byType).map(([type, agg]) => ({
    'סוג פעילות': type,
    'מפגשים':    agg.sessions,
    'שעות':      excelDuration(agg.hours),
    'ק"מ':       agg.km,
    'הוצאות (₪)': agg.expenses
  }));
  summaryRows.push({});
  summaryRows.push({
    'סוג פעילות': 'סה"כ',
    'מפגשים': records.reduce((sum, r) => sum + reportMeetingCount(r), 0),
    'שעות': excelDuration(totalHours),
    'ק"מ': totalKm,
    'הוצאות (₪)': totalExpenses
  });

  const ws2 = XLSX.utils.json_to_sheet(summaryRows, {
    origin: 'A3',
    header: ['סוג פעילות', 'מפגשים', 'שעות', 'ק"מ', 'הוצאות (₪)']
  });
  const firstSummaryRow = 4;
  const lastSummaryRow = firstSummaryRow + summaryRows.length - 1;
  if (summaryRows.length > 0) {
    applyNumberFormat(XLSX, ws2, 2, firstSummaryRow, lastSummaryRow, '[h]:mm');
    applyNumberFormat(XLSX, ws2, 3, firstSummaryRow, lastSummaryRow, '0.0');
    applyNumberFormat(XLSX, ws2, 4, firstSummaryRow, lastSummaryRow, '#,##0.00');
  }

  XLSX.utils.sheet_add_aoa(ws2, [
    [`סיכום חודשי — ${monthLabel}`],
    [`מדריך: ${instructor.name}  |  מ.ע: ${instructor.empId}`]
  ], { origin: 'A1' });
  ws2['!cols'] = [{ wch: 20 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 14 }];

  // ── Build workbook & trigger download ────────────────────────────────────
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'רשומות');
  XLSX.utils.book_append_sheet(wb, ws2, 'סיכום');
  const travelRows = (dailyTravelReports || []).flatMap(report => {
    const legs = Array.isArray(report.legs) && report.legs.length ? report.legs : [null];
    return legs.map(leg => ({
      'תאריך': report.travel_date,
      'סוג נסיעה': isSameInstitutionLeg(leg) ? 'רצף באותו מוסד' :
        leg?.kind==='outbound' ? 'נסיעה ראשונה' :
          leg?.kind==='between' ? 'מעבר בין פעילויות' :
            leg?.kind==='return' ? 'נסיעה אחרונה' : 'ללא נסיעה',
      'מוצא': leg?.from || '',
      'יעד': leg?.to || '',
      'זמן נסיעה (דקות)': isSameInstitutionLeg(leg) ? (leg?.gapMinutes ?? leg?.minutes ?? 0) : (leg?.minutes ?? ''),
      'קילומטרים': isSameInstitutionLeg(leg) ? 0 : (leg?.kilometers ?? ''),
      'אמצעי נסיעה': isSameInstitutionLeg(leg) ? '—' : leg?.mode==='public_transport'?'תחבורה ציבורית':'רכב',
      'עלות תחבורה ציבורית (₪)': leg?.mode==='public_transport' && !isSameInstitutionLeg(leg)?(Number(leg.transportCost)||0):0,
      'ביטול זמן יומי (דקות)': report.cancellation_minutes ?? '',
      'תחבורה ציבורית מאושרת (₪)': report.approved_public_transport_cost ?? '',
      'סטטוס': report.review_status === 'approved' || report.review_status === 'corrected'
        ? 'אושר' : report.review_status === 'rejected' ? 'נדחה' : 'ממתין לאישור'
    }));
  });
  if(travelRows.length){
    const wsTravel=XLSX.utils.json_to_sheet(travelRows);
    wsTravel['!cols']=[{wch:14},{wch:19},{wch:24},{wch:24},{wch:18},{wch:13},{wch:20},{wch:22},{wch:24},{wch:25},{wch:18}];
    XLSX.utils.book_append_sheet(wb,wsTravel,'נסיעות וביטולים');
  }

  if((expenseReports||[]).length){
    const rows=expenseReports.map(expense=>({
      'תאריך':expense.expense_date,
      'סכום מדווח (₪)':Number(expense.amount)||0,
      'סכום מאושר (₪)':expense.review_status==='approved'?(Number(expense.approved_amount)||0):'',
      'פירוט':expense.details||'',
      'מסמכים':(expense.attachments||[]).map(att=>att.file_name||'').filter(Boolean).join(', '),
      'סטטוס':({pending_review:'ממתין לאישור',approved:'אושר',rejected:'נדחה'})[expense.review_status]||'ממתין לבדיקה'
    }));
    const expensesSheet=XLSX.utils.json_to_sheet(rows);
    expensesSheet['!cols']=[{wch:15},{wch:20},{wch:20},{wch:50},{wch:40},{wch:20}];
    XLSX.utils.book_append_sheet(wb,expensesSheet,'הוצאות');
  }

  const pad = (n) => String(n).padStart(2, '0');
  const fileName = `נוכחות_${instructor.empId}_${year}-${pad(month)}.xlsx`;

  XLSX.writeFile(wb, fileName);
}
