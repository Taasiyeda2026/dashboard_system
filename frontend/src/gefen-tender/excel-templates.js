import { EXCEL_FORMS } from './constants.js';
import { normalizeDocuments } from './document-upload.js';
import { catalogRefForExport } from './knowledge-fill.js';
import { emptyPersonRecommender, normalizePersonExperienceRecords, normalizePersonRecommenders, syllabusAudience } from './program-records.js';

/** Default empty cell maps — user completes after uploading official templates. */
export const DEFAULT_TEMPLATE_MAPS = {
  "151": {
    "sheet": "גיליון1",
    "columns": {
      "students": "B",
      "educators": "C"
    },
    "start_row": 3,
    "row_numbers": [
      3,
      4,
      5,
      6,
      9,
      10,
      11,
      12,
      15,
      16,
      17,
      18,
      19,
      21,
      22,
      25,
      26,
      27
    ]
  },
  "159": {
    "sheet": "נסיון מפתחים",
    "columns": {
      "name": "A",
      "domain": "B",
      "detail": "C",
      "contact_name": "D",
      "phone": "E",
      "relation": "F",
      "cv": "G"
    },
    "start_row": 4
  },
  "160": {
    "sheet": "נסיון מפתחים",
    "columns": {
      "name": "A",
      "domain": "B",
      "detail": "C",
      "contact_name": "D",
      "phone": "E",
      "relation": "F",
      "cv": "G"
    },
    "start_row": 3
  },
  "174": {
    "sheet": "טבלה לסילבוס",
    "columns": {
      "meeting": "A",
      "audience": "B",
      "topics": "C",
      "content": "D",
      "methods": "E",
      "skills": "F",
      "catalog_ref": "G"
    },
    "start_row": 3
  }
};
export const OFFICIAL_HEADERS = {
  "151": {
    "A1": "תחום התוכן (לפחות שני קריטריונים)",
    "A3": "התאמה לתוכנית הלימודים של הSTEM וציון שכבת גיל.",
    "A4": "קידום חשיבה מדעית, טכנולוגית או המתמטית.",
    "A5": "עידוד שילוב בינתחומי של תחומי ה STEM (2 תחומי דעת לפחות).",
    "A6": "העמקה והרחבת הידע מעבר לנדרש בתוכנית הלימודים הרשמית.",
    "A7": "תחום פדגוגי (לפחות שלושה קריטריונים)",
    "A9": "למידה התנסותית ומבוססת פרוייקטים, פיתוח כשירויות של המאה ה 21.",
    "A10": "נותנת מענה למגוון תלמידים ולצמצום פערים, עושה שימוש בטכנולוגיות דיגיטליות ללמידה (כלי רלוונטי אחד לפחות).",
    "A11": "כלים לקידום מוטיבציה ומסוגלות עצמית, רלוונטיות לעולם העתידי.",
    "A12": "חיבור לתעשיה ומפגשים עמם, אלמנטים של חדשניים שהוטמעו בשנים האחרונות, הצגת נתונים כמותיים ואיכותניים של השפעות מוכחות.",
    "A13": "תחום איכות והשפעה (לפחות שלושה קריטריונים)",
    "A15": "קידום מוטיבציה ומסוגלות עצמית.",
    "A16": "רלוונטיות לעולם העתידי.",
    "A17": "חיבור לתעשייה.",
    "A18": "חדשנות ועדכניות",
    "A19": "השפעה מוכחת",
    "A20": "תחום הערכה ומדידה (לפחות קריטריון אחד)",
    "A21": "הערכת ומדידת תוצאות.",
    "A22": "מעקב אחר התקדמות תלמידים.",
    "A23": "תחום יישום ותפעול (לפחות שני קריטריונים)",
    "A25": "יכולת הטמעה והתאמה לבית הספר.",
    "A26": "הכשרה וליווי לצוותי הוראה.",
    "A27": "קיימות ומשאבים נדרשים."
  },
  "159": {
    "A1": "נסיון מפתחים",
    "A2": "שם מפתח התוכנית",
    "B2": "תחום הנסיון (ע\"פ מסמך הקריטריונים)",
    "C2": "פירוט הנסיון הרלוונטי בתחום",
    "D2": "פרטי קשר לקבלת המלצה אישית בהתאם להגדרה במסמך הקריטריונים",
    "D3": "שם איש קשר",
    "E3": "טלפון איש קשר",
    "F3": "מהות הקשר (לקוח/קולגה/מנהל)",
    "G2": "צורפו קו\"ח במסך מפעילי התוכנית"
  },
  "160": {
    "A1": "נסיון מפעילים",
    "A2": "שם מפעיל התוכנית",
    "B2": "תחום הנסיון (ע\"פ מסמך הקריטריונים)",
    "C2": "פירוט הנסיון הרלוונטי בתחום",
    "D2": "שם איש קשר לקבלת המלצה",
    "E2": "טלפון איש קשר ממליץ",
    "F2": "מהות הקשר (לקוח/קולגה/מנהל)",
    "G2": "צורפו קו\"ח במסך מפעילי התוכנית"
  },
  "174": {
    "A1": "תוכנית הלמידה המלאה (סילבוס)",
    "A2": "מפגש",
    "B2": "קהל היעד (כולל שכבות הגיל לתלמידים)",
    "C2": "נושאי מפגש",
    "D2": "פירוט תכני המפגש",
    "E2": "דרכי הפעלה (למשל: עבודה קבוצתית, מפגשים חווייתיים , וכדו')",
    "F2": "מיומנויות וערכים",
    "G2": "במידה שנעשה שימוש בכלי או תוכן דיגיטלי – יש לצרף קישור ישיר לפריט בקטלוג החינוכי של משרד החינוך ולציין את מספר הפריט "
  }
};
export function validateOfficialTemplate(XLSX, bytes, code) {
  const mapping = DEFAULT_TEMPLATE_MAPS[code];
  if (!mapping) throw new Error('טופס לא נתמך');
  const wb = XLSX.read(bytes, {type:'array'});
  const ws = wb.Sheets[mapping.sheet];
  const current174 = 'לכל פריט תוכן, כלי או פלטפורמה דיגיטליים שבהם נעשה שימוש בתוכנית, ציינו את מספר הפריט וקישור ישיר אליו בקטלוג החינוכי של משרד החינוך';
  const headers = Number(code) === 174 && ws?.G2?.v === current174
    ? { ...OFFICIAL_HEADERS[174], G2: current174 } : OFFICIAL_HEADERS[code];
  if (!ws || Object.entries(headers).some(([cell, expected]) => String(ws[cell]?.v ?? '').trim() !== expected.trim())) throw new Error('הקובץ אינו תואם לתבנית החובה');
  return mapping;
}

