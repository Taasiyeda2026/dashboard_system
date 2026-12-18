-- Run after the dashboard and poster migrations in a disposable database.
begin;

create function pg_temp.eq(label text, actual text, expected text) returns void
language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception '%: expected %, found %',label,expected,actual;
  end if;
end $$;

insert into public.activities(id,row_id,emp_id,school,school_id,gefen_number,activity_season,
  activity_name,instructor_name,activity_manager,funding)
overriding system value values
  (1394,'ai-gefen-qa',101,'בית ספר לבדיקה',1,'9545','school_2027','בינה מלאכותית','Instructor','Manager','גפן'),
  (1455,'ai-rami-qa',101,'בית ספר לבדיקה',1,'53819','school_2027','יישומי AI','Instructor','Manager','גפן'),
  (1515,'ai-legacy-qa',101,'בית ספר לבדיקה',1,'9545','school_2027','בינה מלאכותית','Instructor','Manager','גפן + קרן רמי שני'),
  (1890,'ai-stale-funding-qa',101,'בית ספר לבדיקה',1,'9545','school_2027','בינה מלאכותית','Instructor','Manager','רמי שני');
insert into public.funding_sources(id,name) values
  ('01000000-0000-0000-0000-000000000001','גפן'),
  ('01000000-0000-0000-0000-000000000002','רמי שני');
insert into public.activity_funding_sources(activity_id,funding_source_id) values
  (1394,'01000000-0000-0000-0000-000000000001'),
  (1455,'01000000-0000-0000-0000-000000000001'),
  (1455,'01000000-0000-0000-0000-000000000002'),
  (1890,'01000000-0000-0000-0000-000000000001');
insert into public.activity_idea_settings(activity_id,is_required,required_topic,template_key)
values (1394,true,'נושא ידני ישן','ai'),(1455,true,'נושא ידני ישן','ai');
insert into public.activity_idea_settings(activity_id,is_required,template_key)
select id,true,'general' from public.activities where row_id='premium-960';

select pg_temp.eq('Gefen has no mandatory topic even with a legacy override',
  public.activity_idea_topics(1394)::text,'{}');
select pg_temp.eq('linked Rami Shani funding requires safety even with co-funding',
  public.activity_idea_topics(1455)::text,'{בטיחות}');
select pg_temp.eq('legacy funding is used when normalized links are absent, including before approvals are enabled',
  public.activity_idea_topics(1515)::text,'{בטיחות}');
select pg_temp.eq('linked non-Rami funding wins over a stale legacy column',
  public.activity_idea_topics(1890)::text,'{}');
select pg_temp.eq('no template asks for technology',
  (select count(*)::text from public.activity_idea_templates where fields @> '[{"key":"technology"}]'),'0');
select pg_temp.eq('only the safety field is conditional in the AI template',
  (select string_agg(f->>'key',',') from public.activity_idea_templates t
    cross join lateral jsonb_array_elements(t.fields) f where t.template_key='ai' and f->>'conditional'='topic'),'safety_fit');

create temp table qa_drafts(key text primary key,id uuid);
grant all on qa_drafts to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',true);
insert into qa_drafts values
  ('gefen',(public.save_activity_idea('ai-gefen-qa',null,'{"name":"MakeUp Match","members":"קבוצה","product_type":"אפליקציה","audience":"קהל","solution":"רעיון","ai_application":"בדיקה","technology":"תוכן שנשמר","safety_fit":"תשובה ישנה","topic_fit":"תשובה מהשדה הקודם"}')->>'id')::uuid),
  ('gefen_new',(public.save_activity_idea('ai-gefen-qa',null,'{"name":"SkinMatch","members":"קבוצה","product_type":"אפליקציה","audience":"קהל","solution":"רעיון","ai_application":"בדיקה"}')->>'id')::uuid),
  ('rami',(public.save_activity_idea('ai-rami-qa',null,'{"name":"מיזם בטיחות","members":"קבוצה","product_type":"אפליקציה","audience":"קהל","solution":"רעיון"}')->>'id')::uuid),
  ('general',(public.save_activity_idea('premium-960',null,'{"name":"מיזם כללי","members":"קבוצה","product_type":"אפליקציה","audience":"קהל","solution":"רעיון"}')->>'id')::uuid);

