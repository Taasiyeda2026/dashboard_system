import { hasPermission } from '../permission-policy.js';

// Use the same delegated MSAL session as coordination and onboarding. Tokens
// remain transient and are sent only to the authenticated invoice endpoint.
export async function financeDelegatedHeaders(user, tokenProvider, { interactive = false, required = false } = {}) {
  try {
    const provider = tokenProvider || (await import('./graph-mail.js')).delegatedMailToken;
    const token = await provider(user?.auth_email || user?.email || '', { interactive });
    if (!token && required) throw Object.assign(Error('נדרש חיבור Microsoft.'),{mailStatus:'reconnect_required'});
    return token ? { 'x-microsoft-mail-token': token } : {};
  } catch (error) {
    if (required) throw error;
    return {};
  } // PDF issuance must survive an unavailable Microsoft session.
}

// Call before each item. MSAL renews expiring tokens silently, and only the
// initial user gesture is allowed to launch an interactive prompt.
export function financeMailBatch(user, tokenProvider, getUser = () => user) {
  const owner = user?.auth_user_id;
  const address = user?.auth_email || user?.email;
  const sameOwner = () => {
    const current=getUser();
    if (!owner || current?.auth_user_id!==owner || (current.auth_email || current.email)!==address) {
      throw Object.assign(Error('משתמש הכספים התחלף. הפעולה נעצרה.'),{mailStatus:'account_mismatch'});
    }
  };
  return async (interactive=false, required=true)=>{
    sameOwner();
    const headers=await financeDelegatedHeaders(user,tokenProvider,{interactive,required});
    sameOwner();
    return headers;
  };
}

export function summarizeInvoiceDraftResults(results = []) {
  const rows = Array.isArray(results) ? results : [];
  const statusOf = (row) => row?.outlookStatus || row?.dispatched?.outlookStatus || (row?.error ? 'failed' : '');
  return {
    total: rows.length,
    ready: rows.filter((row) => statusOf(row) === 'draft_ready').length,
    waiting: rows.filter((row) => statusOf(row) === 'waiting_connection').length,
    missing: rows.filter((row) => statusOf(row) === 'missing_recipient').length,
    failed: rows.filter((row) => row?.error || ['failed', 'needs_review'].includes(statusOf(row))).length
  };
}

export function invoiceDraftProgressMessage(summary, { connected = true } = {}) {
  if (!connected) return 'נדרש חיבור Microsoft לפני השלמת הטיוטות.';
  if (!summary?.total) return 'אין טיוטות ממתינות להשלמה.';
  return `הושלמו ${summary.ready} טיוטות · ממתינות ${summary.waiting} · נכשלו ${summary.failed}${summary.missing ? ` · חסר נמען ${summary.missing}` : ''}.`;
}

export async function resumeFinanceInvoiceDrafts({ user, api, tokenProvider, reconnected = false, mailHeaders, nextHeaders }) {
  if (!user?.auth_user_id || !hasPermission(user, 'manage_finance_transactions')) return [];
  const pending = await api.pendingFinanceDelegatedAccounts({ reconnected });
  if (!pending.length) return [];
  const headers = mailHeaders || (nextHeaders ? await nextHeaders() : await financeDelegatedHeaders(user, tokenProvider));
  if (!headers['x-microsoft-mail-token']) return [];
  const results = [];
  for (const account of pending) {
    const current=results.length ? await (nextHeaders ? nextHeaders() : financeDelegatedHeaders(user,tokenProvider)) : headers;
    if(!current['x-microsoft-mail-token']) break;
    try { results.push({ accountId: account.id, ...(await api.dispatchFinanceTransactionAccount({ accountId: account.id }, { mailHeaders: current })) }); }
    catch (error) { results.push({ accountId: account.id, error: String(error?.message || error), outlookStatus: 'failed' }); }
  }
  return results;
}

