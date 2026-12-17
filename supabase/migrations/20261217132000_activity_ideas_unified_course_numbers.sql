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

create or replace function activity_workflow.apply_idea_settings(p_row_ids text[], p_changes jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  ids text[] := (select coalesce(array_agg(distinct btrim(x)), '{}') from unnest(p_row_ids) x where nullif(btrim(x), '') is not null);
  found_ids text[];
  bad text[];
  a record;
  cur public.activity_idea_settings;
  nxt_required boolean; nxt_due date; nxt_topic text; nxt_template text;
  n integer := 0;
  unresolved text[] := '{}';
begin
  if coalesce(array_length(ids, 1), 0) = 0 then raise exception 'activity_ideas_no_activities'; end if;
  if array_length(ids, 1) > 300 then raise exception 'activity_ideas_too_many'; end if;
  select array_agg(row_id) into found_ids from public.activities where row_id = any(ids);
  select array_agg(x) into bad from unnest(ids) x where x <> all(coalesce(found_ids, '{}'));
  if bad is not null then raise exception 'activity_ideas_not_found:%', array_to_string(bad, ','); end if;
  select array_agg(row_id) into bad from public.activities
    where row_id = any(ids) and activity_season is distinct from 'school_2027';
  if bad is not null then raise exception 'activity_ideas_season_not_supported:%', array_to_string(bad, ','); end if;
  if p_changes ? 'template_key' and nullif(p_changes->>'template_key', '') is not null
     and not exists (select 1 from public.activity_idea_templates where template_key = p_changes->>'template_key') then
    raise exception 'activity_ideas_template_invalid';
  end if;

  for a in select id, row_id, activity_no from public.activities where row_id = any(ids) order by id loop
    select * into cur from public.activity_idea_settings where activity_id = a.id;
    nxt_required := case when p_changes ? 'is_required' then coalesce((p_changes->>'is_required')::boolean, false) else coalesce(cur.is_required, false) end;
    nxt_due := case when p_changes ? 'due_date' then nullif(p_changes->>'due_date', '')::date else cur.due_date end;
    nxt_topic := case when p_changes ? 'required_topic' then nullif(btrim(p_changes->>'required_topic'), '') else cur.required_topic end;
    nxt_template := coalesce(
      case when p_changes ? 'template_key' then nullif(p_changes->>'template_key', '') else null end,
      cur.template_key,
      case when btrim(a.activity_no) in ('6089','53828') then 'biomimicry' when btrim(a.activity_no) in ('9545','53819') then 'ai' when btrim(a.activity_no) in ('57646','57651') then 'space' else 'general' end);
    if nxt_template is null then unresolved := array_append(unresolved, a.row_id); continue; end if;
    insert into public.activity_idea_settings(activity_id, is_required, due_date, required_topic, template_key, updated_by)
      values (a.id, nxt_required, nxt_due, nxt_topic, nxt_template, auth.uid())
    on conflict (activity_id) do update set is_required = excluded.is_required, due_date = excluded.due_date,
      required_topic = excluded.required_topic,
      template_key = excluded.template_key, updated_by = auth.uid();
    n := n + 1;
  end loop;
  if array_length(unresolved, 1) > 0 then
    raise exception 'activity_ideas_template_unresolved:%', array_to_string(unresolved, ',');
  end if;
  return jsonb_build_object('updated', n);
end $$;

