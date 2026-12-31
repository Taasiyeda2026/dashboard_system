import { activityGrant } from '../frontend/src/activity-policy.js';
import { headerNavGridHtml } from '../frontend/src/screens/shared/act-nav-grid.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const API_FILE = new URL('../frontend/src/api.js', import.meta.url);
const BIND_FORM_FILE = new URL('../frontend/src/screens/shared/bind-activity-edit-form.js', import.meta.url);
const MAIN_FILE = new URL('../frontend/src/main.js', import.meta.url);
const EDIT_REQUESTS_FILE = new URL('../frontend/src/screens/edit-requests.js', import.meta.url);
const EXCEPTIONS_FILE = new URL('../frontend/src/screens/exceptions.js', import.meta.url);

test('edit request submission keeps persistent pending status with request id', async () => {
  const source = await readFile(BIND_FORM_FILE, 'utf8');
  assert.match(source, /הבקשה נשלחה לאישור\. סטטוס: ממתין לאישור/);
  assert.match(source, /lastEditRequestId/);
  assert.match(source, /requestResult\?\.request_id/);
});

test('admin edit request badge and review permission include can_review_requests', async () => {
  const apiSource = await readFile(API_FILE, 'utf8');
  const mainSource = await readFile(MAIN_FILE, 'utf8');
  assert.match(apiSource, /canReviewEditRequestsUser/);
  assert.match(apiSource, /return canReviewRequests\(user\)/);
  assert.match(apiSource, /\.in\('status',\s*openStatuses\)/);
  assert.match(mainSource, /approvalNavigationBadges/);
  assert.match(mainSource, /app:edit-requests-updated/);
});

