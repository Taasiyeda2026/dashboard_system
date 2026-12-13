import { PublicClientApplication, InteractionRequiredAuthError } from '@azure/msal-browser';

let msalClient;
let msalInitialization;

function microsoftConfig() {
  const runtime = globalThis.__DASHBOARD_CONFIG__ || {};
  return {
    clientId: String(import.meta.env?.VITE_MICROSOFT_CLIENT_ID || runtime.microsoftClientId || '').trim(),
    tenantId: String(import.meta.env?.VITE_MICROSOFT_TENANT_ID || runtime.microsoftTenantId || '').trim(),
    redirectUri: String(import.meta.env?.VITE_MICROSOFT_REDIRECT_URI || runtime.microsoftRedirectUri || globalThis.location?.origin || '').trim()
  };
}

async function ensureMsalClient() {
  const config = microsoftConfig();
  if (!config.clientId || !config.tenantId) throw new Error('חיבור Microsoft 365 טרם הוגדר במערכת.');
  if (!msalClient) {
    msalClient = new PublicClientApplication({
      auth: { clientId: config.clientId, authority: `https://login.microsoftonline.com/${config.tenantId}`, redirectUri: config.redirectUri },
      cache: { cacheLocation: 'localStorage', storeAuthStateInCookie: false }
    });
    const client = msalClient;
    msalInitialization = (async () => {
      await client.initialize();
      await client.handleRedirectPromise();
    })().catch(error => {
      msalClient = null;
      msalInitialization = null;
      throw error;
    });
  }
  await msalInitialization;
  return msalClient;
}

const mailbox = value => String(value || '').trim().toLowerCase();
function msalAccountForHint(loginHint) {
  const accounts = msalClient.getAllAccounts().filter(a => mailbox(a.username) === mailbox(loginHint));
  if (accounts.length < 2) return accounts[0];
  const tenant = mailbox(microsoftConfig().tenantId);
  const matches = accounts.filter(a => mailbox(a.tenantId) === tenant);
  if (matches.length === 1) return matches[0];
  throw mailError('account_mismatch', 'נמצאו מספר חשבונות Microsoft עבור כתובת זו.');
}

function mailError(code, message) {
  return Object.assign(new Error(message), {mailStatus:code});
}

function requiresInteraction(error) {
  return error instanceof InteractionRequiredAuthError ||
    ['interaction_required','consent_required','login_required','no_account_error'].includes(error?.errorCode);
}

function verifiedToken(result, hint, account) {
  const identity = result?.account || account;
  if (!identity || mailbox(identity.username) !== hint ||
      (account?.homeAccountId && identity.homeAccountId !== account.homeAccountId)) {
    throw mailError('account_mismatch','יש להתחבר לחשבון Microsoft 365 של המשתמש המחובר בדשבורד.');
  }
  if (!result.accessToken || (result.expiresOn && +result.expiresOn <= Date.now())) {
    throw mailError('temporary','Microsoft לא החזירה אסימון תקף. יש לנסות שוב.');
  }
  return result.accessToken;
}

// Let MSAL own persistent storage, token expiry and refresh. Only in-flight
// acquisitions are shared here, never a token from another dashboard mailbox.
const acquisitions = new Map();
export async function delegatedMailToken(loginHint = '', { interactive = true, forceRefresh = false } = {}) {
  const hint = mailbox(loginHint);
  if (!hint) {
    if (!interactive) return '';
    throw mailError('account_mismatch','לא נמצאה כתובת Microsoft 365 מאומתת למשתמש.');
  }
  await ensureMsalClient();
  const key = JSON.stringify([hint,interactive,forceRefresh]);
  if (!acquisitions.has(key)) {
    const operation = acquireMailToken(hint,interactive,forceRefresh).finally(()=>acquisitions.delete(key));
    acquisitions.set(key,operation);
  }
  return acquisitions.get(key);
}

async function acquireMailToken(hint, interactive, forceRefresh) {
  const request = { scopes: ['Mail.ReadWrite'], loginHint: hint };
  const account = msalAccountForHint(hint);
  try {
    if (account) {
      const response = await msalClient.acquireTokenSilent({...request,account,forceRefresh});
      return verifiedToken(response,hint,account);
    }
    // An expired local cache can still have a valid Microsoft SSO cookie.
    if (msalClient.ssoSilent) return verifiedToken(await msalClient.ssoSilent(request),hint);
  } catch (error) {
    if (error.mailStatus) throw error;
    if (!requiresInteraction(error)) {
      throw mailError('temporary','החיבור ל־Microsoft אינו זמין כרגע. יש לנסות שוב.');
    }
  }
  if (!interactive) return '';
  try {
    const result = await msalClient.acquireTokenPopup(request);
    const token = verifiedToken(result,hint,account);
    globalThis.window?.dispatchEvent(new Event('microsoft-mail-connected'));
    return token;
  } catch (error) {
    if (error.mailStatus) throw error;
    if (requiresInteraction(error) || error.errorCode==='user_cancelled') {
      throw mailError('reconnect_required','Microsoft דורשת השלמת התחברות.');
    }
    throw mailError('temporary','לא ניתן להשלים את החיבור ל־Microsoft כרגע. יש לנסות שוב.');
  }
}

export async function microsoftMailConnectionState(loginHint = '') {
  if (!mailbox(loginHint)) return 'account_mismatch';
  try {
    const token = await delegatedMailToken(loginHint,{interactive:false});
    if (token) return 'connected';
    return msalAccountForHint(loginHint) ? 'reconnect_required' : 'disconnected';
  } catch (error) {
    return error.mailStatus || 'temporary';
  }
}

export async function graphMailRequest(token, path, options = {}) {
  const response = await fetch(`https://graph.microsoft.com/v1.0${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Prefer: 'IdType="ImmutableId"',
      ...(options.headers || {})
    }
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const error = new Error(payload?.error?.message || `Microsoft Graph request failed (${response.status}).`);
    error.status = response.status;
    error.retryAfter = Number(response.headers.get('retry-after') || 0);
    throw error;
  }
  return response.status === 204 || response.status === 202 ? null : response.json();
}

export async function createGraphDraft({ token, subject, body, to, cc = [], extendedProperties = [] }) {
  return graphMailRequest(token, '/me/messages', {
    method: 'POST',
    body: JSON.stringify({
      subject,
      body: { contentType: 'Text', content: body },
      toRecipients: to.map((address) => ({ emailAddress: { address } })),
      ccRecipients: cc.filter(Boolean).map((address) => ({ emailAddress: { address } })),
      singleValueExtendedProperties: extendedProperties
    })
  });
}

export function addGraphFileAttachment(token, messageId, attachment) {
  return graphMailRequest(token, `/me/messages/${encodeURIComponent(messageId)}/attachments`, {
    method: 'POST',
    body: JSON.stringify({
      '@odata.type': '#microsoft.graph.fileAttachment',
      name: attachment.name,
      contentType: attachment.contentType || 'application/pdf',
      contentBytes: attachment.contentBytes
    })
  });
}

export function deleteGraphDraft(token, messageId) {
  return graphMailRequest(token, `/me/messages/${encodeURIComponent(messageId)}`, { method: 'DELETE' });
}

export function sendGraphMessage(token, messageId) {
  return graphMailRequest(token, `/me/messages/${encodeURIComponent(messageId)}/send`, { method: 'POST' });
}
