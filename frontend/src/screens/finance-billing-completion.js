import { escapeHtml } from './shared/html.js';
import { COURSE_MEETING_HOURS, courseMeetingHours, coursePriceFromRate, isGefenFundingName } from '../course-hourly-pricing.js';
const esc=value=>escapeHtml(String(value??''));
const key=value=>String(value??'');
const money=value=>Number(value||0).toLocaleString('he-IL',{maximumFractionDigits:2});
const course=row=>String(row?.activity_type||'').toLowerCase()==='course';
const approvedGefenRate=rows=>rows.find(r=>r.gefenFunding&&Number(r.approvedGefenRate)>0)?.approvedGefenRate;
const hasGefenFunding=(a,rows)=>rows.some(r=>r.gefenFunding)||(!rows.length&&String(a.funding||'').split('+').some(isGefenFundingName));
const precise=value=>Number(value).toLocaleString('he-IL',{maximumFractionDigits:8});

// The server resolves approved terms. A quotient is only an offer to the user,
// never a fallback for the rate persisted by either editor.
export function completionDecision(activity, rows=[]) {
  const facts=activity.completionEvidence || rows.find(r=>r.completionEvidence)?.completionEvidence || {};
  const sessions=Number(activity.sessions || facts.sessions);
  const price=Number(activity.price);
  const gefen=rows.find(r=>r.gefenFunding);
  const hours=sessions*courseMeetingHours(activity.meeting_hours ?? activity.course_meeting_hours);
  const stored=activity.course_hourly_rate ?? activity.rate;
  const order=approvedGefenRate(rows) ?? activity.approved_order_rate;
  const contract=(activity.course_hourly_rate_source ?? activity.rate_source)==='finance_contract'
    || (activity.rate!=null && !activity.rate_source);
  const rate=(contract && Number(stored)>0 ? stored : order) ?? stored ?? facts.resolvedRate;
  const result={sessions,rate,issues:[]};
  const conflict=detail=>result.issues.push('בירור — '+detail);
  if (facts.previousAmount>0) {
    conflict('חיוב קודם למממן שאינו בחלוקה הנוכחית: '+(facts.previousFunding||'ללא שיוך')+' '+money(facts.previousAmount)+' ₪. מימון נוכחי: '+(activity.funding||'ללא שיוך')+' '+money(price)+' ₪');
    return result;
  }
  const limit=rows.find(r=>r.balanceCharge!=null);
  if (limit) {
    const diff=Number(limit.balanceCharge)-Number(limit.balanceLimit);
    conflict('תעריף לחיוב '+precise(rate ?? limit.hourlyRate)+' ₪'+(order?' · הזמנה '+precise(order)+' ₪':'')+
      (facts.previousRate?' · חשבון קודם '+precise(facts.previousRate)+' ₪':'')+
      ' · חויבו '+money(limit.billedAmount)+' ₪ · יתרת מימון '+money(limit.fullFundingAmount)+' ₪ · '+
      (diff>0?'ביצוע '+money(limit.balanceCharge)+' ₪ מול תקרה מצטברת זמינה '+money(limit.balanceLimit)+' ₪ (פער '+money(diff)+' ₪)':'שעות או תעריף לא תקינים'));
    return result;
  }
  if (!course(activity)||!gefen||rate>0||!(price>0)||!(sessions>0&&sessions<=35&&Number.isInteger(sessions))) return result;
  const parts=[...new Map(rows.filter(r=>r.fundingSourceId).map(r=>[r.fundingSourceId,r])).values()];
  const amount=Number(gefen.fundingAmount ?? (parts.length===1?price:null));
  if (!gefen.fundingSourceId || (parts.length===1 && Math.abs(amount-price)>0.005))return result;
  if (!(amount>0)||parts.length>1 && (parts.some(r=>!(r.fundingAmount>0))||
      Math.abs(parts.reduce((sum,r)=>sum+Number(r.fundingAmount),0)-price)>0.005)) return result;
  const proposalHours=Number(facts.proposalHours || activity.course_proposal_hours);
  const basis=facts.proposalVerified && proposalHours>0 ? proposalHours : hours;
  const suggestion=Number((amount/basis).toFixed(8));
  if (facts.proposalVerified===false && !facts.schoolMismatch)conflict('יש לאמת את שיוך ההצעה ואת תוקפה לפני שימוש בתעריף');
  if (facts.schoolMismatch) conflict('המוסד בהצעה שונה מהמוסד בפעילות');
  if (facts.proposalSessions && Number(facts.proposalSessions)!==sessions)
    conflict('בהצעה '+facts.proposalSessions+' מפגשים, בפעילות '+sessions);
  if (proposalHours>0 && proposalHours!==hours) {
    conflict('בהצעה '+precise(proposalHours)+' שעות'+(facts.proposalRate?' × '+precise(facts.proposalRate)+' ₪':'')+
      (proposalHours*0.75===hours?' (אם אלו שעות לימוד של 45 דקות הן שקולות ל־'+precise(hours)+' שעות שעון)':'')+
      ', בפעילות '+precise(hours)+' שעות גפ״ן של 60 דקות'+
      (facts.proposalVerified && !facts.proposalRate?' · חישוב לפי ההצעה '+money(suggestion)+' ₪ לשעה':''));
  }
  if (facts.proposalPrice>0 && Math.abs(facts.proposalPrice-price)>0.005)
    conflict('מחיר יחידה בהצעה '+money(facts.proposalPrice)+' ₪ מול '+money(price)+' ₪ בפעילות');
  if (facts.proposalRate>0 && Math.abs(facts.proposalRate-suggestion)>0.005 && proposalHours===hours)
    conflict('בהצעה '+precise(facts.proposalRate)+' ₪ לשעה מול '+money(suggestion)+' ₪ לפי חלק גפ״ן '+money(amount)+' ₪');
  if (!result.issues.length && suggestion>0) {
    result.suggestion=suggestion;
    result.issues.push('לאישור — '+money(suggestion)+' ₪ לשעה לפי '+money(amount)+' ₪'+(parts.length>1?' בחלק גפ״ן בלבד':'')+' / '+precise(basis)+' שעות');
  }
  return result;
}