select public.save_activity_idea('ai-gefen-qa',(select id from qa_drafts where key='gefen'),
  '{"name":"MakeUp Match","members":"קבוצה","product_type":"אפליקציה","audience":"קהל","solution":"רעיון","ai_application":"בדיקה"}');
select pg_temp.eq('the existing Gefen draft submits after editing only visible fields',
  public.submit_activity_idea_group('ai-gefen-qa',(select id from qa_drafts where key='gefen'),true)->>'submitted','1');
select pg_temp.eq('a new Gefen draft submits without safety or technology',
  public.submit_activity_idea_group('ai-gefen-qa',(select id from qa_drafts where key='gefen_new'),true)->>'submitted','1');
select pg_temp.eq('Rami still requires the AI application and safety only',
  (select string_agg(m.key,',' order by m.key) from jsonb_array_elements_text(
    public.submit_activity_idea_group('ai-rami-qa',(select id from qa_drafts where key='rami'),true)->'missing_fields') m(key)),
    'ai_application,safety_fit');
select public.save_activity_idea('ai-rami-qa',(select id from qa_drafts where key='rami'),
  '{"name":"מיזם בטיחות","members":"קבוצה","product_type":"אפליקציה","audience":"קהל","solution":"רעיון","ai_application":"בדיקה","safety_fit":"יישום הבטיחות"}');
select pg_temp.eq('Rami submits after filling the safety answer, with no technology',
  public.submit_activity_idea_group('ai-rami-qa',(select id from qa_drafts where key='rami'),true)->>'submitted','1');
select pg_temp.eq('non-AI submits without technology',
  public.submit_activity_idea_group('premium-960',(select id from qa_drafts where key='general'),true)->>'submitted','1');
reset role;
select pg_temp.eq('existing hidden answers survive saving and submission',
  (select concat_ws(':',payload->>'technology',payload->>'safety_fit',payload->>'topic_fit')
    from public.activity_idea_versions where idea_id=(select id from qa_drafts where key='gefen')),
  'תוכן שנשמר:תשובה ישנה:תשובה מהשדה הקודם');
select pg_temp.eq('unfilled technology remains absent in the submitted Rami version',
  (select (payload ? 'technology')::text from public.activity_idea_versions where idea_id=(select id from qa_drafts where key='rami')),'false');

insert into central_poster_private.posters(id,activity_id,program,code,creation_id,ticket_hash,state)
values ('04000000-0000-0000-0000-000000000099','ai-gefen-qa','artificial-intelligence','440099',
  gen_random_uuid(),sha256(convert_to('fixture','UTF8')),'{}');
insert into central_poster_private.research_groups(poster_id,program,activity_row_id,group_no,proposal)
values ('04000000-0000-0000-0000-000000000099','artificial-intelligence','ai-gefen-qa',8,
  '{"technology":"תיעוד קודם","safety_fit":"בטיחות קודמת","topic_fit":"תשובה קודמת"}');
insert into central_poster_private.sessions(poster_id,token_hash,expires_at)
values ('04000000-0000-0000-0000-000000000099',central_poster_private.token_hash(repeat('a',64)),now()+interval '1 hour');
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select public.research_group_workspace('save',jsonb_build_object(
  'id','04000000-0000-0000-0000-000000000099','program','artificial-intelligence','session',repeat('a',64),
  'version',0,'members','["קבוצה"]'::jsonb,'proposal','{"name":"מיזם מעודכן","ai_application":"תשובה"}'::jsonb)) as saved \gset
reset role;
select pg_temp.eq('student saves without optional fields and retains earlier answers',
  (:'saved'::jsonb#>>'{proposal,name}')||':'||(:'saved'::jsonb#>>'{proposal,technology}')||':'||
    (:'saved'::jsonb#>>'{proposal,safety_fit}')||':'||(:'saved'::jsonb#>>'{proposal,topic_fit}'),
  'מיזם מעודכן:תיעוד קודם:בטיחות קודמת:תשובה קודמת');
select pg_temp.eq('student and dashboard use the same Gefen topic rules',(:'saved'::jsonb->'topics')::text,'[]');

select 'AI_SAFETY_FUNDING_OK';
rollback;
