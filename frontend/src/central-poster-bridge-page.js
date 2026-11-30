import { supabase } from './supabase-client.js';
import { verifiedSession } from './inspiration-session-bridge.js';
import { parsePosterBridge, posterBridgePolicy, rememberPosterBridge, posterBridgePeer } from './central-poster-bridge.js';

const status = document.getElementById('bridge-status');
const retry = document.getElementById('bridge-retry');
const policy = posterBridgePolicy();
const url = new URL(location.href);
const request = parsePosterBridge(url, policy.origin, policy.paths);
const silent = url.searchParams.get('silent') === '1';
const reauth = !silent && url.searchParams.get('reauth') === '1';
let reauthStarted = false;
function peer() { return posterBridgePeer(window, request, silent); }
function reply(data) {
  const target = peer();
  if (target) target.postMessage({type:'central-poster:session', state:request.state, ...data},request.origin);
}
async function connect() {
  retry.hidden = true;
  if (!peer()) { status.textContent = 'יש לפתוח את ההתחברות מתוך מערכת הפוסטרים.'; return; }
  try {
    if (reauth && !reauthStarted) {
      reauthStarted = true;
      await supabase.auth.signOut({scope:'local'});
    }
    if (silent) {
      const {data} = await supabase.auth.getSession();
      if (!data?.session) { reply({error:'login'}); return; }
      const {error} = await supabase.auth.refreshSession();
      if (error) { reply({error:'login'}); return; }
    }
    const session = await verifiedSession(supabase);
    if (!session) {
      if (silent) { reply({error:'login'}); return; }
      rememberPosterBridge(sessionStorage, request);
      location.replace(new URL('./', location.href).href);
      return;
    }
    const {data:auth,error:authError} = await supabase.auth.getUser(session.access_token);
    const {data,error} = await supabase.rpc('get_current_app_user');
    const account = Array.isArray(data) ? (data.length === 1 ? data[0] : null) : data;
    if (error || authError || !auth?.user?.id || account?.is_active !== true ||
        String(account.auth_user_id) !== String(auth.user.id) || !peer()) {
      reply({error:'denied'});
      status.textContent = 'אין אפשרות לאמת את ההרשאה של החשבון.';
      return;
    }
    reply({access_token:session.access_token});
    status.textContent = 'ההתחברות אומתה.';
  } catch {
    if (silent) { reply({error:'login'}); return; }
    status.textContent = 'לא ניתן להשלים את האימות. נסו שוב.';
    retry.hidden = false;
  }
}
retry.addEventListener('click',connect);
connect();
