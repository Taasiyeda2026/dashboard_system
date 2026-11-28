# מטריצת הרשאות · מערכת פוסטרים מרכזית

מקור האכיפה: RPC `central_poster` / `central_poster_school_logo` / `central_poster_end_session`  
(מיגרציות מוצעות במאגר הפוסטרים — **לא הוחלו בייצור**).

| פעולה | תלמיד (session לפוסטר) | מדריך משויך | מנהל פעילויות | admin / manage_all_posters |
|---|---|---|---|---|
| יצירה / resume בקוד | כן (תחום פוסטר) | כן (פעילות מורשית) | כן (היקף) | כן (לפי policy תוכנית) |
| load / save / submit | פוסטר יחיד | פעילויות משויכות | היקף | לפי policy |
| media / logo | בהקשר פוסטר | לפי פעילות | לפי היקף | לפי policy |
| rotate / archive / restore | לא | לפי הרשאה מפורשת | כן | כן |
| end_session | session עצמו | — | — | — |
| גישה לתוכנית/עונה אחרת | נדחה | נדחה ללא שיוך | נדחה מחוץ להיקף | רק אם מופה במפורש |

## בידוד שנבדק בסביבה מבודדת (שלב 3)

- שתי רשומות Premium בעונת פיילוט + רשומה מעונה קודמת  
- מדריך לא משויך נדחה  
- הקפאת חשבון שוללת גישה גם עם JWT תקף  
- revision conflict אינו דורס  
- ביטול קוד מבטל sessions  

## בדיקות שלילה נדרשות לפני ייצור

1. קוד של תוכנית A מול slug של תוכנית B  
2. עונה `regular` מול `school_2027` לאותו גפ״ן  
3. origin / nonce / return path לא ברשימה  
4. גישה ישירה ל־Storage bucket `central-posters` מ־anon  
5. יציאה מפוסטר אינה מנתקת את הדשבורד הגלובלי  

ראיות שלב 3: מאגר הפוסטרים `docs/integration/phase-3.md`.  
Preflight חי: `docs/integration/evidence/phase-4/production-readonly-preflight.md`.
