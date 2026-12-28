import { escapeHtml } from './shared/html.js';
import { COURSE_MEETING_HOURS, courseMeetingHours, coursePriceFromRate, defaultGefenCourseRate, isGefenFundingName } from '../course-hourly-pricing.js';
const esc=value=>escapeHtml(String(value??''));
const key=value=>String(value??'');
const money=value=>Number(value||0).toLocaleString('he-IL',{maximumFractionDigits:2});
const course=row=>String(row?.activity_type||'').toLowerCase()==='course';
const approvedGefenRate=rows=>rows.find(r=>r.gefenFunding&&Number(r.approvedGefenRate)>0)?.approvedGefenRate;
const hasGefenFunding=(a,rows)=>rows.some(r=>r.gefenFunding)||(!rows.length&&String(a.funding||'').split('+').some(isGefenFundingName));
const missingCourseRate=(a,rows,mode='editable')=>mode!=='manual'&&hasGefenFunding(a,rows)&&!Number(a.course_hourly_rate)&&!approvedGefenRate(rows);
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
// The billing engine can recover a missing plan from the numbered dates.
// Do not infer a contract from a partial schedule or conflicting payer rows.
function sessionCount(a,rows) {
  if(key(a.sessions).trim()) return Number(a.sessions);
  const counts=new Set(rows.map(r=>Number(r.plannedCount)));
  const [count]=counts;
  if(counts.size===1 && Number.isInteger(count) && count>=1 && count<=35 &&
    rows.every(r=>Number(r.scheduledCount)===count)) return count;
  return 0;
}

