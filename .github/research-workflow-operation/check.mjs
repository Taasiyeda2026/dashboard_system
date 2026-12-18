import { readFileSync } from 'node:fs';
import { createCipheriv, publicEncrypt, randomBytes } from 'node:crypto';
const token=process.env.SUPABASE_ACCESS_TOKEN;
if(!token) throw Error('Existing Supabase binding is unavailable');
const root='.github/research-workflow-operation';
const endpoint='https://api.supabase.com/v1/projects/szinlhjuwyiyszdpsdop/database/';
const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
let serial=0;
function report(value) {
  const key=randomBytes(32), iv=randomBytes(12);
  const pem=readFileSync(root+'/report-public.pem');
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  const data=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
  const encoded=[publicEncrypt({key:pem,oaepHash:'sha256'},key),iv,cipher.getAuthTag(),data].map(b=>b.toString('base64')).join('.');
  ++serial;
  for (const [i,part] of [...encoded.matchAll(/.{1,2500}/g)].entries()) console.log('::notice title=Research '+serial+'-'+i+'::'+part[0]);
}
async function post(path,body,extra={}) {
  const response=await fetch(endpoint+path,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});
  if(!response.ok){
    const error=await response.json().catch(()=>({}));
    report({path,status:response.status,error:String(error.message||'').split('\n')[0].slice(0,500)});
    throw Error('Supabase request was rejected');
  }
  if(path==='query')return await response.json();
}
const query=sql=>post('query',{read_only:true,query:sql});
const phase=readFileSync(root+'/phase','utf8').trim();
if(phase==='audit') {
  report(await query(readFileSync(root+'/audit.sql','utf8')));
} else if(phase==='inspect') {
  report(await query(readFileSync(root+'/verify.sql','utf8')));
} else {
  const before=(await query(readFileSync(root+'/verify.sql','utf8')))[0]?.result;
  if(!before?.immediate_sync || before.activity1394?.template_key!=='ai')
    throw Error('Existing production submission or activity configuration differs from the reviewed update');
  report(before);
  if(before.rule_installed) process.exit(0);
  const migration=readFileSync('supabase/migrations/20261219130000_ai_safety_funding_rule.sql','utf8')
    .replace(/^begin;\s*/,'').replace(/\s*commit;\s*$/,'');
  await post('migrations',{name:'ai_safety_funding_rule',query:migration},
    {'Idempotency-Key':'20261219130000-ai-safety-funding'});
  report(await query(readFileSync(root+'/verify.sql','utf8')));
}
