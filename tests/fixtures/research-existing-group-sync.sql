-- Apply after the real poster, approvals and research migrations in a disposable database.
begin;
create function pg_temp.eq(label text, value text, expected text) returns void
language plpgsql as $$begin
  if value is distinct from expected then raise exception '%: expected %, found %',label,expected,value; end if;
end $$;

insert into public.activities(id,row_id,emp_id,school,school_id,gefen_number,activity_season,activity_name,instructor_name,activity_manager)
overriding system value
values (1592,'bloom',101,'בית ספר בדיקה',1,'6089','school_2027','ביומימיקרי','Instructor','Manager'),
  (1593,'ambiguous',101,'בית ספר בדיקה',1,'53828','school_2027','ביומימיקרי חטיבה','Instructor','Manager'),
  (1594,'exact',101,'בית ספר בדיקה',1,'9545','school_2027','בינה מלאכותית','Instructor','Manager');
update public.activities set activity_name='טכנולוגיות החלל',activity_manager='Manager',instructor_name='Instructor'
where row_id='space';
insert into public.activity_idea_settings(activity_id,is_required,template_key)
select id,true,case row_id when 'space' then 'space' when 'exact' then 'ai' else 'biomimicry' end
from public.activities where row_id in ('bloom','ambiguous','exact','space');