test('review approval applies requested values to activities and refreshes requests', async () => {
  const apiSource = await readFile(API_FILE, 'utf8');
  const screenSource = await readFile(EDIT_REQUESTS_FILE, 'utf8');
  const sql = await readFile(new URL('../supabase/migrations/20261215131500_activity_role_requests.sql',import.meta.url),'utf8');
  assert.match(apiSource, /activityWorkflow\('review_activity_request'/);
  assert.match(sql, /edit_request_already_reviewed/);
  assert.match(sql, /update public.activities a set[\s\S]*update public.edit_requests set status=decision/);
  assert.match(apiSource, /activity_not_found_or_forbidden/);
  assert.match(screenSource, /הבקשה אושרה והשינוי נשמר בפעילויות/);
  assert.match(screenSource, /app:edit-requests-updated/);
});

test('exceptions save flow explains resolved exception removal and offers activities navigation', async () => {
  const source = await readFile(EXCEPTIONS_FILE, 'utf8');
  assert.match(source, /הפעילות נשמרה בהצלחה\. החריגה תוקנה ולכן הפעילות הוסרה ממסך החריגות/);
  assert.match(source, /data-exception-go-activities/);
  assert.match(source, /route: 'activities'/);
});


test('approval header distinguishes approvals awaiting my action from approvals I sent',async()=>{
 const html=headerNavGridHtml({routes:['activities','edit-requests'],route:'edit-requests'},
   {editRequests:5,editRequestsIncoming:3,editRequestsSent:2});
 assert.match(html,/title="ממתינות לטיפולי"/);
 assert.match(html,/title="שלחתי – ממתינות לתשובה"/);
 assert.match(html,/ds-nav-count-badge--edit-requests-sent[^>]+>2<\/span>/);
 assert.match(html,/ds-nav-count-badge--edit-requests[^>]+>3<\/span>/);
 const empty=headerNavGridHtml({routes:['edit-requests'],route:'edit-requests'},
   {editRequests:0,editRequestsIncoming:0,editRequestsSent:0});
 assert.doesNotMatch(empty,/ds-nav-count-badge/);
});
test('approval buckets keep requests I submitted, including approved and rejected statuses',async()=>{
 const source=await readFile(EDIT_REQUESTS_FILE,'utf8');
 const start=source.indexOf('const OPEN_STATUSES = ');
 const end=source.indexOf('export const editRequestsScreen = ',start);
 assert.ok(start>0 && end>start);
 const code=source.slice(start,end).replace('export function ','function ');
 const {approvalViewBuckets}=runInNewContext(code+'\n({approvalViewBuckets})',{
   COURSE_ASSIGNMENT_MANAGER_APPROVAL_REQUEST_TYPE:'course_assignment_exception',
   COURSE_MEETING_SUBSTITUTE_REQUEST_TYPE:'course_meeting_substitution'
 });
 const mk=(id,owner,status,type='edit_activity')=>({
   request_id:id,requested_by_user_id:owner,requested_at:'2026-10-21',status,
   request_type:type,fields:type==='edit_activity'?[{field_name:'notes',new_value:'test'}]:[],
   can_approve:true
 });
 const result=approvalViewBuckets({currentUserId:'admin1',canReview:true,groups:[
   mk('one','other','pending'),mk('two','admin1','pending'),mk('three','admin1','approved'),
   mk('four','admin1','rejected'),mk('five','admin1','conflict'),
   mk('six','other','approved')
 ]});
 assert.deepEqual(Array.from(result.incoming,x=>x.request_id),['one','two','five']);
 assert.equal(result.ownOpen.length,2);
 assert.equal(result.ownResolved.length,2);
 assert.deepEqual(Array.from(result.ownResolved,x=>x.status).sort(),['approved','rejected']);
 const ownOnly=approvalViewBuckets({currentUserId:'sender',canReview:false,groups:[mk('other','other','pending'),mk('my','sender','pending')]});
 assert.equal(ownOnly.incoming.length,0);
 assert.equal(ownOnly.ownOpen.length,1);
});
test('badge count deduplicates specialized requests and includes own pending submissions',async()=>{
 const source=await readFile(API_FILE,'utf8');
 const start=source.indexOf('  editRequestsBadgeCounts: async () => {');
 const end=source.indexOf('  editRequestsOpenCount: async () => {',start);
 assert.ok(start>=0 && end>start);
 const code=source.slice(start,end).trim().replace(/,\\s*$/,'');
 const rows=[
   {request_id:'in-1',requested_by_user_id:'other',status:'pending',request_type:'edit_activity'},
   {request_id:'out-1',requested_by_user_id:'u1',status:'pending',request_type:'edit_activity'},
   {request_id:'schedule-1',requested_by_user_id:'other',status:'pending',request_type:'course_assignment_exception'}
 ];
 const query={select(){return this},in(){return Promise.resolve({data:rows,error:null})}};
 const supabase={
   from:()=>query,
   rpc:name=>({select:async columns=>{
     assert.equal(columns,'request_id,requested_by_user_id,request_type,status');
     return {error:null,data:name==='course_assignment_manager_approval_requests'
     ? [rows[2],{request_id:'schedule-2',requested_by_user_id:'u1',status:'pending',request_type:'course_assignment_exception'}]
     : [{request_id:'sub-1',requested_by_user_id:'other',status:'pending',request_type:'course_meeting_substitution'}]}; }})
 };
 const object=runInNewContext('({'+code+'})',{supabase,state:{user:{user_id:'u1',role:'admin'}},
   canReviewEditRequestsUser:()=>true, activityGrant});
 const counts=await object.editRequestsBadgeCounts();
 assert.deepEqual(JSON.parse(JSON.stringify(counts)),{incoming:3,sent:2,total:5});
});
test('approval indicator refreshes on request changes and when another user completes review',async()=>{
 const source=await readFile(MAIN_FILE,'utf8');
 assert.match(source,/editRequestsBadgeCounts\(\)/);
 assert.match(source,/app:edit-requests-updated/);
 assert.match(source,/visibilitychange/);
 assert.match(source,/setInterval\(\(\) =>/);
 assert.match(source,/openEditRequestsSentCount/);
 assert.match(source,/openEditRequestsIncomingCount/);
 assert.match(source,/openEditRequestsSentCount/);
 const screen=await readFile(EDIT_REQUESTS_FILE,'utf8');
 assert.match(screen,/data-er-sent-pending/);
 assert.match(screen,/data-er-sent-resolved/);
 assert.match(screen,/legacy\(ownOpen,false,true\)/);
});


test('the approval header route is visible to Gil, Hila, Eden and all activity-enabled staff',async()=>{
 const source=await readFile(API_FILE,'utf8');
 const start=source.indexOf('  const canViewEditRequests = ',source.indexOf('function buildBootstrapFromUser('));
 const end=source.indexOf(';',start);
 assert.ok(start>0 && end>start,'Canonical bootstrap contains edit-requests route eligibility');
 const expression=source.slice(start,end+1)+'; return canViewEditRequests;';
 const eligible=(user)=>new Function(
   'role','flat','canReviewRequests','canRequestEdit',
   'canRequestCreateActivity','permissionFlagYes','effectivePersonalReportsAccess','profileRow',
   'isAssociationChairViewer',expression
 )(
     user.role,
     { ...user.permissions, user_id: user.user_id, role: user.role },
     !!user.review,!!user.canRequest,()=>!!user.canCreate,
     value=>value==='yes' || value===true,()=>false,null,
     (flat)=>String(flat?.user_id || '') === '3090'
 );
 for(const [name,user] of Object.entries({
   'גיל נאמן':{role:'activities_manager',permissions:{view_activities:'yes'},canRequest:true},
   'הילה רוזן':{role:'activities_manager',permissions:{view_activities:'yes'},review:true},
   'עדן כהן':{role:'operation_manager',permissions:{view_activities:'yes'},review:true},
   'צוות נוסף':{role:'authorized_user',permissions:{view_activities:'yes'}}
 })){
   assert.equal(eligible(user),true,name+' can view approval status even without approval privileges');
 }
 assert.equal(eligible({role:'instructor',permissions:{view_activities:'no'}}),false,
   'Instructor routes do not receive the staff approval status workspace');
 assert.equal(eligible({role:'authorized_user',permissions:{view_activities:'yes'},user_id:'3090'}),false,
   'Association chair does not receive the approvals workspace');
});
test('each manager sees only their own pending sent requests and actual reviewer work',async()=>{
 const source=await readFile(API_FILE,'utf8');
 const start=source.indexOf('  editRequestsBadgeCounts: async () => {');
 const end=source.indexOf('  editRequestsOpenCount: async () => {',start);
 assert.ok(start>0 && end>start);
 const code=source.slice(start,end).trim().replace(/,\s*$/,'');
 let data=[
   {request_id:'g1',requested_by_user_id:'5000',status:'pending',request_type:'edit_activity'},
   {request_id:'h1',requested_by_user_id:'1500',status:'pending',request_type:'edit_activity'},
   {request_id:'e1',requested_by_user_id:'6000',status:'pending',request_type:'edit_activity'},
   {request_id:'other1',requested_by_user_id:'other',status:'pending',request_type:'edit_activity'},
   {request_id:'sched1',requested_by_user_id:'other',status:'pending',request_type:'course_assignment_exception'},
   {request_id:'sub1',requested_by_user_id:'other',status:'pending',request_type:'course_meeting_substitution'}
 ];
 const make=({id,role,canReview,expected})=>{
   const supabase={
     from:()=>({select(){return this;},in(){return Promise.resolve({data,error:null});}}),
     rpc:()=>({select:async()=>({data:[],error:null})})
   };
   const context={state:{user:{user_id:id,role}},supabase,canReviewEditRequestsUser:()=>canReview,activityGrant};
   const impl=runInNewContext('({'+code+'})',context);
   return impl.editRequestsBadgeCounts().then(counts=>
     assert.deepEqual(JSON.parse(JSON.stringify(counts)),expected,id));
 };
 // Backend RLS limits activity managers to their own requests, regardless
 // of any legacy review flag (Hila has that flag but cannot review other users).
 data=data.filter(row=>row.requested_by_user_id==='5000');
 await make({id:'5000',role:'activities_manager',canReview:false,
   expected:{incoming:0,sent:1,total:1}});
 data=[{request_id:'h1',requested_by_user_id:'1500',status:'pending',request_type:'edit_activity'}];
 await make({id:'1500',role:'activities_manager',canReview:true,
   expected:{incoming:0,sent:1,total:1}});
 data=[
   {request_id:'e1',requested_by_user_id:'6000',status:'pending',request_type:'edit_activity'},
   {request_id:'other1',requested_by_user_id:'other',status:'pending',request_type:'edit_activity'},
   {request_id:'sched1',requested_by_user_id:'other',status:'pending',request_type:'course_assignment_exception'},
   {request_id:'sub1',requested_by_user_id:'other',status:'pending',request_type:'course_meeting_substitution'}
 ];
 await make({id:'6000',role:'operation_manager',canReview:false,
   expected:{incoming:0,sent:1,total:1}});
});
test('non-reviewer with legacy flag gets requester-only approval data, not other users',async()=>{
 const source=await readFile(API_FILE,'utf8');
 const scope=source.slice(source.indexOf('  editRequests: async ({ signal = null } = {}) => {'),source.indexOf('  editRequestsBadgeCounts: async () => {'));
 assert.match(scope,/const canReview = canReviewEditRequestsUser\(\)\s*&& \(role === 'admin' \|\| role === 'operation_manager'\)/);
 assert.match(scope,/requested_by_user_id/);
 const status=await readFile(EDIT_REQUESTS_FILE,'utf8');
 assert.match(status,/ownResolved:own\.filter\(g=>!isOpen\(g\)\)/);
});

test('approval list batches 298 activity lookups and preserves request context', async () => {
  const source = await readFile(API_FILE, 'utf8');
  const start = source.indexOf('  editRequests: async ({ signal = null } = {}) => {');
  const end = source.indexOf('  editRequestsBadgeCounts: async () => {', start);
  const code = source.slice(start, end).trim().replace(/,$/, '');
  const rows = Array.from({ length: 298 }, (_, index) => ({
    source_row_id: 'A-' + index,
    requested_by_user_id: 'another-user'
  }));
  const activityBatches = [];
  const noteBatches = [];
  const select = (table) => {
    if (table === 'edit_requests') return { order: async () => ({ data: rows }) };
    if (table === 'operations_private_notes') return {
      eq(column, value) {
        assert.equal(column, 'source_sheet');
        assert.equal(value, 'activities');
        return this;
      },
      async in(column, ids) {
        assert.equal(column, 'source_row_id');
        noteBatches.push(ids.length);
        return { data: ids.includes('A-297') ? [{ source_row_id: 'A-297', note_text: 'Restricted' }] : [] };
      }
    };
    assert.equal(table, 'activities');
    return {
      async in(column, ids) {
        assert.equal(column, 'row_id');
        activityBatches.push(ids.length);
        return { data: ids.map(row_id => ({ row_id, activity_name: row_id, operations_private_notes: 'Legacy' })) };
      }
    };
  };
  const { editRequests } = runInNewContext('({' + code + '})', {
    supabase: { from: table => ({ select: () => select(table) }) },
    state: { user: { role: 'operation_manager', user_id: 'reviewer' } },
    activityGrant: (await import('../frontend/src/activity-policy.js')).activityGrant,
    canReviewEditRequestsUser: () => true,
    normalizeActivityRow: row => row,
    enrichActivitiesWithFundingSources: async rows => rows,
    readContactsForSchool2027Activities: async () => [],
    withResolvedSchool2027Contact: row => row,
    parseJsonishArray: value => value || [],
    buildEditRequestGroups: (requests, canReview, activities) => ({ requests, canReview, activities })
  });
  const result = await editRequests();
  assert.deepEqual(activityBatches, [40, 40, 40, 40, 40, 40, 40, 18]);
  assert.deepEqual(noteBatches, activityBatches);
  assert.equal(result.requests.length, 298);
  assert.equal(result.activities['A-297'].activity_name, 'A-297');
  assert.equal(result.activities['A-297'].private_note, 'Restricted');
  assert.equal(result.activities['A-297'].operations_private_notes, undefined);
  assert.equal(result.canReview, true);
});
