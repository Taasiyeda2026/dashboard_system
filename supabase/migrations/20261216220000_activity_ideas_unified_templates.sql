-- Uniform required fields; preserve previously saved payloads and immutable versions.
insert into public.activity_idea_templates(template_key,label,name_patterns,fields) values
('biomimicry','ביומימיקרי',array['ביומימיקרי'],'[{"key":"members","label":"שמות חברי הקבוצה","type":"textarea","required":true},{"key":"name","label":"שם ההמצאה","type":"text","required":true},{"key":"product_type","label":"סוג המוצר","type":"select","required":true,"options":["מוצר פיזי","אפליקציה","משחק","אתר אינטרנט","מערכת חכמה","אחר"]},{"key":"audience","label":"קהל היעד","type":"text","required":true},{"key":"solution","label":"תיאור הרעיון","type":"textarea","required":true},{"key":"technology","label":"הטכנולוגיה שנבחרה","type":"textarea","required":true},{"key":"organism","label":"מקור ההשראה מהטבע","type":"text","required":true},{"key":"inspiration","label":"יישום ההשראה במוצר","type":"textarea","required":true},{"key":"topic_fit","label":"התאמה לנושא המחייב","type":"textarea","required":true,"conditional":"topic"}]'::jsonb),
('ai','בינה מלאכותית',array['בינה מלאכותית','יישומי AI'],'[{"key":"members","label":"שמות חברי הקבוצה","type":"textarea","required":true},{"key":"name","label":"שם ההמצאה","type":"text","required":true},{"key":"product_type","label":"סוג המוצר","type":"select","required":true,"options":["מוצר פיזי","אפליקציה","משחק","אתר אינטרנט","מערכת חכמה","אחר"]},{"key":"audience","label":"קהל היעד","type":"text","required":true},{"key":"solution","label":"תיאור הרעיון","type":"textarea","required":true},{"key":"technology","label":"הטכנולוגיה שנבחרה","type":"textarea","required":true},{"key":"safety_fit","label":"הקשר לתחום הבטיחות","type":"textarea","required":true},{"key":"ai_application","label":"יישום הבינה המלאכותית בפתרון","type":"textarea","required":true},{"key":"topic_fit","label":"התאמה לנושא המחייב","type":"textarea","required":true,"conditional":"topic"}]'::jsonb),
('space','טכנולוגיות החלל',array['טכנולוגיות החלל','השמיים אינם הגבול'],'[{"key":"members","label":"שמות חברי הקבוצה","type":"textarea","required":true},{"key":"name","label":"שם ההמצאה","type":"text","required":true},{"key":"product_type","label":"סוג המוצר","type":"select","required":true,"options":["מוצר פיזי","אפליקציה","משחק","אתר אינטרנט","מערכת חכמה","אחר"]},{"key":"audience","label":"קהל היעד","type":"text","required":true},{"key":"solution","label":"תיאור הרעיון","type":"textarea","required":true},{"key":"technology","label":"הטכנולוגיה שנבחרה","type":"textarea","required":true},{"key":"spinoff","label":"מקור ההמצאה – ספינאוף","type":"textarea","required":true},{"key":"topic_fit","label":"התאמה לנושא המחייב","type":"textarea","required":true,"conditional":"topic"}]'::jsonb),
('general','טופס כללי',array['רוקחים עולם','פורצות דרך','אופק פרימיום','מנהיגות ירוקה','משחקי קופסה'],'[{"key":"members","label":"שמות חברי הקבוצה","type":"textarea","required":true},{"key":"name","label":"שם ההמצאה","type":"text","required":true},{"key":"product_type","label":"סוג המוצר","type":"select","required":true,"options":["מוצר פיזי","אפליקציה","משחק","אתר אינטרנט","מערכת חכמה","אחר"]},{"key":"audience","label":"קהל היעד","type":"text","required":true},{"key":"solution","label":"תיאור הרעיון","type":"textarea","required":true},{"key":"technology","label":"הטכנולוגיה שנבחרה","type":"textarea","required":true},{"key":"topic_fit","label":"התאמה לנושא המחייב","type":"textarea","required":true,"conditional":"topic"}]'::jsonb)
on conflict(template_key) do update set label=excluded.label,name_patterns=excluded.name_patterns,fields=excluded.fields;

-- Retain legacy fields on editable payloads when the client saves a new form.
create or replace function public.activity_idea_clean_payload(p_template text,p_payload jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
select coalesce(jsonb_object_agg(k,to_jsonb(left(btrim(coalesce(p_payload->>k,'')),2000))),'{}'::jsonb)
from (select f->>'key' k from public.activity_idea_templates t cross join lateral jsonb_array_elements(t.fields) f where t.template_key=p_template
union select k from unnest(array['problem','mechanism','how_it_works']) k where p_payload ? k) keys
$$;

create or replace function public.activity_idea_missing(p_template text,p_payload jsonb,p_has_topic boolean)
returns text[] language sql stable security definer set search_path='' as $$
select coalesce(array_agg(f->>'key'),'{}')
from public.activity_idea_templates t cross join lateral jsonb_array_elements(t.fields) f
where t.template_key=p_template and coalesce((f->>'required')::boolean,false)
and (f->>'conditional' is distinct from 'topic' or p_has_topic)
and (coalesce(p_payload->>(f->>'key'),'') !~ '[^[:space:]]'
or (f->>'type'='select' and not exists(select 1 from jsonb_array_elements_text(f->'options') o where o= p_payload->>(f->>'key'))))
$$;
