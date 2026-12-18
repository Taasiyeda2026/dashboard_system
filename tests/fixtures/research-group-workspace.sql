-- Run after the dashboard and both poster schemas on a disposable database.
begin;
update central_poster_private.program_rollout set cloud_enabled=true where program='premium';
create temp table qa_workspace(key text primary key,value text);
grant all on qa_workspace to authenticated,anon;
create function pg_temp.eq(check_name text,actual text,expected text) returns void
language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception '%: expected %, got %', check_name,expected,actual;
  end if;
end $$;
insert into public.activity_idea_settings(activity_id,is_required,template_key)
select id,true,'general' from public.activities where row_id='premium-960';

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);
select pg_temp.eq('bulk creates two',public.research_group_workspace('create',
  '{"program":"premium","activityId":"premium-960","count":2,"requestId":"60000000-0000-0000-0000-000000000001"}')->>'created','2');
select pg_temp.eq('retry returns original',public.research_group_workspace('create',
  '{"program":"premium","activityId":"premium-960","count":2,"requestId":"60000000-0000-0000-0000-000000000001"}')->>'created','2');
select pg_temp.eq('next batch',public.research_group_workspace('create',
  '{"program":"premium","activityId":"premium-960","count":1,"requestId":"60000000-0000-0000-0000-000000000002"}')->>'created','1');
select pg_temp.eq('SpaceTech uses its existing backend',public.research_group_workspace('create',
  '{"program":"spacetech","activityId":"space","count":1,"requestId":"60000000-0000-0000-0000-000000000003"}')->>'created','1');
reset role;
select pg_temp.eq('stable numbering', (select string_agg(group_no::text,',' order by group_no)
  from central_poster_private.research_groups where activity_row_id='premium-960'),'1,2,3');
select pg_temp.eq('no submission on creation',(select count(*)::text from public.activity_idea_versions),'0');
select pg_temp.eq('four distinct codes',(select count(distinct code)::text from
  (select code from central_poster_private.posters union all select code from poster_private.posters) p),'4');
insert into qa_workspace select 'group',poster_id::text from central_poster_private.research_groups
  where activity_row_id='premium-960' and group_no=1;
insert into qa_workspace select 'other',poster_id::text from central_poster_private.research_groups
  where activity_row_id='premium-960' and group_no=2;
insert into qa_workspace select 'code',code from central_poster_private.posters where id::text=(select value from qa_workspace where key='group');
insert into qa_workspace select 'idea',idea_id::text from central_poster_private.research_groups
  where poster_id::text=(select value from qa_workspace where key='group');
insert into qa_workspace values ('session',repeat('a',64));

set local role anon;
select set_config('request.jwt.claim.sub','',true);
select pg_temp.eq('global code picks course',public.research_group_workspace('resume',jsonb_build_object(
  'code',(select value from qa_workspace where key='code'), 'session',(select value from qa_workspace where key='session')))->>'program','premium');
select pg_temp.eq('group session isolated',public.research_group_workspace('load',jsonb_build_object(
  'program','premium','session',(select value from qa_workspace where key='session'),
  'id',(select value from qa_workspace where key='other')))->>'error','denied');
insert into qa_workspace values ('patch','{"program":"premium","version":0,"name":"","members":["תלמיד א","תלמיד ב"],
  "proposal":{"name":"שם","product_type":"מוצר פיזי","audience":"א","solution":"פתרון","technology":"ב"}}');
select pg_temp.eq('unnamed group can save',public.research_group_workspace('save',
  (select value::jsonb from qa_workspace where key='patch') || jsonb_build_object(
    'id',(select value from qa_workspace where key='group'),'session',(select value from qa_workspace where key='session')))->>'version','1');
select pg_temp.eq('stale writer rejected',public.research_group_workspace('save',
  (select value::jsonb from qa_workspace where key='patch') || jsonb_build_object(
    'id',(select value from qa_workspace where key='group'),'session',(select value from qa_workspace where key='session')))->>'error','conflict');
reset role;
select pg_temp.eq('synced members',(select payload->>'members' from activity_ideas
  where id::text=(select value from qa_workspace where key='idea')),'תלמיד א, תלמיד ב');
select pg_temp.eq('no submission on save',(select count(*)::text from public.activity_idea_versions),'0');

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);
select public.submit_activity_idea_group('premium-960',(select value::uuid from qa_workspace where key='idea'));
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000106',true);
select public.save_activity_idea_decision((select value::uuid from qa_workspace where key='idea'),'needs_fix','הערה לתיקון');
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select pg_temp.eq('unreleased reason stays private',public.research_group_workspace('load',jsonb_build_object(
  'program','premium','session',(select value from qa_workspace where key='session'),
  'id',(select value from qa_workspace where key='group')))->>'feedback',null);
select pg_temp.eq('group can work after submit',public.research_group_workspace('save',
  jsonb_set((select value::jsonb from qa_workspace where key='patch'),'{proposal,name}','"שם חדש"') || jsonb_build_object(
    'version',1,'name','שם קבוצה','id',(select value from qa_workspace where key='group'),
    'session',(select value from qa_workspace where key='session')))->>'version','2');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000106',true);
select public.release_activity_idea_group('premium-960',(select value::uuid from qa_workspace where key='idea'));
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select pg_temp.eq('released reason is visible',public.research_group_workspace('load',jsonb_build_object(
  'program','premium','session',(select value from qa_workspace where key='session'),
  'id',(select value from qa_workspace where key='group')))->>'feedback','הערה לתיקון');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);
select public.submit_activity_idea_group('premium-960',(select value::uuid from qa_workspace where key='idea'));
reset role;
select pg_temp.eq('submitted history unchanged',(select string_agg(payload->>'name',',' order by version_no)
  from activity_idea_versions where idea_id::text=(select value from qa_workspace where key='idea')),'שם,שם חדש');
select 'RESEARCH_GROUP_WORKSPACE_OK';
rollback;
