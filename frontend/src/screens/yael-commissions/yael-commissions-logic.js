/**
 * Pure Yael commission helpers — no DOM / Supabase side effects.
 * Eligibility starts November 2026 (Asia/Jerusalem calendar months).
 */

export const YAEL_COMMISSION_ELIGIBILITY_START = '2026-11-01';
export const YAEL_COMMISSION_RATE = 0.06;
export const YAEL_BASE_SALARY = 14000;
export const YAEL_VAT_RATE = 0.18;
export const YAEL_ELIGIBLE_DOMAINS = Object.freeze(['Y', 'EY']);
export const YAEL_EXCLUDED_DOMAINS = Object.freeze(['E']);

export function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function parseMoney(value) {
  if (value === null || value === undefined || value === '') return 0;
  const cleaned = String(value).replace(/,/g, '').replace(/[^\d.\-]/g, '').trim();
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

export function formatMoney(value) {
  return `${roundMoney(value).toLocaleString('he-IL', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} ₪`;
}

export function formatMoneyInput(value) {
  return roundMoney(value).toLocaleString('he-IL', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

/** Calendar date parts in Asia/Jerusalem. */
export function israelDateParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const map = Object.fromEntries(parts.filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]));
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    ymd: `${map.year}-${map.month}-${map.day}`
  };
}

export function monthKeyFromParts(year, month) {
  return `${Number(year)}-${String(Number(month)).padStart(2, '0')}`;
}

export function parseMonthKey(monthKey) {
  const match = String(monthKey || '').trim().match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), key: `${match[1]}-${match[2]}` };
}

