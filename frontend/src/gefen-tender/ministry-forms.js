// Ministry screenshots, 22 December 2026. Semantic keys are independent of display order.
const fields = {
  domain:
    'התחום אליו מיועדים התוכנית/המענה המוצעים (יש להקפיד לדייק בסימון התחום, בדיקת התוכנית/המענה תהיה בהתאם לתחום שיצוין)',
  tech: 'התחום אליו מיועדים התוכנית/המענה המוצעים על פי חוזר מנכ״ל חינוך טכנולוגי',
  language: 'באיזו שפה מופעלת התוכנית?',
  fit: 'מידת ההתאמה והרלוונטיות של המענה/תוכנית לתת הסל',
  goals: 'המענה/התוכנית בהלימה ליעדי משרד החינוך ולמטרות החינוך הממלכתי המפורטות בחוק',
  access: 'המענה/התוכנית מונגשים על פי הנדרש בחוק',
  safety: 'המענה/התוכנית פועלים בהתאם לתקני הבטיחות העדכניים הנדרשים לפעילות המוצעת',
  ads: 'אני מאשר כי בפרסומי המענה/התוכנית ובחומרי המענה/התוכנית לא מתבצעת פעילות מסחרית או פרסומת מסחרית (כהגדרתה במסמכי המאגר) מכל סוג שהוא וכן קבלת חסות לכל גורם שהוא',
  teaching: 'המענה/התוכנית יועברו רק בשפת ההוראה בבית הספר (כגון: עברית/ערבית)',
  materials:
    'יש לקרוא את המסמך המצורף בנושא חומרי לימוד. במידה והתשובה לאחד או יותר מן הסעיפים המופיעים במסמך היא "כן", סמן בהתאם ופרט בהרחבה',
  digital:
    'במידה ובמסגרת התוכנית נעשה שימוש בתוכן דיגיטלי, בכלי דיגיטלי או בפלטפורמה דיגיטלית, עליהם להיות מאושרים על ידי משרד החינוך ומפורסמים בקטלוג החינוכי (פרטים במסמך הקריטריונים) בהתאם להנחיות המשרד.',
  authors: 'פירוט לגבי הגופים שפיתחו את התכנים, בעדיפות לגופים אקדמיים, גופי מחקר או מוזיאונים למדע',
  tool: 'האם התוכנית/המענה המוצע במסגרת הצעתך הוא במהותו כלי דיגיטלי, אפליקציה, תוכנה, פלטפורמה מקוונת, מערכת טכנולוגית או תוכן דיגיטלי, אשר השימוש בהם מהווה את עיקר המענה החינוכי המוצע?',
  supporting:
    'מסמכים/קבצים נוספים התומכים במידע אודות עמידת המענה/תוכנית בסטנדרטים ו/או בתנאים הנוספים המפורטים בתת הסל הרלוונטי',
  publish:
    'הריני מאשר כי המידע שיוזן בסעיפים מטה, ישוקף במאגר התוכניות והמענים ונדרש להיות בהלימה לתוכנית המוצעת ממאגר התוכניות והמענים (במערכת הפתוחה לציבור הרחב)',
  aims: 'מטרות המענה/התוכנית',
  stem: 'למגישים שבחרו בתחום STEM: יש לפרט כיצד התוכנית עומדת בתנאים המפורטים במסמך הקריטריונים הייעודי לתחום STEM (בקישור המצורף), ולצרף מסמך תומך ככל שנדרש',
  principles: 'העקרונות המנחים, שיטות העבודה והמומחיות העומדים בבסיס המענה המוצע',
  meetings: 'מספר המפגשים המוצע למוסד החינוכי',
  syllabus:
    'תוכנית הלמידה (סילבוס) המותאמת למהות תת-הסל ולתנאיו, ותשקף את המטרות והדגשים הייחודיים לתת הסל. במידה והתוכנית/המענה מיועדים לשלבי גיל שונים, חובה לציין כיצד הם פועלים בכל אחד משלבי הגיל השונים (לדוגמה: יסודי/חט״ב/חט״ע) ולצרף סילבוס נפרד לכל אחד משלבי הגיל (ע״פ הטבלה המצורפת)',
  values: 'ציין שני ערכים חינוכיים שהמענה החינוכי שואף לקדם',
  skills: 'רשום שתי מיומנויות למידה הנכללות בתוכנית ההוראה',
  knowledge: 'ציין שני פרטי ידע שיוצגו במהלך המפגשים',
  theory: 'רקע תיאורטי ואמפירי (הרקע יוצג בפסקה של עד 70 מילים ויכלול 5 מקורות מידע מוסמכים)',
  evaluation: 'מהם מדדי ההערכה הכמותיים והאיכותניים שבאו לידי ביטוי בתוכנית (במהלך הפעלתה ובסיומה)?',
  outcome: 'מדד תוצאה למענה/לתוכנית והקשר בינם לבין מטרות המענה/התוכנית',
  private: 'תכנים נוספים שהארגון אינו רוצה לחשוף במאגר',
  developers:
    'ניסיון רלוונטי של מפתחי התכנים. יש למלא את הפרטים עבור כל אחד ממפתחי התוכנית בהתאם לפרטים המפורטים בטבלה במסמך הקריטריונים. חובה לצרף מסמכי קו״ח במסך "מפעילי תוכנית"',
  operators:
    'ניסיון רלוונטי של מפעילי התוכנית. יש למלא את הפרטים עבור כל אחד ממפעילי התוכנית בהתאם לפרטים המפורטים בטבלה במסמך הקריטריונים. חובה לצרף מסמכי קו״ח במסך "מפעילי תוכנית"',
  training: 'ההתאמה בין ההכשרה למומחיות הנדרשת להפעלת המענה/התוכנית',
  editor: 'פרטי העורך המדעי שבדק וערך את התכנים',
  years: 'מספר שנות הניסיון של המציע בהפעלת המענה/התוכנית',
  institutes: 'פירוט המוסדות או הארגונים בהם הופעלה (פורמליים ובלתי-פורמליים), וכן פרטי איש קשר מכל מוסד או ארגון',
  recommendations:
    '3 המלצות של ארגונים שונים על התוכנית, מ-4 שנים אחרונות הכוללים: תפקיד הממליץ בשלב בו הכיר את התוכנית ופרטי קשר. כל המלצה על דף רשמי בחתימת הממליץ, תכלול תיאור בשפת הממליץ על התוכנית בפועל, היתרונות והתרומה למוסד. במידה וקיימים, יש לצרף מדדים, נתוני הערכה וערך מוסף.',
  outside: 'האם הפעילות מתבצעת מחוץ לרחבי המוסד החינוכי? נא סמן את האפשרות המתאימה',
  craft: 'האם הפעילות כוללת שימוש בכלי טיס ו/או כלי שייט?',
  combat: 'האם הפעילות הכוללת לימוד, ביצוע ותרגול של אומנויות לחימה? נא סמן את האפשרות המתאימה',
  heights: 'האם הפעילות כוללת ספורט אתגרי שקשור לגבהים? נא סמן את האפשרות המתאימה',
  sea: 'האם הפעילות הכוללת ספורט אתגרי ימי/קרח? נא סמן את האפשרות המתאימה',
  air: 'האם הפעילות כוללת ספורט אתגרי אווירי? נא סמן את האפשרות המתאימה',
  inflatable: 'האם הפעילות כוללת שימוש במתנפחים?',
  water: 'האם הפעילות מערבת שימוש בבריכה או במקור מים אחר? אם כן, פרט היכן',
  riding: 'האם הפעילות מערבת רכיבה על בעלי חיים (סוסים, חמורים)?',
  danger: 'האם במסגרת הפעילות מעורבת חיה המוגדרת כמסוכנת (כגון נחש, עקרב)?',
  chemicals:
    'האם במסגרת הפעילויות המדעיות ייעשה שימוש בחומרים כימיים, בגזים או בחומרים מסוכנים כגון חומרים רעילים?',
  license: 'האם לתחום עיסוק הספק נדרש רישיון? (למעט רישיון הוראה או פסיכולוגיה). אם כן, איזה?',
  animals:
    'האם במסגרת הפעילות משולבים בע״ח חיים (מלבד כלבים וסוסים)? במידה וענית כן וקיים ברשותך היתר, יש לצרף את ההיתר.',
  eligible:
    'ידוע לי שהתוכנית חייבת להיות מאושרת ובתוקף באחד מתתי הסלים הבאים: למידה רגשית-חברתית, קידום שלומות של צוותי חינוך, החברה הערבית (אתגרים), קשר ושותפות עם הורים וקידום מיומנויות הוריות',
  frame:
    'אני מאשר כי קראתי את מסמך הקריטריונים של מסגרת זו וכי ידוע לי כי הגשה למסגרת תעשה רק לאחר הגשת הצעה לתת הסל הרלוונטי (ראו תנאי סף במסמך לעניין זה)',
  plan: 'תוכנית הלמידה המלאה: סילבוס (עד 2 עמ׳) הכולל מפרט תכנים, מיומנויות, ערכים וכו׳. במידה והתוכנית/המענה מיועדים לשלבי גיל שונים, חובה לציין כיצד הם פועלים בכל אחד משלבי הגיל השונים (יסודי/על יסודי) ולצרף סילבוס נפרד לכל אחד משלבי הגיל (ע״פ הטבלה המצורפת)',
  feedback:
    'פרטו את תהליך הערכה ובקרה, לתלמידים ולצוותי החינוך, הכולל בין היתר משוב מהמשתתפים (תלמידים, צוותים ו/או הורים) בנוגע לתהליך הלמידה, תרומתו והטמעתו במוסד החינוכי',
  mentors: 'פירוט בדבר הכשרת המפעילים/מנחים, לרבות סילבוס ההכשרה ותיאור תהליך הליווי וההדרכה',
  excellence: 'התחום/תחומים אליו מיועדים התוכנית/המענה המוצעים למסגרת מצוינות (תנופה/תקומה)',
  relevance: 'פירוט ההתאמה והרלוונטיות של המענה/תוכנית לתחום הנבחר',
  culture:
    'פרט את האופן שבו התוכנית תורמת ליצירת תרבות ארגונית של שאיפה למצוינות, הערכת מאמץ והישגים, למידה מכישלונות וחתירה לשיפור מתמיד',
  targets:
    'פרט מהם היעדים הכמותיים והאיכותיים של התוכנית, כולל התוצרים הצפויים ושיטת המדידה הקונקרטית של ההשפעה על התלמידים (לא תיאור כללי יש לציין כיצד בפועל תימדד ההצלחה)',
  active:
    'פרטו כיצד התוכנית מעודדת למידה פעילה, חקר, חשיבה עצמאית, יצירתיות ועבודה שיתופית בקרב התלמידים, בצירוף דוגמה קונקרטית אחת מתוך מהלך התוכנית',
  diversity:
    'פרטו כיצד התוכנית מתחשבת בשונות בין הלומדים ומאפשרת נגישות לתלמידים ממגוון רקעים, ללא הבחנות מגדריות או אחרות, בצירוף דוגמה קונקרטית אחת להתאמה שבוצעה בפועל',
  innovation:
    'פרטו אילו גישות חינוכיות חדשניות משולבות בתוכנית (למשל: למידה מבוססת פרויקטים, חקר וגילוי, שיתוף פעולה, חשיבה ביקורתית), בצירוף דוגמה קונקרטית אחת לפעילות בפועל מתוך התוכנית שמדגימה זאת',
};

