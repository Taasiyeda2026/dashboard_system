import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const front=await readFile(new URL('../frontend/src/screens/finance-manual-account.js',import.meta.url),'utf8');
const sql=await readFile(new URL('../supabase/migrations/20261104102100_finance_manual_gefen_same_school_batch.sql',import.meta.url),'utf8');
const pdf=await readFile(new URL('../supabase/functions/finance-transaction-accounts/index.ts',import.meta.url),'utf8');

test('manual Gefen full-funding groups by school and funder, not activity ID',()=>{
 assert.match(front,/const fullGefen=gefen && entry\.request\.draft\?\.billing_basis==='full_funding'/);
 assert.match(front,/fullGefen \? `gefen:\$\{payerKey\}:\$\{entry\.request\.funder\}` : `gefen:\$\{entry\.id\}`/);
});
test('server permits Gefen batch only for full-funding claims',()=>{
 assert.match(sql,/gefenFunding'\)::boolean,true\)\s*and q->>'billing_basis' is distinct from 'full_funding'/);
 assert.match(sql,/is distinct from funder_id/);
 assert.match(sql,/payer_key_snapshot' is distinct from payer_key/);
 assert.match(sql,/expected_revision/);
});
test('billed Gefen lines retain monthly classification in combined invoice',()=>{
 assert.match(sql,/case when coalesce\(\(s->>'gefenFunding'\)::boolean,false\) then 'monthly' else 'completion' end/);
});
test('manual PDF addresses the payer and keeps the billed school in line items',()=>{
 assert.match(pdf,/const addressee = clean\(account\.customer_name_snapshot\) \|\| clean\(account\.payer_identity_snapshot\)/);
 assert.match(pdf,/\['workshop', 'tour', 'סדנה', 'סיור'\]/);
});

test('Gefen performance PDF uses reserved hourly rate and hours; full funding keeps legacy fallback',()=>{
 assert.match(pdf,/const hours = gefenPerformance \? Number\(line\.billed_hours\)/);
 assert.match(pdf,/if \(gefenPerformance\) return Number\(line\.hourly_rate_snapshot\)/);
 assert.match(pdf,/planned_sessions_from_source \?\? line\.planned_meeting_count_snapshot/);
 assert.match(pdf,/const funderAmount = Number\(line\.funding_amount_snapshot\)/);
 assert.match(pdf,/funderAmount \/ \(plannedMeetings \* meetingHours\)/);
 assert.match(pdf,/gefenFunding && row\.category === 'course'/);
 assert.match(pdf,/const serviceLabel = hasWorkshops && hasTours/);
 assert.match(pdf,/drawRight\(page, regular, `לתשלום עד:/);
});
