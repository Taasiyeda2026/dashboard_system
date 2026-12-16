// Account-only billing values. Source rows and real meeting slots stay immutable.
export const gefenBillingKey = row => JSON.stringify([row.activityRowId,row.fundingSourceId]);
export const gefenUnitBilling = row => ['workshop','tour'].includes(String(row.activityType || row.activity_type || '').toLowerCase());
export function gefenBillingGroups(lines) {
  const groups=new Map();
  for(const row of lines){
    const key=gefenBillingKey(row);
    if(!groups.has(key))groups.set(key,{key,rows:[],activityRowId:row.activityRowId,fundingSourceId:row.fundingSourceId,activityName:row.activityName,meetings:0,hours:0,amount:0});
    const group=groups.get(key);group.rows.push(row);group.meetings+=Number(row.unbilledCount||0);group.hours+=Number(row.unbilledHours||0);group.amount+=Number(row.issuableAmount||0);
  }
  return [...groups.values()].map(group=>{
    // Billing rows already resolve contract, approved order, scope and prior edits.
    // A capped period amount is not an hourly price.
    const unitBilling=gefenUnitBilling(group.rows[0]);
    if(unitBilling)return {...group,unitBilling,hours:0,rate:group.meetings>0?Number((group.amount/group.meetings).toFixed(6)):0};
    const rates=new Set(group.rows.map(row=>Number(row.hourlyRate || row.approvedGefenRate))
      .filter(rate=>Number.isFinite(rate) && rate>0).map(rate=>Number(rate.toFixed(6))));
    const fallback=group.hours>0 ? group.amount/group.hours : group.amount;
    const rate=rates.size>1 ? null : (rates.values().next().value ?? Number(fallback.toFixed(6)));
    return {...group,rate,unitBilling:false};
  });
}
export function gefenBillingValues(data,group){
  const saved=data.gefenBillingOverrides?.[group.key];
  // Bind edits to the exact source periods/revisions; refreshing changed source
  // must never silently reuse approval for a different set of meetings.
  const sourceKey=JSON.stringify([group.rate,group.unitBilling,group.rows.map(r=>[r.period,r.billingSourceRevision])]);
  return {...{meetings:group.meetings,hours:group.hours,rate:group.rate},...(saved?.sourceKey===sourceKey?saved.values:{}),meetings:group.meetings,unitBilling:group.unitBilling,sourceKey};
}
export function gefenBillingAmount(values){return Math.round((Number(values.unitBilling?values.meetings:values.hours)*Number(values.rate)+Number.EPSILON)*100)/100;}
export function updateGefenBillingValue(data,lines,key,field,value){
  if(!['hours','rate'].includes(field))return false;
  const group=gefenBillingGroups(lines).find(g=>g.key===key);if(!group||(group.unitBilling&&field==='hours'))return false;
  const current=gefenBillingValues(data,group);
  data.gefenBillingOverrides||={};
  data.gefenBillingOverrides[key]={sourceKey:current.sourceKey,values:{hours:current.hours,rate:current.rate,[field]:value}};
  data.transactionIssuancePreview=null;data.pendingTransactionApproval=null;
  return true;
}
export function gefenBillingRequest(data,account,cutoffDate){
  return {cutoffDate,groups:gefenBillingGroups(account.lines).map(group=>{
    if(group.rate===null)throw Error('נמצאו תעריפים שונים לאותה פעילות אצל אותו מממן. יש לבדוק את פרטי החיוב.');
    const v=gefenBillingValues(data,group);
    if(!Number.isInteger(Number(v.meetings))||Number(v.meetings)<=0||(!v.unitBilling&&(!Number.isFinite(Number(v.hours))||Number(v.hours)<=0))||!Number.isFinite(Number(v.rate))||Number(v.rate)<=0||!(gefenBillingAmount(v)>0))throw Error(`${account.schoolName || account.customerName || ''} · ${group.activityName}: ${v.unitBilling?'יש להזין מחיר חיובי ליחידה וכמות תקינה.':'יש להזין שעות ומחיר לשעה חיוביים. מספר המפגשים נקבע לפי מועדי הפעילות.'}`);
    if(!v.unitBilling && group.rows.some(r=>r.eligibleMeetings!=null) && Number(v.hours)>Number(group.hours.toFixed(6)))
      throw Error('שעות החיוב חורגות מהיקף המפגשים שנבחרו לחיוב.');
    return {activity:group.activityRowId,funder:group.fundingSourceId,meetings:Number(v.meetings),hours:v.unitBilling?0:Number(v.hours),rate:Number(v.rate),periods:group.rows.map(row=>({month:row.period,revision:row.billingSourceRevision}))};
  })};
}
