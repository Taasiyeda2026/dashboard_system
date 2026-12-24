import { zipSync, strToU8 } from 'fflate';
import { exportScopes, preparationEntry } from './preparation-plan.js';
import { linkedFiles, stemReview, visibleEntries, selectedCodes, stemStatus } from './ministry-records.js';
import { rowsForForm, fillOfficialFormFile } from './excel-templates.js';

const clean = (s) =>
  String(s)
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
    .slice(0, 100);
const xml = (s) =>
  String(s)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
export const titleFor = (row, c) =>
  c === 'stem'
    ? `מסמך עמידה בקריטריוני STEM – ${row.title} – מכרז גפ״ן 2027`
    : `${row.title} – שאלון ${c} – מכרז גפ״ן 2027`;
export function report(row, c) {
  const p = row.payload;
  const qs = visibleEntries(p, c);
  const lines = [
    titleFor(row, c),
    'טיוטה לבקרה • מקור השדות 22.12.2026 • גרסת תוכנית ' + row.revision,
    [p.number, p.subtitle, p.grades].filter(Boolean).join(' • '),
  ];
  if (c === 709)
    lines.push(
      'מועמדות לבחינה בלבד • נדרשים מסלול ירוק, הגשת תת סל ובדיקת מכסה. דוגמאות שבוצעו בעבר דורשות תיעוד.',
    );
  if (c === 'stem')
    lines.push(
      ...stemStatus(p).results.map((g) => g.name + ' ' + g.count + '/' + g.min + (g.ok ? ' ✓' : ' • חסר')),
    );
  for (const q of qs.filter((q) => q.key !== 'private'))
    lines.push(
      q.number + '. ' + q.label + ' • ' + q.state,
      q.detail,
      q.answer,
      q.extra,
      q.evidence && 'אסמכתה • ' + q.evidence,
    );
  return lines.filter(Boolean);
}
export function word(lines) {
  const ns = 'http://schemas.openxmlformats.org/';
  const links = [];
  const body = lines
    .flatMap((s) => String(s).split(/\r?\n/))
    .map((s, i) => {
      const heading = i === 0 || /^\d+\. /.test(s);
      const runs = s
        .split(/(https:\/\/think365orgil\.sharepoint\.com\/[^\s<>"']+)/gi)
        .map((part, index) => {
          if (index % 2) {
            const id = 'source' + (links.length + 1);
            links.push(
              `<Relationship Id="${id}" Type="${ns}officeDocument/2006/relationships/hyperlink" Target="${xml(part)}" TargetMode="External"/>`,
            );
            return `<w:hyperlink r:id="${id}"><w:r><w:rPr><w:color w:val="005F87"/><w:u w:val="single"/><w:rtl/></w:rPr><w:t>פתיחת מקור ${links.length}</w:t></w:r></w:hyperlink>`;
          }
          return `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:cs="Arial"/>${heading ? '<w:b/><w:bCs/><w:color w:val="125664"/>' : ''}<w:sz w:val="${i ? 23 : 32}"/><w:szCs w:val="${i ? 23 : 32}"/><w:rtl/></w:rPr><w:t xml:space="preserve">${xml(part)}</w:t></w:r>`;
        })
        .join('');
      return `<w:p><w:pPr>${heading ? '<w:keepNext/>' : ''}<w:bidi/><w:spacing w:after="120"/></w:pPr>${runs}</w:p>`;
    })
    .join('');
  return zipSync({
    '[Content_Types].xml': strToU8(
      `<Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    ),
    '_rels/.rels': strToU8(
      `<Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="rId1" Type="${ns}officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    'word/_rels/document.xml.rels': strToU8(
      `<Relationships xmlns="${ns}package/2006/relationships">${links.join('')}</Relationships>`,
    ),
    'word/document.xml': strToU8(
      `<w:document xmlns:r="${ns}officeDocument/2006/relationships" xmlns:w="${ns}wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:bidi/></w:sectPr></w:body></w:document>`,
    ),
  });
}
export async function currentExcel(code, row, rows, source) {
  const data = rowsForForm(
    code,
    row,
    rows.filter((r) => r.kind === 'operator'),
  );
  if (!data.length) throw new Error('אין נתוני מקור לטופס ' + code);
  const bytes = await source(code + '.xlsx');
  return fillOfficialFormFile(await import('xlsx'), bytes, code, data);
}
export function learningTools(row) {
  const sessions = (row.payload.syllabus_sessions || []).filter((s) => s.topic && s.content && !s.optional);
  if (!sessions.length) return [];
  const first = sessions[0],
    last = sessions.at(-1);
  return [
    'כלי הערכה ותוכנית מדידה • ' + row.title,
    'טיוטה פדגוגית • יש לתקף לפני הפעלה • ' + (row.payload.grades || first.audience || ''),
    '1. פתיחה • ' + first.topic,
    first.content,
    'לפני הפעילות התלמידים יתארו את הבעיה, יציעו דרך לבדוק רעיון וימלאו את השאלון באופן אנונימי. יש לתעד את מספר המשיבים.',
    '2. מעקב אחר התקדמות',
    ...sessions.map((s) => [s.meeting_label, s.topic, s.skills_values].filter(Boolean).join(' • ')),
    'בסוף כל מפגש יתעד הצוות תוצר או הסבר של התלמיד, ראיה להתקדמות וקושי אחד. תלמיד שזקוק לתמיכה יוכל לבחור הסבר בעל פה, תרשים או הדגמה מודרכת. במפגש הבא תיבדק אותה מיומנות שוב.',
    '3. משימת סיום • ' + last.topic,
    last.content,
    'הציגו מה עשיתם, על איזו ראיה הסתמכתם ומה הייתם משנים בסבב הבא.',
    '4. מחוון לתהליך ולתוצר',
    'הגדרת הבעיה • 0 אין ניסוח, 1 תיאור כללי, 2 צורך ברור ואמת מידה להצלחה.',
    'בדיקה • 0 אין תיעוד, 1 תיאור ללא ראיה, 2 תיעוד בדיקה ומסקנה מנומקת.',
    'שיפור • 0 אין שינוי מוצע, 1 שינוי ללא נימוק, 2 שינוי מנומק על סמך הבדיקה.',
    '5. שאלון לפני ואחרי • 1 כלל לא, 2 מעט, 3 במידה רבה, 4 מאוד',
    'אני יכול/ה להסביר את הבעיה במילים שלי. יש לי דרך לבדוק אם הרעיון עובד. אחרי ניסיון שלא הצליח אני יודע/ת מה לנסות שוב. מעניין אותי להמשיך ללמוד את הנושא.',
    'استبيان قبل النشاط وبعده • ١ إطلاقًا، ٢ قليلًا، ٣ بدرجة كبيرة، ٤ بدرجة كبيرة جدًا',
    'أستطيع شرح المشكلة بكلماتي. لديّ طريقة لاختبار نجاح الفكرة. بعد محاولة لم تنجح أعرف ما الذي سأجرّبه مجددًا. أرغب في مواصلة تعلّم الموضوع.',
    '6. מדידה ובקרה',
    'יש להשוות את ממוצע כל היגד בתחילה ובסיום, לחשב את שיעור התוצרים עם ציון 2 בבדיקה ואת שיעור התוצרים עם שיפור מנומק. לכל מדד יש לדווח מונה ומכנה או מספר משיבים. אין להסיק סיבתיות מהשוואה זו.',
    'משוב צוות בסיום • באיזה שלב ראיתם שינוי עצמאי? איזו התאמה סייעה ועל סמך מה? מה כדאי לשנות במחזור הבא? יש לתעד החלטה ולבחון אותה במחזור הבא.',
  ];
}
export async function packageFiles(rows, source, only, scope, mode = 'legacy-draft') {
  const files = {};
  for (const row of rows.filter((r) => r.kind === 'program' && (!only || only === r.id))) {
    const p = row.payload;
    // Existing internal callers retain historical draft exports. The current UI
    // always specifies draft or selected explicitly, never the legacy mode.
    if (mode === 'legacy-draft' && !only && p.archive_2027) continue;
    const legacy = selectedCodes(p);
    const scopes = mode === 'legacy-draft'
      ? (scope ? (scope === 'stem' || legacy.includes(+scope) ? [scope] : []) : [...legacy, ...(stemReview(p) ? ['stem'] : [])])
      : exportScopes(row, mode, scope);
    if (!scopes.length) continue;
    const base = clean(preparationEntry(row)?.title || row.title) + ' ' + clean(row.id) + '/';
    const gaps = [
      'דוח חוסרים • ' + row.title,
      mode === 'selected' ? 'תיק עבודה לשיוכים שנבחרו בלבד • אינו הוכחת הגשה או כשירות.' : 'טיוטת הכנה בלבד • אינה בחירה להגשה.',
      'חסרים אישורי כשירות, ראיות הגשה מנהלית, מחירון ומפעילים עד לאימות נפרד.',
    ];
    const docs = linkedFiles(p, scopes);
    if (docs.length)
      files[base + 'אסמכתאות/מקורות וקישורים.docx'] = word([
        'קישורי מקור • ' + row.title,
        'השיוכים הקודמים טעונים אימות מול השאלות העדכניות',
        ...docs.flatMap((d) => [d.scope + ' • ' + d.name, d.url]),
      ]);
    if (stemReview(p) && !scope)
      gaps.push('706 היסטורי • בחינת 709 מחייבת אישור מסלול ירוק, הגשה לתת סל ובירור מכסה.');
    const needsStem =
      scopes.includes('stem') || scopes.some((c) => visibleEntries(p, c).some((q) => q.key === 'stem'));
    if (needsStem) gaps.push('טופס 151: תבנית היסטורית של 18 שורות; מיפוי 19 הקריטריונים העדכניים טרם אומת. מסמך STEM העדכני מצורף בנפרד.');
    for (const c of new Set([...scopes, ...(needsStem ? ['stem'] : [])])) {
      const folder = c === 'stem' ? 'STEM' : c >= 700 ? 'מסגרות' : 'שאלונים';
      files[base + folder + '/' + clean(titleFor(row, c)) + '.docx'] = word(report(row, c));
      for (const q of visibleEntries(p, c)) {
        if (!q.approved && q.gap !== 'רשות') gaps.push(q.id + ' • ' + q.state + ' • ' + q.label);
        if (q.evidence && q.key !== 'private') files[base + 'אסמכתאות/' + q.id + '.txt'] = strToU8(q.evidence);
      }
      if ([105, 114].includes(c)) gaps.push(c + ' • חסרה תבנית מקור מאומתת לסילבוס');
    }
    if (scopes.some((c) => c < 700)) {
      const tools = learningTools(row);
      if (tools.length) files[base + 'מסמכים פדגוגיים/הערכה ומדידה.docx'] = word(tools);
      for (const form of [159, 160, ...(scopes.includes(112) ? [174] : [])]) {
        try {
          files[base + (form === 174 ? 'תבניות/' : 'מפתחים ומפעילים/') + form + ' - טיוטה.xlsx'] =
            await currentExcel(form, row, rows, source);
        } catch (e) {
          gaps.push(form + ' • ' + e.message);
        }
      }
    }
    files[base + 'דוח חוסרים.docx'] = word(gaps);
  }
  if (!Object.keys(files).length) throw new Error(mode === 'draft' ? 'אין שאלונים זמינים להכנה' : 'אין הצעות שנבחרו במפורש');
  return files;
}
export async function ministryDownload(op, row, rows, code, download) {
  const source = async (name) => {
    const r = await fetch('./gefen-2027/' + name);
    if (!r.ok) throw new Error('טעינת התבנית נכשלה');
    return new Uint8Array(await r.arrayBuffer());
  };
  if (op === 'print') {
    const win = window.open('', '_blank');
    if (!win) throw new Error('יש לאפשר חלון הדפסה');
    win.opener = null;
    win.document.dir = 'rtl';
    for (const line of report(row, code)) {
      const el = win.document.createElement('p');
      el.textContent = line;
      win.document.body.append(el);
    }
    win.print();
    return;
  }
  if (op === 'word' || op === 'stem-doc') {
    const c = op === 'word' ? code : 'stem';
    return download(
      word(report(row, c)),
      clean(titleFor(row, c)) + '.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
  }
  if (op.startsWith('form-')) {
    const c = +op.slice(5);
    return download(
      await currentExcel(c, row, rows, source),
      c + ' - ' + clean(row.title) + ' - טיוטה.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  }
  const mode = op === 'all' ? 'selected' : 'draft';
  const files = await packageFiles(rows, source, op === 'all' ? null : row.id, op === 'basket' ? code : null, mode);
  download(zipSync(files), mode === 'selected' ? 'גפן 2027 - הצעות שנבחרו - לבקרה.zip' : 'גפן 2027 - טיוטות הכנה.zip', 'application/zip');
}