insert into central_poster_private.posters(id,activity_id,program,code,creation_id,ticket_hash,state)
select ('04000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'bloom','biomimicry-elementary',
  (410000+n)::text,gen_random_uuid(),sha256(convert_to('existing-research-'||n,'UTF8')),
  jsonb_build_object('participants',jsonb_build_array('תלמידה '||n,'תלמיד '||n),
    'values',jsonb_build_object('poster-project','מוצר '||n,'organism','אורגניזם '||n,
      'short-desc','תיאור '||n,'solution','יישום '||n),
    'modules',jsonb_build_object(
      'research',jsonb_build_object('state',jsonb_build_object('mechanism','מנגנון '||n)),
      'product',jsonb_build_object('state',jsonb_build_object('audience','קהל '||n,'howWorks','הפעלה '||n))))
from generate_series(1,6) n;
insert into central_poster_private.posters(id,activity_id,program,code,creation_id,ticket_hash,state,deleted_at)
select ('04000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'bloom','biomimicry-elementary',
  (410000+n)::text,gen_random_uuid(),sha256(convert_to('deleted-research-'||n,'UTF8')),
  '{"values":{"poster-project":"deleted"}}',now()
from generate_series(7,9) n;
insert into central_poster_private.posters(id,activity_id,program,code,creation_id,ticket_hash,state)
values ('04000000-0000-0000-0000-000000000010','ambiguous','biomimicry-middle','410010',gen_random_uuid(),
  sha256(convert_to('ambiguous-research','UTF8')),'{"values":{"poster-project":"Ambiguous"}}'),
 ('04000000-0000-0000-0000-000000000011','exact','artificial-intelligence','410011',gen_random_uuid(),
  sha256(convert_to('exact-research','UTF8')),'{"values":{"poster-project":"Poster title","ai-integration":"AI"},"participants":["Student"]}');
insert into poster_private.posters(id,activity_id,code,creation_id,ticket_hash,state)
values ('04000000-0000-0000-0000-000000000012','space','410012',gen_random_uuid(),
  sha256(convert_to('spacetech-research','UTF8')),'{"values":{"poster-project":"Space title","poster-students":"One, Two","solution":"Space solution","solution-type":"smart","technology":"Comms"}}');
insert into public.activity_ideas(id,activity_id,group_no,payload,status,version_no)
values ('04000000-0000-0000-0000-000000000013',1593,1,'{"name":"Manual and unrelated"}','draft',0),
 ('04000000-0000-0000-0000-000000000011',1594,1,'{"name":"Approved title"}','approved',1);
insert into public.activity_idea_versions(idea_id,version_no,payload)
values ('04000000-0000-0000-0000-000000000011',1,'{"name":"Approved title"}');

select pg_temp.eq('preview counts six, never deleted',
  (select item->>'new_drafts' from jsonb_array_elements(public.research_sync_preview(1592)->'groups') item),'6');
select pg_temp.eq('preview leaves rows alone',(select count(*)::text from central_poster_private.research_groups),'0');

-- The privileged call requires the reviewed fingerprint. Staff cannot run it.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);
select pg_temp.eq('staff cannot access production sync',has_function_privilege(
 'public.apply_research_sync(text,bigint)','execute')::text,'false');
reset role;

select public.apply_research_sync(public.research_sync_preview(1592)->>'fingerprint',1592) as scope_result \gset
select pg_temp.eq('scope only creates 1592 drafts',
  :'scope_result'::jsonb#>>'{applied,biomimicry-elementary,draft_created}','6');
select pg_temp.eq('scope does not start scheduler',(select enabled::text from central_poster_private.research_sync_control),'false');
select pg_temp.eq('six populated drafts',(select count(*)::text from public.activity_ideas
  where activity_id=1592 and status='draft' and version_no=0
    and payload->>'organism' like 'אורגניזם%' and payload->>'inspiration' like 'יישום%'
    and payload->>'audience' like 'קהל%' and payload->>'members' like 'תלמידה%'
    and payload->>'mechanism' like 'מנגנון%' and payload->>'how_it_works' like 'הפעלה%'),'6');
select pg_temp.eq('gaps stay empty',(select coalesce(max(payload->>'technology'),'') from public.activity_ideas where activity_id=1592),'');
select pg_temp.eq('approved manual association uses the exact UUID',
  public.apply_research_sync(public.research_sync_preview()->>'fingerprint')#>>'{applied,artificial-intelligence,idea_linked}','1');
select pg_temp.eq('separate poster becomes a draft',(select payload->>'technology' from public.activity_ideas i
  join central_poster_private.research_groups r on r.idea_id=i.id where r.poster_id='04000000-0000-0000-0000-000000000012'),'Comms');
select pg_temp.eq('unknown manual idea remains separate',(select count(*)::text from public.activity_ideas where activity_id=1593),'1');
select pg_temp.eq('ambiguous poster remains unlinked',(select count(*)::text from central_poster_private.research_groups where activity_row_id='ambiguous'),'0');
select pg_temp.eq('approved data is unchanged',(select status||':'||(payload->>'name') from public.activity_ideas
  where id='04000000-0000-0000-0000-000000000011'),'approved:Approved title');
select pg_temp.eq('submitted version is untouched',(select payload->>'name' from public.activity_idea_versions
  where idea_id='04000000-0000-0000-0000-000000000011'),'Approved title');
select pg_temp.eq('retry creates no more drafts',
  coalesce(public.apply_research_sync(public.research_sync_preview()->>'fingerprint')#>>'{applied,biomimicry-elementary,draft_created}','0'),'0');
select pg_temp.eq('both Portzot program numbers resolve to the same course',
  (select string_agg(gefen_number,',' order by gefen_number) from central_poster_private.program_activities
    where program='portzot-derech' and season='school_2027'),'3604,67861');
select pg_temp.eq('reuse a Rokhim audience without asking for it again',
  central_poster_private.poster_idea_fields('rokhim-olam','{"values":{"org":"Saved audience"}}')#>>'{proposal,audience}',
  'Saved audience');
select pg_temp.eq('reuse the explanation of the space technology contribution',
  central_poster_private.poster_idea_fields('spacetech','{"values":{"research2":"Saved inspiration"}}')#>>'{proposal,spinoff}',
  'Saved inspiration');

set local role authenticated;
select pg_temp.eq('instructor refresh reads just the target activity',
  jsonb_array_length(public.activity_ideas_workspace('instructor','bloom')->'activities')::text,'1');
select pg_temp.eq('instructor sees linked metadata with the draft',
  (public.activity_ideas_workspace('instructor','bloom')#>'{activities,0,ideas,0,researchGroup}' ? 'posterId')::text,'true');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000106',true);
select pg_temp.eq('an approver cannot use the instructor refresh to read drafts',
  (public.activity_ideas_workspace('instructor','bloom')->'activities')::text,'[]');
reset role;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);

savepoint before_submit_sync;
create temp table sync_links as
  select right(poster_id::text,1) as n,idea_id from central_poster_private.research_groups where activity_row_id='bloom';
grant select on sync_links to authenticated;

-- These poster writes have been queued but the scheduled worker has yet to run.
update central_poster_private.posters p set state=jsonb_set(
  jsonb_set(p.state,'{values,poster-project}',to_jsonb('עדכון '||right(p.id::text,1))),
  '{values,technology}','"Student technology"')
where p.activity_id='bloom' and p.deleted_at is null;

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000106',true);
do $$begin
  perform public.submit_activity_idea_group('bloom',(select idea_id from sync_links where n='1'),true);
  raise exception 'Unassigned approver could submit';
exception when insufficient_privilege then null; end $$;

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);
select public.save_activity_idea('bloom',(select idea_id from sync_links where n='1'),
  '{"technology":"Instructor technology","product_type":"מוצר פיזי"}');
select pg_temp.eq('updated poster is submitted immediately',
  public.submit_activity_idea_group('bloom',(select idea_id from sync_links where n='1'),true)->>'submitted','1');
reset role;
select pg_temp.eq('submitted version has the current poster answer and the instructor addition',
  (select concat_ws(':',payload->>'name',payload->>'technology') from public.activity_idea_versions
   where idea_id=(select idea_id from sync_links where n='1')),'עדכון 1:Instructor technology');
select pg_temp.eq('independent submission leaves the other groups queued',
  (select payload->>'name' from public.activity_ideas where id=(select idea_id from sync_links where n='2')),'מוצר 2');
set local role authenticated;
do $$begin
  perform public.submit_activity_idea_group('bloom',(select idea_id from sync_links where n='1'),true);
  raise exception 'Repeated submission created another version';
exception when raise_exception then
  if sqlerrm<>'activity_ideas_nothing_to_submit' then raise; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000106',true);
select pg_temp.eq('reviewers see only submitted versions and no research identifiers',
  (select count(*)::text from jsonb_array_elements(public.activity_ideas_workspace('approver','bloom')#>'{activities,0,ideas}') i
    where i->'researchGroup'='null'::jsonb and i->>'status'='submitted'),'1');
reset role;
select pg_temp.eq('repeated submission queues one notice',
  (select count(*)::text from public.activity_idea_mail_queue q join public.activity_idea_events e on e.id=q.event_id
    where e.activity_id=1592),'1');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);

set local role authenticated;
select public.submit_activity_idea_group('bloom',(select idea_id from sync_links where n='2'),true) as incomplete_result \gset
reset role;
select pg_temp.eq('incomplete submission returns the fresh draft and only outstanding fields',
  (:'incomplete_result'::jsonb->>'submitted')||':'||(:'incomplete_result'::jsonb#>>'{payload,name}')||':'||
    (:'incomplete_result'::jsonb->'missing_fields' ? 'product_type')::text,'0:עדכון 2:true');
select pg_temp.eq('the synchronized incomplete draft persists without a new version',
  (select concat_ws(':',status,version_no,payload->>'name') from public.activity_ideas
   where id=(select idea_id from sync_links where n='2')),'draft:0:עדכון 2');

savepoint before_unavailable_poster;
update central_poster_private.posters set archived_at=now()
  where id='04000000-0000-0000-0000-000000000003';
set local role authenticated;
do $$begin
  perform public.submit_activity_idea_group('bloom',(select idea_id from sync_links where n='3'),true);
  raise exception 'Archived poster was submitted';
exception when raise_exception then
  if sqlerrm<>'activity_ideas_sync_failed' then raise; end if;
end $$;
reset role;
select pg_temp.eq('failed sync creates no version',
  (select version_no::text from public.activity_ideas where id=(select idea_id from sync_links where n='3')),'0');
rollback to savepoint before_unavailable_poster;

update poster_private.posters set state=jsonb_set(state,'{values,technology}','"Unrelated queued update"')
  where activity_id='space';
set local role authenticated;
select public.save_activity_idea('bloom',idea_id,'{"product_type":"מוצר פיזי"}')
  from sync_links where n<>'1';
select pg_temp.eq('batch submits only the open ideas of the activity',
  public.submit_activity_ideas('bloom')->>'submitted','5');
reset role;
select pg_temp.eq('batch sync refreshes the chosen activity',
  (select count(*)::text from public.activity_idea_versions where idea_id in (select idea_id from sync_links)
    and payload->>'name' like 'עדכון %'),'6');
select pg_temp.eq('batch does not touch the other activity',
  (select payload->>'technology' from public.activity_ideas i join central_poster_private.research_groups g on g.idea_id=i.id
    where g.activity_row_id='space'),'Comms');
rollback to savepoint before_submit_sync;

create temp table first_link as select idea_id from central_poster_private.research_groups
where poster_id='04000000-0000-0000-0000-000000000001';
grant select on first_link to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);
select public.save_activity_idea('bloom',(select idea_id from first_link),
  '{"name":"Must not overwrite","technology":"Instructor answer","product_type":"מוצר פיזי"}');
reset role;
select pg_temp.eq('instructor can fill gaps only',(select payload->>'name' from public.activity_ideas
  where id=(select idea_id from first_link)),'מוצר 1');
update central_poster_private.posters set state=jsonb_set(
  jsonb_set(state,'{values,poster-project}','"תיקון שם"'),'{values,technology}','"Poster answer"')
  || '{"rosterEdited":true,"groupName":"שם קבוצה מעודכן"}'
  where id='04000000-0000-0000-0000-000000000001';
update central_poster_private.posters set state=jsonb_set(state,'{values,poster-students}','"שם מעודכן"')
  where id='04000000-0000-0000-0000-000000000001';
select central_poster_private.drain_research_sync();
select pg_temp.eq('changed source answer updates the owned field',(select payload->>'name' from public.activity_ideas
  where id=(select idea_id from first_link)),'תיקון שם');
select pg_temp.eq('source does not replace an instructor answer',(select payload->>'technology' from public.activity_ideas
  where id=(select idea_id from first_link)),'Instructor answer');
select pg_temp.eq('explicit roster edit refreshes the imported names',(select payload->>'members' from public.activity_ideas
  where id=(select idea_id from first_link)),'שם מעודכן');
select pg_temp.eq('source group name is not discarded',(select group_name from central_poster_private.research_groups
  where idea_id=(select idea_id from first_link)),'שם קבוצה מעודכן');
select pg_temp.eq('code remains stable',(select code from central_poster_private.posters where id='04000000-0000-0000-0000-000000000001'),'410001');
set local role authenticated;
select public.submit_activity_idea_group('bloom',(select idea_id from first_link));
reset role;
update central_poster_private.posters set state=jsonb_set(state,'{values,poster-project}','"Not in submitted version"')
  where id='04000000-0000-0000-0000-000000000001';
select central_poster_private.drain_research_sync();
select pg_temp.eq('submitted idea and snapshot remain untouched',
  (select i.payload->>'name' from public.activity_ideas i where i.id=(select idea_id from first_link)),'תיקון שם');

select public.revert_research_sync((:'scope_result'::jsonb->>'run')::uuid) as undo_result \gset
select pg_temp.eq('undo restores only unchanged records',
  (:'undo_result'::jsonb->>'restored')||':'||(:'undo_result'::jsonb->>'changed'),'5:1');
select pg_temp.eq('undo preserves native posters',(select count(*)::text from central_poster_private.posters
  where activity_id='bloom' and deleted_at is null),'6');
select pg_temp.eq('undo preserves submitted idea',(select status from public.activity_ideas
  where id=(select idea_id from first_link)),'submitted');
select pg_temp.eq('undo removes the five unchanged backfilled ideas',
  (select count(*)::text from public.activity_ideas where activity_id=1592),'1');

select 'RESEARCH_EXISTING_SYNC_OK';
rollback;
