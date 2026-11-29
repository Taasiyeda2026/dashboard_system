import { supabase } from './supabase-client.js';
import { verifiedSession } from './inspiration-session-bridge.js';
import { parsePosterBridge, posterBridgePolicy, rememberPosterBridge } from './central-poster-bridge.js';

const status = document.getElementById('bridge-status');
const retry = document.getElementById('bridge-retry');
const policy = posterBridgePolicy();
const request = parsePosterBridge(new URL(location.href), policy.origin, policy.paths);
function validOpener() {
  if (!request || !window.opener || window.opener.closed) return false;
  if (request.origin !== location.origin) return true;
  try { return window.opener.location.pathname === request.path; } catch { return false; }
}

async function connect() {
  retry.hidden = true;
  if (!validOpener()) {
    status.textContent = 'יש לפתוח את ההתחברות מתוך מערכת הפוסטרים.';
    return;
  }
  try {
    const session = await verifiedSession(supabase);
    if (!session) {
      rememberPosterBridge(sessionStorage, request);
      location.replace(new URL('./', location.href).href);
      return;
    }
    const { data: auth, error: authError } = await supabase.auth.getUser(session.access_token);
    const { data, error } = await supabase.rpc('get_current_app_user');
    const account = Array.isArray(data) ? (data.length === 1 ? data[0] : null) : data;
    if (error || authError || !auth?.user?.id || account?.is_active !== true ||
      String(account.auth_user_id) !== String(auth.user.id) || !validOpener()) {
      status.textContent = 'אין אפשרות לאמת את ההרשאה של החשבון.';
      return;
    }
    window.opener.postMessage({
      type: 'central-poster:session', state: request.state, access_token: session.access_token,
    }, request.origin);
    status.textContent = 'ההתחברות אומתה.';
  } catch {
    status.textContent = 'לא ניתן להשלים את האימות. נסו שוב.';
    retry.hidden = false;
  }
}
retry.addEventListener('click', connect);
connect();