export function monthDateRange(monthKey) {
  const parsed = parseMonthKey(monthKey);
  if (!parsed) return null;
  const start = `${parsed.year}-${String(parsed.month).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(parsed.year, parsed.month, 0)).getUTCDate();
  const end = `${parsed.year}-${String(parsed.month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { start, end, ...parsed };
}

export function formatDisplayDate(ymd) {
  const match = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function defaultYaelMonthKey(now = new Date()) {
  const { year, month } = israelDateParts(now);
  const current = monthKeyFromParts(year, month);
  return current < YAEL_COMMISSION_ELIGIBILITY_START.slice(0, 7)
    ? YAEL_COMMISSION_ELIGIBILITY_START.slice(0, 7)
    : current;
}

export const HEBREW_MONTH_NAMES = Object.freeze([
  'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
  'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'
]);

export function hebrewMonthYearLabel(year, month) {
  const name = HEBREW_MONTH_NAMES[Number(month) - 1] || '';
  return `${name} ${Number(year)}`.trim();
}

/** Months from Nov 2026 through current Israel month (inclusive), newest last. */
export function buildYaelMonthOptions(now = new Date()) {
  const end = defaultYaelMonthKey(now);
  const options = [];
  let year = 2026;
  let month = 11;
  while (true) {
    const key = monthKeyFromParts(year, month);
    options.push({
      key,
      label: hebrewMonthYearLabel(year, month),
      year,
      month
    });
    if (key === end) break;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    if (year > 2100) break;
  }
  return options;
}

export function calculateYaelPaymentTotals({
  collectionsTotal = 0,
  paidAmount = 0,
  previousBalance = 0,
  commissionRate = YAEL_COMMISSION_RATE,
  baseSalary = YAEL_BASE_SALARY,
  vatRate = YAEL_VAT_RATE
} = {}) {
  const totalCollections = roundMoney(collectionsTotal);
  const commission = roundMoney(totalCollections * commissionRate);
  const base = roundMoney(baseSalary);
  const beforeVat = roundMoney(base + commission);
  const vat = roundMoney(beforeVat * vatRate);
  const totalWithVat = roundMoney(beforeVat + vat);
  const paid = roundMoney(paidAmount);
  const previous = roundMoney(previousBalance);
  const optionalTotal = roundMoney(totalWithVat - paid + previous);
  return {
    totalCollections,
    commission,
    commissionRate,
    baseSalary: base,
    beforeVat,
    vat,
    vatRate,
    totalWithVat,
    paidAmount: paid,
    previousBalance: previous,
    optionalTotal
  };
}

function normalizeDomain(value) {
  const domain = String(value || '').trim().toUpperCase();
  return domain || null;
}

/**
 * Shared marketer collection builder. Never double-counts receipt + allocations.
 * Pass eligibleDomains (e.g. Y/EY or E/EY) and excludedDomains (known non-qualifying).
 */
export function buildCommissionCollectionFromReceipts({
  receipts = [],
  allocations = [],
  activityDomainByRowId = new Map(),
  monthKey,
  eligibilityStart = YAEL_COMMISSION_ELIGIBILITY_START,
  eligibleDomains = YAEL_ELIGIBLE_DOMAINS,
  excludedDomains = YAEL_EXCLUDED_DOMAINS
} = {}) {
  const eligible = new Set([...(eligibleDomains || [])].map((d) => String(d).toUpperCase()));
  const excluded = new Set([...(excludedDomains || [])].map((d) => String(d).toUpperCase()));
  const range = monthDateRange(monthKey);
  if (!range) {
    return { rows: [], reviewItems: [], sourceLines: [], error: 'invalid_month' };
  }
  if (range.end < eligibilityStart) {
    return { rows: [], reviewItems: [], sourceLines: [], error: null };
  }

  const fromDate = range.start < eligibilityStart ? eligibilityStart : range.start;
  const toDate = range.end;

  const allocByReceipt = new Map();
  for (const allocation of allocations) {
    if (!allocation || allocation.released_at) continue;
    const receiptId = String(allocation.receipt_id || '');
    if (!receiptId) continue;
    if (!allocByReceipt.has(receiptId)) allocByReceipt.set(receiptId, []);
    allocByReceipt.get(receiptId).push(allocation);
  }

  const payerBuckets = new Map();
  const reviewItems = [];
  const sourceLines = [];

  const pushEligible = (payerKey, payerName, amount, meta) => {
    const key = String(payerKey || '').trim() || `name:${String(payerName || '').trim()}`;
    const name = String(payerName || '').trim() || key;
    const money = roundMoney(amount);
    if (!(money > 0)) return;
    if (!payerBuckets.has(key)) {
      payerBuckets.set(key, { payerKey: key, payerName: name, amount: 0, details: [] });
    }
    const bucket = payerBuckets.get(key);
    if (!bucket.payerName && name) bucket.payerName = name;
    bucket.amount = roundMoney(bucket.amount + money);
    bucket.details.push({ ...meta, amount: money });
    sourceLines.push({ payerKey: key, payerName: name, amount: money, ...meta });
  };

  const classifyAmount = (payerKey, payerName, amount, baseMeta) => {
    const domain = baseMeta.activityDomain;
    if (eligible.has(domain)) {
      pushEligible(payerKey, payerName, amount, baseMeta);
    } else if (excluded.has(domain)) {
      // Known non-qualifying domain for this marketer.
    } else {
      reviewItems.push({
        ...baseMeta,
        payerKey,
        payerName,
        amount,
        reason: domain ? 'unknown_domain' : 'missing_domain'
      });
    }
  };

  for (const receipt of receipts) {
    if (!receipt || receipt.voided_at) continue;
    const receivedDate = String(receipt.received_date || '').slice(0, 10);
    if (!receivedDate || receivedDate < fromDate || receivedDate > toDate) continue;

    const receiptId = String(receipt.id || '');
    const payerKey = String(receipt.payer_key || '').trim();
    const payerName = String(receipt.payer_name || '').trim();
    const activeAllocs = allocByReceipt.get(receiptId) || [];

    if (activeAllocs.length > 0) {
      for (const allocation of activeAllocs) {
        const activityRowId = String(allocation.activity_row_id || '').trim();
        const domain = normalizeDomain(
          allocation.activity_domain
          ?? activityDomainByRowId.get(activityRowId)
        );
        classifyAmount(payerKey, payerName, roundMoney(allocation.amount), {
          receiptId,
          allocationId: allocation.id || null,
          activityRowId: activityRowId || null,
          activityDomain: domain,
          receivedDate,
          kind: 'allocation'
        });
      }
      continue;
    }

    const activityRowId = String(receipt.activity_row_id || '').trim();
    if (activityRowId) {
      const domain = normalizeDomain(
        receipt.activity_domain ?? activityDomainByRowId.get(activityRowId)
      );
      classifyAmount(payerKey, payerName, roundMoney(receipt.amount), {
        receiptId,
        allocationId: null,
        activityRowId,
        activityDomain: domain,
        receivedDate,
        kind: 'receipt'
      });
      continue;
    }

    reviewItems.push({
      receiptId,
      allocationId: null,
      activityRowId: null,
      activityDomain: null,
      receivedDate,
      kind: 'unassigned',
      payerKey,
      payerName,
      amount: roundMoney(receipt.amount),
      reason: 'unassigned_receipt'
    });
  }

  const rows = [...payerBuckets.values()]
    .map((row) => ({
      ...row,
      amount: roundMoney(row.amount),
      clientName: row.payerName
    }))
    .sort((a, b) => String(a.payerName).localeCompare(String(b.payerName), 'he'));

  return { rows, reviewItems, sourceLines, error: null, fromDate, toDate };
}

/** Yael-specific wrapper around the shared collection builder. */
export function buildYaelCollectionFromReceipts(options = {}) {
  return buildCommissionCollectionFromReceipts({
    ...options,
    eligibilityStart: YAEL_COMMISSION_ELIGIBILITY_START,
    eligibleDomains: YAEL_ELIGIBLE_DOMAINS,
    excludedDomains: YAEL_EXCLUDED_DOMAINS
  });
}

export function collectionsTotalFromRows(rows = []) {
  return roundMoney(rows.reduce((sum, row) => sum + parseMoney(row.amount ?? row.collectionAmount), 0));
}

export function escapeHtmlText(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
