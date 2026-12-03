# חוזה עדכון חיצוני — מכרז גפ״ן 2027

ממשק העבודה הראשי הוא טבלת `public.gefen_tender_2027`. הגישה נקבעת לפי הרשאות המכרז של החשבון הפעיל ונאכפת באמצעות RLS.

## שכבות מידע

1. חומרי מקור ואסמכתאות — קישורים ל־SharePoint / Google Drive בתוך `payload`.
2. מידע עובדתי מצטבר — `payload.knowledge_items[]` (append-only).
3. טיוטות תשובות — שדות `details`, `associations[].questions[].answer`, מסמכים.
4. תשובות סופיות מאושרות — `payload.final_answers[question_key] = { text, token, approved_at }`.

מידע חדש במאגר **אינו** דורס תשובה מאושרת.

## RPC שמירה

`gefen_tender_2027_save(p_id text, p_expected_revision bigint, p_payload jsonb, p_mode text)`

מצבים:

| mode | שימוש |
|------|--------|
| `save_payload` | שמירת רשומה מלאה + יישוב אישורים |
| `set_answers` | עדכון טיוטות תשובות + יישוב אישורים |
| `append_knowledge` | הוספת פריטי ידע |
| `append_historical` | הוספת תשובות היסטוריות |

הגנות:

- נדרשת הזדהות של חשבון פעיל בעל הרשאה למכרז.
- התאמת `revision` (optimistic concurrency).
- אישור תשובה מבוסס `token`; שינוי טקסט מבטל אישור; החזרת נוסח ישן **לא** מחזירה אישור.
- ידע מצטבר: פריטים קיימים לא נמחקים; כפילות לפי `id` נדחית.

## פריט ידע

```json
{
  "id": "uuid",
  "type": "עובדה",
  "content": "...",
  "source": "...",
  "source_url": "https://...",
  "source_date": "2026-11-27",
  "updated_at": "2026-11-27T00:00:00.000Z",
  "verification_status": "לא אומת",
  "related_questions": ["new.summary"],
  "notes": ""
}
```

## חיבור ייעודי מ־ChatGPT

כתובת MCP היא `https://szinlhjuwyiyszdpsdop.supabase.co/functions/v1/gefen-tender-chatgpt/mcp`. החיבור משתמש ב־OAuth עם PKCE ובזיהוי הלקוח באמצעות מסמך CIMD של ChatGPT. מסך ההסכמה משתמש בהתחברות הקיימת לדשבורד. האסימון תקף לשמונה שעות, אפשר לבטל אותו במסך ההסכמה, והשרת בודק את הרשאת החשבון למכרז בכל קריאה. האסימון מיועד לשער המכרז בלבד.

1. מפעילים את `list_gefen_tender_records` כדי לאתר את הרשומה וממשיכים לפי `nextCursor` אם קיים.
2. קוראים את `read_gefen_tender_record` לקבלת הנתונים, שאלוני ההגשה, מאגרי הידע, מפתחות התשובות וה־`revision`.
3. שומרים באמצעות `save_gefen_drafts`. שולחים מזהה רשומה, את ה־`revision` שנקרא ומערך של עד 50 פריטים עם `key`, `answer` ו־`answer_extra` לפי סוג השאלה. כל האצווה נשמרת באותה עסקה.
4. מוסיפים ידע באמצעות `append_gefen_knowledge`, או תשובות קודמות באמצעות `append_gefen_historical_answers`. שולחים מזהה קבוע לכל פריט. לידע שטרם שויך שולחים `unassigned: true` ברשומה המנהלית.
5. בשמירה מוצלחת מתקבלים הערכים שנשמרו וה־`revision` הנוכחי. ב־`revision_conflict` קוראים מחדש את הרשומה ובודקים את השינויים לפני ניסיון נוסף.

ניסיון לעדכן שאלה עם אישור קיים דוחה את כל האצווה. פעולת שמירה נרשמת בהיסטוריה תחת חשבון המשתמש שאישר את החיבור. אישור סופי מבוצע במסך המכרז.
