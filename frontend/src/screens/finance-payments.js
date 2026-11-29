import { escapeHtml as e } from './shared/html.js';
import { dsEmptyState } from './shared/layout.js';
import { financeToday } from './finance-transaction-accounts.js';

const text = (v) => String(v ?? '').trim();
const money = (v) => `${Number(v || 0).toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₪`;

export function isDonationAccount(account = {}) {
  return text(account.account_kind || account.accountKind).toLowerCase() === 'donation';
}

export function donationBadgeHtml(account = {}) {
  return isDonationAccount(account) ? '<span class="ds-fin-account-kind-badge" title="חשבון עסקה – תרומה">תרומה</span>' : '';
}

export function financeAccountBalances(data) {
  const map = new Map((data.paymentContext?.balances || []).map((x) => [x.accountId, x]));
  return (data.transactionContext?.accounts || [])
    .filter((a) => ['issued', 'mail_draft_ready', 'sent'].includes(a.document_status))
    .map((a) => ({
      ...a,
      paidAmount: Number(map.get(a.id)?.paidAmount || 0),
      balance: Number(map.get(a.id)?.balance ?? a.total_amount)
    }));
}

export function receiptAvailable(data, receipt) {
  if (receipt.voided_at) return 0;
  return Number(receipt.amount) - (data.paymentContext?.allocations || [])
    .filter((x) => x.receipt_id === receipt.id && !x.released_at)
    .reduce((n, x) => n + Number(x.amount), 0);
}

function accountReceipts(data, accountId) {
  const receipts = new Map((data.paymentContext?.receipts || []).map((r) => [r.id, r]));
  return (data.paymentContext?.allocations || [])
    .filter((x) => x.account_id === accountId && !x.released_at)
    .map((x) => {
      const r = receipts.get(x.receipt_id);
      if (!r) return null;
      return {
        id: r.id,
        received_date: r.received_date,
        reference: r.reference,
        amount: Number(x.amount),
        voided_at: r.voided_at
      };
    })
    .filter(Boolean);
}

function accountReferences(data, id) {
  return accountReceipts(data, id)
    .map((r) => `${r.received_date} · ${r.reference || 'ללא אסמכתה'} · ${money(r.amount)}`)
    .join(' | ');
}

function accountActivitiesHtml(account) {
  const lines = account.finance_transaction_account_lines || [];
  if (!lines.length) return '<p class="ds-fin-collect-detail__empty">אין פעילויות משויכות.</p>';
  return `<ul class="ds-fin-collect-detail__list">${lines.map((line) => `
    <li>
      <strong>${e(line.activity_name_snapshot || line.activity_row_id || 'פעילות')}</strong>
      <span>${e(line.school_name_snapshot || '')}</span>
      <span class="ds-fin-num">${e(money(line.amount))}</span>
    </li>`).join('')}</ul>`;
}

function accountReceiptsHtml(data, account) {
  const rows = accountReceipts(data, account.id);
  if (!rows.length) return '<p class="ds-fin-collect-detail__empty">אין תקבולים משויכים.</p>';
  return `<ul class="ds-fin-collect-detail__list">${rows.map((r) => `
    <li>
      <strong>${e(r.received_date || '—')}</strong>
      <span>${e(r.reference || 'ללא אסמכתה')}</span>
      <span class="ds-fin-num">${e(money(r.amount))}</span>
    </li>`).join('')}</ul>`;
}

