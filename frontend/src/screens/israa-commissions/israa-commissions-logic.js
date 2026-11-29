/**
 * Israa collection-commission helpers — no salary / VAT / settlement model.
 */
import {
  YAEL_COMMISSION_ELIGIBILITY_START,
  buildCommissionCollectionFromReceipts,
  collectionsTotalFromRows,
  formatMoney,
  formatMoneyInput,
  parseMoney,
  roundMoney
} from '../yael-commissions/yael-commissions-logic.js';

export const ISRAA_COMMISSION_ELIGIBILITY_START = YAEL_COMMISSION_ELIGIBILITY_START;
export const ISRAA_COMMISSION_RATE = 0.10;
export const ISRAA_ELIGIBLE_DOMAINS = Object.freeze(['E', 'EY']);
export const ISRAA_EXCLUDED_DOMAINS = Object.freeze(['Y']);

export {
  collectionsTotalFromRows,
  formatMoney,
  formatMoneyInput,
  parseMoney,
  roundMoney
};

export function calculateIsraaCommissionTotals({
  collectionsTotal = 0,
  commissionRate = ISRAA_COMMISSION_RATE
} = {}) {
  const totalCollections = roundMoney(collectionsTotal);
  const commission = roundMoney(totalCollections * commissionRate);
  return {
    totalCollections,
    commission,
    commissionRate
  };
}

export function buildIsraaCollectionFromReceipts(options = {}) {
  return buildCommissionCollectionFromReceipts({
    ...options,
    eligibilityStart: ISRAA_COMMISSION_ELIGIBILITY_START,
    eligibleDomains: ISRAA_ELIGIBLE_DOMAINS,
    excludedDomains: ISRAA_EXCLUDED_DOMAINS
  });
}
