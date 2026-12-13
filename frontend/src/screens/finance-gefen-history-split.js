import {escapeHtml as e} from './shared/html.js';
const cents=v=>{const s=String(v??'');if(!/^\d+(\.\d{1,2})?$/.test(s))throw Error('invalid_split_amount');const [a,b='']=s.split('.');const n=Number(a)*100+Number(b.padEnd(2,'0'));if(!Number.isSafeInteger(n))throw Error('invalid_split_amount');return n;};
const money=n=>(n/100).toLocaleString('he-IL',{minimumFractionDigits:2,maximumFractionDigits:2})+' ₪';
export function historicalGefenSplit(account){
 if(!account||account.deleted_at||!['issued','mail_draft_ready','sent'].includes(account.document_status))return null;
 const lines=account.finance_transaction_account_lines||[];
 if(!lines.length||lines.some(l=>!String(l.funding_snapshot||'').replace(/["׳״']/g,'').includes('גפן')))return null;
 const groups=new Map();
 for(const line of lines){
  const code=String(line.gefen_number_snapshot||'').trim();
  if(!/^\d+$/.test(code))return null;
  const program=code==='3604'?'52279':code;
  if(!groups.has(program))groups.set(program,{program,amount:0,lines:[]});
  const g=groups.get(program);g.amount+=cents(line.amount);g.lines.push(line);
 }
 if(groups.size<2)return null;
 const total=cents(account.total_amount),parts=[...groups.values()].sort((a,b)=>a.program.localeCompare(b.program));
 if(parts.reduce((s,p)=>s+p.amount,0)!==total)throw Error('split_total_mismatch');
 return {total,parts,paid:account.collection_status!=='awaiting_payment'};
}
export function historicalGefenSplitHtml(account){
 try{
 const p=historicalGefenSplit(account);if(!p)return '';
 return `<details class="ds-fin-payer"><summary>תצוגה מקדימה – פיצול לפי תוכניות גפ״ן</summary><p>חשבון מקורי: ${e(account.transaction_account_number)} · ${e(money(p.total))}</p><table class="ds-table"><thead><tr><th>תוכנית</th><th>שורות חיוב</th><th>סכום חלופי</th></tr></thead><tbody>${p.parts.map(g=>`<tr><td>${e(g.program)}</td><td>${g.lines.map(l=>e(l.activity_name_snapshot)).join('<br>')}</td><td>${e(money(g.amount))}</td></tr>`).join('')}</tbody></table><p>סה״כ לאחר פיצול: ${e(money(p.total))} · פער: 0.00 ₪</p>${p.paid?'<p>חשבון עם תקבולים – נדרש אישור כספים ושיוך מבוקר.</p>':''}<p>תצוגה בלבד; לא הופקו או בוטלו מסמכים.</p></details>`;
 }catch{return '<p role="alert">לא ניתן להציג פיצול: נדרשת בדיקת התאמה כספית.</p>';}
}