/** Compact in-account confirmation: date first; partial amount is secondary. */
function accountConfirmForm(account, { partial = false } = {}) {
  const funder = account.finance_transaction_account_lines?.[0]?.funding_source_id
    || account.funding_source_id_snapshot
    || '';
  const amountValue = Number(account.balance).toFixed(2);
  return `<form class="ds-fin-collect-confirm" data-finance-payment-form data-finance-confirm-mode="${partial ? 'partial' : 'full'}">
    <input type="hidden" name="account_id" value="${e(account.id)}">
    <input type="hidden" name="funding_source_id" value="${e(funder)}">
    <input type="hidden" name="payer_key" value="${e(account.payer_key_snapshot || '')}">
    <input type="hidden" name="payer_name" value="${e(account.payer_identity_snapshot || account.customer_name_snapshot || '')}">
    <input type="hidden" name="activity_row_id" value="">
    ${partial ? '' : `<input type="hidden" name="amount" value="${e(amountValue)}">`}
    <div class="ds-fin-collect-confirm__fields">
      <label>תאריך קבלת התקבול
        <input class="ds-input" name="received_date" type="date" required max="${financeToday()}" value="${financeToday()}">
      </label>
      ${partial ? `<label>סכום חלקי
        <input class="ds-input" name="amount" type="number" min="0.01" step="0.01" max="${e(amountValue)}" required value="${e(amountValue)}">
      </label>` : `<p class="ds-fin-collect-confirm__amount">סכום לתשלום מלא: <strong class="ds-fin-num">${e(money(account.balance))}</strong></p>`}
      <details class="ds-fin-collect-extra">
        <summary>אסמכתה (אופציונלי)</summary>
        <label>אסמכתה<input class="ds-input" name="reference"></label>
        <label>מסמך קבלה / אסמכתה<input class="ds-input" name="document_reference"></label>
      </details>
    </div>
    <div class="ds-fin-collect-confirm__actions">
      <button type="button" class="ds-btn ds-btn--primary" data-finance-receipt-save>אישור תקבול</button>
      ${partial ? '' : `<button type="button" class="ds-btn ds-btn--ghost" data-finance-payment-partial="${e(account.id)}">תשלום חלקי</button>`}
      <button type="button" class="ds-btn ds-btn--ghost" data-finance-payment-cancel>ביטול</button>
    </div>
  </form>`;
}

function standaloneReceiptForm(data) {
  const sources = new Map((data.transactionContext?.billingRows || [])
    .filter((r) => r.fundingSourceId)
    .map((r) => [r.fundingSourceId, r.funding]));
  for (const a of data.transactionContext?.accounts || []) {
    for (const l of a.finance_transaction_account_lines || []) {
      if (l.funding_source_id) sources.set(l.funding_source_id, l.funding_snapshot);
    }
  }
  const payerOptions = new Map((data.transactionContext?.billingRows || [])
    .filter((r) => r.payerKey)
    .map((r) => [r.payerKey, r.payerName]));
  for (const a of data.transactionContext?.accounts || []) {
    if (a.payer_key_snapshot) {
      payerOptions.set(a.payer_key_snapshot, a.payer_identity_snapshot || a.customer_name_snapshot);
    }
  }
  return `<form data-finance-payment-form>
    <input type="hidden" name="account_id" value="">
    <div class="ds-fin-collect-toolbar">
      <label>גורם מימון<select class="ds-input" name="funding_source_id"><option value="">לשיוך</option>${[...sources].map(([id, name]) => `<option value="${e(id)}">${e(name)}</option>`).join('')}</select></label>
      <label>זהות משלם<select class="ds-input" name="payer_key"><option value="">לשיוך</option>${[...payerOptions].map(([key, name]) => `<option value="${e(key)}">${e(name)}</option>`).join('')}</select></label>
      <label>גורם משלם<input class="ds-input" name="payer_name" required></label>
      <label>פעילות<select class="ds-input" name="activity_row_id"><option value="">ללא שיוך לפעילות</option>${(data.collectionActivities || []).map((a) => `<option value="${e(a.row_id)}">${e(a.school)} · ${e(a.activity_name)} · ${e(a.row_id)}</option>`).join('')}</select></label>
      <label>סכום<input class="ds-input" name="amount" type="number" min="0.01" step="0.01" required></label>
      <label>תאריך קבלה<input class="ds-input" name="received_date" type="date" required max="${financeToday()}" value="${financeToday()}"></label>
      <label>אסמכתה<input class="ds-input" name="reference"></label>
      <label>מסמך קבלה / אסמכתה<input class="ds-input" name="document_reference"></label>
      <button type="button" class="ds-btn ds-btn--primary" data-finance-receipt-save>אישור תקבול</button>
    </div>
  </form>`;
}

