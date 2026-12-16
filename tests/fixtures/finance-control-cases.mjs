import assert from 'node:assert/strict';

export async function financeControlCases(t,{db,migrate,gefen,authority,finish,rows,at,addPayerEmail,gefenReserve}) {
  const value=async (sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
  const reject=async (fn,pattern)=>{
    await db.query('savepoint invalid_input');
    try { await assert.rejects(fn,pattern); } finally { await db.query('rollback to invalid_input'); }
  };
  await db.query(`alter table activities add column course_meeting_hours numeric default 1.5;
    alter table finance_transaction_accounts add column gefen_source_id uuid, add column account_kind text default 'regular';
    insert into contacts_schools(id,authority_id,client_type,email) values(2,1,'authority','finance@example.test');
    insert into funding_sources values('33333333-3333-4333-8333-333333333333','שותף');
    insert into activities(id,row_id,school_id,authority_id,school,funding,price,sessions,activity_name,status)
      select n,'demo-'||n,1,1,'מוסד','רשות+שותף+גפן',9100,'12','מסלול','פתוח' from generate_series(10,25) n;
    insert into activity_funding_sources
      select a.id,s.id,case when s.id='${gefen}' then 4500 else 2300 end
      from activities a cross join funding_sources s where a.id between 10 and 25`);
  const items=JSON.stringify(Array.from({length:16},(_,i)=>({
    activity:'demo-'+(10+i),funder:authority,month:'2026-11-01',draft:{billing_basis:'full_funding'}
  })));
  const quoted=await value('select finance_funder_batch_quote($1)',[items]);
  const id=await value('select (reserve_finance_funder_batch_account($1,$2,$3)).id',[crypto.randomUUID(),items,quoted.revision]);
  const {accountNumber}=await finish(id);
  const snapshot=()=>value('select finance_private.invoice_snapshot($1)',[id]);
  const historicalId=await value(`insert into finance_transaction_accounts(
      idempotency_key,transaction_account_number,cutoff_date,institution_symbol,customer_name_snapshot,
      total_amount,document_status,issue_mode,payment_due_date,generated_filename,payer_key_snapshot,collection_status,replaced_by_account_id)
    values(gen_random_uuid(),'prior-example','2026-10-01','123','מוסד',300,'issued','automatic','2026-11-30',
      'prior.pdf','school:1','awaiting_payment',$1) returning id`,[id]);
  await db.query(`insert into finance_transaction_account_lines(account_id,activity_row_id,activity_name_snapshot,
      activity_price_snapshot,planned_meeting_count_snapshot,hourly_rate_snapshot,billed_hours,amount,funding_snapshot,funding_source_id)
    values($1,'demo-10','מסלול',300,2,100,3,300,'גפן',$2)`,[historicalId,gefen]);
  const historical=()=>value('select finance_private.invoice_snapshot($1)',[historicalId]);
  const untouched=await historical();
  const original=await snapshot();
  assert.equal(original.total_amount,36800);
  await db.query(`update activities set price=9104,sessions=case when id=10 then '13' else '12' end where id between 10 and 25;
    update activity_funding_sources set amount=2304 where activity_id>=10 and funding_source_id='${authority}';
    do $$begin for i in 1..13 loop
      execute format('update activities set date_%s=date ''2026-09-01'' + %s where id between 10 and 25 and sessions::int>=%s',i,i,i);
    end loop;end$$`);
  const sources=()=>value('select jsonb_agg(to_jsonb(a) order by id) from activities a');
  const before=await sources();
  await migrate('20261216133822_finance_activity_refresh');
  const base=(await value('select finance_invoice_revision_context($1)',[id])).baseHash;
  const refresh=(hash=null,key=null)=>value('select finance_activity_refresh($1,$2,$3,$4)',[id,base,hash,key]);
  await t.test('access denied for non-issuer and private quote, comparison performs no writes', async()=>{
    await db.query("set local test.app_role='instructor';set local test.permission='false';set local role authenticated");
    await reject(()=>refresh(),/permission_denied/);
    await reject(()=>value('select finance_private.activity_refresh_quote($1)',[id]),/permission denied/);
    await db.query("reset role;set local test.app_role='admin'");
    const proposed=await refresh();
    assert.equal(proposed.total_amount,36864);
    assert.deepEqual(await snapshot(),original);
    assert.equal(await value('select count(*)::int from finance_private.invoice_revisions'),0);
    await reject(()=>refresh('forged',crypto.randomUUID()),/stale/);
    await db.query('savepoint changed_source');
    await db.query(`update activities set price=9105 where id=10;
      update activity_funding_sources set amount=2305 where activity_id=10 and funding_source_id='${authority}'`);
    await reject(()=>refresh(proposed.refresh_revision,crypto.randomUUID()),/stale/);
    await db.query('rollback to changed_source');
  });
  await t.test('16 mixed-funding courses preserve 288 approved hours, 13 planned dates, number and version history', async()=>{
    const draft=await refresh(), key=crypto.randomUUID();
    const req=await refresh(draft.refresh_revision,key);
    assert.equal((await refresh(draft.refresh_revision,key)).id,req.id);
    const quote=await value('select finance_invoice_revision_quote($1)',[req.id]);
    assert.equal(quote.finance_transaction_account_lines.length,16);
    assert.equal(quote.finance_transaction_account_lines.reduce((sum,l)=>sum+l.billed_hours,0),288);
    assert.equal(quote.finance_transaction_account_lines.filter(l=>l.planned_meeting_count_snapshot===13).length,1);
    for (const l of quote.finance_transaction_account_lines)
      assert.deepEqual([l.activity_price_snapshot,l.funding_amount_snapshot,l.billed_hours,l.hourly_rate_snapshot,l.amount],[9104,2304,18,128,2304]);
    const token=crypto.randomUUID();
    await db.query("set local test.role='service_role'");
    await value('select begin_finance_invoice_revision($1,$2,$3,$4)',[req.id,token,quote.revision,req.requested_by]);
    await value("select finish_finance_invoice_revision($1,$2,$3,'revision.pdf',$4,'drive','folder','item2','https://example.test/revised',null)",[req.id,token,quote.revision,'f'.repeat(64)]);
    await db.query('select release_finance_dispatch($1,$2)',[id,token]);
    await db.query("set local test.role='authenticated'");
    const result=await snapshot();
    assert.deepEqual([result.id,result.transaction_account_number,result.document_revision,result.total_amount],[id,accountNumber,1,36864]);
    assert.deepEqual(await sources(),before);
    assert.deepEqual(await value("select jsonb_agg(snapshot->'total_amount' order by version) from finance_private.invoice_versions where account_id=$1",[id]),[36800,36864]);
    assert.equal((await value('select finance_payment_context()')).balances.find(r=>r.accountId===id).balance,36864);
    assert.equal(await value('select count(*)::int from finance_transaction_accounts'),2);
  });
  const corrected=await snapshot();
  await migrate('20261216110000_finance_gefen_unit_billing');
  await migrate('20261216133823_finance_course_installments');
  await migrate('20261216133824_finance_previous_balances');
  await addPayerEmail();
  const prior=q=>value('select finance_private.previous_balances($1)',[q]);
  const pay=(account_id,activity_row_id,funding_source_id,amount)=>value('select finance_record_receipt($1,$2,$3)',[
    crypto.randomUUID(),{funding_source_id,payer_name:'מוסד',activity_row_id,amount,received_date:'2026-11-15'},
    JSON.stringify([{account_id,activity_row_id,amount}])
  ]);
  await t.test('same activity, funder and payer only, including partial, void and released receipts', async()=>{
    await db.query('savepoint reminders');
    const {payer_key_snapshot,finance_transaction_account_lines}=untouched;
    assert.deepEqual(await prior({payer_key_snapshot,finance_transaction_account_lines}),[],'exclude replaced accounts');
    const [one,two]=corrected.finance_transaction_account_lines;
    const q={payer_key_snapshot:corrected.payer_key_snapshot,finance_transaction_account_lines:[one,one,two]};
    await reject(()=>value('select finance_invoice_reminders($1)',[q]),/permission_denied/);
    await db.query('set local role authenticated');
    await reject(()=>value('select finance_invoice_reminders($1)',[q]),/permission denied/);
    await db.query('reset role');
    assert.deepEqual(await prior({...q,payer_key_snapshot:'school:99'}),[]);
    assert.deepEqual(await prior({...q,finance_transaction_account_lines:[{...one,funding_source_id:gefen}]}),[]);
    assert.deepEqual(await prior({...q,finance_transaction_account_lines:[{...one,activity_row_id:'a'}]}),[]);
    assert.deepEqual(await prior({...q,id}),[]);
    assert.deepEqual((await prior(q)).map(x=>[x.number,x.balance]),[[accountNumber,4608]]);
    const receipt=await pay(id,one.activity_row_id,authority,104);
    assert.equal((await prior(q))[0].balance,4504);
    await db.query('update finance_receipts set voided_at=now() where id=$1',[receipt]);
    assert.equal((await prior(q))[0].balance,4608);
    await db.query('update finance_receipts set voided_at=null where id=$1',[receipt]);
    await db.query('update finance_receipt_allocations set released_at=now() where receipt_id=$1',[receipt]);
    assert.equal((await prior(q))[0].balance,4608);
    await reject(()=>value('update finance_transaction_accounts set replaced_by_account_id=id where id=$1 returning id',[id]),/immutable/);
    await db.query("select finance_cancel_issued_account($1,'test')",[id]);
    assert.deepEqual(await prior(q),[]);
    await db.query('rollback to reminders');
  });
  const plan=async()=> (await rows()).find(r=>r.eligibleMeetings!=null);
  const setup=async (count,final=false)=>{
    const scheduled=count+(final?0:1);
    const dates=Array.from({length:9},(_,i)=>'date_'+(i+1)+'='+
      (i<count ? `date '2026-10-01' + ${i}` : i===count&&!final ? "date '2026-12-05'" : "null"));
    await db.query(`update activities set sessions='${scheduled}',price=${scheduled*192},
      course_hourly_rate=128,${dates.join(',')} where row_id='a';
      update activity_funding_sources set amount=${scheduled*192} where activity_id=1`);
  };
  const gefenRequest=async (r,overrides={})=>{
    const groups=[{activity:'a',funder:gefen,meetings:r.unbilledCount,hours:r.unbilledHours,rate:r.hourlyRate,
      periods:[{month:r.period,revision:r.billingSourceRevision}],...overrides}];
    const q=await value('select finance_gefen_billing_quote($1,$2)',[r.billingCutoff,JSON.stringify(groups)]);
    return {q,groups,cutoff:r.billingCutoff};
  };
  const manual=(r,draft)=>value("select finance_manual_account_quote('a',$1,$2,$3)",[gefen,r.period,draft]);
  await t.test('per-course eligibility matrix and final exceptions, including fewer than three',async()=>{
    for(const [i,bill] of [0,0,0,4,4,6,6,8].entries()){
      await setup(i+1);
      const r=await plan();
      assert.deepEqual([r.eligibleMeetings,r.unbilledCount,r.deferredMeetings,r.issuableAmount,r.eligible],
        [i+1,bill,i+1-bill,192*bill,bill>0]);
    }
    for(const n of [1,2,3,5,7]){
      await setup(n,true);
      const r=await plan();
      assert.deepEqual([r.unbilledCount,r.deferredMeetings,r.issuableAmount],[n,0,192*n]);
      assert.equal((await gefenRequest(r)).q.total_amount,n*192);
    }
  });
  await t.test('manual quantity, forged hours and slots, partial advance and manual dispatch',async()=>{
    await setup(3);
    await reject(async()=>manual(await plan(),{quantity:2}),/billing_blocked/);
    await setup(7);
    const r=await plan();
    await reject(()=>manual(r,{quantity:3}),/course_installment_invalid/);
    await reject(()=>manual(r,{quantity:5}),/course_installment_invalid/);
    await reject(()=>gefenRequest(r,{hours:10.5}),/course_installment_hours/);
    await reject(()=>value("select reserve_finance_transaction_account($1,$2,'123','fake',null,$3)",[
      crypto.randomUUID(),r.billingCutoff,JSON.stringify([{activity_row_id:'a',funding_source_id:gefen,
        issue_mode:'automatic',performance_month:r.period,meeting_slots:[1,2,3,4,5,6,7],expected_amount:1344}])]),/stale_billing_preview/);
    await db.query('savepoint manual');
    const q=await manual(r,{quantity:4});
    const m=await value("select (reserve_finance_manual_account($1,'a',$2,$3,$4,$5)).id",
      [crypto.randomUUID(),gefen,r.period,{quantity:4},q.revision]);
    await finish(m);
    assert.equal(await value('select count(*)::int from finance_billing_claims where account_id=$1',[m]),4);
    await db.query('rollback to manual');
    await db.query('savepoint advance');
    await db.query(`update activities set funding='רשות' where id=1;
      update activity_funding_sources set funding_source_id='${authority}' where activity_id=1`);
    const advance=await value("select finance_manual_account_quote('a',$1,'2026-11-01',$2)",
      [authority,{billing_basis:'full_funding',amount:125.50}]);
    assert.equal(advance.total_amount,125.50);
    await db.query('rollback to advance');
  });
  await t.test('consolidated non-Gefen final installments keep separate quantities, caps and claims',async()=>{
    await db.query('savepoint batch_final');
    await setup(2,true);
    await db.query(`update activities set funding='רשות',course_hourly_rate=null where id=1;
      update activity_funding_sources set funding_source_id='${authority}' where activity_id=1;
      insert into activities(id,row_id,school_id,authority_id,school,funding,price,sessions,activity_name,status,date_1,date_2,date_3)
      values(2,'b',1,1,'מוסד','רשות',576,'3','קורס ב','פתוח','2026-10-01','2026-10-02','2026-10-03');
      insert into activity_funding_sources values(2,'${authority}',576)`);
    const batch=['a','b'].map(activity=>({activity,funder:authority,month:'2026-10-01',draft:{billing_basis:'performance'}}));
    const data=JSON.stringify(batch);
    const q=await value('select finance_funder_batch_quote($1)',[data]);
    assert.equal(q.total_amount,960);
    assert.deepEqual(q.finance_transaction_account_lines.map(l=>l.quantity_snapshot).sort(),[2,3]);
    const reserved=await value('select (reserve_finance_funder_batch_account($1,$2,$3)).id',[crypto.randomUUID(),data,q.revision]);
    await finish(reserved);
    assert.equal(await value('select count(*)::int from finance_billing_claims where account_id=$1',[reserved]),5);
    await db.query('rollback to batch_final');
  });
  await t.test('odd workshop and tour quantities remain unit based',async()=>{
    await db.query('savepoint services');
    for(const type of ['workshop','tour']){
      await setup(type==='workshop'?3:1,true);
      await db.query("update activities set activity_type=$1,course_hourly_rate=null where id=1",[type]);
      const r=(await rows()).find(x=>x.eligible);
      const q=(await gefenRequest(r,{rate:100,hours:0})).q;
      assert.equal(q.total_amount,type==='workshop'?300:100);
      assert.equal(q.finance_transaction_account_lines[0].billed_hours,0);
    }
    await db.query('rollback to services');
  });
  await t.test('three October slots carry into November for one validated installment, dates preserved',async()=>{
    await db.query('savepoint spanning');
    await setup(4);
    await db.query("update activities set date_4='2026-11-05' where row_id='a'");
    const r=await plan();
    assert.equal(r.billableMeetings,4);
    assert.deepEqual(r.unbilledSlots.map(s=>s.date),['2026-10-01','2026-10-02','2026-10-03','2026-11-05']);
    const request=await gefenRequest(r);
    const reserved=await gefenReserve(request);
    await finish(reserved.id);
    await reject(()=>gefenReserve(request),/billing_blocked|stale_billing_preview|gefen_billing_periods_read_only/);
    await db.query("update activities set price=1000 where row_id='a';update activity_funding_sources set amount=1000 where activity_id=1");
    const hash=(await value('select finance_invoice_revision_context($1)',[reserved.id])).baseHash;
    const preview=await value('select finance_activity_refresh($1,$2)',[reserved.id,hash]);
    assert.equal(preview.lines[0].finance_transaction_account_meetings.length,4);
    await db.query('rollback to spanning');
  });
  await setup(5);
  const first=await gefenRequest(await plan());
  const firstKey=crypto.randomUUID();
  const issued=await gefenReserve(first,firstKey);
  const initial=await finish(issued.id);
  assert.deepEqual(initial.previousBalances,[]);
  assert.equal((await gefenReserve(first,firstKey)).id,issued.id);
  assert.equal((await plan()).deferredMeetings,1);
  await t.test('carry across months, final two, service snapshot and no repeat claims or double collection',async()=>{
    await pay(issued.id,'a',gefen,100);
    await at('2026-12-15T12:00:00+02:00');
    const r=await plan();
    assert.deepEqual([r.eligibleMeetings,r.billableMeetings,r.deferredMeetings],[2,2,0]);
    const second=await gefenRequest(r);
    assert.equal(second.q.total_amount,384);
    const expected=[{number:initial.accountNumber,period:'10/2026',balance:668}];
    assert.deepEqual(await prior(second.q),expected);
    const final=await gefenReserve(second);
    const result=await finish(final.id);
    assert.deepEqual(result.previousBalances,expected);
    assert.equal(await value("select count(distinct meeting_slot)::int from finance_billing_claims where activity_row_id='a'"),6);
    assert.equal(await value("select sum(claimed_amount)::int from finance_billing_claims where activity_row_id='a'"),1152);
    assert.equal((await rows()).filter(x=>x.eligible).length,0);
    await pay(issued.id,'a',gefen,668);
    assert.deepEqual(await prior({...second.q,id:final.id}),[]);
    await db.query("set local test.role='service_role'");
    assert.deepEqual(await value("select finance_invoice_reminders(null,$1)",[final.id]),expected);
    assert.deepEqual(await value("select finance_invoice_reminders(null,$1)",[id]),[]);
    await db.query("set local test.role='authenticated'");
  });
  assert.deepEqual(await snapshot(),corrected);
  assert.deepEqual(await historical(),untouched,'historical header, PDF metadata and lines remain unchanged');
}