// Explicit operator-driven completion: connect once, then drain pending batches
// without creating a second mail path. Server locks still prevent duplicates.
export async function completePendingInvoiceDrafts({
  user, api, tokenProvider, interactive = true, accountIds = null, maxBatches = 8, getUser
} = {}) {
  if (!user?.auth_user_id || !hasPermission(user, 'manage_finance_transactions')) {
    return { connected: false, results: [], summary: summarizeInvoiceDraftResults([]) };
  }
  const nextHeaders=financeMailBatch(user,tokenProvider,getUser);
  const headers=await nextHeaders(interactive);
  if (!headers['x-microsoft-mail-token']) {
    return { connected: false, results: [], summary: summarizeInvoiceDraftResults([]) };
  }
  const selected = Array.isArray(accountIds) ? [...new Set(accountIds.filter(Boolean))] : null;
  if (selected) {
    const results = [];
    for (const accountId of selected) {
      const current=results.length ? await nextHeaders() : headers;
      try { results.push({ accountId, ...(await api.dispatchFinanceTransactionAccount({ accountId }, { mailHeaders: current })) }); }
      catch (error) { results.push({ accountId, error: String(error?.message || error), outlookStatus: 'failed' }); }
    }
    return { connected: true, results, summary: summarizeInvoiceDraftResults(results) };
  }
  const results = [];
  for (let batch = 0; batch < maxBatches; batch += 1) {
    const more = await resumeFinanceInvoiceDrafts({
      user, api, tokenProvider, reconnected: batch === 0, mailHeaders: batch===0 ? headers : undefined, nextHeaders
    });
    if (!more.length) break;
    results.push(...more);
  }
  return { connected: true, results, summary: summarizeInvoiceDraftResults(results) };
}

export function createFinanceInvoiceResumeRuntime({ getUser, api, target = globalThis.window, tokenProvider, onChanged = () => {} }) {
  let userId = '', timer = null, busy = false, checkedOwner = '';
  const tick = async (event) => {
    const user = getUser();
    if (busy || !userId || user?.auth_user_id !== userId) return;
    busy = true;
    try {
      const owner = userId;
      if (api.cleanFinanceDrafts && checkedOwner !== owner) {
        try {
          await api.cleanFinanceDrafts(owner);
          checkedOwner = owner;
        } catch { /* Retry silently on the next tick. */ }
        if (getUser()?.auth_user_id !== owner) return;
      }
      // Recheck the session before every network dispatch, including mid-batch logout.
      const guardedApi = {
        pendingFinanceDelegatedAccounts: options => api.pendingFinanceDelegatedAccounts(options),
        dispatchFinanceTransactionAccount: (...args) => {
          if (getUser()?.auth_user_id !== owner) throw new Error('invoice_original_issuer_required');
          return api.dispatchFinanceTransactionAccount(...args);
        }
      };
      const results = await resumeFinanceInvoiceDrafts({ user, api: guardedApi, tokenProvider, reconnected: event?.type==='microsoft-mail-connected' });
      if (results.length && getUser()?.auth_user_id === owner) onChanged(results);
    } catch { /* Persisted account status remains authoritative; the next session can resume. */ }
    finally { busy = false; }
  };
  const sync = () => {
    const user = getUser();
    const next = user?.auth_user_id && hasPermission(user, 'manage_finance_transactions') ? user.auth_user_id : '';
    if (next === userId) return;
    if (timer) clearInterval(timer);
    userId = next;
    if (userId) { void tick({ type:'microsoft-mail-connected' }); timer = setInterval(() => { if (target?.document?.visibilityState !== 'hidden') void tick(); }, 60000); }
  };
  const onVisible = () => { if (target?.document?.visibilityState === 'visible') void tick(); };
  target?.document?.addEventListener?.('visibilitychange', onVisible);
  target?.addEventListener('focus', tick);
  target?.addEventListener('microsoft-mail-connected', tick);
  return { sync, tick, stop() {
    userId = ''; clearInterval(timer);
    target?.document?.removeEventListener?.('visibilitychange', onVisible);
    target?.removeEventListener('focus', tick);
    target?.removeEventListener('microsoft-mail-connected', tick);
  } };
}