function accountDetailHtml(data, account) {
  const confirming = data.paymentAccountId === account.id && account.balance > 0;
  const partial = confirming && data.paymentPartialMode === true;
  return `<div class="ds-fin-collect-detail" data-finance-account-detail="${e(account.id)}">
    <div class="ds-fin-collect-detail__grid">
      <div><span>סכום חשבון</span><strong class="ds-fin-num">${e(money(account.total_amount))}</strong></div>
      <div><span>שולם</span><strong class="ds-fin-num">${e(money(account.paidAmount))}</strong></div>
      <div><span>יתרה</span><strong class="ds-fin-num">${e(money(account.balance))}</strong></div>
      <div><span>מסמך</span>${account.sharepoint_web_url
        ? `<a href="${e(account.sharepoint_web_url)}" target="_blank" rel="noopener">פתיחת חשבון עסקה</a>`
        : '<span>—</span>'}</div>
    </div>
    <div class="ds-fin-collect-detail__section">
      <h4>פעילויות משויכות</h4>
      ${accountActivitiesHtml(account)}
    </div>
    <div class="ds-fin-collect-detail__section">
      <h4>תקבולים</h4>
      ${accountReceiptsHtml(data, account)}
    </div>
    ${account.balance > 0 ? (confirming
      ? accountConfirmForm(account, { partial })
      : `<div class="ds-fin-collect-detail__actions">
          <button type="button" class="ds-btn ds-btn--primary ds-btn--sm" data-finance-payment-open="${e(account.id)}">אישור תקבול</button>
        </div>`) : ''}
  </div>`;
}

export function paymentsBodyHtml(data) {
  if (data.collectionError) return dsEmptyState(data.collectionError);
  const tab = data.collectionTab || 'open';
  const query = text(data.collectionSearch).toLocaleLowerCase();
  const expandedId = text(data.collectionExpandedAccountId || data.paymentAccountId);
  const rows = financeAccountBalances(data).filter((a) => (
    (tab === 'all' || (tab === 'closed' ? a.balance === 0 : a.balance > 0))
    && [
      a.transaction_account_number,
      a.customer_name_snapshot,
      a.payer_identity_snapshot,
      accountReferences(data, a.id),
      ...(a.finance_transaction_account_lines || []).map((l) => `${l.school_name_snapshot || ''} ${l.activity_name_snapshot || ''}`)
    ].join(' ').toLocaleLowerCase().includes(query)
  ));

  rows.sort((a, b) => String(a.payment_due_date || '9999-12-31').localeCompare(String(b.payment_due_date || '9999-12-31'))
    || String(a.transaction_account_number || '').localeCompare(String(b.transaction_account_number || ''), 'en', { numeric: true }));

  if (!rows.length) {
    return dsEmptyState(tab === 'closed' ? 'אין חשבונות ששולמו.' : 'אין חשבונות פתוחים לגבייה.');
  }

  return `<div class="ds-fin-collect-list" role="list">${rows.map((account) => {
    const open = expandedId === account.id;
    const overdue = account.balance > 0 && account.payment_due_date < financeToday();
    return `<div class="ds-fin-collect-row${open ? ' is-open' : ''}${overdue ? ' is-overdue' : ''}" role="listitem" data-finance-account-row="${e(account.id)}">
      <button type="button" class="ds-fin-collect-row__summary" data-finance-account-toggle="${e(account.id)}" aria-expanded="${open ? 'true' : 'false'}">
        <span class="ds-fin-collect-row__payer">${e(account.payer_identity_snapshot || account.customer_name_snapshot || '—')}${donationBadgeHtml(account)}</span>
        <span class="ds-fin-collect-row__number">${e(account.transaction_account_number || '—')}</span>
        <span class="ds-fin-collect-row__due">${e(account.payment_due_date || '—')}${overdue ? '<strong class="ds-fin-save is-error"> באיחור</strong>' : ''}</span>
        <span class="ds-fin-collect-row__balance ds-fin-num">${e(money(account.balance))}</span>
        <span class="ds-fin-collect-row__chevron" aria-hidden="true">${open ? '▾' : '◂'}</span>
      </button>
      ${open ? accountDetailHtml(data, account) : ''}
    </div>`;
  }).join('')}</div>`;
}

