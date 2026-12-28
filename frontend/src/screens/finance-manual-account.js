import { escapeHtml as e } from './shared/html.js';
import { financeToday, financePaymentDueDate, TRANSACTION_MEETING_HOURS } from './finance-transaction-accounts.js';
const text=v=>String(v??'').trim();
// Customer-facing display only. Poratzot 3604→52279; רוקחים עולם always 46091.
// Source rows stay unchanged until the approved data migration runs.
function displayManualGefenNumber(activity = {}) {
  if (['ACT-868f7688-a8a5-42d3-939f-0523b159dfe1','ACT-bcedf1c6-d586-452b-8c5a-30283702fae4'].includes(text(activity.row_id))) return '6089';
  if (/רוקחים\s*עולם/u.test(text(activity.activity_name))) return '46091';
  const code = text(activity.activity_no || activity.gefen_number);
  return code === '3604' ? '52279' : (code || '—');
}
function manualService(data) {
  const source=(data.collectionActivities||[]).find(a=>a.row_id===data.manualActivityId);
  const row=manualFundingRows(data).find(r=>`${r.fundingSourceId}|${r.period||r.manualMonth}`===data.manualFundingKey);
  return ['workshop','tour'].includes(text(row?.activityType||source?.activity_type).toLowerCase());
}
export function manualHourlyRate(draft={}) {
  if(draft.gefen_funding && Number(draft.hourly_rate)>0)return Number(draft.hourly_rate);
  const hours=Number(draft.planned_hours ?? draft.hours);
  if (!(hours > 0)) return null;
  // Prefer this funder's share so mixed Gefen invoices show the funder hourly rate.
  const funder=Number(draft.funding_amount);
  if (funder > 0) return funder / hours;
  const price=Number(draft.activity_price ?? draft.amount);
  return price > 0 ? price / hours : null;
}
const installmentReason='לחיוב חלקי נדרשים לפחות ארבעה מפגשים זכאים ומספר זוגי של מפגשים.';
function validInstallment(row,count) {
  return Number.isInteger(count) && count>0 && count<=row.billableMeetings &&
    ((row.finished && count===row.eligibleMeetings) || (count>=4 && count%2===0));
}
export function courseInstallmentHtml(row,selected=row?.billableMeetings) {
  if(row?.eligibleMeetings==null)return '';
  const count=Number(selected),valid=validInstallment(row,count);
  return `<small class="ds-fin-transaction-program" style="display:block" dir="rtl">מפגשים זכאים: ${Number(row.eligibleMeetings)} · לחיוב: ${valid?count:0} · להעברה לחיוב הבא: ${row.eligibleMeetings-(valid?count:0)}${valid?'':`<br>${installmentReason}`}</small>`;
}
function selectedCourse(data) {
  if(data.manualDraft?.billing_basis==='performance')return manualFundingRows(data)
    .find(r=>r.eligibleMeetings!=null && `${r.fundingSourceId}|${r.period||r.manualMonth}`===data.manualFundingKey);
}
function performanceSelection(row,quantity) {
  const slots=(row.unbilledSlots||[]).slice().sort((a,b)=>String(a.date).localeCompare(String(b.date))||a.slot-b.slot).slice(0,quantity);
  const meetingHours=Number(row?.meetingHours)>0?Number(row.meetingHours):TRANSACTION_MEETING_HOURS;
  if(slots.length)return {amount:Math.round(slots.reduce((n,s)=>n+Number(s.remainingAmount),0)*100)/100,hours:slots.reduce((n,s)=>n+Number(s.remainingHours ?? meetingHours),0)};
  return {amount:Number(row.issuableAmount)*quantity/Number(row.unbilledCount),hours:quantity*meetingHours};
}
// Display grouped amounts without changing the values sent to the billing RPC.
export function formatManualMoney(value, { unitPrice = false } = {}) {
  if (value === '' || value == null) return '';
  const amount = Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(amount)) return text(value);
  return amount.toLocaleString('en-US', {
    useGrouping: true,
    minimumFractionDigits: 2,
    maximumFractionDigits: unitPrice ? 14 : 2
  });
}
export function parseManualMoney(value) {
  const raw = text(value);
  if (!/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:[.][0-9]+)?$/.test(raw)) return NaN;
  return Number(raw.replace(/,/g, ''));
}
// HTML email[multiple] accepts comma-separated recipients, not semicolons.
export function normalizeManualRecipientEmails(value) {
  return text(value).replace(/[;\r\n]+/g, ',').split(',').map(text).filter(Boolean).join(', ');
}
export function manualFundingRows(data) {
  return (data.transactionContext?.billingRows||[]).filter(r=>r.activityRowId===data.manualActivityId&&r.fundingSourceId);
}

