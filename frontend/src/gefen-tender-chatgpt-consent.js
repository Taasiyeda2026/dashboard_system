import { supabase, supabaseConfig } from './supabase-client.js';

const status = document.getElementById('status');
const allow = document.getElementById('allow');
const deny = document.getElementById('deny');
const revoke = document.getElementById('revoke');
const query = new URLSearchParams(location.hash.slice(1));
const redirect = query.get('redirect_uri');
const challenge = query.get('challenge');
const state = query.get('state');
const validRequest = [
  'https://chatgpt.com/connector_platform_oauth_redirect',
  'https://chat.openai.com/connector_platform_oauth_redirect'
].includes(redirect) && /^[A-Za-z0-9_-]{43}$/.test(challenge ?? '') && state && state.length <= 1024;

function returnToChatGPT(result) {
  const target = new URL(redirect);
  target.search = new URLSearchParams({
    ...result, state, iss: supabaseConfig.url + '/functions/v1/gefen-tender-chatgpt'
  });
  location.replace(target.href);
}

async function start() {
  const user = await supabase?.auth.getUser();
  if (!user?.data?.user || user.error) {
    status.textContent = 'יש להתחבר לדשבורד באמצעות החשבון האישי ולרענן עמוד זה.';
    return;
  }
  revoke.hidden = false;
  if (!validRequest) {
    status.textContent = 'אפשר לנתק כאן חיבורים פעילים. לחיבור חדש יש לפתוח בקשת הרשאה ב־ChatGPT.';
    return;
  }
  const access = await supabase.rpc('gefen_tender_2027_can_access');
  if (access.error || access.data !== true) {
    status.textContent = 'לחשבון זה אין הרשאה למכרז גפ״ן 2027.';
    deny.hidden = false;
    return;
  }
  status.textContent = 'החיבור יתבצע בשם החשבון המחובר לדשבורד. פעולות שמירה יופיעו בהיסטוריית השינויים.';
  allow.hidden = false;
  deny.hidden = false;
}

allow.onclick = async () => {
  allow.disabled = true;
  deny.disabled = true;
  const { data, error } = await supabase.rpc('gefen_tender_connector_authorize', {
    p_challenge: challenge, p_redirect_uri: redirect
  });
  if (error || typeof data !== 'string') {
    status.textContent = 'ההרשאה לא ניתנה. יש לבדוק שהחשבון עדיין מחובר ומורשה.';
    allow.disabled = false;
    deny.disabled = false;
    return;
  }
  returnToChatGPT({ code: data });
};
deny.onclick = () => returnToChatGPT({ error: 'access_denied' });
revoke.onclick = async () => {
  revoke.disabled = true;
  if (validRequest) allow.disabled = true;
  const { error } = await supabase.rpc('gefen_tender_connector_revoke');
  status.textContent = error ? 'לא ניתן היה לנתק את החיבורים.' : 'כל החיבורים שלך למכרז נותקו.';
  revoke.disabled = false;
  allow.disabled = false;
};

start().catch(() => { status.textContent = 'לא ניתן לאמת את ההתחברות לדשבורד.'; });