/** Secondary panel for unassigned receipts — kept off the main collection view. */
export function receiptsHtml(data) {
  if (!data.collectionShowUnassignedReceipts) return '';
  const receipts = data.paymentContext?.receipts || [];
  const accounts = financeAccountBalances(data).filter((a) => a.balance > 0);
  const unassigned = receipts.filter((r) => !r.voided_at && receiptAvailable(data, r) > 0);
  return `<details class="ds-fin-collect-unassigned" open>
    <summary>תקבולים ללא שיוך לחשבון (${unassigned.length})</summary>
    ${standaloneReceiptForm(data)}
    ${receipts.map((r) => `<details class="ds-fin-payer"><summary>${e(r.payer_name)} · ${e(r.received_date)} · ${e(money(r.amount))} · יתרה לשיוך ${e(money(receiptAvailable(data, r)))}</summary>
      <p>${e(r.reference)}${r.document_reference ? ` · ${e(r.document_reference)}` : ''}${r.voided_at ? ` · בוטל: ${e(r.void_reason)}` : ''}</p>
      ${!r.voided_at && receiptAvailable(data, r) > 0 ? `<form data-finance-allocation-form data-receipt-id="${e(r.id)}"><label>חשבון<select class="ds-input" name="account_activity">${accounts.filter((a) => (!r.payer_key || a.payer_key_snapshot === r.payer_key) && (!r.funding_source_id || a.finance_transaction_account_lines?.some((l) => l.funding_source_id === r.funding_source_id))).flatMap((a) => (a.finance_transaction_account_lines || []).filter((l) => !r.funding_source_id || l.funding_source_id === r.funding_source_id).map((l) => `<option value="${e(`${a.id}|${l.activity_row_id}`)}">${e(a.transaction_account_number)} · ${e(a.customer_name_snapshot)} · ${e(l.activity_name_snapshot)}</option>`)).join('')}</select></label>
        <label>סכום לשיוך<input class="ds-input" name="amount" type="number" min="0.01" step="0.01" max="${receiptAvailable(data, r)}"></label><button class="ds-btn" type="button" data-finance-allocate>שיוך תקבול</button></form>` : ''}
      ${!r.voided_at ? `<button class="ds-btn ds-btn--ghost" data-finance-receipt-correct="${e(r.id)}">תיקון תקבול</button>` : ''}
    </details>`).join('')}
  </details>`;
}

export function accountPaymentAllocation(data, accountId, amount) {
  const account = financeAccountBalances(data).find((a) => a.id === accountId);
  if (!account) throw Error('החשבון אינו זמין לגבייה');
  let left = Number(amount);
  const result = [];
  for (const line of account.finance_transaction_account_lines || []) {
    const paid = (data.paymentContext?.allocations || [])
      .filter((x) => x.account_id === accountId && x.activity_row_id === line.activity_row_id && !x.released_at)
      .reduce((n, x) => n + Number(x.amount), 0);
    const value = Math.min(left, Number(line.amount) - paid);
    if (value > 0) {
      result.push({ account_id: accountId, activity_row_id: line.activity_row_id, amount: value });
      left -= value;
    }
  }
  if (left > 0.001) throw Error('הסכום חורג מיתרת החשבון');
  return result;
}
