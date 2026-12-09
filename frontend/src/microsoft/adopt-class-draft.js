import { delegatedMailToken } from './graph-mail.js';

const TEMPLATE='https://taasiyeda.work/workshops/assets/adopt-class-final.eml';
const FORM='https://taasiyeda.work/adopt-class/';
const PROFILES=Object.freeze({yael:{name:'יעל אביב',email:'yael_aviv@think.org.il'},esraa:{name:'איסראא אבו-ראס',email:'esraas@think.org.il'}});
function base64(text){
  const bytes=new TextEncoder().encode(text);let binary='';
  for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
}
const mimeParts=value=>value.split(/(\r?\n--=+[^\r\n]+(?:\r?\n|$))/);
const isPart=(p,type)=>new RegExp('^Content-Type: '+type+'(?:;|\\r?$)','mi').test(p.split(/\r?\n\r?\n/)[0]);
function readPart(raw,type){const p=mimeParts(raw).find(x=>isPart(x,type));if(!p)throw Error('תבנית הדיוור אינה תקינה.');return p.slice(p.search(/\r?\n\r?\n/)).replace(/^\r?\n\r?\n/,'').trim()}
function decodeBytes(value){return new TextDecoder().decode(Uint8Array.from(value,c=>c.charCodeAt(0)))}
function updatePart(raw,type,body){return mimeParts(raw).map(p=>{if(!isPart(p,type))return p;const header=p.slice(0,p.search(/\r?\n\r?\n/)).replace(/^Content-Transfer-Encoding:.*$/mi,'Content-Transfer-Encoding: base64');return header+'\r\n\r\n'+base64(body).match(/.{1,76}/g).join('\r\n')+'\r\n'}).join('')}
export function personalizeAdoptClassMime(raw,marketing=''){
  if(!['','yael','esraa'].includes(marketing)||typeof raw!=='string'||raw.length>1500000||!raw.includes('X-Unsent: 1')||!raw.includes('Reply-To: office@think.org.il'))throw Error('תבנית הדיוור אינה תקינה.');
  if(!marketing)return raw;
  const profile=PROFILES[marketing],route=FORM+'?marketing='+marketing;
  const encoded=readPart(raw,'text/html').replace(/=\r?\n/g,'').replace(/=([0-9a-f]{2})/gi,(_,h)=>String.fromCharCode(parseInt(h,16)));
  let html=decodeBytes(encoded).split(FORM).join(route);
  const marker=html.lastIndexOf('</table></td></tr></table><!--[if mso]>');
  if(marker<0||!html.includes('cid:')||!html.includes(route))throw Error('מבנה תבנית הדיוור השתנה.');
  const line='<tr><td align="center" dir="rtl" style="background:#073953;color:#ffffff;font-family:Arial,sans-serif;font-size:14px;padding:0 12px 12px;">לפרטים נוספים: '+profile.name+' | <a style="color:#ffffff;text-decoration:none;" href="mailto:'+profile.email+'">'+profile.email+'</a></td></tr>';
  html=html.slice(0,marker)+line+html.slice(marker);
  const plain=decodeBytes(atob(readPart(raw,'text/plain').replace(/\s/g,''))).split(FORM).join(route)+'\n\nלפרטים נוספים: '+profile.name+' | '+profile.email;
  return updatePart(updatePart(raw,'text/html',html),'text/plain',plain);
}
export async function createAdoptClassOutlookDraft({marketing='',loginHint,stillAuthorized=()=>false,fetcher=fetch,tokenProvider=delegatedMailToken}){
  if(!stillAuthorized()||!['','yael','esraa'].includes(marketing)||!String(loginHint||'').toLowerCase().endsWith('@think.org.il'))throw Error('נדרש חשבון ארגוני מורשה.');
  const response=await fetcher(TEMPLATE,{credentials:'omit',cache:'no-cache',signal:AbortSignal.timeout(15000)});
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
