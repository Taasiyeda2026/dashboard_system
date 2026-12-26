import { entries, linkedFiles, progress, questionState, selectedCodes, visibleEntries, stemStatus } from './ministry-records.js';
import { normalizeDocuments, renderDocumentUploader } from './document-upload.js';
export function legend(qs, code, esc) {
  const { total, approved, missing } = progress(qs);
  return `<strong>מולאו ${total-missing}/${total} · אושרו ${approved}</strong>
    <progress value="${total-missing}" max="${total || 1}" aria-label="שאלות מלאות"></progress>
    ${qs.map((q, i) => {
      const status = questionState(q, code === 'stem');
      const chapter = [105, 112, 114].includes(+code) && (i === 0 || qs[i-1].chapter !== q.chapter) ? `<strong class="gt-ministry-chapter-nav">${esc(q.chapter)} · ${qs.filter(item => item.chapter === q.chapter && (item.required || item.conditionalRequired) && !item.gap).length}/${qs.filter(item => item.chapter === q.chapter && (item.required || item.conditionalRequired)).length}</strong>` : '';
      return `${chapter}<button type="button" data-jump="${esc(q.id)}" data-state="${status}" title="${esc(q.label)}"><span>${q.number}. ${esc(q.label)}</span><small>${status}</small></button>`;
    }).join('')}`;
}
const rules = {
  105: 'מפתחים ומפעילים • שנתיים ניסיון לכל תפקיד. עורך תוכן מדעי • תואר שני רלוונטי וחמש שנות ניסיון. מפתח • תואר שני רלוונטי או ראשון רלוונטי ושני בהוראה בתחום. מפעיל ביסודי ובחטיבה • שנה ב׳ לפחות בתחום מתאים. בחטיבה העליונה ולצוותים • תואר ראשון מתאים. שלוש המלצות מארבע השנים האחרונות.',
  112: 'מפתחים • תואר מתאים או הכשרה רלוונטית של 500 שעות ושלוש שנות ניסיון בפיתוח. מפעילים • שנה ב׳ לפחות במסלול מתאים או הכשרת 100 שעות ושנת ניסיון. שלוש המלצות מארבע השנים האחרונות.',
  114: 'כיתה ט׳ ועל־יסודי. מפתח • תואר שני במסלול מתאים ושנתיים ניסיון. מפעיל • שנת ניסיון ותואר ראשון או הנדסאי רלוונטי, או הכשרה רשמית מתאימה במקצוע יישומי. שלוש המלצות. סעיף 29 דורש ארבע שנים ומסמך הסף מציין שש • נדרש בירור.',
  708: 'נדרש מסלול ירוק בתת סל מזכה בתוקף. חוסן ומניעת אלימות בהקשר הערבי והבדואי, תלמידים או צוות או הורים, חמישה מפגשים לפחות, דיאלוג ופתרון סכסוכים, הערכה ומשוב, תואר רלוונטי למפעילים, הכשרה וליווי, סילבוס נפרד לכל גיל עד שני עמודים.',
  709: 'מסלול ירוק והגשה קודמת לתת סל. נדרשים התאמה לתחום, יעדים מדידים, חדשנות, נגישות, מעורבות פעילה ותרבות מצוינות. המכסה טעונה בירור. אין הבטחת תקצוב.',
};
export const asset = (name) => './gefen-2027/' + name;
export function renderMinistry(row, rows, code, esc, preparing = false) {
  const p = row.payload;
  if (code !== 'stem' && !preparing && !selectedCodes(p).includes(code)) return '';
  const qs = [105, 114].includes(+code) ? entries(p, code) : visibleEntries(p, code);
  const selected = selectedCodes(p);


  const stem = stemStatus(p);
  const link = (file, label) => `<a href="${asset(file)}" download>${label}</a>`;
  const btn = (op, label) => `<button type="button" data-ministry="${op}">${label}</button>`;
  const docs = normalizeDocuments(p.documents);
  const links = linkedFiles(p, [code]);
  const roles = [
    ['developer_ids', 'מפתח'],
    ['operator_ids', 'מפעיל'],
  ];
  const people = roles.flatMap(([field, role]) =>
    (p[field] || []).map((id) => {
      const person = rows.find((r) => r.id === id);
      const d = person?.payload || {};
      const missing = [
        !d.education && !d.degrees?.length && 'השכלה',
        !d.certificate_urls?.length && 'תעודה',
        !d.cv_url && 'קורות חיים',
        !d.person_recommenders?.length && 'ממליץ',
        !d.experience && !d.person_experience_records?.length && 'ניסיון',
      ].filter(Boolean);
      return `<li>${role} • ${esc(person?.title || id)} • ${esc(d.training_hours ?? 'לא ידוע')} שעות הכשרה • ${esc(missing.join(' / ') || 'בדיקה מקצועית נדרשת')}</li>`;
    }),
  );
  const active = code === 'stem' || preparing || selected.includes(+code);
  const visible = qs.filter((q) => q.required || q.conditionalRequired || code === 'stem');
  return `<div class="gt-ministry" dir="rtl">
 ${
   code === 'stem'
     ? `<b>${stem.total}/19 • ${stem.passed ? 'מכסות הושלמו' : 'נדרשות השלמות'} • חובה 1, 2, 3 ואחד מ־4 או 5</b>
 <div class="gt-toolbar">${stem.results.map((g) => `<span>${g.name} ${g.count}/${g.min} ${g.ok ? '✓' : 'חסר'}</span>`).join('')}</div>
 <div class="gt-toolbar">${[1, 2, 3, 4].map((n) => link('stem-' + n + '.webp', 'מקור ' + n)).join('')}</div>`
     : `<details><summary>תנאי סף וכשירות • ${active ? 'נדרשת בדיקה' : 'אין בחירה להגשה'}</summary>
 <p>${code === 708 && Number(p.meeting_count || p.syllabus_sessions?.length || 0) < 5 ? 'חסרה הוכחה לחמישה מפגשים לפחות. ' : ''}${code >= 700 && !p.associations?.some(a => [105,112,114].includes(+a.code) && a.status === 'בתוקף') ? 'נדרש אימות מסלול ירוק ותוקף תת סל. ' : ''}${rules[code]} ${link(code + '.pdf', 'מסמך קריטריונים')}</p>
 <p>בדקו תעודות מקור, עובד הוראה, היתר וניגוד עניינים לכל אדם. כשירות טרם אומתה.</p>
 <ul>${people.join('') || '<li>אין שיוכי אנשים לבדיקה</li>'}</ul></details>
 <p>פדגוגי • ${visible.filter((q) => q.approved).length}/${visible.length} מאושרים | מנהלי, מחירון ומפעילים • נדרשת ראיית הגשה</p>`
 }
 <div class="gt-toolbar">${code === 'stem' ? `<p>טופס 151 הקיים כולל 18 קריטריונים היסטוריים. התשובות ל־19 הקריטריונים העדכניים מיוצאות במסמך STEM נפרד; מיפוי לתבנית חדשה טרם אומת.</p><button type="button" data-direct-form="151">טופס 151 · ${p.stem_criteria?.length ? 'נתונים היסטוריים' : 'תבנית ריקה'}</button>` : ''}${active ? btn('word', 'הורדת Word') + btn('print', 'הדפסה / PDF') + btn('basket', 'ZIP לתיק') : ''}${btn('all', 'ZIP להצעות שנבחרו')}</div>
 <details><summary>מסמכים ואסמכתאות • ${links.length}</summary>
 <ul>${links.map((d) => `<li><a href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">${esc(d.name)}</a> • ${esc(d.scope)} • ${esc(d.source)} • ${esc(String(d.date).slice(0, 10))} • לבדיקת גרסה ואישור</li>`).join('')}</ul>
 ${renderDocumentUploader({ docs, area: 'evidence', scopeKey: 'program:' + row.id + ':documents' })}
 <datalist id="gt-ministry-links">${links
   .filter((d) => d.url)
   .map((d) => `<option value="${esc(d.url)}">${esc(d.name || '')}</option>`)
   .join('')}</datalist></details>
 <div class="gt-toolbar"><input type="search" data-ministry-search placeholder="חיפוש בשאלות ובתשובות" aria-label="חיפוש"><label><input type="checkbox" data-ministry-missing> חוסרים בלבד</label></div>
 <div class="gt-question-grid"><aside data-legend>${legend(qs, code, esc)}</aside><div>
 ${qs
   .map((q, i) => {
     const select = q.type === 'yes' || q.type === 'check';
     const history = p.ministry_20261222?.[q.id]?.history || [];
     const chapter = [105, 112, 114].includes(+code) && (i === 0 || qs[i-1].chapter !== q.chapter) ? `<h3 class="gt-ministry-chapter-heading">${esc(q.chapter)}</h3>` : '';
     const verifiedChoice = [105, 112, 114].includes(+code) && Array.isArray(q.choices);
     const officialYes = [105, 112, 114].includes(+code) && q.chapter === 'שאלות כלליות' && q.type === 'yes';
     const officialCheck = [105, 112, 114].includes(+code) && q.key === 'publish';
     const officialMeetings = [105, 112, 114].includes(+code) && q.meetingMenu;
     const choiceOptions = [...new Set(['', ...(q.choices || []), q.answer])];
     return `${chapter}<details data-ministry-id="${q.id}" data-complete="${!q.gap || q.gap === 'רשות'}">
 <summary><small>${q.chapter} · ${q.state}</small> ${q.number}. ${q.required || q.conditionalRequired ? '* ' : ''}${esc(q.label)}</summary>
 ${q.detail ? `<p>${esc(q.detail)}</p>` : ''}
 ${
   q.unknown
     ? ''
     : `
 ${q.origin ? `<small>מקור קודם ${esc(String(q.origin))} • בדיקה מחדש</small>` : ''}
 ${q.type === 'menu' && q.chapter !== 'חשיפות מיוחדות' && !verifiedChoice && !officialMeetings ? '<p>אפשרויות התפריט לא אומתו. יש להעתיק את הבחירה המדויקת מהמערכת.</p>' : ''}
 ${q.key === 'stem' ? '<p>שאלה מותנית: יש להשלים את הפירוט ואת המסמכים הנדרשים כאשר נבחר תחום STEM.</p>' + btn('code-stem', 'תיק STEM מרכזי') + btn('stem-doc', 'מסמך עמידה') : ''}
 ${q.template ? link(q.template + ({ 16: '.pdf', 32: '.docx' }[q.template] || '.xlsx'), 'מקור ' + q.template) : q.key === 'syllabus' ? 'תבנית מקור חסרה' : ''}
 ${active && [159, 160, 174].includes(q.template) ? btn('form-' + q.template, 'מילוי מהתיק') : ''}
 ${q.key === 'private' ? '<p>תוכן פנימי • לא ייכלל בייצוא השאלון</p>' : ''}
 ${q.proposal ? '<p>טיוטה לפי הסילבוס • אין אישור ביצוע קודם</p>' : ''}
 ${verifiedChoice ? `<label>תשובה<select data-ministry-field="answer">${choiceOptions.map(v => `<option value="${esc(v)}" ${v === q.answer ? 'selected' : ''}>${esc(v || 'בחירה')}</option>`).join('')}</select></label>` : officialCheck ? `<label class="gt-ministry-inline-choice"><input type="checkbox" data-ministry-field="answer" value="כן" ${q.answer === 'כן' ? 'checked' : ''}> אני מאשר</label>` : officialYes ? `<div class="gt-ministry-choice" role="group" aria-label="תשובה">${['כן','לא'].map(v => `<label class="gt-ministry-inline-choice"><input type="radio" name="gt-answer-${esc(q.id)}" data-ministry-field="answer" value="${v}" ${v === q.answer ? 'checked' : ''}> ${v}</label>`).join('')}</div>` : officialMeetings ? `<label>מספר מפגשים<input type="number" min="1" step="1" data-ministry-field="answer" value="${esc(q.answer)}"></label><small>בפורטל המשרד זהו תפריט בחירה; האפשרויות לא נחשפו בצילום. יש להזין את מספר המפגשים בהתאם לתיק.</small>` : `<label>תשובה${select ? `<select data-ministry-field="answer">${[...new Set(['', 'כן', ...(q.type === 'yes' ? ['לא'] : []), q.answer])].map((v) => `<option value="${esc(v)}" ${v === q.answer ? 'selected' : ''}>${esc(v || 'בחירה')}</option>`).join('')}</select>` : `<textarea rows="4" data-ministry-field="answer" ${q.limit ? `maxlength="${q.limit}"` : ''}>${esc(q.answer)}</textarea>`}</label>`}
 ${q.type === 'yes' ? (officialYes && q.key === 'teaching' ? `<label>פירוט<input type="text" data-ministry-field="extra" maxlength="100" value="${esc(q.extra)}"></label>` : `<label>פירוט<textarea data-ministry-field="extra" ${q.limit ? `maxlength="${q.limit}"` : ''}>${esc(q.extra)}</textarea></label>`) : ''}
 <output>${q.limit ? `עד ${q.limit} תווים` : q.words ? 'עד 70 מילים' : ''}</output>
 ${[105, 112, 114].includes(+code) && q.attachment ? `<p class="gt-ministry-attachment" data-attachment-required="${q.attachment === 'חובה'}"><strong>צירוף מסמך – ${esc(q.attachment)}</strong>${q.attachmentDescription ? ` • ${esc(q.attachmentDescription)}` : ''}</p>` : ''}
 <div data-question-files="${esc(q.id)}"></div>
 ${q.evidence.split(/\s+/).filter(url => /^https:\/\//i.test(url)).map(url => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">צפייה באסמכתה</a>`).join(' ')}
 <label>${[105, 112, 114].includes(+code) && q.attachment ? 'קישור למסמך בתיק' : 'אסמכתה'} ${q.attachment || ''}<input list="gt-ministry-links" data-ministry-field="evidence" value="${esc(q.evidence)}"></label>
 <div class="gt-toolbar">${btn('copy', 'העתקה')}${btn('approve', code === 'stem' ? 'אישור עמידה' : 'אישור תשובה')}${btn('refresh', 'שמירה')}</div>
 ${history.map((h) => `<details><summary>גרסה מאושרת ${esc(h.approvedAt)}</summary><p>${esc([h.answer, h.extra, h.evidence].join(' • '))}</p></details>`).join('')}`
 }
 </details>`;
   })
   .join('')}</div></div></div>`;
}