export function hasPersonCvDocument(payload = {}) {
  return Boolean(payload.cv_url || payload.cv_documents?.length || normalizeDocuments(payload.documents).some((doc) =>
    /קורות[\s_-]*חיים|קו["״']?ח|\bcv\b|résumé|resume/i.test(doc.name || doc.title || '')
  ));
}

function personFormRows(person, roleHint = '') {
  const p = person.payload || {};
  const exps = normalizePersonExperienceRecords(p.person_experience_records);
  const recs = normalizePersonRecommenders(p.person_recommenders);
  const primaryRec = recs[0] || {};
  const cvYesNo = (hasPersonCvDocument(p) || p.cv_attached === true)
    ? 'כן'
    : (p.cv_attached === false ? 'לא' : '');
  if (exps.length) {
    return exps.map((e, experienceIndex) => ({
      personId: person.id,
      experienceIndex,
      name: person.title,
      domain: e.domain || p.experience_domain || '',
      detail: e.detail || '',
      contact_name: e.contact_name || primaryRec.name || p.recommender_name || '',
      phone: e.phone || primaryRec.phone || p.recommender_phone || '',
      relation: e.relation || primaryRec.relation || p.recommender_relation || '',
      cv: cvYesNo || p.cv_url || '',
      role: e.role || roleHint
    }));
  }
  return [{
    personId: person.id,
    experienceIndex: -1,
    name: person.title,
    domain: p.experience_domain || p.roles || '',
    detail: (roleHint === 'מפעיל' ? p.teaching_experience : p.development_experience) || p.experience || '',
    contact_name: primaryRec.name || p.recommender_name || '',
    phone: primaryRec.phone || p.recommender_phone || '',
    relation: primaryRec.relation || p.recommender_relation || '',
    cv: cvYesNo || p.cv_url || '',
    role: roleHint
  }];
}

export function editPersonFormPayload(payload, edits) {
  const next = structuredClone(payload);
  const experiences = normalizePersonExperienceRecords(next.person_experience_records);
  const recommenders = normalizePersonRecommenders(next.person_recommenders);
  for (const { code, index, field, value } of edits) {
    if (field === 'cv') {
      next.cv_attached = value === 'כן' ? true : value === 'לא' ? false : null;
    } else if (experiences[index]) {
      experiences[index][field] = value;
      next.person_experience_records = experiences;
    } else if (field === 'domain') {
      next.experience_domain = value;
    } else if (field === 'detail') {
      next[code === 159 ? 'development_experience' : 'teaching_experience'] = value;
    } else {
      if (!recommenders.length) recommenders.push(emptyPersonRecommender());
      recommenders[0][field === 'contact_name' ? 'name' : field] = value;
      next.person_recommenders = recommenders;
    }
  }
  return next;
}

export function templateMeta(code, payload = {}) {
  const form = EXCEL_FORMS.find((f) => f.code === Number(code));
  return {
    code: Number(code),
    title: form?.title || String(code),
    file: form?.file || '',
    sharepoint_url: payload.sharepoint_url || '',
    storage_path: payload.storage_path || '',
    mapping: payload.mapping || DEFAULT_TEMPLATE_MAPS[Number(code)] || { sheet: '', columns: {}, start_row: 2 },
    uploaded_at: payload.uploaded_at || null,
    mapping_verified: payload.mapping_verified === true
  };
}

function setCell(ws, addr, value) {
  const v = value == null ? '' : value;
  ws[addr] = { t: typeof v === 'number' ? 'n' : 's', v };
}

/**
 * Fill an uploaded official workbook in-memory using a cell map.
 * Does not invent structure — copies the uploaded template and writes mapped cells only.
 */
export function fillTemplateWorkbook(XLSX, templateArrayBuffer, mapping, rows) {
  const wb = XLSX.read(templateArrayBuffer, { type: 'array', cellStyles: true });
  const sheetName = mapping.sheet && wb.SheetNames.includes(mapping.sheet)
    ? mapping.sheet
    : wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  if (!ws) throw new Error('גיליון לא נמצא בתבנית');
  const start = Number(mapping.start_row || 2);
  const cols = mapping.columns || {};
  rows.forEach((row, i) => {
    const r = start + i;
    Object.entries(cols).forEach(([key, col]) => {
      if (!col) return;
      setCell(ws, `${col}${r}`, row[key] ?? '');
    });
  });
  // refresh range
  if (!ws['!ref']) ws['!ref'] = 'A1';
  return wb;
}

export function rowsForForm(code, program, peopleRows = []) {
  const p = program.payload || {};
  const grades = String(p.grades || p.details?.grades || '').trim();
  if (Number(code) === 151) {
    return (Array.isArray(p.stem_criteria) ? p.stem_criteria : []).flatMap((group) =>
      (group.criteria || []).map((criterion) => ({
        group: group.group || group.title || '',
        group_min: group.minimum ?? '',
        criterion: criterion.label || criterion.id || '',
        students: criterion.students || '',
        educators: criterion.educators || '',
        evidence: typeof criterion.sources === 'string' ? criterion.sources : JSON.stringify(criterion.sources || []),
        notes: criterion.notes || ''
      }))
    );
  }
  if (Number(code) === 159) {
    const ids = p.developer_ids || [];
    const fromIds = peopleRows.filter((r) => ids.includes(r.id));
    if (fromIds.length) {
      return fromIds.flatMap((r) => personFormRows(r, 'מפתח'));
    }
    return String(p.developers || '').split(/\n+/).filter(Boolean).map((name) => ({
      name: name.trim(), domain: '', detail: '', contact_name: '', phone: '', relation: '', cv: ''
    }));
  }
  if (Number(code) === 160) {
    const ids = p.operator_ids || [];
    const fromIds = peopleRows.filter((r) => ids.includes(r.id));
    if (fromIds.length) {
      return fromIds.flatMap((r) => personFormRows(r, 'מפעיל'));
    }
    return String(p.operators || '').split(/\n+/).filter(Boolean).map((name) => ({
      name: name.trim(), domain: '', detail: '', contact_name: '', phone: '', relation: '', cv: ''
    }));
  }
  if (Number(code) === 174) {
    if (Array.isArray(p.syllabus_sessions) && p.syllabus_sessions.length) {
      return p.syllabus_sessions.map((item, i) => {
        return {
          meeting: item.meeting_label || item.meeting_number || item.meeting || (i + 1),
          audience: syllabusAudience(item, grades),
          topics: item.topic || item.topics || '',
          content: item.content || '',
          methods: item.methods || '',
          skills: item.skills_values || item.skills || '',
          catalog_ref: catalogRefForExport(item) || String(item.catalog_ref || '').trim()
        };
      });
    }
    if (Array.isArray(p.syllabus_items) && p.syllabus_items.length) {
      return p.syllabus_items.map((item, i) => ({
        meeting: item.meeting ?? i + 1,
        audience: item.audience || grades || '',
        topics: item.topics || '',
        content: item.content || '',
        methods: item.methods || '',
        skills: item.skills || '',
        catalog_ref: item.catalog_ref || ''
      }));
    }
    return String(p.syllabus || '').split(/\n+/).filter(Boolean).map((line, i) => ({
      meeting: i + 1,
      audience: grades || '',
      topics: line.trim(),
      content: '',
      methods: '',
      skills: '',
      catalog_ref: ''
    }));
  }
  return [];
}

const xmlEscape = (value) => String(value ?? '').replace(/[&<>"']/g,
  (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
const xmlUnescape = (value) => String(value).replace(/&(amp|lt|gt|quot|apos);/g,
  (_, entity) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity]));

/**
 * Patch only existing mapped input cells in the original XLSX ZIP. Everything
 * else (worksheets, styles, validations, formulas, merges, relationships, etc.)
 * is copied byte-for-byte at the entry-content level. Unlike a workbook
 * read/write cycle this never drops XML features the spreadsheet library
 * doesn't understand. Fail closed on unverified/missing maps or formula cells.
 */
const expandableForms = {
  159: { lastRow: 19 },
  160: { lastRow: 19, table: 'xl/tables/table1.xml' },
  174: { lastRow: 27, table: 'xl/tables/table1.xml' }
};

function extendOfficialRows(xml, files, code, endRow, strFromU8, strToU8) {
  const { lastRow, table } = expandableForms[code] || {};
  if (!lastRow || endRow <= lastRow) return xml;
  if (endRow > 1048576) throw new Error('מספר השורות חורג ממגבלת Excel');
  const row = new RegExp(`<row\\b[^>]*\\br="${lastRow}"[^>]*>([\\s\\S]*?)<\\/row>`).exec(xml);
  if (!row || !/^(?:<c\b[^>]*\/>)+$/.test(row[1])
    || !xml.includes(`${row[0]}</sheetData>`)) {
    throw new Error('טווח המילוי בתבנית אינו ניתן להרחבה');
  }
  const added = Array.from({ length: endRow - lastRow }, (_, i) =>
    row[0].replace(new RegExp(`(\\br="[A-Z]*)${lastRow}"`, 'g'), (_, prefix) => `${prefix}${lastRow + i + 1}"`)
  ).join('');
  xml = xml.replace('</sheetData>', () => `${added}</sheetData>`)
    .replace(new RegExp(`(<dimension ref="[A-Z]+1:[A-Z]+)${lastRow}"`), (_, prefix) => `${prefix}${endRow}"`)
    .replaceAll(new RegExp(`(<(?:xm:)?sqref>[A-Z]+[0-9]+:[A-Z]+)${lastRow}(?=<)`, 'g'), (_, prefix) => `${prefix}${endRow}`);
  if (table) {
    const tableXml = strFromU8(files[table] || new Uint8Array());
    const range = `ref="A2:G${lastRow}"`;
    if (!tableXml.includes(range)) throw new Error('טווח הטבלה בתבנית אינו תקין');
    files[table] = strToU8(tableXml.replaceAll(range, `ref="A2:G${endRow}"`));
  }
  return xml;
}

export async function fillOfficialFormFile(XLSX, bytes, code, rows) {
  const mapping = validateOfficialTemplate(XLSX, bytes, code);
  if (Number(code) === 151 && (rows.length !== mapping.row_numbers.length
    || rows.some((row, i) => row.criterion.trim() !== OFFICIAL_HEADERS[151][`A${mapping.row_numbers[i]}`]))) {
    throw new Error('קריטריוני STEM השמורים אינם תואמים לתבנית החובה');
  }
  return fillVerifiedTemplateFile(bytes, { mapping_verified: true, mapping }, rows, Number(code));
}

export async function fillVerifiedTemplateFile(templateBytes, stored, rows, code) {
  if (stored?.mapping_verified !== true) throw new Error('מיפוי התבנית טרם אומת; ניתן להפיק חבילת נתונים בלבד');
  const mapping = stored.mapping;
  if (!mapping?.sheet || !mapping.columns || !Number.isInteger(Number(mapping.start_row))
    || Number(mapping.start_row) < 1 || !Object.keys(mapping.columns).length) {
    throw new Error('מיפוי התבנית חסר או אינו תקין');
  }
  if (!rows.length && !code) throw new Error('אין נתונים שמורים להפקה');
  const { unzipSync, zipSync, strFromU8, strToU8 } = await import('fflate');
  const files = unzipSync(new Uint8Array(templateBytes), {
    filter: (file) => {
      if (file.originalSize > 20_000_000) throw new Error('תבנית גדולה מדי לעיבוד בטוח');
      return true;
    }
  });
  if (Object.keys(files).some((path) => path.startsWith('_xmlsignatures/'))) {
    throw new Error('התבנית חתומה דיגיטלית; מילוי אוטומטי יפגע בחתימה ולכן נעצר');
  }
  const workbook = strFromU8(files['xl/workbook.xml'] || new Uint8Array());
  const sheets = [...workbook.matchAll(/<sheet\b([^>]+)\/?>/g)].map((match) => {
    const attrs = Object.fromEntries([...match[1].matchAll(/([\w:]+)="([^"]*)"/g)]
      .map((item) => [item[1], xmlUnescape(item[2])]));
    return attrs;
  });
  const sheet = sheets.find((item) => item.name === mapping.sheet);
  if (!sheet) throw new Error('הגיליון הממופה אינו קיים בתבנית; לא נבחר גיליון חלופי');
  const rels = strFromU8(files['xl/_rels/workbook.xml.rels'] || new Uint8Array());
  const relationship = [...rels.matchAll(/<Relationship\b([^>]+)\/?>/g)]
    .map((match) => Object.fromEntries([...match[1].matchAll(/(\w+)="([^"]*)"/g)].map((a) => [a[1], a[2]])))
    .find((item) => item.Id === sheet['r:id']);
  if (!relationship || relationship.TargetMode === 'External') throw new Error('מיפוי הגיליון אינו תקין');
  const sheetPath = relationship.Target.startsWith('/') ? relationship.Target.slice(1) : `xl/${relationship.Target}`;
  if (!files[sheetPath]) throw new Error('קובץ הגיליון הממופה חסר');
  let xml = strFromU8(files[sheetPath]);
  if (code && rows.length) {
    xml = extendOfficialRows(xml, files, code, Number(mapping.start_row) + rows.length - 1, strFromU8, strToU8);
  }
  rows.forEach((row, index) => {
    for (const [field, column] of Object.entries(mapping.columns)) {
      if (!/^[A-Z]{1,3}$/.test(column)) throw new Error('עמודת מיפוי אינה תקינה');
      const targetRow = mapping.row_numbers ? mapping.row_numbers[index] : Number(mapping.start_row) + index;
      if (!targetRow) throw new Error('מספר שורות חורג מתבנית החובה');
      const address = `${column}${targetRow}`;
      const cellRe = new RegExp(`<c\\b([^>]*?\\br="${address}"[^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/c>)`);
      const cell = cellRe.exec(xml);
      if (!cell) throw new Error(`תא ${address} אינו קיים בתבנית; יש לאמת את טווח המילוי`);
      if (/<(?:\w+:)?f(?:\s|\/|>)/.test(cell[2] || '')) throw new Error(`תא ${address} מכיל נוסחה ולא יידרס`);
      const attributes = cell[1].replace(/\s+t="[^"]*"/g, '');
      const value = row[field] ?? '';
      const content = typeof value === 'number' && Number.isFinite(value)
        ? `<c${attributes}><v>${value}</v></c>`
        : `<c${attributes} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
      // Use a function replacement: answer text containing $& must stay literal.
      xml = xml.replace(cellRe, () => content);
    }
  });
  files[sheetPath] = strToU8(xml);
  return zipSync(files);
}