function editorDecision(editor) {
  const rows=(editor.allocations||[]).map(f=>({fundingSourceId:f.id,fundingAmount:f.amount,gefenFunding:isGefenFundingName(f.name)}));
  return completionDecision(editor, rows);
}
// School identity is independent of the paying entity and its customer number.
export function financeActivitySchoolIdentity(data, row = {}, activity = null) {
  const a=activity || (data.collectionActivities||[]).find(a=>key(a.row_id)===key(row.activityRowId));
  const schoolId=key(a?.school_id ?? row.financeSchoolId);
  const school=schoolId ? (data.transactionContext?.schools||[]).find(s=>key(s.id)===schoolId) : null;
  return {
    name:a?.school || school?.school_name || row.schoolName || row.customerName || '—',
    symbol:school?.semel_mosad || a?.semel_mosad || (row.gefenFunding===true ? row.institutionSymbol : '') || '—',
    authority:a?.authority || school?.authority || row.authorityName || row.authority || '—'
  };
}
// Completion is a finance task list, not the scheduling or collection queue.
const cancelledActivity=a=>['נמחק','בוטל','מבוטל','deleted','cancelled','canceled'].includes(String(a.status||'').trim().toLowerCase());
const financialAdjustment=r=>Number(r.financialAdjustment||0)!==0 || /חיוב הקיים חורג|הפרש לאחר חיוב מלא/.test(String(r.blockedReason||''));
const fullyBilled=r=>r.fundingAmount!=null&&r.billedAmount!=null&&Number(r.fundingAmount)>0&&Number(r.billedAmount)>=Number(r.fundingAmount)&&!financialAdjustment(r);
const financeRelevantRow=(r,mode)=>mode==='editable'||r.gefenFunding===(mode==='automatic')||!r.fundingSourceId;
export function financeIncompleteBillingActivities(data,mode='editable') {
  const rows=data.transactionContext?.billingRows||[];
  return (data.collectionActivities||[]).filter(a=>financeBillingMissingReasons(a,rows,mode).length>0);
}
export function financeBillingMissingReasons(activity, billingRows=[], mode='editable') {
  if(cancelledActivity(activity))return [];
  const all=billingRows.filter(r=>key(r.activityRowId)===key(activity.row_id));
  const matches=all.filter(r=>!r.manualDisplayOnly&&financeRelevantRow(r,mode)&&!fullyBilled(r));
  if(all.length&&!matches.length)return [];
  if(!all.length&&mode!=='editable'&&(mode==='automatic')!==isGefenFundingName(activity.funding))return [];
  // An unpriced tour has no billing rows until its price is agreed.
  if(!all.length&&String(activity.activity_type||'').toLowerCase()==='tour'&&!(Number(activity.price)>0))return [];
  const reasons=new Set();
  const add=reason=>{if(reason)reasons.add(reason);};
  const decision=completionDecision(activity,all);
  const needsRate=course(activity)&&mode!=='manual'&&hasGefenFunding(activity,matches)&&!(decision.rate>0);
  if (decision.issues.length && (needsRate || all.some(r=>r.balanceCharge!=null || r.completionEvidence?.previousAmount>0))) {
    decision.issues.forEach(add);
  } else if(needsRate && Number(activity.price)>0) add('חסר — מחיר שעתי לגפ״ן');
  if(course(activity)&&mode!=='manual'&&hasGefenFunding(activity,matches)&&
      (!Number.isInteger(decision.sessions)||decision.sessions<1||decision.sessions>35))add('חסר — מספר מפגשים');
  if(!(Number(activity.price)>0))add('חסר — מחיר כולל');
  if(matches.some(r=>!r.fundingSourceId))add('חסר — שיוך מממן תקין');
  for(const row of matches){
    const reason=String(row.blockedReason||'').replace(/^billing_blocked:/,'').trim();
    if(!reason||['waiting_three_meetings','waiting_four_meetings'].includes(row.eligibilityStatus)||['הפקה בתהליך','חלק המממן חויב במלואו','חסרים מועדי מפגשים מתוכננים','ממתין להשלמת שלושה מפגשים'].includes(reason))continue;
    if(/חסר מחיר שעתי|חסר מחיר כולל|מחיר פעילות אינו תקין/.test(reason))continue;
    if(!row.fundingSourceId&&/מימון/.test(reason))continue;
    if(row.balanceCharge!=null || row.eligibilityStatus==='previous_payer')continue;
    if(/חסר מספר מפגשים|מספר מפגשים לא תקין|מספר המפגשים אינו תואם לתכנון/.test(reason)){
      if (!decision.sessions) add('חסר — מספר מפגשים');
      else add('בירור — '+decision.sessions+' מפגשים בתכנון מול '+(row.scheduledCount??'מספר שונה של')+' מועדים');
      continue;
    }
    if(reason==='לחיוב חלקי נדרשים לפחות ארבעה מפגשים זכאים')continue;
    if(reason==='נדרשת בדיקת יתרת המימון' && Number(row.fundingAmount)>0 && row.billedAmount!=null){
      add('בדיקת יתרה מול חיובים קודמים · חויבו '+money(row.billedAmount)+' ₪ מתוך '+money(row.fundingAmount)+' ₪');
      continue;
    }
    add(reason);
  }
  return [...reasons];
}
export function financeBillingCompletionHtml(data,mode='editable') {
  if(!data.financeCanComplete||data.collectionError)return '';
  if(data.billingPreviewError)return '<p role="alert">'+esc(data.billingPreviewError)+'</p>';
  if(data.collectionLoading||data.billingPreviewLoading)return '<p class="ds-empty-state">טוען פעילויות…</p>';
  const incomplete=financeIncompleteBillingActivities(data,mode).slice().sort((a,b)=>
    String(a.authority||'').localeCompare(String(b.authority||''),'he')||
    String(a.school||'').localeCompare(String(b.school||''),'he')||
    String(a.activity_name||'').localeCompare(String(b.activity_name||''),'he'));
  const editor=data.billingCompletion;
  const rows=data.transactionContext?.billingRows||[];
  const visibleIds=new Set(incomplete.map(a=>key(a.row_id)));
  const missing='<span style="color:var(--ds-text-muted,#64748b)">חסר</span>';
  const value=v=>v==null||v===''||Number(v)===0?missing:esc(v);
  const price=v=>Number(v)>0?esc(money(v))+' ₪':missing;
  const list=incomplete.map(a=>{
    const reasons=financeBillingMissingReasons(a,rows,mode);
    const active=key(editor?.row_id)===key(a.row_id);
    const activityRows=rows.filter(r=>key(r.activityRowId)===key(a.row_id));
    const decision=completionDecision(a,activityRows);
    const funding=a.funding||[...new Set(rows.filter(r=>key(r.activityRowId)===key(a.row_id)&&r.fundingSourceId).map(r=>r.funding).filter(Boolean))].join(' + ');
    const identity=financeActivitySchoolIdentity(data,activityRows[0],a);
    const group=[a.id && 'פעילות '+a.id,a.grade,a.class_group].filter(Boolean).join(' · ');
    const searchText=[group,identity.name,identity.symbol,identity.authority,a.activity_name,a.activity_no,funding,...reasons].join(' ').toLowerCase();
    return '<tr data-finance-completion-row data-completion-search-text="'+esc(searchText)+'"'+(active?' data-completion-selected="true"':'')+'><td><strong>'+esc(identity.name)+'</strong></td><td>'+esc(identity.symbol)+'</td><td>'+esc(identity.authority)+'</td><td><strong>'+esc(a.activity_name||'—')+'</strong>'+(group?'<small style="display:block">'+esc(group)+'</small>':'')+(a.activity_no?'<small style="display:block;color:var(--ds-text-muted,#64748b)">'+esc(a.activity_no)+'</small>':'')+'</td><td>'+esc(funding||'חסר')+'</td><td>'+ (course(a)?value(decision.sessions):'—')+'</td><td>'+(course(a)&&hasGefenFunding(a,activityRows)?decision.rate>0?esc(precise(decision.rate))+' ₪':'—':'—')+'</td><td>'+price(a.price)+'</td><td style="white-space:normal"><div style="display:grid;gap:3px">'+(reasons.length?reasons:['נדרשת השלמת נתוני חיוב']).map(reason=>'<span>'+esc(reason)+'</span>').join('')+'</div></td><td><button type="button" class="ds-btn ds-btn--sm '+(active?'ds-btn--ghost':'ds-btn--primary')+'" data-finance-complete-open="'+esc(a.row_id)+'">'+(active?'פתוח':'השלמה')+'</button></td></tr>'+(active?'<tr data-finance-completion-inline><td colspan="10" style="white-space:normal;padding:8px 0">'+financeBillingCompletionEditorHtml(editor)+'</td></tr>':'');
  }).join('');
  const outsideEditor=editor&&!visibleIds.has(key(editor.row_id))?financeBillingCompletionEditorHtml(editor):'';
  return '<section data-finance-completion-section dir="rtl"><div class="ds-fin-collect-toolbar" style="align-items:end;justify-content:space-between"><div><h3 style="margin:0">פעילויות להשלמת פרטים</h3><small style="color:var(--ds-text-muted,#64748b)" data-finance-completion-count>'+incomplete.length+' פעילויות</small></div><label>חיפוש<input class="ds-input" type="search" data-finance-completion-search value="'+esc(data.billingCompletionSearch||'')+'" placeholder="מוסד, סמל, רשות, פעילות או חוסר"></label></div>'+outsideEditor+(incomplete.length?'<div class="ds-table-wrap"><table class="ds-table" dir="rtl"><thead><tr><th>מוסד</th><th>סמל מוסד</th><th>רשות</th><th>פעילות</th><th>מימון</th><th>מפגשים</th><th>מחיר לשעה (גפ״ן)</th><th>מחיר כולל</th><th>מה חסר / נדרש בירור</th><th></th></tr></thead><tbody>'+list+'</tbody></table></div><p class="ds-empty-state" data-finance-completion-no-results hidden>לא נמצאו פעילויות מתאימות.</p>':'<p class="ds-empty-state">אין פעילויות עם פרטים חסרים להשלמה.</p>')+'</section>';
}
export function syncCompletionSearch(root,query='') {
  const section=root?.querySelector('[data-finance-completion-section]');
  if(!section)return;
  const terms=String(query||'').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const rows=[...section.querySelectorAll('[data-finance-completion-row]')];
  let visible=0;
  for(const row of rows){
    const matches=row.dataset.completionSelected==='true'||terms.every(t=>(row.dataset.completionSearchText||'').includes(t));
    row.hidden=!matches;
    if(matches)visible++;
  }
  const count=section.querySelector('[data-finance-completion-count]');
  if(count)count.textContent=visible===rows.length?rows.length+' פעילויות':visible+' מתוך '+rows.length+' פעילויות';
  const empty=section.querySelector('[data-finance-completion-no-results]');
  if(empty)empty.hidden=visible!==0;
}
export function activityBillingLabel(editor, activity = null) {
  return [editor?.name || activity?.activity_name, editor?.grade || activity?.grade, editor?.class_group || activity?.class_group].filter(Boolean).join(' · ') || editor?.row_id || '—';
}
export function financeBillingCompletionEditorHtml(editor) {
  const e=editor;
  const field=(label,name,value,type='text',attrs='')=>'<label class="ds-fin-collect-search"><span>'+esc(label)+'</span><input class="ds-input" name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+attrs+'></label>';
  const allocations=new Map((e.allocations||[]).map(x=>[key(x.id),x.amount]));
  const hasGefen=(e.allocations||[]).some(a=>isGefenFundingName(a.name))||isGefenFundingName(e.funding);
  const decision=editorDecision(e);
  const defaultRate=hasGefen ? decision.rate??'' : '';
  const diagnostic=decision.issues.map(issue=>'<p>'+esc(issue)+'</p>').join('');
  const useRate=decision.suggestion?'<button type="button" class="ds-btn ds-btn--sm" data-accept-rate="'+esc(decision.suggestion)+'">אישור התעריף המוצע</button>':'';
  const meetingHours=courseMeetingHours(e.meeting_hours ?? e.course_meeting_hours ?? COURSE_MEETING_HOURS);
  const dates=Array.from({length:Math.min(35,Math.max(1,decision.sessions||1))},(_,i)=>'date_'+(i+1));
  return '<section class="ds-fin-payer" style="padding:16px" data-finance-completion-editor><h3>השלמת נתוני חיוב — '+esc(activityBillingLabel(e))+' · '+esc(e.school)+'</h3><p>יש להשלים את הפרטים החסרים ולשמור. אין הפקה או שליחה בעת השמירה.</p>'+diagnostic+'<form data-finance-completion-form data-activity-id="'+esc(e.row_id)+'">'+useRate+'<div style="display:flex;flex-wrap:wrap;gap:12px">'+(course(e)?field('מספר מפגשים','sessions',decision.sessions||'','number','min="1" max="35" step="1" required')+field('שעות לחיוב למפגש','meeting_hours',meetingHours,'number','min="0.25" max="8" step="0.25" required')+ '<span data-completion-gefen-rate>'+field('מחיר לשעה בגפ״ן (₪)','rate',defaultRate,'number','min="0.01" max="1000000" step="any"')+'</span>':'')+field('מחיר כולל מוסכם (₪)','price',e.price,'number','min="1" step="1" required')+field('סמל מוסד (אם חסר)','school_symbol',e.school_symbol,'number',e.school_symbol?'readonly':'min="1" step="1"')+field('מספר תוכנית גפ״ן (אם חסר)','program_code',e.activity_no||e.gefen_number,'text',/^\d+$/.test(String(e.activity_no||''))?'readonly':'')+field('שעת התחלה (אם חסרה)','start_time',e.start_time,'time',e.start_time?'readonly':'')+field('שעת סיום (אם חסרה)','end_time',e.end_time,'time',e.end_time?'readonly':'')+field('מייל איש קשר (אם חסר)','contact_email',e.contact_email,'email',e.contact_email?'readonly':'')+'</div>'+(course(e)?'<p data-completion-gefen-calculation>מחיר לפי שעות לחיוב למפגש: <strong data-finance-completion-calculated>—</strong> · <button type="button" class="ds-btn ds-btn--sm" data-finance-completion-calculate>השתמש במחיר המחושב</button></p>'+(e.proposal_rate?'<p>תעריף בהצעה: '+esc(e.proposal_rate)+' ₪ לשעה'+(e.proposal_hours?' · '+esc(e.proposal_hours)+' שעות בהצעה':'')+'</p>':'')+(e.approved_order_rate!=null?'<p>תעריף מקורי בהזמנת גפ״ן: '+esc(e.approved_order_rate)+' ₪ לשעה (לתיעוד בלבד)</p>':(e.order_rate?'<p>תעריף בהזמנת גפ״ן: '+esc(e.order_rate)+' ₪ לשעה</p>':'')):'')+'<h4>חלוקת מימון (סכום כולל לכל מממן)</h4><div style="display:grid;gap:6px;max-height:280px;overflow:auto">'+(e.funding_options||[]).map(f=>'<label style="display:grid;grid-template-columns:auto 1fr minmax(100px,140px);gap:8px;align-items:center"><input type="checkbox" data-completion-funder="'+esc(f.id)+'" data-completion-gefen="'+String(isGefenFundingName(f.name))+'" '+(allocations.has(key(f.id))?'checked':'')+'><span>'+esc(f.name)+'</span><input type="number" min="0.01" step="0.01" class="ds-input" data-completion-amount="'+esc(f.id)+'" value="'+esc(allocations.get(key(f.id))??'')+'" placeholder="₪"></label>').join('')+'</div><p>סכום המימון: <strong data-finance-completion-funding-total>—</strong></p><details><summary>השלמת מועדי מפגשים חסרים</summary><div data-finance-completion-dates style="display:flex;flex-wrap:wrap;gap:8px">'+Array.from({length:35},(_,i)=>{const name='date_'+(i+1);const value=e.dates?.[name]||'';return '<div data-completion-date-index="'+(i+1)+'" '+(i+1>dates.length?'hidden':'')+'>'+field('מפגש '+(i+1),name,value,'date',value?'readonly':'')+'</div>';}).join('')+'</div></details>'+(e.has_prior?'<p data-prior-invoice>קיימים חשבונות קודמים; שינוי מחיר כולל או חלוקת מימון ייחסם. תעריף שעתי ושעות לחיוב למפגש מעודכנים ישמשו בחשבונות הבאים בלבד.</p>':'')+'<div style="display:flex;gap:8px;margin-top:12px"><button type="button" class="ds-btn ds-btn--primary" data-finance-complete-save>שמור ורענן זכאות</button><button type="button" class="ds-btn" data-finance-complete-cancel>ביטול</button></div></form></section>';
}
export function financeGefenAccountEditModalHtml(edit, data = {}) {
  if(!edit?.activities?.length)return '';
  const title=edit.title||'עריכת פרטים';
  const rows=edit.activities.map(editor=>{
    const activity=(data.collectionActivities||[]).find(a=>key(a.row_id)===key(editor.row_id));
    const label=activityBillingLabel(editor,activity);
    const hasGefen=(editor.allocations||[]).some(a=>isGefenFundingName(a.name))||isGefenFundingName(editor.funding);
    const rate=hasGefen ? editorDecision(editor).rate??'' : '';
    const priceLocked=Boolean(editor.has_prior);
    const allocations=(editor.allocations||[]).filter(a=>a.id);
    const fundingHtml=allocations.length?`<div class="ds-fin-account-edit__funding" data-account-edit-funding="${esc(editor.row_id)}">${allocations.map(a=>`<label><span>${esc(a.name||'מממן')}</span><input class="ds-input" type="number" min="0.01" step="0.01" data-account-edit-amount="${esc(a.id)}" value="${esc(a.amount??'')}"${priceLocked?' readonly':''}></label>`).join('')}</div>`:'';
    return `<tr data-account-edit-row="${esc(editor.row_id)}"><td><strong>${esc(label)}</strong>${editor.approved_order_rate!=null?`<small>מקור הזמנה: ${esc(money(editor.approved_order_rate))} ₪</small>`:''}${fundingHtml}<input type="hidden" name="sessions" value="${esc(editor.sessions||editor.completionEvidence?.sessions||'')}"><input type="hidden" name="updated_at" value="${esc(editor.updated_at||'')}"></td><td>${course(editor)?`<input class="ds-input" name="rate" type="number" min="0.01" max="1000000" step="any" value="${esc(rate)}" required aria-label="מחיר לשעה · ${esc(label)}">`:'—'}</td><td><input class="ds-input" name="price" type="number" min="1" step="1" value="${esc(editor.price??'')}" required${priceLocked?' readonly':''} aria-label="מחיר כולל · ${esc(label)}"></td></tr>`;
  }).join('');
  return `<div data-finance-account-edit-overlay class="ds-fin-account-edit-overlay" dir="rtl">
    <section role="dialog" aria-modal="true" aria-labelledby="finance-account-edit-title" class="ds-fin-account-edit-dialog" data-finance-account-edit-dialog data-account-key="${esc(edit.accountKey||'')}">
      <header class="ds-fin-account-edit__head"><h2 id="finance-account-edit-title">עריכת פרטים – ${esc(title)}</h2><button type="button" class="ds-fin-account-edit__close" data-finance-account-edit-cancel aria-label="סגירה">×</button></header>
      <form data-finance-account-edit-form>
        <div class="ds-table-wrap"><table class="ds-table ds-fin-account-edit-table" dir="rtl"><thead><tr><th>פעילות / קבוצה</th><th>מחיר לשעה</th><th>מחיר כולל מוסכם</th></tr></thead><tbody>${rows}</tbody></table></div>
        ${edit.error?`<p class="ds-fin-account-edit__error" role="alert" data-account-edit-error>${esc(edit.error)}</p>`:'<p class="ds-fin-account-edit__error" role="alert" data-account-edit-error hidden></p>'}
        <div class="ds-fin-account-edit__actions"><button type="button" class="ds-btn" data-finance-account-edit-cancel>ביטול</button><button type="button" class="ds-btn ds-btn--primary" data-finance-account-edit-save${data.financeBusy?' disabled':''}>שמירת שינויים</button></div>
      </form>
    </section>
  </div>`;
}
export function accountEditPayloads(form, editors = []) {
  const rows=[...form.querySelectorAll('[data-account-edit-row]')];
  return editors.map(editor=>{
    const row=rows.find(el=>key(el.dataset.accountEditRow)===key(editor.row_id));
    if(!row)throw Error('חסרים נתוני פעילות בטופס');
    const get=name=>row.querySelector(`[name="${name}"]`)?.value??'';
    const amounts=[...row.querySelectorAll('[data-account-edit-amount]')];
    const allocations=(editor.allocations||[]).filter(a=>a.id).map(a=>{
      const amountInput=amounts.find(el=>key(el.dataset.accountEditAmount)===key(a.id));
      return {id:a.id,amount:amountInput?.value??a.amount??''};
    });
    if(!allocations.length)throw Error('חסרה חלוקת מימון לפעילות '+activityBillingLabel(editor));
    return {
      activity_id:editor.row_id,
      data:{
        updated_at:get('updated_at')||editor.updated_at,
        price:get('price'),
        sessions:get('sessions')||editor.sessions,
        rate:course(editor)?get('rate'):'',
        meeting_hours:course(editor)?(get('meeting_hours')||editor.meeting_hours||COURSE_MEETING_HOURS):'',
        school_symbol:editor.school_symbol??'',
        program_code:editor.activity_no||editor.gefen_number||'',
        start_time:editor.start_time||'',
        end_time:editor.end_time||'',
        contact_email:editor.contact_email||'',
        allocations,
        dates:{}
      }
    };
  });
}
export function completionPayload(form,editor) {
  const get=name=>form.elements.namedItem(name)?.value??'';
  const allocations=[...form.querySelectorAll('[data-completion-funder]:checked')].map(box=>{
    const id=box.dataset.completionFunder;
    return {id,amount:[...form.querySelectorAll('[data-completion-amount]')].find(x=>x.dataset.completionAmount===id)?.value||''};
  });
  const dates={};for(let i=1;i<=35;i++){const name='date_'+i;if(get(name)&&!editor.dates?.[name])dates[name]=get(name);}
  return {updated_at:editor.updated_at,price:get('price'),sessions:get('sessions'),rate:get('rate'),meeting_hours:get('meeting_hours')||editor.meeting_hours||COURSE_MEETING_HOURS,school_symbol:get('school_symbol'),program_code:get('program_code'),start_time:get('start_time'),end_time:get('end_time'),contact_email:get('contact_email'),allocations,dates};
}
export function syncCompletionForm(form,calculate=false) {
  if(!form)return;
  const get=name=>form.elements.namedItem(name);
  const gefenSelected=Boolean(form.querySelector('[data-completion-funder][data-completion-gefen="true"]:checked'));
  const rateField=get('rate');if(rateField){rateField.required=gefenSelected;rateField.disabled=!gefenSelected;}
  const rateWrapper=form.querySelector('[data-completion-gefen-rate]');if(rateWrapper)rateWrapper.hidden=!gefenSelected;
  const calculation=form.querySelector('[data-completion-gefen-calculation]');if(calculation)calculation.hidden=!gefenSelected||form.querySelectorAll('[data-completion-funder]:checked').length!==1;
  const sessions=Number(get('sessions')?.value||0),rate=Number(rateField?.value||0);
  const meetingHours=courseMeetingHours(get('meeting_hours')?.value);
  const total=coursePriceFromRate(rate,sessions,meetingHours);
  const calc=form.querySelector('[data-finance-completion-calculated]');
  if(calc)calc.textContent=total>0?money(total)+' ₪':'—';
  const useRate=form.querySelector('[data-accept-rate]');
  if(useRate && !useRate.dataset.basis)useRate.dataset.basis=JSON.stringify([sessions,meetingHours,get('price').value]);
  if(useRate && (useRate.dataset.basis!==JSON.stringify([sessions,meetingHours,get('price').value]) || rate>0))useRate.remove();
  const useTotal=form.querySelector('[data-finance-completion-calculate]');
  if(useTotal)useTotal.hidden=Number(get('price')?.value)>0;
  if(calculate&&Number(get('price')?.value)>0)return;
  if(calculate&&total>0){
    if(Math.abs(total-Math.round(total))>0.01&&!window.confirm('המחיר המחושב כולל אגורות. מחיר הפעילות נשמר בשקלים שלמים. לעגל לשקל הקרוב?'))return;
    get('price').value=String(Math.round(total));
  }
  const checked=[...form.querySelectorAll('[data-completion-funder]:checked')];
  const single=checked.length===1 && !form.querySelector('[data-prior-invoice]');
  for(const amount of form.querySelectorAll('[data-completion-amount]')){
    const inferred=amount.dataset.inferred===amount.value;
    const selected=single && amount.dataset.completionAmount===checked[0].dataset.completionFunder;
    if(inferred)amount.value='';
    delete amount.dataset.inferred;
    if(selected && amount.value==='' && Number(get('price').value)>0){
      amount.value=get('price').value;
      amount.dataset.inferred=amount.value;
    }
  }
  const funding=checked.reduce((sum,box)=>sum+Number([...form.querySelectorAll('[data-completion-amount]')].find(x=>x.dataset.completionAmount===box.dataset.completionFunder)?.value||0),0);
  const fundingTotal=form.querySelector('[data-finance-completion-funding-total]');
  if(fundingTotal){
    const difference=Math.round((Number(get('price')?.value)-funding)*100)/100;
    const detail=!checked.length?' · יש לבחור גורם מימון':difference>0?' · נותר לשייך '+money(difference)+' ₪':
      difference<0?' · חריגה של '+money(-difference)+' ₪':'';
    fundingTotal.textContent=money(funding)+' ₪'+detail;
  }
  for(const field of form.querySelectorAll('[data-completion-date-index]'))field.hidden=Number(field.dataset.completionDateIndex)>Math.min(35,Math.max(1,sessions||1));
}