function calculatedRate(a,rows) {
  const gefen=rows.filter(r=>r.gefenFunding);
  const rates=new Set(gefen.map(r=>Number(r.hourlyRate)));
  const [rate]=rates;
  return !Number(a.course_hourly_rate) && !approvedGefenRate(gefen) &&
    rates.size===1 && Number.isFinite(rate) && rate>0 ? rate : null;
}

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
  if(course(activity)){
    if(missingCourseRate(activity,matches,mode))add('מחיר שעתי לגפ״ן');
    const sessions=sessionCount(activity,all);
    if(mode!=='manual'&&hasGefenFunding(activity,matches)&&(!Number.isInteger(sessions)||sessions<1||sessions>35))add('מספר מפגשים');
  }
  if(!(Number(activity.price)>0))add('מחיר כולל');
  for(const row of matches){
    const reason=String(row.blockedReason||'').replace(/^billing_blocked:/,'').trim();
    if(!reason||['waiting_three_meetings','waiting_four_meetings'].includes(row.eligibilityStatus)||['הפקה בתהליך','חלק המממן חויב במלואו','חסרים מועדי מפגשים מתוכננים','ממתין להשלמת שלושה מפגשים'].includes(reason))continue;
    if(/חסר מחיר שעתי/.test(reason)){if(row.gefenFunding&&!Number(row.approvedGefenRate)&&!Number(activity.course_hourly_rate))add('מחיר שעתי לגפ״ן');continue;}
    if(/חסר מספר מפגשים|מספר מפגשים לא תקין|מספר המפגשים אינו תואם לתכנון/.test(reason)){
      const planned=sessionCount(activity,all);
      if(row.gefenFunding&&(!Number.isInteger(planned)||planned<1||planned>35))add('מספר מפגשים');
      continue;
    }
    if(/חסר מחיר כולל/.test(reason)){add('מחיר כולל');continue;}
    if(reason==='מחיר פעילות אינו תקין' && !(Number(activity.price)>0))continue;
    if(reason==='לחיוב חלקי נדרשים לפחות ארבעה מפגשים זכאים')continue;
    if(reason==='חסרה חלוקת מימון תקינה התואמת למחיר הפעילות' && !row.fundingSourceId && !activity.funding){
      add('יש לבחור מממן ולשייך לו סכום');
      continue;
    }
    if(reason==='נדרשת בדיקת יתרת המימון' && Number(row.fundingAmount)>0 && row.billedAmount!=null){
      add('בדיקת יתרה מול חיובים קודמים · חויבו '+money(row.billedAmount)+' ₪ מתוך '+money(row.fundingAmount)+' ₪');
      continue;
    }
    add(reason);
  }
  if(reasons.has('מחיר שעתי לגפ״ן') && calculatedRate(activity,matches)){
    reasons.delete('מחיר שעתי לגפ״ן');
    add('יש לאשר תעריף שעתי לגפ״ן');
  }
  return [...reasons];
}
export function financeBillingCompletionHtml(data,mode='editable') {
  if(!data.financeCanComplete||data.collectionError)return '';
  if(data.collectionLoading)return '<p class="ds-empty-state">טוען פעילויות…</p>';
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
    const orderRate=approvedGefenRate(activityRows);
    const funding=a.funding||[...new Set(rows.filter(r=>key(r.activityRowId)===key(a.row_id)&&r.fundingSourceId).map(r=>r.funding).filter(Boolean))].join(' + ');
    const identity=financeActivitySchoolIdentity(data,activityRows[0],a);
    const group=[a.id && 'פעילות '+a.id,a.grade,a.class_group].filter(Boolean).join(' · ');
    const estimate=calculatedRate(a,activityRows);
    const rateCell=estimate?price(estimate)+'<small style="display:block">מחושב · לא מאושר</small>':price(orderRate??a.course_hourly_rate);
    const searchText=[group,identity.name,identity.symbol,identity.authority,a.activity_name,a.activity_no,funding,...reasons].join(' ').toLowerCase();
    return '<tr data-finance-completion-row data-completion-search-text="'+esc(searchText)+'"'+(active?' data-completion-selected="true"':'')+'><td><strong>'+esc(identity.name)+'</strong></td><td>'+esc(identity.symbol)+'</td><td>'+esc(identity.authority)+'</td><td><strong>'+esc(a.activity_name||'—')+'</strong><small style="display:block">'+esc(group)+'</small>'+(a.activity_no?'<small style="display:block;color:var(--ds-text-muted,#64748b)">'+esc(a.activity_no)+'</small>':'')+'</td><td>'+esc(funding||'חסר')+'</td><td>'+ (course(a)?value(sessionCount(a,activityRows)):'—')+'</td><td>'+(course(a)&&hasGefenFunding(a,activityRows)?rateCell:'—')+'</td><td>'+price(a.price)+'</td><td style="white-space:normal"><div style="display:grid;gap:3px">'+(reasons.length?reasons:['נדרשת השלמת נתוני חיוב']).map(reason=>'<span>'+esc(reason)+'</span>').join('')+'</div></td><td><button type="button" class="ds-btn ds-btn--sm '+(active?'ds-btn--ghost':'ds-btn--primary')+'" data-finance-complete-open="'+esc(a.row_id)+'">'+(active?'פתוח':'השלמה')+'</button></td></tr>'+(active?'<tr data-finance-completion-inline><td colspan="10" style="white-space:normal;padding:8px 0">'+financeBillingCompletionEditorHtml(editor,data)+'</td></tr>':'');
  }).join('');
  const outsideEditor=editor&&!visibleIds.has(key(editor.row_id))?financeBillingCompletionEditorHtml(editor,data):'';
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
export function financeBillingCompletionEditorHtml(editor,data={}) {
  const rows=(data.transactionContext?.billingRows||[]).filter(r=>key(r.activityRowId)===key(editor.row_id));
  const e={...editor,sessions:editor.sessions||sessionCount(editor,rows)||''};
  const estimate=calculatedRate({course_hourly_rate:e.rate},rows);
  const suggestion=course(e) && estimate && !e.approved_order_rate && !e.rate && !e.proposal_rate
    ? '<p>תעריף מחושב לפי נתוני החיוב: '+esc(money(estimate))+' ₪ לשעה. יש לוודא התאמה להזמנה. <button type="button" class="ds-btn ds-btn--secondary" data-use-estimate="'+esc(estimate)+'">העתקה לשדה התעריף</button></p>' : '';
  const field=(label,name,value,type='text',attrs='')=>'<label class="ds-fin-collect-search"><span>'+esc(label)+'</span><input class="ds-input" name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+attrs+'></label>';
  const allocations=new Map((e.allocations||[]).map(x=>[key(x.id),x.amount]));
  const hasGefen=(e.allocations||[]).some(a=>isGefenFundingName(a.name))||isGefenFundingName(e.funding);
  const defaultRate=e.rate??e.proposal_rate??(hasGefen&&!suggestion?defaultGefenCourseRate({...e,activity_name:e.name}):null)??'';
  const meetingHours=courseMeetingHours(e.meeting_hours ?? e.course_meeting_hours ?? COURSE_MEETING_HOURS);
  const dates=Array.from({length:Math.min(35,Math.max(1,Number(e.sessions)||1))},(_,i)=>'date_'+(i+1));
  return '<section class="ds-fin-payer" style="padding:16px" data-finance-completion-editor><h3>השלמת נתוני חיוב — '+esc(activityBillingLabel(e))+' · '+esc(e.school)+'</h3>'+suggestion+'<p>יש להשלים את הפרטים החסרים ולשמור. אין הפקה או שליחה בעת השמירה.</p><form data-finance-completion-form data-activity-id="'+esc(e.row_id)+'"><div style="display:flex;flex-wrap:wrap;gap:12px">'+(course(e)?field('מספר מפגשים','sessions',e.sessions,'number','min="1" max="35" step="1" required')+field('שעות לחיוב למפגש','meeting_hours',meetingHours,'number','min="0.25" max="8" step="0.25" required')+ '<span data-completion-gefen-rate>'+field('מחיר לשעה בגפ״ן (₪)','rate',defaultRate,'number','min="0.01" max="1000000" step="any"')+'</span>':'')+field('מחיר כולל מוסכם (₪)','price',e.price,'number','min="1" step="1" required')+field('סמל מוסד (אם חסר)','school_symbol',e.school_symbol,'number',e.school_symbol?'readonly':'min="1" step="1"')+field('מספר תוכנית גפ״ן (אם חסר)','program_code',e.activity_no||e.gefen_number,'text',/^\d+$/.test(String(e.activity_no||''))?'readonly':'')+field('שעת התחלה (אם חסרה)','start_time',e.start_time,'time',e.start_time?'readonly':'')+field('שעת סיום (אם חסרה)','end_time',e.end_time,'time',e.end_time?'readonly':'')+field('מייל איש קשר (אם חסר)','contact_email',e.contact_email,'email',e.contact_email?'readonly':'')+'</div>'+(course(e)?'<p data-completion-gefen-calculation>מחיר לפי שעות לחיוב למפגש: <strong data-finance-completion-calculated>—</strong> · <button type="button" class="ds-btn ds-btn--sm" data-finance-completion-calculate>השתמש במחיר המחושב</button></p>'+(e.proposal_rate?'<p>תעריף בהצעה: '+esc(e.proposal_rate)+' ₪ לשעה'+(e.proposal_hours?' · '+esc(e.proposal_hours)+' שעות בהצעה':'')+'</p>':'')+(e.approved_order_rate!=null?'<p>תעריף מקורי בהזמנת גפ״ן: '+esc(e.approved_order_rate)+' ₪ לשעה (לתיעוד בלבד)</p>':(e.order_rate?'<p>תעריף בהזמנת גפ״ן: '+esc(e.order_rate)+' ₪ לשעה</p>':'')):'')+'<h4>חלוקת מימון (סכום כולל לכל מממן)</h4><div style="display:grid;gap:6px;max-height:280px;overflow:auto">'+(e.funding_options||[]).map(f=>'<label style="display:grid;grid-template-columns:auto 1fr minmax(100px,140px);gap:8px;align-items:center"><input type="checkbox" data-completion-funder="'+esc(f.id)+'" data-completion-gefen="'+String(isGefenFundingName(f.name))+'" '+(allocations.has(key(f.id))?'checked':'')+'><span>'+esc(f.name)+'</span><input type="number" min="0.01" step="0.01" class="ds-input" data-completion-amount="'+esc(f.id)+'" value="'+esc(allocations.get(key(f.id))??'')+'" placeholder="₪"></label>').join('')+'</div><p>סכום המימון: <strong data-finance-completion-funding-total>—</strong></p><details><summary>השלמת מועדי מפגשים חסרים</summary><div data-finance-completion-dates style="display:flex;flex-wrap:wrap;gap:8px">'+Array.from({length:35},(_,i)=>{const name='date_'+(i+1);const value=e.dates?.[name]||'';return '<div data-completion-date-index="'+(i+1)+'" '+(i+1>dates.length?'hidden':'')+'>'+field('מפגש '+(i+1),name,value,'date',value?'readonly':'')+'</div>';}).join('')+'</div></details>'+(e.has_prior?'<p data-prior-invoice>קיימים חשבונות קודמים; שינוי מחיר כולל או חלוקת מימון ייחסם. תעריף שעתי ושעות לחיוב למפגש מעודכנים ישמשו בחשבונות הבאים בלבד.</p>':'')+'<div style="display:flex;gap:8px;margin-top:12px"><button type="button" class="ds-btn ds-btn--primary" data-finance-complete-save>שמור ורענן זכאות</button><button type="button" class="ds-btn" data-finance-complete-cancel>ביטול</button></div></form></section>';
}
export function financeGefenAccountEditModalHtml(edit, data = {}) {
  if(!edit?.activities?.length)return '';
  const title=edit.title||'עריכת פרטים';
  const rows=edit.activities.map(editor=>{
    const activity=(data.collectionActivities||[]).find(a=>key(a.row_id)===key(editor.row_id));
    const label=activityBillingLabel(editor,activity);
    const hasGefen=(editor.allocations||[]).some(a=>isGefenFundingName(a.name))||isGefenFundingName(editor.funding);
    const rate=editor.rate??editor.proposal_rate??(hasGefen&&course(editor)?defaultGefenCourseRate({...editor,activity_name:editor.name}):null)??'';
    const priceLocked=Boolean(editor.has_prior);
    const allocations=(editor.allocations||[]).filter(a=>a.id);
    const fundingHtml=allocations.length?`<div class="ds-fin-account-edit__funding" data-account-edit-funding="${esc(editor.row_id)}">${allocations.map(a=>`<label><span>${esc(a.name||'מממן')}</span><input class="ds-input" type="number" min="0.01" step="0.01" data-account-edit-amount="${esc(a.id)}" value="${esc(a.amount??'')}"${priceLocked?' readonly':''}></label>`).join('')}</div>`:'';
    return `<tr data-account-edit-row="${esc(editor.row_id)}"><td><strong>${esc(label)}</strong>${editor.approved_order_rate!=null?`<small>מקור הזמנה: ${esc(money(editor.approved_order_rate))} ₪</small>`:''}${fundingHtml}<input type="hidden" name="sessions" value="${esc(editor.sessions||'')}"><input type="hidden" name="updated_at" value="${esc(editor.updated_at||'')}"></td><td>${course(editor)?`<input class="ds-input" name="rate" type="number" min="0.01" max="1000000" step="any" value="${esc(rate)}" required aria-label="מחיר לשעה · ${esc(label)}">`:'—'}</td><td><input class="ds-input" name="price" type="number" min="1" step="1" value="${esc(editor.price??'')}" required${priceLocked?' readonly':''} aria-label="מחיר כולל · ${esc(label)}"></td></tr>`;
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
  if(calculate&&total>0){
    if(Math.abs(total-Math.round(total))>0.01&&!window.confirm('המחיר המחושב כולל אגורות. מחיר הפעילות נשמר בשקלים שלמים. לעגל לשקל הקרוב?'))return;
    get('price').value=String(Math.round(total));
  }
  const checked=[...form.querySelectorAll('[data-completion-funder]:checked')];
  if(calculate&&checked.length===1){
    const id=checked[0].dataset.completionFunder;
    const amount=[...form.querySelectorAll('[data-completion-amount]')].find(x=>x.dataset.completionAmount===id);
    if(amount)amount.value=get('price').value;
  }
  const single=checked.length===1 && !form.querySelector('[data-prior-invoice]');
  for(const amount of form.querySelectorAll('[data-completion-amount]')){
    if(!single && amount.dataset.autoAmount===amount.value){
      amount.value='';
      delete amount.dataset.autoAmount;
    }
    if(single && amount.dataset.completionAmount===checked[0].dataset.completionFunder &&
      ((!Number(amount.value) && !amount.hasAttribute('data-auto-amount')) || amount.dataset.autoAmount===amount.value) && Number(get('price').value)>0){
      amount.value=get('price').value;
      amount.dataset.autoAmount=amount.value;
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
