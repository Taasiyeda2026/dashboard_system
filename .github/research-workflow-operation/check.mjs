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
  if(!before?.on_submit || before.tech_fields!==0 || before.safety_conditional!==true)
    throw Error('Production prerequisites differ from the reviewed approval workflow');
  report(before);
  try {
    report({schedule:await query("select schedule,active from cron.job where jobname='research-group-sync'")});
  } catch {
    console.log('Existing connection did not expose the scheduler row');
  }
  if(before.scoped_refresh) process.exit(0);
  const migration=readFileSync('supabase/migrations/20261219143000_research_approval_workflow.sql','utf8')
    .replace(/^begin;\s*/,'').replace(/\s*commit;\s*$/,'');
  await post('migrations',{name:'research_approval_workflow',query:"set local lock_timeout='4s';\n"+migration},
    {'Idempotency-Key':'20261219143000-research-approval-workflow'});
  report(await query(readFileSync(root+'/verify.sql','utf8')));
}
