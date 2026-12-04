-- Working prompts derived from November 2026 sub-basket requirements.
-- Official form wording, field types and character limits await comparison.
with chapters(number, chapter_id, chapter_label) as (
  values (1,'general','שאלות כלליות'), (2,'content','תוכן'),
         (3,'people','מפתחים ומפעילים'), (4,'experience','ניסיון'),
         (5,'recommendations','המלצות'), (6,'exposure','חשיפות מיוחדות')
), prompts(chapter, position, label, answer_type, required, requirements, attachments, limit_words, copy_from) as (
  values
    (1,1,'מהן מגמות היעד ושכבות הגיל של התוכנית?','text',true,'לתלמידי חטיבת ביניים נדרשת חשיפה התומכת ישירות במגמות הטכנולוגיות בתיכון. לצוותי חינוך יש לפרט את החיבור לתעשייה, לצבא, למחקר או לחדשנות.',null,null,null),
    (1,2,'האם התוכנית תואמת ליעדי משרד החינוך ולמטרות החינוך הממלכתי?','yes_no_text',true,null,null,null,'112.2'),
    (1,3,'האם התוכנית נגישה בהתאם לדין?','yes_no_text',true,'פרטו התאמות לפי הפעילות וקהל היעד.',null,null,'112.3'),
    (1,4,'האם הפעילות עומדת בתקני הבטיחות הנדרשים?','yes_no_text',true,'פרטו בהתאמה לאופי הפעילות, למיקומה ולגיל המשתתפים.',null,null,'112.4'),
    (1,5,'האם התוכנית עומדת באיסור על פרסום מסחרי וחסויות?','yes_no_text',true,null,null,null,'112.5'),
    (1,6,'האם התוכנית מועברת בשפת ההוראה של בית הספר?','yes_no_text',true,null,null,null,'112.10'),
    (1,7,'כיצד נשמרת השתתפות ללא הדרה, ומהי פריסת ההפעלה?','text',true,null,null,null,null),
    (1,8,'האם הספק עומד בדרישות הביטוח לאורך ההתקשרות?','single_choice',true,null,null,null,null),
    (2,1,'מהן מטרות התוכנית?','text',true,null,null,null,'112.13'),
    (2,2,'כיצד התוכנית מקשרת בין לימודים לעבודה ומעניקה ערך מוסף למגמות היעד?','text',true,'פרטו התנסות מעשית, מיומנויות טכנולוגיות ותעסוקתיות והלימה ישירה לכל מגמה.',null,null,null),
    (2,3,'תוכנית הלמידה וההתאמה לכל שלב גיל','text',true,'פרטו נושאים, מיומנויות, ערכים, דרכי הפעלה, חלוקת שעות ואופן ההעברה.', 'סילבוס אקסל בפורמט המערכת, עד שני עמודים. סילבוס נפרד לכל שלב גיל כשיש יותר משלב אחד.',null,null),
    (2,4,'מהו הבסיס התיאורטי והאמפירי של התוכנית?','text',false,'שיקול הערכה. פסקה אחת עם לפחות חמישה מקורות מוסמכים וקשר בין המטרות לתוצאות.',null,70,'112.20'),
    (2,5,'מהן התוצאות הצפויות וכיצד הן יימדדו?','text',false,'שיקול הערכה. פרטו יעדים, תהליכים ומדדי תוצאה.',null,null,null),
    (3,1,'כיצד כל מפתח עומד בדרישות ההשכלה והניסיון?','text',true,'תואר שני לפחות בתחום הרלוונטי ממוסד מוכר על ידי המל״ג, או תואר ראשון בתחום ותואר שני בהוראתו ממוסד מוכר. נדרשות לפחות שנתיים מוכחות בפיתוח תוכניות הדרכה.','לכל מפתח: אסמכתאות השכלה, קורות חיים ופרטי ממליץ אישי אחד לפחות שעבד עמו.',null,null),
    (3,2,'כיצד כל מפעיל עומד בדרישות ההשכלה והניסיון?','text',true,'תואר ראשון לפחות ממוסד מוכר על ידי המל״ג או תעודת הנדסאי בתחום הרלוונטי. במקצועות יישומיים אפשר להציג הכשרה רלוונטית מגוף רשמי ומוכר. נדרשת לפחות שנה מוכחת בהפעלת התוכנית המוצעת.','לכל מפעיל: אסמכתאות השכלה, קורות חיים ופרטי ממליץ אישי אחד לפחות שעבד עמו.',null,null),
    (3,3,'האם נדרשת בדיקת תעודה חלופית, תחום משיק או תרגום?','text',false,'במדעי הנתונים אפשר לבחון תחום משיק בזיקה ישירה לליבת התוכנית. שוויון ערך טעון הכרת משרד החינוך. המשרד רשאי לדרוש תרגום רשמי חתום לתעודה שאינה בעברית.',null,null,null),
    (4,1,'כמה שנים הופעלה התוכנית?','number',true,null,null,null,'112.27'),
    (4,2,'באילו מוסדות או ארגונים הופעלה התוכנית ומיהם אנשי הקשר?','text',true,null,'פירוט שנות הפעלה, מוסדות פורמליים או בלתי פורמליים ואיש קשר מכל מסגרת, עד עמוד אחד.',null,'112.28'),
    (5,1,'המלצות על הפעלת התוכנית','text',true,'לפחות שלוש המלצות משש השנים האחרונות, משלושה מוסדות או ארגונים שונים. כל המלצה עד עמוד, עם פרטי הממליץ, תפקיד, קשר, תיאור הפעילות ותרומתה.','המלצות חתומות על נייר רשמי של הארגון או המוסד.',null,null),
    (6,1,'האם מתוכננים ביקור בתעשייה או התנסות בסביבת עבודה?','yes_no_text',false,'פרטו את סביבת הפעילות, הקשר למגמה, ואת ההתאמות הנדרשות לבטיחות ולנגישות.',null,null,null),
    (6,2,'האם התוכנית מוגשת בתחום STEM?','single_choice',true,'אם כן, חלים גם הקריטריונים הנוספים שאליהם מפנה מסמך תתי הסלים. יש לבדוק את מיפוי השאלון מול המקור הרשמי.',null,null,null),
    (6,3,'האם יש חשיפות נוספות או פעילות מחוץ למוסד?','text',false,'פרטי השאלות הייעודיות וסוגי החשיפה טעונים אימות מול השאלון הרשמי.',null,null,null)
), ordered as (
  select prompts.*, chapters.chapter_id, chapters.chapter_label,
         row_number() over (order by chapter, position) as number
  from prompts join chapters on chapters.number = prompts.chapter
), catalog as (
  select jsonb_agg(jsonb_build_object(
    'id', '114.' || number, 'number', number, 'chapter_id', chapter_id, 'chapter_label', chapter_label,
    'label', label, 'answer_type', answer_type, 'required', required,
    'choices', case when answer_type in ('yes_no_text','single_choice') then '["כן","לא"]'::jsonb end,
    'extra_text', answer_type = 'yes_no_text',
    'limit_applies_to', case when answer_type = 'yes_no_text' then 'extra' else 'answer' end,
    'limit', null, 'limit_words', limit_words, 'requirements', requirements,
    'attachments', attachments, 'copy_from_112', copy_from,
    'mapping_verified', false, 'answer', '', 'answer_extra', '',
    'source', 'https://www.mr.gov.il/ilgstorefront/he/p/4000549730'
  ) order by number) as questions
  from ordered
)
update public.gefen_tender_2027 as record
set payload = jsonb_set(record.payload, '{associations}', (
    select jsonb_agg(
      case when association.value->>'code' = '114'
        and coalesce(association.value->'questions', 'null'::jsonb) in ('null'::jsonb, '[]'::jsonb)
      then association.value || jsonb_build_object(
        'questions', catalog.questions,
        'mapping_verified', false,
        'mapping_note', 'טיוטת עבודה — נוסח, סוגי מענה ומגבלות תווים טעונים אימות מול שאלון 2027 הרשמי'
      )
      else association.value end order by association.ordinality)
    from jsonb_array_elements(record.payload->'associations') with ordinality as association
  )), revision = record.revision + 1, updated_at = now()
from catalog
where record.id = 'p-13990' and record.kind = 'program'
  and exists (
    select 1 from jsonb_array_elements(record.payload->'associations') as association
    where association->>'code' = '114'
      and coalesce(association->'questions', 'null'::jsonb) in ('null'::jsonb, '[]'::jsonb)
  );
