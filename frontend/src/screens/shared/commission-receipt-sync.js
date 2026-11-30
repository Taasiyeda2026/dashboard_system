/**
 * Commission ↔ receipt sync helpers.
 * Source of truth remains finance_receipts + allocations.
 * Draft docs may be refreshed; pending_signature / final are never mutated here.
 */

import {
  buildCommissionCollectionFromReceipts,
  collectionsTotalFromRows,
  roundMoney,
  YAEL_ELIGIBLE_DOMAINS,
  YAEL_EXCLUDED_DOMAINS
} from '../yael-commissions/yael-commissions-logic.js';
import {
  ISRAA_ELIGIBLE_DOMAINS,
  ISRAA_EXCLUDED_DOMAINS
} from '../israa-commissions/israa-commissions-logic.js';

function activityDomainMap(activities = []) {
  return new Map((activities || [])
    .map((activity) => [String(activity?.row_id || '').trim(), activity?.activity_domain])
    .filter(([rowId]) => rowId));
}

export function buildLiveCommissionRows(context, monthKey, eligibleDomains, excludedDomains) {
  const built = buildCommissionCollectionFromReceipts({
    receipts: context?.receipts || [],
    allocations: context?.allocations || [],
    activities: context?.activities || [],
    accounts: context?.accounts || [],
    activityDomainByRowId: activityDomainMap(context?.activities || []),
    monthKey,
    eligibleDomains,
    excludedDomains
  });
  return {
    rows: (built.rows || []).map((row) => ({
      payerKey: row.payerKey,
      clientName: row.payerName || row.clientName || '',
      amount: roundMoney(row.amount),
      source: true,
      accountId: row.accountId || null,
      accountNumber: row.accountNumber || '',
      details: row.details || []
    })),
    reviewItems: built.reviewItems || [],
    sourceLines: built.sourceLines || [],
    total: collectionsTotalFromRows(built.rows || [])
  };
}

export function mergeManualCommissionRows(existingRows = [], autoRows = []) {
  const manual = (existingRows || []).filter((row) => row && row.source === false);
  return [...autoRows, ...manual];
}

/** Compare locked/final document totals to live eligible collections. */
export function commissionLiveGap(activeDocument, context, monthKey, eligibleDomains, excludedDomains) {
  if (!activeDocument || !['pending_signature', 'returned_for_changes', 'final'].includes(String(activeDocument.status || ''))) {
    return null;
  }
  const live = buildLiveCommissionRows(context, monthKey, eligibleDomains, excludedDomains);
  const lockedTotal = roundMoney(activeDocument.total_collections || 0);
  const gap = roundMoney(live.total - lockedTotal);
  if (Math.abs(gap) <= 0.009) return null;
  return { liveTotal: live.total, lockedTotal, gap, reviewItems: live.reviewItems };
}

export function yaelLiveGap(activeDocument, context, monthKey) {
  return commissionLiveGap(activeDocument, context, monthKey, YAEL_ELIGIBLE_DOMAINS, YAEL_EXCLUDED_DOMAINS);
}

export function israaLiveGap(activeDocument, context, monthKey) {
  return commissionLiveGap(activeDocument, context, monthKey, ISRAA_ELIGIBLE_DOMAINS, ISRAA_EXCLUDED_DOMAINS);
}

/**
 * After a collection receipt save: receipts/allocations are already the commission source.
 * Returns a status line; does not call marketer RPCs (Tony may lack those permissions).
 */
export function commissionSyncMessageAfterReceipt({ allocated = false, allocationCount = 0 } = {}) {
  if (!allocated || !(allocationCount > 0)) {
    return 'התקבול נשמר ללא שיוך לחשבון פעילות — לא ייכלל בעמלות עד לשיוך חד־משמעי.';
  }
  return 'התקבול עודכן במעקב הגבייה ובמקור נתוני העמלות (יעל/איסראא) לפי שיוך הפעילויות.';
}
