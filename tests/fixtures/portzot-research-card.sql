-- Local acceptance with synthetic data. Run against the disposable combined
-- dashboard/poster fixture after the research workspace migration.
begin;
create temp table portzot_test(key text primary key,value text);
grant all on portzot_test to authenticated,anon;
create function pg_temp.check_value(label text,actual text,expected text) returns void
language plpgsql as $$
begin
  if actual is distinct from expected then raise exception '%: expected %, got %',label,expected,actual; end if;
end $$;

select pg_temp.check_value('completion follows the six original stages',
  central_poster_private.portzot_card_status('{"product_name":"שם","problem":"בעיה","audience":"קהל","solution":"פתרון",
    "product_type":"physical","essential_1":"א","essential_2":"ב","essential_3":"ג","flow_1":"א","flow_2":"ב","flow_3":"ג",
    "flow_4":"ד","friction_fix":"שיפור","input_data":"קלט","processing":"עיבוד","output_data":"פלט",
    "check_problem":true,"check_features":true,"check_flow":true,"check_tech":true}'),'completed');

insert into public.activities(row_id,emp_id,school,school_id,gefen_number,activity_season,activity_name,instructor_name,activity_manager)
values ('portzot-test',101,'Test School',1,'67861','school_2027','פורצות דרך','Instructor','Manager');
insert into public.activity_idea_settings(activity_id,is_required,template_key)
select id,true,'general' from public.activities where row_id='portzot-test';

set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);
select pg_temp.check_value('create two existing group identities',public.research_group_workspace('create',
  '{"program":"portzot-derech","activityId":"portzot-test","count":2,"requestId":"60000000-0000-0000-0000-400000000001"}')->>'created','2');
reset role;
insert into portzot_test select case r.group_no when 1 then 'group' else 'other' end,r.poster_id::text
  from central_poster_private.research_groups r where activity_row_id='portzot-test';
insert into portzot_test select 'code',code from central_poster_private.posters where id::text=(select value from portzot_test where key='group');
insert into portzot_test select 'idea',idea_id::text from central_poster_private.research_groups
  where poster_id::text=(select value from portzot_test where key='group');
insert into portzot_test values ('session',repeat('a',64)),('second_device',repeat('b',64));

set local role anon;
select set_config('request.jwt.claim.sub','',true);
select pg_temp.check_value('wrong course does not mint a session',public.research_group_workspace('resume',jsonb_build_object(
  'program','premium','code',(select value from portzot_test where key='code'),
  'session',(select value from portzot_test where key='session')))->>'error','code');
select pg_temp.check_value('correct course',public.research_group_workspace('resume',jsonb_build_object(
  'program','portzot-derech','code',(select value from portzot_test where key='code'),
  'session',(select value from portzot_test where key='session')))->>'program','portzot-derech');
create function pg_temp.card_request(action text, extra jsonb default '{}', device text default 'session', target text default 'group')
returns jsonb language sql as $$
  select public.research_group_workspace(action,extra||jsonb_build_object('program','portzot-derech',
    'id',(select value from portzot_test where key=target),'session',(select value from portzot_test where key=device)));
$$;
select pg_temp.check_value('roster saved in existing group',pg_temp.card_request('save',
  '{"version":0,"members":["תלמידה"],"name":"צוות","proposal":{}}')->>'version','1');
select pg_temp.check_value('cannot retrieve card of other group',pg_temp.card_request('portzot_card_load','{}','session','other')->>'error','denied');
select pg_temp.check_value('staff-like invalid version is rejected',pg_temp.card_request('portzot_card_save',
  '{"version":1,"step":6,"card":{"product_name":"draft"}}')->>'error','invalid');
select pg_temp.check_value('incomplete card still projects full idea',pg_temp.card_request('portzot_card_save',
  '{"version":1,"step":4,"card":{"product_name":"חדשנות","product_type":"hybrid","audience":"כיתה","solution":"פתרון",
    "tech_sensor":true,"tech_unsure":true,"type_reason":"סיבה","essential_1":"יכולת","flow_2":"פעולה","processing":"עיבוד","unique_value":"ערך"}}')->>'version','2');
select pg_temp.check_value('an old tab cannot overwrite a card',pg_temp.card_request('portzot_card_save',
  '{"version":1,"step":0,"card":{"product_name":"stale"}}')->>'error','conflict');
select pg_temp.check_value('second device uses same group',public.research_group_workspace('resume',jsonb_build_object(
  'program','portzot-derech','code',(select value from portzot_test where key='code'),
  'session',(select value from portzot_test where key='second_device')))->>'id',(select value from portzot_test where key='group'));
select pg_temp.check_value('current stage restored',pg_temp.card_request('portzot_card_load','{}','second_device')->>'step','4');
select pg_temp.check_value('stage 6 answer restored',pg_temp.card_request('portzot_card_load','{}','second_device')#>>'{card,unique_value}','ערך');
select pg_temp.check_value('existing names accessible',pg_temp.card_request('portzot_card_load','{}','second_device')#>>'{members,0}','תלמידה');
select pg_temp.check_value('technology mapped without uncertainty',pg_temp.card_request('portzot_poster_load')#>>'{proposal,technology}','חיישנים');
select pg_temp.check_value('poster separate from card',pg_temp.card_request('portzot_poster_save',
  '{"version":0,"project":{"productType":"physical","splitFlowState":{"research":{"projectName":"שם פוסטר קיים"}}}}')->>'version','1');
select pg_temp.check_value('poster not overwritten by the card',pg_temp.card_request('portzot_poster_load','{}','second_device')#>>'{project,splitFlowState,research,projectName}','שם פוסטר קיים');
select pg_temp.check_value('other group poster denied',pg_temp.card_request('portzot_poster_load','{}','session','other')->>'error','denied');

reset role;
select pg_temp.check_value('card save never submits',(select count(*)::text from public.activity_idea_versions),'0');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);
select pg_temp.check_value('teacher reads full card',pg_temp.card_request('portzot_card_load')#>>'{card,essential_1}','יכולת');
select pg_temp.check_value('teacher submits validated fields before full card completion',
  public.submit_activity_idea_group('portzot-test',(select value::uuid from portzot_test where key='idea'))->>'submitted','1');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000103',true);
select pg_temp.check_value('unassigned teacher cannot read card',pg_temp.card_request('portzot_card_load','{}','second_device','other')->>'error','denied');
reset role;
select pg_temp.check_value('original choice retained in submitted idea',
  (select payload->>'product_type' from public.activity_idea_versions where idea_id::text=(select value from portzot_test where key='idea')), 'מוצר משולב');
select 'PORTZOT_RESEARCH_CARD_OK';
rollback;
