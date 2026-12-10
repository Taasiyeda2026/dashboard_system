import { delegatedMailToken } from './graph-mail.js';

const TEMPLATE_ROOT='https://taasiyeda.work/workshops/assets/';
const FORM='https://taasiyeda.work/adopt-class/';
const TEMPLATES=Object.freeze({'':'adopt-class-final.eml',yael:'adopt-class-yael.eml',esraa:'adopt-class-esraa.eml'});
function base64(text){
  const bytes=new TextEncoder().encode(text);let binary='';
  for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}
const mimeParts=value=>value.split(/(\r?\n--=+[^\r\n]+(?:\r?\n|$))/);
const isPart=(p,type)=>new RegExp('^Content-Type: '+type+'(?:;|\\r?$)','mi').test(p.split(/\r?\n\r?\n/)[0]);
function readPart(raw,type,cid){const p=mimeParts(raw).find(x=>isPart(x,type)&&(!cid||x.split(/\r?\n\r?\n/)[0].includes('Content-ID: <'+cid+'>')));if(!p)throw Error('תבנית הדיוור אינה תקינה.');return p.slice(p.search(/\r?\n\r?\n/)).replace(/^\r?\n\r?\n/,'').trim()}
function decodeBytes(value){return new TextDecoder().decode(Uint8Array.from(value,c=>c.charCodeAt(0)))}
export function personalizeAdoptClassMime(raw,marketing=''){
  if(!Object.hasOwn(TEMPLATES,marketing)||typeof raw!=='string'||raw.length>1500000||!raw.includes('X-Unsent: 1')||!raw.includes('Reply-To: office@think.org.il'))throw Error('תבנית הדיוור אינה תקינה.');
  const route=FORM+(marketing?'?marketing='+marketing:'');
  const encoded=readPart(raw,'text/html').replace(/=\r?\n/g,'').replace(/=([0-9a-f]{2})/gi,(_,h)=>String.fromCharCode(parseInt(h,16)));
  const html=decodeBytes(encoded);
  const plain=decodeBytes(atob(readPart(raw,'text/plain').replace(/\s/g,'')));
  if(!html.includes('href="'+route+'"')||!plain.includes(route)||html.includes('לפרטים נוספים:')||plain.includes('לפרטים נוספים:')||!readPart(raw,marketing?'image/png':'image/jpeg','179682191207.438.5508673951652720845@think.org.il')||!readPart(raw,'image/png','adopt-class-contact-button@think.org.il'))throw Error('תבנית הדיוור אינה תואמת לשיוך השיווקי.');
  if(!marketing&&(html.includes('?marketing=')||plain.includes('?marketing=')))throw Error('תבנית הדיוור אינה תואמת לשיוך השיווקי.');
  if(marketing&&!plain.includes(({yael:'יעל אביב',esraa:'איסראא אבו-ראס'})[marketing]+', תעשיידע'))throw Error('חתימת המשווקת חסרה בתבנית הדיוור.');
  return raw;
}
export async function createAdoptClassOutlookDraft({marketing='',loginHint,stillAuthorized=()=>false,fetcher=fetch,tokenProvider=delegatedMailToken}){
  if(!stillAuthorized()||!['','yael','esraa'].includes(marketing)||!String(loginHint||'').toLowerCase().endsWith('@think.org.il'))throw Error('נדרש חשבון ארגוני מורשה.');
  const response=await fetcher(TEMPLATE_ROOT+TEMPLATES[marketing],{credentials:'omit',cache:'no-cache',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('לא ניתן לטעון את תבנית הדיוור.');
  const mime=personalizeAdoptClassMime(await response.text(),marketing);
  if(!stillAuthorized())throw Error('ההתחברות לדשבורד הסתיימה.');
  const token=await tokenProvider(loginHint,{interactive:true,requireMatchingAccount:true});
  if(!token||!stillAuthorized())throw Error('נדרש חיבור Microsoft 365 פעיל.');
  // Create only. Never call the send endpoint; no recipient is prefilled.
  const created=await fetcher('https://graph.microsoft.com/v1.0/me/messages',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'text/plain'},body:base64(mime),signal:AbortSignal.timeout(30000)});
  if(!created.ok)throw Error('Microsoft לא אישר את יצירת הטיוטה ('+created.status+').');
  const draft=await created.json();
  if(!draft?.id)throw Error('לא התקבל מזהה הטיוטה. בדקו את תיקיית הטיוטות לפני ניסיון חוזר.');
  return {url:'https://outlook.office.com/mail/deeplink/compose/'+encodeURIComponent(draft.id)};
}
