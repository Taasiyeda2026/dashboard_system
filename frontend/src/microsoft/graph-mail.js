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
      cache: { cacheLocation: 'sessionStorage', storeAuthStateInCookie: false }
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

function msalAccountForHint(loginHint = '') {
  const accounts = msalClient?.getAllAccounts?.() || [];
  const normalizedLoginHint = String(loginHint || '').trim().toLowerCase();
  return normalizedLoginHint
    ? accounts.find((candidate) => String(candidate?.username || '').trim().toLowerCase() === normalizedLoginHint)
    : accounts[0];
}

export async function delegatedMailToken(loginHint = '', { interactive = true, requireMatchingAccount = false } = {}) {
  if (requireMatchingAccount && !String(loginHint).trim()) throw new Error('לא נמצאה כתובת Microsoft 365 מאומתת למשתמש.');
  await ensureMsalClient();
  const request = { scopes: ['Mail.ReadWrite'], loginHint: loginHint || undefined };
  const account = msalAccountForHint(loginHint);
  if (account) {
    try { return (await msalClient.acquireTokenSilent({ ...request, account })).accessToken; }
    catch (error) {
      if (!(error instanceof InteractionRequiredAuthError)) throw error;
      if (!interactive) return '';
    }
  }
  if (!interactive) return '';
  const result = await msalClient.acquireTokenPopup(request);
  if (requireMatchingAccount && String(result.account?.username || '').trim().toLowerCase() !== String(loginHint).trim().toLowerCase()) {
    throw new Error('יש להתחבר לחשבון Microsoft 365 של המשתמש המחובר בדשבורד.');
  }
  globalThis.window?.dispatchEvent(new Event('microsoft-mail-connected'));
  return result.accessToken;
}

// Silent status for finance operators. Never returns or logs tokens.
export async function microsoftMailConnectionState(loginHint = '') {
  try {
    await ensureMsalClient();
    const account = msalAccountForHint(loginHint);
    const token = await delegatedMailToken(loginHint, { interactive: false });
    if (token) return 'connected';
    return account ? 'reconnect_required' : 'disconnected';
  } catch {
    return 'disconnected';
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