// Payer identity comes from the server; Gefen is never a shared payer.
const normalizedFunder = value => text(value).replace(/[״׳"']/g,'').replace(/\s+/g,' ').trim().toLocaleLowerCase('he');
export function manualRowPayer(row, activity = {}) {
  const name=normalizedFunder(row.funding);
  const school=row.gefenFunding===true || name==='גפן' || name==='חוזה עצמאי';
  const authority=/^(רשות|רשויות|authority)$/.test(name);
  const key=text(row.payerKey) || (school ? 'school:'+text(activity.school_id || row.financeSchoolId || activity.school || row.customerName)
    : authority ? 'authority:'+text(activity.authority_id || row.authorityId || activity.authority || row.payerName)
    : 'funding:'+text(row.fundingSourceId));
  return {key,label:text(row.payerName) || (key.startsWith('school:')?text(activity.school || row.customerName):authority?text(activity.authority):text(row.funding))};
}
export function manualActivityFunders(data, activity) {
  const rows=(data.transactionContext?.billingRows||[]).filter(row=>row.activityRowId===activity.row_id && row.fundingSourceId);
  return [...new Map(rows.map(row=>{const payer=manualRowPayer(row,activity);return[payer.key,payer];})).values()];
}
const fullAllowed = row => !row.manualDisplayOnly && !row.fullFundingBlockedReason && Number(row.fullFundingAmount)>0;
const performanceAllowed = row => row.eligible && !row.blockedReason && Number(row.issuableAmount)>0;
export function manualActivityBalance(data, activityId) {
  const scoped={...data,manualActivityId:activityId};
  const rows=manualFundingRowsForSelection(scoped);
  const amounts=new Map();
  for (const row of rows) {
    const amount = fullAllowed(row)
      ? Number(row.fullFundingAmount) : performanceAllowed(row) ? Number(row.issuableAmount) : 0;
    amounts.set(row.fundingSourceId, Math.max(amounts.get(row.fundingSourceId) || 0, amount));
  }
  return [...amounts.values()].reduce((sum,amount)=>sum+amount,0);
}
export function manualActivityBillable(data, activityId) {
  return manualFundingRowsForSelection({...data,manualActivityId:activityId}).some(row=>fullAllowed(row)||performanceAllowed(row));
}
// Display-only allocations never enter draft, quote or automated billing paths.
function manualDisplayRows(data) {
  return [...(data.transactionContext?.billingRows || []), ...(data.transactionContext?.manualBlockedRows || [])];
}

export function manualBlockReason(data, activity) {
  const rows = manualDisplayRows(data).filter(row =>
    row.activityRowId === activity.row_id && matchesManualSelection(row, activity, data));
  const reasons = rows.map(row => {
    const full = text(row.fullFundingBlockedReason);
    const performance = text(row.blockedReason);
    if (row.balanceCharge!=null && Number(row.balanceCharge)>Number(row.balanceLimit))
      return 'סכום ביצוע '+formatManualMoney(row.balanceCharge)+' ₪ חורג מהתקרה הזמינה '+formatManualMoney(row.balanceLimit)+' ₪';
    if (row.completionEvidence?.previousAmount>0) return 'חיוב קודם למממן אחר: '+text(row.completionEvidence.previousFunding)+' · '+formatManualMoney(row.completionEvidence.previousAmount)+' ₪';
    if (!row.fundingSourceId) return full || performance || 'חסר שיוך למממן';
    if (Number(row.fullFundingAmount) === 0 && Number(row.fundingAmount) > 0 && Number(row.billedAmount) >= Number(row.fundingAmount)) return 'חלק המממן חויב במלואו';
    return full || performance
      || 'אין יתרה זמינה לחיוב';
  });
  return [...new Set(reasons)].join(' · ');
}

// Funding route is selected before the actual payer. Gefen is a route, never a shared payer.
function manualFundingRoute(row) {
  // Unresolved rows are visible for diagnosis only. Never invent a billable ID.
  if (!row.fundingSourceId) return { key:'source:unassigned', label:'ללא שיוך מימון תקין' };
  const normalized=normalizedFunder(row.funding);
  if (row.gefenFunding || normalized==='גפן') return { key:'gefen', label:'גפ״ן', payerLabel:'בית ספר' };
  if (/^(רשות|רשויות|authority)$/.test(normalized)) return { key:'authority', label:'רשות', payerLabel:'רשות' };
  const label=text(row.funding)||'גורם מימון אחר';
  return { key:'source:'+normalized, label, payerLabel:'גורם משלם' };
}
export function manualFundingRouteOptions(data) {
  const routes=new Map();
  for (const row of manualDisplayRows(data)) {
    if (!(data.collectionActivities||[]).some(a=>a.row_id===row.activityRowId)) continue;
    const route=manualFundingRoute(row);
    routes.set(route.key,route);
  }
  return [...routes.values()].sort((a,b)=>a.label.localeCompare(b.label,'he'));
}
export function manualSelectedFundingRoute(data) {
  if (data.manualFundingCategory) return data.manualFundingCategory;
  if (text(data.manualFunderFilter).startsWith('route:')) return text(data.manualFunderFilter).slice(6);
  if (!data.manualFunderFilter) return '';
  const first=(data.transactionContext?.billingRows||[]).find(row=>{
    const activity=(data.collectionActivities||[]).find(a=>a.row_id===row.activityRowId);
    return activity && manualRowPayer(row,activity).key===data.manualFunderFilter;
  });
  return first ? manualFundingRoute(first).key : '';
}
export function manualFundingFilterOptions(data) {
  const funders = new Map();
  const selectedRoute=manualSelectedFundingRoute(data);
  const rowsByActivity=new Map();
  for (const row of manualDisplayRows(data)) {
    if (!row.fundingSourceId) continue;
    if (!rowsByActivity.has(row.activityRowId)) rowsByActivity.set(row.activityRowId,[]);
    rowsByActivity.get(row.activityRowId).push(row);
  }
  for (const activity of data.collectionActivities || []) {
    for (const row of rowsByActivity.get(activity.row_id)||[]) {
      if (selectedRoute && manualFundingRoute(row).key!==selectedRoute) continue;
      const funder=manualRowPayer(row,activity);
      if (!funders.has(funder.key)) funders.set(funder.key,{...funder,authorities:new Set()});
      const authority=text(activity.authority || row.authorityName);
      if (authority) funders.get(funder.key).authorities.add(authority);
    }
  }
  return [...funders.values()].map(({authorities,...payer})=>{
    const names=[...authorities].sort((a,b)=>a.localeCompare(b,'he'));
    // Keep the payer's server-defined identity unchanged; authority is context only.
    const authorityLabel=names.length ? names.join(', ') : 'לא משויכת';
    const ownAuthority=names.length===1 && normalizedFunder(payer.label)===normalizedFunder(names[0]);
    return {...payer,authorityNames:names,displayLabel:ownAuthority
      ? `${payer.label} · רשות` : `${payer.label} · רשות: ${authorityLabel}`};
  }).sort((a,b)=>a.label.localeCompare(b.label,'he'));
}
function matchesManualSelection(row, activity, data) {
  const key=text(data.manualFunderFilter);
  if (!key) return false;
  if(data.manualFundingCategory && manualFundingRoute(row).key!==data.manualFundingCategory)return false;
  if (key.startsWith('route:')) return manualFundingRoute(row).key === key.slice(6);
  return manualRowPayer(row,activity).key===key;
}
export function manualFilteredActivities(data) {
  const query = text(data.manualSearch).toLocaleLowerCase();
  if (!data.manualFunderFilter) return [];
  const rows = manualDisplayRows(data);
  return (data.collectionActivities || [])
    .filter(activity => rows.some(row=>
      row.activityRowId===activity.row_id && matchesManualSelection(row,activity,data)))
    .filter(activity => [activity.row_id, activity.school, activity.activity_name, activity.authority].join(' ').toLocaleLowerCase().includes(query))
    .sort((a,b) => [a.school,a.authority,a.activity_name].join(' ').localeCompare([b.school,b.authority,b.activity_name].join(' '),'he'));
}
export function manualFundingRowsForSelection(data) {
  const rows = manualFundingRows(data);
  if (!data.manualFunderFilter) return rows;
  const source = (data.collectionActivities || []).find(a => a.row_id === data.manualActivityId);
  if (!source) return [];
  return rows.filter(row => matchesManualSelection(row,source,data));
}
export function prepareManualAccount(data,activityId,fundingKey,basis) {
  data.manualActivityId=activityId;const rows=manualFundingRows(data);
  const source=(data.collectionActivities||[]).find(a=>a.row_id===activityId)||{};
  const filteredRows=manualFundingRowsForSelection(data);
  const row=filteredRows.find(r=>`${r.fundingSourceId}|${r.period||r.manualMonth}`===fundingKey)||(data.manualScope==='partial'?filteredRows.find(performanceAllowed):filteredRows.find(fullAllowed))||filteredRows.find(r=>fullAllowed(r)||performanceAllowed(r))||filteredRows[0];
  data.manualFundingKey=row?`${row.fundingSourceId}|${row.period||row.manualMonth}`:'';
  const full=(basis||(data.manualScope==='partial'&&performanceAllowed(row||{})?'performance':fullAllowed(row||{})?'full_funding':'performance'))==='full_funding';
  const quantity=Number((full?row?.plannedCount:row?.unbilledCount)||0),amount=Number((full?row?.fullFundingAmount:row?.issuableAmount)||0);
  const days=/^(רשות|רשויות|authority|ויצו|wizo)$/i.test(text(row?.funding).replace(/["׳״\s]/g,''))?45:30;
  if (!data.manualFunderRecipientEmail) data.manualFunderRecipientEmail=normalizeManualRecipientEmails(row?.customerEmail);
  const customerProgram=['ACT-868f7688-a8a5-42d3-939f-0523b159dfe1','ACT-bcedf1c6-d586-452b-8c5a-30283702fae4'].includes(activityId);
  data.manualDraft={billing_basis:full?'full_funding':'performance',customer_name:row?.payerName||'',school_name:source.school||'',institution_symbol:row && manualRowPayer(row,source).key.startsWith('school:')?(row.institutionSymbol||''):'',program_number:customerProgram?'6089':(source.activity_no||''),
    description:customerProgram?'ביומימיקרי':(source.activity_name||''),quantity,hours:manualService(data)?0:Number(full?(row?.plannedHours ?? quantity*(Number(row?.meetingHours)>0?Number(row.meetingHours):TRANSACTION_MEETING_HOURS)):(row?.unbilledHours ?? quantity*(Number(row?.meetingHours)>0?Number(row.meetingHours):TRANSACTION_MEETING_HOURS))),unit_price:quantity?amount/quantity:0,amount,
    activity_price:Number(row?.activityPrice ?? source.price ?? row?.fundingAmount ?? amount),
    funding_amount:Number(row?.fundingAmount ?? (full?row?.fullFundingAmount:amount) ?? 0),
    gefen_funding:row?.gefenFunding===true,hourly_rate:row?.gefenFunding?Number(row.hourlyRate||row.approvedGefenRate||0):null,
    planned_count:Number(row?.plannedCount || quantity),planned_hours:Number(row?.plannedHours ?? (row?.plannedCount || quantity)*(Number(row?.meetingHours)>0?Number(row.meetingHours):TRANSACTION_MEETING_HOURS)),
    issue_date:financeToday(),payment_due_date:financePaymentDueDate(financeToday(),days),customer_email:normalizeManualRecipientEmails(data.manualFunderRecipientEmail || row?.customerEmail),override_reason:''};
  data.manualQuote=null;data.manualPdf='';data.manualConsolidatedPreview=null;
}
// Each selected activity keeps its own edited invoice; multi-select never combines unrelated payers.
export function selectedManualActivityIds(data) {
  // An explicit checkbox selection is authoritative; a focused editor must never
  // silently re-select an activity after the user deselects everything.
  if (Array.isArray(data.manualSelectedActivityIds)) return [...new Set(data.manualSelectedActivityIds)];
  return data.manualActivityId ? [data.manualActivityId] : [];
}
// Sum the edited amounts for all selected activities; the server validates the final total.
export function manualSelectedFundingSummary(data) {
  const selected = selectedManualActivityIds(data);
  const amount = selected.reduce((sum, id) => {
    const draft = id === data.manualActivityId ? data.manualDraft : data.manualActivityDrafts?.[id]?.draft;
    const value = Number(draft?.amount);
    return sum + (Number.isFinite(value) ? value : 0);
  }, 0);
  return { count: selected.length, amount: Math.round(amount * 100) / 100 };
}
export function saveActiveManualDraft(data) {
  if (!data.manualActivityId || !data.manualDraft) return;
  data.manualDraft.customer_email = normalizeManualRecipientEmails(data.manualDraft.customer_email);
  data.manualActivityDrafts ||= {};
  data.manualActivityDrafts[data.manualActivityId] = {
    draft: { ...data.manualDraft }, fundingKey: data.manualFundingKey
  };
}
const savedDraftFields = [
  'manualFundingCategory', 'manualFunderFilter', 'manualScope', 'manualFunderRecipientEmail',
  'manualSelectedActivityIds', 'manualActivityDrafts', 'manualActivityId', 'manualFundingKey', 'manualDraft'
];

export function manualDraftPayload(data) {
  saveActiveManualDraft(data);
  return Object.fromEntries(savedDraftFields.map(key => [key, data[key] ?? null]));
}

export function openSavedManualDraft(data, saved) {
  for (const key of savedDraftFields) data[key] = structuredClone(saved.payload[key]);
  data.manualScope='full';
  data.manualSavedDraft = saved.id ? saved : null;
  data.manualDraftKey = saved.id;
  data.manualQuote = null;
  data.manualPdf = '';
  data.manualConsolidatedPreview = null;
  data.manualBatchPreviews = null;
  data.manualBatchIssued = {};
  data.manualRequestId = '';
  data.manualBulkEditingActivityId = data.manualActivityId;
  data.manualSearch = '';
}

async function manualIssuanceKey(data, requests) {
  if (!data.manualSavedDraft) return crypto.randomUUID();
  const input = new TextEncoder().encode(JSON.stringify([data.manualSavedDraft.id, requests]));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  digest[6] = (digest[6] & 15) | 128;
  digest[8] = (digest[8] & 63) | 128;
  const hex = Array.from(digest.slice(0,16), byte => byte.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

export function focusManualActivity(data, activityId) {
  saveActiveManualDraft(data);
  if (!activityId) {
    data.manualActivityId = ''; data.manualDraft = null; data.manualFundingKey = '';
  } else {
    const cached = data.manualActivityDrafts?.[activityId];
    if (cached) {
      data.manualActivityId = activityId;
      data.manualDraft = { ...cached.draft };
      data.manualFundingKey = cached.fundingKey;
      const fundingId = text(cached.fundingKey).split('|')[0];
      const fundingRow = (data.transactionContext?.billingRows || []).find(row =>
        row.activityRowId === activityId && row.fundingSourceId === fundingId);
      if (data.manualFunderFilter && !text(data.manualFunderFilter).startsWith('route:') && fundingRow && !fundingRow.gefenFunding) {
        data.manualDraft.customer_email = normalizeManualRecipientEmails(data.manualFunderRecipientEmail);
      }
    } else {
      prepareManualAccount(data, activityId);
      saveActiveManualDraft(data);
    }
  }
  data.manualQuote = null; data.manualPdf = ''; data.manualBatchPreviews = null; data.manualConsolidatedPreview = null;
}
// Batch selection applies only to the currently shown activities of a selected payer.
// Keep the same per-activity draft initialization and invoice safeguards as individual selection.
export function toggleAllVisibleManualActivities(data, checked) {
  if (!data.manualFunderFilter) return;
  const ids = manualFilteredActivities(data).filter(activity=>manualActivityBillable(data,activity.row_id)).map(activity => activity.row_id);
  saveActiveManualDraft(data);
  const selected=new Set(selectedManualActivityIds(data));
  for(const id of ids){
    if(checked){if(!selected.has(id)||!data.manualActivityDrafts?.[id]){prepareManualAccount(data,id);saveActiveManualDraft(data);}selected.add(id);}
    else{selected.delete(id);if(data.manualActivityDrafts)delete data.manualActivityDrafts[id];}
  }
  data.manualSelectedActivityIds=[...selected];
  if(selected.size){if(!selected.has(data.manualActivityId)){data.manualActivityId='';data.manualDraft=null;data.manualFundingKey='';}focusManualActivity(data,selected.has(data.manualActivityId)?data.manualActivityId:[...selected][0]);}
  else{data.manualActivityId='';data.manualDraft=null;data.manualFundingKey='';data.manualActivityDrafts={};data.manualQuote=null;data.manualPdf='';data.manualBatchPreviews=null;data.manualConsolidatedPreview=null;}
  data.manualSelectionExpanded=true;
  // Bulk selection must not focus and display an arbitrary school.
  data.manualBulkEditingActivityId = '';
}

export function toggleManualActivity(data, activityId, checked) {
  const ids = selectedManualActivityIds(data).filter(id => id !== activityId);
  if (checked) ids.push(activityId);
  data.manualSelectedActivityIds = ids;
  if (ids.length > 1) data.manualBulkEditingActivityId = '';
  if (!checked && data.manualActivityDrafts) delete data.manualActivityDrafts[activityId];
  if (checked || !ids.includes(data.manualActivityId)) focusManualActivity(data, checked ? activityId : ids[0] || '');
  else { data.manualBatchPreviews = null; data.manualConsolidatedPreview = null; data.manualQuote = null; data.manualPdf = ''; }
  if (!ids.length) {
    // Deselecting the last checkbox also clears the editor and preview state.
    data.manualActivityId = ''; data.manualDraft = null; data.manualFundingKey = '';
    data.manualActivityDrafts = {};
    data.manualQuote = null; data.manualPdf = '';
    data.manualBatchPreviews = null; data.manualConsolidatedPreview = null;
  }
}
// Shared account fields are deliberately edited separately from an individual
// school's course fields. Distribute shared values to every selected draft so
// the consolidated quote receives identical payer details for all activities.
export function setManualBillingScope(data, scope) {
  saveActiveManualDraft(data);
  const ids=selectedManualActivityIds(data),active=data.manualActivityId;
  data.manualScope=scope==='partial'?'partial':'full';
  for(const id of ids){
    const key=data.manualActivityDrafts?.[id]?.fundingKey;
    const row=manualFundingRowsForSelection({...data,manualActivityId:id}).find(r=>`${r.fundingSourceId}|${r.period||r.manualMonth}`===key);
    const keepPeriod = data.manualScope === 'partial' ? performanceAllowed(row || {}) : fullAllowed(row || {});
    prepareManualAccount(data,id,keepPeriod ? key : undefined);
    saveActiveManualDraft(data);
  }
  if(active)focusManualActivity(data,active);
}
export function updateManualConsolidatedField(data, key, value) {
  if (!['customer_name','customer_email','institution_symbol','issue_date','payment_due_date','override_reason'].includes(key)) return false;
  const normalized = key === 'customer_email' ? normalizeManualRecipientEmails(value) : value;
  saveActiveManualDraft(data);
  const ids = selectedManualActivityIds(data);
  for (const id of ids) {
    const cached = data.manualActivityDrafts?.[id];
    if (!cached) throw new Error('חסרים פרטי חיוב לפעילות שנבחרה');
    const scoped = { ...data, manualActivityId:id, manualFundingKey:cached.fundingKey, manualDraft:{...cached.draft} };
    updateManualDraft(scoped,key,normalized);
    cached.draft = scoped.manualDraft;
  }
  if (key === 'customer_email') data.manualFunderRecipientEmail = normalized;
  if (data.manualActivityId && data.manualActivityDrafts?.[data.manualActivityId]) {
    data.manualDraft = {...data.manualActivityDrafts[data.manualActivityId].draft};
  }
  data.manualConsolidatedPreview = null;
  data.manualBatchPreviews = null;
  data.manualQuote = null;
  data.manualPdf = '';
  return true;
}

export function manualSelectionSnapshot(data, activityId) {
  const item = data.manualActivityDrafts?.[activityId];
  if (!item) throw new Error('יש לבחור פרטי חיוב לכל פעילות שנבחרה');
  const scoped = { ...data, manualActivityId: activityId, manualFundingKey: item.fundingKey, manualDraft: { ...item.draft } };
  const allowed = manualFundingRowsForSelection(scoped).some(r =>
    `${r.fundingSourceId}|${r.period || r.manualMonth}` === item.fundingKey);
  if (!allowed) throw new Error('גורם המימון שנבחר אינו מתאים לאחת הפעילויות');
  const fundingId = text(item.fundingKey).split('|')[0];
  const fundingRow = (data.transactionContext?.billingRows || []).find(row =>
    row.activityRowId === activityId && row.fundingSourceId === fundingId);
  if (data.manualFunderFilter && !text(data.manualFunderFilter).startsWith('route:') && fundingRow && !fundingRow.gefenFunding) {
    // Sponsor invoices have a single payer recipient. Never inherit contacts
    // from the schools where its activities happen.
    scoped.manualDraft.customer_email = normalizeManualRecipientEmails(data.manualFunderRecipientEmail);
  }
  return manualRequest(scoped);
}
export async function previewSelectedManualAccounts(data, api) {
  saveActiveManualDraft(data);
  const ids = selectedManualActivityIds(data);
  if (!ids.length) throw new Error('יש לבחור פעילות');
  if (ids.length > 1 && !data.manualFunderFilter) throw new Error('להפקה של כמה פעילויות יש לבחור גורם מימון');
  const snapshot=()=>JSON.stringify(selectedManualActivityIds(data).map(id=>[id,data.manualActivityDrafts?.[id]]));
  const original=snapshot();
  const ensureCurrent=()=>{
    if(snapshot()!==original)throw new Error('פרטי החיוב השתנו במהלך הבדיקה. יש לבדוק את החשבון מחדש');
  };
  const requests=ids.map(id=>({id,request:manualSelectionSnapshot(data,id)}));
  const groups=new Map();
  for(const entry of requests){
    const row=(data.transactionContext?.billingRows||[]).find(r=>r.activityRowId===entry.id && r.fundingSourceId===entry.request.funder);
    const gefen=row?.gefenFunding || normalizedFunder(row?.funding)==='גפן';
    // Full-funding Gefen courses are consolidated per actual school and funder.
    // Do not combine partial/performance billing or different schools.
    const activity=(data.collectionActivities||[]).find(a=>a.row_id===entry.id)||{};
    const payerKey=manualRowPayer(row||{},activity).key;
    const fullGefen=gefen && entry.request.draft?.billing_basis==='full_funding';
    const key=gefen
      ? (fullGefen ? `gefen:${payerKey}:${entry.request.funder}` : `gefen:${entry.id}`)
      : entry.request.funder;
    const splitReason=gefen
      ? (fullGefen
        ? 'חשבון גפ״ן נפרד לפי בית ספר (חיוב מלא)'
        : 'חשבון גפ״ן נפרד לפי בית ספר וביצוע שטרם חויב')
      : 'חשבון מרוכז לפי גורם מממן זהה';
    if(!groups.has(key))groups.set(key,{entries:[],splitReason,gefen});
    groups.get(key).entries.push(entry);
  }
  if (ids.length > 1 && groups.size===1 && [...groups.values()][0].entries.length>1) {
    const items=requests.map(entry=>entry.request);
    const output=await api.previewFinanceFunderBatchAccount(items);
    if(!output?.quote?.revision || !output?.pdfBase64)throw new Error('לא התקבלה תצוגה מקדימה תקינה לחשבון המרוכז');
    const group=[...groups.values()][0];
    const idempotencyKey=await manualIssuanceKey(data, items);
    ensureCurrent();
    data.manualConsolidatedPreview={items,quote:output.quote,pdfBase64:output.pdfBase64,idempotencyKey,splitReason:group.gefen?group.splitReason:'חשבון מרוכז לפי גורם מממן זהה'};
    data.manualBatchPreviews=null;data.manualQuote=null;data.manualPdf='';
    return [data.manualConsolidatedPreview];
  }
  data.manualConsolidatedPreview = null;
  const previews = [];
  for (const group of groups.values()) {
    const entries=group.entries;
    const items=entries.map(entry=>entry.request);
    const request=items[0];
    const output=items.length>1?await api.previewFinanceFunderBatchAccount(items):await api.previewFinanceManualAccount(request);
    if(!output?.quote?.revision || !output?.pdfBase64)throw new Error('לא התקבלה תצוגה מקדימה תקינה');
    previews.push({activityId:entries[0].id,request,...(items.length>1?{items}:{}),quote:output.quote,pdfBase64:output.pdfBase64,idempotencyKey:await manualIssuanceKey(data, items),splitReason:group.splitReason});
  }
  ensureCurrent();
  data.manualBatchPreviews = previews.length > 1 ? previews : null;
  if (previews.length === 1) {
    data.manualQuote=previews[0].quote;data.manualPdf=previews[0].pdfBase64;
    data.manualRequestId=previews[0].idempotencyKey;
  }
  return previews;
}
export async function runSelectedManualAccounts(data, api) {
  const consolidated = data.manualConsolidatedPreview;
  if (consolidated) {
    if (consolidated.items.length !== selectedManualActivityIds(data).length)
      throw new Error('יש לחדש את התצוגה המקדימה של החשבון המרוכז');
    const reserved = await api.reserveFinanceFunderBatchAccount({
      items: consolidated.items,
      revision: consolidated.quote.revision,
      idempotencyKey: consolidated.idempotencyKey
    });
    let sent;
    try {
      if (String(data.transactionAccountKind || '') === 'donation' && typeof api.setFinanceTransactionAccountKind === 'function') {
        await api.setFinanceTransactionAccountKind(reserved.id, 'donation');
      }
      sent = await api.dispatchFinanceTransactionAccount({ accountId: reserved.id });
    } catch (error) {
      if (!['finance_pdf_upload_outcome_unknown','finance_pdf_connection_failed'].includes(error.message)) await api.cancelFinanceTransactionReservation?.(reserved.id).catch(() => {});
      throw error;
    }
    return [{ reserved, sent }];
  }
  const previews = data.manualBatchPreviews;
  if (!Array.isArray(previews) || previews.length < 2) return [await runManualAccount(data,api)];
  if (previews.reduce((n,p)=>n+(p.items?.length||1),0) !== selectedManualActivityIds(data).length) throw new Error('יש לחדש תצוגה מקדימה');
  data.manualBatchIssued ||= {};
  const issued = [];
  for (const p of previews) {
    if (data.manualBatchIssued[p.idempotencyKey]) { issued.push(data.manualBatchIssued[p.idempotencyKey]); continue; }
    try {
      const reserved = p.items ? await api.reserveFinanceFunderBatchAccount({items:p.items,revision:p.quote.revision,idempotencyKey:p.idempotencyKey})
        : await api.reserveFinanceManualAccount({...p.request, revision:p.quote.revision,idempotencyKey:p.idempotencyKey});
      let sent;
      try {
        if (String(data.transactionAccountKind || '') === 'donation' && typeof api.setFinanceTransactionAccountKind === 'function') {
          await api.setFinanceTransactionAccountKind(reserved.id, 'donation');
        }
        sent = await api.dispatchFinanceTransactionAccount({ accountId:reserved.id });
      }
      catch(error) { if (!['finance_pdf_upload_outcome_unknown','finance_pdf_connection_failed'].includes(error.message)) await api.cancelFinanceTransactionReservation?.(reserved.id).catch(()=>{});throw error; }
      const result = { reserved, sent };
      data.manualBatchIssued[p.idempotencyKey] = result;
      issued.push(result);
    } catch(error) {
      throw new Error(`הופקו ${issued.length} מתוך ${previews.length} חשבונות. ${error.message || 'ההפקה נעצרה'}`);
    }
  }
  return issued;
}
export function updateManualDraft(data,key,value) {
  if(key==='billing_basis'){prepareManualAccount(data,data.manualActivityId,data.manualFundingKey,value);return;}
  const safeValue = key === 'amount' || key === 'unit_price' ? parseManualMoney(value)
    : key === 'customer_email' ? normalizeManualRecipientEmails(value) : value;
  if ((key === 'amount' || key === 'unit_price') && !Number.isFinite(safeValue)) return false;
  const service=manualService(data);
  if(!service && (['unit_price','hours'].includes(key) || (key==='amount'&&(data.manualDraft.gefen_funding!==false||selectedCourse(data))) || (key==='quantity'&&(data.manualDraft.billing_basis==='full_funding'||data.manualDraft.gefen_funding===false))))return false;
  data.manualDraft={...data.manualDraft,[key]:safeValue};const d=data.manualDraft;
  if (key === 'customer_email' && data.manualFunderFilter) {
    const fundingId = text(data.manualFundingKey).split('|')[0];
    const row = manualFundingRows(data).find(row => row.fundingSourceId === fundingId);
    if (row && !row.gefenFunding) data.manualFunderRecipientEmail = safeValue;
  }
  if(key==='quantity'){
    if(service){d.hours=0;d.amount=Math.round(Number(value)*Number(d.unit_price)*100)/100;}
    else {
      const row=manualFundingRows(data).find(r=>`${r.fundingSourceId}|${r.period||r.manualMonth}`===data.manualFundingKey);
      const selected=performanceSelection(row||{},Number(value));
      d.hours=selected.hours;d.amount=selected.amount;d.unit_price=selected.amount/Number(value);
    }
  }
  if(key==='unit_price'&&service)d.amount=Math.round(Number(d.quantity)*Number(safeValue)*100)/100;
  if(key==='amount'&&Number(d.quantity)>0)d.unit_price=Number(safeValue)/Number(d.quantity);
  if(key==='issue_date'){
    const row=manualFundingRows(data).find(r=>`${r.fundingSourceId}|${r.period||r.manualMonth}`===data.manualFundingKey);
    const days=/^(רשות|רשויות|authority|ויצו|wizo)$/i.test(text(row?.funding).replace(/["׳״\s]/g,''))?45:30;
    d.payment_due_date=financePaymentDueDate(value,days);
  }
  data.manualQuote=null;data.manualPdf='';data.manualBatchPreviews=null;data.manualConsolidatedPreview=null;
}
export function manualRequest(data) {
  const [funder,month]=text(data.manualFundingKey).split('|');
  if(!data.manualActivityId||!funder||!month)throw Error('יש לבחור פעילות וגורם מימון');
  const allocation=manualFundingRowsForSelection(data).find(r=>r.fundingSourceId===funder && (r.period||r.manualMonth)===month);
  if (data.manualDraft?.billing_basis==='full_funding') {
    const amount=Number(data.manualDraft.amount);
    if(!allocation || !fullAllowed(allocation) || !(amount>0) || amount>Number(allocation.fullFundingAmount)
      || Math.round(amount*100)/100!==amount)throw Error('סכום החיוב חייב להיות חיובי ועד לגובה היתרה הזמינה');
    if ((allocation.gefenFunding||isGefenRoute(allocation)) && amount!==Number(allocation.fullFundingAmount))
      throw Error('חיוב גפ״ן מראש מחייב את מלוא היתרה');
  }
  const row=selectedCourse(data);
  if(row && !validInstallment(row,Number(data.manualDraft.quantity)))throw Error(installmentReason);
  return{activity:data.manualActivityId,funder,month,draft:data.manualDraft};
}
// Update only the manual invoice editor and selection indicators in place.
// The original <details> and its checkbox nodes are retained, so the list
// stays expanded and scrolling does not jump on every checked activity.
export function syncManualActivitySelectionUi(root, data) {
  const manual = root?.querySelector('.ds-fin-manual');
  if (!manual) return;
  const frame = root.ownerDocument.createElement('div');
  frame.innerHTML = manualAccountViewHtml(data);
  const next = frame.firstElementChild;
  const head = manual.firstElementChild;
  const nextHead = next.firstElementChild;
  const saveDraft = head.querySelector('[data-finance-manual-save-draft]');
  if (saveDraft) saveDraft.disabled = nextHead.querySelector('[data-finance-manual-save-draft]').disabled;
  const heading = head.querySelector('[data-finance-manual-heading]');
  if (heading) heading.textContent = nextHead.querySelector('[data-finance-manual-heading]').textContent;
  const currentActivity = head.querySelector('[data-finance-manual-activity]');
  const updatedActivity = nextHead.querySelector('[data-finance-manual-activity]');
  if (currentActivity && updatedActivity) {
    currentActivity.parentElement.replaceWith(updatedActivity.parentElement);
  }
  const nextCells=new Map([...nextHead.querySelectorAll('[data-manual-line]')].map(cell=>[cell.dataset.manualLine,cell]));
  for(const cell of head.querySelectorAll('[data-manual-line]')){
    const nextCell=nextCells.get(cell.dataset.manualLine);
    if(nextCell && nextCell.innerHTML!==cell.innerHTML && !cell.querySelector('[data-finance-manual-line-amount]:focus'))cell.replaceWith(nextCell);
  }
  const selected = new Set(selectedManualActivityIds(data));
  head.querySelectorAll('[data-finance-manual-select-activity]').forEach(input => {
    input.checked = selected.has(input.value);
  });
  const summary = head.querySelector('[data-finance-manual-selection-summary]');
  if (summary && nextHead.querySelector('[data-finance-manual-selection-summary]')) summary.textContent = nextHead.querySelector('[data-finance-manual-selection-summary]').textContent;
  const master = head.querySelector('[data-finance-manual-select-all]');
  if (master) {
    const inputs = [...head.querySelectorAll('[data-finance-manual-select-activity]')].filter(input=>!input.disabled);
    const checkedCount = inputs.filter(input => input.checked).length;
    master.checked = inputs.length > 0 && checkedCount === inputs.length;
    master.indeterminate = checkedCount > 0 && checkedCount < inputs.length;
    master.disabled=inputs.length===0;
    const button=head.querySelector('[data-finance-manual-select-all-button]');if(button){button.disabled=!inputs.length;button.textContent=master.checked?'בטל סימון הכול':'סמן הכול';}
  }
  const running = head.querySelector('[data-manual-running-total]');
  if (running) running.textContent=nextHead.querySelector('[data-manual-running-total]').textContent;
  const count = head.querySelector('[data-finance-manual-selection-count]');
  if (count && nextHead.querySelector('[data-finance-manual-selection-count]')) count.textContent = nextHead.querySelector('[data-finance-manual-selection-count]').textContent;
  // Replace only the editor (which may change its active activity), not its disclosure.
  [...manual.children].slice(1).forEach(element => element.remove());
  [...next.children].slice(1).forEach(element => manual.appendChild(element));
}

// Some PDF browser extensions replace embedded iframes with an empty grey panel.
// Keep a named Blob and open it only on an explicit user click.
export function manualPdfPreviewFilename(quote = {}, { count = 0 } = {}) {
  const payer = text(quote.customer_name_snapshot || 'לקוח').replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim();
  const issueDate = text(quote.issue_date).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const displayDate = issueDate ? `${issueDate[3]}.${issueDate[2]}.${issueDate[1]}` : '';
  return ['טיוטת חשבון עסקה', payer, count > 1 ? `${count} פעילויות` : '', displayDate]
    .filter(Boolean).join(' - ') + '.pdf';
}

export function clearManualPdfPreviewUrls(root, urlApi = URL) {
  for (const cached of root?._financeManualPdfPreviewUrls?.values() || []) {
    urlApi.revokeObjectURL?.(cached.url);
  }
  if (root) root._financeManualPdfPreviewUrls = new Map();
}

export function syncManualPdfPreviewDom(root, data, scope = globalThis) {
  if (!root) return;
  const urlApi = scope.URL;
  if (typeof urlApi?.createObjectURL !== 'function' || typeof scope.atob !== 'function') return;
  const previews = new Map();
  if (data.manualConsolidatedPreview) {
    const value = data.manualConsolidatedPreview;
    previews.set('consolidated', { base64: value.pdfBase64,
      name: manualPdfPreviewFilename(value.quote, {count: value.items.length}) });
  } else if (Array.isArray(data.manualBatchPreviews) && data.manualBatchPreviews.length > 1) {
    data.manualBatchPreviews.forEach((value, i) => {
      previews.set(String(i), { base64: value.pdfBase64,
        name: manualPdfPreviewFilename(value.quote) });
    });
  } else if (data.manualPdf) {
    previews.set('single', { base64: data.manualPdf,
      name: manualPdfPreviewFilename(data.manualQuote || data.manualDraft) });
  }
  if (data.transactionIssuancePreview?.pdfBase64) {
    previews.set('issuance', {base64:data.transactionIssuancePreview.pdfBase64,
      name:manualPdfPreviewFilename(data.transactionIssuancePreview.quote)});
  }
  root._financeManualPdfPreviewUrls ||= new Map();
  const cache = root._financeManualPdfPreviewUrls;
  for (const [key, previous] of cache) {
    const current = previews.get(key);
    if (!current || current.base64 !== previous.base64) {
      urlApi.revokeObjectURL(previous.url);
      cache.delete(key);
    }
  }
  for (const [key, descriptor] of previews) {
    if (!cache.has(key)) {
      const binary = scope.atob(descriptor.base64);
      const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
      const url = urlApi.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      cache.set(key, {url, base64: descriptor.base64, name: descriptor.name});
    }
    cache.get(key).name = descriptor.name;
  }
}

// These actions run from a direct click so popup blocking is not bypassed.
// A named download always uses the actual generated PDF bytes, never a screenshot.
export function activateManualPdfPreview(root, key, action, scope = globalThis) {
  const preview = root?._financeManualPdfPreviewUrls?.get(String(key));
  if (!preview?.url) return false;
  if (action === 'open') {
    const open = scope.open || root.ownerDocument.defaultView?.open;
    if (typeof open !== 'function') return false;
    open.call(scope, preview.url, '_blank', 'noopener');
    return true;
  }
  if (action !== 'download') return false;
  const link = root.ownerDocument.createElement('a');
  link.href = preview.url;
  link.download = preview.name;
  link.hidden = true;
  root.appendChild(link);
  link.click();
  link.remove();
  return true;
}

// Minimal invoice flow: optional draft download and a separate explicit issuance approval.
// Do not duplicate draft download with another PDF viewing action.
export function manualPdfReviewHtml({key, title, detail, confirmLabel = ''}) {
  return `<section class="ds-fin-manual__review" aria-label="${e(title)}">
    <div class="ds-fin-manual__review-document">
      <div class="ds-fin-manual__review-info">
        <strong>${e(title)}</strong>
        <span>${e(detail)}</span>
      </div>
    </div>
    <div class="ds-fin-manual__review-actions">
      <button type="button" class="ds-btn" data-finance-manual-pdf-download="${e(key)}">מסמך PDF</button>
      ${confirmLabel ? `<button type="button" class="ds-btn ds-btn--primary" data-finance-manual-confirm>${e(confirmLabel)}</button>` : ''}
    </div>
  </section>`;
}

// The editor targets one selected activity, but the payer invoice contains all
// selected schools. List every line and its share to prevent a single school
// appearing to represent a consolidated invoice.
export function manualConsolidatedActivityRows(data) {
  const activities = new Map((data.collectionActivities || []).map(activity => [activity.row_id, activity]));
  return selectedManualActivityIds(data).map(id => {
    const activity = activities.get(id) || {};
    const draft = id === data.manualActivityId ? data.manualDraft : data.manualActivityDrafts?.[id]?.draft;
    return {
      id, school: text(activity.school) || 'ללא בית ספר',
      activity: text(activity.activity_name) || 'פעילות',
      amount: Number(draft?.amount) || 0
    };
  }).sort((a,b) =>
    [a.school,a.activity].join(' ').localeCompare([b.school,b.activity].join(' '),'he'));
}

// A funder can appear in many periods. Count its budget and invoiced total once.
export function manualLineTerms(data, activity) {
  const rows=manualDisplayRows(data).filter(r=>r.activityRowId===activity.row_id && matchesManualSelection(r,activity,data));
  const funds=new Map(rows.map(r=>[r.fundingSourceId,r]));
  const sum=field=>[...funds.values()].reduce((n,r)=>n+Number(r[field]||0),0);
  return {funding:sum('fundingAmount'),billed:sum('billedAmount'),
    balance:manualActivityBalance(data,activity.row_id),advance:rows.some(fullAllowed),
    performance:rows.some(performanceAllowed),gefen:rows.some(r=>r.gefenFunding||isGefenRoute(r))};
}
function isGefenRoute(row) { return normalizedFunder(row.funding)==='גפן'; }

function manualLineHtml(data,activity,selected) {
  const id=activity.row_id;
  const terms=manualLineTerms(data,activity);
  const draft=id===data.manualActivityId?data.manualDraft:data.manualActivityDrafts?.[id]?.draft;
  const basis=draft?.billing_basis;
  const money=n=>formatManualMoney(n)+' ₪';
  const label=e(activity.activity_name+' · '+activity.school);
  const values=`<div class="ds-fin-manual__balances"><span>מימון ${money(terms.funding)}</span><span>חויב ${money(terms.billed)}</span><strong>זמין ${money(terms.balance)}</strong></div>`;
  if(!selected||!terms.balance)return values;
  if(terms.gefen || !terms.advance) {
    const method=terms.gefen && terms.advance && terms.performance
      ? `<select class="ds-input" aria-label="בסיס חיוב ${label}" data-manual-basis="${e(id)}"><option value="full_funding">מראש</option><option value="performance"${basis==='performance'?' selected':''}>לפי ביצוע</option></select>`
      : basis==='performance'?'לפי ביצוע':'מראש';
    return values+`<div class="ds-fin-manual__line">${method}<strong>${money(draft?.amount)}</strong></div>`;
  }
  return values+`<div class="ds-fin-manual__line"><input class="ds-input" type="number" inputmode="decimal" dir="ltr" min="0.01" max="${terms.balance}" step="0.01" required aria-label="לחיוב ${label}" data-finance-manual-line-amount="${e(id)}" value="${e(draft?.amount)}">
    <button type="button" class="ds-btn ds-btn--sm" data-manual-fill="${e(id)}">מלוא היתרה</button></div>`;
}

export function changeLineAmount(data,id,value) {
  if (!selectedManualActivityIds(data).includes(id)) return false;
  const item=data.manualActivityDrafts?.[id];
  const draft=id===data.manualActivityId ? data.manualDraft : item?.draft;
  if(!draft || draft.billing_basis!=='full_funding')return false;
  const row=manualFundingRowsForSelection({...data,manualActivityId:id}).find(r=>
    r.fundingSourceId===text(id===data.manualActivityId?data.manualFundingKey:item.fundingKey).split('|')[0] && fullAllowed(r));
  if(!row || row.gefenFunding || isGefenRoute(row))return false;
  const amount=parseManualMoney(value);
  const valid=amount>0 && amount<=Number(row.fullFundingAmount) && Math.round(amount*100)/100===amount;
  draft.amount=valid?amount:0;
  draft.unit_price=draft.amount/Number(draft.quantity||1);
  if(id===data.manualActivityId)saveActiveManualDraft(data);
  data.manualQuote=null;data.manualPdf='';data.manualConsolidatedPreview=null;data.manualBatchPreviews=null;
  return valid;
}

export function setLineBasis(data,id,basis) {
  const rows=manualFundingRowsForSelection({...data,manualActivityId:id});
  const row=rows.find(r=>(r.gefenFunding||isGefenRoute(r)) &&
    (basis==='performance'?performanceAllowed(r):fullAllowed(r)));
  if(!row || !selectedManualActivityIds(data).includes(id))return;
  saveActiveManualDraft(data);
  prepareManualAccount(data,id,row.fundingSourceId+'|'+(row.period||row.manualMonth),basis);
  saveActiveManualDraft(data);
  data.manualBatchPreviews=null;
  data.manualBulkEditingActivityId=id;
}

export function manualAccountViewHtml(data) {
  const activities=manualFilteredActivities(data),routes=manualFundingRouteOptions(data);
  const routeKey=manualSelectedFundingRoute(data),route=routes.find(r=>r.key===routeKey);
  const options=routeKey?manualFundingFilterOptions({...data,manualFundingCategory:routeKey}):[];
  const payer=routeKey.startsWith('source:')
    ? (route ? {key:'route:'+routeKey,label:route.label,displayLabel:route.label} : null)
    : options.find(p=>p.key===data.manualFunderFilter);
  const ids=selectedManualActivityIds(data).filter(id =>
    (data.collectionActivities||[]).some(activity=>activity.row_id===id) &&
    (data.transactionContext?.billingRows||[]).some(row=>row.activityRowId===id &&
      row.fundingSourceId && (data.collectionActivities||[]).some(activity=>
        activity.row_id===id && matchesManualSelection(row,activity,data))));
  const summary=manualSelectedFundingSummary({...data,manualSelectedActivityIds:ids});
  const d=data.manualDraft||{},rows=manualFundingRowsForSelection(data);
  const source=ids.includes(data.manualActivityId)
    ? (data.collectionActivities||[]).find(a=>a.row_id===data.manualActivityId) : null;
  const showHourly=routeKey==='gefen';
  const selectedRows=manualConsolidatedActivityRows({...data,manualSelectedActivityIds:ids});
  const editingOne=ids.length===1 || (ids.length>1 && data.manualBulkEditingActivityId===data.manualActivityId && ids.includes(data.manualActivityId));
  const reviewed=Boolean(data.manualConsolidatedPreview||data.manualBatchPreviews?.length||data.manualPdf);
  const field=(label,key,type='text')=>`<label class="ds-fin-manual__field">${label}<input class="ds-input" type="${type}"${type==='email'?' multiple dir="ltr"':type==='number'?` min="${key==='quantity'?1:0}" step="${key==='quantity'?1:'0.01'}"`:''} data-finance-manual-field="${key}" value="${e(key==='customer_email'?normalizeManualRecipientEmails(d[key]):['amount','unit_price'].includes(key)?formatManualMoney(d[key],{unitPrice:key==='unit_price'}):d[key]??'')}"></label>`;

  const selectable=activities.filter(a=>manualActivityBillable(data,a.row_id));
  const allSelected=selectable.length>0&&selectable.every(a=>ids.includes(a.row_id));
  return `<div class="ds-fin-manual" dir="rtl">
    <section class="ds-fin-manual__section">
      <h3 data-finance-manual-heading>הפקה עם עריכה</h3>
      <div class="ds-fin-manual__actions">
        <button type="button" class="ds-btn ds-btn--secondary" data-finance-manual-save-draft${ids.length ? '' : ' disabled'}>שמירת טיוטה</button>
        ${data.manualSavedDraft ? '<button type="button" class="ds-btn ds-btn--secondary" data-finance-manual-new-draft>טיוטה חדשה</button>' : ''}
      </div>
      ${data.manualSavedDrafts?.length ? `<details><summary>טיוטות שמורות</summary><ul>
        ${data.manualSavedDrafts.map(saved => `<li>
          <button type="button" class="ds-btn ds-btn--secondary" data-finance-manual-open-draft="${e(saved.id)}">${e(saved.payload?.manualDraft?.customer_name || 'טיוטת חשבון')} · ${e(saved.updated_at?.slice(0,10))}</button>
          ${data.financeAdmin ? `<button type="button" class="ds-btn ds-btn--ghost" data-finance-manual-delete-draft="${e(saved.id)}">מחיקת טיוטה</button>` : ''}
        </li>`).join('')}
      </ul></details>` : ''}
      <div class="ds-fin-manual__selectors">
      <label class="ds-fin-manual__payer-picker">גורם מימון<select class="ds-input" data-finance-manual-funding-category><option value="">בחירת גורם מימון</option>
        ${routes.map(r=>`<option value="${e(r.key)}"${r.key===routeKey?' selected':''}>${e(r.label)}</option>`).join('')}
      </select></label>
      ${route && (routeKey==='gefen'||routeKey==='authority')?`<label class="ds-fin-manual__payer-picker">${e(route.payerLabel)}<select class="ds-input" data-finance-manual-funder-filter><option value="">בחירת ${e(route.payerLabel)}</option>
        ${options.map(p=>`<option value="${e(p.key)}"${p.key===data.manualFunderFilter?' selected':''}>${e(p.displayLabel)}</option>`).join('')}
      </select></label>`:''}
      </div>
      ${payer && data.manualFunderFilter?`<label class="ds-fin-manual__search-picker">חיפוש פעילות<input class="ds-input" data-finance-manual-search value="${e(data.manualSearch)}" placeholder="שם פעילות, בית ספר או רשות"></label>
      <details class="ds-fin-manual__selection ds-fin-payer" data-finance-manual-selection${data.manualSelectionExpanded?' open':''}>
        <summary data-finance-manual-selection-summary>${e(payer.displayLabel)} · ${selectable.length} פעילויות זמינות · ${ids.length} נבחרו${activities.length > selectable.length ? ` · ${activities.length-selectable.length} חסומות` : ''}</summary>
        <div class="ds-fin-manual__selection-toolbar"><div class="ds-fin-manual__select-all" style="display:flex;gap:8px;align-items:center"><input type="checkbox" aria-label="סמן הכול" data-finance-manual-select-all${allSelected?' checked':''}${selectable.length?'':' disabled'}><button type="button" class="ds-btn ds-btn--sm ds-btn--secondary" data-finance-manual-select-all-button${selectable.length?'':' disabled'}>${allSelected?'בטל סימון הכול':'סמן הכול'}</button></div>
          <span data-finance-manual-selection-count>${ids.length} פעילויות נבחרו</span><strong data-manual-running-total>${formatManualMoney(summary.amount)} ₪</strong></div>
        <div class="ds-fin-manual__activity-list" role="region" aria-label="פעילויות לבחירה" tabindex="0">
          <table class="ds-fin-manual__activity-table">
            <thead><tr><th scope="col" class="ds-fin-manual__activity-select-col">בחירה</th><th scope="col">בית ספר</th><th scope="col">רשות</th><th scope="col">פעילות</th><th scope="col">מספר גפ״ן</th><th scope="col">סכום לחיוב</th></tr></thead>
            <tbody>${activities.map(activity=>`<tr class="ds-fin-manual__activity-row">
              <td class="ds-fin-manual__activity-select-col"><input type="checkbox" data-finance-manual-select-activity aria-label="בחירת ${e(activity.activity_name)} · ${e(activity.school)}" value="${e(activity.row_id)}"${ids.includes(activity.row_id)?' checked':''}${manualActivityBillable(data,activity.row_id)?'':' disabled'}></td>
              <td class="ds-fin-manual__activity-school">${e(activity.school || '—')}</td>
              <td class="ds-fin-manual__activity-authority">${e(activity.authority || '—')}</td>
              <td class="ds-fin-manual__activity-title">${e(activity.activity_name)}${manualActivityBillable(data,activity.row_id)?'':'<small>'+e(manualBlockReason(data,activity))+'</small>'}</td>
              <td class="ds-fin-manual__activity-gefen" dir="ltr">${e(displayManualGefenNumber(activity))}</td>
              <td class="ds-fin-manual__activity-price" data-manual-line="${e(activity.row_id)}">${manualLineHtml(data,activity,ids.includes(activity.row_id))}</td>
            </tr>`).join('')}</tbody>
          </table>
        </div>
      </details>`:''}
    </section>
    ${ids.length&&source?`<section class="ds-fin-manual__section">
      <h3>בדיקה והפקה</h3>
      <div class="ds-fin-manual__batch-total" data-finance-manual-batch-total><strong>${e(payer?.label||d.customer_name)} · ${summary.count} פעילויות שנבחרו · <output data-manual-total>${formatManualMoney(summary.amount)} ₪</output></strong></div>
      <form data-finance-manual-form class="ds-fin-manual__form">

        ${ids.length>1?`<details class="ds-fin-manual__optional-edit"><summary>עריכת פעילות מסוימת (לפי הצורך)</summary>
          <label class="ds-fin-manual__control">בחירת פעילות לעריכה<select class="ds-input" data-finance-manual-activity><option value=""${editingOne?'':' selected'}>בחירת פעילות לעריכה</option>${selectedRows.map(row=>`<option value="${e(row.id)}"${row.id===data.manualBulkEditingActivityId?' selected':''}>${e(row.activity)} · ${e(row.school)}</option>`).join('')}</select></label>
        </details>`:''}
        ${editingOne?`<fieldset class="ds-fin-manual__billing"><legend>פרטי חיוב</legend>${courseInstallmentHtml(selectedCourse(data),d.quantity)}<div class="ds-fin-manual__billing-row${showHourly?' ds-fin-manual__billing-row--with-hourly':''}">
          ${manualService(data)?`${field('כמות','quantity','number')}${field('מחיר ליחידה','unit_price')}<label>סכום לחיוב<input class="ds-input" data-manual-current-amount readonly value="${e(formatManualMoney(d.amount))}"></label>`:`
          <label class="ds-fin-manual__field">מפגשים לחיוב | סה״כ מפגשים
            <span class="ds-fin-manual__ratio" dir="ltr"><input class="ds-input" aria-label="מפגשים לחיוב" type="number" min="1" max="${Number(rows.find(r=>`${r.fundingSourceId}|${r.period||r.manualMonth}`===data.manualFundingKey)?.unbilledCount||d.planned_count)}" step="1" data-finance-manual-field="quantity"${d.billing_basis==='full_funding'||!showHourly?' readonly':''} value="${e(d.quantity)}"><span aria-hidden="true" class="ds-fin-manual__ratio-divider">|</span><output aria-label="סה״כ מפגשים">${e(d.planned_count)}</output></span>
          </label>
          <label class="ds-fin-manual__field">שעות לחיוב | סה״כ שעות
            <span class="ds-fin-manual__ratio" dir="ltr"><input class="ds-input" aria-label="שעות לחיוב" readonly value="${e(Number(Number(d.hours).toFixed(6)))}"><span aria-hidden="true" class="ds-fin-manual__ratio-divider">|</span><output aria-label="סה״כ שעות">${e(d.planned_hours)}</output></span>
          </label>
          <label class="ds-fin-manual__field">מחיר הפעילות<input class="ds-input" readonly value="${e(formatManualMoney(d.activity_price))}"></label>
          ${showHourly?`<label class="ds-fin-manual__field">מחיר שעתי לגפ״ן<input class="ds-input" data-finance-manual-hourly-rate readonly value="${e(manualHourlyRate(d)===null?'—':formatManualMoney(manualHourlyRate(d)))}"></label>`:''}
          ${d.gefen_funding===false && d.billing_basis==='performance' && !selectedCourse(data) ? field('סכום לחיוב','amount') : `<label class="ds-fin-manual__field">סכום לחיוב<input class="ds-input" data-manual-current-amount readonly value="${e(formatManualMoney(d.amount))}"></label>`}`}
        </div></fieldset>`:''}
        ${ids.length>1?`<details class="ds-fin-manual__selected-schools ds-fin-payer"><summary>פירוט הפעילויות שנבחרו (${ids.length})</summary>
          <table class="ds-table"><thead><tr><th>פעילות</th><th>בית ספר</th><th>רשות</th><th>סכום לחיוב</th></tr></thead><tbody>
          ${selectedRows.map(row=>`<tr><td>${e(row.activity)}</td><td>${e(row.school)}</td><td>${e((data.collectionActivities||[]).find(a=>a.row_id===row.id)?.authority||'—')}</td><td data-manual-summary-line="${e(row.id)}">${formatManualMoney(row.amount)} ₪</td></tr>`).join('')}</tbody></table>
        </details>`:''}
        <div class="ds-fin-manual__contact-summary"><span>נמען: ${e(d.customer_name)}</span><span dir="ltr">${e(d.customer_email)}</span></div>
        ${new Set(rows.map(r=>r.fundingSourceId)).size>1 || (d.billing_basis==='performance'&&rows.length>1)?`<label class="ds-fin-manual__control">חלק המימון<select class="ds-input" data-finance-manual-funding>${rows.map(r=>`<option value="${e(r.fundingSourceId+'|'+(r.period||r.manualMonth))}"${data.manualFundingKey===r.fundingSourceId+'|'+(r.period||r.manualMonth)?' selected':''}>${e(r.funding)}${d.billing_basis==='performance'?' · '+e((r.period||r.manualMonth)?.slice(0,7)||''):''}</option>`).join('')}</select></label>`:''}
        <details class="ds-fin-manual__extra ds-fin-payer"><summary class="ds-btn ds-btn--secondary">עריכת נמען ופרטי חשבון</summary>
          <div class="ds-fin-manual__grid">${field('נמען החשבון','customer_name')}${field('איש קשר / נמעני מייל','customer_email','email')}${field(rows.some(r=>r.gefenFunding)?'סמל מוסד':'מספר לקוח (אם קיים)','institution_symbol')}
          ${ids.length===1?field('טקסט חופשי בחשבון','description'):''}${field('תאריך הפקה','issue_date','date')}${field('מועד תשלום','payment_due_date','date')}${field('סיבת חריגה','override_reason')}</div>
        </details>
        ${reviewed?'':'<div class="ds-fin-manual__actions"><button class="ds-btn ds-btn--primary" type="button" data-finance-manual-preview>בדיקת החשבון</button></div>'}
      </form>
    </section>`:''}
    ${ids.length && source ? `${data.manualConsolidatedPreview
      ? `${data.manualConsolidatedPreview.splitReason?`<p class="ds-fin-manual__split-reason" data-finance-manual-split-reason>${e(data.manualConsolidatedPreview.splitReason)}</p>`:''}${manualPdfReviewHtml({
          key:'consolidated',
          title:'חשבון מרוכז לבדיקה',
          detail:`${data.manualConsolidatedPreview.quote.customer_name_snapshot || d.customer_name || ''} · ${data.manualConsolidatedPreview.items.length} פעילויות · ${formatManualMoney(data.manualConsolidatedPreview.quote.total_amount)} ₪`,
          confirmLabel:'אישור והפקה'
        })}`
      : data.manualBatchPreviews?.length > 1
        ? `<div class="ds-fin-manual__batch-previews">
            <div class="ds-fin-manual__batch-review-header">
              <strong>${data.manualBatchPreviews.length} חשבונות יופקו</strong>
              <button type="button" class="ds-btn ds-btn--primary" data-finance-manual-confirm>אישור והפקת ${data.manualBatchPreviews.length} חשבונות</button>
            </div>
            <ul class="ds-fin-manual__batch-split-summary" data-finance-manual-split-summary>
              ${data.manualBatchPreviews.map((p,i)=>{
                const requests=Array.isArray(p.items)?p.items:(p.request?[p.request]:[]);
                const activityIds=requests.map(item=>item?.activity).filter(Boolean);
                if(!activityIds.length && p.activityId) activityIds.push(p.activityId);
                const names=activityIds.map(id=>{
                  const activity=(data.collectionActivities||[]).find(a=>a.row_id===id);
                  return activity?`${activity.activity_name || 'פעילות'} · ${activity.school || ''}`:id;
                });
                return `<li data-finance-manual-split-item="${i}"><strong>חשבון ${i+1}</strong> · ${e(names.join(', ') || p.activityId || 'חשבון')} · ${formatManualMoney(p.quote?.total_amount)} ₪ · ${e(p.splitReason || 'פיצול נדרש')}</li>`;
              }).join('')}
            </ul>
            <details class="ds-fin-manual__batch-preview-list">
              <summary>טיוטות PDF לפי חשבון</summary>
              ${data.manualBatchPreviews.map((p,i)=>manualPdfReviewHtml({
                key:String(i), title:`חשבון ${i+1}`,
                detail:`${(data.collectionActivities||[]).find(a=>a.row_id===p.activityId)?.school || p.activityId}${p.splitReason?` · ${p.splitReason}`:''}`
              })).join('')}
            </details>
          </div>`
        : data.manualPdf
          ? manualPdfReviewHtml({
              key:'single',
              title:'חשבון לבדיקה',
              detail:data.manualQuote?.customer_name_snapshot || d.customer_name || '',
              confirmLabel:'אישור והפקה'
            })
          : ''}` : ''}</div>`;
}
export async function runManualAccount(data,api) {
  if(!data.manualQuote?.revision)throw Error('יש לפתוח תצוגה מקדימה עדכנית');
  data.manualRequestId ||= crypto.randomUUID();
  const account=await api.reserveFinanceManualAccount({...manualRequest(data),revision:data.manualQuote.revision,idempotencyKey:data.manualRequestId});
  try{
    if (String(data.transactionAccountKind || '') === 'donation' && typeof api.setFinanceTransactionAccountKind === 'function') {
      await api.setFinanceTransactionAccountKind(account.id, 'donation');
    }
    return await api.dispatchFinanceTransactionAccount({accountId:account.id});
  }
  catch(error){
    if(api.cancelFinanceTransactionReservation && !['finance_pdf_upload_outcome_unknown','finance_pdf_connection_failed'].includes(error.message)) {
      try { await api.cancelFinanceTransactionReservation(account.id);data.manualRequestId=crypto.randomUUID(); }
      catch { /* keep the original identity if issuance succeeded or is still running */ }
    }
    throw error;
  }
}