const order = {
  105: 'domain language fit goals access safety ads teaching materials authors tool supporting publish aims stem principles meetings syllabus values skills knowledge theory evaluation outcome private developers operators training editor years institutes recommendations outside craft combat heights sea air inflatable water riding danger chemicals license animals',
  112: 'domain goals access safety ads fit materials digital teaching tool supporting publish aims principles meetings syllabus knowledge values skills theory evaluation outcome private developers operators training years institutes recommendations heights outside air danger combat sea craft inflatable water riding license chemicals animals',
  114: 'fit tech goals access safety ads teaching materials tool supporting publish aims stem principles meetings syllabus values skills knowledge theory outcome evaluation private developers operators training years institutes recommendations outside craft heights combat sea air inflatable water riding danger chemicals license animals',
  708: 'fit eligible frame plan feedback mentors',
  709: 'excellence fit relevance frame culture targets active diversity innovation',
};
const chapters = ['שאלות כלליות', 'תוכן', 'מפתחי ומפעילי התוכנית', 'ניסיון', 'המלצות', 'חשיפות מיוחדות'];
// Visible in the official basket 112 screenshots, 25 December 2026.
const confirmed112 = {
  1: { choices: ['חדשנות פדגוגית ארגונית', 'יזמות פדגוגית ארגונית', 'יזמות טכנולוגית'], label: fields.domain + ' (יזמות)' },
  6: { attachment: 'אפשרי', attachmentDescription: 'מסמך התאמה ורלוונטיות לתת הסל' },
  8: { attachment: 'חובה', attachmentDescription: 'אסמכתאות לאישור תוכן, כלים או פלטפורמות דיגיטליות בהתאם להנחיות המשרד' },
  11: { attachment: 'אפשרי', attachmentDescription: 'מסמכים התומכים בעמידה בדרישות תת הסל' },
  15: { meetingMenu: true },
  16: { attachment: 'חובה', attachmentDescription: 'סילבוס בטופס 174, נפרד לכל שלב גיל רלוונטי', label: fields.syllabus + ' 112' },
  21: { attachment: 'אפשרי', attachmentDescription: 'מסמך מדידה והערכה', label: 'מהם מדדי ההערכה הכמותיים והאיכותניים שיבואו לידי ביטוי בתוכנית (במהלך הפעלתה ובסיומה)?' },
  24: { attachment: 'חובה', attachmentDescription: 'טופס 159; קורות חיים במסך מפעילי תוכנית' },
  25: { attachment: 'חובה', attachmentDescription: 'טופס 160; קורות חיים במסך מפעילי תוכנית' },
  28: { attachment: 'אפשרי', attachmentDescription: 'פירוט מוסדות וארגונים ופרטי אנשי קשר' },
  29: { attachment: 'חובה', attachmentDescription: 'שלוש המלצות מארגונים שונים מארבע השנים האחרונות, על דף רשמי ובחתימת הממליץ' },
};
// Verified from the 25 December 2026 portal screenshots.
const attachmentDescriptions = {
  fit: 'מסמך התאמה ורלוונטיות לתת הסל',
  authors: 'אסמכתאות לגופים שפיתחו את התכנים',
  supporting: 'מסמכים התומכים בעמידה בדרישות תת הסל',
  stem: 'מסמך עמידה בקריטריוני STEM ככל שנדרש',
  syllabus: 'סילבוס בתבנית הרשמית, נפרד לכל שלב גיל רלוונטי',
  evaluation: 'מסמך מדידה והערכה',
  developers: 'טופס ניסיון מפתחים וקורות חיים במסך מפעילי תוכנית',
  operators: 'טופס ניסיון מפעילים וקורות חיים במסך מפעילי תוכנית',
  editor: 'אסמכתאות לעורך המדעי; יש לוודא עמידה בתנאי הסף',
  institutes: 'פירוט מוסדות וארגונים ופרטי אנשי קשר',
  recommendations: 'שלוש המלצות מארגונים שונים מארבע השנים האחרונות, על דף רשמי ובחתימת הממליץ',
};
const confirmed105 = {
  1: { label: fields.domain + ' תחומי מדע' },
  17: { meetingMenu: true },
  23: { label: 'מהם מדדי ההערכה הכמותיים והאיכותניים שיבואו לידי ביטוי בתוכנית (במהלך הפעלתה ובסיומה)?' },
};
const confirmed114 = {
  15: { meetingMenu: true },
  22: { label: 'מהם מדדי ההערכה הכמותיים והאיכותניים שיבואו לידי ביטוי בתוכנית (במהלך הפעלתה ובסיומה)?' },
};
const ends = {
  105: [12, 25, 29, 31, 32, 45],
  112: [11, 23, 26, 28, 29, 42],
  114: [10, 23, 26, 28, 29, 42],
  708: [2, 5, 6],
  709: [3, 9],
};
export function ministryQuestions(code) {
  return order[code].split(' ').map((key, index) => {
    const n = index + 1;
    // Existing special-exposure catalog is retained as the accepted baseline.
    const unknown = false;
    const yes =
      'goals access safety ads teaching materials tool eligible craft inflatable water riding danger chemicals license animals'
        .split(' ')
        .includes(key);
    const menu = 'domain language tech meetings heights outside air combat sea excellence'
      .split(' ')
      .includes(key);
    const attachment =
      ['syllabus', 'developers', 'operators', 'recommendations', 'plan', 'mentors'].includes(key) ||
      (key === 'digital' && +code === 112)
        ? 'חובה'
        : 'fit supporting authors stem evaluation editor institutes license animals targets active diversity innovation'
              .split(' ')
              .includes(key)
          ? 'אפשרי'
          : '';
    const limit = ['fit', 'relevance', 'targets', 'active', 'diversity', 'innovation'].includes(key)
      ? 250
      : key === 'teaching'
        ? 100
        : key === 'license'
          ? 1000
          : 'outside craft inflatable water riding danger chemicals'.split(' ').includes(key)
            ? 500
            : null;
    return {
      code: +code,
      key: unknown ? 'unverified' : key,
      id: code + '.' + n,
      number: n,
      chapter: chapters[ends[code].findIndex((end) => end >= n)],
      label: unknown ? 'נוסח מוסתר בצילומים • נדרש אימות מול המערכת' : fields[key],
      unknown,
      type: unknown
        ? 'unknown'
        : yes
          ? 'yes'
          : ['frame', 'publish'].includes(key)
            ? 'check'
            : menu
              ? 'menu'
              : 'text',
      attachment: unknown ? '' : attachment,
      required: !['supporting', 'private', 'stem'].includes(key),
      ...([105, 114].includes(+code) && attachmentDescriptions[key] ? { attachmentDescription: attachmentDescriptions[key] } : {}),
      limit: unknown ? null : limit,
      words: key === 'theory' ? 70 : null,
      template: { developers: 159, operators: 160, materials: 16, plan: 32, syllabus: +code === 112 ? 174 : null }[
        key
      ],
      ...(+code === 112 ? confirmed112[n] : +code === 105 ? confirmed105[n] : +code === 114 ? confirmed114[n] : {}),
    };
  });
}
